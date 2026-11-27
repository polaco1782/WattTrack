'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const { readFileSync } = require('node:fs');
const url = process.env.PZEM_INFLUX_URL;
const secrets = JSON.parse(readFileSync(process.env.PZEM_SECRETS_FILE, 'utf8'));
const retentionSeconds = 400 * 24 * 60 * 60;

async function setup() {
  let status;
  for (let attempt = 0; attempt < 45; attempt++) {
    const response = await fetch(`${url}/api/v2/setup`, { signal: AbortSignal.timeout(2500) }).catch(() => null);
    if (response?.ok) {
      status = await response.json();
      break;
    }
    await sleep(1000);
  }
  if (!status) throw Error('InfluxDB setup API is unavailable.');
  if (status.allowed) {
    const response = await fetch(`${url}/api/v2/setup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ username: secrets.influxUser, password: secrets.influxPassword,
        token: secrets.influxToken, org: 'pzem-reference', bucket: 'energy', retentionPeriodSeconds: retentionSeconds }),
    });
    if (!response.ok) throw Error(`InfluxDB setup returned HTTP ${response.status}.`);
    console.log('Initialized an empty InfluxDB with a 400-day energy bucket.');
  }
  const response = await fetch(`${url}/api/v2/buckets?org=pzem-reference&name=energy`, {
    headers: { Authorization: `Token ${secrets.influxToken}` }, signal: AbortSignal.timeout(5000),
  });
  if (!response.ok || !(await response.json()).buckets?.length) {
    throw Error('The existing InfluxDB credentials or bucket do not match this runtime.');
  }
}

setup().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
