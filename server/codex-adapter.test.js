import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {codexPrint,createProviders} from './providers.js';

const CLI_ENVS=['CLAUDE_CODE_BIN','ANTIGRAVITY_BIN','AGY_BIN','CODEX_BIN','OPENCODE_BIN'];
const savedEnvs=Object.fromEntries(CLI_ENVS.map(k=>[k,process.env[k]]));
function isolateCli(keep){for(const k of CLI_ENVS)if(k!==keep)process.env[k]='/definitely/missing/forge-test-cli';}
function restoreEnvs(){for(const k of CLI_ENVS){if(savedEnvs[k]===undefined)delete process.env[k];else process.env[k]=savedEnvs[k];}}

test('Codex CLI receives canonical cross-provider history in a read-only disposable directory',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-codex-test-'));
 const executable=path.join(dir,'codex-mock'),capture=path.join(dir,'capture.json');
 const previous=process.env.CODEX_BIN;
 try{
  isolateCli('CODEX_BIN');
  await fs.writeFile(executable,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
if(args[0]==='login'&&args[1]==='status'){process.stdout.write('Logged in using ChatGPT\\n');process.exit(0);}
let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{
 fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify({args,cwd:process.cwd(),input}));
 const at=args.indexOf('-o');fs.writeFileSync(args[at+1],'{"message":"review this","changes":[]}');
 process.stdout.write(JSON.stringify({type:'turn.completed'})+'\\n');
});`,{mode:0o700});
  process.env.CODEX_BIN=executable;
  const messages=[{role:'user',content:'Earlier Antigravity question'},{role:'assistant',content:'Earlier Claude answer'},{role:'user',content:'Continue with Codex'}];
  const providers=await createProviders(dir,{listCodex:async()=>[{slug:'gpt-6.1-sol',efforts:['low','medium','high','max']}]});
  const codex=(await providers.list()).find(p=>p.id==='codex');
  assert.equal(codex.available,true);
  assert.deepEqual(codex.modelEfforts['gpt-6.1-sol'],['low','medium','high','max']);
  await assert.rejects(providers.generate('codex','custom-unknown','s',[],{effort:'high'}),/not verified/);
  assert.ok(codex.models.includes('gpt-6.1-sol'));
  const result=await providers.generate('codex','gpt-6.1-sol','Project instructions and selected skills',messages,{effort:'high'});
  assert.equal(JSON.parse(result).message,'review this');
  const invocation=JSON.parse(await fs.readFile(capture,'utf8'));
  const option=name=>invocation.args[invocation.args.indexOf(name)+1];
  assert.equal(invocation.args[0],'exec');
  assert.equal(option('--sandbox'),'read-only');
  assert.ok(invocation.args.includes('--skip-git-repo-check'));
  assert.ok(invocation.args.includes('--ephemeral'));
  assert.equal(option('-m'),'gpt-6.1-sol');
  assert.equal(invocation.args[invocation.args.indexOf('-c')+1],'model_reasoning_effort="high"');
  assert.equal(invocation.args.at(-1),'-');
  assert.ok(invocation.input.startsWith('Project instructions and selected skills'));
  assert.deepEqual(JSON.parse(invocation.input.split('Canonical conversation (respond to last user):\n')[1]),messages);
  assert.notEqual(invocation.cwd,process.cwd());
  assert.equal(path.dirname(invocation.cwd),os.tmpdir());
  await assert.rejects(fs.stat(invocation.cwd),{code:'ENOENT'});
 }finally{restoreEnvs();await fs.rm(dir,{recursive:true,force:true});}
});

test('Codex failures are sanitized and missing CLI is reported',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-codex-error-'));
 const previous=process.env.CODEX_BIN;
 try{
  const executable=path.join(dir,'codex-mock');
  await fs.writeFile(executable,`#!/usr/bin/env node
process.stdin.resume();process.stdin.on('end',()=>{process.stderr.write('token=super-secret\\n');process.stdout.write(JSON.stringify({type:'turn.failed',error:{message:'usage limit secret-token'}})+'\\n');});`,{mode:0o700});
  process.env.CODEX_BIN=executable;
  await assert.rejects(codexPrint({model:'m',system:'s',messages:[]}),err=>{
    assert.match(err.message,/^Codex request failed; check CLI sign-in, usage limits and quota/);
    assert.match(err.message,/token=\[redacted\]/);
    assert.ok(!err.message.includes('super-secret'));
    return true;
  });
  process.env.CODEX_BIN='/definitely/missing/forge-codex';
  await assert.rejects(codexPrint({model:'m',system:'s',messages:[]}),/Codex unavailable/);
 }finally{if(previous===undefined)delete process.env.CODEX_BIN;else process.env.CODEX_BIN=previous;await fs.rm(dir,{recursive:true,force:true});}
});
