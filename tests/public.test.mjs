import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {databaseSessionStore} from '../server/database-sessions.mjs';
import {DatabaseSync} from 'node:sqlite';
import {deviceIdentity} from '../server/identity.mjs';
import {createRelay} from '../server/relay.mjs';
class MemoryDatabase {
  database=new DatabaseSync(':memory:');
  constructor(){this.database.exec(readFileSync(new URL('../netlify/database/migrations/20261224074500_school_sessions.sql',import.meta.url),'utf8'));}
  sql={unsafe:async(text,values)=>this.database.prepare(text.replace(/\$[0-9]+/g,'?')).all(...values)};
}
test('public visitors receive independent secure identities without a ChatGPT account',()=>{
  const r=new Request('https://app.test/api/status',{headers:{'oai-authenticated-user-id':'forged-owner'}});
  const a=deviceIdentity(r),b=deviceIdentity(r);assert.notEqual(a.id,b.id);assert.notEqual(a.id,'forged-owner');
  assert.match(a.cookie,/Secure; HttpOnly; SameSite=Lax/);
  const repeat=deviceIdentity(new Request(r,{headers:{Cookie:a.cookie.split(';')[0]}}));
  assert.equal(repeat.id,a.id);assert.equal(repeat.cookie,null);
});
test('database records isolate devices and preserve CAS claims across checkpoints',async()=>{
  const blobs=new MemoryDatabase();const secret=randomBytes(32).toString('base64');
  const a=databaseSessionStore(blobs,secret,'a'),b=databaseSessionStore(blobs,secret,'b');
  const sample={phase:'scan',jar:[{value:'synthetic-secret'}]};
  await a.save(sample,Date.now()+10000);assert.equal(await b.load(),null);
  assert.ok(!JSON.stringify(blobs.database.prepare('SELECT * FROM school_sessions').all()).includes('synthetic-secret'));
  const version=(await a.load()).version;
  const results=await Promise.all([a.claim(version),a.claim(version)]);
  assert.equal(results.filter(Boolean).length,1);const lease=results.find(Boolean);
  assert.equal(await a.checkpoint({...sample,phase:'vpn'},Date.now()+10000,lease),true);
  assert.equal(await a.claim(lease),null);
  await a.remove();
  assert.equal(await a.save(sample,Date.now()+10000,lease),false);
  assert.equal(await a.load(),null);
  assert.equal(await a.save(sample,Date.now()+10000),true);
});
test('relay validates browser origin and forwards only server-authenticated device identity',async()=>{
 const config={CLASSROOM_BACKEND_URL:'https://jlu-classrooms-mobile.kaihai0609.chatgpt.site',CLASSROOM_BACKEND_TOKEN:'synthetic-service-token',CLASSROOM_GATEWAY_KEY:'synthetic-gateway-key'};
 const seen=[];
 const relay=createRelay({read:key=>config[key],transport:async(url,init)=>{seen.push({url,init});return Response.json({loggedIn:false});}});
 const a=await relay(new Request('https://app.test/api/status',{headers:{'oai-authenticated-user-id':'forged','X-Classroom-Device':'forged'}}));
 assert.equal(a.status,200);assert.equal(seen[0].init.headers['oai-authenticated-user-id'],undefined);
 assert.match(seen[0].init.headers['X-Classroom-Device'],/^[a-f0-9]{64}$/);
 assert.equal(seen[0].init.headers['OAI-Sites-Authorization'],'Bearer synthetic-service-token');
 const cookie=a.headers.get('Set-Cookie').split(';')[0];
 await relay(new Request('https://app.test/api/status',{headers:{Cookie:cookie}}));
 assert.equal(seen[0].init.headers['X-Classroom-Device'],seen[1].init.headers['X-Classroom-Device']);
 const denied=await relay(new Request('https://app.test/api/login',{method:'POST',headers:{Origin:'https://evil.test','X-Classroom-Request':'1'}}));
 assert.equal(denied.status,403);assert.equal(seen.length,2);
 const admin=await relay(new Request('https://app.test/api/connectivity'));assert.equal(admin.status,404);
 const post=await relay(new Request('https://app.test/api/logout',{method:'POST',headers:{Origin:'https://app.test','X-Classroom-Request':'1',Cookie:cookie}}));
 assert.equal(post.status,200);assert.equal(seen[2].init.headers.Origin,'https://jlu-classrooms-mobile.kaihai0609.chatgpt.site');
});
test('static mobile page has no platform sign-in or framework runtime requirement',()=>{
  const page=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  assert.ok(!page.includes('signin-with-chatgpt'));assert.ok(!page.includes('_next/'));
  assert.ok(page.includes('apple-mobile-web-app-capable'));assert.ok(page.includes('resume-login'));
});
