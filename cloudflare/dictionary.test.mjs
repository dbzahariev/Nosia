import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import main from './main.js';
import { validateRows } from './dictionary.mjs';

const migration=readFileSync(new URL('./migrations/0001_dictionary.sql',import.meta.url),'utf8');
const suggestionsMigration=readFileSync(new URL('./migrations/0002_dictionary_suggestions.sql',import.meta.url),'utf8');
const ROOT='/api/nosia/admin/dictionary';
const dragon={lexeme:{id:'dragon',bg:'дракон',en:'dragon',category:'accessory',articleEn:'a',aliases:{bg:['дракон','дракона'],en:['dragon']}},active:true,approved:false};
const PROD_SUGGESTIONS='/api/nosia/dictionary/suggestions';
const suggestionHeaders={'Content-Type':'application/json',Origin:'https://dbzahariev.github.io'};
function database(t){
  const sql=new DatabaseSync(':memory:');sql.exec(migration);sql.exec(suggestionsMigration);t.after(()=>sql.close());
  let reads=0,writes=0;
  const db={prepare(query){let args=[];return {bind(...values){args=values;return this;},async first(){reads++;return sql.prepare(query).get(...args);},async run(){writes++;const result=sql.prepare(query).run(...args);return {success:true,meta:{changes:Number(result.changes)}};}};}};
  let batchQueue=Promise.resolve();
  db.batch=statements=>{
    const operation=batchQueue.then(async()=>{
      assert.ok(statements.length<=10);sql.exec('BEGIN');
      try{const results=[];for(const statement of statements)results.push(await statement.run());sql.exec('COMMIT');return results;}
      catch(error){sql.exec('ROLLBACK');throw error;}
    });batchQueue=operation.catch(()=>{});return operation;
  };
  return {db,sql,reads:()=>reads,writes:()=>writes};
}
function fixture(t){
  const dev=database(t),prod=database(t);let ai=0,gateRequests=0,releases=0,gateStatus=200;
  const env={DICTIONARY_DEV:dev.db,DICTIONARY_PROD:prod.db,DICTIONARY_ADMIN_SECRET:'dictionary-fixture-only',DEV_GENERATION_SECRET:'generation-fixture-only',DEV_ADMIN_SECRET:'limits-fixture-only',
    AI:{run(){ai++;assert.fail('Dictionary operations must never use AI');}},
    EDGE_RATE_LIMITER:{limit:async()=>({success:true})},
    REQUEST_GATE:{getByName:()=>({fetch:async(url)=>{if(url.endsWith('/release')){releases++;return Response.json({});}gateRequests++;return Response.json({lease:'fixture-lease'},{status:gateStatus});}})},
    ASSETS:{fetch(){assert.fail('Dictionary API must not reach assets');}}
  };
  const send=(path='',method='GET',body,token='dictionary-fixture-only',headers={})=>main.fetch(new Request('https://nosia.example'+(path.startsWith('/api/')?path:ROOT+path),{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
  const snapshot=async()=>{
    const response=await send(),data=await response.json();
    assert.equal(response.status,200,JSON.stringify(data));
    assert.ok(Number.isSafeInteger(data.revision));
    assert.ok(Array.isArray(data.rows));
    return data;
  };
  return {env,dev,prod,send,snapshot,ai:()=>ai,gateRequests:()=>gateRequests,releases:()=>releases,setGateStatus:status=>{gateStatus=status;}};
}

test('seeded dictionary accepts every existing modifier and still rejects new grammar',async t=>{
  const f=fixture(t),snapshot=await f.snapshot();
  const modifiers=snapshot.rows.filter(row=>row.lexeme.category==='modifier').map(row=>row.lexeme.id).sort();
  assert.deepEqual(modifiers,['bright','flagBearer','longer','shorter']);
  assert.doesNotThrow(()=>validateRows(snapshot.rows));
  const unsupported=structuredClone(dragon);unsupported.lexeme.category='modifier';unsupported.lexeme.id='fly';
  assert.throws(()=>validateRows([...snapshot.rows,unsupported]),/Неподдържан модификатор/);
  assert.equal(f.dev.writes(),0);assert.equal(f.prod.writes(),0);
});

test('D1 lifecycle: dragon add/edit/disable/restore and reload; PROD changes only after approved publication',async t=>{
  const f=fixture(t),initial=await f.snapshot();
  assert.equal(initial.revision,0);
  const save=async rows=>{const before=await f.snapshot();const r=await f.send('','PUT',{revision:before.revision,rows});assert.equal(r.status,200);return r.json();};
  await save([...initial.rows,structuredClone(dragon)]);
  assert.ok(JSON.parse(f.dev.sql.prepare('SELECT payload FROM dictionary_state').get().payload).some(row=>row.lexeme.id==='dragon'));
  let dev=await f.snapshot();dev.rows.find(row=>row.lexeme.id==='dragon').lexeme.en='friendly dragon';await save(dev.rows);
  dev=await f.snapshot();dev.rows.find(row=>row.lexeme.id==='dragon').active=false;await save(dev.rows);
  assert.ok(!(await (await f.send('/read')).json()).entries.some(entry=>entry.id==='dragon'));
  dev=await f.snapshot();dev.rows.find(row=>row.lexeme.id==='dragon').active=true;await save(dev.rows);
  assert.ok((await (await f.send('/read')).json()).entries.some(entry=>entry.id==='dragon'));
  assert.equal((await (await f.send('/preview')).json()).changes.length,0);
  assert.ok(!(await (await f.send('/api/nosia/dictionary','GET',undefined,null)).json()).entries.some(entry=>entry.id==='dragon'));
  dev=await f.snapshot();dev.rows.find(row=>row.lexeme.id==='dragon').approved=true;await save(dev.rows);
  const plan=await (await f.send('/preview')).json();assert.deepEqual(plan.changes.map(c=>c.id),['dragon']);
  assert.equal((await f.send('/publish','POST',{devRevision:plan.devRevision,prodRevision:plan.prodRevision,confirm:false})).status,400);
  const result=await f.send('/publish','POST',{devRevision:plan.devRevision,prodRevision:plan.prodRevision,confirm:true});assert.equal(result.status,200);
  const published=await (await f.send('/api/nosia/dictionary','GET',undefined,null)).json();assert.equal(published.entries.find(e=>e.id==='dragon').en,'friendly dragon');
  assert.equal((await f.send('/publish','POST',{devRevision:plan.devRevision,prodRevision:plan.prodRevision,confirm:true})).status,409);
  // An unapproved deactivation never alters PROD; explicit approval propagates it.
  dev=await f.snapshot();Object.assign(dev.rows.find(row=>row.lexeme.id==='dragon'),{active:false,approved:false});await save(dev.rows);
  assert.equal((await (await f.send('/preview')).json()).changes.length,0);
  dev=await f.snapshot();dev.rows.find(row=>row.lexeme.id==='dragon').approved=true;await save(dev.rows);
  const disable=await (await f.send('/preview')).json();
  assert.equal((await f.send('/publish','POST',{devRevision:disable.devRevision,prodRevision:disable.prodRevision,confirm:true})).status,200);
  assert.ok(!(await (await f.send('/api/nosia/dictionary','GET',undefined,null)).json()).entries.some(e=>e.id==='dragon'));
  assert.equal(f.ai(),0);assert.equal(f.gateRequests(),f.releases());
});

test('D1 CAS prevents concurrent DEV overwrites and stale publication after DEV edits',async t=>{
  const f=fixture(t),before=await f.snapshot();
  const a=[...before.rows,structuredClone(dragon)],b=structuredClone(a);b.at(-1).lexeme.en='other dragon';
  const results=await Promise.all([f.send('','PUT',{revision:before.revision,rows:a}),f.send('','PUT',{revision:before.revision,rows:b})]);
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const plan=await (await f.send('/preview')).json(),current=await f.snapshot();
  await f.send('','PUT',{revision:current.revision,rows:current.rows});
  assert.equal((await f.send('/publish','POST',{devRevision:plan.devRevision,prodRevision:plan.prodRevision,confirm:true})).status,409);
  assert.equal(f.prod.writes(),0);
});

test('duplicate IDs/normalized synonyms, invalid schema, cycles, unknown fields and unsupported grammar are rejected without writes',async t=>{
  const f=fixture(t),base=await f.snapshot();
  const invalid=[];
  invalid.push([...base.rows,base.rows[0]]);
  const collision=structuredClone(dragon);collision.lexeme.aliases.bg=['ДОБАВИ'];invalid.push([...base.rows,collision]);
  const cycle=structuredClone(dragon);cycle.lexeme.parent='dragon';invalid.push([...base.rows,cycle]);
  const badHex=structuredClone(dragon);Object.assign(badHex.lexeme,{category:'color',hex:'#XXFFFF'});invalid.push([...base.rows,badHex]);
  const grammar=structuredClone(dragon);Object.assign(grammar.lexeme,{category:'modifier',id:'fly'});invalid.push([...base.rows,grammar]);
  const unknown=structuredClone(dragon);unknown.lexeme.sql='DROP TABLE dictionary_state';invalid.push([...base.rows,unknown]);
  const aliases=structuredClone(dragon);aliases.lexeme.aliases.en=[];invalid.push([...base.rows,aliases]);
  invalid.push([],[null]);
  invalid.push(base.rows.slice(1)); // Existing entries are disabled, never silently deleted or renamed.
  for(const rows of invalid)assert.equal((await f.send('','PUT',{revision:base.revision,rows})).status,400);
  assert.equal(f.dev.writes(),0);assert.equal((await f.snapshot()).revision,0);
});

test('parallel PROD publications use atomic CAS and a failed D1 write cannot report success',async t=>{
  const f=fixture(t),dev=await f.snapshot(),approved={...structuredClone(dragon),approved:true};
  assert.equal((await f.send('','PUT',{revision:dev.revision,rows:[...dev.rows,approved]})).status,200);
  const plan=await (await f.send('/preview')).json(),body={devRevision:plan.devRevision,prodRevision:plan.prodRevision,confirm:true};
  const outcomes=await Promise.all([f.send('/publish','POST',body),f.send('/publish','POST',body)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
  const current=await f.snapshot(),real=f.env.DICTIONARY_DEV;
  f.env.DICTIONARY_DEV={prepare(query){if(query.startsWith('SELECT'))return real.prepare(query);return {bind(){return this;},async run(){return {success:false,meta:{changes:0}};}};}};
  const rejected=await f.send('','PUT',{revision:current.revision,rows:current.rows});assert.equal(rejected.status,503);
  assert.equal((await f.snapshot()).revision,current.revision);
});

test('partial approval cannot publish missing parent; non-approved records stay DEV-only',async t=>{
  const f=fixture(t),dev=await f.snapshot();
  const parent=structuredClone(dragon),child=structuredClone(dragon);child.lexeme={...child.lexeme,id:'smallDragon',bg:'малък дракон',en:'small dragon',parent:'dragon',aliases:{bg:['малък дракон'],en:['small dragon']}};child.approved=true;
  assert.equal((await f.send('','PUT',{revision:dev.revision,rows:[...dev.rows,parent,child]})).status,200);
  assert.equal((await f.send('/preview')).status,400);assert.equal(f.prod.writes(),0);
});

test('public is read-only PROD with GET CORS; administrative role is separate and checked before D1/body parsing',async t=>{
  const f=fixture(t);
  for(const token of [null,'generation-fixture-only','limits-fixture-only','wrong']){
    const r=await f.send('','PUT',{bad:'body'},token);assert.equal(r.status,401);assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);
    assert.ok(!(await r.text()).includes('fixture-only'));
  }
  assert.equal(f.dev.reads(),0);assert.equal(f.prod.reads(),0);
  for(const method of ['POST','PUT','DELETE','OPTIONS'])assert.equal((await f.send('/api/nosia/dictionary',method,undefined,null)).status,405);
  const r=await f.send('/api/nosia/dictionary','GET',undefined,null,{Origin:'https://dbzahariev.github.io'});assert.equal(r.status,200);assert.equal(r.headers.get('Access-Control-Allow-Origin'),'*');
  assert.equal(f.dev.reads(),0);assert.equal(f.prod.reads(),1);
  assert.equal((await f.send('','GET',undefined,'dictionary-fixture-only',{Origin:'https://outside.example'})).status,403);
  assert.equal((await f.send('/unknown')).status,404);
  assert.equal((await f.send('/publish','GET')).status,405);
  f.env.DICTIONARY_ADMIN_SECRET=f.env.DEV_GENERATION_SECRET;
  assert.equal((await f.send()).status,503);
});

test('missing D1, database errors, rate limits and oversized body never report success',async t=>{
  const f=fixture(t);delete f.env.DICTIONARY_DEV;
  assert.equal((await f.send()).status,503);assert.equal(f.gateRequests(),f.releases());
  f.env.DICTIONARY_DEV={prepare(){throw Error('private database details');}};
  const error=await f.send();assert.equal(error.status,503);assert.ok(!(await error.text()).includes('private database details'));
  f.env.DICTIONARY_DEV=f.dev.db;f.setGateStatus(429);assert.equal((await f.send()).status,429);
  f.setGateStatus(200);
  assert.equal((await f.send('','PUT',{padding:'x'.repeat(262145)})).status,413);
  f.env.EDGE_RATE_LIMITER={limit:async()=>({success:false})};
  assert.equal((await f.send('/api/nosia/dictionary','GET',undefined,null)).status,429);
  assert.throws(()=>validateRows([{...dragon,active:'yes'}]));
});

test('both D1 bindings use separate IDs and the same migration directory',()=>{
  const config=readFileSync(new URL('./wrangler.toml',import.meta.url),'utf8');
  for(const name of ['DEV','PROD'])assert.match(config,new RegExp('binding = "DICTIONARY_'+name+'"'));
  const ids=[...config.matchAll(/database_id = "([^"]+)"/g)].map(match=>match[1]);
  assert.equal(ids.length,2);assert.notEqual(ids[0],ids[1]);
  assert.equal([...config.matchAll(/migrations_dir = "migrations"/g)].length,2);
});

test('NOS-36 current canonical words, aliases and compound components are ignored; DEV and PROD stay isolated',async t=>{
  const f=fixture(t),initial=await f.snapshot();
  const known=await f.send(PROD_SUGGESTIONS,'POST',{terms:['SHIRT','очилата','fur','traditional','please','dark','green']},null,suggestionHeaders);
  assert.equal(known.status,200);assert.deepEqual(await known.json(),{accepted:0,ignored:7});
  assert.equal((await f.send('','PUT',{revision:initial.revision,rows:[...initial.rows,structuredClone(dragon)]})).status,200);
  const before=JSON.stringify(await f.snapshot());
  f.prod.sql.prepare('UPDATE dictionary_state SET payload = ? WHERE id = 1').run(JSON.stringify([...initial.rows,structuredClone(dragon)]));
  const dev=await f.send('/suggestions','POST',{terms:['dragon','пелерина']},undefined,{'Content-Type':'application/json'});
  assert.deepEqual(await dev.json(),{accepted:1,ignored:1});
  const prod=await f.send(PROD_SUGGESTIONS,'POST',{terms:['dragon','пелерина']},null,suggestionHeaders);
  assert.deepEqual(await prod.json(),{accepted:2,ignored:0});
  assert.deepEqual(f.dev.sql.prepare('SELECT normalized_term FROM dictionary_suggestions ORDER BY normalized_term').all().map(row=>row.normalized_term),['пелерина']);
  assert.equal(f.prod.sql.prepare('SELECT COUNT(*) AS n FROM dictionary_suggestions').get().n,2);
  assert.equal(JSON.stringify(await f.snapshot()),before);
  assert.equal(f.prod.sql.prepare('SELECT revision FROM dictionary_state').get().revision,0);assert.equal(f.ai(),0);
  const approved={...structuredClone(dragon),approved:true};
  f.prod.sql.prepare('UPDATE dictionary_state SET payload = ? WHERE id = 1').run(JSON.stringify([...initial.rows,approved]));
  assert.deepEqual(await (await f.send(PROD_SUGGESTIONS,'POST',{terms:['dragon']},null,suggestionHeaders)).json(),{accepted:0,ignored:1});
  approved.active=false;f.prod.sql.prepare('UPDATE dictionary_state SET payload = ? WHERE id = 1').run(JSON.stringify([...initial.rows,approved]));
  assert.deepEqual(await (await f.send(PROD_SUGGESTIONS,'POST',{terms:['dragon']},null,suggestionHeaders)).json(),{accepted:1,ignored:0});
});

test('NOS-36 atomic UPSERT deduplicates NFC/case and increments pending only without replacing initial data',async t=>{
  const f=fixture(t),post=terms=>f.send(PROD_SUGGESTIONS,'POST',{terms},null,suggestionHeaders);
  const first=await post(['ПЕЛЕРИНА','пелерина','E\u0301TOFFE','étoffe']);
  assert.deepEqual(await first.json(),{accepted:2,ignored:2});
  const initial=f.prod.sql.prepare("SELECT * FROM dictionary_suggestions WHERE normalized_term = 'пелерина'").get();
  const replies=await Promise.all(Array.from({length:5},()=>post(['пелерина'])));
  assert.ok(replies.every(reply=>reply.status===200));
  const updated=f.prod.sql.prepare("SELECT * FROM dictionary_suggestions WHERE normalized_term = 'пелерина'").get();
  assert.equal(updated.occurrence_count,6);assert.equal(updated.term,'ПЕЛЕРИНА');assert.equal(updated.first_seen_at,initial.first_seen_at);
  assert.match(updated.last_seen_at,/^\d{4}-\d{2}-\d{2}T.*Z$/);assert.equal(f.prod.sql.prepare('SELECT COUNT(*) AS n FROM dictionary_suggestions').get().n,2);
  for(const status of ['approved','rejected']){
    f.prod.sql.prepare('UPDATE dictionary_suggestions SET status = ? WHERE id = ?').run(status,initial.id);
    assert.deepEqual(await (await post(['пелерина'])).json(),{accepted:0,ignored:1});
    assert.equal(f.prod.sql.prepare('SELECT occurrence_count FROM dictionary_suggestions WHERE id = ?').get(initial.id).occurrence_count,6);
  }
});

test('NOS-36 strict suggestion schema, size and privacy checks store no fragments or extra metadata',async t=>{
  const f=fixture(t),post=body=>f.send(PROD_SUGGESTIONS,'POST',body,null,suggestionHeaders);
  for(const body of [null,[],{}, {terms:'cape'}, {terms:[42]}, {terms:['пелерина'],environment:'dev'}, {terms:Array(11).fill('пелерина')}]){
    assert.equal((await post(body)).status,400,JSON.stringify(body));
  }
  assert.equal((await post({terms:['x'.repeat(4096)]})).status,413);
  const malformed=await main.fetch(new Request('https://nosia.example'+PROD_SUGGESTIONS,{method:'POST',headers:suggestionHeaders,body:'{'}),f.env);
  assert.equal(malformed.status,400);
  assert.equal((await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,{Origin:suggestionHeaders.Origin})).status,400);
  const terms=['sample@example.com','https://example.com/cape','+359888123456','ул. Примерна 12','abc123','foo-bar',"o'cape",'caре','а','ж'.repeat(51)];
  const ignored=await post({terms});assert.deepEqual(await ignored.json(),{accepted:0,ignored:10});
  assert.equal(f.prod.sql.prepare('SELECT COUNT(*) AS n FROM dictionary_suggestions').get().n,0);assert.equal(f.dev.writes(),0);
});

test('NOS-36 PROD CORS/preflight, separate approximate edge quota, fail-closed and AI independence',async t=>{
  const f=fixture(t),keys=[];
  f.setGateStatus(429); // A generation/admin gate rejection cannot consume the public suggestions quota.
  f.env.EDGE_RATE_LIMITER={limit:async({key})=>{keys.push(key);return {success:true};}};
  for(const Origin of ['https://dbzahariev.github.io','https://nosia.dbzahariev.workers.dev']){
    const preflight=await f.send(PROD_SUGGESTIONS,'OPTIONS',undefined,null,{Origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'});
    assert.equal(preflight.status,200);assert.equal(preflight.headers.get('Vary'),'Origin');assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),Origin);
    assert.equal(preflight.headers.get('Access-Control-Allow-Methods'),'POST');
  }
  for(const Origin of ['https://outside.example','null','https://dbzahariev.github.io.evil.example']){
    const denied=await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,{...suggestionHeaders,Origin});
    assert.equal(denied.status,403);assert.equal(denied.headers.get('Access-Control-Allow-Origin'),null);assert.equal(denied.headers.get('Vary'),'Origin');
  }
  assert.equal((await f.send(PROD_SUGGESTIONS,'GET',undefined,null,suggestionHeaders)).status,405);
  const preflight=await f.send(PROD_SUGGESTIONS,'OPTIONS',undefined,null,{Origin:suggestionHeaders.Origin,'Access-Control-Request-Method':'PUT'});assert.equal(preflight.status,403);
  const allowed=await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,{...suggestionHeaders,'CF-Connecting-IP':'192.0.2.1'});
  assert.equal(allowed.status,200);assert.equal(allowed.headers.get('Cache-Control'),'no-store');assert.equal(allowed.headers.get('Access-Control-Allow-Origin'),suggestionHeaders.Origin);
  assert.equal(keys.at(-1),'suggestions:prod:192.0.2.1');assert.equal(f.gateRequests(),0);assert.equal(f.ai(),0);
  f.env.EDGE_RATE_LIMITER={limit:async()=>({success:false})};const limited=await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,suggestionHeaders);
  assert.equal(limited.status,429);assert.equal(limited.headers.get('Retry-After'),'60');
  delete f.env.EDGE_RATE_LIMITER;assert.equal((await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,suggestionHeaders)).status,503);
  f.env.EDGE_RATE_LIMITER={limit:async()=>({success:true})};
  const batch=f.prod.db.batch;f.prod.db.batch=async()=>[{success:false}];
  assert.equal((await f.send(PROD_SUGGESTIONS,'POST',{terms:['непознатост']},null,suggestionHeaders)).status,503);
  f.prod.db.batch=batch;f.prod.sql.exec('DROP TABLE dictionary_suggestions');
  const unmigrated=await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,suggestionHeaders);
  assert.equal(unmigrated.status,503);assert.equal((await unmigrated.text()).includes('SQLITE'),false);
  delete f.env.DICTIONARY_PROD;
  assert.equal((await f.send(PROD_SUGGESTIONS,'POST',{terms:['пелерина']},null,suggestionHeaders)).status,503);
});

test('NOS-36 DEV suggestions reuse dictionary authorization and admin protection before reading D1',async t=>{
  const f=fixture(t),headers={'Content-Type':'application/json'};
  for(const token of [null,'generation-fixture-only','limits-fixture-only'])assert.equal((await f.send('/suggestions','POST',{terms:['пелерина']},token,headers)).status,401);
  assert.equal(f.dev.reads(),0);assert.equal(f.prod.reads(),0);
  assert.equal((await f.send('/suggestions','POST',{terms:['пелерина']},undefined,{...headers,Origin:'https://outside.example'})).status,403);
  assert.equal((await f.send('/suggestions','GET')).status,405);
  f.setGateStatus(429);assert.equal((await f.send('/suggestions','POST',{terms:['пелерина']},undefined,headers)).status,429);
  f.setGateStatus(200);delete f.env.REQUEST_GATE;assert.equal((await f.send('/suggestions','POST',{terms:['пелерина']},undefined,headers)).status,503);
  assert.equal(f.dev.reads(),0);assert.equal(f.prod.writes(),0);
});
