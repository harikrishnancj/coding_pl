import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp, hash, salvageReply} from './index.js';

function listen(app){const server=app.listen(0,'127.0.0.1');return new Promise(resolve=>server.once('listening',()=>resolve(server)));}
function client(server){return async(url,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};}
async function restore(fetchImpl,base){globalThis.fetch=fetchImpl;if(base===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=base;}
function mockReply(payload){
  return async(url,options)=>String(url).startsWith('https://mock.invalid')?new Response(JSON.stringify({choices:[{message:{content:typeof payload==='string'?payload:JSON.stringify(payload)}}]})): globalThis.__forgeOriginalFetch(url,options);
}

test('a large file can be edited with oldText/newText without a whole-file base',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-patch-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 const original='A'.repeat(70000)+'\nEDGE-MARKER\n'+'B'.repeat(1000);
 await fs.writeFile(path.join(workspace,'big.txt'),original);
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.__forgeOriginalFetch=originalFetch;
 globalThis.fetch=mockReply({message:'Targeted edit',changes:[{path:'big.txt',oldText:'EDGE-MARKER',newText:'PATCHED'}]});
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const result=await api('/chat','POST',{sessionId:session.id,message:'change the marker',provider:'compatible',model:'test'});
  assert.equal(result.status,200);
  assert.equal(result.data.proposals.length,1);
  assert.equal(result.data.proposals[0].baseHash,hash(original));
  assert.match(result.data.proposals[0].after,/PATCHED/);
  assert.ok(!result.data.proposals[0].after.includes('EDGE-MARKER'));
  const accepted=await api(`/sessions/${session.id}/proposals/${result.data.proposals[0].id}`,'POST',{decision:'accepted'});
  assert.equal(accepted.status,200);
  const onDisk=await fs.readFile(path.join(workspace,'big.txt'),'utf8');
  assert.match(onDisk,/PATCHED/);
  assert.equal(onDisk.length,original.length-'EDGE-MARKER'.length+'PATCHED'.length);
 }finally{await restore(originalFetch,originalBase);delete globalThis.__forgeOriginalFetch;if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('a patch whose oldText is missing or ambiguous is refused with a warning',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-patch-bad-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'a.txt'),'one\ntwo\none\n');
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.__forgeOriginalFetch=originalFetch;
 globalThis.fetch=mockReply({message:'Edit',changes:[{path:'a.txt',oldText:'missing',newText:'x'},{path:'a.txt',oldText:'one',newText:'1'}]});
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const result=await api('/chat','POST',{sessionId:session.id,message:'edit a.txt',provider:'compatible',model:'test'});
  assert.equal(result.status,200);
  assert.equal(result.data.proposals.length,0);
  assert.ok(result.data.warnings.some(w=>w.path==='a.txt'&&/not found/.test(w.reason)));
  assert.ok(result.data.warnings.some(w=>w.path==='a.txt'&&/2 places/.test(w.reason)));
  assert.match(result.data.session.messages.at(-1).content,/exactly once/);
 }finally{await restore(originalFetch,originalBase);delete globalThis.__forgeOriginalFetch;if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('a truncated JSON reply keeps its complete proposals',()=>{
 const partial='{"message":"Partly cut","changes":[{"path":"a.txt","content":"ok"},{"path":"b.txt","oldText":"x","newText":';
 const result=salvageReply(partial);
 assert.equal(result.message,'Partly cut');
 assert.equal(result.changes.length,1);
 assert.equal(result.changes[0].path,'a.txt');
});

test('a truncated provider reply still yields the complete proposals and a warning',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-salvage-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'ok.txt'),'old');
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.__forgeOriginalFetch=originalFetch;
 globalThis.fetch=mockReply('{"message":"Edit","changes":[{"path":"new.txt","content":"hello"},{"path":"ok.txt","content":"cut');
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const result=await api('/chat','POST',{sessionId:session.id,message:'make new.txt',provider:'compatible',model:'test'});
  assert.equal(result.status,200);
  assert.equal(result.data.proposals.length,1);
  assert.equal(result.data.proposals[0].path,'new.txt');
  assert.ok(result.data.warnings.some(w=>w.path==='(reply)'&&/cut off/.test(w.reason)));
  assert.match(result.data.session.messages.at(-1).content,/cut off/);
 }finally{await restore(originalFetch,originalBase);delete globalThis.__forgeOriginalFetch;if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('conversations can be renamed and deleted',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-rename-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const renamed=await api('/sessions/'+session.id,'PATCH',{title:'  Release planning  '});
  assert.equal(renamed.status,200);
  assert.equal(renamed.data.title,'Release planning');
  assert.equal((await api('/sessions/'+session.id,'PATCH',{title:''})).status,400);
  const deleted=await api('/sessions/'+session.id,'DELETE');
  assert.equal(deleted.status,200);
  assert.ok(!deleted.data.sessions.some(s=>s.id===session.id));
  assert.equal((await api('/sessions/'+session.id)).status,404);
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('an interrupted turn is marked failed after a restart',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-restart-'));
 const workspace=path.join(dir,'workspace'),dataDir=path.join(dir,'data');
 await fs.mkdir(workspace,{recursive:true});await fs.mkdir(dataDir,{recursive:true});
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir}));let api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  await new Promise(r=>server.close(r));
  const store=path.join(dataDir,'sessions.json');
  const saved=JSON.parse(await fs.readFile(store,'utf8'));
  saved[session.id].messages.push({id:'u1',role:'user',content:'half-finished request',provider:'demo',model:'demo',createdAt:new Date().toISOString()});
  await fs.writeFile(store,JSON.stringify(saved));
  server=await listen(await createApp({workspace,dataDir}));api=client(server);
  const loaded=(await api('/sessions/'+session.id)).data;
  assert.equal(loaded.messages[0].failed,true);
  assert.match(loaded.messages.at(-1).content,/Interrupted before a reply/);
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
