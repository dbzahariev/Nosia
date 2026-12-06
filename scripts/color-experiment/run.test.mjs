import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {plan,execute} from './run.mjs';
const config=JSON.parse(fs.readFileSync(new URL('./kiwi.config.json',import.meta.url)));
test('offline plans isolate description/hue for different HEX targets',()=>{
 for(const target of ['#212A18','#FF0000']){
  const p=plan({...config,target});assert.equal(p.count,15);
  const normalize=v=>v.prompt.replace(v.description,'DESCRIPTION').replace(`Maintain the selected ${v.hue} hue`,'Maintain the selected HUE hue');
  assert.equal(new Set(p.variants.map(normalize)).size,1);
  assert.ok(p.variants.every(v=>v.prompt.includes(target)));
 }
});
test('invalid budgets, IDs and seeds fail closed',()=>{
 for(const patch of [{maxRequests:14},{pauseMs:0},{target:'red'},{seeds:[1,1]},{seeds:[-1]},{variants:[{id:'../secret',description:'x',hue:'x'}]}])assert.throws(()=>plan({...config,...patch}));
});
test('execution is blocked without approval before any network call',async()=>{
 let calls=0;await assert.rejects(execute(plan(config),'unused',{fetchImpl:()=>{calls++;}}),/approval/);assert.equal(calls,0);
});
test('budget failures and 429 never produce hidden retries',async()=>{
 const parent='.experiments';fs.mkdirSync(parent,{recursive:true});
 const dir=fs.mkdtempSync(path.join(parent,'runner-test-'));
 const png=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(png);png.writeUInt32BE(500,16);png.writeUInt32BE(500,20);
 for(const i of [0,1])fs.writeFileSync(path.join(dir,`reference-${i}.png`),png);
 let posts=0,gets=0;
 const limits={dailyLimit:50,total:0,users:[{userId:'test_user_dev',remaining:30}]};
 const fakeFetch=async(url)=>{
  if(url.endsWith('/limits')){gets++;return Response.json(limits);}
  posts++;return Response.json({error:'Too many requests'},{status:429,headers:{'retry-after':'23'}});
 };
 limits.users[0].remaining=0;
 await assert.rejects(execute(plan(config),dir,{approved:true,fetchImpl:fakeFetch}),/limits/);assert.equal(posts,0);
 limits.users[0].remaining=30;
 await assert.rejects(execute(plan(config),dir,{approved:true,fetchImpl:fakeFetch,sleep:()=>assert.fail('Must stop')}),/no retries/);
 assert.equal(posts,1);assert.equal(gets,2);
 const lines=fs.readFileSync(path.join(dir,'attempts.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 assert.equal(lines.length,2);assert.equal(lines[0].state,'submitted');assert.equal(lines[1].state,'failed');
 assert.equal(lines[1].headers['retry-after'],'23');
 await assert.rejects(execute(plan(config),dir,{approved:true,fetchImpl:fakeFetch}),/Existing run/);assert.equal(posts,1);
});
