'use strict';
/* Atlas Geo Mapping portal – front end (vanilla JS, no build step) */

const $app = document.getElementById('app');
const $modal = document.getElementById('modal');
const $toast = document.getElementById('toast');

const S = {
  me: null, settings: null, tab: null, month: null, staffUser: null,
  clockOffset: 0, clockTimer: null, pending: 0,
};

/* ---------------- helpers ---------------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function api(path, opts = {}) {
  // give up after 25s instead of waiting forever
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 25000);
  let res;
  try {
  res = await fetch(path, {
    signal: ctl.signal,
    method: opts.method || 'GET', credentials: 'same-origin',
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(document.hidden ? { 'X-App-Bg': '1' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'The server is not responding. Please try again.' : 'No connection to the server. Check your internet and try again.');
  } finally { clearTimeout(timer); }
  checkAppVersion(res.headers.get('x-app-version'));
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && path !== '/api/login') { S.me = null; renderLogin(); throw new Error(data.error || 'Please log in'); }
  if (res.status >= 500 && !(data && data.error)) throw new Error('The server had a problem. Please try again in a moment.');
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}
/** A new version was deployed: reload by itself when it is safe (not typing / recording), otherwise offer a button. */
function checkAppVersion(v) {
  if (!v) return;
  if (!S.appVer) { S.appVer = v; return; }
  if (v === S.appVer || S.updateShown) return;
  const recording = () => { const rb = document.getElementById('recBar'); return rb && !rb.classList.contains('hidden'); };
  const busy = () => (document.getElementById('txt')?.value || '').trim() || recording() || modalOpen();
  if (!busy()) { S.updateShown = true; location.reload(); return; }
  S.updateShown = true;
  const el = document.createElement('button'); el.className = 'update-pill'; el.textContent = '✨ New version – tap to update';
  el.onclick = () => location.reload(); document.body.appendChild(el);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me) fetch('/api/health', { cache: 'no-store' }).then((r) => checkAppVersion(r.headers.get('x-app-version'))).catch(() => {}); });
function toast(msg, err = false) {
  $toast.textContent = msg; $toast.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => $toast.classList.add('hidden'), 3200);
}
const tz = () => 'Asia/Karachi'; // always Pakistan time, whatever the phone/computer is set to
const now = () => Date.now() + S.clockOffset;
/** WhatsApp link that opens NORMAL WhatsApp (not Business) on Android; other phones use wa.me. */
function waLink(digits, text) {
  const q = `phone=${encodeURIComponent(digits)}${text ? `&text=${encodeURIComponent(text)}` : ''}`;
  if (/android/i.test(navigator.userAgent)) return `intent://send?${q}#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=${encodeURIComponent(`https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`)};end`;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
/** Hours: 11.3333 -> "11:20" (11 h 20 min). */
function fmtHM(h) {
  if (h === null || h === undefined || h === '') return '';
  const min = Math.round(Number(h) * 60);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
}
/** "11:20", "11h20", "11 20", "11.33", "11" -> decimal hours (null if empty, NaN if not readable). */
function parseHM(v) {
  const t = String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return null;
  let m;
  if ((m = t.match(/^(\d{1,5})\s*(?::|;|h|hrs?|hours?| )\s*(\d{1,2})\s*(?:m|mins?|minutes?)?$/))) return Number(m[2]) > 59 ? NaN : Number(m[1]) + Number(m[2]) / 60;
  if ((m = t.match(/^(\d{1,4})\s*(?:m|mins?|minutes?)$/))) return Number(m[1]) / 60;
  if ((m = t.match(/^(\d{1,5}(?:[.,]\d+)?|[.,]\d+)\s*(?:h|hrs?|hours?)?$/))) return Number(m[1].replace(',', '.'));
  return NaN;
}
// hours boxes: tidy to H:MM when you leave the box, red if it can't be read
document.addEventListener('focusout', (e) => {
  const el = e.target; if (!el.matches || !el.matches('input[data-hm]')) return;
  const h = parseHM(el.value);
  el.classList.toggle('bad-in', Number.isNaN(h));
  if (Number.isNaN(h)) toast('Type hours like 11:20 (11 h 20 min) or 11.33', true);
  else if (h !== null) { el.value = fmtHM(h); el.title = `${Math.floor(h)} h ${Math.round((h % 1) * 60)} min`; }
});
const HM_ATTR = 'type="text" data-hm autocomplete="off" placeholder="0:00"';
function fmtTime(ts) {
  if (!ts) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hour12: true }).format(ts).toUpperCase();
}
function hhmm(ts) {
  if (!ts) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ts);
}
function fmtDate(d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(Date.UTC(y, m - 1, dd));
}
function fmtMonth(m) { return fmtDate(m + '-01', { month: 'long', year: 'numeric' }); }
function t12(t) { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
const money = (n) => 'Rs ' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const dur = (min) => (min ? `${Math.floor(min / 60)}h ${min % 60}m` : '—');
const initials = (n) => n.split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase();
const num = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 1 });
function progress(done, target) {
  const pct = target ? Math.round((done / target) * 100) : 0;
  const cls = !target ? '' : pct >= 100 ? 'ok' : pct >= 75 ? 'warn' : 'bad';
  return `<div class="bar ${cls}"><span style="width:${Math.min(100, pct)}%"></span></div>`;
}
const pctText = (done, target) => (target ? `${Math.round((done / target) * 100)}%` : '—');
function workBlock(work, title) {
  if (!work || !work.length) return '';
  return work.map((w) => `<div style="margin-top:.6rem">
      <div class="row between"><b>${esc(title || w.name)}${title ? ` · ${esc(w.name)}` : ''}</b><span class="small"><b>${num(w.done)}</b> / ${num(w.target)} ${esc(w.unit)} · ${pctText(w.done, w.target)}</span></div>
      ${progress(w.done, w.target)}</div>`).join('');
}
const pill = (status, label) => `<span class="pill ${esc(status)}">${esc(label)}</span>`;
function curMonth() { return S.curMonth || (S.today ? S.today.slice(0, 7) : new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(now()).slice(0, 7)); }
/* Work months start on a fresh Monday (from Jan 2027): charts use the month's own list of dates from the server. */
const chartDays = (d) => (d.dates && d.dates.length ? d.dates.length : daysInMonthStr(d.month));
const chartDay = (d, date) => (d.dates && d.dates.length ? d.dates.indexOf(date) + 1 : Number(date.slice(8)));
const chartLabel = (d, i) => (d.dates && d.dates[i - 1] ? Number(d.dates[i - 1].slice(8)) : i);
function shiftMonth(m, n) { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return d.toISOString().slice(0, 7); }
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDER = [1, 2, 3, 4, 5, 6, 0]; // show Monday first
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const shiftHours = (d) => { const m = ((toMin(d.end) - toMin(d.start) + 1440) % 1440) || 1440; return `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}`; };
const shiftText = (d) => `${t12(d.start)} – ${t12(d.end)}${toMin(d.end) <= toMin(d.start) ? ' (next day)' : ''}`;
/** Short summary like "Mon–Fri · 9:00 AM – 6:00 PM" or "Custom: Mon, Tue, Sat". */
function scheduleSummary(sch) {
  if (!sch) return '';
  const on = ORDER.filter((i) => sch[i].on);
  if (!on.length) return 'No working days set';
  const same = on.every((i) => sch[i].start === sch[on[0]].start && sch[i].end === sch[on[0]].end);
  const idx = on.map((i) => ORDER.indexOf(i));
  const contiguous = idx.every((v, k) => k === 0 || v === idx[k - 1] + 1);
  const days = contiguous && on.length > 2 ? `${WD[on[0]]}–${WD[on[on.length - 1]]}` : on.map((i) => WD[i]).join(', ');
  return same ? `${days} · ${shiftText(sch[on[0]])}` : `${days} · custom hours`;
}
function scheduleEditor(sch) {
  return `<div class="sched">${ORDER.map((i) => `
    <div class="sched-row ${sch[i].on ? '' : 'off'}" data-day="${i}">
      <label class="sched-day"><input type="checkbox" data-k="on" ${sch[i].on ? 'checked' : ''}> ${WD[i]}</label>
      <span class="sched-h small muted">${sch[i].on ? shiftHours(sch[i]) : 'Off'}</span>
      <input type="time" data-k="start" value="${esc(sch[i].start)}" aria-label="${WD[i]} start">
      <input type="time" data-k="end" value="${esc(sch[i].end)}" aria-label="${WD[i]} end">
    </div>`).join('')}
    <button type="button" class="ghost sm" data-copy>Copy Monday's hours to all working days</button>
  </div>`;
}
function bindScheduleEditor(root) {
  const rows = () => [...root.querySelectorAll('.sched-row')];
  const refresh = (row) => {
    const on = row.querySelector('[data-k=on]').checked;
    row.classList.toggle('off', !on);
    row.querySelector('.sched-h').textContent = on ? shiftHours({ start: row.querySelector('[data-k=start]').value || '00:00', end: row.querySelector('[data-k=end]').value || '00:00' }) : 'Off';
  };
  rows().forEach((r) => r.querySelectorAll('input').forEach((x) => x.addEventListener('input', () => refresh(r))));
  root.querySelector('[data-copy]').onclick = () => {
    const mon = rows().find((r) => r.dataset.day === '1');
    rows().forEach((r) => { if (r.querySelector('[data-k=on]').checked) { r.querySelector('[data-k=start]').value = mon.querySelector('[data-k=start]').value; r.querySelector('[data-k=end]').value = mon.querySelector('[data-k=end]').value; refresh(r); } });
  };
}
function readSchedule(root) {
  const sch = [];
  root.querySelectorAll('.sched-row').forEach((r) => { sch[Number(r.dataset.day)] = { on: r.querySelector('[data-k=on]').checked, start: r.querySelector('[data-k=start]').value, end: r.querySelector('[data-k=end]').value }; });
  return sch;
}

function openModal(html, onMount, kind = '') {
  S.modalKind = kind;
  $modal.innerHTML = `<div class="sheet">${html}</div>`;
  $modal.classList.remove('hidden');
  $modal.onclick = (e) => { if (e.target === $modal) closeModal(); };
  onMount && onMount($modal.querySelector('.sheet'));
}
function closeModal() { $modal.classList.add('hidden'); $modal.innerHTML = ''; S.modalKind = ''; }
const modalOpen = () => !$modal.classList.contains('hidden');
function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
async function withBtn(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
}
/** Work months start on a fresh Monday from Jan 2027 (Dec 2026 runs to Sun 3 Jan): the dates a month covers. */
function workMonthStart(m) { const first = new Date(m + '-01T00:00:00Z'); if (m < '2027-01') return first; const wd = first.getUTCDay(); return new Date(first.getTime() + ((8 - wd) % 7) * 864e5); }
function workMonthRange(m) {
  if (m < '2026-12') return '';
  const s0 = workMonthStart(m), e0 = new Date(workMonthStart(shiftMonth(m, 1)).getTime() - 864e5);
  const f = (d) => d.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  return `${f(s0)} – ${f(e0)}`;
}
function monthPicker(id) {
  return `<div class="row" style="gap:.4rem">
    <button class="secondary sm" data-mp="${id}" data-d="-1" aria-label="Previous month">‹</button>
    <b style="min-width:9.5rem;text-align:center;line-height:1.1">${esc(fmtMonth(S.month))}${workMonthRange(S.month) ? `<br><span class="small muted" style="font-weight:400">${esc(workMonthRange(S.month))}</span>` : ''}</b>
    <button class="secondary sm" data-mp="${id}" data-d="1" aria-label="Next month">›</button></div>`;
}
function bindMonthPicker(root, rerender) {
  root.querySelectorAll('[data-mp]').forEach((b) => b.onclick = () => { S.month = shiftMonth(S.month, Number(b.dataset.d)); rerender(); });
}

/* ---------------- loading animation (small pin dropping on contour lines) ---------------- */
function loaderHTML(text = 'Loading…') {
  return `<div class="loader" role="status"><svg viewBox="0 0 64 64" aria-hidden="true">
    <path class="contour c1" d="M4 43c9-5.5 17-6 25-2.2s17 4.3 31-2.6"/><path class="contour c2" d="M4 51.5c9-4.6 17-5 25-1.6s17 3.6 31-2.2"/>
    <ellipse class="ripple" cx="32" cy="50.2" rx="6.5" ry="1.9"/>
    <g class="pin"><path d="M32 8.5c-8.6 0-15.5 6.7-15.5 15.1C16.5 34.5 32 49.5 32 49.5S47.5 34.5 47.5 23.6C47.5 15.2 40.6 8.5 32 8.5z"/><circle cx="32" cy="23.6" r="7.4" fill="#fff"/></g>
  </svg><span>${esc(text)}</span></div>`;
}

/* ---------------- boot / login ---------------- */
async function boot() {
  const minSplash = new Promise((r) => setTimeout(r, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900));
  let me = null;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch('/api/me', { credentials: 'same-origin', signal: ctl.signal }); clearTimeout(t);
    if (r.ok) me = await r.json();
  } catch { /* offline, slow or not logged in: show the sign-in page */ }
  await minSplash;
  const sp = document.querySelector('.splash');
  if (sp) { sp.classList.add('out'); await new Promise((r) => setTimeout(r, 250)); }
  if (me) { setMe(me); renderShell(); } else renderLogin();
}
function setMe(r) {
  S.me = r.user; S.settings = r.settings; S.today = r.today;
  S.clockOffset = r.serverTime - Date.now();
  S.curMonth = r.month || r.today.slice(0, 7); S.month = S.curMonth;
  S.perms = r.perms || {};
  S.tab = isMgr() ? 'dashboard' : 'today';
  routeFromHash();
}
const TRAINER_TAB = ['trainer', '🗣', 'English'];
const withTrainer = (t) => (S.me?.trainer ? [...t.slice(0, -1), TRAINER_TAB, t[t.length - 1]] : t);
const currentTabs = () => withTrainer(isOwner() ? OWNER_TABS : S.me.role === 'admin' ? adminTabs() : USER_TABS.filter(([k]) => !(S.me.noAttendance && k === 'leave')));
/** Read "#tab/extra" from the address so a refresh or the Back button keeps you where you were. */
function routeFromHash() {
  const [tab, extra] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  if (!S.me || !tab) return;
  if (!currentTabs().some(([k]) => k === tab)) return;
  S.tab = tab;
  S.staffUser = tab === 'staff' && extra ? extra : null;
  S.chatGroup = tab === 'chat' && extra ? extra : null;
  if (tab === 'owner') S.ownerSub = extra || S.ownerSub || 'money';
}
function writeHash() {
  const extra = S.tab === 'staff' ? S.staffUser : S.tab === 'owner' ? S.ownerSub : S.tab === 'chat' ? S.chatGroup : null;
  const h = '#' + [S.tab, extra].filter(Boolean).map(encodeURIComponent).join('/');
  if (location.hash !== h) history.pushState(null, '', h);
}
window.addEventListener('popstate', () => { if (!S.me) return; const before = S.tab; routeFromHash(); if (S.tab !== before) renderShell(); else renderView(); });
function adminTabs() {
  const t = ADMIN_TABS.filter(([k]) => k !== 'projects' || can('projects')); // projects are owner-only unless allowed
  if (can('expenses')) t.splice(t.length - 1, 0, ['expenses', '💸', 'Expenses']);
  return t;
}
const isMgr = () => S.me && (S.me.role === 'admin' || S.me.role === 'owner');
const isOwner = () => S.me && S.me.role === 'owner';
const can = (perm) => isOwner() || !!(S.perms && S.perms[perm]);

function renderLogin() {
  clearInterval(S.clockTimer); clearInterval(S.chatPoll); clearInterval(S.chatBadgeTimer); S.chatBadgeTimer = null; stopReminders();
  document.getElementById('chatHead')?.remove(); document.getElementById('chatPanel')?.remove(); document.getElementById('chZone')?.remove();
  document.title = 'Sign in · Atlas Geo Mapping';
  $app.innerHTML = `
  <div class="login-wrap"><div class="login">
    <div class="brand"><img class="logo" src="/icon.svg" alt=""><h1>Atlas Geo Mapping</h1><div style="opacity:.85">Projects · Work · Attendance</div></div>
    <form class="card" id="loginForm" autocomplete="on">
      <h2>Sign in</h2>
      <label for="u">Username</label>
      <input id="u" name="username" autocomplete="username" autocapitalize="none" required>
      <label for="p">Password</label>
      <input id="p" name="password" type="password" autocomplete="current-password" required>
      <div class="error" id="loginErr"></div>
      <button class="block" style="margin-top:.5rem">Sign in</button>
    </form>
  </div></div>`;
  const f = document.getElementById('loginForm');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = f.querySelector('button');
    btn.disabled = true;
    try {
      await api('/api/login', { method: 'POST', body: formData(f) });
      setMe(await api('/api/me'));
      renderShell();
    } catch (err) { document.getElementById('loginErr').textContent = err.message; }
    finally { btn.disabled = false; }
  };
}
async function logout() {
  try { const sub = await getPushSub(); if (sub) { await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }); await sub.unsubscribe(); } } catch {}
  try { await api('/api/logout', { method: 'POST' }); } catch {}
  radioStop(); if (V.joined) voiceLeave();
  S.me = null; history.replaceState(null, '', location.pathname); renderLogin();
}

/* =================================================================== */
/* RADIO: live Pakistani stations from the free                         */
/* Radio Browser directory. Keeps playing while you switch tabs or lock */
/* the phone (lock-screen controls via Media Session).                  */
/* =================================================================== */
const RADIO = { audio: null, station: null, list: null, loading: false, status: '' };
const RADIO_APIS = ['https://all.api.radio-browser.info', 'https://de1.api.radio-browser.info', 'https://de2.api.radio-browser.info', 'https://fi1.api.radio-browser.info', 'https://nl1.api.radio-browser.info'];
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
async function radioFetch(path) {
  for (const base of RADIO_APIS) {
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(base + path, { signal: ctl.signal }); clearTimeout(t);
      if (r.ok) return await r.json();
    } catch {}
  }
  throw new Error('Could not reach the radio directory. Check the internet and try again.');
}
async function radioStations(force) {
  const cached = lsGet('radioList', null);
  if (!force && RADIO.list) return RADIO.list;
  if (!force && cached && Date.now() - cached.at < 3 * 86400000) return (RADIO.list = cached.list);
  try {
    const raw = await radioFetch('/json/stations/bycountrycodeexact/PK?hidebroken=true&order=clickcount&reverse=true&limit=300');
    const seen = new Set(); let list = [];
    for (const x of raw) {
      const url = x.url_resolved || x.url; const key = (x.name || '').trim().toLowerCase();
      if (!url || !key || seen.has(key)) continue; seen.add(key);
      list.push({ id: x.stationuuid, name: x.name.trim(), url, logo: x.favicon || '', city: x.state || '', tags: (x.tags || '').split(',').slice(0, 3).join(', '), codec: x.codec, kbps: x.bitrate, secure: url.startsWith('https:') });
    }
    // the app is https, so phones only play https streams; keep plain-http ones only if nothing else is available
    const sec = list.filter((x) => x.secure); if (sec.length >= 5) list = sec;
    lsSet('radioList', { at: Date.now(), list });
    return (RADIO.list = list);
  } catch (e) { if (cached) return (RADIO.list = cached.list); throw e; }
}
function radioEl() {
  if (RADIO.audio) return RADIO.audio;
  const a = new Audio(); a.preload = 'none';
  const set = (st) => { RADIO.status = st; radioBar(); radioPanelRefresh(); S.onRadio?.(); };
  a.addEventListener('playing', () => set('playing'));
  a.addEventListener('waiting', () => set('loading'));
  a.addEventListener('pause', () => { if (RADIO.status !== 'error') set(RADIO.station ? 'paused' : ''); });
  a.addEventListener('error', () => { if (RADIO.station) { set('error'); toast(`📻 ${RADIO.station.name} is not working right now – try another station`, true); } });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => radioResume());
    navigator.mediaSession.setActionHandler('pause', () => a.pause());
    navigator.mediaSession.setActionHandler('stop', () => radioStop());
  }
  return (RADIO.audio = a);
}
function radioPlay(st, groupId = null) {
  const a = radioEl();
  RADIO.station = st; RADIO.groupId = groupId; RADIO.status = 'loading';
  lsSet('radioLast', st);
  a.src = st.url; a.play().catch((e) => { if (e && e.name === 'NotAllowedError' && RADIO.station === st) { RADIO.status = 'blocked'; radioBar(); S.onRadio?.(); } });
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: st.name, artist: 'Pakistan radio · Atlas Geo Mapping', artwork: st.logo ? [{ src: st.logo }] : [{ src: '/icon.svg' }] });
  fetch(`${RADIO_APIS[0]}/json/url/${st.id}`).catch(() => {}); // tells the directory the station was played (keeps the list well ranked)
  radioBar(); radioPanelRefresh();
}
function radioResume() { if (!RADIO.station) return; const a = radioEl(); a.src = RADIO.station.url; a.play().catch((e) => { if (e && e.name === 'NotAllowedError') { RADIO.status = 'blocked'; radioBar(); S.onRadio?.(); } }); RADIO.status = 'loading'; radioBar(); radioPanelRefresh(); }
function radioStop() {
  if (RADIO.audio) { RADIO.audio.pause(); RADIO.audio.removeAttribute('src'); RADIO.audio.load(); }
  RADIO.station = null; RADIO.groupId = null; RADIO.status = ''; radioBar(); radioPanelRefresh(); S.onRadio?.();
}
/* Company radio: ONE station for everyone. Nobody hears it until they tap Listen (= unmute);
   while you listen, your phone follows when anyone changes it. Mute = stop for me only. */
function sharedRadioSync(state) {
  if (!S.me || !state) return;
  S.radioState = state;
  if (RADIO.groupId === 'shared') {
    if (!state.station) { radioStop(); toast('📻 The radio was turned off'); }
    else if (RADIO.station?.url !== state.station.url) { radioPlay({ ...state.station }, 'shared'); toast(`📻 ${state.station.byName} changed the radio to ${state.station.name}`); }
  }
  paintRadioStrips();
}
const groupRadioMute = () => { radioStop(); };
function radioStripHTML() {
  const gr = S.radioState || { station: null, locked: false };
  const mgr = S.me.role === 'owner' || S.me.role === 'admin';
  const st = gr.station, mine = st && RADIO.groupId === 'shared' && RADIO.station?.url === st.url;
  const on = mine && (RADIO.status === 'playing' || RADIO.status === 'loading');
  const canSet = !gr.locked || mgr;
  return `<span class="gr-ico ${mine && RADIO.status === 'playing' ? 'live' : ''}">📻</span>
    <div class="gr-txt">${st ? `<b>${esc(st.name)}</b><small>${st.changed ? 'Changed' : 'Started'} by ${esc(st.byName)}${gr.locked ? ` · 🔒 ${esc(gr.lockedByName || '')}` : ''}</small>`
      : `<b class="muted">Radio is off</b><small>${gr.locked ? `🔒 locked by ${esc(gr.lockedByName || '')}` : canSet ? 'Start a station for everyone' : ''}</small>`}</div>
    ${st ? (on ? `<button class="sm secondary" data-rs="mute" title="Mute for me" aria-label="Mute for me">${RADIO.status === 'loading' ? '⏳' : '🔇'}</button>`
      : '<button class="sm" data-rs="listen" title="Unmute: listen with everyone">🔊 Listen</button>') : ''}
    ${canSet ? `<button class="ghost sm" data-rs="set" title="${st ? 'Change the station for everyone' : 'Start the radio'}">${st ? '🔁' : '▶️ Start'}</button>` : ''}
    ${st && canSet ? '<button class="ghost sm" data-rs="off" title="Turn the radio off for everyone" aria-label="Turn off">⏹</button>' : ''}
    ${mgr ? `<button class="ghost sm" data-rs="lock" title="${gr.locked ? 'Unlock: everyone can change it' : 'Lock: only owner/admin can change it'}">${gr.locked ? '🔒' : '🔓'}</button>` : ''}`;
}
function paintRadioStrips() { if (!S.me) return; document.querySelectorAll('[data-radio-strip]').forEach((el) => { el.innerHTML = radioStripHTML(); }); }
S.onRadio = paintRadioStrips;
async function radioPut(body) {
  try { sharedRadioSyncQuiet(await api('/api/radio', { method: 'PUT', body })); } catch (err) { toast(err.message, true); }
}
function sharedRadioSyncQuiet(state) { S.radioState = state; paintRadioStrips(); }
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rs]'); if (!b || !S.me) return;
  const gr = S.radioState || {};
  const act = b.dataset.rs;
  if (act === 'listen' && gr.station) return radioPlay({ ...gr.station }, 'shared');
  if (act === 'mute') return groupRadioMute();
  if (act === 'set') return radioPanel(async (pickSt) => { await radioPut({ station: pickSt }); if (S.radioState?.station) radioPlay({ ...S.radioState.station }, 'shared'); });
  if (act === 'off') { if (!confirm('Turn the radio off for everyone?')) return; await radioPut({ station: null }); if (RADIO.groupId === 'shared') radioStop(); return; }
  if (act === 'lock') { await radioPut({ locked: !gr.locked }); toast(S.radioState?.locked ? '🔒 Only owner/admin can change the radio now' : '🔓 Everyone can change the radio'); }
});
function radioModal() {
  openModal(`<div class="row between"><h2 style="margin:0">📻 Radio</h2><button class="ghost sm" id="rmClose">Close</button></div>
    <p class="small muted">One radio for everyone. Tap 🔊 Listen to hear it on this phone; 🔇 mutes only you.</p>
    <div class="g-radio card" data-radio-strip></div>`, (m) => { m.querySelector('#rmClose').onclick = closeModal; paintRadioStrips(); }, 'radioStrip');
  api('/api/radio').then(sharedRadioSyncQuiet).catch(() => {});
}
function radioToggle() {
  if (RADIO.groupId && RADIO.status !== 'blocked') return groupRadioMute(); if (!RADIO.station) return; if (RADIO.status === 'playing' || RADIO.status === 'loading') RADIO.audio.pause(); else radioResume(); }
// small "now playing" bar above the bottom tabs
function radioBar() {
  let bar = document.getElementById('radioBar');
  if (!RADIO.station || !S.me) { bar?.remove(); if (document.body.classList.contains('radio-on')) { document.body.classList.remove('radio-on'); const h = document.getElementById('chatHead'); if (h) chatHeadPlace(h); } return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'radioBar'; bar.className = 'radio-bar'; document.body.appendChild(bar); }
  if (!document.body.classList.contains('radio-on')) { document.body.classList.add('radio-on'); const h = document.getElementById('chatHead'); if (h) chatHeadPlace(h); }
  const st = RADIO.status, on = st === 'playing' || st === 'loading';
  const grp = RADIO.groupId === 'shared' ? { name: 'Company radio' } : null;
  const sub = st === 'loading' ? 'Connecting…' : st === 'blocked' ? 'Tap ▶️ to join' : st === 'playing' ? '● Live' : st === 'error' ? 'Not working right now' : 'Paused';
  bar.innerHTML = `<button class="rb-main" data-rb="open"><span class="rb-ico ${st === 'playing' ? 'live' : ''}">📻</span><span class="rb-txt"><b>${esc(RADIO.station.name)}</b><small>${grp ? `${esc(grp.name)} · ` : ''}${sub}</small></span></button>
    ${RADIO.groupId
      ? `${st === 'blocked' ? '<button class="rb-btn" data-rb="toggle" aria-label="Play">▶️</button>' : ''}<button class="rb-btn" data-rb="mute" aria-label="Mute group radio" title="Mute for me">🔇</button>`
      : `<button class="rb-btn" data-rb="toggle" aria-label="${on ? 'Pause' : 'Play'}">${on ? '⏸' : '▶️'}</button><button class="rb-btn" data-rb="stop" aria-label="Stop">⏹</button>`}`;
  bar.onclick = (e) => { const b = e.target.closest('[data-rb]'); if (!b) return;
    const act = b.dataset.rb;
    if (act === 'open') { if (S.me.role !== 'user') return radioModal(); S.tab = 'chat'; S.chatGroup = null; S.staffUser = null; return renderShell(); }
    if (act === 'toggle') return RADIO.status === 'blocked' ? radioResume() : radioToggle();
    if (act === 'mute') { groupRadioMute(); return toast('🔇 Muted for you – tap 🔊 Listen in Chat to hear it again'); }
    radioStop(); };
}
function radioPanelRefresh() { if (S.modalKind === 'radio') radioPanelPaint(); if (S.modalKind === 'radioStrip' || document.querySelector('[data-radio-strip]')) paintRadioStrips(); }
function radioPanelPaint() {
  const m = $modal.querySelector('.sheet'); if (!m) return;
  const q = (RADIO.q || '').toLowerCase(), favs = lsGet('radioFavs', []);
  const list = (RADIO.list || []).filter((x) => !q || `${x.name} ${x.city} ${x.tags}`.toLowerCase().includes(q));
  list.sort((a, b) => favs.includes(b.id) - favs.includes(a.id));
  const box = m.querySelector('#rList');
  box.innerHTML = RADIO.loading ? loaderHTML('Finding Pakistani stations…')
    : RADIO.err ? `<div class="notice bad">${esc(RADIO.err)}</div>`
    : !list.length ? '<p class="muted">No station matches.</p>'
    : list.map((x) => { const cur = RADIO.station?.id === x.id;
      return `<div class="r-item ${cur ? 'cur' : ''}"><button class="r-play" data-play="${x.id}">
        ${x.logo ? `<img src="${esc(x.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'r-noimg',textContent:'📻'}))">` : '<span class="r-noimg">📻</span>'}
        <span class="r-name"><b>${esc(x.name)}</b><small>${esc([x.city, x.tags].filter(Boolean).join(' · ') || 'Pakistan')}</small></span>
        <span class="r-state">${cur ? (RADIO.status === 'playing' ? '🔊' : RADIO.status === 'loading' ? '⏳' : RADIO.status === 'error' ? '⚠️' : '⏸') : '▶️'}</span></button>
        <button class="r-fav" data-fav="${x.id}" aria-label="Favourite">${favs.includes(x.id) ? '⭐' : '☆'}</button></div>`; }).join('');
  m.querySelector('#rNow').innerHTML = RADIO.pick ? '<span class="muted">Tap a station to set it for the whole group.</span>' : RADIO.station ? `Now: <b>${esc(RADIO.station.name)}</b> <button class="ghost sm" id="rStop">⏹ Stop</button>` : '<span class="muted">Tap a station to play. It keeps playing while you use the app.</span>';
  m.querySelector('#rStop')?.addEventListener('click', radioStop);
}
async function radioPanel(pick) {
  RADIO.pick = typeof pick === 'function' ? pick : null;
  openModal(`<div class="row between"><h2 style="margin:0">📻 ${RADIO.pick ? 'Pick the group station' : 'Pakistan radio'}</h2><button class="ghost sm" id="rClose">Close</button></div>
    <div class="small" id="rNow" style="margin:.5rem 0"></div>
    <div class="row" style="gap:.4rem;flex-wrap:nowrap"><input id="rQ" placeholder="Search: FM 100, Lahore, news, music…" value="${esc(RADIO.q || '')}"><button class="secondary sm" id="rRe" title="Refresh list">↻</button></div>
    <div id="rList" class="r-list"></div>`, (m) => {
    m.querySelector('#rClose').onclick = closeModal;
    m.querySelector('#rQ').oninput = (e) => { RADIO.q = e.target.value; radioPanelPaint(); };
    m.querySelector('#rRe').onclick = () => load(true);
    m.querySelector('#rList').onclick = (e) => {
      const f = e.target.closest('[data-fav]');
      if (f) { const favs = lsGet('radioFavs', []); const i = favs.indexOf(f.dataset.fav); i >= 0 ? favs.splice(i, 1) : favs.push(f.dataset.fav); lsSet('radioFavs', favs); return radioPanelPaint(); }
      const b = e.target.closest('[data-play]'); if (!b) return;
      const st = RADIO.list.find((x) => x.id === b.dataset.play);
      if (RADIO.pick) { const f = RADIO.pick; RADIO.pick = null; closeModal(); return f(st); }
      if (RADIO.station?.id === st.id && RADIO.status !== 'error') radioToggle(); else radioPlay(st);
    };
  }, 'radio');
  const load = async (force) => {
    RADIO.loading = true; RADIO.err = ''; radioPanelPaint();
    try { await radioStations(force); } catch (e) { RADIO.err = e.message; }
    RADIO.loading = false; radioPanelPaint();
  };
  load(false);
}

/* ---------------- shell ---------------- */
const USER_TABS = [['today', '⏱', 'Today'], ['chat', '💬', 'Chat'], ['team', '📈', 'Team'], ['leave', '📝', 'Leave'], ['history', '📅', 'My log'], ['account', '👤', 'Account']];
const OWNER_TABS = [['dashboard', '📊', 'Home'], ['owner', '👑', 'Owner'], ['chat', '💬', 'Chat'], ['markups', '🎯', 'Work'], ['projects', '📁', 'Projects'], ['staff', '👥', 'Staff'], ['leaves', '📝', 'Leaves'], ['settings', '⚙️', 'Settings']];
// sections inside the owner's tab (one shown at a time)
const ADMIN_TABS = [['dashboard', '📊', 'Dashboard'], ['chat', '💬', 'Chat'], ['leaves', '📝', 'Leaves'], ['markups', '🎯', 'Daily work'], ['projects', '📁', 'Projects'], ['staff', '👥', 'Staff'], ['settings', '⚙️', 'Settings']];

function renderShell() {
  document.title = 'Atlas Geo Mapping';
  const tabs = currentTabs();
  if (!tabs.some(([k]) => k === S.tab)) S.tab = tabs[0][0];
  $app.innerHTML = `
    <header class="topbar">
      <img class="logo" src="/icon.svg" alt="">
      <div class="title">${esc(S.settings.companyName)}<small>${esc(S.me.name)}${S.me.role === 'user' ? ' · Staff' : ''}</small></div>
      ${S.me.role !== 'user' ? '<button class="sm radio-btn" id="radioBtn" aria-label="Radio" title="Radio">📻</button>' : ''}
      <button class="sm" id="logoutBtn">Log out</button>
    </header>
    <nav class="tabs ${tabs.length > 6 ? 'many' : ''}">${tabs.map(([k, i, l]) => `<button data-tab="${k}" class="${S.tab === k ? 'active' : ''}"><span class="ico">${i}</span><span>${l}</span>${k === 'leaves' ? '<span class="badge hidden" id="leaveBadge"></span>' : ''}${k === 'markups' ? '<span class="badge hidden" id="reportBadge"></span>' : ''}${k === 'chat' ? '<span class="badge hidden" id="chatBadge"></span>' : ''}</button>`).join('')}</nav>
    <main id="view"></main>`;
  document.getElementById('logoutBtn').onclick = logout;
  document.getElementById('radioBtn')?.addEventListener('click', radioModal);
  radioBar();
  $app.querySelectorAll('[data-tab]').forEach((b) => b.onclick = () => { S.tab = b.dataset.tab; S.staffUser = null; S.chatGroup = null; renderShell(); });
  renderView();
  startReminders();
  startChatBadge();
  swReg(); // keep the background worker installed/updated on every visit
  setTimeout(askForNotifications, 1200);
}

/* =================================================================== */
/* PHONE NOTIFICATIONS (web push)                                       */
/* =================================================================== */
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
async function swReg() {
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('/sw.js'); } catch { return null; }
}
async function getPushSub() {
  const reg = await swReg();
  return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
}
const b64ToBytes = (b64) => { const p = '='.repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
/** Ask permission (must be called from a tap) and register this phone with the server. */
async function enablePush() {
  if (!pushSupported()) throw new Error('This browser cannot receive notifications');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked — allow them in the browser settings for this site' : 'Notifications were not allowed');
  const reg = await swReg();
  await navigator.serviceWorker.ready;
  const { publicKey } = await api('/api/push/key', { method: 'POST' });
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  return true;
}
/** Is this phone registered for notifications? (re-sends the subscription so the server always has it) */
async function pushStatus() {
  if (!pushSupported()) return isIOS() && !isStandalone() ? 'ios-home' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'ask';
  const sub = await getPushSub();
  if (!sub) return 'ask';
  try { await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } }); } catch {}
  return 'on';
}
async function askForNotifications(force = false) {
  if (!S.me || (isOwner() && !force)) return;
  const st = await pushStatus();
  if (st === 'on' || st === 'unsupported') return;
  let later = false; try { later = sessionStorage.getItem('notifLater') === '1'; } catch {}
  if (later && !force) return;
  if (modalOpen() && !force) { setTimeout(askForNotifications, 5000); return; }
  const who = isMgr()
    ? 'late punch-ins, forgotten punch-outs, leave requests and reminders to update daily work'
    : 'your shift start, punch-in/out reminders, hourly work progress, count updates and leave decisions (nothing on your leave or off days)';
  openModal(`
    <h2>🔔 Turn on notifications</h2>
    <p>Get alerts on this phone even when the portal is closed: ${who}.</p>
    ${st === 'ios-home' ? `<div class="notice warn">On iPhone: tap <b>Share</b> <span aria-hidden="true">⎋</span> → <b>Add to Home Screen</b>, then open the portal from the home-screen icon and tap Allow there.</div>`
      : st === 'denied' ? `<div class="notice bad">Notifications are blocked for this site. Open the browser's site settings (🔒 next to the address) → Notifications → <b>Allow</b>, then reload.</div>`
      : '<p class="small muted">Tap <b>Allow</b> below, then <b>Allow</b> again when the phone asks.</p>'}
    <div class="error" id="nErr"></div>
    <div class="grid">
      ${st === 'ask' ? '<button id="nAllow">Allow notifications</button>' : ''}
      <button class="ghost" id="nLater">Later</button>
    </div>`, (m) => {
    m.querySelector('#nLater').onclick = () => { try { sessionStorage.setItem('notifLater', '1'); } catch {} closeModal(); };
    m.querySelector('#nAllow')?.addEventListener('click', (e) => withBtn(e.target, async () => {
      try { await enablePush(); closeModal(); toast('🔔 Notifications are on for this phone'); if (S.tab === 'account' || S.tab === 'settings') renderView(); }
      catch (err) { m.querySelector('#nErr').textContent = err.message; }
    }));
  }, 'notif');
}
/* ---------- text size (saved on this phone) ---------- */
const FONT_STEPS = [0.85, 0.92, 1, 1.1, 1.2, 1.32, 1.45, 1.6];
function getFontScale() { try { const v = Number(localStorage.getItem('fontScale')); return FONT_STEPS.includes(v) ? v : 1; } catch { return 1; } }
function applyFontScale(v) { document.documentElement.style.setProperty('--fs', v); }
applyFontScale(getFontScale());
function textSizeCard() {
  const v = getFontScale(), i = FONT_STEPS.indexOf(v);
  return `<div class="card"><h2>🔠 Text size</h2>
    <div class="row between fs-row">
      <button class="secondary fs-btn" data-fs="-1" ${i === 0 ? 'disabled' : ''} aria-label="Smaller text"><span style="font-size:.85rem">A</span>−</button>
      <div class="fs-mid"><b data-fs-val>${Math.round(v * 100)}%</b><div class="small muted">This is how text looks</div></div>
      <button class="secondary fs-btn" data-fs="1" ${i === FONT_STEPS.length - 1 ? 'disabled' : ''} aria-label="Larger text"><span style="font-size:1.2rem">A</span>+</button>
    </div>
    <button class="ghost sm" data-fs="0" ${v === 1 ? 'disabled' : ''}>Reset to normal</button></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-fs]'); if (!b) return;
  const d = Number(b.dataset.fs), i = FONT_STEPS.indexOf(getFontScale());
  const v = d === 0 ? 1 : FONT_STEPS[Math.max(0, Math.min(FONT_STEPS.length - 1, i + d))];
  try { localStorage.setItem('fontScale', String(v)); } catch {}
  applyFontScale(v);
  const card = b.closest('.card'); if (card) card.outerHTML = textSizeCard();
});
async function notifCard() {
  const st = await pushStatus();
  const label = { on: '✅ On for this phone', ask: 'Off', denied: '⛔ Blocked in browser settings', 'ios-home': 'iPhone: add to Home Screen first', unsupported: 'Not supported in this browser' }[st];
  return `<div class="card"><h2>🔔 Notifications</h2><div class="row between"><span>${label}</span>
    ${st === 'on' ? '' : '<button class="sm" data-notif>Turn on</button>'}</div></div>`;
}

/* =================================================================== */
/* REMINDER POP-UPS                                                     */
/*  - admin: staff not punched in X min after shift start               */
/*  - staff: every hour of the shift, work done / left today            */
/* =================================================================== */
function stopReminders() { clearInterval(S.remindTimer); clearTimeout(S.remindFirst); S.remindTimer = null; }
function startReminders() {
  if (S.remindTimer || isOwner()) return; // the owner doesn't get the day-to-day reminders
  const fn = S.me.role === 'admin' ? checkLateAlerts : checkHourly;
  S.remindFirst = setTimeout(fn, 2500);
  S.remindTimer = setInterval(fn, 60000);
}
function systemNotify(title, body) {
  try { navigator.vibrate?.([150, 80, 150]); } catch {}
  try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: '/icon.svg', tag: title }); } catch {}
}
function notifyButton() {
  if (!('Notification' in window) || Notification.permission !== 'default') return '';
  return '<button type="button" class="ghost sm" id="enableNotif">🔔 Also notify me when this app is in the background</button>';
}
function bindNotifyButton(m) {
  m.querySelector('#enableNotif')?.addEventListener('click', async (e) => { try { await Notification.requestPermission(); } catch {} e.target.remove(); });
}

async function checkLateAlerts() {
  if (!S.me || S.me.role !== 'admin') return;
  if (modalOpen() && S.modalKind !== 'late') return; // don't interrupt something the admin is doing
  if (S.tab === 'markups' && document.activeElement && document.activeElement.matches('input, select, textarea')) return; // typing counts
  let r;
  try { r = await api('/api/admin/alerts'); } catch { return; }
  const outs = r.outAlerts || [];
  updateReportBadge((r.reports || []).length);
  S.seenReports ||= new Set();
  const newReps = S.tab === 'markups' ? [] : (r.reports || []).filter((x) => !S.seenReports.has(x.id));
  const starting = r.starting || [];
  // no work reminder while the admin is already on the Daily work screen
  const wr = S.tab === 'markups' ? null : r.workReminder;
  if (!r.alerts.length && !outs.length && !wr && !newReps.length && !starting.length) { if (S.modalKind === 'late') closeModal(); return; }
  const ago = (ts) => { const m = Math.floor((Date.now() + S.clockOffset - ts) / 60000); return m < 60 ? `${m} min ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`; };
  const wasOpen = S.modalKind === 'late';
  openModal(`
    ${r.alerts.length ? `<h2${starting.length ? ' style="margin-top:1rem"' : ''}>⏰ Not punched in yet</h2>
    <p class="small muted" style="margin-top:0">These staff are ${esc(String(S.settings.alertAfterMinutes ?? 30))}+ minutes past their shift start without punching in.</p>
    <ul class="list">${r.alerts.map((a) => `
      <li data-alert="${esc(a.username)}" data-date="${esc(a.date)}">
        <div class="row between"><b>${esc(a.name)}</b><span class="pill late">${a.minutesLate} min late</span></div>
        <div class="small muted">Shift started ${t12(a.shiftStart)}${a.pendingLeave ? ` · <b>pending leave request:</b> “${esc(a.pendingLeave)}”` : ''}</div>
        <div class="alert-actions">
          <button class="ok sm" data-act="reminded">✓ I reminded them</button>
          <button class="secondary sm" data-act="leave">🌴 On leave</button>
          <button class="ghost sm" data-act="snooze">⏰ 5 min</button>
        </div>
      </li>`).join('')}</ul>` : ''}
    ${starting.length ? `<h2>⏰ Shift starting soon</h2>
    <ul class="list">${starting.map((x) => `
      <li data-alert="${esc(x.username)}" data-date="${esc(x.date)}">
        <div class="row between"><b>${esc(x.name)}</b><span class="pill ${x.minutes > 0 ? 'in' : 'late'}">${x.minutes > 0 ? `in ${x.minutes} min` : x.minutes === 0 ? 'starting now' : `started ${-x.minutes} min ago`}</span></div>
        <div class="small muted">Shift starts at ${t12(x.shiftStart)} · not punched in yet</div>
        <div class="alert-actions">
          <button class="ok sm" data-act="pre-reminded">✓ I reminded them</button>
          <button class="secondary sm" data-act="leave">🌴 On leave</button>
          <button class="ghost sm" data-act="pre-snooze">⏰ 5 min</button>
        </div>
      </li>`).join('')}</ul>` : ''}
    ${newReps.length ? `<div class="work-remind">
      <h2 style="margin:0 0 .3rem">📥 Work reported by staff</h2>
      ${newReps.map((x) => `<div class="small">• <b>${esc(x.name)}</b>: ${num(x.count)} ${esc(x.unit)} (${esc(x.project)})${x.note ? ` – “${esc(x.note)}”` : ''} · ${fmtTime(x.at)}</div>`).join('')}
      <div class="alert-actions" style="grid-template-columns:1fr 1fr">
        <button class="ok sm" id="repGo">Verify now</button>
        <button class="ghost sm" id="repLater">Later</button>
      </div></div>` : ''}
    ${wr ? `<div class="work-remind">
      <h2 style="margin:0 0 .3rem">📝 Time to update daily work</h2>
      <div class="small">${wr.lastUpdate ? `Last update <b>${ago(wr.lastUpdate)}</b>` : '<b>Not updated yet</b> this shift'} · working now: ${esc(wr.working.join(', '))}</div>
      <div class="alert-actions" style="grid-template-columns:1fr 1fr">
        <button class="ok sm" id="wrNow">Update now</button>
        <button class="ghost sm" id="wrLater">⏰ Remind me in 15 min</button>
      </div></div>` : ''}
    ${outs.length ? `<h2 style="margin-top:${r.alerts.length ? '1rem' : '0'}">🔔 Still punched in after shift end</h2>
    <p class="small muted" style="margin-top:0">They probably forgot to punch out.</p>
    <ul class="list">${outs.map((a) => `
      <li data-alert="${esc(a.username)}" data-date="${esc(a.date)}">
        <div class="row between"><b>${esc(a.name)}</b><span class="pill in">${Math.floor(a.minutesOver / 60)}h ${a.minutesOver % 60}m over</span></div>
        <div class="small muted">${esc(fmtDate(a.date))} · in at ${fmtTime(a.in)} · shift ended ${t12(a.shiftEnd)}</div>
        <div class="alert-actions">
          <button class="ok sm" data-act="out-set">Punch out at ${t12(a.shiftEnd)}</button>
          <button class="secondary sm" data-act="out-reminded">✓ I reminded them</button>
          <button class="ghost sm" data-act="out-snooze">⏰ 5 min</button>
        </div>
      </li>`).join('')}</ul>` : ''}
    ${notifyButton()}
    ${r.alerts.length || outs.length || starting.length ? '<button class="ghost block" id="lateAllSnooze">Remind me about all in 5 min</button>' : '<button class="ghost block" id="lateAllSnooze">Close</button>'}`, (m) => {
    bindNotifyButton(m);
    const repSeen = () => newReps.forEach((x) => S.seenReports.add(x.id));
    m.querySelector('#repGo')?.addEventListener('click', () => { repSeen(); const x = newReps[0]; S.markDate = x.date; S.markProj = x.projectId; closeModal(); S.tab = 'markups'; S.staffUser = null; renderShell(); });
    m.querySelector('#repLater')?.addEventListener('click', () => { repSeen(); m.querySelector('#repLater').closest('.work-remind').remove(); if (!m.querySelector('[data-alert]') && !m.querySelector('.work-remind')) closeModal(); });
    m.querySelector('#wrNow')?.addEventListener('click', () => { m.querySelector('.work-remind').remove(); if (!m.querySelector('[data-alert]')) closeModal(); S.tab = 'markups'; S.staffUser = null; renderShell(); });
    m.querySelector('#wrLater')?.addEventListener('click', async () => {
      try { await api('/api/admin/alerts', { method: 'POST', body: { action: 'work-snooze', minutes: 15 } }); toast('Will remind you in 15 minutes'); } catch (e) { toast(e.message, true); }
      m.querySelector('.work-remind').remove(); if (!m.querySelector('[data-alert]')) closeModal();
    });
    const act = async (li, action) => {
      li.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try {
        await api('/api/admin/alerts', { method: 'POST', body: { username: li.dataset.alert, date: li.dataset.date, action } });
        toast(action === 'leave' ? 'Leave added for that day — no late or absent' : action === 'out-set' ? 'Punch-out set to shift end' : action.endsWith('snooze') ? 'Will remind you in 5 minutes' : 'Marked as reminded');
        li.remove();
        if (!m.querySelector('[data-alert]') && !m.querySelector('.work-remind')) { closeModal(); if (S.tab === 'dashboard' || S.tab === 'leaves') renderView(); }
      } catch (e) { toast(e.message, true); li.querySelectorAll('button').forEach((b) => (b.disabled = false)); }
    };
    m.querySelectorAll('[data-alert]').forEach((li) => li.querySelectorAll('[data-act]').forEach((b) => b.onclick = () => act(li, b.dataset.act)));
    m.querySelector('#lateAllSnooze').onclick = async () => { if (!m.querySelector('[data-alert]')) return closeModal(); for (const li of [...m.querySelectorAll('[data-alert]')]) await act(li, li.querySelector('[data-act=out-set]') ? 'out-snooze' : li.querySelector('[data-act=pre-snooze]') ? 'pre-snooze' : 'snooze'); };
  }, 'late');
  if (!wasOpen) systemNotify(starting.length ? 'Shift starting soon' : newReps.length ? 'Work reported by staff' : r.alerts.length ? 'Staff not punched in' : outs.length ? 'Staff forgot to punch out' : 'Update daily work', [...r.alerts.map((a) => `${a.name} (${a.minutesLate} min late)`), ...outs.map((a) => `${a.name} still punched in`)].join(', '));
}

/** Staff: shift is over but still punched in -> ask to punch out (again every 15 min). */
const snoozeMem = {};
function punchOutReminder(d) {
  const key = `pout:${S.me.username}:${d.open.date}`;
  let next = snoozeMem[key] || 0;
  try { next = Math.max(next, Number(localStorage.getItem(key) || 0)); } catch {}
  const n = Date.now() + S.clockOffset;
  if (n < next) return;
  const snooze = () => { const t = n + 15 * 60000; snoozeMem[key] = t; try { localStorage.setItem(key, String(t)); } catch {} };
  snooze(); // don't show again for 15 min even if the pop-up is just closed
  openModal(`
    <h2>🔔 Your shift has ended</h2>
    <p>Your shift ended at <b>${t12(d.open.shiftEnd)}</b> but you are still punched in (since ${fmtTime(d.open.in)}).</p>
    <p class="small muted">Please punch out to end your shift, or tell us you are still working.</p>
    <div class="grid">
      <button class="danger" id="poNow">Punch out now</button>
      <button class="secondary" id="poLater">Still working — remind me in 15 min</button>
    </div>`, (m) => {
    m.querySelector('#poLater').onclick = () => { closeModal(); toast("OK, we'll remind you in 15 minutes"); };
    m.querySelector('#poNow').onclick = (e) => withBtn(e.target, async () => {
      const loc = await getLocation(); await api('/api/user/punch-out', { method: 'POST', body: loc || {} }); closeModal(); toast('Punched out. Good work!');
      if (S.tab === 'today') renderView();
    });
  }, 'pout');
  systemNotify('Your shift has ended', `Shift ended at ${t12(d.open.shiftEnd)} — please punch out.`);
}

const shownHours = new Set();
function hourShown(key) { try { return localStorage.getItem(key) === '1' || shownHours.has(key); } catch { return shownHours.has(key); } }
function markHour(key) { shownHours.add(key); try { localStorage.setItem(key, '1'); } catch {} }
/** Short text describing one project's count for a staff member. */
function workDetail(w) {
  if ((w.typed === null || w.typed === undefined) && !(w.sharedWith || []).length) return 'Not updated yet';
  const parts = [`own ${num(w.typed || 0)}`];
  for (const e of w.sharedWith || []) parts.push(`+ ${num(e.share)} of ${num(e.count)} shared with ${e.with.join(', ')}`);
  return parts.join(' ');
}
async function checkHourly() {
  if (!S.me || S.me.role !== 'user') return;
  let d;
  try { d = await api('/api/user/today'); } catch { return; }
  // live count updates from the admin
  const sig = JSON.stringify((d.work || []).map((w) => [w.projectId, w.typed, w.done, w.sharedFull, w.updatedAt]));
  // reports the admin has just verified / rejected
  try {
    const rr = await api('/api/user/reports');
    const done = rr.reports.filter((x) => x.status !== 'pending').map((x) => x.id + x.status).join();
    if (S.repSig !== undefined && done !== S.repSig) {
      const last = rr.reports.find((x) => x.status !== 'pending');
      if (last) toast(last.status === 'accepted' ? `✓ Admin verified ${num(last.added)} ${last.unit} (${last.project})` : `Report of ${num(last.count)} ${last.unit} not accepted`);
      if (S.tab === 'today' && !modalOpen()) renderView();
    }
    S.repSig = done;
  } catch {}
  const changed = S.workSig !== undefined && sig !== S.workSig;
  S.workSig = sig;
  if (changed) {
    if (S.tab === 'today' && !modalOpen()) renderView();
    const upd = (d.work || []).filter((w) => w.typed !== null && w.typed !== undefined);
    if (upd.length) {
      const txt = upd.map((w) => `${w.name}: ${num(w.done)} / ${num(w.target)} ${w.unit}`).join(', ');
      toast('📊 Count updated — ' + txt);
      systemNotify('Your count was updated', txt);
    }
  }
  if (modalOpen()) return;
  if (d.open && Date.now() + S.clockOffset > d.open.shiftEndTs) return punchOutReminder(d);
  if (S.settings.hourlyReminder === false) return;
  if (!d.canPunchOut || !d.work || !d.work.some((w) => w.target)) return; // only while punched in with targets
  const n = Date.now() + S.clockOffset;
  const hour = Math.floor((n - d.shiftStartTs) / 3600000);
  if (hour < 1 || n > d.shiftEndTs + 15 * 60000) return;
  const key = `hourly:${S.me.username}:${d.shiftDate}:${hour}`;
  if (hourShown(key)) return;
  markHour(key);
  const left = (w) => Math.max(0, (w.target || 0) - (w.done || 0));
  openModal(`
    <h2>⏰ ${hour} hour${hour > 1 ? 's' : ''} into your shift</h2>
    ${d.work.filter((w) => w.target).map((w) => `
      <div style="margin-top:.6rem"><div class="row between"><b>${esc(w.name)}</b><span class="small">target ${num(w.target)} ${esc(w.unit)}</span></div>
        <div class="grid stats" style="margin-top:.4rem">
          <div class="stat ok"><div class="v">${w.done === null ? '—' : num(w.done)}</div><div class="l">Done (recorded)</div></div>
          <div class="stat ${left(w) ? 'warn' : 'ok'}"><div class="v">${num(left(w))}</div><div class="l">Left today</div></div>
        </div>${progress(w.done || 0, w.target)}</div>`).join('')}
    <p class="small muted">Shift ends at ${fmtTime(d.shiftEndTs)}. Done counts are what the admin has recorded so far.</p>
    ${notifyButton()}
    <button class="block" id="okHour">OK</button>`, (m) => {
    bindNotifyButton(m);
    m.querySelector('#okHour').onclick = closeModal;
  }, 'hourly');
  const first = d.work.find((w) => w.target);
  systemNotify(`${hour}h into your shift`, `${first.name}: ${num(first.done || 0)} done, ${num(left(first))} left today`);
}
function updateReportBadge(n) {
  const b = document.getElementById('reportBadge');
  if (b) { b.textContent = n; b.classList.toggle('hidden', !n); }
}
function updateBadge(n) {
  const b = document.getElementById('leaveBadge');
  if (!b) return;
  b.textContent = n; b.classList.toggle('hidden', !n);
}
/** Owner-only screens live in a separate file that the server only gives to the owner's login. */
function ensureOwnerCode() {
  if (!isOwner()) return Promise.resolve();
  if (!S.ownerCode) S.ownerCode = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = '/api/owner/code.js?v=' + (S.appVer || Date.now()); sc.onload = res; sc.onerror = () => { S.ownerCode = null; rej(new Error('Could not load owner pages')); }; document.head.appendChild(sc); });
  return S.ownerCode;
}
async function renderView() {
  if (isOwner()) { try { await ensureOwnerCode(); } catch (e) { toast(e.message, true); } }
  clearInterval(S.clockTimer); clearInterval(S.chatPoll); document.body.classList.remove('in-chat');
  if (S.tab !== 'trainer' && typeof trStop === 'function') trStop(); // leaving the trainer stops the mic
  document.body.dataset.tab = S.tab; document.getElementById('chatPanel')?.remove(); setTimeout(vPaint, 0);
  if (S.stopRec) { S.stopRec(); S.stopRec = null; } // never keep the microphone on after leaving a chat
  writeHash();
  const v = document.getElementById('view');
  v.innerHTML = loaderHTML();
  window.scrollTo(0, 0);
  try {
    const views = {
      today: userToday, team: userTeam, leave: userLeave, history: userHistory, account: accountView,
      chat: S.chatGroup ? chatRoom : chatList,
      dashboard: adminDashboard, owner: (v) => window.ownerView(v), reports: (v) => window.ownerReports(v), expenses: expensesView, leaves: adminLeaves, markups: adminMarkups, projects: adminProjects, staff: S.staffUser ? adminStaffDetail : adminStaff, settings: adminSettings, trainer: trainerView,
    };
    await views[S.tab](v);
  } catch (e) { v.innerHTML = `<div class="card notice bad">${esc(e.message)}</div>`; }
}

/* =================================================================== */
/* STAFF VIEWS                                                          */
/* =================================================================== */
function statsBlock(t) {
  const lateCls = t.lates > t.lateLimit ? 'bad' : t.lates === t.lateLimit ? 'warn' : '';
  return `<div class="grid stats">
    <div class="stat ${lateCls}"><div class="v">${t.lates}</div><div class="l">Late arrivals (${t.lateLimit} allowed)</div></div>
    <div class="stat ${t.paidLeavesLeft === 0 ? 'warn' : 'info'}"><div class="v">${t.paidLeaves}/${t.paidLeavesAllowed}</div><div class="l">Leaves used</div></div>
    <div class="stat ${t.absents ? 'bad' : ''}"><div class="v">${t.absents}</div><div class="l">Absents</div></div>
    <div class="stat ${t.halfDays ? 'warn' : ''}"><div class="v">${t.halfDays}</div><div class="l">Half days</div></div>
  </div>`;
}

/** "2h 05m", "1d 4h", or with seconds when under an hour. */
function span(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const dd = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  if (dd) return `${dd}d ${h}h ${m}m`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(sec).padStart(2, '0')}s`;
}
const nextText = (nx) => nx ? `${new Intl.DateTimeFormat('en-GB', { timeZone: tz(), weekday: 'short' }).format(nx.start)} ${fmtTime(nx.start)}` : '';
/** Countdown line for the staff Today screen. */
function shiftCountdown(d, n) {
  const rec = d.record || {};
  const next = d.next && d.next.start > n ? d.next : null;
  const nextLine = next ? `<span class="cd cd-next">📅 Next shift <b>${nextText(next)}</b> · starts in <b>${span(next.start - n)}</b></span>` : '<span class="cd cd-next">No shift scheduled in the next 2 weeks</span>';
  if (d.open) {
    const end = d.open.shiftEndTs;
    return n < end ? `<span class="cd cd-on">🟢 Shift ends in <b>${span(end - n)}</b></span>`
      : `<span class="cd cd-late">🔔 Shift ended ${span(n - end)} ago — please punch out</span>`;
  }
  if (d.isOffDay || (d.leave && d.leave.status === 'approved') || (rec.in && rec.out) || n > d.shiftEndTs) return nextLine;
  if (n < d.shiftStartTs) return `<span class="cd cd-soon">⏳ Shift starts in <b>${span(d.shiftStartTs - n)}</b></span>`;
  return `<span class="cd cd-late">⚠ Shift started ${span(n - d.shiftStartTs)} ago — punch in now</span>`;
}

async function fillCheer(v) {
  try {
    const r = await achievements(true); const box = v.querySelector('#cheerBox');
    if (!box || !r.me) return;
    box.innerHTML = cheerHTML(r.me);
    box.querySelector('[data-goach]').onclick = () => { S.tab = 'account'; renderShell(); };
    celebrate(r.me);
  } catch {}
}
/* ----- 🎯 Markups: the big daily number on the staff home page, and the admin's plan for everyone ----- */
function mkCardHTML(k) {
  const need = k.today, got = k.doneToday || 0, pct = need ? Math.min(1, got / need) : 1, C = 2 * Math.PI * 54;
  const done = need && got >= need, col = done ? 'var(--ok)' : pct >= 0.5 ? '#e0a800' : '#f97316';
  const partyPct = Math.min(100, (k.party.done / k.party.goal) * 100);
  const msg = !k.works ? '🏖 Not a markups day for you today.'
    : k.monthDone >= k.unlock ? `💰 Bonus unlocked! Every markup above ${num(k.bonusFrom)} = Rs ${num(k.bonusEach)}. Now: <b>Rs ${num(k.bonusNow)}</b>`
    : k.monthDone >= k.target ? `✅ Target done! Reach <b>${num(k.unlock)}</b> to unlock the bonus (Rs ${num(k.bonusEach)} each above ${num(k.bonusFrom)}).`
    : k.ahead > 0 ? `🔥 You're <b>${num(k.ahead)} ahead</b>! Keep this pace → about <b>${num(k.projected)}</b> this month${k.bonusProj ? ` = <b>Rs ${num(k.bonusProj)}</b> bonus` : ''}.`
    : k.ahead < 0 ? `💪 ${num(-k.ahead)} behind – today's number helps you catch up.` : '👍 Right on pace – keep going!';
  return `<div class="card mk-card ${got ? '' : 'mk-pulse'} ${done ? 'mk-done' : ''}">
    <div class="mk-top"><span>🎯 Markups today</span><span class="small muted">${esc(fmtDate(k.date))}</span></div>
    <div class="mk-ring"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="mk-bg"/><circle cx="60" cy="60" r="54" class="mk-fg" style="stroke:${col};stroke-dasharray:${C};stroke-dashoffset:${C * (1 - pct)}"/></svg>
      <div class="mk-num">${k.works ? num(Math.max(0, need - got)) || '✓' : '—'}</div><div class="mk-sub">${!k.works ? 'day off' : done ? 'today done! 🎉' : `to go · ${num(got)} / ${num(need)} done`}</div></div>
    ${done ? '<div class="small" style="text-align:center;margin:.2rem 0 .4rem">Every extra markup counts – for you and the team!</div>' : ''}
    <div class="mk-lines small">
      <div>📅 This month: <b>${num(k.monthDone)} / ${num(k.target)}</b> · bonus unlocks at <b>${num(k.unlock)}</b></div>
      <div>💰 For the bonus: <b>${num(k.forBonusPerDay)} a day</b> · Rs ${num(k.bonusEach)} for every markup above ${num(k.bonusFrom)}</div>
      <div>${msg}</div>
    </div>
    <div class="mk-party"><div class="row between small"><b>🎉 Team party unlocks at ${num(k.party.goal)}</b><span>${num(k.party.done)} / ${num(k.party.goal)}</span></div>
      <div class="bar"><i style="width:${partyPct}%"></i></div><div class="small muted">${k.party.done >= k.party.goal ? '🎉🎉 PARTY UNLOCKED! 🎉🎉' : `${num(Math.max(0, k.party.goal - k.party.done))} to go for the party`}</div></div>
  </div>`;
}
function mkPlanHTML(P) {
  const st = { in: '✅ in', done: '✅ done', notin: '⏳ not in yet', leave: '🏖 on leave', off: '— off' };
  const working = P.people.filter((x) => x.status !== 'off'), away = working.filter((x) => x.status === 'leave');
  return `<div class="card mk-plan"><div class="row between"><h3 style="margin:0">🎯 Markups plan – ${esc(fmtDate(P.date))}</h3><span class="small muted">🔒 admin &amp; owner</span></div>
    <div class="notice ${away.length ? 'warn' : 'ok'} small" style="margin:.5rem 0">${away.length ? `🏖 ${away.map((x) => esc(x.name)).join(', ')} on leave – their markups are split between the others today.` : working.length ? `✅ All ${working.length} working today.` : 'No markups today.'} <b>Check before the shift that everyone is coming.</b></div>
    <table class="tbl small"><tr><th>Person</th><th>Today</th><th>Month</th></tr>
      ${P.people.map((x) => `<tr><td><b>${esc(x.name)}</b><br><span class="muted">${st[x.status] || x.status}</span></td><td><b>${x.status === 'leave' || x.status === 'off' ? '—' : `${num(x.doneToday)} / ${num(x.today)}`}</b>${x.cover ? `<br><span class="muted">incl. +${num(x.cover)} cover</span>` : ''}</td><td>${num(x.monthDone)} / ${num(x.target)}<br><span class="muted">bonus at ${num(x.unlock)}</span></td></tr>`).join('')}
      <tr><td><b>${esc(P.admin.name)}</b> 🔒<br><span class="muted">silent target</span></td><td><b>${num(P.admin.today)}</b><br><span class="muted">team doesn't see it</span></td><td>${num(P.admin.done)} / ${num(P.admin.silent)}</td></tr></table>
    <div class="mk-party" style="margin-top:.6rem"><div class="row between small"><b>🎉 Party at ${num(P.party.goal)}</b><span>${num(P.party.done)} / ${num(P.party.goal)}${P.party.must ? ` · must ${num(P.party.must)}` : ''}</span></div>
      <div class="bar"><i style="width:${Math.min(100, (P.party.done / P.party.goal) * 100)}%"></i></div>
      ${P.projected != null ? `<div class="small ${P.projected < P.party.goal ? 'warn-t' : 'ok-t'}">At this pace: about <b>${num(P.projected)}</b> this month${P.projected < P.party.goal ? ` – ${num(P.party.goal - P.projected)} short` : ' 🎉'}</div>` : ''}</div>
    <div class="small muted" style="margin-top:.4rem">Everyone's own target + daily number: ${P.people.map((x) => `${esc(x.name)} ${num(x.steady)}/day`).join(' · ')} · team ${num(P.party.goal)} a month unlocks the party.</div></div>`;
}
async function userToday(v) {
  setTimeout(() => fillCheer(v), 0);
  setTimeout(async () => { try { const { mk } = await api('/api/user/markups'); if (!mk || !v.isConnected) return; const el = document.createElement('div'); el.innerHTML = mkCardHTML(mk); v.prepend(el.firstElementChild); if (mk.works && mk.today && mk.doneToday >= mk.today && !sessionStorage.getItem('mkBurst' + mk.date)) { sessionStorage.setItem('mkBurst' + mk.date, '1'); try { confetti(); } catch { /* */ } } } catch { /* */ } }, 0);
  const [d, mon, rep] = await Promise.all([api('/api/user/today'), api('/api/user/month?month=' + curMonth()), api('/api/user/reports')]);
  const myProjects = (d.work || []);
  S.clockOffset = d.serverTime - Date.now();
  const rec = d.record || {};
  const t = mon.totals;
  let notice = '';
  if (d.holiday) notice = `<div class="notice">🎉 Holiday: ${esc(d.holiday)}</div>`;
  else if (d.isOffDay) notice = `<div class="notice">Today is an off day.</div>`;
  if (d.leave) notice += `<div class="notice ${d.leave.status === 'approved' ? 'ok' : 'warn'}">Leave request for today: <b>${esc(d.leave.status)}</b></div>`;
  if (d.open && d.open.date !== d.shiftDate) notice += `<div class="notice warn">You are still punched in from ${esc(fmtDate(d.open.date))}.</div>`;
  const lateNow = !rec.in && now() > d.lateThreshold && !d.isOffDay;
  let warn = '';
  if (lateNow) {
    const next = t.lates + 1;
    warn = next > t.lateLimit
      ? `<div class="notice bad">You are late. This will be late #${next} this month and will cut <b>1 hour</b> of pay.</div>`
      : `<div class="notice warn">You are late. This will be late #${next} of ${t.lateLimit} allowed this month.</div>`;
  }
  let button;
  if (d.canPunchOut) button = `<button class="punch-btn out" id="punchOut">Punch Out</button>`;
  else if (d.canPunchIn) button = `<button class="punch-btn in" id="punchIn">${d.breakOut ? 'Punch In again' : 'Punch In'}</button>`;
  else button = `<div class="notice ok" style="text-align:center;margin:0">✅ Shift complete for today. See you tomorrow!</div>`;

  v.innerHTML = `
    ${notice}
    ${S.me.rulesNote ? `<div class="notice" style="margin-bottom:.6rem">📋 <b>Your rules:</b> ${esc(S.me.rulesNote)}</div>` : ''}
    <div class="card clock">
      <div class="time" id="clock">--:--</div>
      <div class="date" id="clockDate"></div>
      ${S.me.noAttendance ? `<div class="notice ok" style="margin-top:.8rem">✅ Attendance rules don't apply to you — no punch in/out or leave needed.</div>` : `
      <div class="small muted" style="margin-top:.35rem">${d.isOffDay && !d.holiday ? 'Off day in your schedule' : `Shift: <b>${shiftText({ start: d.shiftStart, end: d.shiftEnd })}</b>`}</div>
      <div class="countdown" id="countdown"></div>
      ${warn ? `<div style="margin-top:.8rem;text-align:left">${warn}</div>` : ''}
      <div id="brkBox">${breakBanner(d)}</div>
      ${button}
      <div class="timeline">
        <div><div class="small muted">Punch in</div><div class="v">${fmtTime(rec.in || d.open?.in)}</div></div>
        <div><div class="small muted">Punch out</div><div class="v">${fmtTime(rec.out)}</div></div>
        <div><div class="small muted">Worked</div><div class="v" id="worked">${rec.in && rec.out ? dur(Math.round((rec.out - rec.in) / 60000)) : '—'}</div></div>
      </div>`}
    </div>
    <div id="cheerBox"></div>
    ${d.work && d.work.length ? `<div class="card"><div class="row between"><h2 style="margin:0">🎯 My targets</h2><span class="small muted">live</span></div>
      ${d.work.map((w) => w.hourPlan ? `<div class="my-work">
        <div class="row between"><b>${esc(w.name)} today</b><span class="small"><b>${fmtHM(w.hours || 0)}</b> / ${num(w.hourPlan.today)} h</span></div>
        ${progress(w.hours || 0, w.hourPlan.today)}
        <div class="small muted">This month: <b>${num(w.hourPlan.done)}</b> / ${num(w.hourPlan.month)} h (${pctText(w.hourPlan.done, w.hourPlan.month)}) · a short day moves to your next days</div>
        ${progress(w.hourPlan.done, w.hourPlan.month)}
      </div>` : `<div class="my-work">
        <div class="row between"><b>${esc(w.name)} today</b><span class="small">${w.done === null ? '<span class="muted">not updated yet</span> · ' : `<b>${num(w.done)}</b> / `}${num(w.target)} ${esc(w.unit)}${w.done !== null ? ` · ${pctText(w.done, w.target)}` : ''}${w.hours ? ` · ${fmtHM(w.hours)} h` : ''}</span></div>
        ${progress(w.done || 0, w.target)}
        ${(w.sharedWith || []).length ? `<div class="small">${esc(workDetail(w))} = <b>${num(w.done)} credited</b></div>` : ''}
        <div class="small muted">Team today: <b>${num(w.teamDone)}</b> / ${num(w.teamTarget)} (${pctText(w.teamDone, w.teamTarget)})${w.updatedAt ? ` · updated ${fmtTime(w.updatedAt)}` : ''}</div>
        ${progress(w.teamDone || 0, w.teamTarget)}
      </div>`).join('')}
      ${workBlock(mon.work, 'This month')}
      <form id="repForm" class="report-box">
        <b>📝 Report work done</b>
        <div class="small muted">Tell the admin what you finished; they verify it and add it to your count.</div>
        <div class="fields" style="margin-top:.3rem">
          ${myProjects.length > 1 ? `<div class="full"><select name="projectId">${myProjects.map((w) => `<option value="${esc(w.projectId)}">${esc(w.name)}</option>`).join('')}</select></div>` : `<input type="hidden" name="projectId" value="${esc(myProjects[0].projectId)}">`}
          <div><input type="number" name="count" min="0" step="0.5" inputmode="decimal" placeholder="How many"></div>
          <div><input name="hours" type="text" data-hm autocomplete="off" placeholder="Hours e.g. 2:30"></div>
          <div class="full"><input name="note" maxlength="200" placeholder="Note (optional)"></div>
        </div>
        <button class="block" style="margin-top:.5rem">Send to admin</button>
        ${rep.reports.length ? `<ul class="list" style="margin-top:.4rem">${rep.reports.map((r) => `<li class="row between" style="padding:.45rem 0">
          <span class="small"><b>${num(r.count)}</b> ${esc(r.unit)}${r.hours ? ` · ${fmtHM(r.hours)} h` : ''} · ${esc(r.project)} · ${fmtTime(r.at)}${r.note ? ` · “${esc(r.note)}”` : ''}${r.status === 'accepted' && r.added !== r.count ? ` · added ${num(r.added)}` : ''}</span>
          <span>${pill(r.status === 'accepted' ? 'approved' : r.status, r.status === 'accepted' ? 'verified ✓' : r.status)}${r.status === 'pending' ? ` <button type="button" class="ghost sm" data-cancelrep="${r.id}">Cancel</button>` : ''}</span></li>`).join('')}</ul>` : ''}
      </form>
      <p class="small muted" style="margin-bottom:0">Completed ${esc(d.work[0].unit)} are updated by the admin. If you take leave, that day's target is shared over your other working days this month.</p></div>` : ''}
    ${S.me.noAttendance ? '' : `<div class="card">
      <div class="row between"><h2>This month</h2><span class="muted small">${esc(fmtMonth(mon.month))}</span></div>
      ${statsBlock(t)}
      <p class="small muted" style="margin-bottom:0">After ${t.lateLimit} late arrivals, every further late cuts 1 hour of pay. ${t.paidLeavesAllowed} leave days per month are allowed; extra leave days count as absent.</p>
    </div>`}`;
  const tick = () => {
    const n = now();
    document.getElementById('clock').textContent = new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).format(n).toUpperCase();
    document.getElementById('clockDate').textContent = new Intl.DateTimeFormat('en-GB', { timeZone: tz(), weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(n);
    const cdEl = document.getElementById('countdown'); if (cdEl) cdEl.innerHTML = shiftCountdown(d, n);
    const openIn = d.open?.in;
    if (openIn && document.getElementById('worked')) document.getElementById('worked').textContent = dur(Math.round((n - openIn) / 60000));
  };
  tick(); S.clockTimer = setInterval(tick, 1000);
  breakWatchStart(d);
  const rf = document.getElementById('repForm');
  if (rf) {
    rf.onsubmit = (e) => { e.preventDefault(); withBtn(rf.querySelector('button:not([type=button])'), async () => {
      const x = formData(rf);
      await api('/api/user/reports', { method: 'POST', body: { projectId: x.projectId, count: Number(x.count || 0), hours: String(x.hours || '').trim() || null, note: x.note } });
      toast('Sent to admin for verification'); renderView();
    }); };
    rf.querySelectorAll('[data-cancelrep]').forEach((b) => b.onclick = () => withBtn(b, async () => { await api('/api/user/reports/' + b.dataset.cancelrep, { method: 'DELETE' }); toast('Report cancelled'); renderView(); }));
  }
  const pin = document.getElementById('punchIn');
  if (pin) pin.onclick = () => withBtn(pin, async () => { const loc = await getLocation(); const r = await api('/api/user/punch-in', { method: 'POST', body: loc || {} }); toast(r.again ? 'Welcome back – punched in again. The time away is a break.' : 'Punched in. Have a great day!'); renderView(); });
  const pout = document.getElementById('punchOut');
  if (pout) pout.onclick = () => {
    openModal(`<h2>Punch out now?</h2><p class="muted">Your shift ends at ${t12(d.shiftEnd)}.</p>
      <div class="row"><button class="secondary" id="no" style="flex:1">Cancel</button><button class="danger" id="yes" style="flex:1">Punch Out</button></div>`, (m) => {
      m.querySelector('#no').onclick = closeModal;
      m.querySelector('#yes').onclick = (e) => withBtn(e.target, async () => { const loc = await getLocation(); await api('/api/user/punch-out', { method: 'POST', body: loc || {} }); closeModal(); toast('Punched out. Good work!'); renderView(); });
    });
  };
}

async function userLeave(v) {
  const [leaves, mon] = await Promise.all([api('/api/user/leaves'), api('/api/user/month?month=' + curMonth())]);
  const t = mon.totals;
  v.innerHTML = `
    <div class="card">
      <h2>Ask for leave</h2>
      <div class="notice ${t.paidLeavesLeft ? '' : 'warn'}">You have used <b>${t.paidLeaves} of ${t.paidLeavesAllowed}</b> leave days this month.${t.paidLeavesLeft ? '' : ' Any further approved leave this month will be counted as <b>absent</b>.'}</div>
      <form id="leaveForm">
        <label for="ld">Date</label>
        <input id="ld" type="date" name="date" value="${esc(S.today)}" min="${esc(S.today)}" required>
        <label for="lr">Reason</label>
        <textarea id="lr" name="reason" maxlength="500" placeholder="Why do you need leave?" required></textarea>
        <div class="error" id="leaveErr"></div>
        <button class="block">Send request to admin</button>
      </form>
    </div>
    <div class="card">
      <h2>My requests</h2>
      ${leaves.length ? `<ul class="list">${leaves.map((l) => `
        <li><div class="row between"><b>${esc(fmtDate(l.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</b>${pill(l.status, l.status)}</div>
          <div class="small">${esc(l.reason)}</div>
          ${l.adminNote ? `<div class="small muted">Admin: ${esc(l.adminNote)}</div>` : ''}
          ${l.status === 'pending' ? `<button class="ghost sm" data-cancel="${l.id}">Cancel request</button>` : ''}
        </li>`).join('')}</ul>` : '<p class="muted">No leave requests yet.</p>'}
    </div>`;
  const f = document.getElementById('leaveForm');
  f.onsubmit = (e) => {
    e.preventDefault();
    withBtn(f.querySelector('button'), async () => {
      document.getElementById('leaveErr').textContent = '';
      try {
        const r = await api('/api/user/leaves', { method: 'POST', body: formData(f) });
        toast(r.overQuota ? 'Request sent. Note: over the monthly limit — will count as absent if approved.' : 'Leave request sent to admin');
        renderView();
      } catch (err) { document.getElementById('leaveErr').textContent = err.message; }
    });
  };
  v.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => withBtn(b, async () => {
    await api('/api/user/leaves/' + b.dataset.cancel, { method: 'DELETE' }); toast('Request cancelled'); renderView();
  }));
}

/* ---------- attendance at a glance: one row per person, a square per day, counts and salary cut ---------- */
const GL = { present: ['g-ok', 'Present'], worked_off: ['g-ok', 'Worked (off day)'], late: ['g-late', 'Late'], late_half: ['g-half', 'Late – half day'], late_hour: ['g-late', 'Late – 1 hour cut'], halfday: ['g-half', 'Half day'],
  leave_paid: ['g-leave', 'Paid leave'], leave_unpaid: ['g-unpaid', 'Unpaid leave'], absent: ['g-abs', 'Absent'], off: ['g-off', 'Off'], pending: ['g-pend', 'Today'], upcoming: ['g-up', ''], free: ['g-off', 'No rules'] };
function glanceHTML(r) {
  const rows = r.staff.filter((s) => !s.user.noAttendance && s.user.active !== false && s.strip?.length);
  if (!rows.length) return '';
  const T = (ts) => (ts ? fmtTime(ts) : '');
  return `<div class="card glance"><div class="row between"><h2 style="margin:0">📋 Attendance at a glance</h2><span class="small muted">${esc(fmtMonth(r.month))}</span></div>
    <div class="g-legend small">${[['g-ok', 'Present'], ['g-late', 'Late'], ['g-half', 'Half day'], ['g-leave', 'Leave'], ['g-abs', 'Absent'], ['g-off', 'Off']].map(([c, l]) => `<span><i class="${c}"></i>${l}</span>`).join('')}</div>
    ${rows.map((s) => { const t = s.totals;
      return `<div class="g-row">
        <div class="row between"><button type="button" class="link-btn" data-open="${esc(s.user.username)}"><b>${esc(s.user.name)}</b></button></div>
        <div class="g-strip">${s.strip.map((d) => { const [c, l] = GL[d.s] || ['g-up', d.s || '']; const tip = [`${d.n} ${l}`, d.in ? `${T(d.in)}–${T(d.out) || '…'}` : '', d.late ? `late ${d.late}m` : '', d.early ? `left ${d.early}m early` : '', d.half ? 'worked < half shift' : '', d.leave ? `leave: ${d.leave}` : ''].filter(Boolean).join(' · ');
          return `<i class="${c}${d.short && c === 'g-ok' ? ' g-short' : ''}" data-tip="${esc(tip)}" title="${esc(tip)}">${d.n}</i>`; }).join('')}</div>
        <div class="g-counts small"><span>✅ <b>${t.present}</b> present</span><span>⏰ <b>${t.lates}</b> late</span><span>½ <b>${t.halfDays}</b> half</span><span>🏖 <b>${t.paidLeaves + t.unpaidLeaves}</b> leave${t.unpaidLeaves ? ` (${t.unpaidLeaves} unpaid)` : ''}</span><span>❌ <b>${t.absents - t.unpaidLeaves}</b> absent</span>${t.shortMinutes ? `<span>⏳ <b>${dur(t.shortMinutes)}</b> short</span>` : ''}</div>
      </div>`; }).join('')}
    <div class="small muted" style="margin-top:.4rem">Tap a day for details. A dot on a green day = came late / left early.</div></div>`;
}
/** The phone's location for punch-in (null if not allowed / not available – the server decides if that's OK). */
function getLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
/* ---------- ☕ automatic breaks (away from the office while punched in) ---------- */
const BRK_WHY = { away: 'left the office', noreply: 'no location check', long: 'away – punched in again' };
function breakBanner(d) {
  if (d.breakOut && d.canPunchIn) return `<div class="notice bad" style="margin-top:.8rem;text-align:left">⏹ Your break was over ${d.breakMaxMin / 60} hour, so you were punched out at <b>${fmtTime(d.breakOut.from)}</b> (when the break started). Back at the office? Press <b>Punch In again</b>.</div>`;
  if (!d.breakWatch) return '';
  if (d.onBreak) { const left = Math.max(0, Math.round((d.onBreak + d.breakMaxMin * 60000 - now()) / 60000));
    return `<div class="notice warn" style="margin-top:.8rem;text-align:left">☕ <b>On break</b> since ${fmtTime(d.onBreak)} – you are away from the office. Come back within <b>${left} min</b>, or you will be punched out at ${fmtTime(d.onBreak)}.</div>`; }
  return `<div class="notice ok" style="margin-top:.8rem;text-align:left;padding:.45rem .7rem">✅ <b>On work</b> · keep the app open – if you leave the office, a break starts automatically</div>`;
}
function breakLog(list) {
  return (list || []).map((x) => `<div class="t">☕ Break ${fmtTime(x.from)} → ${x.to ? fmtTime(x.to) : '<i>now</i>'}${x.to ? ` (${dur(Math.max(0, Math.round((x.to - x.from) / 60000)))})` : ''} · ${esc(BRK_WHY[x.why] || x.why)}${x.autoOut ? ' · <b>auto punched out at the break start</b>' : ''}${x.again ? ' · punched in again' : ''}</div>`).join('');
}
function breakWatchStart(d) {
  clearInterval(S.brkTimer); S.brkTimer = null;
  if (!d.breakWatch || !navigator.geolocation) return;
  let busy = false;
  const check = () => { if (busy || document.hidden || !S.me || S.me.role !== 'user') return; busy = true;
    navigator.geolocation.getCurrentPosition(async (p) => {
      try { const r = await api('/api/user/where', { method: 'POST', body: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy } });
        if (r.changed) { toast(r.state === 'break' ? '☕ You left the office – break started' : r.state === 'work' ? '✅ Welcome back – on work again' : 'Your break was over 1 hour – you were punched out'); renderView(); }
      } catch { /* offline */ } busy = false; },
    async () => { try { await api('/api/user/where', { method: 'POST', body: {} }); } catch { /* */ } busy = false; }, // no GPS: at least tell the server the app is open
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }); };
  check(); S.brkTimer = setInterval(check, 120000);
  if (!S.brkVis) { S.brkVis = true; document.addEventListener('visibilitychange', () => { if (!document.hidden && S.brkTimer) check(); }); }
}
function dayRows(days, { admin = false } = {}) {
  const shown = days.filter((d) => d.status !== 'upcoming').reverse();
  if (!shown.length) return '<p class="muted">No days recorded in this month yet.</p>';
  return `<div class="daylist">${shown.map((d) => `
    <div class="day">
      <div style="min-width:0">
        <div class="d">${esc(fmtDate(d.date))}${d.holiday ? ` <span class="small muted">· ${esc(d.holiday)}</span>` : ''}</div>
        <div class="t">${d.in ? `${fmtTime(d.in)} → ${d.out ? fmtTime(d.out) : '<i>no punch out</i>'}` : ''}${d.workedMinutes ? ` · ${dur(d.workedMinutes)}` : ''}${d.breakMinutes ? ` · ☕ ${dur(d.breakMinutes)} break` : ''}${d.lateMinutes ? ` · late ${d.lateMinutes}m` : ''}${d.earlyMinutes ? ` · left ${d.earlyMinutes}m early` : ''}${d.extraMinutes ? ` · <span class="muted">+${dur(d.extraMinutes)} outside shift, not counted</span>` : ''}${d.halfReason ? ` · <span class="bad-t">half day: worked less than half the shift</span>` : ''}${admin && d.minuteCut ? ` · <span class="bad-t">${d.shortMinutes}m short −${money(d.minuteCut)}</span>` : ''}${admin && d.inLoc ? ` · <span class="muted">📍 ${Math.round(d.inLoc.m / 0.3048)} ft from office</span>` : ''}</div>
        ${d.leave ? `<div class="t">Leave ${esc(d.leave.status)}: ${esc(d.leave.reason)}</div>` : ''}
        ${breakLog(d.breaks)}
        ${d.note ? `<div class="t">📝 ${esc(d.note)}</div>` : ''}
        ${(d.work || []).filter((w) => w.done !== null || w.target || w.hours).map((w) => `<div class="t">🎯 ${esc(w.name)}: <b>${w.done === null ? '—' : num(w.done)}</b> / ${num(w.target)}${w.hours ? ` · ${fmtHM(w.hours)} h` : ''}</div>`).join('')}
      </div>
      <div style="text-align:right">
        ${pill(d.status, d.statusLabel + (d.status === 'late' || d.status === 'late_hour' ? ` #${d.lateNumber}` : ''))}
        ${admin && d.deduction ? `<div class="small money" style="color:var(--bad)">−${money(d.deduction)}</div>` : ''}
        ${admin ? `<div><button class="ghost sm" data-edit="${d.date}">Edit</button>${d.in || d.override || d.note && d.note !== 'Leave request pending' ? `<button class="ghost sm" style="color:var(--bad)" data-reset="${d.date}">Reset</button>` : ''}</div>` : ''}
      </div>
    </div>`).join('')}</div>`;
}

async function userHistory(v) {
  const r = await api('/api/user/month?month=' + S.month);
  v.innerHTML = `
    <div class="card">
      <div class="row between"><h2>My log</h2>${monthPicker('h')}</div>
      ${statsBlock(r.totals)}
      ${workBlock(r.work)}
    </div>
    <div class="card">${dayRows(r.days)}</div>`;
  bindMonthPicker(v, renderView);
}

async function accountView(v) {
  v.innerHTML = `
    <div class="card">
      <h2>${esc(S.me.name)}</h2>
      <div class="muted">Username: <b>${esc(S.me.username)}</b></div>
      ${S.me.role === 'user' && S.me.schedule ? `<h3 style="margin-top:.8rem">My weekly schedule</h3><ul class="list">${ORDER.map((i) => `<li class="row between" style="padding:.4rem 0"><b>${WD[i]}</b><span class="${S.me.schedule[i].on ? '' : 'muted'}">${S.me.schedule[i].on ? `${shiftText(S.me.schedule[i])} · ${shiftHours(S.me.schedule[i])}` : 'Off'}</span></li>`).join('')}</ul>` : ''}
    </div>
    ${profileCard()}
    ${S.me.role === 'user' ? '<div id="achBox"></div>' : ''}
    ${await notifCard()}
    ${textSizeCard()}
    ${chatHeadCard()}
    ${passwordCard()}
    <button class="secondary block" id="lo">Log out</button>`;
  v.querySelector('[data-notif]')?.addEventListener('click', () => askForNotifications(true));
  bindPasswordCard(v); bindProfileCard(v);
  if (S.me.role === 'user') achievements(true).then((r) => { const b = v.querySelector('#achBox'); if (b) b.innerHTML = achievementsCardHTML(r); }).catch(() => {});
  document.getElementById('lo').onclick = logout;
}
function passwordCard() {
  return `<div class="card"><h2>Change password</h2>
    <form id="pwForm">
      <label>Current password</label><input type="password" name="current" autocomplete="current-password" required>
      <label>New password</label><input type="password" name="next" minlength="6" autocomplete="new-password" required>
      <div class="error" id="pwErr"></div>
      <button class="block">Update password</button>
    </form></div>`;
}
function bindPasswordCard(v) {
  const f = v.querySelector('#pwForm');
  f.onsubmit = (e) => {
    e.preventDefault();
    withBtn(f.querySelector('button'), async () => {
      try { await api('/api/me/password', { method: 'POST', body: formData(f) }); f.reset(); v.querySelector('#pwErr').textContent = ''; toast('Password changed'); }
      catch (err) { v.querySelector('#pwErr').textContent = err.message; }
    });
  };
}

/* ---------------- Salary privacy ---------------- */
const HIDDEN = '<span class="hidden-money" title="Hidden">Rs ••••••</span>';
function moneyBar(visible) {
  if (isOwner()) return '';
  if (!visible && !can('salaries')) return '<div class="money-bar small">🔒 Salaries are managed by the owner</div>';
  return visible
    ? `<div class="money-bar row between"><span class="small">🔓 Salaries are visible (hide automatically after 10 min)</span><button class="secondary sm" data-lock>Hide</button></div>`
    : `<div class="money-bar row between"><span class="small">🔒 Salary amounts are hidden</span><button class="sm" data-unlock>Show salaries</button></div>`;
}
function bindMoneyBar(v) {
  v.querySelectorAll('[data-unlock]').forEach((b) => b.onclick = unlockSalaries);
  v.querySelectorAll('[data-lock]').forEach((b) => b.onclick = () => withBtn(b, async () => { await api('/api/admin/salary-lock', { method: 'POST' }); toast('Salaries hidden'); renderView(); }));
}
function unlockSalaries() {
  openModal(`<h2>🔒 Show salaries</h2><p class="muted">Salary information is sensitive. Enter your admin password to view it for 10 minutes.</p>
    <form id="ulf"><label>Admin password</label><input type="password" name="password" autocomplete="current-password" required>
    <div class="error" id="ulErr"></div>
    <div class="row" style="margin-top:.5rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1" id="ulGo">Show</button></div></form>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    const f = m.querySelector('#ulf'); f.querySelector('input').focus();
    f.onsubmit = (e) => { e.preventDefault(); withBtn(m.querySelector('#ulGo'), async () => {
      try { await api('/api/admin/salary-unlock', { method: 'POST', body: formData(f) }); closeModal(); toast('Salaries visible for 10 minutes'); renderView(); }
      catch (err) { m.querySelector('#ulErr').textContent = err.message; }
    }); };
  });
}

/* =================================================================== */
/* ADMIN VIEWS                                                          */
/* =================================================================== */
/** Admin dashboard: today's shift with "starts in" / "started" / next shift. */
function staffShiftLine(s) {
  if (s.user.noAttendance) return 'No attendance rules';
  const t = s.today; const n = now();
  const nx = t.next ? ` · next ${nextText(t.next)} (in ${span(t.next.start - n)})` : '';
  if (t.onLeave) return `On leave today${nx}`;
  if (t.offDay) return `Off today${nx}`;
  const base = 'Today: ' + shiftText(t.shift);
  if (t.in && !t.out) return n < t.endTs ? `${base} · ends in ${span(t.endTs - n)}` : `${base} · ended ${span(n - t.endTs)} ago`;
  if (t.in && t.out) return `${base} · done${nx}`;
  if (n < t.startTs) return `${base} · starts in ${span(t.startTs - n)}`;
  if (n <= t.endTs) return `${base} · started ${span(n - t.startTs)} ago`;
  return `${base}${nx}`;
}

/** Today's work plan per project (from the owner's targets) – admin confirms with "Got it". No money shown. */
async function planCard(el) {
  let r; try { r = await api('/api/admin/plan'); } catch { return; }
  if (!r.rows?.length) { el.innerHTML = ''; return; }
  const n = (x) => (Math.round(x * 10) / 10).toLocaleString();
  const u = (x) => (x.perHour ? ' h' : '');
  const ackLine = r.ack ? `<div class="ok-t">✓ Confirmed by ${esc(r.ack.by)} at ${fmtTime(r.ack.at)}</div>` : isOwner() ? '<div class="warn-t">⏳ Admin has not confirmed today\'s plan yet</div>' : '<button class="sm" id="planAck">✓ Got it – we will follow today\'s plan</button>';
  el.innerHTML = `<div class="card"><h2>🎯 Work plan – this month</h2>
    <p class="muted small">What each project needs to reach the owner's target. "Needed per day" = what is left ÷ working days left – it updates with every entry. Press "Got it" each day so the owner knows you have seen it.</p>
    <div class="plan-list">${r.rows.map((x) => { const need = x.needPerDay; const okT = need > 0 && x.today >= need; return `<div class="plan-row">
      <div class="plan-name"><b>${esc(x.name)}</b>${x.client ? ' <span class="muted small">· depends on client work</span>' : ''}${x.clientLess ? `<div class="bad-t small">client sending less (normal ${n(x.clientLess.normal)})</div>` : ''}</div>
      <div class="plan-nums">
        <div><span class="l">Month target</span><b>${n(x.target)}${u(x)}</b></div>
        <div><span class="l">Done</span><b>${n(x.done)}${u(x)}</b><span class="s">${n(x.left)} left</span></div>
        <div class="hl"><span class="l">Needed per day</span><b>${need != null ? n(need) + u(x) : '—'}</b><span class="s">${x.daysLeft} days left${x.dailyMax ? ` · most ${n(x.dailyMax)}` : ''}</span></div>
        <div class="${okT ? 'ok-t' : ''}"><span class="l">Today so far</span><b>${n(x.today)}${u(x)}${okT ? ' ✓' : ''}</b></div>
      </div></div>`; }).join('')}</div>
    <div style="margin-top:.6rem">${ackLine}</div></div>`;
  const b = el.querySelector('#planAck');
  if (b) b.onclick = async () => { b.disabled = true; try { await api('/api/admin/plan/ack', { method: 'POST', body: {} }); planCard(el); } catch (e) { b.disabled = false; alert(e.message); } };
}
async function adminDashboard(v) {
  setTimeout(async () => { try { const { plan } = await api('/api/markups-plan'); if (!plan || !v.isConnected) return; const el = document.createElement('div'); el.innerHTML = mkPlanHTML(plan); v.prepend(el.firstElementChild); } catch { /* */ } }, 0);
  const r = await api('/api/admin/overview?month=' + S.month);
  S.clockOffset = r.serverTime - Date.now();
  updateBadge(r.pendingLeaves);
  const isCur = S.month === curMonth();
  const mv = r.moneyVisible;
  if (isCur) setTimeout(() => { const el = document.getElementById('planCard'); if (el) planCard(el); }, 0);
  const totalNet = r.staff.reduce((a, s) => a + (s.totals.netSalary || 0), 0);
  const totalDed = r.staff.reduce((a, s) => a + (s.totals.deduction || 0), 0);
  const inNow = r.staff.filter((s) => s.today.in && !s.today.out).length;
  v.innerHTML = `
    ${r.pendingLeaves ? `<div class="notice warn row between"><span>📝 <b>${r.pendingLeaves}</b> leave request${r.pendingLeaves > 1 ? 's' : ''} waiting for approval</span><button class="sm" id="goLeaves">Review</button></div>` : ''}
    <div class="card">
      <div class="row between"><h2>Overview</h2>${monthPicker('d')}</div>
      <div class="grid stats">
        ${isCur ? `<div class="stat info"><div class="v">${inNow}/${r.staff.length}</div><div class="l">Working right now</div></div>` : ''}
        <div class="stat"><div class="v">${r.staff.reduce((a, s) => a + s.totals.lates, 0)}</div><div class="l">Total lates</div></div>
        <div class="stat bad"><div class="v money">${mv ? money(totalDed) : HIDDEN}</div><div class="l">Total deductions</div></div>
        <div class="stat ok"><div class="v money">${mv ? money(totalNet) : HIDDEN}</div><div class="l">Total net payable</div></div>
      </div>
      ${moneyBar(mv)}
      <div class="row" style="margin-top:.75rem"><a class="btn secondary sm" href="/api/admin/export?month=${esc(S.month)}">⬇ Download monthly report (CSV)</a></div>
    </div>
    ${isCur ? '<div id="planCard"></div>' : ''}
    ${(r.raises || []).map((x) => `<div class="card notice ok raise-card"><b>🎉 ${esc(x.name)} has completed 30 days</b>
      <div class="small" style="margin:.25rem 0 .5rem">${x.salary ? `New salary <b>${money(x.salary)}</b> (now ${money(x.current)})` : 'His salary raise'} from <b>${esc(fmtDate(x.from))}</b> – starts only after you approve.</div>
      <div class="row" style="gap:.5rem"><button class="sm" data-raise="${esc(x.username)}" data-act="approve">✅ Approve</button><button class="ghost sm" data-raise="${esc(x.username)}" data-act="later">Later</button></div></div>`).join('')}
    ${glanceHTML(r)}
    <div class="grid staff">${r.staff.map((s) => {
      const t = s.totals;
      let today = pill('off', 'Not punched in');
      if (s.today.offDay && !s.today.in) today = pill('off', 'Off day');
      if (s.today.in && !s.today.out) today = pill('in', 'In since ' + fmtTime(s.today.in));
      if (s.today.in && s.today.out) today = pill('present', 'Done ' + fmtTime(s.today.in) + '–' + fmtTime(s.today.out));
      return `<div class="card staff-card">
        <div class="head"><div class="avatar">${esc(initials(s.user.name))}</div>
          <div style="flex:1;min-width:0"><b>${esc(s.user.name)}</b>${s.user.active ? '' : ' <span class="pill absent">Disabled</span>'}<div class="small muted">${isCur ? staffShiftLine(s) : esc(scheduleSummary(s.user.schedule))}</div></div>
          <button class="secondary sm" data-open="${esc(s.user.username)}">Open</button></div>
        ${isCur && !s.user.noAttendance ? `<div style="margin-top:.6rem">${today}</div>` : ''}
        <div class="kv">
          <div><b>${t.present}</b><span>Present</span></div>
          <div><b>${t.lates}</b><span>Lates</span></div>
          <div><b>${t.halfDays}</b><span>Half days</span></div>
          <div><b>${t.paidLeaves}/${t.paidLeavesAllowed}</b><span>Leaves</span></div>
          <div><b>${t.absents}</b><span>Absents</span></div>
          <div><b>${t.deductionDays}</b><span>Days cut</span></div>
        </div>
        ${(s.work || []).map((w) => `<div style="margin-top:.6rem"><div class="row between small"><span>🎯 ${esc(w.name)} this month</span><span><b>${num(w.done)}</b> / ${num(w.target)} · ${pctText(w.done, w.target)}</span></div>${progress(w.done, w.target)}</div>`).join('')}
        <div class="row between" style="margin-top:.7rem">
          <span class="small muted">${t.hourPay ? `⏱ ${num(t.hourPay.hours)} h × ${mv ? money(t.hourPay.rate) : HIDDEN}/h` : `Salary ${mv ? money(t.salary) : HIDDEN} · cut <span style="color:var(--bad)">${mv ? money(t.deduction) : HIDDEN}</span>`}</span>
          <b class="money">Net ${mv ? money(t.netSalary) : HIDDEN}</b>
        </div>
        ${mv && !t.salary ? '<div class="small" style="color:var(--warn)">⚠ Salary not set — open to add it.</div>' : ''}
      </div>`;
    }).join('')}</div>`;
  bindMoneyBar(v);
  bindMonthPicker(v, renderView);
  v.querySelector('#goLeaves')?.addEventListener('click', () => { S.tab = 'leaves'; renderShell(); });
  v.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { S.tab = 'staff'; S.staffUser = b.dataset.open; renderShell(); });
  v.querySelectorAll('.g-strip [data-tip]').forEach((i) => i.onclick = () => toast(i.dataset.tip));
  v.querySelectorAll('[data-raise]').forEach((b) => b.onclick = () => {
    if (b.dataset.act === 'approve' && !confirm('Approve the new salary?')) return;
    withBtn(b, async () => { await api('/api/admin/raise', { method: 'POST', body: { username: b.dataset.raise, action: b.dataset.act } }); toast(b.dataset.act === 'approve' ? 'New salary approved ✅' : 'Reminder tomorrow'); renderView(); });
  });
  if (isCur) appendTeamBoard(v);
  window.ownerExtras?.home?.(v);
}

async function adminLeaves(v) {
  const leaves = await api('/api/admin/leaves');
  const pending = leaves.filter((l) => l.status === 'pending');
  updateBadge(pending.length);
  const pa = S.settings.paidLeavesPerMonth;
  const item = (l) => `
    <li>
      <div class="row between"><b>${esc(l.name)}</b>${pill(l.status, l.status)}</div>
      <div>${esc(fmtDate(l.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</div>
      <div class="small" style="margin:.25rem 0">“${esc(l.reason)}”</div>
      <div class="small muted">Requested ${esc(new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(l.createdAt))} · Paid leaves used in ${esc(fmtMonth(l.date.slice(0, 7)))}: <b>${l.paidLeavesUsed}/${pa}</b></div>
      ${l.adminNote ? `<div class="small muted">Note: ${esc(l.adminNote)}</div>` : ''}
      ${l.status === 'pending' ? `
        ${l.paidLeavesUsed >= pa ? `<div class="notice warn small" style="margin:.5rem 0 0">Monthly leave limit reached — if approved, this day counts as <b>absent</b> (salary cut).</div>` : ''}
        <input placeholder="Note to staff (optional)" data-note="${l.id}" style="margin-top:.5rem">
        <div class="row" style="margin-top:.5rem"><button class="ok sm" data-act="approved" data-id="${l.id}" style="flex:1">Approve</button><button class="danger sm" data-act="rejected" data-id="${l.id}" style="flex:1">Reject</button></div>`
        : `<div class="row" style="margin-top:.3rem"><button class="ghost sm" data-act="${l.status === 'approved' ? 'rejected' : 'approved'}" data-id="${l.id}">Change to ${l.status === 'approved' ? 'rejected' : 'approved'}</button></div>`}
    </li>`;
  const done = leaves.filter((l) => l.status !== 'pending');
  v.innerHTML = `
    <div class="card"><h2>Pending requests (${pending.length})</h2>
      ${pending.length ? `<ul class="list">${pending.map(item).join('')}</ul>` : '<p class="muted">No pending requests. 🎉</p>'}</div>
    <div class="card"><h2>History</h2>
      ${done.length ? `<ul class="list">${done.map(item).join('')}</ul>` : '<p class="muted">Nothing yet.</p>'}</div>`;
  v.querySelectorAll('[data-act]').forEach((b) => b.onclick = () => withBtn(b, async () => {
    const note = v.querySelector(`[data-note="${b.dataset.id}"]`)?.value || '';
    await api('/api/admin/leaves/' + b.dataset.id, { method: 'POST', body: { status: b.dataset.act, note } });
    toast('Leave ' + b.dataset.act); renderView();
  }));
}

async function adminStaff(v) {
  const r = await api('/api/admin/overview?month=' + curMonth());
  updateBadge(r.pendingLeaves);
  v.innerHTML = `
    <div class="card"><div class="row between"><h2>Staff</h2><button class="sm" id="addUser">+ Add staff</button></div>
      ${moneyBar(r.moneyVisible)}
      <ul class="list">${r.staff.map((s) => `
        <li class="row between">
          <div class="row" style="gap:.6rem"><div class="avatar">${esc(initials(s.user.name))}</div>
            <div><b>${esc(s.user.name)}</b> <span class="small muted">@${esc(s.user.username)}</span>${s.user.active ? '' : ' <span class="pill absent">Disabled</span>'}
            <div class="small muted">${esc(scheduleSummary(s.user.schedule))}${r.moneyVisible ? ` · ${s.user.salary ? money(s.user.salary) : '<span style="color:var(--warn)">salary not set</span>'}` : ''}</div></div></div>
          <button class="secondary sm" data-open="${esc(s.user.username)}">Manage</button>
        </li>`).join('')}</ul></div>`;
  bindMoneyBar(v);
  v.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { S.staffUser = b.dataset.open; renderView(); });
  v.querySelector('#addUser').onclick = () => openModal(`
    <h2>Add staff member</h2>
    <form id="addForm"><div class="fields">
      <div class="full"><label>Full name</label><input name="name" required></div>
      <div><label>Username</label><input name="username" autocapitalize="none" required></div>
      <div><label>Password</label><input name="password" minlength="6" required></div>
      <div><label>Shift start</label><input type="time" name="shiftStart" value="09:00" required></div>
      <div><label>Shift end</label><input type="time" name="shiftEnd" value="18:00" required></div>
      <div class="full small muted" style="margin-top:.3rem">Working days and per-day hours can be changed after adding (Staff → Manage).</div>
      ${r.moneyVisible ? '<div class="full"><label>Monthly salary (Rs)</label><input type="number" name="salary" min="0" step="1" value="0" inputmode="numeric"></div>' : '<div class="full small muted">🔒 Salary can be set after tapping “Show salaries”.</div>'}
    </div><div class="error" id="addErr"></div>
    <div class="row"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Add</button></div></form>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    const f = m.querySelector('#addForm');
    f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button:last-child'), async () => {
      try { await api('/api/admin/users', { method: 'POST', body: formData(f) }); closeModal(); toast('Staff added'); renderView(); }
      catch (err) { m.querySelector('#addErr').textContent = err.message; }
    }); };
  });
}

async function adminStaffDetail(v) {
  const username = S.staffUser;
  const [r, projects] = await Promise.all([api(`/api/admin/users/${encodeURIComponent(username)}/month?month=${S.month}`), api('/api/admin/projects')]);
  const u = r.user; const t = r.totals;
  const asg = (pid) => (u.projects || []).find((a) => a.projectId === pid);
  v.innerHTML = `
    <button class="ghost" id="back">‹ All staff</button>
    <div class="card">
      <div class="row" style="gap:.7rem"><div class="avatar">${esc(initials(u.name))}</div><div><h2 style="margin:0">${esc(u.name)}</h2><div class="small muted">@${esc(u.username)}</div></div></div>
      <form id="profForm"><div class="fields">
        <div class="full"><label>Full name</label><input name="name" value="${esc(u.name)}" required></div>
        <div class="full"><label>Working days &amp; hours</label>${scheduleEditor(u.schedule)}
          <div class="small muted">Untick a day to make it an off day. If the end time is earlier than the start (e.g. 10:00 PM – 2:00 AM), the shift ends the next day.</div></div>
        <div><label>Monthly salary (Rs)</label>${r.moneyVisible ? `<input type="number" name="salary" min="0" step="1" inputmode="numeric" value="${esc(u.salary)}">` : `<button type="button" class="secondary block" data-unlock>🔒 Show</button>`}</div>
        <div><label>Account</label><select name="active"><option value="1" ${u.active ? 'selected' : ''}>Active</option><option value="0" ${u.active ? '' : 'selected'}>Disabled</option></select></div>
        <div class="full"><label class="inline-check" style="font-weight:600"><input type="checkbox" name="rules" ${u.noAttendance ? '' : 'checked'}> Attendance rules apply (punch in/out, late, absent, leave limits, salary cuts, reminders)</label></div>
        <div class="full"><label class="inline-check"><input type="checkbox" name="minuteCut" ${u.minuteCut ? 'checked' : ''}> Cut pay for short time at the hourly rate (minutes late in + minutes early out)</label></div>
        <div class="full"><label class="inline-check"><input type="checkbox" name="anyLocation" ${u.anyLocation ? 'checked' : ''}> Can punch in from anywhere (not only at the office)</label></div>
        <div class="full"><label class="inline-check"><input type="checkbox" name="anyTime" ${u.anyTime ? 'checked' : ''}> Works any day, any time – no late / absent rules (for staff paid by the hour)</label></div>
        <div class="full"><label>Projects, project days &amp; targets</label>
          ${projects.length ? `<div class="sched">${projects.map((p) => { const a = asg(p.id); return `
            <div class="proj-row ${a ? '' : 'off'}" data-pid="${esc(p.id)}">
              <label class="sched-day"><input type="checkbox" data-k="on" ${a ? 'checked' : ''}> ${esc(p.name)}</label>
              <span class="small muted" style="text-align:right">${esc(targetRule(p))}</span>
              <div class="full-row"><span class="small muted">Works on this project on</span>${dayChips(a?.days, u.schedule.map((d) => d.on))}</div>
              <div><span class="small muted">Daily target (${esc(p.unit)})</span><input type="number" min="0" step="0.5" inputmode="decimal" data-k="daily" value="${a?.dailyTarget ?? ''}" placeholder="${p.targetMode === 'hour' ? 'auto: rate × hours' : 'auto ' + num(p.autoDailyTarget)}"></div>
              <div><span class="small muted">Monthly target</span><input type="number" min="0" step="1" inputmode="decimal" data-k="monthly" value="${a?.monthlyTarget ?? ''}" placeholder="auto"></div>
            </div>`; }).join('')}</div>
            <div class="small muted">Untick a day (e.g. Sat) to keep that day off this project. Empty target = <b>auto</b> (team share, or rate per hour × shift hours); monthly = sum of the days. Leave days are made up on the other days.</div>`
          : '<div class="small muted">No projects yet. Add one in the Projects tab.</div>'}</div>
        <div class="full"><label>Reset password (leave empty to keep)</label><input name="password" minlength="6" autocomplete="new-password" placeholder="New password"></div>
      </div>
      ${r.moneyVisible ? `<div class="small muted" style="margin-top:.4rem">Per-day rate = salary ÷ 30 = <b>${money(r.perDay)}</b>.</div>` : ''}
      <button class="block" id="saveProf" style="margin-top:.7rem">Save</button></form>
    </div>
    ${r.work.length ? `<div class="card"><div class="row between"><h2>🎯 ${esc(r.work[0].unit[0].toUpperCase() + r.work[0].unit.slice(1))} – ${esc(fmtMonth(S.month))}</h2></div>${workBlock(r.work)}</div>` : ''}
    <div class="card">
      <div class="row between"><h2>Monthly summary</h2>${monthPicker('s')}</div>
      ${statsBlock(t)}
      <div style="margin-top:.8rem">${moneyBar(r.moneyVisible)}</div>
      ${r.moneyVisible ? `<div style="margin-top:.8rem"><table class="calc"><tbody>
        <tr><td>${t.hourPay ? "Earned (hours × rate)" : "Monthly salary"}</td><td class="money" style="text-align:right">${money(t.salary)}</td></tr>
        ${t.hourPay ? '' : `<tr><td>Per day (salary ÷ 30)</td><td class="money" style="text-align:right">${money(r.perDay)}</td></tr>
        <tr><td>Absents (incl. ${t.unpaidLeaves} leave over limit) × ${money(r.perDay)}</td><td class="money" style="text-align:right;color:var(--bad)">− ${money(t.absents * r.perDay)}</td></tr>
        ${t.lateHours ? `<tr><td>Lates over the limit (${t.lateHours} × 1 hour)</td><td class="money" style="text-align:right;color:var(--bad)">− ${money(t.lateHourCut)}</td></tr>` : ''}
        <tr><td>Half days${t.lateHalfDays ? ` (${t.lateHalfDays} from lates)` : ''} × ${money(r.perDay / 2)}</td><td class="money" style="text-align:right;color:var(--bad)">− ${money(t.halfDays * r.perDay / 2)}</td></tr>
        `}${t.hourPay ? `<tr><td colspan="2" class="small" style="color:var(--info,#2563eb)">⏱ Paid by the hour: ${money(t.hourPay.full)} ÷ ${t.hourPay.hoursPerMonth} h = <b>${money(t.hourPay.rate)}/h</b> × <b>${num(t.hourPay.hours)} h</b> worked${t.hourPay.carry ? ` + <b>${num(t.hourPay.carry.hours)} h</b> from last month after its salary was paid (${esc(fmtDate(t.hourPay.carry.from, { day: 'numeric', month: 'short' }))}${t.hourPay.carry.to !== t.hourPay.carry.from ? '–' + esc(fmtDate(t.hourPay.carry.to, { day: 'numeric', month: 'short' })) : ''}) = ${money(t.hourPay.carry.amount)}` : ''} = <b>${money(t.hourPay.earned)}</b>${t.hourPay.capped ? ' (capped at the monthly salary)' : ''}. No late/absent cuts – missing time is just not paid.</td></tr>` : ''}
        ${t.waived ? `<tr><td>Not deducted (allowed by admin)</td><td class="money" style="text-align:right;color:var(--ok)">+ ${money(t.waived)}</td></tr>` : ''}
        ${t.bonus ? `<tr><td>Bonus from manager${t.bonusNote ? ' – ' + esc(t.bonusNote) : ''}</td><td class="money" style="text-align:right;color:var(--ok)">+ ${money(t.bonus)}</td></tr>` : ''}
        ${t.extraBonus ? `<tr><td>Extra bonus${t.extraNote ? ' – ' + esc(t.extraNote) : ''}</td><td class="money" style="text-align:right;color:var(--ok)">+ ${money(t.extraBonus)}</td></tr>` : ''}
        <tr><td><b>Net salary</b></td><td class="money" style="text-align:right"><b>${money(t.netSalary)}</b></td></tr>
        ${r.clientPays ? `<tr><td class="small">Client pays (${esc(r.clientPays.names.join(', '))})</td><td class="money" style="text-align:right">${money(r.clientPays.amount)}</td></tr>
        <tr><td class="small"><b>You keep</b> (client − ${esc(u.name.split(' ')[0])}'s pay)</td><td class="money" style="text-align:right;color:var(--ok)"><b>${money(r.clientPays.keep)}</b></td></tr>` : ''}
      </tbody></table></div>` : `<p class="small muted">Deductions: <b>${t.deductionDays}</b> day(s) (${t.absents} absent, ${t.halfDays} half day). Amounts are hidden.</p>`}
      ${t.pendingLeaves ? `<div class="notice warn small" style="margin-top:.6rem">${t.pendingLeaves} leave request(s) still pending this month.</div>` : ''}
    </div>
    ${r.moneyVisible ? '<div id="slipBox"></div>' : ''}
    <div class="card"><h2>Daily log</h2>${dayRows(r.days, { admin: true })}</div>
    <div class="card"><h2>Remove profile</h2><p class="small muted">Deletes ${esc(u.name)}'s login, attendance, leaves and project work records permanently. To only block login, set Account to Disabled instead.</p>
      <button class="danger block" id="delUser">Delete ${esc(u.name)}'s profile</button></div>`;
  bindMoneyBar(v);
  if (r.moneyVisible) slipCard(v.querySelector('#slipBox'), r);
  bindMonthPicker(v, renderView);
  v.querySelectorAll('.proj-row [data-k=on]').forEach((c) => c.onchange = () => c.closest('.proj-row').classList.toggle('off', !c.checked));
  v.querySelector('#delUser').onclick = () => openModal(`<h2>Delete ${esc(u.name)}?</h2>
    <p>This permanently removes the profile and all of its records. This cannot be undone.</p>
    <label>Type <b>${esc(u.username)}</b> to confirm</label><input id="cf" autocapitalize="none">
    <div class="row" style="margin-top:.8rem"><button class="secondary" id="no" style="flex:1">Cancel</button><button class="danger" id="yes" style="flex:1" disabled>Delete</button></div>`, (m) => {
    const yes = m.querySelector('#yes');
    m.querySelector('#cf').oninput = (e) => { yes.disabled = e.target.value.trim().toLowerCase() !== u.username; };
    m.querySelector('#no').onclick = closeModal;
    yes.onclick = () => withBtn(yes, async () => {
      await api('/api/admin/users/' + encodeURIComponent(u.username), { method: 'DELETE' });
      closeModal(); toast('Profile deleted'); S.staffUser = null; renderView();
    });
  });
  v.querySelector('#back').onclick = () => { S.staffUser = null; renderView(); };
  const f = v.querySelector('#profForm');
  bindScheduleEditor(f);
  f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('#saveProf'), async () => {
    const d = formData(f);
    const projectsBody = [...f.querySelectorAll('.proj-row')].filter((row) => row.querySelector('[data-k=on]').checked).map((row) => ({
      projectId: row.dataset.pid, dailyTarget: row.querySelector('[data-k=daily]').value || null, monthlyTarget: row.querySelector('[data-k=monthly]').value || null, days: readDays(row),
    }));
    const body = { name: d.name, schedule: readSchedule(f), active: d.active === '1', projects: projectsBody, noAttendance: !d.rules, minuteCut: !!d.minuteCut, anyLocation: !!d.anyLocation, anyTime: !!d.anyTime };
    if (r.moneyVisible) body.salary = Number(d.salary || 0);
    if (d.password) body.password = d.password;
    await api('/api/admin/users/' + encodeURIComponent(username), { method: 'PUT', body });
    toast('Saved'); renderView();
  }); };
  v.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => editDay(u, r.days.find((d) => d.date === b.dataset.edit)));
  v.querySelectorAll('[data-reset]').forEach((b) => b.onclick = () => resetDay(u, b.dataset.reset));
  window.ownerExtras?.staff?.(v, u);
}

function editDay(u, d) {
  const ov = d.override || '';
  openModal(`
    <h2>${esc(u.name)} · ${esc(fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' }))}</h2>
    <p class="small muted">Current: ${pill(d.status, d.statusLabel)} · ${d.shift?.on ? 'Shift ' + shiftText(d.shift) : 'Off day in schedule'}</p>
    <form id="dayForm"><div class="fields">
      <div><label>Punch in</label><input type="time" name="in" value="${esc(hhmm(d.in))}"></div>
      <div><label>Punch out</label><input type="time" name="out" value="${esc(hhmm(d.out))}"></div>
      <div class="full"><label>Mark day as</label><select name="override">
        <option value="" ${ov === '' ? 'selected' : ''}>Automatic (from punches / leave)</option>
        <option value="present" ${ov === 'present' ? 'selected' : ''}>Present (excuse late)</option>
        <option value="halfday" ${ov === 'halfday' ? 'selected' : ''}>Half day</option>
        <option value="absent" ${ov === 'absent' ? 'selected' : ''}>Absent</option>
        <option value="leave" ${ov === 'leave' ? 'selected' : ''}>Paid leave</option>
        <option value="off" ${ov === 'off' ? 'selected' : ''}>Off / holiday (no cut)</option>
      </select></div>
      <div class="full"><label>Note</label><input name="note" value="${esc(d.note === 'Leave request pending' ? '' : d.note)}" maxlength="300" placeholder="e.g. forgot to punch out"></div>
    </div>
    <p class="small muted">For a night shift, a punch-out time earlier than the punch-in is saved on the next day.</p>
    <div class="row"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Save</button></div>
    <button type="button" class="danger block" id="rs" style="margin-top:.6rem">Reset this day (delete punch in/out)</button></form>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    m.querySelector('#rs').onclick = () => resetDay(u, d.date);
    const f = m.querySelector('#dayForm');
    f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button:last-child'), async () => {
      const x = formData(f);
      await api('/api/admin/attendance', { method: 'PUT', body: { username: u.username, date: d.date, in: x.in || null, out: x.in ? (x.out || null) : null, override: x.override || null, note: x.note } });
      closeModal(); toast('Day updated'); renderView();
    }); };
  });
}

/* ---------------- Markups (projects + daily entry) ---------------- */
function todayLocal() { return new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now()); }
function addDaysStr(d, n) { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); }

async function adminMarkups(v) {
  S.markDate = S.markDate || todayLocal();
  const [r, pend] = await Promise.all([api('/api/admin/production?date=' + S.markDate), api('/api/admin/reports')]);
  S.pendingReports = pend.length; updateReportBadge(pend.length);
  const sel = r.projects.find((p) => p.id === S.markProj) || r.projects[0];
  if (sel) S.markProj = sel.id;
  v.innerHTML = `
    <div class="card">
      <div class="row between"><h2>Daily work entry</h2>
        <div class="row" style="gap:.4rem">
          <button class="secondary sm" data-dd="-1" aria-label="Previous day">‹</button>
          <input type="date" id="mdate" value="${esc(S.markDate)}" min="${esc(r.editableFrom)}" max="${esc(r.today)}" style="width:auto;padding:.4rem .5rem">
          <button class="secondary sm" data-dd="1" aria-label="Next day" ${S.markDate >= r.today ? 'disabled' : ''}>›</button>
        </div></div>
      ${r.projects.length > 1 ? `<label style="margin-top:.6rem">Project</label>
      <div class="chips proj-pick">${r.projects.map((p) => `<button type="button" class="chip-btn ${p.id === sel.id ? 'on' : ''}" data-pickproj="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>` : ''}
      ${S.markDate < r.editableFrom ? `<div class="notice bad small" style="margin-top:.5rem">🔒 This day is locked. The admin can change this month only — ask the owner.</div>` : ''}
      <details class="howto"><summary>How it works</summary>      <div class="small muted">1) Type each person's <b>own</b> count for <b>${esc(fmtDate(S.markDate, { weekday: 'long', day: 'numeric', month: 'long' }))}</b> (without shared work). 2) Add shared work once below – each person's part is added to their count. 3) Check the totals and tap <b>Confirm &amp; save</b>.<br><b>M</b> = markups · <b>H</b> = hours worked. Per-hour projects only need <b>H</b>; weekend shift hours on them are filled in when the person punches out.</div></details>
      ${r.projects.length ? '<button class="block secondary" id="shareRep" style="margin-top:.7rem">📤 Share daily report (image / WhatsApp)</button>' : ''}
    </div>
    ${pend.filter((x) => !(x.date === S.markDate && sel && x.projectId === sel.id)).length ? `<div class="notice warn small">📥 Other reports waiting: ${pend.filter((x) => !(x.date === S.markDate && sel && x.projectId === sel.id)).map((x) => `<button type="button" class="ghost sm" data-goreport="${esc(x.id)}">${esc(x.name)} ${num(x.count)} · ${esc(x.project)} · ${esc(fmtDate(x.date))}</button>`).join(' ')}</div>` : ''}
    ${r.projects.length ? [sel].map((p) => `
    <form class="card prod" data-pid="${esc(p.id)}" ${S.markDate < r.editableFrom ? 'data-locked="1"' : ''}>
      ${pend.filter((x) => x.date === S.markDate && x.projectId === p.id).length ? `<div class="report-queue"><b>📥 Reported by staff — verify</b>
        ${pend.filter((x) => x.date === S.markDate && x.projectId === p.id).map((x) => `<div class="rq-row" data-rep="${esc(x.id)}" data-who="${esc(x.username)}">
          <div style="min-width:0"><b>${esc(x.name)}</b> <span class="small muted">${fmtTime(x.at)}${x.hours ? ` · ${fmtHM(x.hours)} h` : ''}${x.note ? ` · “${esc(x.note)}”` : ''}</span></div>
          <input type="number" min="0" step="0.5" inputmode="decimal" value="${x.count}" aria-label="Verified count" data-rc>
          <input type="hidden" value="${x.hours ?? ''}" data-rh>
          <button type="button" class="ok sm" data-repok>✓ Add</button><button type="button" class="ghost sm" data-repno style="color:var(--bad)">✕</button>
        </div>`).join('')}
        <div class="small muted">✓ Add puts the number into that person's count below (saved straight away).</div></div>` : ''}
      ${p.perHour ? `<div class="row between"><h2 style="margin:0">${esc(p.name)} <span class="pill off">per hour</span></h2><span class="small">today <b>${fmtHM(p.members.reduce((x, m) => x + (m.hours || 0), 0))} H</b> · this week <b>${fmtHM(p.members.reduce((x, m) => x + (m.weekHours || 0), 0))} H</b> · month <b>${fmtHM(p.members.reduce((x, m) => x + (m.monthHours || 0), 0))} H</b></span></div>
        ${p.week ? `<div class="small muted">Week: ${esc(fmtDate(p.week.from, { weekday: 'short', day: 'numeric', month: 'short' }))} – ${esc(fmtDate(p.week.to, { weekday: 'short', day: 'numeric', month: 'short' }))} (starts ${p.week.startDay === 0 ? 'Sunday' : 'Monday'})</div>` : ''}`
      : `<div class="row between"><h2 style="margin:0">${esc(p.name)}</h2><span class="small"><b>${num(p.teamDone)}</b> / ${num(p.teamTarget)} ${esc(p.unit)} · ${pctText(p.teamDone, p.teamTarget)}</span></div>
      ${progress(p.teamDone, p.teamTarget)}`}
      ${p.autoRule ? `<div class="notice small" style="margin:.3rem 0 .2rem">⚙️ <b>Filled in automatically:</b> ${num(p.autoRule.hoursPerDay)} h every ${p.autoRule.days.map((d0) => WD[d0]).join(' & ')} – ${p.autoRule.split.map((x) => `${esc(x.name)} ${fmtHM(x.hours)} h`).join(', ')}.${p.autoRule.monthlyHours ? ` Stops at ${num(p.autoRule.monthlyHours)} h a month (${p.autoRule.split.map((x) => `${esc(x.name)} ${num(p.autoRule.monthlyHours * x.hours / p.autoRule.hoursPerDay)} h`).join(', ')}).` : ''} Change a day's hours here if it was different.</div>` : ''}
      ${p.perHour ? '<div class="small muted" style="margin:.3rem 0 .2rem">Type the <b>hours worked (H)</b> for each person. Shift hours are filled in when they punch out.</div>' : `<div class="small muted" style="margin:.3rem 0 .2rem">${esc(p.targetMode === 'hour' ? `${num(p.ratePerHour)} ${p.unit}/hour per person` : `Team target ${num(p.teamDailyTarget)}/day`)} · today ${num(p.teamTarget)} · month so far ${num(p.teamMonthDone)} / ${num(p.teamMonthTarget)}${p.teamStretch ? ` · 🎯 goal ${num(p.teamStretch)}` : ''}</div>`}
      ${p.members.length ? p.members.map((m) => `
        <div class="prod-row">
          <div style="min-width:0"><b>${esc(m.name)}</b>
            <div class="small muted">${m.offDay ? 'Off day' : m.notOnProject ? 'Not on this project today' : m.onLeave ? 'On leave (target moved to other days)' : p.perHour ? `This week <b>${fmtHM(m.weekHours || 0)} H</b> · this month <b>${fmtHM(m.monthHours || 0)} H</b>${m.hourPlan ? ` / ${num(m.hourPlan.month)} H · today's target <b>${num(m.hourPlan.today)} H</b>` : ''}` : `Target ${num(m.target)}${m.custom ? ' (custom)' : ''}${m.target > m.base ? ` ↑ catching up (normal ${num(m.base)})` : ''}${m.pace && m.pace !== 1 ? ` · doing ${Math.round(m.pace * 100)}% of normal${m.pace > 1 ? ' → takes more' : ' → takes less'}` : ''}`}${p.perHour ? '' : ` · month ${num(m.monthDone)} / ${num(m.monthTarget)} (${pctText(m.monthDone, m.monthTarget)})`}</div>
            ${p.perHour ? (m.hourPlan ? progress(m.hourPlan.done, m.hourPlan.month) : '') : progress(m.done || 0, m.target)}
          </div>
          <div class="two-in ${p.perHour ? 'h-only' : ''}"><label class="${p.perHour ? 'cnt-hide' : ''}"><span title="${esc(p.unit)}">${p.unit === 'markups' ? 'M' : esc(p.unit)}</span><input type="number" min="0" step="0.5" inputmode="decimal" data-user="${esc(m.username)}" value="${m.own ?? ''}" placeholder="0" aria-label="${esc(m.name)} ${esc(p.unit)}"></label>
            <label><span title="hours">H</span><input ${HM_ATTR} data-hours="${esc(m.username)}" value="${fmtHM(m.hours)}" aria-label="${esc(m.name)} hours (e.g. 11:20)"></label></div>
          <div class="small" data-detail="${esc(m.username)}" style="grid-column:1/-1;margin-top:-.3rem"></div>
        </div>`).join('') : '<p class="muted">Nobody is assigned. Assign people in Staff → Manage, or edit the project below.</p>'}
      ${p.members.length >= 2 && !p.perHour ? `<div class="shared-box">
        <div class="row between"><b>🤝 Shared work</b><button type="button" class="secondary sm" data-addsh>+ Add shared</button></div>
        <details class="howto"><summary class="small">What is shared work?</summary><div class="small muted">Markups done together by 2 or more people. Type each person's <b>own</b> markups above, and the shared ones only here — each person's part is <b>added</b> to their count. E.g. Usman 3, Gull 2, 12 shared equally → Usman 3 + 6 = <b>9</b>, Gull 2 + 6 = <b>8</b>, team <b>17</b>.</div></details>
        <div class="sh-list">${p.shared.map((e) => sharedEntryHtml(p, e)).join('')}</div>
      </div>` : ''}
      <div class="prod-row admin-row">
        <div style="min-width:0"><b>👤 Admin (own work)</b>
          <label class="small inline-check"><input type="checkbox" data-incl="${esc(p.id)}" ${p.includeAdmin ? 'checked' : ''}> Count in team total</label>
          <div class="small muted">Month so far ${num(p.adminMonthDone)}${p.adminTarget ? ` · 🔒 silent target <b>${num(p.adminTarget)}</b> (team goal ${num(p.teamGoal)}) · team bonus unlocks at ${num(p.unlockAt)}` : ''}</div></div>
        <input type="number" min="0" step="0.5" inputmode="decimal" data-user="admin" value="${p.adminOwn ?? p.adminDone ?? ''}" placeholder="0" aria-label="Admin ${esc(p.unit)} done">
        <div class="small" data-detail="admin" style="grid-column:1/-1"></div>
      </div>
      <div class="day-total" data-daytotal></div>
      <button class="block saveprod" style="margin-top:.7rem" ${S.markDate < r.editableFrom ? 'disabled' : ''}>Confirm &amp; save day</button>
      ${isOwner() ? `<button type="button" class="ghost block" data-moveday style="margin-top:.3rem">📅 Move this day's work to another date…</button>` : ''}
      <button type="button" class="ghost block" data-resetday style="color:var(--bad);margin-top:.3rem">Reset this day for ${esc(p.name)}</button>
    </form>`).join('') : '<div class="card"><p class="muted">No active projects. Add one below.</p></div>'}
    <div class="card row between"><span class="small muted">Add projects, set targets and assign people in the Projects tab.</span><button class="secondary sm" id="goProj">Projects →</button></div>
`;
  v.querySelector('#mdate').onchange = (e) => { if (e.target.value) { S.markDate = e.target.value; renderView(); } };
  v.querySelectorAll('[data-dd]').forEach((b) => b.onclick = () => { S.markDate = addDaysStr(S.markDate, Number(b.dataset.dd)); renderView(); });
  v.querySelectorAll('[data-pickproj]').forEach((b) => b.onclick = () => { S.markProj = b.dataset.pickproj; renderView(); });
  v.querySelectorAll('[data-goreport]').forEach((b) => b.onclick = () => { const x = pend.find((y) => y.id === b.dataset.goreport); S.markDate = x.date; S.markProj = x.projectId; renderView(); });
  v.querySelectorAll('.rq-row').forEach((row) => {
    const f = row.closest('form'); const p = r.projects.find((x) => x.id === f.dataset.pid);
    const done = (msg) => { row.remove(); S.pendingReports = Math.max(0, (S.pendingReports ?? pend.length) - 1); updateReportBadge(S.pendingReports); if (!f.querySelector('.rq-row')) f.querySelector('.report-queue')?.remove(); toast(msg); };
    row.querySelector('[data-repok]').onclick = (e) => withBtn(e.target, async () => {
      const add = Number(row.querySelector('[data-rc]').value || 0);
      const addH = Number(row.querySelector('[data-rh]').value || 0);
      await api('/api/admin/reports/' + row.dataset.rep, { method: 'POST', body: { action: 'accept', count: add } });
      const hb = f.querySelector(`[data-hours="${row.dataset.who}"]`);
      if (hb && addH) hb.value = fmtHM((parseHM(hb.value) || 0) + addH);
      // show it in the person's box without losing anything else typed on this screen
      const box = f.querySelector(`[data-user="${row.dataset.who}"]`);
      if (box) { box.value = Math.round((Number(box.value || 0) + add) * 10) / 10; updateDayTotal(f, p); }
      done(`Added ${num(add)} to ${row.querySelector('b').textContent}`);
    });
    row.querySelector('[data-repno]').onclick = (e) => withBtn(e.target, async () => {
      await api('/api/admin/reports/' + row.dataset.rep, { method: 'POST', body: { action: 'reject' } });
      done('Report rejected');
    });
  });
  v.querySelectorAll('form.prod').forEach((f) => {
    const p = r.projects.find((x) => x.id === f.dataset.pid);
    const recalc = () => updateDayTotal(f, p);
    f.querySelector('[data-moveday]')?.addEventListener('click', () => openModal(`<h2>Move work from ${esc(fmtDate(S.markDate, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</h2>
      <p class="small muted">For work typed on the wrong day (e.g. in December but it belongs to November). Counts, hours, shared work and admin count move to the new date and are added to anything already there.</p>
      <form id="mvf"><label>Move to date</label><input type="date" name="to" max="${esc(r.today)}" required>
        <label class="inline-check" style="margin-top:.5rem"><input type="checkbox" name="all"> All projects on this day (not only ${esc(p.name)})</label>
        <div class="row" style="margin-top:.7rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Move</button></div></form>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const mf2 = m.querySelector('#mvf');
      mf2.onsubmit = (e) => { e.preventDefault(); withBtn(mf2.querySelector('button:not([type=button])'), async () => {
        const x = formData(mf2);
        await api('/api/owner/move-work', { method: 'POST', body: { from: S.markDate, to: x.to, projectId: x.all ? null : p.id } });
        closeModal(); toast('Moved to ' + fmtDate(x.to)); S.markDate = x.to; renderView();
      }); };
    }));
    f.querySelector('[data-resetday]').onclick = () => openModal(`<h2>Reset ${esc(p.name)} for ${esc(fmtDate(S.markDate))}?</h2>
      <p>This clears everyone's count, the admin's count and all shared work for this project on this day.</p>
      <div class="row"><button class="secondary" id="no" style="flex:1">Cancel</button><button class="danger" id="yes" style="flex:1">Reset day</button></div>`, (m) => {
      m.querySelector('#no').onclick = closeModal;
      m.querySelector('#yes').onclick = (e) => withBtn(e.target, async () => {
        await api('/api/admin/production', { method: 'PUT', body: { date: S.markDate, reset: p.id } });
        closeModal(); toast('Day reset'); renderView();
      });
    });
    f.querySelectorAll('.sh-entry').forEach((el) => bindSharedEntry(el, p, recalc));
    f.querySelector('[data-addsh]')?.addEventListener('click', () => {
      const list = f.querySelector('.sh-list');
      list.insertAdjacentHTML('beforeend', sharedEntryHtml(p, null));
      bindSharedEntry(list.lastElementChild, p, recalc);
      list.lastElementChild.querySelector('[data-shc]').focus();
      recalc();
    });
    f.querySelectorAll('[data-user]').forEach((i) => i.addEventListener('input', recalc));
    recalc();
    f.onsubmit = (e) => {
      e.preventDefault();
      withBtn(f.querySelector('.saveprod'), async () => {
        const entries = [...f.querySelectorAll('[data-user]')].map((i) => {
          const h = f.querySelector(`[data-hours="${i.dataset.user}"]`);
          return { username: i.dataset.user, projectId: f.dataset.pid, done: i.value === '' ? null : Number(i.value), ...(h ? { hours: h.value.trim() === '' ? null : h.value.trim() } : {}) };
        });
        const shared = readShared(f);
        await api('/api/admin/production', { method: 'PUT', body: { date: S.markDate, entries, shared: { [f.dataset.pid]: shared } } });
        toast('Day saved'); renderView();
      });
    };
  });
  v.querySelector('#goProj').onclick = () => { S.tab = 'projects'; renderShell(); };
  v.querySelectorAll('[data-incl]').forEach((c) => c.onchange = async () => {
    // save the setting quietly and update the totals in place (typed numbers are kept)
    const f = c.closest('form'); const p = r.projects.find((x) => x.id === c.dataset.incl);
    p.includeAdmin = c.checked; updateDayTotal(f, p);
    try { await api('/api/admin/projects/' + c.dataset.incl, { method: 'PUT', body: { includeAdmin: c.checked } }); toast(c.checked ? "Admin's work counts in team total" : "Admin's work not counted in team total"); }
    catch (e) { toast(e.message, true); c.checked = !c.checked; p.includeAdmin = c.checked; updateDayTotal(f, p); }
  });
  v.querySelector('#shareRep')?.addEventListener('click', () => shareReport(r));
}

/** Explains how the team target is shared, e.g. "350 ÷ 3 people = 117 each (team total 351)". */
function splitLine(p) {
  const n = p.members.length;
  if (!n) return '<div class="notice warn small" style="margin:.5rem 0 0">No one is assigned to this project yet.</div>';
  if (p.targetMode === 'hour') return `<div class="notice small" style="margin:.5rem 0 0"><b>${n} ${n === 1 ? 'person' : 'people'}</b> assigned · each gets ${num(p.ratePerHour)} ${esc(p.unit)} × their shift hours (rounded up)</div>`;
  const custom = p.members.filter((m) => m.dailyTarget != null);
  const customSum = custom.reduce((x, m) => x + Number(m.dailyTarget), 0);
  const autoN = n - custom.length;
  const total = customSum + p.autoDailyTarget * autoN;
  const calc = custom.length
    ? `(${num(p.teamDailyTarget)} − ${num(customSum)} custom) ÷ ${autoN} = <b>${num(p.autoDailyTarget)} each</b>`
    : `${num(p.teamDailyTarget)} ÷ ${autoN} = <b>${num(p.autoDailyTarget)} each</b>`;
  return `<div class="notice small" style="margin:.5rem 0 0"><b>${n} ${n === 1 ? 'person' : 'people'}</b> assigned · ${autoN ? calc : 'all custom'} · team total per day <b>${num(total)}</b>${total >= p.teamDailyTarget ? ' ✓' : ` <span style="color:var(--bad)">(below ${num(p.teamDailyTarget)})</span>`}</div>`;
}
const targetRule = (p) => (p.targetMode === 'hour' ? `${num(p.ratePerHour)} ${p.unit}/hour per person` : `team ${num(p.teamDailyTarget)} ${p.unit}/day`);
/** Mon..Sun toggles for the days a person works on a project. Days off in their schedule are greyed out. */
function dayChips(days, schedOn) {
  return `<div class="chips">${ORDER.map((i) => { const off = schedOn && !schedOn[i]; return `<label class="chip ${off ? 'na' : ''}" title="${off ? 'Off day in schedule' : ''}"><input type="checkbox" data-day="${i}" ${off ? 'disabled' : ''} ${!off && (!days || days[i]) ? 'checked' : ''}>${WD[i].slice(0, 2)}</label>`; }).join('')}</div>`;
}
function readDays(row) {
  const days = [true, true, true, true, true, true, true];
  row.querySelectorAll('[data-day]').forEach((c) => { if (!c.disabled) days[Number(c.dataset.day)] = c.checked; });
  return days;
}

/* ---------------- Shared work entries ---------------- */
function sharedEntryHtml(p, e) {
  p = { ...p, members: [...p.members, { username: 'admin', name: 'Admin' }] }; // the admin can share work too
  const on = (u) => !!e?.people.some((x) => x.username === u);
  const share = (u) => e?.people.find((x) => x.username === u)?.share ?? '';
  const custom = e?.split === 'custom';
  return `<div class="sh-entry">
    <div class="row" style="gap:.5rem;flex-wrap:nowrap">
      <input type="number" min="0" step="0.5" inputmode="decimal" data-shc value="${e ? e.count : ''}" placeholder="How many" style="width:7.5rem" aria-label="Shared ${esc(p.unit)} count">
      <span class="small muted" style="flex:1">${esc(p.unit)} shared by:</span>
      <button type="button" class="ghost sm" data-shdel style="color:var(--bad)" aria-label="Remove shared entry">✕</button>
    </div>
    <div class="chips" style="margin:.45rem 0">${p.members.map((m) => `<label class="chip"><input type="checkbox" data-shp="${esc(m.username)}" ${on(m.username) ? 'checked' : ''}>${esc(m.name)}</label>`).join('')}</div>
    <div class="row" style="gap:.5rem"><span class="small muted">Split:</span>
      <select data-shsplit style="width:auto;padding:.35rem .5rem"><option value="equal" ${custom ? '' : 'selected'}>Equally</option><option value="custom" ${custom ? 'selected' : ''}>I'll decide</option></select></div>
    <div class="sh-custom">${p.members.map((m) => `<label class="sh-share" data-for="${esc(m.username)}"><span>${esc(m.name)}</span><input type="number" min="0" step="0.5" inputmode="decimal" data-shs="${esc(m.username)}" value="${esc(String(share(m.username)))}" placeholder="0"></label>`).join('')}</div>
    <div class="small" data-shprev></div>
  </div>`;
}
function bindSharedEntry(el, p, recalc) {
  const refresh = () => {
    const count = Number(el.querySelector('[data-shc]').value || 0);
    const who = [...el.querySelectorAll('[data-shp]:checked')].map((c) => c.dataset.shp);
    const custom = el.querySelector('[data-shsplit]').value === 'custom';
    el.querySelectorAll('.sh-share').forEach((l) => l.classList.toggle('hidden', !custom || !who.includes(l.dataset.for)));
    const prev = el.querySelector('[data-shprev]');
    let ok = true, msg;
    if (!count) msg = '<span class="muted">Enter how many were shared.</span>';
    else if (who.length < 2) { ok = false; msg = '<span style="color:var(--warn)">Tick at least 2 people.</span>'; }
    else if (!custom) msg = `${num(count)} ÷ ${who.length} = <b>${num(Math.floor((count / who.length) * 100) / 100)} each</b>`;
    else {
      const sum = who.reduce((x, u) => x + Number(el.querySelector(`[data-shs="${u}"]`).value || 0), 0);
      ok = Math.abs(sum - count) < 0.011;
      msg = ok ? `Shares add up to <b>${num(sum)}</b> ✓` : `<span style="color:var(--bad)">Shares add up to ${num(sum)} — must be ${num(count)}</span>`;
    }
    el.dataset.ok = ok ? '1' : '0';
    prev.innerHTML = msg;
    recalc();
  };
  el.querySelectorAll('input, select').forEach((i) => i.addEventListener('input', refresh));
  el.querySelectorAll('select, [type=checkbox]').forEach((i) => i.addEventListener('change', refresh));
  el.querySelector('[data-shdel]').onclick = () => { el.remove(); recalc(); };
  refresh();
}
function readShared(f) {
  const out = [];
  for (const el of f.querySelectorAll('.sh-entry')) {
    const count = Number(el.querySelector('[data-shc]').value || 0);
    if (!count) continue;
    if (el.dataset.ok !== '1') throw new Error('Fix the shared work entry (tick 2+ people, shares must add up)');
    const custom = el.querySelector('[data-shsplit]').value === 'custom';
    const people = [...el.querySelectorAll('[data-shp]:checked')].map((c) => ({ username: c.dataset.shp, ...(custom ? { share: Number(el.querySelector(`[data-shs="${c.dataset.shp}"]`).value || 0) } : {}) }));
    out.push({ count, people });
  }
  return out;
}
/** Per person from the shared entries in the form: full shared count, own share, partners' part. */
function formShares(f) {
  const per = {};
  for (const el of f.querySelectorAll('.sh-entry')) {
    const count = Number(el.querySelector('[data-shc]').value || 0);
    const who = [...el.querySelectorAll('[data-shp]:checked')].map((c) => c.dataset.shp);
    if (!count || who.length < 2) continue;
    const custom = el.querySelector('[data-shsplit]').value === 'custom';
    for (const u of who) {
      const share = custom ? Number(el.querySelector(`[data-shs="${u}"]`).value || 0) : count / who.length;
      const x = (per[u] ||= { full: 0, share: 0, partners: 0 });
      x.full += count; x.share += share; x.partners += count - share;
    }
  }
  return per;
}
function updateDayTotal(f, p) {
  const typed = [...f.querySelectorAll('[data-user]:not([data-user=admin])')];
  const typedSum = typed.reduce((x, i) => x + Number(i.value || 0), 0);
  const inclAdm = f.querySelector('[data-incl]')?.checked;
  const per = formShares(f);
  const r2 = (n) => Math.round(n * 100) / 100;
  const admOwn = Number(f.querySelector('[data-user=admin]')?.value || 0), admShare = per.admin ? per.admin.share : 0;
  const adm = r2(admOwn + admShare);
  const admBox = f.querySelector('[data-detail="admin"]');
  if (admBox) admBox.innerHTML = admShare ? `Own ${num(admOwn)} + ${num(r2(admShare))} shared = <b>${num(adm)}</b>${inclAdm ? '' : ' <span class="muted">(not in team total)</span>'}` : '';
  let problem = false, credited = 0, removed = 0;
  for (const i of typed) {
    const u = i.dataset.user; const t = Number(i.value || 0); const x = per[u];
    const box = f.querySelector(`[data-detail="${u}"]`);
    const c = r2(t + (x ? x.share : 0));
    credited += c; removed += x ? x.share : 0;
    if (!box) continue;
    if (!x) { box.innerHTML = ''; continue; }
    box.innerHTML = `Own ${num(t)} + ${num(r2(x.share))} shared = <b>${num(c)}</b>`;
  }
  const total = r2(credited + (inclAdm ? adm : 0));
  f.querySelector('[data-daytotal]').innerHTML = `<div class="row between"><span>Team total</span><b>${num(total)} / ${num(p.teamTarget)} ${esc(p.unit)} · ${pctText(total, p.teamTarget)}</b></div>
    <div class="small muted">Own ${num(typedSum)}${removed ? ` + ${num(r2(removed))} shared` : ''} = staff ${num(r2(credited))}${adm ? ` · admin ${num(adm)}${inclAdm ? '' : ' (not counted)'}` : ''}</div>
    ${problem ? '<div class="small" style="color:var(--bad)">Fix the red line above before saving.</div>' : ''}`;
  f.querySelector('.saveprod').disabled = problem || f.dataset.locked === '1';
}

/* ---------------- Daily report (image + text for group chat) ---------------- */
function reportText(r) {
  const lines = [`*${S.settings.companyName} – Daily work report*`, `📅 ${fmtDate(r.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`];
  for (const p of r.projects) {
    lines.push('', `*${p.name}* (team target ${num(p.teamTarget)} ${p.unit})`);
    for (const m of p.members.filter((x) => !x.notOnProject)) lines.push(`• ${m.name}: ${m.offDay ? 'off' : m.onLeave ? 'leave' : `${num(m.done || 0)} / ${num(m.target)} (${pctText(m.done || 0, m.target)})`}`);
    for (const e of p.shared || []) lines.push(`• Shared ${num(e.count)}: ${e.people.map((x) => `${x.name} ${num(x.share)}`).join(', ')}`);
    if (p.adminDone) lines.push(`• Admin: ${num(p.adminDone)}${p.includeAdmin ? '' : ' (not in team total)'}`);
    lines.push(`*Total: ${num(p.teamDone)} / ${num(p.teamTarget)} (${pctText(p.teamDone, p.teamTarget)})*`, `Month so far: ${num(p.teamMonthDone)} / ${num(p.teamMonthTarget)}`);
  }
  return lines.join('\n');
}
function reportCanvas(r) {
  const W = 1080, pad = 56, rowH = 74;
  const rowsPer = (p) => p.members.filter((m) => !m.notOnProject).length + (p.adminDone ? 1 : 0);
  const H = 230 + r.projects.reduce((h, p) => h + 175 + rowsPer(p) * rowH + 40, 0) + 40;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const font = (w, sz) => `${w} ${sz}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const rr = (x, y, w, h, rad, fill) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, Math.min(rad, h / 2)); else g.rect(x, y, w, h); g.fillStyle = fill; g.fill(); };
  const colour = (d, t) => (!t ? '#0f6b5c' : d / t >= 1 ? '#1f8a4c' : d / t >= 0.75 ? '#d99a1e' : '#c0392b');
  g.fillStyle = '#f4f6f5'; g.fillRect(0, 0, W, H);
  rr(0, 0, W, 190, 0, '#0f6b5c');
  g.fillStyle = '#fff'; g.font = font(800, 52); g.fillText(S.settings.companyName, pad, 92);
  g.font = font(500, 34); g.fillStyle = '#d5ece7';
  g.fillText(`Daily work report · ${fmtDate(r.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`, pad, 146);
  let y = 230;
  for (const p of r.projects) {
    const cardH = 175 + rowsPer(p) * rowH;
    rr(pad - 16, y - 20, W - 2 * (pad - 16), cardH, 24, '#ffffff');
    g.fillStyle = '#17211f'; g.font = font(800, 40); g.fillText(p.name, pad + 8, y + 32);
    g.textAlign = 'right'; g.font = font(700, 34); g.fillStyle = colour(p.teamDone, p.teamTarget);
    g.fillText(`${num(p.teamDone)} / ${num(p.teamTarget)}  ${pctText(p.teamDone, p.teamTarget)}`, W - pad - 8, y + 32); g.textAlign = 'left';
    rr(pad + 8, y + 52, W - 2 * pad - 16, 16, 8, '#e6ebe9');
    rr(pad + 8, y + 52, (W - 2 * pad - 16) * Math.min(1, p.teamTarget ? p.teamDone / p.teamTarget : 0), 16, 8, colour(p.teamDone, p.teamTarget));
    g.font = font(500, 26); g.fillStyle = '#5f6d6a';
    g.fillText(`Team target ${num(p.teamTarget)} ${p.unit} · month so far ${num(p.teamMonthDone)} / ${num(p.teamMonthTarget)}`, pad + 8, y + 104);
    let ry = y + 172;
    const row = (name, val, sub, done, target, muted) => {
      g.fillStyle = muted ? '#5f6d6a' : '#17211f'; g.font = font(700, 32); g.fillText(name, pad + 8, ry);
      g.textAlign = 'right'; g.font = font(700, 32); g.fillText(val, W - pad - 8, ry);
      g.font = font(500, 24); g.fillStyle = '#5f6d6a'; g.fillText(sub, W - pad - 8, ry + 30); g.textAlign = 'left';
      if (target) { rr(pad + 8, ry + 18, 360, 10, 5, '#e6ebe9'); rr(pad + 8, ry + 18, 360 * Math.min(1, done / target), 10, 5, colour(done, target)); }
      ry += rowH;
    };
    for (const m of p.members.filter((x) => !x.notOnProject)) {
      if (m.offDay || m.onLeave) row(m.name, m.offDay ? 'Off day' : 'On leave', '', 0, 0, true);
      else row(m.name, `${num(m.done || 0)} / ${num(m.target)}`, `${pctText(m.done || 0, m.target)}${m.sharedPart ? ` · incl. ${num(m.sharedPart)} shared` : ''}`, m.done || 0, m.target);
    }
    if (p.adminDone) row('Admin', num(p.adminDone), p.includeAdmin ? 'counted in team total' : 'not in team total', 0, 0, true);
    y += cardH + 40;
  }
  g.font = font(500, 22); g.fillStyle = '#8a9693'; g.fillText('Atlas Geo Mapping', pad, H - 22);
  return c;
}
/** Show an image with Save / Share buttons (works on phones and computers). */
function shareCanvas(canvas, { title, fname, text }) {
  openModal(`<h2>${esc(title)}</h2>
    <img src="${canvas.toDataURL('image/png')}" alt="${esc(title)}" style="width:100%;border-radius:12px;border:1px solid var(--line)">
    <div class="grid" style="margin-top:.8rem">
      <button id="cDl">⬇ Save image</button>
      <button class="secondary" id="cShare">📤 Share (WhatsApp, etc.)</button>
      ${text ? '<button class="secondary" id="cText">💬 Copy as text</button>' : ''}
      <button class="ghost" id="cx">Close</button>
    </div>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    const download = () => { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = fname; document.body.appendChild(a); a.click(); a.remove(); toast('Saved ✓'); };
    m.querySelector('#cDl').onclick = () => canvas.toBlob(async (blob) => {
      const file = new File([blob], fname, { type: 'image/png' });
      // on phones "save" opens the share sheet, which has "Save image" / "Save to Files"
      if (/android|iphone|ipad/i.test(navigator.userAgent) && navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title }); return; } catch { /* cancelled */ return; } }
      download();
    }, 'image/png');
    m.querySelector('#cShare').onclick = () => canvas.toBlob(async (blob) => {
      const file = new File([blob], fname, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title }); } catch { /* cancelled */ } }
      else { download(); toast('Image saved — attach it in your chat'); }
    }, 'image/png');
    m.querySelector('#cText')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Could not copy', true); } });
  });
}
/** Project month report as an image (hidden goal included for owner/admin only – the server sends it only to them). */
function projectReportCanvas(d) {
  const W = 1080, pad = 56, rowH = 92;
  const people = d.people.filter((p) => p.done || p.target);
  const adminRow = d.adminMonth && d.project.includeAdmin;
  const H = 230 + 300 + (d.stretch ? 230 : 0) + 80 + (people.length + (adminRow ? 1 : 0)) * rowH + 40 + 420 + 80;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const font = (w, px) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const bar = (x, y, w, h, frac, col, bg = '#e8eeec') => { g.fillStyle = bg; rr(x, y, w, h, h / 2); g.fill(); if (frac > 0) { g.fillStyle = col; rr(x, y, Math.max(h, w * Math.min(1, frac)), h, h / 2); g.fill(); } };
  const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  g.fillStyle = '#f4f7f6'; g.fillRect(0, 0, W, H);
  // header
  g.fillStyle = '#0f6b5c'; g.fillRect(0, 0, W, 170);
  g.fillStyle = '#fff'; g.font = font(700, 44); g.fillText(S.settings.companyName, pad, 78);
  g.font = font(400, 30); g.fillStyle = '#d9f2ec'; g.fillText(`${d.project.name} · ${fmtMonth(d.month)} report`, pad, 128);
  let y = 230;
  // card
  const card = (top, h) => { g.fillStyle = '#fff'; rr(pad - 16, top, W - 2 * pad + 32, h, 24); g.fill(); };
  card(y - 40, 300);
  g.fillStyle = '#111b21'; g.font = font(800, 96); g.fillText(num(d.monthDone), pad + 8, y + 70);
  g.font = font(400, 28); g.fillStyle = '#667781'; g.fillText(`team ${d.project.unit} this month`, pad + 8, y + 115);
  const pct = d.monthTarget ? Math.round((d.monthDone / d.monthTarget) * 100) : 0;
  g.textAlign = 'right'; g.fillStyle = '#111b21'; g.font = font(800, 64); g.fillText(`${pct}%`, W - pad - 8, y + 60);
  g.font = font(400, 28); g.fillStyle = '#667781'; g.fillText(`of ${num(d.monthTarget)} minimum`, W - pad - 8, y + 105); g.textAlign = 'left';
  bar(pad + 8, y + 160, W - 2 * pad - 16, 22, d.monthTarget ? d.monthDone / d.monthTarget : 0, pct >= 100 ? '#1f8a4c' : pct >= 50 ? '#f2a600' : '#c0392b');
  y += 300;
  if (d.stretch) {
    g.fillStyle = '#fff8e6'; rr(pad - 16, y - 10, W - 2 * pad + 32, 200, 24); g.fill(); g.strokeStyle = '#e0b84a'; g.setLineDash([10, 8]); g.lineWidth = 3; g.stroke(); g.setLineDash([]);
    g.fillStyle = '#111b21'; g.font = font(800, 38); g.fillText(`🎯 Hidden goal ${num(d.stretch.target)}`, pad + 8, y + 50);
    g.textAlign = 'right'; g.fillText(`${Math.round((d.monthDone / d.stretch.target) * 100)}%`, W - pad - 8, y + 50); g.textAlign = 'left';
    bar(pad + 8, y + 80, W - 2 * pad - 16, 20, d.monthDone / d.stretch.target, '#c99400', '#efe6cf');
    const mx = pad + 8 + (W - 2 * pad - 16) * Math.min(1, d.monthTarget / d.stretch.target); g.fillStyle = '#111b21'; g.fillRect(mx - 2, y + 72, 4, 36);
    g.font = font(400, 26); g.fillStyle = '#54656f';
    g.fillText(d.stretch.left ? `${num(d.stretch.left)} to go${d.stretch.perDay ? ` · about ${num(d.stretch.perDay)}/day for ${d.stretch.daysLeft} working days left` : ''}` : '🎉 Goal reached!', pad + 8, y + 150);
    y += 230;
  }
  // people
  card(y - 10, (people.length + (adminRow ? 1 : 0)) * rowH + 80);
  g.fillStyle = '#111b21'; g.font = font(700, 34); g.fillText('Each person this month', pad + 8, y + 40);
  y += 80;
  const rows = people.map((p, i) => ({ name: p.name, done: p.done, target: p.target, color: SERIES[i % SERIES.length] }));
  if (adminRow) rows.push({ name: 'Admin', done: d.adminMonth, target: 0, color: ADMIN_COLOR });
  for (const p of rows) {
    g.fillStyle = '#111b21'; g.font = font(600, 30); g.fillText(p.name, pad + 8, y + 32);
    g.textAlign = 'right'; g.font = font(400, 28); g.fillStyle = '#54656f';
    g.fillText(p.target ? `${num(p.done)} / ${num(p.target)} · ${Math.round((p.done / p.target) * 100)}%` : num(p.done), W - pad - 8, y + 32); g.textAlign = 'left';
    bar(pad + 8, y + 50, W - 2 * pad - 16, 16, p.target ? p.done / p.target : 1, p.color);
    y += rowH;
  }
  y += 40;
  // daily totals chart
  card(y - 10, 420);
  g.fillStyle = '#111b21'; g.font = font(700, 34); g.fillText('Team per day', pad + 8, y + 40);
  const days = d.days, top = y + 80, ch = 250, cw = W - 2 * pad - 16;
  const max = Math.max(1, ...days.map((x) => Math.max(x.total, x.target)));
  const n = Math.max(1, chartDays(d));
  const bw = cw / n;
  g.strokeStyle = '#e9edef'; g.lineWidth = 2; g.beginPath(); g.moveTo(pad + 8, top + ch); g.lineTo(pad + 8 + cw, top + ch); g.stroke();
  for (const x of days) {
    const i = chartDay(d, x.date) - 1, bx = pad + 8 + i * bw;
    const h = x.total > 0 ? Math.max(6, (x.total / max) * ch) : 0; g.fillStyle = x.target && x.total >= x.target ? '#1f8a4c' : '#0f6b5c'; g.fillRect(bx + bw * 0.15, top + ch - h, bw * 0.7, h);
    if (x.target) { const ty = top + ch - (x.target / max) * ch; g.fillStyle = '#111b21'; g.fillRect(bx + bw * 0.05, ty - 2, bw * 0.9, 4); }
  }
  g.font = font(400, 22); g.fillStyle = '#667781';
  for (const dn of [1, 10, 20, n]) g.fillText(String(dn), pad + 8 + (dn - 1) * bw + bw * 0.2, top + ch + 32);
  g.fillText('bar = team total · black line = that day\'s target', pad + 8, top + ch + 70);
  // footer
  g.fillStyle = '#8696a0'; g.font = font(400, 22);
  g.fillText(`Generated ${new Date().toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}`, pad, H - 30);
  return c;
}
function shareReport(r) {
  const canvas = reportCanvas(r);
  const text = reportText(r);
  const fname = `daily-work-${r.date}.png`;
  openModal(`<h2>Daily report</h2>
    <img src="${canvas.toDataURL('image/png')}" alt="Daily work report" style="width:100%;border-radius:12px;border:1px solid var(--line)">
    <div class="grid" style="margin-top:.8rem">
      <button id="rShare">📤 Share image (WhatsApp, etc.)</button>
      <button class="secondary" id="rText">💬 Share as text</button>
      <button class="secondary" id="rDl">⬇ Download image</button>
      <button class="ghost" id="cx">Close</button>
    </div>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    const download = () => { const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = fname; a.click(); };
    m.querySelector('#rDl').onclick = download;
    m.querySelector('#rShare').onclick = () => canvas.toBlob(async (blob) => {
      const file = new File([blob], fname, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Daily work report' }); } catch { /* cancelled */ }
      } else { download(); toast('Image downloaded — attach it in your group chat'); }
    }, 'image/png');
    m.querySelector('#rText').onclick = async () => {
      if (navigator.share) { try { await navigator.share({ text }); return; } catch { /* fall through to copy */ } }
      try { await navigator.clipboard.writeText(text); toast('Report copied — paste it in your group chat'); }
      catch { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank'); }
    };
  });
}

/* ---------------- Project charts (who is doing what) ---------------- */
// Categorical slots in fixed order (validated: CVD-safe adjacent pairs); colour follows the person, not rank.
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
const ADMIN_COLOR = '#8a9693';
/** Month so far vs target: day by day, team total, running total, where it should be by then, ahead / behind. */
function paceVsTargetHTML(d) {
  const target = d.monthTarget; if (!target || !d.days.length) return '';
  const dim = chartDays(d);
  let run = 0;
  const rows = d.days.map((x) => { run += x.total; const day = chartDay(d, x.date); const should = (target * day) / dim; return { day, date: x.date, done: x.total, run, should, diff: run - should }; });
  const last = rows[rows.length - 1];
  // count only the team's working days (off days and holidays don't count); today counts once work is entered
  const wd = d.workDays || Array(dim).fill(true);
  const todayDone = (d.days.find((x) => x.date === d.today)?.total || 0) > 0;
  const lastDay = d.dates && d.today && d.dates.includes(d.today) ? chartDay(d, d.today) : d.dates && d.today && d.today < d.dates[0] ? 0 : d.month === (d.today || '').slice(0, 7) && !d.dates ? Number(d.today.slice(8)) : dim;
  const doneUpTo = todayDone || lastDay === dim ? lastDay : lastDay - 1;
  const wdDone = Math.max(1, wd.slice(0, doneUpTo).filter(Boolean).length);
  const left = wd.slice(doneUpTo).filter(Boolean).length; // working days still to come
  const avgW = last.run / wdDone; // per working day
  const endEst = last.run + avgW * left;
  const need = left > 0 ? Math.max(0, (target - last.run) / left) : 0;
  const avg = avgW;
  const hol = (d.holidays || []).filter((h) => h.date > d.today);
  const ahead = last.diff >= 0;
  const r1 = (n) => Math.round(n * 10) / 10;
  // small chart: running total (line) vs where it should be (dashed)
  const W = 320, H = 130, pad = 22, max = Math.max(target, last.run, endEst) * 1.08; // always room for the projection
  const X = (day) => pad + ((day - 1) / (dim - 1)) * (W - pad - 6), Yv = (v) => H - 18 - (v / max) * (H - 30);
  const runPath = rows.map((r, i) => `${i ? 'L' : 'M'}${X(r.day).toFixed(1)},${Yv(r.run).toFixed(1)}`).join(' ');
  const proj = left > 0 ? ` <path d="M${X(last.day).toFixed(1)},${Yv(last.run).toFixed(1)} L${X(dim).toFixed(1)},${Yv(endEst).toFixed(1)}" stroke="#25d366" stroke-width="2" stroke-dasharray="2 4" fill="none"/>` : '';
  const chart = svgEl(W, H, `<line x1="${pad}" y1="${Yv(target)}" x2="${W - 6}" y2="${Yv(target)}" stroke="#c0392b" stroke-width="1" stroke-dasharray="3 3"/>
    <text x="${pad}" y="${Yv(target) - 4}" font-size="10" fill="#c0392b">target ${num(target)}</text>
    <path d="M${X(1)},${Yv(target / dim)} L${X(dim)},${Yv(target)}" stroke="#8696a0" stroke-width="1.5" stroke-dasharray="5 4" fill="none"/>
    ${proj}<path d="${runPath}" stroke="#0f6b5c" stroke-width="3" fill="none" stroke-linejoin="round"/>
    <circle cx="${X(last.day)}" cy="${Yv(last.run)}" r="4" fill="#0f6b5c"/>
    <text x="${pad}" y="${H - 4}" font-size="10" fill="#667781">day 1</text><text x="${W - 6}" y="${H - 4}" font-size="10" fill="#667781" text-anchor="end">day ${dim}</text>`, 'Running total vs target');
  return `<div class="pvt">
    <h3 style="margin:1rem 0 .3rem">📈 Month so far vs target</h3>
    <div class="pvt-head ${ahead ? 'ok' : 'bad'}"><b>${ahead ? '✅' : '⚠️'} Day ${last.day}: ${num(r1(last.run))} done</b> – should be about ${num(Math.round(last.should))} by now →
      <b>${ahead ? `${num(Math.round(last.diff))} ahead` : `${num(Math.round(-last.diff))} behind`}</b></div>
    <div class="small" style="margin:.3rem 0">Average <b>${num(r1(avg))} per working day</b> (${wdDone} day${wdDone === 1 ? '' : 's'} so far) → about <b>${num(Math.round(endEst))}</b> by month end with the <b>${left} working day${left === 1 ? '' : 's'} left</b> ${endEst >= target ? '✅' : `(target ${num(target)})`}.
      ${left > 0 && last.run < target ? `To reach ${num(target)}: <b>${num(r1(need))}/working day</b>.` : last.run >= target ? '🎉 Target already reached!' : ''}
      ${hol.length ? `<br>🎄 Holidays not counted: ${hol.map((h) => `${esc(fmtDate(h.date, { day: 'numeric', month: 'short' }))} ${esc(h.name)}`).join(', ')}.` : ''}</div>
    ${chart}
    <div class="legend small"><span><i style="background:#0f6b5c"></i>done (running total)</span><span><i class="tline"></i>where it should be</span>${left > 0 ? '<span><i style="background:#25d366"></i>at this pace</span>' : ''}</div>
    <details class="small" style="margin-top:.3rem"><summary>Day by day</summary>
      <div class="table-wrap"><table><thead><tr><th>Day</th><th>Done</th><th>Total so far</th><th>Should be</th><th>±</th></tr></thead>
      <tbody>${rows.slice().reverse().map((r) => `<tr><td>${esc(fmtDate(r.date, { day: 'numeric', month: 'short' }))}</td><td>${num(r.done)}</td><td><b>${num(r1(r.run))}</b></td><td>${num(Math.round(r.should))}</td><td class="${r.diff >= 0 ? 'ok-t' : 'bad-t'}">${r.diff >= 0 ? '+' : '−'}${num(Math.round(Math.abs(r.diff)))}</td></tr>`).join('')}</tbody></table></div></details>
  </div>`;
}
const svgEl = (w, h, body, label) => `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="${esc(label)}" style="display:block;overflow:visible">${body}</svg>`;
const niceMax = (v) => { if (v <= 0) return 10; const p = 10 ** Math.floor(Math.log10(v)); const f = v / p; return ([1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10].find((s2) => f <= s2)) * p; };
/** Rounded-top rectangle (4px data end, square at the baseline). */
const topRounded = (x, y, w, h, r = 4) => { r = Math.min(r, h, w / 2); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; };

async function chartCard(v, opts = {}) {
  S.chartProj = S.chartProj || null;
  const d = await api(`/api/chart?month=${S.month}${S.chartProj ? '&projectId=' + encodeURIComponent(S.chartProj) : ''}`);
  if (!d.project) { v.insertAdjacentHTML('beforeend', '<div class="card"><p class="muted">You are not on any project yet.</p></div>'); return; }
  S.chartProj = d.project.id;
  const series = d.people.map((p, i) => ({ key: p.username, name: p.name, color: SERIES[i % SERIES.length] }));
  if (d.adminMonth && d.project.includeAdmin) series.push({ key: '__admin', name: 'Admin', color: ADMIN_COLOR });
  const val = (day, k) => (k === '__admin' ? day.admin : day.per[k] || 0);
  const unit = d.project.unit;
  const card = document.createElement('div');
  card.className = 'card chart-card';
  card.innerHTML = `
    <div class="row between"><h2 style="margin:0">📈 ${esc(d.project.name)}</h2>${opts.monthPicker ? monthPicker('c') : `<span class="small muted">${esc(fmtMonth(d.month))}</span>`}</div>
    <button type="button" class="secondary sm" data-saverep style="margin-top:.5rem">📥 Save report as image</button>
    ${d.projects.length > 1 ? `<div class="chips proj-pick" style="margin-top:.5rem">${d.projects.map((p) => `<button type="button" class="chip-btn ${p.id === d.project.id ? 'on' : ''}" data-chartproj="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>` : ''}
    <div class="hero-row"><div><div class="hero">${num(d.monthDone)}</div><div class="small muted">team ${esc(unit)} this month</div></div>
      <div style="text-align:right"><div class="hero-sub">${pctText(d.monthDone, d.monthTarget)}</div><div class="small muted">of ${num(d.monthTarget)} minimum</div></div></div>
    ${progress(d.monthDone, d.monthTarget)}
    ${paceVsTargetHTML(d)}
    <h3 style="margin:1rem 0 .2rem">Team per day — who did what</h3>
    <div class="legend">${series.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)}</span>`).join('')}<span><i class="tline"></i>Team target</span></div>
    <div class="chart-wrap" data-c1></div>
    <h3 style="margin:1rem 0 .2rem">Each person this month</h3>
    <div class="chart-wrap" data-c2></div>
    <details class="small" style="margin-top:.6rem"><summary>Show as table</summary>
      <div class="table-wrap"><table><thead><tr><th>Day</th>${series.map((x) => `<th>${esc(x.name)}</th>`).join('')}<th>Total</th><th>Target</th></tr></thead>
      <tbody>${d.days.slice().reverse().map((day) => `<tr><td>${esc(fmtDate(day.date))}</td>${series.map((x) => `<td>${num(val(day, x.key))}</td>`).join('')}<td><b>${num(day.total)}</b></td><td>${num(day.target)}</td></tr>`).join('')}</tbody></table></div>
    </details>`;
  v.appendChild(card);
  if (d.stretch) {
    // hidden goal on top of the page (owner/admin only) – easy to screenshot, never in the saved image
    const top = document.createElement('div'); top.className = 'card stretch-top';
    top.innerHTML = `<div class="row between"><b>📈 ${esc(d.project.name)} · ${esc(fmtMonth(d.month))}</b><span class="small muted">${d.stretch.open ? '👥 the whole team' : '🔒 only you &amp; admin'}</span></div>
      <div class="row between" style="margin-top:.3rem"><span><b style="font-size:1.6rem">${num(d.monthDone)}</b> <span class="small muted">done · ${d.stretch.open ? `everyone's own targets ${num(d.monthTarget)}` : `minimum ${num(d.monthTarget)}`}</span>${d.stretch.unlockAt ? `<div class="small" style="margin-top:.2rem">🔓 Bonus unlocks at <b>${num(d.stretch.unlockAt)}</b> each – then Rs 50 for every markup above ${num(d.stretch.bonusFrom)}</div>` : ''}</span></div><div class="stretch-box"><div class="row between"><b>🎯 ${d.stretch.open ? 'Team goal' : 'Hidden goal'} ${num(d.stretch.target)}</b><b>${pctText(d.monthDone, d.stretch.target)}</b></div>
      <div class="bar stretch"><i style="width:${Math.min(100, (d.monthDone / d.stretch.target) * 100)}%"></i><span class="min-mark" style="left:${Math.min(100, (d.monthTarget / d.stretch.target) * 100)}%" title="Minimum"></span></div>
      <div class="small muted">${d.stretch.left ? `${num(d.stretch.left)} to go${d.stretch.perDay ? ` · team needs about <b>${num(d.stretch.perDay)}/day</b> for the ${num(d.stretch.daysLeft)} working day${d.stretch.daysLeft > 1 ? 's' : ''} left` : ''}` : '🎉 Goal reached!'}</div></div>`;
    v.prepend(top);
  }
  card.querySelectorAll('[data-chartproj]').forEach((b) => b.onclick = () => { S.chartProj = b.dataset.chartproj; renderView(); });
  card.querySelector('[data-saverep]').onclick = () => shareCanvas(projectReportCanvas({ ...d, stretch: null }), { title: `${d.project.name} – ${fmtMonth(d.month)}`, fname: `${d.project.name.replace(/\W+/g, '-').toLowerCase()}-${d.month}.png` });
  if (opts.monthPicker) bindMonthPicker(card, renderView);

  // ---- chart 1: stacked columns per day + team target step line
  const wrap1 = card.querySelector('[data-c1]');
  const W = Math.max(280, wrap1.clientWidth || 320), H = 210, L = 34, R = 6, T = 8, B = 22;
  const nDays = chartDays(d);
  const band = (W - L - R) / nDays;
  const bw = Math.max(3, Math.min(24, band - 2));
  const maxV = niceMax(Math.max(1, ...d.days.map((x) => Math.max(x.total, x.target))));
  const y = (vv) => T + (H - T - B) * (1 - vv / maxV);
  let g = '';
  for (let i = 0; i <= 4; i++) { const vv = (maxV / 4) * i; g += `<line x1="${L}" x2="${W - R}" y1="${y(vv)}" y2="${y(vv)}" class="grid"/><text x="${L - 5}" y="${y(vv) + 3.5}" class="axis" text-anchor="end">${num(vv)}</text>`; }
  for (const dd of [1, 5, 10, 15, 20, 25, nDays]) { if (dd > nDays) continue; g += `<text x="${L + band * (dd - 0.5)}" y="${H - 6}" class="axis" text-anchor="middle">${chartLabel(d, dd)}</text>`; }
  let bars = '', hits = '';
  for (const day of d.days) {
    const i = chartDay(d, day.date) - 1; const x = L + band * i + (band - bw) / 2;
    let acc = 0; const segs = series.map((sr) => ({ sr, v: val(day, sr.key) })).filter((z) => z.v > 0);
    segs.forEach((z, k) => {
      const y0 = y(acc), y1 = y(acc + z.v); acc += z.v;
      const top = k === segs.length - 1;
      const h = Math.max(0, y0 - y1 - (k > 0 ? 2 : 0)); // 2px surface gap between stacked segments
      bars += top ? `<path d="${topRounded(x, y1, bw, h)}" fill="${z.sr.color}"/>` : `<rect x="${x}" y="${y1 + (k > 0 ? 0 : 0)}" width="${bw}" height="${h}" fill="${z.sr.color}"/>`;
    });
    hits += `<rect x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" fill="transparent" data-day="${day.date}"/>`;
  }
  // target as a step line on the same axis
  let tl = '';
  // one short dash per working day (no connectors, so days with no target show nothing)
  d.days.forEach((day) => { if (!day.target) return; const i = chartDay(d, day.date) - 1; tl += `M${L + band * i + 1},${y(day.target)}H${L + band * (i + 1) - 1}`; });
  const line = tl ? `<path d="${tl}" class="tline-svg"/>` : '';
  wrap1.innerHTML = svgEl(W, H, `${g}<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="base"/>${bars}${line}<g class="hits">${hits}</g>`, `${d.project.name} team ${unit} per day`) + '<div class="tip hidden"></div>';
  const tip = wrap1.querySelector('.tip');
  wrap1.querySelectorAll('[data-day]').forEach((r) => {
    const show = (ev) => {
      const day = d.days.find((z) => z.date === r.dataset.day);
      tip.innerHTML = `<b>${esc(fmtDate(day.date))}</b>${series.map((x) => `<div class="tt-row"><i style="background:${x.color}"></i><span>${esc(x.name)}</span><b>${num(val(day, x.key))}</b></div>`).join('')}<div class="tt-row tt-total"><span>Team</span><b>${num(day.total)} / ${num(day.target)}</b></div>`;
      tip.classList.remove('hidden');
      const bx = wrap1.getBoundingClientRect(); const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - bx.left;
      tip.style.left = Math.min(Math.max(4, px - tip.offsetWidth / 2), bx.width - tip.offsetWidth - 4) + 'px';
      wrap1.querySelectorAll('.hl').forEach((z) => z.classList.remove('hl')); r.classList.add('hl');
    };
    r.addEventListener('pointerenter', show); r.addEventListener('pointermove', show); r.addEventListener('click', show);
  });
  wrap1.addEventListener('pointerleave', () => { tip.classList.add('hidden'); wrap1.querySelectorAll('.hl').forEach((z) => z.classList.remove('hl')); });

  // ---- chart 2: horizontal bars per person (month done) with target tick
  const wrap2 = card.querySelector('[data-c2]');
  const rows = series.map((sr) => sr.key === '__admin' ? { ...sr, done: d.adminMonth, target: 0 } : { ...sr, ...d.people.find((p) => p.username === sr.key) });
  const W2 = Math.max(280, wrap2.clientWidth || 320), rowH = 34, LBL = 78, VAL = 104;
  const max2 = niceMax(Math.max(1, ...rows.map((x) => Math.max(x.done, x.target))));
  const xs = (vv) => LBL + (W2 - LBL - VAL) * (vv / max2);
  let b2 = '';
  rows.forEach((x, i) => {
    const cy = i * rowH + rowH / 2; const w = Math.max(x.done > 0 ? 2 : 0, xs(x.done) - LBL);
    b2 += `<text x="0" y="${cy + 4}" class="lbl">${esc(x.name.length > 11 ? x.name.slice(0, 10) + '…' : x.name)}</text>`;
    b2 += `<rect x="${LBL}" y="${cy - 9}" width="${W2 - LBL - VAL}" height="18" class="track"/>`;
    if (w) b2 += `<path d="${(() => { const r = Math.min(4, w / 2); const x0 = LBL, y0 = cy - 9, h = 18; return `M${x0},${y0}H${x0 + w - r}Q${x0 + w},${y0} ${x0 + w},${y0 + r}V${y0 + h - r}Q${x0 + w},${y0 + h} ${x0 + w - r},${y0 + h}H${x0}Z`; })()}" fill="${x.color}"/>`;
    if (x.target) b2 += `<line x1="${xs(x.target)}" x2="${xs(x.target)}" y1="${cy - 13}" y2="${cy + 13}" class="tick"/>`;
    b2 += `<text x="${W2}" y="${cy + 4}" class="val" text-anchor="end">${num(x.done)}${x.target ? ` / ${num(x.target)} · ${pctText(x.done, x.target)}` : ''}</text>`;
  });
  wrap2.innerHTML = svgEl(W2, rows.length * rowH, b2, `${d.project.name}: ${unit} by person this month`) + `<div class="small muted" style="margin-top:.2rem">Bar = done this month · <span class="tick-key"></span> = monthly target</div>`;
}
const daysInMonthStr = (m) => { const [yy, mm] = m.split('-').map(Number); return new Date(Date.UTC(yy, mm, 0)).getUTCDate(); };

async function userTeam(v) {
  v.innerHTML = '';
  await chartCard(v, { monthPicker: true });
  appendTeamBoard(v, 'afterbegin');
}

/* ---------------- Projects tab ---------------- */
async function adminProjects(v) {
  const [projects, overview] = await Promise.all([api('/api/admin/projects?month=' + S.month), api('/api/admin/overview?month=' + S.month)]);
  updateBadge(overview.pendingLeaves);
  const staff = overview.staff.map((s) => s.user);
  const tgt = (custom, auto) => (custom != null ? `<b>${num(custom)}</b> <span class="muted">(custom)</span>` : `${num(auto)} <span class="muted">(auto)</span>`);
  v.innerHTML = `
    <div class="card"><div class="row between"><h2 style="margin:0">Projects</h2>${monthPicker('p')}</div>
      <button class="block" id="addProj" style="margin-top:.75rem">+ New project</button></div>
    ${projects.map((p) => `
    <div class="card">
      <div class="row between"><div><h2 style="margin:0">${esc(p.name)} ${p.active ? '' : '<span class="pill off">Paused</span>'}</h2>
        <div class="small muted">${p.targetMode === 'hour' ? `Target <b>${num(p.ratePerHour)} ${esc(p.unit)}/hour</b> per person` : `Daily target <b>${num(p.teamDailyTarget)}</b> ${esc(p.unit)}`} · Monthly target <b>${p.teamMonthlyTarget != null ? num(p.teamMonthlyTarget) : num(p.monthTarget) + ' (auto)'}</b>${p.stretchMonthlyTarget ? ` · 🎯 hidden goal <b>${num(p.stretchMonthlyTarget)}</b>` : ''}</div></div>
        <button class="secondary sm" data-proj="${esc(p.id)}">Edit</button></div>
      ${splitLine(p)}
      <div class="small muted" style="margin-top:.3rem">Admin's own ${esc(p.unit)} this month: ${num(p.adminMonthDone)} · ${p.includeAdmin ? 'counted in team total' : 'not counted in team total'}</div>
      <div class="row between small" style="margin-top:.6rem"><span>${esc(fmtMonth(S.month))} progress</span><span><b>${num(p.monthDone)}</b> / ${num(p.monthTarget)} · ${pctText(p.monthDone, p.monthTarget)}</span></div>
      ${progress(p.monthDone, p.monthTarget)}
      ${p.members.length ? `<div class="table-wrap" style="margin-top:.6rem"><table>
        <thead><tr><th>Member</th><th>Days</th><th>Daily</th><th>Monthly</th><th>Done</th></tr></thead>
        <tbody>${p.members.map((m) => `<tr><td><b>${esc(m.name)}</b></td><td class="small">${esc(ORDER.filter((i) => m.schedule[i] && (!m.days || m.days[i])).map((i) => WD[i].slice(0, 2)).join(' '))}</td><td>${p.targetMode === 'hour' && m.dailyTarget == null ? `${num(p.ratePerHour)}/h <span class="muted">(auto)</span>` : tgt(m.dailyTarget, p.autoDailyTarget)}</td><td>${tgt(m.monthlyTarget, m.monthTarget)}</td><td>${num(m.monthDone)} <span class="muted">${pctText(m.monthDone, m.monthTarget)}</span></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="muted small">No members yet — tap Edit or use the grid below.</p>'}
    </div>`).join('') || '<div class="card"><p class="muted">No projects yet.</p></div>'}
    ${projects.length && staff.length ? `<div class="card"><h2>Who works on which project</h2>
      <p class="small muted" style="margin-top:0">Tick to assign, untick to remove. Saved straight away.</p>
      <div class="table-wrap"><table class="grid-assign"><thead><tr><th>Staff</th>${projects.map((p) => `<th>${esc(p.name)}</th>`).join('')}</tr></thead>
      <tbody>${staff.map((u) => `<tr><td><b>${esc(u.name)}</b>${u.active ? '' : ' <span class="pill absent">Disabled</span>'}</td>${projects.map((p) => `<td><input type="checkbox" data-a-user="${esc(u.username)}" data-a-proj="${esc(p.id)}" ${p.members.some((m) => m.username === u.username) || (u.projects || []).some((a) => a.projectId === p.id) ? 'checked' : ''} aria-label="${esc(u.name)} on ${esc(p.name)}"></td>`).join('')}</tr>`).join('')}</tbody></table></div></div>` : ''}`;
  bindMonthPicker(v, renderView);
  const holder = document.createElement('div');
  v.prepend(holder);
  await chartCard(holder);
  v.querySelector('#addProj').onclick = () => projectModal(null, staff);
  v.querySelectorAll('[data-proj]').forEach((b) => b.onclick = () => projectModal(projects.find((p) => p.id === b.dataset.proj), staff));
  v.querySelectorAll('[data-a-user]').forEach((c) => c.onchange = async () => {
    const p = projects.find((x) => x.id === c.dataset.aProj);
    const others = p.members.filter((m) => m.username !== c.dataset.aUser).map((m) => ({ username: m.username, dailyTarget: m.dailyTarget, monthlyTarget: m.monthlyTarget, days: m.days }));
    const members = c.checked ? [...others, { username: c.dataset.aUser }] : others;
    c.disabled = true;
    try { await api('/api/admin/projects/' + p.id, { method: 'PUT', body: { members } }); toast(c.checked ? 'Assigned' : 'Removed'); renderView(); }
    catch (e) { toast(e.message, true); c.checked = !c.checked; c.disabled = false; }
  });
}

function projectModal(p, staff) {
  const mem = (u) => p?.members.find((m) => m.username === u.username);
  openModal(`
    <h2>${p ? 'Edit project' : 'New project'}</h2>
    <form id="pf"><div class="fields">
      <div class="full"><label>Project name</label><input name="name" value="${esc(p?.name || '')}" required maxlength="60"></div>
      <div><label>What is counted (unit)</label><input name="unit" list="unitList" value="${esc(p?.unit || 'markups')}" maxlength="30" required>
        <datalist id="unitList"><option value="markups"><option value="tasks"><option value="hours"><option value="pages"><option value="maps"><option value="features"><option value="files"></datalist></div>
      <div><label>Target type</label><select name="targetMode" id="tmode">
        <option value="day" ${p?.targetMode !== 'hour' ? 'selected' : ''}>Team target per day (shared)</option>
        <option value="hour" ${p?.targetMode === 'hour' ? 'selected' : ''}>Per person, per hour</option></select></div>
      <div class="tm-day"><label>Team daily target</label><input type="number" name="teamDailyTarget" min="0" step="1" inputmode="numeric" value="${p ? p.teamDailyTarget : 300}"></div>
      <div class="tm-hour"><label>Target per hour (each person)</label><input type="number" name="ratePerHour" min="0" step="0.1" inputmode="decimal" value="${p?.ratePerHour || ''}" placeholder="e.g. 12"></div>
      <div><label>Team monthly target (minimum)</label><input type="number" name="teamMonthlyTarget" min="0" step="1" inputmode="numeric" value="${p?.teamMonthlyTarget ?? ''}" placeholder="auto"></div>
      <div><label>🎯 Hidden goal / month</label><input type="number" name="stretchMonthlyTarget" min="0" step="1" inputmode="numeric" value="${p?.stretchMonthlyTarget ?? ''}" placeholder="none"><div class="small muted">Only owner &amp; admin see it</div></div>
      <div class="full small muted tm-hour">Each person's daily target = target per hour × their shift hours that day (e.g. 12 × 8h = 96).</div>
      <div><label>Status</label><select name="active"><option value="1" ${!p || p.active ? 'selected' : ''}>Active</option><option value="0" ${p && !p.active ? 'selected' : ''}>Paused</option></select></div>
      <div class="full"><label class="inline-check" style="font-weight:600"><input type="checkbox" name="includeAdmin" ${!p || p.includeAdmin ? 'checked' : ''}> Count admin's own work in the team total</label></div>
      <div class="full"><label>Members &amp; their targets</label>
        <div class="sched">${staff.map((u) => { const m = mem(u); const on = p ? !!m : true; return `
          <div class="proj-row ${on ? '' : 'off'}" data-u="${esc(u.username)}">
            <label class="sched-day"><input type="checkbox" data-k="on" ${on ? 'checked' : ''}> ${esc(u.name)}</label><span></span>
            <div class="full-row"><span class="small muted">Project days</span>${dayChips(m?.days, (u.schedule || []).map((d) => d.on))}</div>
            <div><span class="small muted">Daily</span><input type="number" min="0" step="0.5" inputmode="decimal" data-k="daily" value="${m?.dailyTarget ?? ''}" placeholder="auto"></div>
            <div><span class="small muted">Monthly</span><input type="number" min="0" step="1" inputmode="decimal" data-k="monthly" value="${m?.monthlyTarget ?? ''}" placeholder="auto"></div>
          </div>`; }).join('')}</div>
        <div class="small muted">Untick a project day (e.g. Sat) if the person works that day on another project. Empty = <b>auto</b>: team target minus custom targets, shared equally (or rate × hours). Empty team monthly target = sum of everyone's days. Leave days are made up on the person's other days.</div></div>
    </div><div class="error" id="pErr"></div>
    <div class="row"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1" id="psave">Save</button></div>
    ${p ? '<button type="button" class="danger block" id="pdel" style="margin-top:.6rem">Delete project</button>' : ''}</form>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    m.querySelectorAll('.proj-row [data-k=on]').forEach((c) => c.onchange = () => c.closest('.proj-row').classList.toggle('off', !c.checked));
    const f = m.querySelector('#pf');
    const syncMode = () => { const hour = f.querySelector('#tmode').value === 'hour'; f.querySelectorAll('.tm-hour').forEach((x) => x.classList.toggle('hidden', !hour)); f.querySelectorAll('.tm-day').forEach((x) => x.classList.toggle('hidden', hour)); };
    f.querySelector('#tmode').onchange = syncMode; syncMode();
    f.onsubmit = (e) => { e.preventDefault(); withBtn(m.querySelector('#psave'), async () => {
      const d = formData(f);
      const members = [...f.querySelectorAll('.proj-row')].filter((r) => r.querySelector('[data-k=on]').checked).map((r) => ({
        username: r.dataset.u, dailyTarget: r.querySelector('[data-k=daily]').value || null, monthlyTarget: r.querySelector('[data-k=monthly]').value || null, days: readDays(r),
      }));
      const body = { name: d.name, unit: d.unit, targetMode: d.targetMode, ratePerHour: Number(d.ratePerHour || 0), teamDailyTarget: Number(d.teamDailyTarget || 0), teamMonthlyTarget: d.teamMonthlyTarget === '' ? null : Number(d.teamMonthlyTarget), stretchMonthlyTarget: d.stretchMonthlyTarget === '' ? null : Number(d.stretchMonthlyTarget), active: d.active === '1', includeAdmin: !!d.includeAdmin, members };
      try {
        if (p) await api('/api/admin/projects/' + p.id, { method: 'PUT', body });
        else await api('/api/admin/projects', { method: 'POST', body });
        closeModal(); toast('Project saved'); renderView();
      } catch (err) { m.querySelector('#pErr').textContent = err.message; }
    }); };
    m.querySelector('#pdel')?.addEventListener('click', () => {
      if (!confirm(`Delete project "${p.name}" and all its ${p.unit} records?`)) return;
      withBtn(m.querySelector('#pdel'), async () => { await api('/api/admin/projects/' + p.id, { method: 'DELETE' }); closeModal(); toast('Project deleted'); renderView(); });
    });
  });
}

function resetDay(u, date) {
  openModal(`<h2>Reset ${esc(fmtDate(date, { weekday: 'long', day: 'numeric', month: 'long' }))}?</h2>
    <p>This deletes <b>${esc(u.name)}</b>'s punch in, punch out, mark and note for this day. If it is today, they can punch in again.</p>
    <div class="row"><button class="secondary" id="no" style="flex:1">Cancel</button><button class="danger" id="yes" style="flex:1">Reset day</button></div>`, (m) => {
    m.querySelector('#no').onclick = closeModal;
    m.querySelector('#yes').onclick = (e) => withBtn(e.target, async () => {
      await api('/api/admin/attendance', { method: 'DELETE', body: { username: u.username, date } });
      closeModal(); toast('Day reset'); renderView();
    });
  });
}

/* ---------------- Office expenses (owner, and admin if allowed) ---------------- */
const EXP_CATS = ['Rent', 'Electricity', 'Internet', 'Software', 'Equipment', 'Office supplies', 'Food & tea', 'Transport', 'Maintenance', 'Other'];
function expenseRow(e) {
  const owner = isOwner();
  const mine = e.addedBy === S.me.username && e.status === 'unpaid';
  return `<li>
    <div class="row between"><span><b>${money(e.amount)}</b> · ${esc(e.name)}${e.recurring ? ' <span class="pill off">🔁 monthly</span>' : ''}</span>${e.status === 'paid' ? pill('approved', 'Paid ✓') : pill('pending', 'Due')}</div>
    <div class="small muted">${esc(fmtDate(e.date, { day: 'numeric', month: 'short', year: 'numeric' }))} · ${esc(e.category)} · added by ${esc(e.addedByName)}${e.note && !e.recurring ? ' · ' + esc(e.note) : ''}${e.paidAt ? ' · paid ' + esc(new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'short' }).format(e.paidAt)) : ''}</div>
    <div class="row" style="gap:.3rem;margin-top:.3rem">
      ${owner ? `<button class="${e.status === 'paid' ? 'ghost' : 'ok'} sm" data-paid="${e.id}" data-to="${e.status === 'paid' ? 'unpaid' : 'paid'}">${e.status === 'paid' ? 'Mark unpaid' : '✓ Mark paid'}</button>` : ''}
      ${!e.recurring && (owner || mine) ? `<button class="ghost sm" data-editexp="${e.id}">Edit</button><button class="ghost sm" style="color:var(--bad)" data-delexp="${e.id}">Delete</button>` : ''}
    </div></li>`;
}
async function expensesView(v) {
  S.expTab = S.expTab || 'month';
  const ex = await api('/api/expenses?month=' + S.month);
  const sub = [['month', 'This month'], ['monthly', `Every month (${ex.recurring.filter((t) => t.active).length})`], ['dues', `Remaining dues (${ex.duesCount})`]];
  v.innerHTML = `
    <div class="card"><div class="row between"><h2 style="margin:0">💸 Office expenses</h2>${monthPicker('e')}</div>
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat"><div class="v money">${money(ex.monthTotal)}</div><div class="l">Total this month</div></div>
        <div class="stat ok"><div class="v money">${money(ex.monthPaid)}</div><div class="l">Paid</div></div>
        <div class="stat ${ex.duesTotal ? 'warn' : ''}"><div class="v money">${money(ex.duesTotal)}</div><div class="l">Remaining dues (all months)</div></div>
      </div>
      ${isOwner() ? '' : '<p class="small muted" style="margin-bottom:0">The owner marks expenses as paid when the company pays them.</p>'}
    </div>
    <div class="card"><h2>➕ Add expense</h2>
      <form id="expForm"><div class="fields">
        <div class="full"><label>Name</label><input name="name" maxlength="60" placeholder="e.g. Office rent, Fiber internet, Printer ink" required></div>
        <div><label>Amount (Rs)</label><input type="number" name="amount" min="1" step="1" inputmode="numeric" required></div>
        <div><label>Date</label><input type="date" name="date" value="${esc(S.month === S.today.slice(0, 7) ? S.today : S.month + '-01')}" required></div>
        <div class="full"><label>Type</label><input name="category" list="expCats" placeholder="e.g. Rent"><datalist id="expCats">${EXP_CATS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <div class="full"><label>Note</label><input name="note" maxlength="200" placeholder="Optional"></div>
        <div class="full"><label class="inline-check"><input type="checkbox" name="recurring"> 🔁 Repeats every month (e.g. rent, internet) — added as a due each month</label></div>
        ${isOwner() ? '<div class="full"><label class="inline-check"><input type="checkbox" name="paid"> Already paid</label></div>' : ''}
      </div><div class="error" id="expErr"></div><button class="block" style="margin-top:.6rem">Add expense</button></form>
    </div>
    <div class="card">
      <div class="chips proj-pick">${sub.map(([k, l]) => `<button type="button" class="chip-btn ${S.expTab === k ? 'on' : ''}" data-exptab="${k}">${esc(l)}</button>`).join('')}</div>
      ${S.expTab === 'month' ? (ex.expenses.length ? `<ul class="list" style="margin-top:.5rem">${ex.expenses.map(expenseRow).join('')}</ul>` : '<p class="small muted">No expenses this month.</p>')
        : S.expTab === 'dues' ? (ex.dues.length ? `<div class="notice warn small" style="margin-top:.6rem">Still to be paid by the company: <b>${money(ex.duesTotal)}</b> (${ex.duesCount})</div><ul class="list">${ex.dues.map(expenseRow).join('')}</ul>` : '<p class="small muted">Nothing due. 🎉</p>')
        : (ex.recurring.length ? `<ul class="list" style="margin-top:.5rem">${ex.recurring.map((t) => `<li>
            <div class="row between"><span><b>${money(t.amount)}</b> · ${esc(t.name)}</span>${t.active ? pill('present', 'active') : pill('off', 'stopped')}</div>
            <div class="small muted">${esc(t.category)} · from ${esc(fmtMonth(t.startMonth))}${t.endMonth ? ' to ' + esc(fmtMonth(t.endMonth)) : ''} · added by ${esc(t.addedByName)}</div>
            ${t.active && (isOwner() || t.addedBy === S.me.username) ? `<div class="row" style="gap:.3rem;margin-top:.3rem"><button class="ghost sm" data-editrec="${t.id}">Change amount</button><button class="ghost sm" style="color:var(--bad)" data-stoprec="${t.id}">Stop after this month</button></div>` : ''}
          </li>`).join('')}</ul>` : '<p class="small muted">No monthly expenses yet. Tick “Repeats every month” when adding one.</p>')}
    </div>`;
  bindMonthPicker(v, renderView);
  v.querySelectorAll('[data-exptab]').forEach((b) => b.onclick = () => { S.expTab = b.dataset.exptab; renderView(); });
  const ef = v.querySelector('#expForm');
  ef.onsubmit = (e) => { e.preventDefault(); withBtn(ef.querySelector('button'), async () => {
    const x = formData(ef);
    try { await api('/api/expenses', { method: 'POST', body: { ...x, recurring: !!x.recurring, status: x.paid ? 'paid' : 'unpaid' } }); toast(x.recurring ? 'Monthly expense added' : 'Expense added'); renderView(); }
    catch (err) { v.querySelector('#expErr').textContent = err.message; }
  }); };
  v.querySelectorAll('[data-paid]').forEach((b) => b.onclick = () => withBtn(b, async () => { await api('/api/expenses/' + b.dataset.paid, { method: 'PUT', body: { status: b.dataset.to } }); toast(b.dataset.to === 'paid' ? 'Marked as paid' : 'Marked as due'); renderView(); }));
  v.querySelectorAll('[data-delexp]').forEach((b) => b.onclick = () => { if (confirm('Delete this expense?')) withBtn(b, async () => { await api('/api/expenses/' + b.dataset.delexp, { method: 'DELETE' }); toast('Deleted'); renderView(); }); });
  v.querySelectorAll('[data-stoprec]').forEach((b) => b.onclick = () => { if (confirm('Stop this monthly expense after this month? Past months stay as they are.')) withBtn(b, async () => { await api('/api/recurring/' + b.dataset.stoprec, { method: 'DELETE' }); toast('Stopped'); renderView(); }); });
  v.querySelectorAll('[data-editrec]').forEach((b) => b.onclick = () => {
    const t = ex.recurring.find((x) => x.id === b.dataset.editrec);
    openModal(`<h2>${esc(t.name)}</h2><form id="ref"><label>Amount every month (Rs)</label><input type="number" name="amount" min="1" value="${t.amount}" required>
      <label>Name</label><input name="name" value="${esc(t.name)}" required>
      <div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Save</button></div></form>
      <p class="small muted">Applies to every month of this expense that is shown, including past months.</p>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const f = m.querySelector('#ref');
      f.onsubmit = (ev) => { ev.preventDefault(); withBtn(f.querySelector('button:last-child'), async () => { await api('/api/recurring/' + t.id, { method: 'PUT', body: formData(f) }); closeModal(); toast('Saved'); renderView(); }); };
    });
  });
  v.querySelectorAll('[data-editexp]').forEach((b) => b.onclick = () => {
    const e = ex.expenses.concat(ex.dues).find((x) => x.id === b.dataset.editexp);
    openModal(`<h2>Edit expense</h2><form id="eef"><div class="fields">
      <div class="full"><label>Name</label><input name="name" value="${esc(e.name)}" required></div>
      <div><label>Amount (Rs)</label><input type="number" name="amount" min="1" step="1" value="${e.amount}" required></div>
      <div><label>Date</label><input type="date" name="date" value="${esc(e.date)}" required></div>
      <div class="full"><label>Type</label><input name="category" list="expCats" value="${esc(e.category)}"></div>
      <div class="full"><label>Note</label><input name="note" value="${esc(e.note || '')}" maxlength="200"></div></div>
      <div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Save</button></div></form>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const f = m.querySelector('#eef');
      f.onsubmit = (ev) => { ev.preventDefault(); withBtn(f.querySelector('button:last-child'), async () => { await api('/api/expenses/' + e.id, { method: 'PUT', body: formData(f) }); closeModal(); toast('Saved'); renderView(); }); };
    });
  });
}

/* =================================================================== */
/* OWNER (Sidd)                                                         */
/* =================================================================== */
/* =================================================================== */
/* GROUP CHAT                                                           */
/* Messages go through the server; each phone keeps its own copy of     */
/* messages and pictures in browser storage (IndexedDB).                */
/* =================================================================== */
const chatDB = (() => {
  let p = null;
  const open = () => (p ||= new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('no idb'));
    const r = indexedDB.open('atlas-chat', 1);
    r.onupgradeneeded = () => { const d = r.result; const ms = d.createObjectStore('msgs', { keyPath: 'id' }); ms.createIndex('groupId', 'groupId'); d.createObjectStore('imgs'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const out = fn(t.objectStore(store)); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
  return {
    async msgs(gid) { try { const d = await open(); return await new Promise((res) => { const q = d.transaction('msgs').objectStore('msgs').index('groupId').getAll(gid); q.onsuccess = () => res((q.result || []).sort((a, b) => a.at - b.at)); q.onerror = () => res([]); }); } catch { return []; } },
    async putMsgs(list) { try { await tx('msgs', 'readwrite', (st) => { list.forEach((m) => st.put(m)); }); } catch {} },
    async img(id) { try { const d = await open(); return await new Promise((res) => { const q = d.transaction('imgs').objectStore('imgs').get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch { return null; } },
    async putImg(id, blob) { try { await tx('imgs', 'readwrite', (st) => st.put(blob, id)); } catch {} },
  };
})();
const chatTime = (ts) => { const d = new Date(ts + 0); const same = new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(d) === new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(now()); return same ? fmtTime(ts) : new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'short' }).format(d) + ' ' + fmtTime(ts); };
const withDot = (html, on, size) => `<span class="dp-wrap" style="width:${size}px;height:${size}px">${html}<i class="on-dot ${on ? '' : 'hidden'}" title="Active now"></i></span>`;
const userDp = (u, size = 44) => withDot(userDpRaw(u, size), !!u?.online, size);
const userDpRaw = (u, size = 44) => u && u.photoAt ? `<img class="dp" src="/api/avatar/${encodeURIComponent(u.username)}?v=${u.photoAt}" alt="" style="width:${size}px;height:${size}px">` : `<span class="dp dp-i" style="width:${size}px;height:${size}px">${esc(initials(u?.name || '?'))}</span>`;
const groupDp = (g, size = 44) => g.direct ? userDp({ username: g.other, name: g.name, photoAt: g.otherPhotoAt, online: g.otherOnline }, size) : g.photo ? `<img class="dp" src="${esc(g.photo)}" alt="" style="width:${size}px;height:${size}px">` : `<span class="dp dp-i" style="width:${size}px;height:${size}px">${esc(initials(g.name))}</span>`;
function startChatBadge() {
  if (S.chatBadgeTimer) return;
  S.chatSeenLast = null;
  const tick = async () => {
    try {
      const r = await api('/api/chat/groups');
      const b = document.getElementById('chatBadge'); if (b) { b.textContent = r.unreadTotal; b.classList.toggle('hidden', !r.unreadTotal); }
      S.chatGroups = r.groups; chatHeadUpdate(r); sharedRadioSync(r.radio); voiceInvitePop(r.voiceInvite);
      // pop-up at the top for a new message (not for the chat you are reading, not on the first check)
      const newest = r.groups.filter((g) => g.unread && g.lastAuthor !== S.me.username).sort((a, b2) => b2.lastAt - a.lastAt)[0];
      if (S.chatSeenLast !== null && newest && newest.lastAt > S.chatSeenLast && !(S.tab === 'chat' && S.chatGroup === newest.id)) showTopPop(newest);
      S.chatSeenLast = Math.max(S.chatSeenLast || 0, ...r.groups.map((g) => g.lastAt || 0));
    } catch {}
  };
  S.chatBadgeTick = tick;
  tick(); S.chatBadgeTimer = setInterval(tick, 15000);
}
/* =================================================================== */
/* CHAT BUBBLE: messenger-style floating head. Drag it anywhere, it      */
/* sticks to the nearest side; drag onto ✕ to hide it. Tap = quick chats. */
/* =================================================================== */
const chatHeadOn = () => !lsGet('chatHeadOff', false);
function chatHeadUpdate(r) {
  let el = document.getElementById('chatHead');
  if (!S.me || !chatHeadOn()) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('button'); el.id = 'chatHead'; el.className = 'chat-head-bubble'; el.setAttribute('aria-label', 'Chats');
    document.body.appendChild(el); chatHeadPlace(el); chatHeadDrag(el);
  }
  const unread = r ? r.unreadTotal : Number(el.dataset.unread || 0), mentioned = r ? r.mentionedTotal : 0;
  if (r && unread > Number(el.dataset.unread || 0)) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  el.dataset.unread = unread;
  el.classList.toggle('mention', !!mentioned);
  el.innerHTML = `<span class="ch-ico">💬</span>${unread ? `<span class="ch-badge">${unread > 99 ? '99+' : unread}</span>` : ''}`;
  if (document.getElementById('chatPanel')) chatPanelPaint();
}
function chatHeadPlace(el) {
  const pos = lsGet('chatHeadPos2', { side: 'right', y: 1 });
  const size = el.offsetWidth || 56, vh = window.innerHeight;
  const floor = vh - size - 80 - (document.body.classList.contains('radio-on') ? 62 : 0) - (document.body.classList.contains('voice-on') ? 62 : 0); // stay above the tab bar (and radio bar)
  el.style.top = Math.round(Math.min(floor, Math.max(70, pos.y * vh))) + 'px';
  el.style.left = pos.side === 'left' ? '8px' : `${window.innerWidth - size - 8}px`;
  el.dataset.side = pos.side;
}
window.addEventListener('resize', () => { const el = document.getElementById('chatHead'); if (el) chatHeadPlace(el); });
function chatHeadDrag(el) {
  let sx, sy, ox, oy, moved = false, zone = null;
  el.addEventListener('pointerdown', (e) => {
    sx = e.clientX; sy = e.clientY; ox = el.offsetLeft; oy = el.offsetTop; moved = false;
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (sx === undefined) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < 8) return;
    if (!moved) {
      moved = true; el.classList.add('dragging'); document.getElementById('chatPanel')?.remove();
      zone = document.createElement('div'); zone.id = 'chZone'; zone.className = 'ch-zone'; zone.textContent = '✕'; document.body.appendChild(zone);
    }
    el.style.left = `${ox + dx}px`; el.style.top = `${oy + dy}px`;
    const zr = zone.getBoundingClientRect();
    zone.classList.toggle('hot', Math.hypot(e.clientX - (zr.left + zr.width / 2), e.clientY - (zr.top + zr.height / 2)) < 60);
  });
  const end = (e) => {
    if (sx === undefined) return; sx = undefined;
    el.classList.remove('dragging');
    if (!moved) return chatPanelToggle();
    const hot = zone?.classList.contains('hot'); zone?.remove(); zone = null;
    if (hot) { lsSet('chatHeadOff', true); el.remove(); toast('💬 Chat bubble hidden – turn it back on in ' + (S.me.role === 'user' ? 'Account' : 'Settings')); return; }
    const mid = el.offsetLeft + el.offsetWidth / 2;
    lsSet('chatHeadPos2', { side: mid < window.innerWidth / 2 ? 'left' : 'right', y: el.offsetTop / window.innerHeight });
    chatHeadPlace(el);
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
function chatPanelToggle() {
  const old = document.getElementById('chatPanel'); if (old) return old.remove();
  const p = document.createElement('div'); p.id = 'chatPanel'; p.className = 'chat-panel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Quick chats');
  document.body.appendChild(p); chatPanelPaint();
  p.onclick = (e) => {
    const row = e.target.closest('[data-open]'); if (!row) return;
    p.remove(); S.tab = 'chat'; S.chatGroup = row.dataset.open || null; S.staffUser = null; renderShell();
  };
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!e.target.closest('#chatPanel, #chatHead')) { p.remove(); document.removeEventListener('pointerdown', off); }
  }), 0);
  S.chatBadgeTick?.();
}
function chatPanelPaint() {
  const p = document.getElementById('chatPanel'), h = document.getElementById('chatHead'); if (!p || !h) return;
  const gs = (S.chatGroups || []).slice().sort((a, b) => (b.lastAt || b.at) - (a.lastAt || a.at)).slice(0, 8);
  p.innerHTML = `<div class="cp-head"><b>💬 Chats</b><button class="ghost sm" data-open="">Open all</button></div>
    ${gs.length ? gs.map((g) => `<button class="cp-row" data-open="${g.id}">${groupDp(g, 38)}<span class="cp-mid"><b>${esc(g.name)}</b><small>${g.lastAuthorName ? esc(g.lastAuthorName.split(' (')[0]) + ': ' : ''}${esc(g.lastText || '')}</small></span>
      ${g.unread ? `<span class="badge ${g.mentioned ? 'men' : ''}">${g.mentioned ? '@' : ''}${g.unread}</span>` : ''}</button>`).join('')
      : '<p class="muted small" style="padding:.6rem">No chats yet.</p>'}`;
  // open beside the bubble, on the side it is docked to
  const r = h.getBoundingClientRect(), w = Math.min(320, window.innerWidth - 24);
  p.style.width = w + 'px';
  p.style.left = (h.dataset.side === 'left' ? Math.min(r.right + 8, window.innerWidth - w - 12) : Math.max(12, r.left - w - 8)) + 'px';
  const ph = Math.min(p.scrollHeight, window.innerHeight * 0.6);
  p.style.top = Math.max(64, Math.min(r.top, window.innerHeight - ph - 80)) + 'px';
}
function chatHeadCard() {
  const on = chatHeadOn();
  return `<div class="card"><div class="row between"><div><h2 style="margin:0">💬 Chat bubble</h2><div class="small muted">Floating chat button you can drag to any side of the screen.</div></div>
    <button class="sm ${on ? 'secondary' : ''}" data-chathead>${on ? 'Hide' : 'Show'}</button></div></div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-chathead]'); if (!b) return;
  lsSet('chatHeadOff', chatHeadOn());
  if (chatHeadOn()) { lsSet('chatHeadPos2', { side: 'right', y: 1 }); chatHeadUpdate(null); S.chatBadgeTick?.(); } else document.getElementById('chatHead')?.remove();
  b.closest('.card').outerHTML = chatHeadCard();
});
/** Bar that slides down from the top for a new chat message; tap to open the chat. */
function showTopPop(g) {
  let el = document.getElementById('topPop');
  if (!el) { el = document.createElement('div'); el.id = 'topPop'; el.className = 'top-pop'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.classList.toggle('mention', !!g.mentioned);
  el.innerHTML = `${groupDp(g, 38)}<div style="min-width:0;flex:1"><b>${g.mentioned ? '📣 ' : '💬 '}${esc(g.name)}</b><div class="small cl-last">${g.mentioned ? 'You were mentioned · ' : ''}${g.lastAuthorName ? esc(g.lastAuthorName.split(' (')[0]) + ': ' : ''}${esc(g.lastText || '')}</div></div><button class="ghost sm" aria-label="Close">✕</button>`;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(S.topPopT); S.topPopT = setTimeout(() => el.classList.remove('show'), 6500);
  el.onclick = (e) => {
    el.classList.remove('show');
    if (e.target.closest('button')) return;
    S.tab = 'chat'; S.chatGroup = g.id; S.staffUser = null; renderShell();
  };
  try { navigator.vibrate?.(g.mentioned ? [120, 60, 120] : 80); } catch {}
}
/** Banner at the top of Chat asking to turn notifications on (only while they are off). */
async function chatNotifBanner(v) {
  const st = await pushStatus();
  let later = false; try { later = sessionStorage.getItem('chatNotifLater') === '1'; } catch {}
  if (st === 'on' || st === 'unsupported' || later) return;
  const msg = st === 'ios-home' ? 'On iPhone: tap <b>Share → Add to Home Screen</b>, open the app from the home screen, then turn notifications on.'
    : st === 'denied' ? 'Notifications are blocked. Open the site settings (🔒 next to the address) → Notifications → <b>Allow</b>, then reload.'
    : 'Get new messages and <b>@mentions</b> on this phone, even when the app is closed.';
  v.insertAdjacentHTML('afterbegin', `<div class="notif-banner" id="nBan"><span style="font-size:1.4rem">🔔</span><div style="flex:1"><b>Turn on notifications</b><div class="small">${msg}</div></div>
    <div class="nb-actions">${st === 'ask' ? '<button class="sm" id="nbOn">Turn on</button>' : ''}<button class="ghost sm" id="nbLater">Later</button></div></div>`);
  v.querySelector('#nbLater').onclick = () => { try { sessionStorage.setItem('chatNotifLater', '1'); } catch {} v.querySelector('#nBan').remove(); };
  v.querySelector('#nbOn')?.addEventListener('click', (e) => withBtn(e.target, async () => {
    try { await enablePush(); v.querySelector('#nBan')?.remove(); toast('🔔 Notifications are on for this phone'); }
    catch (err) { toast(err.message, true); }
  }));
}
/** Shrink a picture before sending (max side px, JPEG). */
async function shrinkImage(file, max = 1600, q = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  } finally { URL.revokeObjectURL(url); }
}
async function loadChatImg(el) {
  const id = el.dataset.img;
  let blob = await chatDB.img(id);
  if (!blob) {
    try {
      const r = await fetch('/api/chat/img/' + id, { credentials: 'same-origin' });
      if (r.status === 410) { el.outerHTML = '<div class="small muted">🖼 Picture removed from the server (older than 30 days)</div>'; return; }
      if (!r.ok) throw new Error();
      blob = await r.blob(); chatDB.putImg(id, blob);
    } catch { el.alt = 'Picture not available offline'; return; }
  }
  el.src = URL.createObjectURL(blob);
  el.onclick = () => openModal(`<img src="${el.src}" alt="" style="width:100%;border-radius:12px"><button class="secondary block" id="cx" style="margin-top:.6rem">Close</button>`, (m) => { m.querySelector('#cx').onclick = closeModal; });
}

const EMOJI_SETS = {
  '😀': '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😎 🤩 🥳 🤔 🤨 😐 😶 🙄 😏 😴 😮 😯 😲 😳 🥺 😢 😭 😤 😠 😡 🤯 😱 😬 🤗 🤫 🤭 😷 🤒 🤕 🥱'.split(' '),
  '👍': '👍 👎 👌 ✌️ 🤞 🤝 🙏 👏 🙌 💪 👋 🤙 👉 👈 👆 👇 ✋ 🤚 🫡 🫶 ❤️ 🧡 💛 💚 💙 💜 🖤 💯 ✅ ❌ ⭐ 🌟 🔥 ✨ 🎉 🎊'.split(' '),
  '🗺️': '🗺️ 🌍 🌎 🌏 📍 📌 🧭 🛰️ 🏢 🏠 🚧 🛣️ 🚚 🚛 🚗 ⛽ 🏗️ 🌧️ ☀️ 🌙 ⏰ ⏳ 📅 🗓️'.split(' '),
  '💻': '💻 🖥️ ⌨️ 🖱️ 📱 📞 📧 📎 📝 ✏️ 📊 📈 📉 📋 📁 🗂️ 🔍 🔒 🔑 💡 ⚙️ 🛠️ 💰 💵 ☕ 🍵 🍪 🍕 🍔 🥤'.split(' '),
};
const recentEmojis = () => { try { return JSON.parse(localStorage.getItem('recentEmoji') || '[]'); } catch { return []; } };
function rememberEmoji(e) { const r = [e, ...recentEmojis().filter((x) => x !== e)].slice(0, 16); try { localStorage.setItem('recentEmoji', JSON.stringify(r)); } catch {} }
/** Ticks for my own messages: ✓ sent, ✓✓ seen by some, ✓✓ (blue) seen by everyone. */
/** When did this person get / see this message? (first receipt after it was sent) */
function receiptFor(r, msg) {
  const firstAfter = (arr) => (arr || []).find((t) => t >= msg.at) || null;
  const seenAt = firstAfter(r.r) || (r.at >= msg.at ? r.at : null);
  const gotAt = firstAfter(r.d);
  const deliveredAt = gotAt && seenAt ? Math.min(gotAt, seenAt) : gotAt || seenAt;
  return { seenAt, deliveredAt };
}
/** ✓ sent · grey ✓✓ delivered to everyone · blue ✓✓ seen by everyone */
function tickFor(msg, reads) {
  const others = (reads || []).filter((r) => r.username !== S.me.username).map((r) => ({ ...r, ...receiptFor(r, msg) }));
  if (!others.length) return { html: '<span class="tick">✓</span>', seen: [], delivered: [], waiting: [] };
  const seen = others.filter((r) => r.seenAt), delivered = others.filter((r) => !r.seenAt && r.deliveredAt), waiting = others.filter((r) => !r.deliveredAt);
  const html = seen.length === others.length ? '<span class="tick all" title="Seen by everyone">✓✓</span>'
    : !waiting.length ? `<span class="tick" title="Delivered${seen.length ? ` · seen by ${seen.length} of ${others.length}` : ''}">✓✓</span>`
    : '<span class="tick" title="Sent">✓</span>';
  return { html, seen, delivered, waiting };
}
/** "online" / "last seen today at 3:20 PM" */
function lastSeenText(p) {
  if (!p) return '';
  if (p.online) return 'online';
  if (!p.seenAt) return '';
  const mins = Math.floor((Date.now() + S.clockOffset - p.seenAt) / 60000);
  if (mins < 60) return `last seen ${mins < 1 ? 'just now' : mins + ' min ago'}`;
  const ct = chatTime(p.seenAt);
  return /^\d{1,2} [A-Za-z]{3}/.test(ct) ? `last seen ${ct}` : `last seen today at ${ct}`;
}

/** Voice note: play from the phone's copy, or download once and keep it. */
async function loadChatAudio(el) {
  const id = el.dataset.aud;
  let blob = await chatDB.img(id);
  if (!blob) {
    try {
      const r = await fetch('/api/chat/img/' + id, { credentials: 'same-origin' });
      if (r.status === 410) { el.parentElement.outerHTML = '<div class="small muted">🎤 Voice note removed from the server (older than 30 days)</div>'; return; }
      if (!r.ok) throw new Error();
      blob = await r.blob(); chatDB.putImg(id, blob);
    } catch { el.parentElement.insertAdjacentHTML('beforeend', '<span class="small muted">not available offline</span>'); return; }
  }
  el.src = URL.createObjectURL(blob);
}

async function chatList(v) {
  const r = await api('/api/chat/groups');
  const b = document.getElementById('chatBadge'); if (b) { b.textContent = r.unreadTotal; b.classList.toggle('hidden', !r.unreadTotal); }
  S.radioState = r.radio || S.radioState;
  v.innerHTML = `
    <div class="card voice-card" id="voiceCard"></div>
    <div class="card g-radio" data-radio-strip></div>
    <div class="wa-list">
      <div class="wa-list-head"><h2>Chats</h2></div>
      ${r.groups.length ? `<ul class="chat-list">${r.groups.map((g) => `<li data-g="${esc(g.id)}" class="${g.unread ? 'unread' : ''}">
        ${groupDp(g, 50)}
        <div class="cl-mid"><div class="cl-row"><b class="cl-name">${esc(g.name)}</b><span class="cl-time">${g.lastAt ? listTime(g.lastAt) : ''}</span></div>
          <div class="cl-row"><span class="cl-last">${g.lastAuthor === S.me.username && g.lastText ? '<span class="tick">✓</span> ' : !g.direct && g.lastAuthorName ? esc(g.lastAuthorName.split(' (')[0]) + ': ' : ''}${esc(g.lastText || (g.direct ? 'Say hello 👋' : ''))}</span><span class="cl-badges">${g.mentioned ? '<span class="wa-badge">@</span>' : ''}${g.unread ? `<span class="wa-badge">${g.unread}</span>` : ''}</span></div>
          ${!g.member ? '<span class="cl-owner">👁 owner view – you are not in this group</span>' : ''}</div></li>`).join('')}</ul>`
        : '<p class="muted" style="padding:1.2rem">No chats yet. Tap the green button to start one.</p>'}
      <p class="wa-note">🔒 Messages and pictures are also saved on this phone. Pictures stay on the server for 30 days.</p>
    </div>
    <button class="wa-fab" id="newDm" aria-label="New chat"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M19.005 3.175H4.674C3.642 3.175 3 3.789 3 4.821V21.02l3.544-3.514h12.461c1.033 0 2.064-1.06 2.064-2.093V4.821c-.001-1.032-1.032-1.646-2.064-1.646zm-4.989 9.869H7.041V11.1h6.975v1.944zm3-4H7.041V7.1h9.975v1.944z"/></svg></button>`;
  v.querySelectorAll('[data-g]').forEach((li) => li.onclick = () => { S.chatGroup = li.dataset.g; renderView(); });
  paintRadioStrips();
  const vc = v.querySelector('#voiceCard'); if (vc) voiceCardInto(vc);
  v.querySelector('#newDm').onclick = dmModal;
  chatNotifBanner(v);
}
/* =================================================================== */
/* VOICE ROOM (Markups team): live talk like Discord. Phones connect    */
/* directly (WebRTC); our server only passes the hand-shake messages.   */
/* Sound goes out only while you speak; noise/echo removed by the phone. */
/* =================================================================== */
const V = { room: null, rooms: [], joined: false, me: null, stream: null, pcs: new Map(), audios: new Map(), people: [], muted: false, deaf: false, forced: false, timer: null, ctx: null, speaking: new Set(), talking: false };
let ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
const vapi = (p, body) => api('/api/voice/' + p, body ? { method: 'POST', body } : {});
function vSignal(to, kind, data) { vapi('signal', { to, kind, data }).catch(() => {}); }
function vLevel(stream, onLevel) { // calls onLevel(rms) ~20x a second
  const src = V.ctx.createMediaStreamSource(stream); const an = V.ctx.createAnalyser(); an.fftSize = 512; src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const t = setInterval(() => { an.getFloatTimeDomainData(buf); let sum = 0; for (const x of buf) sum += x * x; onLevel(Math.sqrt(sum / buf.length)); }, 50);
  return () => { clearInterval(t); try { src.disconnect(); } catch {} };
}
function vApplyMic() { const tr = V.stream?.getAudioTracks()[0]; if (tr) tr.enabled = !V.muted && !V.forced && V.talking; }
function vPeer(un) {
  let pc = V.pcs.get(un); if (pc) return pc;
  pc = new RTCPeerConnection({ iceServers: ICE });
  V.stream.getTracks().forEach((t) => pc.addTrack(t, V.stream));
  pc.onicecandidate = (e) => { if (e.candidate) vSignal(un, 'ice', e.candidate.toJSON()); };
  pc.ontrack = (e) => {
    let a = V.audios.get(un);
    if (!a) { const el = document.createElement('audio'); el.autoplay = true; el.playsInline = true; el.muted = true; document.body.appendChild(el); V.audios.set(un, { el, stop: null, out: null }); a = V.audios.get(un); }
    a.el.srcObject = e.streams[0]; a.el.play().catch(() => {});
    // play the sound through the audio engine started by the Join tap (phones allow this; a plain <audio> is often blocked)
    try { a.out?.src.disconnect(); } catch {}
    const src = V.ctx.createMediaStreamSource(e.streams[0]); const gain = V.ctx.createGain(); gain.gain.value = V.deaf ? 0 : 1; src.connect(gain).connect(V.ctx.destination);
    a.out = { src, gain }; V.ctx.resume().catch(() => {});
    a.stop?.(); a.stop = vLevel(e.streams[0], (lv) => { const on = lv > 0.015; if (on !== V.speaking.has(un)) { on ? V.speaking.add(un) : V.speaking.delete(un); vPaint(); } });
  };
  pc.onconnectionstatechange = () => { vPaint(); if (pc.connectionState === 'closed') vDrop(un); };
  V.pcs.set(un, pc);
  return pc;
}
function vDrop(un) {
  const pc = V.pcs.get(un); if (pc) { try { pc.close(); } catch {} V.pcs.delete(un); }
  const a = V.audios.get(un); if (a) { a.stop?.(); try { a.out?.src.disconnect(); } catch {} a.el.remove(); V.audios.delete(un); }
  V.speaking.delete(un);
}
async function vOffer(un) {
  const pc = vPeer(un);
  const off = await pc.createOffer(); await pc.setLocalDescription(off);
  vSignal(un, 'offer', pc.localDescription.toJSON());
}
async function vHandle(sig) {
  const data = JSON.parse(sig.data || 'null');
  try {
    if (sig.kind === 'offer') { vDrop(sig.from); const pc = vPeer(sig.from); await pc.setRemoteDescription(data); const ans = await pc.createAnswer(); await pc.setLocalDescription(ans); vSignal(sig.from, 'answer', pc.localDescription.toJSON()); }
    else if (sig.kind === 'answer') { const pc = V.pcs.get(sig.from); if (pc && pc.signalingState === 'have-local-offer') await pc.setRemoteDescription(data); }
    else if (sig.kind === 'ice') { const pc = V.pcs.get(sig.from); if (pc && data) await pc.addIceCandidate(data).catch(() => {}); }
    else if (sig.kind === 'bye') vDrop(sig.from);
  } catch (e) { console.warn('voice', e); }
}
async function vPoll() {
  if (!V.joined) return;
  try {
    const r = await vapi('poll', { muted: V.muted || V.forced });
    V.people = r.people; if (r.rooms) V.rooms = r.rooms;
    for (const s2 of r.signals) await vHandle(s2);
    const others = r.people.filter((x) => x.username !== V.me).map((x) => x.username);
    for (const un of [...V.pcs.keys()]) if (!others.includes(un)) vDrop(un);
    // the one with the "smaller" name starts the call, so two phones never call each other at once
    for (const un of others) {
      const pc0 = V.pcs.get(un);
      if (V.me < un && (!pc0 || (pc0.connectionState === 'failed' && Date.now() - (pc0.retryAt || 0) > 20000))) { if (pc0) vDrop(un); vOffer(un).then(() => { const n = V.pcs.get(un); if (n) n.retryAt = Date.now(); }).catch(() => {}); }
    }
    const mine = r.people.find((x) => x.username === V.me);
    if (mine && mine.forceMuted !== V.forced) { V.forced = mine.forceMuted; vApplyMic(); if (V.forced) toast('🔇 You were muted by the owner/admin'); }
    if (!mine) { V.joined = false; voiceLeave(true); return; }
  } catch {}
  vPaint();
}
async function voiceJoin(room = 'markups') {
  if (V.joined) { if (V.room === room) return; await voiceLeave(); } // switching rooms
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) return toast('This browser cannot do voice. Use Chrome or Edge.', true);
  try {
    V.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch { return toast('Microphone blocked. Allow the microphone for this site and try again.', true); }
  V.ctx = V.ctx || new (window.AudioContext || window.webkitAudioContext)(); V.ctx.resume().catch(() => {});
  // voice activation: only send sound while you speak (noise floor is learned and ignored)
  let floor = 0.01, last = 0;
  // listen on a COPY of the mic: the real one is switched off while quiet, so it could not hear you start talking
  V.vadStream = V.stream.clone();
  V.stopMe = vLevel(V.vadStream, (lv) => {
    floor = Math.min(0.05, lv < floor * 2 ? floor * 0.97 + lv * 0.03 : floor * 1.002);
    const loud = lv > Math.max(0.018, floor * 2.4);
    if (loud) last = Date.now();
    const talk = Date.now() - last < 450;
    if (talk !== V.talking) { V.talking = talk; vApplyMic(); talk ? V.speaking.add(V.me) : V.speaking.delete(V.me); vPaint(); }
  });
  const r = await vapi('join', { room });
  if (r.iceServers) ICE = r.iceServers;
  V.room = r.room; V.me = r.me; V.people = r.people; V.joined = true; V.joinedAt = Date.now(); V.muted = false; V.deaf = false; V.forced = false; V.talking = false; vApplyMic();
  clearInterval(V.timer); V.timer = setInterval(vPoll, 1200); vPoll();
  toast(`🎧 You joined the ${r.room === 'general' ? 'General' : 'Markups'} room`);
  vPaint();
}
async function voiceLeave(silent) {
  clearInterval(V.timer); V.timer = null;
  for (const un of [...V.pcs.keys()]) { vSignal(un, 'bye', null); vDrop(un); }
  V.stopMe?.(); V.stream?.getTracks().forEach((t) => t.stop()); V.vadStream?.getTracks().forEach((t) => t.stop()); V.stream = null; V.vadStream = null;
  if (V.joined || silent === true) vapi('leave', {}).catch(() => {});
  V.joined = false; V.speaking.clear();
  vPaint();
}
window.addEventListener('pagehide', () => { if (V.joined) navigator.sendBeacon?.('/api/voice/leave', new Blob(['{}'], { type: 'application/json' })); });
function voiceCardHTML() {
  const mgr = S.me.role === 'owner' || S.me.role === 'admin';
  const rooms = V.rooms.length ? V.rooms : [{ id: 'markups', name: 'Markups', people: [] }, { id: 'general', name: 'General', people: [] }];
  const roomHTML = (rm) => {
    const here = V.joined && V.room === rm.id;
    const ppl = here ? V.people : rm.people;
    return `<div class="v-room ${here ? 'here' : ''}"><div class="row between"><b>${rm.id === 'general' ? '🎙' : '🎧'} ${esc(rm.name)} room</b><span class="small muted">${ppl.length ? `${ppl.length} in room` : 'empty'}</span></div>
    <div class="v-people">${ppl.map((x) => { const pc = V.pcs.get(x.username); const cs = x.username === V.me || !here ? '' : !pc ? 'waiting' : pc.connectionState;
      const badge = cs === 'connected' ? '<span class="v-st ok">🟢 connected</span>' : cs === 'failed' ? '<span class="v-st bad">⚠️ can\'t connect</span>' : cs ? '<span class="v-st">⏳ connecting…</span>' : '';
      return `<div class="v-p ${here && V.speaking.has(x.username) ? 'talk' : ''}">${userDp(x, 44)}<span class="small">${esc(x.username === V.me ? 'You' : x.name.split(' ')[0])}${x.muted || x.forceMuted ? ' 🔇' : ''}</span>${badge}
      ${mgr && here && x.username !== V.me ? `<button class="ghost sm" data-vforce="${esc(x.username)}" data-on="${x.forceMuted ? '0' : '1'}">${x.forceMuted ? 'Unmute' : 'Mute'}</button>` : ''}</div>`; }).join('')}</div>
    ${here ? `<div class="v-ctrl"><button class="${V.muted || V.forced ? '' : 'secondary'} sm" data-v="mute" ${V.forced ? 'disabled' : ''}>${V.muted || V.forced ? '🔇 Unmute' : '🎤 Mute'}</button>
      <button class="${V.deaf ? '' : 'secondary'} sm" data-v="deaf">${V.deaf ? '🔈 Hear again' : '🎧 Deafen'}</button><button class="sm" data-v="invite">➕ Invite</button><button class="sm danger" data-v="leave">Leave</button></div>
      ${V.ctx && V.ctx.state !== 'running' ? '<button class="sm" data-v="sound" style="margin-top:.4rem">🔊 Tap to turn sound on</button>' : ''}
      ${[...V.pcs.values()].some((pc) => pc.connectionState === 'failed') || (V.joinedAt && Date.now() - V.joinedAt > 15000 && [...V.pcs.values()].some((pc) => pc.connectionState !== 'connected')) ? `<div class="notice warn small" style="margin-top:.4rem">Some phones can't connect directly – usually different internet / mobile networks. ${isOwner() ? 'Check <b>Settings → 🎧 Voice relay</b>.' : 'Ask Sidd to check the voice relay.'}</div>` : ''}`
      : `<button class="sm ${V.joined ? 'secondary' : ''}" data-v="join" data-room="${rm.id}" style="margin-top:.3rem">${V.joined ? '↪ Switch to this room' : '🎧 Join'}</button>`}</div>`;
  };
  return rooms.map(roomHTML).join('') + '<div class="small muted" style="margin-top:.4rem">Your mic only sends sound while you speak. Keep the app open on screen.</div>';
}
function vPaint() {
  document.querySelectorAll('[data-voice-card]').forEach((el) => { el.innerHTML = voiceCardHTML(); });
  // small bar on every tab while you are in the room
  let bar = document.getElementById('voiceBar');
  const setOn = (on) => { if (document.body.classList.contains('voice-on') !== on) { document.body.classList.toggle('voice-on', on); const h = document.getElementById('chatHead'); if (h) chatHeadPlace(h); } };
  if (!V.joined || (S.tab === 'chat' && !S.chatGroup)) { bar?.remove(); setOn(false); return; }
  setOn(true);
  if (!bar) { bar = document.createElement('div'); bar.id = 'voiceBar'; bar.className = 'voice-bar'; document.body.appendChild(bar); }
  const talkers = V.people.filter((x) => V.speaking.has(x.username)).map((x) => (x.username === V.me ? 'You' : x.name.split(' ')[0]));
  bar.innerHTML = `<button class="vb-main" data-v="open"><span class="${talkers.length ? 'vb-live' : ''}">🎧</span><span class="rb-txt"><b>${V.room === 'general' ? 'General' : 'Markups'} voice · ${V.people.length} in room</b><small>${talkers.length ? '🗣 ' + esc(talkers.join(', ')) : 'quiet'}</small></span></button>
    <button class="rb-btn" data-v="mute" ${V.forced ? 'disabled' : ''}>${V.muted || V.forced ? '🔇' : '🎤'}</button><button class="rb-btn" data-v="leave" aria-label="Leave">📴</button>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-v], [data-vforce]'); if (!b || !S.me) return;
  if (b.dataset.vforce) return vapi('mute', { username: b.dataset.vforce, on: b.dataset.on === '1' }).then(vPoll).catch((err) => toast(err.message, true));
  const a = b.dataset.v;
  if (a === 'join') return withBtn(b, () => voiceJoin(b.dataset.room || 'markups'));
  if (a === 'leave') return voiceLeave();
  if (a === 'mute') { V.muted = !V.muted; vApplyMic(); vapi('poll', { muted: V.muted }).catch(() => {}); return vPaint(); }
  if (a === 'deaf') { V.deaf = !V.deaf; V.audios.forEach((x) => { if (x.out) x.out.gain.gain.value = V.deaf ? 0 : 1; }); V.ctx?.resume(); return vPaint(); }
  if (a === 'invite') return voiceInviteModal();
  if (a === 'sound') { V.ctx?.resume().then(() => toast('🔊 Sound on')); return; }
  if (a === 'open') { S.tab = 'chat'; S.chatGroup = null; S.staffUser = null; renderShell(); }
});
async function voiceInviteModal() {
  const people = (await peopleList(true)).filter((p) => p.username !== S.me.username && !V.people.some((x) => x.username === p.username));
  const roomName = V.room === 'general' ? 'General' : 'Markups';
  openModal(`<div class="row between"><h2 style="margin:0">➕ Invite to ${roomName} room</h2><button class="ghost sm" id="ivX">Close</button></div>
    <p class="small muted">They get a notification on their phone and a "Join now" pop-up in the app.</p>
    ${people.length ? `<button class="ghost sm" id="ivAll" style="padding-left:0">Select everyone</button>
    <ul class="list dm-list">${people.map((p) => `<li><label class="cp-row iv-row">${userDp(p, 38)}<span class="cp-mid"><b>${esc(p.name)}</b><small>${p.online ? '🟢 online' : esc(lastSeenText(p) || '')}</small></span><input type="checkbox" data-iv="${esc(p.username)}"></label></li>`).join('')}</ul>
    <button class="block" id="ivGo" style="margin-top:.6rem">📨 Send invite</button>` : '<p class="muted">Everyone is already in the room.</p>'}`, (m) => {
    m.querySelector('#ivX').onclick = closeModal;
    m.querySelector('#ivAll')?.addEventListener('click', () => m.querySelectorAll('[data-iv]').forEach((c) => { c.checked = true; }));
    m.querySelector('#ivGo')?.addEventListener('click', (e) => withBtn(e.target, async () => {
      const usernames = [...m.querySelectorAll('[data-iv]:checked')].map((c) => c.dataset.iv);
      if (!usernames.length) return toast('Pick someone', true);
      const r = await vapi('invite', { room: V.room, usernames });
      closeModal(); toast(`📨 Invited ${r.invited.join(', ')}`);
    }));
  }, 'voiceInvite');
}
/** Someone invited me: offer to join (a tap is needed anyway to allow the microphone). */
function voiceInvitePop(inv) {
  if (!inv || (V.joined && V.room === inv.room) || S.voiceInviteShown === inv.at || modalOpen()) return;
  S.voiceInviteShown = inv.at;
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
  openModal(`<div class="center"><div style="font-size:2.6rem">🎧</div><h2 style="margin:.3rem 0">${esc(inv.fromName)} invites you to talk</h2>
    <p class="muted">${esc(inv.roomName)} voice room</p></div>
    <div class="grid" style="margin-top:.6rem"><button id="viJoin">🎧 Join now</button><button class="secondary" id="viLater">Not now</button></div>`, (m) => {
    m.querySelector('#viLater').onclick = () => { closeModal(); vapi('invite/dismiss', {}).catch(() => {}); };
    m.querySelector('#viJoin').onclick = (e) => withBtn(e.target, async () => {
      closeModal(); vapi('invite/dismiss', {}).catch(() => {});
      if (S.tab !== 'chat' || S.chatGroup) { S.tab = 'chat'; S.chatGroup = null; S.staffUser = null; renderShell(); }
      await voiceJoin(inv.room);
    });
  }, 'voiceInvitePop');
}
async function voiceCardInto(el) {
  el.setAttribute('data-voice-card', ''); el.innerHTML = voiceCardHTML();
  const refresh = async () => { if (!document.body.contains(el)) return clearInterval(t); if (!V.joined) { try { V.rooms = (await vapi('room')).rooms || []; vPaint(); } catch {} } };
  const t = setInterval(refresh, 6000); refresh();
}
/* ---------- people: profile card with call / WhatsApp ---------- */
async function peopleList(force) {
  if (!force && S.people && Date.now() - S.peopleAt < 60000) return S.people;
  S.people = await api('/api/chat/people'); S.peopleAt = Date.now(); return S.people;
}
async function personModal(username) {
  const p = (await peopleList(true)).find((x) => x.username === username); if (!p) return toast('Person not found', true);
  const me = p.username === S.me.username;
  openModal(`<div class="person">
      <span class="dp-wrap big-wrap">${p.photoAt ? `<img class="dp big" src="/api/avatar/${encodeURIComponent(p.username)}?v=${p.photoAt}" alt="">` : `<span class="dp dp-i big">${esc(initials(p.name))}</span>`}<i class="on-dot ${p.online && !me ? '' : 'hidden'}"></i></span>
      <h2 style="margin:.5rem 0 0">${esc(p.name)}</h2>
      <div class="small muted">${p.role === 'staff' ? 'Staff' : p.role === 'admin' ? 'Admin' : 'Owner'}${!me && lastSeenText(p) ? ` · ${p.online ? '<span class="online-dot"></span>' : ''}${esc(lastSeenText(p))}` : ''}</div>
      ${p.about ? `<p class="person-about">${esc(p.about)}</p>` : ''}
      ${p.phone ? `<div class="person-phone">📱 ${esc(p.phone)}</div>` : '<p class="small muted">No phone number added yet.</p>'}
    </div>
    ${p.phone && !me ? `<div class="grid" style="margin-top:.8rem">
      <a class="btn" href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}">📞 Call</a>
      <a class="btn wa" href="${esc(waLink(p.wa))}" rel="noopener">🟢 WhatsApp</a></div>
      <p class="small muted" style="margin:.4rem 0 0">WhatsApp opens your chat with ${esc(p.name)} – tap the 📞 call button at the top there.</p>` : ''}
    <div id="pmAch"></div>
    ${!me ? '<button class="secondary block" id="pmDm" style="margin-top:.6rem">💬 Private chat</button>' : ''}
    <button class="ghost block" id="pmX" style="margin-top:.4rem">Close</button>`, (m) => {
    m.querySelector('#pmX').onclick = closeModal;
    if (p.role === 'staff') achievements().then((r) => {
      const a = r.board.find((x) => x.username === p.username); const box = m.querySelector('#pmAch'); if (!a || !box) return;
      box.innerHTML = `<div class="pm-ach"><div class="ach-chips" style="justify-content:center"><span class="ach-chip hot">🔥 ${a.streak} on target · best ${a.bestStreak}</span><span class="ach-chip">This month <b>${num(a.monthDone)}</b>${a.monthShare ? ` · ${num(a.monthShare)}%` : ''}</span></div>
        <div class="pm-badges">${a.badges.length ? a.badges.map((b) => `<span class="pm-badge" title="${esc(b.how)}">${b.icon} ${esc(b.name)}</span>`).join('') : '<span class="small muted">No badges yet</span>'}</div></div>`;
      window.ownerProfileExtras?.(box, a, p);
    }).catch(() => {});
    m.querySelector('#pmDm')?.addEventListener('click', (e) => withBtn(e.target, async () => {
      const r = await api('/api/chat/direct', { method: 'POST', body: { username: p.username } });
      closeModal(); S.tab = 'chat'; S.chatGroup = r.id; S.staffUser = null; renderShell();
    }));
  });
}
/** "My profile" card: picture, about, phone – everyone edits their own. */
function profileCard() {
  const u = S.me;
  return `<div class="card"><h2>🙂 My profile</h2>
    <form id="profForm">
      <div class="row" style="gap:.9rem;flex-wrap:nowrap;align-items:center">
        <label class="dp-pick"><span id="profDp">${userDpRaw(u, 72)}</span><input type="file" accept="image/*" id="profFile" hidden><span class="small">Change photo</span></label>
        <div style="flex:1;min-width:0"><b>${esc(u.name)}</b><div class="small muted">Others see this in chat. Tap a name in chat to see someone's profile.</div>
          ${u.photoAt ? '<button type="button" class="ghost sm" id="profRm" style="padding-left:0">Remove photo</button>' : ''}</div>
      </div>
      <label style="margin-top:.6rem">About</label><input name="about" maxlength="160" placeholder="e.g. GIS mapper · Night shift" value="${esc(u.about || '')}">
      <label style="margin-top:.5rem">Phone (for calls & WhatsApp)</label><input name="phone" type="tel" inputmode="tel" maxlength="20" placeholder="0300 1234567" value="${esc(u.phone || '')}">
      <button class="block" style="margin-top:.7rem">Save profile</button>
    </form></div>`;
}
function bindProfileCard(v) {
  const f = v.querySelector('#profForm'); if (!f) return;
  let photo; // undefined = unchanged, null = remove, data URL = new
  f.querySelector('#profFile').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    photo = await shrinkImage(file, 400, 0.82);
    f.querySelector('#profDp').innerHTML = `<img class="dp" src="${photo}" alt="" style="width:72px;height:72px">`;
  };
  f.querySelector('#profRm')?.addEventListener('click', () => { photo = null; f.querySelector('#profDp').innerHTML = userDpRaw({ name: S.me.name }, 72); });
  f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button:not([type])'), async () => {
    const d = formData(f);
    const body = { about: d.about, phone: d.phone }; if (photo !== undefined) body.photo = photo;
    const u = await api('/api/me/profile', { method: 'PUT', body });
    Object.assign(S.me, { about: u.about, phone: u.phone, photoAt: u.photoAt }); S.people = null;
    toast('Profile saved'); renderView();
  }); };
}
/* =================================================================== */
/* ACHIEVEMENTS: encouragement card, streaks, badges, team board        */
/* =================================================================== */
async function achievements(force) {
  if (!force && S.ach && Date.now() - S.achAt < 30000) return S.ach;
  S.ach = await api('/api/achievements'); S.achAt = Date.now(); return S.ach;
}
const achDay = () => dayKey(Date.now() + (S.clockOffset || 0));
const pickDaily = (arr) => arr[Number(achDay().replace(/-/g, '')) % arr.length];
function cheerHTML(a) {
  const first = esc(S.me.name.split(' ')[0]);
  const done = a.todayDone || 0, target = a.todayTarget || 0;
  let head;
  if (target > 0 && done >= target) {
    const extra = Math.round((done - target) * 100) / 100;
    head = `🎉 <b>${pickDaily(['Shabash', 'Zabardast', 'Kamaal kar diya', 'Great work', 'Well done'])} ${first}!</b> ${num(done)} done today${extra > 0 ? ` — <b>${num(extra)} above target</b>` : ' — target complete'}. Keep it up!`;
  } else if (target > 0 && done > 0) head = `💪 <b>Almost there, ${first}!</b> ${num(done)} of ${num(target)} done — just <b>${num(Math.round((target - done) * 100) / 100)}</b> more.`;
  else if (target > 0) head = `🌱 <b>${pickDaily(['New day, new chance', 'Bismillah', "Let's go"])}, ${first}!</b> Today's target is <b>${num(target)}</b>. You've got this!`;
  else if (done > 0) head = `🎉 <b>${pickDaily(['Shabash', 'Zabardast', 'Kamaal kar diya', 'Great work', 'Well done'])} ${first}!</b> ${num(done)} done today — every one counts. Keep it up!`;
  else if (S.me.noAttendance) head = `🌱 <b>${pickDaily(['Bismillah', "Let's go", 'Ready'])}, ${first}!</b> Every task you finish today helps the team — you are very valuable to us.`;
  else head = `☕ <b>Day off, ${first}</b> — rest well, see you next shift!`;
  // a gentle push towards more: beat your own best
  const nudge = a.bestDay > 0 && done < a.bestDay ? `<div class="cheer-line">🏆 <b>Challenge:</b> can you beat your best day of <b>${num(a.bestDay)}</b>${done ? ` — only ${num(Math.round((a.bestDay - done) * 100) / 100)} more` : ''}?</div>`
    : a.bestDay > 0 && done >= a.bestDay && done > 0 ? '<div class="cheer-line">🏆 <b>This is your best day ever!</b> 🙌</div>' : '';
  const month = a.monthDone > 0 ? `<div class="cheer-line">⭐ This month you did <b>${num(a.monthDone)}</b>${a.monthShare ? ` — <b>${num(a.monthShare)}%</b> of the team's work` : ''}. ${a.leading ? '👑 <b>You are leading the team!</b>' : 'You have contributed well, keep it up!'}</div>` : '';
  const chips = [
    `<span class="ach-chip ${a.streak ? 'hot' : ''}">🔥 ${a.streak} day${a.streak === 1 ? '' : 's'} ${a.freeTarget ? 'working' : 'on target'}</span>`,
    a.ontime ? `<span class="ach-chip">🕘 ${a.ontime} on time</span>` : '',
    a.bestDay ? `<span class="ach-chip">🏆 best day ${num(a.bestDay)}</span>` : '',
    a.newest ? `<span class="ach-chip badge-new">${a.newest.icon} ${esc(a.newest.name)}</span>` : '',
  ].join('');
  return `<div class="card cheer"><div class="cheer-head">${head}</div>${month}${nudge}<div class="ach-chips">${chips}</div>
    <button class="ghost sm" data-goach style="padding-left:0">🏅 See my badges${a.badges.length ? ` (${a.badges.length})` : ''} →</button></div>`;
}
/** Confetti burst (skipped for people who prefer less motion). */
function confetti() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas'); c.className = 'confetti'; document.body.appendChild(c);
  const W = (c.width = innerWidth * devicePixelRatio), H = (c.height = innerHeight * devicePixelRatio), g = c.getContext('2d');
  const colors = ['#0f6b5c', '#25d366', '#f2a600', '#e5476f', '#1f7aec', '#7f66ff'];
  const parts = Array.from({ length: 140 }, () => ({ x: W / 2 + (Math.random() - .5) * W * .3, y: H * .35, vx: (Math.random() - .5) * 22 * devicePixelRatio, vy: (-Math.random() * 18 - 6) * devicePixelRatio, s: (5 + Math.random() * 6) * devicePixelRatio, r: Math.random() * 6, vr: (Math.random() - .5) * .4, c: colors[(Math.random() * colors.length) | 0] }));
  const t0 = performance.now();
  (function frame(t) {
    g.clearRect(0, 0, W, H);
    for (const p of parts) { p.vy += .55 * devicePixelRatio; p.x += p.vx; p.y += p.vy; p.vx *= .99; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); }
    if (t - t0 < 2800) requestAnimationFrame(frame); else c.remove();
  })(t0);
}
/** Celebrate once: target hit today, or a badge not seen on this phone before. */
function celebrate(a) {
  let seen = lsGet('badgesSeen:' + S.me.username, null);
  const ids = a.badges.map((b) => b.id);
  let party = false;
  if (seen) { const fresh = a.badges.filter((b) => !seen.includes(b.id)); if (fresh.length) { party = true; toast(`${fresh[0].icon} New badge: ${fresh[0].name}! Shabash 👏`); } }
  lsSet('badgesSeen:' + S.me.username, ids);
  const hitKey = 'targetHit:' + S.me.username;
  if (a.todayTarget > 0 && a.todayDone >= a.todayTarget && lsGet(hitKey, '') !== achDay()) { lsSet(hitKey, achDay()); party = true; }
  if (party) confetti();
}
function badgesRow(list, max = 8) {
  return list.length ? list.slice(-max).map((b) => `<span class="mini-badge" title="${esc(b.name)}">${b.icon}</span>`).join('') : '<span class="small muted">No badges yet</span>';
}
function teamBoardHTML(r) {
  return `<div class="card"><div class="row between"><h2 style="margin:0">🏅 Team board</h2><span class="small muted">this month</span></div>
    <div class="small muted" style="margin:.2rem 0 .4rem">Ranked by work done: <b>1 markup (M) = 1 hour (H)</b> · 🔥 = working days in a row on target (or with work done) · tap a name for details</div>
    <ul class="board">${r.board.map((b) => `<li data-bperson="${esc(b.username)}">${userDp(b, 40)}
      <div class="b-mid"><div class="row between"><b>${esc(b.name)}${b.leading ? ' 👑' : ''}</b><span class="b-num">${b.monthDone || !b.monthHours ? `<b>${num(b.monthDone)}</b> M` : ''}${b.monthDone && b.monthHours ? ' · ' : ''}${b.monthHours ? `<b>${fmtHM(b.monthHours)}</b> H` : ''}${b.monthShare ? ` <span class="small muted">${num(b.monthShare)}%</span>` : ''}</span></div>
        <div class="row between"><span class="small">${b.streak ? `<span class="hot">🔥 ${b.streak}</span>` : '<span class="muted">🔥 0</span>'}${b.ontime ? ` · 🕘 ${b.ontime}` : ''}${b.includesAdminWork ? ' · <span class="muted">incl. admin work</span>' : ''}</span><span class="b-badges">${badgesRow(b.badges, 6)}</span></div></div></li>`).join('')}</ul></div>`;
}
async function appendTeamBoard(v, where = 'beforeend') {
  try {
    const r = await achievements(true);
    if (!document.body.contains(v)) return;
    v.insertAdjacentHTML(where, teamBoardHTML(r));
    v.querySelectorAll('[data-bperson]').forEach((li) => li.onclick = () => personModal(li.dataset.bperson));
  } catch {}
}
function achievementsCardHTML(r) {
  const mine = new Map((r.me?.badges || []).map((b) => [b.id, b]));
  const when = (at) => (at.length === 7 ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(at + '-15T12:00:00Z')) : fmtDate(at, { day: 'numeric', month: 'short' }));
  return `<div class="card"><h2>🏅 My achievements</h2>
    ${r.me ? `<div class="ach-chips" style="margin-bottom:.6rem"><span class="ach-chip hot">🔥 ${r.me.streak} now · best ${r.me.bestStreak}</span>${r.me.bestOntime ? `<span class="ach-chip">🕘 best ${r.me.bestOntime} on time</span>` : ''}${r.me.bestDay ? `<span class="ach-chip">🏆 best day ${num(r.me.bestDay)}</span>` : ''}</div>` : ''}
    <div class="ach-grid">${r.catalog.map((b) => { const e = mine.get(b.id); return `<div class="ach ${e ? 'on' : 'off'}"><div class="ach-ico">${b.icon}</div><b>${esc(b.name)}</b><div class="small muted">${e ? `Earned ${esc(when(e.at))}` : esc(b.how)}</div></div>`; }).join('')}</div></div>`;
}
/** Start (or open) a private 1-to-1 chat. */
async function dmModal() {
  const people = (await peopleList(true)).filter((p) => p.username !== S.me.username);
  openModal(`<div class="row between"><h2 style="margin:0">New chat</h2><button class="ghost sm" id="dmX">Close</button></div>
    <input id="dmQ" placeholder="Search name…" style="margin:.5rem 0 .4rem">
    <ul class="list dm-list">
      <li><button class="cp-row" id="dmGroup"><span class="dp dp-i wa-ico" style="width:38px;height:38px">👥</span><span class="cp-mid"><b>New group</b><small>Chat with several people</small></span></button></li>
      <li class="dm-sub">Private chat – only you and this person</li>${people.map((p) => `<li><button class="cp-row" data-dm="${esc(p.username)}" data-n="${esc(p.name.toLowerCase())}">${userDp(p, 38)}<span class="cp-mid"><b>${esc(p.name)}</b><small>${esc(p.about || (p.role === 'staff' ? 'Staff' : p.role === 'admin' ? 'Admin' : 'Owner'))}</small></span></button></li>`).join('')}</ul>`, (m) => {
    m.querySelector('#dmX').onclick = closeModal;
    m.querySelector('#dmGroup').onclick = () => { closeModal(); groupModal(null); };
    m.querySelector('#dmQ').oninput = (e) => { const q = e.target.value.toLowerCase(); m.querySelectorAll('[data-dm]').forEach((b) => { b.parentElement.hidden = !b.dataset.n.includes(q); }); };
    m.querySelectorAll('[data-dm]').forEach((b) => b.onclick = () => withBtn(b, async () => {
      const r = await api('/api/chat/direct', { method: 'POST', body: { username: b.dataset.dm } });
      closeModal(); S.tab = 'chat'; S.chatGroup = r.id; S.staffUser = null; renderShell();
    }));
  });
}

async function groupModal(g) {
  const people = (await api('/api/chat/people')).filter((p) => p.username !== S.me.username);
  let photo = g?.photo || null;
  const roleTag = (r) => (r === 'owner' ? ' <span class="pill off">owner</span>' : r === 'admin' ? ' <span class="pill off">admin</span>' : '');
  openModal(`<h2>${g ? 'Group settings' : 'New group'}</h2>
    <form id="gf">
      <div class="row" style="gap:.8rem;flex-wrap:nowrap"><label class="dp-pick"><span id="dpPrev">${g ? groupDp(g, 64) : '<span class="dp dp-i" style="width:64px;height:64px">📷</span>'}</span><input type="file" accept="image/*" id="dpFile" hidden><span class="small">Group picture</span></label>
        <div style="flex:1"><label>Group name</label><input name="name" maxlength="50" value="${esc(g?.name || '')}" required></div></div>
      <label style="margin-top:.7rem">Members</label>
      ${isOwner() ? `<label class="inline-check"><input type="checkbox" id="incMe" ${!g || g.members.includes(S.me.username) ? 'checked' : ''}> Include me (untick for a staff-only group)</label>` : ''}
      <div class="pick-list">${people.map((p) => `<label class="pick"><input type="checkbox" value="${esc(p.username)}" data-mem ${g && g.members.includes(p.username) ? 'checked' : ''}><span><b>${esc(p.name)}</b>${roleTag(p.role)}</span><span></span><span></span></label>`).join('')}</div>
      <div class="error" id="gErr"></div>
      <div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1" id="gSave">${g ? 'Save' : 'Create group'}</button></div>
      ${g ? '<button type="button" class="ghost block" id="gDel" style="color:var(--bad);margin-top:.4rem">Delete group</button>' : ''}
    </form>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    m.querySelector('#dpFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; photo = await shrinkImage(f, 256, 0.82); m.querySelector('#dpPrev').innerHTML = `<img class="dp" src="${photo}" style="width:64px;height:64px">`; };
    const f = m.querySelector('#gf');
    f.onsubmit = (e) => { e.preventDefault(); withBtn(m.querySelector('#gSave'), async () => {
      const members = [...m.querySelectorAll('[data-mem]:checked')].map((c) => c.value);
      const incMe = m.querySelector('#incMe') ? m.querySelector('#incMe').checked : true;
      const name = formData(f).name;
      try {
        if (g) { await api('/api/chat/groups/' + g.id, { method: 'PUT', body: { name, photo, members: incMe ? [...members, S.me.username] : members } }); closeModal(); toast('Group saved'); renderView(); }
        else { const ng = await api('/api/chat/groups', { method: 'POST', body: { name, photo, members, includeMe: incMe } }); closeModal(); toast('Group created'); S.chatGroup = ng.id; renderView(); }
      } catch (err) { m.querySelector('#gErr').textContent = err.message; }
    }); };
    m.querySelector('#gDel')?.addEventListener('click', (e) => { if (confirm('Delete this group and all its messages for everyone?')) withBtn(e.target, async () => { await api('/api/chat/groups/' + g.id, { method: 'DELETE' }); closeModal(); toast('Group deleted'); S.chatGroup = null; renderView(); }); });
  });
}

const dayKey = (ts) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(new Date(ts));
function dayLabel(ts) {
  const k = dayKey(ts), today = dayKey(Date.now() + S.clockOffset), yest = dayKey(Date.now() + S.clockOffset - 86400000);
  if (k === today) return 'Today'; if (k === yest) return 'Yesterday';
  const diff = (now() - ts) / 86400000;
  return new Intl.DateTimeFormat('en-GB', diff < 6 ? { timeZone: tz(), weekday: 'long' } : { timeZone: tz(), day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ts));
}
/** chat list time: 3:20 PM today, "Yesterday", weekday, or date */
function listTime(ts) {
  const l = dayLabel(ts); if (l === 'Today') return waTime(ts);
  if (l === 'Yesterday' || !/\d/.test(l)) return l;
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(ts));
}
/** WhatsApp-style time: 5:00 pm */
const waTime = (ts) => new Intl.DateTimeFormat('en-US', { timeZone: tz(), hour: 'numeric', minute: '2-digit' }).format(new Date(ts)).replace(/\s?(AM|PM)$/, (m, x) => ' ' + x.toLowerCase());
const NAME_COLORS = ['#1f7aec', '#d93f87', '#028c7e', '#c1680f', '#7f66ff', '#00a0d1', '#e5476f', '#5b8a00', '#b35dc6', '#d06b00'];
const nameColor = (u) => { let h = 0; for (const c of String(u)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return NAME_COLORS[h % NAME_COLORS.length]; };
const QUICK_REACTS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '👏', '🔥'];
async function chatRoom(v) {
  const gid = S.chatGroup;
  const r = await api('/api/chat/groups');
  const g = r.groups.find((x) => x.id === gid);
  if (!g) { S.chatGroup = null; return chatList(v); }
  document.body.classList.add('in-chat');
  S.chatSeenLast = Math.max(S.chatSeenLast || 0, g.lastAt || 0);
  v.innerHTML = `
    <div class="chat-head wa-head" id="chatHead2">
      <button class="wa-back" id="back" aria-label="Back to chats"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M12 4l1.4 1.4L7.8 11H20v2H7.8l5.6 5.6L12 20l-8-8z"/></svg></button>
      <span ${g.direct ? `data-head-person="${esc(g.other)}" style="cursor:pointer"` : ''}>${groupDp(g, 40)}</span>
      <div style="flex:1;min-width:0;${g.direct ? 'cursor:pointer' : ''}" ${g.direct ? `data-head-person="${esc(g.other)}"` : ''}><b class="wa-title">${esc(g.name)}</b><div class="cl-last wa-sub" id="headSub">${g.direct ? '🔒 Private chat' : esc(g.memberNames.map((x) => x.name.split(' (')[0]).join(', '))}</div></div>
      ${g.direct ? `<button class="wa-hbtn" data-head-person="${esc(g.other)}" aria-label="Call"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z"/></svg></button>` : ''}
      ${g.canManage ? '<button class="wa-hbtn" id="gSet" aria-label="Group settings"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 7a2 2 0 1 0-.001-4.001A2 2 0 0 0 12 7zm0 2a2 2 0 1 0 .001 4.001A2 2 0 0 0 12 9zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 12 15z"/></svg></button>' : ''}
      <div class="g-radio" id="gRadio" data-radio-strip></div>
    </div>
    <div class="job-sum hidden" id="jobSum"></div>
    <div class="chat-msgs" id="msgs"></div>
    <form class="composer" id="comp">
      <div class="comp-pill">
        <div id="replyPrev"></div><div id="attPrev"></div>
        <div class="comp-line">
          <button type="button" class="emo-btn" id="emoBtn" aria-label="Emojis">😊</button>
          <div class="comp-mid"><textarea id="txt" rows="1" maxlength="2000" placeholder="Message"></textarea></div>
          <label class="att" title="Add picture" aria-label="Add picture"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M16.5 6.5v10.6c0 2.4-2 4.4-4.5 4.4s-4.5-2-4.5-4.4V5.6C7.5 4 8.8 2.6 10.5 2.6S13.5 4 13.5 5.6v10.3c0 .8-.7 1.5-1.5 1.5s-1.5-.7-1.5-1.5V6.5H9v9.4c0 1.7 1.3 3 3 3s3-1.3 3-3V5.6C15 3.1 13 1.1 10.5 1.1S6 3.1 6 5.6v11.5C6 20.4 8.7 23 12 23s6-2.6 6-5.9V6.5h-1.5z"/></svg><input type="file" accept="image/*" id="att" hidden></label>
        </div>
      </div>
      <div class="emo-panel hidden" id="emoPanel"></div>
      <div class="mention-pop hidden" id="menPop" role="listbox" aria-label="Mention someone"></div>
      <button type="button" class="mic wa-round" id="micBtn" aria-label="Record voice note"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M12 15c1.7 0 3-1.3 3-3V6c0-1.7-1.3-3-3-3S9 4.3 9 6v6c0 1.7 1.3 3 3 3zm5.3-3c0 3-2.5 5.1-5.3 5.1S6.7 15 6.7 12H5c0 3.4 2.7 6.2 6 6.7V22h2v-3.3c3.3-.5 6-3.3 6-6.7h-1.7z"/></svg></button>
      <button class="send wa-round" id="sendBtn" aria-label="Send"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg></button>
      <div class="rec-bar hidden" id="recBar"><span class="rec-dot"></span><b id="recTime">0:00</b><span class="small muted" style="flex:1">Recording… (max 2 min)</span>
        <button type="button" class="ghost sm" id="recCancel" aria-label="Cancel recording">✕</button><button type="button" class="send" id="recSend" aria-label="Send voice note">➤</button></div>
    </form>`;
  v.querySelector('#back').onclick = () => { S.chatGroup = null; renderView(); };
  const headEl = v.querySelector('#chatHead2');
  const setHeadH = () => document.body.style.setProperty('--chead', headEl.offsetHeight + 'px');
  setHeadH(); try { new ResizeObserver(setHeadH).observe(headEl); } catch {}
  chatNotifBanner(v);
  v.querySelector('#gSet')?.addEventListener('click', () => groupModal(g));
  v.querySelectorAll('[data-head-person]').forEach((el) => el.addEventListener('click', () => personModal(el.dataset.headPerson)));
  const box = v.querySelector('#msgs');
  paintRadioStrips();
  let msgs = await chatDB.msgs(gid);
  const seen = new Set(msgs.map((x) => x.id));
  let reads = [];
  const updateTicks = () => box.querySelectorAll('[data-tick]').forEach((el) => { const m0 = msgs.find((x) => x.id === el.dataset.tick); if (m0) el.innerHTML = tickFor(m0, reads).html; });
  const memberList = g.memberNames.filter((x) => x.username !== S.me.username).map((x) => ({ username: x.username, name: x.name.split(' (')[0] }));
  const allNames = g.memberNames.map((x) => x.name.split(' (')[0]).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const mentionRe = new RegExp(`@(everyone|${allNames.join('|')})(?![\\w])`, 'g');
  const withMentions = (t) => esc(t).replace(mentionRe, '<b class="mention">@$1</b>').replace(/\n/g, '<br>');
  // AGM Group: job-tracker messages from earlier days are hidden (today's only), with a summary on top
  const isAgm = !g.direct && (/^\s*agm\b/i.test(g.name || '') || !!g.jobsPrivate);
  let showOldJobs = false;
  // work day = 12 pm to 12 pm, so a night shift is one day
  const workDay = (ts) => dayKey(ts - 12 * 3600000);
  const todayK = () => workDay(Date.now() + (S.clockOffset || 0));
  const visible = () => (isAgm && !showOldJobs ? msgs.filter((x) => x.author !== 'jobbot' || workDay(x.at) === todayK()) : msgs);
  let shown = msgs;
  const jobSum = v.querySelector('#jobSum');
  let jobOpen = false;
  const loadJobs = async () => {
    if (!isAgm) return;
    try {
      const r = await api(`/api/chat/groups/${gid}/jobs`);
      const hidden = msgs.filter((x) => x.author === 'jobbot' && workDay(x.at) !== todayK()).length;
      jobSum.classList.remove('hidden');
      jobSum.innerHTML = `<button type="button" class="js-head" data-jobs="toggle" title="Tap for the list (duplicates are not counted)"><span>📋 <b>Team markups today: ${r.total}</b></span><span class="small muted">${jobOpen ? '▲' : '▼'}</span></button>
        ${isOwner() && r.people.length ? `<button type="button" class="sm" data-jobs="post" style="margin:.2rem 0 .3rem">📣 Post today’s total${g.jobsPrivate ? ' to AGM Group' : ''}</button>` : ''}
        ${jobOpen ? `<div class="js-body">${r.people.map((p) => `<div class="small"><b>${esc(p.name)} – ${p.count}</b><ol>${p.jobs.map((j) => `<li>${esc(j.job)} <span class="muted">${esc(waTime(j.at))}</span></li>`).join('')}</ol></div>`).join('') || '<div class="small muted">No markups yet today.</div>'}${r.others?.length ? `<div class="small muted">Not our team (not counted): ${r.others.map((o) => `${esc(o.name)} ${o.count}`).join(', ')}</div>` : ''}</div>` : ''}
        ${hidden ? `<button type="button" class="ghost sm" data-jobs="old" style="padding:0 .2rem">${showOldJobs ? 'Hide older job messages' : `Show older job messages (${hidden})`}</button>` : ''}`;
    } catch {}
  };
  jobSum.addEventListener('click', (e) => {
    const b = e.target.closest('[data-jobs]'); if (!b) return;
    if (b.dataset.jobs === 'post') return jobsPostModal();
    if (b.dataset.jobs === 'toggle') jobOpen = !jobOpen; else { showOldJobs = !showOldJobs; box.dataset.painted = ''; paint(); }
    loadJobs();
  });
  // approve = post the total straight to the AGM Group (no extra step)
  const jobsPostModal = async () => {
    const b = jobSum.querySelector('[data-jobs="post"]');
    await withBtn(b, async () => { const x = await api('/api/owner/jobs-post', { method: 'POST', body: { groupId: gid } }); toast(`Posted in ${x.group}: ${x.text}`); });
  };
  const bubble = (x, i) => {
    const prev = shown[i - 1];
    const newDay = !prev || dayKey(prev.at) !== dayKey(x.at);
    const first = newDay || !prev || prev.author !== x.author || (prev.mine !== x.mine);
    const tw = 3.3 + (x.mine ? 1.3 : 0) + (x.editedAt ? 2.9 : 0);
    return `${newDay ? `<div class="day-sep"><span>${dayLabel(x.at)}</span></div>` : ''}<div class="msg ${x.mine ? 'me' : ''} ${first ? 'first' : ''} ${x.text ? '' : 'no-txt'} ${Object.keys(x.reactions || {}).length ? 'has-reacts' : ''} ${!x.mine && (x.mentions || []).includes(S.me.username) ? 'mentioned' : ''}" data-id="${x.id}" style="--tw:${tw}rem">
      ${x.mine || g.direct || !first ? '' : `<div class="who" ${x.author === 'jobbot' ? '' : `data-person="${esc(x.author)}"`} style="color:${nameColor(x.author)}">${esc((x.authorName || '').split(' (')[0])}</div>`}
      ${x.reply ? `<div class="quote" data-jump="${esc(x.reply.id)}"><b>${x.reply.author === S.me.username ? 'You' : esc((x.reply.authorName || x.reply.author).split(' (')[0])}</b><span>${x.reply.kind === 'voice' ? '🎤 Voice note' : x.reply.kind === 'photo' && !x.reply.text ? '📷 Photo' : (x.reply.kind === 'photo' ? '📷 ' : '') + esc(x.reply.text)}</span></div>` : ''}
      ${x.localSrc ? `<img class="msg-img" src="${x.localSrc}" alt="Picture">` : x.hasImage ? `<img class="msg-img" data-img="${x.id}" alt="Picture">` : ''}
      ${x.hasAudio ? `<div class="voice"><span>🎤</span><audio controls preload="none" data-aud="${x.id}"></audio></div>` : ''}
      ${x.text ? `<div class="txt">${withMentions(x.text)}</div>` : ''}
      ${reactsHTML(x)}
      <div class="t">${!x.pending && !x.failed ? '<button type="button" class="rbtn" data-reply aria-label="Reply">↩️</button>' : ''}${x.editedAt ? '<span class="edited">Edited </span>' : ''}${waTime(x.at)}${x.failed ? ' <span class="tick fail">⚠️ not sent · tap to retry</span>' : x.pending ? ' <span class="tick pend" title="Sending">🕓</span>' : x.mine ? ` <span data-tick="${x.id}">${tickFor(x, reads).html}</span>` : ''}</div></div>`;
  };
  const headDefault = g.direct ? '🔒 Private chat' : g.memberNames.map((x) => x.name.split(' (')[0]).join(', ');
  const paintHeadSub = () => {
    const el = v.querySelector('#headSub'); if (!el) return;
    const typers = reads.filter((r) => r.typing && r.username !== S.me.username);
    if (typers.length) { el.innerHTML = `<span class="typing">${g.direct ? 'typing' : esc(typers.map((r) => r.name.split(' (')[0]).join(', ')) + (typers.length > 1 ? ' are' : ' is') + ' typing'}<span class="dots"><i></i><i></i><i></i></span></span>`; return; }
    if (g.direct) { const o = reads.find((r) => r.username === g.other); v.querySelector('.chat-head .on-dot')?.classList.toggle('hidden', !o?.online); el.innerHTML = o ? (o.online ? '<span class="online-dot"></span>online' : esc(lastSeenText(o) || '🔒 Private chat')) : '🔒 Private chat'; return; }
    const on = reads.filter((r) => r.online && r.username !== S.me.username).length;
    el.textContent = headDefault + (on ? ` · ${on} online` : '');
  };
  const nameOf = (u) => (u === S.me.username ? 'You' : (g.memberNames.find((x) => x.username === u)?.name || u).split(' (')[0]);
  function reactsHTML(x) {
    const r = x.reactions || {}; const keys = Object.keys(r).filter((k) => r[k]?.length);
    if (!keys.length) return '';
    return `<div class="reacts">${keys.map((k) => `<button type="button" class="chip ${r[k].includes(S.me.username) ? 'mine' : ''}" data-chip="${esc(k)}" title="${esc(r[k].map(nameOf).join(', '))}">${esc(k)}${r[k].length > 1 ? ` <b>${r[k].length}</b>` : ''}</button>`).join('')}</div>`;
  }
  const doReact = (m0, emoji) => {
    const r = { ...(m0.reactions || {}) }; const had = Object.keys(r).find((k) => r[k].includes(S.me.username));
    for (const k of Object.keys(r)) { r[k] = r[k].filter((u) => u !== S.me.username); if (!r[k].length) delete r[k]; }
    if (had !== emoji) r[emoji] = [...(r[emoji] || []), S.me.username];
    const old = m0.reactions; m0.reactions = r; paint();
    try { navigator.vibrate?.(20); } catch {}
    api(`/api/chat/groups/${gid}/messages/${m0.id}/react`, { method: 'POST', body: { emoji } })
      .then((res) => { m0.reactions = res.reactions; m0.changedAt = res.changedAt; chatDB.putMsgs([m0]); paint(); })
      .catch((err) => { m0.reactions = old; paint(); toast(err.message, true); });
  };
  const reactRow = (m0) => `<div class="react-row">${QUICK_REACTS.map((e) => `<button type="button" data-react="${e}" class="${(m0.reactions?.[e] || []).includes(S.me.username) ? 'mine' : ''}">${e}</button>`).join('')}</div>`;
  const bindReactRow = (m, m0) => m.querySelectorAll('[data-react]').forEach((b) => b.onclick = () => { closeModal(); doReact(m0, b.dataset.react); });
  const paint = () => {
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80 || !box.dataset.painted;
    shown = visible();
    box.innerHTML = shown.length ? shown.map(bubble).join('') : `<div class="wa-empty">🔒 ${g.direct ? 'Messages here are only between you two.' : 'Say hello to the group 👋'}</div>`;
    box.dataset.painted = '1';
    box.querySelectorAll('[data-img]').forEach(loadChatImg);
    box.querySelectorAll('[data-aud]').forEach(loadChatAudio);
    box.querySelectorAll('.msg').forEach((el) => el.addEventListener('click', (ev) => {
      if (ev.target.closest('audio, img')) return;
      if (el.dataset.swiped) { delete el.dataset.swiped; return; }
      const pp = ev.target.closest('[data-person]'); if (pp) return personModal(pp.dataset.person);
      const chip = ev.target.closest('[data-chip]'); if (chip) { const c0 = msgs.find((x) => x.id === el.dataset.id); if (c0 && !c0.pending) doReact(c0, chip.dataset.chip); return; }
      if (ev.target.closest('[data-reply]')) { const r0 = msgs.find((x) => x.id === el.dataset.id); if (r0) setReply(r0); return; }
      const q = ev.target.closest('[data-jump]');
      if (q) { const o = box.querySelector(`.msg[data-id="${CSS.escape(q.dataset.jump)}"]`); if (o) { o.scrollIntoView({ behavior: 'smooth', block: 'center' }); o.classList.remove('flash'); void o.offsetWidth; o.classList.add('flash'); } else toast('That message is too old to show here'); return; }
      const m0 = msgs.find((x) => x.id === el.dataset.id); if (!m0 || m0.pending) return;
      if (m0.failed) return sendNow(m0);
      if (!m0.mine) {
        return openModal(`${reactRow(m0)}<div class="msg" style="max-width:100%;margin-bottom:.7rem"><div class="who">${esc(m0.authorName)}</div>${m0.text ? `<div class="txt">${esc(m0.text)}</div>` : m0.hasAudio ? '🎤 Voice note' : '📷 Photo'}<div class="t">${chatTime(m0.at)}</div></div>
          <div class="grid"><button id="mxReply">↩️ Reply</button>${m0.text ? '<button class="secondary" id="mxCopy">📋 Copy text</button>' : ''}</div>
          <button class="ghost block" id="cx" style="margin-top:.5rem">Close</button>`, (m) => {
          m.querySelector('#cx').onclick = closeModal;
          m.querySelector('#mxReply').onclick = () => { closeModal(); setReply(m0); }; bindReactRow(m, m0);
          m.querySelector('#mxCopy')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(m0.text); toast('Copied'); } catch { toast('Could not copy', true); } closeModal(); });
        });
      }
      const t = tickFor(m0, reads);
      const row = (r, what) => `<li class="row between"><span>${esc(r.name.split(' (')[0])}</span><span class="small muted">${what}</span></li>`;
      openModal(`${reactRow(m0)}<div class="msg me" style="max-width:100%;margin-bottom:.7rem">${m0.text ? `<div class="txt">${esc(m0.text)}</div>` : m0.hasAudio ? '🎤 Voice note' : '📷 Photo'}<div class="t">sent ${chatTime(m0.at)}</div></div>
        <div class="grid" style="margin-bottom:.9rem">${m0.hasAudio ? '' : '<button id="mxEdit">✏️ Edit</button>'}<button class="${m0.hasAudio ? '' : 'secondary'}" id="mxReply">↩️ Reply</button></div>
        <h3><span class="tick all">✓✓</span> Seen (${t.seen.length})</h3>${t.seen.length ? `<ul class="list">${t.seen.map((r) => row(r, `seen ${chatTime(r.seenAt)}${r.deliveredAt && r.deliveredAt < r.seenAt ? ` · got it ${chatTime(r.deliveredAt)}` : ''}`)).join('')}</ul>` : '<p class="small muted">Nobody yet.</p>'}
        ${t.delivered.length ? `<h3 style="margin-top:.8rem"><span class="tick">✓✓</span> Delivered, not opened (${t.delivered.length})</h3><ul class="list">${t.delivered.map((r) => row(r, `delivered ${chatTime(r.deliveredAt)}`)).join('')}</ul>` : ''}
        ${t.waiting.length ? `<h3 style="margin-top:.8rem"><span class="tick">✓</span> Not delivered yet (${t.waiting.length})</h3><ul class="list">${t.waiting.map((r) => row(r, r.online ? 'online' : lastSeenText(r) || 'phone not reached')).join('')}</ul>` : ''}
        <button class="ghost block" id="cx" style="margin-top:.7rem">Close</button>`, (m) => {
          m.querySelector('#cx').onclick = closeModal; m.querySelector('#mxReply').onclick = () => { closeModal(); setReply(m0); };
          m.querySelector('#mxEdit')?.addEventListener('click', () => { closeModal(); setEdit(m0); }); bindReactRow(m, m0);
        });
    }));
    if (atBottom) requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; window.scrollTo(0, document.body.scrollHeight); });
  };
  paint();
  // ---- reply to a message: swipe it right (or tap it → Reply)
  let replyTo = null;
  const replyPrev = v.querySelector('#replyPrev');
  const setReply = (m0) => {
    replyTo = m0;
    if (!m0) { replyPrev.innerHTML = ''; return; }
    const who = m0.mine ? 'You' : m0.authorName.split(' (')[0];
    replyPrev.innerHTML = `<div class="reply-prev"><div class="quote"><b>↩️ Replying to ${esc(who)}</b><span>${m0.text ? esc(m0.text.slice(0, 140)) : m0.hasAudio ? '🎤 Voice note' : '📷 Photo'}</span></div><button type="button" class="ghost sm" id="replyX" aria-label="Cancel reply">✕</button></div>`;
    replyPrev.querySelector('#replyX').onclick = () => setReply(null);
    v.querySelector('#txt').focus();
  };
  let editing = null;
  const setEdit = (m0) => {
    editing = m0; replyTo = null;
    const t0 = v.querySelector('#txt');
    if (!m0) { replyPrev.innerHTML = ''; t0.value = ''; t0.style.height = 'auto'; S.syncSend?.(); return; }
    replyPrev.innerHTML = `<div class="reply-prev"><div class="quote"><b>✏️ Editing message</b><span>${esc((m0.text || '📷 Photo').slice(0, 140))}</span></div><button type="button" class="ghost sm" id="replyX" aria-label="Cancel edit">✕</button></div>`;
    replyPrev.querySelector('#replyX').onclick = () => setEdit(null);
    t0.value = m0.text || ''; t0.focus(); t0.style.height = 'auto'; t0.style.height = Math.min(120, t0.scrollHeight) + 'px'; S.syncSend?.();
  };
  let sw = null;
  box.addEventListener('touchstart', (e) => { const el = e.target.closest('.msg'); if (!el || e.touches.length > 1 || e.target.closest('audio')) return; sw = { el, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, lock: null }; }, { passive: true });
  box.addEventListener('touchmove', (e) => {
    if (!sw) return;
    const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
    if (sw.lock === null && Math.hypot(dx, dy) > 10) sw.lock = Math.abs(dx) > Math.abs(dy) * 1.3 && dx > 0 ? 'x' : 'y';
    if (sw.lock !== 'x') return;
    sw.dx = Math.max(0, Math.min(80, dx));
    sw.el.style.transform = `translateX(${sw.dx}px)`; sw.el.classList.toggle('swipe-ready', sw.dx > 55);
  }, { passive: true });
  const swEnd = () => {
    if (!sw) return; const { el, dx, lock } = sw; sw = null;
    el.style.transform = ''; el.classList.remove('swipe-ready');
    if (lock === 'x') { el.dataset.swiped = '1'; setTimeout(() => delete el.dataset.swiped, 400); }
    if (lock === 'x' && dx > 55) { const m0 = msgs.find((x) => x.id === el.dataset.id); if (m0 && !m0.pending && !m0.failed) { setReply(m0); try { navigator.vibrate?.(30); } catch {} } }
  };
  box.addEventListener('touchend', swEnd); box.addEventListener('touchcancel', swEnd);
  const fetchNew = async (full = false) => {
    try {
      const confirmed = msgs.filter((x) => !x.pending && !x.failed);
      const after = full || !confirmed.length ? 0 : Math.max(...confirmed.map((x) => Math.max(x.at, x.editedAt || 0, x.changedAt || 0)));
      const res = await api(`/api/chat/groups/${gid}/messages${after ? '?after=' + after : ''}`);
      reads = res.reads || reads; updateTicks(); sharedRadioSync(res.radio); paintHeadSub();
      const fresh = res.messages.filter((x) => !seen.has(x.id));
      // edits to messages we already have
      let editedSome = false;
      if (!full) for (const x of res.messages) {
        if (!seen.has(x.id)) continue;
        const i = msgs.findIndex((y) => y.id === x.id);
        if (i >= 0 && ((x.editedAt || 0) !== (msgs[i].editedAt || 0) || (x.changedAt || 0) !== (msgs[i].changedAt || 0))) {
          msgs[i] = { ...msgs[i], text: x.text, editedAt: x.editedAt, reactions: x.reactions, changedAt: x.changedAt }; chatDB.putMsgs([msgs[i]]); editedSome = true;
        }
      }
      if (editedSome && !fresh.length) paint();
      if (full && res.messages.length) { const ids = new Set(res.messages.map((x) => x.id)); msgs = msgs.filter((x) => !ids.has(x.id)); }
      if (fresh.length || full) {
        (full ? res.messages : fresh).forEach((x) => seen.add(x.id));
        const local = msgs.filter((x) => x.pending || x.failed); // keep messages still being sent at the bottom
        const base = msgs.filter((x) => !x.pending && !x.failed);
        msgs = [...(full ? [...base, ...res.messages].sort((a, b) => a.at - b.at) : [...base, ...fresh]), ...local];
        chatDB.putMsgs(full ? res.messages : fresh);
        if (isAgm && (full ? res.messages : fresh).some((x) => x.author === 'jobbot')) loadJobs();
        paint();
        api(`/api/chat/groups/${gid}/read`, { method: 'POST', body: {} }).catch(() => {});
      }
    } catch {}
  };
  await fetchNew(!msgs.length);
  loadJobs();
  api(`/api/chat/groups/${gid}/read`, { method: 'POST', body: {} }).then(() => { const b = document.getElementById('chatBadge'); if (b) b.classList.add('hidden'); }).catch(() => {});
  S.chatPoll = setInterval(() => { if (!document.hidden) fetchNew(); }, 3000);
  // composer
  let pending = null;
  const txt = v.querySelector('#txt');
  const compEl = v.querySelector('#comp');
  const syncSend = () => compEl.classList.toggle('has-text', !!(txt.value.trim() || pending || editing));
  S.syncSend = syncSend; syncSend();
  let typingSent = 0;
  txt.addEventListener('input', () => {
    syncSend();
    txt.style.height = 'auto'; txt.style.height = Math.min(120, txt.scrollHeight) + 'px';
    if (txt.value.trim() && Date.now() - typingSent > 3500) { typingSent = Date.now(); api(`/api/chat/groups/${gid}/typing`, { method: 'POST', body: {} }).catch(() => {}); }
  });
  v.querySelector('#att').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    pending = await shrinkImage(f);
    v.querySelector('#attPrev').innerHTML = `<div class="att-prev"><img src="${pending}" alt=""><button type="button" class="ghost sm" id="attX">✕</button></div>`;
    v.querySelector('#attX').onclick = () => { pending = null; v.querySelector('#attPrev').innerHTML = ''; v.querySelector('#att').value = ''; syncSend(); };
    syncSend();
  };
  // ---- @mentions: type @ to pick a member (or everyone)
  const menPop = v.querySelector('#menPop');
  const picked = new Map(); // shown name -> username ('all' for everyone)
  const mentionQuery = () => { const upto = txt.value.slice(0, txt.selectionStart ?? txt.value.length); const mq = /(^|\s)@([^\s@]*)$/.exec(upto); return mq ? mq[2] : null; };
  const showMentions = () => {
    const q = mentionQuery();
    if (q === null) { menPop.classList.add('hidden'); return; }
    const opts = [{ username: 'all', name: 'everyone', sub: 'whole group' }, ...memberList].filter((x) => x.name.toLowerCase().startsWith(q.toLowerCase()));
    if (!opts.length) { menPop.classList.add('hidden'); return; }
    menPop.innerHTML = opts.map((x) => `<button type="button" data-men="${esc(x.username)}" data-name="${esc(x.name)}"><span class="dp dp-i" style="width:30px;height:30px;font-size:.75rem">${x.username === 'all' ? '👥' : esc(initials(x.name))}</span><b>${esc(x.name)}</b>${x.sub ? `<span class="small muted">${x.sub}</span>` : ''}</button>`).join('');
    menPop.classList.remove('hidden');
    menPop.querySelectorAll('[data-men]').forEach((b) => b.onclick = () => {
      const pos = txt.selectionStart ?? txt.value.length; const upto = txt.value.slice(0, pos);
      const start = upto.lastIndexOf('@');
      const ins = '@' + b.dataset.name + ' ';
      txt.value = txt.value.slice(0, start) + ins + txt.value.slice(pos);
      const np = start + ins.length; txt.focus(); txt.setSelectionRange(np, np);
      picked.set(b.dataset.name, b.dataset.men);
      menPop.classList.add('hidden'); txt.dispatchEvent(new Event('input'));
    });
  };
  txt.addEventListener('input', showMentions);
  txt.addEventListener('click', showMentions);
  txt.addEventListener('blur', () => setTimeout(() => menPop.classList.add('hidden'), 200));
  const mentionsIn = (text) => [...picked.entries()].filter(([name]) => new RegExp(`@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(text)).map(([, un]) => un);

  // ---- emoji panel
  const emoPanel = v.querySelector('#emoPanel');
  let emoTab = recentEmojis().length ? 'recent' : '😀';
  const drawEmo = () => {
    const tabs = [...(recentEmojis().length ? [['recent', '🕘']] : []), ...Object.keys(EMOJI_SETS).map((k) => [k, k])];
    const list = emoTab === 'recent' ? recentEmojis() : EMOJI_SETS[emoTab];
    emoPanel.innerHTML = `<div class="emo-tabs">${tabs.map(([k, l]) => `<button type="button" class="${k === emoTab ? 'on' : ''}" data-et="${esc(k)}">${l}</button>`).join('')}</div>
      <div class="emo-grid">${list.map((e) => `<button type="button" data-emo="${e}">${e}</button>`).join('')}</div>`;
    emoPanel.querySelectorAll('[data-et]').forEach((b) => b.onclick = () => { emoTab = b.dataset.et; drawEmo(); });
    emoPanel.querySelectorAll('[data-emo]').forEach((b) => b.onclick = () => {
      const e = b.dataset.emo; const st = txt.selectionStart ?? txt.value.length, en = txt.selectionEnd ?? txt.value.length;
      txt.value = txt.value.slice(0, st) + e + txt.value.slice(en); const pos = st + e.length; txt.setSelectionRange(pos, pos);
      rememberEmoji(e); txt.dispatchEvent(new Event('input'));
    });
  };
  v.querySelector('#emoBtn').onclick = () => { const open = emoPanel.classList.toggle('hidden') === false; if (open) drawEmo(); };
  txt.addEventListener('focus', () => emoPanel.classList.add('hidden'));
  // ---- voice notes (MediaRecorder; webm/opus on Android/Chrome, mp4 on iPhone)
  const recBar = v.querySelector('#recBar');
  let rec = null, chunks = [], recTimer = null, recStart = 0, sendAfterStop = false;
  const pickType = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  const stopTracks = () => { try { rec && rec.stream.getTracks().forEach((t) => t.stop()); } catch {} };
  const endRec = () => { clearInterval(recTimer); recBar?.classList.add('hidden'); v.querySelector('#comp')?.classList.remove('recording'); };
  v.querySelector('#micBtn').onclick = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('Voice notes are not supported in this browser', true);
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return toast('Microphone not allowed — allow it in the browser settings for this site', true); }
    const type = pickType();
    rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined);
    chunks = []; sendAfterStop = false;
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      stopTracks(); endRec();
      if (!sendAfterStop || !chunks.length) return;
      const blob = new Blob(chunks, { type: (rec.mimeType || type || 'audio/webm').split(';')[0] });
      if (blob.size > 2.4e6) return toast('Voice note is too long', true);
      const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
      try {
        const m2 = await api(`/api/chat/groups/${gid}/messages`, { method: 'POST', body: { audio: dataUrl, replyTo: replyTo?.id || null } }); setReply(null);
        chatDB.putImg(m2.id, blob);
        if (!seen.has(m2.id)) { seen.add(m2.id); msgs.push(m2); chatDB.putMsgs([m2]); box.dataset.painted = ''; paint(); }
      } catch (e2) { toast(e2.message, true); }
    };
    rec.start(1000); recStart = Date.now();
    recBar.classList.remove('hidden'); v.querySelector('#comp').classList.add('recording');
    const tick = () => { const sec = Math.floor((Date.now() - recStart) / 1000); v.querySelector('#recTime').textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; if (sec >= 120) { sendAfterStop = true; rec.state !== 'inactive' && rec.stop(); } };
    tick(); recTimer = setInterval(tick, 250);
  };
  S.stopRec = () => { sendAfterStop = false; try { if (rec && rec.state !== 'inactive') rec.stop(); } catch {} stopTracks(); };
  v.querySelector('#recSend').onclick = () => { sendAfterStop = true; if (rec && rec.state !== 'inactive') rec.stop(); };
  v.querySelector('#recCancel').onclick = () => { sendAfterStop = false; if (rec && rec.state !== 'inactive') rec.stop(); else { stopTracks(); endRec(); } };
  txt.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 760px)').matches) { e.preventDefault(); v.querySelector('#comp').requestSubmit(); } });
  // Send: show the message straight away (🕓), then swap in the server's copy (✓) – feels instant even on a slow line
  const sendNow = async (tmp) => {
    tmp.failed = false; tmp.pending = true; box.dataset.painted = ''; paint();
    try {
      const m2 = await api(`/api/chat/groups/${gid}/messages`, { method: 'POST', body: { text: tmp.text, image: tmp.localSrc || null, mentions: tmp.mentions, replyTo: tmp.reply?.id || null } });
      if (tmp.localSrc) { const bl = await (await fetch(tmp.localSrc)).blob(); chatDB.putImg(m2.id, bl); }
      const i = msgs.indexOf(tmp);
      if (seen.has(m2.id)) msgs.splice(i, 1); else { seen.add(m2.id); msgs[i] = m2; chatDB.putMsgs([m2]); }
    } catch (err) { tmp.pending = false; tmp.failed = true; toast(err.message, true); }
    paint();
  };
  v.querySelector('#comp').onsubmit = (e) => {
    e.preventDefault();
    const text = txt.value.trim();
    if (editing) {
      const m0 = editing;
      if (!text && !m0.hasImage) return;
      if (text === (m0.text || '')) return setEdit(null);
      const old = m0.text; m0.text = text; m0.editedAt = Date.now(); setEdit(null); box.dataset.painted = ''; paint();
      api(`/api/chat/groups/${gid}/messages/${m0.id}`, { method: 'PUT', body: { text } })
        .then((r2) => { m0.editedAt = r2.editedAt; chatDB.putMsgs([m0]); })
        .catch((err) => { m0.text = old; m0.editedAt = null; paint(); toast(err.message, true); });
      return;
    }
    if (!text && !pending) return;
    emoPanel.classList.add('hidden'); menPop.classList.add('hidden');
    const tmp = { id: 'tmp-' + Math.random().toString(36).slice(2), mine: true, pending: true, text, localSrc: pending, hasImage: !!pending, mentions: mentionsIn(text), at: Date.now() + S.clockOffset, authorName: S.me.name,
      reply: replyTo ? { id: replyTo.id, author: replyTo.author || (replyTo.mine ? S.me.username : ''), authorName: replyTo.authorName, text: (replyTo.text || '').slice(0, 140), kind: replyTo.hasAudio ? 'voice' : replyTo.hasImage ? 'photo' : 'text' } : null };
    setReply(null);
    picked.clear();
    txt.value = ''; txt.style.height = 'auto'; pending = null; v.querySelector('#attPrev').innerHTML = ''; v.querySelector('#att').value = '';
    msgs.push(tmp); txt.focus(); syncSend();
    sendNow(tmp);
  };
}

async function adminSettings(v) {
  const [s, pi, mine] = await Promise.all([api('/api/admin/settings'), api('/api/admin/push/info', { method: 'POST' }), notifCard()]);
  const ranAgo = pi.lastCronRun ? Math.floor((Date.now() + S.clockOffset - pi.lastCronRun) / 60000) : null;
  v.innerHTML = `
    ${profileCard()}
    <div id="ownerSettings"></div>
    ${isOwner() ? '' : mine}
    ${textSizeCard()}
    ${chatHeadCard()}
    <details class="card fold" ${ranAgo === null || ranAgo >= 15 ? '' : ''}><summary><h2 style="display:inline">📲 Phone notifications – setup</h2> <span class="small muted">${ranAgo !== null && ranAgo < 15 ? '✅ timer running' : '⚠ timer not set up'}</span></summary>
      <p class="small" style="margin-top:0">Everyone is asked to allow notifications when they open the portal. Devices turned on:</p>
      <ul class="list">${pi.people.map((p) => `<li class="row between" style="padding:.45rem 0"><span><b>${esc(p.name)}</b>${p.role !== 'user' ? ` <span class="pill off">${esc(p.role)}</span>` : ''}</span>
        <span class="row" style="gap:.4rem">${p.devices ? `<span class="pill present">${p.devices} device${p.devices > 1 ? 's' : ''}</span><button class="ghost sm" data-test="${esc(p.username)}">Test</button>` : '<span class="pill absent">not on</span>'}</span></li>`).join('')}</ul>
      <h3 style="margin-top:1rem">Timer (needed for shift reminders)</h3>
      <div class="notice ${ranAgo !== null && ranAgo < 15 ? 'ok' : 'warn'}">${ranAgo === null ? 'The timer has <b>never run</b> yet — set it up below.' : ranAgo < 15 ? `✅ Timer last ran ${ranAgo} min ago.` : `⚠ Timer last ran ${ranAgo} min ago — check it is still on.`}</div>
      ${pi.dbTimer ? `<div class="notice ${pi.dbTimer.ok ? 'ok' : 'warn'} small">${pi.dbTimer.ok ? '✅ Built-in timer is set up in the database (Supabase) – it opens the app every 5 minutes by itself. No outside cron service needed.' : `⚠ Built-in timer could not be set up: ${esc(pi.dbTimer.error || '')}. Use an outside timer below instead.`}</div>` : ''}
      <p class="small">Leave requests, approvals and count updates are sent instantly. Shift reminders need a timer to open this link every 5 minutes (only needed if the built-in timer above is not working):</p>
      <div class="row" style="gap:.4rem;flex-wrap:nowrap"><input id="cronUrl" readonly value="${esc(pi.cronUrl)}" style="font-size:.8rem"><button class="secondary sm" id="copyCron">Copy</button></div>
      <ol class="small" style="padding-left:1.2rem">
        <li>Open <b>cron-job.org</b> and create a free account.</li>
        <li><b>Create cronjob</b> → paste the link above in <b>URL</b>.</li>
        <li>Schedule: <b>every 5 minutes</b> → <b>Create</b>.</li>
      </ol>
      <p class="small muted">Keep this link private: it contains a secret key.</p>
    </details>
    <div class="card"><h2>Attendance rules</h2>
      <form id="setForm"><div class="fields">
        <div class="full"><label>Company name</label><input name="companyName" value="${esc(s.companyName)}"></div>
        <div><label>Time zone</label><input value="Pakistan (Asia/Karachi)" disabled></div>
        <div><label>Counting starts from</label><input type="date" name="startDate" value="${esc(s.startDate)}"></div>
        <div><label>Paid leaves / month</label><input type="number" min="0" name="paidLeavesPerMonth" value="${s.paidLeavesPerMonth}" inputmode="numeric"></div>
        <div><label>Lates allowed before the 1-hour cut</label><input type="number" min="0" name="lateLimit" value="${s.lateLimit}" inputmode="numeric"></div>
        <div class="full"><label>Office location (punch in only works near it)</label>
          <div class="row" style="gap:.4rem"><input name="offLat" inputmode="decimal" placeholder="Latitude" value="${s.office?.lat ?? ''}"><input name="offLng" inputmode="decimal" placeholder="Longitude" value="${s.office?.lng ?? ''}"></div>
          <div class="row" style="gap:.4rem;margin-top:.3rem"><input name="offM" type="number" min="10" inputmode="numeric" value="${s.office?.radiusM ?? Math.round((s.office?.radiusFt ?? 500) * 0.3048)}" style="width:7rem"><span class="small">meters around it</span><button type="button" class="ghost sm" id="offHere">📍 Use where I am</button></div>
          <label class="inline-check small" style="margin-top:.3rem"><input type="checkbox" name="offOff" ${s.office?.off ? 'checked' : ''}> Turn off the location check for everyone</label></div>
        <div class="full"><label>Grace minutes after shift start</label><input type="number" min="0" name="graceMinutes" value="${s.graceMinutes}" inputmode="numeric"></div>
        <div><label>Admin alert if not punched in after (min)</label><input type="number" min="1" max="600" name="alertAfterMinutes" value="${s.alertAfterMinutes ?? 30}" inputmode="numeric"></div>
        <div><label>Tell admin before each shift starts (min, 0 = off)</label><input type="number" min="0" max="120" name="adminPreShiftMinutes" value="${s.adminPreShiftMinutes ?? 10}" inputmode="numeric"></div>
        <div><label>Remind admin to update daily work every (min, 0 = off)</label><input type="number" min="0" max="600" name="workReminderMinutes" value="${s.workReminderMinutes ?? 60}" inputmode="numeric"></div>
        <div><label>Hourly reminder to staff</label><select name="hourlyReminder"><option value="1" ${s.hourlyReminder !== false ? 'selected' : ''}>On</option><option value="0" ${s.hourlyReminder === false ? 'selected' : ''}>Off</option></select></div>
        <div class="full"><label>Off days for newly added staff</label><div class="checks">${WD.map((w, i) => `<label><input type="checkbox" name="wo" value="${i}" ${s.weeklyOff.includes(i) ? 'checked' : ''}>${w}</label>`).join('')}</div></div>
      </div>
      <button class="block" style="margin-top:.8rem">Save rules</button></form>
    </div>
    <div class="card"><h2>Holidays</h2>
      <ul class="list" id="hl">${s.holidays.length ? s.holidays.map((h, i) => `<li class="row between"><span><b>${esc(fmtDate(h.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}</b> · ${esc(h.name)}</span><button class="ghost sm" data-rm="${i}">Remove</button></li>`).join('') : '<li class="muted">No holidays added.</li>'}</ul>
      <form id="holForm" class="fields" style="margin-top:.5rem">
        <div><label>Date</label><input type="date" name="date" required></div>
        <div><label>Name</label><input name="name" placeholder="e.g. Quaid Day" required></div>
        <div class="full"><button class="secondary block" style="margin-top:.6rem">+ Add holiday</button></div>
      </form>
    </div>
    ${passwordCard()}`;
  v.querySelector('[data-notif]')?.addEventListener('click', () => askForNotifications(true));
  bindProfileCard(v);
  window.ownerExtras?.settings?.(v.querySelector('#ownerSettings'));
  v.querySelector('#copyCron').onclick = async () => { try { await navigator.clipboard.writeText(pi.cronUrl); toast('Link copied'); } catch { v.querySelector('#cronUrl').select(); } };
  v.querySelectorAll('[data-test]').forEach((b) => b.onclick = () => withBtn(b, async () => { const r = await api('/api/admin/push/test', { method: 'POST', body: { username: b.dataset.test } }); toast(r.sent ? `Test sent to ${r.sent} device(s)` : 'Could not reach that device'); }));
  const f = v.querySelector('#setForm');
  f.querySelector('#offHere').onclick = async (e) => { e.target.disabled = true; const loc = await getLocation(); e.target.disabled = false;
    if (!loc) return toast('Could not get your location – allow location for this app', 'bad');
    f.offLat.value = loc.lat.toFixed(7); f.offLng.value = loc.lng.toFixed(7); toast(`Location set (±${Math.round(loc.accuracy)} m). Press Save.`); };
  f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button:not([type=button])'), async () => {
    const d = formData(f);
    const body = { office: d.offOff ? { off: true } : { lat: Number(d.offLat), lng: Number(d.offLng), radiusM: Number(d.offM) }, companyName: d.companyName, timezone: d.timezone, startDate: d.startDate, paidLeavesPerMonth: Number(d.paidLeavesPerMonth), lateLimit: Number(d.lateLimit), graceMinutes: Number(d.graceMinutes), alertAfterMinutes: Number(d.alertAfterMinutes || 30), workReminderMinutes: Number(d.workReminderMinutes ?? 60), adminPreShiftMinutes: Number(d.adminPreShiftMinutes ?? 10), hourlyReminder: d.hourlyReminder === '1', weeklyOff: [...f.querySelectorAll('[name=wo]:checked')].map((c) => Number(c.value)) };
    const r = await api('/api/admin/settings', { method: 'PUT', body });
    Object.assign(S.settings, r); toast('Settings saved'); renderShell();
  }); };
  const hf = v.querySelector('#holForm');
  hf.onsubmit = (e) => { e.preventDefault(); withBtn(hf.querySelector('button'), async () => {
    const d = formData(hf);
    await api('/api/admin/settings', { method: 'PUT', body: { holidays: [...s.holidays, d] } }); toast('Holiday added'); renderView();
  }); };
  v.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => withBtn(b, async () => {
    await api('/api/admin/settings', { method: 'PUT', body: { holidays: s.holidays.filter((_, i) => i !== Number(b.dataset.rm)) } }); toast('Removed'); renderView();
  }));
  bindPasswordCard(v);
}

boot();


/* ---------- salary slip (admin/owner): each deduction, "don't deduct" ticks, bonus, total ---------- */
function slipReason(d) {
  const bits = [d.statusLabel || d.status];
  if (d.lateMinutes) bits.push(`late ${d.lateMinutes}m`);
  if (d.earlyMinutes) bits.push(`left ${d.earlyMinutes}m early`);
  if (d.halfReason) bits.push('worked < half shift');
  return bits.join(' · ');
}
/** Salary slip as a picture (logo, work done, attendance, pay) – no hours × rate shown. */
async function slipCanvas({ r, t, c, cut, bonus, bonusNote, extra = 0, extraNote = '', note }) {
  const u = r.user, W = 1080, pad = 64;
  const logo = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = '/icon-512.png'; });
  const font = (w, sz) => `${w} ${sz}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  // what they did (no rates)
  const work = (r.slipWork || []).map((w) => w.perHour ? [`Your hours${(r.slipWork || []).filter((x) => x.perHour).length > 1 ? ' – ' + w.name : ''} this month`, `${num(w.qty)} h`] : [`Your ${w.unit || 'work'} this month`, num(w.qty)]);
  if (t.hourPay && !work.some((x) => x[0].startsWith('Your hours'))) work.unshift(['Your hours this month', `${num(t.hourPay.hours)} h`]);
  // deductions grouped – shown only if something was really deducted
  const kind = (d) => (['absent', 'leave_unpaid'].includes(d.status) ? 'abs' : ['late', 'late_half', 'late_hour', 'halfday'].includes(d.status) ? 'late' : 'short');
  const sum = (k) => cut.filter((d) => kind(d) === k).reduce((a, d) => a + d.deduction + (d.waived || 0), 0);
  const absCut = sum('abs'), lateCut = sum('late'), shortCut = sum('short');
  const att = [['Days present', String(t.present)], ['Lates', String(t.lates)], ['Absent', `${t.absents}${t.unpaidLeaves ? ` (+${t.unpaidLeaves} unpaid leave)` : ''}`]];
  if (t.halfDays) att.push(['Half days', String(t.halfDays)]);
  if (t.paidLeaves) att.push(['Paid leaves', String(t.paidLeaves)]);
  const ded = []; if (absCut) ded.push(['Absent days', absCut]); if (lateCut) ded.push(['Lates / half days', lateCut]); if (shortCut) ded.push(['Short time', shortCut]);
  const rowH = 64, sec = (n) => 90 + n * rowH;
  const H = 370 + sec(work.length || 1) + 30 + sec(att.length) + 30 + sec(2 + Math.max(1, ded.length) + (bonus ? 1 : 0) + (extra ? 1 : 0)) + (note ? 90 : 0) + 120;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  const rr = (x, y, w, h, rad, fill, stroke) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, rad); else g.rect(x, y, w, h); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = 2; g.stroke(); } };
  g.fillStyle = '#f4f6f5'; g.fillRect(0, 0, W, H);
  // header
  const grad = g.createLinearGradient(0, 0, W, 260); grad.addColorStop(0, '#17927a'); grad.addColorStop(1, '#0a4a40');
  g.fillStyle = grad; g.fillRect(0, 0, W, 260);
  if (logo) { g.save(); rr(pad, 56, 140, 140, 30); g.clip(); g.drawImage(logo, pad, 56, 140, 140); g.restore(); }
  const tx = logo ? pad + 170 : pad;
  g.fillStyle = '#fff'; g.font = font(800, 50); g.fillText(S.settings?.companyName || 'Atlas Geo Mapping', tx, 112);
  g.font = font(600, 30); g.fillStyle = '#cdeee6'; g.fillText('SALARY SLIP', tx, 158);
  g.font = font(500, 30); g.fillStyle = '#fff'; g.fillText(fmtMonth(S.month), tx, 198);
  let y = 335;
  g.fillStyle = '#111b21'; g.font = font(800, 44); g.fillText(u.name, pad, y); y += 34;
  const section = (title, rows, opts = {}) => {
    const h = sec(rows.length); rr(pad - 8, y, W - 2 * pad + 16, h, 22, '#fff', '#e3e8e6');
    g.fillStyle = '#0f6b5c'; g.font = font(700, 30); g.fillText(title, pad + 24, y + 56);
    let yy = y + 56 + 18;
    rows.forEach((row, i) => {
      yy += rowH; const last = opts.total && i === rows.length - 1;
      if (last) { g.strokeStyle = '#111b21'; g.lineWidth = 3; g.beginPath(); g.moveTo(pad + 24, yy - 46); g.lineTo(W - pad - 24, yy - 46); g.stroke(); }
      g.fillStyle = last ? '#111b21' : '#3b4a54'; g.font = font(last ? 800 : 500, last ? 36 : 31); g.textAlign = 'left'; g.fillText(row[0], pad + 24, yy - 6);
      g.textAlign = 'right'; g.fillStyle = row[2] || (last ? '#0f6b5c' : '#111b21'); g.font = font(last ? 800 : 700, last ? 40 : 32); g.fillText(row[1], W - pad - 24, yy - 6); g.textAlign = 'left';
    });
    y += h + 30;
  };
  section('This month', work.length ? work : [['Work', '—']]);
  section('Attendance', att);
  const pay = [[t.hourPay ? 'Earned this month' : 'Monthly salary', money(t.salary)]];
  for (const [k, v] of ded) pay.push([`Deduction – ${k}`, `− ${money(v)}`, '#c0392b']);
  if (!ded.length) pay.push(['Deductions', 'None', '#1f8a4c']);
  if (bonus) pay.push([`Bonus from manager${bonusNote ? ' – ' + bonusNote.slice(0, 28) : ''}`, `+ ${money(bonus)}`, '#1f8a4c']);
  if (extra) pay.push([`Extra bonus${extraNote ? ' – ' + extraNote.slice(0, 32) : ''}`, `+ ${money(extra)}`, '#1f8a4c']);
  pay.push(['Total salary', money(c.net)]);
  section('Pay', pay, { total: true });
  if (note) { g.fillStyle = '#54656f'; g.font = font(500, 28); g.fillText(note.slice(0, 70), pad, y + 20); y += 70; }
  g.fillStyle = '#8696a0'; g.font = font(400, 24);
  g.fillText(`Made ${new Date(now()).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz() })}`, pad, H - 50);
  g.textAlign = 'right'; g.fillText(S.settings?.companyName || 'Atlas Geo Mapping', W - pad, H - 50); g.textAlign = 'left';
  return cv;
}
function shareSlip(canvas, fname, title) {
  const src = canvas.toDataURL('image/png');
  openModal(`<h2>🧾 Salary slip</h2>
    <img src="${src}" alt="Salary slip" style="width:100%;border-radius:12px;border:1px solid var(--line)">
    <div class="grid" style="margin-top:.8rem">
      <button id="sShare">📤 Share (WhatsApp, etc.)</button>
      <button class="secondary" id="sPrint">🖨 Print / save PDF</button>
      <button class="secondary" id="sDl">⬇ Download image</button>
      <button class="ghost" id="cx">Close</button>
    </div>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    const download = () => { const a = document.createElement('a'); a.href = src; a.download = fname; a.click(); };
    m.querySelector('#sDl').onclick = download;
    m.querySelector('#sShare').onclick = () => canvas.toBlob(async (blob) => {
      const file = new File([blob], fname, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Salary slip – ' + title }); } catch { /* cancelled */ } }
      else { download(); toast('Slip downloaded — attach it in WhatsApp'); }
    }, 'image/png');
    m.querySelector('#sPrint').onclick = () => {
      const w = window.open('', '_blank'); if (!w) return toast('Allow pop-ups to print the slip', true);
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Salary slip – ${esc(title)}</title><style>@page{margin:10mm}body{margin:0;display:flex;justify-content:center}img{width:100%;max-width:720px}</style></head><body><img src="${src}"><script>document.querySelector('img').onload=()=>setTimeout(()=>print(),200)<\/script></body></html>`);
      w.document.close();
    };
  });
}
async function slipCard(el, r) {
  if (!el) return;
  const u = r.user, t = r.totals;
  const lines = r.days.filter((d) => d.deduction > 0 || d.waived > 0);
  let waiveAll = !!t.waiveAll; const waived = new Set(lines.filter((d) => d.waived > 0 && !t.waiveAll).map((d) => d.date));
  let bonus = t.bonus || 0, bonusNote = t.bonusNote || '', note = t.slipNote || '', extra = t.extraBonus || 0, extraNote = t.extraNote || '';
  // owner: suggest the markups bonus (Rs per markup above target)
  let mk = null;
  if (isOwner()) { try { const f = await api('/api/owner/markups-forecast?month=' + S.month); const x = f?.people?.find((y) => y.username === u.username) ; if (x && f.bonus?.amount) { const from = x.bonusFrom ?? x.target, locked = x.unlockAt && x.done < x.unlockAt, extra = locked ? 0 : Math.max(0, x.done - from); if (locked) mk = { locked: true, done: x.done, unlockAt: x.unlockAt }; const b = f.bonus.mode === 'per10' ? Math.floor(extra / 10) * f.bonus.amount : extra * f.bonus.amount; if (b) mk = { extra, b, from }; } } catch {} }
  const amt = (d) => d.deduction + (d.waived || 0);
  const calc = () => {
    const all = lines.reduce((a, d) => a + amt(d), 0);
    const off = lines.filter((d) => waiveAll || waived.has(d.date)).reduce((a, d) => a + amt(d), 0);
    return { all, off, cut: all - off, net: Math.max(0, t.salary - (all - off)) + (Number(bonus) || 0) + (Number(extra) || 0) };
  };
  const totHTML = () => { const c = calc(); return `<tr><td>${t.hourPay ? 'Earned' : 'Salary'}</td><td class="money" style="text-align:right">${money(t.salary)}</td></tr>
        <tr><td>Deductions${c.off ? ` <span class="small muted">(${money(c.off)} allowed, not deducted)</span>` : ''}</td><td class="money" style="text-align:right;color:var(--bad)">− ${money(c.cut)}</td></tr>
        <tr><td>Bonus from manager</td><td class="money" style="text-align:right;color:var(--ok)">+ ${money(Number(bonus) || 0)}</td></tr>
        ${Number(extra) ? `<tr><td>Extra bonus</td><td class="money" style="text-align:right;color:var(--ok)">+ ${money(Number(extra))}</td></tr>` : ''}
        <tr><td><b>Total salary</b></td><td class="money" style="text-align:right;font-size:1.15rem"><b>${money(c.net)}</b></td></tr>`; };
  const paint = () => {
    
    el.innerHTML = `<div class="card slip">
      <div class="row between"><h2 style="margin:0">🧾 Salary slip</h2><span class="small muted">${esc(fmtMonth(S.month))}</span></div>
      <table class="calc" style="margin-top:.6rem"><tbody>
        <tr><td>${t.hourPay ? `Earned: ${num(t.hourPay.hours)} h × ${money(t.hourPay.rate)}` : 'Salary'}</td><td class="money" style="text-align:right">${money(t.salary)}</td></tr>
      </tbody></table>
      <h3 style="margin:.7rem 0 .3rem">Deductions ${lines.length ? `<label class="inline-check small" style="float:right;font-weight:normal"><input type="checkbox" id="slAll" ${waiveAll ? 'checked' : ''}> Don't deduct anything</label>` : ''}</h3>
      ${lines.length ? `<div class="slip-lines">${lines.map((d) => { const off = waiveAll || waived.has(d.date); return `<label class="slip-line ${off ? 'off' : ''}">
          <input type="checkbox" data-wv="${d.date}" ${off ? 'checked' : ''} ${waiveAll ? 'disabled' : ''} aria-label="Don't deduct">
          <span><b>${esc(fmtDate(d.date))}</b> <span class="small muted">${esc(slipReason(d))}</span></span>
          <span class="money" style="${off ? 'text-decoration:line-through;color:var(--muted)' : 'color:var(--bad)'}">− ${money(amt(d))}</span></label>`; }).join('')}</div>
        <div class="small muted" style="margin-top:.2rem">Tick a line = don't deduct it (you allow it).</div>` : '<p class="small muted">No deductions this month. 👍</p>'}
      <h3 style="margin:.7rem 0 .3rem">Bonus from manager</h3>
      <div class="row" style="gap:.4rem;flex-wrap:nowrap">Rs <input id="slBonus" inputmode="numeric" value="${bonus || ''}" placeholder="0" style="width:7rem"><input id="slBonusNote" placeholder="What for (e.g. markups, Eid)" value="${esc(bonusNote)}"></div>
      ${mk?.locked ? `<div class="small muted" style="margin-top:.3rem">🔒 Markups bonus locked: ${num(mk.done)} done, it unlocks at ${num(mk.unlockAt)}.</div>` : mk ? `<button type="button" class="ghost sm" id="slMk" style="margin-top:.3rem">+ Markups bonus: ${num(mk.extra)} above ${num(mk.from)} = ${money(mk.b)}</button>` : ''}
      <h3 style="margin:.7rem 0 .3rem">Extra bonus</h3>
      <div class="row" style="gap:.4rem;flex-wrap:nowrap">Rs <input id="slExtra" inputmode="numeric" value="${extra || ''}" placeholder="0" style="width:7rem"><input id="slExtraNote" placeholder="What for (e.g. Eid, overtime, performance)" value="${esc(extraNote)}"></div>
      <div style="margin-top:.5rem"><input id="slNote" placeholder="Note on the slip (optional)" value="${esc(note)}"></div>
      <table class="calc" style="margin-top:.7rem"><tbody id="slTot">${totHTML()}</tbody></table>
      <div class="row" style="gap:.5rem;margin-top:.7rem"><button id="slSave" class="block">Save slip</button><button id="slPrint" class="secondary block" type="button">🖨 Print / share</button></div>
      ${t.slipBy ? `<div class="small muted" style="margin-top:.3rem">Last saved by ${esc(t.slipBy)}${t.slipAt ? ' · ' + esc(new Date(t.slipAt).toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) : ''}</div>` : ''}
    </div>`;
    el.querySelector('#slAll')?.addEventListener('change', (e) => { waiveAll = e.target.checked; paint(); });
    el.querySelectorAll('[data-wv]').forEach((c) => c.onchange = () => { if (c.checked) waived.add(c.dataset.wv); else waived.delete(c.dataset.wv); paint(); });
    const B = el.querySelector('#slBonus');
    B.oninput = () => { bonus = Number(B.value.replace(/[^\d.]/g, '')) || 0; el.querySelector('#slTot').innerHTML = totHTML(); };
    el.querySelector('#slBonusNote').oninput = (e) => { bonusNote = e.target.value; };
    const X = el.querySelector('#slExtra');
    X.oninput = () => { extra = Number(X.value.replace(/[^\d.]/g, '')) || 0; el.querySelector('#slTot').innerHTML = totHTML(); };
    el.querySelector('#slExtraNote').oninput = (e) => { extraNote = e.target.value; };
    el.querySelector('#slNote').oninput = (e) => { note = e.target.value; };
    el.querySelector('#slMk')?.addEventListener('click', () => { bonus = (Number(bonus) || 0) + mk.b; bonusNote = bonusNote || `Markups: ${mk.extra} above ${mk.from}`; mk = null; paint(); });
    el.querySelector('#slSave').onclick = (e) => withBtn(e.target, async () => {
      bonus = Number(B.value.replace(/[^\d.]/g, '')) || 0;
      await api('/api/admin/slip', { method: 'PUT', body: { username: u.username, month: S.month, waiveAll, waived: [...waived], bonus, bonusNote, extra: Number(X.value.replace(/[^\d.]/g, '')) || 0, extraNote, note } });
      toast('Salary slip saved'); renderView();
    });
    el.querySelector('#slPrint').onclick = (e) => withBtn(e.target, async () => {
      const c2 = calc();
      const cut = lines.filter((d) => !(waiveAll || waived.has(d.date)));
      const canvas = await slipCanvas({ r, t, c: c2, cut, bonus: Number(bonus) || 0, bonusNote, extra: Number(extra) || 0, extraNote, note });
      shareSlip(canvas, `salary-slip-${u.username}-${S.month}.png`, `${u.name} – ${fmtMonth(S.month)}`);
    });
  };
  paint();
}

/* ---------------- 🗣 English trainer (dispatch talk) – free: browser speech + matching your own dialogues ---------------- */
const TR_PARTY = { driver: '🛻 Driver', client: '🙋 Customer', insurance: '🛡 Insurance / motor club' };
const TR_CONTR = { "what's": 'what is', "i'll": 'i will', "i'm": 'i am', "it's": 'it is', "don't": 'do not', "can't": 'can not', "won't": 'will not', "you're": 'you are', "we'll": 'we will', "that's": 'that is', "let's": 'let us', "haven't": 'have not', "gonna": 'going to', "wanna": 'want to', "gotta": 'got to', "where's": 'where is', "he's": 'he is', "she's": 'she is', "there's": 'there is', "ain't": 'is not', "y'all": 'you all', cant: 'can not', dont: 'do not', wont: 'will not', im: 'i am', hes: 'he is', whats: 'what is', wheres: 'where is', ill: 'i will', ive: 'i have', theres: 'there is', didnt: 'did not', isnt: 'is not' };
const trWords = (t) => String(t || '').toLowerCase().replace(/[’`]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean).flatMap((w) => (TR_CONTR[w] || w.replace(/'s$/, '').replace(/'/g, '')).split(' '));
const TR_STOP = new Set('a an the is are am i you he she it we they to of and or for in on at my your me be do did can will just so ok okay um uh yeah yes no please alright allright right well hey hi hello like actually really mean know sir maam ma\'am oh hmm basically gonna want need would could should there here that this what'.split(' '));
/** Words speech often gets wrong on tow calls → what was meant. */
const TR_FIX = [[/\b(please|pls|alright|okay|ok|sir|ma'?am|just|kindly),? (heard|hard|hole|hurt|hood|hot|old|herd) on\b/gi, '$1 hold on'],
  [/\b(heard|hard|hole|herd) on,? (let me|i('| wi)ll|just)\b/gi, 'hold on, $2'],
  [/\bcolonial (drawing|doing|toeing|tolling|toying|throwing|towin)\b/gi, 'Colonial Towing'],
  [/\b(?:for the )+(?:for |four |ford )?(?:the )?explorer\b/gi, 'for the Ford Explorer'], [/\b(?:four|fort|for) explorer\b/gi, 'Ford Explorer'],
  [/\bautomobile (bulldog|bullet|boulder|bolivard|boulevards?)\b/gi, 'Automobile Boulevard'], [/\b(take|bake|cake|fake) and model\b/gi, 'make and model'], [/\b(winching|winches) and (dawry|dowry|dorry|dory|dolly)\b/gi, '$1 and dollies'], [/\bdeep (jaraoke|jerokee|cherokey|charokee|karaoke)\b/gi, 'Jeep Cherokee'], [/\b(rorside|roarside|road side) assistan(t|ce)\b/gi, 'roadside assistance'], [/\b(?:the )?toyota driver\b/gi, 'the tow driver'], [/\bthrowing machine\b/gi, 'towing machine'],
  [/\b(mega|meg a|make a|maker) model\b/gi, 'make and model'],
  [/\b(jio ?a|geo a|gio a|g\.? ?o\.? ?a\.?)\b/gi, 'GOA'], [/\bgone on a rival\b/gi, 'gone on arrival'],
  [/\b(pick ?up and drop|pickup and drop) publication\b/gi, 'pickup and drop-off location'], [/\bpublication\b/gi, 'pickup location'],
  [/\b(third|tow|toe|told) (track|truck)\b/gi, 'tow truck'],
  [/\b(exact|the|your|what'?s the) ITI\b/gi, '$1 ETA'], [/\bITI\b/g, 'ETA'],
  [/\b(are you there|yeah|yes|alright|all right|okay|ok|thank you|sorry),? (man|mam|mem|madam)\b/gi, "$1 ma'am"], [/\bmam\b/gi, "ma'am"],
  [/\b(american|a merican|mac and|mack and|make an|making|make n|make and the|make or|make of) (model|models|modal|mortal|motto)\b/gi, 'make and model'], [/\bmake and (mortal|modal|motel|motto)\b/gi, 'make and model'], [/\bflat[ -]bed\b/gi, "flatbed"], [/\b(make|maker|mate|make a|make in|make on|make an|make end|make your|make of the year|make of the|make the|make that|make and the|make and a|make and your) (model|modal|motel|mono|year)\b/gi, 'make and model'], [/\bmake of the year\b/gi, 'make and model'], [/\b(?:but they|but the|but what'?s the|what the|what is a|what'?s a) make and model\b/gi, "what's the make and model"], [/\bmake and model of (a|your|the) (vehicle|car)\b/gi, 'make and model of the $2'], [/\b(oh right|all right|alrights?|oh rights?)( man)?\b(?=,? what)/gi, 'Alright'], [/\btoe (truck|the car|it)\b/gi, 'tow $1'], [/\btoeing\b/gi, 'towing'], [/\bdash ?bored\b/gi, 'dashboard'], [/\b(e\.?t\.?a\.?|eat a|e t a)\b/gi, 'ETA'], [/\bjob i\.?d\.?\b/gi, 'job ID'],
  [/\bticket (i\.?d|eye d)\b/gi, 'ticket ID'], [/\bpick up\b/gi, 'pickup'], [/\bdrop off\b/gi, 'drop-off'], [/\bfree way\b/gi, 'freeway'], [/\bhigh way\b/gi, 'highway'], [/\bmotor club\b/gi, 'motor club'], [/\bcolonial toeing\b/gi, 'Colonial Towing'], [/\bon line\b/gi, 'online'], [/\bnot their\b/gi, 'not there'], [/\bu\b/g, 'you'], [/\bur\b/g, 'your'], [/\bpls\b/gi, 'please']];
TR_FIX.push(
  [/\b(two|too|total|toe|tool|toll|towel|tole)\s+(service|services|driver|drivers|truck|trucks|company|guy|call|request|job)\b/gi, 'tow $2'],
  [/\b(two|too|total|toe)\s+(the|my|your|his)\s+(car|vehicle|truck)\b/gi, 'tow $2 $3'], [/\btotaling\b/gi, 'towing'], [/\bflat bed\b/gi, 'flatbed'], [/\bwinch out\b/gi, 'winch-out'],
  [/\b(cheruki|cherokie|cherokey|chair oki)\b/gi, 'Cherokee'], [/\b(camery|camri)\b/gi, 'Camry'], [/\b(corola|carolla)\b/gi, 'Corolla'], [/\b(sylvia|silverado)\b/gi, 'Silverado'], [/\b(ultima|altimo)\b/gi, 'Altima'],
  [/\b(checking|check|what's|whats|what is|for|on) (on |for )?the (80|eighty|eta|e t a|8 a|a t a)\b/gi, '$1 $2the ETA'], [/\bthe 80 for\b/gi, 'the ETA for'],
  [/\b(just|one|wait|give me) (a )?(ameen|amin|amine|amen|a mean|a min|admin|mint|minnit)\b/gi, (m, w) => (/^one$/i.test(w) ? 'one minute' : w + ' a minute')], [/\b(ameen|amin|amen)\b(?=\W*$)/gi, 'a minute'],
  [/\bare you (here|hear|dare|there) (search|serge|surge|sir|sur)\b/gi, 'are you there, sir'],
  [/\b(bo|know) (car|vehicle)\b(?! (is|was))/gi, 'no $2'],
  [/\bplease (for download|hold down|old on|hold own|whole don|fold on)\b/gi, 'please hold on'], [/\b(14|40) ?(50)\b/g, '40 to 50'], [/\b40 (to )?50\b/g, '40 to 50'], [/\bi say 1440\b/gi, 'I said 40'],
  [/\b(wind turned|wind|when|win) (dolly|dollies|dolley)\b/gi, 'dollies'], [/\b(dolly|dolley|dollys)\b/gi, 'dollies'], [/\ba dollies\b/gi, 'dollies'], [/\b(jerocky|jerokee|cherokey|charon ki|charonki|cheroki|chair okie|sharon key)\b/gi, 'Cherokee'], [/\bwench\b/gi, 'winch'],
  [/\bheading (to word|towards|to wards|to ward)\b/gi, 'heading towards'], [/\broadside assistant\b/gi, 'roadside assistance'],
  [/\b(tonial|colonial|clonial|colonel|kolonial|cologne)\s+(twin|town|toeing|towing|toying|tolling|tooling|toning)\b/gi, 'Colonial Towing'], [/\b(acord|a chord)\b/gi, 'Accord'], [/\b(civics?)\b/gi, 'Civic'], [/\bjeep\b/gi, 'Jeep'], [/\bpolice report\b/gi, 'police report'], [/\bmotor club\b/gi, 'motor club']);
const trFix = (t) => TR_FIX.reduce((x, [re, to]) => x.replace(re, to), String(t || '').trim());
/** "14" and "40" sound almost the same to the speech engine – show both so nobody is misled. */
const TR_TEEN = { 13: 30, 14: 40, 15: 50, 16: 60, 17: 70, 18: 80, 19: 90 };
const TR_NOTCAR = /\b(?:honda|toyota|ford|chevy|nissan|hyundai|kia|jeep|dodge|ram|gmc|bmw|mercedes|audi|lexus|tesla)\s+(?:driver|tow|towing|truck|company|dealer(?:ship)?|guy|service|people|insurance|roadside)\b/gi;
const trCarText = (t) => String(t || '').replace(TR_NOTCAR, ' ').replace(/\bpick ?-?up (address|location)\b/gi, '');
const TR_CARS = /\b(honda|toyota|ford|chevy|chevrolet|nissan|hyundai|kia|jeep|dodge|ram|gmc|bmw|mercedes|benz|audi|lexus|tesla|subaru|mazda|volkswagen|vw|acura|infiniti|buick|cadillac|chrysler|volvo|mitsubishi|lincoln|camry|corolla|civic|accord|altima|sentra|rogue|cherokee|wrangler|tahoe|silverado|malibu|equinox|explorer|escape|mustang|elantra|sonata|tucson|santa fe|optima|sorento|prius|rav4|highlander|tacoma|tundra|odyssey|pilot|cr-?v|f-?150|charger|durango|model [3sxy]|sedan|suv|pickup|minivan|coupe|hatchback)\b/i;
const TR_ETAQ = /\b(where('?s| is) (my|the) (tow|truck|tow truck|driver|guy)|(on site|there|at the location) yet|has (he|the driver) (reached|arrived|got there)|eta|how long|how much (longer|time)|when (will|is|does|would) (he|she|the driver|the truck|someone|somebody|they)|arriv|how far|where is the driver|where's the driver|is he coming|is the driver coming|on (his|the) way|checking on the job)\b/i;
const TR_OFF = /\b(last (call|ticket|job|tow|one|run)|going (to )?(close|home|off|offline)|go(ing)? off duty|off duty|done for (the|to) ?day|done for today|log(ging)? off|sign(ing)? off|calling it a day|closing for (the day|today)|clock(ing)? out|after this (one|call|ticket)? ?i'?m (done|closing|going))\b/i;
const TR_CANCEL = /\b(cancel+ed|cancel+ing|cancel+ation|got cancel|been cancel|is it cancel|was it cancel)\b/i;
const TR_NOCAR = /\b(no (car|vehicle)|(car|vehicle)('?s| is)? not (there|here|at|in)|(there'?s|there is) no (car|vehicle)|(can'?t|can not|cannot|could ?n'?t|could not|don'?t|do not|unable to) (find|see|locate) (the |any |a )?(car|vehicle)|(car|vehicle) (is )?(missing|gone)|not (finding|seeing) the (car|vehicle)|wrong (address|location))\b/i;
const TR_NOCUST = /\b((customer|client|owner|nobody|no one|no-one)('?s| is)? (not|isn'?t) (there|here|answering|picking|responding)|(customer|client|owner) (is )?not answering|no (customer|answer|response)|nobody (is )?(here|there|answering))\b/i;
const TR_SAYQ = /\b(did you say|you said|was that|is it|did he say)\b.*\b(1[3-9]|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/i;
const trNums = (html) => html.replace(/\b(1[3-9]|[3-9]0)\b/g, (n) => { const o = TR_TEEN[n] || Object.keys(TR_TEEN).find((k) => TR_TEEN[k] === +n); return `${n} <span class="tr-num">(or ${o}?)</span>`; });
/** words from all our dialogues – used to pick the best of the engine's guesses */
let TR_VOCAB = new Set();
const trVocabScore = (t) => trWords(trFix(t)).reduce((a, w) => a + (TR_VOCAB.has(w) ? (w === 'tow' || w === 'towing' ? 2 : 1) : 0), 0);
/** Rough "sounds like" key, so a misheard word ("tickit", "drivr") still matches. */
const trSound = (w) => (w = w.length > 4 ? w.replace(/s$/, '') : w, w.length < 5 ? w : (w[0] + w.slice(1).replace(/[aeiouyhw]/g, '').replace(/ck|q/g, 'k').replace(/ph/g, 'f').replace(/z/g, 's').replace(/(.)\1+/g, '$1')).slice(0, 5));
/** How close two sentences are (0–1): shared words (or sound-alike words) + shared word pairs. */
/** Same meaning? Shared words are not enough: "not / don't" flips it, and a "how long" question is not a "where" question. 1 = fine, lower = different meaning. */
const TR_NEG = /\b(not|no|never|don'?t|doesn'?t|didn'?t|won'?t|can'?t|cannot|isn'?t|aren'?t|wasn'?t|haven'?t|nobody|nothing)\b|n't\b/i;
const TR_QT = [['time', /\b(how (much time|long|far)|when (will|is|does|can)|what time|eta|how many minutes|what'?s the (eta|time))\b/i], ['where', /\bwhere\b/i], ['who', /\bwho\b/i], ['why', /\bwhy\b/i], ['price', /\b(how much (is|will|does|do)|cost|price|charge|pay)\b/i], ['can', /^(can|could|may|should|is it (ok|okay|fine)) (i|we)\b|\bcan i\b|\bis it (ok|okay|fine) if i\b/i]];
function trMeaning(heard, line) {
  let f = 1; const h = trFix(heard).toLowerCase(), l = trFix(line).toLowerCase();
  if (TR_NEG.test(h) !== TR_NEG.test(l) && trWords(h).length >= 4) f *= 0.4; // "I'm NOT going to leave the keys" ≠ "Can I leave the keys?"
  const qh = TR_QT.filter(([k, r]) => ['time', 'price', 'who', 'why'].includes(k) && r.test(h)).map(([k]) => k), ql = TR_QT.filter(([, r]) => r.test(l)).map(([k]) => k);
  if (qh.length && !qh.some((k) => ql.includes(k))) f *= 0.6; // asked "how long" – a line that answers something else is wrong
  return f;
}
function trSim(a, b) {
  const A = trWords(trFix(a)), B = trWords(trFix(b)); if (!A.length || !B.length) return 0;
  const key = (w) => w.filter((x) => !TR_STOP.has(x)).map(trSound);
  const ka = new Set(key(A)), kb = new Set(key(B));
  const inter = [...ka].filter((x) => kb.has(x)).length;
  const recall = inter / (kb.size || 1), prec = inter / (ka.size || 1); // b = the wanted sentence: did you use its key words?
  const bg = (w) => new Set(w.slice(1).map((x, i) => w[i] + ' ' + x)); const ba = bg(A), bb = bg(B);
  const bi = [...ba].filter((x) => bb.has(x)).length / (bb.size || 1);
  const short = Math.min(1, (kb.size + 1) / (ka.size || 1)); // a long sentence shouldn't match a one-word line like "Sure."
  return Math.min(1, (recall * 0.65 + prec * 0.15 + bi * 0.35) * short);
}
const trMissing = (said, want) => { const s0 = new Set(trWords(said)); return [...new Set(trWords(want).filter((w) => !TR_STOP.has(w) && w.length > 2 && !s0.has(w)))]; };
/* ----- the bot's voice (free, built into the phone). Phones drop speech that starts right after the mic stops or right after cancel(),
   pick no voice before the voice list loads, and iPhones need one tap to unlock sound – all handled here. ----- */
const TR_SOUND = { ok: false, fails: 0 }; let TR_VOICES = [];
const trLoadVoices = () => { try { TR_VOICES = speechSynthesis.getVoices() || []; } catch { /* none */ } };
try { trLoadVoices(); speechSynthesis.onvoiceschanged = trLoadVoices; } catch { /* no speech on this device */ }
document.addEventListener('pointerdown', function trUnlock() { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { /* */ } document.removeEventListener('pointerdown', trUnlock); }, true);
function trSpeak(text, rate = 0.92, onFail, onEnd) {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') { TR_SOUND.fails++; onFail?.('none'); return; }
  try { speechSynthesis.cancel(); } catch { /* */ }
  setTimeout(() => {
    try {
      if (!TR_VOICES.length) trLoadVoices();
      const v = TR_VOICES.find((x) => /^en[-_]US/i.test(x.lang) && x.localService) || TR_VOICES.find((x) => /^en[-_]US/i.test(x.lang)) || TR_VOICES.find((x) => /^en/i.test(x.lang));
      const u = new SpeechSynthesisUtterance(text); if (v) { try { u.voice = v; } catch { /* keep the default voice */ } } u.lang = v?.lang || 'en-US'; u.rate = rate; u.volume = 1;
      let started = false; u.onstart = () => { started = true; TR_SOUND.ok = true; TR_SOUND.fails = 0; };
      let ended = false; const end = () => { if (!ended) { ended = true; onEnd?.(); } }; u.onend = end;
      u.onerror = (e) => { end(); if (!started && e.error !== 'interrupted' && e.error !== 'canceled') { TR_SOUND.fails++; onFail?.(e.error || 'error'); } };
      if (onEnd) { const guard = setInterval(() => { if (ended) return clearInterval(guard); if (started && !speechSynthesis.speaking) { clearInterval(guard); end(); } }, 300); setTimeout(() => { clearInterval(guard); end(); }, 2500 + text.length * 90); } /* some phones never fire onend */
      try { speechSynthesis.resume(); } catch { /* */ }
      speechSynthesis.speak(u);
      setTimeout(() => { if (!started && !speechSynthesis.speaking && !TR_SOUND.ok) { TR_SOUND.fails++; onFail?.('silent'); } }, 6000); /* slow phones need a few seconds the first time */
    } catch { TR_SOUND.fails++; onFail?.('error'); onEnd?.(); }
  }, 150);
}
const TR_REC = window.SpeechRecognition || window.webkitSpeechRecognition;
/** One listening session: calls onText(text, final) – returns a stop function. */
function trListen(onText, { continuous = false, onEnd, whole = false } = {}) {
  if (!TR_REC) { toast('Speech is not supported in this browser – use Chrome (or type)', true); return null; }
  const r = new TR_REC(); r.lang = 'en-US'; r.interimResults = true; r.continuous = continuous; let stopped = false;
  const done = []; // whole: every finished piece of what was said (phones split one sentence into pieces and restart the mic)
  r.onresult = (e) => {
    if (!whole) { for (let i = e.resultIndex; i < e.results.length; i++) onText(e.results[i][0].transcript.trim(), e.results[i].isFinal); return; }
    let cur = '';
    for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript.trim(); if (!t) continue;
      if (e.results[i].isFinal) { const last = done[done.length - 1]; if (last && t.toLowerCase().startsWith(last.toLowerCase())) done[done.length - 1] = t; else if (!last || !last.toLowerCase().endsWith(t.toLowerCase())) done.push(t); } else cur += ' ' + t; } /* laptop Chrome splits the unfinished words into several pieces – keep them all */
    onText([...done, cur].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(), !cur);
  };
  r.onerror = (e) => { if (e.error === 'not-allowed') toast('Allow the microphone for this app', true); };
  r.onend = () => { if (continuous && !stopped) { try { r.start(); } catch { /* */ } } else onEnd?.(); };
  try { r.start(); } catch { /* already */ }
  return () => { stopped = true; try { r.stop(); } catch { /* */ } onEnd?.(); };
}
/* ----- 🎙 Audio test: upload a call recording – the better hearing (Whisper) writes what it hears; compare with what was really said ----- */
const trWordsN = (t) => String(t || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/).filter(Boolean);
/** share of the real words that were heard, in order (0–100) */
function trWordMatch(truth, heard) {
  const a = trWordsN(truth), b = trWordsN(heard); if (!a.length) return null;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) { const cur = [0]; for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]); prev = cur; }
  return Math.round((prev[b.length] / a.length) * 100);
}
/** decode a file → 16 kHz mono, then cut it into pieces at pauses (at most 25 s each) */
async function trAudioPieces(file) {
  const raw = await file.arrayBuffer(); const ac = new AudioContext(); let buf;
  try { buf = await ac.decodeAudioData(raw); } finally { ac.close().catch(() => {}); }
  const n = Math.ceil(buf.duration * 16000), off = new OfflineAudioContext(1, n, 16000), src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const x = (await off.startRendering()).getChannelData(0);
  const F = 1600, rms = []; for (let i = 0; i < x.length; i += F) { let q = 0; const e = Math.min(x.length, i + F); for (let k = i; k < e; k++) q += x[k] * x[k]; rms.push(Math.sqrt(q / (e - i))); }
  const sorted = rms.slice().sort((p, q) => p - q), floor = sorted[Math.floor(sorted.length * 0.15)] || 0, thr = Math.max(0.006, floor * 2.5);
  const pieces = []; let st = -1, quiet = 0;
  for (let f = 0; f <= rms.length; f++) {
    const on = f < rms.length && rms[f] > thr;
    if (on) { if (st < 0) st = Math.max(0, f - 3); quiet = 0; } else if (st >= 0) quiet++;
    if (st >= 0 && ((quiet >= 7 && f - st >= 120) || quiet >= 15 || f === rms.length || f - st >= 270)) { /* long pieces (12–27 s): more context, fewer passes */ const e = Math.min(rms.length, f + 2); if (e - st >= 4) pieces.push([st * F, e * F]); st = -1; quiet = 0; }
  }
  return { secs: buf.duration, pieces: pieces.map(([a, b]) => ({ from: a / 16000, to: b / 16000, audio: x.slice(a, b) })) };
}
const trB64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
async function trAudioListen(a, fileOrBlob, onNote) {
  onNote('🎧 Reading the audio…');
  const { secs, pieces } = await trAudioPieces(fileOrBlob);
  if (!pieces.length) throw new Error('No talking found in this file');
  const W = trWhisper((pct, mb) => onNote(`🧠 Getting the better hearing ready: <b>${pct}%</b> of ${mb} MB…`));
  await W.ready; const out = []; const t0 = performance.now();
  for (let i = 0; i < pieces.length; i++) {
    onNote(`✍️ Writing piece <b>${i + 1}</b> of ${pieces.length}… ${out.length ? `<br><span class="muted">${esc(out.map((p) => p.text).join(' ').slice(-200))}</span>` : ''}`);
    const t1 = performance.now(); const text = trFix(trNoHindi(trWClean(await W.run(pieces[i].audio), pieces[i].to - pieces[i].from))); // the same word fixes the live helper uses
    out.push({ from: Math.round(pieces[i].from * 10) / 10, to: Math.round(pieces[i].to * 10) / 10, text, ms: Math.round(performance.now() - t1) });
  }
  const text = out.map((p) => p.text).filter(Boolean).join(' ');
  await api(`/api/trainer/audio/${a}`, { method: 'PUT', body: { text, pieces: out, model: W.model, device: (W.device || '') + (W.note ? ' · ' + W.note : ''), ms: Math.round(performance.now() - t0), secs } });
  return text;
}
function trAudio(box, r) {
  const list = r.audios || [];
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  box.innerHTML = `<div class="notice small">Upload a recording of a call (WhatsApp voice note, Vonage recording, phone recording – mp3, m4a, wav, ogg, opus). The <b>🧠 better hearing</b> (${{ best: '🎯 Best', fast: '⚡ Fast', quick: '🚀 Quickest' }[trWModel()]}) writes what it hears, on this laptop. Add what was really said to see how many words it got right. The file and the result are kept so they can be checked later.</div>
    <form id="auF" class="report-box" style="margin-top:.6rem">
      <b>🎙 New audio test</b>
      <input type="file" name="f" accept="audio/*,video/*,.opus,.ogg,.m4a,.mp3,.wav,.aac,.amr,.webm" style="margin-top:.4rem">
      <textarea name="truth" rows="3" maxlength="5000" placeholder="Optional: what the person really said (to compare)" style="margin-top:.4rem"></textarea>
      <button class="block" style="margin-top:.5rem">⬆️ Upload and listen</button>
      <div id="auNote" class="small" style="margin-top:.4rem"></div>
    </form>
    ${list.length ? `<h3 style="margin:1rem 0 .3rem">Tested audio</h3>` : ''}
    ${list.map((a) => { const sc = a.text && a.truth ? trWordMatch(a.truth, a.text) : null; return `<div class="card" style="padding:.7rem;margin:.5rem 0">
      <div class="row between"><b>🎙 ${esc(a.name)}</b><span class="small muted">${fmtTime(a.at)} · ${esc(a.by)} · ${(a.size / 1048576).toFixed(1)} MB</span></div>
      ${a.got < a.parts ? '<div class="small" style="color:var(--bad)">Upload did not finish</div>' : `<audio controls preload="none" src="/api/trainer/audio/${a.id}" style="width:100%;margin-top:.35rem"></audio>`}
      ${a.heard ? `<div class="small muted" style="margin-top:.3rem">Heard with ${{ best: '🎯 Best', fast: '⚡ Fast', quick: '🚀 Quickest' }[a.heard.model] || a.heard.model} (${String(a.heard.device || '').startsWith('webgpu') ? 'graphics chip' : 'processor'}) · ${mmss(a.heard.secs || 0)} of audio written in ${(a.heard.ms / 1000).toFixed(0)} s${sc != null ? ` · <b style="color:${sc >= 85 ? 'var(--ok)' : sc >= 65 ? 'var(--warn)' : 'var(--bad)'}">${sc}% of the real words right</b>` : ''}</div>
        <div style="margin-top:.35rem">${(a.pieces || []).filter((p) => p.text).map((p) => `<div class="small"><span class="muted">${mmss(p.from)}</span> ${esc(p.text)}</div>`).join('') || '<i class="small muted">nothing heard</i>'}</div>` : '<div class="small muted" style="margin-top:.3rem">Not listened yet</div>'}
      ${a.truth ? `<details style="margin-top:.35rem"><summary class="small">What was really said</summary><div class="small">${esc(a.truth)}</div></details>` : ''}
      <div class="row" style="gap:.4rem;margin-top:.45rem">${a.got >= a.parts ? `<button type="button" class="sm secondary" data-aure="${a.id}">🔁 Listen again</button>` : ''}<button type="button" class="sm ghost" data-autruth="${a.id}">✏️ Real words</button><button type="button" class="sm ghost" style="color:var(--bad)" data-audel="${a.id}">Delete</button></div>
      <div class="small" id="auN_${a.id}"></div>
    </div>`; }).join('')}`;
  const f = box.querySelector('#auF'), note = (h) => { box.querySelector('#auNote').innerHTML = h; };
  f.onsubmit = (e) => { e.preventDefault(); const file = f.f.files[0]; if (!file) return toast('Choose an audio file first', true);
    if (file.size > 25 * 1048576) return toast('The file must be under 25 MB', true);
    withBtn(f.querySelector('button'), async () => {
      const CH = 1900000, parts = Math.max(1, Math.ceil(file.size / CH));
      const { id } = await api('/api/trainer/audio', { method: 'POST', body: { name: file.name, type: file.type || 'audio/mpeg', size: file.size, parts, truth: f.truth.value } });
      for (let n = 0; n < parts; n++) { note(`⬆️ Uploading ${Math.round((n / parts) * 100)}%…`); await api(`/api/trainer/audio/${id}/part`, { method: 'POST', body: { n, data: await trB64(file.slice(n * CH, (n + 1) * CH)) } }); }
      try { await trAudioListen(id, file, note); toast('Done – see what it heard below'); }
      catch (err) { toast('Could not listen: ' + err.message, true); }
      trainerView(document.getElementById('view'));
    }); };
  box.querySelectorAll('[data-aure]').forEach((b) => b.onclick = () => withBtn(b, async () => { const id = b.dataset.aure, n = (h) => { box.querySelector('#auN_' + id).innerHTML = h; };
    try { n('⬇️ Getting the file…'); const blob = await (await fetch('/api/trainer/audio/' + id, { credentials: 'same-origin' })).blob(); await trAudioListen(id, blob, n); toast('Done'); } catch (err) { toast('Could not listen: ' + err.message, true); }
    trainerView(document.getElementById('view')); }));
  box.querySelectorAll('[data-autruth]').forEach((b) => b.onclick = () => { const a = list.find((x) => x.id === b.dataset.autruth);
    openModal(`<h2>What was really said</h2><textarea id="auT" rows="6" maxlength="5000">${esc(a.truth || '')}</textarea><div class="row" style="margin-top:.5rem"><button class="secondary" id="no" style="flex:1">Cancel</button><button id="yes" style="flex:1">Save</button></div>`, (m) => {
      m.querySelector('#no').onclick = closeModal;
      m.querySelector('#yes').onclick = (e) => withBtn(e.target, async () => { await api('/api/trainer/audio/' + a.id, { method: 'PUT', body: { truth: m.querySelector('#auT').value } }); closeModal(); trainerView(document.getElementById('view')); }); }); });
  box.querySelectorAll('[data-audel]').forEach((b) => b.onclick = () => withBtn(b, async () => { if (!confirm('Delete this audio and its result?')) return; await api('/api/trainer/audio/' + b.dataset.audel, { method: 'DELETE' }); trainerView(document.getElementById('view')); }));
}
async function trainerView(v) {
  S.trTab = S.trTab || 'help';
  const r = await api('/api/trainer'); S.trData = r;
  const seenA = []; r.botLearn = (r.botLearn || []).map((d) => ({ ...d, lines: d.lines.reduce((out, l, i, all) => { if (l.who !== 'me') return out; const a = trRefine(trNoEcho(l.text, all[i - 1]?.text)); if (seenA.some((x) => trSim(x, a) >= 0.85)) return out; seenA.push(a); if (trWords(a).length >= 3 && !trGrammar(a).tips.length && !/\b(ve|vehic)\W*$/i.test(a)) out.push(all[i - 1], { who: 'me', text: a }); return out; }, []) })).filter((d) => d.lines.length); /* only clean, full sentences are taught */
  const boss = S.me.role === 'owner' || S.me.role === 'admin';
  if (S.trTab === 'newbie' && !(boss || r.isNewbie)) S.trTab = 'help';
  if (!S.trTabSet && r.isNewbie) { S.trTab = 'newbie'; S.trTabSet = true; } // a newbie starts in the course
  const tabs = [...(boss || r.isNewbie ? [['newbie', '🎓 Newbie course']] : []), ['help', '🎧 Live call helper'], ['practice', '🎯 Practice'], ['coach', '🧑‍🏫 Coach'], ['library', '📚 Teach / dialogues'], ...(boss ? [['audio', '🎙 Audio test']] : [])];
  v.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🗣 English trainer</h2>${r.me ? `<span class="small muted">You: ${r.me.sessions} practice${r.me.sessions === 1 ? '' : 's'} · avg ${r.me.avg}%</span>` : ''}</div>
    <p class="small muted" style="margin:.3rem 0 .6rem">Tow dispatch English with drivers, customers and insurance / motor clubs – learns from your own dialogues and rules. Works best in Chrome (mic + voice are free, built into the browser).</p>
    <div class="chips">${tabs.map(([k, l]) => `<button type="button" class="chip-btn ${S.trTab === k ? 'on' : ''}" data-trt="${k}">${l}${k === 'library' && r.pending?.length ? ` <span class="tr-badge">${r.pending.length}</span>` : ''}</button>`).join('')}</div>
    ${r.pending?.length && S.trTab !== 'library' ? `<button type="button" class="tr-revnote" data-trt="library">🆕 ${r.pending.length} new question${r.pending.length > 1 ? 's' : ''} and answer${r.pending.length > 1 ? 's' : ''} from live calls to review →</button>` : ''}</div><div id="trBody"></div>`;
  v.querySelectorAll('[data-trt]').forEach((b) => b.onclick = () => { S.trTab = b.dataset.trt; trStop(); trainerView(v); });
  const box = v.querySelector('#trBody');
  if (S.trTab === 'library') return trLibrary(box, r);
  if (S.trTab === 'audio' && boss) return trAudio(box, r);
  if (S.trTab === 'help') return trHelp(box, r);
  if (S.trTab === 'coach') return trCoach(box, r);
  if (S.trTab === 'newbie') return trNewbie(box, r);
  return trPractice(box, r);
}
const TR_SPACE = {}; let TR_WCTX = null; const TR_MOBILE = /Android|iPhone|iPad/i.test(navigator.userAgent);
const TR_BOT = { talking: false, until: 0, said: [] }; const trBotBusy = () => TR_BOT.talking || Date.now() < TR_BOT.until;
/* is this line just the bot's own voice coming back through the mic? (most of its words are in what the bot said in the last few seconds) */
const trNorm = (t) => ' ' + String(t).toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
/* take the bot's own sentences (heard back through the mic) out of the caller's line */
const trBotStrip = (text) => { const recent = TR_BOT.said.filter((x) => Date.now() - x.at < 8000); if (!recent.length) return text; // only what it said just now
  let t = trNorm(text); const orig = t;
  const parts = recent.flatMap((x) => x.text.split(/[.?!,;]+/)).map(trNorm).filter((c) => c.trim().split(' ').length >= 3).sort((a, b) => b.length - a.length);
  for (const c of parts) while (t.includes(c)) t = t.replace(c, ' ');
  if (t === orig) return text; t = t.replace(/\s+/g, ' ').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; };
/** share of [from, to] when the bot was speaking (+ a short tail for the room echo) */
const trBotShare = (from, to) => { const len = Math.max(1, to - from); let on = 0; for (const x of TR_BOT.spans || []) { const a = Math.max(from, x.from), b = Math.min(to, (x.to || Date.now()) + 500); if (b > a) on += b - a; } return on / len; };
const trBotEcho = (text) => { const live = TR_BOT.said.filter((x) => Date.now() - x.at < 4000); if (!live.length) return false; // only while / just after the bot speaks
  const sw = (t) => String(t).toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter((x) => x.length >= 3 || /^\d+$/.test(x));
  const said = new Set(live.flatMap((x) => sw(x.text))), w = sw(text); if (!w.length) return TR_BOT.talking;
  if (w.length < 3) return TR_BOT.talking && w.every((x) => said.has(x)); // a short bit: only while the bot is still talking
  return w.filter((x) => said.has(x)).length / w.length >= 0.7; };
let TR_STOPFN = null, TR_ONSTOP = null, TR_CUT = () => {}; const H_HOLD = () => !!S.trH?.meHold;
const trUnfocus = () => document.body.classList.remove('tr-focus-on'); const trStop = () => { trUnfocus(); if (TR_STOPFN) { const f = TR_STOPFN; TR_STOPFN = null; f(); const g = TR_ONSTOP; TR_ONSTOP = null; g?.(); } try { speechSynthesis.cancel(); } catch { /* */ } };
/* ----- 🧑‍🏫 Coach: common dispatcher English mistakes (free, rule-based) ----- */
const TR_GRAM = [
  [/\b(will|can|should|must|would|could) (be )?(send|call|check|assign|update|come|go|drop|pick|give|let|tell|ask)ing\b/gi, '$1 $3', 'After “will / can / should”, use the plain verb: “will send”, not “will sending”.'],
  [/\bwhen come\b/gi, 'when one comes', 'Say “when one comes” (or “when I get one”).'],
  [/\bi (just )?check with\b/gi, 'I $1checked with', 'Past tense: say “checked” (you already did it).'],
  [/\bi (just )?(confirm|call|talk|speak) (to|with) the driver\b/gi, 'I $1$2ed $3 the driver', 'Past tense: add “-ed” (you already did it).'],
  [/\bi say\b/gi, 'I said', 'Past tense: “I said”.'],
  [/\bwhat'?s the model of (the )?(vehicle|car)\b/gi, "what's the make and model of the $2", 'Ask for the make and model, with “the”.'],
  [/\b(model|make|color|colour) of (vehicle|car)\b/gi, '$1 of the $2', 'Use “the” before vehicle / car.'],
  [/\bwill (coming|going|reaching|arriving)\b/gi, 'will be $1', '“will be coming” (add “be”).'],
  [/\bhe will reached\b/gi, 'he will reach', 'After “will” use the simple verb: “will reach”.'],
  [/\b(he|she|driver) (come|reach|arrive)\b(?! back)/gi, '$1 is coming', 'Say “he is coming” / “he will be there”.'],
  [/\bdriver are\b/gi, 'driver is', 'One driver → “is”.'],
  [/\bin (\d+) (\d+) minutes\b/gi, 'in $1 to $2 minutes', 'Say “40 to 50 minutes” (add “to”).'],
  [/\bwith flat ?bed\b/gi, 'with a flatbed', 'Say “a flatbed”.'],
  [/\bkindly\b/gi, 'please', 'Americans say “please”, not “kindly”.'],
  [/\bdo the needful\b/gi, 'take care of it', '“Do the needful” is not used in America.'],
  [/\bwhat is your good name\b/gi, 'may I have your name', 'Say “May I have your name?”.'],
  [/\bwhere you are\b\??$/gi, 'where are you?', 'Question order: “Where are you?”.'],
  [/\bwhat you want\b/gi, 'what do you want', 'Question: “What do you want?”.'],
  [/\bplease tell your\b/gi, 'please tell me your', 'Say “tell me your…”.'],
  [/\bwe are not sharing\b/gi, "we can't share", "Say “we can't share”."],
  [/\bsame to same\b/gi, 'exactly the same', '“Same to same” is not English.'],
  [/\bout of station\b/gi, 'out of town', 'Americans say “out of town”.'],
  [/\bpass on the message\b/gi, 'give him the message', 'Simpler: “give him the message”.'],
  [/\bis he coming with (a )?flat ?bed\b/gi, 'is he coming with a flatbed', 'Say “a flatbed”.'],
  [/\bi am going to leave the keys\b/gi, 'you can leave the keys', 'The customer leaves the keys: “you can leave the keys”.'],
  [/^(ok|okay|alright),? (sir|ma'?am)$/gi, 'Okay, sir. Thank you.', 'Add “thank you” – sounds friendlier.'],
];
/** apply the rules: returns { fixed, tips:[why…] } */
function trGrammar(t) {
  let fixed = String(t || '').trim(); const tips = [];
  for (const [re, to, why] of TR_GRAM) { re.lastIndex = 0; if (re.test(fixed)) { re.lastIndex = 0; fixed = fixed.replace(re, to); if (!tips.includes(why)) tips.push(why); } }
  if (fixed) fixed = fixed.charAt(0).toUpperCase() + fixed.slice(1);
  return { fixed, tips };
}
/** cut what the mic caught of the other person's line from the start of an answer ("…do you have a driver" + the answer) */
function trNoEcho(said, other) {
  const sw = trWords(said), qw = trWords(other || ''); if (!qw.length || sw.length < 3) return said; let cut = 0;
  for (let n = Math.min(sw.length - 2, qw.length); n >= 2; n--) { const head = sw.slice(0, n).join(' '); if (qw.slice(-n - 4).join(' ').includes(head)) { cut = n; break; } }
  return cut ? said.trim().split(/\s+/).slice(cut).join(' ') : said;
}
/** is a training line a fair guess for what was heard? Enough of the same important words – never a random line */
const TR_GSTOP = new Set('i me my you your he she it its we they the a an is are was were be been am do does did to of in on at for with and or but so if that this there here what when where how can could would will just like um uh yeah yes no ok okay please hi hello sir maam'.split(' '));
function trGuessOk(heard, t0) {
  if (!t0 || t0.s < 0.3) return false;
  const key = (t) => trWords(trFix(t)).filter((w) => w.length > 2 && !TR_GSTOP.has(w)).map((w) => ({ something: 'any', anything: 'any', job: 'job', ticket: 'job', call: 'job', work: 'job', tow: 'job', car: 'car', vehicle: 'car', truck: 'car', guy: 'driver', man: 'driver', coming: 'come', com: 'come', long: 'time', minute: 'time', late: 'time', eta: 'time', calls: 'job', tickets: 'job', jobs: 'job' }[w] || w).replace(/(ing|ed|s)$/, '')); /* same meaning, same word */
  const h = new Set(key(heard)), k = key(t0.text), same = k.filter((w) => h.has(w)).length;
  return same >= 2 || (same >= 1 && h.size <= 2 && t0.s >= 0.4) || t0.s >= 0.6;
}
/** a live call → new question / answer pairs: what the caller asked and what the dispatcher answered (cleaned up),
    or the app's hint when the dispatcher's words had mistakes. Things the app already knows are left out. */
function trPairsFromCall(log, pool, party) {
  const out = [], cap = (t) => { t = trFix(t).trim(); t = t.charAt(0).toUpperCase() + t.slice(1); return /[.?!]$/.test(t) ? t : t + (/^(can|could|may|what|where|when|how|is|are|do|does|did|will|would|who|which|why)\b/i.test(t) ? '?' : '.'); };
  log.forEach((x, i) => {
    if (x.who !== 'them' || x.ack || x.partial || x.repeatLast || trWords(x.text).length < 3) return;
    if (x.guess) x = { ...x, reply: '' }; /* a guess is not a known answer */
    let me = null; for (let j = i + 1; j < log.length; j++) { const y = log[j]; if (y.who === 'me') { me = y; break; } if (!y.ack && !y.partial) break; } /* the dispatcher's reply before the next question */
    if (me?.bot && (/\brepeat\b|say that again/i.test(me.text)) || (!me && log.some((y) => y.bot) && !x.reply)) { if (trWords(x.text).length >= 5 && /\?\s*$|^(can|could|will|would|do|does|did|is|are|what|where|when|how|why|who|which)\b|\b(can you|could you|please|let me know|i need|i want|tell me)\b/i.test(x.text) && !pool.some((p) => trSim(cap(x.text), p.text) >= 0.72)) out.push({ party, q: cap(x.text), a: '', said: '', hint: '🤖 New question – the bot could not answer, please write the right answer', open: true }); return; }
    if (!me || trWords(me.text).length < 3 || /\brepeat\b|say that again/i.test(me.text)) return;
    const said = trRefine(me.text), h0 = x.reply || me.sugg || '', hint = h0 && !/\brepeat\b|say that again|slower/i.test(h0) ? trRefine(h0) : '';
    const a = trGrammar(me.text).tips.length && hint ? hint : said, q = cap(x.text);
    if (/^(okay|alright|thank you)[,.]? please hold on, let me check( with the driver)?\.?$/i.test(a)) return; if (me.bot && /make and model/i.test(a)) return; // the bot only asked for the car // just the hold line – nothing new
    const known = pool.some((p) => trSim(q, p.text) >= 0.72 && p.reply && trSim(a, p.reply) >= 0.7); if (known) return;
    out.push({ party, q, a, said: said !== a ? said : '', hint: me.bot ? (x.guess || x.unclear || (!x.reply && (!x.match || x.match.s < 0.6)) ? '🤖 New question – the bot was not sure, please write the right answer' : '🤖 The bot answered this – check it') : hint && hint !== a ? hint : '' });
  });
  return out;
}
/** clean up a dispatcher's spoken answer before the app suggests it: grammar fixes, I / contractions, commas, full stop */
function trRefine(t) {
  let x = String(t || '').trim().replace(/\s+/g, ' ');
  if (!x) return x;
  x = trFix(x).replace(/^(uh+|um+|hmm+|so|yeah so|okay so)[, ]+/i, '').replace(/\b(\w+) \1\b/gi, '$1'); // mishearings, fillers, "the the"
  x = trGrammar(x).fixed;
  const C = [[/\bi\b/g, 'I'], [/\bim\b/gi, "I'm"], [/\bive\b/gi, "I've"], [/\bill\b(?= (send|call|check|update|let|ask|give|tell|keep|be))/gi, "I'll"], [/\bdont\b/gi, "don't"], [/\bcant\b/gi, "can't"], [/\bwont\b/gi, "won't"], [/\bdidnt\b/gi, "didn't"], [/\bdoesnt\b/gi, "doesn't"], [/\bisnt\b/gi, "isn't"], [/\bhes\b/gi, "he's"], [/\bthats\b/gi, "that's"], [/\bwhats\b/gi, "what's"], [/\btheres\b/gi, "there's"], [/\byoure\b/gi, "you're"], [/\bok\b/gi, 'okay'], [/\bpls\b|\bplz\b/gi, 'please']];
  for (const [re, to] of C) x = x.replace(re, to);
  x = x.replace(/^(okay|alright|all right|sure|yes|yeah|no problem|no sir|no ma'am|sorry|thank you|thanks|hi|hello)\b(?![,.!?])\s+(?!(about|for|to|that|so|very|much|again)\b)(?=\w)/i, '$1, ');
  x = x.replace(/\b(great|okay|alright)\s+(thanks|thank you)\b/gi, '$1, $2').replace(/\b(the driver|driver)(?:'s)? (number|phone number|phone)\b/gi, "the driver's $2").replace(/\bthe the\b/gi, 'the');
  x = x.replace(/\b(know|driver|now|minutes|sir|ma'am|right away|today|ticket)\s+(I|he|she|we|they|the driver)\s+(will|'ll|am|is|just|can|should)\b/g, '$1, $2 $3'); // join two sentences with a comma
  x = x.replace(/([a-z])\s+(but|so that)\s/gi, '$1, $2 '); // "Alright I just…" → "Alright, I just…"
  x = x.replace(/\b(please hold on)(?![,.!?])\s+(let me)/i, '$1, $2').replace(/\s+([,.!?])/g, '$1');
  x = x.charAt(0).toUpperCase() + x.slice(1);
  if (!/[.?!]$/.test(x)) x += /^(can|could|may|what|where|when|how|is|are|do|does|did|will|would|who|which)\b/i.test(x) ? '?' : '.';
  x = x.replace(/((?:^|[.!?] )(?:(?:alright|okay|ok|sure|thank you|sorry)[,.]? )?(?:what('s| is)|where|when|how|can you|could you|may i|do you|is it|are you)\b[^.?!]*)\.$/i, '$1?'); /* a question ends with ? */
  return x;
}
/** the coach: what you said on real calls → the better way, and practise it 10 times */
function trCoach(box, r) {
  const good = []; for (const d of r.dialogues) if (!d.fromCall) d.lines.forEach((l) => { if (l.who === 'me') good.push(l.text); });
  const items = [];
  for (const x0 of (r.said || []).slice().reverse()) {
    const x = { ...x0, raw: x0.text, text: trFix(x0.text) }; /* mishearing fixes ("just Ameen" → "just a minute") */
    const g = trGrammar(x.text);
    const best = good.map((t) => ({ t, s: trSim(x.text, t) })).sort((a, b) => b.s - a.s)[0];
    const model = best && best.s >= 0.45 && best.s < 0.9 ? best.t : null;
    if (!g.tips.length && !model) continue; // already good
    const better = g.tips.length ? g.fixed : model;
    const dr = r.drills?.[better]; if (dr?.dismissed) continue;
    items.push({ ...x, better, tips: g.tips, model: g.tips.length && model && model !== better ? model : null, done: dr?.done || 0 });
  }
  box.innerHTML = `<div class="card"><h3 style="margin-top:0">🧑‍🏫 Coach – your English on real calls</h3>
    <p class="small muted">Every sentence you said on a call (while holding the 🧑 button) is checked. Fix the mistakes by saying the better sentence <b>10 times</b>.</p>
    ${items.length ? items.slice(0, 40).map((x, i) => `<div class="tr-coach">
      ${x.name ? `<div class="small muted">${esc(x.name)}</div>` : ''}
      <div><span class="small muted">You said:</span> <s class="tr-bad">${esc(x.text)}</s></div>
      <div class="tr-better">✅ Better: <b>${esc(x.better)}</b> <button class="sm ghost" data-say="${esc(x.better)}">🔊</button></div>
      ${x.tips.map((t) => `<div class="small">• ${esc(t)}</div>`).join('')}
      ${x.model ? `<div class="small muted">Even better (from your dialogues): “${esc(x.model)}”</div>` : ''}
      <div class="row" style="gap:.4rem;margin-top:.4rem"><button class="sm" data-drill="${i}">🔁 Practice 10 times ${x.done ? `(${x.done}/10)` : ''}</button>${x.done >= 10 ? '<span class="pill ok">✓ learned</span>' : ''}<button class="sm ghost" data-dis="${i}">🗑 Remove</button></div>
    </div>`).join('') : '<p class="muted">No mistakes found yet. 🎉 Do real calls with the 🧑 button held while you talk – your sentences show up here.</p>'}
    <h3>Practise any sentence</h3><div class="row" style="gap:.4rem;flex-wrap:nowrap"><input id="trOwn" placeholder="Type a sentence to practise 10 times"><button class="secondary" id="trOwnGo">🔁 Start</button></div></div>`;
  box.querySelectorAll('[data-say]').forEach((b) => b.onclick = () => trSpeak(b.dataset.say));
  box.querySelectorAll('[data-drill]').forEach((b) => b.onclick = () => trDrill(items[+b.dataset.drill].better, items[+b.dataset.drill].done, () => trainerView(document.getElementById('view'))));
  box.querySelectorAll('[data-dis]').forEach((b) => b.onclick = () => withBtn(b, async () => { await api('/api/trainer/said', { method: 'POST', body: { remove: [items[+b.dataset.dis].raw || items[+b.dataset.dis].text] } }); trainerView(document.getElementById('view')); }));
  box.querySelector('#trOwnGo').onclick = () => { const t = box.querySelector('#trOwn').value.trim(); if (t) trDrill(trGrammar(t).fixed, 0, () => trainerView(document.getElementById('view'))); };
}
/** say one sentence 10 times: the app says it, you repeat, each good try counts */
function trDrill(text, startAt = 0, onDone, voiceOnly = false) {
  let n = Math.min(startAt, 9), last = null;
  openModal(`<h2>🔁 Say it 10 times</h2>
    <div class="tr-drill-text">${esc(text)}</div>
    <div class="row" style="gap:.4rem;justify-content:center"><button class="sm ghost" id="dSay">🔊 Listen</button><button class="sm ghost" id="dSlow">🐢 Slowly</button></div>
    <div class="tr-drill-count" id="dCount"></div>
    <div id="dRes" class="small" style="min-height:2.6em;text-align:center"></div>
    <button id="dMic" class="tr-me" style="position:static">🎤 Tap and say it</button>
    <div class="row" style="gap:.4rem;margin-top:.5rem;flex-wrap:nowrap;${voiceOnly ? 'display:none' : ''}"><input id="dType" placeholder="…or type it"><button class="secondary" id="dTypeGo">Check</button></div>
    <button class="ghost" id="cx" style="margin-top:.6rem">Close</button>`, (m) => {
    const cnt = m.querySelector('#dCount'), res = m.querySelector('#dRes'), mic = m.querySelector('#dMic');
    const show = () => { cnt.innerHTML = Array.from({ length: 10 }, (_, i) => `<span class="tr-dot2 ${i < n ? 'on' : ''}"></span>`).join('') + `<div><b>${n}/10</b></div>`; };
    const save = () => api('/api/trainer/drill', { method: 'POST', body: { text, done: n } }).catch(() => {});
    const check = (said) => {
      if (n >= 10) return; // already finished
      const sc = Math.round(trSim(said, text) * 100), miss = trMissing(said, text);
      if (sc >= 75) { n++; res.innerHTML = `<span class="ok-t">✓ Good (${sc}%)</span>${n < 10 ? ' – again!' : ''}`; }
      else res.innerHTML = `<span class="bad-t">✗ Try again (${sc}%)</span>${miss.length ? `<br>Say clearly: ${miss.slice(0, 6).map((w) => `<b>${esc(w)}</b>`).join(', ')}` : ''}<br><span class="muted">You said: “${esc(said)}”</span>`;
      show(); save();
      if (n >= 10) { res.innerHTML = '🎉 <b>Excellent! You said it 10 times.</b> Now use it on your next call.'; mic.disabled = true; api('/api/trainer/score', { method: 'POST', body: { score: 100, lines: 10 } }).catch(() => {}); }
      else if (sc < 75) setTimeout(() => trSpeak(text), 300); // let them hear it again
    };
    m.querySelector('#dSay').onclick = () => trSpeak(text); m.querySelector('#dSlow').onclick = () => trSpeak(text, 0.7);
    mic.onclick = () => {
      if (last) { const f = last; last = null; f(); return; }
      mic.textContent = '⏹ Listening… (tap when done)'; let got = '';
      last = trListen((t, fin) => { got = t; res.textContent = t; if (fin) { const f = last; last = null; f?.(); } }, { whole: true, onEnd: () => { last = null; mic.textContent = '🎤 Tap and say it'; if (got) check(got); } });
    };
    const ty = m.querySelector('#dType'); const go = () => { if (ty.value.trim()) { check(ty.value.trim()); ty.value = ''; } };
    m.querySelector('#dTypeGo').onclick = go; ty.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    m.querySelector('#cx').onclick = () => { if (last) { try { last(); } catch { /* */ } } closeModal(); onDone?.(n); };
    show(); trSpeak(text);
  });
}
/* ----- 🎓 Newbie course: built from the rules, dialogues, real calls and learned answers – it grows with them ----- */
const TR_GRAM_LESSONS = [
  ['g-checked', 'I just check with the driver.', 'I just checked with the driver.', 'You already did it → past tense: checked, called, confirmed.'],
  ['g-said', 'I say 40 minutes.', 'I said 40 minutes.', 'Past tense of “say” is “said”.'],
  ['g-willsend', 'I will sending you the ticket.', 'I will send you the ticket.', 'After will / can / should → the plain verb: will send, can check.'],
  ['g-willbe', 'He will coming soon.', 'He will be coming soon.', '“will be + -ing”, or simply “He will come soon.”'],
  ['g-the', 'What is make and model of vehicle?', 'What is the make and model of the vehicle?', 'Use “the” before make, model, vehicle, driver.'],
  ['g-poss', "We can't share driver number.", "We can't share the driver's number.", 'Belongs to the driver → the driver’s number.'],
  ['g-way', 'Driver is on way.', 'The driver is on the way.', '“on the way” – always with “the”.'],
  ['g-hold', 'Thanks for hold.', 'Thank you for holding.', 'Holding (-ing): Thank you for holding.'],
  ['g-minutes', 'He will be there in 40 to 50 minute.', 'He will be there in 40 to 50 minutes.', 'More than one → minutes (with s).'],
  ['g-polite', 'Give me make and model.', 'Can you please tell me the make and model of the vehicle?', 'Ask politely: “Can you please…?”, never an order.'],
];
const trPartyOfRule = (q) => (/\b(driver (is )?(online|free)|ticket|last call|going (home|off)|off duty|dolly|winch)\b/i.test((q.when || '') + ' ' + (q.rule || '')) ? 'driver' : /\bjob id|insurance|motor club\b/i.test((q.when || '') + ' ' + (q.rule || '')) ? 'insurance' : 'client');
function trCourse(r) {
  const G = r.greeting || 'Hi, this is Colonial Towing, how can I help you?', ETA = r.eta || '40 to 50 minutes', st = [];
  const read = (id, title, html) => st.push({ id, kind: 'read', title, html });
  const say = (id, title, text, why) => st.push({ id, kind: 'say', title, text, why });
  const demo = (id, title, party, pass = 60, voice = false, hard = false) => st.push({ id, kind: 'demo', title, party, pass, voice, hard });
  read('intro-what', 'What is dispatching?', `<p>We are the dispatch office for <b>Colonial Towing</b>. Tow trucks pick up broken-down cars and take them to a shop or dealer.</p>
    <p>All day we answer phone calls and help three kinds of people. We give the ETA (when the driver will arrive), send tickets (jobs) to drivers, and solve problems – always calm, polite and in clear English.</p>
    <p>You will learn: the call steps, the <b>golden rules</b>, the sentences we use, English grammar, and then practise on <b>demo calls with the bot</b>.</p>`);
  read('intro-who', 'Who calls us', `<p>🛻 <b>Drivers</b> – our tow truck drivers: “I'm online, any job?”, “The car is not here”, “I need dollies”, “This is my last call”.</p>
    <p>🙋 <b>Customers</b> – the car owners: “Where is my tow truck?”, “How long?”, “Can I leave the keys?”, “Was my tow cancelled?”</p>
    <p>🛡 <b>Insurance / motor clubs</b> (roadside assistance, AAA…): “I'm calling about job ID…”, “What is the ETA?”, “Why is it delayed?”, “Can we assign a ticket to you?”</p>`);
  read('intro-flow', 'How every call goes', `<ol><li><b>Greet</b>: “${esc(G)}” (not for drivers).</li><li><b>Ask the make and model</b> – customers and insurance: we can't find the ticket without it.</li>
    <li><b>Hold</b>: “Please hold on, let me check with the driver.” – never answer right away.</li><li><b>Come back</b>: “Are you there, sir? Thank you for holding.”</li>
    <li><b>Answer</b>: the ETA is usually <b>${esc(ETA)}</b>, or what you found.</li><li><b>Close</b>: “You're welcome. I'll keep you updated.”</li></ol>`);
  read('intro-golden', 'The golden rules (never break these)', `<ul><li>Never share the driver's phone number.</li><li>Always ask the make and model first (customers and insurance).</li><li>Never answer right away – hold and check first.</li>
    <li>The main ETA is <b>${esc(ETA)}</b>. If they hear “14”, say “No sir, forty – four zero.”</li><li>Never invent a job for a driver – read the real ticket on the dashboard.</li><li>If a driver says it's his last call – no new job, thank him.</li>
    <li>Stay calm and say sorry when someone is upset.</li></ul>`);
  // golden sentences – say each 10 times
  say('ph-greet', 'Greeting', G, 'The first thing customers and insurance hear.');
  say('ph-mm', 'Ask the make and model', 'Sure. Can you please tell me the make and model of the vehicle?', 'Always the first question.');
  say('ph-hold', 'Put them on hold', 'Thank you. Please hold on, let me check with the driver.', 'Never answer right away.');
  say('ph-back', 'Coming back from hold', 'Are you there, sir? Thank you for holding.', 'Always when you come back.');
  say('ph-eta', 'Give the ETA', `I just checked with the driver, he will be there in ${ETA}.`, 'Our main ETA.');
  say('ph-number', 'The driver\'s number', "Sorry, we can't share the driver's number, but I can give him any message.", 'Golden rule.');
  demo('demo-basic', 'Demo call: a customer', 'client');
  // every rule (new rules appear here automatically)
  (r.rules || []).forEach((q, i, all) => {
    st.push({ id: 'rule-' + q.id, kind: 'rule', title: 'Rule: ' + (q.rule || '').slice(0, 60), rule: q });
    if (i % 3 === 2 || i === all.length - 1) { const grp = all.slice(i - (i % 3), i + 1); const party = trPartyOfRule(grp[grp.length - 1]); demo('demo-rules-' + grp.map((x) => x.id).join('-').slice(0, 60), `Demo call: ${TR_PARTY[party]}`, party); }
  });
  // grammar
  read('gram-intro', 'English grammar for calls', `<p>Short, simple, polite sentences. The mistakes below are the ones dispatchers make most – you will fix each one and say it 10 times.</p>
    <ul>${TR_GRAM.map((g) => `<li>${esc(g[2])}</li>`).join('')}</ul>`);
  TR_GRAM_LESSONS.forEach(([id, wrong, right, why]) => st.push({ id, kind: 'say', title: 'Grammar: ' + why.split(/[:→.]/)[0], text: right, wrong, why }));
  demo('demo-grammar', 'Demo call: speak with good grammar', 'client', 65);
  // dialogues per party, oldest first so new ones become new steps at the end of each part
  for (const party of ['driver', 'client', 'insurance']) {
    const ds = r.dialogues.filter((d) => d.party === party && !d.practiceOnly && !(d.fromCall && !d.reviewed)).sort((a, b) => (a.at || 0) - (b.at || 0));
    for (let k = 0; k < ds.length; k += 4) { const chunk = ds.slice(k, k + 4); st.push({ id: 'dlg-' + party + '-' + chunk.map((d) => d.id).join('-'), kind: 'dialogues', title: `${TR_PARTY[party]} calls ${k / 4 + 1}`, party, ds: chunk }); }
    if (ds.length) demo('demo-party-' + party, `Demo call: ${TR_PARTY[party]}`, party, 65);
  }
  // good / corrected answers from everyone's bot calls – new ones become new steps
  for (const party of ['driver', 'client', 'insurance']) {
    const bl = (r.botLearn || []).filter((d) => d.party === party).slice().reverse();
    for (let k = 0; k < bl.length; k += 5) { const chunk = bl.slice(k, k + 5); st.push({ id: 'dlg-bot-' + chunk.map((d) => d.id).join('-'), kind: 'dialogues', title: `Good answers from bot calls – ${TR_PARTY[party]} ${k / 5 + 1}`, party, ds: chunk.map((d) => ({ ...d, title: d.title.replace(/^🤖 /, '🤖 Bot call: ') })) }); }
  }
  demo('demo-voice', 'Voice-only call (hints allowed)', null, 65, true);
  for (let k = 1; k <= 3; k++) demo('exam-' + k, `🔥 Final test ${k}/3 – hard: voice only, no hints, no text`, null, 70, true, true);
  st.push({ id: 'rapid', kind: 'rapid', title: '⚡ Rapid fire – 10 random questions, answer fast', pass: 70 });
  return st;
}
function trNewbie(box, r) {
  const steps = trCourse(r), C = r.course || { steps: {}, dlg: [] }, boss = S.me.role === 'owner' || S.me.role === 'admin';
  /** success score: course progress, demo / exam scores, practice average */
  const scoreOf = (c, practice) => { const done = steps.filter((s0) => (s0.kind === 'dialogues' ? s0.ds.every((d) => (c.dlg || []).includes(d.id)) : !!c.steps?.[s0.id])).length;
    const demos = steps.filter((s0) => s0.kind === 'demo' && c.steps?.[s0.id]).map((s0) => c.steps[s0.id].score), exams = steps.filter((s0) => (/^exam-/.test(s0.id) || s0.id === 'rapid') && c.steps?.[s0.id]).map((s0) => c.steps[s0.id].score);
    const avg = (a) => (a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null), pc = Math.round((done / steps.length) * 100);
    const parts = [pc, avg(demos), avg(exams)].filter((x) => x != null); /* success = course progress + demo calls + final exam */ return { done, pc, demo: avg(demos), exam: avg(exams), practice: practice?.avg ?? null, total: Math.round(parts.reduce((x, y) => x + y, 0) / parts.length) }; };
  const scoreHtml = (x) => `<div class="tr-score"><div><b>${x.total}%</b><span>Success</span></div><div><b>${x.pc}%</b><span>Course</span></div><div><b>${x.demo ?? '–'}${x.demo != null ? '%' : ''}</b><span>Demo calls</span></div><div><b>${x.exam ?? '–'}${x.exam != null ? '%' : ''}</b><span>Final exam</span></div><div><b>${x.practice ?? '–'}${x.practice != null ? '%' : ''}</b><span>Practice</span></div></div>`;
  if (boss) { S.trBossBox = () => { const nb = new Set((r.coursePeople || []).map((p) => p.username)); return `<div class="card"><h3 style="margin-top:0">👥 Who takes the course</h3><p class="small muted" style="margin:.2rem 0 .4rem">Only the people you tick see the 🎓 Newbie course (and get the English trainer).</p><div class="row" style="gap:.4rem;flex-wrap:wrap">${(r.staff || []).map((u) => `<label class="chip-btn ${nb.has(u.username) ? 'on' : ''}" style="cursor:pointer"><input type="checkbox" data-nb="${esc(u.username)}" ${nb.has(u.username) ? 'checked' : ''} style="display:none">${esc(u.name)}</label>`).join('')}</div></div>`; }; }
  const isDone = (s0, c = C) => (s0.kind === 'dialogues' ? s0.ds.every((d) => (c.dlg || []).includes(d.id)) : !!c.steps?.[s0.id]);
  const cur = steps.findIndex((s0) => !isDone(s0)), done = steps.filter((s0) => isDone(s0)).length, pct = Math.round((done / steps.length) * 100);
  const icon = { read: '📖', say: '🔁', rule: '📏', demo: '📞', dialogues: '💬', rapid: '⚡' };
  const H0 = C.hist || {}, tries = (id) => H0[id] || [], when = (t) => new Date(t).toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const allTries = Object.entries(H0).flatMap(([id, xs]) => xs.map((x) => ({ ...x, id }))).sort((a, b) => b.at - a.at);
  const titleOf = (id) => steps.find((s0) => s0.id === id)?.title || id;
  const mark = async (step, score) => { await api('/api/trainer/course', { method: 'POST', body: { step, score } }); trainerView(document.getElementById('view')); };
  box.innerHTML = `${boss ? S.trBossBox() : ''}<div class="card"><div class="row between"><h3 style="margin:0">🎓 Newbie course</h3><span class="small muted">${done}/${steps.length} steps · ${pct}%</span></div>
      ${r.isNewbie ? scoreHtml(scoreOf(C, r.me)) : boss ? '<p class="small muted" style="margin:.3rem 0 0">👁 You can open every step to check it – nothing you do here is counted.</p>' : ''}
      <div class="tr-bar"><span style="width:${pct}%"></span></div>
      <p class="small muted" style="margin:.4rem 0 0">Step by step: what dispatching is, the rules, the sentences, English grammar and demo calls. Steps open one after another – you can't skip. Sentences must be said <b>10 times</b>. New rules and dialogues are added to the course automatically.</p>
      ${cur === -1 ? '<p><b>🎉 Course complete!</b> Keep practising with 📞 Call with bot.</p>' : ''}</div>
    ${boss && r.coursePeople?.length ? `<div class="card"><h3 style="margin-top:0">👀 Newbies' progress and success score</h3>${r.coursePeople.map((p) => { const x = scoreOf(p, p.practice), at = steps.find((s0) => !isDone(s0, p)); return `<div style="padding:.45rem 0;border-bottom:1px solid #eef2f0"><div class="row between"><span><b>${esc(p.name)}</b> <span class="small muted">${x.done}/${steps.length} · ${at ? 'now: ' + esc(at.title) : '✅ finished'}</span></span>${S.me.role === 'owner' && x.done ? `<button class="sm ghost" data-reset="${esc(p.username)}">↺ Restart</button>` : ''}</div>${scoreHtml(x)}${(() => { const t = Object.entries(p.hist || {}).flatMap(([id, xs]) => xs.map((y) => ({ ...y, id }))).sort((a, b) => b.at - a.at).slice(0, 5); return t.length ? `<div class="small muted" style="margin-top:.3rem">Last tries: ${t.map((y) => `${y.passed ? '✅' : '❌'} ${esc(titleOf(y.id).replace(/^Demo call: |^🔥 /, ''))} <b>${y.score}%</b>${y.note ? ' (📝 no sound)' : ''}`).join(' · ')}${p.restarts ? ` · ↺ restarted ${p.restarts}×` : ''}</div>` : ''; })()}</div>`; }).join('')}</div>` : ''}
    <div class="card tr-steps">${steps.map((s0, i) => { const ok = isDone(s0), open = boss || i <= cur || ok || cur === -1;
      return `<button type="button" class="tr-step ${ok ? 'done' : i === cur ? 'now' : ''}" data-step="${i}" ${open ? '' : 'disabled'}><span>${ok ? '✅' : open ? icon[s0.kind] : '🔒'}</span><span>${i + 1}. ${esc(s0.title)}</span>${tries(s0.id).length ? `<span class="small muted">${s0.kind === 'demo' ? `best ${Math.max(...tries(s0.id).map((x) => x.score))}% · ` : ''}${tries(s0.id).length} ${tries(s0.id).length === 1 ? 'try' : 'tries'}</span>` : ''}${boss && !r.isNewbie ? '<span class="small muted">👁</span>' : ''}</button>`; }).join('')}</div>
    ${r.isNewbie ? `<div class="card"><h3 style="margin-top:0">📈 My score history</h3>${allTries.length ? allTries.slice(0, 25).map((x) => `<div class="row between small" style="padding:.2rem 0;border-bottom:1px solid #eef2f0"><span>${x.passed ? '✅' : '❌'} ${esc(titleOf(x.id))}${x.note ? ` <span class="muted">(${esc(x.note)})</span>` : ''}</span><span><b>${x.score}%</b> · ${when(x.at)}</span></div>`).join('') : '<p class="small muted">Your tries will show here.</p>'}
      <p class="small muted" style="margin:.6rem 0 .3rem">You can redo any finished step as often as you like – tap it. Every try is saved here.</p>
      ${done ? '<button class="secondary" id="nRestart">↺ Retake the whole course</button>' : ''}</div>` : ''}`;
  box.querySelectorAll('[data-nb]').forEach((cb) => cb.onchange = async () => { const list = [...box.querySelectorAll('[data-nb]')].filter((x) => x.checked).map((x) => x.dataset.nb); await api('/api/trainer/newbies', { method: 'PUT', body: { newbies: list } }); toast('Saved'); trainerView(document.getElementById('view')); });
  box.querySelector('#nRestart')?.addEventListener('click', (e) => withBtn(e.target, async () => { if (!confirm('Start the whole course again? Your score history is kept.')) return; await api('/api/trainer/course', { method: 'POST', body: { restart: true } }); trainerView(document.getElementById('view')); }));
  box.querySelectorAll('[data-reset]').forEach((b) => b.onclick = () => withBtn(b, async () => { if (!confirm('Start the course again for this person?')) return; await api('/api/trainer/course', { method: 'POST', body: { reset: true, username: b.dataset.reset } }); trainerView(document.getElementById('view')); }));
  box.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => {
    const i = +b.dataset.step, s0 = steps[i], preview = boss && !r.isNewbie; // owner / admin only check the steps
    if (s0.kind === 'rapid') return trRapid(r, { onDone: (avg, right) => { if (preview) return; const passed = avg >= s0.pass;
      api('/api/trainer/course', { method: 'POST', body: { step: s0.id, score: avg, passed, note: `${right}/10 right` } }).catch(() => {}); toast(passed ? `✅ Passed with ${avg}%` : `${avg}% – you need ${s0.pass}%. Try again – new questions every time.`, !passed); }, after: () => trainerView(document.getElementById('view')) });
    if (s0.kind === 'demo') {
      const tries = { n: 0 };
      const go = () => trBotCall(r, null, s0.voice, { party: s0.party, hard: s0.hard, onDone: (avg, complete, info = {}) => { tries.n++; if (preview) return;
        const passed = complete && avg >= s0.pass;
        api('/api/trainer/course', { method: 'POST', body: { step: s0.id, score: complete ? avg : Math.min(avg, s0.pass - 1), passed, note: info.textShown ? 'words shown – no sound' : '' } }).catch(() => {}); /* every try goes in the history */
        if (passed) toast(`✅ Passed with ${avg}%`); else toast(complete ? `${avg}% – you need ${s0.pass}%. Try again.` : 'Finish the whole call to pass this step.', true); }, after: () => trainerView(document.getElementById('view')) });
      return go();
    }
    if (s0.kind === 'say' || s0.kind === 'rule') {
      const text = s0.kind === 'rule' ? s0.rule.say : s0.text;
      openModal(`<h2>${icon[s0.kind]} ${esc(s0.title)}</h2>
        ${s0.kind === 'rule' ? `<div class="tr-rule"><b>📏 ${esc(s0.rule.rule)}</b>${s0.rule.when ? `<div class="small muted">When they say: ${esc(s0.rule.when)}</div>` : ''}</div>` : ''}
        ${s0.wrong ? `<p>❌ <s>${esc(s0.wrong)}</s><br>✅ <b>${esc(s0.text)}</b></p>` : ''}
        ${s0.why ? `<p class="small muted">${esc(s0.why)}</p>` : ''}
        ${text ? `<p>Say this <b>10 times</b>:</p><div class="tr-drill-text">${esc(text)}</div>` : ''}
        <div class="row" style="gap:.4rem;margin-top:.6rem">${text ? `<button id="nGo">🔁 Start – say it 10 times</button>` : `<button id="nOk">✓ I understand</button>`}<button class="ghost" id="cx">Close</button></div>`, (m) => {
        m.querySelector('#cx').onclick = closeModal;
        m.querySelector('#nOk')?.addEventListener('click', () => { closeModal(); if (!preview) mark(s0.id); });
        m.querySelector('#nGo')?.addEventListener('click', () => { closeModal(); trDrill(text, 0, (n) => { if (n >= 10 && !preview) mark(s0.id); else if (n < 10) toast(`${n}/10 – you need all 10 to finish this step`, true); }, !boss); });
      });
      return;
    }
    // read / dialogues: must stay on the page a little before "I've read it" works
    const body = s0.kind === 'read' ? s0.html : s0.ds.map((d) => `<div class="tr-dlg"><b>${esc(d.title)}</b>${d.situation ? `<div class="small muted">${esc(d.situation)}</div>` : ''}${d.lines.map((l) => `<div class="tr-msg ${l.who}"><span class="small muted">${l.who === 'me' ? '🧑 Dispatcher' : esc(TR_PARTY[d.party])}</span><br>${esc(l.who === 'me' ? trRefine(l.text) : l.text)} ${l.who === 'me' ? `<button class="sm ghost" data-say="${esc(trRefine(l.text))}">🔊</button>` : ''}</div>`).join('')}</div>`).join('');
    const wait = s0.kind === 'read' ? 8 : 6 * s0.ds.length;
    openModal(`<h2>${icon[s0.kind]} ${esc(s0.title)}</h2><div class="tr-read">${body}</div>
      <div class="row" style="gap:.4rem;margin-top:.6rem"><button id="nRead" disabled>⏳ Read first…</button><button class="ghost" id="cx">Close</button></div>`, (m) => {
      m.querySelectorAll('[data-say]').forEach((x) => x.onclick = () => trSpeak(x.dataset.say));
      m.querySelector('#cx').onclick = closeModal; const btn = m.querySelector('#nRead'); let t = preview ? 0 : wait;
      const tick = () => { if (!document.body.contains(btn)) return; if (t <= 0) { btn.disabled = false; btn.textContent = '✓ I have read it'; return; } btn.textContent = `⏳ Read first… ${t}s`; t--; setTimeout(tick, 1000); }; tick();
      btn.onclick = () => withBtn(btn, async () => { closeModal(); if (preview) return; if (s0.kind === 'dialogues') { await api('/api/trainer/course', { method: 'POST', body: { dlg: s0.ds.map((d) => d.id) } }); trainerView(document.getElementById('view')); } else mark(s0.id); });
    });
  });
}
/* ----- ⚡ Rapid fire: 10 random questions, a few seconds each, results and the right answers only at the end ----- */
let TR_RAPID_BANK = 90; /* seconds for all 10 answers together (owner / admin can change it) – fast answers leave more time for the hard ones */
function trRapidPool(r) {
  const out = [], seen = new Set();
  for (const d of r.dialogues.concat(trGenScenarios(r), r.botLearn || [])) {
    if (d.practiceOnly || (d.fromCall && !d.reviewed)) continue;
    d.lines.forEach((l, i) => { const n = d.lines[i + 1];
      if (l.who !== 'them' || !n || n.who !== 'me' || trWords(l.text).length < 3 || trWords(n.text).length < 3) return;
      const key = l.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (seen.has(key)) return; seen.add(key);
      const want = trRefine(trPref(r, n.hint || n.text));
      out.push({ key, party: d.party, q: l.text, want, accepted: [want, n.text, ...(n.hint ? [n.hint] : []), ...((r.alts || {})[n.text] || []), ...((r.alts || {})[want] || []), ...((r.accept || {})[n.text] || []), ...((r.accept || {})[want] || [])] });
    });
  }
  return out;
}
function trRapid(r, opts = {}) {
  TR_RAPID_BANK = r.rapidSecs || 90;
  const pool = trRapidPool(r); if (pool.length < 10) { toast('Not enough dialogues yet for a rapid test', true); return; }
  const LS = 'trRapidSeen:' + S.me.username, old = new Set(JSON.parse(localStorage.getItem(LS) || '[]'));
  const fresh = pool.filter((x) => !old.has(x.key)), base = fresh.length >= 10 ? fresh : pool; // new questions every time
  const Q = base.slice().sort(() => Math.random() - 0.5).slice(0, 10);
  localStorage.setItem(LS, JSON.stringify([...old, ...Q.map((x) => x.key)].slice(-Math.max(10, pool.length - 10))));
  const R = { i: -1, ans: [], timer: null, left: TR_RAPID_BANK, stop: null, got: '' };
  const ov = document.createElement('div'); ov.className = 'tr-focus tr-rapid'; document.body.appendChild(ov); document.body.classList.add('tr-focus-on');
  const close = () => { clearInterval(R.timer); try { R.stop?.(); } catch { /* */ } try { speechSynthesis.cancel(); } catch { /* */ } ov.remove(); document.body.classList.remove('tr-focus-on'); opts.after?.(); };
  const score = (x, said) => { if (!said) return 0; let sc = Math.round(Math.max(...x.accepted.map((a) => trSim(said, a))) * 100);
    if (x.party !== 'driver' && /\b(make|model)\b/i.test(said) && /\b(make|model|vehicle|car)\b/i.test(x.want)) sc = Math.max(sc, 85);
    if (/\b(hold on|let me check)\b/i.test(said) && /\b(hold on|let me check)\b/i.test(x.want)) sc = Math.max(sc, 80); return sc; };
  const next = () => {
    clearInterval(R.timer); try { R.stop?.(); } catch { /* */ } R.stop = null;
    if (R.i >= 0) { const said = trNoEcho(trFix(R.got.trim()), Q[R.i].q); R.ans.push({ said, sc: score(Q[R.i], said) }); }
    R.i++; R.got = ''; if (R.i >= Q.length) return results();
    if (R.left <= 0) { while (R.ans.length < Q.length) R.ans.push({ said: '', sc: 0, out: true }); return results(); } /* the time bank is empty – the rest count as not answered */
    const x = Q[R.i];
    ov.innerHTML = `<div class="tr-f-in"><div class="tr-f-top"><div class="row between"><b>⚡ Rapid fire</b><span class="small">${R.i + 1} / ${Q.length}</span><button class="sm ghost" id="rqX">✕</button></div><div class="tr-bar"><span id="rqBar" style="width:${(R.left / TR_RAPID_BANK) * 100}%"></span></div></div>
      <div class="tr-f-mid"><div class="tr-rq-who">${TR_PARTY[x.party]} says:</div><div class="tr-rq-q">“${esc(x.q)}”</div><div class="tr-rq-time"><b id="rqT">${R.left}</b>s <span class="small muted">left for all ${Q.length - R.i} answers</span></div><div class="tr-livetext me" id="rqLive"></div></div>
      <div class="tr-f-bot"><button type="button" id="rqMic" class="tr-me">🎤 Tap and answer</button><div class="row" style="gap:.4rem;margin-top:.4rem"><input id="rqType" placeholder="…or type and press Enter" style="flex:1"><button class="sm secondary" id="rqNext">Next ➜</button></div></div></div>`;
    ov.querySelector('#rqX').onclick = () => { if (confirm('Stop the rapid test?')) close(); };
    const done = () => { clearInterval(R.timer); if (R.stop) { const f = R.stop; R.stop = null; mic.textContent = '⏳ …'; try { f(); } catch { /* */ } setTimeout(next, 900); } else next(); }; /* clock stops – the saved seconds stay for the next answers */
    ov.querySelector('#rqNext').onclick = () => { if (!R.got) R.got = ov.querySelector('#rqType').value; done(); };
    const ty = ov.querySelector('#rqType'); ty.onkeydown = (e) => { if (e.key === 'Enter') { R.got = ty.value; next(); } };
    const mic = ov.querySelector('#rqMic'), live = ov.querySelector('#rqLive');
    const listen = () => { if (R.stop) return; mic.classList.add('on'); mic.textContent = '🎤 Listening… tap when done';
      R.stop = trListen((t) => { R.got = t; live.textContent = '🧑 ' + t; }, { continuous: true, whole: true }); };
    mic.onclick = () => { if (R.stop) done(); else listen(); }; /* the last words come in after the mic stops */
    const myQ = R.i; mic.textContent = '🔊 Listen to the question…'; mic.disabled = true;
    const go = () => { if (R.i !== myQ || R.started) return; R.started = true; mic.disabled = false; mic.textContent = '🎤 Tap and answer'; setTimeout(() => { if (R.i === myQ && !R.stop && !R.got) listen(); }, 350); startClock(); }; /* mic and clock only after the bot has finished speaking – it must not hear the bot */
    R.started = false; trSpeak(x.q, 1.0, () => go(), () => go());
    const startClock = () => R.timer = setInterval(() => { R.left--; const t = ov.querySelector('#rqT'), b = ov.querySelector('#rqBar'); if (t) t.textContent = R.left; if (b) b.style.width = (R.left / TR_RAPID_BANK) * 100 + '%'; if (t && R.left <= 10) t.parentElement.classList.add('low');
      if (R.left <= 0) { clearInterval(R.timer); const f = R.stop; R.stop = null; try { f?.(); } catch { /* */ } setTimeout(next, 700); } }, 1000);
  };
  const noEcho = (said, q) => { /* anything the mic still caught of the question is cut off the start of the answer */
    const sw = trWords(said), qw = trWords(q); let cut = 0;
    for (let n = Math.min(sw.length - 1, qw.length); n >= 2; n--) { const head = sw.slice(0, n).join(' '); if (qw.join(' ').endsWith(head) || qw.slice(-n - 3).join(' ').includes(head)) { cut = n; break; } }
    return cut ? said.split(/\s+/).slice(cut).join(' ') : said; };
  const results = () => {
    const avg = Math.round(R.ans.reduce((a, b) => a + b.sc, 0) / R.ans.length), right = R.ans.filter((a) => a.sc >= 50).length;
    opts.onDone?.(avg, right);
    api('/api/trainer/score', { method: 'POST', body: { score: avg, lines: R.ans.length } }).catch(() => {});
    const weak = R.ans.map((a, k) => (a.sc < 50 && a.said ? a.said : null)).filter(Boolean); if (weak.length) api('/api/trainer/said', { method: 'POST', body: { lines: weak } }).catch(() => {}); /* weak answers → Coach */
    ov.innerHTML = `<div class="tr-f-in"><div class="tr-f-top"><div class="row between"><b>⚡ Rapid fire – results</b><button class="sm ghost" id="rqX">✕</button></div></div>
      <div class="tr-f-mid tr-log"><div class="tr-score"><div><b>${avg}%</b><span>Score</span></div><div><b>${right}/${R.ans.length}</b><span>Right</span></div></div>
      ${Q.map((x, k) => { const a = R.ans[k], ok = a.sc >= 50, g = a.said ? trGrammar(a.said) : { tips: [] }, miss = a.said ? trMissing(a.said, x.want) : [];
        return `<div class="tr-fb ${ok ? 'ok' : 'bad'}" style="text-align:left"><div class="small muted">${k + 1}. ${TR_PARTY[x.party]}: “${esc(x.q)}”</div>
          <div>${ok ? '✓' : '✗'} <b>${a.sc}%</b> – you said: ${a.said ? `“${esc(a.said)}”` : `<i>${a.out ? 'not reached – the time ran out' : 'nothing (time ran out)'}</i>`}</div>
          ${ok && a.sc >= 85 ? '' : `<div>✅ Correct answer: <b>${esc(x.want)}</b> <button class="sm ghost" data-say="${esc(x.want)}">🔊</button></div>`}
          ${miss.length && !ok ? `<div class="small">💡 Hint: use the words <b>${esc(miss.slice(0, 5).join(', '))}</b></div>` : ''}${g.tips.length ? `<div class="small">✏️ ${esc(g.tips.join(' '))}</div>` : ''}</div>`; }).join('')}</div>
      <div class="tr-f-bot"><button id="rqAgain" class="tr-me" style="position:static">⚡ New rapid test (new questions)</button><button class="secondary" id="rqClose" style="width:100%;margin-top:.4rem">Close</button></div></div>`;
    ov.querySelectorAll('[data-say]').forEach((b) => b.onclick = () => trSpeak(b.dataset.say));
    ov.querySelector('#rqX').onclick = close; ov.querySelector('#rqClose').onclick = close;
    ov.querySelector('#rqAgain').onclick = () => { ov.remove(); document.body.classList.remove('tr-focus-on'); trRapid(r, opts); };
  };
  ov.innerHTML = `<div class="tr-f-in"><div class="tr-f-mid" style="text-align:center;padding-top:3rem"><h2>⚡ Rapid fire</h2><p>10 quick questions from drivers, customers and insurance.<br>You have <b>${TR_RAPID_BANK} seconds for all 10 answers</b>.<br>The clock runs only while you answer (not while the question is read).<br>Answer fast and press <b>Next ➜</b> – the seconds you save are kept for the harder questions.<br>The mic opens by itself after each question.<br>Results and the right answers come at the end.</p><button id="rqGo" class="tr-me" style="position:static">▶ Start</button><button class="secondary" id="rqX" style="width:100%;margin-top:.5rem">Cancel</button></div></div>`;
  ov.querySelector('#rqX').onclick = close; ov.querySelector('#rqGo').onclick = () => next();
}
/* ----- 📞 Call with bot: a random driver / customer / insurance call in focus mode; feedback after every answer ----- */
/** the answer the team prefers for a suggestion (after a 👎 "mine is better") */
const trPref = (r, t) => { const p = t && r.prefer?.[t]; return p && trWords(p).length >= 4 ? p : t; }; /* one step only, and never a cut-off answer */
async function trVote(r, suggested, better, accept, context, party, learnOnly, fromBot) {
  if (better) better = trRefine(better); // learn the cleaned-up version
  const res = await api('/api/trainer/prefer', { method: 'POST', body: { suggested, better, accept, context, party, learnOnly, fromBot } });
  if (res.review) { toast('📨 Sent to the owner / admin – once approved, the app will use your answer'); return; }
  if (!accept && context && party) { let d = r.dialogues.find((x) => x.learned && x.party === party); if (!d) r.dialogues.push(d = { id: 'tmp', party, title: '🧠 Learned', learned: true, lines: [] }); d.lines.push({ who: 'them', text: context }, { who: 'me', text: better }); } // use it right away
  r.prefer = res.prefer; if (!accept && !learnOnly) { r.alts = r.alts || {}; (r.alts[suggested] = r.alts[suggested] || []).push(better); }
  toast(accept ? '👍 Thanks – the app will keep suggesting this' : '👎 Learned – your answer is now the first suggestion (the old one stays as another option)');
}
/** the model answer for a dialogue line: on a real call, the app's hint when the dispatcher's own words had mistakes */
const trModel = (r, l) => trRefine(trPref(r, l.hint && trGrammar(l.text).tips.length ? l.hint : l.text));
const trPick = (a) => a[Math.floor(Math.random() * a.length)];
const TR_CARLIST = ['Toyota Camry', 'Honda Civic', 'Honda Accord', 'Nissan Altima', 'Nissan Rogue', 'Ford F-150', 'Ford Explorer', 'Chevy Malibu', 'Chevy Silverado', 'Jeep Grand Cherokee', 'Jeep Wrangler', 'Hyundai Elantra', 'Kia Sorento', 'Toyota RAV4', 'Toyota Highlander', 'Dodge Charger', 'Tesla Model 3', 'BMW X5', 'Subaru Outback', 'GMC Sierra'];
const TR_COLORS = ['white', 'black', 'silver', 'gray', 'red', 'blue', 'dark green', 'gold'];
const trCar = () => `${trPick(TR_COLORS)} ${trPick(TR_CARLIST)}`;
/** made-up calls from the scenarios you described – different names, cars, job IDs every time */
function trGenScenarios(r) {
  const ETA = r.eta || '40 to 50 minutes', G = r.greeting || 'Hi, this is Colonial Towing, how can I help you?';
  const name = trPick(['John', 'Sarah', 'Mike', 'Lisa', 'David', 'Emily', 'Chris', 'Jessica']), club = trPick(['roadside assistance', 'the motor club', 'Allstate roadside', 'Geico roadside', 'AAA']);
  const job = String(Math.floor(10000000 + Math.random() * 89999999)), hrs = trPick(['two', 'three', 'almost three', 'over two']), city = trPick(['Houston', 'Dallas', 'Austin', 'San Antonio', 'Katy', 'Pasadena']);
  const L = (...a) => a.map((t, i) => ({ who: i % 2 ? 'me' : 'them', text: t }));
  return [
    { id: 'gen-ins-eta', gen: true, party: 'insurance', title: 'Insurance asks the ETA and why it is delayed', situation: 'Motor club checks on a job that is running late.', lines: [{ who: 'me', text: G }, ...L(
      `Hi, this is ${name} from ${club}. I'm checking on the ETA for job ID ${job}.`, 'Sure. Can you please tell me the make and model of the vehicle?',
      `It's a ${trCar()}.`, 'Thank you. Please hold on, let me check with the driver.',
      'Okay.', `Are you there? Thank you for holding. I just checked with the driver, he will be there in ${ETA}.`,
      `Why has there been a delay? The customer has been waiting for ${hrs} hours.`, `I'm really sorry for the delay. The driver had a lot of calls today, but this job is next. He will be there in ${ETA}.`,
      'Okay, please update the ETA in the system.', "Sure, I'm updating it right now. Thank you for calling.")] },
    { id: 'gen-ins-assign', gen: true, party: 'insurance', title: 'Surprise: insurance wants to assign a new ticket', situation: 'Motor club asks if you have a driver available for a new job.', lines: [{ who: 'me', text: G }, ...L(
      `Hi, this is ${name} from ${club}. We have a ticket in ${city}. Do you have a driver available? Can we assign it to you guys?`, 'Sure. Can you please tell me the make and model of the vehicle and the pickup location?',
      `It's a ${trCar()}, broken down near ${city}, going to the dealer.`, 'Thank you. Please hold on, let me check with my drivers.',
      'Okay.', `Are you there? Thank you for holding. Yes, we can take it. The ETA will be ${ETA}.`,
      "Great, I'm assigning it to you now.", "Thank you. Please send it over, and I'll dispatch the driver right away.")] },
    { id: 'gen-ins-nodriver', gen: true, party: 'insurance', title: 'Surprise: new ticket but the area is far', situation: 'Motor club asks to assign a job far away – check before you accept.', lines: [{ who: 'me', text: G }, ...L(
      `Hi, it's ${name} from ${club}. Can you take a tow in ${city} right now?`, 'Sure. Can you please tell me the pickup location and the make and model of the vehicle?',
      `It's a ${trCar()} at a gas station in ${city}.`, 'Thank you. Please hold on, let me check if a driver is available.',
      'Sure.', `Are you there? Thank you for holding. Yes, I have a driver. The ETA will be ${ETA}.`)] },
    { id: 'gen-cust-delay', gen: true, party: 'client', title: 'Customer: why is it taking so long?', situation: 'Upset customer, waiting a long time.', lines: [{ who: 'me', text: G }, ...L(
      `I've been waiting for ${hrs} hours. Why is it taking so long?`, "I'm really sorry for the wait. Can you please tell me the make and model of the vehicle?",
      `It's a ${trCar()}.`, 'Thank you. Please hold on, let me check with the driver.',
      'Okay.', `Are you there, sir? Thank you for holding. I just checked with the driver, he will be there in ${ETA}.`,
      'Can you give me his number?', "Sorry, we can't share the driver's number, but I can give him any message, and he'll call you when he's close.")] },
  ];
}
function trBotCall(r, again, voice = !!S.trBotVoice, opts = {}) {
  const ds = r.dialogues.filter((d) => !(d.fromCall && !d.reviewed) && !d.learned && !d.approved && d.lines.some((l) => l.who === 'me') && d.lines.some((l) => l.who === 'them')).concat(trGenScenarios(r)).filter((d) => !opts.party || d.party === opts.party); // dialogues, real calls (with their hints), learned answers, bot logs, made-up scenarios
  if (!ds.length) return toast('Add some dialogues first', true);
  // weak scenarios come back more often; never-tried ones are likely too
  const st = r.botStats || {}, wgt = (x) => (st[x.id] ? Math.max(10, 110 - st[x.id].avg) : 80) * (x.fromCall || x.learned ? 1.6 : 1); // real calls come up more often
  let d = again; if (!d) { let tot = ds.reduce((a, x) => a + wgt(x), 0), roll = Math.random() * tot; d = ds.find((x) => (roll -= wgt(x)) <= 0) || ds[0]; }
  // a different car every call – the bot only says it when asked
  const car = trCar(); d = { ...d, lines: d.lines.map((l) => (l.who === 'them' && TR_CARS.test(l.text) && trWords(l.text).length <= 9 ? { ...l, text: `It's a ${car}.`, car: true } : l)) };
  { const f = d.lines.findIndex((l) => l.who === 'them'); if (f > 0) d = { ...d, lines: d.lines.slice(f) }; } // the caller speaks first
  if (opts.hard) voice = true;
  const B = { d, i: 0, log: [], scores: [], weak: [], listening: null, heard: '', speak: voice || !!S.trBotSpeak, voice, hard: !!opts.hard };
  const who = TR_PARTY[d.party];
  const ov = document.createElement('div'); ov.className = 'tr-focus'; document.body.appendChild(ov); document.body.classList.add('tr-focus-on');
  const close = () => { try { B.listening?.(); } catch { /* */ } try { speechSynthesis.cancel(); } catch { /* */ } ov.remove(); trUnfocus(); };
  const mineAt = () => { let k = B.i; while (k < d.lines.length && d.lines[k].who === 'them') k++; return k < d.lines.length ? k : -1; };
  const themNow = () => { const k = mineAt(); const lines = []; for (let j = B.i; j < (k === -1 ? d.lines.length : k); j++) lines.push(d.lines[j].text); return lines; };
  const paint = () => {
    const k = mineAt(), done = k === -1, them = themNow();
    const avg = B.scores.length ? Math.round(B.scores.reduce((a, b) => a + b, 0) / B.scores.length) : 0;
    ov.innerHTML = `<div class="tr-f-in">
      <div class="tr-f-top">
        <div class="row between" style="flex-wrap:nowrap;gap:.5rem"><b>📞 Call with ${esc(who)} <span class="small muted">(bot${B.hard ? ' · 🔥 hard test' : B.voice ? ' · 🎧 voice only' : ''}${B.textHelp ? ' · 📝 words shown (no sound)' : ''})</span></b>
          <span class="row" style="gap:.3rem;flex-wrap:nowrap">${done || B.hard ? '' : `<button class="sm ghost" id="bHint">💡 Hint</button>`}${B.voice || B.textHelp ? `<button class="sm ghost" id="bDeaf">🔇 Can't hear?</button>` : ''}${B.voice ? '' : `<button class="sm ghost" id="bSpk">${B.speak ? '🔊 Voice on' : '🔇 Voice off'}</button>`}<button id="bEnd" class="danger sm">${done ? 'Close' : '⏹ End'}</button></span></div>
        <div class="tr-hint">${done
          ? `<div class="tr-hint-say">🏁 Call finished – your score: <b>${avg}%</b></div><div class="small muted">${B.scores.length} answers${B.hints ? ` · 💡 ${B.hints} hint${B.hints > 1 ? 's' : ''} used` : ''} · ${B.weak.length ? B.weak.length + ' to practise in 🧑‍🏫 Coach' : 'no weak answers 🎉'}</div>
             <div class="row" style="gap:.4rem;margin-top:.5rem"><button id="bNew">${opts.onDone ? '⬅ Back to the course' : '📞 New random call'}</button><button class="secondary" id="bSame">↻ Same call again</button></div>`
          : them.length && B.voice ? `<div class="tr-hint-say">🎧 Listen to the ${esc(who.replace(/^\S+\s/, '').toLowerCase())} and answer. <button class="sm ghost" id="bSay">🔁 Repeat</button></div>`
          : them.length ? `<div class="tr-hint-heard"><span class="small muted">${esc(who)} says:</span></div><div class="tr-hint-say">“${esc(them.join(' '))}” <button class="sm ghost" id="bSay">🔊</button></div>`
          : `<div class="tr-hint-say">📞 The phone is ringing – ${d.party === 'driver' ? 'answer the driver' : 'answer the call'}.</div>`}</div>
        ${!done && B.hintAt === k ? `<div class="tr-fb ok" style="margin-top:.4rem">💡 Say: <b>${esc(trModel(r, d.lines[k]))}</b> <button class="sm ghost" id="bHintSay">🔊</button>${(() => { const o = d.lines[k].text, m = trModel(r, d.lines[k]), xs = [...new Set([o, ...((r.alts || {})[o] || [])].map(trRefine))].filter((t) => t.toLowerCase() !== m.toLowerCase()).slice(0, 2); return xs.map((t) => `<div class="small">or: “${esc(t)}”</div>`).join(''); })()}</div>` : ''}
        <div id="bLive" style="margin-top:.4rem;min-height:1.2em"></div>
      </div>
      <div class="tr-f-mid tr-log">${B.hard && !done ? `<p class="small muted" style="text-align:center;margin-top:1.5rem">🔥 <b>Hard test</b> – voice only, no hints, nothing is shown.<br>Listen, hold the button and answer.<br><br>Answers so far: <b>${B.scores.length}</b></p>` : B.log.map((x) => x.fb
        ? `<div class="tr-fb ${x.ok ? 'ok' : 'bad'}">${x.ok ? '✓' : '✗'} ${x.score}% ${x.ok ? 'Good' : 'Try to say:'} ${x.ok ? '' : `<b>${esc(x.best)}</b>`}${x.tips?.length ? `<br>✍️ ${x.tips.map(esc).join(' ')} → <b>${esc(x.fixed)}</b>` : ''}${x.ok && x.score < 90 ? `<br><span class="muted">Best: ${esc(x.best)}</span>` : ''}${x.score < 90 && !x.voted && trWords(x.said || '').length >= 3 ? `<div class="row" style="gap:.3rem;margin-top:.3rem"><button class="sm ghost" data-bup="${B.log.indexOf(x)}">👍 OK, I'll use it</button><button class="sm ghost" data-bdn="${B.log.indexOf(x)}">✅ My answer is right</button></div>` : x.voted ? `<br><span class="small muted">${x.voted === 'up' ? '👍 noted' : (S.me.role === 'owner' || S.me.role === 'admin' ? '✅ learned – your answer is used from now on' : '📨 sent to the owner / admin for review')}</span>` : ''}</div>`
        : `<div class="tr-msg ${x.who}"><span class="small muted">${x.who === 'me' ? '🧑 You' : esc(who)}</span><br>${x.who !== 'me' && B.voice && !done ? '🔊 <i class="muted">(voice only)</i>' : esc(x.text)}</div>`).join('') || `<p class="small muted" style="text-align:center;margin-top:1.5rem">${esc(d.situation || '')}<br>Hold the button and answer like a real call.</p>`}</div>
      ${done ? '' : `<div class="tr-f-bot"><div class="row" style="gap:.4rem;flex-wrap:nowrap;${B.voice || B.hard ? 'display:none' : ''}"><input id="bType" placeholder="…or type your answer and press Enter"><button class="secondary" id="bGo">Send</button></div>
        <button type="button" id="bMic" class="tr-me">🎤 HOLD to answer <span class="small">(or tap to start, tap to stop)</span></button></div>`}
    </div>`;
    const lg = ov.querySelector('.tr-log'); lg.scrollTop = lg.scrollHeight;
    ov.querySelector('#bEnd').onclick = () => { if (!done && B.scores.length) finish(); close(); if (opts.onDone) opts.after?.(); };
    if (ov.querySelector('#bSpk')) ov.querySelector('#bSpk').onclick = () => { B.speak = S.trBotSpeak = !B.speak; B.paint(); };
    ov.querySelector('#bHint')?.addEventListener('click', () => { B.hintAt = B.hintAt === k ? null : k; if (B.hintAt === k) B.hints = (B.hints || 0) + 1; B.paint(); });
    ov.querySelector('#bHintSay')?.addEventListener('click', () => trSpeak(trModel(r, d.lines[k])));
    ov.querySelectorAll('[data-bup],[data-bdn]').forEach((b) => b.onclick = () => { const x = B.log[+(b.dataset.bup ?? b.dataset.bdn)]; const up = b.dataset.bup != null;
      withBtn(b, async () => { await trVote(r, x.best, x.said, up, x.ctx, d.party, false, true); x.voted = up ? 'up' : 'down'; if (!up) { x.ok = true; const j = B.weak.lastIndexOf(x.said); if (j >= 0 && !x.tips?.length) B.weak.splice(j, 1); } B.paint(); }); });
    ov.querySelector('#bSay')?.addEventListener('click', () => B.say(them.join(' ')));
    ov.querySelector('#bDeaf')?.addEventListener('click', () => openModal(`<h2>🔇 Can't hear the caller?</h2>
      <ul class="small" style="line-height:1.6"><li>Turn up the <b>media volume</b> (press the volume button while the call is on – not the ringer).</li><li><b>iPhone:</b> switch off <b>silent mode</b> (the switch on the side).</li>
      <li><b>Android:</b> Settings → search <b>“Text-to-speech”</b> → choose <b>Speech Services by Google</b>, and download the English voice.</li><li>Bluetooth earphones connected? Disconnect them or check their volume.</li><li>Open the app in <b>Chrome</b> (or Safari on iPhone).</li></ul>
      <div class="row" style="gap:.4rem;margin-top:.5rem"><button id="dTry">🔊 Test sound</button><button class="secondary" id="dText">📝 Show the words instead</button><button class="ghost" id="cx">Close</button></div>`, (m) => {
        m.querySelector('#cx').onclick = closeModal; m.querySelector('#dTry').onclick = () => trSpeak('Sound check. Hi, this is Colonial Towing.', 0.92, () => toast('Still no sound – the phone did not play it', true));
        m.querySelector('#dText').onclick = () => { closeModal(); B.voice = false; B.textHelp = true; B.paint(); }; }));
    ov.querySelector('#bNew')?.addEventListener('click', () => { close(); if (opts.onDone) return opts.after?.(); trBotCall(r, null, B.voice); });
    ov.querySelector('#bSame')?.addEventListener('click', () => { close(); trBotCall(r, again || d, B.voice, opts); });
    if (done) return;
    const answer = (said) => {
      said = trFix(said).trim(); if (!said) return;
      said = trNoEcho(said, them[them.length - 1] || [...B.log].reverse().find((x) => x.who === 'them')?.text || ''); /* the mic caught the end of the caller's line */
      { // 🧠 the bot listens: answer the dispatcher's own question, or react to what he decided, instead of blindly reading the script
        const reply = (t, extra = {}) => { if (B.shownAt !== k) them.forEach((x) => B.log.push({ who: 'them', text: x })); B.shownAt = k; B.log.push({ who: 'me', text: said }); if (t) B.log.push({ who: 'them', text: t }); Object.assign(B, extra); B.paint(); if (t && B.speak) setTimeout(() => B.say(t), 450); };
        const carLater = d.lines.slice(k).find((l) => l.car), carSaid = B.log.some((x) => x.who === 'them' && TR_CARS.test(x.text));
        const want0 = d.lines[k].text;
        if (/\b(repeat|say (that|it) again|come again|pardon|didn'?t (get|catch|hear)|one more time)\b/i.test(said)) { const last = [...B.log].reverse().find((x) => x.who === 'them')?.text || them.join(' '); return reply('Sure. ' + last); }
        if (d.party !== 'driver' && /\b(no driver|not available|don'?t have (a |any )?(driver|truck)|can'?t take|cannot take|can not take|drivers are (all )?busy|no one (is )?available|nobody (is )?available)\b/i.test(said) && /assign|take (a|it)|available|new ticket|we have a (ticket|tow)/i.test(d.lines.filter((l) => l.who === 'them').map((l) => l.text).join(' '))) {
          const polite = /\b(sorry|apolog|unfortunately)\b/i.test(said), sc = polite ? 85 : 65;
          B.scores.push(sc); B.log.push(...(B.shownAt !== k ? them.map((x) => ({ who: 'them', text: x })) : []), { who: 'me', text: said }, { fb: true, ok: true, score: sc, said, ctx: them.join(' '), best: "I'm sorry, all our drivers are busy right now, so we can't take this one. Please try another company.", tips: polite ? [] : ['Say sorry first when you say no.'], fixed: trGrammar(said).fixed });
          B.log.push({ who: 'them', text: 'Okay, no problem. Thank you, we will send it to another company.' }); B.i = d.lines.length; B.paint(); if (B.speak) setTimeout(() => B.say('Okay, no problem. Thank you, we will send it to another company.'), 450); return; } /* he said no – the caller accepts and the call ends */
        if (carLater && !carSaid && !/make and model/i.test(want0) && /\b(make|model|which (car|vehicle)|what (car|vehicle)|what kind of (car|vehicle))\b/i.test(said)) return reply(carLater.text); /* he asked the car at another moment – just tell him */
        if (/\b(job id|job number|ticket number|reference( number)?|po number|claim number)\b/i.test(said) && !/job id|reference|ticket number/i.test(want0)) return reply(`It's job ID ${Math.floor(10000000 + Math.random() * 89999999)}.`);
        if (d.party !== 'driver' && /\b(where (is|are) (you|the car|the vehicle|it)|pickup (address|location)|exact location|what('?s| is) the (address|location))\b/i.test(said) && !/address|location/i.test(want0)) return reply(trPick(["It's at the gas station on Main Street.", "It's in the parking lot behind the mall.", "It's on Highway 6, near exit 25."]));
      }
      if (B.shownAt !== k) them.forEach((t) => B.log.push({ who: 'them', text: t })); B.shownAt = k; /* show the caller's lines once */
      const ln = d.lines[k], orig = ln.text, hintAns = ln.hint && trGrammar(orig).tips.length ? ln.hint : null; // a real call: if the dispatcher's words had mistakes, the app's hint is the model answer
      const want = trRefine(trPref(r, hintAns || orig)), accepted = [want, orig, ...(ln.hint ? [ln.hint] : []), ...((r.alts || {})[orig] || []), ...((r.alts || {})[want] || []), ...((r.accept || {})[orig] || []), ...((r.accept || {})[want] || [])];
      let score = Math.round(Math.max(...accepted.map((a) => trSim(said, a))) * 100); const g = trGrammar(said);
      const carGiven = d.lines.slice(0, k).some((l) => l.car) || B.log.some((x) => x.who === 'them' && TR_CARS.test(x.text));
      if (d.party !== 'driver' && !carGiven && /\b(make|model)\b/i.test(said) && /\b(vehicle|car|make|model|details)\b/i.test(want)) score = Math.max(score, 85); // asking the make and model is always right before you know the ticket
      const needCar = /make and model/i.test(want) && !/\b(make|model|vehicle|car)\b/i.test(said) && d.lines.slice(k + 1).some((l) => l.car);
      const ok = score >= 50 && !needCar; /* half right is accepted */
      const usedHint = B.hintAt === k; B.hintAt = null;
      if (usedHint) score = Math.min(score, 60); /* a hinted answer counts at most 60% */
      B.log.push({ who: 'me', text: said }, { fb: true, ok, score, said, ctx: them.join(' '), best: want, tips: needCar ? ['You forgot to ask the make and model of the vehicle.', ...g.tips] : g.tips, fixed: g.fixed });
      B.scores.push(needCar ? Math.min(score, 30) : score); if (!ok || g.tips.length || needCar) B.weak.push(said);
      if (ok && score < 95 && !g.tips.length && trWords(said).length >= 4 && (S.me.role === 'owner' || S.me.role === 'admin')) api('/api/trainer/alt', { method: 'POST', body: { want, said: trRefine(said) } }).catch(() => {}); /* learn the owner's / admin's good wording (accepted next time, not shown as a hint) */
      if (needCar) { B.log.push({ who: 'them', text: trPick(['Hello? Can you check it for me?', 'So what do you need from me?', 'Okay… can you look it up?']) }); B.paint(); return; } // the bot waits until he asks for the car
      B.i = k + 1; B.paint(); const nx = themNow(); if (B.speak && nx.length) setTimeout(() => B.say(nx.join(' ')), 450); /* let the mic let go of the speaker first */
    };
    const ty = ov.querySelector('#bType'); const go = () => { const v = ty.value; ty.value = ''; answer(v); };
    ov.querySelector('#bGo').onclick = go; ty.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    const mic = ov.querySelector('#bMic'), live = ov.querySelector('#bLive');
    mic.onpointerdown = (e) => {
      e.preventDefault();
      if (B.listening) { if (B.tapMode) B.endMic?.(); return; } /* tap mode: second tap = done */
      let got = '', most = '', waiting = false, ended = false; const t0 = Date.now(); B.tapMode = false;
      mic.classList.add('on'); mic.textContent = '🎤 Listening… (let go when done)';
      const words = (x) => x.split(/\s+/).filter(Boolean).length;
      const fin = () => { if (ended) return; ended = true; B.listening = null; B.endMic = null; B.tapMode = false; const t = words(got) >= words(most) * 0.6 ? got : most; answer(t); }; /* never score a few last words when more was heard */
      B.listening = trListen((t, isFinal) => { got = t; if (words(t) >= words(most)) most = t; live.innerHTML = B.hard ? '<div class="tr-livetext me">🎤 …</div>' : `<div class="tr-livetext me">🧑 ${esc(t)}<span class="tr-dot">…</span></div>`; if (waiting && isFinal) setTimeout(fin, 200); }, { continuous: true, whole: true });
      B.endMic = () => { document.removeEventListener('pointerup', up); const f = B.listening; waiting = true; mic.textContent = '⏳ …'; try { f?.(); } catch { /* */ } setTimeout(fin, 1600); }; /* the phone sends the last words after the mic stops – wait for them */
      const up = () => {
        if (Date.now() - t0 < 600) { B.tapMode = true; mic.textContent = '🎤 Listening… tap again when done'; document.removeEventListener('pointerup', up); return; } /* a quick tap: keep listening until the next tap */
        B.endMic();
      };
      document.addEventListener('pointerup', up); /* (no pointercancel – a small finger move must not cut the answer) */
    };
    mic.oncontextmenu = (e) => e.preventDefault();
  };
  const finish = () => {
    const avg = B.scores.length ? Math.round(B.scores.reduce((a, b) => a + b, 0) / B.scores.length) : 0;
    api('/api/trainer/botstat', { method: 'POST', body: { key: d.id, score: avg } }).catch(() => {}); // weak scenarios come back more often
    opts.onDone?.(avg, mineAt() === -1, { textShown: !!B.textHelp });
    { const out = []; B.log.forEach((x) => { if (x.fb) { const m = out[out.length - 1]; if (m && m.who === 'me') Object.assign(m, { score: x.score, best: x.best, tips: x.tips || [], fixed: x.fixed }); } else out.push({ who: x.who, text: x.text }); });
      api('/api/trainer/botlog', { method: 'POST', body: { key: d.id, title: d.title, party: d.party, score: avg, lines: out } }).catch(() => {}); } // keep the whole call
    api('/api/trainer/score', { method: 'POST', body: { score: avg, lines: B.scores.length } }).catch(() => {});
    if (B.weak.length) api('/api/trainer/said', { method: 'POST', body: { lines: B.weak } }).catch(() => {}); // weak answers → Coach
  };
  const origPaint = paint;
  const wrapped = () => { origPaint(); if (mineAt() === -1 && !B.finished && B.scores.length) { B.finished = true; finish(); } };
  // repaint through the wrapper so the score is saved once at the end
  B.say = (t) => trSpeak(t, 0.92, () => { if (B.voice && TR_SOUND.fails >= 1 && !TR_SOUND.ok && !B.noSound) { B.noSound = true; B.voice = false; B.textHelp = true; B.paint(); toast("🔇 No sound from this phone – the caller's words are shown instead", true); } });
  B.paint = wrapped; wrapped(); const first = themNow(); if (B.speak && first.length) B.say(first.join(' '));
}
/* ----- saved bot calls: check them, correct an answer (the correction goes to Coach and is learned), or turn one into a dialogue ----- */
function trBotLogs(el, r) {
  const logs = r.botLogs || []; if (!el || !logs.length) return;
  const when = (t) => new Date(t).toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  el.innerHTML = `<div class="card"><h3 style="margin-top:0">📜 Bot call logs <span class="small muted">(${logs.length})</span></h3>
    ${logs.slice(0, 20).map((L, n) => `<details class="tr-blog"><summary><b>${L.score}%</b> · ${esc(TR_PARTY[L.party] || L.party)} – ${esc(L.title)} <span class="small muted">· ${esc(L.name)} · ${when(L.at)}</span></summary>
      <div class="tr-log" style="max-height:none">${L.lines.map((l, i) => l.who === 'me'
        ? `<div class="tr-msg me"><span class="small muted">🧑 ${esc(L.name)} · ${l.score}%</span><br>${esc(l.text)}${l.corrected ? `<br>✅ <b>${esc(l.corrected)}</b>` : ''}</div>
           ${l.score < 60 || l.tips?.length ? `<div class="tr-fb ${l.score >= 60 ? 'ok' : 'bad'}">${l.score < 60 ? `Better: <b>${esc(l.best)}</b>` : ''}${l.tips?.length ? `<br>✍️ ${l.tips.map(esc).join(' ')}` : ''}</div>` : ''}
           <div class="row" style="gap:.3rem;justify-content:flex-end"><button class="sm ghost" data-fix="${n}:${i}">✏️ Correct</button></div>`
        : `<div class="tr-msg them"><span class="small muted">${esc(TR_PARTY[L.party] || 'Caller')}</span><br>${esc(l.text)}</div>`).join('')}</div>
      <div class="row" style="gap:.4rem;margin-top:.4rem"><button class="sm secondary" data-dlg="${n}">📚 Save as dialogue</button><button class="sm ghost" data-del="${n}">🗑 Delete</button></div></details>`).join('')}</div>`;
  el.querySelectorAll('[data-fix]').forEach((b) => b.onclick = () => withBtn(b, async () => {
    const [n, i] = b.dataset.fix.split(':').map(Number), L = logs[n], l = L.lines[i];
    const t = prompt('The correct sentence the dispatcher should say:', l.corrected || l.fixed || l.best || l.text); if (!t || !t.trim()) return;
    await api('/api/trainer/botlog/' + L.id, { method: 'PUT', body: { i, text: t.trim() } });
    if (l.best) await api('/api/trainer/alt', { method: 'POST', body: { want: l.best, said: t.trim() } }); // the corrected wording is accepted next time
    await api('/api/trainer/said', { method: 'POST', body: { lines: [l.text] } }); // the wrong sentence goes to Coach
    toast('Corrected – the bot will accept it next time, and Coach will drill it'); trainerView(document.getElementById('view'));
  }));
  el.querySelectorAll('[data-dlg]').forEach((b) => b.onclick = () => { const L = logs[+b.dataset.dlg];
    trEdit({ title: '🤖 Bot call – ' + L.title, party: L.party || 'client', situation: 'From a call with the bot (' + when(L.at) + ').', lines: L.lines.map((l) => ({ who: l.who, text: l.who === 'me' ? (l.corrected || (l.score >= 60 && !l.tips?.length ? l.text : l.best || l.text)) : l.text })) }, true); });
  el.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => withBtn(b, async () => { if (!confirm('Delete this bot call log?')) return; await api('/api/trainer/botlog/' + logs[+b.dataset.del].id, { method: 'DELETE' }); trainerView(document.getElementById('view')); }));
}
/* ----- Practice: the bot plays driver / client / insurance; you answer by voice or typing ----- */
function trPractice(box, r) {
  const ds = r.dialogues.filter((d) => d.lines.some((l) => l.who === 'me'));
  if (!ds.length) { box.innerHTML = '<div class="card"><p class="muted">No dialogues yet – add some in 📚 Dialogues.</p></div>'; return; }
  const P = S.trP || (S.trP = { party: 'any' });
  const start = (d) => { P.d = d; P.i = 0; P.scores = []; P.said = ''; P.checked = null; paint(); };
  const pick = () => { const list = ds.filter((d) => P.party === 'any' || (P.party === 'calls' ? d.fromCall : d.party === P.party)); return list[Math.floor(Math.random() * list.length)]; };
  const paint = () => {
    if (!P.d) {
      box.innerHTML = `<div class="card tr-botcard"><h3 style="margin-top:0">📞 Call with bot</h3><p class="small muted" style="margin:.2rem 0 .5rem">A random driver, customer or insurance call from your dialogues and real calls – full screen, like a real call. You get feedback after every answer.</p><button id="trBot" class="tr-me" style="position:static">📞 Start a call with the bot</button>
          <button id="trBotV" class="secondary" style="width:100%;margin-top:.5rem">🎧 Voice only – no text, the bot only speaks (💡 Hint if you need it)</button>
          <button id="trRapid" class="secondary" style="width:100%;margin-top:.5rem">⚡ Rapid fire – 10 quick questions, ${r.rapidSecs || 90} seconds for all</button>
          ${S.me.role === 'owner' || S.me.role === 'admin' ? `<div class="row" style="gap:.4rem;margin-top:.5rem;align-items:center"><label class="small" style="flex:1">⏱ Rapid fire time for all 10 answers (seconds) <input id="trRapidSecs" type="number" min="20" max="600" step="5" value="${r.rapidSecs || 90}"></label><button class="sm secondary" id="trRapidSave">Save</button></div><p class="small muted" style="margin:.2rem 0 0">Only you and the admin can change this. It's used for everyone's rapid fire test, the newbie course too.</p>` : ''}</div>
        <div id="trLogs"></div>
        <div class="card"><h3 style="margin-top:0">Who do you want to talk to?</h3>
        <div class="chips">${[['any', '🎲 Anyone'], ...Object.entries(TR_PARTY), ['calls', '📞 Real calls']].map(([k, l]) => `<button type="button" class="chip-btn ${P.party === k ? 'on' : ''}" data-pp="${k}">${l}</button>`).join('')}</div>
        <button id="trGo" style="margin-top:.8rem">▶ Start practice</button>
        <h3>Or pick a dialogue</h3><ul class="list">${ds.filter((d) => P.party === 'any' || (P.party === 'calls' ? d.fromCall : d.party === P.party)).map((d) => `<li class="row between" style="padding:.45rem 0"><span><b>${esc(d.title)}</b><br><span class="small muted">${TR_PARTY[d.party]}${d.situation ? ' · ' + esc(d.situation) : ''}</span></span><button class="sm secondary" data-pd="${d.id}">Practice</button></li>`).join('')}</ul></div>`;
      box.querySelectorAll('[data-pp]').forEach((b) => b.onclick = () => { P.party = b.dataset.pp; paint(); });
      box.querySelector('#trGo').onclick = () => start(pick());
      box.querySelector('#trBot').onclick = () => trBotCall(r, null, false);
      box.querySelector('#trBotV').onclick = () => trBotCall(r, null, true);
      box.querySelector('#trRapid').onclick = () => trRapid(r, { after: () => trainerView(document.getElementById('view')) });
      box.querySelector('#trRapidSave')?.addEventListener('click', (e) => withBtn(e.target, async () => { const d = await api('/api/trainer/rapid', { method: 'PUT', body: { secs: box.querySelector('#trRapidSecs').value } }); r.rapidSecs = d.rapidSecs; toast(`Saved – rapid fire now has ${d.rapidSecs} seconds for all 10 answers`); paint(); }));
      trBotLogs(box.querySelector('#trLogs'), r);
      box.querySelectorAll('[data-pd]').forEach((b) => b.onclick = () => start(ds.find((d) => d.id === b.dataset.pd)));
      return;
    }
    const L = P.d.lines;
    while (P.i < L.length && L[P.i].who === 'them' && L[P.i + 1]?.who === 'them') P.i++; // several "them" lines in a row: show the last
    const them = L[P.i]?.who === 'them' ? L[P.i] : null, mine = them ? L[P.i + 1] : L[P.i];
    const done = P.i >= L.length || (!mine && !them);
    const past = L.slice(0, P.i).map((l) => `<div class="tr-msg ${l.who}">${l.who === 'me' ? '🧑 You' : TR_PARTY[P.d.party]}: ${esc(l.text)}</div>`).join('');
    if (done) {
      const avg = P.scores.length ? Math.round(P.scores.reduce((a, b) => a + b, 0) / P.scores.length) : 0;
      box.innerHTML = `<div class="card"><h3 style="margin-top:0">${esc(P.d.title)} – finished</h3><div class="tr-chat">${past}</div>
        <div class="stat ${avg >= 60 ? 'ok' : 'bad'}" style="margin:.6rem 0"><div class="v">${avg}%</div><div class="l">Your score (${P.scores.length} answer${P.scores.length === 1 ? '' : 's'})</div></div>
        <div class="row" style="gap:.5rem"><button id="trAgain">↻ Same again</button><button class="secondary" id="trNext">▶ Next dialogue</button><button class="ghost" id="trBack">Back</button></div></div>`;
      if (P.scores.length && !P.saved) { P.saved = true; api('/api/trainer/score', { method: 'POST', body: { score: avg, lines: P.scores.length } }).catch(() => {}); }
      box.querySelector('#trAgain').onclick = () => { P.saved = false; start(P.d); };
      box.querySelector('#trNext').onclick = () => { P.saved = false; start(pick()); };
      box.querySelector('#trBack').onclick = () => { P.d = null; P.saved = false; paint(); };
      return;
    }
    const ch = P.checked;
    box.innerHTML = `<div class="card"><div class="row between"><h3 style="margin:0">${esc(P.d.title)}</h3><button class="ghost sm" id="trBack">✕ Stop</button></div>
      ${P.d.situation ? `<p class="small muted" style="margin:.3rem 0">📍 ${esc(P.d.situation)}</p>` : ''}
      <div class="tr-chat">${past}
        ${them ? `<div class="tr-msg them big">${TR_PARTY[P.d.party]}: ${esc(them.text)} <span class="row" style="gap:.3rem;margin-top:.3rem"><button class="sm ghost" id="trSay">🔊 Listen</button><button class="sm ghost" id="traSlow">🐢 Slowly</button></span></div>` : ''}</div>
      ${!them && mine && P.i === 0 ? `<div class="tr-greet">📞 The phone rings – ${P.d.party === 'driver' ? 'answer the driver' : 'start with the greeting'}.</div>` : ''}
      ${mine ? `<label style="margin-top:.6rem">Your answer</label>
      <textarea id="trAns" rows="2" placeholder="Say it with 🎤 or type it">${esc(P.said)}</textarea>
      <div class="row" style="gap:.5rem;margin-top:.4rem"><button id="trMic" class="secondary">🎤 Speak</button><button id="trCheck">✓ Check</button><button class="ghost" id="trShow">Show best answer</button></div>
      ${ch ? `<div class="notice ${ch.score >= 60 ? 'ok' : 'warn'}" style="margin-top:.6rem"><b>${ch.score >= 80 ? 'Excellent!' : ch.score >= 60 ? 'Good ✓' : ch.score >= 35 ? 'Close – try again' : 'Not quite'}</b> (${ch.score}%)<br>
        <span class="small">Best answer:</span> <b>${esc(mine.text)}</b> <button class="sm ghost" id="trSayMine">🔊</button>
        ${ch.miss.length ? `<div class="small" style="margin-top:.3rem">Try to use: ${ch.miss.slice(0, 8).map((w) => `<span class="pill off">${esc(w)}</span>`).join(' ')}</div>` : ''}
        ${ch.gram?.tips.length ? `<div class="small" style="margin-top:.35rem">✍️ Grammar: ${ch.gram.tips.map(esc).join(' ')}<br>Better: <b>${esc(ch.gram.fixed)}</b></div>` : ''}
        ${ch.score < 80 ? `<button class="sm" style="margin-top:.4rem" id="trDrillIt">🔁 Say the best answer 10 times</button>` : ''}</div>
        <button style="margin-top:.5rem" id="trCont">Next ▶</button>` : ''}` : '<button id="trCont" style="margin-top:.6rem">Next ▶</button>'}</div>`;
    box.querySelector('#trBack').onclick = () => { trStop(); P.d = null; paint(); };
    if (them) { box.querySelector('#trSay').onclick = () => trSpeak(them.text); box.querySelector('#traSlow').onclick = () => trSpeak(them.text, 0.7); if (!ch && !P.spoke?.[P.i]) { (P.spoke = P.spoke || {})[P.i] = true; trSpeak(them.text); } }
    const ta = box.querySelector('#trAns');
    if (ta) ta.oninput = () => { P.said = ta.value; };
    const mic = box.querySelector('#trMic');
    if (mic) mic.onclick = () => {
      if (TR_STOPFN) { trStop(); mic.textContent = '🎤 Speak'; return; }
      mic.textContent = '⏹ Stop'; let base = '';
      TR_STOPFN = trListen((t, fin) => { ta.value = (base + ' ' + t).trim(); P.said = ta.value; if (fin) base = ta.value; }, { onEnd: () => { TR_STOPFN = null; mic.textContent = '🎤 Speak'; } });
    };
    const check = () => { trStop(); const score = Math.round(trSim(P.said, mine.text) * 100); P.checked = { score, miss: trMissing(P.said, mine.text), gram: trGrammar(P.said) }; paint(); };
    box.querySelector('#trCheck')?.addEventListener('click', check);
    box.querySelector('#trShow')?.addEventListener('click', () => { P.checked = { score: Math.round(trSim(P.said, mine.text) * 100), miss: [] }; paint(); });
    box.querySelector('#trSayMine')?.addEventListener('click', () => trSpeak(mine.text));
    box.querySelector('#trDrillIt')?.addEventListener('click', () => trDrill(mine.text, 0));
    box.querySelector('#trCont')?.addEventListener('click', () => { if (ch) P.scores.push(ch.score); P.i += them ? 2 : 1; P.said = ''; P.checked = null; paint(); });
  };
  paint();
}
/* ----- Live call helper: listens on speaker, works out who is talking (from your dialogues), shows what to say back fast;
 *        when it can't understand, it tells the dispatcher to ask them to repeat. The call can be saved as a new dialogue. ----- */
/** Rules ("never share the driver's number"…): a rule fires when one of its words / phrases is heard. */
function trRuleHits(text, rules) {
  const snd = (x) => trWords(trFix(x)).map(trSound).join(' ');
  const t = ' ' + snd(text) + ' ';
  return (rules || []).filter((r) => String(r.when || '').split(',').map((w) => snd(w)).filter(Boolean).some((w) => t.includes(' ' + w + ' ')));
}
/** a dialogue the team wrote or corrected (not a starter / made-up scenario, not an unchanged bot call) */
const trTeamOwn = (r, d) => !!d && (r.dialogues || []).includes(d) && (d.approved || d.learned || (d.fromCall ? d.reviewed && (d.editedAt || 0) - (d.at || 0) > 60000 : d.by !== 'Starter'));
const TR_REPEAT = ['Sorry, can you please repeat that?', 'Sorry, could you say that a little slower, please?', 'Just to confirm, did you say …?'];
function trHelp(box, r) {
  const them = [], mine = [];
  for (const d of r.dialogues.concat(trGenScenarios(r), r.botLearn || [])) if (!d.practiceOnly && !(d.fromCall && !d.reviewed)) d.lines.forEach((l, i) => { // all dialogues, saved real calls, learned answers, bot scenarios and good / corrected answers from bot calls
    if (l.who === 'them' && trWords(l.text).length <= 2) return; // "Okay." / "Sure." – nothing to match
    if (l.who === 'them') { const rep = d.lines.slice(i + 1).find((x) => x.who === 'me'); const later = d.lines.slice(i + 1).find((x) => x.who === 'me' && (/thank you for holding/i.test(x.text) || (/make and model/i.test(rep?.text || '') && x !== rep && !/make and model|^(thank you\.? )?please hold on|^okay\.?$/i.test(x.text)))); /* the real answer after "make and model?" + hold */ them.push({ d, text: l.text, reply: rep?.text || null, later: later?.text || null }); }
    else mine.push({ d, text: l.text });
  });
  const H = S.trH || (S.trH = { log: [], party: null });
  if (H.whisper === undefined) { try { const w = localStorage.getItem('trWhisper'), l = localStorage.getItem('trLaptop2'); H.whisper = w == null ? !TR_MOBILE : w === '1'; H.laptop = l == null ? !TR_MOBILE : l === '1'; H.bot = localStorage.getItem('trBot') === '1'; } catch { H.whisper = false; H.laptop = false; H.bot = false; } }
  /* Understanding from a few words: rare words ("number", "keys", "hurry", "online") count a lot, common ones ("driver") little;
     words we have never seen in any dialogue are treated as mishearing and ignored. */
  const kk = (t) => [...new Set(trWords(trFix(t)).filter((w) => !TR_STOP.has(w) && w.length > 1).map(trSound))];
  TR_VOCAB = new Set(r.dialogues.flatMap((d) => d.lines.flatMap((l) => trWords(l.text)))); ['tow', 'towing', 'flatbed', 'dispatch', 'eta', 'minutes'].forEach((w) => TR_VOCAB.add(w));
  const DF = {}; them.forEach((p) => { p.keys = kk(p.text); p.keys.forEach((k) => { DF[k] = (DF[k] || 0) + 1; }); });
  const IDF = (k) => Math.log(1 + them.length / DF[k]);
  const keyScore = (q, p) => {
    const all = kk(q), qk = all.filter((k) => DF[k]); if (!qk.length) return 0; const tk = new Set(p.keys);
    const hit = qk.filter((k) => tk.has(k)); if (!hit.length) return 0;
    const unknown = trWords(trFix(q)).filter((w) => !TR_STOP.has(w) && w.length > 3 && !TR_VOCAB.has(w)).length; // new words (a new topic, or mishearing)
    const frac = hit.reduce((a, k) => a + IDF(k), 0) / (qk.reduce((a, k) => a + IDF(k), 0) + unknown * 1.2);
    const strength = hit.length >= 3 ? 1 : hit.length === 2 ? 0.85 : 0.45; // one word alone is not enough
    return frac * strength * 0.8;
  };
  const score = (text, p) => Math.max(trSim(text, p.text), p.keys ? keyScore(text, p) : 0) * trMeaning(text, p.text);
  /** Save (or update) this call's written conversation as a dialogue: heard lines + the best answer where no dispatcher line was heard. */
  const autoSave = async () => {
    const lines = [];
    H.log.forEach((x, i) => {
      if (x.who === 'them' && x.unclear && trWords(x.text).length < 3) return; // a couple of unclear words – leave out; a real sentence is kept as heard (the call is checked before it's used)
      let txt = x.match && x.match.s >= 0.8 ? x.match.text : trFix(x.text); // only a very close match is swapped for the clean sentence – otherwise keep what was really said
      txt = txt.charAt(0).toUpperCase() + txt.slice(1);
      if (lines.some((l) => l.who === x.who && l.text === txt)) return; // already in this call
      lines.push({ who: x.who, text: txt, ...(x.who === 'me' && x.sugg && !x.learnOnly && x.voted !== 'down' ? { hint: x.sugg } : {}) }); // keep what the app suggested – the bot uses it too
      const next = H.log[i + 1];
      const said = new Set(lines.filter((l) => l.who === 'me').map((l) => l.text));
      const add = (t) => { if (t && !said.has(t)) { lines.push({ who: 'me', text: t }); said.add(t); } }; // never the same answer twice
      if (x.who === 'them' && (!next || next.who !== 'me') && x.reply && !said.has(x.reply) && !/^thank you\.? please hold on/i.test(x.reply)) add(x.reply); // the dispatcher's own reply wasn't heard – keep our best answer
    });
    while (lines.length && TR_REPEAT.some((t) => lines[lines.length - 1].text === t)) lines.pop();
    if (lines.length < 2 || !lines.some((l) => l.who === 'them') || H.savedLen === lines.length) return; // nothing useful to keep
    const when = new Date(now()).toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const party = H.party || 'driver';
    const botCall = H.log.some((x) => x.bot);
    const body = { title: `${botCall ? '🤖 Bot call' : '📞 Call'} ${when} – ${TR_PARTY[party].replace(/^\S+\s/, '')}`, party, situation: 'Saved from a live call – check the words and fix the answers.', lines, fromCall: true, ...(H.diag?.length ? { diag: H.diag.slice(-200) } : {}) };
    const mine0 = H.log.filter((x) => x.who === 'me' && !x.bot).map((x) => x.text); // what the dispatcher really said
    if (mine0.length) api('/api/trainer/said', { method: 'POST', body: { lines: mine0 } }).catch(() => {});
    try { const d = await api(H.savedId ? '/api/trainer/' + H.savedId : '/api/trainer', { method: H.savedId ? 'PUT' : 'POST', body }); H.savedId = d.id; H.savedLen = lines.length;
      { const items = trPairsFromCall(H.log, them, party).filter((x) => !(H.pendSent || (H.pendSent = new Set())).has(x.q + '|' + x.a)); items.forEach((x) => H.pendSent.add(x.q + '|' + x.a));
        if (items.length) api('/api/trainer/pending', { method: 'POST', body: { items: items.map((x) => ({ ...x, callId: d.id, callTitle: d.title || body.title })) } }).catch(() => {}); } /* new questions and answers → waiting for the owner / admin */ toast('Call saved to Dialogues and Practice'); if (box.isConnected) paint(); } catch (e) { toast(e.message || 'Could not save the call', true); }
  };
  const dTime = (x) => x.d.editedAt || x.d.at || 0;
  const best = (text, list) => { const o = list.map((p) => ({ ...p, s: score(text, p) })).sort((a, b) => b.s - a.s || dTime(b) - dTime(a));
    if (o[0] && o[0].s >= 0.6) { const top = o[0].s, near = o.filter((x) => x.s >= top - 0.12 && x.s >= 0.6 && x.reply && !(x.d.fromCall && /bot call/i.test(x.d.title || '') && !trTeamOwn(r, x.d))); if (near.length > 1) { const newest = near.reduce((a, b) => (dTime(b) > dTime(a) ? b : a)); if (newest !== o[0] && trTeamOwn(r, newest.d)) { o.splice(o.indexOf(newest), 1); o.unshift({ ...newest, s: top }); } } }
    return o; }; // the same question saved more than once → the latest saved / corrected dialogue wins, older ones are ignored
  /** one heard sentence → who said it + what to say */
  const handle = (text, conf, span) => {
    if (H.bot && !span?.held && !H_HOLD()) { if (trBotEcho(text)) return; text = trBotStrip(text); if (trWords(text).length < 2 && !/^\$?\d/.test(text)) return; } // the bot's own voice heard by the mic
    if (H.bot && TR_BOT.talking && !span?.held && !H_HOLD() && trWords(text).length >= 3) { try { speechSynthesis.cancel(); } catch { /* */ } TR_BOT.talking = false; TR_BOT.stop = true; } // the caller talks over the bot – stop and listen
    text = trFix(text);
    const snd = span ? TR_VOICE.measure(span.from, span.to) : null;
    if (trWords(text).length < 2 && !/^\d/.test(text) && !(H.addrStep === 'confirm' && /^(yes|yeah|yep|correct|right|no|nope)\W*$/i.test(text.trim()))) return; // a single word – wait for more
    { const w = trWords(text), ur = w.filter((x) => /^(yaar|yar|abhi|thodi|thoda|kya|hai|hain|nahi|nahin|acha|achha|theek|thik|bhai|haan|han|kar|karo|raha|rahi|wala|wali|kam|hamen|humein|mein|aur|ye|yeh|wo|woh|jaldi|chalo|bas|ji|kahan|kidhar|batao|dekho|suno)$/.test(x)).length; if (ur >= 2 || (w.length <= 4 && ur >= 1 && ur / w.length >= 0.5)) return; } // Urdu side-talk – not part of the call
    const prev = H.log[H.log.length - 1];
    let carry = null;
    if (prev && now() - prev.at < 15000 && text.toLowerCase().startsWith(prev.text.toLowerCase())) carry = H.log.pop(); // same sentence, now longer
    else if (prev && prev.who === 'them' && (prev.partial || prev.guess || prev.unclear) && !span?.held && now() - prev.at < 14000) { H.log.pop(); text = prev.text + ' ' + text; } /* a slow caller – keep adding his words to the same line */
    else if (prev && prev.who === 'them' && !prev.ack && !span?.held && now() - prev.at < 5000 && trWords(prev.text).length <= 5 && !/[?.!]$/.test(prev.text) && !/^(hello|hi|hey|yes|yeah|no|okay|ok|thank)/i.test(text)) { H.log.pop(); text = prev.text + ' ' + text; } /* a short piece and more words right after – same sentence */ /* the phone cut the sentence – join the two parts */
    const inParty = (list) => (H.party ? list.filter((x) => x.d.party === H.party) : list);
    let bt = best(text, inParty(them)); const all = best(text, them);
    if (H.party !== 'driver' && (!bt[0] || (all[0] && all[0].s > bt[0].s + 0.25))) bt = all; // much better match elsewhere – use it (never for drivers: customer answers don't fit them)
    const bm = best(text, mine);
    const t0 = bt[0], m0 = bm[0];
    let who = 'them';
    // Who is talking? Free speech can't tell voices apart, so: the "Me" button, or it sounds like what we told you to say
    const lastThem = [...H.log].reverse().find((x) => x.who === 'them' && !x.ack);
    const toldYou = [lastThem?.reply, lastThem?.hold, r.greeting, r.hold, ...TR_REPEAT].filter(Boolean);
    const told = Math.max(0, ...toldYou.map((t) => trSim(text, t)));
    const pressed = !!span?.held; // the button was held while this was said
    const voice = trByVoice(snd);
    let sure = false;
    // simple rule: button held = dispatcher, not held = the caller
    if (span?.src === 'sys') { who = 'them'; sure = true; } // 🧠 laptop call: the laptop sound is the caller
    else if (pressed) { who = 'me'; sure = true; }
    else if (H.bot) { who = 'them'; }
    else if (/\b(make|model)\b.*\b(vehicle|car)\b|colonial towing|how (can|may) i help you|confirm (your|the) (correct )?(pickup |exact )?location|\bi (just |have )?(check|checked) with the driver|are you there,? (sir|ma'?am)|thank you for holding|^(you'?re|your|are|you are) welcome\b|^yes,? (how|colonial)|how may (i )?help/i.test(text)) { who = 'me'; sure = true; } // only the dispatcher says these
    void told; void voice;
    if (sure) trLearn('me', snd); else if (who === 'them' && t0 && t0.s >= 0.5) trLearn('them', snd); // keep learning the two voices
    const row = { at: now(), text, conf, who, snd, by: pressed ? 'button' : voice ? 'voice' : 'words' };
    if (who === 'me') {
      const hr = [...H.log].reverse().find((x) => x.who === 'them' && !x.ack && (x.reply || x.unclear)); // what the app suggested just before he spoke
      if (hr && !hr.voted && !hr.reply && hr.unclear && trWords(text).length >= 3 && !/repeat|say that again|slower/i.test(text)) { row.sugg = 'Sorry, can you please repeat that?'; row.learnOnly = true; row.sugFrom = H.log.indexOf(hr); } // the app didn't know – learn his answer
      else if (hr && !hr.voted && hr.reply) { const c = [hr.hold, hr.reply].filter(Boolean).map((t) => ({ t, s: trSim(text, t) })).sort((a, b) => b.s - a.s)[0];
        if (c && c.s < 0.92 && trWords(text).length >= 3) { row.sugg = c.t; row.sugFrom = H.log.indexOf(hr); } }
      H.log.push(row); if (H.log.length > 200) H.log.shift(); return paint();
    }
    if (who === 'them') row.rules = trRuleHits(trCarText(text), r.rules).filter((q) => H.party !== 'driver' || !/gave the vehicle|stay calm|make and model|they want the eta|never answer right away|driver's phone number/i.test(q.rule || '')); // customer rules don't apply to drivers
    if (who === 'them' && H.bot && trWords(text).length <= 10 && /\b(repeat (that|it|again|please|yourself)|say (that|it) again|come again|pardon|(didn'?t|did not|couldn'?t) (hear|get|catch|understand)|what did you say|sorry,? what)\b|^(sorry|pardon|what)\W*$/i.test(text)) {
      const lb = [...H.log].reverse().find((x) => x.who === 'me' && x.bot && !/repeat|go ahead, i am listening/i.test(x.text));
      if (lb) { const last = H.log.filter((x) => x.who === 'me' && x.bot).slice(-3).reverse(), run = []; for (const x of last) { if (/repeat|go ahead, i am listening/i.test(x.text)) break; run.unshift(x.text); if (!/^thank you for holding/i.test(x.text)) break; } /* the whole last answer */
        H.log.push({ ...row, repeatLast: run.length ? run : [lb.text] }); if (H.log.length > 200) H.log.shift(); paint(); if (TR_STOPFN) { clearTimeout(TR_BOT.wait); clearTimeout(TR_BOT.back); TR_BOT.wait = setTimeout(botTurn, 400); } return; }
    }
    const ack = who === 'them' && H.addrStep !== 'confirm' && trWords(text).length <= 4 && trWords(text).every((w) => /^(ok|okay|thanks|thank|you|sure|yes|yeah|yep|no|problem|alright|right|fine|great|perfect|bye|cool|got|it|sir|ma'am|maam|sounds|good)$/.test(w));
    if (ack) { H.log.push({ ...row, ack: true }); if (H.log.length > 200) H.log.shift(); if (H.bot && TR_STOPFN && /\b(thank|thanks|bye)\b/i.test(text)) { clearTimeout(TR_BOT.wait); TR_BOT.wait = setTimeout(botTurn, 1100); } return paint(); } // "okay thank you" – nothing to answer
    if (who === 'them') {
      const asked = H.log.some((x) => (x.who === 'me' && /\b(make|model)\b/i.test(x.text)) || (x.who === 'them' && (x.rules || []).some((q) => /gave the vehicle/i.test(q.rule || ''))));
      if (t0 && t0.s >= 0.3 && t0.reply) { row.reply = /make and model/i.test(t0.reply) && t0.later && (asked || (H.party || t0.d.party) !== 'driver') ? t0.later.replace(/^(are you there(,? (sir|ma'?am))?( \/ ma'?am)?\?\s*)?(thank you for holding\.?\s*)?/i, '') || t0.later : t0.reply; /* the make & model question is shown as FIRST ASK, the real answer after it */ /* make and model asked already → go on */ row.match = t0; row.alts = bt.slice(1, 4).filter((x) => x.s >= 0.25 && x.reply && trMeaning(text, x.text) >= 0.9).slice(0, 2); /* no 'or:' answer for a different meaning */ if (!H.fixed) H.party = H.party || t0.d.party; }
      else if (row.rules?.find((x) => x.say)) { row.reply = row.rules.find((x) => x.say).say; row.byRule = true; } // a rule knows what to say
      else if (trWords(text).length >= 4) row.unclear = true; // a real sentence we can't understand → ask to repeat
      if (conf != null && conf < 0.55 && !row.reply) row.unclear = true;
      if (!row.reply && t0 && t0.reply && trGuessOk(text, t0)) { /* 🤔 not clear – best guess, only a line from the training that shares real words with what was heard */
        row.guess = t0.text; row.match = t0; delete row.unclear;
        row.reply = /make and model/i.test(t0.reply) && t0.later && asked ? t0.later.replace(/^(are you there(,? (sir|ma'?am))?\?\s*)?(thank you for holding\.?\s*)?/i, '') : t0.reply; }
      else if (row.reply && !row.byRule && t0 && t0.s < 0.5) { if (trGuessOk(text, t0)) row.guess = t0.text; else { delete row.reply; delete row.hold; row.match = null; if (trWords(text).length >= 4) row.unclear = true; } } /* a weak match: only keep it when it really fits */
      if (row.guess) row.guessReply = row.reply;
    }
    const ETA = r.eta || '40 to 50 minutes';
    // 📍 pickup address change: ask the new address → repeat it to confirm → hold
    if (who === 'them' && H.addrStep === 'confirm' && H.addrCheck && /\b(yes|yeah|yep|correct|right|that'?s it|exactly)\b/i.test(text) && !/\b(no|not|wrong)\b/i.test(text)) { row.addr = true; row.noHold = true; H.addrStep = null; H.addrCheck = false; row.reply = `Thank you. Please hold on, let me check the ticket.`; row.addrOk = true; }
    else if (who === 'them' && H.addrStep === 'confirm' && /\b(yes|yeah|yep|correct|right|that'?s it|exactly)\b/i.test(text) && !/\b(no|not|wrong)\b/i.test(text)) { row.addr = true; row.reply = H.party === 'driver' ? 'Okay, please hold on, let me confirm it with the client.' : "Okay, thank you. Please hold on, let me update it and let the driver know."; H.addrStep = null; }
    else if (who === 'them' && H.addrStep === 'confirm' && /\b(no|not|wrong)\b/i.test(text)) { row.addr = true; row.reply = "Sorry about that. Can you please tell me the new address again?"; H.addrStep = 'ask'; }
    else if (who === 'them' && H.addrStep === 'ask' && (/\d/.test(text) || /\b(street|st|road|rd|avenue|ave|drive|dr|lane|ln|blvd|boulevard|highway|hwy|exit|parking|plaza|mall|maryland|virginia|texas|suite|apartment|apt|behind|next to|in front of|near|corner)\b/i.test(text))) {
      let a = text; for (let k = 0; k < 4; k++) a = a.replace(/^(yeah|yes|ok(ay)?|so|sure|it'?s|it is|he said|she said|they said|the client said|the (new )?address is|the new one is|change it to|i want it (to be )?|please|um|uh)[,\s]+/i, '');
      a = a.replace(/^.*\b(change it to|new address is|address is|it'?s now at|now at)\s+/i, '').replace(/\b(\d{2}) (\d{2})\b/g, '$1$2');
      row.addr = true; H.addrStep = 'confirm'; H.addr = a; row.reply = H.addrCheck ? `Just to confirm, the pickup address is ${a}, correct?` : `Just to confirm, the new pickup address is ${a}, correct?`; }
    else if (who === 'them' && H.party !== 'driver' && /\b(correct|right|proper|exact)\b.{0,25}\b(pick ?-?up|location|address)\b|\b(pick ?-?up|location|address)\b.{0,25}\b(correct|right)\b/i.test(text)) { // "is my pickup location right?"
      const carKnown = H.log.some((x) => x.who === 'them' && x !== row && TR_CARS.test(trCarText(x.text))) || TR_CARS.test(trCarText(text));
      row.reply = carKnown ? 'Sure. Can you please tell me the pickup address, so I can confirm it with the ticket?' : 'Sure. Can you please tell me the make and model of the vehicle, and the pickup address, so I can confirm it?';
      row.alts = [{ reply: 'Sure, let me confirm. What is the pickup address?' }]; row.noHold = true; row.rules = []; delete row.unclear; delete row.guess; row.match = null; H.addrStep = 'ask'; H.addrCheck = true; }
    else if (who === 'them' && !H.addrStep && !(H.party !== 'client' && /\bwrong (address|location)\b/i.test(text) && !/\b(client|customer|owner|change)\b/i.test(text)) && /\b(chang(e|ing)|updat(e|ing)|new|different|wrong|another)\b.{0,30}\b(pick ?-?up|pickup|address|location)\b|\b(car|vehicle) (is|was) (moved|now at)|\bmoved the (car|vehicle)\b/i.test(text) && !/\bdrop/i.test(text)) {
      row.addr = true; H.addrStep = 'ask'; row.reply = H.party === 'driver' ? 'Okay. What is the new pickup address?' : 'Sure. What is the new pickup address?'; }
    if (row.addr) { delete row.unclear; row.rules = []; row.alts = []; row.match = null; if (H.addrStep !== 'ask' || !row.reply.startsWith('Sure.')) row.noHold = true; }
    if (who === 'them' && row.guess && /\b(ford|toyota|honda|nissan|chevy|chevrolet|explorer|camry|accord|civic|corolla|altima|jeep|dodge|bmw|kia|hyundai|tesla|mercedes|gmc|lexus|subaru|mazda|volkswagen|audi|acura|infiniti|cadillac|buick|chrysler)\b/i.test(text)) { delete row.guess; row.alts = (row.alts || []).filter((a) => !/repeat|say that/i.test(a.reply || '')); } // they named the car: the hold-on rule is clear
    const confirms = who === 'them' && !row.addr && H.log.some((x) => x.who === 'me') && (/(hasn'?t|has not|not) been cancel|\b(ok|okay|alright|got it|perfect|thanks?|thank you)\W*$/i.test(text)) && !/\?\s*$/.test(text) && trWords(text).length <= 16 && !/\b(that'?s all|that'?s it|nothing else|bye|have a (good|nice|great))\b/i.test(text);
    if (row.addr) { /* address change – handled above */ }
    else if (confirms && H.party !== 'driver') { row.reply = "You're welcome. The driver is on the way, and I'll keep you updated."; row.rules = []; row.noHold = true; row.alts = []; delete row.unclear; } // they confirm what you said – close nicely
    else if (who === 'them' && TR_OFF.test(text) && (H.party === 'driver' || !H.party)) { const offRule = (r.rules || []).find((q) => /finishing for the day/i.test(q.rule || '')); row.reply = offRule?.say || 'Alright, no problem. Thank you for your work today. Please update me when you drop the car.'; row.off = true; delete row.unclear; row.noHold = true; row.alts = []; if (row.match && !/close|last|done|home|off/i.test(row.match.text)) row.match = null; } // finishing for the day – never offer a job
    else if (who === 'them' && H.party !== 'driver' && /\b(driver|he|they|someone|somebody|anyone)\b[^.?!]{0,25}\b(call|text|message|ring|notify|let me know)\b[^.?!]{0,10}\b(me|us)\b|\b(driver|he)\b[^.?!]{0,15}\b(call|calls|text|texts)\b[^.?!]{0,12}\b(when|before|once)\b[^.?!]{0,20}\b(arriv|get|gets|reach|there|here|close)|\b(will|would|is|does|gonna|going to)\b[^.?!]{0,20}\b(call|text)\b[^.?!]{0,6}\bme\b[^.?!]{0,30}\b(arriv|get there|gets there|get here|gets here|reach|close|near|on (his|the) way|before)/i.test(text) && !/\b(called|texted|messaged|told) me\b/i.test(text)) { // "will the driver call me when he arrives?"
      row.reply = 'Yes, the driver will give you a call when he is close to the pickup location. Please keep your phone close to you.';
      row.alts = [{ reply: "Yes, he'll call you before he arrives. He is on the way and will be there in 40 to 50 minutes." }]; row.rules = []; row.noHold = true; delete row.unclear; delete row.guess; delete row.partial; row.match = null; }
    else if (who === 'them' && H.party !== 'driver' && (/\b(i'?m|i am|i will|i'?ll|i have to|i need to|i'?m going to|i'?m gonna|gonna|going to)\b[^.?!]{0,15}\b(leav(e|ing)|go(ing)? home|head(ing)? (out|home)|not (be )?(there|here|stay))\b[^.?!]{0,25}\b(car|vehicle|truck|it|there|here|keys?)?/i.test(text) || /\bcan'?t (stay|wait)\b|\bwon'?t be (there|here|with)\b|\bleave (the|my) (car|vehicle|truck)\b/i.test(text)) && !/\bkeys?\b[^.?!]{0,20}\?/i.test(text) && !/\b(not|never|don'?t|won'?t|can'?t)\b[^.?!]{0,15}\bleav/i.test(text)) { // "I'm going to leave my car" – the customer won't stay with it
      row.reply = "Yes, no problem. You can leave the keys on the driver's seat or the dashboard and keep one door unlocked. The driver will tow the car and send pictures.";
      row.alts = [{ reply: 'Sure, no problem. Just leave the keys inside and keep one door unlocked. The driver will send pictures when he picks it up.' }]; row.rules = []; row.noHold = true; delete row.unclear; delete row.guess; delete row.partial; row.match = null; }
    else if (who === 'them' && H.party !== 'driver' && /\b(leave|put|keep|drop|do)\b[^.?!]{0,40}\bkeys?\b|\bkeys?\b[^.?!]{0,25}\b(where|leave)\b|\b(where|instructions?)\b[^.?!]{0,35}\bkeys?\b/i.test(text)) { // the customer asks where to leave the key
      const eta = /\bhow (long|far|much longer)\b|\bwait(ing)? for\b|\bwhen\b[^.?!]{0,20}\b(come|here|arrive)\b/i.test(text) ? "I'm really sorry for the wait. The driver will be there in 40 to 50 minutes. " : '';
      row.reply = TR_NEG.test(text) ? "Alright, no problem. Please stay with the vehicle in a safe place. The driver will be there in 40 to 50 minutes, and he'll call you when he's close." : eta + 'You can leave the keys on the dashboard or on the wheel and keep one door unlocked. The driver will tow the car and send pictures.';
      row.rules = []; row.alts = []; row.noHold = true; delete row.unclear; }
    else if (who === 'them' && H.party !== 'driver' && /\b(called|call|told|texted|messaged) me\b|\bhe (said|says|told)\b/i.test(text) && /\b(on (the|his) way|be (here|there)|coming|arriv|\d+\s*(min|minutes))\b/i.test(text) && !/\?\s*$/.test(text) && !/\b(tell|ask|can|could|please|have|will|would|should)\b[^.?!]{0,20}\b(call|text|message) me\b/i.test(text)) { // "the driver just called me, he'll be here in 5 minutes" – they already have an update
      const mins = (text.match(/\b(\d{1,2})\s*(?:-|to)?\s*(?:\d{1,2}\s*)?min/i) || text.match(/\bin (?:just |about )?(\d{1,2})\b/i) || [])[1];
      row.reply = mins ? `Alright, perfect. Yes, the driver is on the way and he will be there in about ${mins} minutes. Thank you for your patience.` : 'Alright, perfect. Yes, the driver is on the way and he will be there soon. Thank you for your patience.';
      row.rules = []; row.alts = []; row.noHold = true; delete row.unclear; delete row.guess; }
    else if (who === 'them' && /\b(give|call) me (a |back )?(call|ring)( back)?\b|\bcall me back\b|\bcall back\b/i.test(text) && trWords(text).length <= 14 && !/\b(did|didn'?t|why|who)\b/i.test(text)) { // "give me a call back"
      row.reply = H.party === 'driver' ? 'Sure, I will call you back in a few minutes.' : "Sure. I'll check with the driver and call you back in a few minutes. The driver is on the way.";
      row.rules = []; row.alts = []; row.noHold = true; delete row.unclear; delete row.guess; }
    else if (who === 'them' && TR_NOCAR.test(text) && !/car is here|car is there/i.test(text)) { row.reply = 'Yeah, no problem. Please hold on, let me check with the client.'; row.alts = [{ reply: "Can you please send me a picture of the location? I'll call the client now to confirm where the car is." }]; row.noHold = true; row.rules = []; delete row.unclear; row.match = null; row.nocar = true; } // the car is not at the pickup
    else if (who === 'them' && H.party !== 'client' && /\b(dropped|delivered|dropped off|drop(ped)? (it|the car|the vehicle) (off|at)|just drop|car is (at|in) the (shop|dealer|yard))\b/i.test(text) && !/\b(where|which|can i|should i)\b/i.test(text)) { row.reply = "Perfect, thank you. Please upload the drop-off pictures, and I'll close the ticket."; row.alts = []; row.noHold = true; row.rules = []; delete row.unclear; row.match = null; } // the driver delivered the car
    else if (who === 'them' && H.party !== 'client' && /\b(winch(es|ing)?|dolly|dollies|stuck|in the mud|in a ditch|go-?jacks|skates|wheel lift|flat tires?|no keys?|locked)\b/i.test(text) && (!/\?\s*$/.test(text) || /\b(add|charges?|ticket|invoice|bill)\b/i.test(text))) { row.reply = "Alright, I've added it to the ticket. Please also upload the pictures."; row.alts = [{ reply: 'Okay, please take the pictures first, and I will add it to the ticket right away.' }]; row.noHold = true; row.rules = []; delete row.unclear; row.match = null; } // extra service / equipment
    else if (who === 'them' && H.party !== 'client' && /\b(where (should|do|can) i (drop|take|deliver)|drop[- ]?off (address|location)|which (shop|dealer|address))\b/i.test(text)) { row.reply = 'Please check the drop-off address on the ticket in the app.'; row.alts = [{ reply: 'Please hold on, let me check the drop-off address for you.' }]; row.noHold = true; row.rules = []; delete row.unclear; row.match = null; } // driver asks where to drop
    else if (who === 'them' && /\b(is this|am i (speaking|talking) (to|with)|did i reach) colonial towing\b/i.test(text)) { row.reply = 'Yes, this is Colonial Towing. How can I help you?'; row.alts = []; row.noHold = true; row.rules = []; delete row.unclear; delete row.guess; row.match = null; }
    else if (who === 'them' && trWords(text).length <= 14 && !/\?\s*$/.test(text) && !/\b(when|where|how|what|why|can you|could you|eta|key|driver)\b/i.test(text.replace(/^.*\b(thank you|thanks)\b/i, '')) && /\b(thank you|thanks|that'?s all|that'?s it|nothing else|no,? (that'?s|i'?m) (all|good|fine)|bye|have a (good|nice|great))\b/i.test(text)) { // closing the call
      const askedElse = H.log.slice(-4).some((x) => x.who === 'me' && /anything else/i.test(x.text));
      const done = askedElse || /\b(that'?s all|that'?s it|nothing else|bye|have a (good|nice|great)|no,? (that'?s|i'?m))\b/i.test(text);
      row.reply = H.party === 'driver' ? (done ? 'Alright, thank you. Drive safe, and call me if you need anything.' : "You're welcome. Is there anything else you need?")
        : done ? 'Alright, thank you for calling Colonial Towing. Have a great day!' : "You're welcome. Is there anything else I can help you with?";
      row.alts = [{ reply: done ? 'Thank you, have a nice day. Bye!' : "You're welcome! Anything else I can help you with?" }]; row.noHold = true; row.rules = []; delete row.unclear; delete row.guess; row.match = null; row.closing = true; }
    else if (who === 'them' && H.party === 'driver' && /\b(available|free|online) for (the )?(next )?(\d+|an? (hour|few)|half an hour|couple)|\b(if|when) (something|anything|a (ticket|call|job)) comes\b|\blet me know if (something|anything|a (ticket|call|job))\b|\bclosing (the|my) day\b/i.test(text)) { // driver: "I'm free for the next 40 minutes, then I'm done"
      const mins = (text.match(/\bnext (\d+)\s*min/i) || [])[1];
      row.reply = `Sure, no problem. If any ticket comes in${mins ? ` the next ${mins} minutes` : ' before you finish'}, I'll send it to you right away. Thank you for your work today.`;
      row.alts = [{ reply: "Okay, noted. I'll let you know if anything comes up." }]; row.noHold = true; row.rules = []; delete row.unclear; delete row.guess; row.match = null; }
    else if (who === 'them' && /^(hello|hi|hey)?[,.!?\s]*(hello|are you there|is anyone there|anyone there|can you hear me)\W*$/i.test(text.replace(/\b(is )?any ?one there\b/i, 'anyone there'))) { row.reply = H.log.some((x) => x.who === 'me') ? "Yes, I'm here. Sorry about that." : "Yes, I'm here. This is Colonial Towing, how can I help you?"; row.alts = []; row.noHold = true; row.rules = []; delete row.unclear; row.match = null; } // "hello? are you there?"
    else if (who === 'them' && H.party === 'driver' && TR_CARS.test(trFix(text)) && trWords(text).length <= 10 && !row.reply) { row.reply = 'Alright, I just added it.'; row.alts = [{ reply: 'Okay, got it. Please also upload the pictures.' }]; row.noHold = true; delete row.unclear; } // the driver tells you the vehicle
    else if (who === 'them' && TR_NOCUST.test(text)) { row.reply = "Okay, please take pictures of the car from all sides and wait ten minutes. I'll call the customer and the insurance now."; row.alts = []; row.noHold = true; row.rules = []; delete row.unclear; row.match = null; } // the customer is not there
    else if (who === 'them' && TR_SAYQ.test(text)) { row.reply = `No sir, I said forty – four zero. ${ETA.charAt(0).toUpperCase() + ETA.slice(1)}.`; row.noHold = true; delete row.unclear; row.match = null; } // "did you say 14?"
    else if (who === 'them' && TR_CANCEL.test(text) && !/hasn'?t been|not been|isn'?t|is not|wasn'?t|not cancel/i.test(text) && !H.log.some((x) => x.cancel)) { row.cancel = true; row.eta = true; row.reply = 'Please hold on, let me check with the driver.'; delete row.unclear; } // "was my ticket cancelled?" – check first
    else if (who === 'them' && TR_ETAQ.test(text)) { row.eta = true; if (!row.match || row.match.s < 0.5 || !/minutes|check with the driver|hold on/i.test(row.reply || '')) { row.reply = 'Please hold on, let me check with the driver.'; delete row.unclear; } }
    if (row.reply && H.log.some((x) => x.off) && /no ticket|send (it|you)|i have one|tow from/i.test(row.reply)) { row.reply = 'Alright, thank you. Please update me when you drop the car.'; row.alts = []; } // he is finishing – no more ticket talk
    else if (row.reply && /\byes,? i have one\b|it'?s a tow from/i.test(row.reply)) { row.reply = 'Yeah, there is no ticket available right now, but if there is any ticket, I will send it to you right away.'; } // never invent a job
    if (who === 'them' && row.reply && (row.noHold || row.byRule) && !row.addr && t0 && t0.s >= 0.8 && t0.reply && trTeamOwn(r, t0.d) && !/make and model|hold on|let me check|repeat|go ahead/i.test(t0.reply) && trSim(t0.reply, row.reply) < 0.9) { row.alts = [{ reply: row.reply }, ...(row.alts || [])]; row.reply = t0.reply; row.match = t0; row.team = true; delete row.guess; } // 👥 the team corrected this answer – use theirs
    const party = H.party || row.match?.d.party;
    const askedMM = H.log.some((x) => (x.who === 'me' && /\b(make|model)\b/i.test(x.text)) || (x.who === 'them' && ((x.rules || []).some((q) => /gave the vehicle/i.test(q.rule || '')) || TR_CARS.test(trCarText(x.text)))));
    const givesCar = !row.addr && ((row.rules || []).some((q) => /gave the vehicle/i.test(q.rule || '')) || (party !== 'driver' && TR_CARS.test(trCarText(text))));
    if (givesCar && H.addrStep === 'ask' && !(H.addrCheck && row.reply)) { row.reply = H.addrCheck ? 'Thank you. Can you please tell me the pickup address, so I can confirm it with the ticket?' : 'Thank you. What is the new pickup address?'; row.noHold = true; row.alts = []; } /* in the middle of an address change */
    if (givesCar && party !== 'driver' && H.addrStep !== 'ask' && (!row.reply || row.unclear || !/hold on|let me check/i.test(row.reply))) { row.reply = 'Thank you. Please hold on, let me check.'; delete row.unclear; delete row.hold; } // they described the car → check the dashboard
    if (!row.noHold && askedMM && row.reply && /make and model/i.test(row.reply)) { row.reply = row.match?.later || null; row.hold = null; }
    if (askedMM && !row.reply && who === 'them' && /\b(ok|okay|alright|thank|thanks|fine|great)\b/i.test(text)) { row.reply = "You're welcome. The driver is on the way, and I'll keep you updated."; row.noHold = true; delete row.unclear; } // they confirm – close nicely
    if (row.noHold) { /* a quick answer – no hold */ }
    else if (row.reply && party !== 'driver' && !askedMM && !givesCar && !/make and model/i.test(row.reply)) row.hold = 'Okay. Can you please tell me the make and model of the vehicle?', row.first = 'ask'; // always ask the vehicle first
    else if (row.reply && party !== 'driver' && r.hold && !/hold on|let me check|make and model|\?\s*$/i.test(row.reply)) row.hold = r.hold; // (not before a question like "make and model?") // customers / insurance: always hold first
    if (row.guess && row.reply !== row.guessReply) delete row.guess; /* a clear rule took over – not a guess any more */
    if (row.reply) { // the team's preferred wording first, the other good answers as options
      const orig = row.reply, main = trPref(r, orig), seen = new Set([main.toLowerCase()]);
      const opts = row.off || H.log.some((x) => x.off) ? [] : [orig, ...((r.alts || {})[orig] || []), ...((r.alts || {})[main] || []), ...(row.alts || []).map((a) => a.reply)]
        .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()) && !(/\byes,? i have one\b|it'?s a tow from/i.test(t)));
      const R = trRefine(main), seen2 = new Set([R.toLowerCase()]);
      row.reply = R; row.alts = opts.map(trRefine).filter((t) => !seen2.has(t.toLowerCase()) && seen2.add(t.toLowerCase())).slice(0, 3).map((t) => ({ reply: t })); // every suggestion is cleaned up first
    }
    if (row.hold) row.hold = trRefine(trPref(r, row.hold));
    if (who === 'them' && carry && carry.who === 'them' && carry.reply && (row.unclear || !row.reply)) { for (const k of ['reply', 'hold', 'first', 'alts', 'match', 'rules', 'noHold', 'eta', 'cancel', 'off', 'addr']) if (carry[k] !== undefined) row[k] = carry[k]; delete row.unclear; delete row.partial; } /* the longer version wasn't understood as well – keep the good hint */
    const dangling = /\b(to|the|a|an|my|i|so|and|but|of|for|with|your|like|want|would|just|if|when|because|um|uh)\W*$/i.test(text);
    if (row.guess && row.reply) { row.alts = [{ reply: TR_REPEAT[0] }, ...(row.alts || []).filter((a) => a.reply !== TR_REPEAT[0])].slice(0, 3); if (trWords(text).length <= 7 || dangling) row.partial = true; }
    if (who === 'them' && !row.addr && !row.noHold && trWords(text).length <= 3 && !(t0 && t0.s >= 0.6)) row.partial = true; /* two or three words – he is still talking, wait for the rest */ /* show the guess, but keep listening – his next words join this line */
    else if (who === 'them' && !row.addr && !row.noHold && dangling && row.match && row.match.s < 0.5 && !row.cancel) { delete row.reply; row.alts = []; row.unclear = true; row.hold = null; } /* a weak guess on half a sentence – don't show it */
    if (who === 'them' && row.unclear && !row.reply && (trWords(text).length <= 5 || dangling)) { row.partial = true; delete row.unclear; } /* half a sentence – wait for the rest, keep the last good hint */
    H.log.push(row); if (H.log.length > 200) H.log.shift();
    paint();
    if (H.bot && who === 'them' && TR_STOPFN) { TR_BOT.waited = 0; clearTimeout(TR_BOT.wait); clearTimeout(TR_BOT.back); TR_BOT.wait = setTimeout(botTurn, row.partial ? 1800 : row.reply && !row.guess ? 500 : 900); }
  };
  /* 🤖 Bot dispatcher: says the answer out loud (the caller hears it on the phone speaker / the call), and logs it as the dispatcher's line */
  const botEta = (t) => (r.eta && r.eta !== '40 to 50 minutes' ? String(t || '').replace(/40 to 50 minutes/g, r.eta) : t);
  const botSay = (lines) => {
    if (!lines.length) return; try { speechSynthesis.cancel(); } catch { /* */ }
    TR_BOT.talking = true; TR_BOT.stop = false; let i = 0; const span = { from: Date.now() }; TR_BOT.spans = [...(TR_BOT.spans || []).slice(-8), span];
    const next = () => {
      if (i >= lines.length || !TR_STOPFN || TR_BOT.stop) { span.to = Date.now(); TR_BOT.talking = false; TR_BOT.until = Date.now() + 1800; TR_BOT.said.forEach((x) => { if (x.at > Date.now()) x.at = Date.now(); }); return; }
      const t = lines[i++]; H.log.push({ who: 'me', text: t, bot: true, at: Date.now() }); TR_BOT.said.push({ text: t, at: Date.now() + 60000 }); TR_BOT.said = TR_BOT.said.slice(-6); paint();
      trSpeak(t, 0.95, () => { TR_BOT.talking = false; }, () => setTimeout(next, i < lines.length ? 1800 : 0));
    };
    next();
  };
  const botTurn = () => {
    if (!TR_STOPFN || !H.bot || TR_BOT.talking) return;
    const lastMe = H.log.map((x) => x.who === 'me').lastIndexOf(true), rows = H.log.slice(lastMe + 1).filter((x) => x.who === 'them' && !x.ack);
    const rp = rows[rows.length - 1]; if (rp?.repeatLast) return botSay(rp.repeatLast.map((t, k) => (k || /^(yes|sure)\b/i.test(t) ? t : 'Sure. ' + t.replace(/^(okay|alright)[.,!]?\s+/i, '')))); // "can you repeat that?" → the same answer again
    if (!rows.length) { const l = H.log[H.log.length - 1]; if (l && l.who === 'them' && l.ack && /\b(thank|thanks|bye)\b/i.test(l.text)) botSay([H.party === 'driver' ? 'You are welcome. Drive safe, and call me if you need anything.' : H.log.some((x) => x.bot && /anything else/i.test(x.text)) ? 'Alright, thank you for calling Colonial Towing. Have a great day!' : "You're welcome. Is there anything else I can help you with?"]); return; } // "okay, thank you" – close the call nicely
    const good = [...rows].reverse().find((x) => x.reply && !x.partial) || [...rows].reverse().find((x) => x.reply), last = rows[rows.length - 1];
    const gaveEta = H.log.some((x) => x.who === 'me' && /\bminutes\b/i.test(x.text));
    if (!good && gaveEta && /^\W*(it'?s\s*)?\$?\d[\d.,\s$-]*(minutes?)?\W*$/i.test(last.text.replace(/\b(it'?s|is|that)\b/gi, ''))) return botSay([`Yes, ${r.eta || '40 to 50 minutes'}. I'm really sorry for the wait, the driver is on the way and will be there as soon as possible.`]); // "40?!" – surprised by the ETA
    if (good) return botAnswer(good);
    const dangl = /\b(that|and|so|to|the|a|my|i|but|because|if|about|for|with|um|uh|like)\W*$/i.test(last.text);
    if (dangl && (TR_BOT.waited || 0) < 1) { TR_BOT.waited = (TR_BOT.waited || 0) + 1; TR_BOT.wait = setTimeout(botTurn, 3500); return; } // still talking – give them time
    TR_BOT.waited = 0;
    if (dangl) return botSay(['Yes, go ahead, I am listening.']);
    if (trWords(rows.map((x) => x.text).join(' ')).length >= 2) botSay([botStuck() ? botFallback() : TR_REPEAT[0]]); // not understood – ask again once, then a safe answer instead of asking again
  };
  const botStuck = () => { const lb = [...H.log].reverse().find((x) => x.who === 'me'); return lb && lb.bot && /repeat|say that again/i.test(lb.text); };
  const botFallback = () => { const caller = H.party !== 'driver';
    return caller ? `I'm sorry about that. Let me check it with the driver and I'll call you back in a few minutes. The driver is on the way and will be there in ${r.eta || '40 to 50 minutes'}.` : "Sorry, the line is not clear. Let me call you back in a few minutes."; };
  const botAnswer = (row) => {
    if (TR_BOT.talking) return;
    const out = [];
    if (row.unclear && !row.reply) out.push(botStuck() ? botFallback() : TR_REPEAT[0]);
    else if (botStuck() && !row.eta && !row.cancel && /^please hold on, let me check\.?$/i.test(row.reply || '')) out.push(botFallback()); // asked to repeat, still only a weak guess – a safe answer
    else if (row.hold && /\?\s*$/.test(row.hold)) out.push(row.hold); // a question first (make and model?) – wait for their answer
    else if (row.hold && /hold on|let me check/i.test(row.hold)) out.push(row.hold); // put on hold – the come-back below gives the answer
    else { if (row.hold) out.push(row.hold); if (row.reply && row.reply !== row.hold) out.push(botEta(row.reply)); }
    for (let k = 0; k < out.length; k++) if (H.log.some((x) => x.bot && trSim(x.text, out[k]) >= 0.6)) { const cand = (row.alts || []).map((a) => botEta(a.reply)), alt = [...cand.filter((t) => !/repeat|say that again/i.test(t)), ...cand.filter((t) => /repeat|say that again/i.test(t))].find((t) => !H.log.some((x) => x.bot && trSim(x.text, t) >= 0.6)); /* a real answer before "repeat that" */ if (alt) out[k] = alt; } // never the same sentence twice
    botSay(out.filter(Boolean));
    // only "please hold on, let me check" → come back after a few seconds with the answer, like a dispatcher who checked the dashboard
    clearTimeout(TR_BOT.back);
    if (out.length && /hold on|let me check/i.test(out[out.length - 1]) && H.party !== 'driver') {
      const n = H.log.length;
      TR_BOT.back = setTimeout(() => { if (!TR_STOPFN || !H.bot || H.log.slice(n).some((x) => x.who === 'them' || (x.who === 'me' && !x.bot))) return;
        const q = [...H.log.slice(0, n)].reverse().find((x) => x.who === 'them' && x.match && !/make and model/i.test(x.reply || '') && x !== row) || row, m = q.match, safe = m?.later && m.s >= 0.85 && /\b(minutes?|on the way|coming|close)\b/i.test(m.later) && !/cancel|hold on|let me check|refund|new tow/i.test(m.later); // only a close match about the driver coming
        const later = row.addrOk ? `Yes, the pickup address on the ticket is correct, and the driver is on the way. He will be there in ${r.eta || '40 to 50 minutes'}.` : safe ? botEta(m.later) : `I just checked with the driver, he is on the way and will be there in ${r.eta || '40 to 50 minutes'}.`;
        botSay([/thank you for holding/i.test(later) ? later : 'Thank you for holding. ' + later]); }, 7000);
    }
  };
  H.botGreet = () => { if (H.bot && r.greeting && H.party && H.party !== 'driver' && !H.log.length) botSay([r.greeting]); };
  const paint = () => {
    const last = [...H.log].reverse().find((x) => x.who === 'them' && !x.ack);
    let hintRow = [...H.log].reverse().find((x) => x.who === 'them' && !x.ack && (x.reply || x.unclear)); // the last thing we know how to answer
    if (hintRow?.unclear) { const lastMe = H.log.map((x) => x.who).lastIndexOf('me'), good = [...H.log].reverse().find((x) => x.who === 'them' && x.reply && H.log.indexOf(x) > lastMe); if (good) hintRow = good; } /* don't wipe a good suggestion for a line we didn't understand */
    const greetFirst = r.greeting && H.party && H.party !== 'driver' && !H.log.some((x) => x.who === 'me');
    const trEta = (t) => (r.eta && r.eta !== '40 to 50 minutes' ? String(t || '').replace(/40 to 50 minutes/g, r.eta) : t);
    let hint = hintRow ? (hintRow.unclear
        ? `<div class="tr-hint-say warn">🙋 SAY: <b>${esc(TR_REPEAT[0])}</b></div><div class="small muted">or: ${esc(TR_REPEAT[1])}</div>`
        : `${hintRow.guess ? `<div class="tr-hint-guess">🤔 Not fully clear – best guess, they mean: <b>“${esc(hintRow.guess)}”</b>${hintRow.partial ? ' <span class="small muted">· still listening…</span>' : ''}</div>` : ''}${hintRow.hold ? `<div class="tr-hint-hold">${hintRow.first === 'ask' ? '🚗 FIRST ASK' : '⏳ FIRST SAY'}: <b>${esc(hintRow.hold)}</b></div>` : ''}
           <div class="tr-hint-say">💬 ${hintRow.hold ? 'THEN SAY' : 'SAY'}: <b>${esc(trEta(hintRow.reply))}</b> <button class="sm ghost" data-say="${esc(hintRow.reply)}" aria-label="Listen">🔊</button></div>
           ${hintRow.eta ? `<div class="tr-hint-hold" style="margin-top:.35rem">⏱ Main ETA: <b>${esc(r.eta || '40 to 50 minutes')}</b> – say “four zero” clearly</div>` : ''}
           ${hintRow.alts?.length ? `<div class="tr-opts">${hintRow.alts.map((a) => `<div class="small">or: “${esc(trEta(a.reply))}” <button class="sm ghost" data-say="${esc(trEta(a.reply))}">🔊</button></div>`).join('')}</div>` : ''}`)
      : greetFirst ? `<div class="tr-hint-say">👋 SAY: <b>${esc(r.greeting)}</b> <button class="sm ghost" data-say="${esc(r.greeting)}" aria-label="Listen">🔊</button></div>`
      : `<div class="small muted">${TR_STOPFN ? 'Listening… the answer to say will appear here.' : 'Press Start listening – the answer to say will appear here.'}</div>`;
    const name = H.party ? TR_PARTY[H.party] : '👤 Them';
    // the dispatcher just put them on hold → when coming back: "Are you there, sir / ma'am? Thank you for holding." then the answer
    const lastRow = H.log[H.log.length - 1];
    if (lastRow && lastRow.who === 'me' && /hold on|let me check/i.test(lastRow.text) && !/thank you for holding/i.test(lastRow.text)) {
      let ans = hintRow && !hintRow.unclear ? (/hold on|let me check|make and model/i.test(hintRow.reply || '') ? hintRow.match?.later : hintRow.reply) : null;
      if (H.log.some((x) => x.cancel)) { ans = `I just checked, your ticket is not cancelled. The driver is on the way, he will be there in ${r.eta || '40 to 50 minutes'}.`; var ansOr = 'If it WAS cancelled: “I just checked, and yes, this ticket was cancelled. Please call your roadside assistance to request a new tow.”'; }
      else if ((!ans || /hold on|let me check/i.test(ans)) && H.log.some((x) => x.eta)) ans = `I just checked with the driver, he will be there in ${r.eta || '40 to 50 minutes'}.`; // they asked for the ETA
      const back = (r.back || "Are you there, sir / ma'am? Thank you for holding.");
      hint = `<div class="tr-hint-hold">🔙 WHEN YOU'RE BACK, SAY: <b>${esc(back)}</b></div>${ans ? `<div class="tr-hint-say">💬 THEN SAY: <b>${esc(String(ans).replace(/^thank you for holding\.\s*/i, ''))}</b> <button class="sm ghost" data-say="${esc(ans)}">🔊</button></div>${typeof ansOr !== 'undefined' && ansOr ? `<div class="small muted" style="margin-top:.3rem">${esc(ansOr)}</div>` : ''}` : '<div class="small muted" style="margin-top:.25rem">Then tell them what you found (ETA, driver status…).</div>'}`;
    }
    const hintBox = `<div class="tr-hint ${hintRow?.unclear ? 'warn' : ''}">
        ${last ? `<div class="tr-hint-heard"><span class="small muted">${esc(name)} said:</span> “${trNums(esc(last.text))}”</div>` : ''}
        ${(last?.rules || []).filter((x) => x.rule).map((x) => `<div class="tr-rule">📏 <b>Rule:</b> ${esc(x.rule)}</div>`).join('')}
        ${hint}
      </div>`;
    const logHtml = H.log.map((x, i) => `<div class="tr-msg ${x.who}" data-flip="${i}"><span class="small muted">${x.who === 'me' ? '🧑 You' : esc(name)}</span><br>${trNums(esc(x.text))}${x.match && x.match.s >= 0.4 && x.who === 'them' ? `<div class="small muted">🧠 ${esc(x.match.text)}</div>` : ''}${x.reply ? `<div class="small" style="margin-top:.2rem">💬 ${esc(trEta(x.reply))}</div>` : ''}${x.who === 'me' && x.sugg && !x.voted ? `<div class="tr-vote">${x.learnOnly ? `<span class="small muted">The app didn't know what to say here.</span><div class="row" style="gap:.3rem;margin-top:.2rem"><button class="sm ghost" data-vdn="${i}">🧠 Learn my answer</button></div>` : `<span class="small muted">App suggested: “${esc(x.sugg)}”</span><div class="row" style="gap:.3rem;margin-top:.2rem"><button class="sm ghost" data-vup="${i}">👍 App's answer is good</button><button class="sm ghost" data-vdn="${i}">👎 Mine is better</button></div>`}</div>` : x.voted ? `<div class="small muted">${x.voted === 'up' ? '👍 kept the app\'s answer' : '👎 learned your answer'}</div>` : ''}</div>`).join('');
    const meBtn = `<button type="button" id="trMe" class="tr-me ${H.meHold ? 'on' : ''}">${H.meHold ? '🧑 Dispatcher speaking… (let go when done)' : '🧑 HOLD while YOU speak (or hold Space)'}</button>`;
    const typeRow = `<div class="row" style="gap:.4rem;flex-wrap:nowrap"><input id="trQ" placeholder="Type what they said and press Enter"><button class="secondary" id="trQgo">Find</button></div>`;
    document.body.classList.toggle('tr-focus-on', !!TR_STOPFN);
    if (TR_STOPFN) {
      // 🎯 focus mode: hint on top, conversation in the middle, the hold button at the bottom
      box.innerHTML = `<div class="tr-focus"><div class="tr-f-in">
        <div class="tr-f-top">
          <div class="row between" style="flex-wrap:nowrap;gap:.5rem"><b>🎧 ${H.party ? esc(TR_PARTY[H.party]) : 'Live call'}</b><button id="trLis" class="danger sm">⏹ Stop</button></div>
          ${hintBox}
          <div id="trLive" style="margin-top:.4rem;min-height:1.2em"></div>
        </div>
        <div class="tr-f-mid tr-log">${logHtml || `<p class="small muted" style="text-align:center;margin-top:1.5rem">The conversation will appear here.<br>Hold the button below whenever <b>you</b> talk.</p>`}</div>
        <div class="tr-f-bot">${typeRow}${H.whisper && H.laptop && !TR_MOBILE ? `${meBtn}<div class="small muted" style="text-align:center;margin-top:.25rem">🧠 Laptop sound = ${esc(name)} · your mic is ON only while you hold 🧑 · tap a line above to fix who said it</div>` : `${meBtn}<div class="small muted" style="text-align:center;margin-top:.25rem">Holding = you (dispatcher) · not holding = ${esc(name)} · tap a line above to fix who said it</div>`}</div>
      </div></div>`;
    } else {
      box.innerHTML = `<div class="card">
      <div class="row between"><h3 style="margin:0">🎧 Live call helper</h3><span class="small muted">${H.party ? 'Last call: ' + TR_PARTY[H.party] : ''}</span></div>
      ${TR_MOBILE ? '' : `<label class="small inline-check" style="margin-top:.5rem;display:flex;gap:.4rem;align-items:flex-start"><input type="checkbox" id="trWh" ${H.whisper ? 'checked' : ''}> <span>🧠 <b>Better hearing</b> – free Whisper (like ChatGPT voice), runs on this laptop.</span></label>
      <div class="small" style="margin:.2rem 0 0 1.6rem" id="trWdl">
        ${trWReady() ? '✅ Downloaded on this laptop' : `<button type="button" class="sm secondary" id="trWdlBtn">⬇️ Download better hearing (about ${TR_W_MODELS[trWModel()][1]} MB, one time)</button>`}</div>
      ${H.whisper ? `<div class="small" style="margin:.2rem 0 0 1.6rem"><label class="inline-check"><input type="radio" name="trWhere" value="phone" ${H.laptop ? '' : 'checked'}> 📱 Phone on speaker next to the laptop (hold 🧑 when you talk)</label><br>
        <label class="inline-check"><input type="radio" name="trWhere" value="laptop" ${H.laptop ? 'checked' : ''}> 💻 Vonage / WhatsApp on this laptop – Chrome asks what to share: <b>Entire screen</b> + tick <b>Share system audio</b> (hold 🧑 when you talk)</label></div>` : ''}`}
      <label class="small inline-check" style="margin-top:.5rem;display:flex;gap:.4rem;align-items:flex-start"><input type="checkbox" id="trBotOn" ${H.bot ? 'checked' : ''}> <span>🤖 <b>Bot dispatcher</b> – the bot says the answers out loud by itself (for practice: you play the driver / customer / insurance; or a call on the phone speaker)</span></label>
      <div class="row" style="gap:.5rem;margin-top:.5rem"><button id="trLis">▶ Start listening</button>
        ${H.log.length ? `<button class="secondary" id="trSave">✏️ Fix & save call</button><button class="ghost" id="trClear">New call</button>` : ''}</div>
      ${H.log.length ? `<div class="small muted" style="margin-top:.3rem">📝 Saved to Dialogues and Practice${H.savedId ? ' ✓' : ' when you press Stop'}.</div>` : `<p class="small muted" style="margin:.4rem 0 0">Call on <b>speaker</b> → <b>Start listening</b> → choose who is calling. A full-screen focus view opens: hint on top, conversation in the middle, the 🧑 button at the bottom (hold it whenever <b>you</b> talk).</p>`}
      ${hintBox}
      <div style="margin-top:.6rem">${typeRow}</div>
      ${H.log.length ? `<h3 style="margin:1rem 0 .3rem">📝 Call log <span class="small muted">(tap a line if the wrong person is shown)</span></h3><div class="tr-chat tr-log">${logHtml}</div>` : ''}
    </div>`;
    }
    box.querySelectorAll('[data-say]').forEach((b) => b.onclick = () => trSpeak(b.dataset.say));
    const lg = box.querySelector('.tr-log'); if (lg) lg.scrollTop = lg.scrollHeight;
    const btn = box.querySelector('#trLis'), live = box.querySelector('#trLive');
    /** While someone is still talking: show their words big and the best answer so far – no waiting. */
    let pvT = 0;
    const preview = (t) => {
      const fixed = trFix(t); let hint = '';
      if (trWords(fixed).length >= 2 && Date.now() - pvT > 150) {
        pvT = Date.now();
        const pool = H.party ? them.filter((x) => x.d.party === H.party) : them;
        const b0 = pool.map((p) => ({ ...p, s: score(fixed, p) })).sort((a, b) => b.s - a.s)[0];
        const rh = trRuleHits(fixed, r.rules).find((x) => x.say);
        const rep = b0 && b0.s >= 0.3 ? b0.reply : rh?.say;
        if (rep) hint = `<div class="tr-livehint">💬 ${esc(rep)}</div>`;
      }
      const lv = box.querySelector('#trLive'); if (!lv) return; // the screen may have been redrawn
      if (hint) lv.dataset.hint = hint; else hint = lv.dataset.hint || '';
      const meNow = H.meHold;
      lv.innerHTML = `<div class="tr-livetext ${meNow ? 'me' : ''}">${meNow ? '🧑 You' : '🎙'} ${trNums(esc(fixed))}<span class="tr-dot">…</span></div>${meNow ? '' : hint}`;
    };
    const begin = async () => {
      TR_ONSTOP = () => autoSave(); // stopping (or leaving the page) saves the written call
      H.diag = null; setTimeout(() => H.botGreet?.(), 600); if (H.whisper && !TR_MOBILE) return beginWhisper();
      TR_STOPFN = trListenConf((t, fin, conf, span) => { if (!fin) { preview(t); return; } const lv = box.querySelector('#trLive'); if (lv) { lv.innerHTML = ''; delete lv.dataset.hint; } if (t) handle(t, conf, span); }, () => { if (TR_STOPFN) { TR_STOPFN = null; paint(); } });
      paint();
    };
    /** 🧠 Whisper: sentences cut by pauses, written on this laptop. Laptop call: laptop sound = caller, mic = you (written separately). */
    const beginWhisper = async () => {
      const ctx = TR_WCTX && TR_WCTX.state !== 'closed' ? TR_WCTX : new AudioContext({ sampleRate: 16000 }); TR_WCTX = null; try { await ctx.resume(); } catch { /* */ }
      const note = (h) => { const lv = box.querySelector('#trLive'); if (lv) lv.innerHTML = h; };
      const prog = (pct, mb) => note(`<div class="notice small">🧠 Getting the better hearing ready: <b>${pct}%</b> of ${mb} MB…</div>`);
      let W = trWhisper(prog); let slowRuns = 0;
      const streams = [], cutters = []; let stopped = false, lastSys = { t: '', at: 0 };
      H.diag = [`whisper · ${H.laptop ? 'laptop call' : 'phone on speaker'} · ${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || ''}`];
      const dg = (x) => { H.diag.push(new Date().toISOString().slice(11, 19) + ' ' + x); if (H.diag.length > 200) H.diag.shift(); };
      let meterT = null;
      const stopAll = () => { if (stopped) return; stopped = true; clearInterval(meterT); cutters.forEach((c) => c.stop()); streams.forEach((st) => st.getTracks().forEach((t) => t.stop())); ctx.close().catch(() => {});
        dg(`stopped · heard ${H.log.length} lines · model ${W.model} · load ${W.loadMs != null ? (W.loadMs / 1000).toFixed(1) + 's' : 'not ready'}`);
        api('/api/trainer/diag', { method: 'POST', body: { diag: H.diag } }).catch(() => {}); // always keep the listening record, even when nothing was heard
        const mt = document.getElementById('trMeter'); if (mt) mt.remove(); };
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: H.laptop ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
        streams.push(mic);
        let sys = null;
        if (H.laptop) {
          const d = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false }, systemAudio: 'include', windowAudio: 'system', selfBrowserSurface: 'exclude' });
          streams.push(d); if (!d.getAudioTracks()[0]) { stopAll(); toast('No sound was shared. Choose “Entire screen” and tick “Share system audio”.', true); return paint(); }
          sys = new MediaStream([d.getAudioTracks()[0]]); d.getAudioTracks()[0].addEventListener('ended', () => { if (TR_STOPFN) { trStop(); paint(); } });
        }
        let pending = 0; const chain = { p: Promise.resolve() };
        let sysCut = null;
        const seg = (who) => (audio, sp) => {
          if (who === 'mic' && sysCut && !H.laptop) { // 🔇 the mic also hears Vonage through the speakers: drop mic sound that came while the laptop was playing the caller
            const share = () => sysCut.activeShare(sp.from + 200, sp.to - 300);
            const sh = share(); if (sh >= 0.25) { dg(`mic ${sp.secs.toFixed(1)}s dropped – laptop sound was playing (${Math.round(sh * 100)}%)`); return; }
          }
          if (H.bot && who === 'mic' && !H.laptop && !H_HOLD()) { const sh = trBotShare(sp.from, sp.to); if (sh >= 0.5) { dg(`mic ${sp.secs.toFixed(1)}s dropped – the bot was speaking (${Math.round(sh * 100)}%)`); return; } } // 🤖 its own voice – don't write it (it blocked the caller's lines for seconds)
          if (who === 'mic' && sp.peak < 0.03) { dg(`mic ${sp.secs.toFixed(1)}s dropped – too quiet (${sp.peak.toFixed(3)})`); return; }
          const held = who === 'mic' && (H.laptop || !!H_HOLD()), src = H.laptop ? who : null; pending++; note('<div class="small muted">✍️ writing…</div>');
          const job = { who, audio, sp, held, src, n: 1 };
          const last = queue[queue.length - 1];
          if (last && last.who === who && last.held === held && sp.from - last.sp.to < 6000 && last.sp.secs + sp.secs < 24) { // ⚡ still busy with an earlier line: join this one to the waiting one – one run for both (each run costs the same, short or long)
            const gap = new Float32Array(Math.round(16000 * 0.3)), a = new Float32Array(last.audio.length + gap.length + audio.length); a.set(last.audio, 0); a.set(gap, last.audio.length); a.set(audio, last.audio.length + gap.length);
            last.audio = a; last.sp = { from: last.sp.from, to: sp.to, secs: last.sp.secs + sp.secs, peak: Math.max(last.sp.peak, sp.peak) }; last.n++; pending--; return;
          }
          queue.push(job); pump();
        };
        const queue = []; let busy = false;
        const pump = () => { if (busy || !queue.length) return; busy = true; const { who, audio, sp, held, src, n } = queue.shift();
          chain.p = chain.p.then(() => W.ready).then(() => W.run(audio, who)).then((raw) => {
            busy = false; setTimeout(pump, 0);
            pending--; dg(`${who} ${sp.secs.toFixed(1)}s${n > 1 ? ` (${n} lines joined)` : ''} peak ${sp.peak.toFixed(3)} · ${W.lastMs} ms${W.split ? ' [sound ' + W.split.replace('+', ' ms + words ') + ' ms]' : ''} (${W.model}) → "${raw}"`);
            if (W.model === 'best' && W.lastMs > 7000 && ++slowRuns >= 1) { // this laptop is too slow for Best: switch to Fast
              try { localStorage.setItem('trWModel', 'fast'); } catch { /* */ } slowRuns = -99; dg('Best too slow – switching to Fast');
              toast('🧠 Best hearing is too slow on this laptop – switched to Fast', true); W = trWhisper(prog);
            }
            if (stopped) return; const t = trNoHindi(trWClean(raw, sp.secs));
            if (!pending) note(''); if (!t) return;
            if (who === 'sys') lastSys = { t, at: Date.now() }; else if (H.laptop && lastSys.t && Date.now() - lastSys.at < 8000 && trSim(t, lastSys.t) >= 0.6) return; // the mic heard the caller from the speakers
            handle(t, null, { from: sp.from, to: sp.to, held, src });
          }).catch((e) => { busy = false; setTimeout(pump, 0); pending--; dg('error ' + e.message); if (e.message !== 'switched') toast('Better hearing problem: ' + e.message, true); });
        };
        cutters.push(trCutter(ctx, mic, seg('mic'), { gate: H.laptop ? () => !H_HOLD() : null, silMs: 650, softMs: 4000, softSil: 220, maxMs: 10000, onStart: () => note(`<div class="small muted">${H.laptop || H_HOLD() ? '🧑 You' : '🎙'} …</div>`) }));
        if (sys) { sysCut = trCutter(ctx, sys, seg('sys'), { min: 0.008, silMs: 650, softMs: 4000, softSil: 220, maxMs: 10000, onStart: () => note('<div class="small muted">🎙 …</div>') }); cutters.push(sysCut); }
        TR_STOPFN = stopAll; paint();
        const bars = (v) => { const n = Math.min(8, Math.round(Math.sqrt(v / 0.25) * 8)); return '▮'.repeat(n) + '<span style="opacity:.25">' + '▮'.repeat(8 - n) + '</span>'; };
        meterT = setInterval(() => { // live: is sound coming in, and how many lines are waiting to be written
          let mt = document.getElementById('trMeter'); const lis = document.getElementById('trLis'); if (!lis) return;
          if (!mt) { mt = document.createElement('div'); mt.id = 'trMeter'; mt.className = 'small muted'; mt.style.cssText = 'margin-top:.35rem;font-family:monospace'; lis.parentElement.after(mt); }
          const c0 = cutters[0], c1 = cutters[1];
          mt.innerHTML = `${c1 ? `🔊 Laptop sound ${bars(c1.level)}${c1.speaking ? ' 🗣' : ''} · ` : ''}🎙 Mic ${c0.gated ? '⏸ off – hold 🧑 to talk' : bars(c0.level) + (c0.speaking ? ' 🗣' : '')} · ${W.loadMs == null ? '⏳ loading' : pending ? `✍️ ${pending} waiting` : '✅ ready'} · ${{ best: '🎯 Best', fast: '⚡ Fast', quick: '🚀 Quickest' }[W.model]}${W.device === 'webgpu' ? ' (graphics)' : W.device ? ' (processor)' : ''}${W.lastMs ? ` · ${(W.lastMs / 1000).toFixed(1)}s a line` : ''}`;
        }, 300);
        W.ready.then(() => { trWSetReady(); dg(`ready · ${W.device || '?'} · test ${W.warmMs} ms${W.note ? ' · ' + W.note : ''}`); if (!stopped) note('');
          if (W.model === 'fast' && (W.plainMs || W.warmMs) > 4000) { try { localStorage.setItem('trWModel', 'quick'); } catch { /* */ } dg(`Fast too slow here (${W.plainMs || W.warmMs} ms) – switching to Quick`); toast('🧠 This laptop is slow – switched to Quick hearing so it keeps up with the call', true); W = trWhisper(prog); W.ready.then(() => dg(`ready · quick · test ${W.warmMs} ms${W.note ? ' · ' + W.note : ''}`), () => {}); }
          if (W.model === 'best' && W.device !== 'webgpu' && W.warmMs > 6000) { try { localStorage.setItem('trWModel', 'fast'); } catch { /* */ } slowRuns = -99; dg('Best too slow on the test – switching to Fast'); toast('🧠 Best hearing is too slow on this laptop – using Fast', true); W = trWhisper(prog); W.ready.then(() => dg(`ready · ${W.device} · test ${W.warmMs} ms (fast)`), () => {}); } }, (e) => { dg('load error ' + e.message); if (stopped) return; toast('Better hearing could not load – using the normal listening for this call', true); trStop(); H.whisper = false; paint(); setTimeout(() => begin(), 300); });
      } catch (e) { stopAll(); toast(e?.name === 'NotAllowedError' ? 'Sharing or the microphone was not allowed' : 'Could not start: ' + (e?.message || e), true); paint(); }
    };
    btn.onclick = () => {
      if (TR_STOPFN) { trStop(); paint(); return; }
      if (H.whisper && !TR_MOBILE && !TR_WCTX) { try { TR_WCTX = new AudioContext({ sampleRate: 16000 }); } catch { /* */ } } // on the press itself, so Chrome lets it run
      if (H.party && H.log.length) return begin(); // same call, listening again
      openModal(`<h2>📞 Who is this call from?</h2><div class="tr-who">${Object.entries(TR_PARTY).map(([k, l]) => `<button type="button" class="tr-who-btn" data-who="${k}">${l}</button>`).join('')}</div>
        <button type="button" class="ghost" id="cx" style="margin-top:.6rem">Cancel</button>`, (m) => {
        m.querySelector('#cx').onclick = closeModal;
        m.querySelectorAll('[data-who]').forEach((b) => b.onclick = () => { closeModal(); H.log = []; H.addrStep = null; H.savedId = null; H.savedLen = 0; H.party = b.dataset.who; H.fixed = true; begin(); });
      });
    };
    const dl = box.querySelector('#trWdlBtn'); if (dl) dl.onclick = () => { const out = box.querySelector('#trWdl'); dl.disabled = true; dl.textContent = '⬇️ Starting…';
      const W = trWhisper((pct, mb) => { const o = document.getElementById('trWdl'); if (o) o.innerHTML = `⬇️ Downloading: <b>${pct}%</b> of ${mb} MB – keep this page open`; });
      W.ready.then(() => { trWSetReady(); const o = document.getElementById('trWdl'); if (o) o.innerHTML = '✅ Downloaded on this laptop – ready'; toast('Better hearing is ready'); },
        (e) => { const o = document.getElementById('trWdl') || out; if (o) o.innerHTML = `❌ Download failed (${esc(e.message)}) – check the internet and try again <button type="button" class="sm secondary" onclick="location.reload()">Retry</button>`;
          api('/api/trainer/diag', { method: 'POST', body: { diag: [`whisper download failed · ${trWModel()} · ${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || ''} · online ${navigator.onLine}`, String(e.message).slice(0, 280), String(W.note || '').slice(0, 280)] } }).catch(() => {}); }); };
    const bo = box.querySelector('#trBotOn'); if (bo) bo.onchange = () => { H.bot = bo.checked; try { localStorage.setItem('trBot', bo.checked ? '1' : ''); } catch { /* */ } if (!H.bot) { try { speechSynthesis.cancel(); } catch { /* */ } TR_BOT.talking = false; } };
    const wh = box.querySelector('#trWh'); if (wh) wh.onchange = () => { H.whisper = wh.checked; try { localStorage.setItem('trWhisper', wh.checked ? '1' : ''); } catch { /* */ } paint(); };
    box.querySelectorAll('[name="trWhere"]').forEach((el) => el.onchange = () => { H.laptop = el.value === 'laptop' && el.checked; try { localStorage.setItem('trLaptop2', H.laptop ? '1' : ''); } catch { /* */ } });
    const me = box.querySelector('#trMe');
    if (me) {
      const setLabel = () => { me.classList.toggle('on', !!H.meHold); me.textContent = H.meHold ? '🧑 Dispatcher speaking… (let go when done)' : '🧑 HOLD while YOU speak (or hold Space)'; };
      me.onpointerdown = (e) => { e.preventDefault(); clearTimeout(H.meRel); if (!H.meHold) { H.meHold = true; TR_CUT(true); } setLabel();
        const up = () => { document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up);
          clearTimeout(H.meRel); H.meRel = setTimeout(() => { H.meHold = false; TR_CUT(false); const b2 = box.querySelector('#trMe'); if (b2) { b2.classList.remove('on'); b2.textContent = '🧑 HOLD while YOU speak (or hold Space)'; } }, 250); }; // small delay: the last word arrives late (a new press cancels it)
        document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up); };
      me.oncontextmenu = (e) => e.preventDefault();
      // ⌨️ Space bar = hold too (not while typing in a box)
      TR_SPACE.press = () => { clearTimeout(H.meRel); if (!H.meHold) { H.meHold = true; TR_CUT(true); } const b2 = box.querySelector('#trMe'); if (b2) { b2.classList.add('on'); b2.textContent = '🧑 Dispatcher speaking… (let go of Space when done)'; } };
      TR_SPACE.release = () => { clearTimeout(H.meRel); H.meRel = setTimeout(() => { H.meHold = false; TR_CUT(false); const b2 = box.querySelector('#trMe'); if (b2) { b2.classList.remove('on'); b2.textContent = '🧑 HOLD while YOU speak (or hold Space)'; } }, 250); };
      if (!TR_SPACE.on) { TR_SPACE.on = true;
        const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable;
        document.addEventListener('keydown', (e) => { if (e.code !== 'Space' || typing(e) || !document.getElementById('trMe')) return; e.preventDefault(); if (!e.repeat) TR_SPACE.press?.(); });
        document.addEventListener('keyup', (e) => { if (e.code !== 'Space' || typing(e) || !document.getElementById('trMe')) return; e.preventDefault(); TR_SPACE.release?.(); });
        window.addEventListener('blur', () => { if (S.trH?.meHold) TR_SPACE.release?.(); }); }
    }
    box.querySelectorAll('[data-vup],[data-vdn]').forEach((b) => b.onclick = (e) => { e.stopPropagation(); const x = H.log[+(b.dataset.vup ?? b.dataset.vdn)]; if (!x) return; const up = b.dataset.vup != null;
      withBtn(b, async () => { await trVote(r, x.sugg, x.text, up, H.log[x.sugFrom]?.text, H.party || H.log[x.sugFrom]?.match?.d.party, x.learnOnly); x.voted = up ? 'up' : 'down'; const h = H.log[x.sugFrom]; if (h) h.voted = true; paint(); }); });
    box.querySelectorAll('[data-flip]').forEach((el) => el.onclick = () => { const x = H.log[+el.dataset.flip]; if (!x) return;
      x.who = x.who === 'me' ? 'them' : 'me'; trLearn(x.who, x.snd); delete x.reply; delete x.hold; delete x.unclear; delete x.match; H.savedLen = -1; paint(); if (H.savedId && !TR_STOPFN) autoSave(); });
    const q = box.querySelector('#trQ'); const go = () => { if (q.value.trim()) { handle(q.value.trim(), null); } };
    q.onkeydown = (e) => { if (e.key === 'Enter') go(); }; box.querySelector('#trQgo').onclick = go;
    box.querySelector('#trClear')?.addEventListener('click', () => { trStop(); H.log = []; H.addrStep = null; H.party = null; H.fixed = false; H.savedId = null; H.savedLen = 0; paint(); });
    box.querySelector('#trSave')?.addEventListener('click', async () => { trStop(); await autoSave(); const d = H.savedId && (await api('/api/trainer')).dialogues.find((x) => x.id === H.savedId); if (d) return trEdit(d); trEdit({ title: 'Call ' + new Date(now()).toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }), party: H.party || 'driver', situation: '', lines: H.log.map((x) => ({ who: x.who, text: x.text })).concat([]) }, true); });
  };
  paint();
}
/** Voice meter: the dispatcher talks straight into the mic (loud, full sound); the caller comes through a phone
 *  speaker (quieter, almost nothing above ~3.5 kHz). We measure both for every sentence and learn which is which. */
const TR_VOICE = {
  frames: [], ctx: null, stream: null, timer: null,
  async start() {
    if (this.timer || !navigator.mediaDevices?.getUserMedia || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return; // phones: the mic can't be shared with speech
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const an = this.ctx.createAnalyser(); an.fftSize = 2048; this.ctx.createMediaStreamSource(this.stream).connect(an);
      const f = new Float32Array(an.frequencyBinCount), tbuf = new Float32Array(an.fftSize), hz = this.ctx.sampleRate / an.fftSize;
      const cut = Math.round(3600 / hz), lo = Math.round(250 / hz), hi = Math.min(f.length, Math.round(8000 / hz));
      this.timer = setInterval(() => {
        an.getFloatTimeDomainData(tbuf); let sum = 0; for (const v of tbuf) sum += v * v; const rms = Math.sqrt(sum / tbuf.length);
        an.getFloatFrequencyData(f); let a = 0, b = 0; for (let i = lo; i < hi; i++) { const e = Math.pow(10, f[i] / 10); if (i < cut) a += e; else b += e; }
        this.frames.push({ t: Date.now(), rms, hf: b / ((a + b) || 1) }); if (this.frames.length > 1200) this.frames.splice(0, 200);
      }, 50);
    } catch { this.stop(); } // phone may not allow the mic twice – then we go by words only
  },
  stop() { clearInterval(this.timer); this.timer = null; try { this.stream?.getTracks().forEach((x) => x.stop()); this.ctx?.close(); } catch { /* */ } this.stream = this.ctx = null; this.frames = []; },
  /** sound of one sentence (between two times): only the loud (voiced) frames */
  measure(from, to) {
    const fr = this.frames.filter((x) => x.t >= from && x.t <= to); if (fr.length < 4) return null;
    const top = [...fr].sort((a, b) => b.rms - a.rms).slice(0, Math.max(3, Math.ceil(fr.length * 0.4)));
    return { lv: Math.log10(top.reduce((s0, x) => s0 + x.rms, 0) / top.length + 1e-6), hf: top.reduce((s0, x) => s0 + x.hf, 0) / top.length };
  },
};
const trProf = () => { try { return JSON.parse(localStorage.getItem('trVoice') || '{}'); } catch { return {}; } };
/** learn: add one sentence's sound to "me" or "them" (running average) */
function trLearn(who, m) {
  if (!m) return; const P = trProf(), o = P[who] || { lv: m.lv, hf: m.hf, n: 0 }, k = Math.min(o.n, 9);
  P[who] = { lv: (o.lv * k + m.lv) / (k + 1), hf: (o.hf * k + m.hf) / (k + 1), n: o.n + 1 }; localStorage.setItem('trVoice', JSON.stringify(P));
}
/** guess by sound: 'me' / 'them' / null (not sure) */
function trByVoice(m) {
  const P = trProf(); if (!m || !P.me || !P.them || P.me.n < 3 || P.them.n < 3) return null;
  const d = (q) => Math.abs(m.lv - q.lv) / 0.35 + Math.abs(m.hf - q.hf) / 0.08;
  if (d(P.them) - 0 < 0 || Math.abs(P.me.lv - P.them.lv) / 0.35 + Math.abs(P.me.hf - P.them.hf) / 0.08 < 2) return null; // the two voices sound alike (same room) – don't guess
  const a = d(P.me), b = d(P.them); if (Math.abs(a - b) < 0.8) return null; return a < b ? 'me' : 'them';
}
/** Listening for calls: one sentence at a time. Phones (Android Chrome) send every partial word as "final",
 *  so we never trust that – a sentence is finished only after a short pause; growing text replaces itself. */
/** Calls are in English, but with an accent or a faint line Chrome's engine sometimes fills gaps with Urdu / Hindi words
 *  ("phone mein awaaz", "aapka", "bhai kaisa"). Prefer the English guess and drop those words. */
const TR_HI = new Set('mein mujhe mujhko aap aapka aapki aapko aapke hai hain hamen hamein humein hum hamara bhai kaisa kaise kaisi kya kyun kyon nahi nahin theek thik dobara yah yeh woh wo karo karna karein raha rahi rahe hoga hogi tha thi awaaz awaz vivah raees rakhna yaad yad kannada chalisa hanuman kisi ji acha accha achha haan bolo abhi phir lekin aur mera meri mere tera teri apna apni wala wali kuch bahut zara jaldi gaadi gari kahan kidhar idhar udhar jana jao aao chalo'.split(' '));
const trHiCount = (t) => String(t).toLowerCase().split(/[^a-z']+/).filter((w) => TR_HI.has(w)).length;
const trNoHindi = (t) => String(t).split(/\s+/).filter((w) => !TR_HI.has(w.toLowerCase().replace(/[^a-z']/g, ''))).join(' ').replace(/\s+/g, ' ').trim();
/* ===== 🧠 Better hearing: free Whisper speech-to-text running inside Chrome on this laptop (like ChatGPT / Claude voice) ===== */
const TR_W_MODELS = { best: ['Xenova/whisper-small.en', 250], fast: ['Xenova/whisper-base.en', 80], quick: ['Xenova/whisper-tiny.en', 40] };
const trWModel = () => 'fast'; // one choice only (⚡ Fast worked best on the office laptops)
const trWReady = () => { try { return localStorage.getItem('trWhisperReady2_' + trWModel()) === '1'; } catch { return false; } };
const trWSetReady = () => { try { localStorage.setItem('trWhisperReady2_' + trWModel(), '1'); } catch { /* */ } };
/** words Whisper should expect on a tow dispatch call */
const TR_W_PROMPT = 'Colonial Towing. Tow truck, towing, pickup location, ETA, GOA, make and model, Ford Explorer, Toyota, Honda, Nissan, job ID, keys on the dashboard. Please hold on.';
const TR_W_LIB = location.origin + '/hear-engine.js'; // same site: needed for the extra processor threads
let TR_W = null; // { worker, ready: Promise, jobs: Map }
function trWhisper(onProgress) {
  if (TR_W && TR_W.model === trWModel()) { TR_W.onProgress = onProgress; return TR_W; }
  if (TR_W?.worker) { TR_W.jobs.forEach(([, no]) => no(new Error('switched'))); TR_W.worker.terminate(); } TR_W = null;
  const src = `let asr = null;
async function transcribe(audio, prompt) { let text = null;
  if (prompt && !self.noPrompt) { // dispatch words as a hint (Whisper's "previous text")
    try { const tk = asr.tokenizer, sp = tk.convert_tokens_to_ids(['<|startofprev|>', '<|startoftranscript|>', '<|notimestamps|>']);
      if (sp.some((x) => x == null)) throw new Error('no prompt tokens');
      const ids = [sp[0], ...tk.encode(' ' + prompt.trim(), { add_special_tokens: false }).slice(-180), sp[1], sp[2]];
      const tA = performance.now(); const feats = (await asr.processor(audio)).input_features; const tB = performance.now();
      const out = await asr.model.generate({ inputs: feats, decoder_input_ids: ids, max_new_tokens: 120 }); self.split = Math.round(tB - tA) + '+' + Math.round(performance.now() - tB);
      const seq = (out.tolist ? out.tolist() : out)[0].map(Number), at = seq.lastIndexOf(sp[2]);
      text = tk.decode(seq.slice(at >= 0 ? at + 1 : ids.length), { skip_special_tokens: true }).trim();
    } catch (err) { self.noPrompt = true; self.postMessage({ type: 'note', text: 'hint not used: ' + String(err && err.message || err).slice(0, 100) }); text = null; }
  }
  if (text == null) { const out = await asr(audio); text = String(out && out.text || '').trim(); }
  return text;
}
self.onmessage = async (e) => { const m = e.data;
  try {
    if (m.type === 'load') {
      let T = null, libErr = '';
      for (let k = 0; k < 3 && !T; k++) { try { T = await import(m.lib); } catch (err) { libErr = String(err && err.message || err).slice(0, 100); await new Promise((r) => setTimeout(r, 2000)); } }
      if (!T) throw new Error('could not get the hearing engine from cdn.jsdelivr.net (' + libErr + ')');
      T.env.allowLocalModels = false;
      const cores = self.navigator?.hardwareConcurrency || 2; // use the processor's cores (works when the page is cross-origin isolated)
      try { if (self.crossOriginIsolated) T.env.backends.onnx.wasm.numThreads = Math.min(6, Math.max(1, cores - 1)); } catch { /* */ }
      const realPipe = T.pipeline; // a file that fails to download (a network blip): try again
      const pipeline = async (...a) => { let last; for (let k = 0; k < 3; k++) { try { return await realPipe(...a); } catch (err) { last = err; const msg = String(err && err.message || err);
        if (!/fetch|network|Failed|ERR_/i.test(msg)) throw err; self.postMessage({ type: 'note', text: 'download retry ' + (k + 1) + ': ' + msg.slice(0, 80) }); await new Promise((r) => setTimeout(r, 2500)); } } throw last; };
      T = { ...T, pipeline };
      const progress_callback = (p) => { if (p.status === 'progress') self.postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total }); };
      const warm = async () => { const t0 = performance.now(); await asr(new Float32Array(16000 * 2)); return Math.round(performance.now() - t0); };
      let device = 'wasm', ms = 0, note = '';
      if (self.navigator && self.navigator.gpu) { // the graphics chip: usually many times faster
        try { const ad = await self.navigator.gpu.requestAdapter(); if (!ad) throw new Error('no graphics adapter');
          const tries = [...(ad.features.has('shader-f16') ? [{ encoder_model: 'fp16', decoder_model_merged: 'fp16' }] : []), { encoder_model: 'fp32', decoder_model_merged: 'q4' }, { encoder_model: 'fp32', decoder_model_merged: 'q8' }];
          for (const dt of tries) {
            try { asr = await T.pipeline('automatic-speech-recognition', m.model, { device: 'webgpu', dtype: dt, progress_callback }); ms = await warm(); device = 'webgpu'; note = 'files ' + dt.encoder_model + '/' + dt.decoder_model_merged; break; }
            catch (err) { note += ' [' + dt.encoder_model + '/' + dt.decoder_model_merged + ': ' + String(err && err.message || err).slice(0, 60) + ']'; asr = null; }
          }
          if (!asr) throw new Error('no files worked');
        } catch (err) { note = 'graphics chip not used: ' + String(err && err.message || err).slice(0, 160) + ' ' + note; asr = null; }
      } else note = 'no graphics chip access in this Chrome';
      if (!asr) { asr = await T.pipeline('automatic-speech-recognition', m.model, { device: 'wasm', dtype: 'q8', progress_callback }); ms = await warm(); }
      let plain = 0; try { const t1 = performance.now(); await transcribe(new Float32Array(16000 * 2), m.prompt); const t2 = performance.now(); await asr(new Float32Array(16000 * 2)); plain = Math.round(performance.now() - t2); const hinted = Math.round(t2 - t1); note += ' · with hints ' + hinted + ' ms, without ' + plain + ' ms';
        if (hinted > 2500 && hinted > plain * 1.25) { self.noPrompt = true; note += ' · hints off (too slow here)'; ms = plain; } } catch { /* */ }
      self.plainMs = plain;
      note += ' · ' + (self.crossOriginIsolated ? 'threads ' + (T.env.backends?.onnx?.wasm?.numThreads || '?') + ' of ' + cores + ' cores' : 'one core (page not isolated)');
      self.postMessage({ type: 'ready', device, ms, note, plain: self.plainMs || ms });
    } else if (m.type === 'run') { const t0 = performance.now(); const text = await transcribe(m.audio, m.prompt);
      self.postMessage({ type: 'text', id: m.id, text, ms: Math.round(performance.now() - t0), split: self.split || '' }); self.split = ''; }
  } catch (err) { self.postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) }); }
};`;
  const W = { jobs: new Map(), files: {}, onProgress, model: trWModel() };
  if (window.__trWhisperStub) { W.ready = Promise.resolve(); W.loadMs = 0; W.run = (audio, who) => { window.__who = who; return Promise.resolve(window.__trWhisperStub(audio)); }; return (TR_W = W); } // tests
  W.worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), { type: 'module' });
  let id = 0;
  W.ready = new Promise((ok, no) => {
    W.worker.onmessage = (e) => { const m = e.data;
      if (m.type === 'progress') { W.files[m.file] = [m.loaded || 0, m.total || 0]; const v = Object.values(W.files), a = v.reduce((x, y) => x + y[0], 0), b = v.reduce((x, y) => x + y[1], 0); W.onProgress?.(b ? Math.round((a / b) * 100) : 0, Math.round(b / 1048576)); }
      else if (m.type === 'ready') { W.device = m.device; W.warmMs = m.ms; W.plainMs = m.plain; W.note = m.note; ok(); }
      else if (m.type === 'note') { W.note = (W.note ? W.note + ' · ' : '') + m.text; }
      else if (m.type === 'text') { W.lastMs = m.ms; W.split = m.split; W.jobs.get(m.id)?.[0](m.text); W.jobs.delete(m.id); }
      else if (m.type === 'error') { if (m.id != null && W.jobs.has(m.id)) { W.jobs.get(m.id)[1](new Error(m.message)); W.jobs.delete(m.id); } else { no(new Error(m.message)); TR_W = null; } } };
  });
  W.loadStart = Date.now(); W.ready.then(() => { W.loadMs = Date.now() - W.loadStart; }, () => {});
  W.worker.postMessage({ type: 'load', lib: TR_W_LIB, model: TR_W_MODELS[W.model][0], prompt: TR_W_PROMPT });
  W.run = (audio) => new Promise((ok, no) => { const k = ++id; W.jobs.set(k, [ok, no]); W.worker.postMessage({ type: 'run', id: k, audio, prompt: TR_W_PROMPT }, [audio.buffer]); });
  return (TR_W = W);
}
/** Whisper makes things up on noise ("Thank you.", "you", "[BLANK_AUDIO]") – drop those */
const trWClean = (t, secs) => { t = String(t || '').replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/[a-z0-9]/i.test(t)) return ''; if (secs < 1.5 && /^(you|thank you|thanks|bye|okay|so|um|uh)[.!?]*$/i.test(t)) return ''; if (/thanks for watching|subscribe|see you next time|see you in the next|like and share/i.test(t)) return '';
  if (/\b(fuck|shit|bitch|damn you)\w*/i.test(t) && t.split(/\s+/).length <= 8) return ''; // noise Whisper turned into rude words
  return t; };
/** Cut a sound stream into sentences by pauses; each sentence (16 kHz) goes to onSeg */
function trCutter(ctx, stream, onSeg, opt = {}) {
  const sil = opt.silMs || 850, maxMs = opt.maxMs || 14000, minMs = 450, rate = ctx.sampleRate;
  const src = ctx.createMediaStreamSource(stream), pr = ctx.createScriptProcessor(1024, 1, 1), mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(pr); pr.connect(mute); mute.connect(ctx.destination);
  let floor = 0.004, on = false, buf = [], pre = [], quiet = 0, len = 0, start = 0, peak = 0; const S = { level: 0, speaking: false, hist: [] };
  /** share of the time between from and to that this sound had someone talking (for the echo check) */
  S.activeShare = (from, to) => { const h = S.hist.filter(([t]) => t >= from && t <= to); return h.length ? h.filter(([, a]) => a).length / h.length : 0; };
  const finish = () => { const n = len, parts = buf; on = false; S.speaking = false; buf = []; len = 0; quiet = 0;
    if ((n / rate) * 1000 < minMs) return; const a = new Float32Array(n); let o = 0; for (const p of parts) { a.set(p, o); o += p.length; }
    onSeg(a, { from: start, to: Date.now(), secs: n / rate, peak }); peak = 0; };
  pr.onaudioprocess = (e) => { const x = new Float32Array(e.inputBuffer.getChannelData(0)); let q = 0; for (let i = 0; i < x.length; i++) q += x[i] * x[i]; let r = Math.sqrt(q / x.length);
    S.gated = !!(opt.gate && opt.gate()); if (S.gated) r = 0; // 🔇 paused: the laptop is playing the caller, the mic only hears the speakers
    S.level = r;
    const thr = Math.max(opt.min || 0.012, floor * 3);
    S.hist.push([Date.now(), r > Math.max(0.006, floor * 2)]); if (S.hist.length > 1600) S.hist.shift();
    if (r > thr) { if (!on) { on = true; S.speaking = true; buf = pre.slice(); len = buf.reduce((a, b) => a + b.length, 0); start = Date.now() - 300; opt.onStart?.(); } quiet = 0; peak = Math.max(peak, r); }
    else { if (!on) floor = floor * 0.97 + r * 0.03; else quiet += (x.length / rate) * 1000; }
    if (on) { buf.push(x); len += x.length; const ms = (len / rate) * 1000; if (quiet >= sil || ms >= maxMs || (opt.softMs && ms >= opt.softMs && quiet >= (opt.softSil || 300))) finish(); } /* long sentence: cut at a short breath */ else { pre.push(x); if (pre.length > 8) pre.shift(); } };
  S.stop = () => { try { if (on) finish(); pr.disconnect(); src.disconnect(); } catch { /* */ } };
  return S;
}
function trListenConf(onText, onEnd) {
  if (!TR_REC) { toast('Speech is not supported in this browser – use Chrome on Android or a laptop (or type)', true); return null; }
  let stopped = false, cur = '', conf = null, timer = null, lastSent = '', lastAt = 0, rec = null, began = 0, heldNow = false, skip = '';
  /** the button changed: finish what was said so far (it belongs to the person before), then go on */
  TR_CUT = (held) => { if (cur.trim()) { skip = cur.trim().toLowerCase(); flush(); } heldNow = held; began = 0; };
  const flush = () => {
    clearTimeout(timer); timer = null; const t = cur.trim(); cur = '';
    if (!t) return;
    const lt = t.toLowerCase();
    if ((lt === lastSent || lastSent.startsWith(lt)) && Date.now() - lastAt < 6000) return; // same / shorter repeat
    lastSent = lt; lastAt = Date.now(); onText(t, true, conf, { from: began - 600, to: Date.now() - 500, held: heldNow }); began = 0;
  };
  const start = () => {
    if (stopped) return;
    const r = new TR_REC(); rec = r; r.lang = 'en-US'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 4;
    r.onresult = (e) => {
      let t = '';
      for (let i = 0; i < e.results.length; i++) {
        let alt = e.results[i][0]; // of the engine's guesses, take the one that fits dispatch talk best
        const fit = (a) => trVocabScore(a.transcript) - 3 * trHiCount(a.transcript); // dispatch words up, Urdu / Hindi words down
        for (let k = 1; k < e.results[i].length; k++) if (fit(e.results[i][k]) > fit(alt)) alt = e.results[i][k];
        const x = trNoHindi(alt.transcript.trim()), lx = x.toLowerCase(), lt = t.toLowerCase(); if (!x) continue;
        if (!t || lx.startsWith(lt)) t = x; // phones repeat the whole sentence so far
        else if (!lt.includes(lx)) t = t + ' ' + x; // laptops send pieces
        const c = e.results[i][0].confidence; if (typeof c === 'number' && c > 0) conf = c;
      }
      if (!t) return;
      if (skip) { const ls = t.toLowerCase(); if (ls.startsWith(skip)) { t = t.slice(skip.length).trim(); if (!t) return; } else skip = ''; } // drop the part already given to the other person
      if (!began) { began = Date.now(); heldNow = !!H_HOLD(); }
      cur = t; onText(t, false, conf);
      clearTimeout(timer); timer = setTimeout(flush, 1000); // a pause = end of the sentence (1 s: a slow caller's words stay in one line)
    };
    r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopped = true; toast('Allow the microphone for this app', true); onEnd?.(); } };
    r.onend = () => { flush(); skip = ''; if (!stopped) start(); }; // restart at once – no gap
    try { r.start(); } catch { /* */ }
  };
  start(); TR_VOICE.start();
  return () => { stopped = true; flush(); try { rec?.stop(); } catch { /* */ } TR_VOICE.stop(); };
}
/* ----- Dialogues library: add / edit / delete (owner, admin, Ali, Raheel) ----- */
function trParse(text, party) {
  const out = []; const label = { driver: 'driver', client: 'client', insurance: 'insurance' }[party];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const m = line.match(/^([A-Za-z ]{1,20}):\s*(.+)$/);
    if (m) { const who = /^(me|you|dispatch(er)?|ali|raheel|us)$/i.test(m[1].trim()) ? 'me' : 'them'; out.push({ who, text: m[2] }); }
    else out.push({ who: out.length && out[out.length - 1].who === 'them' ? 'me' : 'them', text: line });
  }
  return out;
}
const trToText = (d) => d.lines.map((l) => `${l.who === 'me' ? 'Me' : { driver: 'Driver', client: 'Client', insurance: 'Insurance' }[d.party] || 'Them'}: ${l.text}`).join('\n');
/** Add / edit a dialogue – type it, or speak each line (🎤 Them / 🎤 Me). isNew: a saved call (no id yet). */
function trEdit(d, fromCall = false) {
  const isEdit = d && d.id;
  openModal(`<h2>${isEdit ? 'Edit' : fromCall ? 'Save call as dialogue' : 'Add dialogue'}</h2><form id="trF" class="grid">
      <div class="full"><label>Title</label><input name="title" required value="${esc(d?.title || '')}" placeholder="e.g. Driver asks about detention pay"></div>
      <div><label>Talking with</label><select name="party">${Object.entries(TR_PARTY).map(([k, l]) => `<option value="${k}" ${d?.party === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="full"><label>Situation (optional)</label><input name="situation" value="${esc(d?.situation || '')}" placeholder="What is happening in this call"></div>
      <div class="full"><label>Conversation – one line each, start with <b>Driver:</b> / <b>Client:</b> / <b>Insurance:</b> or <b>Me:</b> (the dispatcher). Fix any wrong words and put the <b>best answer</b> after each question.</label>
        <textarea name="text" rows="10" placeholder="Driver: I'm running late, ETA 3:30.&#10;Me: Thanks for letting me know, I'll update the shipper.">${esc(d ? trToText(d) : '')}</textarea>
        <div class="row" style="gap:.4rem;margin-top:.3rem"><button type="button" class="sm secondary" data-dict="them">🎤 Speak their line</button><button type="button" class="sm secondary" data-dict="me">🎤 Speak my answer</button><button type="button" class="sm" id="trRefine">✨ Refine</button><span class="small muted" id="dictLive"></span></div></div>
      <div class="full row" style="gap:.5rem"><button>Save</button><button type="button" class="ghost" id="cx">Cancel</button></div></form>`, (m) => {
    const ta = m.querySelector('textarea[name=text]'), sel = m.querySelector('select[name=party]'), live = m.querySelector('#dictLive');
    m.querySelector('#cx').onclick = () => { trStop(); closeModal(); };
    m.querySelector('#trRefine').onclick = () => { // fix misheard words and swap unclear lines for the closest known sentence
      const known = []; for (const x of S.trData?.dialogues || []) if (!d || x.id !== d.id) x.lines.forEach((l) => known.push(l));
      const lines = trParse(ta.value, sel.value); let n = 0;
      const out = lines.map((l) => { const fixed = trFix(l.text); let best = null, bs = 0; for (const k of known) if (k.who === l.who) { const v = trSim(fixed, k.text); if (v > bs) { bs = v; best = k; } }
        const t = best && bs >= 0.5 ? best.text : fixed; if (t !== l.text) n++; return { ...l, text: t[0] ? t[0].toUpperCase() + t.slice(1) : t }; });
      ta.value = trToText({ party: sel.value, lines: out }); toast(n ? `Refined ${n} line${n === 1 ? '' : 's'} – check them, then Save` : 'Nothing to refine');
    };
    m.querySelectorAll('[data-dict]').forEach((b) => b.onclick = () => {
      if (TR_STOPFN) { trStop(); return; }
      const who = b.dataset.dict, label = who === 'me' ? 'Me' : { driver: 'Driver', client: 'Client', insurance: 'Insurance' }[sel.value];
      live.textContent = 'Listening…'; b.textContent = '⏹ Stop';
      TR_STOPFN = trListen((t, fin) => { live.textContent = t; if (fin && t) { ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + `${label}: ${t[0].toUpperCase()}${t.slice(1)}`; } }, { onEnd: () => { TR_STOPFN = null; live.textContent = ''; b.textContent = who === 'me' ? '🎤 Speak my answer' : '🎤 Speak their line'; } });
    });
    m.querySelector('#trF').onsubmit = (e) => { e.preventDefault(); trStop(); const f = Object.fromEntries(new FormData(e.target)); const lines = trParse(f.text, f.party);
      withBtn(e.target.querySelector('button:not([type])') || e.target.querySelector('button'), async () => { await api(isEdit ? '/api/trainer/' + d.id : '/api/trainer', { method: isEdit ? 'PUT' : 'POST', body: { title: f.title, party: f.party, situation: f.situation, lines } }); closeModal(); toast('Saved – the trainer now knows this conversation'); trainerView(document.getElementById('view')); }); };
  });
}
function trReviewCard(r) {
  const P = r.pending || []; if (!P.length) return '';
  const when = (t) => new Date(t).toLocaleString('en-GB', { timeZone: tz(), day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return `<div class="card tr-review" id="trReview"><h3 style="margin:0 0 .2rem">🆕 From live calls – waiting for your review (${P.length})</h3>
    <p class="small muted" style="margin:0 0 .5rem">The app found these questions and answers in real calls. Fix the words if needed, then ✅ Approve – it goes into the live call helper, the bot calls and the newbie course. 🗑 if it's wrong.</p>
    ${P.slice().reverse().map((x) => `<div class="tr-pend" data-pid="${x.id}">
      <div class="small muted">📞 ${esc(x.callTitle || 'Live call')} · by <b>${esc(x.name)}</b> · ${when(x.at)}</div>
      <label class="small">Who asks <select data-f="party">${Object.entries(TR_PARTY).map(([k, l]) => `<option value="${k}" ${x.party === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="small">❓ They ask<textarea data-f="q" rows="2">${esc(x.q)}</textarea></label>
      <label class="small">💬 Answer to suggest to the dispatcher <span class="muted">(cleaned up – fix it if the meaning is wrong)</span><textarea data-f="a" rows="2">${esc(trRefine(x.a))}</textarea></label>${trRefine(x.a) !== x.a ? `<div class="small muted">🎙 Heard: “${esc(x.a)}”</div>` : ''}${trGrammar(trRefine(x.a)).tips.length || trWords(x.a).length < 4 ? '<div class="small" style="color:#b9461a">⚠️ This answer still looks wrong or too short – please rewrite it before approving.</div>' : ''}
      ${x.said ? `<div class="small muted">🧑 The dispatcher actually said: “${esc(x.said)}”</div>` : ''}${x.hint ? `<div class="small muted">💡 The app suggested: “${esc(x.hint)}” <button type="button" class="sm ghost" data-usehint="${esc(x.hint)}">use this</button></div>` : ''}
      <div class="row" style="gap:.4rem;margin-top:.4rem"><button class="sm" data-pact="approve">✅ Approve & add</button><button class="sm secondary" data-pact="save">💾 Save</button><button class="sm ghost" data-pact="reject">🗑 Reject</button></div></div>`).join('')}</div>`;
}
function trReviewWire(box) {
  box.querySelectorAll('[data-usehint]').forEach((b) => b.onclick = () => { b.closest('.tr-pend').querySelector('[data-f="a"]').value = b.dataset.usehint; });
  box.querySelectorAll('[data-pact]').forEach((b) => b.onclick = () => withBtn(b, async () => {
    const el = b.closest('.tr-pend'), f = (k) => el.querySelector(`[data-f="${k}"]`).value;
    if (b.dataset.pact === 'approve' && !f('a').trim()) return toast('Write the answer first', true);
    if (b.dataset.pact === 'approve') { const a = f('a').trim(), g = trGrammar(a); el.querySelector('[data-f="a"]').value = trRefine(a);
      if ((g.tips.length || trWords(a).length < 4 || /[a-z]\.?$/.test(a) && !/[.?!]$/.test(a)) && !confirm(`This answer may be wrong:\n“${a}”\n${g.tips.join(' ')}\n\nEveryone (the live helper, bot calls, newbie course) will learn it. Approve anyway?`)) return; }
    await api('/api/trainer/pending/' + el.dataset.pid, { method: 'PUT', body: { q: f('q'), a: b.dataset.pact === 'approve' ? trRefine(f('a')) : f('a'), party: f('party'), action: b.dataset.pact } });
    toast({ approve: '✅ Added – the helper, bot and newbie course use it now', save: 'Saved', reject: 'Removed' }[b.dataset.pact]);
    trainerView(document.getElementById('view'));
  }));
}
function trLibrary(box, r) {
  const F = S.trF || (S.trF = { party: 'all' });
  const list = r.dialogues.filter((d) => F.party === 'all' || (F.party === 'calls' ? d.fromCall : d.party === F.party));
  box.innerHTML = `${trReviewCard(r)}<div class="card"><h3 style="margin:0 0 .3rem">👋 Greeting</h3>
    <p class="small muted" style="margin:0 0 .3rem">First thing to say on every customer and insurance call (not drivers).</p>
    <input id="trGreet" value="${esc(r.greeting || '')}" placeholder="Hi, this is Colonial Towing, how can I help you?">
    <h3 style="margin:.7rem 0 .3rem">⏳ Hold line</h3><p class="small muted" style="margin:0 0 .3rem">Customers and insurance are always put on hold first, before any answer.</p>
    <input id="trHold" value="${esc(r.hold || '')}" placeholder="Please hold on, let me check.">
    <h3 style="margin:.7rem 0 .3rem">⏱ Main ETA</h3><p class="small muted" style="margin:0 0 .3rem">What to tell customers and insurance when they ask how long.</p>
    <input id="trEta" value="${esc(r.eta || '40 to 50 minutes')}" placeholder="40 to 50 minutes">
    <button class="sm secondary" id="trGreetSave" style="margin-top:.5rem">Save</button></div>
    <div class="card"><div class="row between"><h3 style="margin:0">📚 Dialogues (${r.dialogues.length})</h3><button class="sm" id="trAdd">+ Add dialogue</button></div>
    <p class="small muted" style="margin:.2rem 0 0">Every dialogue can be changed – tap ✏️ Edit (the starter ones too).</p>
    <div class="chips" style="margin:.5rem 0">${[['all', 'All'], ...Object.entries(TR_PARTY), ['calls', '📞 Saved calls']].map(([k, l]) => `<button type="button" class="chip-btn ${F.party === k ? 'on' : ''}" data-fp="${k}">${l}</button>`).join('')}</div>
    <ul class="list">${list.map((d) => `<li style="padding:.5rem 0"><div class="row between"><span><b>${esc(d.title)}</b>${d.fromCall && !d.reviewed ? ' <span class="tr-badge" title="Its new questions are waiting in the review list; edit it to mark it checked">⏳ not reviewed</span>' : ''} <span class="small muted">${TR_PARTY[d.party]} · ${d.lines.length} lines · by ${esc(d.editedBy || d.by || '')}</span></span>
      <span class="row" style="gap:.3rem"><button class="sm secondary" data-ed="${d.id}">✏️ Edit</button><button class="sm ghost" data-del="${d.id}" aria-label="Delete">🗑</button></span></div>
      ${d.situation ? `<div class="small muted">📍 ${esc(d.situation)}</div>` : ''}<div class="small tr-peek" data-ed="${d.id}">${esc(d.lines.slice(0, 2).map((l) => (l.who === 'me' ? 'Me: ' : '') + l.text).join(' → ')).slice(0, 140)}…</div></li>`).join('') || '<li class="muted">None yet.</li>'}</ul>
    <div class="row between" style="margin-top:1rem"><h3 style="margin:0">📏 Rules (${(r.rules || []).length})</h3><button class="sm secondary" id="trRuleAdd">+ Add rule</button></div>
    <p class="small muted" style="margin:.2rem 0 .4rem">During a call, when the other person says one of the words, the helper shows the rule and what to say.</p>
    <ul class="list">${(r.rules || []).map((x) => `<li style="padding:.45rem 0"><div class="row between"><b>${esc(x.rule || x.say)}</b><span class="row" style="gap:.3rem"><button class="sm ghost" data-red="${x.id}">Edit</button><button class="sm ghost" data-rdel="${x.id}">🗑</button></span></div>
      <div class="small muted">When they say: ${esc(x.when)}</div>${x.say ? `<div class="small">💬 ${esc(x.say)}</div>` : ''}</li>`).join('') || '<li class="muted">No rules yet.</li>'}</ul>
    ${r.people?.length ? `<h3>Practice so far</h3><ul class="list">${r.people.map((x) => `<li class="row between" style="padding:.35rem 0"><span>${esc(x.name)}</span><span class="small">${x.sessions} practices · ${x.lines} answers · avg <b>${x.avg}%</b></span></li>`).join('')}</ul>` : ''}</div>`;
  box.querySelectorAll('[data-fp]').forEach((b) => b.onclick = () => { F.party = b.dataset.fp; trLibrary(box, r); });
  const edit = (d) => trEdit(d);
  box.querySelector('#trAdd').onclick = () => edit(null);
  box.querySelector('#trGreetSave').onclick = (e) => withBtn(e.target, async () => { await api('/api/trainer/greeting', { method: 'PUT', body: { greeting: box.querySelector('#trGreet').value, hold: box.querySelector('#trHold').value, eta: box.querySelector('#trEta').value } }); toast('Saved'); });
  const saveRules = async (rules) => { await api('/api/trainer/rules', { method: 'PUT', body: { rules } }); trainerView(document.getElementById('view')); };
  const editRule = (x) => openModal(`<h2>${x ? 'Edit' : 'Add'} rule</h2><form id="trR" class="grid">
      <div class="full"><label>When they say (words or short phrases, separated by commas)</label><input name="when" required value="${esc(x?.when || '')}" placeholder="driver number, his number, call the driver"></div>
      <div class="full"><label>Rule for the dispatcher</label><input name="rule" value="${esc(x?.rule || '')}" placeholder="Never share the driver's phone number."></div>
      <div class="full"><label>What to say</label><textarea name="say" rows="3" placeholder="Sorry, we can't share the driver's number, but I can give him any message.">${esc(x?.say || '')}</textarea></div>
      <div class="full row" style="gap:.5rem"><button>Save</button><button type="button" class="ghost" id="cx">Cancel</button></div></form>`, (m) => {
    m.querySelector('#cx').onclick = closeModal;
    m.querySelector('#trR').onsubmit = (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
      const list = (r.rules || []).map((y) => (x && y.id === x.id ? { ...y, ...f } : y)); if (!x) list.push({ ...f });
      withBtn(e.target.querySelector('button'), async () => { await saveRules(list); closeModal(); toast('Rule saved'); }); };
  });
  box.querySelector('#trRuleAdd').onclick = () => editRule(null);
  box.querySelectorAll('[data-red]').forEach((b) => b.onclick = () => editRule((r.rules || []).find((x) => x.id === b.dataset.red)));
  box.querySelectorAll('[data-rdel]').forEach((b) => b.onclick = () => { if (!confirm('Delete this rule?')) return; withBtn(b, () => saveRules((r.rules || []).filter((x) => x.id !== b.dataset.rdel))); });
  box.querySelectorAll('[data-ed]').forEach((b) => b.onclick = () => edit(r.dialogues.find((d) => d.id === b.dataset.ed)));
  trReviewWire(box);
  box.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { if (!confirm('Delete this dialogue?')) return; withBtn(b, async () => { await api('/api/trainer/' + b.dataset.del, { method: 'DELETE' }); trainerView(document.getElementById('view')); }); });
}
