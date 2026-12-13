const vscode=require('vscode'), path=require('node:path'), fs=require('node:fs');
let panel; const documents=new Map(); const inflight=new Set();
function activate(context){
 const openThemes=()=>require('./themes.cjs').open(context);
 context.subscriptions.push(vscode.commands.registerCommand('forge.chooseTheme',openThemes));
 const api=async(route,method='GET',body,signal)=>{const base=vscode.workspace.getConfiguration('forge').get('serverUrl');if(!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base))throw Error('REZE backend must be a loopback HTTP URL');const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal});const data=await r.json();if(!r.ok)throw Error(data.error||`HTTP ${r.status}`);return data;};
 const localPath=async name=>{const config=await api('/api/config');const root=path.resolve(config.workspace),full=path.resolve(root,name);if(!full.startsWith(root+path.sep))throw Error('Invalid workspace file');return vscode.Uri.file(full);};
 context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('forge-review',{provideTextDocumentContent:uri=>documents.get(uri.toString())||''}));
 const configure=async(id)=>{const config=await api('/api/config');id=id||(await vscode.window.showQuickPick(config.providers.map(p=>({label:p.name,id:p.id}))))?.id;if(!id)return;const provider=config.providers.find(p=>p.id===id);const actions=['API key'];if(!['demo','claude-code','codex','antigravity','opencode'].includes(id))actions.push('Base URL');actions.push('Default model');const action=await vscode.window.showQuickPick(actions,{placeHolder:`Configure ${provider.name}`});if(!action)return;let body;if(action==='Base URL'){const baseUrl=await vscode.window.showInputBox({prompt:`Base URL for ${provider.name}`,value:provider.baseUrl||'',ignoreFocusOut:true,validateInput:v=>/^https?:\/\//i.test(v)?'':'Enter an http(s) URL'});if(baseUrl===undefined)return;body={baseUrl};if(provider.configured){const apiKey=await vscode.window.showInputBox({prompt:`Re-enter API key — destination: ${baseUrl}`,password:true,ignoreFocusOut:true,validateInput:v=>v.trim()?'':'API key required when changing the base URL'});if(apiKey===undefined)return;body.apiKey=apiKey;}}else{const value=await vscode.window.showInputBox({prompt:action==='API key'?`API key — destination: ${provider.baseUrl||'provider CLI'} (stored on server)`:action,password:action==='API key',ignoreFocusOut:true,value:''});if(value===undefined)return;body={[{'API key':'apiKey','Default model':'model'}[action]]:value};}await api('/api/config/providers/'+encodeURIComponent(id),'PUT',body);vscode.window.showInformationMessage('REZE provider configuration saved.');};
 context.subscriptions.push(vscode.commands.registerCommand('forge.configureProvider',()=>configure().catch(e=>vscode.window.showErrorMessage(e.message))));

 const getHtml=()=>fs.readFileSync(path.join(context.extensionPath,'webview.html'),'utf8');
 const attachWebview=(webview)=>{
  webview.options={enableScripts:true};
  webview.html=getHtml();
  const owned=new Set(); const abortOwned=()=>{for(const c of owned)c.abort();}; inflight.add(abortOwned);
  webview.onDidReceiveMessage(async msg=>{try{let result;if(msg.type==='themes'){await openThemes();}else if(msg.type==='cancel'){abortOwned();result={cancelled:true};}else if(msg.type==='ask'){result=await vscode.window.showInputBox({prompt:msg.prompt||'Enter a value',value:msg.value||'',ignoreFocusOut:true});}else if(msg.type==='confirm'){result=(await vscode.window.showWarningMessage(msg.prompt||'Are you sure?',{modal:true},msg.label||'Delete'))===(msg.label||'Delete');}else if(msg.type==='api'){if(!/^\/api\/(config|usage|sessions|skills|chat|files|file|graph)(\/|\?|$)/.test(msg.route))throw Error('Invalid API route');if(msg.body?.decision==='accepted'){const parts=msg.route.split('/');const current=await api('/api/sessions/'+parts[3]);const proposal=current.proposals.find(p=>p.id===parts[5]);if(proposal){const uri=await localPath(proposal.path);if(vscode.workspace.textDocuments.some(d=>d.uri.toString()===uri.toString()&&d.isDirty))throw Error('Save or revert the unsaved editor buffer before accepting this proposal.');}}const controller=new AbortController();owned.add(controller);try{result=await api(msg.route,msg.method,msg.body,controller.signal);}finally{owned.delete(controller);}}else if(msg.type==='configure'){await configure(msg.provider);result=await api('/api/config');}else if(msg.type==='open'){await vscode.window.showTextDocument(await localPath(msg.path),{viewColumn:vscode.ViewColumn.One});}else if(msg.type==='diff'){const session=await api('/api/sessions/'+encodeURIComponent(msg.sessionId));const proposal=session.proposals.find(p=>p.id===msg.proposalId);if(!proposal)throw Error('Proposal missing');const left=vscode.Uri.parse('forge-review:/'+proposal.id+'/before/'+proposal.path),right=vscode.Uri.parse('forge-review:/'+proposal.id+'/after/'+proposal.path);documents.set(left.toString(),proposal.before);documents.set(right.toString(),proposal.after);await vscode.commands.executeCommand('vscode.diff',left,right,proposal.path+' \u2014 REZE proposal',{viewColumn:vscode.ViewColumn.One});}else if(msg.type==='terminal'){vscode.window.createTerminal('REZE workspace').show();}else throw Error('Unknown action');webview.postMessage({id:msg.id,result});}catch(e){webview.postMessage({id:msg.id,error:e.message});}});
 };

 const chatViewProvider={resolveWebviewView(webviewView){attachWebview(webviewView.webview);webviewView.onDidDispose?.(()=>{for(const abort of inflight)abort();});}};
 context.subscriptions.push(vscode.window.registerWebviewViewProvider('forge.chatView',chatViewProvider,{webviewOptions:{retainContextWhenHidden:true}}));

 const openBeside=()=>{if(panel){panel.reveal(vscode.ViewColumn.Beside);return;}panel=vscode.window.createWebviewPanel('forge.assistant','REZE Assistant',vscode.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true});attachWebview(panel.webview);panel.onDidDispose(()=>{for(const abort of inflight)abort();panel=undefined;});};
 const focusChat=()=>{vscode.commands.executeCommand('forge.chatView.focus');};

 context.subscriptions.push(vscode.commands.registerCommand('forge.openAssistant',openBeside));
 context.subscriptions.push(vscode.commands.registerCommand('forge.focusChat',focusChat));

 // Distinct first-run feel: a REZE welcome tab, reopenable from the palette.
 let welcome;
 const openWelcome=()=>{
  if(welcome){welcome.reveal();return;}
  welcome=vscode.window.createWebviewPanel('reze.welcome','Welcome to REZE',vscode.ViewColumn.One,{enableScripts:true,retainContextWhenHidden:true});
  const cfg=vscode.workspace.getConfiguration('forge');
  welcome.webview.html=fs.readFileSync(path.join(context.extensionPath,'welcome.html'),'utf8');
  welcome.webview.postMessage({version:context.extension.packageJSON.version,startup:context.globalState.get('reze.welcome.startup',false)});
  welcome.webview.onDidReceiveMessage(msg=>{(async()=>{
   if(msg.type==='ready')welcome.webview.postMessage({version:context.extension.packageJSON.version,startup:context.globalState.get('reze.welcome.startup',false)});
   else if(msg.type==='chat')focusChat();
   else if(msg.type==='themes')openThemes();
   else if(msg.type==='provider')await configure();
   else if(msg.type==='file')await vscode.commands.executeCommand('workbench.action.files.newFile');
   else if(msg.type==='commands')await vscode.commands.executeCommand('workbench.action.showCommands');
   else if(msg.type==='startup')await context.globalState.update('reze.welcome.startup',!!msg.value);
  })().catch(e=>vscode.window.showErrorMessage(e.message));});
  welcome.onDidDispose(()=>{welcome=undefined;});
 };
 context.subscriptions.push(vscode.commands.registerCommand('forge.welcome',openWelcome));
 if(!context.globalState.get('forge.welcomeSeen.v1')){context.globalState.update('forge.welcomeSeen.v1',true);openWelcome();}
 else if(context.globalState.get('reze.welcome.startup',false))openWelcome();

 const status=vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right,100);
 status.text='$(sparkle) REZE Chat';
 status.command='forge.focusChat';
 status.tooltip='Toggle REZE Chat';
 status.show();
 context.subscriptions.push(status);
 if(!context.globalState.get('forge.firstReveal.v1')){awaitReveal();}
 async function awaitReveal(){try{await vscode.commands.executeCommand('forge.chatView.focus');await context.globalState.update('forge.firstReveal.v1',true);}catch(e){console.warn('REZE first reveal:',e.message);}}
}
exports.activate=activate;
