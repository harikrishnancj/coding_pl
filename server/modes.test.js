import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from './index.js';

// Chat modes gate how far a reply may go toward changing the workspace.
test('modes gate the demo provider: Agent queues, Auto applies, Plan and Ask discard',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ide-modes-'));
  const workspace=path.join(dir,'workspace'),dataDir=path.join(dir,'data');
  const app=await createApp({workspace,dataDir});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const request=async(url,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};
  try{
    const session=(await request('/sessions','POST',{})).data;
    assert.equal(session.mode,'agent');
    // Agent (default): the demo change waits for review; the file is untouched.
    const agent=await request('/chat','POST',{sessionId:session.id,message:'add a note',provider:'demo',model:'demo'});
    assert.equal(agent.status,200);
    assert.equal(agent.data.mode,'agent');
    assert.equal(agent.data.proposals.length,1);
    assert.equal(agent.data.autoApplied,0);
    assert.equal(await fs.access(path.join(workspace,'demo-note.md')).then(()=>true,()=>false),false,'agent mode does not write');
    // Auto: the same change is applied and checkpointed.
    const auto=await request('/chat','POST',{sessionId:session.id,message:'add a note',provider:'demo',model:'demo',mode:'auto'});
    assert.equal(auto.status,200);
    assert.equal(auto.data.mode,'auto');
    assert.equal(auto.data.autoApplied,1);
    assert.equal(auto.data.proposals[0].status,'accepted');
    assert.equal(auto.data.proposals[0].autoApplied,true);
    assert.match(auto.data.session.messages.at(-1).content,/Auto mode applied 1 change automatically/);
    assert.match(await fs.readFile(path.join(workspace,'demo-note.md'),'utf8'),/## Demo request/);
    assert.equal(auto.data.session.checkpoints.length,1);
    assert.match(auto.data.session.checkpoints[0].source,/^auto:/);
    // Plan and Ask: returned changes are discarded with a note.
    for(const m of ['plan','ask']){
      const turn=await request('/chat','POST',{sessionId:session.id,message:'add another note',provider:'demo',model:'demo',mode:m});
      assert.equal(turn.status,200);
      assert.equal(turn.data.mode,m);
      assert.equal(turn.data.proposals.length,0);
      assert.equal(turn.data.autoApplied,0);
      assert.match(turn.data.session.messages.at(-1).content,/ignored in (Plan|Ask) mode; switch to Agent or Auto mode/);
      assert.equal((await request('/sessions/'+session.id,'GET')).data.proposals.filter(p=>!p.status).length,1,'only the reviewed Agent turn stays pending');
    }
    // Invalid mode is refused before any provider call.
    const bad=await request('/chat','POST',{sessionId:session.id,message:'x',provider:'demo',model:'demo',mode:'yolo'});
    assert.equal(bad.status,400);
    assert.match(bad.data.error,/Mode must be one of/);
    // The mode endpoint persists; a later chat without mode keeps it.
    const switched=await request('/sessions/'+session.id+'/mode','PUT',{mode:'plan'});
    assert.equal(switched.status,200);
    assert.equal(switched.data.mode,'plan');
    const next=await request('/chat','POST',{sessionId:session.id,message:'again',provider:'demo',model:'demo'});
    assert.equal(next.data.mode,'plan');
    assert.equal(next.data.proposals.length,0);
    assert.equal(next.data.session.messages.at(-1).mode,'plan');
    const badMode=await request('/sessions/'+session.id+'/mode','PUT',{mode:'nope'});
    assert.equal(badMode.status,400);
  }finally{await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});}
});

test('auto mode applies at most the per-turn cap and keeps the rest for review',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ide-auto-'));
  const workspace=path.join(dir,'workspace');
  await fs.mkdir(workspace,{recursive:true});
  const originalFetch=globalThis.fetch, originalBase=process.env.COMPATIBLE_BASE_URL;
  process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
  process.env.REZE_AUTO_MAX_EDITS='2';
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith('https://mock.invalid'))return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'Three new files.',changes:[{path:'n1.md',content:'one'},{path:'n2.md',content:'two'},{path:'n3.md',content:'three'}]})}}]}));
    return originalFetch(url,options);
  };
  const app=await createApp({workspace,dataDir:path.join(dir,'data')});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const request=async(url,body,method='POST')=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
  try{
    const session=(await request('/sessions',{})).data;
    const turn=await request('/chat',{sessionId:session.id,message:'make three files',provider:'compatible',model:'test',mode:'auto'});
    assert.equal(turn.status,200);
    assert.equal(turn.data.autoApplied,2);
    const decided=turn.data.proposals.filter(p=>p.status==='accepted');
    const waiting=turn.data.proposals.filter(p=>!p.status);
    assert.equal(decided.length,2);
    assert.equal(waiting.length,1);
    assert.equal(waiting[0].path,'n3.md');
    assert.match(turn.data.session.messages.at(-1).content,/auto-apply limit 2 reached/);
    assert.equal(await fs.readFile(path.join(workspace,'n1.md'),'utf8'),'one');
    assert.equal(await fs.readFile(path.join(workspace,'n2.md'),'utf8'),'two');
    assert.equal(await fs.access(path.join(workspace,'n3.md')).then(()=>true,()=>false),false,'capped file is not written');
    assert.equal(turn.data.session.checkpoints.length,2);
    // The untouched proposal can still be accepted manually.
    const manual=await request('/sessions/'+session.id+'/proposals/'+waiting[0].id,{decision:'accepted'});
    assert.equal(manual.status,200);
    assert.equal(await fs.readFile(path.join(workspace,'n3.md'),'utf8'),'three');
  }finally{
    globalThis.fetch=originalFetch;
    if(originalBase===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=originalBase;
    delete process.env.REZE_AUTO_MAX_EDITS;
    await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});
  }
});

test('plan and ask instruct the model not to edit and discard returned changes',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ide-plan-'));
  const workspace=path.join(dir,'workspace');
  await fs.mkdir(workspace,{recursive:true});
  await fs.writeFile(path.join(workspace,'a.js'),'original');
  const originalFetch=globalThis.fetch, originalBase=process.env.COMPATIBLE_BASE_URL;
  process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
  const captured=[];
  globalThis.fetch=async(url,options)=>{
    if(String(url).startsWith('https://mock.invalid')){captured.push(JSON.parse(options.body));return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'Here is my plan.',changes:[{path:'a.js',content:'sneaky'}]})}}]}));}
    return originalFetch(url,options);
  };
  const app=await createApp({workspace,dataDir:path.join(dir,'data')});
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const request=async(url,body,method='POST')=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
  try{
    const session=(await request('/sessions',{})).data;
    const plan=await request('/chat',{sessionId:session.id,message:'how would you refactor this?',provider:'compatible',model:'test',mode:'plan'});
    assert.equal(plan.status,200);
    assert.match(captured[0].messages[0].content,/PLAN MODE/);
    assert.equal(plan.data.proposals.length,0);
    assert.match(plan.data.session.messages.at(-1).content,/1 change suggestion was ignored in Plan mode/);
    assert.equal(await fs.readFile(path.join(workspace,'a.js'),'utf8'),'original','plan mode never writes');
    const ask=await request('/chat',{sessionId:session.id,message:'what does this file do?',provider:'compatible',model:'test',mode:'ask'});
    assert.equal(ask.status,200);
    assert.match(captured[1].messages[0].content,/ASK MODE/);
    assert.equal(ask.data.proposals.length,0);
    assert.equal(await fs.readFile(path.join(workspace,'a.js'),'utf8'),'original');
    // Agent mode still queues the same reply for review.
    const agent=await request('/chat',{sessionId:session.id,message:'do it',provider:'compatible',model:'test',mode:'agent'});
    assert.equal(agent.status,200);
    assert.equal(agent.data.proposals.length,1);
  }finally{
    globalThis.fetch=originalFetch;
    if(originalBase===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=originalBase;
    await new Promise(r=>server.close(r));await fs.rm(dir,{recursive:true,force:true});
  }
});
