import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { loadTypeScript } from '../../scripts/load-typescript.mjs';
const model=loadTypeScript('src/dictionary-admin/model.ts');
const row={lexeme:{id:'dragon',bg:'дракон',en:'dragon',category:'accessory',aliases:{bg:['дракон'],en:['dragon']}},active:true,approved:false};
const signal=value=>{const read=()=>value;read.set=next=>{value=next;};read.update=fn=>{value=fn(value);};return read;};
function fixture(){
  const requests=[],emitted=[];let status=200,data={revision:0,rows:[structuredClone(row)]};
  const angular={Component:()=>value=>value,signal,output:()=>({emit:()=>emitted.push(true)})};
  const source=fs.readFileSync(new URL('./dictionary-admin.component.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{target:9,module:1,experimentalDecorators:true}}).outputText;
  const module={exports:{}};
  vm.runInNewContext(`(function(require,module,exports){${js}\n})`,{structuredClone,JSON,Error,location:{hostname:'localhost'},AbortSignal,
    fetch:async(url,options)=>{requests.push({url,...options});return Response.json(data,{status});}
  })(id=>id==='@angular/core'?angular:model,module,module.exports);
  return {c:new module.exports.DictionaryAdminComponent(),requests,emitted,respond:(next,code=200)=>{data=next;status=code;}};
}
test('duplicate IDs and ID changes never replace an existing row',()=>{
  const snapshot={revision:3,rows:[row]};
  assert.throws(()=>model.updateRow(snapshot,row,null),/идентификатор/);
  assert.throws(()=>model.updateRow(snapshot,{...row,lexeme:{...row.lexeme,id:'other'}},'dragon'),/не може/);
  assert.equal(snapshot.rows[0].lexeme.id,'dragon');
});
test('DEV editing and publish confirmation are separate; rejected saves show errors without success',async()=>{
  const f=fixture();await f.c.load();f.c.edit(f.c.snapshot().rows[0]);f.c.field('en','friendly dragon');
  f.respond({error:'Конфликт'},409);await f.c.saveDraft();
  assert.match(f.c.error(),/Конфликт/);assert.equal(f.c.message(),'');assert.ok(f.c.draft());assert.equal(f.emitted.length,0);
  const updated={revision:1,rows:[{...structuredClone(row),lexeme:{...row.lexeme,en:'friendly dragon'}}]};
  f.respond(updated);await f.c.saveDraft();assert.equal(f.c.draft(),null);assert.match(f.c.message(),/DEV/);assert.equal(f.emitted.length,1);
  const plan={devRevision:1,prodRevision:0,changes:[{id:'dragon',before:null,after:row}]};
  f.respond(plan);await f.c.preparePublication();assert.deepEqual(f.c.preview(),plan);
  assert.equal(f.requests.at(-1).method,'GET');assert.ok(!f.requests.some(r=>r.url.endsWith('/publish')));
  f.respond({published:1,revision:1});await f.c.publish();
  assert.equal(f.requests.at(-1).url,'/api/nosia/admin/dictionary/publish');
  assert.deepEqual(JSON.parse(f.requests.at(-1).body),{devRevision:1,prodRevision:0,confirm:true});
  assert.equal(f.requests.at(-1).headers.Authorization,undefined);assert.equal(f.requests.at(-1).headers['X-Nosia-Local'],'1');
  assert.equal(f.c.preview(),null);assert.match(f.c.message(),/PROD/);
});
test('search/category/status filters, deactivation/restore and every edit clears approval',async()=>{
  const f=fixture();f.respond({revision:0,rows:[{...structuredClone(row),approved:true}]});await f.c.load();
  f.c.query.set('DRAGON');assert.equal(f.c.filtered().length,1);f.c.category.set('color');assert.equal(f.c.filtered().length,0);f.c.category.set('');
  f.c.status.set('approved');assert.equal(f.c.filtered().length,1);
  await f.c.toggle(f.c.snapshot().rows[0]);assert.equal(f.c.draft().active,false);assert.equal(f.c.draft().approved,false);
  f.c.flag('approved',true);f.c.aliases('en','dragon\nfriendly dragon');assert.equal(f.c.draft().approved,false);
  f.c.flag('approved',true);f.c.editShades('{"bright":"#00FF00"}');assert.equal(f.c.draft().approved,false);
  f.c.flag('active',true);assert.equal(f.c.draft().active,true);assert.equal(f.c.message(),'');
});
test('dictionary UI is Bulgarian and independent of prompt language; public app renders it only inside localhost administration',()=>{
  const source=fs.readFileSync(new URL('./dictionary-admin.component.ts',import.meta.url),'utf8');
  const app=fs.readFileSync(new URL('../main.ts',import.meta.url),'utf8');
  assert.doesNotMatch(source,/promptLang|DICTIONARY_ADMIN_SECRET|Bearer /);
  assert.match(source,/Потвърди публикуването в PROD/);assert.match(source,/Отказ/);
  assert.ok(app.indexOf('@if(devAdmin)')<app.indexOf('<nosia-dictionary-admin'));
  assert.match(app,/readonly devAdmin = isDevMode\(\) && this.localCloud/);
});
