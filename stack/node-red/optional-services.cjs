'use strict';
const fs = require('node:fs');
const path = require('node:path');
const aneel = require('./aneel-rate-sync.cjs');
const rge = require('./rge-tax-sync.cjs');

function load(file, empty) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return empty; }
}

function makeTariffService(dataDir) {
  const dir = path.join(dataDir, 'rge-tariff-cache');
  const taxFile = path.join(dir, 'pis-cofins.json');
  let running;
  return {
    refresh() {
      return running ??= (async () => {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const results = await Promise.allSettled([aneel.main(dir), rge.sync(taxFile)]);
        return results[0].status === 'fulfilled' && results[1].status === 'fulfilled' && results[1].value.status === 'ok';
      })().finally(() => { running = undefined; });
    },
    pricing() {
      const rates = load(path.join(dir, 'tariffs.json'), {}).rates;
      const taxes = load(taxFile, {}).rates;
      return day => {
        const rate = (Array.isArray(rates) ? rates : []).find(r => r.from <= day && day <= r.until);
        const pair = taxes?.[day.slice(0, 7)];
        const price = Number.isFinite(rate?.brlPerKwh) && rate.brlPerKwh >= 0 ? rate.brlPerKwh : null;
        const valid = day.startsWith('2026-') && Array.isArray(pair) && pair.length === 2
          && pair.every(n => Number.isFinite(n) && n >= 0) && pair[0] <= 3 && pair[1] <= 12;
        // The verified 2026 RGE B1 model excludes ICMS from the PIS/Cofins base.
        const gross = valid && price !== null ? price / ((1 - .17) * (1 - (pair[0] + pair[1]) / 100)) : null;
        return { price, gross, flag: typeof rate?.flag === 'string' ? rate.flag.slice(0, 80) : null };
      };
    },
  };
}

function silenceMonitor({ dataDir, topic, token, device, clock = Date.now, network = globalThis.fetch }) {
  if (!/^[A-Za-z0-9_-]{12,64}$/.test(topic)) throw Error('Choose a dedicated ntfy topic of 12–64 letters, digits, underscores or hyphens.');
  if (token && !/^[A-Za-z0-9_-]{10,128}$/.test(token)) throw Error('Invalid ntfy token format.');
  const marker = path.join(dataDir, 'silence-attempted');
  const prefix = 'pzem/ref/' + device + '/';
  let recent = clock(), seen = false, armed = true;
  return {
    observe(name, payload, retained) {
      if (retained !== false || !name.startsWith(prefix) || !['power','energy','voltage','current'].includes(name.slice(prefix.length))
          || typeof payload !== 'string' || !/^-?\d{1,10}(\.\d{1,5})?$/.test(payload.trim())) return;
      recent = clock();
      if (!seen || !armed) {
        try { fs.unlinkSync(marker); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      seen = armed = true;
    },
    async check() {
      const now = clock();
      if (now < recent) recent = now;
      if (!armed || now - recent <= 300000) return false;
      armed = false;
      try {
        fs.closeSync(fs.openSync(marker, 'wx', 0o600));
      } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
      const resp = await network('https://ntfy.sh/', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', Cache: 'no', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify({ topic, title: 'WattTrack sensor silent', message: 'WattTrack has not received fresh meter readings for over five minutes.', priority: 4, tags: ['warning'] }),
      });
      if (!resp.ok) throw Error('ntfy rejected the notification');
      const receipt = await resp.json();
      if (receipt?.topic !== topic || receipt.event !== 'message' || typeof receipt.id !== 'string' || !receipt.id)
        throw Error('ntfy did not confirm the notification');
      return true;
    },
  };
}

module.exports = { makeTariffService, silenceMonitor };
