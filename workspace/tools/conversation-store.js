'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

function createConversationStore(filename) {
  if (filename !== ':memory:') { fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 }); }
  const db = new DatabaseSync(filename);
  if (filename !== ':memory:') fs.chmodSync(filename, 0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY, root TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,conversationId TEXT,root TEXT NOT NULL,taskId TEXT,kind TEXT NOT NULL,at TEXT NOT NULL,data TEXT NOT NULL,previousHash TEXT NOT NULL,hash TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS event_conversation ON events(conversationId,seq);
    CREATE TABLE IF NOT EXISTS task_links(taskId TEXT PRIMARY KEY,conversationId TEXT NOT NULL,root TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'Audit events are append-only'); END;
    CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'Audit events are append-only'); END;`);
  function transaction(fn) { db.exec('BEGIN IMMEDIATE'); try { const result = fn(); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  function append({conversationId = null, root, taskId = null, kind, data}) {
    const row = {id: crypto.randomUUID(), conversationId, root, taskId, kind, at: new Date().toISOString(), data: JSON.stringify(data ?? {})};
    const previousHash = db.prepare('SELECT hash FROM events ORDER BY seq DESC LIMIT 1').get()?.hash || '';
    const hash = crypto.createHash('sha256').update(previousHash + JSON.stringify(row)).digest('hex');
    const inserted = db.prepare('INSERT INTO events(id,conversationId,root,taskId,kind,at,data,previousHash,hash) VALUES(?,?,?,?,?,?,?,?,?)').run(row.id,conversationId,root,taskId,kind,row.at,row.data,previousHash,hash);
    if (conversationId) db.prepare('UPDATE conversations SET updatedAt=? WHERE id=?').run(row.at,conversationId);
    return { seq: Number(inserted.lastInsertRowid), ...row, data: JSON.parse(row.data), previousHash, hash };
  }
  function get(id, root) { return db.prepare('SELECT * FROM conversations WHERE id=? AND root=?').get(id, root) || null; }
  function begin({conversationId, root, taskId, source, message, attachmentIds = []}) {
    return transaction(() => {
      let conv = conversationId ? get(conversationId,root) : null;
      if (conversationId && !conv) throw Object.assign(new Error('Conversation is unavailable in the active workspace'), {status:404});
      const linked = db.prepare('SELECT * FROM task_links WHERE taskId=?').get(taskId);
      if (linked && linked.root === root) {
        if (conv && linked.conversationId !== conv.id) throw Object.assign(new Error('Task belongs to another conversation'), {status:409});
        if (!conv) conv = get(linked.conversationId, root);
      }
      if (!conv) {
        const stamp = new Date().toISOString();
        conv = {id:crypto.randomUUID(),root,title:message.trim().slice(0,100),source,createdAt:stamp,updatedAt:stamp};
        db.prepare('INSERT INTO conversations VALUES(?,?,?,?,?,?)').run(conv.id,root,conv.title,source,stamp,stamp);
        append({conversationId:conv.id,root,kind:'conversation.created',data:{source}});
      }
      const history = messages(conv.id,root).slice(-16).map(m => ({role:m.role,content:m.content}));
      db.prepare('INSERT OR IGNORE INTO task_links VALUES(?,?,?)').run(taskId,conv.id,root);
      const requestId = crypto.randomUUID();
      append({conversationId:conv.id,root,taskId,kind:'chat.user',data:{requestId,source,message,attachmentIds}});
      return {conversation:conv, requestId, taskId, root, source, history};
    });
  }
  function finish(receipt,payload,statusCode) {
    return transaction(() => append({conversationId:receipt.conversation.id,root:receipt.root,taskId:receipt.taskId,kind:'chat.assistant',data:{requestId:receipt.requestId,source:receipt.source,statusCode,...payload}}));
  }
  function control(root,taskId,kind,data) {
    return transaction(() => {
      const link = db.prepare('SELECT * FROM task_links WHERE taskId=? AND root=?').get(taskId,root);
      return append({conversationId:link?.conversationId || null,root,taskId,kind,data});
    });
  }
  function events(id,root,{before=Number.MAX_SAFE_INTEGER,limit=100}={}) {
    if (!get(id,root)) return null;
    return db.prepare('SELECT * FROM events WHERE root=? AND (conversationId=? OR taskId IN (SELECT taskId FROM task_links WHERE conversationId=? AND root=?)) AND seq<? ORDER BY seq DESC LIMIT ?').all(root,id,id,root,before,limit).reverse().map(e=>({...e,data:JSON.parse(e.data)}));
  }
  function messages(id,root) {
    if (!get(id,root)) return [];
    return db.prepare("SELECT * FROM events WHERE conversationId=? AND root=? AND kind IN ('chat.user','chat.assistant') ORDER BY seq").all(id,root).map(e=>{
      const data=JSON.parse(e.data);
      return {id:e.id,seq:e.seq,role:e.kind==='chat.user'?'user':'assistant',content:data.message ?? data.reply ?? data.error ?? '',timestamp:e.at,taskId:e.taskId,source:data.source,requestId:data.requestId,
        ...(e.kind==='chat.assistant'?{task:data.task,toolsUsed:data.toolsUsed||[],toolEvidence:data.toolEvidence||[],provider:data.provider,model:data.model,approvalId:data.approvalId,statusCode:data.statusCode}: {})};
    });
  }
  function detail(id,root) {
    const conversation=get(id,root); if (!conversation) return null;
    const lastTask=db.prepare('SELECT taskId FROM events WHERE conversationId=? AND taskId IS NOT NULL ORDER BY seq DESC LIMIT 1').get(id)?.taskId || null;
    return {conversation,messages:messages(id,root),lastTaskId:lastTask};
  }
  function list(root) { return db.prepare('SELECT c.*, (SELECT count(*) FROM events e WHERE e.conversationId=c.id AND e.kind IN (\'chat.user\',\'chat.assistant\')) AS messageCount FROM conversations c WHERE root=? ORDER BY updatedAt DESC LIMIT 200').all(root); }
  function verify() {
    let previousHash=''; let count=0;
    for (const e of db.prepare('SELECT * FROM events ORDER BY seq').iterate()) {
      const row={id:e.id,conversationId:e.conversationId,root:e.root,taskId:e.taskId,kind:e.kind,at:e.at,data:e.data};
      const expected=crypto.createHash('sha256').update(previousHash+JSON.stringify(row)).digest('hex');
      if(e.previousHash!==previousHash||e.hash!==expected) return {valid:false,firstInvalidSequence:e.seq,checked:count};
      previousHash=e.hash; count++;
    }
    return {valid:true,checked:count,head:previousHash};
  }
  return {begin,finish,control,get,detail,list,events,verify,close:()=>db.close(),filename};
}
let singleton;
function getConversationStore() {
  if(!singleton) singleton=createConversationStore(process.env.TOM_HISTORY_DB || (process.env.NODE_TEST_CONTEXT ? path.join(os.tmpdir(),`tom-history-test-${process.pid}-${crypto.randomUUID()}.sqlite`) : path.join(__dirname,'../.tom-state/conversations.sqlite')));
  return singleton;
}
module.exports={createConversationStore,getConversationStore};
