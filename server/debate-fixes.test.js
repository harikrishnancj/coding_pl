import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from './index.js';
import {cliPrompt,claudePrint} from './providers.js';

function listen(app){const server=app.listen(0,'127.0.0.1');return new Promise(resolve=>server.once('listening',()=>resolve(server)));}
function client(server){return async(url,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};}
async function restore(fetchImpl,base){globalThis.fetch=fetchImpl;if(base===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=base;}

test('CLI prompt keeps the newest request and refuses an impossible one',()=>{
 const newest={role:'user',content:'NEWEST-MARKER'};
 const prompt=cliPrompt('sys',[{role:'user',content:'x'.repeat(400)},newest],150);
 assert.match(prompt,/NEWEST-MARKER/);
 assert.ok(!prompt.includes('xxxxxxxxxx'));
 assert.throws(()=>cliPrompt('sys',[{role:'user',content:'y'.repeat(400)}],120),/too large/);
});

test('a slow provider does not block reviews in another conversation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-lock-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 let startedResolve,finishResolve;const started=new Promise(r=>startedResolve=r),finish=new Promise(r=>finishResolve=r);
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid')){startedResolve();await finish;return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'done',changes:[]})}}]}));}
  return originalFetch(url,options);
 };
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const reviewed=(await api('/sessions','POST',{})).data;
  const demo=await api('/chat','POST',{sessionId:reviewed.id,message:'demo',provider:'demo'});
  const proposalId=demo.data.proposals[0].id;
  const slowSession=(await api('/sessions','POST',{})).data;
  const pending=api('/chat','POST',{sessionId:slowSession.id,message:'slow',provider:'compatible',model:'test'});
  await started;
  const before=Date.now();
  const accepted=await api(`/sessions/${reviewed.id}/proposals/${proposalId}`,'POST',{decision:'accepted'});
  const elapsed=Date.now()-before;
  assert.equal(accepted.status,200);
  assert.ok(elapsed<500,`review waited ${elapsed}ms for an unrelated provider call`);
  finishResolve();
  assert.equal((await pending).status,200);
 }finally{finishResolve?.();await restore(originalFetch,originalBase);if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('a provider failure is recorded once and excluded from later history',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-failure-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 const captured=[];
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid')){
   captured.push(JSON.parse(options.body));
   if(captured.length===1)return new Response('quota',{status:429});
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'ok',changes:[]})}}]}));
  }
  return originalFetch(url,options);
 };
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const failed=await api('/chat','POST',{sessionId:session.id,message:'first request',provider:'compatible',model:'test'});
  assert.equal(failed.status,500);
  assert.match(failed.data.error,/429/);
  const full=(await api('/sessions/'+session.id)).data;
  assert.equal(full.messages.length,2);
  assert.equal(full.messages[1].error,true);
  assert.equal(full.messages[0].failed,true);
  assert.match(full.messages[1].content,/Provider request failed/);
  const second=await api('/chat','POST',{sessionId:session.id,message:'second request',provider:'compatible',model:'test'});
  assert.equal(second.status,200);
  const history=captured.at(-1).messages.map(m=>m.content).join('\n');
  assert.ok(!history.includes('Provider request failed'));
  assert.ok(!history.includes('first request'),'a failed turn should not be replayed');
  assert.match(history,/second request/);
 }finally{await restore(originalFetch,originalBase);if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('prototype-shaped session ids and sensitive paths are rejected',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-hardening-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(path.join(workspace,'keys'),{recursive:true});
 await fs.writeFile(path.join(workspace,'keys','id_rsa'),'PRIVATE');
 await fs.writeFile(path.join(workspace,'.npmrc'),'token=secret');
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const proto=await api('/sessions/__proto__/skills','PATCH',{skillIds:['x']});
  assert.equal(proto.status,404);
  assert.equal(({}).skillIds,undefined);
  assert.equal(({}).revision,undefined);
  const key=await api('/file?path='+encodeURIComponent('keys/id_rsa'));
  assert.equal(key.status,400);
  const npmrc=await api('/file?path='+encodeURIComponent('.npmrc'));
  assert.equal(npmrc.status,400);
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('changing a keyed provider base URL requires re-entering the key',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-keyguard-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 const previous={base:process.env.COMPATIBLE_BASE_URL,key:process.env.COMPATIBLE_API_KEY};
 process.env.COMPATIBLE_BASE_URL='https://api.example/v1';process.env.COMPATIBLE_API_KEY='server-secret';
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const redirect=await api('/config/providers/compatible','PUT',{baseUrl:'http://attacker.example/v1'});
  assert.ok(redirect.status>=400);
  assert.match(redirect.data.error,/requires re-entering the API key/);
  const insecure=await api('/config/providers/compatible','PUT',{baseUrl:'http://attacker.example/v1',apiKey:'attacker-key'});
  assert.ok(insecure.status>=400);
  assert.match(insecure.data.error,/Use HTTPS/);
 }finally{
  if(previous.base===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=previous.base;
  if(previous.key===undefined)delete process.env.COMPATIBLE_API_KEY;else process.env.COMPATIBLE_API_KEY=previous.key;
  if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});
 }
});

test('CLI children receive an allowlisted environment without Forge API keys',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-clienv-'));
 const capture=path.join(dir,'env.json');
 const executable=path.join(dir,'claude');
 await fs.writeFile(executable,`#!/usr/bin/env node\nconst fs=require('node:fs');let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify(Object.keys(process.env)));process.stdout.write(JSON.stringify({result:'ok'}));});`,{mode:0o700});
 const previous={bin:process.env.CLAUDE_CODE_BIN,key:process.env.ANTHROPIC_API_KEY,open:process.env.OPENROUTER_API_KEY};
 process.env.CLAUDE_CODE_BIN=executable;process.env.ANTHROPIC_API_KEY='anthropic-secret';process.env.OPENROUTER_API_KEY='openrouter-secret';
 try{
  assert.equal(await claudePrint({model:'x',system:'s',messages:[{role:'user',content:'hi'}]}),'ok');
  const keys=JSON.parse(await fs.readFile(capture,'utf8'));
  assert.ok(keys.includes('PATH'));
  assert.ok(keys.includes('HOME'));
  assert.ok(!keys.includes('ANTHROPIC_API_KEY'));
  assert.ok(!keys.includes('OPENROUTER_API_KEY'));
 }finally{
  for(const [key,value] of [['CLAUDE_CODE_BIN',previous.bin],['ANTHROPIC_API_KEY',previous.key],['OPENROUTER_API_KEY',previous.open]])if(value===undefined)delete process.env[key];else process.env[key]=value;
  await fs.rm(dir,{recursive:true,force:true});
 }
});

test('an unsafe proposed path is skipped instead of discarding the whole turn',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-unsafe-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'ok.txt'),'old');
 await fs.mkdir(path.join(workspace,'sub'));
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid'))return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'Edit',changes:[null,{path:'sub',content:'a'},{path:'../x',content:'a'},{path:'ok.txt',content:'new'}]})}}]}));
  return originalFetch(url,options);
 };
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const result=await api('/chat','POST',{sessionId:session.id,message:'edit ok.txt',provider:'compatible',model:'test'});
  assert.equal(result.status,200);
  assert.equal(result.data.proposals.length,1);
  assert.equal(result.data.proposals[0].path,'ok.txt');
  assert.ok(result.data.warnings.some(w=>w.path==='../x'&&/unsafe/.test(w.reason)));
  assert.ok(result.data.warnings.some(w=>w.path==='sub'&&/could not be read/.test(w.reason)));
  assert.match(result.data.session.messages.at(-1).content,/Not proposed: .*\.\.\/x/);
 }finally{await restore(originalFetch,originalBase);if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('the earlier-context digest keeps the most recent older requests',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-digest-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 const now=new Date().toISOString();const messages=[];
 for(let i=0;i<34;i++)messages.push({id:'u'+i,role:'user',content:i===0?'USE SQLITE ONLY':'request '+i,provider:'demo',model:'demo',createdAt:now});
 for(let i=0;i<34;i++)messages.push({id:'a'+i,role:'assistant',content:'reply '+i,provider:'demo',model:'demo',createdAt:now});
 messages[32]={id:'u32',role:'user',content:'SWITCH TO POSTGRES',provider:'demo',model:'demo',createdAt:now};
 await fs.mkdir(path.join(dir,'data'),{recursive:true});
 await fs.writeFile(path.join(dir,'data','sessions.json'),JSON.stringify({seed:{id:'seed',title:'long',updatedAt:now,revision:0,messages,proposals:[],skillIds:[],checkpoints:[]}}));
 let captured;
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid')){captured=JSON.parse(options.body);return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'ok',changes:[]})}}]}));}
  return originalFetch(url,options);
 };
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  await api('/chat','POST',{sessionId:'seed',message:'continue',provider:'compatible',model:'test'});
  const system=captured.messages[0].content;
  assert.match(system,/SWITCH TO POSTGRES/);
  assert.ok(!system.includes('USE SQLITE ONLY'),'digest should not be pinned to the oldest request');
  assert.match(system,/most recent user requirements/);
 }finally{await restore(originalFetch,originalBase);if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('proposals built from truncated or unseen files are refused with warnings',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-context-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'big.txt'),'B'.repeat(70000));
 await fs.writeFile(path.join(workspace,'zzz.txt'),'Z'.repeat(70000));
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid'))return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'Edit both',changes:[{path:'big.txt',content:'short'},{path:'zzz.txt',content:'short'}]})}}]}));
  return originalFetch(url,options);
 };
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const result=await api('/chat','POST',{sessionId:session.id,message:'edit big.txt',provider:'compatible',model:'test',attachments:[{path:'big.txt'}]});
  assert.equal(result.status,200);
  assert.equal(result.data.proposals.length,0);
  assert.equal(result.data.warnings.length,3);
  assert.ok(result.data.warnings.some(w=>w.path==='big.txt'&&/part of this file/.test(w.reason)));
  assert.ok(result.data.warnings.some(w=>w.path==='zzz.txt'&&/not in context/.test(w.reason)));
  assert.match(result.data.session.messages.at(-1).content,/Not proposed/);
 }finally{await restore(originalFetch,originalBase);if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('session list returns summaries and full sessions load on demand',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-summary-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  await api('/chat','POST',{sessionId:session.id,message:'hello',provider:'demo'});
  const item=(await api('/sessions')).data.sessions.find(s=>s.id===session.id);
  assert.ok(item);
  assert.equal(item.messages,undefined);
  assert.equal(item.messageCount,2);
  assert.equal(item.pendingProposals,1);
  const full=(await api('/sessions/'+session.id)).data;
  assert.equal(full.messages.length,2);
  assert.equal(full.proposals.length,1);
  assert.equal(full.messages[1].proposals,undefined);
  assert.deepEqual(full.messages[1].proposalIds,[full.proposals[0].id]);
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
