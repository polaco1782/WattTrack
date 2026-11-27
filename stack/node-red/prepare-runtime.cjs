'use strict';

const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.PZEM_DATA_DIR || '/data';
const secrets = JSON.parse(fs.readFileSync(process.env.PZEM_SECRETS_FILE, 'utf8'));
const broker = require('./flows.json').find((node) => node.type === 'mqtt-broker');
try {
  fs.writeFileSync(path.join(dir, 'flows_cred.json'), JSON.stringify({
    [broker.id]: { user: secrets.mqttReader, password: secrets.mqttReaderPassword },
  }), { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}
