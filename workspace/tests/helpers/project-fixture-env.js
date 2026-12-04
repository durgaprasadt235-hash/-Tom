// Portable authorized-project fixture for tests.
//
// Require this before ../agent (or anything that loads project-config) so
// TOM_PROJECT_ROOT points at a real temp project instead of a developer's
// machine-specific Drop checkout.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function ensureFile(file, content) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

const root = process.env.TOM_PROJECT_ROOT
  ? path.resolve(process.env.TOM_PROJECT_ROOT)
  : fs.mkdtempSync(path.join(os.tmpdir(), 'tom-project-'));
process.env.TOM_PROJECT_ROOT = root;

fs.mkdirSync(path.join(root, 'web', 'app'), { recursive: true });
ensureFile(path.join(root, 'web', 'app', 'page.tsx'), '"use client";\n\nexport default function Home() {\n  return null;\n}\n');
ensureFile(path.join(root, 'web', 'package.json'), JSON.stringify({
  scripts: { build: 'node task.cjs', lint: 'node task.cjs', dev: 'node server.cjs' }
}, null, 2) + '\n');
ensureFile(path.join(root, 'web', 'task.cjs'), "console.log('build passed');\n");
ensureFile(path.join(root, 'web', 'server.cjs'), `
const http = require('node:http');
const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : Number(process.env.PORT || 5173);
const server = http.createServer((req, res) => { res.statusCode = 200; res.end('ready'); })
  .listen(port, '127.0.0.1', () => { console.log('ready runtime'); });
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
`);

if (!fs.existsSync(path.join(root, '.git'))) {
  try { execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' }); } catch { /* git evidence tests remain environment-bound */ }
}

module.exports = { root };
