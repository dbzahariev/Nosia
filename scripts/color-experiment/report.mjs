// Offline only: read an existing run, verify its audit trail, render local HTML.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const [dataDir,measurementsFile,outputFile]=process.argv.slice(2);
if(!dataDir||!measurementsFile||!outputFile)throw Error('Usage: node report.mjs data-dir measurements.json output.html');
if(fs.existsSync(outputFile))throw Error('Output exists; preserve the previous report');
const read=f=>fs.readFileSync(path.join(dataDir,f),'utf8');
const measurements=JSON.parse(fs.readFileSync(measurementsFile,'utf8'));
const protocol=JSON.parse(read('protocol.json'));
const lines=read('attempts.jsonl').trim().split('\n').map(l=>JSON.parse(l));
const submitted=lines.filter(r=>r.state==='submitted'),finished=lines.filter(r=>r.state!=='submitted');
const ids=new Set(submitted.map(r=>r.id));
if(ids.size!==submitted.length||new Set(finished.map(r=>r.id)).size!==finished.length||finished.some(r=>!ids.has(r.id)))throw Error('Duplicate or unmatched ledger IDs');
const maximum=protocol.config?.maxRequests??protocol.maxRequests;
if(!Number.isSafeInteger(maximum)||submitted.length>maximum)throw Error('Request ceiling violated');
const success=finished.filter(r=>r.state==='success');
const safeName=n=>{if(typeof n!=='string'||path.basename(n)!==n)throw Error('Invalid artifact filename');return n;};
for(const r of success){
 const image=fs.readFileSync(path.join(dataDir,safeName(r.image)));
 if(crypto.createHash('sha256').update(image).digest('hex')!==r.sha256||r.actualSeed!==String(r.seed))throw Error('Image or seed audit failed');
 if(!measurements.images.some(m=>m.id===r.id))throw Error('Missing measurement');
}
if(measurements.images.length!==success.length)throw Error('Unexpected measurement count');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const number=n=>Number(n).toFixed(2);
const prompts=[...new Set(submitted.map(r=>safeName(r.promptFile)))];
const variants=protocol.variants;
// Ensure the shared numeric target is not inadvertently varied.
const target=protocol.config?.target??protocol.target;
if(target.toUpperCase()!==measurements.target.toUpperCase())throw Error('Measurement target differs from run');
const rows=measurements.variants.map(v=>`<tr><td>${esc(v.variant)}</td><td>${v.successes}</td><td>${number(v.mean)}</td><td>${number(v.median)}</td><td>${number(v.worst)}</td><td>${number(v.worstRegion)}</td></tr>`).join('');
const cards=submitted.map(s=>{
 const r=finished.find(x=>x.id===s.id),m=measurements.images.find(x=>x.id===s.id);
 return `<article><h3>${esc(s.id)} · seed ${s.seed}</h3>${r?.state==='success'?`<img alt="${esc(s.id)}" src="data:image/png;base64,${fs.readFileSync(path.join(dataDir,safeName(r.image))).toString('base64')}">`:'<p>Няма изображение: '+esc(r?.status??'Незавършен опит')+'</p>'}<p>${r?.durationMs??'?'} ms · ${r?.state??'неизвестен'}</p>${m?`<p>ΔE00 ${number(m.deltaE00)}</p><table>${m.regions.map(p=>`<tr><td>${esc(p.name)}</td><td>${p.medianRGB.join(', ')}</td><td>${number(p.deltaE00)}</td></tr>`).join('')}</table>`:''}</article>`;
});
const html=`<!doctype html><html lang="bg"><meta charset="utf-8"><title>Сравнение на цветови описания</title><style>body{font:16px/1.5 system-ui;margin:24px}table{border-collapse:collapse}td,th{padding:8px;border:1px solid #bbb}.grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px}article{border:1px solid #bbb;padding:10px}img{width:100%}pre{white-space:pre-wrap;overflow-wrap:anywhere}@media(max-width:900px){.grid{grid-template-columns:repeat(2,1fr)}}</style><h1>Сравнение на цветови описания · ${esc(target)}</h1><p>${submitted.length} заявки; ${success.length} изображения; ${finished.filter(r=>r.state==='failed').length} неуспешни; ${submitted.length-finished.length} незавършени. Известните откази са включени без повторения. Автоматичен победител не се избира; нужен е визуален преглед.</p><table><tr><th>Вариант</th><th>Изображения</th><th>Средно ΔE00</th><th>Медиана</th><th>Най-лош опит</th><th>Най-лоша област</th></tr>${rows}</table><h2>Всички опити</h2><div class="grid">${cards.join('')}</div><h2>Точни промптове</h2>${prompts.map(f=>`<details><summary>${esc(f)}</summary><pre>${esc(read(f))}</pre></details>`).join('')}<h2>Измерване</h2><p>sRGB D65, локално изрязване на долните и горните 20% по L*, медианен RGB на всяка област; равни тежести за областите. Малки ръчно избрани участъци не заменят сегментация и визуално QA. Разходът е неизвестен, когато API не го връща; това не означава нулев разход.</p><pre>${esc(JSON.stringify({target,variants,method:measurements.method,formulaValidation:measurements.formulaValidation},null,2))}</pre></html>`;
fs.writeFileSync(outputFile,html,{flag:'wx'});
console.log(JSON.stringify({requests:submitted.length,success:success.length,failures:finished.filter(r=>r.state==='failed').length,seedAndHashAudit:'PASS',report:outputFile}));
