# TOM — Current Architecture & Implementation State

This document is the evidence-based source of truth for TOM's current
implementation state, architectural boundaries, known limitations, and
immediate engineering direction.

The root [README](../README.md) remains the broader TOM project/product
documentation containing the complete product vision, diagrams, flows, setup
information, historical context, and broader roadmap.

This document answers a different question:

**What is TOM actually capable of today, and what architectural foundation
should be built next?**

## TOM Definition

TOM — Technology Orchestration & Management — is an AI-native engineering
workspace and governed control plane for managing, orchestrating, executing,
verifying, and auditing engineering work.

TOM is intended to become the coordination and control layer across the
engineering lifecycle.

    Manage
      ↓
    Understand
      ↓
    Plan
      ↓
    Orchestrate
      ↓
    Govern
      ↓
    Execute
      ↓
    Verify
      ↓
    Evidence

AI reasons → TOM governs → Registered tools execute → TOM verifies →
Evidence establishes what happened.

## TOM Product Model

TOM is designed around five closely related responsibilities.

### 1. Engineering Work Management

TOM maintains the operational engineering state required for execution and
orchestration: projects, tasks, project context, task state, execution state,
approvals, activity, environments, deployments, agents, integrations,
verification, evidence.

TOM should understand engineering work state. TOM should NOT become a generic
Jira or Linear replacement. Linear, Jira, and similar systems can eventually
connect through controlled connectors for deeper backlog, sprint, roadmap, and
issue-management functionality.

    Project → Task → Plan → Actions → Approvals → Executions → Verification → Evidence

### 2. Engineering Execution

TOM connects reasoning to controlled engineering actions. Current and future
domains may include: project inspection, controlled file operations, code
modification, tests, builds, runtime, browser verification, Git, CI/CD,
deployment, databases, data platforms, cloud systems.

Current capabilities versus future capabilities are distinguished in the
Current Capability Status section below.
### 3. Engineering Orchestration

TOM's orchestration layer is responsible for coordinating multi-step technical
workflows while preserving task authority, dependencies, execution state,
failures, and evidence. The conceptual workflow is:

    Request → Understand → Inspect → Diagnose → Plan → Propose →
    Policy / Approval → Execute → Verify → Evidence

Generalized autonomous orchestration does not currently exist. Current
orchestration remains partial: a deterministic chat planner and a conservative
runtime-intent grammar route requests to read or approval-gated tools. It is
not a general workflow engine.

### 4. Governance & Control

TOM does not treat AI reasoning as authorization. The central execution
boundary is the Action Gateway.

    Intent
      ↓
    Planner
      ↓
    Proposed Action
      ↓
    Action Gateway
    ├── Project Scope
    ├── Risk
    ├── Policy
    ├── Permission
    └── Approval
      ↓
    Registered Tool
      ↓
    Real System

AI proposes. TOM governs. Registered tools execute.

### 5. Verification & Evidence

Execution is not completion. Verification establishes completion.

Verification domains, conceptually:

- Code → test / build / lint (partially implemented: controlled test, build,
  lint commands with stdout/stderr/exit-code evidence)
- Runtime → PID / port / HTTP health (implemented via owned-process probes)
- Browser → DOM / visual / console / network (future work)
- Git → branch / commit / remote (read side implemented; write side future)
- CI → checks / jobs (future work)
- Deployment → URL / state (future work)
- Data → schema / query / counts / quality (future work)
- Infrastructure → actual resource state (future work)

TOM derives execution claims from tool evidence rather than model-generated
assumptions.

## Current TOM Architecture

The current TOM implementation is a local-first engineering control-plane POC.

    USER
      ↓
    TOM Web Workspace (workspace/public)
      ↓
    Express Control Plane (workspace/server.js)
      ↓
    Runtime Intent / Chat Planner / Task Authority
      ↓
    ACTION GATEWAY
      ↓
    ┌───────────────┬────────────────┬────────────────┐
    │               │                │                │
    VS Code Tools   Runtime Tools    Local Git Read   │
    │               │                │                │
    │               ├─ Policy        │                │
    │               ├─ Process       │                │
    │               │  Manager       │                │
    │               └─ Probes        │                │
    │                                │                │
    └───────────────┬────────────────┴────────────────┘
                    ↓
           Authorized Project
                    ↓
           Execution Evidence
                    ↓
              Verification
                    ↓
              TOM Response

AI reasoning operates as a separate reasoning path and does not itself
establish execution.
## Current Implementation

TOM is currently strongest as a single-project governed local engineering
execution system. It is not yet the complete platform described by the
long-term product vision.

### Project Inspection

Current implementation includes: project tree inspection, controlled file
reads, file analysis, VS Code diagnostics, project-aware context
(`tom-context-v1`: tree plus diagnostics plus Git status/diff plus selected
files), and local Git inspection. See `workspace/agent.js`,
`workspace/tools/context-builder.js`, `workspace/tools/tom-context.js`,
`workspace/tools/git-tool.js`, and `workspace/plugins/vscode/vscode-bridge.js`.

### Action Gateway

The Action Gateway (`workspace/tools/action-gateway.js`) is the central
execution boundary for consequential TOM tools. The static registry uses the
currently implemented risk semantics (`read` and `approved_write`); anything
else is rejected and unregistered tools cannot be invoked.

### Controlled File Modification

The verified flow is:

    Read → Propose Edit → Approval → Apply Edit → Post-write Read →
    Diagnostics / Verification

Only `vscode.file.apply_edit` can write, gated on an approval with a UUID,
expiration, single-use consumption, and source-hash stale-edit detection (see
`workspace/tools/edit-approval-store.js`, `workspace/tools/patch-validator.js`,
`workspace/tools/tom-patch.js`, `workspace/tools/post-edit-verification.js`).
File operations remain restricted to the authorized project boundary.

### Controlled Terminal Execution

TOM does NOT currently expose arbitrary shell execution. The terminal policy
permits a deliberately narrow set of development operations: controlled forms
of `npm test`, `npm run build`, `npm run lint`, and managed runtime startup.
Execution uses exact-string matching with `shell:false`, no argument
appendage, no shell operators, and the target `package.json` must define the
script (checked at propose time and again at approve time). See
`workspace/tools/command-policy.js` and `workspace/PHASE1.md`.

Important: `npm run dev` is NOT a generic `terminal.run` command. It belongs
to managed runtime lifecycle execution (`runtime.start`) only.

### Project Boundary Enforcement

Enforced controls include: relative working directories only, rejection of
traversal segments, rejection of arbitrary absolute paths, real-path
validation, symlink containment, and protected file/path rules (including
`.git`, `.env*`, `node_modules`, and sensitive extensions). See
`workspace/agent.js` (`PROJECT_ROOT`/`DROP_ROOT`, `BLOCKED_NAMES`,
`BLOCKED_EXTENSIONS`) and `workspace/tools/project-config.js`.

The authorized project root is governed configuration: `TOM_PROJECT_ROOT`
(or `TOM_PROJECTS_JSON` for registered projects), defaulting to
`~/Projects/Drop`. Users can also connect an existing project folder from
their file storage (`POST /projects/connect`) or create a new project folder
from TOM itself (`POST /projects/create` with a parent folder and folder
name); TOM validates the target, registers the project durably, activates
it, and audits the registration. The current implementation still operates
on one active authorized project at a time and has not yet been generalized
into a true multi-project platform.

### Approval-Controlled Execution

Consequential runtime and edit actions require explicit approval. Runtime
approvals bind to the prepared action (tool plus command plus working
directory plus project/package state) with expiration and single-use
consumption; approving re-prepares the action and rejects on drift. Edit
approvals additionally use source-state protection to prevent stale
modifications. Runtime and file-edit approval mechanisms are currently
separate implementations (see Current Limitations: approval fragmentation).
### Runtime & Process Management

Phase 1 (`workspace/PHASE1.md`) introduced controlled local runtime
management: command execution, process start, process stop, process restart,
PID ownership, duplicate-process detection, port detection, development-server
detection, HTTP health checks, runtime logs, timeout, cancellation,
process-group cleanup, runtime failure detection, and restart/recovery
behavior. See `workspace/tools/process-supervisor.js` (owned detached groups,
`shell:false`) and `workspace/tools/runtime-controller.js`.

TOM manages processes it owns rather than accepting arbitrary system PIDs.
Exactly one service is factory-configured (`serviceId: web`); additional
services require trusted factory configuration, never chat input.

### Task Authority

TOM contains a real runtime task-state model
(`workspace/tools/task-session.js`) with the states IDLE, PLANNING,
WAITING_FOR_APPROVAL, RUNNING, PAUSING, PAUSED, CANCELLING, CANCELLED,
COMPLETED, and FAILED. Task authority prevents stale approvals and stale
actions from executing after task state changes.

This is currently operational task authority, not a complete persistent
project-management backend: task state is primarily ephemeral/in-memory.

### Execution Evidence

Runtime operations return structured evidence (execution identity,
project/service identity, command, working directory, PID, timestamps,
duration, execution state, exit code, signal, stdout, stderr, truncation
flags, timeout/cancellation state, errors). Post-edit evidence is recorded
separately (see `workspace/tools/task-evidence-store.js`).

Evidence currently exists across several subsystems and is not yet unified
into one canonical persistent schema.

### Local Git Inspection

Current Git capability is read-oriented (`workspace/tools/git-tool.js`, fixed
argument arrays via `execFile`, no shell): status, branch, log, diff.

Future work — branch creation, commit, push, pull-request workflows, and
remote verification — is not currently operational and must not be assumed
from read-tool presence.

## Current Capability Status

### Implemented / Verified in Current Repository

TOM Workspace/UI, Home, Command/Ask TOM, Project Inspection, Project Context,
VS Code Inspection, Controlled File Writes, Action Gateway, Project Boundary
Enforcement, Approval-Controlled Execution, Controlled Terminal, Command
Policy, Runtime/Process Manager, PID/Port Tracking, Runtime Health, Runtime
Logs, Timeout/Cancellation, Task Lifecycle, Execution Evidence
(implemented/evolving), Local Git Read.

### Partial / POC

Projects (single authorized project only), Engineering Work Management
(in-memory activity tracking plus topology snapshot; no persistent audit),
Orchestration (deterministic planner plus intent grammar, not a general
engine), Verification Engine (post-edit verification plus runtime probes, not
a generalized verifier), Plugin/Connector Platform (catalog metadata only;
only the VS Code connector is live).

### Planned / Not Executable Yet

Generalized browser automation, Git write lifecycle, GitHub live connector, PR
workflow, CI integration, deployment connector, production verification,
persistent project memory, durable task/evidence storage, authentication,
RBAC, database connectors, cloud connectors, data-platform connectors,
work-management connectors, observability connectors, multi-agent
orchestration.

UI presence, manifest presence, catalog presence, or design documentation MUST
NOT be treated as executable capability.

## Current End-to-End Capability

The strongest currently supported workflow is approximately:

    User Request → Understand Requested Change → Inspect Authorized Project →
    Read Relevant File → Propose Controlled Edit → Human Approval →
    Apply Edit → Post-write Verification → VS Code Diagnostics →
    Controlled Build / Test → stdout/stderr/exit-code Evidence →
    Evidence-backed Result

This is the current TOM core: controlled local engineering execution with
human authority and real evidence.
## What TOM Cannot Yet Do End-to-End

The following workflow represents the intended direction but is not currently
complete:

    Fix Bug → Test → Run → Browser Verify → Create Git Branch → Commit →
    Push → Create GitHub PR → Wait for CI → Deploy → Verify Production →
    Update Work Item

Missing or incomplete components include: generalized browser automation, Git
write lifecycle, live GitHub execution, PR workflow, CI connector, deployment
connector, production browser verification, and executable project-management
connectors. These remain roadmap capabilities. Roadmap and implementation must
not be blurred.

## Engineering Work Management Position

TOM's product direction DOES include engineering/product work state and
management. However, TOM should natively own only the work state necessary to
orchestrate engineering execution:

    Project
    ├── Context
    ├── Tasks
    │   ├── Request
    │   ├── Plan
    │   ├── Actions
    │   ├── Dependencies
    │   ├── Approvals
    │   ├── Executions
    │   ├── Verification
    │   └── Evidence
    ├── Runtime
    ├── Environments
    ├── Deployments
    ├── Agents
    ├── Integrations
    ├── Activity
    └── History

Dedicated systems such as Linear/Jira can continue owning broader roadmaps,
sprints/cycles, large backlogs, customer feedback, and organization-wide issue
tracking. TOM integrates with those systems rather than recreating them.

## Connector Architecture

Future connector categories include: Development, Source Control, Runtime,
Verification, Deployment, Cloud, Databases, Data Platforms, CI/CD,
Observability, Work Management, and Collaboration.

The current plugin catalog (`workspace/plugins/manifests/`,
`workspace/plugins/registry/plugin-registry.js` — catalog metadata only, no
executable handlers; capabilities marked `executable: false`) contains
future-facing metadata for several of these categories. Catalog presence does
not imply executable integration.

MCP access, tunnels, RAG, and agent execution are TOM built-in capability
modules (`tom-builtins`): users describe project requirements, TOM designs
the project-specific MCPs, tunnels, RAG, agents, and related capabilities,
users verify/test the design, then configure/connect it through TOM
governance. Users do not build new MCP servers or new agents per project.
Their capabilities remain non-executable until the corresponding TOM
connector is configured.

## Target Connector Contract

Before expanding integrations, connectors should converge on a common
contract: Identity, Version, Capabilities, Authentication, Permissions,
Actions, Input Schema, Output Schema, Risk Classification, Approval Policy,
Health, Evidence, Audit Metadata.

## Target Control-Plane Model

The next architectural foundation is a canonical persistent control-plane
model:

    Project → Task → Action → Approval → Execution → Evidence → Verification

This should become the shared foundation for local tools, external
connectors, agents, and work-management integrations.
## Current Limitations

- Single-active-project assumption: TOM can register/connect/create project
  folders and switch the active authorized project, but runtime services
  still operate on one active project at a time. A generalized
  multi-project workspace abstraction is still required.
- Ephemeral state: largely resolved in Phase A. Tasks, task events,
  approvals, executions, evidence, verification outcomes, and an
  append-only audit log persist in SQLite (`tools/persistence.js`,
  Node >= 23.4 built-in driver) and survive server restarts, verified
  by `tests/persistence-phasea.test.js` and a live restart check.
  Live process/command registries remain in-memory by nature.
- Evidence fragmentation: resolved for recorded executions in Phase A.
  `tools/contracts.js` defines the canonical Evidence contract; applied
  edits and runtime/terminal executions persist evidence records with
  inputs hash, tool output, exit code, and verification outcome.
  Activity/topology views still derive some display state in memory.
- Approval fragmentation: resolved in Phase A. One persisted approval
  model (`tools/approval-store.js`) serves file-edit and runtime
  approvals, preserving UUID, expiry, single-use consumption,
  source-hash stale detection for edits, and action-binding/drift
  rejection for runtime approvals.
- Provider abstraction: current reasoning remains coupled to the committed
  provider implementation. A provider-independent model gateway remains future
  work; only committed, authoritative code counts as implemented capability.
- Identity & RBAC: project authorization exists. Complete user/organization
  authorization does not yet exist as an architecture.

## Development Priority

    PHASE 1 — Local Execution & Runtime Control
            ↓
    CONTROL-PLANE CONTRACTS (Action / Tool Result / Evidence / Verification / Approval)
            ↓
    PERSISTENCE (Projects / Tasks / Actions / Approvals / Executions / Evidence)
            ↓
    GENERALIZED PROJECT MODEL
            ↓
    COMPLETE LOCAL ENGINEERING LOOP
            ↓
    BROWSER VERIFICATION
            ↓
    LOCAL GIT WRITE LIFECYCLE
            ↓
    GITHUB
            ↓
    CI / DEPLOYMENT
            ↓
    WORK-MANAGEMENT INTEGRATION
            ↓
    BROADER CONNECTOR ECOSYSTEM
            ↓
    MULTI-AGENT ORCHESTRATION
            ↓
    ENTERPRISE TOM

Identity and authorization design must begin before privileged external-write
connectors are introduced. Until the control-plane foundations are complete,
avoid premature expansion into dozens of executable connectors, unrestricted
cloud or database operations, complex multi-agent systems, agent
marketplaces, full Jira/Linear replacement functionality, broad enterprise
dashboards, organization-wide analytics, or generalized autonomous production
operations.

## Immediate Next Engineering Priorities

1. Standardize canonical control-plane contracts: Project, Task, Action,
   Tool, Approval, Execution, Evidence, Verification.
2. Add durable persistence: projects, tasks, task events, actions, approvals,
   executions, evidence, verification, audit.
3. Generalize project/workspace abstraction: remove project-specific
   assumptions while preserving security guarantees.
4. Complete the local engineering loop: Inspect → Diagnose → Propose →
   Approve → Modify → Test/Build → Run → Browser Verify → Evidence.
5. Implement the first external engineering lifecycle: Branch → Diff →
   Commit → Push → PR → Remote Verification using the same
   governance/evidence contracts.

## Phase 1 — Local Execution & Runtime Control

Phase 1 established TOM's controlled local execution foundation (see
`workspace/PHASE1.md`): controlled terminal connector, command execution,
boundary enforcement, risk classification, gateway integration, approval flow,
allow/deny policy, timeout and cancellation, stdout/stderr capture, exit-code
handling, process manager, start/stop/restart, PID tracking, duplicate
detection, port detection, dev-server detection, health checks, log
collection, error detection, tool evidence, failure/recovery handling,
security tests, integration tests, end-to-end acceptance, regression coverage,
documentation checkpoint, and completion review.

Phase 1 contains substantial implementation and regression coverage. A fresh
regression run should be used to verify the active checkout before treating
Phase 1 as operationally verified.

## Document Status

- Product vision lives in the root README.
- Current implementation truth lives in this document.
- Planned capabilities are roadmap, not operational claims.
- Next development priorities define the correct build sequence.
