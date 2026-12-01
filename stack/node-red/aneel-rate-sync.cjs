'use strict';
const fs=require('node:fs');
const path=require('node:path');
const dates=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
function dayKey(ms){
    const d=Object.fromEntries(dates.formatToParts(ms).map(x=>[x.type,x.value]));
    return [d.year,d.month,d.day].join('-');
}
const BASE='https://dadosabertos.aneel.gov.br/api/3/action/datastore_search';
const BASE_ID='fcf2906c-7c32-4b9b-a637-054e7a5234f4';
const FLAG_ID='0591b8f6-fe54-437b-b72b-1aa2efd46e42';
const FILTER={NumCNPJDistribuidora:'02016440000162',DscSubGrupo:'B1',DscModalidadeTarifaria:'Convencional',
    DscBaseTarifaria:'Tarifa de Aplicação',DscClasse:'Residencial',DscSubClasse:'Residencial',
    DscDetalhe:'Não se aplica',NomPostoTarifario:'Não se aplica',DscUnidadeTerciaria:'MWh'};
const COLORS={Verde:'green',Amarela:'yellow','Vermelha P1':'red1','Vermelha P2':'red2'};
const NAMES={Verde:'Verde',Amarela:'Amarela','Vermelha P1':'Vermelha · Patamar 1','Vermelha P2':'Vermelha · Patamar 2'};
const fixed=(n)=>Math.round(n*100000)/100000;
function date(s){
    if(typeof s!=='string'||!/^20\d\d-\d\d-\d\d$/.test(s))throw Error('Invalid date');
    if(!Number.isFinite(Date.parse(s))||new Date(Date.parse(s)).toISOString().slice(0,10)!==s)throw Error('Invalid date');
    return s;
}
function rate(s){
    // Feed encodes BRL/MWh with decimal comma (including zero written as ",00").
    if(typeof s!=='string'||!/^\d{0,5},\d{2}$/.test(s.trim()))throw Error('Invalid BRL/MWh amount');
    return fixed(Number(s.trim().replace(',','.'))/1000);
}
function monthEnd(s){
    return new Date(Date.UTC(+s.slice(0,4),+s.slice(5,7),0)).toISOString().slice(0,10);
}
function compile(tariffs,flags,now){
    const today=dayKey(now), month=today.slice(0,7)+'-01', checkedAt=new Date(now).toISOString();
    const floor=new Date(Date.UTC(+today.slice(0,4),+today.slice(5,7)-19,1)).toISOString().slice(0,10);
    const b=tariffs.map(r=>{
        if(!Object.entries(FILTER).every(([k,v])=>r[k]===v))throw Error('Unexpected tariff class');
        const from=date(r.DatInicioVigencia),until=date(r.DatFimVigencia);
        if(until<from)throw Error('Invalid tariff validity');
        if(until<floor)return null;
        const te=rate(r.VlrTE), tusd=rate(r.VlrTUSD);
        if(te<=0||tusd<=0||te+tusd>5)throw Error('Unexpected tariff amount');
        const reh=/ Nº ([\d.]+),/.exec(r.DscREH||'')?.[1];
        if(!reh)throw Error('Missing tariff resolution');
        return {from,until,te,tusd,base:fixed(te+tusd),reh};
    }).filter(Boolean).sort((a,b)=>a.from.localeCompare(b.from));
    if(b.some((x,i)=>i>0&&b[i-1].until>=x.from))throw Error('Overlapping base tariffs');
    const seen=new Set(), rates=[];
    // The official December bulletin preceded the CKAN row. Prefer CKAN once posted.
    // https://www.gov.br/aneel/pt-br/assuntos/noticias/2026/dezembro-tera-bandeira-tarifaria-verde
    if (month === '2026-12-01' && !flags.some(r => r.DatCompetencia === month)) {
        flags = [...flags, {DatCompetencia:month,NomBandeiraAcionada:'Verde',VlrAdicionalBandeira:',00'}];
    }
    for(const r of flags){
        const from=date(r.DatCompetencia),until=monthEnd(from);
        if(from<floor)continue;
        const id=r.NomBandeiraAcionada, extra=rate(r.VlrAdicionalBandeira);
        if(!from.endsWith('-01')||seen.has(from)||!Object.hasOwn(COLORS,id)||extra>1||(id==='Verde'?extra!==0:extra<=0))
            throw Error('Unexpected flag entry');
        seen.add(from);
        for(const x of b){
            if(x.from>until||x.until<from)continue;
            rates.push({from:x.from>from?x.from:from,until:x.until<until?x.until:until,
                brlPerKwh:fixed(x.base+extra),baseBrlPerKwh:x.base,flagBrlPerKwh:extra,
                flag:NAMES[id],flagColor:COLORS[id],flagMonth:from,checkedAt,
                description:'RGE B1 residencial convencional · ANEEL '+x.reh+' · TE + TUSD + bandeira; sem impostos e taxas'});
        }
    }
    // A partial response must not replace the previously confirmed data.
    if(!seen.has(month)||!rates.some(r=>r.from<=today&&r.until>=today))throw Error('Current tariff or flag not yet confirmed');
    const recent=new Date(Date.parse(today)-33*86400000).toISOString().slice(0,10);
    for(let ms=Date.parse(recent);ms<=Date.parse(today);ms+=86400000){
        const day=new Date(ms).toISOString().slice(0,10);
        if(!rates.some(r=>r.from<=day&&r.until>=day))throw Error('Incomplete recent rate data');
    }
    if(rates.length>60)throw Error('Unexpected rate table size');
    return {rates:rates.sort((a,b)=>b.from.localeCompare(a.from))};
}
async function get(params,network){
    const url=BASE+'?'+new URLSearchParams(params);
    const r=await network(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000),redirect:'error'});
    if(!r.ok)throw Error('ANEEL HTTP '+r.status);
    const data=await r.json();
    const records=data?.result?.records;
    if(!data?.success||!Array.isArray(records)||!records.length||records.length>48)throw Error('Unexpected ANEEL response');
    return records;
}
async function main(dir,now=Date.now(),network=globalThis.fetch){
    const [tariffs,flags]=await Promise.all([
        get({resource_id:BASE_ID,filters:JSON.stringify(FILTER),sort:'DatInicioVigencia desc',limit:'12'},network),
        get({resource_id:FLAG_ID,sort:'DatCompetencia desc',limit:'25'},network)
    ]);
    const result=compile(tariffs,flags,now);
    const file=path.join(dir,'tariffs.json'),temp=path.join(dir,'.tariffs-'+process.pid);
    try{
        fs.writeFileSync(temp,JSON.stringify(result)+'\n',{mode:0o600,flag:'wx'});
        fs.renameSync(temp,file);
    }finally{try{fs.unlinkSync(temp)}catch(e){if(e.code!=='ENOENT')throw e}}
    const today=dayKey(now),current=result.rates.find(r=>r.from<=today&&r.until>=today);
    return {date:today,flag:current.flag,base:current.baseBrlPerKwh,extra:current.flagBrlPerKwh,total:current.brlPerKwh,rates:result.rates.length};
}
module.exports={compile,rate,main,FILTER};
