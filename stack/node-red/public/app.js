'use strict';

const byId = (id) => document.getElementById(id);
const labels = {
  power: ['Active power', 'W', 0], voltage: ['Voltage', 'V', 1], current: ['Current', 'A', 2],
  energy: ['Energy used', 'kWh', 2], temperature: ['Temperature', '°C', 1], humidity: ['Humidity', '% RH', 1],
};
const durations = { '24h': 1, '7d': 7, '31d': 31, '365d': 365 };
const headings = { overview: 'Energy overview', history: 'Metric history', patterns: 'Monthly energy & patterns' };
const currency = new Intl.NumberFormat('en', { style: 'currency', currency: 'BRL' });
const cache = new Map();
let view = 'overview';
let lastState;
let requestNumber = 0;

function format(value, digits = 0) {
  if (value === null || value === undefined) return '—';
  return value.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function localTime(date, timeZone, options) {
  return new Intl.DateTimeFormat('en-GB', { timeZone, ...options }).format(date);
}

function create(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function metricCard(key, item, timeZone) {
  const [label, unit, digits] = labels[key];
  const card = create('article', 'card');
  const value = create('strong', 'card-value', format(key === 'energy' ? (item && item.value / 1000) : item?.value, digits));
  value.append(create('small', '', unit));
  card.append(create('span', 'card-label', key === 'energy' ? 'Meter counter' : label), value,
    create('span', 'card-time', item ? localTime(item.at, timeZone, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Awaiting readings'));
  return card;
}

function statistic(title, value) {
  const card = create('div', 'stat');
  card.append(create('strong', '', value), create('span', '', title));
  return card;
}

function surface(canvas) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return null;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.font = '11px system-ui, sans-serif';
  return { ctx, width, height, left: 52, right: width - 15, top: 12, bottom: height - 29 };
}

function plotArea(canvas, values, zeroBased, unit) {
  const area = surface(canvas);
  if (!area) return null;
  const { ctx, left, right, top, bottom, width, height } = area;
  if (!values.length) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#52665d';
    ctx.fillText('No readings for this range', width / 2, height / 2);
    return null;
  }
  const bottomValue = zeroBased ? 0 : Math.min(...values);
  const topValue = Math.max(...values, bottomValue + Math.abs(bottomValue) * 0.015 + 0.01);
  const span = topValue - bottomValue;
  const magnitude = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 2.5, 5, 10].find((n) => n * magnitude >= span / 4) ?? 10) * magnitude;
  const min = zeroBased ? 0 : Math.floor(bottomValue / step) * step;
  const max = Math.ceil(topValue / step) * step;
  const y = (value) => top + (max - value) * (bottom - top) / (max - min);
  for (let i = 0; i <= Math.round((max - min) / step); i++) {
    const value = min + i * step;
    const pos = y(value);
    ctx.strokeStyle = '#e2ece6';
    ctx.beginPath(); ctx.moveTo(left, pos); ctx.lineTo(right, pos); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillStyle = '#52665d';
    ctx.fillText(`${value.toLocaleString('en', { maximumFractionDigits: 4 })} ${unit}`, left - 6, pos + 4);
  }
  return { ...area, y };
}

function trend(canvas, report, key) {
  const convert = (row) => key === 'energy' ? row.observed && row.observed / 1000 : row[key];
  const data = report.rows.filter((row) => convert(row) !== undefined);
  const chart = plotArea(canvas, data.map(convert), ['power', 'current', 'energy'].includes(key), labels[key][1]);
  if (!chart) return;
  const { ctx, left, right, bottom, width, y } = chart;
  const now = Date.now();
  const timeSpan = durations[report.window] * 86400000;
  const start = now - timeSpan;
  const x = (time) => left + (time - start) * (right - left) / timeSpan;
  const ticks = width < 420 ? 4 : 6;
  for (let i = 0; i <= ticks; i++) {
    const fraction = i / ticks;
    ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center';
    ctx.fillStyle = '#52665d';
    ctx.fillText(localTime(start + fraction * timeSpan, report.timeZone,
      report.window === '24h' ? { hour: '2-digit', minute: '2-digit' } : { month: 'short', day: 'numeric' }),
    left + (right - left) * fraction, bottom + 20);
  }
  ctx.strokeStyle = '#188158'; ctx.fillStyle = '#188158'; ctx.lineWidth = 1.8;
  ctx.beginPath();
  let last;
  for (const row of data) {
    const at = Math.max(left, x(row.at));
    const height = y(convert(row));
    if (!last || row.at - last > report.binMinutes * 60000 * 1.1) ctx.moveTo(at, height);
    else ctx.lineTo(at, height);
    last = row.at;
  }
  ctx.stroke();
  const gapLimit = report.binMinutes * 60000 * 1.1;
  for (const [index, row] of data.entries()) {
    const before = data[index - 1]?.at ?? -Infinity;
    const after = data[index + 1]?.at ?? Infinity;
    if (data.length <= 60 || (row.at - before > gapLimit && after - row.at > gapLimit)) {
      ctx.beginPath(); ctx.arc(Math.max(left, x(row.at)), y(convert(row)), 2.2, 0, 2 * Math.PI); ctx.fill();
    }
  }
}

function monthlyChart(months) {
  const chart = plotArea(byId('monthly-chart'), months.filter((m) => m.observedWh !== null).map((m) => m.observedWh / 1000), true, 'kWh');
  if (!chart) return;
  const { ctx, left, right, bottom, width, y } = chart;
  const slot = (right - left) / months.length;
  for (const [i, month] of months.entries()) {
    const offset = left + i * slot;
    const top = y(month.observedWh / 1000);
    ctx.fillStyle = i === months.length - 1 ? '#77b79a' : '#27875f';
    if (month.observedWh !== null) ctx.fillRect(offset + slot * 0.17, top, slot * 0.66, bottom - top);
    if (width > 520 || i % 2 === 0) {
      ctx.textAlign = 'center'; ctx.fillStyle = '#52665d';
      const name = localTime(Date.parse(`${month.month}-15T12:00:00Z`), 'UTC', { month: 'short' });
      ctx.fillText(width > 690 ? `${name} ’${month.month.slice(2, 4)}` : name, offset + slot / 2, bottom + 20);
    }
  }
}

function showOverview(data) {
  byId('cards').replaceChildren(...['power', 'voltage', 'current', 'energy'].map((key) => metricCard(key, data.latest[key], data.timeZone)));
  const climate = ['temperature', 'humidity'].filter((key) => data.latest[key]);
  byId('climate-cards').replaceChildren(...(climate.length
    ? climate.map((key) => metricCard(key, data.latest[key], data.timeZone))
    : [create('p', 'footnote', 'No ambient readings in this range.')]));
  const populated = data.coverage.observedWh !== null;
  byId('energy-total').textContent = format(populated ? data.coverage.observedWh / 1000 : null, 2);
  byId('gap-time').textContent = populated || data.coverage.uncoveredMs ? `${format(data.coverage.uncoveredMs / 60000, 1)} min` : '—';
  byId('resets').textContent = format(data.latest.energy ? data.coverage.decreases : null);
  const billable = data.months.filter(m => m.observedWh !== null);
  byId('overview-cost').textContent = data.tariffs && populated && billable.every(m => Number.isFinite(m.estimatedCost))
    ? currency.format(billable.reduce((sum, m) => sum + m.estimatedCost, 0)) : data.tariffs ? '—' : 'Off';
  trend(byId('power-chart'), data, 'power');
}

function aggregates(data, key) {
  const values = data.rows.map((r) => r[key]).filter((value) => value !== undefined);
  if (!values.length) return [null, null, null];
  return [Math.min(...values), values.reduce((sum, value) => sum + value, 0) / values.length, Math.max(...values)];
}

function showHistory(data) {
  const key = byId('metric-filter').value;
  const [label, unit, digits] = labels[key];
  byId('history-caption').textContent = `${label} · ${data.binMinutes}-minute ${key === 'energy' ? 'interval totals' : 'averages'}`;
  const stats = key === 'energy'
    ? [statistic('Energy used', data.coverage.observedWh === null ? '—' : `${format(data.coverage.observedWh / 1000, 2)} kWh`),
      statistic('Counter decreases', format(data.coverage.decreases))]
    : aggregates(data, key).map((v, i) => statistic(['Low', 'Mean', 'High'][i], `${format(v, digits)} ${unit}`));
  byId('history-stats').replaceChildren(...stats);
  const rows = Object.entries(labels).map(([metric, [name, metricUnit, precision]]) => {
    const row = create('tr');
    if (metric === 'energy') {
      row.append(create('td', '', 'Meter counter / energy used'), create('td', '', `${format(data.latest.energy && data.latest.energy.value / 1000, 2)} kWh`));
      const cell = create('td', '', data.coverage.observedWh === null ? '—' : `${format(data.coverage.observedWh / 1000, 2)} kWh observed`);
      cell.colSpan = 3;
      row.append(cell);
    } else row.append(create('td', '', `${name} (${metricUnit})`),
      ...[data.latest[metric]?.value, ...aggregates(data, metric)].map((v) => create('td', '', format(v, precision))));
    return row;
  });
  byId('metrics-table').replaceChildren(...rows);
  trend(byId('history-chart'), data, key);
}

function displayHeatmap(heat) {
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
  const highest = Math.max(1, ...Object.values(heat).map((cell) => cell.sum / cell.buckets));
  const heading = create('tr');
  heading.append(create('th', '', 'Day'), ...hours.map((h) => create('th', '', h)));
  const rows = weekdays.map((day) => {
    const row = create('tr');
    const label = create('th', '', day);
    label.scope = 'row';
    row.append(label);
    for (const hour of hours) {
      const value = heat[`${day}-${hour}`];
      const average = value ? value.sum / value.buckets : null;
      const cell = create('td', average === null ? '' : `h${Math.max(1, Math.ceil(5 * average / highest))}`);
      cell.title = `${day} ${hour}:00 · ${average === null ? 'no data' : `${format(average / 1000, 3)} kWh average (${value.buckets} bins)`}`;
      cell.setAttribute('aria-label', cell.title);
      row.append(cell);
    }
    return row;
  });
  const table = create('table', 'heatmap');
  const header = create('thead'); const body = create('tbody');
  header.append(heading); body.append(...rows); table.append(header, body);
  byId('heatmap').replaceChildren(table);
}

function showPatterns(data) {
  monthlyChart(data.months);
  const current = data.months.at(-1);
  const previous = data.months.at(-2);
  const monthLabel = (month) => month?.observedWh != null ? `${month.month} · ${format(month.observedWh / 1000, 1)} kWh` : 'No data';
  const comparison = [statistic('Current month to date', monthLabel(current)),
    statistic('Previous month', monthLabel(previous)),
    statistic('Missing interval time', `${format(data.coverage.uncoveredMs / 3600000, 1)} h`)];
  byId('comparison').replaceChildren(...comparison);
  displayHeatmap(data.heat);
  byId('tariff-caption').textContent = data.autoRge
    ? 'RGE B1 residential estimates: ANEEL tariff and flag, plus confirmed 2026 taxes where available. Excludes other bill charges.'
    : data.tariffs ? 'Configured BRL rates and flag add-ons. Taxes and fees are outside this estimate.' : 'Disabled. Add a local tariff file to estimate energy charges.';
  const notice = byId('tariff-notice');
  const warnings = [];
  if (data.autoRge && data.months.some(x => x.missingTariff)) warnings.push('An official tariff or flag is pending for part of this period. Affected cost estimates are blank.');
  if (data.autoRge && data.months.some(x => x.missingTax)) warnings.push('Tax rates are not confirmed for part of this period. The tax-inclusive estimate stays blank; pre-tax costs and measured energy are still available.');
  notice.textContent = warnings.join(' ');
  notice.hidden = !warnings.length;
  const target = byId('cost-table');
  target.replaceChildren();
  if (!data.tariffs) return;
  const table = create('table'); const header = create('thead'); const body = create('tbody'); const heading = create('tr');
  heading.append(...['Month', 'Observed energy', 'Flag', 'Estimated pre-tax cost', ...(data.autoRge ? ['Estimated with taxes'] : [])].map((h) => create('th', '', h)));
  header.append(heading);
  for (const item of [...data.months].reverse()) {
    const row = create('tr');
    row.append(...[item.month, item.observedWh === null ? '—' : `${format(item.observedWh / 1000, 2)} kWh`, item.flag ?? '—', Number.isFinite(item.estimatedCost) ? currency.format(item.estimatedCost) : '—', ...(data.autoRge ? [Number.isFinite(item.estimatedCostWithTaxes) ? currency.format(item.estimatedCostWithTaxes) : '—'] : [])].map((v) => create('td', '', v)));
    body.append(row);
  }
  table.append(header, body); target.append(table);
}

function show(data, current) {
  lastState = { data, current };
  byId('provenance').hidden = !data.demo;
  byId('meter').textContent = `${data.demo ? 'Demo meter' : data.device} · ${data.timeZone}`;
  const connectivity = current.latest.energy ? (current.stale ? 'Counter stale' : 'Receiving data') : 'Waiting for data';
  byId('connection').textContent = connectivity;
  byId('connection').dataset.stale = current.stale;
  byId('refresh-time').textContent = `Updated ${localTime(Date.now(), data.timeZone, { hour: '2-digit', minute: '2-digit' })}`;
  byId('footer-zone').textContent = `Times shown in ${data.timeZone}`;
  byId('alerts').textContent = current.alerts.join(' ');
  byId('alerts').hidden = !current.alerts.length;
  if (view === 'overview') showOverview(data);
  if (view === 'history') showHistory(data);
  if (view === 'patterns') showPatterns(data);
}

async function fetchReport(window) {
  if (cache.has(window)) return cache.get(window);
  const response = await fetch(`/api/report?window=${window}`);
  if (!response.ok) throw Error(`Report unavailable (HTTP ${response.status}).`);
  const report = await response.json();
  cache.set(window, report);
  return report;
}

async function refresh() {
  const request = ++requestNumber;
  const window = view === 'patterns' ? '365d' : view === 'history' ? byId('range-filter').value : '24h';
  try {
    const current = await fetchReport('24h');
    const data = window === '24h' ? current : await fetchReport(window);
    if (request !== requestNumber) return;
    byId('error').hidden = true;
    show(data, current);
  } catch (error) {
    if (request !== requestNumber) return;
    byId('error').textContent = error.message;
    byId('error').hidden = false;
    byId('connection').textContent = 'Report unavailable';
    byId('connection').dataset.stale = true;
  }
}

for (const [value, [label]] of Object.entries(labels)) {
  const option = create('option', '', label); option.value = value; byId('metric-filter').append(option);
}
for (const button of document.querySelectorAll('[data-view]')) {
  button.addEventListener('click', () => {
    view = button.dataset.view;
    byId('page-title').textContent = headings[view];
    for (const tab of document.querySelectorAll('[data-view]')) {
      if (tab === button) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
      byId(tab.dataset.view).hidden = tab !== button;
    }
    void refresh();
  });
}
byId('metric-filter').addEventListener('change', refresh);
byId('range-filter').addEventListener('change', refresh);
let resize;
window.addEventListener('resize', () => {
  clearTimeout(resize);
  resize = setTimeout(() => { if (lastState) void refresh(); }, 120);
});
setInterval(() => { cache.clear(); void refresh(); }, 30000);
void refresh();
