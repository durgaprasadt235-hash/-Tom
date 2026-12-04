const express = require('express');
const path = require('node:path');
const fs = require('node:fs');

function mountAssistant(app, directory = path.resolve(__dirname, '../../assistant/dist')) {
  app.get('/assistant/status', (_req, res) => res.json({ ok: true, backend: 'workspace' }));
  app.get(/^\/assistant$/, (_req, res) => res.redirect(302, '/assistant/'));
  app.use('/assistant', express.static(directory, { index: 'index.html' }));
  app.get('/assistant/', (_req, res) => {
    if (!fs.existsSync(path.join(directory, 'index.html'))) {
      return res.status(503).type('text').send('Build the TOM voice assistant first: run npm install and npm run build in assistant/.');
    }
    res.sendFile(path.join(directory, 'index.html'));
  });
}
module.exports = { mountAssistant };
