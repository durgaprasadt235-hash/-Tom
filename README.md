TOM — Technology Orchestration & Management

An AI-native engineering workspace and governed control plane for managing, orchestrating, executing, verifying, and auditing engineering work.

TOM is being built to connect AI reasoning with the systems where software and data engineering work actually happens while preserving explicit project boundaries, human approvals, deterministic execution controls, verification, and evidence.

TOM is not intended to replace every engineering tool. Instead, TOM is intended to become the coordination and control layer across the engineering lifecycle.

Manage / Understand / Plan / Orchestrate / Govern / Execute / Verify / Evidence

## Why TOM Exists

Modern engineering work is fragmented across many systems: IDE, terminal, GitHub, CI/CD, cloud platforms, databases and data platforms, observability systems, deployment platforms, project-management systems, collaboration tools.

AI adds another layer capable of understanding requirements, generating code, diagnosing failures, and proposing technical actions. But connecting AI directly to engineering infrastructure creates important problems:

* What project is the AI authorized to access?
* What actions can it perform?
* Which actions require human approval?
* Can generated commands escape the project boundary?
* Can an agent modify files without authorization?
* How do we know an operation actually happened?
* How do we verify that the requested outcome works?
* How do we preserve evidence of what happened?

TOM exists to provide that control layer.

AI reasons -> TOM governs -> Registered tools execute -> TOM verifies -> Evidence establishes what happened.

## What TOM Is

TOM is designed around five closely related responsibilities.

### 1. Engineering Work Management

TOM maintains the operational state surrounding engineering work: projects, tasks, project context, task state, execution state, approvals, activity, environments, deployments, agents, integrations, verification, execution evidence.

TOM is not intended to recreate every capability of dedicated project-management systems. Platforms such as Linear, Jira, or similar systems can eventually connect to TOM. TOM's responsibility is the engineering state required to understand and execute work.

Project -> Task -> Plan -> Actions -> Approvals -> Executions -> Verification -> Evidence.

### 2. Engineering Execution

TOM connects reasoning to controlled engineering actions. Depending on available and authorized capabilities, engineering execution may include: project inspection, file operations, code modification, tests, builds, runtime management, browser interaction, Git operations, CI/CD operations, deployment, database operations, data-platform operations, cloud operations.

These capabilities are introduced incrementally and must pass through TOM's governance model.
### 3. Engineering Orchestration

A technical request often requires multiple dependent actions. For example, "Fix the login problem and verify the application." may eventually become: Understand Request -> Inspect Project -> Diagnose -> Propose Change -> Policy/Approval -> Modify -> Test/Build -> Run -> Runtime Verification -> Browser Verification -> Git Workflow -> CI -> Deployment -> Production Verification -> Evidence-backed Completion.

TOM's orchestration layer is responsible for coordinating these workflows while preserving task authority, dependencies, execution state, failures, and evidence.

### 4. Governance & Control

TOM does not treat AI reasoning as authorization. Consequential actions are governed through TOM's control plane. The central execution boundary is the Action Gateway.

User/Agent Intent -> Planner -> Proposed Action -> Action Gateway (Project Scope, Risk, Policy, Permission, Approval) -> Registered Tool -> Real System.

Actions can conceptually fall into risk classes such as: Read, Write, Command, External Write, Destructive.

The long-term rule is simple: AI proposes. TOM governs. Registered tools execute.

### 5. Verification & Evidence

TOM distinguishes between performing an action and proving the requested outcome. A successful command does not necessarily mean the application works. A running process does not necessarily mean the service is healthy. A successful deployment does not necessarily mean production behaves correctly. An AI statement does not prove that any external action occurred.

Therefore: Execution is not completion. Verification establishes completion.

Verification may eventually include: Code (tests/lint/build), Runtime (process/PID/port/HTTP health), Browser (DOM/screenshot/console/network), Git (branch/commit/remote state), CI (workflow/check status), Deployment (deployment status/URL), Data (schema/query/counts/quality), Infrastructure (actual resource state).

TOM should derive execution claims from tool evidence rather than model-generated assumptions.

## Core Operating Principles

* AI reasons; tools establish reality. Model output is reasoning, not proof that an external action occurred.
* AI proposes; TOM governs; tools execute. Models should not receive unrestricted operational authority.
* Execution is not completion. Requested outcomes should be verified whenever verification is technically possible.
* Project boundaries are enforced by code. Security boundaries must not depend only on prompts.
* Consequential actions require policy evaluation. Writes, commands, external changes, deployments, and destructive operations must follow explicit policies.
* Evidence over assumptions. TOM should report what actually happened.
* Connect rather than replace. TOM coordinates existing engineering systems instead of attempting to rebuild every engineering platform.
* Human authority remains explicit. Increasing autonomy must not bypass permissions, policies, or required approvals.
## Current Architecture

The current TOM implementation is a local-first engineering control-plane POC.

Primary path: USER -> TOM Web Workspace (`workspace/public`) -> Express Control Plane (`workspace/server.js`) -> Runtime Intent / Chat Planner / Task Authority -> ACTION GATEWAY -> VS Code Tools + Runtime Tools + Local Git Read Tools. Runtime Tools layer Policy + Process Manager + Probes. All bound to the Authorized Project, producing Execution Evidence -> Verification -> TOM Response.

AI reasoning currently operates as a separate reasoning path and does not itself establish execution.

## Current Implementation

TOM is currently strongest as a single-project governed local engineering execution system. It is not yet the complete platform described by the long-term product vision.

### Project Inspection

TOM can inspect an authorized project and obtain bounded project context: project tree inspection, controlled file reads, file analysis, VS Code diagnostics, project-aware context (`tom-context-v1`: tree + diagnostics + Git status/diff + selected files), local Git inspection. Verified in `workspace/agent.js`, `workspace/tools/context-builder.js`, `workspace/tools/tom-context.js`, `workspace/tools/git-tool.js`, `workspace/plugins/vscode/vscode-bridge.js`.

### Action Gateway

The Action Gateway (`workspace/tools/action-gateway.js`) is the central execution boundary for consequential TOM tools. Static registry uses `read` / `approved_write` risk levels only; unregistered tools cannot be invoked. This is one of TOM's core architectural foundations.

### Controlled File Modification

TOM supports approval-controlled project edits. Intended path: Read -> Propose Edit -> Approval -> Apply Edit -> Post-write Read -> Diagnostics/Verification. Only `vscode.file.apply_edit` can write, gated on a UUID, 5-minute TTL, single-use approval with source-hash stale-edit detection (`workspace/tools/edit-approval-store.js`, `patch-validator.js`, `tom-patch.js`, `post-edit-verification.js`). File operations remain restricted to the authorized project boundary.

### Controlled Terminal Execution

TOM currently does not provide unrestricted shell access. The terminal policy permits a deliberately narrow set of development operations: controlled forms of `npm test`, `npm run build`, `npm run lint`, `npm run dev`.

Verified nuance from `workspace/tools/command-policy.js` and `workspace/PHASE1.md`: exact-string match, `shell:false`, no argument appendage, no shell operators; target `package.json` must define the script (checked at propose and at approve). `npm run dev` is never executable via `terminal.run` — it is runtime-lifecycle only (`runtime.start`). Execution uses explicit process invocation rather than shell interpretation.

### Project Boundary Enforcement

TOM enforces a strict authorized-project boundary: relative-only working directories, rejection of traversal, rejection of arbitrary absolute paths, real-path validation, symlink containment, protected file/path rules (blocks `.git`, `.env*`, `node_modules`, `.vercel`, `.next`, `dist`, `build`, `coverage`, sensitive extensions). Verified in `workspace/agent.js` (`DROP_ROOT`, `BLOCKED_NAMES`, `BLOCKED_EXTENSIONS`). The POC remains bound to a specific authorized project (`/Users/tdurg/Projects/Drop` in `workspace/agent.js`, `projectId: drop` in `workspace/plugins/runtime/project-registry.js`) and has not yet been generalized into a true multi-project architecture.
### Approval-Controlled Execution

Consequential runtime and edit actions require explicit approval. Runtime approvals (`workspace/tools/runtime-controller.js`, default 5-minute expiry, 100-pending cap) bind to action + task + task revision + working directory + project/package state, expire, and are single-use (consumed on approve and reject); approve re-prepares the action and byte-compares, drifting to "Approved action is stale". Edit approvals additionally use source-state protection to prevent stale modifications.

### Runtime & Process Management

Phase 1 (`workspace/PHASE1.md`, requirements 1.1-1.37) introduced controlled local runtime management: command execution, process start/stop/restart, PID ownership, duplicate-process detection, port detection, development-server detection, HTTP health checks, runtime logs (bounded, in-memory), timeout, cancellation, process-group cleanup (SIGTERM then SIGKILL on the owned group, POSIX-only), runtime failure detection, restart/recovery behavior. TOM manages processes it owns (`workspace/tools/process-supervisor.js`, `shell:false, detached:true`) rather than accepting arbitrary system PIDs. Exactly one service is factory-configured (`serviceId: web`, `cwd: web`, port 5173, health `/`); additional services require trusted factory configuration, never chat input.

### Task Authority

TOM contains a real runtime task-state model (`workspace/tools/task-session.js`): IDLE, PLANNING, WAITING_FOR_APPROVAL, RUNNING, PAUSING, PAUSED, CANCELLING, CANCELLED, COMPLETED, FAILED. Task authority prevents stale approvals/actions from executing after task state changes. Current task state is primarily ephemeral/in-memory and is not yet a durable work-management system.

### Execution Evidence

Runtime operations return structured evidence (`workspace/tools/process-supervisor.js` `snapshot()`): execution identity, project/service identity, command, working directory, PID, timestamps, duration, execution state, exit code, signal, stdout, stderr, truncation flags, timeout/cancellation state, errors. Post-edit evidence via `workspace/tools/task-evidence-store.js`. This evidence model is implemented across several subsystems but has not yet been consolidated into one canonical persistent evidence schema.

### Local Git Inspection

Current Git capability is primarily read-oriented (`workspace/tools/git-tool.js` via `execFile`, no shell): status, branch, log, diff. Git write operations such as branch creation, commit, push, and remote pull-request workflows are future work.

## Current Capability Status

Implemented (verified in working tree): TOM Workspace/UI, Home, Command/Ask TOM, Project Inspection, Project Context (`tom-context-v1`), VS Code Inspection (bridge handshake/heartbeat, diagnostics/active-file/save-events only, no file contents from extension), Controlled File Writes, Action Gateway, Project Boundary Enforcement, Approval-Controlled Execution, Controlled Terminal, Command Policy, Runtime/Process Manager, PID/Port Tracking, Runtime Health, Runtime Logs, Timeout/Cancellation, Task Lifecycle, Execution Evidence (implemented/evolving), Local Git Read.

POC / Partial (verified): Projects (single `drop` project only), Engineering Work Management (in-memory activity tracker bounded to last 50 events, topology snapshot; no persistent audit), Orchestration Engine (deterministic chat planner + runtime intent grammar, not a general workflow engine), Verification Engine (post-edit verification + runtime probes, not a generalized verifier), Plugin/Connector Platform (catalog metadata only — `~33` manifest categories, every capability `executable: false`, `installed:false/enabled:false`; only the VS Code connector is live).

Planned (not executable — catalog or UI presence does not imply integration): Browser Automation (only a verified "Open App" link descriptor exists; no DOM/screenshot/console/network automation), Git Write Lifecycle, GitHub Live Connector, PR Workflow, CI Integration, Deployment Connector, Production Verification, Persistent Project Memory, Durable Task/Evidence Storage, Authentication, RBAC, Database Connectors, Cloud Connectors, Data Platform Connectors, Work Management Connectors, Observability Connectors, Multi-Agent Orchestration.

A capability appearing in the UI or plugin catalog does not mean the underlying integration is executable.
## Current End-to-End Capability

Strongest supported workflow today: User Request -> Understand Requested Change -> Inspect Authorized Project -> Read Relevant File -> Propose Controlled Edit -> Human Approval -> Apply Edit -> Post-write Verification -> VS Code Diagnostics -> Controlled Build/Test -> stdout/stderr/exit-code Evidence -> Evidence-backed Result.

This represents TOM's current core: controlled local engineering execution with human authority and real evidence.

## What TOM Cannot Yet Do End-to-End

Intended direction, not currently complete: Fix Bug -> Test -> Run -> Browser Verify -> Create Git Branch -> Commit -> Push -> Create GitHub PR -> Wait for CI -> Deploy -> Verify Production -> Update Work Item.

Missing or incomplete: generalized browser automation, Git write lifecycle, live GitHub execution, PR workflow, CI connector, deployment connector, production browser verification, executable project-management connector. These remain roadmap capabilities.

## Engineering Work Management

Long-term direction includes engineering work management, but TOM should not become a generic Jira/Linear replacement. TOM natively understands Project (Context, Tasks with Request/Plan/Actions/Dependencies/Approvals/Executions/Verification/Evidence, Runtime, Environments, Deployments, Agents, Integrations, Activity, History). Dedicated systems keep roadmaps, sprint/cycle management, large backlogs, customer feedback, org-wide issue tracking, and connect via controlled connectors eventually.

## Connector Architecture

TOM connects to external systems through a common connector/plugin architecture. Future domains: Development (IDE/VS Code, ACP environments), Source Control (Git, GitHub), Runtime (Terminal, Process Manager), Verification (Browser), Deployment platforms, Cloud (AWS/Azure/GCP), Databases (PostgreSQL, MongoDB, others), Data Platforms (Databricks, Snowflake, others), CI/CD (GitHub Actions, Jenkins, others), Observability (logs/metrics/monitoring), Work Management (Linear, Jira, similar), Collaboration systems.

The current plugin catalog (`workspace/plugins/manifests/`, `workspace/plugins/registry/plugin-registry.js` — "Catalog metadata only - no executable handlers") contains future-facing metadata for several of these categories. Catalog presence does not imply executable integration.

## Target Connector Contract

Before expanding integrations, connectors should converge on: Identity, Version, Capabilities, Authentication, Permissions, Actions, Input Schema, Output Schema, Risk Classification, Approval Policy, Health, Evidence, Audit Metadata. External systems should not require TOM's orchestration layer to contain vendor-specific execution logic.

## Target Control-Plane Model

Next foundation is a canonical persistent control-plane model: Project -> Task -> Action -> Approval -> Execution -> Evidence -> Verification. This should become the shared foundation for local tools, external connectors, future agents, and work-management integrations.

## Verification Model

Target generalized verification layer: Code (test/build), Runtime (PID/port/HTTP health), Browser (DOM/visual, console/network), Git (branch/commit), CI (checks/jobs), Deploy (URL/state) — all feeding Evidence. Each connector defines successful execution and required verification evidence.

## Future Multi-Agent Architecture

Multi-agent orchestration is future. TOM remains the authority above specialized agents (Software/Data/DevOps/Test/Cloud/Security agents propose; ACTION GATEWAY governs; registered connectors execute; evidence aggregates). Agents never receive unrestricted infrastructure authority. TOM owns project context, task decomposition, dependencies, policy, approvals, execution authority, evidence aggregation, final verification.

## Local and Cloud Boundaries

TOM separates privileged local execution (`workspace/`: terminal, filesystem, runtime/process management, local project access, VS Code integration) from its safe cloud surface (`cloud/`: static landing page, `/api/health`, `/api/status` with Neon database status probe only, fail-closed boundary verifier `scripts/verify-boundary.js`). Privileged local capabilities must not become remotely accessible merely because TOM has a cloud deployment. The cloud surface is not deployed yet. Future remote control must preserve explicit authorization and privilege boundaries.
## Current Technical Limitations

Single-Project Assumption: runtime tied to one authorized project (`DROP_ROOT`, `projectId: drop`). Must evolve into a generalized project/workspace abstraction.

Ephemeral State: task state, evidence, approvals, activity, runtime state live largely in memory. Durable persistence required before orchestration expansion.

Evidence Fragmentation: evidence across multiple runtime/tool structures. Canonical evidence contract required.

Approval Fragmentation: runtime and file-edit approvals are separate implementations; converge toward a unified authorization model.

Provider Coupling: working tree adds `workspace/providers/` (provider gateway + NVIDIA + Codex adapters); HEAD-committed server has no provider gateway, and `workspace/nvidia-router.js` ordered fallback remains the committed reasoning path. The untracked provider code is not committed and must not be cited as merged capability.

Identity & RBAC: project authorization exists; user/organization authorization does not yet exist as a complete architecture.

## Development Priority

CURRENT FOUNDATION: Phase 1 Local Execution & Runtime Control -> STANDARDIZE CONTRACTS -> PERSISTENCE -> GENERALIZE PROJECT MODEL -> COMPLETE LOCAL LOOP -> BROWSER VERIFICATION -> LOCAL GIT WRITE LIFECYCLE -> GITHUB -> CI/DEPLOYMENT -> WORK-MANAGEMENT INTEGRATION -> BROADER CONNECTORS -> MULTI-AGENT ORCHESTRATION -> ENTERPRISE TOM.

Identity and authorization design should begin before privileged external-write connectors.
Do not yet build: dozens of executable connectors, unrestricted cloud operations, unrestricted database writes, complex multi-agent systems, agent marketplaces, full Jira/Linear replacement, broad enterprise dashboards, org-wide analytics, generalized autonomous production operations.

## Immediate Engineering Priorities

1. Canonical Control-Plane Contracts: Project, Task, Action, Tool, Approval, Execution, Evidence, Verification.
2. Durable Persistence: projects, tasks, task events, actions, approvals, executions, evidence, verification results, audit history.
3. Generalized Project Abstraction: remove project-specific assumptions, preserve security guarantees.
4. Complete Local Engineering Loop: Inspect->Diagnose->Propose->Approve->Modify->Test/Build->Run->Browser Verify->Evidence.
5. First External Lifecycle Integration: Branch->Diff->Commit->Push->PR->Remote Verification under the same contracts.

## Phase 1 — Local Execution & Runtime Control

Phase 1 established the controlled local execution foundation (requirements 1.1-1.37 per `workspace/PHASE1.md`): terminal connector, command execution, boundary enforcement, risk classification, gateway integration, approval flow, allow/deny policy, timeout/cancellation, stdout/stderr capture, exit-code handling, process manager, start/stop/restart, PID tracking, duplicate detection, port detection, dev-server detection, health checks, log collection, error detection, tool evidence, failure/recovery, security tests, integration tests, end-to-end acceptance, regression coverage, documentation checkpoint, completion review.

The repository contains substantial implementation and committed test coverage for this phase. The working tree is currently dirty (modified server/UI/tests plus untracked `workspace/providers/`), so a fresh test run is required before declaring the current checkout Verified Complete.
## Testing

Tests cover: project boundary enforcement, command policy, command injection resistance, terminal execution, timeout behavior, process-group cleanup, process ownership, runtime lifecycle, port conflicts, runtime recovery, approval expiration, approval replay prevention, task lifecycle, controlled edits, source-state validation, project inspection, HTTP integration, cloud privilege boundaries. A feature is not complete merely because implementation code or UI exists.

## Security Model

Default Deny; No Arbitrary Shell (`shell:false`); Authorized Project Boundary; Symlink-Aware Containment; Owned Process Model; Approval Binding; Stale-State Protection; External Writes Require Stronger Controls.

## TOM Product Direction

TOM combines: Engineering Work State + AI & Tool Orchestration + Governed Engineering Execution + Verification + Evidence & Audit.

Target experience: Give TOM an engineering objective and let it coordinate the authorized workflow — Understand->Inspect->Plan->Approve->Modify->Test/Build->Run->Verify->Git/CI->Deploy->Production Verify->Evidence-backed Completion — while preserving human authority, security boundaries, verification, and evidence. Current maturity: working engineering control-plane POC; strongest area governed local execution and runtime control; priority is standardize/persist control-plane model before expanding connectors; next milestone is a fully governed local loop with browser verification and durable evidence.

TOM — Technology Orchestration & Management. Engineering intelligence should be able to act. Engineering systems should remain in control.
## Local Setup, Run, Environment, and Developer Instructions (preserved from existing README)

Local developer deployment only: run on a developer machine against a single authorized project directory on the same filesystem. Working directory: `workspace/`. Server entry: `node server.js` (Express app; default port 3001, override with `PORT`; serves `workspace/public`). VS Code extension: run the local bridge in development mode (`--extensionDevelopmentPath`) against the same machine; the extension reports workspace folders, active file, diagnostics, and save events only — never file contents.

Environment (names only; values never committed): `NVIDIA_API_KEY`, `PORT`, `TOM_RUNTIME_WEB_PORT` (managed `web` service port, default 5173), `TOM_DEFAULT_PROVIDER`, `TOM_CODEX_TIMEOUT_MS`, `TOM_MODEL_BASE_URL` (tests/stubs only), `TOM_ATTACHMENT_DIR`, `DATABASE_URL` (cloud Neon probe only).

Regression (from `workspace/PHASE1.md`): `node --test workspace/tests/`, `cd cloud && node --test tests/`, `cd cloud && npm run build` (fail-closed boundary verifier). Cloud deploy: Vercel Root Directory `cloud`, build `npm run build`, output `public`, install `npm install`.
