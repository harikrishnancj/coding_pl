import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from './index.js';
test('workspace boundaries, conflicts, persistent demo history and skills',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ide-test-')); const workspace=path.join(dir,'workspace'),dataDir=path.join(dir,'data');
 const app=await createApp({workspace,dataDir}); const server=app.listen(0,'127.0.0.1'); await new Promise(r=>server.once('listening',r));
 const request=async(url,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};
 try{
 assert.equal((await request('/file?path=../secret')).status,400);
 await fs.symlink(dir,path.join(workspace,'escape'));assert.equal((await request('/file?path=escape/secret')).status,400);
 assert.equal((await request('/file','PUT',{path:'a.txt',content:'first',baseHash:null})).status,200);
 assert.equal((await request('/file','PUT',{path:'a.txt',content:'stale',baseHash:null})).status,409);
 assert.equal((await request('/file?path=a.txt')).data.content,'first');
 await fs.mkdir(path.join(workspace,'.claude/skills/example'),{recursive:true});await fs.writeFile(path.join(workspace,'.claude/skills/example/SKILL.md'),'Example instructions');
 assert.equal((await request('/skills')).data.skills[0].name,'example');
 const session=(await request('/sessions','POST',{title:'test'})).data;
 const response=await request('/chat','POST',{sessionId:session.id,message:'Hello',provider:'demo',model:'demo',effort:'low'});
 assert.equal(response.status,200);assert.equal(response.data.session.messages.length,2);assert.equal(response.data.session.effort,'low');assert.equal(response.data.proposals[0].baseHash,null);assert.match(response.data.session.messages[1].content,/DEMO MODE/);
 const invalidEffort=await request('/chat','POST',{sessionId:session.id,message:'Hello again',provider:'demo',model:'demo',effort:'bogus'});
 assert.equal(invalidEffort.status,400);assert.match(invalidEffort.data.error,/Effort must be one of/);
 assert.equal(JSON.parse(await fs.readFile(path.join(dataDir,'sessions.json'),'utf8'))[session.id].messages.length,2);
 }finally{await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('compatible provider receives skills and history; changes retain pre-generation hashes',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ide-provider-')); const workspace=path.join(dir,'workspace');
 await fs.mkdir(path.join(workspace,'.agents/skills/style'),{recursive:true});
 await fs.writeFile(path.join(workspace,'.agents/skills/style/SKILL.md'),'Use descriptive names.');
 await fs.writeFile(path.join(workspace,'AGENTS.md'),'Project convention: use modules.');
 await fs.writeFile(path.join(workspace,'a.js'),'original');
 const originalFetch=globalThis.fetch, originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 let captured;
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid')) {captured=JSON.parse(options.body);await fs.writeFile(path.join(workspace,'a.js'),'external');return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'Changed',changes:[{path:'a.js',content:'proposed'}]})}}]}));}
  return originalFetch(url,options);
 };
 const app=await createApp({workspace,dataDir:path.join(dir,'data')}); const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const request=async(url,body,method='POST')=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:response.status,data:await response.json()};};
 try {
 const session=(await request('/sessions',{})).data;
 await request('/chat',{sessionId:session.id,message:'First',provider:'demo'});
 const skill=(await request('/skills',undefined,'GET')).data.skills[0];
 const current=(await request('/sessions/'+session.id,undefined,'GET')).data;
 await request('/sessions/'+session.id+'/skills',{revision:current.revision,decisions:[{id:skill.id,hash:skill.hash,decision:'approved'}]},'PATCH');
 const result=await request('/chat',{sessionId:session.id,message:'Refactor',provider:'compatible',model:'test'});
 assert.equal(result.status,200);assert.equal(result.data.session.messages.length,4);
 assert.match(captured.messages[0].content,/Use descriptive names/);assert.match(captured.messages[0].content,/Project convention/);
 assert.ok(captured.messages.some(m=>m.content==='First'));
 const proposal=result.data.proposals[0];assert.equal(proposal.before,'original');
 assert.equal((await request('/file',{path:proposal.path,content:proposal.after,baseHash:proposal.baseHash},'PUT')).status,409);
 } finally {globalThis.fetch=originalFetch;if(originalBase===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=originalBase;await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('attachments and @mentions survive provider switches in canonical history',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ide-attach-')); const workspace=path.join(dir,'workspace');
 await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'hello.js'),'export const hello = 1;');
 await fs.writeFile(path.join(workspace,'AGENTS.md'),'Mentioned project convention.');
 const originalFetch=globalThis.fetch, originalBase=process.env.COMPATIBLE_BASE_URL;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 const captured=[];
 globalThis.fetch=async(url,options)=>{ if(String(url).startsWith('https://mock.invalid')){captured.push(JSON.parse(options.body));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'ack',changes:[]})}}]}));} return originalFetch(url,options); };
 const app=await createApp({workspace,dataDir:path.join(dir,'data')}); const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const request=async(url,body)=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:response.status,data:await response.json()};};
 try {
  const session=(await request('/sessions',{})).data;
  const first=await request('/chat',{sessionId:session.id,message:'Review @AGENTS.md and the attached file',provider:'compatible',model:'test',attachments:[{path:'hello.js'}]});
  assert.equal(first.status,200);
  assert.equal(first.data.session.messages[0].attachments.length,2);
  assert.ok(first.data.session.messages[0].attachments.some(a=>a.path==='hello.js'));
  assert.ok(first.data.session.messages[0].attachments.some(a=>a.path==='AGENTS.md'));
  const firstTurn=captured.at(-1).messages.at(-1).content;
  assert.match(firstTurn,/--- hello\.js ---/);assert.match(firstTurn,/export const hello = 1;/);assert.match(firstTurn,/Mentioned project convention/);
  const second=await request('/chat',{sessionId:session.id,message:'Continue after the switch',provider:'compatible',model:'test'});
  assert.equal(second.status,200);
  const history=captured.at(-1).messages.map(m=>m.content).join('\n');
  assert.match(history,/--- hello\.js ---/);assert.match(history,/Mentioned project convention/);
  const missing=await request('/chat',{sessionId:session.id,message:'bad attach',provider:'compatible',model:'test',attachments:[{path:'nope.js'}]});
  assert.equal(missing.status,400);assert.match(missing.data.error,/Attachment not found/);
 } finally {globalThis.fetch=originalFetch;if(originalBase===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=originalBase;await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
