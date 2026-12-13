import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
const digest=s=>createHash('sha256').update(s).digest('hex');
const stop=new Set('a an the and or but for from with without into onto on in of to is are be by as at it its this that these those use using used when then than before after do does should must may can will your you we our all any each only also have has not new existing'.split(' '));
const tokens=s=>[...new Set((String(s).toLowerCase().match(/[a-z][a-z0-9+#.-]{1,40}/g)||[]).filter(t=>!stop.has(t)))];
export const SKILL_LIMITS={entries:2000,files:300,bytes:65536,total:2097152,depth:8,metadataBytes:8192};
export function parseSkill(content,name,fallback=name.replace(/\.md$/i,'')){
 const front=content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1]||''; const meta={}; let nested=false;
 for(const line of front.split('\n')){
  if(/^metadata:\s*$/.test(line)){nested=true;continue;}
  const m=line.match(/^([\w-]+):\s*(.*?)\s*$/) || (nested?line.match(/^ {2}([\w-]+):\s*(.*?)\s*$/):null);
  if(m){if(!/^ /.test(line))nested=false;meta[m[1]]=m[2].replace(/^['"]|['"]$/g,'');}
 }
 if(name!=='SKILL.md'&&!/^(true|skill)$/i.test(meta.skill||meta.type||''))return null;
 const list=s=>String(s||'').replace(/[\[\]'\"]/g,'').split(',').map(x=>x.trim().slice(0,100)).filter(Boolean).slice(0,30);
 return {name:(meta.name||fallback).slice(0,100),description:(meta.description||'').slice(0,1000),tags:list(meta.tags),tech:list(meta.tech||meta['project-tech']),permissions:list(meta.permissions),related:[...content.matchAll(/\[\[([^\]\n]{1,100})\]\]/g)].slice(0,20).map(m=>m[1])};
}
// Refuse symlink components. As with workspace reads, this is not an OS sandbox
// against another local process racing directory replacements.
async function realDirectory(dir){
 let current=path.parse(dir).root;
 for(const part of dir.slice(current.length).split(path.sep).filter(Boolean)){
  current=path.join(current,part);const stat=await fs.lstat(current);
  if(stat.isSymbolicLink()||!stat.isDirectory())return false;
 }
 return true;
}
export function createSkillLibrary(root,vault=process.env.IDE_SKILL_VAULT||path.join(os.homedir(),'.forge','skill-vault')){
 const vaultPath=path.resolve(vault);
 const inVault=p=>p===vaultPath||p.startsWith(vaultPath+path.sep);
 async function scan(){
 const items=[];let entries=0,files=0,bytes=0;const warnings=new Set();
 async function walk(base,dir,source,depth=0){
 if(depth>SKILL_LIMITS.depth||entries>=SKILL_LIMITS.entries){warnings.add('Skill traversal limit reached');return;}
 try{if(!await realDirectory(dir)){warnings.add('Skill folders cannot contain symlinks');return;}}catch(e){if(e.code!=='ENOENT')warnings.add('Skill folder unavailable');return;}
 // Read no more than the entry budget. Oversized directories are skipped entirely
 // rather than selecting an unstable filesystem-order subset.
 const found=[];try{const handle=await fs.opendir(dir);for await(const ent of handle){if(++entries>SKILL_LIMITS.entries){warnings.add('Skill entry limit reached; oversized directory skipped');return;}found.push(ent);}}catch{warnings.add('Skill folder unavailable');return;}
 for(const ent of found.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
 if(ent.isSymbolicLink()||ent.name.startsWith('.')||['node_modules','dist'].includes(ent.name))continue;
 const full=path.join(dir,ent.name);if(ent.isDirectory()){await walk(base,full,source,depth+1);continue;}
 if(!ent.isFile()||!ent.name.endsWith('.md'))continue;
 if(files>=SKILL_LIMITS.files){warnings.add('Skill file limit reached');continue;}
 let handle;try{
 handle=await fs.open(full,constants.O_RDONLY|constants.O_NOFOLLOW);const st=await handle.stat();
 if(!st.isFile()||st.size>SKILL_LIMITS.bytes){warnings.add('Oversized skill candidate skipped');continue;}
 if(bytes+st.size>SKILL_LIMITS.total){warnings.add('Skill text budget reached');continue;}
 files++;
 let content;
 if(ent.name!=='SKILL.md'){
  const prefix=Buffer.alloc(Math.min(st.size,SKILL_LIMITS.metadataBytes));const result=await handle.read(prefix,0,prefix.length,0);bytes+=result.bytesRead;
  const text=prefix.subarray(0,result.bytesRead).toString('utf8');
  // Ordinary vault notes contribute no body, tokens, links or hash to the index.
  if(!parseSkill(text,ent.name))continue;
 }
 const buffer=Buffer.alloc(st.size);const result=await handle.read(buffer,0,buffer.length,0);bytes+=result.bytesRead;
 if(bytes>SKILL_LIMITS.total){warnings.add('Skill text budget reached');continue;}
 content=buffer.subarray(0,result.bytesRead).toString('utf8');if(content.includes('\0'))continue;
 const metadata=parseSkill(content,ent.name,ent.name==='SKILL.md'?path.basename(dir):undefined);if(!metadata)continue;
 const relative=path.relative(base,full).split(path.sep).join('/'),sourcePath=source+':'+relative;
 items.push({...metadata,id:digest(base+'\0'+relative),hash:digest(content),source:sourcePath,path:sourcePath,content});
 }catch{warnings.add('Unreadable skill candidate skipped');}finally{await handle?.close();}
 }
 }
 await walk(vaultPath,vaultPath,'vault');for(const base of ['.claude/skills','.agents/skills','.opencode/skills'])await walk(path.join(root,base),path.join(root,base),base);
 return {items:items.sort((a,b)=>a.source.localeCompare(b.source)),warnings:[...warnings],limits:SKILL_LIMITS};
 }
 async function context(task){
 const evidence=new Map();const add=(s,why)=>tokens(s).forEach(t=>evidence.set(t,why));
 add(String(task||'').slice(0,20000),'Task mentions');
 for(const file of ['package.json','pyproject.toml','Cargo.toml','go.mod']){try{const p=path.join(root,file);if(inVault(p))continue;const st=await fs.lstat(p);if(st.isFile()&&!st.isSymbolicLink()&&st.size<65536)add(await fs.readFile(p,'utf8'),file);}catch{}}
 let count=0;async function walk(dir,depth=0){if(depth>3||count>=400||inVault(dir))return;let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return;}for(const ent of entries.sort((a,b)=>a.name.localeCompare(b.name))){if(++count>400)break;if(ent.name.startsWith('.')||['node_modules','dist'].includes(ent.name))continue;if(ent.isDirectory())await walk(path.join(dir,ent.name),depth+1);else if(ent.isFile()){const ext=path.extname(ent.name).slice(1);add(({tsx:'react typescript',jsx:'react javascript',py:'python',rs:'rust',ts:'typescript',js:'javascript'})[ext]||ext,'Project file extensions');}}}await walk(root);
 return evidence;
 }
 async function view(session,task=''){
 const data=await scan(),ctx=await context(task);const scope=digest(JSON.stringify([...ctx].sort()));
 const skills=data.items.map(({content,...item})=>{
 const evidence=[];for(const token of tokens([item.name,item.description,...item.tags,...item.tech].join(' ')))if(ctx.has(token))evidence.push(ctx.get(token)+': '+token);
 const score=evidence.length;const approval=session?.skillApprovals?.[item.id];const valid=approval?.hash===item.hash&&approval?.source===item.source&&approval?.workspace===root;
 const status=valid&&approval.decision==='approved'?'approved':valid&&approval.decision!=='approved'&&approval.scope===scope?'dismissed':'unreviewed';
 return {...item,score,evidence:evidence.slice(0,12),status};});
 return {skills,scope,pending:skills.filter(s=>s.score>0&&s.status==='unreviewed').map(s=>s.id),warnings:data.warnings,limits:data.limits};
 }
 return {scan,view,root,vaultPath};
}
