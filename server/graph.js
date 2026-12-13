import fs from 'node:fs/promises';
import path from 'node:path';

// Forge's structural index. It is built locally and deterministically: no LLM call,
// no network, no shell. It answers two questions better than an alphabetical walk:
// "which files are relevant to this request?" and "how is this codebase shaped?".
//
// Edges parsed from source are tagged EXTRACTED. Relations inferred from shared
// symbols (or imported from Graphify, which tags its own guesses) are tagged
// INFERRED, so the model can tell what was read from what was guessed.

const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.go', '.rs', '.java', '.rb', '.cs', '.kt', '.scala', '.php', '.c', '.h', '.cpp', '.hpp']);
const RESOLVE_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json', '.py', '.go', '.rs', '.java', '.rb', '.cs', '.kt', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/mod.rs', '/__init__.py', '/index.py'];
const PARSE_LIMIT = 200 * 1024;
const MAX_FILES = 1200;

// Words that carry no retrieval signal on their own.
const STOPWORDS = new Set(('the and for with that this from have not are but you your can will would should could into out over under then than them they there here what when where which while about after before again also just only very more most some such same each other our their its it is was were be been being do does did done has had how many much need needs want wants please make made fix fixed add added update updated change changed file files code test tests using use used new old all any both few own too via per not no yes true false null undefined const let var function class return import export default async await try catch throw case switch break continue if else elif while loop then let').split(/\s+/));
const SYMBOL_STOP = new Set('main index init setup config utils util types type constants const helpers helper test tests spec app server client model view router route store state api lib src component components'.split(/\s+/));

const ext = name => path.posix.extname(name).toLowerCase();
const base = name => path.posix.basename(name, ext(name));

export function isCode(name) { return CODE_EXT.has(ext(name)); }

// Split identifiers into searchable terms, keeping camelCase and snake_case parts.
export function terms(input = '') {
  const text = String(input).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase();
  const out = new Set();
  for (const word of text.match(/[a-z0-9_]{3,}/g) || []) {
    if (STOPWORDS.has(word)) continue;
    out.add(word);
    for (const part of word.split(/[_-]+/)) if (part.length >= 3 && !STOPWORDS.has(part)) out.add(part);
    if (out.size >= 60) break;
  }
  return [...out].slice(0, 40);
}

// Extract import specifiers and top-level symbol names without a parser dependency.
export function parseSource(name, content) {
  const imports = new Set();
  const symbols = new Set();
  const kind = ext(name);
  const source = String(content || '');
  if (['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts'].includes(kind)) {
    for (const m of source.matchAll(/(?:import|export)[\s\S]{0,200}?from\s*['"]([^'"\n]+)['"]/g)) imports.add(m[1]);
    for (const m of source.matchAll(/(?:^|[\s;])import\s*['"]([^'"\n]+)['"]/g)) imports.add(m[1]);
    for (const m of source.matchAll(/require\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g)) imports.add(m[1]);
    for (const m of source.matchAll(/export\s*\{([^}]*)\}/g)) {
      for (const part of m[1].split(',')) {
        const clean = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (clean && /^[A-Za-z_$][\w$]*$/.test(clean)) symbols.add(clean);
      }
    }
    for (const m of source.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) symbols.add(m[1]);
  } else if (kind === '.py') {
    for (const m of source.matchAll(/^\s*from\s+([\w.]+)\s+import\s+/gm)) imports.add(m[1].replace(/^\.+/, '').replace(/\./g, '/'));
    for (const m of source.matchAll(/^\s*import\s+([\w.]+)/gm)) imports.add(m[1].replace(/\./g, '/'));
    for (const m of source.matchAll(/^\s*(?:async\s+)?(?:def|class)\s+(\w+)/gm)) symbols.add(m[1]);
  } else if (kind === '.go') {
    for (const m of source.matchAll(/^\s*"([^"]+)"\s*$/gm)) imports.add(m[1]);
    for (const m of source.matchAll(/^func\s+(?:\([^)]*\)\s*)?(\w+)/gm)) symbols.add(m[1]);
    for (const m of source.matchAll(/^type\s+(\w+)/gm)) symbols.add(m[1]);
  } else if (kind === '.rs') {
    for (const m of source.matchAll(/^\s*(?:pub\s+)?use\s+([\w:]+)/gm)) imports.add(m[1].replace(/::/g, '/'));
    for (const m of source.matchAll(/^\s*(?:pub\s+)?(?:fn|struct|enum|trait|mod)\s+(\w+)/gm)) symbols.add(m[1]);
  } else {
    for (const m of source.matchAll(/(?:import|require|include)[^\n]*?['"]([^'"\n]+)['"]/g)) imports.add(m[1]);
    for (const m of source.matchAll(/\b(?:class|interface|function|fn|func|struct)\s+([A-Za-z_$][\w$]*)/g)) symbols.add(m[1]);
  }
  return { imports: [...imports].slice(0, 80), symbols: [...symbols].slice(0, 120) };
}

// Resolve a relative specifier to a workspace path when the target is indexed.
export function resolveSpecifier(from, spec, known) {
  if (typeof spec !== 'string') return null;
  const clean = spec.split('?')[0].split('#')[0];
  if (!clean.startsWith('.')) return null;
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), clean));
  if (known.has(target)) return target;
  for (const suffix of RESOLVE_EXT) if (known.has(target + suffix)) return target + suffix;
  if (clean.endsWith('/')) for (const suffix of RESOLVE_EXT) if (target.endsWith(suffix) && known.has(target)) return target;
  return null;
}

// Build the in-memory graph from a map of path -> source text.
export function buildIndex(sources, { root = '', external = null } = {}) {
  const known = new Set(sources.keys());
  const files = new Map();
  const bySymbol = new Map();
  const dirs = new Map();
  for (const [name, content] of sources) {
    const parsed = parseSource(name, content);
    const dir = path.posix.dirname(name);
    const entry = { imports: [], importedBy: [], symbols: parsed.symbols, size: content.length, dir, externalImports: [], community: external?.communities?.get(name) || null };
    files.set(name, entry);
    dirs.set(dir, (dirs.get(dir) || 0) + 1);
    for (const symbol of parsed.symbols) {
      if (!bySymbol.has(symbol)) bySymbol.set(symbol, new Set());
      bySymbol.get(symbol).add(name);
    }
    entry.rawImports = parsed.imports;
  }
  let edges = 0;
  for (const [name, entry] of files) {
    for (const spec of entry.rawImports) {
      const target = resolveSpecifier(name, spec, known);
      if (!target || target === name || entry.imports.includes(target)) continue;
      entry.imports.push(target);
      files.get(target).importedBy.push(name);
      edges++;
    }
    delete entry.rawImports;
  }
  if (external) {
    for (const [from, to, tag] of external.edges) {
      if (!files.has(from) || !files.has(to) || from === to) continue;
      if (!files.get(from).externalImports.some(e => e.to === to)) files.get(from).externalImports.push({ to, tag });
    }
  }
  return { root, builtAt: new Date().toISOString(), files, bySymbol, dirs, edges, external: external ? { nodes: external.nodes, edges: external.edges.length, source: external.source, communities: external.communities || new Map() } : null };
}

function signature(list, stats, extra = '') {
  let newest = 0, total = 0;
  for (const s of stats) { newest = Math.max(newest, s.mtimeMs || 0); total += s.size || 0; }
  return `${list.length}:${Math.round(newest)}:${total}:${extra}`;
}

// Load Graphify output when it is present. Any shape problem is ignored: the
// native index keeps working and status says the import was unreadable.
async function loadExternal(root, knownPaths) {
  const candidates = ['graphify-out/graph.json', 'graphify-out/graph/graph.json'];
  let raw = null, source = null;
  for (const rel of candidates) {
    try { raw = JSON.parse(await fs.readFile(path.join(root, rel), 'utf8')); source = rel; break; } catch (e) { if (e.code !== 'ENOENT') return { error: `${rel}: ${e.message}` }; }
  }
  if (!raw) return null;
  try {
    const graph = raw.graph || raw;
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    const links = Array.isArray(graph.links) ? graph.links : Array.isArray(graph.edges) ? graph.edges : [];
    const byId = new Map();
    const communities = new Map();
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const id = String(node.id ?? node.key ?? node.name ?? '');
      if (!id) continue;
      const candidate = [node.path, node.file, node.source_file, node.source, node.filename].find(v => typeof v === 'string');
      const resolved = candidate ? knownPaths(candidate) : null;
      if (resolved) {
        byId.set(id, resolved);
        const community = node.community ?? node.group ?? node.cluster ?? node.community_id;
        if (community !== undefined && community !== null) communities.set(resolved, String(community));
      }
    }
    const edges = [];
    let ambiguous = 0;
    for (const link of links) {
      if (!link || typeof link !== 'object') continue;
      const from = byId.get(String(link.source ?? link.from ?? link.u ?? ''));
      const to = byId.get(String(link.target ?? link.to ?? link.v ?? ''));
      if (!from || !to || from === to) continue;
      const declared = String(link.type ?? link.kind ?? link.confidence ?? '').toUpperCase();
      const tag = declared.includes('EXTRACT') ? 'EXTRACTED' : declared.includes('AMBIG') ? 'AMBIGUOUS' : 'INFERRED';
      if (tag === 'AMBIGUOUS') { ambiguous++; continue; }
      edges.push([from, to, tag]);
    }
    return { nodes: byId.size, edges, communities, ambiguous, source, totalLinks: links.length };
  } catch (e) {
    return { error: `graphify-out/graph.json: ${e.message}` };
  }
}

// Longest-suffix resolution for Graphify node paths, which may be absolute.
function makePathResolver(known) {
  const bySuffix = new Map();
  for (const name of known) {
    const parts = name.split('/');
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join('/');
      if (!bySuffix.has(suffix)) bySuffix.set(suffix, new Set());
      bySuffix.get(suffix).add(name);
    }
  }
  return raw => {
    const clean = String(raw).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (known.has(clean)) return clean;
    const matches = bySuffix.get(clean);
    return matches && matches.size === 1 ? [...matches][0] : null;
  };
}

export function rankFiles(index, list, { query = '', seeds = [] } = {}) {
  if (!index || !index.files.size) return [...list];
  const score = new Map();
  const add = (name, n) => { if (index.files.has(name)) score.set(name, (score.get(name) || 0) + n); };
  const seedList = [...new Set(seeds)].filter(name => index.files.has(name));
  for (const seed of seedList) add(seed, 1000);
  const tokens = terms(query);
  for (const [name, entry] of index.files) {
    const lower = name.toLowerCase();
    let points = 0;
    for (const token of tokens) {
      if (lower.includes(token)) points += 26;
      if (entry.symbols.some(s => s.toLowerCase() === token)) points += 14;
      else if (entry.symbols.some(s => s.toLowerCase().includes(token))) points += 7;
    }
    if (points) add(name, points);
  }
  for (const seed of seedList) {
    const seeded = index.files.get(seed);
    if (!seeded) continue;
    for (const member of seeded.imports) add(member, 40);
    for (const member of seeded.importedBy) add(member, 30);
    for (const member of [...seeded.imports, ...seeded.importedBy]) {
      const entry = index.files.get(member);
      if (!entry) continue;
      for (const second of [...entry.imports, ...entry.importedBy]) if (second !== seed) add(second, 12);
    }
    if (seeded.community) for (const [name, entry] of index.files) if (entry.community === seeded.community) add(name, 20);
  }
  // Central files are better default context than whichever name sorts first.
  for (const [name, entry] of index.files) add(name, Math.min(10, Math.round(entry.importedBy.length * 1.5 + entry.imports.length * 0.5)));
  const indexed = list.filter(name => index.files.has(name));
  const rest = list.filter(name => !index.files.has(name));
  indexed.sort((a, b) => (score.get(b) || 0) - (score.get(a) || 0) || index.files.get(a).size - index.files.get(b).size || a.localeCompare(b));
  return [...indexed, ...rest];
}

function clamp(lines, budget) {
  const text = lines.join('\n');
  if (text.length <= budget) return text;
  const out = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > budget) break;
    out.push(line); size += line.length + 1;
  }
  return out.join('\n');
}

export function summarize(index, { query = '', seeds = [], budget = 8000 } = {}) {
  if (!index || !index.files.size) return '';
  const lines = [];
  const edgeCount = index.edges + (index.external?.edges || 0);
  lines.push(`Workspace code map (built by Forge locally; ${index.files.size} source files, ${edgeCount} links, ${index.dirs.size} directories).`);
  const hubs = [...index.files.entries()]
    .map(([name, entry]) => ({ name, incoming: entry.importedBy.length, outgoing: entry.imports.length }))
    .filter(h => h.incoming + h.outgoing > 0)
    .sort((a, b) => (b.incoming * 2 + b.outgoing) - (a.incoming * 2 + a.outgoing) || a.name.localeCompare(b.name))
    .slice(0, 8);
  if (hubs.length) lines.push('Most connected [EXTRACTED]: ' + hubs.map(h => `${h.name} (${h.incoming} in, ${h.outgoing} out)`).join(' · '));
  if (index.external?.communities?.size) {
    const groups = new Map();
    for (const [name, id] of index.external.communities) {
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(name);
    }
    const listed = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8);
    lines.push('Graphify communities [EXTRACTED from Graphify, its own inference rules apply]: ' + listed.map(([id, members]) => `${id} (${members.slice(0, 4).join(', ')}${members.length > 4 ? `, +${members.length - 4}` : ''})`).join(' · '));
  }
  const seedList = [...new Set(seeds)].filter(name => index.files.has(name)).slice(0, 4);
  for (const seed of seedList) {
    const entry = index.files.get(seed);
    if (entry.imports.length) lines.push(`${seed} imports [EXTRACTED]: ${entry.imports.slice(0, 10).join(', ')}`);
    if (entry.importedBy.length) lines.push(`${seed} is imported by [EXTRACTED]: ${entry.importedBy.slice(0, 10).join(', ')}`);
    if (entry.externalImports.length) lines.push(`${seed} linked to by Graphify [INFERRED]: ${entry.externalImports.slice(0, 6).map(e => e.to).join(', ')}`);
  }
  // Relations nobody parsed: files sharing distinctive symbols with the seeds.
  const inferred = [];
  const seen = new Set(seedList);
  for (const seed of seedList) {
    const entry = index.files.get(seed);
    const shared = new Map();
    for (const symbol of entry.symbols) {
      if (symbol.length < 4 || SYMBOL_STOP.has(symbol.toLowerCase())) continue;
      for (const other of index.bySymbol.get(symbol) || []) {
        if (other === seed || seen.has(other)) continue;
        if (!shared.has(other)) shared.set(other, []);
        shared.get(other).push(symbol);
      }
    }
    const best = [...shared.entries()].filter(([, symbols]) => symbols.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 2);
    for (const [other, symbols] of best) inferred.push(`${seed} ~ ${other} (shared ${symbols.slice(0, 3).join(', ')})`);
  }
  if (inferred.length) lines.push('Likely related [INFERRED: shared symbol names only, verify before relying on it]: ' + inferred.join(' · '));
  const tokens = terms(query);
  if (tokens.length) {
    const named = [...index.files.keys()].filter(name => tokens.some(t => name.toLowerCase().includes(t))).slice(0, 8);
    if (named.length) lines.push('Files whose path matches this request: ' + named.join(', '));
  }
  return clamp(lines, Math.max(200, budget));
}

export async function createGraphIndex({ root, dataDir, list, read }) {
  await fs.mkdir(dataDir, { recursive: true }).catch(() => {});
  const store = path.join(dataDir, 'graph.json');
  let index = null;
  let lastCheck = 0;
  let building = null;
  let failure = null;

  function signatureFor(files, stats, extra = '') { return signature(files, stats, extra); }

  async function scan() {
    const names = (await list()).filter(isCode).slice(0, MAX_FILES);
    const stats = [];
    for (const name of names) {
      try { const s = await fs.stat(path.join(root, name)); stats.push({ name, mtimeMs: s.mtimeMs, size: s.size }); } catch { }
    }
    // Include Graphify output in the signature so a regenerated graph is picked up too.
    let extra = '';
    for (const rel of ['graphify-out/graph.json', 'graphify-out/graph/graph.json']) {
      try { const s = await fs.stat(path.join(root, rel)); extra += `${rel}:${Math.round(s.mtimeMs)}:${s.size};`; } catch { }
    }
    return { names: stats.map(s => s.name), stats, extra };
  }

  async function rebuild() {
    if (building) return building;
    building = (async () => {
      const { names, stats, extra } = await scan();
      const sources = new Map();
      for (const item of stats) {
        if (item.size > PARSE_LIMIT) continue;
        try {
          const file = await read(item.name);
          if (file.hash !== null) sources.set(item.name, file.content);
        } catch { }
      }
      let external = null;
      try {
        if (sources.size) external = await loadExternal(root, makePathResolver(new Set(sources.keys())));
        if (external?.error) failure = external.error;
        else failure = null;
      } catch (e) { external = null; failure = e.message; }
      index = buildIndex(sources, { root, external: external && !external.error ? external : null });
      index.mtime = signatureFor(names, stats, extra);
      index.fileStats = stats;
      lastCheck = Date.now();
      try { await fs.writeFile(store, JSON.stringify({ root, builtAt: index.builtAt, mtime: index.mtime, external: index.external ? { nodes: index.external.nodes, edges: index.external.edges, source: index.external.source } : null, files: [...sources] })); } catch { }
      return index;
    })().finally(() => { building = null; });
    return building;
  }

  async function restore() {
    try {
      const saved = JSON.parse(await fs.readFile(store, 'utf8'));
      if (saved.root !== root || !Array.isArray(saved.files)) return false;
      const sources = new Map(saved.files.filter(([name, content]) => typeof name === 'string' && typeof content === 'string' && isCode(name)));
      if (!sources.size) return false;
      let external = null;
      try { external = await loadExternal(root, makePathResolver(new Set(sources.keys()))); } catch { }
      index = buildIndex(sources, { root, external: external && !external.error ? external : null });
      index.mtime = saved.mtime || '';
      index.builtAt = saved.builtAt || index.builtAt;
      index.restored = true;
      return true;
    } catch { return false; }
  }

  async function stale() {
    if (!index) return true;
    if (!index.mtime) return true;
    let now;
    try { now = await scan(); } catch { return false; }
    return signatureFor(now.names, now.stats, now.extra) !== index.mtime;
  }

  async function ensure() {
    if (!index) { await rebuild(); return index; }
    if (Date.now() - lastCheck < 4000) return index;
    lastCheck = Date.now();
    if (await stale()) await rebuild();
    return index;
  }

  const restored = await restore();
  // Restoring is fast; a build of a large repository must not delay startup.
  // After a restore, only a stale index is rebuilt; ensure() shares the in-flight promise.
  if (!restored) rebuild().catch(e => { failure = e.message; });
  else ensure().catch(e => { failure = e.message; });

  return {
    ensure,
    rebuild,
    rank: (names, options) => rankFiles(index, names, options),
    summary: options => summarize(index, options),
    get index() { return index; },
    status: () => ({
      enabled: true,
      ready: Boolean(index),
      building: Boolean(building),
      files: index?.files?.size || 0,
      links: (index?.edges || 0) + (index?.external?.edges || 0),
      parsedImports: index?.edges || 0,
      directories: index?.dirs?.size || 0,
      builtAt: index?.builtAt || null,
      restored: Boolean(index?.restored),
      graphify: index?.external ? { imported: true, nodes: index.external.nodes, links: index.external.edges, source: index.external.source, error: failure } : { imported: false, error: failure },
      hubs: index ? [...index.files.entries()].map(([name, entry]) => ({ path: name, importedBy: entry.importedBy.length, imports: entry.imports.length })).filter(h => h.importedBy + h.imports > 0).sort((a, b) => (b.importedBy * 2 + b.imports) - (a.importedBy * 2 + a.imports)).slice(0, 5) : []
    })
  };
}
