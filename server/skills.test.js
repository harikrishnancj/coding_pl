import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from './index.js';
import {createSkillLibrary,SKILL_LIMITS} from './skills.js';
test('vault scanning excludes linked, oversized and ordinary documents',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-vault-bounds-'));
 try{
  const vault=path.join(dir,'vault');await fs.mkdir(vault);
  await fs.writeFile(path.join(dir,'outside.md'),'---\nskill: true\n---\noutside');
  await fs.symlink(path.join(dir,'outside.md'),path.join(vault,'linked.md'));
  await fs.writeFile(path.join(vault,'large.md'),'---\nskill: true\n---\n'+'x'.repeat(SKILL_LIMITS.bytes));
  await fs.writeFile(path.join(vault,'ordinary.md'),'Private ordinary note');
  await fs.mkdir(path.join(vault,'valid'));
  await fs.writeFile(path.join(vault,'valid','SKILL.md'),'---\nname: valid\ndescription: Test guidance\n---\nReview changes.');
  const result=await createSkillLibrary(dir,vault).scan();
  assert.deepEqual(result.items.map(s=>s.name),['valid']);
  assert.ok(result.warnings.some(w=>w.includes('Oversized')));
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('vault privacy, approval lifecycle, bypass rejection and persisted isolation',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-vault-'));const workspace=path.join(dir,'work'),skillVault=path.join(workspace,'vault'),dataDir=path.join(dir,'data');await fs.mkdir(skillVault,{recursive:true});
 const file=path.join(skillVault,'react.md');await fs.writeFile(file,'---\nskill: true\nname: react-guidance\ndescription: React components\ntags: [react]\n---\nPRIVATE INSTRUCTION');await fs.writeFile(path.join(skillVault,'diary.md'),'PRIVATE NOTE');await fs.writeFile(path.join(workspace,'package.json'),' {"dependencies":{"react":"19"}}');
 let server;const start=async()=>{server=(await createApp({workspace,skillVault,dataDir})).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));};
 const api=async(url,body,method='POST')=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,body?{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const bodyText=await r.text();return {status:r.status,...(r.headers.get('content-type')?.includes('application/json')?JSON.parse(bodyText):{text:bodyText})};};
 try{await start();let s=await api('/sessions',{});const url='/sessions/'+s.id+'/skills';const view=()=>api('/skills?sessionId='+s.id+'&task=react');let v=await view();assert.equal(v.skills.length,1);assert.equal(v.pending.length,1);assert.equal(v.skills[0].content,undefined);assert.ok(v.skills[0].evidence.some(e=>e.includes('react')));let skill=v.skills[0];
 assert.equal((await api('/file?path=vault/diary.md')).status,400);assert.ok(!(await api('/files')).files.some(f=>f.startsWith('vault/')));assert.equal((await api('/skills/../../etc/passwd')).status,404);
 assert.equal((await api('/chat',{sessionId:s.id,message:'react',skillIds:[skill.id]})).status,400);assert.equal((await api('/chat',{sessionId:s.id,message:'react'})).status,409);
 const decide=async(decision,hash=skill.hash)=>{s=await api('/sessions/'+s.id);return api(url,{revision:s.revision,task:'react',decisions:[{id:skill.id,hash,decision}]},'PATCH');};
 await decide('dismissed');assert.equal((await view()).pending.length,0);assert.equal((await api('/chat',{sessionId:s.id,message:'react'})).status,200);
 await decide('approved');assert.equal((await view()).skills[0].status,'approved');await new Promise(r=>server.close(r));await start();assert.equal((await view()).skills[0].status,'approved');
 const other=await api('/sessions',{});assert.equal((await api('/skills?sessionId='+other.id+'&task=react')).skills[0].status,'unreviewed');
 await decide('revoked');assert.equal((await view()).skills[0].status,'dismissed');await decide('approved');await fs.appendFile(file,'\nCHANGED');assert.equal((await view()).skills[0].status,'unreviewed');assert.equal((await decide('approved')).status,409);assert.equal((await api('/chat',{sessionId:s.id,message:'react'})).status,409);
 await fs.unlink(file);assert.equal((await view()).skills.length,0);
 }finally{if(server)await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});
