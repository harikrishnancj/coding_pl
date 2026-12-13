import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from './index.js';
test('decisions, skills and checkpoints survive restart; restores reject conflicts',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-state-'));const options={workspace:path.join(dir,'work'),dataDir:path.join(dir,'data')};let server;
 async function start(){server=(await createApp(options)).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));}
 async function request(url,body,method='POST'){const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,body?{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});return {status:r.status,...await r.json()};}
 try{await start();let s=await request('/sessions',{});const base='/sessions/'+s.id;
 await fs.mkdir(path.join(options.workspace,'.agents/skills/example'),{recursive:true});await fs.writeFile(path.join(options.workspace,'.agents/skills/example/SKILL.md'),'Conventions');
 const skill=(await request('/skills')).skills[0];s=await request(base+'/skills',{revision:0,decisions:[{id:skill.id,hash:skill.hash,decision:'approved'}]},'PATCH');assert.deepEqual(s.skillIds,[skill.id]);assert.equal((await request(base+'/skills',{revision:0,skillIds:[]},'PATCH')).status,409);
 let r=await request('/chat',{sessionId:s.id,message:'one'});const p=r.proposals[0];s=await request(base+'/proposals/'+p.id,{decision:'accepted',after:'tampered'});assert.equal(await fs.readFile(path.join(options.workspace,p.path),'utf8'),p.after);
 assert.equal((await request(base+'/proposals/'+p.id,{decision:'rejected'})).status,409);
 r=await request('/chat',{sessionId:s.id,message:'two'});await request(base+'/proposals/'+r.proposals[0].id,{decision:'rejected'});
 await new Promise(r=>server.close(r));await start();s=await request(base);assert.equal(s.proposals.length,2);assert.deepEqual(s.proposals.map(p=>p.status),['accepted','rejected']);assert.deepEqual(s.skillIds,[skill.id]);
 const restore=base+'/checkpoints/'+s.checkpoints[0].id+'/restore';await fs.writeFile(path.join(options.workspace,p.path),'external');assert.equal((await request(restore,{})).status,409);await fs.writeFile(path.join(options.workspace,p.path),p.after);assert.equal((await request(restore,{})).status,200);assert.equal((await request('/file?path='+p.path)).hash,null);assert.equal((await request(restore,{})).status,409);
 let f=await request('/file',{sessionId:s.id,path:'existing',content:'before',baseHash:null},'PUT');f=await request('/file',{sessionId:s.id,path:'existing',content:'after',baseHash:f.hash},'PUT');const c=f.session.checkpoints.at(-1);assert.equal((await request(base+'/checkpoints/'+c.id+'/restore',{})).status,200);assert.equal((await request('/file?path=existing')).content,'before');
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
