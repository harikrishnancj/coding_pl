const vscode=require('vscode');
const catalog=require('./themes/catalog.json');
let panel;
exports.open=async function(context){
 if(panel){panel.reveal();return;}
 panel=vscode.window.createWebviewPanel('reze.themes','REZE Themes',vscode.ViewColumn.One,{enableScripts:true});
 const cfg=vscode.workspace.getConfiguration('workbench');
 let baseline=cfg.get('colorTheme'),baselineAuto=vscode.workspace.getConfiguration('window').get('autoDetectColorScheme');
 let queue=Promise.resolve(),closed=false;
 const apply=async(name,auto=false)=>{await vscode.workspace.getConfiguration('window').update('autoDetectColorScheme',auto,vscode.ConfigurationTarget.Global);await vscode.workspace.getConfiguration('workbench').update('colorTheme',name,vscode.ConfigurationTarget.Global);};
 const send=()=>panel?.webview.postMessage({current:baseline,favorites:context.globalState.get('reze.themeFavorites',[])});
 panel.webview.html=require('node:fs').readFileSync(require('node:path').join(context.extensionPath,'themes.html'),'utf8').replace('/*CATALOG*/',JSON.stringify(catalog));
 panel.webview.onDidReceiveMessage(msg=>{queue=queue.then(async()=>{
  if(closed)return;
  if(msg.type==='ready'){send();return;}
  if(msg.type==='favorite'){if(!catalog.some(t=>t.name===msg.name))return;const favorites=new Set(context.globalState.get('reze.themeFavorites',[]));favorites.has(msg.name)?favorites.delete(msg.name):favorites.add(msg.name);await context.globalState.update('reze.themeFavorites',[...favorites]);send();return;}
  if(msg.type==='system'){await vscode.workspace.getConfiguration('workbench').update('preferredDarkColorTheme','REZE · Midnight Bloom',vscode.ConfigurationTarget.Global);await vscode.workspace.getConfiguration('workbench').update('preferredLightColorTheme','REZE · Porcelain',vscode.ConfigurationTarget.Global);await vscode.workspace.getConfiguration('window').update('autoDetectColorScheme',true,vscode.ConfigurationTarget.Global);baselineAuto=true;baseline=vscode.workspace.getConfiguration('workbench').get('colorTheme');send();return;}
  if(msg.type==='reset'){await apply('Dark Modern');baseline='Dark Modern';baselineAuto=false;send();return;}
  if(msg.type==='cancel'){await apply(baseline,baselineAuto);return;}
  if(!catalog.some(t=>t.name===msg.name))throw Error('Unknown theme');
  if(msg.type==='preview'||msg.type==='apply'){await apply(msg.name);if(msg.type==='apply'){baseline=msg.name;baselineAuto=false;}send();}
 }).catch(e=>vscode.window.showErrorMessage('Theme change failed: '+e.message));});
 panel.onDidDispose(()=>{closed=true;panel=undefined;queue=queue.then(()=>apply(baseline,baselineAuto)).catch(e=>console.warn(e));});
};
