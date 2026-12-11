// Telegram group notifications through a Telegram bot.
// The bot token is stored in settings/telegram, which only HR / managers / heads / evaluators can read
// (see firestore.rules → tgSender). Their browsers send messages straight to the Telegram Bot API.
// Events caused by people who cannot read the token (ordinary staff, e.g. "self-assessment submitted")
// are put in the telegramOutbox collection and sent by the next HR / manager browser that is open.
import { db, doc, getDoc, setDoc, addDoc, deleteDoc, getDocs, collection, runTransaction, serverTimestamp } from './firebase.js';
import { state, can, school } from './state.js';
import { $, $$, esc, toast, errMsg, fmtDate } from './ui.js';

export const TG_EVENTS = {
  newStaff: 'New staff',
  resigned: 'Staff resigned',
  probation: 'Probation (started, review sent to HR, HR decision)',
  evaluation: 'Evaluation (forms generated, self-assessment, completed, acknowledged)',
  announcement: 'Announcements (when HR ticks "post to Telegram")',
  request: 'Letter requests (new request, letter issued – the salary is never sent)',
  promotion: 'Promotions (when HR ticks "announce" – the salary is never sent)',
  attendance: 'Attendance: daily summary of late and not scanned staff (ZKBio)'
};
const SENDER_PERMS = ['manageSettings', 'manageStaff', 'manageProbation', 'manageEvaluations', 'manageDeptEvaluations', 'reviewAssigned'];
export const canSendTg = () => SENDER_PERMS.some(p => can(p));

let cfgCache = null;
export async function loadTelegram(force) {
  if (cfgCache && !force) return cfgCache;
  try { const s = await getDoc(doc(db, 'settings', 'telegram')); cfgCache = s.exists() ? s.data() : {}; }
  catch { cfgCache = {}; }
  return cfgCache;
}

// ---------------------------------------------------------------- messages (English + Khmer)
const h = v => esc(v == null ? '' : String(v));
const d = v => v ? fmtDate(v) : '-';
const km = v => String(v).replace(/\d/g, x => '០១២៣៤៥៦៧៨៩'[x]);
const line = (label, value) => value ? `${label}: <b>${h(value)}</b>` : '';
const REC_KM = { pass: 'ជាប់ – បុគ្គលិកពេញម៉ោង', extend: 'បន្តការសាកល្បង', fail: 'មិនជាប់' };
const REC_EN = { pass: 'Pass – confirm as full-time staff', extend: 'Extend probation', fail: 'Not pass' };

const T = {
  test: () => ({ en: ['✅ <b>Test message</b>', 'Telegram notifications from the HR system are working.'],
    km: ['✅ <b>សារសាកល្បង</b>', 'ការជូនដំណឹងតាម Telegram ពីប្រព័ន្ធធនធានមនុស្សដំណើរការហើយ។'] }),
  newStaff: x => ({
    en: ['👋 <b>New staff</b>', line('Name', x.name), line('Position', x.position), line('Department', x.department), line('Branch', x.branch),
      line('Start date', x.startDate && d(x.startDate)), x.probationEnd ? `On probation until <b>${d(x.probationEnd)}</b>` : ''],
    km: ['👋 <b>បុគ្គលិកថ្មី</b>', line('ឈ្មោះ', x.name), line('មុខតំណែង', x.position), line('ផ្នែក', x.department), line('សាខា', x.branch),
      line('ថ្ងៃចាប់ផ្តើម', x.startDate && d(x.startDate)), x.probationEnd ? `កំពុងសាកល្បងការងាររហូតដល់ <b>${d(x.probationEnd)}</b>` : '']
  }),
  newStaffBatch: x => ({
    en: [`👋 <b>${x.count} new staff added</b> (Excel import)`, h(x.names.join(', '))],
    km: [`👋 <b>បានបន្ថែមបុគ្គលិកថ្មី ${km(x.count)} នាក់</b> (នាំចូលពី Excel)`, h(x.names.join(', '))]
  }),
  resigned: x => ({
    en: ['🚪 <b>Staff resigned</b>', line('Name', x.name), line('Position', x.position), line('Department', x.department),
      line('Last working day', d(x.lastWorkingDay)), line('Reason', x.reason)],
    km: ['🚪 <b>បុគ្គលិកលាលែង</b>', line('ឈ្មោះ', x.name), line('មុខតំណែង', x.position), line('ផ្នែក', x.department),
      line('ថ្ងៃធ្វើការចុងក្រោយ', d(x.lastWorkingDay)), line('មូលហេតុ', x.reason)]
  }),
  probationStarted: x => ({
    en: ['🌱 <b>Probation started</b>', line('Name', x.name), line('Department', x.department), `Period: <b>${d(x.startDate)} → ${d(x.endDate)}</b>`, line('Reviewer', x.reviewer)],
    km: ['🌱 <b>ចាប់ផ្តើមការសាកល្បង</b>', line('ឈ្មោះ', x.name), line('ផ្នែក', x.department), `រយៈពេល: <b>${d(x.startDate)} → ${d(x.endDate)}</b>`, line('អ្នកពិនិត្យ', x.reviewer)]
  }),
  probationRequested: x => ({
    en: ['📝 <b>Probation review sent to HR</b>', line('Name', x.name), line('Reviewer', x.reviewer), line('Recommendation', REC_EN[x.recommendation]),
      x.average ? line('Average rating', Number(x.average).toFixed(2)) : ''],
    km: ['📝 <b>ការពិនិត្យការសាកល្បងបានផ្ញើទៅធនធានមនុស្ស</b>', line('ឈ្មោះ', x.name), line('អ្នកពិនិត្យ', x.reviewer), line('អនុសាសន៍', REC_KM[x.recommendation]),
      x.average ? line('ពិន្ទុមធ្យម', Number(x.average).toFixed(2)) : '']
  }),
  probationDecision: x => ({
    en: [x.result === 'passed' ? '🎉 <b>Probation passed – now full-time staff</b>' : x.result === 'failed' ? '❌ <b>Probation not passed</b>' : '⏳ <b>Probation extended</b>',
      line('Name', x.name), line('Department', x.department),
      x.result === 'passed' ? line('Full-time from', d(x.date)) : x.result === 'extended' ? line('New end date', d(x.date)) : ''],
    km: [x.result === 'passed' ? '🎉 <b>ជាប់ការសាកល្បង – ក្លាយជាបុគ្គលិកពេញម៉ោង</b>' : x.result === 'failed' ? '❌ <b>មិនជាប់ការសាកល្បង</b>' : '⏳ <b>បានបន្តការសាកល្បង</b>',
      line('ឈ្មោះ', x.name), line('ផ្នែក', x.department),
      x.result === 'passed' ? line('ពេញម៉ោងចាប់ពី', d(x.date)) : x.result === 'extended' ? line('ថ្ងៃបញ្ចប់ថ្មី', d(x.date)) : '']
  }),
  evalGenerated: x => ({
    en: [`📋 <b>${x.count} evaluation form(s) created – ${h(x.year)}</b>`, line('For', x.scope), 'Staff can now fill in their self-assessment.'],
    km: [`📋 <b>បានបង្កើតទម្រង់វាយតម្លៃ ${km(x.count)} – ឆ្នាំ ${km(h(x.year))}</b>`, line('សម្រាប់', x.scope), 'បុគ្គលិកអាចបំពេញការវាយតម្លៃខ្លួនឯងបានហើយ។']
  }),
  evalReminder: x => ({
    en: [x.kind === 'open' ? `⏰ <b>Evaluation period ${h(x.year)} has started</b>` : x.kind === 'self' ? `⏰ <b>Reminder: self-assessment ${h(x.year)}</b>` : `⏰ <b>Reminder: evaluator reviews ${h(x.year)}</b>`,
      x.kind !== 'review' && x.count ? `${h(x.count)} staff still need to fill in their self-assessment.` : '',
      line('Self-assessment deadline', x.selfDeadline && d(x.selfDeadline)), line('Review deadline', x.reviewDeadline && d(x.reviewDeadline))],
    km: [x.kind === 'open' ? `⏰ <b>ការវាយតម្លៃប្រចាំឆ្នាំ ${km(h(x.year))} បានចាប់ផ្តើមហើយ</b>` : x.kind === 'self' ? `⏰ <b>រំលឹក៖ ការវាយតម្លៃខ្លួនឯង ${km(h(x.year))}</b>` : `⏰ <b>រំលឹក៖ ការពិនិត្យរបស់អ្នកវាយតម្លៃ ${km(h(x.year))}</b>`,
      x.kind !== 'review' && x.count ? `បុគ្គលិក ${km(x.count)} នាក់ មិនទាន់បំពេញការវាយតម្លៃខ្លួនឯង។` : '',
      line('ថ្ងៃផុតកំណត់វាយតម្លៃខ្លួនឯង', x.selfDeadline && d(x.selfDeadline)), line('ថ្ងៃផុតកំណត់ពិនិត្យ', x.reviewDeadline && d(x.reviewDeadline))]
  }),
  evalSelf: x => ({
    en: ['🖊 <b>Self-assessment submitted</b>', line('Name', x.name), line('Year', x.year), line('Evaluator', x.evaluator)],
    km: ['🖊 <b>បានដាក់ស្នើការវាយតម្លៃខ្លួនឯង</b>', line('ឈ្មោះ', x.name), line('ឆ្នាំ', x.year), line('អ្នកវាយតម្លៃ', x.evaluator)]
  }),
  evalCompleted: x => ({
    en: ['⭐ <b>Evaluation completed</b>', line('Name', x.name), line('Year', x.year), line('Evaluator', x.evaluator),
      x.total != null ? `Score: <b>${h(x.total)}%</b>${x.grade ? ` · Grade <b>${h(x.grade)}</b>` : ''}` : ''],
    km: ['⭐ <b>ការវាយតម្លៃបានបញ្ចប់</b>', line('ឈ្មោះ', x.name), line('ឆ្នាំ', x.year), line('អ្នកវាយតម្លៃ', x.evaluator),
      x.total != null ? `ពិន្ទុ: <b>${h(x.total)}%</b>${x.grade ? ` · និទ្ទេស <b>${h(x.grade)}</b>` : ''}` : '']
  }),
  announcement: x => {
    const cut = s => (s || '').length > 1500 ? s.slice(0, 1500) + '…' : (s || '');
    return { en: [`📢 <b>${h(x.title || x.titleKm)}</b>`, h(cut(x.body || x.bodyKm)), x.audience ? `For: <b>${h(x.audience)}</b>` : ''],
      km: [`📢 <b>${h(x.titleKm || x.title)}</b>`, h(cut(x.bodyKm || x.body)), x.audience ? `សម្រាប់: <b>${h(x.audience)}</b>` : ''] };
  },
  attendanceDaily: x => ({
    en: [`🕘 <b>Attendance ${d(x.date)}</b>`, `Present: <b>${x.present}/${x.staff}</b> · Late: <b>${x.lateCount}</b> · Not scanned in: <b>${x.absentCount}</b>`,
      x.late?.length ? `Late: ${h(x.late.join(', '))}${x.lateCount > x.late.length ? ' …' : ''}` : '', x.absent?.length ? `Not scanned in: ${h(x.absent.join(', '))}${x.absentCount > x.absent.length ? ' …' : ''}` : ''],
    km: [`🕘 <b>វត្តមាន ${d(x.date)}</b>`, `មានវត្តមាន: <b>${km(x.present)}/${km(x.staff)}</b> · មកយឺត: <b>${km(x.lateCount)}</b> · មិនទាន់ស្កេនចូល: <b>${km(x.absentCount)}</b>`,
      x.late?.length ? `មកយឺត: ${h(x.late.join(', '))}${x.lateCount > x.late.length ? ' …' : ''}` : '', x.absent?.length ? `មិនទាន់ស្កេនចូល: ${h(x.absent.join(', '))}${x.absentCount > x.absent.length ? ' …' : ''}` : '']
  }),
  promotion: x => ({
    en: ['🎉 <b>Congratulations!</b>', `<b>${h(x.name)}</b> has been promoted${x.from ? ` from ${h(x.from)}` : ''} to <b>${h(x.to)}</b>${x.department ? ` (${h(x.department)})` : ''}.`, line('Effective', d(x.date))],
    km: ['🎉 <b>សូមអបអរសាទរ!</b>', `<b>${h(x.name)}</b> ត្រូវបានដំឡើងតួនាទី${x.from ? `ពី ${h(x.from)}` : ''} ទៅជា <b>${h(x.to)}</b>${x.department ? ` (${h(x.department)})` : ''}។`, line('ចាប់ពី', d(x.date))]
  }),
  requestNew: x => ({
    en: ['📄 <b>New letter request</b>', line('Name', x.name), line('Letter', x.letter), line('Purpose', x.purpose)],
    km: ['📄 <b>សំណើលិខិតថ្មី</b>', line('ឈ្មោះ', x.name), line('លិខិត', x.letter), line('គោលបំណង', x.purpose)]
  }),
  requestIssued: x => ({
    en: ['✅ <b>Letter issued</b>', line('Name', x.name), line('Letter', x.letter), line('Ref. No.', x.refNo)],
    km: ['✅ <b>បានចេញលិខិត</b>', line('ឈ្មោះ', x.name), line('លិខិត', x.letter), line('លេខ', x.refNo)]
  }),
  evalAck: x => ({
    en: ['✔️ <b>Evaluation acknowledged by staff</b>', line('Name', x.name), line('Year', x.year)],
    km: ['✔️ <b>បុគ្គលិកបានទទួលស្គាល់លទ្ធផលវាយតម្លៃ</b>', line('ឈ្មោះ', x.name), line('ឆ្នាំ', x.year)]
  })
};

export function buildMessage(cfg, type, data, link) {
  const m = T[type]?.(data || {}); if (!m) return '';
  const pick = cfg.lang === 'km' ? [m.km] : cfg.lang === 'both' ? [m.en, m.km] : [m.en];
  const body = pick.map(ls => ls.filter(Boolean).join('\n')).join('\n\n');
  const base = (cfg.appUrl || location.origin).replace(/\/+$/, '');
  return `🏫 <b>${h(school().name)}</b>\n${body}${link ? `\n\n<a href="${h(base + '/' + link)}">${cfg.lang === 'km' ? 'បើកក្នុងប្រព័ន្ធ' : 'Open in HR system'}</a>` : ''}`;
}

async function tgApi(token, method, params) {
  if (!/^\d+:[\w-]+$/.test(token || '')) throw new Error('The bot token looks wrong. It should look like 123456789:AAH…');
  const url = `https://api.telegram.org/bot${token}/${method}`;
  const body = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]));
  try {
    const r = await fetch(url, { method: 'POST', body, keepalive: true });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(j.description || `Telegram error ${r.status}`);
    return j.result;
  } catch (e) {
    if (e instanceof TypeError && method === 'sendMessage') { // browser blocked reading the reply: send blind
      await fetch(url, { method: 'POST', body, mode: 'no-cors', keepalive: true }); return null;
    }
    throw e;
  }
}
export const sendRaw = (cfg, text) => tgApi(cfg.botToken, 'sendMessage',
  { chat_id: cfg.chatId, text, parse_mode: 'HTML', disable_web_page_preview: 'true', message_thread_id: cfg.threadId || '' });

// Call this on an event. Never throws and never blocks the page.
export function notifyTelegram(event, type, data, link = '') {
  (async () => {
    if (!state.profile) return;
    if (canSendTg()) {
      const cfg = await loadTelegram();
      if (!cfg.enabled || !cfg.botToken || !cfg.chatId || cfg.events?.[event] === false) return;
      await sendRaw(cfg, buildMessage(cfg, type, data, link));
    } else {
      await addDoc(collection(db, 'telegramOutbox'), { event, type, data, link, fromUid: state.profile.id, createdAt: serverTimestamp() });
    }
  })().catch(e => console.warn('Telegram notification not sent:', e.message || e));
}

// Send messages queued by staff. Each one is claimed in a transaction so two open browsers don't both send it.
let flushing = false;
export async function flushTelegramOutbox() {
  if (flushing || !canSendTg()) return;
  flushing = true;
  try {
    const cfg = await loadTelegram(true);
    const snap = await getDocs(collection(db, 'telegramOutbox'));
    for (const d0 of snap.docs) {
      const ref = d0.ref;
      const mine = await runTransaction(db, async t => {
        const s = await t.get(ref); if (!s.exists()) return null;
        const c = s.data().claimedAt?.toMillis?.() || 0;
        if (c && Date.now() - c < 5 * 60000) return null;
        t.update(ref, { claimedBy: state.profile.id, claimedAt: serverTimestamp() });
        return s.data();
      }).catch(() => null);
      if (!mine) continue;
      try {
        if (cfg.enabled && cfg.botToken && cfg.chatId && cfg.events?.[mine.event] !== false) await sendRaw(cfg, buildMessage(cfg, mine.type, mine.data, mine.link));
        await deleteDoc(ref);
      } catch (e) { console.warn('Telegram outbox:', e.message || e); }
    }
  } catch (e) { console.warn('Telegram outbox:', e.message || e); }
  finally { flushing = false; }
}
export function startTelegramOutbox() {
  if (!canSendTg()) return;
  flushTelegramOutbox();
  clearInterval(startTelegramOutbox.t);
  startTelegramOutbox.t = setInterval(flushTelegramOutbox, 120000);
}

// ---------------------------------------------------------------- settings card (School Settings page)
export async function renderTelegramSettings(el) {
  const c = await loadTelegram(true), ev = c.events || {};
  el.innerHTML = `
    <form class="card stack" id="tg-form">
      <div class="card-head"><h2>📣 Telegram notifications</h2>${c.enabled ? '<span class="badge b-green">On</span>' : '<span class="badge b-gray">Off</span>'}</div>
      <details class="tg-help"><summary><b>How to set up</b></summary><ol>
        <li>In Telegram, open <b>@BotFather</b>, send <code>/newbot</code> and follow the steps. Copy the <b>bot token</b> it gives you.</li>
        <li>Add the bot to your staff group (and make it an admin if the group only lets admins post).</li>
        <li>Send any message in the group, then click <b>Find group chat ID</b> below and choose your group.</li>
        <li>Tick the events to announce, save, and click <b>Send test message</b>.</li></ol>
        <p class="muted small">Only HR, managers, heads and evaluators can read the bot token. Events done by other staff are sent the next time one of them has the HR system open.</p></details>
      <label class="check"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Send notifications to Telegram</label>
      <label>Bot token<div class="input-row"><input name="botToken" type="password" autocomplete="off" value="${esc(c.botToken || '')}" placeholder="123456789:AA…" data-no-i18n>
        <button type="button" class="btn btn-sm" id="tg-show">Show</button></div></label>
      <div class="row">
        <label>Group chat ID<div class="input-row"><input name="chatId" value="${esc(c.chatId || '')}" placeholder="-100…" data-no-i18n>
          <button type="button" class="btn btn-sm" id="tg-find">Find group chat ID</button></div></label>
        <label>Topic ID <small class="muted">(optional, for groups with topics)</small><input name="threadId" value="${esc(c.threadId || '')}" data-no-i18n></label>
      </div>
      <div id="tg-chats"></div>
      <div class="row">
        <label>Message language<select name="lang">
          <option value="en" ${c.lang === 'en' || !c.lang ? 'selected' : ''}>English</option>
          <option value="km" ${c.lang === 'km' ? 'selected' : ''}>ខ្មែរ</option>
          <option value="both" ${c.lang === 'both' ? 'selected' : ''}>English + ខ្មែរ</option></select></label>
        <label>Link in messages<input name="appUrl" value="${esc(c.appUrl || location.origin)}" data-no-i18n></label>
      </div>
      <fieldset class="tg-events"><legend>Send a message when</legend>
        ${Object.entries(TG_EVENTS).map(([k, l]) => `<label class="check"><input type="checkbox" name="ev_${k}" ${ev[k] === false ? '' : 'checked'}> ${esc(l)}</label>`).join('')}
      </fieldset>
      <div class="btn-row"><button type="button" class="btn" id="tg-test">Send test message</button><button class="btn btn-primary">Save Telegram settings</button></div>
    </form>`;
  const f = $('#tg-form', el);
  const read = () => {
    const x = new FormData(f);
    return { enabled: x.get('enabled') === 'on', botToken: x.get('botToken').trim(), chatId: x.get('chatId').trim(), threadId: x.get('threadId').trim(),
      lang: x.get('lang'), appUrl: x.get('appUrl').trim(), events: Object.fromEntries(Object.keys(TG_EVENTS).map(k => [k, x.get('ev_' + k) === 'on'])) };
  };
  $('#tg-show', el).onclick = () => { const i = f.botToken; i.type = i.type === 'password' ? 'text' : 'password'; };
  $('#tg-find', el).onclick = async () => {
    const t = f.botToken.value.trim(); if (!t) return toast('Enter the bot token first.', 'err');
    try {
      const ups = await tgApi(t, 'getUpdates', {});
      const chats = new Map();
      for (const u of ups || []) { const ch = (u.message || u.my_chat_member || u.channel_post || u.edited_message)?.chat; if (ch && ch.type !== 'private') chats.set(ch.id, ch); }
      $('#tg-chats', el).innerHTML = chats.size ? `<div class="note"><span>Click your group</span>: ${[...chats.values()].map(ch =>
        `<button type="button" class="btn btn-sm" data-chat="${ch.id}" data-no-i18n>${esc(ch.title || ch.id)} (${ch.id})</button>`).join(' ')}</div>`
        : '<p class="note err-note">No group found. Add the bot to the group, send a message there, then try again.</p>';
      $$('[data-chat]', el).forEach(b => b.onclick = () => { f.chatId.value = b.dataset.chat; $('#tg-chats', el).innerHTML = ''; });
    } catch (e) { toast(`Telegram: ${e.message}`, 'err'); }
  };
  $('#tg-test', el).onclick = async () => {
    const cfg = read(); if (!cfg.botToken || !cfg.chatId) return toast('Enter the bot token and group chat ID first.', 'err');
    try { await sendRaw(cfg, buildMessage(cfg, 'test')); toast('Test message sent. Check your Telegram group.'); }
    catch (e) { toast(`Telegram: ${e.message}`, 'err'); }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const cfg = read();
    if (cfg.enabled && (!cfg.botToken || !cfg.chatId)) return toast('Enter the bot token and group chat ID first.', 'err');
    try { await setDoc(doc(db, 'settings', 'telegram'), { ...cfg, updatedAt: serverTimestamp(), updatedBy: state.profile.name }); cfgCache = null; toast('Telegram settings saved.'); renderTelegramSettings(el); }
    catch (err) { toast(errMsg(err), 'err'); }
  };
}
