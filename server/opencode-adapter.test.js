import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {opencodePrint,createProviders} from './providers.js';

const CLI_ENVS=['CLAUDE_CODE_BIN','ANTIGRAVITY_BIN','AGY_BIN','CODEX_BIN','OPENCODE_BIN'];
const savedEnvs=Object.fromEntries(CLI_ENVS.map(k=>[k,process.env[k]]));
function isolateCli(keep){for(const k of CLI_ENVS)if(k!==keep)process.env[k]='/definitely/missing/forge-test-cli';}
function restoreEnvs(){for(const k of CLI_ENVS){if(savedEnvs[k]===undefined)delete process.env[k];else process.env[k]=savedEnvs[k];}}

test('OpenCode CLI lists models and receives canonical history in a disposable directory',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-opencode-test-'));
 const executable=path.join(dir,'opencode-mock'),capture=path.join(dir,'capture.json');
 const previous=process.env.OPENCODE_BIN;
 try{
  isolateCli('OPENCODE_BIN');
  await fs.writeFile(executable,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
if(args[0]==='models'){process.stdout.write('opencode/test-free\\nother/model-free\\n');process.exit(0);}
let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{
 fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify({args,cwd:process.cwd(),input,config:process.env.OPENCODE_CONFIG_CONTENT}));
 process.stdout.write(JSON.stringify({type:'text',part:{type:'text',text:'First '}})+'\\n');
 process.stdout.write(JSON.stringify({type:'text',part:{type:'text',text:'answer'}})+'\\n');
 process.stdout.write(JSON.stringify({type:'step_finish',part:{type:'step-finish',cost:0}})+'\\n');
});`,{mode:0o700});
  process.env.OPENCODE_BIN=executable;
  const messages=[{role:'user',content:'Earlier question'},{role:'assistant',content:'Earlier answer'},{role:'user',content:'Continue with OpenCode'}];
  const providers=await createProviders(dir);
  const opencode=(await providers.list()).find(p=>p.id==='opencode');
  assert.equal(opencode.available,true);
  assert.deepEqual(opencode.models,['opencode/test-free','other/model-free']);
  const result=await providers.generate('opencode','opencode/test-free#high','Project instructions',messages);
  assert.equal(result,'First \nanswer');
  const invocation=JSON.parse(await fs.readFile(capture,'utf8'));
  const option=name=>invocation.args[invocation.args.indexOf(name)+1];
  assert.equal(invocation.args[0],'run');
  assert.ok(invocation.args.includes('--standalone'));
  assert.equal(option('--format'),'json');
  assert.equal(option('-m'),'opencode/test-free#high');
  assert.ok(invocation.args.at(-1).startsWith('Project instructions'));
  assert.ok(invocation.args.at(-1).includes('Do not modify workspace files'));
  assert.equal(JSON.parse(invocation.config).permission,'deny');
  assert.ok(invocation.input==='');
  assert.ok(invocation.args.at(-1).includes(JSON.stringify(messages)));
  assert.notEqual(invocation.cwd,process.cwd());
  assert.equal(path.dirname(invocation.cwd),os.tmpdir());
  await assert.rejects(fs.stat(invocation.cwd),{code:'ENOENT'});
 }finally{restoreEnvs();await fs.rm(dir,{recursive:true,force:true});}
});

test('OpenCode failures are sanitized and missing CLI is reported',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-opencode-error-'));
 const previous=process.env.OPENCODE_BIN;
 try{
  const executable=path.join(dir,'opencode-mock');
  await fs.writeFile(executable,`#!/usr/bin/env node
process.stdin.resume();process.stdin.on('end',()=>{process.stderr.write('token=super-secret\\n');process.stdout.write(JSON.stringify({type:'error',error:{message:'quota secret-token'}})+'\\n');process.exit(1);});`,{mode:0o700});
  process.env.OPENCODE_BIN=executable;
  await assert.rejects(opencodePrint({model:'m',system:'s',messages:[]}),err=>{
    assert.match(err.message,/^OpenCode request failed; check model access, CLI auth and quota/);
    assert.match(err.message,/token=\[redacted\]/);
    assert.match(err.message,/quota secret-token/);
    assert.ok(!err.message.includes('super-secret'));
    return true;
  });
  process.env.OPENCODE_BIN='/definitely/missing/forge-opencode';
  await assert.rejects(opencodePrint({model:'m',system:'s',messages:[]}),/OpenCode unavailable/);
 }finally{if(previous===undefined)delete process.env.OPENCODE_BIN;else process.env.OPENCODE_BIN=previous;await fs.rm(dir,{recursive:true,force:true});}
});
