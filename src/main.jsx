import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, AlertCircle, Check, ChevronDown, CircleHelp, Clock3, FileCode2, FolderOpen, GitCompareArrows, LoaderCircle, Paperclip, Pencil, Plus, RefreshCw, RotateCcw, Send, Settings2, Sparkles, Trash2, X } from 'lucide-react';
import './style.css';

async function api(url, body, method = body === undefined ? 'GET' : 'POST', signal) {
  const response = await fetch(url, body === undefined ? { method, signal } : { method, signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

const modes = [
  { id: 'agent', label: 'Agent', hint: 'Draft changes for review' },
  { id: 'ask', label: 'Ask', hint: 'Answer without proposing edits' },
  { id: 'plan', label: 'Plan', hint: 'Return a step-by-step plan' },
  { id: 'auto', label: 'Auto', hint: 'Apply safe changes automatically' },
];

function App() {
  const inFlight = useRef(false);
  const chatAbort = useRef(null);
  const promptRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [file, setFile] = useState(null);
  const [draft, setDraft] = useState('');
  const [sessions, setSessions] = useState([]);
  const [session, setSession] = useState(null);
  const [provider, setProvider] = useState('demo');
  const [model, setModel] = useState('demo');
  const [mode, setMode] = useState('agent');
  const [effort, setEffort] = useState('');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [proposals, setProposals] = useState([]);
  const [tab, setTab] = useState('editor');
  const [config, setConfig] = useState({ providers: [] });
  const [usage, setUsage] = useState(null);
  const [graph, setGraph] = useState(null);
  const [drawer, setDrawer] = useState('');
  const [settingsProvider, setSettingsProvider] = useState('openai');
  const [settings, setSettings] = useState({ baseUrl: '', model: '', apiKey: '' });
  const [savingSettings, setSavingSettings] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [fileFilter, setFileFilter] = useState('');
  const [skillChoices, setSkillChoices] = useState([]);
  const [skills, setSkills] = useState([]);
  const [skillPending, setSkillPending] = useState([]);
  const [skillReview, setSkillReview] = useState(false);
  const [skillContent, setSkillContent] = useState(null);
  const [renameId, setRenameId] = useState('');
  const [renameText, setRenameText] = useState('');

  const currentProvider = config.providers.find((item) => item.id === provider);
  const configurableProvider = config.providers.find((item) => item.id === settingsProvider);
  const messages = session?.messages || [];
  const pendingCount = proposals.filter((proposal) => !proposal.status).length;
  const filteredFiles = useMemo(() => files.filter((item) => (typeof item === 'string' ? item : item.path).toLowerCase().includes(fileFilter.toLowerCase())), [files, fileFilter]);

  async function refresh() {
    const [fileData, sessionData] = await Promise.all([api('/api/files'), api('/api/sessions')]);
    setFiles(fileData.files || []);
    setSessions(sessionData.sessions || []);
  }

  async function refreshSkills(current = session, task = prompt) {
    const result = await api(`/api/skills?${new URLSearchParams({ sessionId: current?.id || '', task })}`);
    setSkills(result.skills || []);
    setSkillPending(result.pending || []);
    return result;
  }

  async function refreshConfig() {
    const next = await api('/api/config');
    setConfig(next);
    return next;
  }

  async function rebuildIndex() {
    await run(async () => {
      const next = await api('/api/graph/refresh', {}, 'POST');
      setGraph(next);
      setNotice('Workspace index rebuilt');
    });
  }

  useEffect(() => {
    Promise.all([refresh(), refreshConfig(), api('/api/usage').then(setUsage), api('/api/graph').then(setGraph), refreshSkills(null, '')])
      .catch((exception) => setError(exception.message));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      refreshSkills(session, prompt).catch((exception) => setError(exception.message));
    }, 350);
    return () => clearTimeout(timer);
  }, [session?.id, session?.revision, prompt]);

  useEffect(() => {
    const selected = config.providers.find((item) => item.id === provider);
    if (selected && !selected.models?.includes(model) && selected.models?.length) setModel(selected.models[0]);
  }, [provider, config]);

  async function run(action) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (exception) { setError(exception.message || 'Something went wrong. Try again.'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function loadSession(next) {
    setSession(next);
    setProposals(next.proposals || []);
    setMode(next.mode || 'agent');
    setEffort(next.effort || '');
    setAttachments([]);
  }

  async function ensureSession() {
    if (session) return session;
    const next = await api('/api/sessions', { title: 'New conversation' });
    loadSession(next);
    await refresh();
    return next;
  }

  async function openFile(path) {
    if (file && draft !== file.content && !window.confirm('Discard unsaved editor changes?')) return;
    await run(async () => {
      const next = await api(`/api/file?path=${encodeURIComponent(path)}`);
      setFile(next);
      setDraft(next.content);
      setTab('editor');
    });
  }

  async function save() {
    if (!file) return;
    await run(async () => {
      const current = await ensureSession();
      const result = await api('/api/file', { path: file.path, content: draft, baseHash: file.hash, sessionId: current.id }, 'PUT');
      setFile(result);
      loadSession(result.session);
      setNotice('File saved');
      await refresh();
    });
  }

  async function newSession() {
    await run(async () => {
      loadSession(await api('/api/sessions', { title: 'New conversation' }));
      setPrompt('');
      setAttachments([]);
      await refresh();
      promptRef.current?.focus();
    });
  }

  async function selectSession(id) {
    await run(async () => loadSession(await api(`/api/sessions/${encodeURIComponent(id)}`, undefined, 'GET')));
  }

  async function changeMode(nextMode) {
    if (busy) return;
    setMode(nextMode);
    if (!session) return;
    await run(async () => loadSession(await api(`/api/sessions/${session.id}/mode`, { mode: nextMode }, 'PUT')));
  }

  async function sendChat(current, text = prompt) {
    const controller = new AbortController();
    chatAbort.current = controller;
    try {
      const result = await api('/api/chat', {
        sessionId: current.id,
        revision: current.revision,
        message: text,
        provider,
        model,
        mode,
        effort: effort || undefined,
        attachments,
      }, 'POST', controller.signal);
      loadSession(result.session);
      setPrompt('');
      setAttachments([]);
      if (result.proposals?.length) setTab('changes');
      await Promise.all([refresh(), api('/api/usage').then(setUsage)]);
    } catch (exception) {
      if (exception.name === 'AbortError') setNotice('Request cancelled. Your message remains in the conversation.');
      else throw exception;
    } finally { chatAbort.current = null; }
  }

  async function send(event) {
    event?.preventDefault();
    if (!prompt.trim() || busy) return;
    if (currentProvider?.available === false) {
      setError(`${currentProvider.name} is unavailable. ${currentProvider.reason || 'Configure it before sending.'}`);
      return;
    }
    await run(async () => {
      const current = await ensureSession();
      const skillResult = await refreshSkills(current, prompt);
      if (skillResult.pending?.length) { setSkillReview(true); setDrawer('skills'); return; }
      await sendChat(current);
    });
  }

  async function reviewSkills(skip = false) {
    const continueSend = skillReview;
    await run(async () => {
      const current = await ensureSession();
      const decisions = skills.filter((skill) => skill.status !== 'approved' && (skillPending.includes(skill.id) || (!skip && skillChoices.includes(skill.id))))
        .map((skill) => ({ id: skill.id, hash: skill.hash, decision: !skip && skillChoices.includes(skill.id) ? 'approved' : 'dismissed' }));
      const updated = await api(`/api/sessions/${current.id}/skills`, { revision: current.revision, task: prompt, decisions }, 'PATCH');
      loadSession(updated);
      setSkillChoices([]);
      await refreshSkills(updated, prompt);
      setSkillReview(false);
      setDrawer('');
      if (continueSend) await sendChat(updated);
      else setNotice('Skill choices updated for this conversation');
    });
  }

  async function revokeSkill(skill) {
    await run(async () => {
      const current = await ensureSession();
      loadSession(await api(`/api/sessions/${current.id}/skills`, { revision: current.revision, task: prompt, decisions: [{ id: skill.id, hash: skill.hash, decision: 'revoked' }] }, 'PATCH'));
    });
  }

  async function decideProposal(proposal, decision) {
    if (decision === 'accepted' && file?.path === proposal.path && draft !== file.content && !window.confirm('Discard unsaved editor changes?')) return;
    await run(async () => {
      const updated = await api(`/api/sessions/${session.id}/proposals/${proposal.id}`, { decision });
      loadSession(updated);
      await refresh();
      if (file?.path === proposal.path) {
        const latest = await api(`/api/file?path=${encodeURIComponent(proposal.path)}`);
        setFile(latest);
        setDraft(latest.content);
      }
    });
  }

  async function restore(checkpoint) {
    if (file?.path === checkpoint.path && draft !== file.content && !window.confirm('Discard unsaved editor changes?')) return;
    await run(async () => {
      const updated = await api(`/api/sessions/${session.id}/checkpoints/${checkpoint.id}/restore`, {}, 'POST');
      loadSession(updated);
      await refresh();
      if (file?.path === checkpoint.path) {
        const latest = await api(`/api/file?path=${encodeURIComponent(checkpoint.path)}`);
        setFile(latest.hash === null ? null : latest);
        setDraft(latest.content || '');
      }
      setNotice(`Restored ${checkpoint.path}`);
    });
  }

  async function saveProviderSettings(event) {
    event.preventDefault();
    await run(async () => {
      setSavingSettings(true);
      try {
        const result = await api(`/api/config/providers/${settingsProvider}`, { ...settings, apiKey: settings.apiKey || undefined }, 'PUT');
        setConfig(result);
        setProvider(settingsProvider);
        const selected = result.providers.find((item) => item.id === settingsProvider);
        if (selected?.models?.[0]) setModel(selected.models[0]);
        setSettings((old) => ({ ...old, apiKey: '' }));
        setNotice('Provider settings saved on this device');
        setDrawer('');
      } finally { setSavingSettings(false); }
    });
  }

  function openSettings(id = provider) {
    const item = config.providers.find((entry) => entry.id === id);
    if (!item) return;
    setSettingsProvider(id);
    setSettings({ baseUrl: item.baseUrl || '', model: item.models?.[0] || '', apiKey: '' });
    setDrawer('settings');
  }

  async function renameSession(event) {
    event.preventDefault();
    if (!session || !renameText.trim()) return;
    await run(async () => {
      const updated = await api(`/api/sessions/${session.id}`, { title: renameText.trim() }, 'PATCH');
      loadSession(updated);
      setRenameId('');
      await refresh();
    });
  }

  async function deleteSession(item) {
    if (!window.confirm(`Delete “${item.title || 'Conversation'}” and its history?`)) return;
    await run(async () => {
      const result = await api(`/api/sessions/${item.id}`, undefined, 'DELETE');
      setSessions(result.sessions || []);
      if (session?.id === item.id) { setSession(null); setProposals([]); setAttachments([]); }
    });
  }

  function toggleAttachment(path) {
    setAttachments((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path].slice(0, 12));
  }

  const providerOptions = config.providers.map((item) => <option key={item.id} value={item.id}>{item.name}{item.available ? '' : ' · unavailable'}</option>);
  const lineCount = draft.split('\n').length;

  return <div className="app">
    <header>
      <div className="brand"><b className="logo">⌘</b><strong>REZE</strong><span>LOCAL CODING STUDIO</span></div>
      <div className="top-right"><span className="dot" />Workspace connected{graph && <button className="index-chip" title={`${graph.files} files · ${graph.links} links · ${graph.parsedImports} imports parsed. Rebuild the local index.`} disabled={busy || graph.building} onClick={rebuildIndex}><Activity size={12} />{graph.files} indexed<RefreshCw size={11} /></button>}<span className="local">LOCAL</span></div>
    </header>
    <div className="layout">
      <aside className="sidebar">
        <div className="sidebar-heading">EXPLORER <button aria-label="Refresh workspace files" onClick={() => refresh().catch((exception) => setError(exception.message))}><RefreshCw size={14} /></button></div>
        <div className="project"><ChevronDown size={13} /> WORKSPACE</div>
        <div className="files">{files.map((item) => { const path = typeof item === 'string' ? item : item.path; return <button className={`file ${file?.path === path ? 'selected' : ''}`} key={path} title={path} onClick={() => openFile(path)}><FileCode2 size={14} />{path}</button>; })}{!files.length && <p className="muted pad">No workspace files yet. Ask the assistant to create one.</p>}</div>
        <div className="sidebar-heading conversations-heading">CONVERSATIONS <button aria-label="New conversation" disabled={busy} onClick={newSession}><Plus size={16} /></button></div>
        <div className="history">{sessions.map((item) => <div className={`history-item ${session?.id === item.id ? 'active' : ''}`} key={item.id}>
          {renameId === item.id ? <form className="rename-form" onSubmit={renameSession}><input autoFocus aria-label="Conversation title" value={renameText} maxLength={100} onChange={(event) => setRenameText(event.target.value)} onKeyDown={(event) => event.key === 'Escape' && setRenameId('')} /><button aria-label="Save title"><Check size={13} /></button></form> : <button className="history-select" title={item.title} disabled={busy} onClick={() => selectSession(item.id)}><Clock3 size={13} /><span>{item.title || 'Conversation'}</span></button>}
          <div className="history-actions"><button title="Rename conversation" aria-label={`Rename ${item.title || 'conversation'}`} disabled={busy} onClick={() => { setRenameId(item.id); setRenameText(item.title || 'Conversation'); }}><Pencil size={12} /></button><button title="Delete conversation" aria-label={`Delete ${item.title || 'conversation'}`} disabled={busy || item.id === 'editor'} onClick={() => deleteSession(item)}><Trash2 size={12} /></button></div>
        </div>)}{!sessions.length && <p className="muted pad">Your conversations will appear here.</p>}</div>
        <div className="sidebar-footer"><span className="avatar">R</span><div>Local workspace<small>Your code stays in your control</small></div></div>
      </aside>

      <main>
        <div className="tabs"><button className={tab === 'editor' ? 'current' : ''} onClick={() => setTab('editor')}><FileCode2 size={14} />{file?.path || 'Welcome'}{file && draft !== file.content ? ' •' : ''}</button><button className={tab === 'changes' ? 'current' : ''} onClick={() => setTab('changes')}><GitCompareArrows size={14} />Changes <span className="count">{pendingCount}</span></button>{tab === 'editor' && file && <button className="save" disabled={busy || draft === file.content} onClick={save}>Save file</button>}</div>
        {error && <div className="alert" role="alert"><AlertCircle size={15} />{error}<button aria-label="Dismiss error" onClick={() => setError('')}><X size={15} /></button></div>}
        {notice && <div className="notice" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={14} /></button></div>}
        {tab === 'editor' ? file ? <><div className="breadcrumb"><FolderOpen size={13} />workspace / {file.path}</div><div className="editor"><div className="numbers">{draft.split('\n').map((_, index) => <div key={index}>{index + 1}</div>)}</div><textarea aria-label={`Edit ${file.path}`} disabled={busy} spellCheck="false" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === 's') { event.preventDefault(); save(); } }} /></div></> : <div className="welcome"><div className="welcome-logo"><Sparkles size={32} /></div><h1>A little less friction.<br />A lot more building.</h1><p>Explore your files, talk through an idea, and review<br />every change before it becomes your code.</p><div className="steps"><div><b>01</b><span>Open a file<small>Explore your local workspace</small></span></div><div><b>02</b><span>Describe a change<small>Let the assistant draft the code</small></span></div><div><b>03</b><span>Make it yours<small>Review and accept each proposal</small></span></div></div></div>
          : <div className="changes"><div className="section-title"><div><h2>Review proposals</h2><p className="muted">Changes stay in draft until you accept them.</p></div><span className="count">{pendingCount} pending</span></div>{!proposals.length && <div className="empty"><GitCompareArrows size={22} /><strong>No changes to review yet</strong><span>Ask the assistant to update a file and review its proposal here.</span></div>}{proposals.map((proposal) => <article className="proposal" key={proposal.id}><div className="proposal-head"><strong><FileCode2 size={14} />{proposal.path}</strong>{proposal.status ? <span className={`status ${proposal.status}`}>{proposal.status === 'accepted' ? 'Applied' : 'Rejected'}</span> : <div><button disabled={busy} aria-label={`Reject change to ${proposal.path}`} onClick={() => decideProposal(proposal, 'rejected')}>Reject</button><button className="primary" disabled={busy} aria-label={`Accept change to ${proposal.path}`} onClick={() => decideProposal(proposal, 'accepted')}>Accept change</button></div>}</div><div className="diff"><div><label>BEFORE</label><pre>{proposal.before || '(new file)'}</pre></div><div><label>AFTER</label><pre>{proposal.after}</pre></div></div></article>)}<h2 className="checkpoint-title">Checkpoints</h2>{(session?.checkpoints || []).slice().reverse().map((checkpoint) => <article className="proposal checkpoint" key={checkpoint.id}><div className="proposal-head"><strong><RotateCcw size={13} />{checkpoint.path}</strong><button disabled={busy || !!checkpoint.restoredAt} onClick={() => restore(checkpoint)}>{checkpoint.restoredAt ? 'Restored' : 'Restore before'}</button></div><small>{new Date(checkpoint.createdAt).toLocaleString()}</small></article>)}</div>}
        <footer><span><span className="dot" /> Local filesystem</span><span>{file ? `${lineCount} lines · UTF-8` : graph ? `${graph.files ?? 0} ${graph.files === 1 ? 'file' : 'files'} indexed` : 'Ready to build'}</span></footer>
      </main>

      <section className="chat">
        <div className="chat-heading"><div><Sparkles size={16} />Assistant</div><div className="chat-heading-actions"><button aria-label="Provider settings" title="Configure provider" onClick={() => openSettings()}><Settings2 size={16} /></button><button aria-label="New chat" title="New conversation" disabled={busy} onClick={newSession}><Plus size={18} /></button></div></div>
        <div className="model-row"><label className="select-wrap"><span>Agent</span><select aria-label="Provider" value={provider} onChange={(event) => { const selected = config.providers.find((item) => item.id === event.target.value); setProvider(event.target.value); if (selected?.models?.[0]) setModel(selected.models[0]); }}>{providerOptions}</select></label><label className="select-wrap model-select"><span>Model</span><select aria-label="Model" value={model} onChange={(event) => setModel(event.target.value)}>{(currentProvider?.models || []).map((name) => <option key={name} value={name}>{currentProvider?.modelLabels?.[name] || name}</option>)}{!currentProvider?.models?.length && <option value={model}>{model}</option>}</select></label><button className="configure-link" aria-label="Configure selected provider" title="Configure selected provider" onClick={() => openSettings(provider)}><Settings2 size={14} /></button></div>
        {currentProvider && <div className={`connection-state ${currentProvider.available ? 'connected' : 'disconnected'}`}><span className="dot" /><span>{currentProvider.available ? currentProvider.reason || 'Ready' : currentProvider.reason || 'Not configured'}</span>{!currentProvider.available && <button onClick={() => openSettings(provider)}>Configure</button>}</div>}
        {provider === 'demo' && <div className="demo">DEMO MODE <span>Deterministic sample response. No API call is made.</span></div>}
        <div className="quick-actions"><button className={drawer === 'context' ? 'active' : ''} onClick={() => setDrawer(drawer === 'context' ? '' : 'context')}><Paperclip size={13} />Context{attachments.length > 0 && <span className="count">{attachments.length}</span>}</button><button className={drawer === 'usage' ? 'active' : ''} onClick={() => setDrawer(drawer === 'usage' ? '' : 'usage')}><Activity size={13} />Usage</button><button className={drawer === 'skills' ? 'active' : ''} onClick={() => setDrawer(drawer === 'skills' ? '' : 'skills')}><Sparkles size={13} />Skills{skillPending.length > 0 && <span className="count">{skillPending.length}</span>}</button></div>
        {drawer === 'context' && <section className="drawer context-drawer"><div className="drawer-title"><strong>Context &amp; attachments</strong><button aria-label="Close context" onClick={() => setDrawer('')}><X size={14} /></button></div><p className="muted">Choose workspace files to include, or mention a file with <code>@path</code>.</p><input className="filter" aria-label="Filter workspace files" placeholder="Filter files…" value={fileFilter} onChange={(event) => setFileFilter(event.target.value)} /><div className="attach-list">{filteredFiles.slice(0, 100).map((item) => { const path = typeof item === 'string' ? item : item.path; return <label key={path}><input type="checkbox" checked={attachments.includes(path)} onChange={() => toggleAttachment(path)} />{path}</label>; })}{!filteredFiles.length && <p className="muted">No matching files.</p>}</div><small>Up to 12 files per request.</small></section>}
        {drawer === 'usage' && <section className="drawer usage-drawer"><div className="drawer-title"><strong>Usage &amp; limits</strong><button aria-label="Refresh usage" onClick={() => api('/api/usage').then(setUsage).catch((exception) => setError(exception.message))}><RefreshCw size={13} /></button></div>{usage ? Object.entries(usage).map(([id, item]) => <div className="usage-row" key={id}><strong>{config.providers.find((entry) => entry.id === id)?.name || id}</strong>{item.windows?.length ? item.windows.map((window) => <div className="usage-window" key={window.id || window.label}><span>{window.label || window.id} · {Math.round(window.usedPercent || 0)}%</span><div className="meter"><i className={(window.usedPercent || 0) >= 90 ? 'warn' : ''} style={{ width: `${Math.min(100, Math.max(0, window.usedPercent || 0))}%` }} /></div>{window.resetsAt && <small>Resets {new Date(window.resetsAt).toLocaleString()}</small>}</div>) : <small>{item.note || item.unavailable?.reason || 'No usage limits reported.'}</small>}</div>) : <p className="muted"><LoaderCircle size={14} /> Loading usage…</p>}</section>}
        {drawer === 'skills' && <section className="drawer skills-drawer"><div className="drawer-title"><strong>Project skills</strong><button aria-label="Close skills" onClick={() => setDrawer('')}><X size={14} /></button></div><p className="muted">Only skills you approve are added to the assistant context.</p>{skillReview && <p className="skill-notice" role="status">Review suggestions before sending your message.</p>}{skills.map((skill) => <div className="skill-row" key={skill.id}><label><input type="checkbox" checked={skill.status === 'approved' || skillChoices.includes(skill.id)} disabled={busy || skill.status === 'approved'} onChange={(event) => setSkillChoices(event.target.checked ? [...skillChoices, skill.id] : skillChoices.filter((id) => id !== skill.id))} /><span><strong>{skill.name}</strong><small>{skill.status === 'approved' ? 'Active · approved' : skill.status === 'dismissed' ? 'Skipped' : skill.score > 0 ? 'Suggested' : 'Available'}</small></span></label><p>{skill.description}</p><div className="skill-actions"><button onClick={() => run(async () => setSkillContent(await api(`/api/skills/${encodeURIComponent(skill.id)}`, undefined, 'GET')))}>Read content</button>{skill.status === 'approved' && <button onClick={() => revokeSkill(skill)}>Revoke</button>}</div></div>)}{!skills.length && <p className="muted">No deliberate skill documents found. Add a SKILL.md or configure IDE_SKILL_VAULT.</p>}{skills.length > 0 && <div className="skill-actions"><button disabled={busy} onClick={() => reviewSkills(false)}>{skillReview ? 'Approve selected & send' : 'Apply selected'}</button>{(skillPending.length > 0 || skillReview) && <button disabled={busy} onClick={() => reviewSkills(true)}>Skip suggestions</button>}</div>}{skillContent && <div className="skill-content"><strong>{skillContent.name}</strong><small>{skillContent.source}</small><pre>{skillContent.content}</pre><button onClick={() => setSkillContent(null)}>Close content</button></div>}</section>}
        {drawer === 'settings' && <form className="drawer settings-drawer" onSubmit={saveProviderSettings}><div className="drawer-title"><strong>Configure provider</strong><button type="button" aria-label="Close provider settings" onClick={() => setDrawer('')}><X size={14} /></button></div><label>Provider<select value={settingsProvider} onChange={(event) => { const nextId = event.target.value; const next = config.providers.find((item) => item.id === nextId); setSettingsProvider(nextId); setSettings({ baseUrl: next?.baseUrl || '', model: next?.models?.[0] || '', apiKey: '' }); }}>{providerOptions}</select></label>{!['demo', 'claude-code', 'codex', 'antigravity', 'opencode'].includes(settingsProvider) && <><label>{settingsProvider === 'ollama' ? 'Ollama API base URL' : 'API base URL'}<input value={settings.baseUrl} onChange={(event) => setSettings({ ...settings, baseUrl: event.target.value })} placeholder={settingsProvider === 'ollama' ? 'http://localhost:11434/v1' : 'https://api.example.com/v1'} /></label><label>Model<input value={settings.model} onChange={(event) => setSettings({ ...settings, model: event.target.value })} placeholder="model-id" /></label>{settingsProvider !== 'ollama' && <><label>API key<input type="password" autoComplete="new-password" value={settings.apiKey} onChange={(event) => setSettings({ ...settings, apiKey: event.target.value })} placeholder={configurableProvider?.configured ? 'Saved on this device · leave blank to keep' : 'Enter API key'} /></label><small>Keys stay in the local server configuration and are never sent to the browser after saving.</small></>}</>}{['claude-code', 'codex', 'antigravity', 'opencode'].includes(settingsProvider) && <><p className="muted">{configurableProvider?.reason || 'This provider uses a local CLI. Sign in from your terminal, then refresh provider status.'}</p><button type="button" disabled={busy} onClick={() => run(async () => { const next = await refreshConfig(); const selected = next.providers.find((item) => item.id === settingsProvider); if (selected?.models?.[0]) setModel(selected.models[0]); setNotice('Provider status refreshed'); })}>Refresh provider status</button></>}{settingsProvider === 'demo' && <p className="muted">Demo returns a deterministic example without connecting to an AI provider.</p>}<div className="drawer-actions"><button type="button" onClick={() => setDrawer('')}>Cancel</button>{!['claude-code', 'codex', 'antigravity', 'opencode', 'demo'].includes(settingsProvider) && <button className="primary" disabled={busy || savingSettings}>Save provider</button>}</div></form>}

        <div className="messages" aria-live="polite">{!messages.length && <div className="chat-empty"><Sparkles size={24} /><h3>What are we building?</h3><p>Describe a change or ask a question. Review each proposed edit before it reaches your files.</p><button onClick={() => { setPrompt('Create a simple hello world page'); promptRef.current?.focus(); }}>Create a hello world page <span>↗</span></button><button onClick={() => { setPrompt('Add a README for this project'); promptRef.current?.focus(); }}>Write a project README <span>↗</span></button></div>}{messages.map((message) => <div key={message.id} className={`message ${message.role} ${message.error || message.failed ? 'message-error' : ''}`}><div className="message-role">{message.role === 'user' ? 'YOU' : <><Sparkles size={12} /> REZE</>}<span>{[message.provider, message.model, message.mode].filter(Boolean).join(' · ')}</span></div><div className="message-text">{typeof message.content === 'string' ? message.content : JSON.stringify(message.content)}</div>{message.attachments?.length > 0 && <div className="message-attachments">{message.attachments.map((item) => <span key={item.path}><Paperclip size={11} />{item.path}</span>)}</div>}{message.proposalIds?.length > 0 && <button className="review-inline" onClick={() => setTab('changes')}>Review {message.proposalIds.length} proposed {message.proposalIds.length === 1 ? 'change' : 'changes'} <GitCompareArrows size={13} /></button>}</div>)}{busy && <div className="thinking"><LoaderCircle size={14} />Working on your request…</div>}</div>

        <form className="composer" onSubmit={send}>
          {attachments.length > 0 && <div className="attachment-chips">{attachments.map((path) => <button type="button" key={path} onClick={() => toggleAttachment(path)} title={`Remove ${path}`}><Paperclip size={11} />{path}<X size={12} /></button>)}</div>}
          <textarea ref={promptRef} aria-label="Message assistant" placeholder="Describe what you want to build… Use @path to reference a file." value={prompt} disabled={busy} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(event); } }} />
          <div className="mode-bar"><div className="mode-switch" role="group" aria-label="Chat mode">{modes.map((item) => <button type="button" key={item.id} className={mode === item.id ? 'selected' : ''} title={item.hint} aria-pressed={mode === item.id} disabled={busy} onClick={() => changeMode(item.id)}>{item.label}</button>)}</div><select aria-label="Reasoning effort" title="Reasoning effort" value={effort} onChange={(event) => setEffort(event.target.value)}>{['', ...(currentProvider?.modelEfforts?.[model] || [])].map((item) => <option key={item || 'default'} value={item}>{item ? `${item[0].toUpperCase()}${item.slice(1)}` : 'Default effort'}</option>)}</select></div>
          <div className="composer-bottom"><span>{busy ? 'Provider is responding…' : 'Enter to send · Shift + Enter for newline'}</span><div>{busy && <button type="button" className="cancel" onClick={() => chatAbort.current?.abort()}>Cancel</button>}<button className="primary send" disabled={busy || !prompt.trim() || currentProvider?.available === false} aria-label="Send message"><Send size={15} /></button></div></div>
        </form>
        <div className="chat-note"><CircleHelp size={12} />{mode === 'auto' ? 'Auto mode applies safe edits and records checkpoints.' : 'Proposals stay in review until you accept them.'}</div>
      </section>
    </div>
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
