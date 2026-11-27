'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const secrets = JSON.parse(fs.readFileSync(process.env.PZEM_SECRETS_FILE || path.join(__dirname, '../runtime/secrets.json'), 'utf8'));
const url = process.env.PZEM_TEST_URL || 'http://127.0.0.1:1880/';
const headers = { Authorization: 'Basic ' + Buffer.from(`${secrets.dashboardUser}:${secrets.dashboardPassword}`).toString('base64') };

async function request(window, authenticated = true) {
  return fetch(new URL(`api/report?window=${window}`, url), { headers: authenticated ? headers : {}, signal: AbortSignal.timeout(50000) });
}

async function verify() {
  assert.equal((await request('24h', false)).status, 401, 'The dashboard requires authentication');
  assert.equal((await request('bad')).status, 400, 'An unsupported window is rejected');
  assert.equal((await fetch(new URL('admin/flows', url))).status, 401, 'Editor API requires authentication');
  const login = await fetch(new URL('admin/auth/token', url), {
    method: 'POST', body: new URLSearchParams({ client_id: 'node-red-admin', grant_type: 'password',
      scope: '*', username: secrets.editorUser, password: secrets.editorPassword }),
  });
  assert.equal(login.status, 200);
  const { access_token: editorToken } = await login.json();
  const flowsResponse = await fetch(new URL('admin/flows', url), { headers: { Authorization: `Bearer ${editorToken}` } });
  assert.equal(flowsResponse.status, 200);
  assert.ok((await flowsResponse.json()).some((node) => node.label === 'WattTrack reference'));
  console.log('PASS: dashboard and editor auth enforced; editor API returned the bundled flow.');
  let daily;
  for (let i = 0; i < 20; i++) {
    daily = await (await request('24h')).json();
    if (daily.latest?.power?.value === 777 && daily.ingest.rejected >= 1) break;
    await sleep(1000);
  }
  assert.equal(daily.demo, true);
  assert.equal(daily.latest.power.value, 777);
  assert.notEqual(daily.latest.voltage?.value, -9);
  assert.ok(daily.ingest.accepted >= 1);
  assert.ok(daily.ingest.rejected >= 1);
  assert.equal(daily.ingest.dropped, 0);
  assert.equal(daily.ingest.writeErrors, 0);
  assert.equal(daily.alerts.length, 0);
  console.log('PASS: MQTT scalar → Node-RED → real InfluxDB → report returned 777 W; invalid value rejected; alerts off.');
  if (!process.argv.includes('--history')) return;
  const week = await (await request('7d')).json();
  assert.ok(week.rows.filter((row) => row.observed !== undefined).length >= 300);
  const long = await (await request('365d')).json();
  assert.ok(long.months.length >= 12);
  assert.equal(Object.keys(long.heat).length, 168);
  assert.ok(long.coverage.observedWh > 0 && long.coverage.uncoveredMs > 0);
  assert.equal(long.coverage.decreases, 1);
  assert.ok(daily.latest.temperature && daily.latest.humidity);
  console.log(`PASS: ${long.months.length} calendar months, 168 heatmap cells, one counter decrease, gaps, and both DHT fields.`);
  if (long.tariffs) {
    assert.ok(long.months.filter((month) => month.observedWh !== null).every((month) => typeof month.estimatedCost === 'number' && month.estimatedCost >= 0));
    const januaryExample = long.months.find((month) => month.month === '2026-01' && month.observedWh !== null);
    if (januaryExample?.flag === 'Illustrative yellow') {
      assert.ok(Math.abs(januaryExample.estimatedCost - januaryExample.observedWh / 1000 * (0.73 + 2.50 / 100)) < 1e-9);
    }
    console.log('PASS: optional rate and flag calculation returned BRL estimates.');
  }
}

verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
