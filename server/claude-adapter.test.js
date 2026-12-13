import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {claudePrint,createProviders} from './providers.js';

test('Claude CLI receives canonical cross-provider history with tools disabled in disposable directory',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-cli-test-'));
 const executable=path.join(dir,'claude-mock'),capture=path.join(dir,'capture.json');
 const previous=process.env.CLAUDE_CODE_BIN;
 try{
 await fs.writeFile(executable,`#!/usr/bin/env node\nconst fs=require('node:fs');let input='';process.stdin.on('data',b=>input+=b);process.stdin.on('end',()=>{fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),input}));process.stdout.write(JSON.stringify({result:'{"message":"review this","changes":[]}'}));});`,{mode:0o700});
 process.env.CLAUDE_CODE_BIN=executable;
 const messages=[{role:'user',content:'Earlier Ollama question'},{role:'assistant',content:'Earlier OpenRouter answer'},{role:'user',content:'Continue with Claude'}];
 const providers=await createProviders(dir);
 const result=await providers.generate('claude-code','sonnet','Project instructions and selected skills',messages,{effort:'medium'});
 assert.equal(JSON.parse(result).message,'review this');
 const invocation=JSON.parse(await fs.readFile(capture,'utf8'));
 const option=name=>invocation.args[invocation.args.indexOf(name)+1];
 assert.ok(invocation.args.includes('-p'));
 assert.equal(option('--tools'),'');
 assert.ok(invocation.args.includes('--safe-mode'));
 assert.ok(invocation.args.includes('--strict-mcp-config'));
 assert.deepEqual(JSON.parse(option('--mcp-config')),{mcpServers:{}});
 assert.ok(invocation.args.includes('--disable-slash-commands'));
 assert.ok(invocation.args.includes('--no-session-persistence'));
 assert.ok(!invocation.args.includes('--dangerously-skip-permissions'));
 assert.equal(option('--model'),'sonnet');
 assert.equal(option('--effort'),'medium');
 await assert.rejects(providers.generate('claude-code','sonnet','Project instructions and selected skills',messages,{effort:'ultra'}),/Effort must be/);
 assert.ok(invocation.input.startsWith('Project instructions and selected skills'));
 assert.deepEqual(JSON.parse(invocation.input.split('Canonical conversation (respond to last user):\n')[1]),messages);
 assert.notEqual(invocation.cwd,process.cwd());
 assert.equal(path.dirname(invocation.cwd),os.tmpdir());
 await assert.rejects(fs.stat(invocation.cwd),{code:'ENOENT'});
 }finally{if(previous===undefined)delete process.env.CLAUDE_CODE_BIN;else process.env.CLAUDE_CODE_BIN=previous;await fs.rm(dir,{recursive:true,force:true});}
});

test('Claude CLI failure detail is surfaced but secret-shaped text is redacted',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-claude-error-'));
 const previous=process.env.CLAUDE_CODE_BIN;
 try{
  const executable=path.join(dir,'claude-error');
  await fs.writeFile(executable,`#!/usr/bin/env node
process.stdin.resume();process.stdin.on('end',()=>{process.stderr.write('Claude usage limit reached: 5-hour limit resets at 18:00\\napi_key=sk-ant-secret-value\\n');process.exit(1);});`,{mode:0o700});
  process.env.CLAUDE_CODE_BIN=executable;
  await assert.rejects(claudePrint({model:'sonnet',system:'s',messages:[]}),err=>{
    assert.match(err.message,/Claude Code failed/);
    assert.match(err.message,/usage limit reached: 5-hour limit resets at 18:00/);
    assert.match(err.message,/api_key=\[redacted\]/);
    assert.ok(!err.message.includes('sk-ant-secret-value'));
    return true;
  });
 }finally{if(previous===undefined)delete process.env.CLAUDE_CODE_BIN;else process.env.CLAUDE_CODE_BIN=previous;await fs.rm(dir,{recursive:true,force:true});}
});

test('Claude CLI spawn failure is surfaced without leaking raw environment or secrets',async()=>{
 const previous=process.env.CLAUDE_CODE_BIN;process.env.CLAUDE_CODE_BIN='/definitely/missing/forge-claude';
 try{await assert.rejects(claudePrint({model:'sonnet',system:'secret-context',messages:[]}),{message:'Claude Code could not start'});}
 finally{if(previous===undefined)delete process.env.CLAUDE_CODE_BIN;else process.env.CLAUDE_CODE_BIN=previous;}
});
