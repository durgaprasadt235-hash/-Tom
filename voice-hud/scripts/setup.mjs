#!/usr/bin/env node
// TOM preflight — a friendly, advisory check you run with `npm run setup`.
//
// It changes nothing and installs nothing. It looks at your machine, tells you
// what is ready and what is missing, and prints the two commands that start
// TOM. Every check degrades to a single friendly line if something is not
// there, and the script always exits 0 — it is advice, not a gate.


const tick = '  ok  ';
const warn = ' note ';
const info = '  ·   ';

function line(tag, msg) {
  console.log(`[${tag}] ${msg}`);
}

console.log('');
console.log('TOM preflight — checking your machine (nothing is changed)');
console.log('------------------------------------------------------------');

// --- Node version --------------------------------------------------------
try {
  const major = Number(process.versions.node.split('.')[0]);
  if (Number.isFinite(major) && major >= 20) {
    line(tick, `Node.js ${process.versions.node} (20+ required).`);
  } else {
    line(warn, `Node.js ${process.versions.node} is below 20. Please upgrade — the bridge needs Node 20 or newer.`);
  }
} catch {
  line(warn, 'Could not read the Node.js version. TOM needs Node 20 or newer.');
}

// --- NVIDIA API key ------------------------------------------------------
const nvidiaKey = process.env.NVIDIA_API_KEY && process.env.NVIDIA_API_KEY.trim();
if (nvidiaKey) {
  line(tick, 'NVIDIA_API_KEY is set — the brain can reach the model roster.');
} else {
  line(warn, 'NVIDIA_API_KEY is not set.');
  line(info, 'The bridge authenticates to NVIDIA with this key — the same one the');
  line(info, 'rest of TOM uses. Export it before starting the bridge:');
  line(info, '  export NVIDIA_API_KEY=your_key_here');
}

// --- Optional: model roster override -------------------------------------
if (process.env.TOM_MODEL && process.env.TOM_MODEL.trim()) {
  line(info, `TOM_MODEL override: ${process.env.TOM_MODEL.trim()}`);
} else {
  line(info, 'Using the shared TOM model roster (nemotron / deepseek / kimi / glm / …) with failover.');
}

// --- ElevenLabs key (env only) -------------------------------------------
const elSource =
  process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_API_KEY.trim()
    ? 'environment (ELEVENLABS_API_KEY)'
    : null;
if (elSource) {
  line(tick, `Premium voice available — ElevenLabs key found via ${elSource}.`);
} else {
  line(info, 'No ElevenLabs key found — TOM will use browser speech (that is completely fine).');
  line(info, '  Optional: add ELEVENLABS_API_KEY for a better voice and Scribe transcription. The free tier is enough for a demo.');
}

// --- How to run ----------------------------------------------------------
console.log('');
console.log('To run TOM, open two terminals:');
console.log('  1)  npm run bridge      # the brain (NVIDIA, headless)');
console.log('  2)  npm run dev         # the face (open http://localhost:5173 in Chrome)');
console.log('');
console.log('Then click INITIALISE and say "Hey Tom".');
console.log('To let TOM take real actions (phone, browser, sending), run `npm run bridge:writes` instead of `npm run bridge`.');
console.log('');

process.exit(0);
