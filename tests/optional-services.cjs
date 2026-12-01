'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { compile, FILTER } = require('../stack/node-red/aneel-rate-sync.cjs');
const { parse, sync } = require('../stack/node-red/rge-tax-sync.cjs');
const { silenceMonitor } = require('../stack/node-red/optional-services.cjs');

const withTemp = fn => async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watttrack-unit.'));
  try { await fn(dir); } finally { fs.rmSync(dir, { force: true, recursive: true }); }
};

test('December official flag fallback uses the ANEEL base and defers to the actual CKAN row', () => {
  const base = [{ ...FILTER, DatInicioVigencia: '2026-06-19', DatFimVigencia: '2027-06-18',
    VlrTE:'356,11', VlrTUSD:'588,50', DscREH:'Resolução Nº 3.590, de 2026' }];
  const flags = ['2026-10-01','2026-11-01'].map(d => ({DatCompetencia:d, NomBandeiraAcionada:'Verde', VlrAdicionalBandeira:',00'}));
  const dec = Date.parse('2026-12-01T15:00Z');
  assert.equal(compile(base,flags,dec).rates[0].brlPerKwh, .94461);
  assert.equal(compile(base,[...flags,{DatCompetencia:'2026-12-01',NomBandeiraAcionada:'Amarela',VlrAdicionalBandeira:'25,00'}],dec).rates[0].brlPerKwh, .96961);
  assert.throws(() => compile(base,flags,Date.parse('2027-01-01T15:00Z')));
});

test('only confirmed PIS/Cofins pairs load; source failures preserve the atomic cache', withTemp(async dir => {
  const markup = n => ['Segue as informações das tarifas para o ano de 2026:','Mês','Janeiro','Fevereiro','PIS','1,00','1,10','Cofins','4,00',n].map(s => '<p>' + s + '</p>').join('');
  assert.equal(parse(markup('—'))['2026-02'], undefined);
  assert.throws(() => parse(markup('5,10').replace('2026','2027')));
  const file = path.join(dir, 'rates.json');
  const source = n => async () => new Response(markup(n), { headers: { 'Content-Type': 'text/html' } });
  assert.deepEqual((await sync(file,source('5,10'))).rates['2026-02'], [1.1,5.1]);
  assert.deepEqual((await sync(file,source('—'))).rates['2026-02'], [1.1,5.1]);
  assert.deepEqual((await sync(file,async () => { throw Error('offline'); })).rates['2026-02'], [1.1,5.1]);
}));

test('historical costs are recomputed from measured energy with confirmed rates only', withTemp(async dir => {
  const cacheDir = path.join(dir, 'rge-tariff-cache');
  fs.mkdirSync(cacheDir);
  const cfg = { demo: false, device: 'meter-test' };
  fs.writeFileSync(path.join(dir,'secrets.json'), JSON.stringify(cfg));
  Object.assign(process.env,{PZEM_SECRETS_FILE:path.join(dir,'secrets.json'),PZEM_DATA_DIR:dir,PZEM_OPTIONAL_TARIFFS:'',PZEM_TIME_ZONE:'',PZEM_RGE_AUTO:'1',PZEM_NTFY_TOPIC:''});
  const service = require('../stack/node-red/service.cjs');
  fs.writeFileSync(path.join(cacheDir,'tariffs.json'), JSON.stringify({rates:[{from:'2026-12-01',until:'2026-12-31',brlPerKwh:.94461,flag:'Verde'}]}));
  const now = Date.parse('2026-12-02T18:00:00Z');
  const input = {latest:{}, rows:[{at:Date.parse('2026-12-01T03:00Z'),observed:1000}]};
  const pending = service.summarize(input,now,'24h').months[0];
  assert.equal(pending.estimatedCost,.94461);
  assert.equal(pending.estimatedCostWithTaxes,null);
  assert.equal(pending.missingTax,true);
  fs.writeFileSync(path.join(cacheDir,'pis-cofins.json'), JSON.stringify({rates:{'2026-12':[1,4]}}));
  const confirmed = service.summarize(input,now,'24h').months[0];
  assert(confirmed.estimatedCostWithTaxes > .94461);
  const incomplete = service.summarize({latest:{}, rows:[...input.rows,{at:Date.parse('2026-12-01T02:00Z'),observed:1000}]},now,'24h').months.find(m => m.month === '2026-11');
  assert.equal(incomplete.estimatedCost,null);
  assert.equal(incomplete.missingTariff,true);
}));

test('silence alerts only after five minutes, once per outage; fresh meter traffic rearms', withTemp(async dir => {
  let now = 0, sent = 0;
  const topic = 'unit-test-only';
  const z = {dataDir:dir,topic,device:'meter-test',clock:()=>now,network:async (url,opt)=>{
    assert.equal(url,'https://ntfy.sh/');
    assert.equal(opt.headers.Cache,'no');
    const m = JSON.parse(opt.body);
    assert.equal(m.topic,topic);
    assert(!m.message.includes('meter-test'));
    sent++;
    return Response.json({topic,event:'message',id:'test'});
  }};
  const m = silenceMonitor(z);
  now = 299999; m.observe('pzem/ref/meter-test/power','50',true); m.observe('pzem/ref/meter-test/temperature','25',false);
  now = 300000; assert.equal(await m.check(),false);
  now++; assert.equal(await m.check(),true);
  assert.equal(await m.check(),false);
  const restarted = silenceMonitor(z);
  now += 300001; assert.equal(await restarted.check(),false);
  restarted.observe('pzem/ref/meter-test/power','-1',false);
  now += 300001; assert.equal(await restarted.check(),true);
  assert.equal(sent,2);
}));

test('public flow has unique IDs and only references nodes from its own export', () => {
  const flow = require('../stack/node-red/flows.json');
  const ids = new Set(flow.map(n => n.id));
  assert.equal(ids.size,flow.length);
  for (const n of flow) for (const id of [n.z,n.type === 'mqtt in' ? n.broker : null,...(n.wires??[]).flat()].filter(Boolean)) assert(ids.has(id));
});
