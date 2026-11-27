'use strict';

const { readFileSync } = require('node:fs');
const { createHash, timingSafeEqual } = require('node:crypto');
const service = require('./service.cjs');
const secrets = JSON.parse(readFileSync(process.env.PZEM_SECRETS_FILE, 'utf8'));
const digest = (value) => createHash('sha256').update(value).digest();
const editor = { username: secrets.editorUser, permissions: '*' };
const editorPassword = digest(secrets.editorPassword);
const dashboardAuth = digest(`${secrets.dashboardUser}:${secrets.dashboardPassword}`);

module.exports = {
  uiPort: Number(process.env.PZEM_DASHBOARD_PORT || 1880),
  uiHost: process.env.PZEM_DASHBOARD_BIND || '0.0.0.0',
  flowFile: 'flows.json',
  credentialSecret: secrets.nodeRedCredentialSecret,
  httpAdminRoot: '/admin',
  adminAuth: {
    type: 'credentials',
    users: (username) => Promise.resolve(username === editor.username ? editor : null),
    authenticate: (username, password) => Promise.resolve(
      username === editor.username && typeof password === 'string'
      && timingSafeEqual(digest(password), editorPassword) ? editor : null,
    ),
  },
  httpNodeMiddleware(req, res, next) {
    const [scheme, value = ''] = (req.headers.authorization ?? '').split(' ', 2);
    if (scheme?.toLowerCase() === 'basic' && value.length < 1024
        && timingSafeEqual(digest(Buffer.from(value, 'base64')), dashboardAuth)) {
      next();
      return;
    }
    res.set('WWW-Authenticate', 'Basic realm="PZEM reference"');
    res.sendStatus(401);
  },
  functionGlobalContext: { energyService: service },
  exportGlobalContextKeys: false,
  editorTheme: { projects: { enabled: false } },
  externalModules: { palette: { allowInstall: false } },
  logging: { console: { level: 'info', metrics: false, audit: false } },
};
