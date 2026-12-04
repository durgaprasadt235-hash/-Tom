# Jarvis functionality integrated into TOM

Canonical application: `/Users/tdurg/Projects/Tom`, connected to
`https://github.com/durgaprasadt235-hash/-Tom`.
The older `/Users/tdurg/Projects/Tom-Workspace` is a standalone predecessor;
TOM already contains its evolved workspace server. The imported source is
`/Users/tdurg/Projects/Jarvis`. Its application identity was already TOM.

## Start

From the canonical TOM directory:

```sh
npm run setup  # needed on a fresh checkout
npm start
```

The workspace remains at `http://localhost:3001/`. Select **Voice assistant**
to open `/assistant/`; its **TOM workspace** link returns to the dashboard.
Use a real Chrome or Edge window for microphone support. Initialisation and
microphone/camera permissions are controlled by the user.

The root launcher loads the existing `workspace/.env`, binds to loopback,
and honours `PORT`. It builds the assistant before starting the workspace.
Existing `node workspace/server.js` workflows remain available; build the
assistant once first. From inside `workspace/`, the existing server command
continues to load that directory's configuration as before.

## Architecture and conflicts resolved

- Existing `workspace/` remains the canonical Express application: providers,
  projects, files, plugins, task lifecycle, approvals and execution gateway.
- Imported `assistant/` retains the React/Three.js holographic UI, wake word,
  speech, camera/gesture interface, audio, panels, blades and Claude/MCP bridge.
  Its license and original documentation remain included.
- Default `workspace` backend sends assistant questions and bounded history to
  the existing `/chat` endpoint. It creates tasks through `/task`, preserves the
  task ID for approval continuations, and sends interruption to the task stop
  endpoint as well as aborting the browser request. Existing approval policy is
  applied by TOM. Replies arrive as a complete response, rather than streamed
  tokens, because this is the existing workspace API contract.
- Both interfaces use the same server and provider settings, but on-screen
  conversation transcripts are currently local to each interface. This change
  does not synchronise the dashboard transcript with the voice transcript.
- Default workspace mode uses browser speech (or the existing optional local
  speech engine). Claude-specific MCP panels, model camera requests, browser
  automation and premium bridge speech remain available in bridge mode;
  they have not been reimplemented as workspace gateway tools.
- Optional original bridge mode: run `npm start` from inside `assistant/`.
  This explicitly selects the Claude bridge and starts the assistant dev server.
  Follow the imported README for Claude login and optional services. This mode
  has its own agent session and permission gate, separate from workspace tasks.
- Nested Vite base and audio/hand-runtime asset paths now use `/assistant/`.
  Build copies the hand-tracking runtime from the locked dependency.
- Root `package.json` supplies unified setup/build/start commands. Frontend ESM
  dependencies stay isolated from the existing CommonJS workspace dependencies.

## Preservation and rollback

Work is on branch `integrate-jarvis-into-tom`. Existing TOM had substantial
uncommitted changes and untracked provider/project/task files before this work.
Those changes were preserved. No remote push was performed and the original
Jarvis and Tom-Workspace directories were not edited.

Private source backups, including existing local configuration/state but
excluding dependencies, Git internals, build outputs, virtual environments and
models, are saved in the continuation chat directory under:

`work/backups/Tom-before-merge.tar.gz`
`work/backups/Jarvis-before-merge.tar.gz`

Do not restore the whole backup over newer work. To reverse this integration,
remove only the new root package/scripts, `assistant/`, the new assistant mount
and test, the `mountAssistant` call in `workspace/server.js`, and the Voice
assistant link in `workspace/public/index.html`. Preserve all other pre-existing
workspace changes. Integration edits are left uncommitted so they do not sweep
unrelated existing work into a commit.

## Validation limits

The production build and focused adapter/static routing tests must pass.
The real-server adapter test stubs only the model provider; it exercises actual
TOM task creation, chat routing and authoritative task response handling.
Microphone, camera, model downloads, Claude login, live NVIDIA/Codex answers and
optional external services require user environment validation.

Baseline full workspace suite: 384 tests, 375 passed, 9 failed before integration.
Failures involve command stylesheet coverage and process lifecycle/readiness.
A later concurrent run had 385 tests, 374 passed, 11 failed, with a different
set of runtime timing failures. Final serial run: 385 tests, 380 passed, 5 failed. Remaining failures concern stylesheet coverage, two crash/readiness checks, and two terminal process evidence/timeout checks. No broad all-tests-pass claim is made.

Final serial validation completed: **380 of 385 workspace tests passed**. All four new integration tests passed (three assistant adapter tests plus the static mount test). The workspace suite still has five failures; it is not green. No production provider, camera or microphone claim is implied by the stubbed-provider test.
