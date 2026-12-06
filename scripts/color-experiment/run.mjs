import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {loadTypeScript} from '../load-typescript.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
export const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
export function plan(config) {
  if(!/^#[\da-f]{6}$/i.test(config.target)||!['illustrated','preserve'].includes(config.mode)||
     !['yes','no','auto'].includes(config.glasses)||!['yes','no','uncertain','analyzing'].includes(config.detected))throw Error('Invalid settings');
  if(!Array.isArray(config.seeds)||!config.seeds.length||new Set(config.seeds).size!==config.seeds.length||config.seeds.some(s=>!Number.isSafeInteger(s)||s<0||s>2147483647))throw Error('Invalid seeds');
  if(!Array.isArray(config.variants)||!config.variants.length||new Set(config.variants.map(v=>v.id)).size!==config.variants.length||config.variants.some(v=>!/^\w+$/.test(v.id)||![v.description,v.hue].every(s=>typeof s==='string'&&s.trim()&&!/[\r\n]/.test(s))))throw Error('Invalid variants');
  const count=config.seeds.length*config.variants.length;
  if(!Number.isSafeInteger(config.maxRequests)||config.maxRequests<1||count>config.maxRequests||!Number.isSafeInteger(config.pauseMs)||config.pauseMs<15000)throw Error('Invalid request budget or pacing');
  const source=fs.readFileSync(path.join(root,'src/main.ts'),'utf8');
  const tree=ts.createSourceFile('main.ts',source,ts.ScriptTarget.Latest,true);
  const app=tree.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='App');
  const methods=app.members.filter(n=>ts.isMethodDeclaration(n)&&['defaultPrompt','colorInfo','glassesInstruction'].includes(n.name.getText(tree)));
  const js=ts.transpileModule(`class Prompt {${methods.map(n=>n.getText(tree)).join('\n')}}`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  const {describeColor}=loadTypeScript(path.join(root,'src/color-description.ts'));
  const Prompt=vm.runInNewContext(js+'\nPrompt',{describeColor});
  const model=Object.assign(new Prompt(),{color:()=>config.target,renderMode:()=>config.mode,glassesMode:()=>config.glasses,glassesStatus:()=>config.detected});
  const base=model.defaultPrompt('en'),color=model.colorInfo();
  const replaceOnce=(text,old,value)=>{if(text.split(old).length!==2)throw Error('Prompt template has changed; review before execution');return text.replace(old,value);};
  const variants=config.variants.map(v=>{
    let prompt=replaceOnce(base,`Use ${color.en} (${color.hex}, ${color.rgb})`,`Use ${v.description} (${color.hex}, ${color.rgb})`);
    prompt=replaceOnce(prompt,`Maintain the selected ${color.hueEn} hue`,`Maintain the selected ${v.hue} hue`);
    if(prompt.length>5000)throw Error('Prompt exceeds Worker limit');
    return {...v,prompt,promptHash:hash(prompt)};
  });
  return {config,count,sourceHash:hash(source),variants};
}

export async function execute(prepared,dir,{approved=false,fetchImpl=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}) {
  if(!approved)throw Error('Real requests require explicit approval and --execute');
  const {config,variants}=prepared;
  if(fs.existsSync(path.join(dir,'attempts.jsonl'))||fs.existsSync(path.join(dir,'protocol.json')))throw Error('Existing run; never overwrite or automatically retry');
  const refs=[0,1].map(i=>fs.readFileSync(path.join(dir,`reference-${i}.png`)));
  for(const b of refs)if(b.length<24||b.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||b.readUInt32BE(16)<1||b.readUInt32BE(20)<1||b.readUInt32BE(16)>=512||b.readUInt32BE(20)>=512)throw Error('References must be PNG, each dimension below 512');
  const limitResponse=await fetchImpl('http://127.0.0.1:4201/api/nosia/admin/limits',{headers:{'X-Nosia-Local':'1'},signal:AbortSignal.timeout(20000)});
  const limits=await limitResponse.json();
  const dev=limits.users?.find(u=>u.userId==='test_user_dev');
  if(!limitResponse.ok||![dev?.remaining,limits.dailyLimit,limits.total].every(Number.isFinite)||dev.remaining<prepared.count||limits.dailyLimit-limits.total<prepared.count)throw Error('Insufficient confirmed DEV limits');
  fs.writeFileSync(path.join(dir,'limits-before.json'),JSON.stringify(limits,null,2),{flag:'wx'});
  for(const v of variants)fs.writeFileSync(path.join(dir,`prompt-${v.id}.txt`),v.prompt,{flag:'wx'});
  fs.writeFileSync(path.join(dir,'protocol.json'),JSON.stringify({...prepared,referenceHashes:refs.map(hash),createdAt:new Date().toISOString()},null,2),{flag:'wx'});
  const ledger=path.join(dir,'attempts.jsonl');
  const fd=fs.openSync(ledger,'wx');
  try {
    let attempt=0;
    for(let i=0;i<config.seeds.length;i++)for(const v of variants){
      if(attempt>=config.maxRequests)throw Error('Hard request ceiling');
      const record={id:`${v.id}-${i+1}`,variant:v.id,seed:config.seeds[i],attempt:++attempt,startedAt:new Date().toISOString(),state:'submitted',promptFile:`prompt-${v.id}.txt`,cost:null};
      fs.writeSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);
      const start=Date.now();
      try {
        const form=new FormData();form.append('prompt',v.prompt);form.append('seed',String(record.seed));form.append('aspectRatio','auto');
        refs.forEach((b,index)=>form.append(`image${index}`,new Blob([b],{type:'image/png'}),`reference-${index}.png`));
        const r=await fetchImpl('http://127.0.0.1:4201/api/nosia/generate',{method:'POST',headers:{'X-Nosia-Local':'1'},body:form,signal:AbortSignal.timeout(240000)});
        const bytes=Buffer.from(await r.arrayBuffer());
        // Keep only known result headers, never authentication or cookies.
        const names=['content-type','retry-after','x-nosia-seed','x-nosia-request-id','x-nosia-width','x-nosia-height'];
        Object.assign(record,{status:r.status,headers:Object.fromEntries(names.map(k=>[k,r.headers.get(k)]).filter(([,v])=>v!==null)),durationMs:Date.now()-start});
        record.actualSeed=r.headers.get('x-nosia-seed');
        if(r.ok&&r.headers.get('content-type')?.startsWith('image/png')){
          record.image=`${record.id}.png`;record.sha256=hash(bytes);record.state='success';
          fs.writeFileSync(path.join(dir,record.image),bytes,{flag:'wx'});
        }else {record.state='failed';fs.writeFileSync(path.join(dir,`${record.id}-error.txt`),bytes,{flag:'wx'});}
      }catch(e){Object.assign(record,{state:'failed',error:String(e),durationMs:Date.now()-start});}
      fs.writeFileSync(path.join(dir,`${record.id}.json`),JSON.stringify(record,null,2),{flag:'wx'});
      fs.writeSync(fd,JSON.stringify(record)+'\n');fs.fsyncSync(fd);
      if(record.state!=='success')throw Error('Stopped after failed attempt; no retries. Respect Retry-After and obtain a new decision.');
      if(record.actualSeed!==String(record.seed))throw Error('Seed mismatch; stop experiment');
      await sleep(config.pauseMs);
    }
  }finally{fs.closeSync(fd);}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [configFile,dir,...flags]=process.argv.slice(2);
  if(!configFile||!dir||flags.some(f=>f!=='--execute'))throw Error('Usage: node scripts/color-experiment/run.mjs config.json .experiments/run [--execute]');
  const output=path.resolve(dir);
  if(!output.startsWith(path.join(root,'.experiments')+path.sep))throw Error('New runs must use an ignored .experiments subdirectory');
  const prepared=plan(JSON.parse(fs.readFileSync(configFile,'utf8')));
  if(flags.includes('--execute'))await execute(prepared,output,{approved:true});
  else console.log(JSON.stringify({offline:true,requests:prepared.count,sourceHash:prepared.sourceHash,variants:prepared.variants},null,2));
}
