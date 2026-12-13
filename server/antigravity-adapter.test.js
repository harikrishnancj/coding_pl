import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {agyModelList,agyPrint,cliPrompt,createProviders} from './providers.js';

const CLI_ENVS=['CLAUDE_CODE_BIN','ANTIGRAVITY_BIN','AGY_BIN','CODEX_BIN','OPENCODE_BIN'];
const savedEnvs=Object.fromEntries(CLI_ENVS.map(k=>[k,process.env[k]]));
function isolateCli(keep){for(const k of CLI_ENVS)if(k!==keep)process.env[k]='/definitely/missing/forge-test-cli';}
function restoreEnvs(){for(const k of CLI_ENVS){if(savedEnvs[k]===undefined)delete process.env[k];else process.env[k]=savedEnvs[k];}}

test('Antigravity CLI receives canonical cross-provider history in a disposable directory',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-agy-test-'));
 const executable=path.join(dir,'agy-mock'),capture=path.join(dir,'capture.json');
 const previous=process.env.ANTIGRAVITY_BIN;
 try{
  isolateCli('ANTIGRAVITY_BIN');
  await fs.writeFile(executable,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
if(args[0]==='models'){process.stdout.write('Fetching available models...\\ngemini-3.8-flash-high\\tGemini 3.8 Flash (High)\\nclaude-sonnet-4-6\\tClaude Sonnet 4.6\\n');process.exit(0);}
let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify({args,cwd:process.cwd(),input}));process.stdout.write(JSON.stringify({status:'SUCCESS',response:'{"message":"review this","changes":[]}'}));});`,{mode:0o700});
  process.env.ANTIGRAVITY_BIN=executable;
  const models=await agyModelList(executable);
  assert.deepEqual(models.map(m=>m.slug),['gemini-3.8-flash-high','claude-sonnet-4-6']);
  assert.equal(models[0].name,'Gemini 3.8 Flash (High)');
  const messages=[{role:'user',content:'Earlier Ollama question'},{role:'assistant',content:'Earlier OpenRouter answer'},{role:'user',content:'Continue with Antigravity'}];
  const providers=await createProviders(dir);
  const antigravity=(await providers.list()).find(p=>p.id==='antigravity');
  assert.ok(antigravity.available);
  assert.deepEqual(antigravity.modelEfforts['gemini-3.8-flash-high'],['low','medium','high']);
  await assert.rejects(providers.generate('antigravity','claude-sonnet-4-6','Project instructions',messages,{effort:'high'}),/Effort is not available/);
  const result=await providers.generate('antigravity','gemini-3.8-flash-high','Project instructions and selected skills',messages,{effort:'medium'});
  assert.equal(JSON.parse(result).message,'review this');
  const invocation=JSON.parse(await fs.readFile(capture,'utf8'));
  const option=name=>invocation.args[invocation.args.indexOf(name)+1];
  const prompt=invocation.args.find(a=>a.startsWith('--print='))?.slice('--print='.length);
  assert.ok(prompt,'prompt passed through --print');
  assert.equal(option('--output-format'),'json');
  assert.ok(invocation.args.includes('--disable-slash-commands'));
  assert.equal(option('--mode'),'plan');
  assert.ok(invocation.args.includes('--sandbox'));
  assert.ok(!invocation.args.includes('--dangerously-skip-permissions'));
  assert.equal(option('--model'),'gemini-3.8-flash-medium');
  assert.ok(prompt.startsWith('Project instructions and selected skills'));
  assert.deepEqual(JSON.parse(prompt.split('Canonical conversation (respond to last user):\n')[1]),messages);
  assert.notEqual(invocation.cwd,process.cwd());
  assert.equal(path.dirname(invocation.cwd),os.tmpdir());
  await assert.rejects(fs.stat(invocation.cwd),{code:'ENOENT'});
 }finally{restoreEnvs();await fs.rm(dir,{recursive:true,force:true});}
});

test('Antigravity errors are sanitized and missing CLI is reported',async()=>{
 const previous=process.env.ANTIGRAVITY_BIN;
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-agy-error-'));
 try{
  const executable=path.join(dir,'agy-mock');
  await fs.writeFile(executable,'#!/bin/sh\necho "token=super-secret" >&2\nexit 3\n',{mode:0o700});
  process.env.ANTIGRAVITY_BIN=executable;
  await assert.rejects(agyPrint({model:'m',system:'s',messages:[]}),err=>{
    assert.match(err.message,/^Antigravity request failed; check CLI sign-in and quota/);
    assert.match(err.message,/token=\[redacted\]/);
    assert.ok(!err.message.includes('super-secret'));
    return true;
  });
  process.env.ANTIGRAVITY_BIN='/definitely/missing/forge-agy';
  await assert.rejects(agyPrint({model:'m',system:'s',messages:[]}),/Antigravity unavailable/);
 }finally{if(previous===undefined)delete process.env.ANTIGRAVITY_BIN;else process.env.ANTIGRAVITY_BIN=previous;await fs.rm(dir,{recursive:true,force:true});}
});

test('CLI prompt keeps the newest history within the argument limit',()=>{
 const messages=Array.from({length:40},(_,i)=>({role:'user',content:'x'.repeat(4000)+'#'+i}));
 const prompt=cliPrompt('system',messages,20000);
 assert.ok(Buffer.byteLength(prompt)<=20000);
 assert.ok(prompt.includes('#'+messages.at(-1).content.split('#').at(-1)));
 assert.ok(prompt.includes('Canonical conversation'));
});
