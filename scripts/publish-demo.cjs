'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const mqtt = require(path.join(process.env.PZEM_NPM_DIR || '/usr/src/node-red/node_modules', 'mqtt'));
const secrets = JSON.parse(fs.readFileSync(process.env.PZEM_SECRETS_FILE, 'utf8'));
const hour = 3600000;
const step = 300000;
const day = 24 * hour;
const mode = process.argv[2] ?? '--history';
if (!secrets.demo || secrets.device !== 'demo-meter' || !['--smoke', '--history'].includes(mode)) {
  throw Error('The simulator runs in a dedicated synthetic demo installation only.');
}

function anchor() {
  const file = path.join(process.env.PZEM_DATA_DIR || '/data', 'demo-anchor');
  try {
    fs.writeFileSync(file, String(Math.floor(Date.now() / step) * step - step), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const time = Number(fs.readFileSync(file, 'utf8'));
  if (!Number.isSafeInteger(time) || time < Date.now() - 14 * day || time > Date.now()) {
    throw Error('This demo anchor has expired. Use a fresh isolated demo installation.');
  }
  return time;
}

function* simulation(end) {
  const start = Math.floor((end - 365 * day) / hour) * hour;
  let counter = 10000;
  let previous = start;
  const sampleInterval = (time) => {
    if (time < end - 7 * day) return hour;
    if (time < end - 48 * hour) return 30 * 60 * 1000;
    return step;
  };
  for (let time = start; time <= end; time += sampleInterval(time)) {
    const date = new Date(time);
    const h = date.getUTCHours() + date.getUTCMinutes() / 60;
    const weekly = Math.cos(time / day * Math.PI * 2 / 7);
    const seasonal = Math.sin(time / day * Math.PI * 2 / 163);
    const pulses = 420 * Math.exp(-((h - 8) ** 2) / 5) + 690 * Math.exp(-((h - 18) ** 2) / 13);
    const jitter = 60 * Math.sin(time / hour * 3.31) + 34 * Math.cos(time / step * 1.77);
    const power = Math.round(236 + pulses + 63 * seasonal + 41 * weekly + jitter);
    counter += Math.max(0, Math.round(power * (time - previous) / hour));
    previous = time;
    if (time === start + 196 * day) counter = 100;
    if ((time > end - 14 * hour && time < end - 12 * hour)
        || (time > end - 192 * day && time < end - 191 * day)) continue;
    const voltage = 226 + 2.4 * Math.sin(time / hour * 0.31);
    yield { time, fields: { power, voltage: Number(voltage.toFixed(1)), current: Number((power / voltage / 0.93).toFixed(2)),
      energy: counter, temperature: Number((23 + 4 * Math.sin((h - 8) * Math.PI / 12) + 2 * seasonal).toFixed(1)),
      humidity: Number((53 - 8 * Math.sin((h - 4) * Math.PI / 12)).toFixed(1)) } };
  }
}

async function run() {
  const client = await mqtt.connectAsync(`mqtt://${process.env.PZEM_MQTT_HOST}:${process.env.PZEM_MQTT_PORT}`, {
    username: secrets.mqttWriter, password: secrets.mqttWriterPassword, connectTimeout: 5000, reconnectPeriod: 0,
  });
  const prefix = `pzem/ref/${secrets.device}/`;
  try {
    if (mode === '--smoke') {
      await client.publishAsync(`${prefix}power`, '777', { qos: 1, retain: true });
      await client.publishAsync(`${prefix}voltage`, '-9', { qos: 1, retain: false });
      console.log('Published synthetic scalar power=777 W at QoS 1 and one invalid voltage for the verifier.');
      return;
    }
    let count = 0;
    for (const sample of simulation(anchor())) {
      await client.publishAsync(`${prefix}sample`, JSON.stringify(sample), { qos: 1 });
      count++;
      if (count % 100 === 0) await sleep(110);
    }
    console.log(`Broker acknowledged ${count} synthetic samples.`);
  } finally {
    await client.endAsync();
  }
}

run().catch(() => {
  console.error('Synthetic MQTT publication failed. Check broker readiness and local configuration.');
  process.exitCode = 1;
});
