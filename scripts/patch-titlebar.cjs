// Expose a REZE-owned contribution point in our pinned Code OSS workbench.
const fs=require('node:fs');
const file='.runtime/code-server/lib/vscode/out/vs/code/browser/workbench/workbench.js';
let source=fs.readFileSync(file,'utf8');
const marker='key:"reze/titleBar"';
if(!source.includes(marker)){
 const target='{key:"editor/title",id:O.EditorTitle,';
 if(!source.includes(target))throw Error('Unsupported Code OSS build: REZE title-bar contribution needs review.');
 source=source.replace(target,'{key:"reze/titleBar",id:O.TitleBarAdjacentCenter,description:"REZE title bar actions",supportsSubmenus:!1},'+target);
 fs.writeFileSync(file,source);
}
// Bust only the customized script cache, preserving protocol version compatibility.
const htmlFile='.runtime/code-server/lib/vscode/out/vs/code/browser/workbench/workbench.html';
const revision=require('node:crypto').createHash('sha256').update(source).digest('hex').slice(0,12);
const html=fs.readFileSync(htmlFile,'utf8');
fs.writeFileSync(htmlFile,html.replace(/workbench\.js(?:\?reze=[a-f0-9]+)?"/g,'workbench.js?reze='+revision+'"'));
