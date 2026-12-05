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
const tz = () => S.settings?.timezone || 'Asia/Karachi';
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
function curMonth() { return S.today ? S.today.slice(0, 7) : new Date().toISOString().slice(0, 7); }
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
function monthPicker(id) {
  return `<div class="row" style="gap:.4rem">
    <button class="secondary sm" data-mp="${id}" data-d="-1" aria-label="Previous month">‹</button>
    <b style="min-width:9.5rem;text-align:center">${esc(fmtMonth(S.month))}</b>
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
  S.month = r.today.slice(0, 7);
  S.perms = r.perms || {};
  S.tab = isMgr() ? 'dashboard' : 'today';
  routeFromHash();
}
const currentTabs = () => (isOwner() ? OWNER_TABS : S.me.role === 'admin' ? adminTabs() : USER_TABS.filter(([k]) => !(S.me.noAttendance && k === 'leave')));
/** Read "#tab/extra" from the address so a refresh or the Back button keeps you where you were. */
function routeFromHash() {
  const [tab, extra] = decodeURIComponent(location.hash.replace(/^#/, '')).split('/');
  if (!S.me || !tab) return;
  if (!currentTabs().some(([k]) => k === tab)) return;
  S.tab = tab;
  S.staffUser = tab === 'staff' && extra ? extra : null;
  S.chatGroup = tab === 'chat' && extra ? extra : null;
  if (tab === 'owner') S.ownerSub = OWNER_SECTIONS.some(([k]) => k === extra) ? extra : (S.ownerSub || 'money');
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
/* RADIO (owner only for now): live Pakistani stations from the free    */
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
const OWNER_SECTIONS = [['money', '💰 Profit'], ['reports', '📈 Reports'], ['expenses', '💸 Expenses'], ['salaries', '💵 Salary payments'], ['income', '🧮 Income & calculator'], ['people', '👥 People & admin'], ['value', '💎 Value board'], ['deals', '🤝 Side deals'], ['loans', '💸 Loans given'], ['notifs', '🔔 Notifications']];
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
      await api('/api/user/punch-out', { method: 'POST' }); closeModal(); toast('Punched out. Good work!');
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
async function renderView() {
  clearInterval(S.clockTimer); clearInterval(S.chatPoll); document.body.classList.remove('in-chat');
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
      dashboard: adminDashboard, owner: ownerView, reports: ownerReports, expenses: expensesView, leaves: adminLeaves, markups: adminMarkups, projects: adminProjects, staff: S.staffUser ? adminStaffDetail : adminStaff, settings: adminSettings,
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
async function userToday(v) {
  setTimeout(() => fillCheer(v), 0);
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
      ? `<div class="notice bad">You are late. This will be late #${next} this month and will be counted as a <b>half day</b>.</div>`
      : `<div class="notice warn">You are late. This will be late #${next} of ${t.lateLimit} allowed this month.</div>`;
  }
  let button;
  if (d.canPunchOut) button = `<button class="punch-btn out" id="punchOut">Punch Out</button>`;
  else if (d.canPunchIn) button = `<button class="punch-btn in" id="punchIn">Punch In</button>`;
  else button = `<div class="notice ok" style="text-align:center;margin:0">✅ Shift complete for today. See you tomorrow!</div>`;

  v.innerHTML = `
    ${notice}
    <div class="card clock">
      <div class="time" id="clock">--:--</div>
      <div class="date" id="clockDate"></div>
      ${S.me.noAttendance ? `<div class="notice ok" style="margin-top:.8rem">✅ Attendance rules don't apply to you — no punch in/out or leave needed.</div>` : `
      <div class="small muted" style="margin-top:.35rem">${d.isOffDay && !d.holiday ? 'Off day in your schedule' : `Shift: <b>${shiftText({ start: d.shiftStart, end: d.shiftEnd })}</b>`}</div>
      <div class="countdown" id="countdown"></div>
      ${warn ? `<div style="margin-top:.8rem;text-align:left">${warn}</div>` : ''}
      ${button}
      <div class="timeline">
        <div><div class="small muted">Punch in</div><div class="v">${fmtTime(rec.in || d.open?.in)}</div></div>
        <div><div class="small muted">Punch out</div><div class="v">${fmtTime(rec.out)}</div></div>
        <div><div class="small muted">Worked</div><div class="v" id="worked">${rec.in && rec.out ? dur(Math.round((rec.out - rec.in) / 60000)) : '—'}</div></div>
      </div>`}
    </div>
    <div id="cheerBox"></div>
    ${d.work && d.work.length ? `<div class="card"><div class="row between"><h2 style="margin:0">🎯 My targets</h2><span class="small muted">live</span></div>
      ${d.work.map((w) => `<div class="my-work">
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
      <p class="small muted" style="margin-bottom:0">After ${t.lateLimit} late arrivals, every further late counts as a half day. ${t.paidLeavesAllowed} leave days per month are allowed; extra leave days count as absent.</p>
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
  if (pin) pin.onclick = () => withBtn(pin, async () => { await api('/api/user/punch-in', { method: 'POST' }); toast('Punched in. Have a great day!'); renderView(); });
  const pout = document.getElementById('punchOut');
  if (pout) pout.onclick = () => {
    openModal(`<h2>Punch out now?</h2><p class="muted">Your shift ends at ${t12(d.shiftEnd)}.</p>
      <div class="row"><button class="secondary" id="no" style="flex:1">Cancel</button><button class="danger" id="yes" style="flex:1">Punch Out</button></div>`, (m) => {
      m.querySelector('#no').onclick = closeModal;
      m.querySelector('#yes').onclick = (e) => withBtn(e.target, async () => { await api('/api/user/punch-out', { method: 'POST' }); closeModal(); toast('Punched out. Good work!'); renderView(); });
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

function dayRows(days, { admin = false } = {}) {
  const shown = days.filter((d) => d.status !== 'upcoming').reverse();
  if (!shown.length) return '<p class="muted">No days recorded in this month yet.</p>';
  return `<div class="daylist">${shown.map((d) => `
    <div class="day">
      <div style="min-width:0">
        <div class="d">${esc(fmtDate(d.date))}${d.holiday ? ` <span class="small muted">· ${esc(d.holiday)}</span>` : ''}</div>
        <div class="t">${d.in ? `${fmtTime(d.in)} → ${d.out ? fmtTime(d.out) : '<i>no punch out</i>'}` : ''}${d.workedMinutes ? ` · ${dur(d.workedMinutes)}` : ''}${d.lateMinutes ? ` · late ${d.lateMinutes}m` : ''}</div>
        ${d.leave ? `<div class="t">Leave ${esc(d.leave.status)}: ${esc(d.leave.reason)}</div>` : ''}
        ${d.note ? `<div class="t">📝 ${esc(d.note)}</div>` : ''}
        ${(d.work || []).filter((w) => w.done !== null || w.target || w.hours).map((w) => `<div class="t">🎯 ${esc(w.name)}: <b>${w.done === null ? '—' : num(w.done)}</b> / ${num(w.target)}${w.hours ? ` · ${fmtHM(w.hours)} h` : ''}</div>`).join('')}
      </div>
      <div style="text-align:right">
        ${pill(d.status, d.statusLabel + (d.status === 'late' ? ` #${d.lateNumber}` : ''))}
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

async function adminDashboard(v) {
  const r = await api('/api/admin/overview?month=' + S.month);
  S.clockOffset = r.serverTime - Date.now();
  updateBadge(r.pendingLeaves);
  const isCur = S.month === r.today.slice(0, 7);
  const mv = r.moneyVisible;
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
          <span class="small muted">Salary ${mv ? money(t.salary) : HIDDEN} · cut <span style="color:var(--bad)">${mv ? money(t.deduction) : HIDDEN}</span></span>
          <b class="money">Net ${mv ? money(t.netSalary) : HIDDEN}</b>
        </div>
        ${mv && !t.salary ? '<div class="small" style="color:var(--warn)">⚠ Salary not set — open to add it.</div>' : ''}
      </div>`;
    }).join('')}</div>`;
  bindMoneyBar(v);
  bindMonthPicker(v, renderView);
  v.querySelector('#goLeaves')?.addEventListener('click', () => { S.tab = 'leaves'; renderShell(); });
  v.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { S.tab = 'staff'; S.staffUser = b.dataset.open; renderShell(); });
  if (isCur) appendTeamBoard(v);
  if (isOwner()) { const so = document.createElement('div'); v.prepend(so); shoutoutsCard(so, { onlyPending: true }); }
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
        <tr><td>Monthly salary</td><td class="money" style="text-align:right">${money(t.salary)}</td></tr>
        <tr><td>Per day (salary ÷ 30)</td><td class="money" style="text-align:right">${money(r.perDay)}</td></tr>
        <tr><td>Absents (incl. ${t.unpaidLeaves} leave over limit) × ${money(r.perDay)}</td><td class="money" style="text-align:right;color:var(--bad)">− ${money(t.absents * r.perDay)}</td></tr>
        <tr><td>Half days (${t.lateHalfDays} from lates) × ${money(r.perDay / 2)}</td><td class="money" style="text-align:right;color:var(--bad)">− ${money(t.halfDays * r.perDay / 2)}</td></tr>
        <tr><td><b>Net salary</b></td><td class="money" style="text-align:right"><b>${money(t.netSalary)}</b></td></tr>
      </tbody></table></div>` : `<p class="small muted">Deductions: <b>${t.deductionDays}</b> day(s) (${t.absents} absent, ${t.halfDays} half day). Amounts are hidden.</p>`}
      ${t.pendingLeaves ? `<div class="notice warn small" style="margin-top:.6rem">${t.pendingLeaves} leave request(s) still pending this month.</div>` : ''}
    </div>
    <div class="card"><h2>Daily log</h2>${dayRows(r.days, { admin: true })}</div>
    <div class="card"><h2>Remove profile</h2><p class="small muted">Deletes ${esc(u.name)}'s login, attendance, leaves and project work records permanently. To only block login, set Account to Disabled instead.</p>
      <button class="danger block" id="delUser">Delete ${esc(u.name)}'s profile</button></div>`;
  bindMoneyBar(v);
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
    const body = { name: d.name, schedule: readSchedule(f), active: d.active === '1', projects: projectsBody, noAttendance: !d.rules };
    if (r.moneyVisible) body.salary = Number(d.salary || 0);
    if (d.password) body.password = d.password;
    await api('/api/admin/users/' + encodeURIComponent(username), { method: 'PUT', body });
    toast('Saved'); renderView();
  }); };
  v.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => editDay(u, r.days.find((d) => d.date === b.dataset.edit)));
  v.querySelectorAll('[data-reset]').forEach((b) => b.onclick = () => resetDay(u, b.dataset.reset));
  if (isOwner()) { const box = document.createElement('div'); v.appendChild(box); notifLogCard(box, u.username, u.name); }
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
      ${p.perHour ? `<div class="row between"><h2 style="margin:0">${esc(p.name)} <span class="pill off">per hour</span></h2><span class="small">today <b>${fmtHM(p.members.reduce((x, m) => x + (m.hours || 0), 0))} H</b> · month <b>${fmtHM(p.members.reduce((x, m) => x + (m.monthHours || 0), 0))} H</b></span></div>`
      : `<div class="row between"><h2 style="margin:0">${esc(p.name)}</h2><span class="small"><b>${num(p.teamDone)}</b> / ${num(p.teamTarget)} ${esc(p.unit)} · ${pctText(p.teamDone, p.teamTarget)}</span></div>
      ${progress(p.teamDone, p.teamTarget)}`}
      ${p.perHour ? '<div class="small muted" style="margin:.3rem 0 .2rem">Type the <b>hours worked (H)</b> for each person. Shift hours are filled in when they punch out.</div>' : `<div class="small muted" style="margin:.3rem 0 .2rem">${esc(p.targetMode === 'hour' ? `${num(p.ratePerHour)} ${p.unit}/hour per person` : `Team target ${num(p.teamDailyTarget)}/day`)} · today ${num(p.teamTarget)} · month so far ${num(p.teamMonthDone)} / ${num(p.teamMonthTarget)}${p.teamStretch ? ` · 🎯 goal ${num(p.teamStretch)}` : ''}</div>`}
      ${p.members.length ? p.members.map((m) => `
        <div class="prod-row">
          <div style="min-width:0"><b>${esc(m.name)}</b>
            <div class="small muted">${m.offDay ? 'Off day' : m.notOnProject ? 'Not on this project today' : m.onLeave ? 'On leave (target moved to other days)' : p.perHour ? `This month <b>${fmtHM(m.monthHours || 0)} H</b>` : `Target ${num(m.target)}${m.custom ? ' (custom)' : ''}${m.target > m.base ? ` ↑ catching up (normal ${num(m.base)})` : ''}`}${p.perHour ? '' : ` · month ${num(m.monthDone)} / ${num(m.monthTarget)} (${pctText(m.monthDone, m.monthTarget)})`}</div>
            ${p.perHour ? '' : progress(m.done || 0, m.target)}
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
          <div class="small muted">Month so far ${num(p.adminMonthDone)}</div></div>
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
  const n = Math.max(1, Number(d.month.slice(5)) ? new Date(Number(d.month.slice(0, 4)), Number(d.month.slice(5)), 0).getDate() : 31);
  const bw = cw / n;
  g.strokeStyle = '#e9edef'; g.lineWidth = 2; g.beginPath(); g.moveTo(pad + 8, top + ch); g.lineTo(pad + 8 + cw, top + ch); g.stroke();
  for (const x of days) {
    const i = Number(x.date.slice(8)) - 1, bx = pad + 8 + i * bw;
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
    top.innerHTML = `<div class="row between"><b>📈 ${esc(d.project.name)} · ${esc(fmtMonth(d.month))}</b><span class="small muted">🔒 only you &amp; admin</span></div>
      <div class="row between" style="margin-top:.3rem"><span><b style="font-size:1.6rem">${num(d.monthDone)}</b> <span class="small muted">done · minimum ${num(d.monthTarget)}</span></span></div><div class="stretch-box"><div class="row between"><b>🎯 Hidden goal ${num(d.stretch.target)}</b><b>${pctText(d.monthDone, d.stretch.target)}</b></div>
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
  const nDays = daysInMonthStr(d.month);
  const band = (W - L - R) / nDays;
  const bw = Math.max(3, Math.min(24, band - 2));
  const maxV = niceMax(Math.max(1, ...d.days.map((x) => Math.max(x.total, x.target))));
  const y = (vv) => T + (H - T - B) * (1 - vv / maxV);
  let g = '';
  for (let i = 0; i <= 4; i++) { const vv = (maxV / 4) * i; g += `<line x1="${L}" x2="${W - R}" y1="${y(vv)}" y2="${y(vv)}" class="grid"/><text x="${L - 5}" y="${y(vv) + 3.5}" class="axis" text-anchor="end">${num(vv)}</text>`; }
  for (const dd of [1, 5, 10, 15, 20, 25, nDays]) { if (dd > nDays) continue; g += `<text x="${L + band * (dd - 0.5)}" y="${H - 6}" class="axis" text-anchor="middle">${dd}</text>`; }
  let bars = '', hits = '';
  for (const day of d.days) {
    const i = Number(day.date.slice(8)) - 1; const x = L + band * i + (band - bw) / 2;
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
  d.days.forEach((day) => { if (!day.target) return; const i = Number(day.date.slice(8)) - 1; tl += `M${L + band * i + 1},${y(day.target)}H${L + band * (i + 1) - 1}`; });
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
async function ownerView(v) {
  S.ownerSub = S.ownerSub || 'money';
  const chips = `<div class="owner-nav">${OWNER_SECTIONS.map(([k, l]) => `<button type="button" class="chip-btn ${S.ownerSub === k ? 'on' : ''}" data-osec="${k}">${l}</button>`).join('')}</div>`;
  const bindChips = () => v.querySelectorAll('[data-osec]').forEach((b) => b.onclick = () => { S.ownerSub = b.dataset.osec; renderView(); });
  if (S.ownerSub === 'loans') { v.innerHTML = chips + '<div id="osub"></div>'; bindChips(); return loansView(v.querySelector('#osub')); }
  if (S.ownerSub === 'deals') { v.innerHTML = chips + '<div id="osub"></div>'; bindChips(); return sideDeals(v.querySelector('#osub')); }
  if (S.ownerSub === 'value') { v.innerHTML = chips + '<div id="osub"></div>'; bindChips(); return valueBoard(v.querySelector('#osub')); }
  if (S.ownerSub === 'notifs') { v.innerHTML = chips + '<div id="oso"></div><div id="osub"></div>'; bindChips(); shoutoutsCard(v.querySelector('#oso')); return notifLogCard(v.querySelector('#osub'), null, null); }
  if (S.ownerSub === 'reports' || S.ownerSub === 'expenses') {
    v.innerHTML = chips + '<div id="osub"></div>'; bindChips();
    return (S.ownerSub === 'reports' ? ownerReports : expensesView)(v.querySelector('#osub'));
  }
  await ownerMain(v);
  v.insertAdjacentHTML('afterbegin', chips); bindChips();
  // show only the chosen section
  v.querySelectorAll('[data-sec]').forEach((el) => el.classList.toggle('hidden', el.dataset.sec !== S.ownerSub));
}
async function ownerMain(v) {
  const [pm, c, people, sp] = await Promise.all([api('/api/owner/perms'), api('/api/owner/costs?month=' + S.month), api('/api/owner/people'), api('/api/owner/salary-pays?month=' + S.month)]);
  let f0 = { salEntered: true, partsPaid: true, partsDue: false, expPaid: true, expDue: true, dues: false, salOver: false };
  try { f0 = { ...f0, ...JSON.parse(localStorage.getItem('ownerCostFilter3') || '{}') }; } catch {}
  let excl = { sal: [], cat: [] };
  try { excl = { ...excl, ...JSON.parse(localStorage.getItem('ownerCostExclude') || '{}') }; } catch {}
  const admins = people.filter((p) => p.role === 'admin');
  v.innerHTML = `
    <div class="card" data-sec="money">
      <div class="row between"><h2 style="margin:0">💰 Costs &amp; profit</h2>${monthPicker('o')}</div>
      ${c.profitEntered != null ? `<div class="notice ok" style="margin-top:.6rem">Profit for ${esc(fmtMonth(S.month))} was typed in: <b>${c.profitEntered < 0 ? '−' : ''}${money(Math.abs(c.profitEntered))}</b> (shown below instead of a calculation).</div>` : ''}
      <div class="cost-filter">
        <div class="small muted">Count in the total:</div>
        <label class="cf"><input type="checkbox" data-f="salEntered" ${f0.salEntered ? 'checked' : ''}><span>Salaries paid (typed for this month)</span><b>${money(c.salariesEntered)}</b></label>
        <label class="cf"><input type="checkbox" data-f="partsPaid" ${f0.partsPaid ? 'checked' : ''}><span>Split salaries paid (e.g. Raheel)</span><b>${money(c.partsPaid)}</b></label>
        <label class="cf"><input type="checkbox" data-f="partsDue" ${f0.partsDue ? 'checked' : ''}><span>Split salaries not paid yet</span><b>${money(c.partsDue)}</b></label>
        <label class="cf"><input type="checkbox" data-f="expPaid" ${f0.expPaid ? 'checked' : ''}><span>Office expenses paid</span><b>${money(c.expPaid)}</b></label>
        <label class="cf"><input type="checkbox" data-f="expDue" ${f0.expDue ? 'checked' : ''}><span>Office expenses due (this month)</span><b>${money(c.expDue)}</b></label>
        <label class="cf"><input type="checkbox" data-f="dues" ${f0.dues ? 'checked' : ''}><span>Expense dues from earlier months</span><b>${money(c.olderDuesTotal)}</b></label>
        <label class="cf"><input type="checkbox" data-f="salOver" ${f0.salOver ? 'checked' : ''}><span>⚠️ Salaries overdue (earlier months, not paid)</span><b>${money(c.salaryOverdueTotal)}</b></label>
      </div>
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat"><div class="v money" id="costTotal"></div><div class="l">Total cost (ticked)</div></div>
        <div class="stat info"><div class="v money">${money(c.revenue)}</div><div class="l">Project income</div></div>
        <div class="stat" id="profitBox"><div class="v money" id="profit"></div><div class="l" id="profitLbl">Profit</div></div>
        <div class="stat ${c.duesTotal ? 'warn' : ''}"><div class="v money">${money(c.duesTotal)}</div><div class="l">All expense dues (${c.duesCount})</div></div>
        ${c.salaryOverdueTotal ? `<div class="stat bad"><div class="v money">${money(c.salaryOverdueTotal)}</div><div class="l">Salaries overdue</div></div>` : ''}
      </div>
      ${c.salaryOverdueTotal ? `<div class="notice bad small" style="margin-top:.5rem"><b>⚠️ Salaries still unpaid from earlier months:</b><br>${c.salaryOverdue.map((x) => `${esc(x.name)} – ${esc(fmtMonth(x.month))}: <b>${money(x.amount)}</b>`).join('<br>')}<br><span class="muted">Mark them paid in 💵 Salary payments (that month).</span></div>` : ''}
      <div>
      </div>
      ${!c.salariesEntered ? `<div class="small muted" style="margin-top:.5rem">Type the salaries you paid this month in <b>✏️ Figures</b> below.</div>` : ''}
      ${Object.keys(c.byCategory).length || c.extraExpenses ? `<h3 style="margin-top:1rem">Office expenses by type</h3>
      <div class="pick-list">${Object.entries(c.byCategory).sort((a, b) => b[1].total - a[1].total).map(([k, a]) => `<label class="pick"><input type="checkbox" data-cat="${esc(k)}" ${excl.cat.includes(k) ? '' : 'checked'}>
        <span><b>${esc(k)}</b><br><span class="small muted">paid ${money(a.paid)} · due ${money(a.due)}</span></span><b class="money">${money(a.total)}</b><span></span></label>`).join('')}
        ${c.extraExpenses ? `<label class="pick"><input type="checkbox" data-cat="__extra" ${excl.cat.includes('__extra') ? '' : 'checked'}><span><b>Extra (figures for this month)</b><br><span class="small muted">counted as paid</span></span><b class="money">${money(c.extraExpenses)}</b><span></span></label>` : ''}</div>` : ''}
      <details class="month-fig" ${Object.keys(c.figures || {}).length ? 'open' : ''}>
        <summary>✏️ Figures for ${esc(fmtMonth(S.month))} <span class="small muted">(old months, or anything not entered day by day)</span></summary>
        <form id="mfForm">
          <p class="small muted">Salaries paid, expenses and income for the month. Project tasks/hours are <b>added</b> to anything recorded day by day; income uses each project's rate (set below). For an old month you can simply type the profit.</p>
          ${c.projects.map((p) => { const v = c.figures?.projects?.[p.id] || {}; return `<div class="mf-row" data-pid="${esc(p.id)}"><b>${esc(p.name)}</b>
            <label><span>${esc(p.unit)}</span><input type="number" min="0" step="0.5" name="u" value="${v.units || ''}" placeholder="0"></label>
            <label><span>hours</span><input ${HM_ATTR} name="h" value="${v.hours ? fmtHM(v.hours) : ''}"></label></div>`; }).join('')}
          <div class="fields" style="margin-top:.4rem">
            <div><label>Salaries paid this month (Rs)</label><input type="number" min="0" name="salaries" value="${c.figures?.salaries ?? ''}" placeholder="0"></div>
            <div><label>Extra office expenses (Rs)</label><input type="number" min="0" name="expenses" value="${c.figures?.expenses ?? ''}" placeholder="0"></div>
            <div class="full"><label>Other income (Rs)</label><input type="number" min="0" name="extraIncome" value="${c.figures?.extraIncome ?? ''}" placeholder="0"></div>
            <div class="full"><label>Profit for this month (Rs) — only if you just know the profit</label><input type="number" name="profit" value="${c.figures?.profit ?? ''}" placeholder="leave empty to calculate"></div>
          </div>
          <div class="row" style="margin-top:.6rem"><button style="flex:1">Save figures</button><button type="button" class="ghost" id="mfClear">Clear</button></div>
        </form>
      </details>
      <button class="secondary block" id="goExp" style="margin-top:.7rem">💸 Open expenses &amp; dues</button>
    </div>
    <div class="card" data-sec="salaries"><div class="row between"><h2 style="margin:0">💵 Salary payments</h2>${monthPicker('o2')}</div>
      <p class="small muted">For salaries paid in parts or tracked separately (e.g. Raheel: part from a third party, part from you). Tick each part when it is paid.</p>
      <div class="row" style="gap:.4rem;flex-wrap:nowrap;margin-bottom:.4rem"><select id="splitWho">${people.filter((p) => p.role !== 'owner').map((p) => `<option value="${esc(p.username)}">${esc(p.name)}</option>`).join('')}</select><button class="secondary sm" id="splitAdd" style="white-space:nowrap">+ Track salary</button></div>
      <div class="grid stats"><div class="stat ok"><div class="v money">${money(sp.paid)}</div><div class="l">Paid</div></div><div class="stat ${sp.due ? 'warn' : ''}"><div class="v money">${money(sp.due)}</div><div class="l">Still due</div></div></div>
      ${sp.people.map((x) => `<div class="pay-person">
        <div class="row between"><b>${esc(x.name)}${x.role === 'admin' ? ' <span class="pill off">admin</span>' : ''}</b><span class="small">salary <b>${money(x.net)}</b> · ${x.due ? `<span style="color:var(--warn)">due ${money(x.due)}</span>` : '<span style="color:var(--ok)">fully paid ✓</span>'}</span></div>
        ${x.parts.length ? x.parts.map((pt) => `<div class="pay-part">
            <label class="inline-check"><input type="checkbox" data-paypart="${pt.id}" ${pt.status === 'paid' ? 'checked' : ''}> <b>${money(pt.amount)}</b>&nbsp;· ${esc(pt.payer)}</label>
            <button class="ghost sm" style="color:var(--bad)" data-delpart="${pt.id}" aria-label="Remove part">✕</button>
            <span class="small muted pay-meta">${pt.status === 'paid' && pt.paidAt ? '✓ paid ' + esc(new Intl.DateTimeFormat('en-GB', { timeZone: tz(), day: 'numeric', month: 'short' }).format(pt.paidAt)) : 'due'}${pt.note ? ' · ' + esc(pt.note) : ''}</span></div>`).join('')
          : `<div class="pay-part"><label class="inline-check"><input type="checkbox" data-payfull="${esc(x.username)}" data-amt="${x.net}"> <b>${money(x.net)}</b>&nbsp;· Owner (full salary)</label><span></span><span class="small muted pay-meta">due</span></div>`}
        ${x.parts.length && x.unplanned ? `<div class="small" style="color:var(--warn)">Not planned yet: ${money(x.unplanned)}</div>` : ''}
        <button class="ghost sm" data-addpart="${esc(x.username)}" data-left="${x.parts.length ? x.unplanned : x.net}">+ Add / split payment</button>
      </div>`).join('') || '<p class="muted">No split salaries this month.</p>'}
    </div>
    <div class="card" data-sec="income"><h2>📁 Project income (only you see this)</h2>
      <p class="small muted" style="margin-top:0">Income = completed tasks × rate, or hours worked × hourly rate, + fixed monthly amount. Change any project here; you can also correct the daily work of any past month (Daily work tab).</p>
      ${c.projects.map((p) => `<form class="proj-inc" data-pid="${esc(p.id)}">
        <div class="row between"><b>${esc(p.name)}</b><span class="small">${num(p.units)} ${esc(p.unit)} · ${fmtHM(p.hours)} h → <b>${money(p.revenue)}</b></span></div>
        ${p.fixed ? `<label class="inline-check small fixed-rec"><input type="checkbox" data-fixedrec="${esc(p.id)}" ${p.fixedReceived ? 'checked' : ''}> Fixed ${money(p.fixed)} for ${esc(fmtMonth(S.month))} <b>${p.fixedReceived ? 'received ✓ (counted)' : 'not received yet (not counted)'}</b></label>` : ''}
        <div class="fields">
          <div class="full"><label>Paid by the client</label><select name="billing"><option value="unit" ${p.billing !== 'hour' ? 'selected' : ''}>Per task / ${esc(p.unit.replace(/s$/, ''))}</option><option value="hour" ${p.billing === 'hour' ? 'selected' : ''}>Per hour worked</option></select></div>
          <div class="bill-unit"><label>Rs per ${esc(p.unit.replace(/s$/, ''))}</label><input type="number" name="incomePerUnit" min="0" step="0.01" value="${p.incomePerUnit || ''}" placeholder="0"></div>
          <div class="bill-hour"><label>Rs per hour</label><input type="number" name="incomePerHour" min="0" step="0.01" value="${p.incomePerHour || ''}" placeholder="0"></div>
          <div><label>Fixed per month (Rs)</label><input type="number" name="monthlyIncome" min="0" step="1" value="${p.monthlyIncome || ''}" placeholder="0"></div>
          <div class="bill-hour"><label>Value per hour (Rs) <span class="small muted">value board only</span></label><input type="number" name="valuePerHour" min="0" step="0.01" value="${p.valuePerHour || ''}" placeholder="same as Rs per hour"></div></div>
        <button class="secondary sm" style="margin-top:.4rem">Save</button></form>`).join('') || '<p class="muted">No projects yet.</p>'}
    </div>
    <div class="card" data-sec="income"><h2>🧮 Profit calculator</h2>
      <p class="small muted" style="margin-top:0">Try numbers to predict profit. Uses each project's rate. Nothing is saved.</p>
      <div class="calc-rows">${c.projects.map((p) => `<div class="calc-row" data-cp="${esc(p.id)}">
        <div><b>${esc(p.name)}</b><div class="small muted">${p.billing === 'hour' ? `Rs ${num(p.incomePerHour)}/hour` : `Rs ${num(p.incomePerUnit)}/${esc(p.unit.replace(/s$/, ''))}`}${p.monthlyIncome ? ` + Rs ${num(p.monthlyIncome)}/month` : ''}</div></div>
        <label><span>${p.billing === 'hour' ? 'hours (11:20)' : esc(p.unit)}</span>${p.billing === 'hour' ? `<input ${HM_ATTR} data-q>` : '<input type="number" min="0" step="0.5" data-q placeholder="0">'}</label>
        <label><span>months</span><input type="number" min="0" step="1" data-mo placeholder="1"></label>
        <b class="money" data-amt>Rs 0</b></div>`).join('')}</div>
      <div class="fields" style="margin-top:.5rem">
        <div><label>Salaries (Rs)</label><input type="number" min="0" id="calcSal" placeholder="0"></div>
        <div><label>Office expenses (Rs)</label><input type="number" min="0" id="calcExp" placeholder="0"></div>
      </div>
      <div class="grid stats" style="margin-top:.6rem"><div class="stat info"><div class="v money" id="calcInc">Rs 0</div><div class="l">Income</div></div><div class="stat" id="calcPBox"><div class="v money" id="calcProfit">Rs 0</div><div class="l">Predicted profit</div></div></div>
    </div>
    <div class="card" data-sec="people"><h2>👥 People &amp; admin</h2>
      <p class="small muted" style="margin-top:0">Choose who is the admin. Staff salaries are set in Staff → Manage; admin salary here.</p>
      <ul class="list">${people.map((p) => `<li class="row between"><span><b>${esc(p.name)}</b> <span class="small muted">@${esc(p.username)}</span><br><span class="pill ${p.role === 'admin' ? 'in' : 'off'}">${p.role === 'admin' ? 'admin' : 'staff'}</span></span>
        <button class="${p.role === 'admin' ? 'ghost' : 'secondary'} sm" data-role="${esc(p.username)}" data-to="${p.role === 'admin' ? 'user' : 'admin'}">${p.role === 'admin' ? 'Make staff' : 'Make admin'}</button></li>`).join('')}</ul>
    </div>
    ${admins.map((adm) => `<div class="card" data-sec="people"><h2>👤 Admin: ${esc(adm.name)}</h2>
      <div class="row between"><span>@${esc(adm.username)} · ${adm.active ? '<span class="pill present">active</span>' : '<span class="pill absent">blocked</span>'}</span>
        <button class="secondary sm" data-admtoggle="${esc(adm.username)}" data-active="${adm.active ? 1 : 0}">${adm.active ? 'Block login' : 'Allow login'}</button></div>
      <form class="adm-form" data-u="${esc(adm.username)}" style="margin-top:.6rem"><div class="fields">
        <div><label>Monthly salary (Rs)</label><input type="number" name="salary" min="0" step="1" value="${adm.salary || 0}"></div>
        <div><label>New password</label><input name="password" minlength="6" autocomplete="new-password" placeholder="leave empty to keep"></div></div>
        <button class="block" style="margin-top:.5rem">Save admin</button></form></div>`).join('')}
    <div class="card" data-sec="people"><h2>🛡 What the admin can do</h2>
      <p class="small muted" style="margin-top:0">Untick anything the admin should not do. Projects and profit are yours only unless you tick “projects”. You can always do everything.</p>
      <div class="perm-list">${Object.entries(pm.labels).map(([k, label]) => `<label class="perm"><input type="checkbox" data-perm="${k}" ${pm.perms[k] ? 'checked' : ''}><span>${esc(label)}</span></label>`).join('')}</div>
    </div>`;
  bindMonthPicker(v, renderView);
  const recalc = () => {
    const f = {}; v.querySelectorAll('[data-f]').forEach((x) => { f[x.dataset.f] = x.checked; });
    const ex = { sal: [], cat: [...v.querySelectorAll('[data-cat]:not(:checked)')].map((x) => x.dataset.cat) };
    try { localStorage.setItem('ownerCostFilter3', JSON.stringify(f)); localStorage.setItem('ownerCostExclude', JSON.stringify(ex)); } catch {}
    const sal = (f.salEntered ? c.salariesEntered : 0) + (f.partsPaid ? c.partsPaid : 0) + (f.partsDue ? c.partsDue : 0);
    // office expenses: per ticked type (paid part and/or due part) + extra whole-month figure (paid)
    const exp = Object.entries(c.byCategory).filter(([k]) => !ex.cat.includes(k)).reduce((a, [, x]) => a + (f.expPaid ? x.paid : 0) + (f.expDue ? x.due : 0), 0)
      + (c.extraExpenses && !ex.cat.includes('__extra') && f.expPaid ? c.extraExpenses : 0);
    const total = sal + exp + (f.dues ? c.olderDuesTotal : 0) + (f.salOver ? c.salaryOverdueTotal || 0 : 0);
    const profit = c.profitEntered != null ? c.profitEntered : c.revenue - total;
    v.querySelector('#profitLbl').textContent = c.profitEntered != null ? 'Profit (typed in)' : 'Profit';
    v.querySelector('#costTotal').textContent = money(total);
    v.querySelector('#profit').textContent = (profit < 0 ? '−' : '') + money(Math.abs(profit));
    v.querySelector('#profitBox').className = 'stat ' + (profit >= 0 ? 'ok' : 'bad');
  };
  v.querySelectorAll('[data-f], [data-cat]').forEach((x) => x.onchange = recalc); recalc();
  v.querySelectorAll('[data-editsal]').forEach((b) => b.onclick = (ev) => { // (per-person salary list no longer shown)
    ev.preventDefault(); ev.stopPropagation();
    const x = c.staff.find((y) => y.username === b.dataset.editsal);
    const normal = people.find((y) => y.username === x.username)?.salary ?? x.salary;
    openModal(`<h2>${esc(x.name)} · ${esc(fmtMonth(S.month))}</h2>
      <p class="small muted">Salary for <b>this month only</b> (e.g. it was different before). Normal salary: ${money(normal)}. Late/absent cuts are worked out on this amount.</p>
      <form id="msf"><label>Salary for ${esc(fmtMonth(S.month))} (Rs)</label><input type="number" name="amount" min="0" step="1" value="${x.salary}" required>
        <div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Save for this month</button></div>
        ${x.monthOnly ? '<button type="button" class="ghost block" id="msReset" style="margin-top:.4rem">Use normal salary</button>' : ''}</form>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const f = m.querySelector('#msf');
      f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button:not([type=button])'), async () => { await api('/api/owner/month-salary', { method: 'PUT', body: { username: x.username, month: S.month, amount: Number(formData(f).amount) } }); closeModal(); toast('Salary for this month saved'); renderView(); }); };
      m.querySelector('#msReset')?.addEventListener('click', (e) => withBtn(e.target, async () => { await api('/api/owner/month-salary', { method: 'PUT', body: { username: x.username, month: S.month, amount: null } }); closeModal(); toast('Back to normal salary'); renderView(); }));
    });
  });
  v.querySelector('#goExp').onclick = () => { S.ownerSub = 'expenses'; renderView(); };
  v.querySelectorAll('[data-fixedrec]').forEach((cb) => cb.onchange = async () => {
    try { await api('/api/owner/fixed-received', { method: 'PUT', body: { projectId: cb.dataset.fixedrec, month: S.month, received: cb.checked } }); toast(cb.checked ? 'Marked received – added to income' : 'Marked not received'); renderView(); }
    catch (e) { cb.checked = !cb.checked; toast(e.message, true); }
  });
  // profit calculator (remembered on this device, not saved to the server)
  const calcKey = 'ownerProfitCalc';
  let cs = {}; try { cs = JSON.parse(localStorage.getItem(calcKey) || '{}'); } catch {}
  const calc = () => {
    let inc = 0; const st = { rows: {}, sal: v.querySelector('#calcSal').value, exp: v.querySelector('#calcExp').value };
    v.querySelectorAll('[data-cp]').forEach((row) => {
      const p = c.projects.find((x) => x.id === row.dataset.cp);
      const qIn = row.querySelector('[data-q]').value; const q = p.billing === 'hour' ? (parseHM(qIn) || 0) : Number(qIn || 0); const moRaw = row.querySelector('[data-mo]').value; const mo = moRaw === '' ? (q ? 1 : 0) : Number(moRaw);
      const amt = q * (p.billing === 'hour' ? p.incomePerHour : p.incomePerUnit) + mo * (p.monthlyIncome || 0);
      row.querySelector('[data-amt]').textContent = money(amt); inc += amt;
      st.rows[p.id] = { q: row.querySelector('[data-q]').value, mo: moRaw };
    });
    const pr = inc - Number(st.sal || 0) - Number(st.exp || 0);
    v.querySelector('#calcInc').textContent = money(inc);
    v.querySelector('#calcProfit').textContent = (pr < 0 ? '−' : '') + money(Math.abs(pr));
    v.querySelector('#calcPBox').className = 'stat ' + (pr >= 0 ? 'ok' : 'bad');
    try { localStorage.setItem(calcKey, JSON.stringify(st)); } catch {}
  };
  v.querySelectorAll('[data-cp]').forEach((row) => { const r0 = cs.rows?.[row.dataset.cp] || {}; row.querySelector('[data-q]').value = r0.q || ''; row.querySelector('[data-mo]').value = r0.mo || ''; });
  v.querySelector('#calcSal').value = cs.sal || ''; v.querySelector('#calcExp').value = cs.exp || '';
  v.querySelectorAll('[data-q], [data-mo], #calcSal, #calcExp').forEach((i) => i.addEventListener('input', calc)); calc();
  const mf = v.querySelector('#mfForm');
  mf.onsubmit = (e) => { e.preventDefault(); withBtn(mf.querySelector('button'), async () => {
    const projects = {};
    mf.querySelectorAll('.mf-row').forEach((r) => { projects[r.dataset.pid] = { units: r.querySelector('[name=u]').value, hours: r.querySelector('[name=h]').value }; });
    const d = formData(mf);
    await api('/api/owner/month-figures', { method: 'PUT', body: { month: S.month, projects, salaries: d.salaries, expenses: d.expenses, extraIncome: d.extraIncome, profit: d.profit } });
    toast('Figures saved'); renderView();
  }); };
  mf.querySelector('#mfClear').onclick = () => { if (confirm('Clear the figures entered for this month?')) withBtn(mf.querySelector('#mfClear'), async () => { await api('/api/owner/month-figures', { method: 'PUT', body: { month: S.month } }); toast('Cleared'); renderView(); }); };
  // salary payment parts
  v.querySelectorAll('[data-paypart]').forEach((c2) => c2.onchange = async () => {
    c2.disabled = true;
    try { await api('/api/owner/salary-pays/' + c2.dataset.paypart, { method: 'PUT', body: { status: c2.checked ? 'paid' : 'due' } }); toast(c2.checked ? 'Marked paid' : 'Marked due'); renderView(); }
    catch (e) { toast(e.message, true); c2.checked = !c2.checked; c2.disabled = false; }
  });
  v.querySelectorAll('[data-payfull]').forEach((c2) => c2.onchange = () => withBtn(c2, async () => {
    await api('/api/owner/salary-pays', { method: 'POST', body: { username: c2.dataset.payfull, month: S.month, amount: Number(c2.dataset.amt), payer: 'Owner', status: 'paid' } });
    toast('Salary marked paid'); renderView();
  }));
  v.querySelectorAll('[data-delpart]').forEach((b) => b.onclick = () => { if (confirm('Remove this payment part?')) withBtn(b, async () => { await api('/api/owner/salary-pays/' + b.dataset.delpart, { method: 'DELETE' }); toast('Removed'); renderView(); }); });
  v.querySelector('#splitAdd').onclick = () => {
    const un = v.querySelector('#splitWho').value; const p0 = people.find((y) => y.username === un);
    const fake = document.createElement('button'); fake.dataset.addpart = un; fake.dataset.left = '';
    sp.people.push({ username: un, name: p0.name, net: 0, parts: [], unplanned: 0 });
    addPart(fake);
  };
  const addPart = (b) => {
    const x = sp.people.find((y) => y.username === b.dataset.addpart);
    openModal(`<h2>Salary payment · ${esc(x.name)}</h2><p class="small muted">${esc(fmtMonth(S.month))}${x.net ? ' · salary ' + money(x.net) : ''}</p>
      <form id="ppf"><div class="fields">
        <div><label>Amount (Rs)</label><input type="number" name="amount" min="1" step="1" value="${Number(b.dataset.left) || ''}" required></div>
        <div><label>Paid by</label><input name="payer" list="payers" value="Owner" required><datalist id="payers"><option value="Owner"><option value="Third party"><option value="Bank transfer"><option value="Cash"></datalist></div>
        <div class="full"><label>Note</label><input name="note" maxlength="200" placeholder="e.g. deposited by …"></div>
        <div class="full"><label class="inline-check"><input type="checkbox" name="paid"> Already paid</label></div>
      </div><div class="row" style="margin-top:.6rem"><button type="button" class="secondary" id="cx" style="flex:1">Cancel</button><button style="flex:1">Add</button></div></form>`, (m) => {
      m.querySelector('#cx').onclick = closeModal;
      const f = m.querySelector('#ppf');
      f.onsubmit = (ev) => { ev.preventDefault(); withBtn(f.querySelector('button:last-child'), async () => {
        const d = formData(f);
        await api('/api/owner/salary-pays', { method: 'POST', body: { username: x.username, month: S.month, amount: Number(d.amount), payer: d.payer, note: d.note, status: d.paid ? 'paid' : 'due' } });
        closeModal(); toast('Payment part added'); renderView();
      }); };
    });
  };
  v.querySelectorAll('[data-addpart]').forEach((b) => b.onclick = () => addPart(b));
  v.querySelectorAll('.proj-inc').forEach((f) => {
    const sync = () => { const h = f.querySelector('[name=billing]').value === 'hour'; f.querySelector('.bill-unit').classList.toggle('hidden', h); f.querySelectorAll('.bill-hour').forEach((x) => x.classList.toggle('hidden', !h)); };
    f.querySelector('[name=billing]').onchange = sync; sync();
    f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button'), async () => { const x = formData(f); await api('/api/owner/project-income', { method: 'PUT', body: { projectId: f.dataset.pid, billing: x.billing, incomePerUnit: Number(x.incomePerUnit || 0), incomePerHour: Number(x.incomePerHour || 0), monthlyIncome: Number(x.monthlyIncome || 0), valuePerHour: Number(x.valuePerHour || 0) } }); toast('Income saved'); renderView(); }); };
  });
  v.querySelectorAll('[data-role]').forEach((b) => b.onclick = () => {
    const toAdmin = b.dataset.to === 'admin'; const who = people.find((p) => p.username === b.dataset.role);
    if (!confirm(toAdmin ? `Make ${who.name} an admin? They will log in again and get the admin screens.` : `Make ${who.name} staff again? They lose admin access.`)) return;
    withBtn(b, async () => {
      try { await api('/api/owner/role', { method: 'PUT', body: { username: who.username, role: b.dataset.to } }); }
      catch (e) { if (!/only admin/i.test(e.message) || !confirm(e.message + '\n\nContinue anyway?')) throw e; await api('/api/owner/role', { method: 'PUT', body: { username: who.username, role: b.dataset.to, force: true } }); }
      toast(toAdmin ? `${who.name} is now an admin` : `${who.name} is staff again`); renderView();
    });
  });
  v.querySelectorAll('[data-admtoggle]').forEach((b) => b.onclick = () => withBtn(b, async () => { const on = b.dataset.active === '1'; await api('/api/owner/admin', { method: 'PUT', body: { username: b.dataset.admtoggle, active: !on } }); toast(on ? 'Login blocked' : 'Login allowed'); renderView(); }));
  v.querySelectorAll('.adm-form').forEach((f) => f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button'), async () => { const x = formData(f); await api('/api/owner/admin', { method: 'PUT', body: { username: f.dataset.u, salary: Number(x.salary || 0), ...(x.password ? { password: x.password } : {}) } }); toast(x.password ? 'Saved — admin must log in again' : 'Saved'); renderView(); }); });
  v.querySelectorAll('[data-perm]').forEach((c2) => c2.onchange = async () => {
    try { await api('/api/owner/perms', { method: 'PUT', body: { [c2.dataset.perm]: c2.checked } }); toast(c2.checked ? 'Admin allowed' : 'Admin not allowed'); }
    catch (e) { toast(e.message, true); c2.checked = !c2.checked; }
  });
}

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
async function storageCard(box) {
  const r = await api('/api/owner/storage').catch(() => null); if (!r) return;
  const mb = (b) => (b / 1048576 < 1 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
  const pct = Math.min(100, (r.used / r.limit) * 100);
  const label = { app_state: 'Attendance, work, money, settings', chat_messages: 'Chat (pictures & voice kept 30 days)', avatars: 'Profile photos', notif_log: 'Notification history (90 days)', chat_receipts: 'Delivered / seen ticks', presence: 'Online status', voice_people: 'Voice room', voice_signals: 'Voice room' };
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💾 Storage</h2><span class="small muted">${r.local ? 'this server' : 'database'}</span></div>
    <div class="row between" style="margin-top:.4rem"><b>${mb(r.used)} used</b><span class="small muted">of ${mb(r.limit)} free plan · <b>${mb(Math.max(0, r.limit - r.used))} left</b></span></div>
    <div class="vbar" style="height:10px"><i style="width:${Math.max(1, pct)}%;${pct > 80 ? 'background:var(--bad)' : ''}"></i></div>
    <div class="small" style="margin:.5rem 0">🛡 <b>Important data is protected:</b> work, attendance, salaries, profit, side deals and loans are backed up <b>every day</b> (${(r.backups || []).length} backup${(r.backups || []).length === 1 ? '' : 's'} kept${r.backups?.[0] ? `, latest ${esc(fmtDate(r.backups[0], { day: 'numeric', month: 'short' }))}` : ''}). If space ever gets low, only old chat pictures/voice, notifications and ticks are cleared – never your work or money.</div>
    ${r.guard ? `<div class="small muted">Last space clean-up ${esc(chatTime(r.guard.at))}: ${esc(r.guard.trimmed.join(', '))}</div>` : ''}
    <a class="btn secondary" href="/api/owner/backup" download style="margin:.3rem 0 .5rem;display:block;text-align:center">⬇ Download backup (keep a copy on your phone / PC)</a>
    ${r.parts.length ? `<details class="small"><summary>What uses the space</summary>${r.parts.filter((x) => x.bytes > 8192).map((x) => `<div class="row between"><span>${esc(label[x.name] || x.name)}</span><span>${mb(x.bytes)}</span></div>`).join('')}</details>` : ''}</div>`;
}
async function relayCard(box) {
  const r = await api('/api/voice/relay').catch(() => null); if (!r) return;
  const turn = r.servers.find((x) => [].concat(x.urls).some((u) => String(u).startsWith('turn'))) || {};
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🎧 Voice relay</h2><span class="pill ${r.servers.length ? 'present' : 'absent'}">${r.servers.length ? 'On' : 'Off'}</span></div>
    <p class="small muted">Needed when people are on different internet / mobile networks, so the voice room can connect everyone. Only you set this once; everyone gets it when they join. Free providers: <b>expressturn.com</b> or <b>metered.ca</b>.</p>
    <label>Server (TURN address)</label><input id="rlUrl" placeholder="turn:relay1.expressturn.com:3478" value="${esc([].concat(turn.urls || [])[0] || '')}">
    <div class="fields" style="margin-top:.4rem"><div><label>Username</label><input id="rlUser" autocomplete="off" value="${esc(turn.username || '')}"></div>
      <div><label>Password</label><input id="rlPass" autocomplete="off" value="${esc(turn.credential || '')}"></div></div>
    <details class="small" style="margin-top:.4rem"><summary>…or paste a full iceServers list (metered.ca)</summary>
      <textarea id="relayTxt" rows="4" placeholder='[{"urls":"turn:...","username":"...","credential":"..."}]' style="font-family:monospace;font-size:.78rem"></textarea></details>
    <div class="grid" style="margin-top:.5rem"><button id="relaySave">Save relay</button>${r.servers.length ? '<button class="ghost" id="relayClear">Remove</button>' : ''}</div></div>`;
  const save = (val) => withBtn(box.querySelector('#relaySave'), async () => { const x = await api('/api/voice/relay', { method: 'PUT', body: { servers: val } }); toast(x.servers.length ? 'Relay saved – everyone just rejoins the voice room' : 'Relay removed'); relayCard(box); });
  box.querySelector('#relaySave').onclick = () => {
    const pasted = box.querySelector('#relayTxt').value.trim();
    if (pasted) return save(pasted);
    let url = box.querySelector('#rlUrl').value.trim(); const u = box.querySelector('#rlUser').value.trim(), pw = box.querySelector('#rlPass').value.trim();
    if (!url) return toast('Type the server address', true);
    if (!/^(turns?|stun):/.test(url)) url = 'turn:' + url;
    const list = [{ urls: url, username: u, credential: pw }];
    if (/^turn:/.test(url) && !/transport=/.test(url)) list[0].urls = [url, url + '?transport=tcp'];
    save(list);
  };
  box.querySelector('#relayClear')?.addEventListener('click', () => save(''));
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
        <div class="pm-badges">${a.badges.length ? a.badges.map((b) => isOwner() ? `<button type="button" class="pm-badge" data-sharebadge="${esc(b.id)}" title="Share in AGM Group">${b.icon} ${esc(b.name)} 📣</button>` : `<span class="pm-badge" title="${esc(b.how)}">${b.icon} ${esc(b.name)}</span>`).join('') : '<span class="small muted">No badges yet</span>'}</div>
        ${isOwner() && a.badges.length ? '<div class="small muted" style="margin-top:.3rem">Tap a badge to congratulate them in the AGM Group</div>' : ''}</div>`;
      box.querySelectorAll('[data-sharebadge]').forEach((bt) => bt.onclick = () => {
        const b = a.badges.find((y) => y.id === bt.dataset.sharebadge);
        shareBadgeModal({ title: `${p.name} – ${b.name}`, text: `🏅 Congratulations ${p.name}! 🎉\n${b.icon} ${b.name} — ${b.how}.\nShabash, keep it up! 👏`, agm: null,
          go: (text) => api('/api/owner/shoutouts', { method: 'POST', body: { username: p.username, badgeId: b.id, action: 'post', text } }) });
      });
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
  const when = (at) => (at.length === 7 ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' }).format(new Date(at + '-15')) : fmtDate(at, { day: 'numeric', month: 'short' }));
  return `<div class="card"><h2>🏅 My achievements</h2>
    ${r.me ? `<div class="ach-chips" style="margin-bottom:.6rem"><span class="ach-chip hot">🔥 ${r.me.streak} now · best ${r.me.bestStreak}</span>${r.me.bestOntime ? `<span class="ach-chip">🕘 best ${r.me.bestOntime} on time</span>` : ''}${r.me.bestDay ? `<span class="ach-chip">🏆 best day ${num(r.me.bestDay)}</span>` : ''}</div>` : ''}
    <div class="ach-grid">${r.catalog.map((b) => { const e = mine.get(b.id); return `<div class="ach ${e ? 'on' : 'off'}"><div class="ach-ico">${b.icon}</div><b>${esc(b.name)}</b><div class="small muted">${e ? `Earned ${esc(when(e.at))}` : esc(b.how)}</div></div>`; }).join('')}</div></div>`;
}
/* ---------- badge shout-outs (owner): approve -> posted in the AGM Group ---------- */
function shareBadgeModal({ title, text, agm, go }) {
  openModal(`<h2>🏅 ${esc(title)}</h2>
    <p class="small muted">This goes to <b>${esc(agm || 'AGM Group')}</b> from you, so everyone sees it${agm ? '' : ' (the group will be created with everyone)'}. The person is @mentioned. You can change the text.</p>
    <textarea id="soTxt" rows="5" maxlength="2000">${esc(text)}</textarea>
    <div class="grid" style="margin-top:.6rem"><button id="soGo">✅ Approve &amp; post</button><button class="secondary" id="soX">Cancel</button></div>`, (m) => {
    m.querySelector('#soX').onclick = closeModal;
    m.querySelector('#soGo').onclick = (e) => withBtn(e.target, async () => { const r = await go(m.querySelector('#soTxt').value); closeModal(); confetti(); toast(`Posted in ${r.group} 🎉`); });
  });
}
async function shoutoutsCard(box, { onlyPending = false } = {}) {
  let r; try { r = await api('/api/owner/shoutouts'); } catch { return; }
  if (onlyPending && !r.pending.length) { box.innerHTML = ''; return; }
  const key = (x) => `${x.username}|${x.badge.id}`;
  const row = (x, pend) => `<li>${userDp({ username: x.username, name: x.name, photoAt: x.photoAt }, 42)}
    <div class="so-mid"><b>${esc(x.name)}</b> ${pend ? 'earned' : 'has'} <b>${x.badge.icon} ${esc(x.badge.name)}</b><div class="small muted">${esc(x.badge.how)}</div></div>
    ${pend ? `<div class="so-btns"><button class="sm" data-sopost="${esc(key(x))}">📣 Give &amp; post</button><button class="secondary sm" data-sogive="${esc(key(x))}">🏅 Give</button><button class="ghost sm" data-soskip="${esc(key(x))}">Skip</button></div>`
      : x.posted ? '<span class="small ok-t">✅ posted</span>' : `<button class="ghost sm" data-sopost="${esc(key(x))}">📣 Post</button>`}</li>`;
  box.innerHTML = `<div class="card so-card"><div class="row between"><h2 style="margin:0">🏅 Badges waiting for you</h2>${r.pending.length ? `<span class="wa-badge">${r.pending.length}</span>` : ''}</div>
    <div class="small muted" style="margin:.2rem 0 .5rem">Staff only see a badge after you give it. <b>🏅 Give</b> = they get it quietly · <b>📣 Give &amp; post</b> = they get it and everyone is told in <b>${esc(r.agm || 'AGM Group')}</b> 👏</div>
    ${r.pending.length ? `<ul class="so-list">${r.pending.map((x) => row(x, true)).join('')}</ul>` : '<p class="muted small">Nothing waiting right now.</p>'}
    ${!onlyPending && r.done.length ? `<details style="margin-top:.4rem"><summary class="small">Badges already given (${r.done.length})</summary><ul class="so-list">${r.done.map((x) => row(x, false)).join('')}</ul></details>` : ''}</div>`;
  const find = (k) => [...r.pending, ...r.done].find((x) => key(x) === k);
  const send = (x, action, text) => api('/api/owner/shoutouts', { method: 'POST', body: { username: x.username, badgeId: x.badge.id, action, text } });
  box.querySelectorAll('[data-sopost]').forEach((b) => b.onclick = () => {
    const x = find(b.dataset.sopost);
    shareBadgeModal({ title: `${x.name} – ${x.badge.name}`, text: x.text || `🏅 Congratulations ${x.name}! 🎉\n${x.badge.icon} ${x.badge.name} — ${x.badge.how}.\nShabash, keep it up! 👏`, agm: r.agm,
      go: async (text) => { const res = await send(x, 'post', text); shoutoutsCard(box, { onlyPending }); return res; } });
  });
  box.querySelectorAll('[data-sogive]').forEach((b) => b.onclick = () => withBtn(b, async () => { const x = find(b.dataset.sogive); await send(x, 'give'); toast(`${x.badge.icon} Given to ${x.name}`); shoutoutsCard(box, { onlyPending }); }));
  box.querySelectorAll('[data-soskip]').forEach((b) => b.onclick = () => withBtn(b, async () => { await send(find(b.dataset.soskip), 'skip'); shoutoutsCard(box, { onlyPending }); }));
}
/* ---------- loans given (owner): who owes him, approx or exact, daily reminder ---------- */
const monthTxt = (w) => (!w ? '' : w.length === 7 ? new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' }).format(new Date(w + '-15')) : fmtDate(w, { day: 'numeric', month: 'short', year: 'numeric' }));
async function loansView(box) {
  const r = await api('/api/owner/loans');
  const today = dayKey(Date.now() + (S.clockOffset || 0));
  const open = r.loans.filter((x) => !x.settled), done = r.loans.filter((x) => x.settled);
  const card = (l) => `<div class="pv-card dl-card ${l.settled ? 'muted' : ''}" data-ln="${esc(l.id)}">
    <div class="row between"><b>👤 ${esc(l.name)}</b><span class="v-profit ${l.settled ? 'ok-t' : 'warn-t'}">${l.settled ? '✅ settled' : `${l.hasApprox ? '~' : ''}${money(l.owed)}`}</span></div>
    <div class="small muted">${l.since ? `since ${esc(monthTxt(l.since))} · ` : ''}gave ${l.hasApprox ? '~' : ''}${money(l.total)}${l.paid ? ` · got back ${money(l.paid)}` : ''}${l.hasApprox ? ' · <i>some amounts are a guess</i>' : ''}</div>
    <div class="small">${l.given.map((g) => `${g.approx ? '≈ ' : ''}${money(g.amount)}${g.when ? ` (${esc(monthTxt(g.when))})` : ''}${g.note ? ` – ${esc(g.note)}` : ''}`).join(' · ')}</div>
    ${l.lastAskNote || l.askedAt ? `<div class="small muted">Last asked: ${l.askedAt ? esc(fmtDate(l.askedAt, { day: 'numeric', month: 'short' })) : ''}${l.lastAskNote ? ` – “${esc(l.lastAskNote)}”` : ''}</div>` : ''}
    ${l.settled ? '' : `<div class="row" style="gap:.35rem;margin-top:.4rem;flex-wrap:wrap" data-noopen>
      ${l.askedAt === today ? '<span class="pill present">✓ asked today</span>' : `<button class="sm" data-asked="${esc(l.id)}">✓ I asked today</button>`}
      ${l.wa ? `<a class="btn sm wa" style="padding:.3rem .7rem" href="${esc(waLink(l.wa, `Assalam o Alaikum ${l.name}, please send back the Rs ${Math.round(l.owed).toLocaleString('en-PK')} when you can. Thank you.`))}" rel="noopener">WhatsApp</a>` : ''}
      <button class="secondary sm" data-gotback="${esc(l.id)}">+ Got money back</button>${l.remind ? '' : '<span class="small muted">🔕 no reminder</span>'}</div>`}
  </div>`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💸 Loans given</h2><button class="sm" id="lnAdd">+ Add</button></div>
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Money you lent to people – exact or a guess – and a daily reminder to ask for it back.</div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat warn"><div class="v money">${r.totals.approx ? '~' : ''}${money(r.totals.owed)}</div><div class="l">Still owed to you</div></div><div class="stat"><div class="v">${r.totals.people}</div><div class="l">People</div></div></div>
    <label class="inline-check small" style="margin-bottom:.5rem"><input type="checkbox" id="lnRem" ${r.reminder.on ? 'checked' : ''}> Remind me every day at <select id="lnHour" style="width:auto;padding:.2rem .4rem;margin-left:.3rem">${[8, 9, 10, 11, 12, 14, 16, 18, 20].map((h) => `<option value="${h}" ${r.reminder.hour === h ? 'selected' : ''}>${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'pm' : 'am'}</option>`).join('')}</select></label>
    ${open.length ? open.map(card).join('') : '<p class="muted">No open loans. Tap <b>+ Add</b>.</p>'}
    ${done.length ? `<details style="margin-top:.5rem"><summary class="small">Settled (${done.length})</summary>${done.map(card).join('')}</details>` : ''}</div>`;
  const setRem = () => api('/api/owner/loans/settings', { method: 'PUT', body: { on: box.querySelector('#lnRem').checked, hour: Number(box.querySelector('#lnHour').value) } }).then(() => toast('Reminder saved')).catch((e) => toast(e.message, true));
  box.querySelector('#lnRem').onchange = setRem; box.querySelector('#lnHour').onchange = setRem;
  box.querySelector('#lnAdd').onclick = () => loanModal(null, box);
  box.querySelectorAll('[data-ln]').forEach((el) => el.onclick = (e) => { if (e.target.closest('[data-noopen]')) return; loanModal(r.loans.find((x) => x.id === el.dataset.ln), box); });
  box.querySelectorAll('[data-asked]').forEach((b) => b.onclick = () => {
    const note = prompt('What did they say? (optional)', '') ?? null; if (note === null) return;
    withBtn(b, async () => { await api(`/api/owner/loans/${b.dataset.asked}/asked`, { method: 'POST', body: { note } }); toast('Noted – no reminder for them today'); loansView(box); });
  });
  box.querySelectorAll('[data-gotback]').forEach((b) => b.onclick = () => {
    const l = r.loans.find((x) => x.id === b.dataset.gotback);
    const a = prompt(`How much did ${l.name} give back? (Rs)`, ''); if (!a) return;
    const n = Number(String(a).replace(/[, ]/g, '')); if (!(n > 0)) return toast('Type an amount', true);
    withBtn(b, async () => {
      const body = { ...l, back: [...l.back, { amount: n, when: today }] };
      if (n >= l.owed && confirm(`That covers everything ${l.name} owes. Mark as settled?`)) body.settled = true;
      await api('/api/owner/loans/' + l.id, { method: 'PUT', body }); toast('Saved'); loansView(box);
    });
  });
}
function loanModal(l, box) {
  const given = l?.given?.length ? l.given.map((x) => ({ ...x })) : [{ amount: '', approx: true, when: '' }];
  const back = l?.back?.map((x) => ({ ...x })) || [];
  openModal(`<div class="row between"><h2 style="margin:0">${l ? 'Edit loan' : 'New loan'}</h2><button class="ghost sm" id="lnX">Close</button></div>
    <form id="lnF">
      <label>Person</label><input name="name" maxlength="80" required value="${esc(l?.name || '')}" placeholder="Name">
      <label style="margin-top:.4rem">Phone (for WhatsApp, optional)</label><input name="phone" type="tel" value="${esc(l?.phone || '')}" placeholder="0300 1234567">
      <label style="margin-top:.6rem">Money you gave</label><div id="lnGiven"></div>
      <button type="button" class="ghost sm" id="lnGAdd" style="padding-left:0">+ Another amount</button>
      ${back.length ? `<label style="margin-top:.5rem">Got back</label><div class="small">${back.map((x) => `${money(x.amount)}${x.when ? ` (${esc(fmtDate(x.when, { day: 'numeric', month: 'short', year: 'numeric' }))})` : ''}`).join(' · ')}</div>` : ''}
      <label style="margin-top:.5rem">Note</label><input name="note" maxlength="500" value="${esc(l?.note || '')}">
      <label class="inline-check" style="margin-top:.5rem"><input type="checkbox" name="remind" ${l?.remind === false ? '' : 'checked'}> Remind me every day to ask</label>
      ${l ? `<label class="inline-check"><input type="checkbox" name="settled" ${l.settled ? 'checked' : ''}> ✅ Settled (all paid back)</label>` : ''}
      <div class="dl-sum" id="lnSum"></div>
      <div class="grid" style="margin-top:.6rem"><button>Save</button>${l ? '<button type="button" class="ghost" id="lnDel" style="color:var(--bad)">Delete</button>' : ''}</div>
    </form>`, (m) => {
    const F = m.querySelector('#lnF'); const n0 = (v) => Number(String(v || '').replace(/[, ]/g, '')) || 0;
    const paint = () => {
      m.querySelector('#lnGiven').innerHTML = given.map((g, i) => `<div class="ln-g"><input placeholder="Rs" inputmode="decimal" value="${g.amount ?? ''}" data-gi="${i}" data-gk="amount">
        <input type="month" value="${esc((g.when || '').slice(0, 7))}" data-gi="${i}" data-gk="when" title="Month & year (guess is fine)">
        <label class="inline-check small"><input type="checkbox" data-gi="${i}" data-gk="approx" ${g.approx ? 'checked' : ''}>about</label><button type="button" class="ghost sm" data-grm="${i}">✕</button></div>`).join('');
      sum();
    };
    const sum = () => { const t = given.reduce((a, g) => a + n0(g.amount), 0), b = back.reduce((a, x) => a + x.amount, 0); m.querySelector('#lnSum').innerHTML = `<div class="row between"><span>Still owed</span><b>${given.some((g) => g.approx) ? '~' : ''}${money(Math.max(0, t - b))}</b></div><div class="small muted">Tick <b>about</b> when you're not sure of the exact amount.</div>`; };
    const G = m.querySelector('#lnGiven');
    G.addEventListener('input', (e) => { const el = e.target; if (el.dataset.gi == null) return; given[el.dataset.gi][el.dataset.gk] = el.type === 'checkbox' ? el.checked : el.value; sum(); });
    G.addEventListener('change', (e) => { const el = e.target; if (el.type === 'checkbox') { given[el.dataset.gi].approx = el.checked; sum(); } });
    G.addEventListener('click', (e) => { const b = e.target.closest('[data-grm]'); if (b) { given.splice(Number(b.dataset.grm), 1); if (!given.length) given.push({ amount: '', approx: true, when: '' }); paint(); } });
    m.querySelector('#lnGAdd').onclick = () => { given.push({ amount: '', approx: true, when: '' }); paint(); };
    m.querySelector('#lnX').onclick = closeModal;
    F.onsubmit = (e) => { e.preventDefault(); withBtn(F.querySelector('button:not([type])'), async () => {
      const x = formData(F);
      const body = { name: x.name, phone: x.phone, note: x.note, remind: !!F.querySelector('[name=remind]').checked, settled: !!F.querySelector('[name=settled]')?.checked,
        given: given.map((g) => ({ amount: n0(g.amount), approx: !!g.approx, when: g.when || null })), back };
      await api('/api/owner/loans' + (l ? '/' + l.id : ''), { method: l ? 'PUT' : 'POST', body }); closeModal(); toast('Saved'); loansView(box);
    }); };
    m.querySelector('#lnDel')?.addEventListener('click', (e) => { if (!confirm('Delete this loan?')) return; withBtn(e.target, async () => { await api('/api/owner/loans/' + l.id, { method: 'DELETE' }); closeModal(); loansView(box); }); });
    paint();
  }, 'loan');
}
/* ---------- owner's side deals: work with outside people, or money invested ---------- */
async function sideDeals(box) {
  const r = await api('/api/owner/deals');
  const f = S.dealFilter || 'all';
  const list = r.deals.filter((d) => f === 'all' || (f === 'open' ? d.status === 'open' : f === 'invest' ? d.type === 'investment' : d.type === 'deal'));
  const pm = (n) => `${n < 0 ? '−' : ''}${money(Math.abs(n))}`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🤝 Side deals</h2><button class="sm" id="dlAdd">+ Add</button></div>
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Your own side work and investments – kept separate from the company figures.</div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat ${r.totals.profit >= 0 ? 'ok' : 'bad'}"><div class="v money">${pm(r.totals.profit)}</div><div class="l">✅ Profit made (finished)</div></div>
      <div class="stat"><div class="v money">${money(r.totals.received)}</div><div class="l">Money in</div></div>
      <div class="stat"><div class="v money">${money(r.totals.paid)}</div><div class="l">Paid out</div></div></div>
    ${(r.due || []).length ? `<div class="notice ${r.due.some((x) => x.left <= 0) ? 'bad' : 'warn'} small" style="margin-bottom:.6rem">📅 <b>Ending soon:</b><br>${r.due.map((x) => `${esc(x.title)} – ${x.left < 0 ? `<b>${-x.left} day${x.left === -1 ? '' : 's'} past the end date</b>` : x.left === 0 ? '<b>ends today</b>' : `${x.left} day${x.left === 1 ? '' : 's'} left`} (${esc(fmtDate(x.end, { day: 'numeric', month: 'short', year: 'numeric' }))})`).join('<br>')}</div>` : ''}
    ${r.totals.openCount ? `<div class="notice small" style="margin-bottom:.6rem">⏳ <b>Ongoing (${r.totals.openCount}) – not received yet:</b><br>Money out now <b>${money(r.totals.tiedUp)}</b> · expected back <b>${money(r.totals.expectedBack)}</b> · expected profit <b>${pm(r.totals.expectedProfit)}</b><br><span class="muted">When the money comes in, open the deal and set it to ✅ Finished – then it counts as profit made.</span></div>` : ''}
    <div class="chips" style="margin-bottom:.5rem">${[['all', 'All'], ['deal', '🧾 Deals'], ['invest', '📈 Investments'], ['open', '⏳ Ongoing']].map(([k, l]) => `<button type="button" class="chip-btn ${f === k ? 'on' : ''}" data-dlf="${k}">${l}</button>`).join('')}</div>
    ${list.length ? list.map((d) => `<div class="pv-card dl-card" data-dl="${esc(d.id)}">
      <div class="row between"><b>${d.type === 'investment' ? '📈' : '🧾'} ${esc(d.title)}</b><span class="v-profit ${d.status === 'open' ? 'muted' : d.profit >= 0 ? 'ok-t' : 'bad-t'}">${d.profit >= 0 ? '+' : ''}${pm(d.profit)}${d.status === 'open' ? ' <span class="small">expected</span>' : ''}</span></div>
      <div class="small muted">${d.start ? esc(fmtDate(d.start, { day: 'numeric', month: 'short', year: 'numeric' })) : ''}${d.end ? ' → ' + esc(fmtDate(d.end, { day: 'numeric', month: 'short', year: 'numeric' })) : ''}${d.daysUsed ? ` · ${d.daysUsed} day${d.daysUsed > 1 ? 's' : ''}` : ''}${d.status === 'open' ? ' · ⏳ ongoing' : ''}</div>
      <div class="pv-nums">${d.type === 'investment'
        ? `<span>Invested <b>${money(d.invested)}</b></span><span>${d.status === 'open' ? 'Will get back' : 'Got back'} <b>${money(d.returned)}</b></span>${d.roi != null ? `<span>Return <b>${d.roi}%</b></span>` : ''}${d.yearly != null ? `<span class="muted">≈ ${d.yearly}% a year</span>` : ''}`
        : `<span>Got <b>${money(d.received)}</b></span><span>Paid <b>${money(d.outAmount)}</b>${d.unpaid ? ` <span class="warn-t">(${money(d.unpaid)} still to pay)</span>` : ''}</span>${d.margin != null ? `<span>Kept <b>${d.margin}%</b></span>` : ''}`}
        ${d.perDay != null ? `<span>${pm(d.perDay)}/day</span>` : ''}</div>
      ${d.type === 'deal' && d.payments.length ? `<div class="small">${d.payments.map((x) => `${esc(x.to || '—')} ${money(x.amount)}${x.paid ? '' : ' ⏳'}`).join(' · ')}</div>` : ''}
      ${d.note ? `<div class="small muted">${esc(d.note)}</div>` : ''}
    </div>`).join('') : '<p class="muted">Nothing here yet. Tap <b>+ Add</b>.</p>'}</div>`;
  box.querySelector('#dlAdd').onclick = () => dealModal(null, box);
  box.querySelectorAll('[data-dlf]').forEach((b) => b.onclick = () => { S.dealFilter = b.dataset.dlf; sideDeals(box); });
  box.querySelectorAll('[data-dl]').forEach((el) => el.onclick = () => dealModal(r.deals.find((d) => d.id === el.dataset.dl), box));
}
function dealModal(d, box) {
  let type = d?.type || 'deal';
  const pays = d?.payments?.length ? d.payments.map((x) => ({ ...x })) : [{ to: '', amount: '', paid: true }];
  openModal(`<div class="row between"><h2 style="margin:0">${d ? 'Edit' : 'New'} side deal</h2><button class="ghost sm" id="dlX">Close</button></div>
    <div class="chips" style="margin:.5rem 0"><button type="button" class="chip-btn" data-dtype="deal">🧾 Deal / job</button><button type="button" class="chip-btn" data-dtype="investment">📈 Investment</button></div>
    <form id="dlF">
      <label>Name</label><input name="title" maxlength="100" required placeholder="e.g. Website job for Ali, Plot investment" value="${esc(d?.title || '')}">
      <div class="fields" style="margin-top:.4rem"><div><label>Start</label><input type="date" name="start" value="${esc(d?.start || '')}"></div><div><label>End</label><input type="date" name="end" value="${esc(d?.end || '')}"></div></div>
      <label style="margin-top:.4rem">Or number of days <span class="small muted">(if no dates)</span></label><input name="days" type="number" min="0" inputmode="numeric" value="${d?.days ?? ''}">
      <div class="dl-deal">
        <label style="margin-top:.5rem">Total amount you got (Rs)</label><input name="received" inputmode="decimal" value="${d?.received || ''}" placeholder="0">
        <label style="margin-top:.5rem">Who you paid from it</label><div id="dlPays"></div>
        <button type="button" class="ghost sm" id="dlPayAdd" style="padding-left:0">+ Add person</button>
      </div>
      <div class="dl-inv">
        <div class="fields" style="margin-top:.5rem"><div><label>Invested (Rs)</label><input name="invested" inputmode="decimal" value="${d?.invested || ''}" placeholder="0"></div><div><label>Got back (Rs)</label><input name="returned" inputmode="decimal" value="${d?.returned || ''}" placeholder="0"></div></div>
      </div>
      <label style="margin-top:.5rem">Status</label><select name="status"><option value="done" ${d?.status !== 'open' ? 'selected' : ''}>✅ Finished</option><option value="open" ${d?.status === 'open' ? 'selected' : ''}>⏳ Ongoing</option></select>
      <label style="margin-top:.5rem">Note</label><input name="note" maxlength="500" value="${esc(d?.note || '')}">
      <div class="dl-sum" id="dlSum"></div>
      <div class="grid" style="margin-top:.6rem"><button>Save</button>${d ? '<button type="button" class="ghost" id="dlDel" style="color:var(--bad)">Delete</button>' : ''}</div>
    </form>`, (m) => {
    const F = m.querySelector('#dlF');
    const num0 = (v) => Number(String(v || '').replace(/[, ]/g, '')) || 0;
    const paint = () => {
      m.querySelectorAll('[data-dtype]').forEach((b) => b.classList.toggle('on', b.dataset.dtype === type));
      m.querySelector('.dl-deal').hidden = type !== 'deal'; m.querySelector('.dl-inv').hidden = type !== 'investment';
      m.querySelector('#dlPays').innerHTML = pays.map((x, i) => `<div class="dl-pay"><input placeholder="Name" value="${esc(x.to || '')}" data-pi="${i}" data-pk="to"><input placeholder="Rs" inputmode="decimal" value="${x.amount ?? ''}" data-pi="${i}" data-pk="amount"><label class="inline-check small"><input type="checkbox" data-pi="${i}" data-pk="paid" ${x.paid !== false ? 'checked' : ''}>paid</label><button type="button" class="ghost sm" data-prm="${i}">✕</button></div>`).join('');
      sum();
    };
    const sum = () => {
      const x = formData(F);
      let days = x.days ? Number(x.days) : null;
      if (!days && x.start && x.end) days = Math.max(1, Math.round((Date.parse(x.end) - Date.parse(x.start)) / 86400000) + 1);
      const inA = type === 'investment' ? num0(x.returned) : num0(x.received);
      const outA = type === 'investment' ? num0(x.invested) : pays.reduce((a, p0) => a + num0(p0.amount), 0);
      const pr = inA - outA;
      m.querySelector('#dlSum').innerHTML = `<div class="row between"><span>${type === 'investment' ? 'Got back − invested' : 'Got − paid out'}</span><b class="${pr >= 0 ? 'ok-t' : 'bad-t'}">${pr < 0 ? '−' : ''}${money(Math.abs(pr))} profit</b></div>
        <div class="small muted">${outA ? `${Math.round((pr / outA) * 1000) / 10}% return` : ''}${days ? ` · ${days} day${days > 1 ? 's' : ''} · ${money(Math.round(pr / days))}/day` : ''}${type === 'investment' && outA && days ? ` · ≈ ${Math.round((pr / outA) * 36500 / days) / 10}% a year` : ''}</div>`;
    };
    m.querySelector('#dlX').onclick = closeModal;
    m.querySelectorAll('[data-dtype]').forEach((b) => b.onclick = () => { type = b.dataset.dtype; paint(); });
    m.querySelector('#dlPayAdd').onclick = () => { pays.push({ to: '', amount: '', paid: true }); paint(); };
    m.querySelector('#dlPays').addEventListener('input', (e) => { const el = e.target; if (el.dataset.pi == null) return; pays[el.dataset.pi][el.dataset.pk] = el.type === 'checkbox' ? el.checked : el.value; sum(); });
    m.querySelector('#dlPays').addEventListener('change', (e) => { const el = e.target; if (el.type === 'checkbox') { pays[el.dataset.pi].paid = el.checked; sum(); } });
    m.querySelector('#dlPays').addEventListener('click', (e) => { const b = e.target.closest('[data-prm]'); if (b) { pays.splice(Number(b.dataset.prm), 1); if (!pays.length) pays.push({ to: '', amount: '', paid: true }); paint(); } });
    F.addEventListener('input', sum);
    F.onsubmit = (e) => { e.preventDefault(); withBtn(F.querySelector('button:not([type])'), async () => {
      const x = formData(F);
      const body = { ...x, type, payments: pays.map((p0) => ({ to: p0.to, amount: num0(p0.amount), paid: p0.paid !== false })) };
      await api('/api/owner/deals' + (d ? '/' + d.id : ''), { method: d ? 'PUT' : 'POST', body });
      closeModal(); toast('Saved'); sideDeals(box);
    }); };
    m.querySelector('#dlDel')?.addEventListener('click', (e) => { if (!confirm('Delete this side deal?')) return; withBtn(e.target, async () => { await api('/api/owner/deals/' + d.id, { method: 'DELETE' }); closeModal(); toast('Deleted'); sideDeals(box); }); });
    paint();
  }, 'deal');
}
/* ---------- secret value board (owner only): value each person brings = work x project rate - salary ---------- */
async function valueBoard(box) {
  S.vbTab = S.vbTab || 'projects';
  box.innerHTML = loaderHTML();
  if (S.vbTab === 'projects') return projectValueBoard(box);
  const r = await api('/api/owner/member-value?month=' + S.month);
  const max = Math.max(1, ...r.rows.map((x) => Math.abs(x.value)));
  const net = r.totalValue - r.totalSalary;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💎 Value board</h2>${monthPicker('vb')}</div>${vbTabs()}
    <div class="small muted" style="margin:.3rem 0 .6rem">🔒 Only you see this. Value = each person's work × the project's rate (markups × Rs per markup, hours × Rs per hour). Profit = value − their salary${r.daysSoFar < r.daysInMonth ? ` <b>earned so far (${r.daysSoFar} of ${r.daysInMonth} days)</b>` : ' for the month'}.</div>
    <div class="stats" style="margin-bottom:.6rem"><div class="stat ok"><div class="v money">${money(r.totalValue)}</div><div class="l">Work value</div></div>
      <div class="stat"><div class="v money">${money(r.totalSalary)}</div><div class="l">Salaries${r.daysSoFar < r.daysInMonth ? ' so far' : ''}</div></div>
      <div class="stat ${net >= 0 ? 'ok' : 'bad'}"><div class="v money">${net < 0 ? '−' : ''}${money(Math.abs(net))}</div><div class="l">Profit from staff</div></div></div>
    ${r.noRate.length ? `<div class="notice warn small">No rate set for: <b>${esc(r.noRate.join(', '))}</b> — their work counts as Rs 0. Set rates in Owner → 🧮 Income &amp; calculator.</div>` : ''}
    <ul class="vboard">${r.rows.map((x, i) => `<li>
      <div class="row between"><span class="row" style="gap:.55rem;flex-wrap:nowrap;min-width:0">${['🥇', '🥈', '🥉'][i] || `<span class="vrank">${i + 1}</span>`}${userDp(x, 36)}<b>${esc(x.name)}</b></span>
        <span class="v-profit ${x.profit >= 0 ? 'ok-t' : 'bad-t'}">${x.profit < 0 ? '−' : '+'}${money(Math.abs(x.profit))}</span></div>
      <div class="vbar"><i style="width:${Math.max(0, (x.value / max) * 100)}%"></i></div>
      <div class="small">${x.projects.length ? x.projects.map((p) => `${esc(p.name)}${p.note ? ` (${esc(p.note)})` : ''}: ${p.perHour ? fmtHM(p.qty) + ' h' : num(p.qty) + ' ' + esc(p.unit)} × ${money(p.rate)} = <b>${money(p.value)}</b>`).join('<br>') : '<span class="muted">No work this month</span>'}</div>
      <div class="small muted">Value <b>${money(x.value)}</b> − salary ${money(x.salary)}${x.salary !== x.fullSalary ? ` <span class="small">(${money(x.fullSalary)} for the month)</span>` : ''}</div></li>`).join('')}</ul>
    ${r.fixed.length ? `<div class="small muted" style="margin-top:.5rem">Not in this board (fixed monthly income, not per person): ${r.fixed.map((f) => `${esc(f.name)} ${money(f.amount)}`).join(' · ')}</div>` : ''}</div>`;
  bindMonthPicker(box, () => valueBoard(box)); bindVbTabs(box);
}
const vbTabs = () => `<div class="chips" style="margin:.5rem 0"><button type="button" class="chip-btn ${S.vbTab === 'projects' ? 'on' : ''}" data-vbtab="projects">📁 Projects</button><button type="button" class="chip-btn ${S.vbTab === 'people' ? 'on' : ''}" data-vbtab="people">👤 People</button></div>`;
const bindVbTabs = (box) => box.querySelectorAll('[data-vbtab]').forEach((b) => b.onclick = () => { S.vbTab = b.dataset.vbtab; valueBoard(box); });
/** Each project: what it earns vs the salaries of the staff on it (salary shared by the value each person made there). */
async function projectValueBoard(box) {
  const r = await api('/api/owner/project-value?month=' + S.month);
  const net = r.totalIncome - r.totalSalary;
  const qtyTxt = (w) => w.map((x) => `${x.perHour ? fmtHM(x.qty) + ' h' : num(x.qty) + ' ' + esc(x.unit)}${x.note ? ` (${esc(x.note)})` : ''}`).join(' + ');
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">💎 Value board</h2>${monthPicker('vb')}</div>${vbTabs()}
    <div class="small muted" style="margin-bottom:.6rem">🔒 Only you see this. <b>Income</b> = what the client pays for the project (work × rate, + fixed amount once received). <b>Staff cost</b> = salaries of the people on it${r.daysSoFar < r.daysInMonth ? ` earned so far (${r.daysSoFar} of ${r.daysInMonth} days)` : ''}, each person's salary shared between their projects by the work they did. Admin markups count as Raheel's.</div>
    ${goalCardHTML(r)}
    <div class="stats" style="margin-bottom:.6rem"><div class="stat ok"><div class="v money">${money(r.totalIncome)}</div><div class="l">Project income</div></div>
      <div class="stat"><div class="v money">${money(r.totalSalary)}</div><div class="l">Staff cost</div></div>
      <div class="stat ${net >= 0 ? 'ok' : 'bad'}"><div class="v money">${net < 0 ? '−' : ''}${money(Math.abs(net))}</div><div class="l">Profit from projects</div></div></div>
    ${r.projects.map((p) => `<div class="pv-card">
      <div class="row between"><b style="font-size:1.05rem">${esc(p.name)} <span class="pill off">${p.billing === 'hour' ? 'per hour' : 'per markup'}</span></b><span class="v-profit ${p.profit >= 0 ? 'ok-t' : 'bad-t'}">${p.profit < 0 ? '−' : '+'}${money(Math.abs(p.profit))}</span></div>
      <div class="pv-nums"><span>Income <b>${money(p.income)}</b></span><span>Staff cost <b>${money(p.salary)}</b></span></div>
      ${p.fixed ? `<div class="small ${p.fixedReceived ? 'ok-t' : 'warn-t'}">Fixed ${money(p.fixed)} ${p.fixedReceived ? 'received ✓ (in income)' : 'not received yet (not in income)'}</div>` : ''}
      <div class="vbar"><i style="width:${p.income + p.salary ? Math.max(0, Math.min(100, (p.income / Math.max(p.income, p.salary)) * 100)) : 0}%"></i></div>
      ${p.people.length ? `<table class="pv-tab"><thead><tr><th>Person</th><th>Work</th><th>Salary share</th></tr></thead><tbody>${p.people.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.work.length ? qtyTxt(x.work) : '<span class="muted">—</span>'}</td><td>${money(x.salary)}</td></tr>`).join('')}</tbody></table>` : '<div class="small muted">Nobody worked on it this month.</div>'}
    </div>`).join('') || '<p class="muted">No project income or work this month.</p>'}</div>`;
  bindMonthPicker(box, () => valueBoard(box)); bindVbTabs(box);
  box.querySelector('[data-goaledit]')?.addEventListener('click', () => {
    const g = r.goal;
    openModal(`<h2>🎯 Profit goal</h2><form id="pgF"><label>Every month (Rs)</label><input name="monthly" inputmode="numeric" value="${g.monthly}">
      <label style="margin-top:.5rem">Whole year (Rs)</label><input name="yearly" inputmode="numeric" value="${g.yearly}"><div class="small muted">1 crore a year = 8.33 lakh a month; a higher monthly goal gives a buffer.</div>
      <label style="margin-top:.5rem">Goal year starts</label><input type="month" name="startMonth" value="${esc(g.startMonth)}"><div class="small muted">12 months from here (now ${esc(monthTxt(g.startMonth))} – ${esc(monthTxt(g.yearEnd))}).</div>
      <label style="margin-top:.5rem">Max hours a month (safe limit)</label>
      ${r.projects.filter((x) => x.billing === 'hour').map((x) => `<div class="row between" style="gap:.5rem;margin-bottom:.3rem"><span>${esc(x.name)}</span><input data-cap="${esc(x.id)}" inputmode="numeric" placeholder="no limit" value="${g.caps?.[x.id] ?? ''}" style="width:7rem"></div>`).join('')}
      <div class="grid" style="margin-top:.6rem"><button>Save</button><button type="button" class="secondary" id="pgX">Cancel</button></div></form>`, (m) => {
      m.querySelector('#pgX').onclick = closeModal;
      const F = m.querySelector('#pgF');
      F.onsubmit = (e) => { e.preventDefault(); withBtn(F.querySelector('button'), async () => {
        const caps = {}; F.querySelectorAll('[data-cap]').forEach((i) => { if (i.value.trim()) caps[i.dataset.cap] = i.value.trim(); });
        await api('/api/owner/profit-goal', { method: 'PUT', body: { ...formData(F), caps } }); closeModal(); valueBoard(box);
      }); };
    });
  });
}
function goalCardHTML(r) {
  const g = r.goal; if (!g) return '';
  const rs = (n) => `Rs ${Math.round(Math.abs(n)).toLocaleString('en-PK')}`;
  const pm = (n) => `${n < 0 ? '−' : ''}${rs(n)}`;
  const big = (n) => (Math.abs(n) >= 1e7 ? `${+(n / 1e7).toFixed(2)} crore` : `${+(n / 1e5).toFixed(2)} lakh`); // 10,00,000 -> 10 lakh, 1,00,00,000 -> 1 crore
  const lakh = big;
  const short = (n) => (Math.abs(n) >= 1e5 ? `${n < 0 ? '−' : ''}${+(Math.abs(n) / 1e5).toFixed(2)} L` : pm(n));
  const isCur = r.daysSoFar < r.daysInMonth && r.daysSoFar > 0;
  const pctM = g.monthly ? Math.max(0, Math.min(100, (g.profit / g.monthly) * 100)) : 0;
  const pctP = g.monthly ? Math.max(0, Math.min(100, (g.pace / g.monthly) * 100)) : 0;
  const pctY = g.yearly ? Math.max(0, Math.min(100, (g.yearSoFar / g.yearly) * 100)) : 0;
  return `<div class="goal-card">
    <div class="row between"><b>🎯 Profit goal ${esc(lakh(g.monthly))} / month</b><button class="ghost sm" data-goaledit>Edit</button></div>
    <div class="row between small" style="margin-top:.3rem"><span>Made so far <b>${pm(g.profit)}</b></span><span>${Math.round(pctM)}%</span></div>
    <div class="bar goal"><i style="width:${pctM}%"></i><span class="pace" style="left:${pctP}%" title="Where the current pace ends"></span></div>
    ${isCur ? `<div class="small">At this pace: <b class="${g.onTrack ? 'ok-t' : 'bad-t'}">${pm(g.pace)}</b> by month end ${g.onTrack ? '✅ on track' : `– short by <b>${pm(g.gap)}</b>`}.<br>Needed from now: <b>${pm(g.needPerDay)}/day</b> for ${g.daysLeft} day${g.daysLeft === 1 ? '' : 's'}.</div>` : ''}
    ${g.inWindow ? `<div class="row between small" style="margin-top:.5rem"><span>Goal year <b>${esc(monthTxt(g.startMonth))} – ${esc(monthTxt(g.yearEnd))}</b>: <b>${pm(g.yearSoFar)}</b> of ${esc(lakh(g.yearly))}</span><span>${Math.round(pctY)}%</span></div>
    <div class="bar goal y"><i style="width:${pctY}%"></i><span class="pace" style="left:${g.yearly ? Math.max(0, Math.min(100, (g.projection / g.yearly) * 100)) : 0}%"></span></div>
    ${g.projection != null ? `<div class="small">Full year at this pace: <b class="${g.projection >= g.yearly ? 'ok-t' : 'bad-t'}">${esc(big(g.projection))}</b>${g.projection >= g.yearly ? ' ✅' : ` – short by ${esc(big(g.yearly - g.projection))}`} · ${g.monthsLeft} month${g.monthsLeft === 1 ? '' : 's'} left after this one</div>` : ''}`
      : `<div class="small muted" style="margin-top:.5rem">This month is outside the goal year (${esc(monthTxt(g.startMonth))} – ${esc(monthTxt(g.yearEnd))}).</div>`}
    ${isCur && g.projects.length ? `<details class="small" style="margin-top:.5rem" open><summary><b>Push per project</b> (goal shared by what each earns)</summary>
      ${g.projects.map((x) => `<div class="push-row">
        <div class="row between"><b>${esc(x.name)}</b><span class="muted">${x.share}% of goal · ${short(x.target)}</span></div>
        <div class="row between"><span>Pace <b class="${x.pace >= x.target ? 'ok-t' : 'bad-t'}">${short(x.pace)}</b></span>
          <span>${x.needPerDay <= 0 ? (x.capped ? '🔒 at its limit' : '✅ on track') : x.unitsPerDay != null ? `Need <b>${num(x.unitsPerDay)} ${esc(x.unit === 'hours' ? 'h' : x.unit)}/day</b>${x.nowUnitsPerDay ? ` <span class="muted">(now ${num(x.nowUnitsPerDay)})</span>` : ''}` : `Need <b>${rs(x.needPerDay)}/day</b>`}</span></div>
        ${x.cap ? `<div class="small ${x.capped ? 'warn-t' : 'muted'}">Limit ${num(x.cap)} h/month · ${fmtHM(x.hoursSoFar || 0)} h done · ${num(x.capLeft)} h left${x.capped ? ' – the rest of its share moved to other projects' : ''}</div>` : ''}
        ${x.fromCapped ? `<div class="small muted">incl. ${rs(x.fromCapped)} moved here from capped projects</div>` : ''}</div>`).join('')}
      ${g.projects.some((x) => x.overflow) ? '<div class="small bad-t">⚠️ The goal can\'t be reached within the hour limits – raise a limit or lower the goal.</div>' : ''}
      <div class="muted" style="margin-top:.3rem">Profit here = project income − staff salaries (office expenses not included). "Push / day" = what the team must do each remaining day on that project to hit its share.</div></details>` : ''}
  </div>`;
}
/* ---------- messages from outside (job tracker userscript) – owner settings ---------- */
async function hookCard(box, act) {
  let h;
  try { h = await api('/api/owner/hook', act ? { method: 'POST', body: { action: act } } : {}); } catch (e) { box.innerHTML = `<div class="card"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  const script = `// ==UserScript==
// @name         Atlas Geo – send job update
// @match        https://kensgs.azurewebsites.net/*
// @grant        GM_xmlhttpRequest
// @connect      ${new URL(h.url).host}
// ==/UserScript==
function sendToAtlas(user, job, date, text) {
  GM_xmlhttpRequest({
    method: 'POST',
    url: '${h.url}',
    headers: { 'Content-Type': 'application/json', 'X-Atlas-Key': '${h.key}' },
    data: JSON.stringify({ user, job, date, text }),
    onload: (r) => console.log('Atlas:', r.status, r.responseText),
  });
}
// example: sendToAtlas('Raheel', 'Spring Run Apartments', '18-Nov-2026');`;
  box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🔗 Messages from outside</h2>
      <span class="pill ${h.enabled ? 'present' : 'absent'}">${h.enabled ? 'On' : 'Off'}</span></div>
    <p class="small muted">Lets your job tracker (Tampermonkey on <b>kensgs.azurewebsites.net</b>) post updates. The key can only post messages – it cannot read or change anything else.</p>
    <label>Where messages go</label>
    <div class="grid" style="margin-bottom:.5rem"><button class="${h.mode !== 'public' ? '' : 'secondary'} sm" data-hact="private">🔒 Only me (testing)</button><button class="${h.mode === 'public' ? '' : 'secondary'} sm" data-hact="public">📣 AGM Group (public)</button></div>
    <div class="small muted" style="margin-bottom:.5rem">${h.mode === 'public' ? 'Messages go to <b>AGM Group</b>; everyone on Markups is notified.' : 'Messages go to your private chat <b>“Job tracker (only you)”</b> – only you are notified. Approve the day\'s total from there to post it in the AGM Group.'}</div>
    <label>Address (POST)</label><div class="row" style="gap:.4rem;flex-wrap:nowrap"><input readonly value="${esc(h.url)}" style="font-size:.8rem"><button class="secondary sm" data-hcopy="url">Copy</button></div>
    <label style="margin-top:.5rem">Key (header X-Atlas-Key)</label><div class="row" style="gap:.4rem;flex-wrap:nowrap"><input readonly value="${esc(h.key)}" style="font-size:.8rem;font-family:monospace"><button class="secondary sm" data-hcopy="key">Copy</button></div>
    <label style="margin-top:.5rem">JSON it accepts</label><code class="small" style="display:block;background:var(--bg);padding:.5rem;border-radius:8px">{"user":"Raheel","job":"Spring Run Apartments","date":"18-Nov-2026","text":"optional"}</code>
    <div class="small muted" style="margin-top:.4rem">${h.count ? `${h.count} message${h.count > 1 ? 's' : ''} received${h.lastAt ? ` · last ${esc(chatTime(h.lastAt))}` : ''}` : 'No messages received yet.'}</div>
    <div class="grid" style="margin-top:.6rem">
      <button data-hact="${h.enabled ? 'off' : 'on'}" class="${h.enabled ? 'secondary' : ''}">${h.enabled ? 'Turn off' : '✅ Turn on'}</button>
      <button class="secondary" data-hcopy="script">📋 Copy userscript</button>
      <button class="secondary" data-htest ${h.enabled ? '' : 'disabled'}>Send test message</button>
      <button class="ghost" data-hact="regen">🔄 New key (old one stops)</button>
    </div></div>`;
  const vals = { url: h.url, key: h.key, script };
  box.querySelectorAll('[data-hcopy]').forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(vals[b.dataset.hcopy]); toast('Copied'); } catch { toast('Could not copy – select and copy it by hand', true); } });
  box.querySelectorAll('[data-hact]').forEach((b) => b.onclick = () => {
    if (b.dataset.hact === 'regen' && !confirm('Make a new key? The userscript will need the new key.')) return;
    withBtn(b, () => hookCard(box, b.dataset.hact));
  });
  box.querySelector('[data-htest]').onclick = (e) => withBtn(e.target, async () => {
    const r = await fetch('/api/hook/message', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Atlas-Key': h.key }, body: JSON.stringify({ user: S.me.name, job: 'Test job', date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '-'), text: 'Test from settings' }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Failed');
    toast(`Posted in ${j.group} · ${j.notified} notified`); hookCard(box);
  });
}
/* ---------- notification log (owner only): who got what, and "post to AGM Group" ---------- */
async function notifLogCard(box, username, name) {
  box.innerHTML = `<div class="card"><h2>🔔 Notifications ${username ? `sent to ${esc(name)}` : 'sent to everyone'}</h2><div class="small muted">Only you can see this.</div>${loaderHTML()}</div>`;
  let r;
  try { r = await api('/api/owner/notifications' + (username ? '?username=' + encodeURIComponent(username) : '')); } catch (e) { box.innerHTML = `<div class="card"><div class="notice bad">${esc(e.message)}</div></div>`; return; }
  const paint = () => {
    const pick = S.notifWho || '';
    const people = [...new Map(r.list.map((x) => [x.username, x.name])).entries()];
    const list = username ? r.list : r.list.filter((x) => !pick || x.username === pick);
    box.innerHTML = `<div class="card"><div class="row between"><h2 style="margin:0">🔔 Notifications${username ? ` sent to ${esc(name)}` : ''}</h2><span class="small muted">${list.length} shown</span></div>
      <div class="small muted" style="margin:.2rem 0 .5rem">Only you can see this. Tap <b>📣 Post to ${esc(r.agm || 'AGM Group')}</b> to share one with everyone.</div>
      ${username ? '' : `<select id="nlWho" style="margin-bottom:.5rem"><option value="">Everyone</option>${people.map(([u, n]) => `<option value="${esc(u)}" ${pick === u ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`}
      ${list.length ? `<ul class="nlog">${list.map((x) => `<li>
        <div class="row between"><b>${esc(x.title)}</b><span class="small muted">${esc(chatTime(x.at))}</span></div>
        ${x.body ? `<div class="small">${esc(x.body)}</div>` : ''}
        <div class="row between" style="margin-top:.3rem"><span class="small">${username ? '' : `👤 ${esc(x.name)} · `}${x.devices ? `<span class="ok-t">📱 reached ${x.devices} phone${x.devices > 1 ? 's' : ''}</span>` : '<span class="warn-t">⚠️ not delivered – notifications off on their phone</span>'}</span>
          ${x.postedAt ? `<span class="small ok-t">✅ posted ${esc(chatTime(x.postedAt))}</span>` : `<button class="sm secondary" data-share="${esc(x.id)}">📣 Post to ${esc(r.agm || 'AGM Group')}</button>`}</div></li>`).join('')}</ul>`
        : '<p class="muted">No notifications yet.</p>'}</div>`;
    box.querySelector('#nlWho')?.addEventListener('change', (e) => { S.notifWho = e.target.value; paint(); });
    box.querySelectorAll('[data-share]').forEach((b) => b.onclick = () => {
      const x = r.list.find((y) => y.id === b.dataset.share);
      const def = `📣 ${x.name}: ${x.title}${x.body ? '\n' + x.body : ''}`;
      openModal(`<h2>📣 Post to ${esc(r.agm || 'AGM Group')}</h2>
        <p class="small muted">Everyone in the group will see this message from you${r.agm ? '' : ' (the group will be created with everyone)'}. You can change the text first.</p>
        <textarea id="shTxt" rows="4" maxlength="2000">${esc(def)}</textarea>
        <div class="grid" style="margin-top:.6rem"><button id="shGo">✅ Approve &amp; post</button><button class="secondary" id="shX">Cancel</button></div>`, (m) => {
        m.querySelector('#shX').onclick = closeModal;
        m.querySelector('#shGo').onclick = (e) => withBtn(e.target, async () => {
          const res = await api(`/api/owner/notifications/${x.id}/share`, { method: 'POST', body: { text: m.querySelector('#shTxt').value } });
          x.postedAt = Date.now(); r.agm = res.group; closeModal(); toast(`Posted in ${res.group} 📣`); paint();
        });
      });
    });
  };
  paint();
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
  const diff = (Date.now() - ts) / 86400000;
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

/* =================================================================== */
/* OWNER REPORTS: profit by month + backup money                        */
/* =================================================================== */
const shortMonth = (m) => fmtDate(m + '-01', { month: 'short' }) + (m.endsWith('-01') ? " '" + m.slice(2, 4) : '');
const addMonths = (m, n) => { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const signedMoney = (n) => (n < 0 ? '−' : '') + money(Math.abs(n));

async function ownerReports(v) {
  const cur = S.today.slice(0, 7);
  S.rep = S.rep || { preset: 6, from: addMonths(cur, -5), to: cur };
  const R = S.rep;
  if (R.preset === 'year') { R.from = cur.slice(0, 4) + '-01'; R.to = cur; }
  else if (R.preset !== 'custom') { R.from = addMonths(cur, -(R.preset - 1)); R.to = cur; }
  const [h, rs] = await Promise.all([api(`/api/owner/profit-history?from=${R.from}&to=${R.to}`), api('/api/owner/reserve')]);
  const rows = h.months;
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  const tot = { income: sum('income'), costs: sum('costs'), profit: sum('profit') };
  let bk = { months: 3, cash: '', half: false, off: [], offExp: [], extra: '' };
  try { bk = { ...bk, ...JSON.parse(localStorage.getItem('ownerBackup') || '{}') }; } catch {}
  v.innerHTML = `
    <div class="card chart-card">
      <h2 style="margin:0">📈 Profit by month</h2>
      <div class="chips proj-pick" style="margin-top:.6rem">${[[3, 'Last 3 months'], [6, 'Last 6'], [12, 'Last 12'], ['year', 'This year'], ['custom', 'Custom']].map(([k, l]) => `<button type="button" class="chip-btn ${R.preset === k ? 'on' : ''}" data-preset="${k}">${l}</button>`).join('')}</div>
      ${R.preset === 'custom' ? `<div class="fields" style="margin-top:.5rem"><div><label>From</label><input type="month" id="rFrom" value="${R.from}" max="${cur}"></div><div><label>To</label><input type="month" id="rTo" value="${R.to}" max="${cur}"></div></div>` : ''}
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat info"><div class="v money">${money(tot.income)}</div><div class="l">Income (${rows.length} months)</div></div>
        <div class="stat"><div class="v money">${money(tot.costs)}</div><div class="l">Costs</div></div>
        <div class="stat ${tot.profit >= 0 ? 'ok' : 'bad'}"><div class="v money">${signedMoney(tot.profit)}</div><div class="l">Profit · group total</div></div>
        <div class="stat"><div class="v money">${signedMoney(rows.length ? tot.profit / rows.length : 0)}</div><div class="l">Average profit / month</div></div>
      </div>
      <div class="legend" style="margin-top:.8rem"><span><i style="background:${SERIES[0]}"></i>Income</span><span><i style="background:${SERIES[1]}"></i>Costs</span><span><i class="dotkey" style="background:${SERIES[2]}"></i>Profit</span></div>
      <div class="chart-wrap" data-ph></div>
      <details class="small" style="margin-top:.5rem"><summary>Show as table</summary><div class="table-wrap"><table>
        <thead><tr><th>Month</th><th>Income</th><th>Salaries</th><th>Expenses</th><th>Profit</th></tr></thead>
        <tbody>${rows.map((x) => `<tr><td>${esc(fmtMonth(x.month))}</td><td>${money(x.income)}</td><td>${money(x.salaries)}</td><td>${money(x.expenses)}</td><td><b>${signedMoney(x.profit)}</b>${x.profitTyped ? ' <span class="muted">(typed)</span>' : ''}</td></tr>`).join('')}
        <tr><td><b>Total</b></td><td><b>${money(tot.income)}</b></td><td><b>${money(sum('salaries'))}</b></td><td><b>${money(sum('expenses'))}</b></td><td><b>${signedMoney(tot.profit)}</b></td></tr></tbody></table></div></details>
      <p class="small muted" style="margin-bottom:0">Costs = salaries you typed + split salaries (e.g. Raheel) + office expenses of that month. Months where you typed the profit use that profit.</p>
    </div>
    <div class="card chart-card" id="bkCard">
      <h2 style="margin:0">🛟 Backup money — no project income</h2>
      <p class="small muted">How much cash you need to keep the office running if no project brings money in.</p>
      <div class="fields">
        <div><label>Months to cover</label><input type="number" id="bkMonths" min="1" max="12" value="${bk.months}"></div>
        <div><label>Cash you have now (Rs)</label><input type="number" id="bkCash" min="0" value="${bk.cash}" placeholder="0"></div>
      </div>
      <label class="inline-check" style="margin-top:.6rem;font-weight:600"><input type="checkbox" id="bkHalf" ${bk.half ? 'checked' : ''}> Pay staff <b>half salary</b> during this time</label>
      <h3 style="margin:.8rem 0 .2rem">Salaries</h3>
      <div class="pick-list">${rs.people.filter((p) => p.salary > 0).map((p) => `<label class="pick"><input type="checkbox" data-bkp="${esc(p.username)}" ${bk.off.includes(p.username) ? '' : 'checked'}><span><b>${esc(p.name)}</b>${p.role === 'admin' ? ' <span class="pill off">admin</span>' : ''}<br><span class="small muted" data-bkpnote="${esc(p.username)}"></span></span><b class="money" data-bkpamt="${esc(p.username)}"></b><span></span></label>`).join('') || '<p class="small muted">No salaries set on profiles.</p>'}</div>
      <h3 style="margin:.8rem 0 .2rem">Monthly office expenses</h3>
      <div class="pick-list">${rs.recurring.map((t) => `<label class="pick"><input type="checkbox" data-bke="${esc(t.id)}" ${bk.offExp.includes(t.id) ? '' : 'checked'}><span><b>${esc(t.name)}</b><br><span class="small muted">${esc(t.category)}</span></span><b class="money">${money(t.amount)}</b><span></span></label>`).join('') || '<p class="small muted">No monthly expenses yet (Expenses → tick “Repeats every month”).</p>'}</div>
      <div class="fields" style="margin-top:.5rem"><div class="full"><label>Other monthly costs (Rs)</label><input type="number" id="bkExtra" min="0" value="${bk.extra}" placeholder="0"></div></div>
      <div class="grid stats" style="margin-top:.7rem">
        <div class="stat"><div class="v money" id="bkBurn"></div><div class="l">Cost per month</div></div>
        <div class="stat warn"><div class="v money" id="bkNeed"></div><div class="l" id="bkNeedL"></div></div>
        <div class="stat" id="bkGapBox"><div class="v money" id="bkGap"></div><div class="l" id="bkGapL"></div></div>
        <div class="stat info"><div class="v" id="bkCover"></div><div class="l">Months your cash covers</div></div>
      </div>
      <div class="legend" style="margin-top:.8rem"><span><i style="background:${SERIES[0]}"></i>Salaries</span><span><i style="background:${SERIES[1]}"></i>Office expenses</span><span><i class="tline"></i>Cash you have</span></div>
      <div class="chart-wrap" data-bk></div>
      <p class="small muted" style="margin-bottom:0">Each column is the total needed by the end of that month. Uses each person's normal salary from their profile.</p>
    </div>`;
  v.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => { const k = b.dataset.preset; R.preset = k === 'year' || k === 'custom' ? k : Number(k); renderView(); });
  const rf = v.querySelector('#rFrom'), rt = v.querySelector('#rTo');
  if (rf) [rf, rt].forEach((i) => i.onchange = () => { if (rf.value && rt.value && rf.value <= rt.value) { R.from = rf.value; R.to = rt.value; renderView(); } });

  // ---- profit chart: grouped columns (income, costs) + profit line, one Rs axis, zero baseline
  (() => {
    const wrap = v.querySelector('[data-ph]');
    const W = Math.max(290, wrap.clientWidth || 320), H = 230, L = 50, Rr = 8, T = 10, B = 24;
    const vals = rows.flatMap((x) => [x.income, x.costs, x.profit]);
    const hi = niceMax(Math.max(1, ...vals)), lo = Math.min(0, ...vals) < 0 ? -niceMax(-Math.min(...vals)) : 0;
    const y = (n) => T + (H - T - B) * (hi - n) / (hi - lo);
    const band = (W - L - Rr) / Math.max(1, rows.length);
    const bw = Math.max(3, Math.min(20, (band - 8) / 2));
    let g = '';
    for (let i = 0; i <= 4; i++) { const n = lo + ((hi - lo) / 4) * i; g += `<line x1="${L}" x2="${W - Rr}" y1="${y(n)}" y2="${y(n)}" class="grid"/><text x="${L - 5}" y="${y(n) + 3.5}" class="axis" text-anchor="end">${Math.abs(n) >= 1000 ? (n < 0 ? '−' : '') + num(Math.abs(n) / 1000) + 'K' : num(n)}</text>`; }
    let bars = '', pts = [], hits = '';
    rows.forEach((x, i) => {
      const cx = L + band * i + band / 2;
      const col = (val, dx, color) => { const top = y(Math.max(0, val)), h2 = Math.abs(y(val) - y(0)); return h2 > 0 ? (val >= 0 ? `<path d="${topRounded(cx + dx, top, bw, h2)}" fill="${color}"/>` : `<rect x="${cx + dx}" y="${y(0)}" width="${bw}" height="${h2}" rx="2" fill="${color}"/>`) : ''; };
      bars += col(x.income, -bw - 1, SERIES[0]) + col(x.costs, 1, SERIES[1]);
      pts.push([cx, y(x.profit)]);
      g += `<text x="${cx}" y="${H - 6}" class="axis" text-anchor="middle">${esc(shortMonth(x.month))}</text>`;
      hits += `<rect x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" fill="transparent" data-mo="${x.month}"/>`;
    });
    const line = pts.length > 1 ? `<path d="M${pts.map((p2) => p2.join(',')).join('L')}" fill="none" stroke="${SERIES[2]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '';
    const dots = pts.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="4.5" fill="${SERIES[2]}" stroke="#fff" stroke-width="2"/>`).join('');
    wrap.innerHTML = svgEl(W, H, `${g}<line x1="${L}" x2="${W - Rr}" y1="${y(0)}" y2="${y(0)}" class="base"/>${bars}${line}${dots}<g class="hits">${hits}</g>`, 'Income, costs and profit by month') + '<div class="tip hidden"></div>';
    const tip = wrap.querySelector('.tip');
    wrap.querySelectorAll('[data-mo]').forEach((r) => {
      const show = (ev) => {
        const x = rows.find((z) => z.month === r.dataset.mo);
        tip.innerHTML = `<b>${esc(fmtMonth(x.month))}</b><div class="tt-row"><i style="background:${SERIES[0]}"></i><span>Income</span><b>${money(x.income)}</b></div><div class="tt-row"><i style="background:${SERIES[1]}"></i><span>Costs</span><b>${money(x.costs)}</b></div><div class="tt-row tt-total"><span>Profit${x.profitTyped ? ' (typed)' : ''}</span><b>${signedMoney(x.profit)}</b></div>`;
        tip.classList.remove('hidden');
        const bx = wrap.getBoundingClientRect(); const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - bx.left;
        tip.style.left = Math.min(Math.max(4, px - tip.offsetWidth / 2), bx.width - tip.offsetWidth - 4) + 'px';
        wrap.querySelectorAll('.hl').forEach((z) => z.classList.remove('hl')); r.classList.add('hl');
      };
      r.addEventListener('pointerenter', show); r.addEventListener('pointermove', show); r.addEventListener('click', show);
    });
    wrap.addEventListener('pointerleave', () => { tip.classList.add('hidden'); wrap.querySelectorAll('.hl').forEach((z) => z.classList.remove('hl')); });
  })();

  // ---- backup money: cumulative stacked columns + cash line
  const bkCalc = () => {
    const st = { months: Math.max(1, Math.min(12, Number(v.querySelector('#bkMonths').value) || 3)), cash: v.querySelector('#bkCash').value, half: v.querySelector('#bkHalf').checked,
      off: [...v.querySelectorAll('[data-bkp]:not(:checked)')].map((c2) => c2.dataset.bkp), offExp: [...v.querySelectorAll('[data-bke]:not(:checked)')].map((c2) => c2.dataset.bke), extra: v.querySelector('#bkExtra').value };
    try { localStorage.setItem('ownerBackup', JSON.stringify(st)); } catch {}
    let sal = 0;
    for (const p of rs.people.filter((x) => x.salary > 0)) {
      const amt = p.role === 'staff' && st.half ? Math.ceil(p.salary / 2) : p.salary;
      v.querySelector(`[data-bkpamt="${p.username}"]`).textContent = money(amt);
      v.querySelector(`[data-bkpnote="${p.username}"]`).textContent = p.role === 'staff' && st.half ? `half of ${money(p.salary)}` : 'full salary';
      if (!st.off.includes(p.username)) sal += amt;
    }
    const exp = rs.recurring.filter((t) => !st.offExp.includes(t.id)).reduce((a, t) => a + t.amount, 0) + (Number(st.extra) || 0);
    const burn = sal + exp, need = burn * st.months, cash = Number(st.cash) || 0;
    v.querySelector('#bkBurn').textContent = money(burn);
    v.querySelector('#bkNeed').textContent = money(need); v.querySelector('#bkNeedL').textContent = `Needed for ${st.months} month${st.months > 1 ? 's' : ''}`;
    v.querySelector('#bkGap').textContent = money(Math.abs(need - cash));
    v.querySelector('#bkGapL').textContent = need > cash ? 'Still need to save' : 'Extra beyond the backup';
    v.querySelector('#bkGapBox').className = 'stat ' + (need > cash ? 'bad' : 'ok');
    v.querySelector('#bkCover').textContent = burn ? (cash / burn).toFixed(1) : '—';
    // chart
    const wrap = v.querySelector('[data-bk]');
    const W = Math.max(290, wrap.clientWidth || 320), H = 210, L = 50, Rr = 8, T = 10, B = 24;
    const hi = niceMax(Math.max(1, need, cash));
    const y = (n) => T + (H - T - B) * (1 - n / hi);
    const band = (W - L - Rr) / st.months, bw = Math.min(40, band * 0.55);
    let g = '';
    for (let i = 0; i <= 4; i++) { const n = (hi / 4) * i; g += `<line x1="${L}" x2="${W - Rr}" y1="${y(n)}" y2="${y(n)}" class="grid"/><text x="${L - 5}" y="${y(n) + 3.5}" class="axis" text-anchor="end">${n >= 1000 ? num(n / 1000) + 'K' : num(n)}</text>`; }
    let bars = '';
    for (let i = 1; i <= st.months; i++) {
      const cx = L + band * (i - 0.5) - bw / 2;
      const s1 = sal * i, s2 = exp * i;
      const ySal = y(s1), hSal = y(0) - ySal;
      const yExp = y(s1 + s2), hExp = Math.max(0, ySal - yExp - 2);
      if (hSal > 0) bars += s2 > 0 ? `<rect x="${cx}" y="${ySal}" width="${bw}" height="${hSal}" fill="${SERIES[0]}"/>` : `<path d="${topRounded(cx, ySal, bw, hSal)}" fill="${SERIES[0]}"/>`;
      if (s2 > 0) bars += `<path d="${topRounded(cx, yExp, bw, hExp)}" fill="${SERIES[1]}"/>`;
      bars += `<text x="${cx + bw / 2}" y="${yExp - 5}" class="val" text-anchor="middle">${num(Math.round((s1 + s2) / 1000))}K</text>`;
      g += `<text x="${cx + bw / 2}" y="${H - 6}" class="axis" text-anchor="middle">Month ${i}</text>`;
    }
    const cashLine = cash ? `<line x1="${L}" x2="${W - Rr}" y1="${y(cash)}" y2="${y(cash)}" class="tline-svg"/><text x="${W - Rr}" y="${y(cash) - 4}" class="axis" text-anchor="end">cash ${num(Math.round(cash / 1000))}K</text>` : '';
    wrap.innerHTML = svgEl(W, H, `${g}<line x1="${L}" x2="${W - Rr}" y1="${y(0)}" y2="${y(0)}" class="base"/>${bars}${cashLine}`, 'Backup money needed by month');
  };
  v.querySelectorAll('#bkMonths, #bkCash, #bkExtra').forEach((i) => i.addEventListener('input', bkCalc));
  v.querySelectorAll('#bkHalf, [data-bkp], [data-bke]').forEach((i) => i.addEventListener('change', bkCalc));
  bkCalc();
}

async function adminSettings(v) {
  const [s, pi, mine] = await Promise.all([api('/api/admin/settings'), api('/api/admin/push/info', { method: 'POST' }), notifCard()]);
  const ranAgo = pi.lastCronRun ? Math.floor((Date.now() + S.clockOffset - pi.lastCronRun) / 60000) : null;
  v.innerHTML = `
    ${profileCard()}
    ${isOwner() ? '<div id="storeBox"></div><div id="hookBox"></div><div id="relayBox"></div>' : ''}
    ${isOwner() ? '' : mine}
    ${textSizeCard()}
    ${chatHeadCard()}
    <details class="card fold" ${ranAgo === null || ranAgo >= 15 ? '' : ''}><summary><h2 style="display:inline">📲 Phone notifications – setup</h2> <span class="small muted">${ranAgo !== null && ranAgo < 15 ? '✅ timer running' : '⚠ timer not set up'}</span></summary>
      <p class="small" style="margin-top:0">Everyone is asked to allow notifications when they open the portal. Devices turned on:</p>
      <ul class="list">${pi.people.map((p) => `<li class="row between" style="padding:.45rem 0"><span><b>${esc(p.name)}</b>${p.role !== 'user' ? ` <span class="pill off">${esc(p.role)}</span>` : ''}</span>
        <span class="row" style="gap:.4rem">${p.devices ? `<span class="pill present">${p.devices} device${p.devices > 1 ? 's' : ''}</span><button class="ghost sm" data-test="${esc(p.username)}">Test</button>` : '<span class="pill absent">not on</span>'}</span></li>`).join('')}</ul>
      <h3 style="margin-top:1rem">Timer (needed for shift reminders)</h3>
      <div class="notice ${ranAgo !== null && ranAgo < 15 ? 'ok' : 'warn'}">${ranAgo === null ? 'The timer has <b>never run</b> yet — set it up below.' : ranAgo < 15 ? `✅ Timer last ran ${ranAgo} min ago.` : `⚠ Timer last ran ${ranAgo} min ago — check it is still on.`}</div>
      <p class="small">Leave requests, approvals and count updates are sent instantly. Shift reminders need a free timer to open this link every 5 minutes:</p>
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
        <div><label>Time zone</label><input name="timezone" value="${esc(s.timezone)}"></div>
        <div><label>Counting starts from</label><input type="date" name="startDate" value="${esc(s.startDate)}"></div>
        <div><label>Paid leaves / month</label><input type="number" min="0" name="paidLeavesPerMonth" value="${s.paidLeavesPerMonth}" inputmode="numeric"></div>
        <div><label>Lates allowed before half day</label><input type="number" min="0" name="lateLimit" value="${s.lateLimit}" inputmode="numeric"></div>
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
  if (isOwner()) { storageCard(v.querySelector('#storeBox')); hookCard(v.querySelector('#hookBox')); relayCard(v.querySelector('#relayBox')); }
  v.querySelector('#copyCron').onclick = async () => { try { await navigator.clipboard.writeText(pi.cronUrl); toast('Link copied'); } catch { v.querySelector('#cronUrl').select(); } };
  v.querySelectorAll('[data-test]').forEach((b) => b.onclick = () => withBtn(b, async () => { const r = await api('/api/admin/push/test', { method: 'POST', body: { username: b.dataset.test } }); toast(r.sent ? `Test sent to ${r.sent} device(s)` : 'Could not reach that device'); }));
  const f = v.querySelector('#setForm');
  f.onsubmit = (e) => { e.preventDefault(); withBtn(f.querySelector('button'), async () => {
    const d = formData(f);
    const body = { companyName: d.companyName, timezone: d.timezone, startDate: d.startDate, paidLeavesPerMonth: Number(d.paidLeavesPerMonth), lateLimit: Number(d.lateLimit), graceMinutes: Number(d.graceMinutes), alertAfterMinutes: Number(d.alertAfterMinutes || 30), workReminderMinutes: Number(d.workReminderMinutes ?? 60), adminPreShiftMinutes: Number(d.adminPreShiftMinutes ?? 10), hourlyReminder: d.hourlyReminder === '1', weeklyOff: [...f.querySelectorAll('[name=wo]:checked')].map((c) => Number(c.value)) };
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
