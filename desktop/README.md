# TOM desktop voice overlay

The macOS companion presents the existing Jarvis-derived ring-and-particles
interface in a near-screen-size floating desktop window. It replaces the old
robot entirely. The existing TOM workspace UI remains unchanged.

## Use

The updated app is installed at `/Users/tdurg/Applications/TOM Companion.app`.
From the TOM menu choose **Show TOM Overlay**, then **Enable / Retry Voice**.
Allow Microphone and Speech Recognition when macOS requests them. The signed
app update may require those permissions again.

After setup, on-device English recognition waits for **Hey Tom** in the
background. Wake shows the overlay over your current application; the interface
follows listening, thinking and speech events. The native client still owns
recognition, spoken output, task IDs, cancellation and approval continuations.
The embedded interface does not start a second microphone or camera session.
Microphone input level drives the signal meter while recording.

The window hides after the answer and command timeout. **Close**, **Stop**, or
**Escape** dismiss and interrupt it. A bare typed/captured stop phrase is handled
locally, without asking a model to explain stopping. Native recognition pauses
while its own speech plays, so spoken interruption during playback is not
implemented; use Stop or Escape.

**Open Connected Workspace** opens `http://127.0.0.1:3197/`, the actual companion
backend. A separately running workspace on port 3001 has independent in-memory
project/task state. Select projects in the connected workspace, not that other
server. **Reload Overlay** reloads the embedded interface if necessary.

## Connection and response behavior

Both browser voice and native desktop requests use TOM's task/chat gateway with
fresh authorized-workspace discovery. Questions such as “What projects are you
connected to?” return the actual local project registry directly, with no model
call. Active project and registered projects are distinguished.

Ordinary model voice replies use a 45-word prompt and a 55-word response ceiling.
An unabridged model response remains in the API's `fullReply` field. Authoritative
gateway/approval messages are preserved, and requests explicitly asking for
code or detail are not clipped by the ordinary-response rule.

Explicit desktop file reads use the existing bridge-independent workspace.read
capability. Edits, diagnostics and active-editor state retain their existing
VS Code requirements. Execution retains TOM's approval boundaries. This update
does not add a general autonomous coding loop, screen observation, unrestricted
shell access or shared ChatGPT/Codex conversation memory.

## Build

From `/Users/tdurg/Projects/Tom`:

```sh
npm run build --prefix assistant
python3 desktop/build.py
open "desktop/build/TOM Companion.app"
```

Quit the installed copy before opening a build to avoid duplicate listeners.
Building does not replace the Applications copy. The existing managed backend
must be running on port 3197. The app can also be launched with `--show-overlay`
to open its window without waiting for a wake phrase.

## Verification for this update

- Native build/signing and microphone-free wake/stop parsing, web bridge origin
  checks and privacy metadata checks passed.
- Assistant TypeScript/production build passed.
- 27 focused backend tests and 5 assistant tests passed.
- Both live voice API routes returned “Active project: Drop. Registered projects:
  House of Threads, Drop.” from the real registry, without a model.
- The installed native WKWebView rendered the ring/particles UI. A real question
  typed through that window reached the native bridge and displayed the same
  short project answer with responding/speech state.
- Updated microphone permission setup, an actual spoken wake, unattended
  listening, sleep/resume and full-screen Spaces behavior remain unverified.
- Existing build warnings: macOS audio-tap deprecation; frontend SDK browser
  externalization and large bundles.

The native web bridge accepts messages only from its same-backend main-frame
assistant page; external navigation is blocked. Hidden overlays unmount the
animated scene. Browser gesture/camera controls are not exposed in desktop mode.
