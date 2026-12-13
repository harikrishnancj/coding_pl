import catalog from './model-catalog.json' with {type:'json'};
export function mergeModels(id, discovered=[], custom=''){return [...new Map([...(catalog[id]||[]),...discovered,...(custom?[{slug:custom,name:custom}]:[])].filter(m=>typeof m.slug==='string'&&m.slug).map(m=>[m.slug,m])).values()];}
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
function onAbort(signal,fn){if(!signal)return()=>{};if(signal.aborted){fn();return()=>{};}signal.addEventListener('abort',fn,{once:true});return()=>signal.removeEventListener('abort',fn);}
// CLIs get only what they need, so REZE's API keys in .env never reach a child process.
function cliEnv(){const keep=['PATH','HOME','LANG','LANGUAGE','LC_ALL','LC_CTYPE','TMPDIR','TEMP','TMP','TERM','SHELL','USER','LOGNAME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_STATE_HOME','XDG_RUNTIME_DIR','DISPLAY','WAYLAND_DISPLAY','COLORTERM','NO_COLOR','FORCE_COLOR'];const env={};for(const k of keep)if(process.env[k]!==undefined)env[k]=process.env[k];return env;}
const loopbackHost=host=>host==='localhost'||host==='127.0.0.1'||host==='[::1]'||host==='::1';
export const EFFORTS=['low','medium','high','xhigh','max','ultra'];

const cleanEffort=effort=>EFFORTS.includes(effort)?effort:null;
// CLI failures keep their diagnostic text, but it is trimmed and stripped of anything secret-shaped.
function cliDetail(buffer){
  return String(buffer||'')
    .replace(/\x1b\[[0-9;]*m/g,' ')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|bearer|authorization)\b\s*[:=]\s*\S+/gi,'$1=[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g,'[redacted]')
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{12,})\b/g,'[redacted]')
    .replace(/\s+/g,' ')
    .trim()
    .slice(0,240);
}
const defaults={openai:['OpenAI','https://api.openai.com/v1','gpt-4.1'],anthropic:['Anthropic API','https://api.anthropic.com/v1','claude-sonnet-4-5'],compatible:['OpenAI-compatible','','local-model'],ollama:['Ollama','http://localhost:11434/v1',''],openrouter:['OpenRouter','https://openrouter.ai/api/v1','openrouter/auto'],'claude-code':['Claude Code CLI','','sonnet'],antigravity:['Antigravity (Gemini CLI)','','gemini-3.8-flash-high'],codex:['Codex CLI','','gpt-6.1-sol'],opencode:['OpenCode CLI','','opencode/deepseek-v4.1-flash-free']};

export async function findCodex(){
  const override=process.env.CODEX_BIN;
  if(override){try{await fs.access(override);return override;}catch{return null;}}
  const candidates=[path.join(os.homedir(),'.local','bin','codex'),'/usr/local/bin/codex'];
  for(const bin of candidates){try{await fs.access(bin);return bin;}catch{}}
  try{const {stdout}=await exec('sh',['-c','command -v codex'],{timeout:3000});const bin=stdout.trim().split('\n')[0];if(bin)return bin;}catch{}
  return null;
}
export async function codexModelList(cachePath=path.join(os.homedir(),'.codex','models_cache.json')){
 let models=[];try{const data=JSON.parse(await fs.readFile(cachePath,'utf8'));models=(data.models||[]).filter(m=>m.visibility!=='hide').map(m=>({slug:m.slug,name:m.display_name||m.slug,efforts:(m.supported_reasoning_levels||[]).map(x=>x.effort).filter(x=>EFFORTS.includes(x))}));}catch{}
 return mergeModels('codex',models);
}

export async function findOpencode() {
  const override=process.env.OPENCODE_BIN;
  if(override){try{await fs.access(override);return override;}catch{return null;}}
  const candidates=[path.join(os.homedir(),'.local','bin','opencode'),'/usr/local/bin/opencode'];
  for(const bin of candidates){try{await fs.access(bin);return bin;}catch{}}
  try{const {stdout}=await exec('sh',['-c','command -v opencode'],{timeout:3000});const bin=stdout.trim().split('\n')[0];if(bin)return bin;}catch{}
  return null;
}
let opencodeCache={bin:null,models:null,at:0};
export async function opencodeModelList(bin){
  if(opencodeCache.bin===bin&&opencodeCache.models&&Date.now()-opencodeCache.at<60000)return opencodeCache.models;
  const {stdout}=await exec(bin,['models'],{timeout:20000,maxBuffer:1024*1024});
  const models=stdout.split('\n').map(line=>line.trim()).filter(line=>/^[\w.-]+\/[\w.#-]+$/.test(line));
  if(!models.length)throw Error('OpenCode CLI listed no models');
  opencodeCache={bin,models,at:Date.now()};
  return models;
}

export async function findAgy() {
  const override=process.env.ANTIGRAVITY_BIN||process.env.AGY_BIN;
  if(override){try{await fs.access(override);return override;}catch{return null;}}
  const candidates=[path.join(os.homedir(),'.gemini','bin','agy'),'/usr/local/bin/agy'];
  for(const bin of candidates){try{await fs.access(bin);return bin;}catch{}}
  try{const {stdout}=await exec('sh',['-c','command -v agy'],{timeout:3000});const bin=stdout.trim().split('\n')[0];if(bin)return bin;}catch{}
  return null;
}
let agyCache={bin:null,models:null,at:0};
export async function agyModelList(bin){
  if(agyCache.bin===bin&&agyCache.models&&Date.now()-agyCache.at<60000)return agyCache.models;
  const {stdout}=await exec(bin,['models'],{timeout:20000,maxBuffer:1024*1024});
  const models=stdout.split('\n').map(line=>line.trim()).filter(line=>line.includes('\t')).map(line=>{const [slug,...rest]=line.split('\t');return {slug:slug.trim(),name:rest.join(' ').trim()||slug.trim()};}).filter(m=>m.slug);
  agyCache={bin,models,at:Date.now()};
  return models;
}
export async function createProviders(dataDir,{fetcher=fetch,runClaude=claudePrint,runAgy=agyPrint,runCodex=codexPrint,runOpencode=opencodePrint,listAgy=null,listCodex=null,listOpencode=null,usageDir=path.join(os.homedir(),'.t3','caches')}={}) {
 const file=path.join(dataDir,'providers.json'); let saved={};try{saved=JSON.parse(await fs.readFile(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 const config=id=>{const d=defaults[id];if(!d)throw new Error('Unknown provider');const prefix=id.replaceAll('-','_').toUpperCase();return {baseUrl:process.env[prefix+'_BASE_URL']||d[1],model:process.env[prefix+'_MODEL']||d[2],apiKey:process.env[prefix+'_API_KEY']||'',...saved[id]};};
 async function update(id,input){if(!defaults[id]||['antigravity','claude-code','codex','opencode'].includes(id)&&input.baseUrl)throw new Error('Unsupported provider configuration');const current=config(id);if(input.baseUrl!==undefined&&input.baseUrl.trim()!==current.baseUrl&&current.apiKey&&input.apiKey===undefined)throw new Error('Changing the base URL requires re-entering the API key');const next={...saved[id]};for(const k of ['baseUrl','model','apiKey'])if(input[k]!==undefined){if(typeof input[k]!=='string'||input[k].length>4096)throw new Error('Invalid configuration');next[k]=input[k].trim();}if(next.baseUrl){const u=new URL(next.baseUrl);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)throw new Error('Use an HTTP(S) base URL without credentials or query');if(next.apiKey&&u.protocol!=='https:'&&!loopbackHost(u.hostname))throw new Error('Use HTTPS (or a loopback host) when sending an API key');}saved[id]=next;await fs.writeFile(file+'.tmp',JSON.stringify(saved,null,2),{mode:0o600});await fs.rename(file+'.tmp',file);return list();}
 async function list(){const providers=[{id:'demo',name:'Demo — no AI',available:true,models:['demo'],efforts:[]}];for(const [id,[name]] of Object.entries(defaults)){const c=config(id);let descriptors=[],models=c.model?[c.model]:[],available=!!c.apiKey,reason=available?'API key configured; request validates access':'API key required';if(id==='compatible'){available=!!c.baseUrl;reason=available?'Endpoint configured':'Base URL required';}if(id==='ollama'){try{const r=await fetcher(c.baseUrl.replace(/\/v1\/?$/,'').replace(/\/$/,'')+'/api/tags',{signal:AbortSignal.timeout(2000)});if(!r.ok)throw Error();const data=await r.json();models=[...new Set([...models,...(data.models||[]).map(m=>m.name)])];available=true;reason=models.length?'Local Ollama reachable':'Ollama reachable; no models installed. Run ollama pull <model> in terminal.';}catch{available=false;reason='Ollama not reachable at configured base URL';}}if(id==='claude-code'){try{const {stdout}=await exec(process.env.CLAUDE_CODE_BIN||'claude',['auth','status'],{timeout:5000});available=!!JSON.parse(stdout).loggedIn;reason=available?'Authenticated CLI; tools disabled; subscription/API limits apply':'Run claude auth login in terminal';}catch{available=false;reason='Claude CLI missing or not authenticated. Install Claude Code and run claude auth login.';}}if(id==='codex'){try{const bin=await findCodex();if(!bin)throw Error('missing');const {stdout,stderr}=await exec(bin,['login','status'],{timeout:8000});available=/logged in/i.test(stdout+stderr);const found=listCodex?await listCodex(bin):await codexModelList();descriptors=found;models=[...new Set(found.map(m=>m.slug))];reason=available?'Authenticated Codex CLI; read-only sandbox; proposals only; usage limits apply':'Run codex login in terminal';}catch{available=false;reason='Codex CLI missing or not authenticated. Install Codex and run codex login.';}}if(id==='antigravity'){try{const bin=await findAgy();if(!bin)throw Error('missing');const found=listAgy?await listAgy(bin):await agyModelList(bin);models=[...new Set(found.map(m=>m.slug))];available=models.length>0;reason=available?'Authenticated Antigravity CLI; proposals only; Google quota applies':'Antigravity CLI found but returned no models; sign in with agy';}catch(e){available=false;reason='Antigravity CLI missing or not authenticated. Install the Antigravity IDE / agy, then sign in.';}}if(id==='opencode'){try{const bin=await findOpencode();if(!bin)throw Error('missing');const found=listOpencode?await listOpencode(bin):await opencodeModelList(bin);models=[...new Set(found.map(m=>typeof m==='string'?m:m.slug))];available=models.length>0;reason=available?'OpenCode CLI ready; free or signed-in models; proposals only':'OpenCode CLI found but returned no models';}catch(e){available=false;reason='OpenCode CLI missing or not working. Install OpenCode, then run opencode auth login for paid providers.';}}const entries=mergeModels(id,models.map(slug=>({slug,name:(catalog[id]||[]).find(m=>m.slug===slug)?.name||slug})),catalog[id]?c.model:'');models=entries.map(m=>m.slug);providers.push({id,name,available,models,efforts:[],modelEfforts:Object.fromEntries(entries.map(m=>[m.slug,id==='codex'?(descriptors.find(d=>d.slug===m.slug)?.efforts||[]):id==='claude-code'?['low','medium','high']:id==='antigravity'&&/-(high|medium|low)$/.test(m.slug)?['low','medium','high']:[]])),modelLabels:Object.fromEntries(entries.map(m=>[m.slug,m.name])),catalogSource:catalog[id]?catalog.source:undefined,reason:reason+(catalog[id]?'; catalog listing does not verify model access':''),baseUrl:c.baseUrl,configured:!!c.apiKey});}return providers;}
 async function generate(id,model,system,messages,{signal,effort}={}){const c=config(id);const fixedEfforts={ 'claude-code':['low','medium','high'],antigravity:['low','medium','high'] };if(effort&&fixedEfforts[id]&&!fixedEfforts[id].includes(effort))throw Error(`Effort must be ${fixedEfforts[id].join(', ')} for this provider`);if(effort&&id==='codex'){const descriptors=listCodex?await listCodex(await findCodex()):await codexModelList();if(!descriptors.find(d=>d.slug===(model||c.model))?.efforts?.includes(effort))throw Error('Effort is not verified for this model; use provider default');}if(id==='antigravity')return runAgy({model:model||c.model,system,messages,signal,effort});if(id==='codex')return runCodex({model:model||c.model,system,messages,signal,effort});if(id==='claude-code')return runClaude({model:model||c.model,system,messages,signal,effort});if(id==='opencode')return runOpencode({model:model||c.model,system,messages,signal,effort});let url,headers={},body;if(id==='anthropic'){if(!c.apiKey)throw Error('Anthropic API key required');url=c.baseUrl+'/messages';headers={'x-api-key':c.apiKey,'anthropic-version':'2023-06-01'};body={model:model||c.model,max_tokens:Math.min(64000,Math.max(1024,Number(process.env.FORGE_MAX_OUTPUT_TOKENS)||16000)),system,messages};}else{if(!c.baseUrl)throw Error('Provider base URL required');if(['openai','openrouter'].includes(id)&&!c.apiKey)throw Error('API key required');if(!(model||c.model))throw Error('Select or enter a model');url=c.baseUrl.replace(/\/$/,'')+'/chat/completions';if(c.apiKey)headers.Authorization='Bearer '+c.apiKey;if(id==='openrouter')headers['X-Title']='REZE IDE';body={model:model||c.model,messages:[{role:'system',content:system},...messages]};}const r=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000)});if(!r.ok){if(r.status===429)throw Error('Provider request failed (429): usage limit reached. Open Usage to check limits, or choose another agent.');if(r.status===401||r.status===403)throw Error(`Provider request failed (${r.status}): credentials or model access rejected. Re-check the key or CLI sign-in.`);throw Error(`Provider request failed (${r.status}); check credentials, model access and quota`);}const data=await r.json();return id==='anthropic'?data.content?.filter(c=>c.type==='text').map(c=>c.text).join('\n'):data.choices?.[0]?.message?.content;}
 async function usage(){
  const out={};
  const readCache=async name=>{try{return JSON.parse(await fs.readFile(path.join(usageDir,name+'.json'),'utf8'));}catch{return null;}};
  for(const [id,name] of [['claude-code','claudeAgent'],['codex','codex'],['antigravity','antigravity']]){
   const c=await readCache(name);
   if(!c){out[id]={unavailable:{reason:'No local usage source found for this CLI'}};continue;}
   const limits=c.usageLimits||{};out[id]={source:'Local CLI cache',checkedAt:limits.checkedAt||c.checkedAt,auth:c.auth?{type:c.auth.type,label:c.auth.label,status:c.auth.status}:null,version:c.version,windows:Array.isArray(limits.windows)?limits.windows:[],resetCredits:limits.resetCredits||null,unavailable:limits.unavailable||null};
  }
  const openrouter=config('openrouter');
  if(openrouter.apiKey){try{const r=await fetcher(openrouter.baseUrl.replace(/\/$/,'')+'/key',{headers:{Authorization:'Bearer '+openrouter.apiKey},signal:AbortSignal.timeout(8000)});if(r.ok){const data=(await r.json()).data||{};out.openrouter={source:'OpenRouter API',checkedAt:new Date().toISOString(),windows:[],usage:data.usage??null,limit:data.limit??null,limitRemaining:data.limit_remaining??null,label:data.label||null};}else out.openrouter={unavailable:{reason:'OpenRouter key check failed ('+r.status+')'}};}catch{out.openrouter={unavailable:{reason:'OpenRouter usage endpoint unreachable'}};}}
  else out.openrouter={unavailable:{reason:'Add an OpenRouter API key to see account limits'}};
  out.opencode={source:'OpenCode CLI',checkedAt:new Date().toISOString(),windows:[],note:'Free OpenCode models have no account quota. Providers added with opencode auth login may have their own limits.'};
  out.ollama={source:'Local Ollama',checkedAt:new Date().toISOString(),windows:[],note:'Local models have no remote quota.'};
  out.openai={unavailable:{reason:'OpenAI does not expose API-key usage here; check platform.openai.com/usage'}};
  out.anthropic={unavailable:{reason:'Anthropic does not expose API-key usage here; check console.anthropic.com'}};
  out.compatible={unavailable:{reason:'Custom endpoint usage depends on the server'}};
  return out;
 }
 return {list,update,generate,usage};
}
export async function claudePrint({model,system,messages,signal,effort}){
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'forge-claude-'));
  try{
    return await new Promise((resolve,reject)=>{
      const args=['-p','--output-format','json','--tools','','--safe-mode','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--disable-slash-commands','--no-session-persistence','--model',model];
      const level=cleanEffort(effort);
      if(level)args.push('--effort',level);
      const child=spawn(process.env.CLAUDE_CODE_BIN||'claude',args,{cwd,env:cliEnv(),stdio:['pipe','pipe','pipe']});
      let output='',err='';
      const timer=setTimeout(()=>{child.kill('SIGTERM');reject(Error('Claude Code timed out'));},120000);
      const detach=onAbort(signal,()=>{child.kill('SIGTERM');reject(Error('Request cancelled'));});
      child.stdout.on('data',b=>{output+=b;if(output.length>4e6){child.kill();reject(Error('Claude response too large'));}});
      child.stderr.on('data',b=>{err+=b;if(err.length>40000)err=err.slice(-40000);});
      child.on('error',()=>{clearTimeout(timer);detach();reject(Error('Claude Code could not start'));});
      child.on('close',code=>{clearTimeout(timer);detach();
        if(code!==0){const d=cliDetail(err);return reject(Error('Claude Code failed; check CLI authentication, model access and quota'+(d?' — '+d:'')));}
        let result;try{result=JSON.parse(output);}catch{const d=cliDetail(err);return reject(Error('Claude Code returned an unreadable result'+(d?' — '+d:'')));}
        if(result.is_error){const d=cliDetail(result.result||result.error||err);return reject(Error('Claude Code reported an error'+(d?': '+d:'')));}
        resolve(result.result);
      });
      child.stdin.on('error',()=>{});
      child.stdin.end(system+'\nCanonical conversation (respond to last user):\n'+JSON.stringify(messages));
    });
  }finally{await fs.rm(cwd,{recursive:true,force:true});}
}

export async function agyPrint({model,system,messages,signal,effort}){
  const bin=await findAgy();
  if(!bin)throw Error('Antigravity unavailable: CLI not found. Install the Antigravity IDE or set ANTIGRAVITY_BIN.');
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'forge-agy-'));
  try{
    const prompt=cliPrompt(system,messages);
    // Antigravity exposes reasoning levels as model variants (…-high/…-medium/…-low).
    const level=cleanEffort(effort);
    if(level&&(!model||!/-((high)|(medium)|(low))$/.test(model)))throw Error('Effort is not available for this Antigravity model; choose a high, medium or low variant');
    const chosen=level?model.replace(/-((high)|(medium)|(low))$/,`-${level}`):model;
    return await new Promise((resolve,reject)=>{
      const args=['--output-format','json','--disable-slash-commands','--mode','plan','--sandbox',`--print=${prompt}`];
      if(chosen)args.push('--model',chosen);
      const child=spawn(bin,args,{cwd,env:cliEnv(),stdio:['pipe','pipe','pipe']});
      let output='',err='';const timer=setTimeout(()=>{child.kill('SIGTERM');reject(Error('Antigravity timed out'));},180000);
      const detach=onAbort(signal,()=>{child.kill('SIGTERM');reject(Error('Request cancelled'));});
      child.stdout.on('data',b=>{output+=b;if(output.length>4e6){child.kill();reject(Error('Antigravity response too large'));}});
      child.stderr.on('data',b=>{err+=b;if(err.length>40000)err=err.slice(-40000);});
      child.on('error',()=>{clearTimeout(timer);detach();reject(Error('Antigravity CLI could not start'));});
      child.on('close',code=>{clearTimeout(timer);detach();
        if(code!==0){const d=cliDetail(err);return reject(Error('Antigravity request failed; check CLI sign-in and quota'+(d?' — '+d:'')));}
        let result;try{result=JSON.parse(output.trim());}catch{const d=cliDetail(err);return reject(Error('Antigravity returned an unreadable result'+(d?' — '+d:'')));}
        if((result.status&&result.status!=='SUCCESS')||typeof result.response!=='string'){const d=cliDetail(result.message||result.error||err);return reject(Error('Antigravity reported an error'+(d?': '+d:'')));}
        resolve(result.response);
      });
      child.stdin.on('error',()=>{});
      child.stdin.end();
    });
  }finally{await fs.rm(cwd,{recursive:true,force:true});}
}
export function cliPrompt(system,messages,limit=200000){
  const build=list=>system+'\nCanonical conversation (respond to last user):\n'+JSON.stringify(list);
  if(Buffer.byteLength(build(messages))<=limit)return build(messages);
  const kept=[];
  for(let i=messages.length-1;i>=0;i--){
    const candidate=[messages[i],...kept];
    if(Buffer.byteLength(build(candidate))>limit){
      // Never drop the newest request: if it alone does not fit, fail loudly.
      if(!kept.length)throw Error('Conversation context is too large for this provider. Start a new conversation or shorten the prompt.');
      break;
    }
    kept.unshift(messages[i]);
  }
  return build(kept);
}

export async function codexPrint({model,system,messages,signal,effort}){
  const bin=await findCodex();
  if(!bin)throw Error('Codex unavailable: CLI not found. Install Codex and run codex login.');
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'forge-codex-'));
  const out=path.join(cwd,'last-message.txt');
  try{
    const prompt=cliPrompt(system,messages);
    const level=cleanEffort(effort);
    return await new Promise((resolve,reject)=>{
      const args=['exec','--json','--sandbox','read-only','--skip-git-repo-check','--ephemeral','--color','never','-C',cwd,'-o',out];
      if(level)args.push('-c',`model_reasoning_effort="${level}"`);
      if(model)args.push('-m',model);
      args.push('-');
      const child=spawn(bin,args,{cwd,env:cliEnv(),stdio:['pipe','pipe','pipe']});
      let size=0,err='';const timer=setTimeout(()=>{child.kill('SIGTERM');reject(Error('Codex timed out'));},180000);
      const detach=onAbort(signal,()=>{child.kill('SIGTERM');reject(Error('Request cancelled'));});
      child.stdout.on('data',b=>{size+=b.length;if(size>8e6){child.kill();reject(Error('Codex response too large'));}});
      child.stderr.on('data',b=>{err+=b;if(err.length>40000)err=err.slice(-40000);});
      child.on('error',()=>{clearTimeout(timer);detach();reject(Error('Codex CLI could not start'));});
      child.on('close',async()=>{clearTimeout(timer);detach();
        try{const text=await fs.readFile(out,'utf8');if(text.trim())return resolve(text.trim());}catch{}
        const d=cliDetail(err);reject(Error('Codex request failed; check CLI sign-in, usage limits and quota'+(d?' — '+d:'')));});
      child.stdin.on('error',()=>{});
      child.stdin.end(prompt);
    });
  }finally{await fs.rm(cwd,{recursive:true,force:true});}
}

export async function opencodePrint({model,system,messages,signal,effort}){
  const bin=await findOpencode();
  if(!bin)throw Error('OpenCode unavailable: CLI not found. Install OpenCode or set OPENCODE_BIN.');
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'forge-opencode-'));
  try{
    const prompt=cliPrompt(system,messages,180000)+'\nDo not modify workspace files or run destructive commands; describe any proposed edits in your reply.';
    const level=cleanEffort(effort);
    // OpenCode selects model variants with `provider/model#variant`; only override a variant the user already chose.
    if(level)throw Error('OpenCode effort support is not verified for this model');
    const chosen=model;
    return await new Promise((resolve,reject)=>{
      const args=['run','--standalone','--format','json'];
      if(chosen)args.push('-m',chosen);
      args.push(prompt);
      // Deny every tool action: REZE reviews proposals, so this adapter must stay read-only.
      const env={...cliEnv(),OPENCODE_CONFIG_CONTENT:JSON.stringify({permission:'deny'})};
      const child=spawn(bin,args,{cwd,env,stdio:['pipe','pipe','pipe']});
      let output='',err='',size=0,settled=false,detach=()=>{};
      const finish=(fn,v)=>{if(settled)return;settled=true;clearTimeout(timer);detach();fn(v);};
      const timer=setTimeout(()=>{child.kill('SIGTERM');finish(reject,Error('OpenCode timed out'));},180000);
      detach=onAbort(signal,()=>{child.kill('SIGTERM');finish(reject,Error('Request cancelled'));});
      child.stdout.on('data',b=>{size+=b.length;if(size>8e6){child.kill();finish(reject,Error('OpenCode response too large'));return;}output+=b;});
      child.stderr.on('data',b=>{err+=b;if(err.length>40000)err=err.slice(-40000);});
      child.on('error',()=>finish(reject,Error('OpenCode CLI could not start')));
      child.on('close',code=>{
        const texts=[];let failed=false;
        for(const line of output.split('\n')){
          if(!line.trim())continue;
          let event;try{event=JSON.parse(line);}catch{continue;}
          if(event.type==='error'||event.error){failed=true;if(event.error&&typeof event.error.message==='string')err+=event.error.message+'\n';}
          if(event.part?.type==='text'&&typeof event.part.text==='string')texts.push(event.part.text);
        }
        const text=texts.join('\n').trim();
        if(text)return finish(resolve,text);
        const d=cliDetail(err);
        finish(reject,Error((failed||code!==0?'OpenCode request failed; check model access, CLI auth and quota':'OpenCode returned no text response')+(d?' — '+d:'')));
      });
      child.stdin.on('error',()=>{});
      child.stdin.end();
    });
  }finally{await fs.rm(cwd,{recursive:true,force:true});}
}
