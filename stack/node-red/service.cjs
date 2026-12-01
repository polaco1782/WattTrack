'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');
const { makeTariffService, silenceMonitor } = require('./optional-services.cjs');

const metrics = Object.freeze({
  power: { label: 'Active power', unit: 'W', max: 100000 },
  voltage: { label: 'Voltage', unit: 'V', max: 500 },
  current: { label: 'Current', unit: 'A', max: 200 },
  energy: { label: 'Meter counter', unit: 'Wh', max: 16777215 },
  temperature: { label: 'Temperature', unit: '°C', min: -40, max: 85 },
  humidity: { label: 'Humidity', unit: '% RH', max: 100 },
});
const ranges = { '24h': [1, '5m', 5], '7d': [7, '30m', 30], '31d': [31, '1h', 60], '365d': [365, '1h', 60] };
const dayMs = 86400000;
const org = 'pzem-reference';
const bucket = 'energy';
let queue = [];
let flushTimer;
let pending;
const cache = new Map();
const lastTime = new Map();
const ingestStats = { accepted: 0, rejected: 0, dropped: 0, writeErrors: 0 };

function loadConfig() {
  const secrets = JSON.parse(readFileSync(process.env.PZEM_SECRETS_FILE, 'utf8'));
  let tariffs = null;
  if (process.env.PZEM_OPTIONAL_TARIFFS) {
    try {
      tariffs = JSON.parse(readFileSync(process.env.PZEM_OPTIONAL_TARIFFS, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw Error('The optional tariff file is unreadable or has invalid JSON.');
    }
  }
  const autoRge = !secrets.demo && process.env.PZEM_RGE_AUTO === '1';
  if (autoRge) tariffs = null; // No illustrative/manual fallback in the official mode.
  const timeZone = process.env.PZEM_TIME_ZONE || (autoRge ? 'America/Sao_Paulo' : tariffs?.timeZone) || 'UTC';
  if (autoRge && timeZone !== 'America/Sao_Paulo') throw Error('RGE automatic rates require America/Sao_Paulo.');
  if (!['UTC', 'America/Sao_Paulo'].includes(timeZone) || (tariffs?.timeZone && tariffs.timeZone !== timeZone)) {
    throw Error('Choose UTC or America/Sao_Paulo consistently for both dashboard and tariff calendar.');
  }
  if (tariffs && (tariffs.currency !== 'BRL' || !validRate(tariffs.defaultBasePerKwh)
      || !tariffs.months || Array.isArray(tariffs.months)
      || Object.entries(tariffs.months).some(([month, rate]) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
        || !rate || !validRate(rate.basePerKwh) || !validRate(rate.flagPer100Kwh)))) {
    throw Error('The optional tariff file has invalid rate fields.');
  }
  const staleSeconds = Number(process.env.PZEM_ALERT_STALE_SECONDS || 0);
  const highPower = Number(process.env.PZEM_ALERT_POWER_W || 0);
  if (![staleSeconds, highPower].every((n) => Number.isFinite(n) && n >= 0)) {
    throw Error('Alert limits must be nonnegative finite numbers.');
  }
  const dataDir = process.env.PZEM_DATA_DIR || '/data';
  const rge = autoRge ? makeTariffService(dataDir) : null;
  const silence = !secrets.demo && process.env.PZEM_NTFY_TOPIC
    ? silenceMonitor({ dataDir, device: secrets.device, topic: process.env.PZEM_NTFY_TOPIC, token: secrets.ntfyToken })
    : null;
  return { ...secrets, timeZone, tariffs, rge, silence, gapMs: secrets.demo ? 5400000 : 60000, staleSeconds, highPower };
}

function validRate(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

let cachedConfig;
function config() {
  return cachedConfig ??= loadConfig();
}

function normalize(topic, payload, retained, received = Date.now()) {
  const { demo, device } = config();
  const match = /^pzem\/ref\/([a-z0-9][a-z0-9-]{0,31})\/([a-z]+)$/.exec(topic);
  if (!match || match[1] !== device || retained || typeof payload !== 'string' || payload.length > 1024) return null;
  const field = match[2];
  const parsed = (key, value) => {
    const limits = Object.hasOwn(metrics, key) ? metrics[key] : null;
    if (!limits || typeof value !== 'number' || !Number.isFinite(value)
        || value < (limits.min ?? 0) || value > limits.max || (key === 'energy' && !Number.isInteger(value))) return null;
    return value;
  };
  let fields;
  let time;
  if (field === 'sample' && demo) {
    let record;
    try { record = JSON.parse(payload); } catch { return null; }
    if (!record || typeof record !== 'object' || Array.isArray(record) || !Number.isSafeInteger(record.time)
        || record.time < received - 390 * dayMs || record.time > received || !record.fields
        || typeof record.fields !== 'object' || Array.isArray(record.fields)) return null;
    fields = Object.entries(record.fields);
    if (!fields.length || fields.some(([key, value]) => parsed(key, value) === null)) return null;
    time = record.time;
  } else {
    const trimmed = payload.trim();
    if (!/^-?\d{1,10}(\.\d{1,5})?$/.test(trimmed)) return null;
    const value = parsed(field, Number(trimmed));
    if (value === null) return null;
    fields = [[field, value]];
    time = Math.max(received, (lastTime.get(field) ?? 0) + 1);
    lastTime.set(field, time);
  }
  return `pzem,device=${device} ${fields.map(([key, value]) => `${key}=${value}`).join(',')} ${time}`;
}

async function influx(pathname, options) {
  const response = await fetch(`${process.env.PZEM_INFLUX_URL}/api/v2/${pathname}`, {
    ...options, headers: { Authorization: `Token ${config().influxToken}`, ...options.headers },
  });
  if (!response.ok) throw Error(`InfluxDB responded HTTP ${response.status}`);
  return response;
}

function scheduleFlush(report, delay = 150) {
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = undefined;
      void flush(report);
    }, delay);
  }
}

async function flush(report) {
  if (pending || !queue.length) return;
  const batch = queue.splice(0, 250);
  pending = influx(`write?org=${org}&bucket=${bucket}&precision=ms`, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' }, signal: AbortSignal.timeout(5000), body: batch.join('\n'),
  });
  let delay = 150;
  try {
    await pending;
    ingestStats.accepted += batch.length;
  } catch {
    ingestStats.writeErrors++;
    queue = batch.concat(queue);
    ingestStats.dropped += Math.max(queue.length - 5000, 0);
    queue.length = Math.min(queue.length, 5000);
    if (ingestStats.writeErrors === 1 || ingestStats.writeErrors % 20 === 0) report('Influx write failed. Retrying the in-memory queue.');
    delay = 2500;
  } finally {
    pending = undefined;
    if (queue.length) scheduleFlush(report, delay);
  }
}

function enqueue(topic, payload, retained, report) {
  try { config().silence?.observe(topic, payload, retained); } catch { report('Could not rearm WattTrack silence alert.'); }
  const line = normalize(topic, payload, retained);
  if (!line) {
    if (!retained) ingestStats.rejected++;
    return;
  }
  if (queue.length >= 5000) {
    ingestStats.dropped++;
    return;
  }
  queue.push(line);
  scheduleFlush(report);
}

function parseCsv(csv) {
  let columns;
  const result = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!line || line[0] === '#') continue;
    const cells = (line.match(/(?:"(?:[^"]|"")*"|[^,]*)(?:,|$)/g) ?? []).map((cell) => {
      const val = cell.replace(/,$/, '');
      return val.startsWith('"') ? val.slice(1, -1).replace(/""/g, '"') : val;
    });
    if (cells.includes('_time') && cells.includes('_value')) {
      columns = cells;
    } else if (columns) {
      result.push(Object.fromEntries(columns.filter(Boolean).map((key) => [key, cells[columns.indexOf(key)]])));
    }
  }
  return result;
}

function buildQuery(window, stop) {
  const [days, every] = ranges[window];
  const { device, gapMs } = config();
  const start = new Date(stop - days * dayMs).toISOString();
  const finish = new Date(stop).toISOString();
  return `base = from(bucket: "${bucket}")
  |> range(start: ${start}, stop: ${finish})
  |> filter(fn: (r) => r._measurement == "pzem" and r.device == "${device}")
base |> last() |> yield(name: "latest")
base |> filter(fn: (r) => r._field != "energy")
  |> aggregateWindow(every: ${every}, fn: mean, createEmpty: false, timeSrc: "_start")
  |> yield(name: "average")
counter = base |> filter(fn: (r) => r._field == "energy")
  |> difference(nonNegative: false, keepFirst: true) |> elapsed(unit: 1ms)
counter |> filter(fn: (r) => r.elapsed <= ${gapMs} and r._value >= 0.0)
  |> aggregateWindow(every: ${every}, fn: sum, createEmpty: false, timeSrc: "_start") |> yield(name: "observed")
counter |> filter(fn: (r) => r.elapsed > ${gapMs} or r._value < 0.0)
  |> map(fn: (r) => ({r with _value: float(v: r.elapsed)}))
  |> aggregateWindow(every: ${every}, fn: sum, createEmpty: false, timeSrc: "_start") |> yield(name: "uncoveredMs")
counter |> filter(fn: (r) => r._value < 0.0)
  |> aggregateWindow(every: ${every}, fn: count, createEmpty: false, timeSrc: "_start") |> yield(name: "decreases")`;
}

function collect(rows) {
  const latest = {};
  const buckets = new Map();
  for (const row of rows) {
    if (!row._value || !row._time) continue;
    const at = Date.parse(row._time);
    const value = Number(row._value);
    if (!Number.isFinite(at) || !Number.isFinite(value)) continue;
    if (row.result === 'latest') {
      latest[row._field] = { at, value };
      continue;
    }
    const bin = buckets.get(at) ?? { at };
    bin[row.result === 'average' ? row._field : row.result] = value;
    buckets.set(at, bin);
  }
  return { latest, rows: [...buckets.values()].sort((a, b) => a.at - b.at) };
}

function summarize(data, now, window) {
  const { timeZone, tariffs, rge, gapMs, staleSeconds, highPower, demo, device } = config();
  const pricing = rge?.pricing();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
  });
  const monthFor = (at) => {
    const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, value]));
    return `${parts.year}-${parts.month}`;
  };
  const months = {};
  if (window === '365d') {
    let [year, month] = monthFor(now - ranges[window][0] * dayMs).split('-').map(Number);
    const last = monthFor(now);
    for (let i = 0; i < 14; i++) {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      months[key] = { month: key, observedWh: null, buckets: 0, estimatedCost: null, flag: null };
      if (key === last) break;
      if (++month === 13) { month = 1; year++; }
    }
  }
  const quotes = new Map();
  const heat = {};
  const coverage = { observedWh: null, uncoveredMs: 0, decreases: 0 };
  for (const row of data.rows) {
    coverage.uncoveredMs += row.uncoveredMs ?? 0;
    coverage.decreases += row.decreases ?? 0;
    if (row.observed === undefined) continue;
    const parts = Object.fromEntries(formatter.formatToParts(row.at).map(({ type, value }) => [type, value]));
    const month = `${parts.year}-${parts.month}`;
    coverage.observedWh = (coverage.observedWh ?? 0) + row.observed;
    const monthData = months[month] ?? { month, observedWh: 0, buckets: 0, estimatedCost: null, flag: null };
    monthData.observedWh = (monthData.observedWh ?? 0) + row.observed;
    monthData.buckets++;
    if (pricing) {
      const day = month + '-' + parts.day;
      if (!quotes.has(day)) quotes.set(day, pricing(day));
      const rate = quotes.get(day);
      monthData.missingTariff ||= rate.price === null;
      monthData.missingTax ||= rate.price !== null && rate.gross === null;
      if (rate.flag && monthData.flag !== 'Mixed') monthData.flag = monthData.flag && monthData.flag !== rate.flag ? 'Mixed' : rate.flag;
      monthData.estimatedCost = monthData.missingTariff ? null : (monthData.estimatedCost ?? 0) + row.observed * rate.price / 1000;
      monthData.estimatedCostWithTaxes = monthData.missingTariff || monthData.missingTax ? null
        : (monthData.estimatedCostWithTaxes ?? 0) + row.observed * rate.gross / 1000;
    } else if (tariffs) {
      const rate = tariffs.months[month];
      const price = (rate?.basePerKwh ?? tariffs.defaultBasePerKwh) + (rate?.flagPer100Kwh ?? 0) / 100;
      monthData.estimatedCost = monthData.observedWh * price / 1000;
      monthData.flag = typeof rate?.flag === 'string' ? rate.flag.slice(0, 80) : null;
    }
    months[month] = monthData;
    const hour = `${parts.weekday}-${parts.hour}`;
    const cell = heat[hour] ?? { sum: 0, buckets: 0 };
    cell.sum += row.observed;
    cell.buckets++;
    heat[hour] = cell;
  }
  const energy = data.latest.energy;
  const power = data.latest.power;
  const age = energy ? Math.max(0, (now - energy.at) / 1000) : null;
  const alerts = [];
  if (staleSeconds && (age === null || age > staleSeconds)) alerts.push('Energy counter is stale or unavailable.');
  if (highPower && power && now - power.at <= gapMs && power.value >= highPower) alerts.push('Active power exceeds the configured threshold.');
  return { ...data, months: Object.values(months), heat, coverage, device, demo, timeZone, age,
    stale: age === null || age * 1000 > gapMs, tariffs: !!(tariffs || rge), autoRge: !!rge, alerts, ingest: { ...ingestStats } };
}

async function report(window) {
  const now = Date.now();
  const saved = cache.get(window);
  if (saved && now - saved.at < (window === '365d' ? 60000 : 5000)) return saved.promise;
  const promise = (async () => {
    const response = await influx(`query?org=${org}`, { method: 'POST', signal: AbortSignal.timeout(45000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/csv' },
      body: JSON.stringify({ query: buildQuery(window, now), dialect: { annotations: [], header: true } }),
    });
    return { ...summarize(collect(parseCsv(await response.text())), now, window), window, binMinutes: ranges[window][2] };
  })();
  cache.set(window, { at: now, promise });
  try { return await promise; } catch (error) { cache.delete(window); throw error; }
}

async function handleHttp(msg) {
  const route = msg.req.path;
  const assets = { '/': ['index.html', 'text/html; charset=utf-8'], '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'] };
  msg.headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'" };
  if (Object.hasOwn(assets, route)) {
    const [file, type] = assets[route];
    msg.headers['Content-Type'] = type;
    msg.payload = readFileSync(path.join(__dirname, 'public', file));
    return msg;
  }
  const window = msg.req.query.window ?? '24h';
  if (typeof window !== 'string' || !Object.hasOwn(ranges, window)) {
    msg.statusCode = 400;
    msg.payload = { error: 'Select 24h, 7d, 31d or 365d.' };
    return msg;
  }
  try {
    msg.payload = await report(window);
  } catch {
    msg.statusCode = 503;
    msg.payload = { error: 'The energy store is temporarily unavailable.' };
  }
  return msg;
}

async function refreshTariffs() {
  const rge = config().rge;
  if (!rge) return null;
  const ok = await rge.refresh();
  cache.clear();
  return ok;
}
async function checkSilence() { return (await config().silence?.check()) ?? false; }

module.exports = { refreshTariffs, checkSilence, enqueue, handleHttp, config, normalize, buildQuery, parseCsv, collect, summarize };
