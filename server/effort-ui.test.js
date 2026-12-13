import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
test('model effort selector uses descriptors and clears unsupported selections',()=>{
 const html=fs.readFileSync(new URL('../extension/webview.html',import.meta.url),'utf8');
 const source=html.slice(html.indexOf('function syncPicker()'),html.indexOf('\n',html.indexOf('function syncPicker()')));
 const nodes=Object.fromEntries(['provider','model','modelPill','effort','pillUsage'].map(id=>[id,{value:'',replaceChildren(...children){this.children=children;}}]));
 nodes.provider.value='codex';nodes.model.value='known';
 const context=vm.createContext({$:id=>nodes[id],config:{providers:[{id:'codex',modelEfforts:{known:['low','medium','high','max']}}]},effort:'low',document:{createElement:()=>({})},usageLine:()=>''});
 vm.runInContext(source+';syncPicker()',context);
 assert.equal(nodes.effort.value,'low');
 assert.deepEqual(nodes.effort.children.map(o=>o.value),['','low','medium','high','max']);
 nodes.model.value='custom';vm.runInContext('syncPicker()',context);
 assert.equal(nodes.effort.value,'');
 assert.deepEqual(nodes.effort.children.map(o=>o.value),['']);
});
