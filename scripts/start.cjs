// Run from any working directory; dotenv must load workspace/.env as before.
const path = require('node:path');
process.chdir(path.resolve(__dirname, '../workspace'));
const { startServer } = require('../workspace/server');
const server = startServer(undefined, '127.0.0.1');
server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
server.on('listening', () => {
  const base = `http://localhost:${server.address().port}`;
  console.log(`TOM workspace: ${base}/\nTOM voice assistant: ${base}/assistant/`);
});
