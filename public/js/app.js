import {
  auth, db, useEmulators, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  createUserWithEmailAndPassword, sendPasswordResetEmail, loginEmailFor, doc, getDoc, getDocs, setDoc, updateDoc, collection, writeBatch, serverTimestamp
} from './firebase.js';
import { loadSchoolSettings, logoImg } from './views/settings.js';
import { state, can, roleName, yearOptions, BUILTIN_ROLES, school } from './state.js';
import { lang, toggleLang, setLang, startTranslator } from './i18n.js';
import { bellButton, initBell, refreshBell } from './notifications.js';
import { $, esc, toast, errMsg, fmtDate } from './ui.js';
import { seedDefaults } from './views/setup.js';
import { avatar, startPhotos } from './photos.js';
import { icon } from './icons.js';

const routes = {
  dashboard: () => import('./views/dashboard.js'),
  staff: () => import('./views/staff.js'),
  documents: () => import('./views/documents.js'),
  evaluations: () => import('./views/evaluations.js'),
  evaluation: () => import('./views/evaluation-form.js'),
  monthly: () => import('./views/monthly.js'),
  probation: () => import('./views/probation.js'),
  setup: () => import('./views/setup.js'),
  departments: () => import('./views/departments.js'),
  branches: () => import('./views/branches.js'),
  settings: () => import('./views/settings.js'),
  roles: () => import('./views/roles.js'),
  reports: () => import('./views/reports.js'),
  profile: () => import('./views/profile.js'),
  announcements: () => import('./views/announcements.js'),
  requests: () => import('./views/requests.js'),
  history: () => import('./views/history.js'),
  finance: () => import('./views/finance.js'),
  attendance: () => import('./views/attendance.js'),
  orgchart: () => import('./views/orgchart.js'),
  jobs: () => import('./views/jobs.js'),
  service: () => import('./views/service.js'),
  idcards: () => import('./views/idcards.js')
};

// Menu groups: one menu item, with tabs at the top of the page for the pages inside it.
const GROUPS = {
  hist: { icon: 'history', label: 'Staff history', tabs: [['history', 'history', 'Staff movements'], ['service', 'hourglass', 'Length of service']] },
  home: { icon: 'dashboard', label: 'Dashboard', tabs: [['dashboard', 'dashboard', 'Overview'], ['orgchart', 'orgchart', 'Organisation chart']] },
  kpi: { icon: 'clipboard', label: 'KPI & Evaluation', tabs: [['evaluations', 'clipboard', 'Evaluations'], ['monthly', 'calendar', 'Monthly KPI']] },
  people: { icon: 'users', label: 'Staff', tabs: [['staff', 'users', 'Staff list'], ['probation', 'sprout', 'Probation'], ['requests', 'file', 'Requests'], ['idcards', 'idcard', 'ID cards']] },
  config: { icon: 'settings', label: 'Settings', tabs: [['departments', 'building', 'Departments'], ['roles', 'lock', 'System Roles'], ['settings', 'palette', 'School Settings'], ['branches', 'school', 'Branches'], ['jobs', 'briefcase', 'Job descriptions']] }
};
const GROUP_OF = { evaluation: 'kpi', ...Object.fromEntries(Object.entries(GROUPS).flatMap(([g, x]) => x.tabs.map(([r]) => [r, g]))) };
function canSee(r) {
  return ({
    staff: can('viewStaff'), departments: can('manageDepartments'), roles: can('manageRoles'), settings: can('manageSettings'), branches: can('manageSettings'),
    probation: can('manageProbation') || can('viewProbation') || can('manageDeptEvaluations') || can('reviewAssigned') || state.profile?.employmentStatus === 'probation',
    setup: can('evaluationSetup'), jobs: can('manageStaff'), idcards: can('manageStaff'), service: can('viewStaff'), reports: can('viewReports'), history: can('viewStaff'), finance: can('viewSalary') || can('manageSalary'),
    attendance: can('viewAttendance') || can('manageAttendance')
  })[r] ?? true;
}
const groupTabs = g => GROUPS[g].tabs.filter(([r]) => canSee(r));
function navItems() {
  const items = [['@home'], ['announcements', 'megaphone', 'Announcements'], ['@kpi'], ['documents', 'folder', 'HR Documents'], ['@people'],
    ['setup', 'sliders', 'Evaluation Setup'], ['reports', 'chart', 'Reports'], ['@hist'], ['attendance', 'clock', 'Attendance'], ['finance', 'money', 'Finance'], ['@config'], ['profile', 'user', 'My Profile']];
  return items.flatMap(([r, i, l]) => {
    if (r[0] !== '@') return canSee(r) ? [[r, i, l, '']] : [];
    const g = r.slice(1), tabs = groupTabs(g);
    if (!tabs.length) return [];
    // only one page of the group is open to this person → show that page's own name
    return tabs.length === 1 ? [[tabs[0][0], tabs[0][1], tabs[0][2], g]] : [[tabs[0][0], GROUPS[g].icon, GROUPS[g].label, g]];
  });
}

state.year = localStorage.getItem('hr.year') || String(new Date().getFullYear());
startTranslator();

const langButton = () => `<button class="btn btn-ghost btn-sm lang-btn" id="lang" type="button" data-no-i18n
  title="${lang() === 'km' ? 'Switch to English' : 'ប្តូរទៅភាសាខ្មែរ'}">${lang() === 'km' ? 'EN' : 'ខ្មែរ'}</button>`;
// The language choice is saved on the person's profile, so it follows them to every device.
const saveLang = l => state.profile ? updateDoc(doc(db, 'users', state.profile.id), { lang: l }) : null;
document.addEventListener('click', e => { if (e.target.closest('#lang')) toggleLang(saveLang); });

// Loads the role list; HR Admins / role managers also create the built-in roles if they are missing.
async function loadRoles() {
  const snap = await getDocs(collection(db, 'roles'));
  state.roles = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
  if (!can('manageRoles')) return;
  for (const id of ['head', 'evaluator', 'finance', 'staff']) {
    if (state.roles[id]) continue;
    const { name, description, permissions } = BUILTIN_ROLES[id];
    const data = { name, description, permissions, builtin: true, updatedAt: serverTimestamp() };
    try { await setDoc(doc(db, 'roles', id), data); state.roles[id] = data; } catch (e) { console.warn(e); }
  }
}

let settingUp = false; // first-time setup reloads the page itself when done
let settingsLoaded = null;
onAuthStateChanged(auth, async user => {
  if (settingUp) return;
  await (settingsLoaded ??= loadSchoolSettings());
  state.user = user;
  state.profile = null;
  if (!user) return renderLogin();
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists() || !snap.data().active) {
      const sp = snap.exists() && snap.data().employmentStatus === 'suspended' ? snap.data().suspension || {} : null;
      if (sp) return renderBlocked(`Your account is suspended${sp.until ? ` until ${fmtDate(sp.until)}` : ''}. Please contact HR.`);
      return renderBlocked(snap.exists() ? 'Your account is inactive. Please contact HR.' :
        'Your login has no staff profile yet. Please contact HR.');
    }
    state.profile = { id: snap.id, ...snap.data() };
    if (state.profile.lang && state.profile.lang !== lang()) return setLang(state.profile.lang);
    await loadRoles();
    try { state.branches = await (await import('./views/branches.js')).loadBranches(); } catch { state.branches = []; }
    await (await import('./terms.js')).termsGate();
    if (state.profile?.id !== user.uid) return; // signed out on the terms page
    renderShell();
    import('./telegram.js').then(m => m.startTelegramOutbox()).catch(e => console.warn(e));
  } catch (e) {
    console.error(e);
    renderBlocked(errMsg(e));
  }
});

async function renderLogin() {
  let needsSetup = false;
  try { needsSetup = !(await getDoc(doc(db, 'meta', 'bootstrap'))).exists(); } catch (e) { console.warn(e); }
  $('#app').innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-lang">${langButton()}</div>
        <div class="brand-lg">${logoImg('logo-lg') || '🏫'}<div><h1>${esc(school().name)}</h1><p>${esc(school().subtitle)}</p></div></div>
        ${useEmulators ? '<p class="note">Test mode – connected to local Firebase emulators.</p>' : ''}
        ${needsSetup ? `
          <h2>First-time setup</h2>
          <p class="muted">Create the HR administrator account. This can only be done once.</p>
          <form id="setup-form" class="stack">
            <label>Full name<input name="name" required></label>
            <label>Email<input name="email" type="email" required autocomplete="username"></label>
            <label>Password<input name="password" type="password" minlength="6" required autocomplete="new-password"></label>
            <button class="btn btn-primary" type="submit">Create admin account</button>
          </form>` : `
          <h2>Sign in</h2>
          <form id="login-form" class="stack">
            <label>Email or Employee ID<input name="email" required autocomplete="username" autocapitalize="none" spellcheck="false"></label>
            <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
            <button class="btn btn-primary" type="submit">Sign in</button>
            <button class="link" type="button" id="forgot">Forgot password?</button>
            <a class="link small" href="/manual/" target="_blank" rel="noopener">📘 User Manual</a>
          </form>`}
      </div>
    </div>`;

  $('#login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { await signInWithEmailAndPassword(auth, loginEmailFor(f.get('email')), f.get('password')); }
    catch (err) { toast(errMsg(err), 'err'); }
  });
  $('#forgot')?.addEventListener('click', async () => {
    const email = $('#login-form [name=email]').value.trim();
    if (!email) return toast('Enter your email first.', 'err');
    if (!email.includes('@')) return toast('Staff who sign in with an Employee ID cannot reset the password by email. Please ask HR.', 'err');
    try { await sendPasswordResetEmail(auth, email); toast('Password reset email sent.'); }
    catch (err) { toast(errMsg(err), 'err'); }
  });
  $('#setup-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector('button'); btn.disabled = true;
    settingUp = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, f.get('email').trim(), f.get('password'));
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', cred.user.uid), {
        name: f.get('name').trim(), email: cred.user.email, role: 'admin', active: true,
        staffType: 'management', position: 'HR Administrator', department: 'Administration',
        employeeId: '', phone: '', startDate: '', evaluatorUid: '', createdAt: serverTimestamp()
      });
      batch.set(doc(db, 'meta', 'bootstrap'), { uid: cred.user.uid, createdAt: serverTimestamp() });
      await batch.commit();
      state.profile = { role: 'admin' };
      await seedDefaults(state.year);
      location.reload();
    } catch (err) {
      console.error(err); toast(errMsg(err), 'err'); btn.disabled = false;
      settingUp = false;
      if (auth.currentUser) await signOut(auth); // e.g. email taken: start over cleanly
    }
  });
}

function renderBlocked(msg) {
  $('#app').innerHTML = `<div class="auth-page"><div class="auth-card"><h2>Access not available</h2>
    <p>${esc(msg)}</p><button class="btn" id="out">Sign out</button></div></div>`;
  $('#out').onclick = () => signOut(auth);
}

function renderShell() {
  const p = state.profile;
  $('#app').innerHTML = `
    <header class="topbar no-print">
      <button class="icon-btn menu-btn" id="menu" aria-label="Menu">☰</button>
      <div class="brand">${logoImg('logo-sm') || '🏫'} <span>${esc(school().name)}</span></div>
      <div class="top-right">
        <label class="year-pick">Academic year
          <select id="year">${yearOptions().map(y => `<option ${y === state.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
        </label>
        ${bellButton()}
        ${langButton()}
        <span class="who"><a href="#/profile" title="My Profile" class="who-av">${avatar(p.id, p.name)}</a><span class="who-text">${esc(p.name)} <small>${esc(roleName(p.role))}</small></span></span>
        <button class="btn btn-ghost btn-sm" id="logout">Sign out</button>
      </div>
    </header>
    <div class="layout">
      <nav class="sidebar no-print" id="sidebar">
        ${navItems().map(([r, i, l, g]) => `<a href="#/${r}" ${g ? `data-group="${g}"` : `data-route="${r}"`}><span class="nav-ico">${icon(i)}</span>${l}</a>`).join('')}
        <a href="/manual/" target="_blank" rel="noopener" class="nav-help"><span class="nav-ico">${icon('help')}</span>User Manual</a>
      </nav>
      <main id="view" class="view"></main>
    </div>`;
  $('#logout').onclick = () => signOut(auth);
  $('#menu').onclick = () => $('#sidebar').classList.toggle('open');
  $('#year').onchange = e => { state.year = e.target.value; localStorage.setItem('hr.year', state.year); route(); refreshBell(); };
  route();
  initBell();
  startPhotos();
  // unread announcements badge on the menu
  import('./views/announcements.js').then(async m => {
    const n = m.unseen(await m.loadAnnouncements()).length;
    const a = document.querySelector('.sidebar a[data-route=announcements]');
    if (n && a && !location.hash.startsWith('#/announcements')) a.insertAdjacentHTML('beforeend', `<span class="nav-badge" data-for="announcements">${n}</span>`);
  }).catch(e => console.warn(e));
}

let routeToken = 0;
async function route() {
  if (!state.profile) return;
  let [name, ...args] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/');
  if (routes[name] && !canSee(name)) { name = 'dashboard'; args = []; history.replaceState(null, '', '#/dashboard'); }
  if (!routes[name]) name = 'dashboard';
  const loader = routes[name], group = GROUP_OF[name];
  document.querySelectorAll('.sidebar a').forEach(a =>
    a.classList.toggle('active', group ? a.dataset.group === group : a.dataset.route === name));
  $('#sidebar')?.classList.remove('open');
  const view = $('#view');
  if (!view) return; // layout not drawn yet (still signing in)
  const token = ++routeToken;
  const tabs = group ? groupTabs(group) : [];
  const active = name === 'evaluation' ? 'evaluations' : name;
  view.innerHTML = tabs.length > 1
    ? `<nav class="subtabs no-print">${tabs.map(([r, i, l]) => `<a href="#/${r}" class="${r === active ? 'on' : ''}">${icon(i)}${l}</a>`).join('')}</nav><div id="subview"><div class="loading">Loading…</div></div>`
    : '<div class="loading">Loading…</div>';
  const target = $('#subview') || view;
  try {
    const mod = await loader();
    if (token !== routeToken) return;
    await mod.render(target, ...args.map(decodeURIComponent));
  } catch (e) {
    console.error(e);
    if (token === routeToken) target.innerHTML = `<div class="card error">Error: ${esc(errMsg(e))}</div>`;
  }
}
window.addEventListener('hashchange', route);
export const rerender = route;
