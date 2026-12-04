'use strict';
function mountConversationAPI(app,{store,workspaceRoot,taskStore,allowLocal}) {
  function guard(req,res,next) {
    res.removeHeader('Access-Control-Allow-Origin'); res.setHeader('Cache-Control','no-store');
    if(!allowLocal(req)) return res.status(403).json({error:'History requires a same-origin local client'});
    next();
  }
  const root=()=>workspaceRoot.getOperationWorkspaceContext().root;
  app.use('/api/conversations',guard);
  app.use((req,res,next)=>require('./conversation-audit-context').context.run({receipt:null},next));
  app.get('/api/conversations',(_req,res)=>res.json({conversations:store.list(root())}));
  app.get('/api/conversations/:id', (req,res)=>{
    const detail=store.detail(req.params.id,root()); if(!detail)return res.status(404).json({error:'Conversation unavailable in this workspace'});
    const live=detail.lastTaskId&&taskStore.get(detail.lastTaskId);
    return res.json({...detail,liveTask:live&&taskStore.isBoundToWorkspace(detail.lastTaskId,workspaceRoot.getOperationWorkspaceContext().generation)?taskStore.view(detail.lastTaskId):null});
  });
  app.get('/api/conversations/:id/audit',(req,res)=>{
    const limit=Math.min(200,Math.max(1,Number(req.query.limit)||100));
    const before=Number(req.query.before)||Number.MAX_SAFE_INTEGER;
    const events=store.events(req.params.id,root(),{before,limit});
    if(!events)return res.status(404).json({error:'Conversation unavailable in this workspace'});
    res.json({events,nextBefore:events.length===limit?events[0].seq:null,integrity:store.verify()});
  });
  app.post('/api/conversations/:id/controls',(req,res)=>{
    if(!store.get(req.params.id,root()))return res.status(404).json({error:'Conversation unavailable'});
    const allowed=new Set(['listen','pauseMic','resumeMic','mute','unmute','hide','newConversation','showHistory','continueConversation']);
    if(!allowed.has(req.body.action))return res.status(400).json({error:'Unknown manual control'});
    const detail=store.detail(req.params.id,root());
    store.control(root(),detail.lastTaskId,'ui.control',{action:req.body.action,source:req.body.surface||'workspace',provenance:'client-reported'});
    res.json({recorded:true});
  });
  app.get('/api/conversations/:id/export',(req,res)=>{
    const detail=store.detail(req.params.id,root());if(!detail)return res.status(404).json({error:'Conversation unavailable in this workspace'});
    const all=[];let before=Number.MAX_SAFE_INTEGER;
    for(;;){const page=store.events(req.params.id,root(),{before,limit:1000});if(!page.length)break;all.unshift(...page);before=page[0].seq;}
    res.setHeader('Content-Disposition',`attachment; filename="tom-conversation-${detail.conversation.id}.json"`);
    res.json({...detail,events:all,integrity:store.verify(),exportedAt:new Date().toISOString(),note:'Historical task/approval records are evidence, not executable authority.'});
  });
  // Audit manual task controls before execution and persist the resulting task view.
  app.use((req,res,next)=>{
    const control=req.method==='POST'&&req.path.match(/^\/task\/([^/]+)\/(pause|resume|stop|edit)$/);
    const chat=req.method==='POST'&&req.path==='/chat';
    if(!control&&!chat)return next();
    if(!allowLocal(req))return res.status(403).json({error:'Conversation actions require a same-origin local client'});
    if(control) {try{store.control(root(),control[1],`task.${control[2]}.requested`,{source:req.body.surface||'workspace',instruction:req.body.instruction||null});}catch(e){return res.status(503).json({error:'Audit storage unavailable; action not started'});}}
    const original=res.json.bind(res); let completed=false;
    res.json=payload=>{
      try {
        if(chat&&res.locals.historyReceipt){
          const receipt=res.locals.historyReceipt;
          store.finish(receipt,payload,res.statusCode); completed=true;
          payload={...payload,conversation:receipt.conversation,audit:{recorded:true,requestId:receipt.requestId}};
        }
        if(control)store.control(root(),control[1],`task.${control[2]}.result`,{statusCode:res.statusCode,...payload});
      } catch(e) {res.status(503);payload={...payload,error:'History write failed. Inspect the task before retrying any action.',audit:{recorded:false}};}
      return original(payload);
    };
    res.on('close',()=>{
      if(chat&&!completed&&res.locals.historyReceipt){const r=res.locals.historyReceipt;try{store.control(r.root,r.taskId,'transport.closed',{requestId:r.requestId,source:r.source});}catch(e){console.error('TOM history write failed:',e.message);}}
    });
    next();
  });
}
module.exports={mountConversationAPI};
