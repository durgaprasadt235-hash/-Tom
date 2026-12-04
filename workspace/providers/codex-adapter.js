'use strict';

/**
 * OpenAI Codex CLI Provider Adapter (Phase 2.1)
 *
 * Wraps `codex exec` behind the Provider Gateway interface:
 *   checkHealth()              — binary reachability (never leaks auth/env)
 *   generateChat()             — streaming JSONL exec run, prompt on stdin
 *   generatePatchProposal()    — same run with --output-schema, validated here
 *
 * Security invariants (TOM stays authoritative):
 *   - cwd is resolved through command-policy.resolveCwd, so traversal,
 *     absolute paths, and symlink escapes all fail closed BEFORE spawn.
 *   - Every run is sandboxed read-only (`--sandbox read-only`; resumed runs
 *     get the equivalent config override because `resume` has no --sandbox
 *     flag). The spawned process cwd is pinned to the resolved directory.
 *   - Cancellation is AbortSignal-driven: abort or timeout sends SIGTERM to
 *     the child, which terminates it cleanly (verified).
 *   - Patch output is re-validated against schemas/patch-proposal.schema.json
 *     here; server.js still runs patch-validator + approval gates downstream.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { resolveCwd } = require('../tools/command-policy');
const { getWorkspaceRoot } = require('../agent');

const SCHEMA_PATH = path.join(__dirname, 'schemas', 'patch-proposal.schema.json');
const PATCH_SCHEMA = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));

// TOM-style defaults: bounded, deterministic, fail-closed.
const DEFAULT_TIMEOUT_MS = Number(process.env.TOM_CODEX_TIMEOUT_MS) > 0
  ? Number(process.env.TOM_CODEX_TIMEOUT_MS)
  : 180000;
const HEALTH_TIMEOUT_MS = 5000;
const STDERR_TAIL_LIMIT = 2000;

function renderPrompt(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error('messages must be a non-empty array');
  }
  const rendered = messages.map((entry) => {
    const role = String(entry && entry.role ? entry.role : 'user').toUpperCase();
    const content = entry && entry.content != null ? String(entry.content) : '';
    return role + ':\n' + content;
  }).join('\n\n');
  if (!rendered.trim()) {
    throw new Error('messages produced an empty prompt');
  }
  return rendered;
}

function abortError() {
  const error = new Error('codex exec aborted');
  error.name = 'AbortError';
  return error;
}

/**
 * Minimal schema-driven validator for the patch-proposal contract. The schema
 * file stays the single source of truth for limits (min/max length, item
 * counts, additionalProperties), so a schema change flows straight through.
 * Returns an array of human-readable problems; empty means valid.
 */
function patchProposalProblems(data) {
  const problems = [];
  const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isObject(data)) return ['output is not a JSON object'];

  const top = PATCH_SCHEMA;
  for (const requiredKey of top.required || []) {
    if (!Object.hasOwn(data, requiredKey)) problems.push(`missing required key "${requiredKey}"`);
  }
  if (top.additionalProperties === false) {
    for (const key of Object.keys(data)) {
      if (!Object.hasOwn(top.properties || {}, key)) problems.push(`unexpected key "${key}"`);
    }
  }

  const editsSpec = top.properties && top.properties.edits;
  if (editsSpec && Object.hasOwn(data, 'edits')) {
    const edits = data.edits;
    if (!Array.isArray(edits)) {
      problems.push('"edits" must be an array');
    } else {
      if (typeof editsSpec.minItems === 'number' && edits.length < editsSpec.minItems) {
        problems.push(`"edits" has ${edits.length} items, minimum is ${editsSpec.minItems}`);
      }
      if (typeof editsSpec.maxItems === 'number' && edits.length > editsSpec.maxItems) {
        problems.push(`"edits" has ${edits.length} items, maximum is ${editsSpec.maxItems}`);
      }
      const itemSpec = editsSpec.items || {};
      edits.forEach((edit, index) => {
        if (!isObject(edit)) {
          problems.push(`edits[${index}] is not an object`);
          return;
        }
        for (const requiredKey of itemSpec.required || []) {
          if (!Object.hasOwn(edit, requiredKey)) problems.push(`edits[${index}] missing "${requiredKey}"`);
        }
        if (itemSpec.additionalProperties === false) {
          for (const key of Object.keys(edit)) {
            if (!Object.hasOwn(itemSpec.properties || {}, key)) problems.push(`edits[${index}] unexpected key "${key}"`);
          }
        }
        for (const [key, propSpec] of Object.entries(itemSpec.properties || {})) {
          if (!Object.hasOwn(edit, key)) continue;
          const value = edit[key];
          if (propSpec.type === 'string') {
            if (typeof value !== 'string') {
              problems.push(`edits[${index}].${key} is not a string`);
              continue;
            }
            if (typeof propSpec.minLength === 'number' && value.length < propSpec.minLength) {
              problems.push(`edits[${index}].${key} is shorter than minLength ${propSpec.minLength}`);
            }
            if (typeof propSpec.maxLength === 'number' && value.length > propSpec.maxLength) {
              problems.push(`edits[${index}].${key} exceeds maxLength ${propSpec.maxLength}`);
            }
          }
        }
      });
    }
  }
  return problems;
}
class CodexAdapter {
  constructor(options = {}) {
    this.name = 'codex-cli';
    this.bin = options.bin || 'codex';
    this.root = options.root || getWorkspaceRoot();
    this.schemaPath = options.schemaPath || SCHEMA_PATH;
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
    // Session/thread ids observed on previous runs, so callers can continue a
    // conversation with `codex exec resume <threadId>` instead of starting over.
    this.lastThreadId = null;
  }

  /**
   * Reachability check: does the `codex` binary respond to --version?
   * Only binary presence/version is reported — never auth material or env.
   */
  async checkHealth() {
    try {
      const version = await this._runVersion();
      return {
        provider: this.name,
        configured: true,
        available: true,
        status: 'configured',
        version
      };
    } catch {
      return {
        provider: this.name,
        configured: false,
        available: false,
        status: 'missing_binary'
      };
    }
  }

  async generateChat(messages, options = {}) {
    return this._run(messages, options, { patchProposal: false });
  }

  async generatePatchProposal(messages, options = {}) {
    return this._run(messages, options, { patchProposal: true });
  }

  _runVersion() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      };
      const child = spawn(this.bin, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch { /* already gone */ }
        finish(new Error('codex --version timed out'));
      }, HEALTH_TIMEOUT_MS);
      child.on('error', (error) => finish(new Error('codex CLI unavailable: ' + error.message)));
      child.stdout.on('data', (chunk) => { stdout += String(chunk); });
      child.on('close', (code) => {
        if (code === 0 && stdout.trim()) finish(null, stdout.trim().slice(0, 120));
        else finish(new Error('codex --version exited with code ' + code));
      });
    });
  }

  _buildArgs({ cwd, model, patchProposal, threadId, lastMessageFile }) {
    const args = ['exec'];
    if (threadId) {
      // `exec resume` has no --sandbox/--cd flags: directory containment comes
      // from the spawn cwd (below) and read-only sandboxing from the config
      // override, which resume DOES accept.
      args.push('resume', String(threadId), '--json', '--config', 'sandbox_mode="read-only"');
    } else {
      args.push('--sandbox', 'read-only', '--json', '--cd', cwd);
    }
    if (patchProposal) args.push('--output-schema', this.schemaPath);
    if (lastMessageFile) args.push('--output-last-message', lastMessageFile);
    if (model) args.push('--model', String(model));
    // Prompt is always streamed on stdin ("-") — never on argv, where other
    // processes could observe it.
    args.push('-');
    return args;
  }

  async _run(messages, options, { patchProposal }) {
    // FAIL CLOSED first: rejects traversal, absolute paths, missing dirs, and
    // symlink escapes before any process is spawned.
    const cwd = resolveCwd(this.root, options.cwd || '.');
    const prompt = renderPrompt(messages);
    const signal = options.signal;
    if (signal && signal.aborted) throw abortError();

    const threadId = options.threadId ? String(options.threadId) : null;
    const model = options.model ? String(options.model) : null;
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : this.timeoutMs;

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-codex-'));
    const lastMessageFile = path.join(workDir, 'last-message.txt');

    try {
      const args = this._buildArgs({ cwd, model, patchProposal, threadId, lastMessageFile });
      const outcome = await this._spawnRun(args, cwd, prompt, signal, timeoutMs, lastMessageFile);
      const content = outcome.content;
      if (!content) {
        throw new Error('codex exec produced no output' + (outcome.stderr ? ': ' + outcome.stderr : ''));
      }

      if (patchProposal) {
        let parsed;
        try {
          parsed = JSON.parse(content);
        } catch {
          throw new Error('Codex patch proposal rejected: model output was not valid JSON');
        }
        const problems = patchProposalProblems(parsed);
        if (problems.length) {
          throw new Error('Codex patch proposal rejected: ' + problems.join('; '));
        }
      }

      if (outcome.threadId) this.lastThreadId = outcome.threadId;
      return {
        provider: this.name,
        model,
        content,
        // A resumed conversation keeps the requested thread id; a fresh run
        // adopts the id reported by `thread.started`.
        threadId: threadId || outcome.threadId || null
      };
    } finally {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  }

  _spawnRun(args, cwd, prompt, signal, timeoutMs, lastMessageFile) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let aborted = false;
      let timedOut = false;
      let stdoutBuffer = '';
      let stderrTail = '';
      let lastAgentMessage = null;
      let threadId = null;

      const child = spawn(this.bin, args, {
        cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env
      });

      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGTERM'); } catch { /* already gone */ }
      }, timeoutMs);

      const onAbort = () => {
        aborted = true;
        try { child.kill('SIGTERM'); } catch { /* already gone */ }
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      const cleanup = () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
      };

      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(value);
      };

      const parseStream = () => {
        let newlineIndex;
        while ((newlineIndex = stdoutBuffer.indexOf('\n')) !== -1) {
          const line = stdoutBuffer.slice(0, newlineIndex).trim();
          stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
          if (!line) continue;
          let parsed;
          try { parsed = JSON.parse(line); } catch { continue; }
          if (parsed && parsed.type === 'thread.started' && parsed.thread_id) {
            threadId = String(parsed.thread_id);
          }
          if (parsed && parsed.type === 'item.completed' && parsed.item && parsed.item.type === 'agent_message'
              && typeof parsed.item.text === 'string' && parsed.item.text.trim()) {
            lastAgentMessage = parsed.item.text;
          }
        }
      };

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdoutBuffer += chunk;
        parseStream();
      });
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + String(chunk)).slice(-STDERR_TAIL_LIMIT);
      });

      child.on('error', (error) => {
        finish(new Error('codex CLI unavailable: ' + error.message));
      });

      child.stdin.on('error', () => { /* EPIPE when codex exits early — surfaced via close */ });
      child.stdin.end(prompt);

      child.on('close', (code, killSignal) => {
        parseStream();
        if (aborted || (signal && signal.aborted)) {
          const error = abortError();
          if (signal && signal.reason instanceof Error) error.cause = signal.reason;
          finish(error);
          return;
        }
        if (timedOut) {
          finish(new Error('codex exec timed out after ' + timeoutMs + 'ms'));
          return;
        }
        if (code !== 0 && !lastAgentMessage) {
          finish(new Error(
            'codex exec failed (exit ' + code + (killSignal ? ', signal ' + killSignal : '') + ')'
            + (stderrTail ? ': ' + stderrTail.trim() : '')
          ));
          return;
        }
        // --output-last-message fallback: authoritative final text when the
        // JSONL stream carried no agent_message item.
        let fallback = null;
        try {
          if (fs.existsSync(lastMessageFile)) {
            const raw = fs.readFileSync(lastMessageFile, 'utf8').trim();
            if (raw) fallback = raw;
          }
        } catch { /* fallback optional */ }
        finish(null, {
          content: lastAgentMessage || fallback,
          threadId,
          stderr: stderrTail.trim()
        });
      });
    });
  }
}

module.exports = CodexAdapter;

