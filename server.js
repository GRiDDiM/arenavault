// ArenaVault - local MTG Arena collection browser & deck builder.
// No npm packages needed: just Node.js. Run start.bat (or `node server.js`).
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const IMG = path.join(DATA, 'img');
const PUB = path.join(ROOT, 'public');
const LOGDIR = process.env.MTGA_LOGDIR ||
  path.join(os.homedir(), 'AppData', 'LocalLow', 'Wizards Of The Coast', 'MTGA');
const PORT = Number(process.env.PORT || 8642);
const F = {
  cards: path.join(DATA, 'cards.json'),
  collection: path.join(DATA, 'collection.json'),
  arenaDecks: path.join(DATA, 'arena_decks.json'),
  myDecks: path.join(DATA, 'my_decks.json'),
  ids: path.join(DATA, 'known_ids.txt'),
  scanRaw: path.join(DATA, 'scan_raw.json'),
};
for (const d of [DATA, IMG]) fs.mkdirSync(d, { recursive: true });

// When started from ArenaVault.exe there is no console: log to a file instead,
// and quit automatically once the app window has been closed.
const HIDDEN = !!process.env.ARENAVAULT_HIDDEN;
if (HIDDEN) {
  const logFile = path.join(DATA, 'server.log');
  try { if (fs.statSync(logFile).size > 1e6) fs.unlinkSync(logFile); } catch {}
  const write = (...a) => fs.appendFileSync(logFile, new Date().toISOString() + ' ' + a.join(' ') + '\n');
  console.log = write; console.error = write;
  process.on('uncaughtException', e => { write('CRASH', e.stack || e); process.exit(1); });
}
let lastSeen = Date.now(), byeAt = 0;
setInterval(() => {
  if (!HIDDEN) return;
  const now = Date.now();
  if (byeAt && lastSeen <= byeAt && now - byeAt > 8000) { console.log('App window closed - exiting'); process.exit(0); }
  if (now - lastSeen > 5 * 60 * 1000 && status.cards !== 'running' && status.scan !== 'running') { console.log('No window for 5 min - exiting'); process.exit(0); }
}, 2000).unref();

const readJSON = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
const writeJSON = (f, o) => { fs.writeFileSync(f + '.tmp', JSON.stringify(o)); fs.renameSync(f + '.tmp', f); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const status = { cards: 'idle', cardsMsg: '', scan: 'idle', scanMsg: '' };
let cardIndex = null; // arena id -> {img, img2}

function loadCardIndex() {
  const cards = readJSON(F.cards, null);
  if (!cards) { cardIndex = null; return 0; }
  cardIndex = new Map();
  for (const c of cards.cards) cardIndex.set(c.id, c);
  return cards.cards.length;
}

// ---------- HTTPS helpers ----------
function get(url, asJson, redirects = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'ArenaVault/1.0 (personal collection tool)', 'Accept': asJson ? 'application/json' : '*/*' },
    }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).toString(), asJson, redirects - 1));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        try { resolve(asJson ? JSON.parse(body.toString('utf8')) : body); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}

// ---------- Card database (Scryfall, every card on Arena) ----------
const FORMATS = ['standard', 'alchemy', 'historic', 'timeless', 'pioneer', 'explorer', 'brawl', 'standardbrawl', 'pauper', 'gladiator'];
function compact(c) {
  const faces = c.card_faces || [];
  const iu = c.image_uris || (faces[0] && faces[0].image_uris) || {};
  const iu2 = !c.image_uris && faces[1] && faces[1].image_uris;
  const lg = FORMATS.filter(f => c.legalities && c.legalities[f] === 'legal');
  return {
    id: c.arena_id, n: c.name, s: (c.set || '').toUpperCase(), sn: c.set_name, cn: c.collector_number,
    r: (c.rarity || 'c')[0], cmc: c.cmc || 0,
    mc: c.mana_cost != null ? c.mana_cost : faces.map(f => f.mana_cost).filter(Boolean).join(' // '),
    t: c.type_line || faces.map(f => f.type_line).join(' // '),
    o: c.oracle_text != null ? c.oracle_text : faces.map(f => `${f.name}: ${f.oracle_text || ''}`).join('\n'),
    c: (c.colors || (faces[0] && faces[0].colors) || []).join(''),
    ci: (c.color_identity || []).join(''),
    p: c.power != null ? c.power : (faces[0] && faces[0].power), tg: c.toughness != null ? c.toughness : (faces[0] && faces[0].toughness),
    lg, img: iu.normal, img2: iu2 ? iu2.normal : undefined, rd: c.released_at,
  };
}
async function refreshCards() {
  if (status.cards === 'running') return;
  status.cards = 'running'; status.cardsMsg = 'Downloading card list from Scryfall...';
  try {
    const out = [];
    let url = 'https://api.scryfall.com/cards/search?q=game%3Aarena&unique=prints&order=set';
    let page = 0;
    while (url) {
      let res, tries = 0;
      for (;;) {
        try { res = await get(url, true); break; }
        catch (e) {
          tries++;
          if (tries > 8) throw e;
          const wait = /HTTP 429/.test(e.message) ? 5000 * tries : 2000 * tries;
          status.cardsMsg = `Scryfall asked us to slow down - waiting ${Math.round(wait / 1000)}s (got ${out.length} cards so far)...`;
          await sleep(wait);
        }
      }
      for (const c of res.data) if (c.arena_id) out.push(compact(c));
      page++;
      status.cardsMsg = `Downloading cards... ${out.length}${res.total_cards ? ' / ~' + res.total_cards : ''}`;
      url = res.has_more ? res.next_page : null;
      await sleep(600); // stay well under Scryfall's rate limit
    }
    writeJSON(F.cards, { updated: new Date().toISOString(), cards: out });
    fs.writeFileSync(F.ids, out.map(c => c.id).join('\n'));
    const n = loadCardIndex();
    status.cards = 'done'; status.cardsMsg = `Card database ready (${n} printings).`;
  } catch (e) {
    status.cards = 'error'; status.cardsMsg = 'Card download failed: ' + e.message;
  }
}

// ---------- Player.log parsing (decks, wallet) ----------
function deckList(arr) { return (arr || []).map(x => [x.cardId, x.quantity]); }
function parseLogs() {
  const store = readJSON(F.arenaDecks, { decks: {}, inventory: null, inventoryAt: null });
  const files = ['Player-prev.log', 'Player.log'].map(f => path.join(LOGDIR, f)).filter(f => fs.existsSync(f));
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
    const fileTime = fs.statSync(file).mtime.toISOString();
    for (const line of text.split('\n')) {
      if (line.startsWith('{ "InventoryInfo"') || line.startsWith('{"InventoryInfo"')) {
        let d; try { d = JSON.parse(line); } catch { continue; }
        if (d.InventoryInfo) { store.inventory = d.InventoryInfo; store.inventoryAt = fileTime; }
        for (const s of d.DeckSummaries || []) {
          const id = s.DeckIdInternal || s.DeckId;
          const fmt = (s.Attributes || []).find(a => a.name === 'Format');
          const dk = store.decks[id] || (store.decks[id] = { id, main: [], side: [], cmd: [] });
          dk.name = s.Name; dk.format = fmt ? fmt.value : dk.format || '';
          dk.precon = String(s.Name).startsWith('?=?') || !!s.IsNetDeck;
          dk.tile = s.DeckTileId;
        }
        for (const [id, deck] of Object.entries(d.DecksInternal || {})) {
          const dk = store.decks[id] || (store.decks[id] = { id, name: id, main: [], side: [], cmd: [] });
          if (deck.MainDeck) dk.main = deckList(deck.MainDeck);
          if (deck.Sideboard) dk.side = deckList(deck.Sideboard);
          if (deck.CommandZone) dk.cmd = deckList(deck.CommandZone);
        }
      } else if (line.includes('==> DeckUpsertDeckV')) {
        try {
          const o = JSON.parse(line.slice(line.indexOf('{')));
          const r = JSON.parse(o.request);
          const s = r.Summary, deck = r.Deck || {};
          const id = s.DeckId;
          const fmt = (s.Attributes || []).find(a => a.name === 'Format');
          const dk = store.decks[id] || (store.decks[id] = { id });
          Object.assign(dk, {
            name: s.Name, format: fmt ? fmt.value : dk.format || '', precon: false,
            main: deckList(deck.MainDeck), side: deckList(deck.Sideboard), cmd: deckList(deck.CommandZone).concat(deckList(deck.Companions)),
          });
        } catch { /* ignore malformed lines */ }
      }
    }
  }
  // Drop entries with no name (deleted decks keep their summary absent)
  writeJSON(F.arenaDecks, store);
  return store;
}

// ---------- Collection scan ----------
function runScan() {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve({ error: 'Collection scan only works on Windows.' });
    if (!fs.existsSync(F.ids) && cardIndex) fs.writeFileSync(F.ids, [...cardIndex.keys()].join('\n'));
    try { fs.unlinkSync(F.scanRaw); } catch {}
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scanner', 'scan.ps1'),
      '-IdsFile', F.ids, '-OutFile', F.scanRaw], { windowsHide: true });
    let errText = '';
    child.stderr.on('data', d => errText += d);
    child.on('error', e => resolve({ error: 'Could not start PowerShell: ' + e.message }));
    child.on('close', () => {
      const raw = readJSON(F.scanRaw, null);
      if (!raw) return resolve({ error: 'Scanner produced no output. ' + errText.slice(0, 400) });
      resolve(raw);
    });
  });
}
function pickCollection(raw) {
  if (raw.error) return { error: raw.error };
  const blocks = raw.blocks || [];
  if (!blocks.length) return { error: 'No collection found in Arena\'s memory. Open the Collection screen in Arena, wait a few seconds, then sync again.' };
  const store = readJSON(F.arenaDecks, { decks: {} });
  const deckIds = new Set();
  for (const d of Object.values(store.decks)) if (!d.precon) for (const [id] of d.main || []) deckIds.add(id);
  const scored = blocks.map(b => {
    const ids = new Set(b.cards.map(c => c[0]));
    let hit = 0; for (const id of deckIds) if (ids.has(id)) hit++;
    const knownFrac = raw.knownIds ? b.known / b.count : 1;
    return { b, deckCover: deckIds.size ? hit / deckIds.size : 0, knownFrac };
  });
  scored.sort((x, y) => (y.knownFrac > 0.8) - (x.knownFrac > 0.8) || (y.deckCover - x.deckCover) || (y.b.count - x.b.count));
  const best = scored[0];
  const cards = {};
  for (const [id, q] of best.b.cards) cards[id] = q;
  const col = {
    updated: new Date().toISOString(), source: 'memory', unique: best.b.count,
    total: best.b.cards.reduce((a, c) => a + c[1], 0),
    deckCoverage: Math.round(best.deckCover * 100), knownPct: Math.round(best.knownFrac * 100),
    scan: { seconds: raw.seconds, scannedMB: raw.scannedMB, candidates: raw.blockCount }, cards,
  };
  writeJSON(F.collection, col);
  return col;
}

// ---------- Text import (fallback: "4 Card Name (SET) 123" or CSV) ----------
function importCollectionText(text) {
  if (!cardIndex) return { error: 'Download the card database first.' };
  const byName = new Map(), bySetCn = new Map();
  for (const c of cardIndex.values()) {
    const keys = [c.n.toLowerCase(), c.n.split(' // ')[0].toLowerCase()];
    for (const k of keys) { if (!byName.has(k)) byName.set(k, []); byName.get(k).push(c); }
    bySetCn.set(c.s + '|' + c.cn, c);
  }
  const cards = {}; const missed = [];
  for (let line of text.split(/\r?\n/)) {
    line = line.trim(); if (!line) continue;
    let q, name, set, cn;
    let m = line.match(/^(\d+)x?\s+(.+?)(?:\s+\(([A-Za-z0-9_]+)\)\s*(\S+)?)?$/);
    if (m) { [, q, name, set, cn] = m; }
    else {
      const parts = line.split(',').map(s => s.replace(/^"|"$/g, '').trim());
      if (parts.length >= 2 && /^\d+$/.test(parts[0])) { q = parts[0]; name = parts[1]; set = parts[2]; cn = parts[3]; }
      else continue;
    }
    let c = set && cn && bySetCn.get(set.toUpperCase() + '|' + cn);
    if (!c) { const list = byName.get(name.toLowerCase()); if (list) c = (set && list.find(x => x.s === set.toUpperCase())) || list[list.length - 1]; }
    if (!c) { missed.push(name); continue; }
    cards[c.id] = (cards[c.id] || 0) + Number(q);
  }
  const col = { updated: new Date().toISOString(), source: 'import', unique: Object.keys(cards).length,
    total: Object.values(cards).reduce((a, b) => a + b, 0), cards };
  writeJSON(F.collection, col);
  return { ...col, missed: missed.slice(0, 50), missedCount: missed.length };
}

// ---------- Images (cached on disk) ----------
const imgQueue = []; let imgActive = 0; const imgWaiting = new Map();
function fetchImage(file, url) {
  if (imgWaiting.has(file)) return imgWaiting.get(file);
  const p = new Promise((resolve, reject) => { imgQueue.push({ file, url, resolve, reject }); pumpImages(); });
  imgWaiting.set(file, p); p.finally(() => imgWaiting.delete(file)).catch(() => {});
  return p;
}
function pumpImages() {
  while (imgActive < 6 && imgQueue.length) {
    const job = imgQueue.shift(); imgActive++;
    get(job.url, false).then(buf => { fs.writeFileSync(job.file, buf); job.resolve(); }, job.reject)
      .finally(() => { imgActive--; pumpImages(); });
  }
}

// ---------- HTTP server ----------
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readBody(req) {
  return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(b)); });
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;
  if (p === '/api/bye') { byeAt = Date.now(); return send(res, 200, { ok: true }); }
  lastSeen = Date.now();
  if (p === '/api/ping') return send(res, 200, { ok: true });
  try {
    if (p === '/' || p === '/index.html') return send(res, 200, fs.readFileSync(path.join(PUB, 'index.html')), 'text/html; charset=utf-8');
    if (p === '/api/state') {
      const col = readJSON(F.collection, null);
      const store = readJSON(F.arenaDecks, {});
      return send(res, 200, {
        status, cardsReady: !!cardIndex, cardCount: cardIndex ? cardIndex.size : 0,
        collection: col ? { updated: col.updated, unique: col.unique, total: col.total, source: col.source, deckCoverage: col.deckCoverage, knownPct: col.knownPct } : null,
        inventory: store.inventory || null, inventoryAt: store.inventoryAt || null, logDir: LOGDIR,
      });
    }
    if (p === '/api/cards') {
      if (!fs.existsSync(F.cards)) return send(res, 404, { error: 'no card db' });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return fs.createReadStream(F.cards).pipe(res);
    }
    if (p === '/api/open') {
      const url = u.searchParams.get('url') || '';
      if (/^https:\/\//.test(url)) openExternal(url);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/collection') return send(res, 200, readJSON(F.collection, { cards: {} }));
    if (p === '/api/decks') return send(res, 200, { arena: Object.values(readJSON(F.arenaDecks, { decks: {} }).decks), mine: readJSON(F.myDecks, []) });
    if (p === '/api/refresh-cards' && req.method === 'POST') { refreshCards(); return send(res, 200, { ok: true }); }
    if (p === '/api/reload-logs' && req.method === 'POST') { const s = parseLogs(); return send(res, 200, { decks: Object.keys(s.decks).length }); }
    if (p === '/api/scan' && req.method === 'POST') {
      if (status.scan === 'running') return send(res, 409, { error: 'Scan already running' });
      status.scan = 'running'; status.scanMsg = 'Scanning Arena memory (10-60s)...';
      parseLogs();
      const raw = await runScan();
      const col = pickCollection(raw);
      status.scan = col.error ? 'error' : 'done';
      status.scanMsg = col.error ? col.error : `Found ${col.unique} different cards (${col.total} total).`;
      return send(res, col.error ? 500 : 200, col.error ? col : { ...col, cards: undefined });
    }
    if (p === '/api/import-collection' && req.method === 'POST') return send(res, 200, importCollectionText(await readBody(req)));
    if (p === '/api/my-decks' && req.method === 'POST') {
      const decks = JSON.parse(await readBody(req));
      if (!Array.isArray(decks)) return send(res, 400, { error: 'expected array' });
      writeJSON(F.myDecks, decks); return send(res, 200, { ok: true });
    }
    const m = p.match(/^\/img\/(\d+)(b?)$/);
    if (m) {
      const id = Number(m[1]), back = m[2] === 'b';
      const file = path.join(IMG, `${id}${back ? 'b' : ''}.jpg`);
      if (!fs.existsSync(file)) {
        const c = cardIndex && cardIndex.get(id);
        const url = c && (back ? c.img2 : c.img);
        if (!url) return send(res, 404, 'no image', 'text/plain');
        await fetchImage(file, url);
      }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000' });
      return fs.createReadStream(file).pipe(res);
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

function findChrome() {
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  return dirs.map(d => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')).find(f => fs.existsSync(f));
}
// Web links (MTGGoldfish etc.) open in your normal Chrome, with your usual profile.
function openExternal(url) {
  if (process.platform !== 'win32') return;
  const chrome = findChrome();
  if (chrome) spawn(chrome, [url], { detached: true, stdio: 'ignore' }).unref();
  else spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}
function openWindow(url) {
  if (process.platform !== 'win32' || process.env.NO_WINDOW) return;
  // Clean app-style window using its OWN browser profile (no extensions, no popups from your normal browser).
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const cands = [];
  for (const d of dirs) cands.push(path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  for (const d of dirs) cands.push(path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  const exe = cands.find(f => fs.existsSync(f));
  const profile = path.join(DATA, 'browser-profile');
  if (exe) spawn(exe, ['--app=' + url, '--window-size=1500,950', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-extensions'], { detached: true, stdio: 'ignore' }).unref();
  else spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
}

// One-time: build ArenaVault.exe (no console window) + Desktop/Start menu shortcuts.
function ensureLauncher() {
  if (process.platform !== 'win32' || fs.existsSync(path.join(ROOT, 'ArenaVault.exe'))) return;
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'scanner', 'build-exe.ps1'), '-Root', ROOT], { windowsHide: true });
  let out = '';
  child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
  child.on('close', code => {
    const ok = fs.existsSync(path.join(ROOT, 'ArenaVault.exe'));
    status.app = ok ? 'created' : 'failed';
    console.log(ok ? 'Created ArenaVault.exe and Desktop/Start menu shortcuts.' : 'Could not build ArenaVault.exe: ' + out.trim());
  });
}

loadCardIndex();
try { ensureLauncher(); } catch (e) { console.log('Launcher build failed:', e.message); }
try { parseLogs(); } catch (e) { console.log('Log parse failed:', e.message); }
server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}/`;
  console.log(`ArenaVault running at ${url}  (close this window to quit)`);
  if (!cardIndex) refreshCards();
  openWindow(url);
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log('ArenaVault is already running - opening it.'); openWindow(`http://127.0.0.1:${PORT}/`); setTimeout(() => process.exit(0), 1500); }
  else throw e;
});
