#!/usr/bin/env node
// ZKBio CVSecurity → HR system: check-in / check-out sync.
// Runs on a computer in the school network that can reach the ZKBio CVSecurity server (Node.js 18 or newer, no other software).
//
//   node zkbio-sync.js          sync now, then every "intervalMinutes" (keep the window open)
//   node zkbio-sync.js --once   sync once, then stop (for Windows Task Scheduler)
//   node zkbio-sync.js --test   only check the ZKBio connection and the HR login – nothing is saved
//
// Settings: zkbio-sync-config.json next to this file (downloaded from HR system › Attendance › ZKBio connection).
// It reads the punches from the ZKBio API (attendance transactions and/or access-control transactions),
// matches the ZKBio person ID (pin) with the Staff ID in the HR system, and saves the scan times per person per month.
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), https = require('https');
const VERSION = '1.0';
const DIR = __dirname;
const args = process.argv.slice(2);
const cfgPath = args.find(a => a.endsWith('.json')) || path.join(DIR, 'zkbio-sync-config.json');
const statePath = path.join(DIR, 'zkbio-sync-state.json');
const ONCE = args.includes('--once'), TEST = args.includes('--test');

const log = (...a) => console.log(new Date().toLocaleString('en-GB'), '-', ...a);
const die = m => { console.error('\n✖ ' + m + '\n'); process.exit(1); };
let cfg;
// (Notepad may add a BOM at the start of the file)
try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { die(`Cannot read ${cfgPath}: ${e.message}`); }
const Z = cfg.zkbio || {}, H = cfg.hr || {};
if (!Z.url || !Z.token) die('zkbio.url and zkbio.token must be filled in zkbio-sync-config.json');
if (!H.apiKey || !H.projectId || !H.email || !H.password) die('The "hr" part of zkbio-sync-config.json is incomplete – download the file again from the HR system.');
const SOURCES = { att: 'transaction/listAttTransaction', acc: 'transaction/list' };
const sources = (Z.source === 'both' ? ['att', 'acc'] : [Z.source || 'att']).filter(s => SOURCES[s]);
const EXCLUDE = new RegExp(Z.excludeEvents || 'illegal|invalid|unregistered|not registered|denied|fail|disabled|expired|anti-passback|duress', 'i');
let state = {}; try { state = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { /* first run */ }
const saveState = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 1));

// ---------------------------------------------------------------- small helpers
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = d => `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const parseStamp = s => { const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) : null; };
const toMin = t => { const m = /^(\d{1,2}):(\d\d)/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
// Staff ID / ZKBio pin, compared without spaces and case ("EIS 531" = "eis531"); a number alone also matches ("545" = "EIS545")
const norm = v => String(v ?? '').replace(/\s+/g, '').toUpperCase();
const digits = v => { const m = String(v ?? '').match(/\d+/g); return m ? String(+m.join('')) : ''; };

function request(url, { method = 'GET', headers = {}, body, insecure = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url), lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers: { Accept: 'application/json', ...headers }, timeout: 60000, ...(insecure ? { rejectUnauthorized: false } : {}) }, res => {
      let data = ''; res.setEncoding('utf8'); res.on('data', c => data += c);
      res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch { /* not json */ } resolve({ status: res.statusCode, json, text: data }); });
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

// ---------------------------------------------------------------- ZKBio CVSecurity API
async function zkPage(src, from, to, pageNo, pageSize) {
  const q = new URLSearchParams({ pageNo, pageSize, startDate: stamp(from), endDate: stamp(to), access_token: Z.token });
  const url = `${Z.url.replace(/\/+$/, '')}/api/${SOURCES[src]}?${q}`;
  const r = await request(url, { insecure: Z.allowSelfSigned !== false });
  if (r.status !== 200 || !r.json) throw new Error(`ZKBio answered HTTP ${r.status}: ${(r.text || '').slice(0, 200)}`);
  if (Number(r.json.code) < 0) throw new Error(`ZKBio error ${r.json.code}: ${r.json.message || ''}`);
  const d = r.json.data;
  return Array.isArray(d) ? d : Array.isArray(d?.data) ? d.data : Array.isArray(d?.rows) ? d.rows : [];
}
async function zkScans(from, to) {
  const out = [], size = 1000;
  for (const src of sources) {
    for (let page = 1; page < 500; page++) {
      const rows = await zkPage(src, from, to, page, size);
      for (const r of rows) {
        const pin = String(r.pin ?? '').trim(), when = parseStamp(r.eventTime);
        if (!pin || !when) continue;                                  // device events have no person
        if (src === 'acc' && EXCLUDE.test(r.eventName || '')) continue; // refused / failed access
        if (Array.isArray(Z.devices) && Z.devices.length && !Z.devices.includes(r.devSn) && !Z.devices.includes(r.devName)) continue;
        out.push({ pin, when, name: [r.name, r.lastName].filter(Boolean).join(' ').trim(), dev: r.devName || r.devSn || '' });
      }
      if (rows.length < size) break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- HR system (Firebase REST API)
const REFERER = H.referer || `https://${H.projectId}.web.app/`;
// "emulator": "127.0.0.1" only for testing with the Firebase emulators
const EMU = H.emulator ? `http://${H.emulator}` : '';
const AUTH = EMU ? `${EMU}:9099/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com', STOK = EMU ? `${EMU}:9099/securetoken.googleapis.com` : 'https://securetoken.googleapis.com';
let tok = null;
async function idToken() {
  if (tok && tok.exp > Date.now() + 60000) return tok.id;
  const r = tok?.refresh
    ? await request(`${STOK}/v1/token?key=${H.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: REFERER }, body: { grant_type: 'refresh_token', refresh_token: tok.refresh } })
    : await request(`${AUTH}/v1/accounts:signInWithPassword?key=${H.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Referer: REFERER }, body: { email: H.email, password: H.password, returnSecureToken: true } });
  const j = r.json || {};
  if (r.status !== 200) { tok = null; throw new Error(`HR login failed: ${j.error?.message || r.status}`); }
  tok = { id: j.idToken || j.id_token, refresh: j.refreshToken || j.refresh_token, exp: Date.now() + Number(j.expiresIn || j.expires_in || 3600) * 1000 };
  return tok.id;
}
const BASE = `${EMU ? `${EMU}:8080` : 'https://firestore.googleapis.com'}/v1/projects/${H.projectId}/databases/(default)/documents`;
async function fs_(method, p, body) {
  const r = await request(p.startsWith('http') ? p : `${BASE}${p}`, { method, body, headers: { Authorization: `Bearer ${await idToken()}`, 'Content-Type': 'application/json' } });
  if (r.status === 404 && method === 'GET') return null;
  if (r.status !== 200) throw new Error(`HR system answered ${r.status}: ${r.json?.error?.message || r.text.slice(0, 200)}`);
  return r.json;
}
// Firestore value <-> JS
const val = v => v == null ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? +v.integerValue : 'doubleValue' in v ? v.doubleValue
  : 'booleanValue' in v ? v.booleanValue : 'timestampValue' in v ? v.timestampValue : 'nullValue' in v ? null
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(val) : 'mapValue' in v ? obj(v.mapValue.fields) : null;
const obj = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, val(v)]));
const fv = x => x === null || x === undefined ? { nullValue: null } : typeof x === 'string' ? { stringValue: x } : typeof x === 'boolean' ? { booleanValue: x }
  : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x }) : x instanceof Date ? { timestampValue: x.toISOString() }
  : Array.isArray(x) ? { arrayValue: { values: x.map(fv) } } : { mapValue: { fields: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, fv(v)])) } };
const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fv(v)]));
const docName = p => `projects/${H.projectId}/databases/(default)/documents/${p}`;

async function loadUsers() {
  const out = []; let page = '';
  do {
    const j = await fs_('GET', `/users?pageSize=300${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`);
    for (const d of j?.documents || []) out.push({ id: d.name.split('/').pop(), ...obj(d.fields) });
    page = j?.nextPageToken || '';
  } while (page);
  return out;
}
const getDoc = async p => { const j = await fs_('GET', '/' + p); return j ? obj(j.fields) : null; };
async function commit(writes) { for (let i = 0; i < writes.length; i += 400) await fs_('POST', `${BASE}:commit`, { writes: writes.slice(i, i + 400) }); }
const setDoc = (p, data) => ({ update: { name: docName(p), fields: fields(data) } });

// ---------------------------------------------------------------- one sync
const ACTIVE = u => u.active !== false && !u.system && !['resigned', 'probation_failed'].includes(u.employmentStatus);
function matcher(users, links) {
  const byId = new Map(users.map(u => [u.id, u])), exact = new Map(), num = new Map();
  for (const u of users) {
    if (u.system) continue;
    for (const v of [u.employeeId, u.loginId, u.zkPin]) {
      if (!v) continue;
      exact.set(norm(v), u);
      const d = digits(v); if (d) num.set(d, num.has(d) && num.get(d) !== u ? null : u); // a number shared by two people does not match
    }
  }
  return pin => byId.get(links?.[pin]) || exact.get(norm(pin)) || num.get(digits(pin)) || null;
}
// first scan = check-in, last scan = check-out (one scan: check-in before the middle of the work day, else check-out)
function dayInfo(times, s) {
  const t = [...new Set(times)].sort(); if (!t.length) return null;
  const ws = toMin(s.workStart || '07:30'), we = toMin(s.workEnd || '17:00'), mid = (ws + we) / 2;
  let inT = t[0], outT = t.length > 1 ? t[t.length - 1] : '';
  if (t.length === 1 && toMin(inT) >= mid) { outT = inT; inT = ''; }
  const late = inT ? Math.max(0, toMin(inT) - ws) : 0;
  return { in: inT, out: outT, lateMin: late > Number(s.graceMin || 0) ? late : 0 };
}

async function runOnce() {
  const t0 = Date.now(), now = new Date();
  const settings = (await getDoc('settings/attendance')) || {};
  const users = await loadUsers();
  const match = matcher(users, settings.links || {});
  // from the last scan seen (10 minutes overlap, the same scan is never saved twice) – first run: backfillDays
  const last = state.lastEventTime ? parseStamp(state.lastEventTime) : null;
  const from = last ? new Date(last.getTime() - 10 * 60000) : new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(cfg.backfillDays ?? 31));
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // a new day (or no saved state): read the whole day, so today's summary is complete
  const scans = await zkScans(state.today?.date === ymd(now) || from < startToday ? from : startToday, now);
  // group: one document per person per month, one list of times per day
  const docs = {}, unmatched = {}, today = ymd(now);
  if (state.today?.date !== today) state.today = { date: today, byUid: {} };
  let saved = 0, maxT = last;
  for (const s of scans) {
    if (!maxT || s.when > maxT) maxT = s.when;
    const u = match(s.pin);
    if (!u) { const x = unmatched[s.pin] ||= { pin: s.pin, name: s.name, count: 0, last: '' }; x.count++; if (stamp(s.when) > x.last) x.last = stamp(s.when); continue; }
    const day = ymd(s.when), month = day.slice(0, 7), time = stamp(s.when).slice(11);
    const d = docs[`${month}_${u.id}`] ||= { u, month, days: {} };
    (d.days['d' + day.slice(8)] ||= new Set()).add(time);
    if (day === today) { const a = state.today.byUid[u.id] ||= []; if (!a.includes(time)) a.push(time); }
    saved++;
  }
  if (TEST) return { scans: scans.length, saved, unmatched: Object.keys(unmatched).length, docs: Object.keys(docs).length, users: users.length, ms: Date.now() - t0 };
  const writes = Object.entries(docs).map(([id, d]) => ({
    update: { name: docName('attendance/' + id), fields: fields({ uid: d.u.id, month: d.month, branch: d.u.branch || '', name: d.u.name || '', pin: d.u.employeeId || '', updatedAt: now }) },
    updateMask: { fieldPaths: ['uid', 'month', 'branch', 'name', 'pin', 'updatedAt'] },
    updateTransforms: Object.entries(d.days).map(([k, set]) => ({ fieldPath: `days.${k}`, appendMissingElements: { values: [...set].sort().map(fv) } }))
  }));
  // people in ZKBio who are not found in the HR system (kept for 60 days)
  const old = (await getDoc('attendanceSync/unmatched'))?.pins || {}, keep = stamp(new Date(now.getTime() - 60 * 864e5));
  const pins = Object.fromEntries(Object.values(old).filter(x => x.last >= keep && !match(x.pin)).map(x => [x.pin, x]));
  for (const x of Object.values(unmatched)) { const o = pins[x.pin]; pins[x.pin] = { ...x, count: x.count + (o?.count || 0), last: o?.last > x.last ? o.last : x.last }; }
  // today: who came, who is late, who has not scanned yet (for the bell and the Telegram summary)
  const workDay = (settings.workDays || [1, 2, 3, 4, 5]).includes(now.getDay());
  const staff = users.filter(u => ACTIVE(u) && u.employmentStatus !== 'suspended' && (!u.startDate || u.startDate <= today));
  const late = [], absent = []; let present = 0;
  for (const u of staff) {
    const di = dayInfo(state.today.byUid[u.id] || [], settings);
    if (di) { present++; if (di.lateMin) late.push({ uid: u.id, name: u.name || '', in: di.in, lateMin: di.lateMin }); }
    else absent.push({ uid: u.id, name: u.name || '', department: u.department || '' });
  }
  const summary = { date: today, workDay, staff: staff.length, present, late: late.sort((a, b) => b.lateMin - a.lateMin).slice(0, 200), absent: absent.slice(0, 300), absentCount: absent.length };
  writes.push(setDoc('attendanceSync/unmatched', { pins, updatedAt: now }));
  writes.push(setDoc('attendanceSync/status', { lastRun: now, ok: true, message: '', version: VERSION, source: sources.join('+'), scansRead: scans.length, scansSaved: saved,
    unmatched: Object.keys(pins).length, lastEventTime: maxT ? stamp(maxT) : '', zkbioUrl: Z.url, intervalMinutes: Number(cfg.intervalMinutes || 5), today: summary }));
  // morning summary to the Telegram group (sent by the next open HR browser), once a day after the alert time
  const alertAt = toMin(settings.alertTime || '08:30');
  if (settings.telegram && workDay && state.alertSent !== today && now.getHours() * 60 + now.getMinutes() >= alertAt) {
    writes.push({ update: { name: docName(`telegramOutbox/att-${today}`), fields: fields({ event: 'attendance', type: 'attendanceDaily', link: '#/attendance',
      data: { date: today, staff: summary.staff, present, lateCount: late.length, absentCount: absent.length, late: late.slice(0, 15).map(x => `${x.name} ${x.in.slice(0, 5)} (+${x.lateMin}′)`), absent: absent.slice(0, 25).map(x => x.name) },
      fromUid: (await idTokenUid()), createdAt: now }) }, currentDocument: { exists: false } });
  }
  try { await commit(writes); }
  catch (e) { if (/ALREADY_EXISTS|already exists/i.test(e.message)) { await commit(writes.filter(w => !w.currentDocument)); } else throw e; }
  if (settings.telegram && workDay && now.getHours() * 60 + now.getMinutes() >= alertAt) state.alertSent = today;
  if (maxT) state.lastEventTime = stamp(maxT);
  saveState();
  return { scans: scans.length, saved, unmatched: Object.keys(unmatched).length, docs: Object.keys(docs).length, ms: Date.now() - t0 };
}
async function idTokenUid() { const t = await idToken(); try { return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).user_id; } catch { return ''; } }

async function reportError(e) {
  try { await commit([{ update: { name: docName('attendanceSync/status'), fields: fields({ lastError: now_(), ok: false, message: String(e.message || e).slice(0, 300) }) },
    updateMask: { fieldPaths: ['lastError', 'ok', 'message'] } }]); } catch { /* HR system not reachable either */ }
}
const now_ = () => new Date();

(async () => {
  console.log(`ZKBio CVSecurity → HR attendance sync ${VERSION}\n  ZKBio: ${Z.url} (${sources.join(' + ')})\n  HR system: ${H.projectId} as ${H.email}\n`);
  if (TEST) {
    try { const r = await zkPage(sources[0], new Date(Date.now() - 864e5), new Date(), 1, 5); console.log(`✔ ZKBio API answered: ${r.length} record(s) in the last 24 hours (first page).`); }
    catch (e) { die(`ZKBio: ${e.message}\n  Check the address, port and API token (ZKBio › System › API Authorization).`); }
    try { await idToken(); const u = await loadUsers(); console.log(`✔ HR system login works: ${u.length} staff profiles.`); }
    catch (e) { die(`HR system: ${e.message}`); }
    const r = await runOnce(); console.log(`✔ Test (nothing saved): ${r.scans} scans since the last sync / backfill, ${r.saved} matched to staff, ${r.unmatched} ZKBio person ID(s) not found.`);
    return;
  }
  const loop = async () => {
    try { const r = await runOnce(); log(`OK – ${r.scans} scan(s) read, ${r.saved} saved, ${r.unmatched} not matched (${r.ms} ms)`); }
    catch (e) { log('✖', e.message); await reportError(e); if (ONCE) process.exitCode = 1; }
  };
  await loop();
  if (ONCE) return;
  const every = Math.max(1, Number(cfg.intervalMinutes || 5)) * 60000;
  log(`Next sync every ${every / 60000} minute(s). Keep this window open (or use start-sync.bat / Task Scheduler).`);
  setInterval(loop, every);
})();
