'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, pbkdf2Sync } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const deviceArg = args.find((arg) => arg.startsWith('--device-id='));
const demo = args.includes('--demo');
const device = demo ? 'demo-meter' : (deviceArg?.slice('--device-id='.length) ?? 'meter-01');
if (args.some((arg) => arg !== '--demo' && arg !== deviceArg) || (demo && deviceArg)
    || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(device) || device === 'ref-reader'
    || (!demo && device === 'demo-meter') || process.getuid?.() === undefined || process.getuid() === 0) {
  console.error('Run as a regular Linux user: node scripts/setup.cjs [--demo | --device-id=meter-01]');
  process.exit(1);
}

const runtime = path.join(root, 'runtime');
const secretsFile = path.join(runtime, 'secrets.json');
for (const dir of [runtime, ...['broker', 'broker-data', 'node-red', 'config'].map((d) => path.join(runtime, d))]) {
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw Error('The runtime directories must be owned by the current user and private (0700).');
  }
}

function privateFile(file, value) {
  try {
    fs.writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
      throw Error('An existing runtime file is incompatible. Check local file ownership and permissions.');
    }
  }
}

const random = () => randomBytes(32).toString('hex');
privateFile(secretsFile, JSON.stringify({
  demo, device, mqttReader: 'ref-reader', mqttReaderPassword: random(),
  mqttWriter: device, mqttWriterPassword: random(), dashboardUser: 'viewer',
  dashboardPassword: random(), editorUser: 'editor', editorPassword: random(),
  nodeRedCredentialSecret: random(), influxUser: 'reference-operator',
  influxPassword: random(), influxToken: random(),
}, null, 2) + '\n');
const secrets = JSON.parse(fs.readFileSync(secretsFile, 'utf8'));
if (secrets.demo !== demo || secrets.device !== device) {
  throw Error('Existing runtime uses a different mode/device. Use a separate copy and Compose project name.');
}

function mosquittoHash(user, password) {
  const iterations = 10000;
  const salt = randomBytes(12);
  const digest = pbkdf2Sync(password, salt, iterations, 64, 'sha512');
  return `${user}:$7$${iterations}$${salt.toString('base64')}$${digest.toString('base64')}\n`;
}

privateFile(path.join(runtime, 'broker/passwords'),
  mosquittoHash(secrets.mqttReader, secrets.mqttReaderPassword)
  + mosquittoHash(secrets.mqttWriter, secrets.mqttWriterPassword));
privateFile(path.join(runtime, 'broker/acl'),
  `user ${secrets.mqttReader}\ntopic read pzem/ref/${device}/+\n\nuser ${device}\ntopic write pzem/ref/${device}/+\n`);
privateFile(path.join(root, '.env'),
  `PZEM_UID=${process.getuid()}\nPZEM_GID=${process.getgid()}\nPZEM_DASHBOARD_PORT=1880\nPZEM_MQTT_BIND=127.0.0.1\nPZEM_MQTT_PORT=1883\n`);
console.log(`Local runtime ready (${demo ? 'synthetic demo' : 'meter'} mode). Credentials are in runtime/secrets.json.`);
