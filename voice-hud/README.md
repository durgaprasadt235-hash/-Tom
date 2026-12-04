# T.O.M. — voice interface

The voice-and-face layer of the TOM project. Say **"Hey Tom"**, he wakes,
listens, and acts through his tools — the HUD display, your Chrome, the camera.
The face is a web page (React + Vite + Three.js + custom GLSL). The brain is
NVIDIA: the bridge runs an agent loop against NVIDIA's chat API with the same
model roster and failover as the rest of TOM (`bridge/nvidia-router.js`).

**The only credential you need is `NVIDIA_API_KEY`** — the same key the rest
of TOM uses. **ElevenLabs is an optional add-on** that gives TOM a much better
voice and sharper hearing; without it he speaks and listens through the
browser's own speech, and everything still works.

---

## Requirements

**In one line:** an NVIDIA API key, plus two free things every computer
can have — Node.js and Chrome. That's the whole list.

- **`NVIDIA_API_KEY` in the environment** — the bridge's only credential.
  Export it before starting: `export NVIDIA_API_KEY=your_key_here`. It is the
  same key the main TOM workspace server uses.
- **Node.js 20 or newer** — free, one installer from <https://nodejs.org>. This
  is a Node web app, so it is the one unavoidable tool.
- **Google Chrome or Microsoft Edge**, in a **real browser window** — not an
  embedded preview pane. Preview panes block microphone access, so the page
  loads and looks right but never hears you. TOM also needs WebGL, which these
  browsers provide.
- **Optional: an ElevenLabs API key** — a good add-on, not a requirement. It
  gives a better voice and sharper transcription; the free tier is plenty for a
  demo. Without it, everything runs on the browser's own speech.

Run `npm run setup` after cloning and it checks all of this for you, in plain
language.

---

## Quick start

First, install, then start it:

```bash
npm install
npm start          # runs the brain and the face together
```

Then open the URL it prints (http://localhost:5173) in **Chrome**, click **INITIALISE**, and say **“Hey Tom”**.

Prefer two terminals? Run them separately instead:

```bash
npm install
```

Terminal 1 — the brain:

```bash
npm run bridge
```

Terminal 2 — the face:

```bash
npm run dev
```

Then open the app in a **real Chrome or Edge window**:

```bash
open http://localhost:5173
```

Click **INITIALISE**, allow the microphone when asked, and say **"Hey Tom"**.

> It has to be a real browser window. Embedded preview panes block the
> microphone, so TOM will look perfectly alive and simply never respond.

---

## How it works

TOM is two processes. The browser is the face and the voice; the bridge is
the brain and the hands.

```
  ┌─ browser (the face) ───────────────┐        ┌─ bridge (the brain) ─────────────┐
  │  "Hey Tom" wake word            │        │  Node · bridge/server.mjs        │
  │  local VAD  →  speech to text      │   ws   │  NVIDIA agent loop             │
  │  reactor UI (Three.js + GLSL)      │◄─────► │   = the TOM model roster,      │
  │  text to speech                    │  8787  │     streaming + function tools │
  │  heads-up display                  │        │  permission gate (decideTool)    │
  └────────────────────────────────────┘        └──────────────────────────────────┘
```

Everything you see and hear happens in the browser. The bridge is a single Node
process (`bridge/server.mjs`) that runs an **agentic tool-calling loop against
NVIDIA's OpenAI-compatible chat API** — the same endpoint and model roster as
the main TOM project's `workspace/nvidia-router.js` (copied at
`bridge/nvidia-router.js` for reference). They talk over a WebSocket (plus a
few HTTP endpoints) on `ws://localhost:8787`.

**Why a bridge at all?** The model needs a place to run tools where the
browser's sandbox cannot reach: driving the user's own Chrome over the native
messaging socket, reading the camera, fetching pages server-side past
X-Frame-Options and hotlink blocking. The bridge is that place.

**The model.** The shared TOM failover roster (nemotron, deepseek, kimi, glm,
…) by default. Override with the `TOM_MODEL` environment variable
(comma-separated, tried in order). On startup the bridge prints the roster.

### The voice pipeline

The loop is designed so that nothing silently dies and barge-in feels natural.

- **Detection is local.** An energy-based voice-activity detector
  (`src/lib/vad.ts`) decides when you are speaking. It is instant, cannot quietly
  fail, and is what makes **barge-in** work — speak while TOM is talking and he
  stops.
- **Transcription has two tiers, chosen automatically at boot.** The browser asks
  the bridge `/health` and picks the best available:
  - **ElevenLabs key present** → ElevenLabs Scribe, via the bridge `/stt` endpoint.
  - **Nothing configured** → the browser's own `SpeechRecognition` (Chrome/Edge),
    guarded by a heartbeat so it recovers when Chrome throttles it.
- **Speaking** uses the **ElevenLabs voice when a key is present**, and the
  browser's `speechSynthesis` otherwise. If a cloud call fails it falls back to
  the browser voice, and if the OS voice itself is broken it latches over to the
  cloud voice.

So it works with no keys and auto-upgrades when a key appears — there is no flag
to set. Capability detection lives in `src/lib/capabilities.ts`, which probes the
bridge's `GET /health` (returning `{ ok, tts, stt }`, both tracking the
ElevenLabs key) once at boot and picks the engines.

---

## What TOM can do

TOM's tools are built into the bridge, and he can drive his own interface.

### Built-in tools

- **Display** — `display` composes panels, `blade` opens the big surface,
  `probe_url` inspects a link before showing it.
- **Interface** — `ui_theme`, `ui_reactor`, `ui_orbit`, `ui_chrome`,
  `ui_effect`, `ui_screen`, `ui_reset`: the face itself, under voice control.
- **Your Chrome** — `chrome_*`: the user's own signed-in browser. Reading is
  free; acting on pages (click, type) needs `TOM_ALLOW_WRITES=1`.
- **Camera** — `look` and `watch`, only when asked.

A few things you can say:

- *"What's happening in AI this week?"*
- *"Open my Gmail in the browser and read the latest."*
- *"Take a screenshot of my phone."*
- *"Open my GitHub notifications."*

### TOM controls the interface

He drives the UI through function tools the bridge exposes:

- `ui_theme` — accent, background, per-phase colours
- `ui_reactor` — colour, scale, intensity, spin, and style (`ring` | `sphere` | `wire`), visibility
- `ui_orbit` — put images in orbit around the reactor
- `ui_chrome` — show or hide rails, transcript, badges
- `ui_effect` — `glitch` | `pulse` | `scan` | `shake` | `flash`
- `ui_screen` — clear
- `ui_reset` — back to defaults

So *"make it red, hide the systems list, put that render in orbit"* is a spoken
command.

### The heads-up display

TOM authors panels with a `display` tool against a fixed `.hud-*` design
system. The browser sanitises the markup (DOMPurify, a class allowlist and a
strict CSP) before rendering. Rich media works — images, `<video>`, and
YouTube/Vimeo embeds. Remote images and video are fetched **server-side** through
the bridge (`/img` and `/media`, both SSRF-guarded), so hotlink-blocked news
thumbnails still appear and the page never beacons your IP to a host the model
chose.

---

## Controls

| Key / phrase | Does |
|---|---|
| **"Hey Tom"** | Wake him |
| **Space** | Talk without the wake word |
| Just speak | Interrupt him mid-sentence (barge-in) |
| **V** | Cycle the browser voice |
| **Escape** | Stand down |
| **D** | Live diagnostics panel |
| **T** | One-line audio self-test |

---

## The boot sequence

Power-up plays a four-beat Iron Man start-up (`src/ui/Boot.tsx`): an
"INITIATING SYSTEM" status bar with a segmented progress bar and boot log; then
concentric reticle rings resolving into "J.A.R.V.I.S"; then a suit schematic;
then the triangular arc reactor lighting up — with a start-up sound under it
(`public/audio/boot-music.mp3`).

---

## Configuration

Everything is optional in bridge mode. Frontend settings live in `.env.local`
(copy `.env.example`); bridge settings are environment variables.

### Bridge

| Variable | Default | Effect |
|---|---|---|
| `TOM_BRIDGE_PORT` | `8787` | Port for the WebSocket + HTTP endpoints |
| `TOM_MODEL` | shared roster | Comma-separated NVIDIA model list, tried in order |
| `NVIDIA_API_KEY` | — | **Required.** The bridge's only credential |
| `TOM_MODEL_BASE_URL` | — | Override the NVIDIA API endpoint (testing) |
| `TOM_ALLOW_WRITES` | off | `1` allows effectful tools (see below) |
| `TOM_ALLOWED_ORIGINS` | local dev | Extra WebSocket origins to accept |
| `TOM_ALLOW_NO_ORIGIN` | off | Accept connections with no `Origin` header |
| `TOM_FILE_ROOTS` | — | Roots the `/file` endpoint may serve from |
| `TOM_VOICE_ID` | — | ElevenLabs voice id |
| `ELEVENLABS_API_KEY` | — | Optional; enables the ElevenLabs voice + Scribe |

### Frontend (`.env.local`)

| Variable | Effect |
|---|---|
| `VITE_BACKEND` | `bridge` (default) or `direct` |
| `VITE_BRIDGE_URL` | Where to reach the bridge |
| `VITE_TTS_ENGINE` | `system` or `kokoro` |
| `VITE_KOKORO_VOICE` | Voice for the Kokoro engine |
| `VITE_USE_ELEVENLABS` | Force the ElevenLabs voice on |
| `VITE_ANTHROPIC_API_KEY` | Direct mode only (legacy) |

### Adding an ElevenLabs key

You do not have to touch a flag. Set `ELEVENLABS_API_KEY` on the bridge
before starting it.

Either way, `/health` starts reporting the capability, the browser picks it up on
the next boot, and both the voice and transcription upgrade automatically.

---

## Enabling actions

The tool gate starts **read-only**. Search, generation and lookups run freely;
anything effectful — send, tap, delete, install, pay — is denied. Voice is a poor
interface for a confirmation dialog, so the decision is made ahead of time in
`decideTool()` in `bridge/server.mjs`, not at the moment of use. The bridge sets
`settingSources: []`, which makes its own gate the only authority — filesystem
settings and any global `bypassPermissions` cannot override it.

To allow effectful tools (phone, browser driving, sending), run the bridge this
way instead:

```bash
npm run bridge:writes
```

> Read `decideTool()` before you do. *"Hey Tom, clean up my downloads folder"*
> means something rather different with writes enabled.

---

## Troubleshooting

**I can't hear him, or he can't hear me.** Press **D** for the diagnostics panel
— it states plainly whether he is hearing you and whether he is producing sound.
Press **T** for a one-line audio self-test.

**No voice at all.** You must be in **Chrome or Edge**, in a **real browser
window** (not an embedded preview), and you must have **allowed the microphone**.

**Bridge not reachable.** Check that `npm run bridge` is still running in its
terminal, and that nothing else is holding port `8787`.

---

## Security

All of this lives in `bridge/server.mjs`:

- The WebSocket accepts only local dev origins (add more with
  `TOM_ALLOWED_ORIGINS`).
- `/file`, `/img` and `/media` validate the scheme, confine to allowed roots,
  resolve the real path, and refuse private and loopback addresses (SSRF guard).
- The tool gate (`decideTool`) is default-deny for effectful MCP tools.
- A strict CSP in `index.html`; model-authored panel HTML is sanitised.

---

## Credits & licence

MIT. Rebranded from [adewaskar/jarvis](https://github.com/adewaskar/jarvis) —
the voice interface and bridge are derived from that project, with the brain
swapped to NVIDIA and the whole stack merged into the TOM project.

The boot sound and any tracks in `public/audio/` ship with the project for the
demo. If you go on to monetise something built on this, clearing the rights to
that audio is your responsibility.
