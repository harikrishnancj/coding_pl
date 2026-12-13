import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {mergeModels,codexModelList,createProviders} from './providers.js';
test('complete snapshot, all Fable models, custom deduplication and partial cache',async()=>{
 const claude=mergeModels('claude-code');assert.equal(claude.length,14);
 for(const id of ['claude-fable-5','claude-fable-5-1','claude-fable-5-2'])assert.ok(claude.some(m=>m.slug===id));
 assert.equal((await codexModelList('/nonexistent/cache')).length,8);
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'catalog-'));
 try{
 const file=path.join(dir,'cache.json');await fs.writeFile(file,JSON.stringify({models:[{slug:'custom',display_name:'Custom'},{slug:'gpt-6.1-sol'}]}));
 const models=await codexModelList(file);assert.equal(models.length,9);assert.equal(models.find(m=>m.slug==='custom').name,'Custom');
 assert.equal(mergeModels('codex',models,'custom').length,9);
 const calls=[];const providers=await createProviders(dir,{runClaude:async p=>calls.push(['claude',p]),runCodex:async p=>calls.push(['codex',p])});
 const history=[{role:'user',content:'Earlier context'},{role:'assistant',content:'Previous reply'}];
 await providers.generate('claude-code','claude-fable-5-2','system',history);
 await providers.generate('codex','custom','system',history);
 assert.equal(calls[0][1].model,'claude-fable-5-2');assert.equal(calls[1][1].model,'custom');assert.deepEqual(calls[1][1].messages,history);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
