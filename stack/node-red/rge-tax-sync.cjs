'use strict';
const fs=require('node:fs'), path=require('node:path');
const source='https://www.cpfl.com.br/rge/pis-cofins';
const months='Janeiro Fevereiro Março Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro'.split(' ');
const keyRx=/^2026-(0[1-9]|1[0-2])$/;
const limit=512*1024;
function validPair(a) {
    return Array.isArray(a)&&a.length===2&&a.every(n=>Number.isFinite(n)&&n>=0)&&a[0]<=3&&a[1]<=12;
}
function parse(html) {
    const entries=Array.from(html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi), x=>x[1].replace(/<[^>]+>/g,'').replace(/(?:&nbsp;|&#160;)/gi,' ').replace(/&#(?:8211|8212);|&[mn]dash;/g,'—').replace(/\s+/g,' ').trim().normalize('NFC'));
    const headings=entries.map((s,i)=>/^Segue as informações das tarifas para o ano de 2026:$/.test(s)?i:-1).filter(i=>i>=0);
    if (headings.length!==1) throw Error('Tabela RGE 2026 não encontrada de forma inequívoca');
    const start=headings[0]+1;
    const cols=entries.slice(start,start+39);
    const p=cols.indexOf('PIS'), c=cols.indexOf('Cofins'), count=p-1;
    if (cols[0]!=='Mês'||count<1||count>12||c!==p+count+1||cols.length<c+1+count||cols.slice(1,p).some((m,i)=>m!==months[i])) throw Error('Estrutura inesperada da tabela RGE');
    const row={};
    const percent=/^\d{1,2},\d{2}\s*%?$/;
    const blank=/^(?:|[-–—])$/;
    for(let i=0;i<count;i++){
        const a=cols[p+1+i], b=cols[c+1+i];
        if (blank.test(a)||blank.test(b)){
            if(i!==count-1||!(blank.test(a)||percent.test(a))||!(blank.test(b)||percent.test(b)))throw Error('Lacuna inesperada na tabela RGE');
            continue;
        }
        if(!percent.test(a)||!percent.test(b))throw Error('Percentual inválido na tabela RGE');
        const pair=[a,b].map(s=>Number(s.replace(/\s*%$/,'').replace(',','.')));
        if(!validPair(pair))throw Error('Percentual fora da faixa esperada');
        row['2026-'+String(i+1).padStart(2,'0')]=pair;
    }
    if(!Object.keys(row).length)throw Error('Tabela RGE vazia');
    return row;
}
function readCache(file) {
    try {
        const rates=JSON.parse(fs.readFileSync(file,'utf8')).rates;
        if(!rates||Array.isArray(rates)||typeof rates!=='object'||Object.entries(rates).some(([k,v])=>!keyRx.test(k)||!validPair(v))) throw Error('Cache RGE inválido');
        return rates;
    } catch(e) {if(e.code==='ENOENT')return {};throw e;}
}
async function fetchTable(network){
    const response=await network(source,{signal:AbortSignal.timeout(15000),redirect:'error',headers:{Accept:'text/html','User-Agent':'WattTrack tariff sync (residential energy estimates)'}});
    if(!response.ok||!response.headers.get('content-type')?.toLowerCase().startsWith('text/html'))throw Error('Resposta RGE HTTP '+response.status);
    const reader=response.body.getReader();
    let size=0;
    const chunks=[];
    try{
        while(true){
            const {value,done}=await reader.read();
            if(done)break;
            size+=value.byteLength;
            if(size>limit)throw Error('Resposta RGE grande demais');
            chunks.push(value);
        }
    } finally {await reader.cancel().catch(()=>{});}
    return parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
async function sync(file,network=globalThis.fetch){
    const cached=readCache(file);
    try{
        const fetched=await fetchTable(network);
        const rates={...cached,...fetched};
        if(Object.keys(fetched).some(k=>JSON.stringify(fetched[k])!==JSON.stringify(cached[k]))){
            const temp=path.join(path.dirname(file),'.rge-tax-'+process.pid+'-'+require('node:crypto').randomUUID());
            try{
                fs.writeFileSync(temp,JSON.stringify({rates})+'\n',{mode:0o600,flag:'wx'});
                fs.renameSync(temp,file);
            }finally{try{fs.unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')throw e;}}
        }
        return {status:'ok',rates};
    }catch(e){return {status:'cached',rates:cached,error:String(e.message).slice(0,140)};}
}
module.exports={parse,sync};
