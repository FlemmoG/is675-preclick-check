// Campus Mail: localhost Outlook-style mailbox simulation + imported prediction replay.
// Zero dependencies, binds to 127.0.0.1 only, works offline. Persists to mailbox/data/*.json.
//
// This server never calculates prediction scores. The installed Chrome extension analyzes
// opened messages; the replay view only displays predictions the team already produced.

import { createServer } from 'node:http';
import { readFile, writeFile, rename, mkdir, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validateMessageInput } from './public/js/mail-core.js';
import { validatePredictionCsv, validateMetricsCsv, rowKey } from './public/js/replay-core.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const PUBLIC = join(HERE, 'public');
const DATA = process.env.CAMPUS_MAIL_DATA || join(HERE, 'data');
const PORT = Number(process.env.PORT || 4675);
const HOST = '127.0.0.1';
const MAIL_FILE = join(DATA, 'mailbox.json');
const REPLAY_FILE = join(DATA, 'replay.json');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
};

// ---------------------------------------------------------------- persistence
async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}
async function writeJson(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file); // atomic replace: a crash never leaves a half-written file
}
async function seedMessages() {
  return JSON.parse(await readFile(join(HERE, 'seed', 'messages.json'), 'utf8')).messages;
}
async function loadMail() {
  const db = await readJson(MAIL_FILE, null);
  if (db && Array.isArray(db.messages)) return db;
  const fresh = { version: 1, messages: await seedMessages() };
  await writeJson(MAIL_FILE, fresh);
  return fresh;
}
async function loadReplay() {
  const db = await readJson(REPLAY_FILE, null);
  return db && Array.isArray(db.files) ? db : { version: 1, files: [], pins: [], metrics: [] };
}

// ---------------------------------------------------------------- http helpers
function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra });
  res.end(payload);
}
async function body(req, limit = 25 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Request too large'), { status: 413 });
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('Body is not valid JSON'), { status: 400 }); }
}

const APP_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
// Static fictional destination previews: no scripts at all, frameable only by the extension's side panel.
const PREVIEW_CSP = "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'self' chrome-extension:";

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath);
  if (rel === '/' || rel === '') rel = '/index.html';
  let baseDir = PUBLIC;
  if (rel.startsWith('/templates/')) { baseDir = join(ROOT, 'templates'); rel = rel.slice('/templates'.length); }
  const file = normalize(join(baseDir, rel));
  if (!file.startsWith(baseDir + sep)) return send(res, 403, { error: 'Forbidden' });
  try {
    const st = await stat(file);
    if (!st.isFile()) throw new Error('not a file');
    const data = await readFile(file);
    const isPreview = rel.startsWith('/previews/');
    const headers = { 'Content-Security-Policy': isPreview ? PREVIEW_CSP : APP_CSP };
    return send(res, 200, data, TYPES[extname(file)] || 'application/octet-stream', headers);
  } catch {
    // Client-side routes fall back to the app shell.
    if (!extname(rel)) return serveStatic(req, res, '/index.html');
    return send(res, 404, { error: 'Not found' });
  }
}

// ---------------------------------------------------------------- API
async function api(req, res, path) {
  const m = req.method;

  // Messages ---------------------------------------------------
  if (path === '/api/messages' && m === 'GET') return send(res, 200, await loadMail());
  if (path === '/api/messages' && m === 'POST') {
    const input = await body(req);
    const v = validateMessageInput(input);
    if (!v.ok) return send(res, 422, { error: 'Message is not valid.', details: v.errors });
    const db = await loadMail();
    const msg = { ...v.message, id: `m-${randomUUID().slice(0, 8)}` };
    db.messages.unshift(msg);
    await writeJson(MAIL_FILE, db);
    return send(res, 201, msg);
  }
  const one = /^\/api\/messages\/([A-Za-z0-9_-]+)$/.exec(path);
  if (one && m === 'PUT') {
    const input = await body(req);
    const v = validateMessageInput(input);
    if (!v.ok) return send(res, 422, { error: 'Message is not valid.', details: v.errors });
    const db = await loadMail();
    const i = db.messages.findIndex((x) => x.id === one[1]);
    if (i < 0) return send(res, 404, { error: 'No such message' });
    db.messages[i] = { ...v.message, id: one[1] };
    await writeJson(MAIL_FILE, db);
    return send(res, 200, db.messages[i]);
  }
  if (one && m === 'PATCH') { // read/unread only
    const input = await body(req);
    const db = await loadMail();
    const x = db.messages.find((y) => y.id === one[1]);
    if (!x) return send(res, 404, { error: 'No such message' });
    if (typeof input.unread === 'boolean') x.unread = input.unread;
    await writeJson(MAIL_FILE, db);
    return send(res, 200, x);
  }
  if (one && m === 'DELETE') {
    const db = await loadMail();
    db.messages = db.messages.filter((x) => x.id !== one[1]);
    await writeJson(MAIL_FILE, db);
    return send(res, 200, { ok: true });
  }
  if (path === '/api/messages/import' && m === 'POST') {
    const input = await body(req);
    const list = Array.isArray(input.messages) ? input.messages : null;
    if (!list) return send(res, 422, { error: 'Expected {"messages": [...]}' });
    const accepted = [];
    const rejected = [];
    list.forEach((x, i) => {
      const v = validateMessageInput(x);
      if (v.ok) accepted.push({ ...v.message, id: `m-${randomUUID().slice(0, 8)}` });
      else rejected.push({ index: i, subject: x && x.subject, errors: v.errors });
    });
    if (accepted.length) {
      const db = await loadMail();
      db.messages = accepted.concat(db.messages);
      await writeJson(MAIL_FILE, db);
    }
    return send(res, 200, { accepted: accepted.length, rejected });
  }
  if (path === '/api/messages/reset' && m === 'POST') {
    const fresh = { version: 1, messages: await seedMessages() };
    await writeJson(MAIL_FILE, fresh);
    return send(res, 200, fresh);
  }
  if (path === '/api/previews' && m === 'GET') {
    const files = (await readdir(join(PUBLIC, 'previews'))).filter((f) => f.endsWith('.html')).map((f) => `/previews/${f}`);
    return send(res, 200, { previews: files });
  }

  // Replay -----------------------------------------------------
  if (path === '/api/replay' && m === 'GET') return send(res, 200, await loadReplay());
  if (path === '/api/replay/files' && m === 'POST') {
    const input = await body(req);
    if (typeof input.csv !== 'string' || !input.filename) return send(res, 422, { error: 'Expected {filename, csv, scope}' });
    const db = await loadReplay();
    const existing = db.files.flatMap((f) => f.rows);
    // Re-validate on the server with the same code the browser used; never trust the client report.
    const report = validatePredictionCsv(input.csv, { filename: input.filename, existingRows: existing });
    if (report.fatal.length) return send(res, 422, { error: 'File rejected', report });
    if (!report.accepted.length) return send(res, 422, { error: 'No rows were accepted', report });
    const file = {
      id: `f-${randomUUID().slice(0, 8)}`,
      filename: input.filename,
      imported_at: new Date().toISOString(),
      scope: ['selected_cases', 'full_test_set'].includes(input.scope) ? input.scope : 'selected_cases',
      is_sample: input.is_sample === true,
      rows: report.accepted,
      report: { ...report, accepted: undefined, accepted_count: report.accepted.length },
    };
    db.files.push(file);
    await writeJson(REPLAY_FILE, db);
    return send(res, 201, { file: { ...file, rows: undefined, row_count: file.rows.length } });
  }
  const rf = /^\/api\/replay\/files\/([A-Za-z0-9_-]+)$/.exec(path);
  if (rf && m === 'DELETE') {
    const db = await loadReplay();
    db.files = db.files.filter((f) => f.id !== rf[1]);
    const live = new Set(db.files.flatMap((f) => f.rows.map((r) => rowKey(r).split('|').slice(0, 4).join('|'))));
    db.pins = (db.pins || []).filter((p) => live.has(p));
    await writeJson(REPLAY_FILE, db);
    return send(res, 200, { ok: true });
  }
  if (path === '/api/replay/pins' && m === 'PUT') {
    const input = await body(req);
    if (!Array.isArray(input.pins) || !input.pins.every((p) => typeof p === 'string')) return send(res, 422, { error: 'Expected {pins: string[]}' });
    const db = await loadReplay();
    db.pins = [...new Set(input.pins)];
    await writeJson(REPLAY_FILE, db);
    return send(res, 200, { pins: db.pins });
  }
  if (path === '/api/replay/metrics' && m === 'POST') {
    const input = await body(req);
    const report = validateMetricsCsv(input.csv || '', { filename: input.filename || 'metrics.csv' });
    if (report.fatal.length || !report.accepted.length) return send(res, 422, { error: 'Metrics file rejected', report });
    const db = await loadReplay();
    db.metrics = db.metrics || [];
    db.metrics.push({ id: `x-${randomUUID().slice(0, 8)}`, filename: input.filename, imported_at: new Date().toISOString(), is_sample: input.is_sample === true, rows: report.accepted, report: { ...report, accepted: undefined } });
    await writeJson(REPLAY_FILE, db);
    return send(res, 201, { ok: true, report });
  }
  const rm = /^\/api\/replay\/metrics\/([A-Za-z0-9_-]+)$/.exec(path);
  if (rm && m === 'DELETE') {
    const db = await loadReplay();
    db.metrics = (db.metrics || []).filter((x) => x.id !== rm[1]);
    await writeJson(REPLAY_FILE, db);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'Unknown API route' });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    // Only same-origin browser requests may change data (blocks other sites posting to localhost).
    if (req.method !== 'GET' && url.pathname.startsWith('/api/')) {
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) return send(res, 403, { error: 'Cross-origin request refused' });
    }
    if (url.pathname.startsWith('/api/')) return await api(req, res, url.pathname);
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    send(res, e.status || 500, { error: e.message || 'Server error' });
  }
});

if (!existsSync(DATA)) await mkdir(DATA, { recursive: true });
server.listen(PORT, HOST, () => {
  console.log(`Campus Mail simulation running at http://localhost:${PORT}`);
  console.log(`Main demo (one click from the opening scene): http://localhost:${PORT}/#/demo`);
  console.log(`Data folder: ${DATA}`);
});
