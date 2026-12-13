import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from './index.js';
import {buildIndex, parseSource, rankFiles, resolveSpecifier, summarize, createGraphIndex} from './graph.js';

function listen(app){const server=app.listen(0,'127.0.0.1');return new Promise(resolve=>server.once('listening',()=>resolve(server)));}
function client(server){return async(url,method='GET',body)=>{const r=await fetch(`http://127.0.0.1:${server.address().port}/api${url}`,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,data:await r.json()};};}
async function walk(dir,root=dir,out=[]){for(const entry of await fs.readdir(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())await walk(full,root,out);else if(entry.isFile())out.push(path.relative(root,full).split(path.sep).join('/'));}return out;}

test('source parsing extracts imports and symbols without a parser dependency',()=>{
 const js=parseSource('src/a.ts',`import { b } from './b';\nimport type { T } from '../types';\nconst c = require('./c');\nexport function alpha() {}\nexport class Beta {}\nconst gamma = 1;\n`);
 assert.deepEqual(js.imports.sort(),['../types','./b','./c']);
 assert.ok(js.symbols.includes('alpha'));assert.ok(js.symbols.includes('Beta'));assert.ok(js.symbols.includes('gamma'));
 const py=parseSource('app/main.py','from app.models import Thing\nimport os\n\ndef run():\n  pass\nclass Handler:\n  pass\n');
 assert.ok(py.imports.includes('app/models'));assert.ok(py.symbols.includes('run'));assert.ok(py.symbols.includes('Handler'));
});

test('relative specifiers resolve only to files that exist in the index',()=>{
 const known=new Set(['src/b.ts','src/c/index.ts','lib/x.js']);
 assert.equal(resolveSpecifier('src/a.ts','./b',known),'src/b.ts');
 assert.equal(resolveSpecifier('src/a.ts','./c',known),'src/c/index.ts');
 assert.equal(resolveSpecifier('src/a.ts','react',known),null);
 assert.equal(resolveSpecifier('src/a.ts','./missing',known),null);
});

test('a relevant deep file outranks alphabetically-first filler',()=>{
 const sources=new Map([['aa-1.ts','export const fillerOne = 1;'],['aa-2.ts','export const fillerTwo = 2;'],['src/auth/session.ts','import { sign } from "./token";\nexport function refreshSession() { return sign(); }'],['src/auth/token.ts','export function sign() { return 1; }']]);
 const index=buildIndex(sources);
 const ranked=rankFiles(index,[...sources.keys()],{query:'fix refreshSession bug'});
 assert.equal(ranked[0],'src/auth/session.ts');
 assert.equal(index.files.get('src/auth/session.ts').imports[0],'src/auth/token.ts');
});

test('an unmatched query still prefers structurally central files over walk order',()=>{
 const sources=new Map([['aaa.ts','export const loner = 1;'],['z-entry.ts','import { a } from "./a"; import { b } from "./b";'],['a.ts','export const a = 1;'],['b.ts','export const b = 2;']]);
 const index=buildIndex(sources);
 const ranked=rankFiles(index,['aaa.ts','a.ts','b.ts','z-entry.ts'],{query:'something unrelated'});
 // a.ts and b.ts are imported by z-entry, so they beat the alphabetically-first loner.
 assert.ok(ranked.indexOf('aaa.ts')>ranked.indexOf('a.ts'));
 assert.ok(ranked.indexOf('aaa.ts')>ranked.indexOf('z-entry.ts'));
});

test('the structural summary names parsed edges, tags inferred ones, and respects its budget',()=>{
 const sources=new Map([
  ['src/auth/session.ts','import { sign } from "./token";\nexport const sessionCache = new Map();\nexport const sessionTtl = 60;\nexport function refreshSession() { return sign(); }'],
  ['src/auth/token.ts','export function sign() {}'],
  ['src/auth/store.ts','export const sessionCache = new Map();\nexport const sessionTtl = 60;\nexport function loadUser() {}'],
  ['app.ts','import { refreshSession } from "./src/auth/session";']
 ]);
 const index=buildIndex(sources);
 const text=summarize(index,{query:'refresh session',seeds:['src/auth/session.ts'],budget:8000});
 assert.match(text,/Workspace code map/);
 assert.match(text,/Most connected \[EXTRACTED\]/);
 assert.match(text,/src\/auth\/session\.ts imports \[EXTRACTED\]: src\/auth\/token\.ts/);
 assert.match(text,/is imported by \[EXTRACTED\]: app\.ts/);
 const tiny=summarize(index,{query:'refresh session',seeds:['src/auth/session.ts'],budget:220});
 assert.ok(tiny.length<=220,`summary was ${tiny.length} chars`);
});

test('a workspace with no source files degrades to the original order',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-graph-empty-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'notes.md'),'no code here');
 const index=await createGraphIndex({root:await fs.realpath(workspace),dataDir:path.join(dir,'data'),list:()=>walk(workspace),read:async name=>({path:name,content:await fs.readFile(path.join(workspace,name),'utf8'),hash:'h'})});
 await index.rebuild();
 const list=['notes.md'];
 assert.deepEqual(index.rank(list,{query:'anything'}),list);
 assert.equal(index.summary({query:'anything'}),'');
 assert.equal(index.status().files,0);
 await fs.rm(dir,{recursive:true,force:true});
});

test('Graphify output is imported when present and ignored when malformed',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-graph-graphify-'));
 const workspace=path.join(dir,'workspace');
 await fs.mkdir(path.join(workspace,'src'),{recursive:true});
 await fs.mkdir(path.join(workspace,'graphify-out'),{recursive:true});
 await fs.writeFile(path.join(workspace,'src/a.ts'),'export function alpha() {}');
 await fs.writeFile(path.join(workspace,'src/b.ts'),'export function beta() {}');
 await fs.writeFile(path.join(workspace,'graphify-out/graph.json'),JSON.stringify({
  nodes:[{id:'n1',label:'alpha',community:'auth',path:'src/a.ts'},{id:'n2',label:'beta',community:'auth',path:'src/b.ts'}],
  links:[{source:'n1',target:'n2',type:'INFERRED'},{source:'n2',target:'n1',type:'AMBIGUOUS'}]
 }));
 const root=await fs.realpath(workspace);
 const read=async name=>({path:name,content:await fs.readFile(path.join(workspace,name),'utf8'),hash:'h'});
 const index=await createGraphIndex({root,dataDir:path.join(dir,'data'),list:()=>walk(workspace),read});
 await index.rebuild();
 const status=index.status();
 assert.equal(status.graphify.imported,true);
 assert.equal(status.graphify.nodes,2);
 assert.equal(status.graphify.links,1);
 const text=index.summary({query:'alpha',seeds:['src/a.ts']});
 assert.match(text,/Graphify communities/);
 assert.match(text,/src\/a\.ts linked to by Graphify \[INFERRED\]: src\/b\.ts/);
 await fs.writeFile(path.join(workspace,'graphify-out/graph.json'),'{not json');
 await index.rebuild();
 assert.equal(index.status().graphify.imported,false);
 assert.match(String(index.status().graphify.error),/graphify-out/);
 await fs.rm(dir,{recursive:true,force:true});
});

test('the index reports counts, persists across restarts, and rebuilds when a file changes',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-graph-persist-'));
 const workspace=path.join(dir,'workspace');await fs.mkdir(workspace,{recursive:true});
 await fs.writeFile(path.join(workspace,'a.ts'),'import { b } from "./b";');
 await fs.writeFile(path.join(workspace,'b.ts'),'export const b = 1;');
 const root=await fs.realpath(workspace),dataDir=path.join(dir,'data');
 const read=async name=>({path:name,content:await fs.readFile(path.join(workspace,name),'utf8'),hash:'h'});
 const first=await createGraphIndex({root,dataDir,list:()=>walk(workspace),read});
 await first.rebuild();
 assert.equal(first.status().files,2);
 assert.equal(first.status().parsedImports,1);
 const second=await createGraphIndex({root,dataDir,list:()=>walk(workspace),read});
 assert.equal(second.status().files,2);
 assert.equal(second.status().restored||second.status().ready,true);
 await fs.writeFile(path.join(workspace,'c.ts'),'export const c = 3;');
 await second.rebuild();
 assert.equal(second.status().files,3);
 await fs.rm(dir,{recursive:true,force:true});
});

test('the chat pipeline sends the relevant file instead of the alphabetically-first ones',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-graph-chat-'));
 const workspace=path.join(dir,'workspace');
 await fs.mkdir(path.join(workspace,'src/auth'),{recursive:true});
 const filler='x'.repeat(4990);
 for(let i=1;i<=12;i++)await fs.writeFile(path.join(workspace,`aa-${i}.ts`),`export const filler${i} = "${filler}";`);
 const sessionSource='import { sign } from "./token";\n'+'// session logic\n'.repeat(1200)+'export function refreshSession(){ return sign(); }\n// MARKER_SESSION_END\n';
 await fs.writeFile(path.join(workspace,'src/auth/session.ts'),sessionSource);
 await fs.writeFile(path.join(workspace,'src/auth/token.ts'),'export function sign(){ return "signed"; }');
 const originalFetch=globalThis.fetch,originalBase=process.env.COMPATIBLE_BASE_URL;
 let captured=null;
 process.env.COMPATIBLE_BASE_URL='https://mock.invalid/v1';
 globalThis.fetch=async(url,options)=>{
  if(String(url).startsWith('https://mock.invalid')){
   captured=JSON.parse(options.body);
   return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({message:'ok',changes:[]})}}]}));
  }
  return originalFetch(url,options);
 };
 let server;
 try{
  server=await listen(await createApp({workspace,dataDir:path.join(dir,'data')}));const api=client(server);
  const session=(await api('/sessions','POST',{})).data;
  const result=await api('/chat','POST',{sessionId:session.id,message:'fix refreshSession in the auth session module',provider:'compatible',model:'test'});
  assert.equal(result.status,200);
  const system=captured.messages[0].content;
  assert.match(system,/Workspace code map/);
  assert.match(system,/MARKER_SESSION_END/,'the relevant file must be in the project context');
  assert.match(system,/src\/auth\/session\.ts imports \[EXTRACTED\]: src\/auth\/token\.ts/);
  const graph=await api('/graph');
  assert.equal(graph.status,200);
  assert.equal(graph.data.files,14);
  assert.ok(graph.data.hubs.some(h=>h.path==='src/auth/session.ts'));
  const refreshed=await api('/graph/refresh','POST');
  assert.equal(refreshed.status,200);
  assert.equal(refreshed.data.ready,true);
 }finally{
  globalThis.fetch=originalFetch;
  if(originalBase===undefined)delete process.env.COMPATIBLE_BASE_URL;else process.env.COMPATIBLE_BASE_URL=originalBase;
  if(server)await new Promise(r=>server.close(r));
  await fs.rm(dir,{recursive:true,force:true});
 }
});
