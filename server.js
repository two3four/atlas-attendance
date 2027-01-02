'use strict';
/*
 * Atlas Geo Mapping – company portal (projects, daily work, attendance, costs)
 * Zero-dependency Node.js server (Node 18+). Data is stored in data/db.json.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_DAYS = 30;
const SALARY_UNLOCK_MIN = 10; // minutes salaries stay visible after the admin re-enters their password

/* ------------------------------------------------------------------ */
/* Password hashing                                                     */
/* ------------------------------------------------------------------ */
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}
function checkPassword(password, user) {
  const { hash } = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

/* ------------------------------------------------------------------ */
/* Time zone helpers (all business logic runs in the company time zone) */
/* ------------------------------------------------------------------ */
const pad = (n) => String(n).padStart(2, '0');

const tzFormats = new Map(); // building a formatter is slow: make one per time zone and reuse it
function localParts(ts, tz) {
  let fmt = tzFormats.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    tzFormats.set(tz, fmt);
  }
  const p = {};
  for (const { type, value } of fmt.formatToParts(new Date(ts))) p[type] = value;
  const hour = p.hour === '24' ? '00' : p.hour;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${hour}:${p.minute}`,
    minutes: Number(hour) * 60 + Number(p.minute),
  };
}
function tzOffsetMs(ts, tz) {
  const p = localParts(ts, tz);
  const [y, m, d] = p.date.split('-').map(Number);
  const asUtc = Date.UTC(y, m - 1, d, Math.floor(p.minutes / 60), p.minutes % 60);
  return asUtc - Math.floor(ts / 60000) * 60000;
}
/** Local "YYYY-MM-DD" + "HH:MM" in tz -> UTC epoch ms */
function zonedToUtc(dateStr, timeStr, tz) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ts = guess - tzOffsetMs(guess, tz);
  ts = guess - tzOffsetMs(ts, tz);
  return ts;
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
function weekday(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}
/** Calendar days in a month (bills, recurring expenses). */
function calDays(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
/* Work months: from January 2027 every month starts on a fresh Monday – the first Monday of the month – and runs to the
 * Sunday before the next month's first Monday (e.g. Jan 2027 = Mon 4 Jan – Sun 31 Jan; Dec 2026 = 1 Dec – Sun 3 Jan).
 * Attendance, salary, work, income and targets all use these months. Bills keep calendar dates. */
const MON_FROM = '2027-01';
function monthStart(month) {
  const first = `${month}-01`;
  if (month < MON_FROM) return first;
  const wd = weekday(first);
  return addDays(first, (8 - wd) % 7); // 0 if already Monday
}
function monthEnd(month) { const [y, m] = month.split('-').map(Number); const nx = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; return addDays(monthStart(nx), -1); }
const monthDatesMemo = new Map();
function monthDates(month) {
  let a = monthDatesMemo.get(month); if (a) return a;
  a = []; for (let d = monthStart(month), e = monthEnd(month); d <= e; d = addDays(d, 1)) a.push(d);
  monthDatesMemo.set(month, a); return a;
}
const daysInMonth = (month) => monthDates(month).length;
const mDay = (month, i) => monthDates(month)[i - 1];
/** Which work month a date belongs to. */
function monthOf(date) { const m = date.slice(0, 7); if (date >= monthStart(m)) return m; const [y, mm] = m.split('-').map(Number); return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`; }
/** Day number of a date inside its work month (1 = first day). */
const dayNum = (month, date) => { const a = monthDates(month); return date < a[0] ? 0 : date > a[a.length - 1] ? a.length : a.indexOf(date) + 1; };
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const isMonth = (m) => typeof m === 'string' && /^\d{4}-\d{2}$/.test(m);

/* ------------------------------------------------------------------ */
/* Database                                                             */
/* ------------------------------------------------------------------ */
// On a normal server the state lives in memory (`globalState`). On serverless
// hosts (Vercel) each request loads its own copy from Postgres, kept in
// AsyncLocalStorage so concurrent requests never mix data.
const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();
let globalState = null;
const cur = () => als.getStore()?.state ?? globalState;
const setState = (v) => { const st = als.getStore(); if (st) st.state = v; else globalState = v; };
const db = new Proxy({}, {
  get: (_, k) => cur()[k],
  set: (_, k, v) => { cur()[k] = v; return true; },
});
const ADMIN_PERMS = {
  salaries: 'See and change salaries',
  staff: 'Add, edit and delete staff',
  projects: 'Add and edit projects & targets',
  leaves: 'Approve / reject leave',
  work: 'Enter daily work & verify reports',
  attendance: 'Edit / reset attendance days',
  settings: 'Change settings',
  export: 'Download CSV report',
  expenses: 'See & add office expenses and dues',
};
const ADMIN_PERM_DEFAULTS = { ...Object.fromEntries(Object.keys(ADMIN_PERMS).map((k) => [k, true])), expenses: false };
const isManager = (u) => u && (u.role === 'admin' || u.role === 'owner');

/** Upgrades older saved data to the current shape (safe to run on every load). */
function migrate(state) {
  if (!Array.isArray(state.projects)) state.projects = [];
  if (!state.work || typeof state.work !== 'object') state.work = {};
  if (!state.shared || typeof state.shared !== 'object') state.shared = {}; // "projectId|date" -> [{ count, people: [{ username, share }] }]
  // shared work used to be typed inside each person's count; now it is added on top -> take it out of old typed counts once
  if (!state.sharedOnTop) {
    for (const [k, list] of Object.entries(state.shared)) {
      const [pid, date] = k.split('|');
      const full = {};
      for (const e of list || []) for (const x of e.people || []) full[x.username] = (full[x.username] || 0) + (Number(e.count) || 0);
      for (const [un, f] of Object.entries(full)) {
        const wk = `${un}|${pid}|${date}`;
        if (state.work && state.work[wk] != null) state.work[wk] = Math.max(0, Math.round((state.work[wk] - f) * 100) / 100);
      }
    }
    state.sharedOnTop = true;
  }
  if (!state.projects.length && !state.projectsInit) {
    state.projects.push({ id: 'markups', name: 'Markups', unit: 'markups', teamDailyTarget: 300, active: true, includeAdmin: true });
    for (const u of state.users) if (u.role === 'user' && !Array.isArray(u.projects)) u.projects = [{ projectId: 'markups', dailyTarget: null, monthlyTarget: null }];
  }
  state.projectsInit = true;
  if (state.settings.alertAfterMinutes === undefined) state.settings.alertAfterMinutes = 30;
  if (state.settings.workReminderMinutes === undefined) state.settings.workReminderMinutes = 60;
  if (state.settings.adminPreShiftMinutes === undefined) state.settings.adminPreShiftMinutes = 10;
  if (!state.workUpdated || typeof state.workUpdated !== 'object') state.workUpdated = {};
  if (!Array.isArray(state.pushSubs)) state.pushSubs = [];          // phone/browser subscriptions
  if (!Array.isArray(state.reports)) state.reports = [];            // work reported by staff, waiting for admin
  if (!Array.isArray(state.expenses)) state.expenses = [];          // office expenses
  if (!Array.isArray(state.chatGroups)) state.chatGroups = [];      // group chats (messages are stored separately)
  if (!state.chatRead || typeof state.chatRead !== 'object') state.chatRead = {}; // "username|groupId" -> last read time
  for (const e of state.expenses) { if (!e.status) e.status = 'paid'; if (!e.addedBy) e.addedBy = 'sidd'; if (!e.name) e.name = e.note || e.category || 'Expense'; }
  if (!Array.isArray(state.recurring)) state.recurring = [];            // monthly repeating expenses
  if (!state.recurringPaid || typeof state.recurringPaid !== 'object') state.recurringPaid = {}; // "rid|YYYY-MM" -> paid time
  // what the owner allows the admin to do
  state.settings.adminPerms = { ...ADMIN_PERM_DEFAULTS, ...(state.settings.adminPerms || {}) };
  // One-time: projects & profit become owner-only by default; admin may add office expenses
  if (!state.ownerRework1) { state.settings.adminPerms.projects = false; state.settings.adminPerms.expenses = true; state.ownerRework1 = true; }
  for (const p of state.projects) {
    if (p.incomePerUnit === undefined) p.incomePerUnit = 0; if (p.monthlyIncome === undefined) p.monthlyIncome = 0;
    if (!p.billing) p.billing = 'unit'; if (p.incomePerHour === undefined) p.incomePerHour = 0;
  }
  if (!state.hours || typeof state.hours !== 'object') state.hours = {}; // "username|projectId|date" -> hours worked
  // One-time additions requested by the owner (Dec 2026)
  if (!state.addedRosorEtc) {
    for (const [id, name] of [['rosor', 'Rosor'], ['samih', 'Samih'], ['baba-gutter', 'Baba Gutter']])
      if (!state.projects.some((p) => p.id === id || p.name.toLowerCase() === name.toLowerCase()))
        state.projects.push({ id, name, unit: 'tasks', targetMode: 'day', ratePerHour: 0, teamDailyTarget: 0, teamMonthlyTarget: null, includeAdmin: true, active: true, billing: 'unit', incomePerUnit: 0, incomePerHour: 0, monthlyIncome: 0 });
    for (const [un, name] of [['zubair', 'Zubair'], ['raheel', 'Raheel']])
      if (!state.users.some((u) => u.username === un))
        state.users.push({ username: un, name, role: 'user', ...hashPassword(`${un}@0092`), schedule: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: d >= 1 && d <= 5, start: '09:00', end: '18:00' })), salary: 0, active: true, projects: [] });
    state.addedRosorEtc = true;
  }
  // One-time figures given by the owner (Dec 2026): salaries, monthly expenses, previous overdue
  if (!state.dataDec2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    const sal = { hamza: 7333, zubair: 31000, usman: 12000, gull: 18000, raheel: 130000 };
    for (const [un, v] of Object.entries(sal)) { const u = state.users.find((x) => x.username === un); if (u) u.salary = v; }
    const tz = state.settings.timezone || 'Asia/Karachi';
    const cur = localParts(Date.now(), tz).date.slice(0, 7);
    const [cy, cm] = cur.split('-').map(Number);
    const prev = cm === 1 ? `${cy - 1}-12` : `${cy}-${pad(cm - 1)}`;
    const prevEnd = `${prev}-${pad(new Date(Date.UTC(Number(prev.slice(0, 4)), Number(prev.slice(5)), 0)).getUTCDate())}`;
    const rid = () => crypto.randomBytes(5).toString('hex');
    for (const [name, category, amount] of [['Office rent', 'Rent', 6000], ['Milk', 'Food & tea', 2700], ['Internet', 'Internet', 7000]])
      if (!state.recurring.some((t) => t.name.toLowerCase() === name.toLowerCase()))
        state.recurring.push({ id: rid(), name, category, amount, note: '', startMonth: cur, day: 1, endMonth: null, addedBy: 'sidd', at: Date.now() });
    if (!state.expenses.some((e) => e.name === 'Previous overdue'))
      state.expenses.push({ id: crypto.randomBytes(6).toString('hex'), name: 'Previous overdue', category: 'Overdue', amount: 82510, date: prevEnd, note: 'Dues carried over from before the portal', status: 'unpaid', addedBy: 'sidd', at: Date.now() });
    state.dataDec2026 = true;
  }
  if (!state.salaryMonth || typeof state.salaryMonth !== 'object') state.salaryMonth = {}; // "username|YYYY-MM" -> salary for that month only
  if (!state.monthFigures || typeof state.monthFigures !== 'object') state.monthFigures = {}; // owner's whole-month figures (old months)
  if (!state.salaryPays || typeof state.salaryPays !== 'object') state.salaryPays = {}; // "username|YYYY-MM" -> [payment parts]
  // the admin login is used by Raheel: show it as "Raheel" instead of "Administrator"
  if (!state.adminNameRaheel && process.env.SKIP_COMPANY_DATA !== '1') {
    const a = state.users.find((u) => u.username === 'admin');
    if (a && (a.name === 'Administrator' || a.name === 'Admin')) a.name = 'Raheel';
    state.adminNameRaheel = true;
  }
  if (!state.raheelSplit2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    // Raheel's salary this month: 40k from a third party + 90k from the owner, both still due
    const mo = localParts(Date.now(), state.settings.timezone || 'Asia/Karachi').date.slice(0, 7);
    if (state.users.some((u) => u.username === 'raheel') && !(state.salaryPays[`raheel|${mo}`] || []).length) {
      const id = () => crypto.randomBytes(6).toString('hex');
      state.salaryPays[`raheel|${mo}`] = [
        { id: id(), amount: 40000, payer: 'Third party', note: 'Deposited by third party', status: 'due', paidAt: null, at: Date.now() },
        { id: id(), amount: 90000, payer: 'Owner', note: '', status: 'due', paidAt: null, at: Date.now() },
      ];
    }
    state.raheelSplit2026 = true;
  }
  if (!state.raheel130k && process.env.SKIP_COMPANY_DATA !== '1') {
    // correction from the owner: Raheel's salary is 130,000 (40k third party + 90k owner)
    const r = state.users.find((u) => u.username === 'raheel');
    if (r && r.salary === 140000) r.salary = 130000;
    state.raheel130k = true;
  }
  if (!state.exemptZubairRaheel) {
    for (const un of ['zubair', 'raheel']) { const u = state.users.find((x) => x.username === un); if (u) u.noAttendance = true; }
    state.exemptZubairRaheel = true;
  }
  // Owner account (created once; the owner can change the password later)
  if (!state.ownerCreated) {
    if (!state.users.some((u) => u.username === 'sidd')) state.users.push({ username: 'sidd', name: 'Sidd', role: 'owner', ...hashPassword('00920092'), salary: 0, active: true });
    state.ownerCreated = true;
  }
  if (!state.pushLog || typeof state.pushLog !== 'object') state.pushLog = {}; // sent notifications (no repeats) // "projectId|date" -> last save time
  if (state.settings.hourlyReminder === undefined) state.settings.hourlyReminder = true;
  if (!state.alerts || typeof state.alerts !== 'object') state.alerts = {};
  // One-time shift setup requested by the admin (Dec 2026). Runs once; later edits in the portal are kept.
  if (!state.quickShifts202612 && process.env.SKIP_COMPANY_DATA !== '1') {
    const find = (n) => state.users.find((u) => u.username === n);
    for (const n of ['usman', 'gull']) {
      const u = find(n);
      if (!u) continue;
      const cur = Array.isArray(u.schedule) && u.schedule.length === 7 ? u.schedule : defaultSchedule('09:00', '18:00', state.settings.weeklyOff || [0, 6]);
      u.schedule = cur.map((d) => ({ on: d.on, start: '22:00', end: '02:00' })); // keep their working days
    }
    const h = find('hamza');
    if (h) {
      h.schedule = [
        { on: true, start: '17:00', end: '00:00' }, // Sun (7 h)
        { on: true, start: '19:00', end: '21:00' }, // Mon
        { on: true, start: '19:00', end: '21:00' }, // Tue
        { on: true, start: '19:00', end: '21:00' }, // Wed
        { on: true, start: '19:00', end: '21:00' }, // Thu
        { on: true, start: '19:00', end: '21:00' }, // Fri
        { on: true, start: '17:00', end: '05:00' }, // Sat -> Sun 5 AM
      ];
    }
    state.quickShifts202612 = true;
  }
  for (const p of state.projects) {
    if (p.includeAdmin === undefined) p.includeAdmin = true;
    if (!p.targetMode) { p.targetMode = 'day'; p.ratePerHour = p.ratePerHour || 0; }
  }
  // One-time change requested by the company: Markups team target 350 -> 300
  // Markups: team MONTHLY target 350 (was blank, so it came from the daily target: 5/day x 23 days x 3 = 345)
  if (!state.badgesZeroStart) {
    for (const [un, list] of Object.entries(state.awardedBadges || {})) if (Array.isArray(list)) state.awardedBadges[un] = list.filter((x) => x.by !== 'start');
    state.badgesZeroStart = true;
  }
  // Zubair's / Raheel's projects and Hamza's weekend dispatch are paid and measured per HOUR
  if (!state.hourProjects2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    for (const p of state.projects) if (['rosor', 'samih', 'baba-gutter'].includes(p.id) || /dispatch/i.test(p.name || '')) { p.billing = 'hour'; if (p.unit === 'tasks') p.unit = 'hours'; }
    state.hourProjects2026 = true;
  }
  // Dispatch: client pays a fixed Rs 40,000 a month; each hour is worth Rs 416 on the value board (not added to income twice)
  if (!state.dispatchRates2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    for (const p of state.projects) if (/dispatch/i.test(p.name || '')) { p.billing = 'hour'; p.monthlyIncome = 40000; p.incomePerHour = 0; p.valuePerHour = 416; }
    state.dispatchRates2026 = true;
  }
  // hourly income: Rosor & Samih Rs 2,430/hour, Baba Gutter Rs 1,458/hour
  // (replaces a wrong 416 set briefly before; a rate the owner typed himself is kept)
  if (!state.hourRates2026b && process.env.SKIP_COMPANY_DATA !== '1') {
    for (const [id, rate] of [['rosor', 2430], ['samih', 2430], ['baba-gutter', 1458]]) {
      const p = state.projects.find((x) => x.id === id);
      if (p) { p.billing = 'hour'; if (!p.incomePerHour || p.incomePerHour === 416) p.incomePerHour = rate; }
    }
    state.hourRates2026 = true; state.hourRates2026b = true;
  }
  // Hamza's salary is Rs 11,000 a month from December 2026 (November keeps the old 7,333)
  if (!state.hamza11k && process.env.SKIP_COMPANY_DATA !== '1') {
    const h = state.users.find((u) => u.username === 'hamza');
    if (h) {
      if (!state.salaryMonth) state.salaryMonth = {};
      if (state.salaryMonth['hamza|2026-11'] == null && h.salary && h.salary !== 11000) state.salaryMonth['hamza|2026-11'] = h.salary;
      h.salary = 11000;
      delete state.salaryMonth['hamza|2026-12'];
    }
    state.hamza11k = true;
  }
  // job tracker: private (only the owner) until he approves going public
  if (!state.hookPrivate2026) { if (state.hook) state.hook.mode = 'private'; state.hookPrivate2026 = true; }
  // owner: messages go straight to the AGM Group again (the private chat stays for history)
  if (!state.hookPublic2026) { if (state.hook) state.hook.mode = 'public'; state.hookPublic2026 = true; }
  // Internet bill is Rs 6,700 a month (was 7,000)
  if (!state.internet6700 && process.env.SKIP_COMPANY_DATA !== '1') {
    for (const t of state.recurring || []) if (/internet/i.test(t.name || '') && t.amount === 7000) t.amount = 6700;
    state.internet6700 = true;
  }
  // Dispatch: every Sat & Sun 12 h, split 6 h Hamza + 6 h Raheel (≈96 h a month, Rs 40,000 fixed → Rs 416 an hour)
  if (!state.dispatchSplit2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    let d = state.projects.find((x) => /dispatch/i.test(x.name || ''));
    if (!d) { d = { id: 'dispatch', name: 'Truck Dispatch', unit: 'hours', targetMode: 'day', ratePerHour: 0, teamDailyTarget: 0, teamMonthlyTarget: null, includeAdmin: false, active: true, billing: 'hour', incomePerUnit: 0, incomePerHour: 0, monthlyIncome: 40000, valuePerHour: 416 }; state.projects.push(d); }
    d.billing = 'hour'; d.monthlyIncome = 40000; d.valuePerHour = 416; d.incomePerHour = 0;
    state.autoHours = [{ projectId: d.id, days: [6, 0], hoursPerDay: 12, monthlyHours: 96, split: { hamza: 0.5, raheel: 0.5 } }];
    const weekend = [true, false, false, false, false, false, true]; // Sun … Sat
    for (const un of ['hamza', 'raheel']) {
      const u = state.users.find((x) => x.username === un); if (!u) continue;
      if (!Array.isArray(u.projects)) u.projects = [];
      if (!u.projects.some((a) => a.projectId === d.id)) u.projects.push({ projectId: d.id, dailyTarget: null, monthlyTarget: null, days: weekend });
    }
    state.dispatchSplit2026 = true;
  }
  // Hamza: Sat 12 h (5 pm – 5 am), Sun exactly 7 h (5 pm – midnight), Mon–Fri 2 h (7 – 9 pm)
  if (!state.hamzaSun7h && process.env.SKIP_COMPANY_DATA !== '1') {
    const h = state.users.find((u) => u.username === 'hamza');
    if (h && Array.isArray(h.schedule) && h.schedule[0]?.start === '17:00' && h.schedule[0]?.end === '23:59') h.schedule[0] = { ...h.schedule[0], end: '00:00' };
    state.hamzaSun7h = true;
  }
  // Ali Akbar: Dispatch only, Mon–Fri 5 PM – 5 AM (12 h, 30 min dinner break), starts Mon 14 Dec 2026.
  // December (internship) Rs 25,000; from January Rs 30,000. Reminder at 4:50 PM with his rules; no punch-out reminders.
  if (!state.aliAkbar2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    if (!state.users.some((u) => u.username === 'aliakbar')) {
      const disp = state.projects.find((x) => /dispatch/i.test(x.name || ''));
      const weekdays = [false, true, true, true, true, true, false];
      state.users.push({ username: 'aliakbar', name: 'Ali Akbar', role: 'user', salt: '388481bb4e45894e945c53b16228a873', hash: 'e0e0e850f054470cca084968eac5c3d7124d3c5cce63e202c95312d156e43a124ecc51300e16e7dfadcd460714100a4c88ba42fdafa5ddce7a83eeacab22749c',
        schedule: weekdays.map((on) => ({ on, start: '17:00', end: '05:00' })), salary: 30000, active: true, startDate: '2026-12-14',
        breakMinutes: 30, preShiftMinutes: 10, noOutReminder: true,
        rulesNote: "Be at your desk by 4:50 PM. Shift 5:00 PM \u2013 5:00 AM (Mon\u2013Fri), with a 30 min dinner break. Punch in when you start and punch out when you finish.",
        projects: disp ? [{ projectId: disp.id, dailyTarget: null, monthlyTarget: null, days: weekdays }] : [] });
      state.salaryMonth = state.salaryMonth || {};
      state.salaryMonth['aliakbar|2026-12'] = 25000;
    }
    state.aliAkbar2026 = true;
  }
  // Ali Akbar: Rs 25,000 from his first day; after 30 days Rs 30,000 – only once the owner or admin approves it
  if (!state.aliRaise2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    const al = state.users.find((u) => u.username === 'aliakbar');
    if (al) {
      al.salary = 25000;
      if (state.salaryMonth) delete state.salaryMonth['aliakbar|2026-12'];
      const sd = al.startDate || '2026-12-14';
      const due = new Date(Date.parse(sd + 'T12:00:00Z') + 30 * 864e5).toISOString().slice(0, 10);
      al.pendingRaise = { salary: 30000, from: due, reason: '30 days completed' };
    }
    state.aliRaise2026 = true;
  }
  // Hamza's last weekend (Sat 5 & Sun 6 Dec 2026) counted as full shifts, as the owner asked
  if (!state.hamzaWeekend0506 && process.env.SKIP_COMPANY_DATA !== '1' && state.users.some((u) => u.username === 'hamza')) {
    const tz = state.settings?.timezone || 'Asia/Karachi';
    state.attendance = state.attendance || {};
    for (const [d, st, d2, en, h] of [['2026-12-05', '17:00', '2026-12-06', '05:00', 12], ['2026-12-06', '17:00', '2026-12-07', '00:00', 7]]) {
      const k = `hamza|${d}`, cur = state.attendance[k] || {};
      state.attendance[k] = { ...cur, in: zonedToUtc(d, st, tz), out: zonedToUtc(d2, en, tz), override: 'present', note: `Full weekend shift counted (${h} h) – by owner` };
    }
    state.hamzaWeekend0506 = true;
  }
  // Raheel every month: Rs 40,000 from the dispatch client (it comes on the 15th of the next month) + Rs 90,000 from the owner
  if (!state.raheelPlan && process.env.SKIP_COMPANY_DATA !== '1') {
    state.salaryPlans = state.salaryPlans || {};
    state.salaryPlans.raheel = { from: '2026-12', parts: [
      { amount: 40000, payer: 'Dispatch (third party)', note: 'Dispatch income', dueDayNextMonth: 12 },
      { amount: 90000, payer: 'Owner', note: '' }] };
    for (const [k, l] of Object.entries(state.salaryPays || {})) {
      const [un, mo] = k.split('|'); if (un !== 'raheel') continue;
      for (const x of l) if (x.amount === 40000 && /third party/i.test(x.payer) && !x.dueDate) { x.payer = 'Dispatch (third party)'; x.note = 'Dispatch income'; x.dueDate = `${nextMonthOf(mo)}-12`; }
    }
    state.raheelPlan = true;
  }
  // the dispatch 40k for Raheel comes on the 15th of the next month (not the 12th)
  if (!state.raheel15 && process.env.SKIP_COMPANY_DATA !== '1') {
    for (const x of state.salaryPlans?.raheel?.parts || []) if (x.dueDayNextMonth === 12) x.dueDayNextMonth = 15;
    for (const [k, l] of Object.entries(state.salaryPays || {})) if (k.startsWith('raheel|')) for (const x of l) if (x.dueDate?.endsWith('-12') && x.status !== 'paid') x.dueDate = x.dueDate.slice(0, 8) + '15';
    state.raheel15 = true;
  }
  // salaries paid at the start of December were entered under December on 1 Dec – they are NOVEMBER's salaries, already paid
  if (!state.novSalMoved && process.env.SKIP_COMPANY_DATA !== '1') {
    const cut = Date.UTC(2026, 11, 5);
    for (const k of Object.keys(state.salaryPays || {})) {
      if (!k.endsWith('|2026-12')) continue;
      const nk = k.replace('|2026-12', '|2026-11');
      if ((state.salaryPays[nk] || []).length) continue;
      const l = state.salaryPays[k], early = l.filter((x) => x.at && x.at < cut);
      if (!early.length) continue;
      state.salaryPays[nk] = early.map((x) => ({ ...x, status: 'paid', paidAt: x.paidAt || x.at, ...(x.dueDate ? { dueDate: '2026-12-15' } : {}) }));
      const rest = l.filter((x) => !early.includes(x));
      if (rest.length) state.salaryPays[k] = rest; else delete state.salaryPays[k];
    }
    state.novSalMoved = true;
  }
  // owner: salaries count in the month they are PAID. Put the 1 Dec payments back under December (paid);
  // Raheel's entries in a month are for the month before: dispatch 40k on the 15th of that month.
  if (!state.cashSalaries && process.env.SKIP_COMPANY_DATA !== '1') {
    const lo = Date.UTC(2026, 10, 30), hi = Date.UTC(2026, 11, 5);
    for (const k of Object.keys(state.salaryPays || {})) {
      if (!k.endsWith('|2026-11')) continue;
      const l = state.salaryPays[k], back = l.filter((x) => x.at >= lo && x.at < hi);
      if (!back.length) continue;
      const dk = k.replace('|2026-11', '|2026-12'), planIds = new Set([0, 1, 2, 3].map((j) => crypto.createHash('md5').update(`plan|${dk}|${j}`).digest('hex').slice(0, 12)));
      state.salaryPays[dk] = [...(state.salaryPays[dk] || []).filter((x) => !planIds.has(x.id)), ...back];
      const rest = l.filter((x) => !back.includes(x));
      if (rest.length) state.salaryPays[k] = rest; else delete state.salaryPays[k];
    }
    for (const x of state.salaryPlans?.raheel?.parts || []) if (x.dueDayNextMonth) { x.dueDay = x.dueDayNextMonth === 12 ? 15 : x.dueDayNextMonth; delete x.dueDayNextMonth; }
    if (state.salaryPlans?.raheel) state.salaryPlans.raheel.from = '2027-01';
    state.cashSalaries = true;
  }
  fillSalaryPlans(state);
  // Salaries paid at the start of January 2027 (December's work). Zubair: December stays Rs 31,000 (the extra 4,000 was a bonus), his salary is Rs 35,000 from January 2027.
  // Raheel: the owner's Rs 90,000 part is paid; the dispatch Rs 40,000 part stays as it is.
  if (!state.salaryJan2027 && process.env.SKIP_COMPANY_DATA !== '1') {
    state.salaryMonth = state.salaryMonth || {}; state.salaryPays = state.salaryPays || {};
    const z = state.users.find((u) => u.username === 'zubair');
    if (z && z.salary !== 35000) {
      const old = z.salary || 0, start = '2025-01';
      for (let mo = start, i = 0; mo <= '2026-12' && i < 60; mo = nextMonthOf(mo), i++) if (state.salaryMonth[`zubair|${mo}`] == null) state.salaryMonth[`zubair|${mo}`] = old; // earlier months keep the old salary
      z.salary = 35000;
    }
    if (z && !(state.salaryPays['zubair|2027-01'] || []).length) state.salaryPays['zubair|2027-01'] = [{ id: crypto.createHash('md5').update('paid|zubair|2027-01').digest('hex').slice(0, 12), amount: 35000, payer: 'Owner', note: 'December 2026 salary – paid (31,000 + 4,000 bonus)', status: 'paid', paidAt: Date.now(), at: Date.now() }];
    const plan = state.salaryPlans?.raheel, rk = 'raheel|2027-01';
    if (plan && state.users.some((u) => u.username === 'raheel')) {
      if (!(state.salaryPays[rk] || []).length) state.salaryPays[rk] = plan.parts.map((x, j) => ({ id: crypto.createHash('md5').update(`plan|${rk}|${j}`).digest('hex').slice(0, 12), amount: x.amount, payer: x.payer, note: x.note || '', status: 'due', paidAt: null, at: 0, ...(x.dueDay ? { dueDate: `2027-01-${pad(x.dueDay)}` } : {}) }));
      const own = state.salaryPays[rk].find((x) => x.payer === 'Owner' && x.amount === 90000);
      if (own && own.status !== 'paid') { own.status = 'paid'; own.paidAt = Date.now(); own.note = 'December 2026 salary – paid'; }
    }
    state.salaryJan2027 = true;
  }
  // money the owner owes people who paid office costs from their own pocket (rent, food / tea, extras) – owner only
  if (!Array.isArray(state.iowe)) state.iowe = [];
  if (!state.iowe2027 && process.env.SKIP_COMPANY_DATA !== '1') {
    if (state.users.some((u) => u.username === 'raheel') && !state.iowe.some((x) => x.username === 'raheel'))
      state.iowe.push({ id: crypto.createHash('md5').update('iowe|raheel').digest('hex').slice(0, 12), name: 'Raheel', username: 'raheel', at: Date.now(),
        plan: { amount: 10000, from: '2027-01', day: 1 },
        spent: [{ id: crypto.createHash('md5').update('iowe-open|raheel').digest('hex').slice(0, 10), amount: 56160, when: '2027-01-02', note: 'Office costs from the previous months (rent, food / tea, extras) – balance' }], paid: [] });
    state.iowe2027 = true;
  }
  // from January 2027 only Internet is an office expense; rent, milk / tea and the rest are paid by Raheel and go in "I owe"
  if (!state.officeOnlyInternet && process.env.SKIP_COMPANY_DATA !== '1') {
    const stop = (t) => !/internet/i.test(t.name || '') && /office rent|rent|milk|tea/i.test(t.name || '');
    state.recurring = (state.recurring || []).filter((t) => !(stop(t) && t.startMonth > '2026-12')); // started in January or later – gone
    for (const t of state.recurring) if (stop(t) && (!t.endMonth || t.endMonth > '2026-12')) t.endMonth = '2026-12'; // December stays, nothing from January
    state.officeOnlyInternet = true;
  }
  if (!state.aliJan2027Through) { const x = (state.salaryPays?.['aliakbar|2027-01'] || []).find((y) => y.status === 'paid' && y.full); if (x && !x.through) x.through = '2027-01-01'; state.aliJan2027Through = true; } // paid on 1 Jan – his hours on 2–3 Jan go to January's pay
  if (!state.aliJan2027Full) { const x = (state.salaryPays?.['aliakbar|2027-01'] || []).find((y) => y.status === 'paid' && y.amount === 13600); if (x) { x.full = true; x.note = 'December 2026 salary – paid in full'; } state.aliJan2027Full = true; }
  // Ali Akbar is paid by the hour: monthly salary ÷ 240 hours × his counted punch-in hours
  // Ali Akbar's weekday dispatch is its own contract: the client pays Rs 1,00,000 a month (weekend dispatch stays 40k)
  if (!state.aliDispatch1L && process.env.SKIP_COMPANY_DATA !== '1') {
    const al = state.users.find((u) => u.username === 'aliakbar');
    if (al) {
      let d = state.projects.find((x) => x.id === 'dispatch-ali');
      if (!d) { d = { id: 'dispatch-ali', name: 'Dispatch – weekdays (Ali)', unit: 'hours', targetMode: 'day', ratePerHour: 0, teamDailyTarget: 0, teamMonthlyTarget: null, includeAdmin: false, active: true, billing: 'hour', incomePerUnit: 0, incomePerHour: 0, monthlyIncome: 100000, valuePerHour: Math.round(100000 / 240 * 100) / 100 }; state.projects.push(d); }
      const old = state.projects.find((x) => x.id !== d.id && /dispatch/i.test(x.name || '') && (al.projects || []).some((a) => a.projectId === x.id));
      if (old) {
        al.projects = al.projects.map((a) => (a.projectId === old.id ? { ...a, projectId: d.id } : a));
        for (const bag of [state.hours, state.work]) if (bag) for (const k of Object.keys(bag)) if (k.startsWith(`aliakbar|${old.id}|`)) { bag[k.replace(`aliakbar|${old.id}|`, `aliakbar|${d.id}|`)] = bag[k]; delete bag[k]; }
      } else if (!(al.projects || []).some((a) => a.projectId === d.id)) (al.projects = al.projects || []).push({ projectId: d.id, dailyTarget: null, monthlyTarget: null, days: [false, true, true, true, true, true, false] });
    }
    state.aliDispatch1L = true;
  }
  // the client's Rs 1 lakh for Ali's weekday dispatch starts on 1 January 2027
  if (!state.aliIncomeJan && process.env.SKIP_COMPANY_DATA !== '1') { const d = state.projects.find((x) => x.id === 'dispatch-ali'); if (d) d.incomeFrom = '2027-01'; state.aliIncomeJan = true; }
  // Rosor: 27 Dec 2026 – 2 Jan 2027 prepaid, 35 hours fixed
  if (!state.rosorPrepaid1 && process.env.SKIP_COMPANY_DATA !== '1') {
    const r = state.projects.find((x) => x.id === 'rosor');
    if (r) { r.prepaid = r.prepaid || []; if (!r.prepaid.some((x) => x.from === '2026-12-27')) r.prepaid.push({ from: '2026-12-27', to: '2027-01-02', hours: 35, note: 'Prepaid' }); }
    state.rosorPrepaid1 = true;
  }
  // owner's 2027 goal: Rs 1.3 crore profit (≈ 10.83 lakh a month). Project targets from December 2026's pace;
  // Markups must cover every salary + office expenses + 10% room, then bring the rest of the goal.
  if (!state.goal2027 && process.env.SKIP_COMPANY_DATA !== '1') {
    const g = (state.profitGoal = state.profitGoal || {});
    g.prevMonthly = g.monthly ?? 1000000;
    g.monthly = 1083333; g.yearly = 13000000; g.startMonth = '2027-01'; g.roomPct = 10;
    const disp = state.projects.find((x) => /dispatch/i.test(x.name || '') && x.id !== 'dispatch-ali');
    g.targets = { rosor: { qty: 140 }, samih: { qty: 50 }, 'baba-gutter': { qty: 55 }, markups: { auto: true }, 'dispatch-ali': { fixed: true }, ...(disp ? { [disp.id]: { fixed: true } } : {}) };
    state.goal2027 = true;
  }
  // project history from the owner's sheet (Jun – Nov 2026): targets = the Jul – Nov average (June was a part month)
  if (!state.goalHistory2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    const g = (state.profitGoal = state.profitGoal || {});
    g.history = { months: ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
      markups: [234, 749, 250, 380, 300, 300], rosor: [140, 235.5, 183, 184, 160, 138], samih: [93, 162.3, 187, 251, 155, 106], 'baba-gutter': [90, 98.5, 60, 77, 69, 33.5] };
    const avg = (a) => Math.round(a.slice(1).reduce((x, y) => x + y, 0) / (a.length - 1));
    g.targets = { ...(g.targets || {}), rosor: { qty: avg(g.history.rosor) }, samih: { qty: avg(g.history.samih) }, 'baba-gutter': { qty: avg(g.history['baba-gutter']) }, markups: { auto: true } };
    state.goalHistory2026 = true;
  }
  // Rosor: 150 h a month is the normal (and most) work; Samih depends on the client's work – never pushed
  if (!state.rosor150 && process.env.SKIP_COMPANY_DATA !== '1') {
    const g = (state.profitGoal = state.profitGoal || {});
    g.targets = { ...(g.targets || {}), rosor: { qty: 150 } };
    g.capacity = { ...(g.capacity || {}), rosor: 150 };
    g.caps = { ...(g.caps || {}), rosor: 150 };
    g.clientDriven = { ...(g.clientDriven || {}), samih: true };
    state.rosor150 = true;
  }
  // Raheel: Rs 40,000 of his salary is the weekend dispatch money – it counts on the Dispatch project, the rest on his other projects
  if (!state.raheelAlloc && process.env.SKIP_COMPANY_DATA !== '1') {
    const d = (state.projects || []).find((x) => /dispatch/i.test(x.name || '') && x.id !== 'dispatch-ali');
    if (d) { state.salaryAlloc = { ...(state.salaryAlloc || {}), raheel: { [d.id]: 40000 } }; }
    state.raheelAlloc = true;
  }
  // Raheel trains Ali and manages his dispatch: Rs 15,000 a month of Ali's dispatch value counts as Raheel's (salaries unchanged)
  if (!state.raheelMgmt && process.env.SKIP_COMPANY_DATA !== '1') {
    state.mgmtCredits = [...(state.mgmtCredits || []), { username: 'raheel', from: 'aliakbar', projectId: 'dispatch-ali', amount: 15000, label: 'Management & training (Ali dispatch)', fromMonth: '2027-01' }];
    state.raheelMgmt = true;
  }
  // Markups: best day so far is 37 – the most in a day
  if (!state.mk37 && process.env.SKIP_COMPANY_DATA !== '1') { const g = (state.profitGoal = state.profitGoal || {}); g.daily = { ...(g.daily || {}), markups: 37 }; state.mk37 = true; }
  if (!state.aliHourly && process.env.SKIP_COMPANY_DATA !== '1') { const a = state.users.find((u) => u.username === 'aliakbar'); if (a) a.hourly = { hoursPerMonth: 240 }; state.aliHourly = true; }
  // Ali Akbar: works any day, any time (weekends too, usually 5 PM – 5 AM); paid for every hour, no late/absent rules, no cap
  if (!state.aliAnyTime && process.env.SKIP_COMPANY_DATA !== '1') {
    const a = state.users.find((u) => u.username === 'aliakbar');
    if (a) {
      a.anyTime = true; a.minuteCut = false;
      a.hourly = { ...(a.hourly || { hoursPerMonth: 240 }), noCap: true };
      a.schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '17:00', end: '05:00' }));
      for (const x of a.projects || []) x.days = null; // every day
    }
    state.aliAnyTime = true;
  }
  // English trainer: starter dispatch dialogues (the team edits / adds their own)
  if (!state.trainer) {
    const D = (party, title, situation, ...ls) => ({ id: crypto.randomBytes(6).toString('hex'), party, title, situation, by: 'Starter', at: Date.now(), lines: ls.map((t, i) => ({ who: i % 2 ? 'me' : 'them', text: t })) });
    state.trainer = { users: ['aliakbar', 'raheel'], scores: {}, dialogues: [
      D('driver', 'Driver running late', 'Driver calls: he will be late for the pickup.',
        "Hey, this is Mike. I'm stuck in traffic, I'm gonna be about forty minutes late for the pickup.",
        "Thanks for letting me know, Mike. What's your ETA to the shipper now?",
        'Probably around 3:30.',
        "Okay, 3:30. I'll update the shipper and call you back if they say anything. Drive safe."),
      D('driver', 'Driver loaded, asks for next load', 'Driver is loaded and wants the next load.',
        "I'm loaded and rolling. Do you have anything for me out of Dallas tomorrow?",
        'Great job. Send me the BOL picture please. I am checking loads out of Dallas for tomorrow morning and will text you the options in 30 minutes.',
        'Sounds good, sending the BOL now.',
        'Got it, thank you. Talk to you soon.'),
      D('driver', 'Detention at the receiver', 'Driver has been waiting at the receiver for hours.',
        "I've been sitting at the receiver for three hours, they still haven't unloaded me.",
        "Sorry about that. What time did you check in? I'll call the broker and start the detention request.",
        'I checked in at 8 AM.',
        "Okay, check-in 8 AM. Please send me a picture of the check-in paper. I'll ask for detention pay after two hours free time."),
      D('client', 'Broker asks for an update', 'Broker / client calls for a status update on a load.',
        'Hi, this is Sarah from ABC Logistics, calling for an update on load 4521.',
        'Hi Sarah. The driver is on the way to the receiver, about 120 miles out. ETA is around 4 PM.',
        'Okay, can you send me the tracking link?',
        "Sure, I'll send the tracking link to your email right now."),
      D('client', 'Rate negotiation', 'Booking a load and talking about the rate.',
        'The load pays 1,800 dollars, Chicago to Atlanta, picks up tomorrow at 9.',
        "The miles are about 720. Can you do 2,100? The driver is empty nearby and can be there on time.",
        'Best I can do is 1,950.',
        "Okay, 1,950 works. Please send me the rate confirmation and I'll send the driver details."),
      D('insurance', 'Certificate of insurance request', 'Insurance agent / broker needs a COI.',
        'Hi, we need a certificate of insurance for a new broker. Can you send me the details?',
        "Sure. The broker is ABC Logistics. I'll email you their name, address and MC number. Can you add them as certificate holder?",
        'Yes, we can. Do you need it today?',
        'Yes please, today if possible. Please send it to me and to the broker by email. Thank you.'),
      D('insurance', 'Reporting an accident', 'Calling insurance to report a small accident.',
        'Thank you for calling. How can I help you?',
        "Hi, I'm calling to report a small accident. Our truck hit a pole at a customer's yard. Nobody is hurt.",
        'Okay, I need the policy number, date, time and location.',
        "The policy number is on the way by email. It happened today around 10 AM in Dallas, Texas. I'll send pictures and the driver's statement."),
    ] };
  }
  // tow company: replace the trucking starter dialogues (not edited) with towing ones + dispatcher rules
  if (state.trainer && !state.trainerTow) {
    const D = (party, title, situation, ...ls) => ({ id: crypto.randomBytes(6).toString('hex'), party, title, situation, by: 'Starter', at: Date.now(), lines: ls.map((t, i) => ({ who: i % 2 ? 'me' : 'them', text: t })) });
    state.trainer.dialogues = (state.trainer.dialogues || []).filter((d) => !(d.by === 'Starter' && !d.editedBy));
    state.trainer.dialogues.push(
      D('driver', 'Driver is online', 'Driver starts work and wants a job.',
        "Hey, I'm online now. You can assign me a call.",
        "Great, thanks. I'm sending you the next job in the app right now. Please accept it and tell me your ETA."),
      D('driver', 'Driver asks for a job', 'Driver is free and asks if there is any call / load.',
        'Do you have any calls for me? I just dropped the last car.',
        "Yes, I have one. It's a tow from the highway exit 25 to the dealer. I'm sending the details now.",
        'Okay, how far is it?',
        "About 12 miles from you. The customer is waiting, so please go now and update me when you're on site."),
      D('driver', 'No job right now', 'Driver asks for work but there is nothing yet.',
        'Anything available? I am free.',
        "Not right now. Please stay online and close to the city. I'll send you the next call as soon as it comes in."),
      D('driver', 'Driver on site, customer not there', 'Driver reached the car but the customer is missing.',
        "I'm on site. The car is here but the customer is not answering.",
        "Okay, please take pictures of the car from all sides and wait ten minutes. I'll call the customer and the insurance now."),
      D('driver', 'Driver cannot find the vehicle', 'Wrong or unclear location.',
        "I'm at the address but I can't find the vehicle.",
        "Let me check. I'll call the customer for the exact location and send you a pin. Please wait there a few minutes."),
      D('insurance', 'Why is the ticket delayed?', 'Motor club / insurance asks why the customer is waiting so long.',
        'Hi, why is this ticket delayed? The customer has been waiting for two hours.',
        "Sorry for the delay. The driver is on the way now, his ETA is about 20 minutes. I'll update the ETA in the system right away."),
      D('insurance', 'Time almost up – where is the driver?', 'Insurance calls near the ETA time.',
        'Where is the driver? Is he going there? The ETA is almost over.',
        "Yes, he's going there. He's about ten minutes away from the customer.",
        'Okay, please update the ticket.',
        "Sure, I'm updating it now. I'll let you know when he's on site."),
      D('insurance', 'Driver already on site', 'Insurance asks for status while the driver is working.',
        "Can you give me a status update on this job?",
        "The driver is on site now and loading the vehicle. He will drop it at the shop in about 30 minutes."),
      D('client', 'Customer waiting for hours', 'Stranded customer is angry about the wait.',
        "Why is the driver not coming? I'm on the highway and I've been waiting for two hours!",
        "I'm really sorry for the long wait. The driver is coming, he's not far, about 15 minutes away. I'll keep you updated.",
        'Is he really coming?',
        "Yes, he's on the way to you right now. Please stay in a safe place, he'll be there soon."),
      D('client', "Customer asks for the driver's number", 'Rule: we never share the driver number.',
        "Can you share the driver's number? I want to call him.",
        "Sorry, we can't share the driver's number, but I can give him any message, and he'll call you when he's close."),
      D('client', 'Customer in a hurry – leave the keys', 'Customer cannot wait at the car.',
        "I can't wait anymore, I have to leave.",
        "No problem. You can leave the keys in the car, on the dashboard or on the wheel, and keep one door unlocked. The driver will tow the car and we'll send you pictures.",
        'Is that safe?',
        "Yes, the driver will take pictures when he picks up the car and we'll update you when it's dropped."),
      D('client', 'Customer asks where the car will go', 'Customer wants the drop-off details.',
        'Where are you taking my car?',
        "The car is going to the shop on your ticket. I can send you the address by text. Is this number good for messages?"),
    );
    state.trainer.rules = state.trainer.rules || [
      { id: crypto.randomBytes(6).toString('hex'), when: "driver number, driver's number, his number, phone number, call the driver, contact the driver, talk to the driver", rule: "Never share the driver's phone number.", say: "Sorry, we can't share the driver's number, but I can give him any message, and he'll call you when he's close." },
      { id: crypto.randomBytes(6).toString('hex'), when: 'waiting, hours, delayed, delay, late, still not, not coming, where is the driver', rule: 'Stay calm, say sorry, and give an ETA. Always say the driver is coming and not far.', say: "I'm really sorry for the wait. The driver is coming, he's not far – about 15 minutes away." },
      { id: crypto.randomBytes(6).toString('hex'), when: "hurry, have to go, have to leave, can't wait, cannot wait, leave now", rule: 'If the customer is in a hurry, offer: leave the keys in the car (dashboard / wheel) and one door unlocked.', say: 'You can leave the keys on the dashboard or on the wheel and keep one door unlocked. The driver will tow the car and send pictures.' },
    ];
    state.trainerTow = true;
  }
  // Colonial Towing: greeting first on customer / insurance calls; job ID → always ask make and model
  if (state.trainer && !state.trainerGreet) {
    const T = state.trainer, G = 'Hi, this is Colonial Towing, how can I help you?';
    T.greeting = T.greeting || G;
    for (const d of T.dialogues || []) if (d.party !== 'driver' && d.by === 'Starter' && !d.editedBy && d.lines[0]?.who !== 'me') d.lines.unshift({ who: 'me', text: G });
    T.rules = T.rules || [];
    T.rules.push({ id: crypto.randomBytes(6).toString('hex'), when: 'job id, job number, job #, ticket number, ticket id, ticket #, po number, reference number, case number, dispatch number, claim number', rule: 'Always ask for the make and model of the vehicle, so you can find the ticket on the dashboard.', say: 'Sure. Can you please tell me the make and model of the vehicle?' });
    T.dialogues.push({ id: crypto.randomBytes(6).toString('hex'), party: 'insurance', title: 'Insurance gives a job ID', situation: 'Insurance calls about a job with a job / ticket number – ask the make and model.', by: 'Starter', at: Date.now(), lines: [
      { who: 'me', text: G },
      { who: 'them', text: "Hi, I'm calling about job ID 4 5 8 2 1. Can you give me an update?" },
      { who: 'me', text: 'Sure. Can you please tell me the make and model of the vehicle?' },
      { who: 'them', text: "It's a black Honda Accord." },
      { who: 'me', text: "Thank you. I see it. The driver is on the way, about 20 minutes out. I'll update the ETA now." },
    ] });
    state.trainerGreet = true;
  }
  // always put customers / insurance on hold first: "Please hold on, let me check" (and check with the driver)
  if (state.trainer && !state.trainerHold) {
    const T = state.trainer, id = () => crypto.randomBytes(6).toString('hex');
    T.hold = T.hold || 'Please hold on, let me check.';
    const jd = (T.dialogues || []).find((d) => d.by === 'Starter' && !d.editedBy && d.title === 'Insurance gives a job ID');
    if (jd) { const i = jd.lines.findIndex((l) => /black Honda Accord/.test(l.text)); if (i > -1) jd.lines.splice(i + 1, 1, { who: 'me', text: 'Thank you. Please hold on, let me check.' }, { who: 'them', text: 'Sure.' }, { who: 'me', text: "Thank you for holding. I found it. The driver is on the way, about 20 minutes out. I'll update the ETA now." }); }
    T.rules = T.rules || [];
    T.rules.push(
      { id: id(), when: 'honda, toyota, ford, chevy, chevrolet, nissan, hyundai, kia, jeep, dodge, ram, gmc, bmw, mercedes, audi, lexus, tesla, subaru, mazda, volkswagen, vw, acura, infiniti, buick, cadillac, chrysler, volvo, mitsubishi, make and model, model is, sedan, suv, pickup, minivan', rule: 'They gave the vehicle – put them on hold while you check the dashboard.', say: 'Thank you. Please hold on, let me check.' },
      { id: id(), when: 'update, status, eta, where is the driver, is he coming, how long, any news', rule: 'Never answer right away – say "Please hold on, let me check" (or check with the driver) first.', say: 'Please hold on, let me check with the driver.' },
    );
    T.dialogues.push({ id: id(), party: 'client', title: 'Is the problem the driver or the customer?', situation: 'Hold the call, check with the driver, then come back.', by: 'Starter', at: Date.now(), lines: [
      { who: 'me', text: T.greeting || 'Hi, this is Colonial Towing, how can I help you?' },
      { who: 'them', text: "The driver called me and said he can't find my car. What's going on?" },
      { who: 'me', text: 'Sorry about that. Please hold on, let me check with the driver.' },
      { who: 'them', text: 'Okay.' },
      { who: 'me', text: 'Thank you for holding. The driver is at the gas station on Main Street. Can you please tell me the exact location of your car, or the nearest exit?' },
    ] });
    state.trainerHold = true;
  }
  // customers give the drop-off themselves – remove the "where will my car go" starter dialogue
  if (state.trainer && !state.trainerNoDrop) {
    state.trainer.dialogues = (state.trainer.dialogues || []).filter((d) => !(d.by === 'Starter' && d.title === 'Customer asks where the car will go'));
    state.trainerNoDrop = true;
  }
  // driver online / free / asks for a ticket → "no ticket right now, I'll send it right away"
  if (state.trainer && !state.trainerOnline) {
    const T = state.trainer, A = "Yeah, there is no ticket available right now, but if there is any ticket, I will send it to you right away.";
    const fix = (title, them) => { const d = (T.dialogues || []).find((x) => x.by === 'Starter' && !x.editedBy && x.title === title); if (d) d.lines = [{ who: 'them', text: them }, { who: 'me', text: A }]; };
    fix('Driver is online', "Hey, I'm online now.");
    fix('No job right now', "I'm free. Please send me a job ticket.");
    const j = (T.dialogues || []).find((x) => x.by === 'Starter' && !x.editedBy && x.title === 'Driver asks for a job');
    if (j) j.title = 'Driver asks for a job (when there IS a ticket)';
    T.dialogues.push({ id: crypto.randomBytes(6).toString('hex'), party: 'driver', title: 'Driver is free', situation: 'Driver says he is free and asks for work.', by: 'Starter', at: Date.now(), lines: [{ who: 'them', text: "I'm free now, do you have any ticket for me?" }, { who: 'me', text: A }] });
    T.rules = T.rules || [];
    T.rules.push({ id: crypto.randomBytes(6).toString('hex'), when: "online, i'm free, i am free, send me a job, send me a ticket, job ticket, any ticket, any job, any calls, assign me", rule: 'Driver wants work – if nothing is open, tell him you will send the next ticket right away.', say: A });
    state.trainerOnline = true;
  }
  // car not at the pickup: driver calls → dispatcher checks with the client, then calls the client
  if (state.trainer && !state.trainerNoCar) {
    const T = state.trainer, id = () => crypto.randomBytes(6).toString('hex');
    const old = (T.dialogues || []).find((x) => x.by === 'Starter' && !x.editedBy && x.title === 'Driver cannot find the vehicle');
    const lines = [
      { who: 'them', text: "I'm at the pickup location, but the car is not there. Can you please check with the client?" },
      { who: 'me', text: 'Yeah, no problem. Please hold on, let me check with the client.' },
      { who: 'them', text: "Okay, I'll wait here." },
      { who: 'me', text: "Thanks. I'm calling the client now to confirm the location. I'll call you back in a couple of minutes." },
    ];
    if (old) { old.title = 'Car not at the pickup location'; old.situation = 'Driver is at the pickup but the car is not there.'; old.lines = lines; }
    else T.dialogues.push({ id: id(), party: 'driver', title: 'Car not at the pickup location', situation: 'Driver is at the pickup but the car is not there.', by: 'Starter', at: Date.now(), lines });
    T.dialogues.push({ id: id(), party: 'client', title: 'Calling the client – car not at pickup', situation: 'You call the client because the driver cannot find the car.', by: 'Starter', at: Date.now(), lines: [
      { who: 'me', text: "Hi, this is Colonial Towing. Our driver is at the pickup location, but he can't find your car. Can you please confirm the exact location?" },
      { who: 'them', text: "Oh, it's in the back parking lot, behind the building." },
      { who: 'me', text: 'Thank you. Can you please confirm the make, model and color of the car?' },
      { who: 'them', text: "It's a gray Nissan Altima." },
      { who: 'me', text: "Perfect, thank you. I'll tell the driver right now. He's already there, so it won't be long." },
    ] });
    state.trainerNoCar = true;
  }
  // every customer call: first ask the make and model, then "please hold on, let me check", then answer
  if (state.trainer && !state.trainerClientMM) {
    const cars = ["It's a silver Toyota Corolla.", "It's a black Honda Civic.", "It's a white Ford F-150.", "It's a blue Chevy Malibu.", "It's a red Hyundai Elantra.", "It's a gray Jeep Cherokee."];
    let n = 0;
    for (const d of state.trainer.dialogues || []) {
      if (d.party !== 'client' || d.lines.some((l) => /make and model|make, model/i.test(l.text))) continue;
      const i = d.lines.findIndex((l) => l.who === 'them'); if (i < 0) continue;
      d.lines.splice(i + 1, 0,
        { who: 'me', text: 'Okay. Can you please tell me the make and model of the vehicle?' },
        { who: 'them', text: cars[n++ % cars.length] },
        { who: 'me', text: 'Thank you. Please hold on, let me check.' },
        { who: 'them', text: 'Okay.' });
      const nx = d.lines[i + 5];
      if (nx && nx.who === 'me' && /hold on/i.test(nx.text) && d.lines[i + 6]?.who === 'them') { d.lines[i + 3].text = 'Thank you. ' + nx.text.replace(/^sorry about that\.\s*/i, ''); d.lines.splice(i + 5, 2); } // that line already holds: don't hold twice
      else if (nx && nx.who === 'me' && !/^thank you for holding/i.test(nx.text)) nx.text = 'Thank you for holding. ' + nx.text;
    }
    state.trainerClientMM = true;
  }
  // clean-up: remove raw saved calls ("please repeat", spam from before the listening fix); restore the "car not at pickup" dialogue
  if (state.trainer && !state.trainerClean) {
    const T = state.trainer, RAW = /can you please repeat that|could you say that a little slower/i;
    T.dialogues = (T.dialogues || []).filter((d) => !(d.fromCall && (d.lines.length > 60 || d.lines.some((l) => RAW.test(l.text)))));
    for (const d of T.dialogues) while (d.lines.length > 1 && RAW.test(d.lines[d.lines.length - 1].text)) d.lines.pop(); // never end on "repeat that"
    const lines = [
      { who: 'them', text: "I'm at the pickup location, but the car is not there. Can you please check with the client?" },
      { who: 'me', text: 'Yeah, no problem. Please hold on, let me check with the client.' },
      { who: 'them', text: "Okay, I'll wait here." },
      { who: 'me', text: "Thanks. I'm calling the client now to confirm the location. I'll call you back in a couple of minutes." },
    ];
    const old = T.dialogues.find((x) => x.title === 'Driver cannot find the vehicle' && x.lines.length === 2 && /can't find the vehicle/i.test(x.lines[0].text));
    if (old) { old.title = 'Car not at the pickup location'; old.situation = 'Driver is at the pickup but the car is not there.'; old.lines = lines; }
    else if (!T.dialogues.some((x) => x.title === 'Car not at the pickup location')) T.dialogues.push({ id: crypto.randomBytes(6).toString('hex'), party: 'driver', title: 'Car not at the pickup location', situation: 'Driver is at the pickup but the car is not there.', by: 'Starter', at: Date.now(), lines });
    state.trainerClean = true;
  }
  // customers ask if the driver brings a flatbed
  if (state.trainer && !state.trainerFlatbed) {
    state.trainer.dialogues.push({ id: crypto.randomBytes(6).toString('hex'), party: 'client', title: 'Is the driver coming with a flatbed?', situation: 'Customer asks what kind of truck is coming.', by: 'Starter', at: Date.now(), lines: [
      { who: 'me', text: state.trainer.greeting || 'Hi, this is Colonial Towing, how can I help you?' },
      { who: 'them', text: 'Is the driver coming with a flatbed?' },
      { who: 'me', text: "Yes, the driver is coming with a flatbed, so your car will be loaded safely." },
    ] });
    state.trainerFlatbed = true;
  }
  // coming back from hold: "Are you there, sir? Thank you for holding."
  if (state.trainer && !state.trainerBack) {
    for (const d of state.trainer.dialogues || []) for (const l of d.lines) if (l.who === 'me' && /^thank you for holding/i.test(l.text)) l.text = 'Are you there, sir? ' + l.text;
    state.trainerBack = true;
  }
  // the main ETA is 40 to 50 minutes – use it in every arrival answer
  if (state.trainer && !state.trainerEta) {
    const T = state.trainer; T.eta = T.eta || '40 to 50 minutes';
    const fix = (t) => String(t)
      .replace(/he's not far,? (–|-)? ?about (\d+|ten|fifteen|twenty) minutes away/gi, 'he will be there in 40 to 50 minutes')
      .replace(/his ETA is about (\d+|ten|fifteen|twenty) minutes/gi, 'his ETA is 40 to 50 minutes')
      .replace(/(he's |he is )?about (\d+|ten|fifteen|twenty) minutes (away|out)( from the customer)?/gi, (m0, a) => `${a || ''}about 40 to 50 minutes away`);
    for (const d of T.dialogues || []) for (const l of d.lines) if (l.who === 'me') l.text = fix(l.text);
    for (const r0 of T.rules || []) if (r0.say) r0.say = fix(r0.say);
    T.rules.push({ id: crypto.randomBytes(6).toString('hex'), when: "eta, how long, how much longer, how much time, when will he, when will the driver, when is he coming, when is the driver coming, how far, arrival, is he coming, where is the driver", rule: 'They want the ETA – check with the driver, then give the main ETA: 40 to 50 minutes.', say: 'Please hold on, let me check with the driver.' });
    state.trainerEta = true;
  }
  // coach: take the dispatcher's own sentences from raw (not yet fixed) saved calls
  if (state.trainer && !state.trainerSaid) {
    const T = state.trainer; T.said = T.said || {};
    for (const d of T.dialogues || []) {
      if (!d.fromCall || (d.editedBy && d.editedBy !== d.by)) continue;
      const u = (state.users || []).find((x) => x.name === d.by || x.username === d.by); if (!u) continue;
      const list = T.said[u.username] = T.said[u.username] || [];
      for (const l of d.lines) if (l.who === 'me' && l.text.split(/\s+/).length >= 3 && !/^(are you there, sir\? )?thank you for holding|^sorry, can you please repeat/i.test(l.text) && !list.some((x) => x.text === l.text)) list.push({ text: l.text, at: d.at || Date.now() });
    }
    state.trainerSaid = true;
  }
  // driver's last ticket of the day; the "there IS a job" dialogue is for practice only (never suggested live)
  if (state.trainer && !state.trainerLast) {
    const T = state.trainer, id = () => crypto.randomBytes(6).toString('hex');
    for (const d of T.dialogues) if (/when there IS a ticket/i.test(d.title)) d.practiceOnly = true;
    T.dialogues.push(
      { id: id(), party: 'driver', title: "Driver's last ticket of the day", situation: 'Driver says this is his last call, then he will go off / close.', by: 'Starter', at: Date.now(), lines: [
        { who: 'them', text: "This is my last ticket for today. After this one, I'm going to close." },
        { who: 'me', text: 'Alright, no problem. Thank you for your work today. Please update me when you drop the car.' },
        { who: 'them', text: 'Okay, will do.' },
        { who: 'me', text: 'Thank you. Drive safe, and let me know when you are back online.' } ] },
      { id: id(), party: 'driver', title: 'Driver going off duty', situation: 'Driver is going home / logging off.', by: 'Starter', at: Date.now(), lines: [
        { who: 'them', text: "I'm done for the day, I'm going home. Don't send me any more calls." },
        { who: 'me', text: "Alright, no problem. I won't send you any more tickets today. Thank you, drive safe." } ] },
      { id: id(), party: 'driver', title: 'Driver needs dollies for the vehicle', situation: 'Driver says he needs dollies (or a winch) for this car.', by: 'Starter', at: Date.now(), lines: [
        { who: 'them', text: 'This Jeep Cherokee, I need dollies for it.' },
        { who: 'me', text: "Alright, I've added it to the ticket. Please also upload the pictures." },
        { who: 'them', text: 'Okay.' },
        { who: 'me', text: 'Thank you. Let me know when it is loaded.' } ] },
    );
    T.rules.push({ id: id(), when: "last call, last ticket, last job, last tow, last one, going to close, going home, going off, done for the day, done for today, logging off, signing off, calling it a day, off duty, closing for today", rule: 'The driver is finishing for the day – do NOT offer a new job.', say: 'Alright, no problem. Thank you for your work today. Please update me when you drop the car.' });
    state.trainerLast = true;
  }
  // "was my ticket cancelled?"
  if (state.trainer && !state.trainerCancel) {
    const T = state.trainer, id = () => crypto.randomBytes(6).toString('hex'), G = T.greeting || 'Hi, this is Colonial Towing, how can I help you?';
    T.dialogues.push(
      { id: id(), party: 'client', title: 'Was my ticket cancelled? (not cancelled)', situation: 'Customer was told the tow was cancelled. Check, then confirm it is NOT cancelled and give the ETA.', by: 'Starter', at: Date.now(), lines: [
        { who: 'me', text: G },
        { who: 'them', text: 'I requested a tow, and someone told me it was cancelled. Can you please check the status?' },
        { who: 'me', text: 'Sure. Can you please tell me the make and model of the vehicle?' },
        { who: 'them', text: "It's a white Toyota Camry." },
        { who: 'me', text: 'Thank you. Please hold on, let me check with the driver.' },
        { who: 'them', text: 'Okay.' },
        { who: 'me', text: 'Are you there, sir? Thank you for holding. I just checked, your ticket is not cancelled. The driver is on the way, he will be there in 40 to 50 minutes.' },
        { who: 'them', text: "Okay, so it hasn't been cancelled. Thank you." },
        { who: 'me', text: "You're welcome. The driver is on the way, and I'll keep you updated." } ] },
      { id: id(), party: 'client', title: 'Was my ticket cancelled? (it was cancelled)', situation: 'Customer asks if the tow was cancelled – it really was.', by: 'Starter', at: Date.now(), lines: [
        { who: 'me', text: G },
        { who: 'them', text: 'Was my tow cancelled? Nobody is coming.' },
        { who: 'me', text: 'Sure. Can you please tell me the make and model of the vehicle?' },
        { who: 'them', text: "It's a black Ford Explorer." },
        { who: 'me', text: 'Thank you. Please hold on, let me check.' },
        { who: 'them', text: 'Okay.' },
        { who: 'me', text: 'Are you there, sir? Thank you for holding. I just checked, and yes, this ticket was cancelled. Please call your roadside assistance to request a new tow, and we will send a driver right away.' } ] },
    );
    T.rules.push({ id: id(), when: 'cancelled, canceled, cancel, cancellation, got cancelled, been cancelled', rule: 'They ask if the ticket was cancelled – put them on hold, check, then tell them clearly (not cancelled → give the ETA 40 to 50 minutes).', say: 'Please hold on, let me check with the driver.' });
    state.trainerCancel = true;
  }
  // insurance calls: the dispatcher doesn't know which ticket – always ask the make and model first, hold, then answer
  if (state.trainer && !state.trainerInsMM) {
    const cars = ['Honda Civic', 'Ford F-150', 'Nissan Altima', 'Chevy Malibu', 'Toyota RAV4']; let n = 0;
    for (const d of state.trainer.dialogues) {
      if (d.party !== 'insurance' || d.lines.some((l) => /make and model/i.test(l.text))) continue;
      const k = d.lines.findIndex((l, i) => l.who === 'me' && i > 0 && !/colonial towing/i.test(l.text)); if (k < 1) continue;
      const ans = d.lines[k].text;
      d.lines.splice(k, 1,
        { who: 'me', text: 'Sure. Can you please tell me the make and model of the vehicle?' },
        { who: 'them', text: `It's a ${cars[n++ % cars.length]}.` },
        { who: 'me', text: 'Thank you. Please hold on, let me check with the driver.' },
        { who: 'them', text: 'Sure.' },
        { who: 'me', text: 'Are you there? Thank you for holding. ' + ans });
      d.lines = d.lines.slice(0, 200);
    }
    state.trainerInsMM = true;
  }
  // one question can have more than one good answer
  if (state.trainer && !state.trainerMulti) {
    const T = state.trainer; T.alts = T.alts || {};
    const add = (k, ...xs) => { const l = T.alts[k] = T.alts[k] || []; for (const x of xs) if (!l.includes(x)) l.unshift(x); };
    add('Yeah, there is no ticket available right now, but if there is any ticket, I will send it to you right away.',
      "Yes, there is a ticket available. I'm going to assign it to you right away.", 'Not right now, but if anything comes up, I will send it to you right away.');
    state.trainerMulti = true;
  }
  // pickup address change: ask the new address, repeat it to confirm, then hold
  if (state.trainer && !state.trainerAddr) {
    const T = state.trainer, id = () => crypto.randomBytes(6).toString('hex'), G = T.greeting || 'Hi, this is Colonial Towing, how can I help you?';
    T.dialogues.push(
      { id: id(), party: 'client', title: 'Customer changes the pickup address', situation: 'Ask the new address, repeat it back to confirm, then hold and update the driver.', by: 'Starter', at: Date.now(), lines: [
        { who: 'me', text: G },
        { who: 'them', text: 'Hi, I need to change my pickup address.' },
        { who: 'me', text: 'Sure. Can you please tell me the make and model of the vehicle?' },
        { who: 'them', text: "It's a gray Honda Accord." },
        { who: 'me', text: 'Thank you. What is the new pickup address?' },
        { who: 'them', text: "It's 1320 Wall Street, Maryland 20783." },
        { who: 'me', text: 'Just to confirm, the new pickup address is 1320 Wall Street, Maryland 20783, correct?' },
        { who: 'them', text: "Yes, that's correct." },
        { who: 'me', text: 'Okay, thank you. Please hold on, let me update it and let the driver know.' },
        { who: 'them', text: 'Okay.' },
        { who: 'me', text: "Are you there, sir? Thank you for holding. I've updated the address, and the driver knows. He will be there in 40 to 50 minutes." } ] },
      { id: id(), party: 'driver', title: 'Driver: the client wants to change the pickup address', situation: 'Driver says the client is changing the address – ask it, repeat it, then confirm with the client.', by: 'Starter', at: Date.now(), lines: [
        { who: 'them', text: 'The client is trying to change the pickup address.' },
        { who: 'me', text: 'Okay. What is the new pickup address?' },
        { who: 'them', text: 'He said 1840 Main Road, behind the plaza.' },
        { who: 'me', text: 'Just to confirm, the new pickup address is 1840 Main Road, behind the plaza, correct?' },
        { who: 'them', text: 'Yes.' },
        { who: 'me', text: "Okay, please hold on, let me confirm it with the client. I'll call you right back." } ] },
    );
    T.rules.push({ id: id(), when: 'change the address, change the pickup, new address, different address, wrong address, new location, moved the car', rule: 'Address change – ask the new address, repeat it back to confirm, then put them on hold and update it.', say: 'Sure. What is the new pickup address?' });
    state.trainerAddr = true;
  }
  // the saved calls so far were checked and cleaned by hand
  if (state.trainer && !state.trainerReviewed) { for (const d of state.trainer.dialogues) if (d.fromCall) d.reviewed = true; state.trainerReviewed = true; }
  // clean-up: answers learned from cut-off speech ("Of your Ve.") – the learned pairs go to the review list, the rest is removed
  if (state.trainer && !state.trainerClean2) {
    const T = state.trainer; T.pending = T.pending || [];
    for (const d of T.dialogues.filter((x) => x.learned)) for (let i = 0; i + 1 < d.lines.length; i += 2) if (d.lines[i].who === 'them' && d.lines[i + 1].who === 'me')
      T.pending.push({ id: crypto.randomBytes(6).toString('hex'), status: 'new', party: d.party, q: d.lines[i].text, a: d.lines[i + 1].text, said: '', hint: '', callId: '', callTitle: 'Learned earlier (👎 / Learn my answer) – please check', by: '', name: 'the team', at: Date.now() });
    T.dialogues = T.dialogues.filter((x) => !x.learned);
    T.prefer = {};
    const keep = 'Yeah, there is no ticket available right now, but if there is any ticket, I will send it to you right away.';
    T.alts = { [keep]: ["Yes, there is a ticket available. I'm going to assign it to you right away.", 'Not right now, but if anything comes up, I will send it to you right away.'] };
    T.accept = {};
    state.trainerClean2 = true;
  }
  // Markups from January 2027: 150 markups for EACH person, no hidden goal; the bonus is for every markup above 150
  if (!state.markupsPerPerson150) { const mk = state.projects.find((p) => p.id === 'markups'); if (mk) mk.perPerson = { from: '2027-01', target: 150 }; state.markupsPerPerson150 = true; }
  // Markups from January 2027: 175 each (Raheel too), the Rs 50 bonus counts every markup above 150
  if (!state.markupsPerPerson175) { state.markupsPerPerson175 = true; }
  // Markups from January 2027: 150 each for the team (unlocks the Rs 50 bonus), a team goal of 700 everyone sees, and the rest is the admin's silent target
  if (!state.markupsGoal700) { const mk = state.projects.find((p) => p.id === 'markups'); if (mk) mk.perPerson = { from: '2027-01', target: 150, bonusFrom: 150, goal: 700 }; state.markupsGoal700 = true; }
  // Markups January 2027: 175 each (Raheel's silent share comes to 175 too), the bonus still starts after 150, team goal 700
  if (!state.markups175b) { const mk = state.projects.find((p) => p.id === 'markups'); if (mk?.perPerson) mk.perPerson = { ...mk.perPerson, target: 175, bonusFrom: 150, goal: 700 }; state.markups175b = true; }
  // Markups January 2027: own target 150; the bonus unlocks at 175 (rising when the admin is behind) and then pays for every markup above 150; team goal 700
  // Markups from January 2027 – targets by salary: Gull 175 (bonus unlocks at 200), Usman 150 (175), Hamza 125 (150); Rs 50 a markup above the own target;
  // team goal 700 = 🎉 party; 625 = must level; Raheel's silent share = 700 − the unlock lines (175)
  if (!state.markupsBySalary && process.env.SKIP_COMPANY_DATA !== '1') {
    const mk = state.projects.find((p) => p.id === 'markups');
    if (mk?.perPerson) { mk.perPerson = { ...mk.perPerson, goal: 700, must: 625, party: true };
      for (const [un, t, ul] of [['gull', 175, 200], ['usman', 150, 175], ['hamza', 125, 150]]) { const a = state.users.find((u) => u.username === un)?.projects?.find((x) => x.projectId === mk.id); if (a) { a.personTarget = t; a.personUnlock = ul; } } }
    state.markupsBySalary = true;
  }
  if (!state.markupsUnlock175) { const mk = state.projects.find((p) => p.id === 'markups'); if (mk?.perPerson) mk.perPerson = { ...mk.perPerson, target: 150, bonusFrom: 150, unlock: 175, goal: 700 }; state.markupsUnlock175 = true; }
  // January 2027 hour targets (from Monday 4 Jan): Rosor 150 h (Zubair), Samih 172 h and Baba Gutter 68 h (Raheel); the profit plan uses the same
  if (!state.hourTargets2027) { for (const [id, h] of [['rosor', 150], ['samih', 172], ['baba-gutter', 68]]) { const pr = state.projects.find((x) => x.id === id); if (pr) pr.hourTarget = { from: '2027-01', target: h }; const g = state.profitGoal; if (g?.targets?.[id]) g.targets[id].qty = h; } state.hourTargets2027 = true; }
  // GOA: the driver can't find the vehicle and the customer doesn't pick up → check with the insurance → GOA (gone on arrival)
  if (state.trainer && !state.trainerGoa) {
    const mk = (party, title, situation, lines) => state.trainer.dialogues.push({ id: crypto.randomBytes(6).toString('hex'), party, title, situation, by: 'Starter', at: Date.now(), reviewed: true, lines });
    mk('driver', "Driver can't find the vehicle – customer not picking up (GOA)", 'The driver is at the pickup location, there is no vehicle and the customer does not answer.', [
      { who: 'them', text: "I'm at the pickup location, but I can't find the vehicle." },
      { who: 'me', text: 'Okay, did you try to call the customer?' },
      { who: 'them', text: "Yes, I called the customer a few times, but they're not picking up." },
      { who: 'me', text: 'Alright, please wait there for a few minutes. Let me check with the insurance and try the customer again.' },
      { who: 'them', text: "Okay, I'll wait." },
      { who: 'me', text: "Thank you, I'll call you right back." },
      { who: 'them', text: 'Any update?' },
      { who: 'me', text: "The customer is still not picking up. The insurance said we can GOA this ticket, so you're good to go." },
      { who: 'them', text: 'Okay, thank you.' },
      { who: 'me', text: 'Thank you, have a good day.' }]);
    mk('insurance', 'Customer not picking up – GOA the ticket', 'We call the insurance: the driver is on scene, no vehicle, the customer does not answer.', [
      { who: 'me', text: "Hi, this is Colonial Towing. Our driver is at the pickup location, but he can't find the vehicle and the customer is not picking up. Can you please try to reach the customer?" },
      { who: 'them', text: 'Sure, please hold on, let me try the customer.' },
      { who: 'me', text: 'Sure, thank you.' },
      { who: 'them', text: "I tried to call the customer, but they're not picking up." },
      { who: 'me', text: "Alright, then we will GOA this ticket, gone on arrival. Is that okay?" },
      { who: 'them', text: "Yes, that's fine. Go ahead and GOA the ticket." },
      { who: 'me', text: "Thank you, I'll mark the ticket as GOA. Have a good day." }]);
    state.trainerGoa = true;
  }
  // the customer will NOT leave the keys / the vehicle – they wait with it (was answered with "leave the keys on the dashboard")
  if (state.trainer && !state.trainerStayWithCar) {
    state.trainer.dialogues.push({ id: crypto.randomBytes(6).toString('hex'), party: 'client', title: "Customer won't leave the keys – stays with the car", situation: 'The customer does not want to leave the keys or the vehicle.', by: 'Starter', at: Date.now(), reviewed: true, lines: [
      { who: 'them', text: "I'm not going to leave the keys. I'm not going to leave the vehicle." },
      { who: 'me', text: "Alright, no problem. Please stay with the vehicle in a safe place. The driver will be there in 40 to 50 minutes, and he'll call you when he's close." },
      { who: 'them', text: "Okay, I'll stay with the car and wait." },
      { who: 'me', text: 'Thank you. The driver is on the way, and I will keep you updated.' }] });
    state.trainerStayWithCar = true;
  }
  // misheard words in everything the trainer keeps ("please heard on" → "please hold on", "Colonial drawing" → "Colonial Towing" …)
  if (state.trainer && !state.trainerTalkFix1) {
    const T = state.trainer, f = (o, k) => { if (o && typeof o[k] === 'string') o[k] = fixTalk(o[k]); };
    const all = (o) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) if (k !== 'who' && k !== 'id' && typeof o[k] === 'string') o[k] = fixTalk(o[k]); }; // every text of a line
    const arr = (x) => (Array.isArray(x) ? x : []);
    try {
      for (const d of arr(T.dialogues)) for (const l of arr(d?.lines)) all(l);
      for (const g of arr(T.botLogs)) for (const l of arr(g?.lines)) all(l);
      for (const x of arr(T.pending)) { f(x, 'q'); f(x, 'a'); f(x, 'said'); f(x, 'hint'); }
      for (const xs of Object.values(T.said && typeof T.said === 'object' ? T.said : {})) for (const x of arr(xs)) f(x, 'text');
      if (Array.isArray(T.accept?.want)) T.accept.want = T.accept.want.map((x) => (typeof x === 'string' ? fixTalk(x) : x));
    } catch (e) { console.error('trainer word fix skipped:', e.message); }
    state.trainerTalkFix1 = true;
  }
  // always Pakistan time
  if (state.settings) state.settings.timezone = 'Asia/Karachi';
  // punch in only at the office (500 ft around it); Gull can punch in from anywhere
  if (!state.officeGeo2026) {
    state.settings.office = state.settings.office || { lat: 32.5675654, lng: 72.1512163, radiusFt: 500 };
    if (process.env.SKIP_COMPANY_DATA !== '1') { const g = state.users.find((u) => u.username === 'gull'); if (g) g.anyLocation = true; }
    state.officeGeo2026 = true;
  }
  if (!state.office50m) { // owner: office punch area 50 meters (was 500 ft)
    const o = state.settings && state.settings.office; if (o && !o.off) { o.radiusM = 50; delete o.radiusFt; }
    state.office50m = true;
  }
  // markups bonus: Rs 50 for every markup above the monthly target (instead of a fixed Rs 2,000)
  if (!state.bonus50) { state.markupsBonus = { mode: 'each', amount: 50 }; state.bonus50 = true; }
  // 24–25 Dec 2026 were official off days: holidays, and the leave marked on them no longer counts
  if (!state.off2425 && process.env.SKIP_COMPANY_DATA !== '1') {
    const H = [['2026-12-24', 'Official off'], ['2026-12-25', 'Quaid-e-Azam Day']];
    state.settings.holidays = state.settings.holidays || [];
    for (const [date, name] of H) if (!state.settings.holidays.some((h) => h.date === date)) state.settings.holidays.push({ date, name });
    state.settings.holidays.sort((a, b) => a.date.localeCompare(b.date));
    state.leaves = (state.leaves || []).filter((l) => !H.some(([d]) => d === l.date));
    for (const [k, rec] of Object.entries(state.attendance || {})) if (H.some(([d]) => k.endsWith('|' + d)) && rec.override === 'leave') { delete rec.override; if (!rec.in && !rec.out && !rec.note) delete state.attendance[k]; }
    state.off2425 = true;
  }
  // Rosor: Rs 2,916 an hour from 14 Dec 2026 (Rs 2,430 before)
  if (!state.rosor2916 && process.env.SKIP_COMPANY_DATA !== '1') {
    const r = state.projects.find((x) => x.id === 'rosor');
    if (r) { r.pastRates = [{ before: '2026-12-14', incomePerHour: r.incomePerHour || 2430 }, ...(r.pastRates || [])]; r.incomePerHour = 2916; }
    state.rosor2916 = true;
  }
  // Usman, Gull, Hamza: short time (late in / early out) is cut at their hourly rate
  if (!state.minuteCut2026 && process.env.SKIP_COMPANY_DATA !== '1') {
    for (const un of ['usman', 'gull', 'hamza']) { const u = state.users.find((x) => x.username === un); if (u) u.minuteCut = true; }
    state.minuteCut2026 = true;
  }
  // Dispatch total is 96 h a month (48 h each) even in months with 9–10 weekend days
  if (!state.dispatchCap96) { for (const r of state.autoHours || []) if (r.hoursPerDay === 12 && r.monthlyHours == null) r.monthlyHours = 96; state.dispatchCap96 = true; }
  // numbers typed in the old count box of a per-hour project were really hours: move them to H (keep typed hours if both)
  if (!state.hourCountsMoved) {
    const hourIds = new Set(state.projects.filter((p) => p.billing === 'hour').map((p) => p.id));
    if (!state.hours) state.hours = {};
    for (const [k, v] of Object.entries(state.work || {})) {
      const [un, pid] = k.split('|');
      if (!hourIds.has(pid) || un === 'admin') continue;
      if (state.hours[k] == null && Number(v) > 0) state.hours[k] = Math.min(24, Number(v));
      delete state.work[k];
    }
    state.hourCountsMoved = true;
  }
  if (!state.markupsStretch550 && process.env.SKIP_COMPANY_DATA !== '1') {
    const mk = state.projects.find((p) => p.id === 'markups');
    if (mk && mk.stretchMonthlyTarget == null) mk.stretchMonthlyTarget = 550; // 350 is the minimum; 550 is the hidden goal
    state.markupsStretch550 = true;
  }
  if (!state.markupsMonthly350 && process.env.SKIP_COMPANY_DATA !== '1') {
    const mk = state.projects.find((p) => p.id === 'markups');
    if (mk && mk.teamMonthlyTarget == null) mk.teamMonthlyTarget = 350;
    state.markupsMonthly350 = true;
  }
  if (!state.markupsTarget300) {
    const mk = state.projects.find((p) => p.id === 'markups');
    if (mk && mk.teamDailyTarget === 350) mk.teamDailyTarget = 300;
    state.markupsTarget300 = true;
  }
  for (const u of state.users) if (u.role === 'user' && !Array.isArray(u.projects)) u.projects = [];
  return state;
}
function seed() {
  const tz = 'Asia/Karachi';
  const mk = (username, name, role, password) => ({
    username, name, role, ...hashPassword(password),
    schedule: role === 'user' ? defaultSchedule('09:00', '18:00', [0, 6]) : undefined, salary: 0, active: true,
  });
  return {
    settings: {
      companyName: 'Atlas Geo Mapping',
      timezone: tz,
      startDate: localParts(Date.now(), tz).date,
      graceMinutes: 0,
      alertAfterMinutes: 30,  // admin pop-up when someone hasn't punched in this long after shift start
      workReminderMinutes: 60, // remind admin to update daily work this often while staff are on shift (0 = off)
      adminPreShiftMinutes: 10, // tell admin this many minutes before each person's shift starts (0 = off)
      hourlyReminder: true,   // staff pop-up every hour of their shift with work done / left
      paidLeavesPerMonth: 2,
      lateLimit: 3,
      weeklyOff: [0, 6], // Sunday, Saturday
      holidays: [],
    },
    users: [
      mk('admin', 'Administrator', 'admin', 'admin@0092'),
      mk('usman', 'Usman', 'user', 'usman@0092'),
      mk('gull', 'Gull', 'user', 'gull@0092'),
      mk('hamza', 'Hamza', 'user', 'hamza@0092'),
      mk('siddtest', 'Siddtest', 'user', 'siddtest@0092'),
    ],
    attendance: {}, // key "username|YYYY-MM-DD" -> { in, out, override, note }
    leaves: [],
    sessions: {},
    projects: [], // filled by migrate()
    work: {},     // "username|projectId|YYYY-MM-DD" -> markups done
  };
}
/*
 * Storage: if DATABASE_URL is set (e.g. a free Neon Postgres), the whole
 * database is kept as one JSON document in Postgres. Otherwise data/db.json.
 */
const DATABASE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL;
// With a database, always load/save it per request: correct on hosts that run several copies (Vercel, autoscaling).
const SERVERLESS = !!DATABASE_URL;
let pgPool = null;
let tableReady = null;
let saveChain = Promise.resolve();
const UPSERT = 'INSERT INTO app_state (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()';
function getPool() {
  if (!pgPool) {
    const { Pool } = require('pg');
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL);
    // never wait forever: give up on a connection after 10s and on a query after 20s.
    // (No startup "options": Neon's connection pooler refuses them. Timeouts are set inside each transaction instead.)
    // drop ?sslmode=… so the ssl setting below is used (Supabase's certificate isn't in Node's list, so "require" would fail)
    const cs = DATABASE_URL.trim().replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '');
    pgPool = new Pool({ connectionString: cs, ssl: local ? false : { rejectUnauthorized: false }, max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 20000, query_timeout: 20000 });
    pgPool.on('error', (e) => console.error('Postgres idle client error:', e.message)); // e.g. Neon closing idle connections
    tableReady = createTables(pgPool)
      .catch((e) => { if (!/already exists|duplicate key/i.test(e.message)) throw e; }); // another copy created them at the same moment
  }
  return pgPool;
}
/** All the app's tables (used for the main database and when copying to a new one). */
function createTables(pool) {
  return pool.query('CREATE TABLE IF NOT EXISTS app_state (id INT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())')
      .then(() => pool.query(`CREATE TABLE IF NOT EXISTS chat_messages (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
        image BYTEA, image_type TEXT, has_image BOOLEAN NOT NULL DEFAULT false, image_purged BOOLEAN NOT NULL DEFAULT false, created_at BIGINT NOT NULL)`))
      .then(() => pool.query('CREATE INDEX IF NOT EXISTS chat_messages_group_time ON chat_messages (group_id, created_at)'))
      .then(() => pool.query("ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS mentions TEXT NOT NULL DEFAULT ''"))
      .then(() => pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply TEXT'))
      .then(() => pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS edited_at BIGINT'))
      .then(() => pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reactions TEXT'))
      .then(() => pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS changed_at BIGINT'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS presence (username TEXT PRIMARY KEY, seen_at BIGINT NOT NULL DEFAULT 0, typing_group TEXT, typing_at BIGINT NOT NULL DEFAULT 0)'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS chat_receipts (username TEXT NOT NULL, group_id TEXT NOT NULL, kind CHAR(1) NOT NULL, at BIGINT NOT NULL)'))
      .then(() => pool.query('CREATE INDEX IF NOT EXISTS chat_receipts_group ON chat_receipts (group_id, at)'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS voice_people (username TEXT PRIMARY KEY, joined_at BIGINT NOT NULL, seen_at BIGINT NOT NULL, muted BOOLEAN NOT NULL DEFAULT false, force_muted BOOLEAN NOT NULL DEFAULT false)'))
      .then(() => pool.query("ALTER TABLE voice_people ADD COLUMN IF NOT EXISTS room TEXT NOT NULL DEFAULT 'markups'"))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS voice_signals (id BIGSERIAL PRIMARY KEY, to_user TEXT NOT NULL, from_user TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, at BIGINT NOT NULL)'))
      .then(() => pool.query('CREATE INDEX IF NOT EXISTS voice_signals_to ON voice_signals (to_user, id)'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS state_backups (day TEXT PRIMARY KEY, data JSONB NOT NULL, at BIGINT NOT NULL)'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS notif_log (id TEXT PRIMARY KEY, username TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, tag TEXT, url TEXT, at BIGINT NOT NULL, devices INT NOT NULL DEFAULT 0, posted_at BIGINT, posted_by TEXT)'))
      .then(() => pool.query('CREATE INDEX IF NOT EXISTS notif_log_user_at ON notif_log (username, at)'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS avatars (username TEXT PRIMARY KEY, data BYTEA NOT NULL, type TEXT NOT NULL, at BIGINT NOT NULL)'))
      .then(() => pool.query('CREATE TABLE IF NOT EXISTS trainer_audio (id TEXT NOT NULL, part INT NOT NULL, data BYTEA NOT NULL, PRIMARY KEY (id, part))'))
;
}
/* ---------- move everything to a new database (e.g. Neon -> Supabase) ----------
   The new database's link is set in the host as NEW_DATABASE_URL. Copy only – nothing is deleted from the old one,
   and the app keeps using the old one until DATABASE_URL is changed. Changes are paused while copying. */
const MOVE_TABLES = [
  ['state_backups', 'day', 3], ['chat_messages', 'id', 25], ['chat_receipts', 'username, group_id, kind, at', 1000],
  ['presence', 'username', 1000], ['notif_log', 'id', 500], ['avatars', 'username', 10], ['trainer_audio', 'id, part', 3], ['app_state', 'id', 1],
];
// the new database link (also accepts the common typo NEW_DATABSE_URL)
const NEW_DB_URL = () => (process.env.NEW_DATABASE_URL || process.env.NEW_DATABSE_URL || '').trim();
let newPool = null;
function targetPool() {
  const url = NEW_DB_URL();
  if (!url) throw new HttpError(400, 'Add the new database link in Vercel as NEW_DATABASE_URL first, then redeploy.');
  if (url === DATABASE_URL) throw new HttpError(400, 'NEW_DATABASE_URL is the same database the app already uses.');
  if (!newPool) {
    const { Pool } = require('pg');
    // drop ?sslmode=… so our ssl setting below is used (Supabase's certificate isn't in Node's list)
    const cs = url.replace(/([?&])sslmode=[^&]*&?/i, '$1').replace(/[?&]$/, '');
    newPool = new Pool({ connectionString: cs, ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : { rejectUnauthorized: false }, max: 2, connectionTimeoutMillis: 15000, query_timeout: 25000 });
    newPool.on('error', (e) => console.error('new database:', e.message));
  }
  return newPool;
}
async function countAll(pool) {
  const out = {};
  for (const [t] of MOVE_TABLES) out[t] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  return out;
}
async function moveDb(res, body) {
  try { return await moveDbStep(res, body); } catch (e) {
    if (e instanceof HttpError) throw e;
    console.error('move-db:', e.message);
    if (newPool) { newPool.end().catch(() => {}); newPool = null; } // try a fresh connection next time
    const hint = /password authentication|Tenant or user not found/i.test(e.message) ? ' – check the password and user name in the link'
      : /ENOTFOUND|getaddrinfo/i.test(e.message) ? ' – the address in the link is wrong'
      : /timeout|ETIMEDOUT|ECONNREFUSED/i.test(e.message) ? ' – could not reach it; use the Transaction pooler link (port 6543)' : '';
    throw new HttpError(502, 'New database: ' + String(e.message).replace(/postgres(ql)?:\/\/[^\s]+/gi, '[link]').slice(0, 200) + hint);
  }
}
async function moveDbStep(res, body) {
  const src = getPool(), dst = targetPool();
  const host = (() => { try { return new URL(NEW_DB_URL()).hostname; } catch { return '?'; } })();
  await createTables(dst).catch((e) => { if (!/already exists|duplicate key/i.test(e.message)) throw e; });
  if (body.step === 'check') {
    const [from, to] = [await countAll(src), await countAll(dst)];
    return send(res, 200, { host, from, to, empty: Object.values(to).every((n) => !n) });
  }
  if (body.step === 'start') { // pause changes, start the copy fresh
    if (!body.replace && Object.values(await countAll(dst)).some((n) => n)) throw new HttpError(409, 'The new database already has data. Tick "replace" to copy again over it.');
    db.moveLock = Date.now(); await saveDb();
    for (const [t] of MOVE_TABLES) await dst.query(`DELETE FROM ${t}`);
    return send(res, 200, { tables: MOVE_TABLES.map(([t]) => t) });
  }
  if (body.step === 'copy') { // one chunk of one table
    const spec = MOVE_TABLES.find(([t]) => t === body.table);
    if (!spec || spec[0] === 'app_state') throw new HttpError(400, 'Bad table');
    const [t, key, n] = spec, off = Math.max(0, Number(body.offset) || 0);
    const rows = (await src.query(`SELECT * FROM ${t} ORDER BY ${key} LIMIT ${n} OFFSET ${off}`)).rows;
    if (rows.length) {
      const cols = Object.keys(rows[0]);
      const vals = [], ph = rows.map((r, i) => `(${cols.map((c, j) => { vals.push(r[c] !== null && typeof r[c] === 'object' && !Buffer.isBuffer(r[c]) ? JSON.stringify(r[c]) : r[c]); return '$' + (i * cols.length + j + 1); }).join(', ')})`);
      await dst.query(`INSERT INTO ${t} (${cols.join(', ')}) VALUES ${ph.join(', ')}`, vals);
    }
    return send(res, 200, { copied: rows.length, next: rows.length === n ? off + n : null });
  }
  if (body.step === 'finish') { // the company data last (without the pause), then compare every table
    const st = JSON.parse(JSON.stringify(cur())); delete st.moveLock;
    await dst.query('DELETE FROM app_state');
    await dst.query('INSERT INTO app_state (id, data) VALUES (1, $1)', [JSON.stringify(st)]);
    delete cur().moveLock; await saveDb();
    const [from, to] = [await countAll(src), await countAll(dst)];
    const same = MOVE_TABLES.every(([t]) => from[t] === to[t]);
    const check = JSON.stringify((await dst.query('SELECT data FROM app_state WHERE id = 1')).rows[0].data.users.map((u) => u.username)) === JSON.stringify(db.users.map((u) => u.username));
    return send(res, 200, { host, from, to, ok: same && check });
  }
  if (body.step === 'cancel') { delete cur().moveLock; await saveDb(); return send(res, 200, { ok: true }); }
  throw new HttpError(400, 'Bad step');
}
/** Serverless: run fn with a fresh copy of the data; writes are locked + transactional. */
/** Built-in timer: the database itself (Supabase pg_cron + pg_net) opens /api/cron every 5 minutes –
 *  no outside service needed. Set up automatically; re-done if the address or key changes. */
async function setupDbTimer(host, now = Date.now()) {
  if (!SERVERLESS || !db.cronKey || !host || /localhost|127\.0\.0\.1/.test(host)) return null;
  const sig = crypto.createHash('sha256').update(`${host}|${db.cronKey}`).digest('hex').slice(0, 16);
  const t = db.dbTimer;
  if (t && t.sig === sig && (t.ok || now - t.at < 6 * 3600e3)) return t; // done, or tried recently
  const url = `https://${host}/api/cron?key=${db.cronKey}`;
  const c = await getPool().connect();
  try {
    await c.query('CREATE EXTENSION IF NOT EXISTS pg_cron');
    await c.query('CREATE EXTENSION IF NOT EXISTS pg_net');
    await c.query("SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'atlas-timer'");
    const cmd = `SELECT net.http_get(url := '${url.replace(/'/g, "''")}', timeout_milliseconds := 60000)`;
    await c.query("SELECT cron.schedule('atlas-timer', '*/5 * * * *', $1)", [cmd]);
    db.dbTimer = { ok: true, sig, at: now, host };
  } catch (e) {
    db.dbTimer = { ok: false, sig, at: now, host, error: String(e.message || e).slice(0, 200) };
    console.error('db timer:', e.message);
  } finally { c.release(); }
  return db.dbTimer;
}
async function withDb(write, fn, blockWhileMoving = false) {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is not set. Connect a Postgres database (e.g. Neon) to this project.');
  const pool = getPool();
  try { await tableReady; } catch (e) { pgPool = null; throw e; }
  const client = await pool.connect();
  const store = { state: null, client, inTx: false };
  try {
    if (write) {
      // one round trip: start the write and set safety limits (the database ends a stuck write by itself)
      await client.query("BEGIN; SET LOCAL lock_timeout = '10s'; SET LOCAL statement_timeout = '20s'; SET LOCAL idle_in_transaction_session_timeout = '15s'");
      store.inTx = true;
    }
    let r = await client.query(`SELECT data FROM app_state WHERE id = 1${write ? ' FOR UPDATE' : ''}`);
    if (!r.rows.length) {
      await client.query('INSERT INTO app_state (id, data) VALUES (1, $1) ON CONFLICT (id) DO NOTHING', [JSON.stringify(migrate(seed()))]);
      r = await client.query(`SELECT data FROM app_state WHERE id = 1${write ? ' FOR UPDATE' : ''}`);
    }
    store.state = migrate(r.rows[0].data);
    if (blockWhileMoving && store.state.moveLock && Date.now() - store.state.moveLock < 10 * 60000) throw new HttpError(503, 'Moving data to the new database – please try again in a minute');
    await als.run(store, fn);
    if (store.inTx) await client.query('COMMIT');
  } catch (e) {
    if (store.inTx) await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

/** Chat fast path: update just this group's "last message" and the reader's mark in one small query,
 *  instead of locking and re-saving the whole company record (a normal save waits for this row, so nothing is lost). */
async function chatPatch(groupId, fields, readKey, readAt) {
  const store = als.getStore();
  if (!store?.client) return saveDb();
  await store.client.query(`UPDATE app_state SET data = jsonb_set(data, '{chatGroups}', COALESCE((
      SELECT jsonb_agg(CASE WHEN e->>'id' = $1 THEN e || $2::jsonb ELSE e END ORDER BY i)
      FROM jsonb_array_elements(data->'chatGroups') WITH ORDINALITY t(e, i)), '[]'::jsonb))
    || jsonb_build_object('chatRead', COALESCE(data->'chatRead', '{}'::jsonb) || jsonb_build_object($3::text,
       GREATEST($4::bigint, COALESCE((data->'chatRead'->>$3)::bigint, 0))))
    WHERE id = 1`, [groupId, JSON.stringify(fields || {}), readKey, Math.round(readAt)]);
}

async function loadDb() {
  if (DATABASE_URL) {
    getPool(); await tableReady;
    const r = await pgPool.query('SELECT data FROM app_state WHERE id = 1');
    if (r.rows.length) { setState(migrate(r.rows[0].data)); return; }
  } else {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) { setState(migrate(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')))); return; }
  }
  setState(migrate(seed()));
  await saveDb();
  console.log('Created new database with default accounts.');
}
async function saveDb() {
  const store = als.getStore();
  if (store?.client) { // serverless request: save and commit before responding
    await store.client.query(UPSERT, [JSON.stringify(cur())]);
    if (store.inTx) { await store.client.query('COMMIT'); store.inTx = false; }
    return;
  }
  if (pgPool) {
    const json = JSON.stringify(cur());
    saveChain = saveChain.catch(() => {}).then(() => pgPool.query(UPSERT, [json]));
    return saveChain;
  }
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cur(), null, 2));
  fs.renameSync(tmp, DB_FILE);
  return Promise.resolve();
}
const findUser = (u) => { const n = String(u || '').toLowerCase().trim(); return db.users.find((x) => x.username === n) || (/\s/.test(n) ? db.users.find((x) => x.username === n.replace(/\s+/g, '')) : undefined); };
/** English trainer (dispatch talk): owner, admin and the people the owner picks (Ali, Raheel). */
const canTrain = (u) => !!u && (u.role === 'owner' || u.role === 'admin' || (db?.trainer?.users || ['aliakbar', 'raheel']).includes(u.username) || (db?.trainer?.newbies || []).includes(u.username)); // newbies: assigned to the 🎓 course by the owner / admin
const TRAINER_PARTIES = ['driver', 'client', 'insurance'];
const TALK_FIX = [
  [/\b(please|pls|alright|okay|ok|sir|ma'?am|just|kindly),? (heard|hard|hole|hurt|hood|hot|old|herd) on\b/gi, '$1 hold on'],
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
];
/** Words the speech engine mishears in dispatch talk → the right words ("please heard on" → "please hold on") */
const fixTalk = (t) => TALK_FIX.reduce((x, [r, w]) => x.replace(r, w), String(t ?? ''));
function cleanDialogue(b, old = {}) {
  const party = TRAINER_PARTIES.includes(b.party) ? b.party : old.party || 'driver';
  const title = String(b.title ?? old.title ?? '').trim().slice(0, 120); if (!title) bad('Give the dialogue a title');
  const oldHint = new Map((old.lines || []).filter((l) => l.hint).map((l) => [l.text, l.hint]));
  const lines = (Array.isArray(b.lines) ? b.lines : old.lines || []).map((l) => { const text = fixTalk(String(l.text || '').trim()).slice(0, 600), hint = fixTalk(String(l.hint || oldHint.get(text) || '').trim()).slice(0, 600); return { who: l.who === 'me' ? 'me' : 'them', text, ...(hint && l.who === 'me' ? { hint } : {}) }; }).filter((l) => l.text).slice(0, 200); // hint: what the app suggested on the real call
  if (!lines.length) bad('Add at least one line');
  const diag = Array.isArray(b.diag) ? b.diag.slice(-200).map((x) => String(x).slice(0, 300)) : old.diag; /* the listening trail of a live call (for fixing the helper) */
  return { ...(diag ? { diag } : {}), party, title, situation: String(b.situation ?? old.situation ?? '').trim().slice(0, 300), lines, fromCall: b.fromCall !== undefined ? !!b.fromCall : !!old.fromCall, practiceOnly: b.practiceOnly !== undefined ? !!b.practiceOnly : !!old.practiceOnly, learned: !!old.learned, approved: !!old.approved, reviewed: !!old.reviewed };
}
const publicUser = (u) => ({
  username: u.username, name: u.name, role: u.role, salary: u.salary, active: u.active, noAttendance: !!u.noAttendance, minuteCut: !!u.minuteCut, anyLocation: !!u.anyLocation, anyTime: !!u.anyTime, rulesNote: u.rulesNote || null, breakMinutes: u.breakMinutes || 0, startDate: u.startDate || null,
  about: u.about || '', phone: u.phone || '', photoAt: u.photoAt || null, trainer: canTrain(u),
  schedule: u.role === 'user' ? scheduleOf(u) : undefined,
  projects: u.role === 'user' ? (u.projects || []) : undefined,
});

/* ------------------------------------------------------------------ */
/* Weekly schedule: per user, per weekday (0 = Sunday ... 6 = Saturday)  */
/* ------------------------------------------------------------------ */
function defaultSchedule(start = '09:00', end = '18:00', off = cur()?.settings?.weeklyOff || [0, 6]) {
  return [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: !off.includes(d), start, end }));
}
/** Returns the user's 7-day schedule, creating it from older single-shift data if needed. */
function scheduleOf(u) {
  if (!Array.isArray(u.schedule) || u.schedule.length !== 7) {
    u.schedule = defaultSchedule(u.shiftStart || '09:00', u.shiftEnd || '18:00');
  }
  return u.schedule;
}
function validSchedule(sch) {
  if (!Array.isArray(sch) || sch.length !== 7) bad('Schedule must have 7 days');
  return sch.map((d, i) => {
    if (!isTime(d.start) || !isTime(d.end)) bad(`Bad time on ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]}`);
    if (d.on && d.start === d.end) bad(`Start and end are the same on ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][i]}`);
    return { on: !!d.on, start: d.start, end: d.end };
  });
}
function validAssignments(list) {
  if (!Array.isArray(list)) bad('Bad projects');
  const seen = new Set();
  return list.filter((a) => projectById(a.projectId) && !seen.has(a.projectId) && seen.add(a.projectId)).map((a) => {
    const num = (v, label) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e6) bad(`Bad ${label}`); return n;
    };
    // days: which weekdays (0=Sun..6=Sat) the person works on this project; null = every day of their schedule
    let days = null;
    if (Array.isArray(a.days)) {
      if (a.days.length !== 7) bad('Project days must have 7 entries');
      days = a.days.map(Boolean);
      if (days.every(Boolean)) days = null;
    }
    return { projectId: a.projectId, dailyTarget: num(a.dailyTarget, 'daily target'), monthlyTarget: num(a.monthlyTarget, 'monthly target'), days };
  });
}
/** Replace a project's members. Each entry: "username" or { username, dailyTarget, monthlyTarget }. */
function setProjectMembers(pid, members) {
  if (!Array.isArray(members)) bad('Bad members');
  const want = new Map();
  for (const m of members) {
    const e = typeof m === 'string' ? { username: m } : m;
    const u = findUser(e.username);
    if (!u || u.role !== 'user') bad('Unknown staff member');
    want.set(u.username, validAssignments([{ projectId: pid, dailyTarget: e.dailyTarget, monthlyTarget: e.monthlyTarget, days: e.days }])[0]);
  }
  for (const u of db.users.filter((x) => x.role === 'user')) {
    u.projects = (u.projects || []).filter((a) => a.projectId !== pid);
    if (want.has(u.username)) u.projects.push(want.get(u.username));
  }
}
function validProject(b) {
  const name = String(b.name || '').trim();
  if (!name || name.length > 60) bad('Project name is required (max 60 characters)');
  const unit = String(b.unit || 'markups').trim().slice(0, 30) || 'markups';
  const targetMode = b.targetMode === 'hour' ? 'hour' : 'day';
  const rate = Number(b.ratePerHour || 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1e5) bad('Bad target per hour');
  const t = Number(b.teamDailyTarget || 0);
  if (!Number.isFinite(t) || t < 0 || t > 1e6) bad('Bad team daily target');
  let mt = b.teamMonthlyTarget;
  if (mt === '' || mt === undefined || mt === null) mt = null;
  else { mt = Number(mt); if (!Number.isFinite(mt) || mt < 0 || mt > 1e8) bad('Bad team monthly target'); }
  let st = b.stretchMonthlyTarget; // hidden stretch goal: only owner/admin see it
  if (st === '' || st === undefined || st === null) st = null;
  else { st = Number(st); if (!Number.isFinite(st) || st < 0 || st > 1e8) bad('Bad stretch goal'); }
  return { name, unit, targetMode, ratePerHour: rate, teamDailyTarget: t, teamMonthlyTarget: mt, stretchMonthlyTarget: st, includeAdmin: b.includeAdmin === undefined ? true : !!b.includeAdmin };
}
const daySched = (u, date) => scheduleOf(u)[weekday(date)];
const overnight = (d) => toMin(d.end) <= toMin(d.start); // e.g. 22:00 -> 02:00
const shiftMinutes = (d) => (toMin(d.end) - toMin(d.start) + 1440) % 1440 || 1440;

/* ------------------------------------------------------------------ */
/* Attendance rules                                                     */
/* ------------------------------------------------------------------ */
function todayStr(now = Date.now()) { return localParts(now, db.settings.timezone).date; }

/** Which shift date a punch at `now` belongs to. Early-morning punches count for the
 *  previous day when yesterday's shift runs past midnight (e.g. 22:00 -> 02:00). */
function shiftDateFor(u, now = Date.now()) {
  const lp = localParts(now, db.settings.timezone);
  const yDate = addDays(lp.date, -1);
  const y = daySched(u, yDate);
  if (y.on && overnight(y)) {
    const t = daySched(u, lp.date);
    const yEnd = toMin(y.end);
    // cut-off: halfway between yesterday's shift end and today's shift start (max noon)
    let cutoff = Math.min(yEnd + 360, 720);
    if (t.on && toMin(t.start) > yEnd) cutoff = Math.min(cutoff, (yEnd + toMin(t.start)) / 2);
    if (lp.minutes < cutoff) return yDate;
  }
  return lp.date;
}
function shiftBounds(u, date) {
  const tz = db.settings.timezone;
  const d = daySched(u, date);
  const start = zonedToUtc(date, d.start, tz);
  const end = zonedToUtc(overnight(d) ? addDays(date, 1) : date, d.end, tz);
  return { start, end };
}
/** Hours typed as 11:20 (11 h 20 min), 11h20, "11 20", 11.33 or 11 -> decimal hours, exact to the minute. */
function parseHours(v, label = 'Hours', max = 24) {
  if (v === null || v === undefined || v === '') return null;
  let h;
  if (typeof v === 'number') h = v;
  else {
    const t = String(v).trim().toLowerCase().replace(/\s+/g, ' ');
    let m;
    if ((m = t.match(/^(\d{1,5})\s*(?::|;|h|hrs?|hours?| )\s*(\d{1,2})\s*(?:m|mins?|minutes?)?$/))) {
      if (Number(m[2]) > 59) bad(`${label}: minutes must be 0–59 (e.g. 11:20)`);
      h = Number(m[1]) + Number(m[2]) / 60;
    } else if ((m = t.match(/^(\d{1,4})\s*(?:m|mins?|minutes?)$/))) h = Number(m[1]) / 60;
    else if ((m = t.match(/^(\d{1,5}(?:[.,]\d+)?|[.,]\d+)\s*(?:h|hrs?|hours?)?$/))) h = Number(m[1].replace(',', '.'));
    else bad(`${label}: type hours like 11:20 or 11.33`);
  }
  if (!Number.isFinite(h) || h < 0 || h > max) bad(`${label} must be between 0 and ${max}`);
  return Math.round(h * 60) / 60; // keep it to the exact minute
}
const recKey = (username, date) => `${username}|${date}`;
function isOffDay(u, date) {
  return !daySched(u, date).on || db.settings.holidays.some((h) => h.date === date);
}
function holidayName(date) {
  const h = db.settings.holidays.find((x) => x.date === date);
  return h ? h.name : null;
}
function openRecord(u, now = Date.now()) {
  // Latest record with a punch in and no punch out, started within 20 hours.
  let best = null;
  for (const [k, r] of Object.entries(db.attendance)) {
    const [name, date] = k.split('|');
    if (name !== u.username || !r.in || r.out) continue;
    if (now - r.in > 20 * 3600 * 1000) continue;
    if (!best || r.in > best.rec.in) best = { date, rec: r };
  }
  return best;
}

const STATUS_LABEL = {
  present: 'Present', late: 'Late', late_half: 'Late (half day)', late_hour: 'Late (1 hour cut)', halfday: 'Half day',
  absent: 'Absent', leave_paid: 'Leave (paid)', leave_unpaid: 'Leave (counted absent)',
  off: 'Off day', worked_off: 'Worked on off day', free: 'No attendance rules', pending: 'Not punched yet', upcoming: 'Upcoming',
};

/* ------------------------------------------------------------------ */
/* Projects & markups targets                                           */
/* ------------------------------------------------------------------ */
const projectById = (id) => db.projects.find((p) => p.id === id);
const workKey = (username, pid, date) => `${username}|${pid}|${date}`;
const round1 = (n) => Math.round(n * 10) / 10;
/** Targets are whole numbers, rounded UP so shares always add up to at least the team target. */
const ceilUp = (n) => Math.max(0, Math.ceil(n - 1e-9));
/** Active staff assigned to a project. */
const projectMembers = (pid) => db.users.filter((u) => u.role === 'user' && u.active && (u.projects || []).some((a) => a.projectId === pid));
/** Share of the team target for people without a custom target:
 *  (team target - custom targets) / number of people on auto. */
function autoDailyTarget(pid) {
  const p = projectById(pid);
  if (!p) return 0;
  let custom = 0, auto = 0;
  for (const u of projectMembers(pid)) {
    const a = u.projects.find((x) => x.projectId === pid);
    if (a.dailyTarget != null) custom += a.dailyTarget; else auto++;
  }
  return auto ? ceilUp(Math.max(0, p.teamDailyTarget - custom) / auto) : 0;
}
const onApprovedLeave = (u, date) => db.leaves.some((l) => l.username === u.username && l.date === date && l.status === 'approved');
/** The person's normal per-day target (before leave catch-up). */
/** The person's normal target for one date (before leave catch-up):
 *  custom daily target, or per-hour rate x that day's shift hours, or the team share. */
function baseTargetOn(u, a, date) {
  if (a.dailyTarget != null) return a.dailyTarget;
  const p = projectById(a.projectId);
  if (p?.targetMode === 'hour') return ceilUp((p.ratePerHour || 0) * shiftMinutes(daySched(u, date)) / 60);
  return autoDailyTarget(a.projectId);
}
/** Does the person work on this project on that date? (their schedule + the project's days) */
const worksOnProject = (u, a, date) => !isOffDay(u, date) && (!a.days || a.days[weekday(date)]);
/** Sum of normal targets over the month's project days: all of them, and those not on approved leave. */
function monthWorkDays(u, month, a) {
  let work = 0, available = 0, workWeight = 0, availWeight = 0;
  for (let i = 1; i <= daysInMonth(month); i++) {
    const date = mDay(month, i);
    if (!worksOnProject(u, a, date)) continue;
    const w = baseTargetOn(u, a, date);
    work++; workWeight += w;
    if (!onApprovedLeave(u, date)) { available++; availWeight += w; }
  }
  return { work, available, workWeight, availWeight };
}
/** What the TEAM still needs this month as of the start of `ref`, and everyone's remaining normal targets from `ref` on.
 *  Team still needed = sum of members' monthly targets - everything done before `ref` (admin included when counted). */
let planMemo = null;
function teamPlan(pid, ref) {
  if (planMemo) { const k = pid + '|' + ref; if (!planMemo.has(k)) { planMemo.set(k, null); planMemo.set(k, teamPlanCalc(pid, ref)); } return planMemo.get(k); }
  return teamPlanCalc(pid, ref);
}
function teamPlanCalc(pid, ref) {
  const p = projectById(pid);
  const month = monthOf(ref), refDay = dayNum(month, ref), days = daysInMonth(month);
  let total = 0, doneBefore = 0, weight = 0, weightF = 0;
  const factor = {};
  for (const u of projectMembers(pid)) {
    const a = u.projects.find((x) => x.projectId === pid);
    total += monthlyTargetFor(u, a, month);
    let myDone = 0, myBase = 0, myDays = 0, myLeft = 0;
    for (let i = 1; i <= days; i++) {
      const date = mDay(month, i);
      const works = worksOnProject(u, a, date) && !onApprovedLeave(u, date);
      if (i < refDay) {
        const v = doneFor(u.username, pid, date) || 0; doneBefore += v;
        if (works) { myDone += v; myBase += baseTargetOn(u, a, date); myDays++; }
      } else if (works) myLeft += baseTargetOn(u, a, date);
    }
    // how this person is doing so far this month (done ÷ normal target), from 2 working days on: 0.5 – 2
    const f = myDays >= 2 && myBase > 0 ? Math.min(2, Math.max(0.5, myDone / myBase)) : 1;
    factor[u.username] = Math.round(f * 100) / 100;
    weight += myLeft; weightF += myLeft * f;
  }
  if (p?.includeAdmin) for (let i = 1; i < refDay; i++) doneBefore += adminDone(pid, mDay(month, i)) || 0;
  return { remaining: Math.max(0, total - doneBefore), weight, weightF, factor };
}
/** Target for one day. Off days, holidays, non-project days and approved leave are 0.
 *  The team's monthly target is shared out over the days that are left: if the team ends a day under target
 *  (or someone takes leave), the missing part is spread over EVERYONE's upcoming days, in proportion to each
 *  person's normal daily target – so the team still reaches its monthly target. Past days keep the target they
 *  had that morning; future days use today's plan. */
/** Hour projects (Rosor, Samih, Baba Gutter): a monthly hours target from a month on (e.g. January 2027) */
const hourTargetOn = (pr, u, month) => (pr?.billing === 'hour' && pr.hourTarget?.from && month >= pr.hourTarget.from ? pr.hourTarget.people?.[u.username] ?? pr.hourTarget.target ?? null : null);
const hoursOn = (u, pid, d) => db.hours[workKey(u.username, pid, d)] || 0;
/** { month: target hours, done: hours so far, today: hours still needed per working day – a short day moves to that person's next days } */
function hourPlan(u, a, date) {
  const month = monthOf(date), pr = projectById(a.projectId), target = hourTargetOn(pr, u, month); if (target == null) return null;
  const today = todayStr(), ref = date <= today ? date : monthOf(today) === month ? today : monthStart(month), refDay = dayNum(month, ref);
  let done = 0, before = 0, left = 0;
  for (let i = 1; i <= daysInMonth(month); i++) { const d = mDay(month, i), h = hoursOn(u, a.projectId, d); done += h;
    if (i < refDay) before += h; else if (worksOnProject(u, a, d) && !onApprovedLeave(u, d)) left++; }
  const works = worksOnProject(u, a, date) && !onApprovedLeave(u, date);
  return { month: target, done: Math.round(done * 100) / 100, today: works && left ? Math.ceil((Math.max(0, target - before) / left) * 2) / 2 : 0 };
}
function dailyTargetFor(u, a, date) {
  if (!worksOnProject(u, a, date) || onApprovedLeave(u, date)) return 0;
  const today = todayStr(), month = monthOf(date);
  const ref = date <= today ? date : monthOf(today) === month ? today : monthStart(month);
  if (perPersonOn(projectById(a.projectId), month)) { /* each person: what they still need ÷ their working days left – a short day moves to their own next days */
    const refDay = dayNum(month, ref); let doneBefore = 0, left = 0;
    for (let i = 1; i <= daysInMonth(month); i++) { const d = mDay(month, i);
      if (i < refDay) doneBefore += doneFor(u.username, a.projectId, d) || 0;
      else if (worksOnProject(u, a, d) && !onApprovedLeave(u, d)) left++; }
    const own = monthlyTargetFor(u, a, month), pr1 = projectById(a.projectId), unlock = doneBefore >= own ? bonusUnlockAt(pr1, month, Date.now(), u) : null;
    const need = Math.max(0, (unlock && unlock > own ? unlock : own) - doneBefore); /* own target first; once it's done, the push is toward the bonus unlock */
    const steady = mkBaseDaily(u, a, month); /* never lower than the steady pace – someone ahead keeps going (more bonus, team past 700) */
    return Math.max(steady, left ? ceilUp(need / left) : 0) + mkCover(u, pr1, date).extra;
  }
  const plan = teamPlan(a.projectId, ref);
  if (!plan.weight) return 0;
  const base = baseTargetOn(u, a, date);
  // Everyone keeps at least their normal target. When the team is behind, the extra needed is shared by how
  // each person is actually doing this month: someone ahead of target takes a bigger part, someone behind
  // (e.g. less work done) a smaller one – recalculated with every new entry.
  const extra = plan.remaining - plan.weight;
  if (extra <= 0) return ceilUp(base);
  const f = plan.factor?.[u.username] ?? 1;
  return ceilUp(base + (extra * base * f) / (plan.weightF || plan.weight));
}
/** Share of the project's fixed monthly target for people without a custom monthly target. */
function autoMonthlyShare(pid) {
  const p = projectById(pid);
  if (!p || p.teamMonthlyTarget == null) return null;
  let custom = 0, auto = 0;
  for (const u of projectMembers(pid)) {
    const a = u.projects.find((x) => x.projectId === pid);
    if (a.monthlyTarget != null) custom += a.monthlyTarget; else auto++;
  }
  return auto ? ceilUp(Math.max(0, p.teamMonthlyTarget - custom) / auto) : 0;
}
/** From a set month a project can switch to a fixed target for EACH person (no team split, no hidden goal). */
const perPersonOn = (pr, month) => !!(pr?.perPerson?.from && month >= pr.perPerson.from);
const teamMonthlyFor = (pr, month) => (perPersonOn(pr, month) ? null : pr?.teamMonthlyTarget ?? null);
const stretchFor = (pr, month) => (perPersonOn(pr, month) ? pr.perPerson.goal || null : pr?.stretchMonthlyTarget || null); /* per-person months: the team goal (everyone sees it) */
/** Markups today for one person: the big number on their home page, their month, pace, bonus, the team party. */
function markupsToday(u, now = Date.now()) {
  const pr = projectById('markups'); if (!pr) return null;
  const date = todayStr(now), month = monthOf(date); if (!perPersonOn(pr, month)) return null;
  const a = mkAsg(u, pr); if (!a) return null;
  const dim = daysInMonth(month), ref = dayNum(month, date);
  let done = 0, doneToday = 0, daysDone = 0, left = 0;
  for (let i = 1; i <= dim; i++) { const d = mDay(month, i), v = doneFor(u.username, pr.id, d) || 0, works = worksOnProject(u, a, d) && !onApprovedLeave(u, d);
    if (i < ref) { done += v; if (works) daysDone++; } else if (i === ref) { done += v; doneToday = v; if (works) left++; } else if (works) left++; }
  const target = monthlyTargetFor(u, a, month), unlock = bonusUnlockAt(pr, month, now, u), steady = mkBaseDaily(u, a, month);
  const works = worksOnProject(u, a, date) && !onApprovedLeave(u, date), cover = mkCover(u, pr, date);
  const today = works ? dailyTargetFor(u, a, date) : 0;
  const pace = daysDone ? (done - doneToday) / daysDone : steady, projected = Math.round(done + Math.max(pace, steady) * Math.max(0, left - (doneToday >= today ? 1 : 0)));
  const bonusEach = db.markupsBonus?.amount || 0, bonusNow = done >= unlock ? Math.max(0, done - target) * bonusEach : 0, bonusProj = projected >= unlock ? Math.max(0, projected - target) * bonusEach : 0;
  const expected = steady * daysDone, ahead = Math.round((done - doneToday) - expected);
  const team = projectMembers(pr.id).reduce((x, m) => x + (workForMonth(m, month).find((w) => w.projectId === pr.id)?.done || 0), 0) + (pr.includeAdmin ? adminMonthDone(pr.id, month) : 0);
  return { month, date, works, today, doneToday, steady, cover: cover.from, coverExtra: cover.extra, monthDone: done, target, unlock, bonusFrom: target, bonusEach, bonusNow, bonusProj, projected, ahead, daysLeft: left,
    forBonusPerDay: left ? Math.max(steady, ceilUp(Math.max(0, unlock - (done - doneToday)) / left)) : 0,
    party: { done: Math.round(team * 10) / 10, goal: pr.perPerson.goal || 700, must: pr.perPerson.must || null } };
}
/** Admin / owner: everyone's markups plan for a day – who is working, each daily number, the silent target, the party. */
function markupsPlan(date, now = Date.now()) {
  const pr = projectById('markups'); if (!pr) return null;
  const month = monthOf(date); if (!perPersonOn(pr, month)) return null;
  const people = projectMembers(pr.id).map((m) => { const a = mkAsg(m, pr), rec = db.attendance[`${m.username}|${date}`];
    const mw = workForMonth(m, month).find((w) => w.projectId === pr.id);
    const status = !worksOnProject(m, a, date) ? 'off' : onApprovedLeave(m, date) ? 'leave' : rec?.in ? (rec.out ? 'done' : 'in') : 'notin';
    return { username: m.username, name: m.name, status, shift: daySched(m, date), today: status === 'off' || status === 'leave' ? 0 : dailyTargetFor(m, a, date), doneToday: doneFor(m.username, pr.id, date) || 0,
      steady: mkBaseDaily(m, a, month), cover: mkCover(m, pr, date).extra, monthDone: mw?.done || 0, target: monthlyTargetFor(m, a, month), unlock: bonusUnlockAt(pr, month, now, m) }; });
  const silent = adminSilentTarget(pr, month), adminMonth = adminMonthDone(pr.id, month);
  const team = people.reduce((x, p2) => x + p2.monthDone, 0) + (pr.includeAdmin ? adminMonth : 0);
  const f = markupsForecast(month, now), projected = f ? f.people.reduce((x, p2) => x + p2.projected, 0) + (f.admin?.projected || 0) : null;
  return { date, month, people, admin: { name: findUser(adminProfileUser())?.name || 'Admin', silent, done: adminMonth, today: adminDone(pr.id, date) || 0 }, party: { done: Math.round(team * 10) / 10, goal: pr.perPerson.goal || 700, must: pr.perPerson.must || null }, projected };
}
/** Admin before the shift: who is working on markups today, and who covers someone on leave. Owner: alert when the team is heading below 700. */
async function markupsAlerts(now) {
  const pr = projectById('markups'); if (!pr) return 0;
  const date = todayStr(now), plan = markupsPlan(date, now); if (!plan) return 0;
  const lp = localParts(now, db.settings.timezone), mins = lp.minutes; let sent = 0;
  const admins = db.users.filter((u) => u.role === 'admin' && u.active !== false).map((u) => u.username), owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username);
  const working = plan.people.filter((p2) => p2.status !== 'off');
  const firstStart = Math.min(...working.map((p2) => { const [h, m] = String(p2.shift?.start || '09:00').split(':').map(Number); return h * 60 + m; }), 24 * 60);
  if (working.length && mins >= firstStart - 45 && mins < firstStart + 60) { // about 45 minutes before the first shift
    const away = working.filter((p2) => p2.status === 'leave'), here = working.filter((p2) => p2.status !== 'leave');
    const body = (away.length ? `🏖 On leave: ${away.map((p2) => p2.name).join(', ')} – their markups are split: ` : '✅ Everyone is working today: ') + here.map((p2) => `${p2.name} ${p2.today}${p2.cover ? ` (+${p2.cover})` : ''}`).join(' · ') + `. Team ${plan.party.done}/${plan.party.goal}.`;
    sent += await pushOnce(`mkday|${date}`, [...admins, ...owners], { title: away.length ? `⚠️ Markups today: ${away.length} on leave` : '🎯 Markups today', body, tag: 'mkday', url: '/#work' }, now);
  }
  const dayOfMonth = dayNum(plan.month, date);
  if (plan.projected != null && dayOfMonth >= 3 && mins >= 14 * 60 && plan.projected < plan.party.goal) {
    const short = plan.party.goal - plan.projected, away = plan.people.filter((p2) => p2.status === 'leave').map((p2) => p2.name);
    const behind = plan.people.filter((p2) => p2.status !== 'leave').map((p2) => ({ n: p2.name, g: p2.monthDone - p2.steady * Math.max(0, dayOfMonth - 1) })).filter((x) => x.g < -3).map((x) => `${x.n} ${Math.round(x.g)}`);
    sent += await pushOnce(`mkshort|${date}`, owners, { title: `⚠️ Markups on pace for ${plan.projected} – ${short} short of 700`, body: [away.length ? `On leave today: ${away.join(', ')}` : '', behind.length ? `Behind: ${behind.join(', ')}` : '', 'Give markups to a backup, or push someone extra.'].filter(Boolean).join(' · '), tag: 'mkshort', url: '/#owner' }, now);
  }
  return sent;
}
/** the admin's silent share of the team goal: goal − everyone's own targets (only owner / admin see it) */
/** the admin's silent share of the team goal: goal − everyone's bonus-unlock line (only owner / admin see it) */
const mkAsg = (u, pr) => u.projects?.find((x) => x.projectId === pr.id);
/** a person's own unlock line before the admin's shortfall is added (e.g. Gull 200) */
const unlockBaseFor = (pr, a) => a?.personUnlock ?? (a?.personTarget != null ? a.personTarget + Math.max(0, (pr.perPerson.unlock ?? pr.perPerson.target) - pr.perPerson.target) : pr.perPerson.unlock ?? pr.perPerson.target);
/** working days of the month for the person on the project, and how many are approved leave */
function mkDays(u, a, month) { let work = 0, leave = 0; for (let i = 1; i <= daysInMonth(month); i++) { const d = mDay(month, i); if (!worksOnProject(u, a, d)) continue; work++; if (onApprovedLeave(u, d)) leave++; } return { work, leave }; }
/** the person's steady daily number (own target ÷ working days) – the daily target never goes below it */
const mkBaseDaily = (u, a, month) => { const pr = projectById(a.projectId), own = a.personTarget ?? pr.perPerson.target, { work } = mkDays(u, a, month); return work ? ceilUp(own / work) : 0; };
/** someone on leave today: their daily number is split between the others working today */
function mkCover(u, pr, date) {
  const month = monthOf(date), team = projectMembers(pr.id), out = [];
  const here = team.filter((m) => { const a = mkAsg(m, pr); return a && worksOnProject(m, a, date) && !onApprovedLeave(m, date); });
  if (!here.some((m) => m.username === u.username)) return { extra: 0, from: [] };
  let extra = 0;
  for (const m of team) { const a = mkAsg(m, pr); if (!a || !worksOnProject(m, a, date) || !onApprovedLeave(m, date)) continue; const share = mkBaseDaily(m, a, month) / here.length; extra += share; out.push({ name: m.name, share: Math.round(share * 10) / 10 }); }
  return { extra: Math.ceil(extra), from: out };
}
const adminSilentTarget = (pr, month) => { if (!perPersonOn(pr, month) || !pr.perPerson.goal) return null; return Math.max(0, pr.perPerson.goal - projectMembers(pr.id).reduce((x, m) => x + unlockBaseFor(pr, mkAsg(m, pr)), 0)); };
/** Where the bonus unlocks for each person: from 175, going up slowly when the admin is behind his silent pace
 *  (his shortfall so far is shared by the team). The bonus, once unlocked, is paid for every markup above 150. */
function bonusUnlockAt(pr, month, now = Date.now(), u = null) {
  if (!perPersonOn(pr, month)) return null;
  const a = u ? mkAsg(u, pr) : null, base = a ? unlockBaseFor(pr, a) : pr.perPerson.unlock ?? pr.perPerson.target, silent = adminSilentTarget(pr, month), team = projectMembers(pr.id);
  if (!silent || !team.length) return base;
  const today = todayStr(now), dim = daysInMonth(month); let all = 0, passed = 0;
  for (let i = 1; i <= dim; i++) { const d = mDay(month, i); if (!team.some((u) => worksOnProject(u, u.projects.find((a) => a.projectId === pr.id), d))) continue; all++; if (d < today) passed++; }
  const expected = all ? silent * (monthOf(today) > month ? 1 : passed / all) : 0;
  const behind = Math.max(0, expected - adminMonthDoneBefore(pr.id, month, today));
  return base + Math.ceil(behind / team.length);
}
const adminMonthDoneBefore = (pid, month, today) => { let t = 0; for (let i = 1; i <= daysInMonth(month); i++) { const d = mDay(month, i); if (d < today || monthOf(today) > month) t += adminDone(pid, d) || 0; } return t; };
function monthlyTargetFor(u, a, month) {
  const pr0 = projectById(a.projectId);
  if (perPersonOn(pr0, month)) return a.personTarget ?? pr0.perPerson.target; /* e.g. Markups from January 2027: Gull 175, Usman 150, Hamza 125 – leave does not lower it (the other days make up for it) */
  if (a.monthlyTarget != null) return a.monthlyTarget;
  const share = autoMonthlyShare(a.projectId);
  if (share != null) return share;
  // leave days still count here, so the month's total does not drop when leave is taken
  return ceilUp(monthWorkDays(u, month, a).workWeight);
}
const userAssignments = (u) => (u.projects || []).filter((a) => projectById(a.projectId));
/* Shared work: markups done together by several people. The admin types each person's OWN (solo) count;
 * shared markups are entered once in "Shared work" and each person's part is ADDED on top:
 * Usman typed 3, Gull typed 2, 12 shared equally -> Usman 3 + 6 = 9, Gull 2 + 6 = 8, team 3 + 2 + 12 = 17. */
const sharedKey = (pid, date) => `${pid}|${date}`;
const sharedFor = (pid, date) => db.shared[sharedKey(pid, date)] || [];
function sharedShare(username, pid, date) {
  let sum = 0;
  for (const e of sharedFor(pid, date)) for (const p of e.people) if (p.username === username) sum += p.share;
  return sum;
}
/** Shared markups the person worked on, and the part of them credited to their partners. */
function sharedFull(username, pid, date) {
  let full = 0, partners = 0;
  for (const e of sharedFor(pid, date)) {
    const me = e.people.find((p) => p.username === username);
    if (me) { full += e.count; partners += e.count - me.share; }
  }
  return { full, partners };
}
/** Person's credited total for a day = own (typed) count + their part of shared work. */
function doneFor(username, pid, date) {
  const v = db.work[workKey(username, pid, date)];
  const share = sharedShare(username, pid, date);
  if (v == null && !share) return null;
  return Math.round(((v || 0) + share) * 100) / 100;
}
/** Validate shared entries; empty shares are split equally (2 decimals). */
function validShared(list, pid) {
  if (!Array.isArray(list)) bad('Bad shared work');
  return list.filter((e) => Number(e.count) > 0).map((e) => {
    const count = Number(e.count);
    if (!Number.isFinite(count) || count > 100000) bad('Bad shared count');
    const people = (Array.isArray(e.people) ? e.people : []).filter((p) => {
      if (p.username === ADMIN_KEY) return true; // the admin can share work too
      const u = findUser(p.username);
      return u && u.role === 'user' && (u.projects || []).some((a) => a.projectId === pid);
    });
    const seen = new Set(); const uniq = people.filter((p) => !seen.has(p.username) && seen.add(p.username));
    if (uniq.length < 2) bad('Shared work needs at least 2 people');
    const custom = uniq.some((p) => p.share !== undefined && p.share !== null && p.share !== '');
    let out;
    if (custom) {
      out = uniq.map((p) => ({ username: p.username, share: Number(p.share) || 0 }));
      if (out.some((p) => p.share < 0)) bad('Shares cannot be negative');
      const sum = out.reduce((x, p) => x + p.share, 0);
      if (Math.abs(sum - count) > 0.011) bad(`Shares add up to ${Math.round(sum * 100) / 100} but ${count} were shared`);
    } else {
      const each = Math.floor((count / uniq.length) * 100) / 100;
      out = uniq.map((p) => ({ username: p.username, share: each }));
      out[0].share = Math.round((count - each * (uniq.length - 1)) * 100) / 100; // rounding remainder to the first person
    }
    return { count, split: custom ? 'custom' : 'equal', people: out };
  });
}

/** Markups the admin recorded for themselves on a project. */
const ADMIN_KEY = 'admin';
/** Admin's own count for a day + the admin's part of shared work. */
function adminDone(pid, date) {
  const v = db.work[workKey(ADMIN_KEY, pid, date)]; const share = sharedShare(ADMIN_KEY, pid, date);
  if (v == null && !share) return null;
  return Math.round(((v || 0) + share) * 100) / 100;
}
function adminMonthDone(pid, month) {
  let sum = 0;
  for (let i = 1; i <= daysInMonth(month); i++) sum += adminDone(pid, mDay(month, i)) || 0;
  return Math.round(sum * 100) / 100;
}
/** Team's credited total and target for a project on a day. */
function teamDay(pid, date) {
  const p = projectById(pid);
  let done = 0, target = 0;
  for (const u of projectMembers(pid)) {
    const a = u.projects.find((x) => x.projectId === pid);
    done += doneFor(u.username, pid, date) || 0;
    target += dailyTargetFor(u, a, date);
  }
  if (p?.includeAdmin) done += adminDone(pid, date) || 0;
  return { done: Math.round(done * 100) / 100, target };
}
function workForDay(u, date, detail = false) {
  return userAssignments(u).map((a) => {
    const p = projectById(a.projectId);
    const done = doneFor(u.username, a.projectId, date);
    const w = { projectId: p.id, name: p.name, unit: p.unit, target: dailyTargetFor(u, a, date), done: done ?? null, hours: db.hours[workKey(u.username, p.id, date)] ?? null };
    const hp = hourPlan(u, a, date); if (hp) w.hourPlan = hp;
    if (detail) {
      const sf = sharedFull(u.username, p.id, date);
      w.typed = db.work[workKey(u.username, p.id, date)] ?? null;
      w.sharedFull = sf.full; w.partnerPart = 0; w.sharedPart = sharedShare(u.username, p.id, date);
      w.sharedWith = sharedFor(p.id, date).filter((e) => e.people.some((x) => x.username === u.username)).map((e) => ({
        count: e.count, share: e.people.find((x) => x.username === u.username).share,
        with: e.people.filter((x) => x.username !== u.username).map((x) => findUser(x.username)?.name || x.username),
      }));
      const t = teamDay(p.id, date);
      w.teamDone = t.done; w.teamTarget = t.target;
      w.updatedAt = db.workUpdated[sharedKey(p.id, date)] || null;
    }
    return w;
  });
}
function workForMonth(u, month) {
  return userAssignments(u).map((a) => {
    const p = projectById(a.projectId);
    let done = 0, hours = 0;
    for (let i = 1; i <= daysInMonth(month); i++) {
      const d = mDay(month, i);
      done += doneFor(u.username, a.projectId, d) || 0;
      hours += db.hours[workKey(u.username, a.projectId, d)] || 0;
    }
    done = Math.round(done * 100) / 100; hours = Math.round(hours * 60) / 60;
    const target = monthlyTargetFor(u, a, month);
    return { projectId: p.id, name: p.name, unit: p.unit, done, hours, target, percent: target ? Math.round((done / target) * 100) : null };
  });
}

/** Staff who have not punched in `alertAfterMinutes` after their shift started (and are not
 *  on leave / off / already handled by the admin). Used for the admin pop-up. */
function lateAlerts(now = Date.now()) {
  const after = (db.settings.alertAfterMinutes ?? 30) * 60000;
  const out = [];
  for (const u of db.users) {
    if (u.role !== 'user' || !u.active || noRules(u)) continue;
    const date = shiftDateFor(u, now);
    if (date < db.settings.startDate || (u.startDate && date < u.startDate) || isOffDay(u, date) || onApprovedLeave(u, date)) continue;
    const rec = db.attendance[recKey(u.username, date)];
    if (rec?.in || rec?.override) continue;
    const { start, end } = shiftBounds(u, date);
    if (now < start + after || now > end) continue;
    const st = db.alerts[recKey(u.username, date)];
    if (st?.done || (st?.snoozeUntil && st.snoozeUntil > now)) continue;
    const pending = db.leaves.find((l) => l.username === u.username && l.date === date && l.status === 'pending');
    out.push({ username: u.username, name: u.name, date, shiftStart: daySched(u, date).start, minutesLate: Math.floor((now - start) / 60000), pendingLeave: pending ? pending.reason : null });
  }
  return out;
}

/** Remind the admin to update daily work: someone is on shift now and today's numbers
 *  haven't been saved for workReminderMinutes (and the reminder isn't snoozed). */
function workReminder(now = Date.now()) {
  const every = (db.settings.workReminderMinutes ?? 60) * 60000;
  if (!every) return null;
  const working = [];
  for (const u of db.users) {
    if (u.role !== 'user' || !u.active || !userAssignments(u).length) continue;
    const date = shiftDateFor(u, now);
    const rec = db.attendance[recKey(u.username, date)];
    if (rec?.in && !rec.out) working.push({ name: u.name, date, since: rec.in });
  }
  if (!working.length) return null;
  const st = db.alerts['work|reminder'];
  if (st?.snoozeUntil > now) return null;
  const dates = [...new Set(working.map((w) => w.date))];
  let last = 0;
  for (const p of db.projects) for (const d of dates) last = Math.max(last, db.workUpdated[sharedKey(p.id, d)] || 0);
  const earliest = Math.min(...working.map((w) => w.since));
  if (now - Math.max(last, earliest) < every) return null; // updated recently, or shift just started
  return { lastUpdate: last || null, working: working.map((w) => w.name), date: dates[0] };
}

/** Staff still punched in OUT_ALERT_MIN after their shift ended (forgot to punch out). */
const OUT_ALERT_MIN = 60;
const AUTO_OUT_MIN = 10;
/** Metres between two points (haversine). */
function distM(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = Math.PI / 180, dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
/** Punch-in location check: within the office radius (+ up to 50 m for GPS accuracy). Returns what to store, or throws. */
function checkPunchLocation(u, body, what = 'in') {
  const o = db.settings.office;
  if (!o || o.lat == null || o.off || u.anyLocation || noRules(u)) return null;
  const lat = Number(body?.lat), lng = Number(body?.lng), acc = Math.max(0, Number(body?.accuracy) || 0);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) bad('Turn on location (GPS) and allow it for this app – you can only punch ' + what + ' at the office.');
  const d = distM(lat, lng, o.lat, o.lng), radius = Number(o.radiusM) || (Number(o.radiusFt) || 500) * 0.3048;
  if (d > radius + Math.min(acc, 50)) {
    const m = Math.round(d);
    bad(`You are about ${m >= 1000 ? (m / 1000).toFixed(1) + ' km' : m.toLocaleString('en-US') + ' meters'} from the office. Punch ${what} only works within ${Math.round(radius)} meters of the office.${acc > 50 ? ' (Your GPS is not exact right now – step outside or wait a few seconds and try again.)' : ''}`);
  }
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, acc: Math.round(acc), m: Math.round(d) };
}
/** Forgot to punch out: 10 min after the shift ends, punch out at the shift's end time (working days only). */
/* ---------- ☕ automatic breaks: punched in but away from the office ----------
 * Only staff with attendance rules who must punch at the office (not Gull / anyLocation, not noAttendance).
 * Away (2 readings outside, 90 s apart) → break starts. Back inside → break ends ("on work").
 * Break over 1 hour → punched out at the time the break started. They can punch in again when back.
 * App closed: no location for 30 min → a notification asks them to open the app; no answer in 15 min → break from the ask. */
const BREAK_MAX_MS = 3600000, LOC_ASK_MS = 30 * 60000, LOC_REPLY_MS = 15 * 60000;
const breakWatched = (u) => { const o = db.settings.office; return !!(o && o.lat != null && !o.off && u && u.role === 'user' && u.active !== false && !u.anyLocation && !noRules(u)); };
const openBreak = (rec) => { const x = (rec?.breaks || [])[(rec?.breaks || []).length - 1]; return x && !x.to ? x : null; };
/** break time inside [a, b] (ms) – not counted as work */
function breakMs(rec, a, b) { // overlapping breaks count once
  const iv = (rec?.breaks || []).map((x) => [Math.max(a, x.from), Math.min(b, x.to ?? b)]).filter(([f, e]) => e > f).sort((x, y) => x[0] - y[0]);
  let t = 0, cf = null, ce = null;
  for (const [f, e] of iv) { if (ce == null || f > ce) { if (ce != null) t += ce - cf; cf = f; ce = e; } else ce = Math.max(ce, e); }
  return ce == null ? t : t + ce - cf;
}
function startBreak(rec, at, why) { if (openBreak(rec)) return false; (rec.breaks = rec.breaks || []).push({ from: at, to: null, why }); if (rec.breaks.length > 60) rec.breaks.shift(); delete rec.awayAt; return true; }
function endBreak(rec, at) { const x = openBreak(rec); if (!x) return false; x.to = Math.max(x.from, at); return true; }
/** break longer than 1 hour → punch out at the break's start */
function breakTimeout(u, open, now) {
  const x = openBreak(open.rec); if (!x || now - x.from < BREAK_MAX_MS) return false;
  open.rec.out = Math.max(open.rec.in, x.from); x.to = now; x.autoOut = true; open.rec.breakOut = { from: x.from, at: now };
  try { autoShiftHours(u, open.date); } catch { /* */ }
  return true;
}
/** a location reading from the app while punched in */
function breakLocation(u, body, now) {
  const open = openRecord(u, now); if (!open || !breakWatched(u)) return { state: 'off' };
  const rec = open.rec;
  if (breakTimeout(u, open, now)) return { state: 'out', out: rec.out, date: open.date, changed: true };
  rec.seenAt = now; delete rec.askAt;
  const lat = Number(body?.lat), lng = Number(body?.lng), acc = Math.max(0, Number(body?.accuracy) || 0), o = db.settings.office;
  const st = () => { const b = openBreak(rec); return b ? { state: 'break', since: b.from } : { state: 'work' }; };
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || acc > 150) return { ...st(), weak: true }; // no GPS / too rough: change nothing
  const d = distM(lat, lng, o.lat, o.lng), radius = Number(o.radiusM) || (Number(o.radiusFt) || 500) * 0.3048, inside = d <= radius + Math.min(acc, 50);
  rec.lastLoc = { at: now, m: Math.round(d), acc: Math.round(acc) };
  let changed = false;
  if (inside) { delete rec.awayAt; changed = endBreak(rec, now); }
  else if (!openBreak(rec)) { if (!rec.awayAt) rec.awayAt = now; else if (now - rec.awayAt >= 90000) changed = startBreak(rec, rec.awayAt, 'away'); }
  return { ...st(), m: Math.round(d), changed };
}
/** every 5 minutes (timer): long breaks → punched out; closed app → ask for a location check */
async function breakWatch(now) {
  let sent = 0;
  for (const u of db.users) {
    if (!breakWatched(u)) continue;
    const open = openRecord(u, now); if (!open) continue;
    const rec = open.rec;
    if (breakTimeout(u, open, now)) {
      sent += await pushOnce(`brkout|${u.username}|${rec.in}|${rec.out}`, [u.username], { title: 'You were punched out', body: `Your break was over 1 hour, so you were punched out at ${fmtClock(rec.out)} (when the break started). Open the app to punch in again when you are back.`, tag: 'break', url: '/' }, now).catch(() => 0);
      const admins = db.users.filter((x) => (x.role === 'admin' || x.role === 'owner') && x.active !== false).map((x) => x.username);
      sent += await pushOnce(`brkoutA|${u.username}|${rec.in}|${rec.out}`, admins, { title: `${u.name}: auto punched out`, body: `Away from the office over 1 hour – punched out at ${fmtClock(rec.out)}.`, tag: 'break-' + u.username, url: '/' }, now).catch(() => 0);
      continue;
    }
    if (openBreak(rec)) continue;
    const seen = Math.max(rec.seenAt || 0, rec.in);
    if (rec.askAt && rec.askAt > seen && now - rec.askAt >= LOC_REPLY_MS) { startBreak(rec, rec.askAt, 'noreply'); delete rec.askAt; continue; }
    if (!rec.askAt && now - seen >= LOC_ASK_MS) {
      rec.askAt = now;
      sent += await pushOnce(`locask|${u.username}|${now}`, [u.username], { title: '📍 Are you at the office?', body: 'Open the app for a quick location check. No check in 15 minutes = break starts.', tag: 'loccheck', url: '/' }, now).catch(() => 0);
    }
  }
  return sent;
}
function autoPunchOut(now = Date.now()) {
  let n = 0;
  for (const u of db.users) {
    if (u.role !== 'user' || !u.active || noRules(u)) continue;
    for (const [k, r] of Object.entries(db.attendance)) {
      const [name, date] = k.split('|');
      if (name !== u.username || !r.in || r.out) continue;
      if (u.anyTime) { // works any time: close a forgotten punch after 12 hours (counted as 12 h)
        if (now - r.in >= (12 * 60 + AUTO_OUT_MIN) * 60000) { /* any age: old forgotten punches are closed too */ r.out = r.in + 12 * 3600000; r.autoOut = true; if (!r.note) r.note = 'Auto punch-out after 12 hours'; n++; }
        continue;
      }
      if (isOffDay(u, date)) continue;
      const { end } = shiftBounds(u, date);
      if (now < end + AUTO_OUT_MIN * 60000 || r.in >= end || now - r.in > 48 * 3600000) continue;
      r.out = end; r.autoOut = true;
      if (!r.note) r.note = 'Auto punch-out at shift end';
      n++;
    }
  }
  return n;
}
function punchOutAlerts(now = Date.now()) {
  const out = [];
  for (const u of db.users) {
    if (u.role !== 'user' || !u.active || noRules(u) || u.anyTime || u.noOutReminder) continue;
    for (const [k, r] of Object.entries(db.attendance)) {
      const [name, date] = k.split('|');
      if (name !== u.username || !r.in || r.out) continue;
      const { end } = shiftBounds(u, date);
      if (now < end + OUT_ALERT_MIN * 60000 || now - r.in > 36 * 3600000) continue;
      const st = db.alerts[k + '|out'];
      if (st?.done || (st?.snoozeUntil && st.snoozeUntil > now)) continue;
      out.push({ username: u.username, name: u.name, date, in: r.in, shiftEnd: daySched(u, date).end, shiftEndTs: end, minutesOver: Math.floor((now - end) / 60000) });
    }
  }
  return out;
}

/** Salary for a month: the owner's amount for that month if set (earlier months were different), else the normal salary. */
/** Monthly salary in effect on a date: u.salary now, u.pastSalaries lists earlier ones ({ before, salary }). */
function salaryOn(u, date) {
  const past = (u.pastSalaries || []).filter((x) => date < x.before).sort((a, b) => a.before.localeCompare(b.before));
  return past.length ? Number(past[0].salary) || 0 : Number(u.salary) || 0;
}
/** The month's full salary: the owner's amount for that month if set; if the salary changed during the month,
 *  each day counts at the salary of that day. */
const fullSalaryFor = (u, month) => {
  const v = db.salaryMonth?.[`${u.username}|${month}`];
  if (v != null) return Number(v);
  if (!u.pastSalaries?.length) return Number(u.salary) || 0;
  const dim = daysInMonth(month); let sum = 0;
  for (let i = 1; i <= dim; i++) sum += salaryOn(u, mDay(month, i));
  return Math.round((sum / dim) * 100) / 100;
};
/** Salary for the month. Someone who joins mid-month is paid per day from their start date to the month end
 *  (e.g. Ali Akbar: Rs 25,000 × 18 of 31 days in December); nothing for months before they started. */
const salaryFor = (u, month) => {
  const full = fullSalaryFor(u, month);
  if (!u.startDate) return full;
  const sm = monthOf(u.startDate);
  if (month < sm) return 0;
  if (month > sm) return full;
  const dim = daysInMonth(month);
  if (u.pastSalaries?.length && db.salaryMonth?.[`${u.username}|${month}`] == null) {
    let sum = 0; for (let i = dayNum(month, u.startDate); i <= dim; i++) sum += salaryOn(u, mDay(month, i));
    return Math.round((sum / dim) * 100) / 100;
  }
  return Math.round((full * (dim - dayNum(month, u.startDate) + 1)) / dim * 100) / 100;
};
/** Salary raises waiting for the owner/admin (due date reached). */
const dueRaises = (now = Date.now()) => db.users.filter((u) => u.active !== false && u.pendingRaise && todayStr(now) >= u.pendingRaise.from)
  .map((u) => ({ username: u.username, name: u.name, salary: u.pendingRaise.salary, from: u.pendingRaise.from, current: Number(u.salary) || 0, reason: u.pendingRaise.reason || '' }));

const HALF_DAY_RULE_FROM = '2026-12-01';
// from 1 Dec 2026: a late over the monthly limit cuts 1 hour of pay (it used to be a half day)
const LATE_HOUR_FROM = '2026-12-01';
/** For people on the short-time rule (Usman, Gull, Hamza) only time INSIDE the shift counts:
 *  punching in early or out late adds nothing. Others: the full punch time. */
function countedSpan(u, date, rec) {
  if (!u.minuteCut || isOffDay(u, date)) return { in: rec.in, out: rec.out, extra: 0 };
  const { start, end } = shiftBounds(u, date);
  const i = Math.max(rec.in, start), o = Math.max(i, Math.min(rec.out, end));
  return { in: i, out: o, extra: Math.round(((rec.out - rec.in) - (o - i)) / 60000) };
}
/** Compute every day of a month for a user + totals. */
function computeMonth(u, month, now = Date.now(), opts = {}) {
  const s = db.settings;
  const today = todayStr(now);
  const perDay = fullSalaryFor(u, month) / 30; // a day's pay is the same whether or not they joined mid-month
  const leaves = db.leaves.filter((l) => l.username === u.username && monthOf(l.date) === month);
  const days = [];
  const t = {
    present: 0, lates: 0, lateHalfDays: 0, lateHours: 0, lateHourCut: 0, halfDays: 0, absents: 0,
    paidLeaves: 0, unpaidLeaves: 0, offDays: 0, workedMinutes: 0, pendingLeaves: 0, shortMinutes: 0, earlyMinutes: 0, minuteCut: 0,
  };
  const nDays = daysInMonth(month);
  // one hourly rate for the month: salary ÷ all shift minutes of the month (working days, holidays not counted)
  let monthShiftMin = 0;
  if (u.minuteCut) for (let i = 1; i <= nDays; i++) { const dt = mDay(month, i); if (!isOffDay(u, dt)) monthShiftMin += shiftMinutes(daySched(u, dt)); }
  const perMinute = monthShiftMin ? salaryFor(u, month) / monthShiftMin : 0;
  for (let i = 1; i <= nDays; i++) {
    const date = mDay(month, i);
    const rec = db.attendance[recKey(u.username, date)] || null;
    const leave = leaves.find((l) => l.date === date && l.status !== 'rejected') ||
      leaves.find((l) => l.date === date) || null;
    const day = {
      date, weekday: weekday(date), in: rec?.in || null, out: rec?.out || null,
      note: rec?.note || '', override: rec?.override || null,
      leave: leave ? { id: leave.id, status: leave.status, reason: leave.reason } : null,
      holiday: holidayName(date), shift: { ...daySched(u, date) }, lateMinutes: 0, workedMinutes: 0, deduction: 0,
    };
    if (date < s.startDate || (u.startDate && date < u.startDate) || date > today) {
      day.status = date > today ? 'upcoming' : null;
      if (day.status) days.push(day);
      continue;
    }
    if (leave && leave.status === 'pending') t.pendingLeaves++;
    if (rec?.in && rec?.out) {
      const span = countedSpan(u, date, rec);
      if (u.anyTime && span.out - span.in > 12 * 3600000) { day.extraMinutes = Math.round((span.out - span.in - 12 * 3600000) / 60000); span.out = span.in + 12 * 3600000; } // one shift is never more than 12 hours
      const away = Math.round(breakMs(rec, span.in, span.out) / 60000); if (away) day.breakMinutes = away; // ☕ away from the office: not counted
      day.workedMinutes = Math.max(0, Math.round((span.out - span.in) / 60000) - away - (u.breakMinutes && span.out - span.in > u.breakMinutes * 120000 ? u.breakMinutes : 0)); // dinner break not counted
      if (span.extra) day.extraMinutes = span.extra; // time outside the shift – not counted
      t.workedMinutes += day.workedMinutes;
    }
    if (rec?.breaks?.length) day.breaks = rec.breaks.map((x) => ({ from: x.from, to: x.to, why: x.why, autoOut: !!x.autoOut, again: !!x.again }));
    if (rec?.in) {
      const { start } = shiftBounds(u, date);
      const diff = Math.floor((rec.in - start) / 60000);
      if (diff > s.graceMinutes) day.lateMinutes = diff;
    }
    const off = isOffDay(u, date);
    const approved = leave && leave.status === 'approved';
    let status;
    if (noRules(u) || u.anyTime) {
      // attendance rules don't apply (or works any time, paid by the hour): nothing is late, absent or cut
      day.lateMinutes = 0;
      status = rec?.in ? 'present' : off ? 'off' : 'free';
      if (status === 'present') t.present++; else if (status === 'off') t.offDays++;
      day.status = status;
      days.push(day);
      continue;
    }
    switch (rec?.override) {
      case 'present': status = 'present'; day.lateMinutes = 0; break;
      case 'halfday': status = 'halfday'; break;
      case 'absent': status = 'absent'; break;
      case 'leave': status = 'leave_paid'; break;
      case 'off': status = 'off'; break;
      default:
        if (rec?.in) {
          if (off) status = 'worked_off';
          // from 1 Dec 2026: worked less than half the shift (time inside the shift) = half day
          else if (rec.out && date >= HALF_DAY_RULE_FROM && day.workedMinutes < (shiftMinutes(daySched(u, date)) - (u.breakMinutes || 0)) / 2) { status = 'halfday'; day.halfReason = 'less than half the shift'; }
          else if (day.lateMinutes > 0) status = 'late';
          else status = 'present';
        } else if (approved) {
          status = t.paidLeaves < s.paidLeavesPerMonth ? 'leave_paid' : 'leave_unpaid';
        } else if (off) status = 'off';
        else if (date === today) status = 'pending';
        else status = 'absent';
    }
    if (status === 'late') {
      t.lates++;
      day.lateNumber = t.lates;
      if (t.lates > s.lateLimit) status = date >= LATE_HOUR_FROM ? 'late_hour' : 'late_half';
    }
    switch (status) {
      case 'present': case 'worked_off': t.present++; break;
      case 'late': t.present++; break;
      case 'late_hour': { // 1 hour of pay: the hourly rate (short-time people) or a day's pay ÷ that day's shift hours
        t.present++; t.lateHours++;
        const hr = perMinute ? perMinute * 60 : perDay / Math.max(1, shiftMinutes(daySched(u, date)) / 60);
        day.deduction = hr; day.lateHourCut = hr; t.lateHourCut += hr; break;
      }
      case 'late_half': t.present++; t.lateHalfDays++; t.halfDays++; day.deduction = perDay / 2; break;
      case 'halfday': t.present++; t.halfDays++; day.deduction = perDay / 2; break; // short-time people: replaced below by the actual time missed
      case 'leave_paid': t.paidLeaves++; break;
      case 'leave_unpaid': t.unpaidLeaves++; t.absents++; day.deduction = perDay; break;
      case 'absent': t.absents++; day.deduction = perDay; break;
      case 'off': t.offDays++; break;
      default: break;
    }
    // short time cut at the hourly rate (monthly salary ÷ the month's shift hours): minutes late in + minutes early out.
    // Not on half days (already cut), off days, or when there is no punch out. Staying later is not paid extra.
    if (u.minuteCut && rec?.in && rec?.out && (status === 'present' || status === 'late' || status === 'late_hour' || (status === 'halfday' && day.halfReason))) {
      const { start, end } = shiftBounds(u, date);
      const early = Math.max(0, Math.floor((end - rec.out) / 60000));
      day.earlyMinutes = early > s.graceMinutes ? early : 0;
      const brkIn = Math.round(breakMs(rec, Math.max(rec.in, start), Math.min(rec.out, end)) / 60000);
      const short = day.lateMinutes + day.earlyMinutes + brkIn;
      if (short > 0) {
        const shiftMin = Math.max(1, (end - start) / 60000);
        day.shortMinutes = short;
        day.minuteCut = perMinute * Math.min(short, shiftMin); // never more than that day's shift
        if (status === 'halfday') { day.minuteCut = Math.max(day.minuteCut, (perMinute * shiftMin) / 2); day.deduction = day.minuteCut; } // at least half the day's pay
        else day.deduction += day.minuteCut;
        t.shortMinutes += short; t.earlyMinutes += day.earlyMinutes; t.minuteCut += day.minuteCut;
      }
    }
    if (day.leave && status === 'absent' && day.leave.status === 'pending') day.note = day.note || 'Leave request pending';
    day.status = status;
    days.push(day);
  }
  let salary = salaryFor(u, month);
  let deduction = days.reduce((a, d) => a + d.deduction, 0);
  // paid by the hour (e.g. Ali Akbar): counted punch-in hours × monthly salary ÷ hours a month; never more than the monthly salary.
  // No late/absent cuts – missing time is simply not paid.
  let hourPay = null;
  if (u.hourly?.hoursPerMonth) {
    const full = fullSalaryFor(u, month), rate = full / u.hourly.hoursPerMonth, hours = t.workedMinutes / 60;
    const earned = u.hourly.noCap ? hours * rate : Math.min(full, hours * rate); // noCap: every hour is paid, even above the monthly hours
    hourPay = { rate: round2(rate), hours: round2(hours), hoursPerMonth: u.hourly.hoursPerMonth, earned: round2(earned), capped: !u.hourly.noCap && hours * rate > full, full };
    for (const d of days) d.deduction = 0;
    salary = earned; deduction = 0;
    // last month was paid in full before it ended (e.g. paid on 1 Jan, month ran to 3 Jan): the hours after the pay date are added here
    const paidLast = !opts.noCarry && (db.salaryPays?.[`${u.username}|${month}`] || []).find((x) => x.status === 'paid' && x.full && x.through);
    if (paidLast) {
      const pm = prevMonthOf(month), last = computeMonth(u, pm, now, { noCarry: true }), after = last.days.filter((d) => d.date > paidLast.through && d.workedMinutes > 0);
      const mins = after.reduce((a, d) => a + d.workedMinutes, 0);
      if (mins > 0) { const r0 = last.totals.hourPay?.rate || rate, amt = round2((mins / 60) * r0);
        hourPay.carry = { hours: round2(mins / 60), amount: amt, rate: r0, from: after[0].date, to: after[after.length - 1].date, month: pm, paidOn: paidLast.through };
        salary = round2(salary + amt); hourPay.earned = round2(hourPay.earned + amt); }
    }
  }
  // salary slip: the admin/owner can choose not to deduct some days (or all), and add a bonus
  const slip = db.slips?.[`${u.username}|${month}`] || {};
  let waived = 0;
  for (const d of days) if (d.deduction > 0 && (slip.waiveAll || (slip.waived || []).includes(d.date))) { d.waived = d.deduction; waived += d.deduction; d.deduction = 0; }
  deduction -= waived;
  const bonus = Math.max(0, Number(slip.bonus) || 0), extraBonus = Math.max(0, Number(slip.extra) || 0);
  return {
    month,
    user: publicUser(u),
    perDay: round2(perDay),
    totals: {
      ...t,
      paidLeavesAllowed: s.paidLeavesPerMonth,
      paidLeavesLeft: Math.max(0, s.paidLeavesPerMonth - t.paidLeaves),
      lateLimit: s.lateLimit,
      latesBeforeHalfDay: Math.max(0, s.lateLimit - t.lates),
      deductionDays: t.absents + t.halfDays * 0.5, minuteCut: round2(t.minuteCut), lateHourCut: round2(t.lateHourCut), hourlyRate: perMinute ? round2(perMinute * 60) : null,
      salary: round2(salary), deduction: round2(deduction), netSalary: round2(Math.max(0, salary - deduction) + bonus + extraBonus), hourPay,
      waived: round2(waived), waiveAll: !!slip.waiveAll, bonus: round2(bonus), bonusNote: slip.bonusNote || '', extraBonus: round2(extraBonus), extraNote: slip.extraNote || '', slipNote: slip.note || '', slipBy: slip.by || null, slipAt: slip.at || null,
    },
    work: workForMonth(u, month),
    days: days.map((d) => ({ ...d, work: d.status === 'upcoming' ? [] : workForDay(u, d.date), deduction: round2(d.deduction), ...(d.waived ? { waived: round2(d.waived) } : {}), statusLabel: STATUS_LABEL[d.status] || d.status })),
  };
}
const round2 = (n) => Math.round(n * 100) / 100;

function reportOut(r) {
  const pr = projectById(r.projectId);
  return { ...r, name: findUser(r.username)?.name || r.username, project: pr?.name || '?', unit: pr?.unit || '' };
}

/* ------------------------------------------------------------------ */
/* Phone / browser push notifications                                   */
/* ------------------------------------------------------------------ */
// Keys are created once and kept in the database, so nothing needs to be configured on the host.
function pushSetup() {
  if (!db.vapid) {
    const { publicKey, privateKey } = require('web-push').generateVAPIDKeys();
    db.vapid = { publicKey, privateKey };
  }
  if (!db.cronKey) db.cronKey = crypto.randomBytes(18).toString('hex');
  return db.vapid;
}
/** Send a notification to every registered phone/browser of the given users. */
/* ---------- notification log: every notification sent to anyone (only the owner can read it) ---------- */
const NOTIF_FILE = path.join(DATA_DIR, 'notif-log.json');
let notifMem = null;
const notifFile = () => { if (!notifMem) { try { notifMem = JSON.parse(fs.readFileSync(NOTIF_FILE, 'utf8')); } catch { notifMem = []; } } return notifMem; };
const notifLog = {
  // written on its own pool connection: notifications are often sent after the reply, when the request's connection is gone
  async add(rows) {
    if (!rows.length) return;
    if (DATABASE_URL) {
      const pool = getPool(); await tableReady;
      await pool.query(`INSERT INTO notif_log (id, username, title, body, tag, url, at, devices) SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::bigint[], $8::int[])`,
        [rows.map((r) => r.id), rows.map((r) => r.username), rows.map((r) => r.title), rows.map((r) => r.body), rows.map((r) => r.tag), rows.map((r) => r.url), rows.map((r) => r.at), rows.map((r) => r.devices)]);
      if (Math.random() < 0.02) await pool.query('DELETE FROM notif_log WHERE at < $1', [Date.now() - 90 * 86400000]);
      return;
    }
    const all = notifFile(); all.push(...rows.map((r) => ({ ...r, posted_at: null, posted_by: null })));
    if (all.length > 3000) all.splice(0, all.length - 3000);
    fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(NOTIF_FILE, JSON.stringify(all));
  },
  async list(username, limit = 150) {
    if (DATABASE_URL) {
      const r = username ? await chatQuery('SELECT * FROM notif_log WHERE username = $1 ORDER BY at DESC LIMIT $2', [username, limit]) : await chatQuery('SELECT * FROM notif_log ORDER BY at DESC LIMIT $1', [limit]);
      return r.rows.map((x) => ({ ...x, at: Number(x.at), posted_at: x.posted_at ? Number(x.posted_at) : null }));
    }
    return notifFile().filter((x) => !username || x.username === username).sort((a, b) => b.at - a.at).slice(0, limit);
  },
  async get(id) {
    if (DATABASE_URL) { const r = await chatQuery('SELECT * FROM notif_log WHERE id = $1', [id]); return r.rows[0] || null; }
    return notifFile().find((x) => x.id === id) || null;
  },
  async markPosted(id, by, at) {
    if (DATABASE_URL) { await chatQuery('UPDATE notif_log SET posted_at = $2, posted_by = $3 WHERE id = $1', [id, at, by]); return; }
    const x = notifFile().find((y) => y.id === id); if (x) { x.posted_at = at; x.posted_by = by; fs.writeFileSync(NOTIF_FILE, JSON.stringify(notifFile())); }
  },
};
async function pushTo(usernames, payload) {
  const sentTo = {};
  try { return await pushSend(usernames, payload, sentTo); }
  finally {
    // remember who got what (also when their phone has notifications off: devices = 0)
    const at = Date.now();
    notifLog.add([...new Set(usernames)].filter((u) => findUser(u)).map((u) => ({ id: crypto.randomBytes(8).toString('hex'), username: u, title: String(payload.title || '').slice(0, 200), body: String(payload.body || '').slice(0, 500), tag: payload.tag || null, url: payload.url || null, at, devices: sentTo[u] || 0 })))
      .catch((e) => console.error('notification log failed:', e.message));
  }
}
async function pushSend(usernames, payload, sentTo) {
  if (!db.vapid || !db.pushSubs?.length) return 0;
  const webpush = require('web-push');
  const want = new Set(usernames);
  const subs = db.pushSubs.filter((x) => want.has(x.username));
  const dead = new Set();
  let sent = 0;
  await Promise.allSettled(subs.map(async (x) => {
    try {
      await webpush.sendNotification({ endpoint: x.endpoint, keys: x.keys }, JSON.stringify(payload), {
        vapidDetails: { subject: 'mailto:attendance-portal@example.com', publicKey: db.vapid.publicKey, privateKey: db.vapid.privateKey },
        TTL: 3600, urgency: 'high', timeout: 8000,
      });
      sent++; sentTo[x.username] = (sentTo[x.username] || 0) + 1;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) dead.add(x.endpoint); // phone unsubscribed / app removed
      else console.error('push failed:', e.statusCode || e.message);
    }
  }));
  if (dead.size) db.pushSubs = db.pushSubs.filter((x) => !dead.has(x.endpoint));
  return sent;
}
/** Send notifications without making the person wait: after the reply on Vercel (waitUntil), in the background elsewhere. */
function pushLater(usernames, payload) {
  const job = pushTo(usernames, payload).catch((e) => console.error('push failed:', e.message));
  try { const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.(); if (ctx?.waitUntil) ctx.waitUntil(job); } catch {}
  return job;
}
const adminNames = () => db.users.filter((u) => u.role === 'admin').map((u) => u.username);
/** Send once per key (the key encodes person/day/hour so the timer can run as often as it likes). */
async function pushOnce(key, usernames, payload, now) {
  if (db.pushLog[key]) return 0;
  db.pushLog[key] = now;
  return pushTo(usernames, payload);
}
/** Next shift that hasn't started yet (skips off days, holidays and approved leave). */
function nextShift(u, now = Date.now()) {
  const from = shiftDateFor(u, now);
  for (let i = 0; i <= 14; i++) {
    const date = addDays(from, i);
    if (date < db.settings.startDate || isOffDay(u, date) || onApprovedLeave(u, date)) continue;
    const { start, end } = shiftBounds(u, date);
    if (start > now) return { date, start, end };
  }
  return null;
}
/* ---------------- Office expenses ----------------
 * One-off entries live in db.expenses. Monthly repeating ones are templates in db.recurring; each month
 * up to now they appear as an entry (id "rec-<template>-<YYYY-MM>") that is unpaid until marked paid. */
const r2 = (n) => Math.round(n * 100) / 100;
const monthsBetween = (a, b) => { const out = []; let [y, m] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); while (y < y2 || (y === y2 && m <= m2)) { out.push(`${y}-${pad(m)}`); m++; if (m > 12) { m = 1; y++; } } return out; };
function allExpenses(now = Date.now()) {
  const cur = todayStr(now).slice(0, 7);
  const list = db.expenses.map((e) => ({ ...e, recurring: false }));
  for (const t of db.recurring) {
    const last = t.endMonth && t.endMonth < cur ? t.endMonth : cur;
    for (const mo of monthsBetween(t.startMonth, last)) {
      const paidAt = db.recurringPaid[`${t.id}|${mo}`] || null;
      list.push({ id: `rec-${t.id}-${mo}`, rid: t.id, recurring: true, name: t.name, category: t.category, amount: t.amount, date: `${mo}-${pad(Math.min(t.day || 1, calDays(mo)))}`, note: 'Every month', status: paidAt ? 'paid' : 'unpaid', paidAt, addedBy: t.addedBy, at: t.at });
    }
  }
  return list.map((e) => ({ ...e, addedByName: findUser(e.addedBy)?.name || e.addedBy }));
}
function expenseSummary(month, now = Date.now()) {
  const all = allExpenses(now);
  const inMonth = all.filter((e) => e.date.startsWith(month));
  const dues = all.filter((e) => e.status === 'unpaid');
  const olderDues = dues.filter((e) => e.date.slice(0, 7) < month);
  return {
    monthTotal: r2(inMonth.reduce((x, e) => x + e.amount, 0)),
    monthPaid: r2(inMonth.filter((e) => e.status === 'paid').reduce((x, e) => x + e.amount, 0)),
    monthUnpaid: r2(inMonth.filter((e) => e.status === 'unpaid').reduce((x, e) => x + e.amount, 0)),
    duesTotal: r2(dues.reduce((x, e) => x + e.amount, 0)), duesCount: dues.length,
    olderDuesTotal: r2(olderDues.reduce((x, e) => x + e.amount, 0)),
  };
}
/** Project income for a month (owner only): credited work x income per unit + fixed monthly income. */
/** Work week for a per-hour project: Rosor's week starts on Sunday, others (Samih, Baba Gutter) on Monday. */
const weekStartOf = (pr) => (pr.weekStart != null ? pr.weekStart : pr.id === 'rosor' ? 0 : 1);
function weekRange(pr, date) {
  const back = (weekday(date) - weekStartOf(pr) + 7) % 7;
  const from = addDays(date, -back);
  return { from, to: addDays(from, 6) };
}
/** Hours in the current work week, up to and including `date`. */
function weekHoursFor(username, pr, date) {
  const { from } = weekRange(pr, date);
  let h = 0; for (let d = from; d <= date; d = addDays(d, 1)) h += db.hours[workKey(username, pr.id, d)] || 0;
  return Math.round(h * 100) / 100;
}
/** Client rate per hour on a date: pr.incomePerHour is the current rate; pr.pastRates lists older ones
 *  ({ before: 'YYYY-MM-DD', incomePerHour }) – the rate that applied before that date. */
function hourRateOn(pr, date) {
  const past = (pr.pastRates || []).filter((x) => date < x.before).sort((a, b) => a.before.localeCompare(b.before));
  return past.length ? past[0].incomePerHour : pr.incomePerHour || 0;
}
/** Hours × the rate of each day, for some people on a project in a month. */
function hourIncome(pr, usernames, month) {
  let v = 0;
  for (let i = 1; i <= daysInMonth(month); i++) {
    const d = mDay(month, i), rate = hourRateOn(pr, d);
    for (const un of usernames) v += (db.hours[workKey(un, pr.id, d)] || 0) * rate;
  }
  return v;
}
/** First month the app has numbers for: the earliest month the owner typed figures for, or the counting start. */
function firstDataMonth() {
  const typed = Object.entries(db.monthFigures || {}).filter(([, f]) => f && Object.keys(f).length).map(([k]) => k).sort()[0];
  const st = (db.settings.startDate || '9999').slice(0, 7);
  return typed && typed < st ? typed : st;
}
function projectRevenue(pr, month) {
  let units = 0, hours = 0;
  for (const u of projectMembers(pr.id)) { const w = workForMonth(u, month).find((x) => x.projectId === pr.id); units += w?.done || 0; hours += w?.hours || 0; }
  if (pr.includeAdmin) units += adminMonthDone(pr.id, month);
  // whole-month figures entered by the owner (e.g. months before the portal) are added on top
  const mf = db.monthFigures[month]?.projects?.[pr.id];
  if (mf) { units += Number(mf.units) || 0; hours += Number(mf.hours) || 0; }
  let variable = pr.billing === 'hour'
    ? (pr.pastRates?.length ? hourIncome(pr, projectMembers(pr.id).map((u) => u.username), month) + (Number(mf?.hours) || 0) * hourRateOn(pr, monthEnd(month)) : hours * (pr.incomePerHour || 0))
    : units * (pr.incomePerUnit || 0);
  // prepaid weeks (e.g. Rosor 27 Dec – 2 Jan: 35 h fixed): those days earn their share of the prepaid hours, not the hours logged
  let prepaidHours = 0;
  if (pr.billing === 'hour') for (const pp of pr.prepaid || []) {
    const total = Math.round((Date.parse(pp.to) - Date.parse(pp.from)) / 864e5) + 1; if (!(total > 0)) continue;
    for (let i = 1; i <= daysInMonth(month); i++) {
      const d = mDay(month, i); if (d < pp.from || d > pp.to) continue;
      const rate = hourRateOn(pr, d), share = pp.hours / total;
      for (const u of projectMembers(pr.id)) variable -= (db.hours[workKey(u.username, pr.id, d)] || 0) * rate;
      variable += share * rate; prepaidHours += share;
    }
  }
  // fixed monthly income (e.g. Dispatch 40k) only counts once the owner ticks it as received (months before Dec 2026: counted)
  // not before the project's income starts (e.g. Ali's dispatch from Jan 2027) or before the app has any figures
  const fixed = (pr.incomeFrom && month < pr.incomeFrom) || month < firstDataMonth() ? 0 : pr.monthlyIncome || 0;
  const rec = db.fixedReceived?.[`${pr.id}|${month}`];
  const fixedReceived = fixed ? (rec != null ? !!rec : month < '2026-12') : false;
  return { units: r2(units), hours: Math.round(hours * 60) / 60, prepaidHours: Math.round(prepaidHours * 100) / 100, fixed, fixedReceived, revenue: r2(variable + (fixedReceived ? fixed : 0)), expected: r2(variable + fixed) };
}
/** Which dates may this person still change? Admin: this month. Owner: any past date. */
function editableFrom(me, now = Date.now()) {
  if (me.role === 'owner') return '2000-01-01';
  return monthStart(monthOf(todayStr(now)));
}
function assertEditable(me, date, now = Date.now()) {
  const from = editableFrom(me, now);
  if (date < from) bad('Only this month can be changed. Ask the owner to change an earlier month.');
  if (date > todayStr(now)) bad('That date is in the future.');
}

function nextMonthOf(month) { const [y, m] = month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`; }
/** Repeating salary splits (e.g. Raheel): each month from the plan's start gets its parts, with the same ids on every load. */
function fillSalaryPlans(state, now = Date.now()) {
  const cur = monthOf(localParts(now, state.settings?.timezone || 'Asia/Karachi').date);
  state.salaryPays = state.salaryPays || {};
  for (const [un, plan] of Object.entries(state.salaryPlans || {})) {
    if (!state.users.some((u) => u.username === un)) continue;
    for (let mo = plan.from, i = 0; mo <= cur && i < 120; mo = nextMonthOf(mo), i++) {
      const key = `${un}|${mo}`;
      if ((state.salaryPays[key] || []).length || (state.salaryPlanSkip || {})[key]) continue;
      state.salaryPays[key] = plan.parts.map((x, j) => ({
        id: crypto.createHash('md5').update(`plan|${key}|${j}`).digest('hex').slice(0, 12), amount: x.amount, payer: x.payer, note: x.note || '',
        status: 'due', paidAt: null, at: 0, ...(x.dueDay ? { dueDate: `${mo}-${pad(x.dueDay)}` } : x.dueDayNextMonth ? { dueDate: `${nextMonthOf(mo)}-${pad(x.dueDayNextMonth)}` } : {}) }));
    }
  }
}
/** Salary payments for a month: each person's net salary split into parts (who pays, paid or due). */
const CASH_FROM = '2026-12'; // from here, salaries count in the month they are paid (for the month before)
const workMonthFor = (payMonth) => (payMonth >= CASH_FROM ? prevMonthOf(payMonth) : payMonth);
/** From Jan 2027: at the start of each month, everyone's salary for last month appears as "due" (owner ticks it paid). */
function fillMonthlySalaries(now = Date.now()) {
  const cur = monthOf(todayStr(now));
  for (let mo = '2027-01', i = 0; mo <= cur && i < 120; mo = nextMonthOf(mo), i++) {
    const wm = prevMonthOf(mo);
    for (const u of db.users.filter((x) => (x.role === 'user' || x.role === 'admin') && x.active !== false)) {
      const key = `${u.username}|${mo}`;
      if ((db.salaryPays[key] || []).length || (db.salaryPlanSkip || {})[key] || db.salaryPlans?.[u.username]) continue;
      if (u.startDate && monthOf(u.startDate) > wm) continue;
      const net = u.role === 'user' ? computeMonth(u, wm, now).totals.netSalary : salaryFor(u, wm);
      if (!(net > 0)) continue;
      db.salaryPays[key] = [{ id: crypto.createHash('md5').update(`auto|${key}`).digest('hex').slice(0, 12), amount: r2(net), payer: 'Owner', note: `Salary for ${wm}`, status: 'due', paidAt: null, at: 0 }];
    }
  }
}
function salaryPayments(month, now = Date.now()) {
  const people = db.users.filter((u) => u.role === 'user' || u.role === 'admin');
  const wm = workMonthFor(month);
  return people.map((u) => {
    const net = u.role === 'user' ? computeMonth(u, wm, now).totals.netSalary : salaryFor(u, wm);
    const parts = (db.salaryPays[`${u.username}|${month}`] || []).slice();
    const paid = r2(parts.filter((x) => x.status === 'paid').reduce((a, x) => a + x.amount, 0));
    const planned = r2(parts.reduce((a, x) => a + x.amount, 0));
    const unplanned = r2(Math.max(0, net - planned));
    const full = parts.some((x) => x.status === 'paid' && x.full); // the owner marked a payment as the full salary – nothing more due
    return { username: u.username, name: u.name, role: u.role === 'admin' ? 'admin' : 'staff', net, parts, paid, due: full ? 0 : r2(Math.max(0, net - paid)), planned, unplanned: full ? 0 : unplanned, ...(full ? { full: true } : {}) };
  }).filter((x) => x.parts.length); // only salaries the owner split / tracks (e.g. Raheel)
}
/** Day-by-day and per-person numbers for a project's chart (credited counts; shared work counted once). */
function projectChart(pr, month, now = Date.now(), showStretch = false) {
  const today = todayStr(now);
  const members = projectMembers(pr.id);
  const days = [];
  for (let i = 1; i <= daysInMonth(month); i++) {
    const date = mDay(month, i);
    if (date > today || date < db.settings.startDate) continue;
    const per = {};
    let total = 0, target = 0;
    for (const u of members) {
      const a = u.projects.find((x) => x.projectId === pr.id);
      const v = doneFor(u.username, pr.id, date) || 0;
      per[u.username] = v; total += v; target += dailyTargetFor(u, a, date);
    }
    const adm = adminDone(pr.id, date) || 0;
    if (pr.includeAdmin) total += adm;
    days.push({ date, per, admin: adm, total: Math.round(total * 100) / 100, target });
  }
  const people = members.map((u) => {
    const w = workForMonth(u, month).find((x) => x.projectId === pr.id);
    return { username: u.username, name: u.name, done: w.done, target: w.target };
  });
  const adminMonth = adminMonthDone(pr.id, month);
  const monthDone = Math.round((people.reduce((x, p2) => x + p2.done, 0) + (pr.includeAdmin ? adminMonth : 0)) * 100) / 100;
  let stretch = null;
  if ((showStretch || perPersonOn(pr, month)) && stretchFor(pr, month)) {
    // team per-day pace still needed to reach the hidden goal (working days left, from today)
    let daysLeft = 0;
    if (month === monthOf(today)) {
      for (let i = dayNum(month, today); i <= daysInMonth(month); i++) {
        const date = mDay(month, i);
        if (members.some((u) => { const a = u.projects.find((x) => x.projectId === pr.id); return worksOnProject(u, a, date) && !onApprovedLeave(u, date); })) daysLeft++;
      }
    }
    const left = Math.max(0, stretchFor(pr, month) - monthDone);
    const perUnlock = projectMembers(pr.id).some((m) => mkAsg(m, pr)?.personUnlock != null);
    stretch = { open: perPersonOn(pr, month), unlockAt: perUnlock ? null : bonusUnlockAt(pr, month, now), bonusFrom: perUnlock ? null : pr.perPerson?.bonusFrom ?? null, party: !!pr.perPerson?.party, must: pr.perPerson?.must || null, target: stretchFor(pr, month), left, daysLeft, perDay: daysLeft ? Math.ceil(left / daysLeft) : null };
  }
  return {
    stretch,
    project: { id: pr.id, name: pr.name, unit: pr.unit, teamDailyTarget: pr.teamDailyTarget, includeAdmin: pr.includeAdmin },
    month, today, days, people, adminMonth,
    monthDone,
    // which days the team works this month (off days and holidays excluded) – for an honest month-end estimate
    workDays: Array.from({ length: daysInMonth(month) }, (_, i) => { const date = mDay(month, i + 1); return members.some((u) => worksOnProject(u, u.projects.find((x) => x.projectId === pr.id), date)); }),
    holidays: db.settings.holidays.filter((h) => monthOf(h.date) === month), dates: monthDates(month),
    monthTarget: teamMonthlyFor(pr, month) ?? Math.round(people.reduce((x, p2) => x + p2.target, 0)),
  };
}
/** Staff whose shift starts within adminPreShiftMinutes (or has just started), not on leave/off,
 *  not punched in, and not handled/snoozed by the admin. After alertAfterMinutes the late alert takes over. */
function startingSoon(now = Date.now()) {
  const within = (db.settings.adminPreShiftMinutes ?? 10) * 60000;
  const after = (db.settings.alertAfterMinutes ?? 30) * 60000;
  if (!within) return [];
  const out = [];
  for (const u of db.users) {
    if (u.role !== 'user' || !u.active || noRules(u)) continue;
    const dates = new Set([shiftDateFor(u, now)]);
    const nx = nextShift(u, now); if (nx) dates.add(nx.date);
    for (const date of dates) {
      if (quietDay(u, date)) continue;
      const { start } = shiftBounds(u, date);
      if (now < start - within || now >= start + after) continue;
      const rec = db.attendance[recKey(u.username, date)];
      if (rec?.in || rec?.override) continue; // already punched in early
      const st = db.alerts[recKey(u.username, date) + '|pre'];
      if (st?.done || (st?.snoozeUntil && st.snoozeUntil > now) || db.alerts[recKey(u.username, date)]?.done) continue;
      out.push({ username: u.username, name: u.name, date, start, shiftStart: daySched(u, date).start, minutes: Math.round((start - now) / 60000), snoozeUntil: st?.snoozeUntil || 0 });
    }
  }
  return out;
}
/** Staff member is not to be disturbed that day: off day, holiday, approved leave, not started yet. */
/** Attendance rules (punch in/out, late, absent, leave limits, salary cuts) switched off for this person? */
const noRules = (u) => !!u?.noAttendance;
const quietDay = (u, date) => noRules(u) || !!u.anyTime || date < db.settings.startDate || (u.startDate && date < u.startDate) || isOffDay(u, date) || onApprovedLeave(u, date);

/** Timed notifications. Called every few minutes by an outside timer (see Settings → Notifications). */
/** Ongoing side deals ending soon: 15 days, 5 days and on the end date (owner only, from 9 am). */
function dealsDue(now = Date.now()) {
  const today = todayStr(now);
  return (db.sideDeals || []).filter((d) => d.status === 'open' && d.end).map((d) => {
    const left = Math.round((Date.parse(d.end) - Date.parse(today)) / 86400000);
    return { d, left, step: left === 15 ? 15 : left === 5 ? 5 : left === 0 ? 0 : left < 0 ? -1 : null };
  }).filter((x) => x.step !== null);
}
async function dealReminders(now) {
  const owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username);
  if (!owners.length || localParts(now, db.settings.timezone).minutes < 9 * 60) return 0;
  let sent = 0;
  for (const { d, left, step } of dealsDue(now)) {
    if (step < 0) continue;
    const out = dealOut(d);
    const what = d.type === 'investment' ? `Expected back ${Math.round(out.inAmount).toLocaleString('en-PK')}` : `Profit ${Math.round(out.profit).toLocaleString('en-PK')}`;
    sent += await pushOnce(`deal|${d.id}|${d.end}|${step}`, owners, {
      title: step === 0 ? `⏰ Today: ${d.title} ends` : `📅 ${d.title} ends in ${left} days`,
      body: `${what} · end date ${d.end}. Mark it finished when the money is in.`, tag: `deal-${d.id}`, url: '/#owner/deals', important: step === 0 }, now);
  }
  return sent;
}
/* ---------- data protection: important data is backed up every day; low-priority data is trimmed only if space runs low ---------- */
const BACKUP_DAYS = 60;
const STORE_LIMIT = 500 * 1024 * 1024, STORE_GUARD = 0.8;
/** The important part of the record (work, attendance, money, deals, loans, settings) – no login sessions. */
const importantCopy = () => { const { sessions, pushLog, hookRate, ...rest } = cur(); void sessions; void pushLog; void hookRate; return rest; };
async function dailyBackup(now) {
  const day = todayStr(now);
  if (DATABASE_URL) {
    const pool = getPool(); await tableReady;
    const has = await pool.query('SELECT 1 FROM state_backups WHERE day = $1', [day]);
    if (has.rows.length) return false;
    await pool.query('INSERT INTO state_backups (day, data, at) VALUES ($1, $2, $3) ON CONFLICT (day) DO NOTHING', [day, JSON.stringify(importantCopy()), now]);
    await pool.query('DELETE FROM state_backups WHERE day < $1', [addDays(day, -BACKUP_DAYS)]);
    return true;
  }
  const dir = path.join(DATA_DIR, 'backups'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `atlas-${day}.json`); if (fs.existsSync(f)) return false;
  fs.writeFileSync(f, JSON.stringify(importantCopy()));
  for (const x of fs.readdirSync(dir)) if (x < `atlas-${addDays(day, -BACKUP_DAYS)}.json`) fs.unlinkSync(path.join(dir, x));
  return true;
}
/** If the database is over 80% full, free space from LOW-priority data only (never work / money / backups). */
async function spaceGuard(now) {
  if (!DATABASE_URL) return null;
  const pool = getPool(); await tableReady;
  const size = async () => Number((await pool.query('SELECT pg_database_size(current_database()) AS n')).rows[0].n);
  let used = await size();
  if (used < STORE_LIMIT * STORE_GUARD) return { used, trimmed: [] };
  const steps = [
    ['chat pictures & voice older than 7 days', "UPDATE chat_messages SET image = NULL, image_purged = true WHERE image IS NOT NULL AND created_at < $1", now - 7 * 864e5],
    ['notification history older than 14 days', 'DELETE FROM notif_log WHERE at < $1', now - 14 * 864e5],
    ['seen / delivered ticks older than 14 days', 'DELETE FROM chat_receipts WHERE at < $1', now - 14 * 864e5],
    ['voice room hand-shakes', 'DELETE FROM voice_signals WHERE at < $1', now - 3600e3],
    ['backups older than 30 days', 'DELETE FROM state_backups WHERE at < $1', now - 30 * 864e5],
    ['chat pictures & voice older than 1 day', "UPDATE chat_messages SET image = NULL, image_purged = true WHERE image IS NOT NULL AND created_at < $1", now - 864e5],
  ];
  const trimmed = [];
  for (const [label, sql, arg] of steps) {
    await pool.query(sql, [arg]); trimmed.push(label);
    used = await size(); if (used < STORE_LIMIT * (STORE_GUARD - 0.05)) break;
  }
  db.lastSpaceGuard = { at: now, trimmed };
  return { used, trimmed };
}
async function runNotifications(now = Date.now()) {
  const s = db.settings;
  try { autoFillHours(now); } catch (e) { console.error('auto hours:', e.message); }
  try { autoPunchOut(now); } catch (e) { console.error('auto punch-out:', e.message); }
  let brkSent = 0; try { brkSent = await breakWatch(now); } catch (e) { console.error('break watch:', e.message); }
  if (db.lastBackupDay !== todayStr(now)) {
    try { await dailyBackup(now); db.lastBackupDay = todayStr(now); await spaceGuard(now); } catch (e) { console.error('backup / space guard:', e.message); }
  }
  let sent = brkSent + await dealReminders(now).catch((e) => { console.error('deal reminders:', e.message); return 0; });
  sent += await loanReminders(now).catch((e) => { console.error('loan reminders:', e.message); return 0; });
  sent += await salaryPartReminders(now).catch((e) => { console.error('salary reminders:', e.message); return 0; });
  sent += await iOweReminders(now).catch((e) => { console.error('i-owe reminders:', e.message); return 0; });
  sent += await markupsAlerts(now).catch((e) => { console.error('markups alerts:', e.message); return 0; });
  sent += await planNotifications(now).catch((e) => { console.error('plan notifications:', e.message); return 0; });
  for (const u of db.users) {
    if (u.role !== 'user' || !u.active) continue;
    const date = shiftDateFor(u, now);
    if (quietDay(u, date)) continue; // nothing on leave / off days
    const { start, end } = shiftBounds(u, date);
    const rec = db.attendance[recKey(u.username, date)] || {};
    const id = `${u.username}|${date}`;
    const T = (ts) => fmtClock(ts);
    const preMin = u.preShiftMinutes ?? 15;
    if (!rec.in && now >= start - preMin * 60000 && now < start)
      sent += await pushOnce(`pre|${id}`, [u.username], { title: u.rulesNote ? `Be at your desk now – shift starts ${T(start)}` : 'Shift starts soon', body: u.rulesNote || `Your shift starts at ${T(start)}. Remember to punch in.`, tag: `pre-${date}`, url: '/' }, now);
    if (!rec.in && !rec.override && now >= start + (s.alertAfterMinutes ?? 30) * 60000 && now < end)
      sent += await pushOnce(`late|${id}`, [u.username], { title: "You haven't punched in", body: `Your shift started at ${T(start)}. Please punch in now.`, tag: `late-${date}`, url: '/' }, now);
    if (rec.in && !rec.out && now < end && s.hourlyReminder !== false) {
      const hour = Math.floor((now - start) / 3600000);
      const work = workForDay(u, date).filter((w) => w.target);
      if (hour >= 1 && work.length) {
        const body = work.map((w) => `${w.name}: ${w.done ?? 0} done, ${Math.max(0, Math.round((w.target - (w.done || 0)) * 100) / 100)} left of ${w.target}`).join(' · ');
        sent += await pushOnce(`hour|${id}|${hour}`, [u.username], { title: `${hour}h into your shift`, body, tag: 'hourly', url: '/' }, now);
      }
    }
    if (rec.in && !rec.out && now > end && !u.noOutReminder) {
      const q = Math.floor((now - end) / (15 * 60000));
      if (q <= 8) sent += await pushOnce(`out|${id}|${q}`, [u.username], { title: 'Your shift has ended', body: `Shift ended at ${T(end)}. Please punch out.`, tag: `out-${date}`, url: '/' }, now);
    }
  }
  // admin
  const admins = adminNames();
  for (const r of dueRaises(now))
    sent += await pushOnce(`raise|${r.username}|${r.from}`, [...new Set([...admins, ...db.users.filter((u) => u.role === 'owner').map((u) => u.username)])], { title: `${r.name}: 30 days completed`, body: `Approve his new salary (from ${r.from})? Open the dashboard.`, tag: `raise-${r.username}`, url: '/' }, now);
  for (const a of startingSoon(now))
    sent += await pushOnce(`apre|${a.username}|${a.date}|${a.snoozeUntil}`, admins, { title: a.minutes > 0 ? `${a.name}'s shift starts in ${a.minutes} min` : `${a.name}'s shift has started`, body: `Shift ${a.minutes > 0 ? 'starts' : 'started'} at ${fmtClock(a.start)}. Not punched in yet. Open to mark reminded / on leave.`, tag: `apre-${a.username}`, url: '/' }, now);
  for (const a of lateAlerts(now))
    sent += await pushOnce(`alate|${a.username}|${a.date}`, admins, { title: `${a.name} hasn't punched in`, body: `${a.minutesLate} min late (shift ${a.shiftStart}). Open to mark reminded or on leave.`, tag: `alate-${a.username}`, url: '/' }, now);
  for (const a of punchOutAlerts(now))
    sent += await pushOnce(`aout|${a.username}|${a.date}`, admins, { title: `${a.name} forgot to punch out`, body: `Shift ended ${a.shiftEnd}, still punched in.`, tag: `aout-${a.username}`, url: '/' }, now);
  const wr = workReminder(now);
  const every = (s.workReminderMinutes ?? 60) * 60000;
  if (wr && every && now - (db.pushLog.awork || 0) >= every) sent += await pushOnce(`awork|${now}`, admins, { title: 'Time to update daily work', body: `${wr.lastUpdate ? 'Last update ' + Math.floor((now - wr.lastUpdate) / 60000) + ' min ago' : 'Not updated yet'} · working: ${wr.working.join(', ')}`, tag: 'awork', url: '/' }, now);
  // forget old log entries
  for (const [k, t] of Object.entries(db.pushLog)) if (now - t > 3 * 86400000) delete db.pushLog[k];
  if (Object.keys(db.pushLog).some((k) => k.startsWith('awork|') && db.pushLog[k] === now)) db.pushLog.awork = now;
  db.lastCronRun = now;
  await chatStore.purgeImages(now - CHAT_IMAGE_DAYS * 86400000);
  return sent;
}
const fmtClock = (ts) => new Intl.DateTimeFormat('en-US', { timeZone: db.settings.timezone, hour: 'numeric', minute: '2-digit' }).format(ts);

/* ------------------------------------------------------------------ */
/* Group chat message store                                             */
/* Postgres table chat_messages (or data/chat.json without a database). */
/* Pictures are kept on the server for CHAT_IMAGE_DAYS; phones keep     */
/* their own copy in browser storage.                                   */
/* ------------------------------------------------------------------ */
const CHAT_IMAGE_DAYS = 30;
const CHAT_FILE = path.join(DATA_DIR, 'chat.json');
let chatMem = null;
function chatFile() {
  if (!chatMem) { try { chatMem = JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8')); } catch { chatMem = []; } }
  return chatMem;
}
const chatFileSave = () => { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(CHAT_FILE, JSON.stringify(chatMem)); };
const msgOut = (r) => ({ mentions: String(r.mentions || '').split(',').filter(Boolean), id: r.id, groupId: r.group_id, author: r.author, text: r.body, hasImage: !!r.has_image && !String(r.image_type || '').startsWith('audio/'), hasAudio: String(r.image_type || '').startsWith('audio/'), mediaType: r.image_type || null, imagePurged: !!r.image_purged, at: Number(r.created_at), reply: parseReply(r.reply), editedAt: r.edited_at ? Number(r.edited_at) : null,
  reactions: parseReacts(r.reactions), changedAt: r.changed_at ? Number(r.changed_at) : null });
function parseReacts(v) { if (!v) return {}; try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : {}; } catch { return {}; } }
function parseReply(v) { if (!v) return null; try { const o = JSON.parse(v); return o && o.id ? { ...o, authorName: displayName(o.author) } : null; } catch { return null; } }
/** Run a chat query on this request's own database connection when there is one (never a second one). */
async function chatQuery(sql, params) {
  const st = als.getStore();
  if (st?.client) return st.client.query(sql, params);
  const pool = getPool(); await tableReady;
  return pool.query(sql, params);
}
const chatStore = {
  async insert(m) {
    if (DATABASE_URL) {
      await chatQuery('INSERT INTO chat_messages (id, group_id, author, body, image, image_type, has_image, created_at, mentions, reply) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [m.id, m.groupId, m.author, m.text, m.image || null, m.imageType || null, !!m.image, m.at, (m.mentions || []).join(','), m.reply ? JSON.stringify(m.reply) : null]);
    } else {
      chatFile().push({ id: m.id, group_id: m.groupId, author: m.author, body: m.text, image: m.image ? m.image.toString('base64') : null, image_type: m.imageType || null, has_image: !!m.image, image_purged: false, created_at: m.at, mentions: (m.mentions || []).join(','), reply: m.reply ? JSON.stringify(m.reply) : null });
      chatFileSave();
    }
  },
  async list(gid, after = 0, limit = 200) {
    if (DATABASE_URL) {
      const r = after
        ? await chatQuery('SELECT id, group_id, author, body, has_image, image_type, image_purged, created_at, mentions, reply, edited_at, reactions, changed_at FROM chat_messages WHERE group_id = $1 AND (created_at > $2 OR edited_at > $2 OR changed_at > $2) ORDER BY created_at ASC LIMIT $3', [gid, after, limit])
        : await chatQuery('SELECT * FROM (SELECT id, group_id, author, body, has_image, image_type, image_purged, created_at, mentions, reply, edited_at, reactions, changed_at FROM chat_messages WHERE group_id = $1 ORDER BY created_at DESC LIMIT $2) t ORDER BY created_at ASC', [gid, limit]);
      return r.rows.map(msgOut);
    }
    const all = chatFile().filter((x) => x.group_id === gid && (x.created_at > after || (x.edited_at || 0) > after || (x.changed_at || 0) > after)).sort((a, b) => a.created_at - b.created_at);
    return (after ? all.slice(0, limit) : all.slice(-limit)).map(msgOut);
  },
  async edit(id, text, at) {
    if (DATABASE_URL) { await chatQuery('UPDATE chat_messages SET body = $2, edited_at = $3 WHERE id = $1', [id, text, at]); return; }
    const x = chatFile().find((y) => y.id === id); if (x) { x.body = text; x.edited_at = at; chatFileSave(); }
  },
  async react(id, reactions, at) {
    if (DATABASE_URL) { await chatQuery('UPDATE chat_messages SET reactions = $2, changed_at = $3 WHERE id = $1', [id, JSON.stringify(reactions), at]); return; }
    const x = chatFile().find((y) => y.id === id); if (x) { x.reactions = JSON.stringify(reactions); x.changed_at = at; chatFileSave(); }
  },
  async get(id) {
    if (DATABASE_URL) { const r = await chatQuery('SELECT id, group_id, author, body, image_type, has_image, created_at, reactions FROM chat_messages WHERE id = $1', [id]); return r.rows[0] || null; }
    return chatFile().find((y) => y.id === id) || null;
  },
  async image(id) {
    if (DATABASE_URL) {
      const r = await chatQuery('SELECT group_id, image, image_type, image_purged FROM chat_messages WHERE id = $1', [id]);
      const x = r.rows[0]; return x ? { groupId: x.group_id, data: x.image, type: x.image_type, purged: x.image_purged } : null;
    }
    const x = chatFile().find((y) => y.id === id);
    return x ? { groupId: x.group_id, data: x.image ? Buffer.from(x.image, 'base64') : null, type: x.image_type, purged: x.image_purged } : null;
  },
  async unread(gid, since, me) {
    if (DATABASE_URL) {
      const r = await chatQuery('SELECT count(*)::int AS n FROM chat_messages WHERE group_id = $1 AND created_at > $2 AND author <> $3', [gid, since, me]);
      return r.rows[0].n;
    }
    return chatFile().filter((x) => x.group_id === gid && x.created_at > since && x.author !== me).length;
  },
  /** Unread + unread-@mentions for many groups in ONE query: list = [{ gid, since }] -> { gid: { n, m } } */
  async unreadMany(list, me) {
    const out = {}; if (!list.length) return out;
    if (DATABASE_URL) {
      const r = await chatQuery(`SELECT c.group_id, count(*)::int AS n, count(*) FILTER (WHERE (',' || c.mentions || ',') LIKE $2)::int AS m
        FROM chat_messages c JOIN unnest($3::text[], $4::bigint[]) AS r(gid, since) ON c.group_id = r.gid AND c.created_at > r.since
        WHERE c.author <> $1 GROUP BY c.group_id`, [me, `%,${me},%`, list.map((x) => x.gid), list.map((x) => x.since)]);
      for (const x of r.rows) out[x.group_id] = { n: x.n, m: x.m };
      return out;
    }
    for (const { gid, since } of list) {
      const rows = chatFile().filter((x) => x.group_id === gid && x.created_at > since && x.author !== me);
      out[gid] = { n: rows.length, m: rows.filter((x) => String(x.mentions || '').split(',').includes(me)).length };
    }
    return out;
  },
  async unreadMentions(gid, since, me) {
    if (DATABASE_URL) {
      const r = await chatQuery("SELECT count(*)::int AS n FROM chat_messages WHERE group_id = $1 AND created_at > $2 AND author <> $3 AND (',' || mentions || ',') LIKE $4", [gid, since, me, `%,${me},%`]);
      return r.rows[0].n;
    }
    return chatFile().filter((x) => x.group_id === gid && x.created_at > since && x.author !== me && String(x.mentions || '').split(',').includes(me)).length;
  },
  async purgeImages(before) {
    if (DATABASE_URL) {
      await chatQuery('UPDATE chat_messages SET image = NULL, image_purged = true WHERE created_at < $1 AND image IS NOT NULL', [before]);
    } else {
      let ch = false;
      for (const x of chatFile()) if (x.created_at < before && x.image) { x.image = null; x.image_purged = true; ch = true; }
      if (ch) chatFileSave();
    }
  },
  async removeGroup(gid) {
    if (DATABASE_URL) await chatQuery('DELETE FROM chat_messages WHERE group_id = $1', [gid]);
    else { chatMem = chatFile().filter((x) => x.group_id !== gid); chatFileSave(); }
  },
};
// private (1-to-1) chats are only for the two people in them – not even the owner sees them
/* ------------------------------------------------------------------ */
/* Achievements: streaks, badges and an encouraging summary per staff   */
/* member. Worked out from the saved numbers every time (nothing extra  */
/* to keep in sync); only "already told them" badge ids are stored.     */
/* ------------------------------------------------------------------ */
const BADGES = [
  { id: 'contributor', icon: '🙌', name: 'Contributor', how: 'Your first work counted in the app' },
  { id: 'first_target', icon: '🎯', name: 'Target Hitter', how: 'Hit your daily target for the first time' },
  { id: 'fire5', icon: '🔥', name: 'On Fire', how: '5 working days in a row on target' },
  { id: 'fire10', icon: '🔥🔥', name: 'Blazing', how: '10 working days in a row on target' },
  { id: 'fire20', icon: '🔥🔥🔥', name: 'Unstoppable', how: '20 working days in a row on target' },
  { id: 'over150', icon: '🚀', name: 'Overachiever', how: '150% of your daily target in one day' },
  { id: 'pb', icon: '🏆', name: 'Personal Best', how: 'Beat your own best day' },
  { id: 'c100', icon: '💯', name: 'Century', how: '100 done in one month' },
  { id: 'c200', icon: '💎', name: 'Double Century', how: '200 done in one month' },
  { id: 'c300', icon: '👑', name: 'Triple Century', how: '300 done in one month' },
  { id: 'ontime10', icon: '🕘', name: 'Punctual', how: '10 shifts in a row on time' },
  { id: 'ontime', icon: '⏰', name: 'Always On Time', how: 'A full month with no late' },
  { id: 'teamplayer', icon: '🤝', name: 'Team Player', how: 'Most shared work in a month' },
  { id: 'multitask', icon: '🧩', name: 'Multi-Tasker', how: 'Worked on 2 or more projects in one month' },
  { id: 'star', icon: '⭐', name: 'Star of the Month', how: "Biggest share of the team's work in a month" },
  { id: 'teamgoal', icon: '🎊', name: 'Team Goal', how: 'Your team reached its monthly target' },
  { id: 'teamgold', icon: '🥇', name: 'Golden Team', how: 'Your team went far beyond its target' },
];
const ACH_DAYS = 120; // look back this far
/** The staff profile of the person who uses the admin login (same name, e.g. Raheel): the admin's own work
 *  is credited to it for streaks / badges / team board only – team totals and reports stay as they are. */
/** After a shift: if that day's only project is a per-hour project (e.g. Hamza's Sat/Sun dispatch),
 *  put the worked hours in for it – unless someone already typed hours for that day. */
/** Fixed weekly hours (e.g. Dispatch: 12 h every Sat & Sun, half Hamza / half Raheel) – filled in from the
 *  start of the month up to today. Hours the admin typed are never overwritten. */
function autoFillHours(now = Date.now()) {
  const today = todayStr(now);
  let changed = 0;
  for (const rule of db.autoHours || []) {
    const pr = projectById(rule.projectId); if (!pr) continue;
    const month = monthOf(today);
    for (let i = 1; i <= dayNum(month, today); i++) {
      const date = mDay(month, i);
      if (date < (db.settings.startDate || '') || !rule.days.includes(weekday(date))) continue;
      for (const [un, part] of Object.entries(rule.split)) {
        const u = findUser(un); if (!u || u.active === false) continue;
        const k = workKey(un, pr.id, date);
        if (db.hours[k] != null) continue; // already there (typed or filled before)
        let h = Math.round(rule.hoursPerDay * part * 60) / 60;
        if (rule.monthlyHours) { // never more than this person's share of the month (e.g. 48 h of 96)
          let used = 0; for (let j = 1; j <= daysInMonth(month); j++) used += db.hours[workKey(un, pr.id, mDay(month, j))] || 0;
          h = Math.max(0, Math.min(h, rule.monthlyHours * part - used));
          if (h <= 0) continue;
        }
        db.hours[k] = Math.round(h * 60) / 60;
        if (!db.hoursAuto) db.hoursAuto = {};
        db.hoursAuto[k] = 'rule';
        changed++;
      }
      if (changed) db.workUpdated[sharedKey(pr.id, date)] = now;
    }
  }
  return changed;
}
const autoRuleFor = (pid) => (db.autoHours || []).find((r) => r.projectId === pid);
function autoShiftHours(u, date) {
  const rec = db.attendance[recKey(u.username, date)];
  if (!rec?.in || !rec?.out || rec.out <= rec.in) return null;
  const today = userAssignments(u).filter((a) => worksOnProject(u, a, date));
  if (today.length !== 1) return null;
  const pr = projectById(today[0].projectId);
  if (pr?.billing !== 'hour' || autoRuleFor(pr.id)?.split?.[u.username] != null) return null; // people on a fixed weekly rule (Dispatch weekends) use the rule
  const k = workKey(u.username, pr.id, date);
  if (db.hours[k] != null && !db.hoursAuto?.[k]) return null; // typed by the admin: leave it
  const sp = countedSpan(u, date, rec);
  const brk = (u.breakMinutes && sp.out - sp.in > u.breakMinutes * 120000 ? u.breakMinutes * 60000 : 0) + breakMs(rec, sp.in, sp.out); // dinner break and ☕ away time not counted
  const h = Math.min(24, Math.round(((sp.out - sp.in - brk) / 3600000) * 4) / 4); // to the quarter hour
  db.hours[k] = h;
  if (!db.hoursAuto) db.hoursAuto = {};
  db.hoursAuto[k] = true;
  db.workUpdated[sharedKey(pr.id, date)] = Date.now();
  return { project: pr.name, hours: h };
}
function adminProfileUser() {
  const a = db.users.find((u) => u.role === 'admin'); if (!a) return null;
  const n = String(a.name || '').trim().toLowerCase();
  return db.users.find((u) => u.role === 'user' && u.active !== false && String(u.name || '').trim().toLowerCase() === n)?.username || null;
}
function achievementsAll(now = Date.now()) {
  planMemo = new Map();
  try {
    const today = todayStr(now), curMonth = monthOf(today);
    let from = addDays(today, -ACH_DAYS); if (db.settings.startDate && from < db.settings.startDate) from = db.settings.startDate;
    const staff = db.users.filter((u) => u.role === 'user' && u.active !== false);
    const adminAs = adminProfileUser();
    const out = {}, monthTotals = {}; // month -> { username: { done, shared } }
    for (const u of staff) {
      const earned = {}; const earn = (id, date) => { if (!earned[id]) earned[id] = date; };
      const as = userAssignments(u);
      let streak = 0, bestStreak = 0, bestDay = 0, workDays = 0, todayDone = 0, todayTarget = 0, workedHours = 0;
      const months = {};
      for (let d = from; d <= today; d = addDays(d, 1)) {
        let target = 0, done = 0, shared = 0;
        const mo = monthOf(d); const mt = (months[mo] = months[mo] || { done: 0, shared: 0, projects: new Set() });
        for (const a of as) {
          const perHour = projectById(a.projectId)?.billing === 'hour';
          // per-hour projects are measured in hours only (H); counts typed there are not markups (M)
          target += perHour ? 0 : dailyTargetFor(u, a, d);
          const v = perHour ? 0 : doneFor(u.username, a.projectId, d) || 0; done += v; shared += perHour ? 0 : sharedShare(u.username, a.projectId, d);
          const hrs = perHour ? db.hours[workKey(u.username, a.projectId, d)] || 0 : 0;
          if (hrs > 0) { mt.hours = (mt.hours || 0) + hrs; workedHours += hrs; }
          if (v > 0 || hrs > 0) mt.projects.add(a.projectId);
        }
        if (u.username === adminAs) for (const pr of db.projects) { if (pr.billing === 'hour') continue; const v = adminDone(pr.id, d) || 0; done += v; if (v > 0) mt.projects.add(pr.id); }
        mt.done += done; mt.shared += shared;
        const dayWork = done > 0 || workedHours > 0; workedHours = 0;
        if (dayWork) earn('contributor', d);
        if (d === today) { todayDone = done; todayTarget = target; }
        // projects without a daily target (tasks, hours …): a day with work counts as "on target",
        // a normal working day with nothing done breaks the streak; off days / leave never do
        const free = target <= 0;
        if (free && !dayWork) {
          const working = d < today && !onApprovedLeave(u, d) && as.some((a) => worksOnProject(u, a, d));
          if (working && workDays) { streak = 0; }
          continue;
        }
        const hit = free ? true : done >= target;
        if (d === today && !hit) continue; // today is not over yet
        workDays++;
        if (hit) { streak++; earn('first_target', d); } else streak = 0;
        bestStreak = Math.max(bestStreak, streak);
        if (streak >= 5) earn('fire5', d); if (streak >= 10) earn('fire10', d); if (streak >= 20) earn('fire20', d);
        if (!free && done >= 1.5 * target) earn('over150', d);
        if (workDays > 3 && bestDay > 0 && done > bestDay) earn('pb', d);
        bestDay = Math.max(bestDay, done);
      }
      for (const [mo, t] of Object.entries(months)) {
        t.done = Math.round(t.done * 100) / 100;
        if (t.done >= 100) earn('c100', mo); if (t.done >= 200) earn('c200', mo); if (t.done >= 300) earn('c300', mo);
        if (t.projects.size >= 2) earn('multitask', mo);
        delete t.projects;
        (monthTotals[mo] = monthTotals[mo] || {})[u.username] = t;
      }
      // on time: punched in without being late, shift after shift
      let ontime = 0, bestOntime = 0;
      if (!noRules(u)) {
        for (let mo = monthOf(from); mo <= curMonth; mo = nextMonth(mo)) {
          const cm = computeMonth(u, mo, now);
          for (const day of cm.days) {
            if (day.date < from || day.date > today) continue;
            if (day.status === 'present') { ontime++; if (ontime >= 10) earn('ontime10', day.date); }
            else if (['late', 'absent', 'halfday'].includes(day.status)) ontime = 0;
            bestOntime = Math.max(bestOntime, ontime);
          }
          if (mo < curMonth && cm.totals.present >= 5 && !cm.totals.lates && !cm.totals.absents) earn('ontime', mo);
        }
      }
      // team goals: the team reached its month target (and went far beyond it) in a month this person helped
      for (const a of as) {
        const pr = projectById(a.projectId); if (!pr || pr.billing === 'hour') continue;
        for (let mo = monthOf(from); mo <= curMonth; mo = nextMonth(mo)) {
          const members = projectMembers(pr.id); let teamDone = 0, mine = 0, minT = 0;
          for (const m of members) {
            const ma = m.projects.find((x) => x.projectId === pr.id); minT += monthlyTargetFor(m, ma, mo);
            for (let i = 1; i <= daysInMonth(mo); i++) { const v = doneFor(m.username, pr.id, mDay(mo, i)) || 0; teamDone += v; if (m.username === u.username) mine += v; }
          }
          if (u.username === adminAs) mine += adminMonthDone(pr.id, mo);
          if (pr.includeAdmin) teamDone += adminMonthDone(pr.id, mo);
          if (teamMonthlyFor(pr, mo) != null) minT = teamMonthlyFor(pr, mo);
          if (!mine || !minT) continue;
          if (teamDone >= minT) earn('teamgoal', mo);
          if (teamDone >= (stretchFor(pr, mo) || minT * 1.5)) earn('teamgold', mo);
        }
      }
      out[u.username] = { username: u.username, name: u.name, photoAt: u.photoAt || null, earned, streak, includesAdminWork: u.username === adminAs || undefined, monthHours: Math.round((months[curMonth]?.hours || 0) * 100) / 100, freeTarget: todayTarget <= 0, bestStreak, ontime, bestOntime, bestDay: Math.round(bestDay * 100) / 100, todayDone, todayTarget, monthDone: months[curMonth]?.done || 0 };
    }
    // star of the month / team player: finished months only (the current one is shown as "leading")
    for (const [mo, per] of Object.entries(monthTotals)) {
      const list = Object.entries(per);
      // 1 markup = 1 hour: both count the same for rank, share and star of the month
      const score = (t) => t.done + (t.hours || 0);
      const total = list.reduce((x, [, t]) => x + score(t), 0);
      const top = list.filter(([, t]) => score(t) > 0).sort((a, b) => score(b[1]) - score(a[1]))[0];
      const topShared = list.filter(([, t]) => t.shared > 0).sort((a, b) => b[1].shared - a[1].shared)[0];
      if (mo < curMonth) {
        if (top) out[top[0]].earned.star = out[top[0]].earned.star || mo;
        if (topShared) out[topShared[0]].earned.teamplayer = out[topShared[0]].earned.teamplayer || mo;
      } else {
        for (const [un, t] of list) out[un].monthShare = total ? Math.round((score(t) / total) * 1000) / 10 : 0;
        if (top) out[top[0]].leading = true;
      }
    }
    for (const o of Object.values(out)) {
      const earned = BADGES.filter((b) => o.earned[b.id]).map((b) => ({ ...b, at: o.earned[b.id] }));
      // people only SEE badges the owner has given them; the rest wait for his approval
      const given = awardedFor(o.username, earned);
      o.earnedAll = earned;
      o.badges = given.map((g) => { const b = BADGES.find((x) => x.id === g.id); return b ? { ...b, at: g.at, earnedAt: o.earned[b.id] || null } : null; }).filter(Boolean);
      const skipped = (db.badgeSkipped || {})[o.username] || [];
      o.waiting = earned.filter((b) => !o.badges.some((x) => x.id === b.id) && !skipped.includes(b.id));
      o.newest = o.badges.slice().sort((a, b) => (String(a.at) < String(b.at) ? 1 : -1))[0] || null;
      delete o.earned;
    }
    return out;
  } finally { planMemo = null; }
}
/** Post a message from `me` in the AGM Group (made with everyone the first time); the person it is about is @mentioned. */
async function postToAgm(me, text, aboutUser, now) {
  let g = agmGroup();
  if (!g) {
    g = { id: crypto.randomBytes(6).toString('hex'), name: 'AGM Group', photo: null, members: db.users.filter((u) => u.active !== false).map((u) => u.username), createdBy: me.username, at: now, lastAt: now, lastText: 'Group created', lastAuthor: me.username };
    db.chatGroups.push(g);
  }
  const mentions = aboutUser && g.members.includes(aboutUser) && aboutUser !== me.username ? [aboutUser] : [];
  const msg = { id: crypto.randomBytes(8).toString('hex'), groupId: g.id, author: me.username, text, image: null, imageType: null, at: now, mentions };
  await chatStore.insert(msg);
  g.lastAt = now; g.lastText = text.slice(0, 200); g.lastAuthor = me.username; db.chatRead[`${me.username}|${g.id}`] = now;
  if (mentions.length) pushLater(mentions, { title: `📣 ${me.name} mentioned you in ${g.name}`, body: text.slice(0, 160), tag: `mention-${msg.id}`, url: `/#chat/${g.id}`, gid: g.id, important: true });
  pushLater(g.members.filter((u) => u !== me.username && !mentions.includes(u)), { title: g.name, body: `${me.name}: ${text.slice(0, 120)}`, tag: `chat-${g.id}`, url: `/#chat/${g.id}`, gid: g.id });
  return g;
}
const badgeText = (name, b) => `🏅 Congratulations ${name}! 🎉\n${b.icon} ${b.name} — ${b.how}.\nShabash, keep it up! 👏`;
/** The company-wide group chat ("AGM Group"). */
const agmGroup = () => db.chatGroups.find((g) => !g.direct && /^\s*agm\b/i.test(g.name || ''));
/* Badges the owner has given. Everyone starts with none: every badge waits for the owner's approval. */
function awardedFor(un, earned) {
  const list = db.awardedBadges && db.awardedBadges[un];
  void earned;
  return Array.isArray(list) ? list : [];
}
function ensureBadgeInit(all) {
  if (!db.awardedBadges || typeof db.awardedBadges !== 'object') db.awardedBadges = {};
  for (const o of Object.values(all)) if (!Array.isArray(db.awardedBadges[o.username])) db.awardedBadges[o.username] = [];
}
const nextMonth = (mo) => { const [y, m] = mo.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`; };
/** After counts change: tell people about badges they just earned (first run only remembers, no flood). */
function notifyNewBadges(usernames, now) {
  if (!db.badgesKnown || typeof db.badgesKnown !== 'object') db.badgesKnown = {};
  const all = achievementsAll(now);
  ensureBadgeInit(all);
  const owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username);
  for (const un of usernames) {
    const a = all[un]; if (!a) continue;
    const known = db.badgesKnown[un];
    const ids = a.earnedAll.map((b) => b.id);
    if (known) {
      const fresh = a.earnedAll.filter((b) => !known.includes(b.id) && !a.badges.some((x) => x.id === b.id));
      // the person does not see it yet: the owner decides
      if (fresh.length) pushLater(owners, { title: `🏅 ${a.name} earned ${fresh.map((b) => b.icon + ' ' + b.name).join(', ')}`, body: 'Waiting for your approval – tap to give it (and share it in the AGM Group)', tag: 'shoutout', url: '/#owner/notifs' });
    }
    db.badgesKnown[un] = ids;
  }
}

/* ---------- profile pictures (own table, so the main record stays small) ---------- */
const AVATAR_FILE = path.join(DATA_DIR, 'avatars.json');
const avatarStore = {
  async put(un, buf, type) {
    if (DATABASE_URL) { await chatQuery('INSERT INTO avatars (username, data, type, at) VALUES ($1,$2,$3,$4) ON CONFLICT (username) DO UPDATE SET data = $2, type = $3, at = $4', [un, buf, type, Date.now()]); return; }
    let all = {}; try { all = JSON.parse(fs.readFileSync(AVATAR_FILE, 'utf8')); } catch {}
    all[un] = { data: buf.toString('base64'), type }; fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(AVATAR_FILE, JSON.stringify(all));
  },
  async del(un) {
    if (DATABASE_URL) { await chatQuery('DELETE FROM avatars WHERE username = $1', [un]); return; }
    let all = {}; try { all = JSON.parse(fs.readFileSync(AVATAR_FILE, 'utf8')); } catch {}
    delete all[un]; fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(AVATAR_FILE, JSON.stringify(all));
  },
  async get(un) {
    if (DATABASE_URL) { const r = await chatQuery('SELECT data, type FROM avatars WHERE username = $1', [un]); return r.rows[0] || null; }
    try { const x = JSON.parse(fs.readFileSync(AVATAR_FILE, 'utf8'))[un]; return x ? { data: Buffer.from(x.data, 'base64'), type: x.type } : null; } catch { return null; }
  },
};
/* ---------- 🎙 audio files for testing the live call helper's hearing (own table, in parts of up to 2 MB) ---------- */
const AUDIO_DIR = path.join(DATA_DIR, 'trainer-audio');
const audioStore = {
  async putPart(id, n, buf) {
    if (DATABASE_URL) { await chatQuery('INSERT INTO trainer_audio (id, part, data) VALUES ($1,$2,$3) ON CONFLICT (id, part) DO UPDATE SET data = $3', [id, n, buf]); return; }
    fs.mkdirSync(AUDIO_DIR, { recursive: true }); fs.writeFileSync(path.join(AUDIO_DIR, `${id}.${n}`), buf);
  },
  async get(id) {
    if (DATABASE_URL) { const r = await chatQuery('SELECT data FROM trainer_audio WHERE id = $1 ORDER BY part', [id]); return r.rows.length ? Buffer.concat(r.rows.map((x) => x.data)) : null; }
    const parts = []; for (let n = 0; ; n++) { const f = path.join(AUDIO_DIR, `${id}.${n}`); if (!fs.existsSync(f)) break; parts.push(fs.readFileSync(f)); } return parts.length ? Buffer.concat(parts) : null;
  },
  async del(id) {
    if (DATABASE_URL) { await chatQuery('DELETE FROM trainer_audio WHERE id = $1', [id]); return; }
    try { for (const f of fs.readdirSync(AUDIO_DIR)) if (f.startsWith(id + '.')) fs.unlinkSync(path.join(AUDIO_DIR, f)); } catch { /* */ }
  },
};
/** Phone number -> digits for a WhatsApp link (Pakistani 03xx… becomes 923xx…). */
function waDigits(phone) {
  const raw = String(phone || '').trim(); let d = raw.replace(/\D/g, '');
  if (!d) return '';
  if (raw.startsWith('+')) return d;
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return '92' + d.slice(1);
  if (d.length === 10 && d.startsWith('3')) return '92' + d;
  return d;
}
const profileOf = (u) => ({ username: u.username, name: u.name, role: u.role === 'user' ? 'staff' : u.role, about: u.about || '', phone: u.phone || '', wa: waDigits(u.phone), photoAt: u.photoAt || null });
/* ---------- presence (last seen, typing) and "delivered" marks: small tables, no big-record lock ---------- */
const presMem = { seen: {}, typing: {}, receipts: [] }; // used without a database
const touchedAt = {}; // per server copy: don't write "last seen" more than every 20s
const presence = {
  async seen(un, at) {
    if ((touchedAt[un] || 0) > at - 20000) return; touchedAt[un] = at;
    if (DATABASE_URL) await chatQuery('INSERT INTO presence (username, seen_at) VALUES ($1,$2) ON CONFLICT (username) DO UPDATE SET seen_at = GREATEST(presence.seen_at, $2)', [un, at]);
    else presMem.seen[un] = Math.max(presMem.seen[un] || 0, at);
  },
  async typing(un, gid, at) {
    touchedAt[un] = at;
    if (DATABASE_URL) await chatQuery('INSERT INTO presence (username, seen_at, typing_group, typing_at) VALUES ($1,$3,$2,$3) ON CONFLICT (username) DO UPDATE SET seen_at = $3, typing_group = $2, typing_at = $3', [un, gid, at]);
    else { presMem.seen[un] = at; presMem.typing[un] = gid ? { gid, at } : null; }
  },
  async all() { // username -> { seenAt, typingGroup, typingAt }
    if (DATABASE_URL) { const r = await chatQuery('SELECT username, seen_at, typing_group, typing_at FROM presence'); return Object.fromEntries(r.rows.map((x) => [x.username, { seenAt: Number(x.seen_at), typingGroup: x.typing_group, typingAt: Number(x.typing_at) }])); }
    const out = {}; for (const un of new Set([...Object.keys(presMem.seen), ...Object.keys(presMem.typing)])) out[un] = { seenAt: presMem.seen[un] || 0, typingGroup: presMem.typing[un]?.gid || null, typingAt: presMem.typing[un]?.at || 0 }; return out;
  },
  // receipts: 'd' = the phone received new messages, 'r' = opened/read them. One row per event (only when something new
  // arrived since the last one), so every message can show WHEN it was delivered and seen.
  async lastReceipts(un, kind) { // group -> last time
    if (DATABASE_URL) { const r = await chatQuery('SELECT group_id, max(at) AS at FROM chat_receipts WHERE username = $1 AND kind = $2 GROUP BY group_id', [un, kind]); return Object.fromEntries(r.rows.map((x) => [x.group_id, Number(x.at)])); }
    const out = {}; for (const x of presMem.receipts) if (x.u === un && x.k === kind) out[x.g] = Math.max(out[x.g] || 0, x.at); return out;
  },
  async receipt(un, gids, kind, at) {
    if (!gids.length) return;
    if (DATABASE_URL) await chatQuery('INSERT INTO chat_receipts (username, group_id, kind, at) SELECT $1, unnest($2::text[]), $3, $4', [un, gids, kind, at]);
    else for (const g of gids) presMem.receipts.push({ u: un, g, k: kind, at });
  },
  async groupReceipts(gid, since) { // username -> { d: [times], r: [times] }
    let rows;
    if (DATABASE_URL) rows = (await chatQuery('SELECT username AS u, kind AS k, at FROM chat_receipts WHERE group_id = $1 AND at > $2 ORDER BY at DESC LIMIT 600', [gid, since])).rows;
    else rows = presMem.receipts.filter((x) => x.g === gid && x.at > since);
    const out = {}; for (const x of rows) { const o = (out[x.u] = out[x.u] || { d: [], r: [] }); o[String(x.k).trim()].push(Number(x.at)); }
    for (const o of Object.values(out)) { o.d.sort((a, b) => a - b); o.r.sort((a, b) => a - b); }
    return out;
  },
  /** mark the groups with new messages as delivered to this person's phone */
  async deliverNew(un, groups, at) {
    const last = await presence.lastReceipts(un, 'd');
    await presence.receipt(un, groups.filter((g) => g.members.includes(un) && g.lastAt > (last[g.id] || 0) && g.lastAuthor !== un).map((g) => g.id), 'd', at);
  },
};
const ONLINE_MS = 70000;
/* ---------- voice room (Markups team): who is in it + WebRTC hand-shake messages between phones ---------- */
const VOICE_ALIVE_MS = 15000;
const voiceMem = { people: {}, signals: [], nextId: 1 };
const voice = {
  async upsert(un, at, muted) {
    if (DATABASE_URL) { await chatQuery('INSERT INTO voice_people (username, joined_at, seen_at, muted) VALUES ($1,$2,$2,$3) ON CONFLICT (username) DO UPDATE SET seen_at = $2, muted = $3', [un, at, !!muted]); return; }
    const p0 = voiceMem.people[un]; voiceMem.people[un] = { joined_at: p0?.joined_at || at, seen_at: at, muted: !!muted, force_muted: p0?.force_muted || false, room: p0?.room || 'markups' };
  },
  async rejoin(un, at, room) { // fresh join (or switch room): reset the join time and any force-mute
    if (DATABASE_URL) { await chatQuery('INSERT INTO voice_people (username, joined_at, seen_at, room) VALUES ($1,$2,$2,$3) ON CONFLICT (username) DO UPDATE SET joined_at = $2, seen_at = $2, force_muted = false, room = $3', [un, at, room]); await chatQuery('DELETE FROM voice_signals WHERE to_user = $1', [un]); return; }
    voiceMem.people[un] = { joined_at: at, seen_at: at, muted: false, force_muted: false, room }; voiceMem.signals = voiceMem.signals.filter((x) => x.to_user !== un);
  },
  async leave(un) {
    if (DATABASE_URL) { await chatQuery('DELETE FROM voice_people WHERE username = $1', [un]); await chatQuery('DELETE FROM voice_signals WHERE to_user = $1 OR from_user = $1', [un]); return; }
    delete voiceMem.people[un]; voiceMem.signals = voiceMem.signals.filter((x) => x.to_user !== un && x.from_user !== un);
  },
  async list(now) {
    if (DATABASE_URL) {
      await chatQuery('DELETE FROM voice_people WHERE seen_at < $1', [now - VOICE_ALIVE_MS]);
      return (await chatQuery('SELECT username, joined_at, muted, force_muted, room FROM voice_people ORDER BY joined_at')).rows.map((x) => ({ username: x.username, joinedAt: Number(x.joined_at), muted: x.muted, forceMuted: x.force_muted, room: x.room }));
    }
    for (const [k, v] of Object.entries(voiceMem.people)) if (v.seen_at < now - VOICE_ALIVE_MS) delete voiceMem.people[k];
    return Object.entries(voiceMem.people).sort((a, b) => a[1].joined_at - b[1].joined_at).map(([k, v]) => ({ username: k, joinedAt: v.joined_at, muted: v.muted, forceMuted: v.force_muted, room: v.room || 'markups' }));
  },
  async forceMute(un, on) {
    if (DATABASE_URL) { await chatQuery('UPDATE voice_people SET force_muted = $2 WHERE username = $1', [un, !!on]); return; }
    if (voiceMem.people[un]) voiceMem.people[un].force_muted = !!on;
  },
  async send(from, to, kind, data, at) {
    if (DATABASE_URL) { await chatQuery('INSERT INTO voice_signals (to_user, from_user, kind, data, at) VALUES ($1,$2,$3,$4,$5)', [to, from, kind, data, at]); return; }
    voiceMem.signals.push({ id: voiceMem.nextId++, to_user: to, from_user: from, kind, data, at });
  },
  async take(un, now) { // my waiting hand-shake messages (and forget them)
    if (DATABASE_URL) {
      const r = await chatQuery('DELETE FROM voice_signals WHERE to_user = $1 RETURNING id, from_user, kind, data, at', [un]);
      if (Math.random() < 0.05) await chatQuery('DELETE FROM voice_signals WHERE at < $1', [now - 120000]);
      return r.rows.sort((a, b) => Number(a.id) - Number(b.id)).map((x) => ({ from: x.from_user, kind: x.kind, data: x.data }));
    }
    const mine = voiceMem.signals.filter((x) => x.to_user === un); voiceMem.signals = voiceMem.signals.filter((x) => x.to_user !== un);
    return mine.map((x) => ({ from: x.from_user, kind: x.kind, data: x.data }));
  },
};
/** Voice rooms: Markups (people on Markups + owner/admin) and General (everyone). */
const VOICE_ROOMS = { markups: 'Markups', general: 'General' };
const canRoom = (u, room) => room === 'general' || isManager(u) || (u.projects || []).some((a) => a.projectId === 'markups');
const canVoice = (u) => canRoom(u, 'general');
const canSeeGroup = (g, me) => g.members.includes(me.username) || (me.role === 'owner' && !g.direct);
/** One company radio for everyone: who set it, and whether owner/admin locked it. */
const companyRadio = () => ({ station: db.radio ? { ...db.radio, byName: displayName(db.radio.by) } : null, locked: !!db.radioLocked,
  lockedByName: db.radioLocked && db.radioLockedBy ? displayName(db.radioLockedBy) : null });
const canManageGroup = (g, me) => !g.direct && (me.role === 'owner' || g.createdBy === me.username);
/** Owner value boards: what each person's work is worth (project rates) vs their salary earned so far. */
/** How full each person's working time is this month (up to yesterday):
 *  per-hour projects: hours logged ÷ shift hours; markups: done ÷ daily target; mixed work is combined. */
function capacityFor(u, month, now) {
  const today = todayStr(now);
  const dim = daysInMonth(month);
  let days = 0, shiftH = 0, hours = 0, done = 0, target = 0;
  const as = userAssignments(u);
  for (let i = 1; i <= dim; i++) {
    const d = mDay(month, i);
    if (d >= today) break; // only finished days
    if (d < (db.settings.startDate || '')) continue;
    const working = as.filter((a) => worksOnProject(u, a, d));
    if (!working.length || onApprovedLeave(u, d)) continue;
    days++; shiftH += shiftMinutes(daySched(u, d)) / 60;
    for (const a of working) {
      const pr = projectById(a.projectId);
      if (pr?.billing === 'hour') hours += db.hours[workKey(u.username, a.projectId, d)] || 0;
      else { done += doneFor(u.username, a.projectId, d) || 0; target += dailyTargetFor(u, a, d); }
    }
  }
  if (!days) return null;
  const hourPart = shiftH ? Math.min(1.5, hours / shiftH) : 0;
  const markPart = target ? done / target : 0;
  const load = target && hours ? hourPart + markPart * Math.max(0, 1 - hourPart) : target ? markPart : hourPart;
  const spare = Math.max(0, 1 - load);
  return { days, load: Math.round(load * 100), status: load < 0.8 ? 'room' : load <= 1.1 ? 'full' : 'over',
    shiftHoursPerDay: Math.round((shiftH / days) * 10) / 10, hoursPerDay: Math.round((hours / days) * 10) / 10, markupsPerDay: Math.round((done / days) * 10) / 10,
    targetPerDay: Math.round((target / days) * 10) / 10,
    spareHoursPerDay: !target ? Math.round(spare * (shiftH / days) * 10) / 10 : 0, spareMarkupsPerDay: target ? Math.round(spare * (target / days) * 10) / 10 : 0 };
}
function memberValues(month, now) {
  const adminAs = adminProfileUser();
  const today = todayStr(now), dim = daysInMonth(month);
  const daysSoFar = month === monthOf(today) ? dayNum(month, today) : month < monthOf(today) ? dim : 0;
  const frac = daysSoFar / dim;
  let rows = db.users.filter((u) => u.role === 'user' && u.active !== false).map((u) => {
    const projects = [];
    const add = (pr, units, hours, note) => {
      const perHour = pr.billing === 'hour';
      const qty = perHour ? hours : units; if (!qty) return;
      // a fixed-income project (e.g. Dispatch 40k/month) can still value each hour for the board (valuePerHour)
      let rate = perHour ? pr.valuePerHour || pr.incomePerHour || 0 : pr.incomePerUnit || 0;
      let value = qty * rate;
      if (perHour && !pr.valuePerHour && pr.pastRates?.length) { value = hourIncome(pr, [u.username], month); rate = qty ? Math.round(value / qty) : rate; } // rate changed this month: each day at its own rate
      projects.push({ id: pr.id, name: pr.name, perHour, qty: Math.round(qty * (perHour ? 60 : 100)) / (perHour ? 60 : 100), unit: perHour ? 'h' : pr.unit, rate, value: r2(value), note });
    };
    for (const w of workForMonth(u, month)) { const pr = projectById(w.projectId); if (pr) add(pr, w.done, w.hours); }
    if (u.username === adminAs) for (const pr of db.projects) { const v = adminMonthDone(pr.id, month); if (v) add(pr, v, 0, 'admin work'); }
    const value = r2(projects.reduce((x, p2) => x + p2.value, 0));
    const cm = noRules(u) ? null : computeMonth(u, month, now);
    const fullSalary = r2(noRules(u) ? salaryFor(u, month) : cm.totals.netSalary);
    // value board: the salary WITHOUT deductions (hourly staff: their pay for the hours worked)
    const grossSalary = r2(!cm || (u.hourly?.hoursPerMonth) ? fullSalary : cm.totals.salary);
    // current month: compare with the salary earned SO FAR (days passed), not the whole month
    // someone who joined this month: earned so far = days since their start ÷ days from start to month end
    let f = frac;
    if (u.startDate && monthOf(u.startDate) === month) { const sd = dayNum(month, u.startDate), span = dim - sd + 1; f = Math.max(0, Math.min(1, (daysSoFar - sd + 1) / span)); }
    else if (u.startDate && monthOf(u.startDate) > month) f = 0;
    if (u.hourly?.hoursPerMonth && !noRules(u)) f = 1; // paid by the hour: the pay already counts only the hours worked so far
    const salary = r2(fullSalary * f);
    return { username: u.username, name: u.name, photoAt: u.photoAt || null, projects, value, salary, fullSalary: f > 0 || !u.startDate || monthOf(u.startDate) <= month ? grossSalary : 0, profit: r2(value - salary), capacity: capacityFor(u, month, now) };
  });
  // management credit: part of a project's value counts for the manager who makes it possible (e.g. Raheel training Ali:
  // Rs 15,000 a month of Ali's dispatch value). Only the value moves – nobody's salary changes.
  for (const c of db.mgmtCredits || []) {
    if (c.fromMonth && month < c.fromMonth) continue;
    const to = rows.find((x) => x.username === c.username), from = rows.find((x) => x.username === c.from), pr = projectById(c.projectId);
    if (!to || !pr) continue;
    let amt = Number(c.amount) || 0;
    if (from) { const items = from.projects.filter((w) => w.id === c.projectId), have = items.reduce((a, w) => a + w.value, 0); amt = Math.min(amt, have); const k = have ? (have - amt) / have : 1; for (const w of items) { w.value = r2(w.value * k); w.note = w.note || `after Rs ${Math.round(amt).toLocaleString("en-US")} to ${to.name}`; } from.value = r2(from.value - amt); from.profit = r2(from.value - from.salary); }
    if (amt <= 0) continue;
    to.projects.push({ id: pr.id, name: c.label || `Management (${pr.name})`, perHour: false, qty: 1, unit: 'month', rate: r2(amt), value: r2(amt), note: c.note || null, mgmt: true });
    to.value = r2(to.value + amt); to.profit = r2(to.value - to.salary);
  }
  rows = rows.filter((x) => x.projects.length || x.salary).sort((a, b) => b.profit - a.profit);
  return { rows, daysSoFar, dim, frac };
}
/** ROI push list: for everyone below the owner's ROI target (default 300%), how much more work their project needs
 *  by month end – in their own units (markups / hours) and per working day left. */
function roiPush(month, now, mv = memberValues(month, now)) {
  const target = Number(db.profitGoal?.roiTarget ?? 3); // 3 = +300% (work value = 4 × salary)
  const today = todayStr(now), dates = monthDates(month), cur = month === monthOf(today), done = month < monthOf(today);
  const out = [];
  for (const r of mv.rows) {
    const sal = r.fullSalary; if (!(sal > 0)) continue;
    const u = findUser(r.username); if (!u) continue;
    const work = r.projects.filter((w) => !w.mgmt), mgmt = r.projects.filter((w) => w.mgmt).reduce((a, w) => a + w.value, 0);
    const wv = work.reduce((a, w) => a + w.value, 0);
    // working days on their projects: so far / left
    const asg = userAssignments(u);
    const works = (d) => asg.some((a) => worksOnProject(u, a, d)) && !onApprovedLeave(u, d);
    const daysAll = dates.filter(works).length || dates.length;
    const left = cur ? dates.filter((d) => d > today && works(d)).length : done ? 0 : daysAll;
    const passed = Math.max(1, daysAll - left);
    const projected = r2(cur ? (wv / passed) * daysAll + mgmt : wv + mgmt);
    const need = r2(sal * (1 + target)), gap = r2(need - projected);
    const roiNow = r2((projected - sal) / sal);
    // main project = where most of their value comes from (or their first assigned project)
    const byP = {}; for (const w of work) byP[w.id] = (byP[w.id] || 0) + w.value;
    const mainId = Object.keys(byP).sort((a, b) => byP[b] - byP[a])[0] || asg[0]?.projectId;
    const pr = mainId && projectById(mainId); if (!pr) continue;
    const perHour = pr.billing === 'hour', rate = perHour ? pr.valuePerHour || pr.incomePerHour || 0 : pr.incomePerUnit || 0;
    const extra = gap > 0 && rate ? Math.round((gap / rate) * 10) / 10 : 0;
    out.push({ username: r.username, name: r.name, salary: sal, projected, need, gap: Math.max(0, gap), roi: roiNow, ok: gap <= 0,
      project: pr.name, unit: perHour ? 'h' : pr.unit || 'markups', perHour, rate, extra, daysLeft: left, perDay: left && extra ? Math.round((extra / left) * 10) / 10 : null,
      client: !!db.profitGoal?.clientDriven?.[pr.id] });
  }
  return { target, rows: out.sort((a, b) => b.gap - a.gap) };
}
/** Project value board: each project's income vs the salaries of the people working on it.
 *  A person's salary is shared between their projects in proportion to the value they made on each
 *  (equally between their projects if they made nothing yet). Admin markups count as Raheel's work. */
/** Owner: why and when people are late in a month – patterns per person and simple suggestions. */
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function prevMonthOf(month) { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`; }
function lateStats(u, month, now) {
  const r = computeMonth(u, month, now);
  const work = r.days.filter((d) => ['present', 'late', 'late_half', 'late_hour', 'halfday', 'absent', 'leave_paid', 'leave_unpaid'].includes(d.status));
  const came = work.filter((d) => d.in);
  const lates = came.filter((d) => d.lateMinutes > 0);
  const mins = lates.map((d) => d.lateMinutes).sort((a, b) => a - b);
  const sum = mins.reduce((a, b) => a + b, 0);
  return { r, work, came, lates, mins, sum };
}
function lateInsights(month, now) {
  const s = db.settings;
  const people = db.users.filter((u) => u.role === 'user' && u.active !== false && !noRules(u) && !u.anyTime);
  const out = people.map((u) => {
    const { r, work, came, lates, mins, sum } = lateStats(u, month, now);
    const prev = lateStats(u, prevMonthOf(month), now);
    const median = mins.length ? mins[Math.floor((mins.length - 1) / 2)] : 0;
    // how late, in buckets (all days they came, on time included)
    const buckets = { onTime: 0, m1_5: 0, m6_15: 0, m16_30: 0, m31_60: 0, m60: 0 };
    for (const d of came) { const x = d.lateMinutes; if (!x) buckets.onTime++; else if (x <= 5) buckets.m1_5++; else if (x <= 15) buckets.m6_15++; else if (x <= 30) buckets.m16_30++; else if (x <= 60) buckets.m31_60++; else buckets.m60++; }
    // by weekday and by shift start time
    const byDay = WD.map((n, i) => { const ds = came.filter((d) => d.weekday === i); const ls = ds.filter((d) => d.lateMinutes > 0); return { day: n, came: ds.length, late: ls.length, minutes: ls.reduce((a, d) => a + d.lateMinutes, 0) }; });
    const byStart = {};
    for (const d of came) { const k = d.shift?.start || '?'; byStart[k] = byStart[k] || { start: k, came: 0, late: 0, minutes: 0 }; byStart[k].came++; if (d.lateMinutes) { byStart[k].late++; byStart[k].minutes += d.lateMinutes; } }
    // the day after a day off / holiday / leave
    let afterOff = { came: 0, late: 0 }, normal = { came: 0, late: 0 };
    for (const d of came) {
      const y = r.days.find((x) => x.date === addDays(d.date, -1));
      const bucket = !y || ['off', 'leave_paid', 'leave_unpaid', 'absent'].includes(y.status) || y.holiday ? afterOff : normal;
      bucket.came++; if (d.lateMinutes) bucket.late++;
    }
    // first half vs second half of the month
    const half = (a, b) => { const ds = came.filter((d) => dayNum(month, d.date) >= a && dayNum(month, d.date) <= b); return { came: ds.length, late: ds.filter((d) => d.lateMinutes).length, minutes: ds.reduce((x, d) => x + d.lateMinutes, 0) }; };
    // the longest run of late days in a row (days they came)
    let run = 0, best = 0; for (const d of came) { run = d.lateMinutes ? run + 1 : 0; best = Math.max(best, run); }
    const early = came.filter((d) => d.earlyMinutes > 0);
    const noOut = came.filter((d) => !d.out && d.date < todayStr(now));
    const pct = came.length ? Math.round((lates.length / came.length) * 100) : 0;
    // simple pattern notes + what could help
    const tips = [];
    const worst = byDay.filter((d) => d.came >= 2).sort((a, b) => b.late / b.came - a.late / a.came)[0];
    if (lates.length >= 3 && buckets.m1_5 + buckets.m6_15 >= lates.length * 0.7) tips.push({ k: 'small', t: `Mostly a few minutes late (usually ${median} min) – a habit of leaving just a little late, not a real problem.`, fix: `Move the "be at your desk" reminder ${Math.max(15, median + 10)} min before the shift, and tell them the cut starts from the first minute.` });
    if (buckets.m31_60 + buckets.m60 >= 2) tips.push({ k: 'big', t: `${buckets.m31_60 + buckets.m60} days were more than 30 min late – these cost the most.`, fix: 'Ask about those days one by one (travel, home, power/internet). If it is a fixed reason, agree a different start time instead of daily cuts.' });
    if (worst && worst.late >= 2 && worst.late / worst.came >= 0.6 && worst.late / worst.came > pct / 100 + 0.2) tips.push({ k: 'day', t: `Late most on ${worst.day} (${worst.late} of ${worst.came}).`, fix: `Send an extra reminder before ${worst.day} shifts, or check what happens before that shift (another job, class, travel).` });
    const starts = Object.values(byStart).filter((b) => b.came >= 2);
    if (starts.length > 1) { const st = starts.sort((a, b) => b.late / b.came - a.late / a.came)[0]; if (st.late / st.came >= 0.6) tips.push({ k: 'start', t: `Late most when the shift starts at ${st.start} (${st.late} of ${st.came}).`, fix: `That start time may not suit them – see if ${st.start} can move 15–30 min, or remind earlier on those days.` }); }
    if (afterOff.came >= 2 && afterOff.late / afterOff.came >= 0.6 && afterOff.late / afterOff.came > (normal.came ? normal.late / normal.came : 0) + 0.25) tips.push({ k: 'afteroff', t: `Late after days off (${afterOff.late} of ${afterOff.came}).`, fix: 'Send a reminder the evening before the first day back.' });
    const h1 = half(1, 15), h2 = half(16, 99);
    if (h1.came >= 3 && h2.came >= 3 && h2.late / h2.came > h1.late / h1.came + 0.3) tips.push({ k: 'trend', t: `Getting later through the month (first half ${h1.late}/${h1.came}, second half ${h2.late}/${h2.came}).`, fix: 'Talk now, before it becomes the normal. A mid-month check-in helps.' });
    if (best >= 4) tips.push({ k: 'run', t: `${best} late days in a row at one point.`, fix: 'A run like this usually has one cause (schedule change, home issue). Ask directly.' });
    if (lates.length > s.lateLimit) tips.push({ k: 'limit', t: `Crossed the ${s.lateLimit}-late limit – ${r.totals.lateHours ? `${r.totals.lateHours} late(s) cut 1 hour each` : ''}${r.totals.lateHours && r.totals.lateHalfDays ? ', ' : ''}${r.totals.lateHalfDays ? `${r.totals.lateHalfDays} counted as half days` : ''}.`, fix: 'Make sure they can see their late count on the Today screen early in the month.' });
    if (early.length >= 3) tips.push({ k: 'early', t: `Left early ${early.length} times (${early.reduce((a, d) => a + d.earlyMinutes, 0)} min).`, fix: 'The punch-out reminder and the hourly cut should cover this; mention it with the lates.' });
    if (noOut.length >= 2) tips.push({ k: 'noout', t: `Forgot to punch out ${noOut.length} times.`, fix: 'Keep punch-out reminders on for them.' });
    if (!lates.length && came.length >= 3) tips.push({ k: 'good', t: 'On time every day so far. 👍', fix: 'Say thanks – it keeps it going.' });
    const notes = lates.filter((d) => d.note).map((d) => ({ date: d.date, note: d.note }));
    return {
      username: u.username, name: u.name, workDays: work.length, came: came.length, lates: lates.length, pct,
      lateHalfDays: r.totals.lateHalfDays, minutes: sum, avg: lates.length ? Math.round(sum / lates.length) : 0, median, max: mins[mins.length - 1] || 0,
      absents: r.totals.absents, halfDays: r.totals.halfDays, early: early.length, earlyMinutes: early.reduce((a, d) => a + d.earlyMinutes, 0), noOut: noOut.length, cut: u.minuteCut ? r2(r.totals.minuteCut) : null,
      buckets, byDay, byStart: Object.values(byStart).sort((a, b) => a.start.localeCompare(b.start)), afterOff, normal, firstHalf: h1, secondHalf: h2, bestRun: best, tips, notes,
      prev: { came: prev.came.length, lates: prev.lates.length, avg: prev.lates.length ? Math.round(prev.sum / prev.lates.length) : 0, minutes: prev.sum },
      days: came.map((d) => ({ date: d.date, wd: WD[d.weekday], start: d.shift?.start, in: d.in, late: d.lateMinutes, status: d.status })),
    };
  });
  return { month, lateLimit: s.lateLimit, grace: s.graceMinutes, people: out };
}
/** Owner: markups month-end forecast per person (working days only) and a bonus for markups above target. */
function markupsForecast(month, now) {
  const pr = projectById('markups') || db.projects.find((x) => /markup/i.test(x.name));
  if (!pr) return null;
  const today = todayStr(now), dim = daysInMonth(month);
  const lastDay = monthOf(today) === month ? dayNum(month, today) : monthOf(today) > month ? dim : 0;
  const people = projectMembers(pr.id).map((u) => {
    const a = u.projects.find((x) => x.projectId === pr.id);
    let done = 0, wdDone = 0, wdLeft = 0, doneToday = 0;
    for (let i = 1; i <= dim; i++) {
      const d = mDay(month, i), v = doneFor(u.username, pr.id, d) || 0;
      const works = worksOnProject(u, a, d) && !onApprovedLeave(u, d);
      if (i < lastDay) { done += v; if (works) wdDone++; }
      else if (i === lastDay) { done += v; doneToday = v; if (works && v > 0) wdDone++; else if (works) wdLeft++; }
      else if (works) wdLeft++;
    }
    const perDay = wdDone ? done / wdDone : 0;
    const tg = monthlyTargetFor(u, a, month);
    return { username: u.username, name: u.name, done, target: tg, bonusFrom: perPersonOn(pr, month) ? (a.personTarget != null ? tg : pr.perPerson.bonusFrom ?? tg) : tg, unlockAt: bonusUnlockAt(pr, month, now, u), perDay: Math.round(perDay * 10) / 10, wdLeft, projected: Math.round(done + perDay * wdLeft) };
  });
  // admin markups (credited to Raheel) – same per-day pace over the team's working days
  let admin = null;
  if (pr.includeAdmin) {
    let done = 0, days = 0, left = 0;
    for (let i = 1; i <= dim; i++) {
      const d = mDay(month, i), v = adminDone(pr.id, d) || 0, teamWorks = people.length && projectMembers(pr.id).some((u) => worksOnProject(u, u.projects.find((x) => x.projectId === pr.id), d));
      if (i <= lastDay) { done += v; if (teamWorks && (i < lastDay || v > 0)) days++; else if (teamWorks && i === lastDay) left++; } else if (teamWorks) left++;
    }
    admin = { done, projected: Math.round(done + (days ? done / days : 0) * left) };
    if (perPersonOn(pr, month)) Object.assign(admin, { username: adminProfileUser(), silentTarget: adminSilentTarget(pr, month) }); /* the admin's silent share – no bonus */
  }
  const pv = projectValues(month, now, true).projects.find((x) => x.id === pr.id);
  const { frac } = memberValues(month, now);
  const salaryMonth = pv ? (frac ? pv.salary / frac : pv.salary) : 0;
  return { projectId: pr.id, rate: pr.incomePerUnit || 0, teamTarget: teamMonthlyFor(pr, month) ?? (perPersonOn(pr, month) ? people.reduce((x, p2) => x + p2.target, 0) : null), perPerson: perPersonOn(pr, month) ? pr.perPerson.target : null, people, admin, salaryMonth: Math.round(salaryMonth),
    bonus: db.markupsBonus || { mode: 'each', amount: 0 } };
}
function projectValues(month, now, noGoal) {
  const { rows, daysSoFar, dim } = memberValues(month, now);
  const per = new Map(db.projects.filter((pr) => pr.active !== false).map((pr) => [pr.id, { id: pr.id, name: pr.name, billing: pr.billing || 'unit', people: [], salary: 0, salaryFull: 0, workValue: 0 }]));
  for (const r of rows) {
    const assigned = userAssignments(findUser(r.username)).map((a) => a.projectId);
    const byProj = {}, bySal = {}; for (const x of r.projects) { byProj[x.id] = (byProj[x.id] || 0) + x.value; if (!x.mgmt) bySal[x.id] = (bySal[x.id] || 0) + x.value; }
    // fixed part of a salary that belongs to one project (e.g. Raheel: Rs 40,000 of his salary is the dispatch money)
    const fixedAlloc = {};
    for (const [pid, amt] of Object.entries(db.salaryAlloc?.[r.username] || {})) if (per.has(pid) && assigned.includes(pid)) fixedAlloc[pid] = Math.min(Number(amt) || 0, r.fullSalary);
    const fixedSum = Object.values(fixedAlloc).reduce((a, b) => a + b, 0);
    const restFull = Math.max(0, r.fullSalary - fixedSum), restK = r.fullSalary ? r.salary / r.fullSalary : 0;
    const ids0 = Object.keys(byProj).length ? Object.keys(byProj) : assigned;
    const idsSal = Object.keys(bySal).length ? Object.keys(bySal) : assigned; // management credit alone never carries salary
    const free = idsSal.filter((id) => !(id in fixedAlloc)), freeVal = free.reduce((a, id) => a + (bySal[id] || 0), 0);
    const ids = [...new Set([...ids0, ...idsSal, ...Object.keys(fixedAlloc)])];
    for (const id of ids) {
      const p0 = per.get(id); if (!p0) continue;
      const salFull = r2(id in fixedAlloc ? fixedAlloc[id] : (free.includes(id) ? restFull * (freeVal > 0 ? (bySal[id] || 0) / freeVal : 1 / Math.max(1, free.length)) : 0));
      const sal = r2(salFull * restK), val = r2(byProj[id] || 0);
      const work = r.projects.filter((x) => x.id === id);
      p0.people.push({ username: r.username, name: r.name, photoAt: r.photoAt, value: val, salary: sal, salaryFull: salFull, work: work.map((x) => ({ qty: x.qty, unit: x.unit, perHour: x.perHour, note: x.note || null })) });
      p0.salary = r2(p0.salary + sal); p0.salaryFull = r2(p0.salaryFull + salFull); p0.workValue = r2(p0.workValue + val);
    }
  }
  const list = [...per.values()].map((p0) => {
    const rev = projectRevenue(projectById(p0.id), month);
    const income = rev.revenue; // real income: work x client rate + fixed amount once received
    return { ...p0, income, expected: rev.expected, fixed: rev.fixed, fixedReceived: rev.fixedReceived, profit: r2(income - p0.salary), profitFull: r2(income - p0.salaryFull), people: p0.people.sort((a, b) => b.value - a.value) };
  }).filter((x) => x.people.length || x.income).sort((a, b) => b.profit - a.profit);
  const out = { month, daysSoFar, daysInMonth: dim, capacityRows: rows.map((r) => ({ username: r.username, capacity: r.capacity })), projects: list, totalIncome: r2(list.reduce((a, x) => a + x.income, 0)), totalSalaryFull: r2(list.reduce((a, x) => a + x.salaryFull, 0)), totalSalary: r2(list.reduce((a, x) => a + x.salary, 0)) };
  if (!noGoal) { out.goal = profitGoal(out, now); try { out.goal.advice = adviser(out, out.goal, now); } catch (e) { console.error("adviser:", e.message); } }
  return out;
}
/** Monthly target per project (owner): fixed projects at their amount, hour projects at their target hours,
 *  Markups sized to cover all salaries + office expenses + room for more, plus whatever the goal still needs. */
function projectTargets(pv, monthlyGoal, now = Date.now()) {
  const g = db.profitGoal || {}, T = g.targets; if (!T) return null;
  const month = pv.month, H = g.history || {};
  const people = db.users.filter((u) => (u.role === 'user' || u.role === 'admin') && u.active !== false && !(u.startDate && monthOf(u.startDate) > month));
  const salaries = r2(people.reduce((a, u) => a + (Number(salaryFor(u, month)) || 0), 0));
  const expenses = r2((db.recurring || []).filter((t) => (!t.startMonth || t.startMonth <= month) && (!t.endMonth || t.endMonth >= month)).reduce((a, t) => a + (Number(t.amount) || 0), 0));
  const cost = r2(salaries + expenses);
  const avgOf = (a) => (a && a.length > 1 ? Math.round(a.slice(1).reduce((p, q) => p + q, 0) / (a.length - 1)) : null);
  const qtyDone = (id) => { const got = pv.projects.find((x) => x.id === id); return got ? got.people.reduce((a, y) => a + y.work.reduce((b, w) => b + (w.qty || 0), 0), 0) : 0; };
  const rows = [];
  for (const [id, t] of Object.entries(T)) {
    const pr = projectById(id); if (!pr || pr.active === false) continue;
    const got = pv.projects.find((x) => x.id === id);
    if (t.fixed) { const rv = projectRevenue(pr, month); if (!rv.fixed) continue; rows.push({ id, name: pr.name, fixed: true, income: rv.fixed, incomeSoFar: got?.income || 0 }); continue; }
    const perHour = pr.billing === 'hour', rate = perHour ? pr.incomePerHour || 0 : pr.incomePerUnit || 0; if (!rate) continue;
    const a = H[id], best = a ? Math.max(...a) : null;
    // what the project can do in a month: owner's setting, else its best month (never below the normal target)
    let base = t.auto ? Math.ceil(salaries / rate) : t.qty;
    const client = !!g.clientDriven?.[id];
    let clientNote = null;
    if (client && pv.daysSoFar >= 7 && pv.daysSoFar < pv.daysInMonth) { // follow the work the client actually sends this month
      const done = qtyDone(id), pace = Math.round((done / pv.daysSoFar) * pv.daysInMonth);
      if (pace < base) { clientNote = { normal: base, pace }; base = Math.max(Math.round(done * 10) / 10, pace); }
    }
    const capacity = client ? base : Math.max(base, Number(g.capacity?.[id]) || best || Math.round(base * 1.3));
    const goalQty = t.auto && perPersonOn(pr, month) ? pr.perPerson.goal || 0 : 0; /* Markups: the plan is never below the team goal (700); base stays what covers the salaries */
    rows.push({ id, name: pr.name, auto: !!t.auto, client, clientNote, perHour, unit: perHour ? 'hours' : pr.unit, rate, base, qty: Math.max(base, goalQty), capacity: Math.max(capacity, goalQty), histAvg: avgOf(a), histLast: a ? a[a.length - 1] : null, histBest: best,
      qtySoFar: Math.round(qtyDone(id) * 10) / 10, incomeSoFar: got?.income || 0 });
  }
  // working days left this month for each project (today counts until work is entered)
  const today = todayStr(now), dates = monthDates(month);
  for (const x of rows) {
    if (x.fixed) continue;
    const members = projectMembers(x.id);
    const mkDays = x.auto ? (g.markupsWindow?.days || [1, 2, 3, 4, 5]) : null; // markups only come Mon–Fri
    const isWork = (d) => (!mkDays || mkDays.includes(weekday(d))) && (!members.length || members.some((u) => { const a = u.projects.find((y) => y.projectId === x.id); return a && worksOnProject(u, a, d) && !onApprovedLeave(u, d); }));
    const doneToday = dates.includes(today) ? members.reduce((a, u) => a + (doneFor(u.username, x.id, today) || 0) + (x.perHour ? db.hours[workKey(u.username, x.id, today)] || 0 : 0), 0) : 0;
    x.daysLeft = dates.filter((d) => (d > today || (d === today && !doneToday)) && isWork(d)).length;
    x.allDays = dates.filter(isWork).length || dates.length;
    // the most in a day (e.g. Markups: best day 37) limits what the month can still reach
    const dmax = Number(g.daily?.[x.id]) || 0;
    if (dmax) { x.dailyMax = dmax; const reach = Math.floor(x.qtySoFar + dmax * x.daysLeft); x.reach = reach; if (!x.client) x.capacity = Math.max(Math.min(x.capacity, reach), Math.min(x.base, reach)); if (x.base > reach) x.cannotCover = true; }
  }
  // the goal decides how much more than the normal targets is needed: Markups (can push) first, then the others by their spare room
  const inc = () => rows.reduce((a, x) => a + (x.fixed ? x.income : x.qty * x.rate), 0);
  let gap = monthlyGoal + cost - inc();
  const mk = rows.find((x) => x.auto);
  if (gap > 0 && mk) { const add = Math.min(mk.capacity - mk.qty, Math.ceil(gap / mk.rate)); mk.qty += Math.max(0, add); gap = monthlyGoal + cost - inc(); }
  for (let round = 0; round < 4 && gap > 1; round++) {
    const open = rows.filter((x) => !x.fixed && !x.auto && x.qty < x.capacity); if (!open.length) break;
    const room = open.reduce((a, x) => a + (x.capacity - x.qty) * x.rate, 0); if (room <= 0) break;
    const want = gap;
    for (const x of open) { const share = want * ((x.capacity - x.qty) * x.rate) / room; x.qty = Math.min(x.capacity, Math.round((x.qty + share / x.rate) * 10) / 10); }
    gap = monthlyGoal + cost - inc();
  }
  // each day: what is still needed ÷ the project's working days left this month
  for (const x of rows) {
    if (x.fixed) continue;
    x.income = r2(x.qty * x.rate); x.extra = Math.round((x.qty - x.base) * 10) / 10;
    const left = x.daysLeft;
    x.left = Math.max(0, Math.round((x.qty - x.qtySoFar) * 10) / 10);
    x.perDay = Math.round((x.qty / x.allDays) * 10) / 10;
    x.needPerDay = left ? Math.round((x.left / left) * 10) / 10 : null;
  }
  const income = r2(inc());
  return { month, salaries, expenses, cost, rows, income, profit: r2(income - cost), goal: r2(monthlyGoal), shortfall: r2(Math.max(0, gap)), markups: mk ? { qty: mk.qty, cover: mk.base, extra: mk.qty - mk.base, rate: mk.rate, capacity: mk.capacity, dailyMax: mk.dailyMax || null, reach: mk.reach ?? null, cannotCover: !!mk.cannotCover } : null };
}
/** Markups coverage: for each weekday, the times nobody (or 3+ people) is on a Markups shift. Markups come one at a time,
 *  so 2 people are enough – what matters is that every minute is covered. */
function markupsCoverage(pid) {
  const members = projectMembers(pid).filter((u) => u.role === 'user' && !noRules(u));
  const slot = 30, N = 1440 / slot, cnt = Array.from({ length: 7 }, () => new Array(N).fill(0));
  for (const u of members) {
    const a = u.projects.find((x) => x.projectId === pid), sch = scheduleOf(u);
    for (let wd = 0; wd < 7; wd++) {
      const d = sch[wd]; if (!d?.on || (a?.days && !a.days[wd])) continue;
      const st = toMin(d.start), en = toMin(d.end), len = en > st ? en - st : 1440 - st + en;
      for (let m = st; m < st + len; m += slot) { const day = (wd + Math.floor(m / 1440)) % 7; cnt[day][Math.floor((m % 1440) / slot)]++; }
    }
  }
  // only the hours markups come in (owner's setting; default Mon–Fri 6 PM – 3 AM Pakistan time)
  const win = db.profitGoal?.markupsWindow || { days: [1, 2, 3, 4, 5], start: '18:00', end: '03:00' };
  const mask = Array.from({ length: 7 }, () => new Array(N).fill(false));
  { const st = toMin(win.start), en = toMin(win.end), len = en > st ? en - st : 1440 - st + en;
    for (const wd of win.days) for (let m = st; m < st + len; m += slot) mask[(wd + Math.floor(m / 1440)) % 7][Math.floor((m % 1440) / slot)] = true; }
  const W = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], hm = (i) => `${pad(Math.floor((i * slot) / 60) % 24)}:${pad((i * slot) % 60)}`;
  const runs = (test0) => { const out = []; for (let wd = 0; wd < 7; wd++) { const test = (i) => mask[wd][i] && test0(cnt[wd][i]); let i = 0; while (i < N) { if (!test(i)) { i++; continue; } let j = i; while (j < N && test(j)) j++; out.push(`${W[wd]} ${hm(i)}–${j === N ? '24:00' : hm(j)}`); i = j; } } return out; };
  // group the same time range across days: "18:00–19:00 Mon–Fri"
  const group = (list) => {
    const by = new Map();
    for (const x of list) { const [d, r] = [x.slice(0, 3), x.slice(4)]; if (!by.has(r)) by.set(r, []); by.get(r).push(W.indexOf(d)); }
    return [...by.entries()].map(([r, ds0]) => { const night = toMin(r.slice(0, 5)) < toMin(win.start) && toMin(win.end) < toMin(win.start); // after midnight: belongs to the evening before
      const ds = night ? ds0.map((d) => (d + 6) % 7) : ds0; if (night) r = `${r} (night of)`; ds.sort((a, b) => a - b); const cons = ds.every((d, i) => !i || d === ds[i - 1] + 1); return `${r} ${ds.length > 2 && cons ? `${W[ds[0]]}–${W[ds[ds.length - 1]]}` : ds.map((d) => W[d]).join(', ')}`; });
  };
  return { people: members.length, window: win, gaps: group(runs((c) => c === 0)), crowded: group(runs((c) => c >= 3)) };
}
/** Admin's work plan: each project's target for the month, done, and what is needed per day – no money. */
function workPlan(now = Date.now()) {
  const today = todayStr(now), month = monthOf(today);
  const T = projectValues(month, now).goal?.targets; if (!T) return null;
  const doneOn = (x, date) => {
    const pr = projectById(x.id); let v = 0;
    for (const u of projectMembers(x.id)) v += x.perHour ? db.hours[workKey(u.username, x.id, date)] || 0 : doneFor(u.username, x.id, date) || 0;
    if (!x.perHour && pr?.includeAdmin) v += adminDone(x.id, date) || 0;
    return Math.round(v * 10) / 10;
  };
  const rows = T.rows.filter((x) => !x.fixed).map((x) => ({ id: x.id, name: x.name, unit: x.unit, perHour: x.perHour, target: x.qty, done: x.qtySoFar, left: x.left,
    needPerDay: x.needPerDay, daysLeft: x.daysLeft, normalPerDay: x.perDay, dailyMax: x.dailyMax || null, client: !!x.client, clientLess: x.clientNote ? { normal: x.clientNote.normal, pace: x.clientNote.pace } : null, today: doneOn(x, today) }));
  return { month, today, rows, ack: db.planAck?.[today] || null, doneOn };
}
const planText = (rows, k = 'needPerDay') => rows.filter((x) => x[k]).map((x) => `${x.name} ${x[k]}${x.perHour ? ' h' : ''}`).join(' · ');
/** 6 PM (start of markups time) on working days: today's plan to the admin; next morning: yesterday's work vs the plan to admin + owner. */
async function planNotifications(now = Date.now()) {
  const lp = localParts(now, db.settings.timezone), today = lp.date;
  const win = db.profitGoal?.markupsWindow || { days: [1, 2, 3, 4, 5], start: '18:00', end: '03:00' };
  const admins = db.users.filter((u) => u.role === 'admin' && u.active !== false).map((u) => u.username);
  const owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username);
  let sent = 0;
  db.planDay = db.planDay || {};
  if (admins.length && win.days.includes(weekday(today)) && lp.minutes >= toMin(win.start) && lp.minutes < toMin(win.start) + 180 && !db.pushLog[`plan|${today}`]) {
    const wp = workPlan(now);
    if (wp?.rows.length) {
      db.planDay[today] = wp.rows.map((x) => ({ id: x.id, name: x.name, perHour: x.perHour, need: x.needPerDay }));
      for (const k of Object.keys(db.planDay).sort().slice(0, -60)) delete db.planDay[k];
      sent += await pushOnce(`plan|${today}`, admins, { title: "🎯 Today's work plan", body: `${planText(wp.rows)}. Tap and press "Got it".`, tag: 'plan', url: '/' }, now);
    }
  }
  const prev = addDays(today, -1), plan = db.planDay[prev];
  if (plan && lp.minutes >= 3 * 60 + 30 && lp.minutes < 12 * 60 && !db.pushLog[`plansum|${prev}`]) {
    const wp = workPlan(now);
    const parts = plan.filter((x) => x.need).map((x) => { const row = wp?.rows.find((y) => y.id === x.id); const d = row ? wp.doneOn(row, prev) : 0; return `${d >= x.need * 0.95 ? '✅' : '⚠️'} ${x.name} ${d}/${x.need}${x.perHour ? ' h' : ''}`; });
    const ack = db.planAck?.[prev];
    if (parts.length) sent += await pushOnce(`plansum|${prev}`, [...admins, ...owners], { title: 'Yesterday vs the plan', body: `${parts.join(' · ')}${ack ? '' : ' · plan not confirmed'}`, tag: 'plansum', url: '/' }, now);
  }
  return sent;
}
/** Owner's adviser: from this month's numbers – hire or not, room to spend, new project / client needed or not. */
function adviser(pv, g, now) {
  const T = g.targets, out = [], rs = (n) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
  if (!T) return out;
  const month = pv.month, isCur = pv.daysSoFar > 0 && pv.daysSoFar < pv.daysInMonth;
  const cap = Object.fromEntries((pv.capacityRows || []).map((r) => [r.username, r.capacity]));
  const mkRow = T.rows.find((x) => x.auto), mpr = mkRow && projectById(mkRow.id);
  // markups people: what one person brings and costs
  const mkPeople = mpr ? projectMembers(mpr.id).filter((u) => u.role === 'user') : [];
  const fc = mpr ? markupsForecast(month, now) : null;
  const avgSal = mkPeople.length ? mkPeople.reduce((a, u) => a + (Number(u.salary) || 0), 0) / mkPeople.length : 15000;
  const roomPeople = mkPeople.filter((u) => cap[u.username]?.status === 'room');
  if (T.markups?.cannotCover) out.push({ k: 'act', t: 'Markups cannot cover all salaries', d: `Even at the best day (${T.markups.dailyMax} markups) every working day left, Markups reaches about ${T.markups.reach} this month – not the ${T.markups.cover} needed to pay every salary (${rs(T.salaries)}). The rest of the salaries comes from the other projects.` });
  // 1) Markups: work comes in one at a time – more people do not make more markups; check the pace and the coverage
  if (mkRow && isCur && mkRow.needPerDay != null && mkRow.daysLeft) {
    const pace = (fc?.people || []).reduce((a, x) => a + (x.perDay || 0), 0) + (fc?.admin && pv.daysSoFar ? fc.admin.done / pv.daysSoFar : 0);
    if (mkRow.needPerDay > pace * 1.1) out.push({ k: 'warn', t: 'Fewer markups coming in than needed', d: `The plan needs about ${mkRow.needPerDay} markups a day but about ${Math.round(pace)} a day are coming in. Markups come one at a time, so more people will not help – the gap has to come from the other projects or a new client.` });
    else if (pace > 0) out.push({ k: 'good', t: 'Markups on pace', d: `Needs about ${mkRow.needPerDay}/day, about ${Math.round(pace)}/day are coming in and done.` });
  }
  if (mkRow) {
    const cv = markupsCoverage(mkRow.id);
    if (cv.gaps.length) out.push({ k: 'warn', t: 'Times with nobody on Markups', d: `In markups time (${cv.window.start} – ${cv.window.end}), nobody is on a Markups shift at: ${cv.gaps.slice(0, 8).join(', ')}${cv.gaps.length > 8 ? ` and ${cv.gaps.length - 8} more` : ''}. If markups come in then, they wait (and may go to someone else). Raheel's own markups are not in this check.` });
    else if (cv.people) out.push({ k: 'good', t: 'Markups covered every minute', d: `Someone is on a Markups shift for all of markups time (${cv.window.start} – ${cv.window.end}).` });
    if (cv.crowded.length) out.push({ k: 'warn', t: '3 or more people on Markups at once', d: `At ${cv.crowded.slice(0, 6).join(', ')}${cv.crowded.length > 6 ? ' and more' : ''} 3+ people are on Markups. With one markup at a time, 2 are enough – the extra person could work on another project then.` });
  }
  // 2) even at full capacity the month is short → more people or a new project
  const daysLeftM = pv.daysInMonth - pv.daysSoFar;
  if (T.shortfall > 0 && isCur && daysLeftM < 12) {
    out.push({ k: 'warn', t: `About ${rs(T.shortfall)} short this month`, d: `Even with every project at what it can do, this month will end about ${rs(T.shortfall)} under the goal. ${g.inWindow ? 'It is too late to change much this month – the gap moves to the coming months of the goal year (their goals go up a little).' : `This month is before the goal year (starts ${g.startMonth}), so the gap does not carry over – the goal year starts fresh.`}` });
  } else if (T.shortfall > 0) {
    out.push({ k: 'act', t: 'Not enough work for the goal', d: `Even with every project at what it can do, ${rs(T.shortfall)} a month is missing. More people on the same projects will not fix it (Markups come one at a time, Samih depends on the client). You need a new project or client worth about ${rs(T.shortfall)} a month – and someone with free time to do it${roomPeople.length ? ` (${roomPeople.map((u) => u.name).join(', ')} ${roomPeople.length === 1 ? 'has' : 'have'} room now)` : ', or a new person for it'}.` });
  }
  // 3) room to spend (new staff or a new project) while still on goal
  const spare = T.profit - T.goal;
  if (spare > T.goal * 0.05 && !T.shortfall && (!isCur || g.onTrack)) {
    const k = Math.floor(spare / Math.max(1, avgSal));
    out.push({ k: 'good', t: 'Room to grow', d: `At these targets profit beats the goal by ${rs(spare)} a month. You could afford ${k ? `about ${k} more staff (at ~${rs(avgSal)} each)` : 'small extra costs'} and still reach the goal – best used to start a new project or client (not more people on Markups). ${isCur ? 'This month is on pace, so it is real.' : 'Spend only once the targets are actually being hit.'}` });
  }
  // 4) client-driven projects below their normal level
  if (isCur) for (const x of T.rows) {
    if (x.fixed || x.auto || !x.histAvg) continue;
    const pace = pv.daysSoFar ? (x.qtySoFar / pv.daysSoFar) * pv.daysInMonth : 0;
    if (x.client) { if (x.clientNote) out.push({ k: 'warn', t: `${x.name}: less work from the client`, d: `The client sent work for about ${x.clientNote.pace} h this month vs a normal ${x.clientNote.normal} h – about ${rs((x.clientNote.normal - x.clientNote.pace) * x.rate)} less. Samih depends on the client, so this gap has been moved to Markups (and the other projects with room).${T.shortfall > 0 ? ' What they cannot cover shows as short' + (g.inWindow ? ' and moves to the next months.' : '.') : ''}` }); continue; }
    if (pace < x.histAvg * 0.7) out.push({ k: 'warn', t: `${x.name} work has dropped`, d: `On pace for about ${Math.round(pace)} ${x.perHour ? 'h' : x.unit} vs a normal ${x.histAvg} – about ${rs((x.histAvg - pace) * x.rate)} less income. Ask the client for more work, or line up a new project to fill the gap.` });
  }
  // 5) too much income from one client
  const incomes = pv.projects.map((x) => ({ name: x.name, v: Math.max(0, x.income) })), total = incomes.reduce((a, x) => a + x.v, 0);
  const top = incomes.sort((a, b) => b.v - a.v)[0];
  if (top && total > 0 && top.v / total > 0.4) out.push({ k: 'warn', t: `${top.name} is ${Math.round((top.v / total) * 100)}% of income`, d: `If ${top.name} slows down, profit falls fast. A new project or client would make the business safer.` });
  // 5b) who to push to reach the ROI target
  try {
    const rp = roiPush(month, now), low = rp.rows.filter((x) => !x.ok);
    if (low.length && pv.daysSoFar >= 3) out.push({ k: 'act', t: `Push for ${Math.round(rp.target * 100)}% ROI: ${low.map((x) => x.name).join(', ')}`, d: low.map((x) => `${x.name} – ${x.project}: needs about ${x.perHour ? x.extra + ' h' : Math.ceil(x.extra) + ' ' + x.unit} more this month${x.perDay ? ` (${x.perDay}${x.perHour ? ' h' : ''}/day extra)` : ''}${x.client ? ' – depends on client work' : ''}`).join(' · ') });
  } catch (e) { console.error('roi push:', e.message); }
  // 6) people whose work brings less than their salary
  const vb = memberValues(month, now).rows.filter((r) => r.salary > 0 && r.value < r.salary && pv.daysSoFar >= 7);
  for (const r of vb) out.push({ k: 'warn', t: `${r.name}: work worth less than salary`, d: `Work so far ${rs(r.value)} vs salary so far ${rs(r.salary)}. Check if they have enough work, or move them to a project that needs people.` });
  return out;
}
/** Owner's profit goal (default Rs 10 lakh a month, Rs 1 crore a year): pace, gap and the push each project needs. */
function profitGoal(pv, now) {
  let monthly = db.profitGoal?.monthly ?? 1000000; const yearly = db.profitGoal?.yearly ?? 10000000;
  const { daysSoFar, daysInMonth: dim, month } = pv;
  if (db.profitGoal?.prevMonthly && db.profitGoal?.startMonth && month < db.profitGoal.startMonth) monthly = db.profitGoal.prevMonthly; // e.g. Dec 2026: old goal
  const profit = r2(pv.totalIncome - pv.totalSalary);
  // goal year: 12 months from the owner's start month (default: the month it was first used)
  const start = db.profitGoal?.startMonth || monthOf(todayStr(now));
  const addM = (mo, n) => { const [yy, mm] = mo.split('-').map(Number); const t = yy * 12 + (mm - 1) + n; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
  const yearEnd = addM(start, 11);
  const inWindow = month >= start && month <= yearEnd;
  // flexible year: this month's goal = what the year still needs ÷ months left (a weak month puts its gap on the months after it)
  let priorProfit = 0, monthsBefore = 0; const yearMonths = [];
  if (inWindow) {
    for (let mo = start; mo < month; mo = addM(mo, 1)) {
      const pv2 = projectValues(mo, now, true), pr2 = r2(pv2.totalIncome - pv2.totalSalary);
      priorProfit += pr2; monthsBefore++; yearMonths.push({ month: mo, profit: pr2 });
    }
  }
  const baseMonthly = monthly;
  if (inWindow && db.profitGoal?.flexYear !== false) monthly = r2(Math.max(monthly, Math.max(0, yearly - priorProfit) / (12 - monthsBefore))); // never below the monthly goal
  const frac = daysSoFar / dim || 0;
  const left = Math.max(1, dim - daysSoFar);
  const pace = daysSoFar ? r2((profit / daysSoFar) * dim) : 0;
  const totalInc = pv.projects.reduce((a, x) => a + Math.max(0, x.income), 0);
  // Smart split, recalculated on every new work entry:
  // 1) each project continues at its real pace so far, but never above the work available (caps, e.g. Rosor 140 h);
  // 2) whatever is still missing goes FIRST to projects that can push extra (Markups), then to others with work left.
  const caps = db.profitGoal?.caps || { rosor: 140 };
  const flex = db.profitGoal?.flex || { markups: true };
  const projects = pv.projects.map((x) => {
    const pr = projectById(x.id);
    const perHour = pr?.billing === 'hour';
    const rate = perHour ? pr.incomePerHour || 0 : pr?.incomePerUnit || 0;
    const unitsSoFar = x.people.reduce((a, y) => a + y.work.filter((w) => !!w.perHour === perHour).reduce((b, w) => b + w.qty, 0), 0);
    const nowPerDay = daysSoFar ? unitsSoFar / daysSoFar : 0;
    const cap = caps[x.id] ? Number(caps[x.id]) : null;
    const dailyMax = db.profitGoal?.daily?.[x.id] ? Number(db.profitGoal.daily[x.id]) : null; // realistic most per day (set by the owner)
    const room0 = Math.min(cap != null ? Math.max(0, cap - unitsSoFar) : Infinity, dailyMax != null ? dailyMax * left : Infinity); // work still possible this month
    const baseUnits = Math.min(nowPerDay * left, room0);                  // what the current pace brings, within the work available
    const fullSalary = frac ? x.salary / frac : x.salary;
    const salaryLeft = Math.max(0, fullSalary - x.salary);
    return { id: x.id, name: x.name, perHour, rate, cap, dailyMax, unitsSoFar, nowPerDay, baseUnits, room: room0 - baseUnits, flex: !!flex[x.id], fixed: !rate && !!pr?.monthlyIncome,
      soFar: r2(x.income - x.salary), projected: r2(x.income - x.salary + baseUnits * rate - salaryLeft), extraUnits: 0, unit: perHour ? 'hours' : pr?.unit || 'markups' };
  });
  let gap = monthly - projects.reduce((a, x) => a + x.projected, 0);
  const give = (list) => { // share the gap between these projects (by their pace, or equally), each up to the work it has left
    for (let round = 0; round < 5 && gap > 1; round++) {
      const open = list.filter((x) => x.rate && x.room > 0.01);
      if (!open.length) return;
      const w = open.reduce((a, x) => a + (x.nowPerDay * x.rate || 1), 0);
      let used = 0;
      for (const x of open) {
        const want = (gap * (x.nowPerDay * x.rate || 1)) / w / x.rate;
        const take = Math.min(want, x.room);
        x.extraUnits += take; x.room -= take; used += take * x.rate;
      }
      gap -= used; if (used < 1) return;
    }
  };
  if (gap > 0) give(projects.filter((x) => x.flex)); // client-driven projects keep their pace – they are not pushed beyond it
  for (const x of projects) {
    x.needUnitsPerDay = x.rate ? Math.round(((x.baseUnits + x.extraUnits) / left) * 10) / 10 : null;
    x.extraPerDay = x.rate ? Math.round((x.extraUnits / left) * 10) / 10 : 0;
    x.expected = r2(x.projected + x.extraUnits * x.rate);
    x.capLeft = x.cap != null ? Math.max(0, Math.round((x.cap - x.unitsSoFar) * 10) / 10) : null;
    x.atLimit = x.cap != null && x.room <= 0.01 && (x.extraUnits > 0 || x.nowPerDay * left >= x.cap - x.unitsSoFar);
    x.nowUnitsPerDay = Math.round(x.nowPerDay * 10) / 10; x.hoursSoFar = x.perHour ? Math.round(x.unitsSoFar * 60) / 60 : null;
    delete x.baseUnits; delete x.room; delete x.nowPerDay;
  }
  const shortfall = r2(Math.max(0, gap));
  // who can take the extra work: people on that project who still have room in their day
  const capOf = Object.fromEntries((pv.capacityRows || []).map((r) => [r.username, r]));
  for (const x of projects) {
    if (!(x.extraPerDay > 0)) continue;
    x.whoCan = projectMembers(x.id).map((u) => ({ name: u.name, c: capOf[u.username]?.capacity })).filter((y) => y.c && y.c.status === 'room')
      .map((y) => ({ name: y.name, spare: x.perHour ? y.c.spareHoursPerDay : y.c.spareMarkupsPerDay })).filter((y) => y.spare > 0).sort((a, b) => b.spare - a.spare);
  }
  const yearSoFar = inWindow ? priorProfit + profit : 0, monthsDone = inWindow ? monthsBefore + 1 : 0;
  const monthsLeft = inWindow ? 12 - monthsDone : 0;
  // full-year projection: months done + this month at its pace + the remaining months at this pace
  const projection = inWindow ? r2(yearSoFar - profit + (daysSoFar ? pace : profit) + monthsLeft * (daysSoFar ? pace : profit)) : null;
  return { monthly, yearly, profit, pace, gap: r2(monthly - pace), onTrack: pace >= monthly, daysLeft: dim - daysSoFar, needPerDay: r2(Math.max(0, monthly - profit) / left), projects,
    yearSoFar: r2(yearSoFar), startMonth: start, yearEnd, inWindow, monthsLeft, projection, caps, flex, daily: db.profitGoal?.daily || {}, shortfall, targets: projectTargets(pv, monthly, now),
    flexYear: inWindow && db.profitGoal?.flexYear !== false, baseMonthly, priorProfit: r2(priorProfit), monthsBefore, yearMonths, advice: [] };
}
/* ---------- I owe: office costs someone paid from their own pocket, paid back by the owner later ---------- */
function iOweOut(x, now = Date.now()) {
  const spent = r2(x.spent.reduce((a, y) => a + y.amount, 0)), paid = r2(x.paid.reduce((a, y) => a + y.amount, 0)), owe = r2(Math.max(0, spent - paid));
  let plan = null;
  if (x.plan?.amount > 0) { // fixed monthly pay-back (e.g. Rs 10,000 a month to Raheel)
    const mo = monthOf(todayStr(now)), paidMonth = r2(x.paid.filter((y) => y.when && monthOf(y.when) === mo).reduce((a, y) => a + y.amount, 0));
    const dueMonth = mo < x.plan.from ? 0 : r2(Math.max(0, Math.min(x.plan.amount, owe + paidMonth) - paidMonth));
    plan = { ...x.plan, month: mo, paidMonth, dueMonth, monthsLeft: Math.ceil(owe / x.plan.amount) };
  }
  return { ...x, total: spent, paidBack: paid, owe, plan };
}
/** Owner: on the plan's day each month, remind to pay back (e.g. "Pay Raheel Rs 10,000"). */
async function iOweReminders(now) {
  const owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username), lp = localParts(now, db.settings.timezone);
  if (!owners.length || lp.minutes < 11 * 60) return 0;
  let sent = 0;
  for (const x0 of db.iowe || []) { const x = iOweOut(x0, now); if (!x.plan?.dueMonth || Number(lp.date.slice(8)) < (x.plan.day || 1)) continue;
    sent += await pushOnce(`iowe|${x.id}|${x.plan.month}`, owners, { title: `💳 Pay ${x.name} Rs ${Math.round(x.plan.dueMonth).toLocaleString('en-PK')} this month`, body: `Office costs you owe: Rs ${Math.round(x.owe).toLocaleString('en-PK')} left. Tick it in Owner → Loans & I owe.`, tag: 'iowe', url: '/#owner/loans' }, now); }
  return sent;
}
/** Pay-backs in a month (for costs & profit): what was paid back, and this month's planned amount still to pay. */
function iOweCosts(month, now = Date.now()) {
  let paid = 0, due = 0; const cur = monthOf(todayStr(now));
  for (const x0 of db.iowe || []) { const x = iOweOut(x0, now);
    paid += x0.paid.filter((y) => y.when && monthOf(y.when) === month).reduce((a, y) => a + y.amount, 0);
    if (month === cur && x.plan) due += x.plan.dueMonth; }
  return { paid: r2(paid), due: r2(due) };
}
function iOweLine(b, needNote) {
  const amount = Number(String(b.amount ?? '').replace(/[, ]/g, '')); if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) bad('Enter the amount');
  const note = String(b.note || '').trim().slice(0, 200); if (needNote && !note) bad('What was it for? (rent, tea, …)');
  return { id: crypto.randomBytes(5).toString('hex'), amount: r2(amount), when: isDate(b.when) ? b.when : todayStr(), note };
}
/* ---------- loans given by the owner ---------- */
function validLoan(b) {
  const name = String(b.name || '').trim().slice(0, 80); if (!name) bad('Who did you give it to?');
  const amt = (v) => { const n = Number(String(v ?? '').replace(/[, ]/g, '')); if (!Number.isFinite(n) || n < 0 || n > 1e11) bad('Bad amount'); return r2(n); };
  const given = (Array.isArray(b.given) ? b.given : []).slice(0, 50).map((x) => ({ amount: amt(x.amount), approx: !!x.approx,
    when: /^\d{4}-\d{2}(-\d{2})?$/.test(String(x.when || '')) ? String(x.when) : null, note: String(x.note || '').trim().slice(0, 120) })).filter((x) => x.amount > 0);
  if (!given.length) bad('Add at least one amount you gave');
  const back = (Array.isArray(b.back) ? b.back : []).slice(0, 100).map((x) => ({ amount: amt(x.amount), when: isDate(x.when) ? x.when : null, note: String(x.note || '').trim().slice(0, 120) })).filter((x) => x.amount > 0);
  return { name, phone: String(b.phone || '').trim().slice(0, 20), given, back, remind: b.remind !== false, settled: !!b.settled, note: String(b.note || '').trim().slice(0, 500) };
}
function loanOut(l) {
  const total = r2(l.given.reduce((a, x) => a + x.amount, 0)), paid = r2(l.back.reduce((a, x) => a + x.amount, 0));
  const first = l.given.map((x) => x.when).filter(Boolean).sort()[0] || null;
  return { ...l, total, paid, owed: r2(Math.max(0, total - paid)), hasApprox: l.given.some((x) => x.approx), since: first, wa: waDigits(l.phone) };
}
/** Once a day (owner's chosen hour): who still owes money – ask them. */
/** Owner: a salary part with a date (e.g. Raheel's dispatch Rs 40,000 on the 15th) – remind on that day. */
async function salaryPartReminders(now) {
  const owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username);
  const today = todayStr(now);
  if (!owners.length || localParts(now, db.settings.timezone).minutes < 11 * 60) return 0;
  let sent = 0;
  for (const [k, l] of Object.entries(db.salaryPays || {})) for (const x of l || []) {
    if (x.status === 'paid' || x.dueDate !== today) continue;
    const [un, mo] = k.split('|');
    sent += await pushOnce(`salpart|${x.id}`, owners, { title: `💵 ${findUser(un)?.name || un}: Rs ${Math.round(x.amount).toLocaleString('en-PK')} due today`, body: `${x.payer}${x.note ? ' – ' + x.note : ''} for ${mo}. Tick it in Owner → Salary payments when paid.`, tag: 'salpart', url: '/#owner' }, now);
  }
  return sent;
}
async function loanReminders(now) {
  if (db.loanReminder === false) return 0;
  const owners = db.users.filter((u) => u.role === 'owner').map((u) => u.username);
  const today = todayStr(now);
  if (!owners.length || localParts(now, db.settings.timezone).minutes < (db.loanReminderHour ?? 11) * 60) return 0;
  const due = (db.loans || []).map(loanOut).filter((x) => !x.settled && x.remind && x.owed > 0 && x.askedAt !== today).sort((a, b) => b.owed - a.owed);
  if (!due.length) return 0;
  const fmt = (x) => `${x.name} ${x.hasApprox ? '~' : ''}Rs ${Math.round(x.owed).toLocaleString('en-PK')}`;
  return pushOnce(`loans|${today}`, owners, { title: `💸 Ask for your money (${due.length})`, body: due.slice(0, 4).map(fmt).join(' · ') + (due.length > 4 ? ` · +${due.length - 4} more` : ''), tag: 'loans', url: '/#owner/loans' }, now);
}
/* ---------- owner side deals ---------- */
function validDeal(b) {
  const type = b.type === 'investment' ? 'investment' : 'deal';
  const title = String(b.title || '').trim().slice(0, 100); if (!title) bad('Give it a name');
  const money0 = (v, label) => { if (v === '' || v == null) return 0; const n = Number(String(v).replace(/[, ]/g, '')); if (!Number.isFinite(n) || n < 0 || n > 1e11) bad(`Bad ${label}`); return r2(n); };
  const start = isDate(b.start) ? b.start : null, end = isDate(b.end) ? b.end : null;
  if (start && end && end < start) bad('End date is before the start date');
  let days = b.days === '' || b.days == null ? null : Number(b.days);
  if (days != null && (!Number.isFinite(days) || days < 0 || days > 36500)) bad('Bad number of days');
  const payments = (Array.isArray(b.payments) ? b.payments : []).slice(0, 50).map((x) => ({ to: String(x.to || '').trim().slice(0, 60), amount: money0(x.amount, 'payment'), note: String(x.note || '').trim().slice(0, 120), paid: x.paid !== false }))
    .filter((x) => x.to || x.amount);
  return { type, title, start, end, days, received: money0(b.received, 'amount received'), payments, invested: money0(b.invested, 'amount invested'), returned: money0(b.returned, 'amount back'),
    status: b.status === 'open' ? 'open' : 'done', note: String(b.note || '').trim().slice(0, 500) };
}
/** Profit, days and rates for a side deal. */
function dealOut(d) {
  const days = d.days != null ? d.days : d.start && d.end ? Math.max(1, Math.round((Date.parse(d.end) - Date.parse(d.start)) / 86400000) + 1) : null;
  const inAmount = d.type === 'investment' ? d.returned : d.received;
  const outAmount = d.type === 'investment' ? d.invested : r2(d.payments.reduce((a, x) => a + x.amount, 0));
  const unpaid = d.type === 'deal' ? r2(d.payments.filter((x) => !x.paid).reduce((a, x) => a + x.amount, 0)) : 0;
  const profit = r2(inAmount - outAmount);
  const roi = outAmount ? Math.round((profit / outAmount) * 1000) / 10 : null;
  return { ...d, daysUsed: days, inAmount, outAmount, unpaid, profit, perDay: days ? r2(profit / days) : null,
    roi, yearly: d.type === 'investment' && roi != null && days ? Math.round((roi * 365 / days) * 10) / 10 : null, margin: inAmount ? Math.round((profit / inAmount) * 1000) / 10 : null };
}
const HOOK_AUTHOR = 'jobbot';
/** Unique jobs per person for one work day (12 pm – 12 pm company time) in a chat group. */
async function jobSummary(gid, date, now) {
  const day = isDate(date) ? date : todayStr(now - 12 * 3600000);
  const from = zonedToUtc(day, '12:00', db.settings.timezone), to = zonedToUtc(addDays(day, 1), '12:00', db.settings.timezone);
  // every chat the tracker posts to (AGM Group + the private one) counts together
  const gids = [...new Set([gid, agmGroup()?.id, db.chatGroups.find((x) => x.jobsPrivate)?.id].filter(Boolean))];
  const list = (await Promise.all(gids.map((id) => chatStore.list(id, from - 1, 2000)))).flat()
    .filter((x) => x.author === HOOK_AUTHOR && x.at < to).sort((a, b) => a.at - b.at);
  const per = new Map();
  for (const x of list) {
    const first = String(x.text || '').split('\n')[0].replace(/^📋\s*/, '');
    const parts = first.split(' – ');
    if (parts.length < 2) continue;
    const user = parts[0].trim(); const job = (parts.length >= 3 ? parts.slice(1, -1) : parts.slice(1)).join(' – ').trim();
    if (!user || !job) continue;
    const key = user.toLowerCase();
    if (!per.has(key)) per.set(key, { name: user, jobs: new Map() });
    const jk = job.toLowerCase().replace(/\s+/g, ' ');
    if (!per.get(key).jobs.has(jk)) per.get(key).jobs.set(jk, { job, at: x.at });
  }
  // only OUR team counts: names that match someone in the app (other companies' people on the tracker are left out)
  const ours = new Set(db.users.filter((u) => u.active !== false && u.role !== 'owner').map((u) => String(u.name).trim().toLowerCase()));
  const all = [...per.values()].map((x) => ({ name: x.name, count: x.jobs.size, jobs: [...x.jobs.values()], ours: ours.has(x.name.toLowerCase()) })).sort((a, b) => b.count - a.count);
  const people = all.filter((x) => x.ours);
  const others = all.filter((x) => !x.ours).map((x) => ({ name: x.name, count: x.count }));
  return { date: day, from, people, others, total: people.reduce((a, x) => a + x.count, 0), messages: list.length };
}
/** Private job-tracker chat that only the owner sees (testing / before approving). */
function jobsPrivateGroup(now) {
  let g = db.chatGroups.find((x) => x.jobsPrivate);
  const owner = db.users.find((u) => u.role === 'owner');
  if (!g) {
    g = { id: crypto.randomBytes(6).toString('hex'), name: 'Job tracker (only you)', photo: null, members: owner ? [owner.username] : [], createdBy: owner?.username || 'admin', at: now, lastAt: now, lastText: 'Job tracker messages arrive here', lastAuthor: owner?.username || 'admin', jobsPrivate: true };
    db.chatGroups.push(g);
  }
  return g;
}
const HOOK_ORIGINS = ['https://kensgs.azurewebsites.net'];
const displayName = (un) => { if (un === HOOK_AUTHOR) return '🤖 Job tracker'; const u = findUser(un); return u ? u.name : un; }; // just the name (no "(Owner)" / "(Admin)")
function cleanPhoto(v) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) bad('Bad picture');
  if (v.length > 200000) bad('Group picture is too big');
  return v;
}

/* ------------------------------------------------------------------ */
/* HTTP plumbing                                                        */
/* ------------------------------------------------------------------ */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };

function send(res, status, body, headers = {}) {
  const isStr = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-App-Version': appVersion(), // phones compare this and reload when a new version is deployed
    ...headers,
  });
  res.end(isStr ? body : JSON.stringify(body));
}
function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
    try { return Promise.resolve(req.body.length ? JSON.parse(String(req.body)) : {}); } catch { return Promise.reject(new HttpError(400, 'Invalid JSON')); }
  }
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 4e6) { reject(new HttpError(413, 'Too large')); req.destroy(); } });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).sid;
  const s = token && db.sessions[token];
  if (!s || s.expires < Date.now()) return null;
  const u = findUser(s.username);
  return u && u.active ? u : null;
}
function cleanSessions() {
  const now = Date.now();
  for (const [k, v] of Object.entries(db.sessions)) if (v.expires < now) delete db.sessions[k];
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
let ASSETS = null;
try { ASSETS = require('./static-assets.js'); } catch { /* fall back to public/ on disk */ }
let APP_VERSION = null;
function appVersion() {
  if (APP_VERSION) return APP_VERSION;
  const h = crypto.createHash('sha1');
  for (const f of ['/index.html', '/client.js', '/style.css']) {
    try { h.update(ASSETS ? ASSETS[f] || '' : fs.readFileSync(path.join(PUBLIC_DIR, f))); } catch {}
  }
  return (APP_VERSION = h.digest('hex').slice(0, 12));
}
/** Page files: prepared once (compressed + fingerprint) so phones download them small, and not again when unchanged. */
const zlib = require('zlib');
const staticCache = new Map();
function prepared(name, buf) {
  let x = staticCache.get(name);
  if (!x) {
    const text = /\.(js|css|html|svg|webmanifest)$/.test(name);
    x = { buf, etag: '"' + crypto.createHash('sha1').update(buf).digest('base64').slice(0, 20) + '"',
      br: text ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : null,
      gz: text ? zlib.gzipSync(buf, { level: 9 }) : null };
    staticCache.set(name, x);
  }
  return x;
}
function sendStatic(req, res, name, buf) {
  const x = prepared(name, buf);
  const h = { 'Content-Type': MIME[path.extname(name)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ETag: x.etag, Vary: 'Accept-Encoding',
    // pictures rarely change: keep a day; app files are re-checked every time (cheap thanks to the fingerprint)
    'Cache-Control': /\.(png|ico|svg)$/.test(name) ? 'public, max-age=86400' : name === '/hear-engine.js' ? 'public, max-age=604800' : 'no-cache',
    // "cross-origin isolated": lets the better hearing (Whisper) use every processor core. credentialless = pictures, radio and links from other sites still work
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
  if (req.headers['if-none-match'] === x.etag) { res.writeHead(304, h); return res.end(); }
  const ae = String(req.headers['accept-encoding'] || '');
  if (x.br && /\bbr\b/.test(ae)) { res.writeHead(200, { ...h, 'Content-Encoding': 'br' }); return res.end(x.br); }
  if (x.gz && /\bgzip\b/.test(ae)) { res.writeHead(200, { ...h, 'Content-Encoding': 'gzip' }); return res.end(x.gz); }
  res.writeHead(200, h); return res.end(x.buf);
}
/** 🧠 the Whisper engine (open-source @huggingface/transformers 4.4.0, Apache-2.0), served from this site so it can use every
 *  processor core (extra threads must come from the same site). Fetched once from the public npm CDN and checked against a fixed fingerprint. */
const HEAR_ENGINE_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0/dist/transformers.min.js';
const HEAR_ENGINE_SHA256 = '18d9d80795bc14f6ff6e31809c83213a3b851d61b59a259ffa4e1de835729f56';
let hearEngineBuf = null, hearEngineLoading = null;
function hearEngine() {
  if (hearEngineBuf) return Promise.resolve(hearEngineBuf);
  return (hearEngineLoading = hearEngineLoading || (async () => {
    try {
      const r = await fetch(HEAR_ENGINE_URL); if (!r.ok) throw new HttpError(502, 'Could not get the hearing engine (' + r.status + ')');
      const buf = Buffer.from(await r.arrayBuffer());
      if (crypto.createHash('sha256').update(buf).digest('hex') !== HEAR_ENGINE_SHA256) throw new HttpError(502, 'The hearing engine file is not the expected one');
      return (hearEngineBuf = buf);
    } finally { hearEngineLoading = null; }
  })());
}
function serveStatic(req, res, pathname) {
  const name = pathname === '/' ? '/index.html' : pathname;
  if (ASSETS) {
    const key = Object.prototype.hasOwnProperty.call(ASSETS, name) && !name.startsWith('/__') ? name : '/index.html';
    const cached = staticCache.get(key);
    return sendStatic(req, res, key, cached ? cached.buf : Buffer.from(ASSETS[key], 'base64'));
  }
  let file = path.normalize(path.join(PUBLIC_DIR, name));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  try {
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
    sendStatic(req, res, '/' + path.relative(PUBLIC_DIR, file), fs.readFileSync(file));
  } catch (e) {
    console.error('Static file error:', e.message);
    send(res, 500, 'Page files are missing from this deployment.');
  }
}

/* ------------------------------------------------------------------ */
/* Routes                                                               */
/* ------------------------------------------------------------------ */
const failedLogins = new Map(); // ip -> { count, until }

async function api(req, res, url, body) {
  const p = url.pathname;
  const m = req.method;
  const now = Date.now();

  if (p === '/api/health' && m === 'GET') {
    let dbMs = null;
    if (DATABASE_URL) { const t = []; for (let i = 0; i < 3; i++) { const t0 = Date.now(); await chatQuery('SELECT 1'); t.push(Date.now() - t0); } dbMs = Math.round(t.reduce((a, x) => a + x, 0) / t.length); }
    return send(res, 200, { ok: true, storage: DATABASE_URL ? 'postgres' : 'file', users: db.users.length, time: new Date(now).toISOString(), version: 'fast-chat',
      serverRegion: process.env.VERCEL_REGION || null, dbHost: DATABASE_URL ? (DATABASE_URL.match(/@([^/:]+)/) || [])[1]?.replace(/^[^.]+\./, '') : null, dbRoundTripMs: dbMs });
  }
  if (p === '/api/login' && m === 'POST') {
    const ip = req.socket.remoteAddress;
    const f = failedLogins.get(ip);
    if (f && f.until > now) throw new HttpError(429, 'Too many attempts. Try again in a minute.');
    const u = findUser(body.username);
    if (!u || !u.active || !checkPassword(body.password || '', u)) {
      const c = (f?.count || 0) + 1;
      failedLogins.set(ip, { count: c, until: c >= 5 ? now + 60000 : 0 });
      throw new HttpError(401, 'Wrong username or password');
    }
    failedLogins.delete(ip);
    cleanSessions();
    const token = crypto.randomBytes(32).toString('hex');
    db.sessions[token] = { username: u.username, expires: now + SESSION_DAYS * 864e5 };
    await saveDb();
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { user: publicUser(u) }, {
      'Set-Cookie': `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`,
    });
  }
  if (p === '/api/cron') {
    // Called by an outside timer every few minutes: /api/cron?key=...
    if (!db.cronKey || url.searchParams.get('key') !== db.cronKey) throw new HttpError(403, 'Bad key');
    const sent = await runNotifications(now);
    await saveDb();
    return send(res, 200, { ok: true, sent, at: new Date(now).toISOString() });
  }
  // messages from the job tracker (Tampermonkey on another site): key-protected, can only post in the AGM Group
  if (p === '/api/hook/message') {
    if (m !== 'POST') throw new HttpError(405, 'Use POST');
    const h = db.hook;
    if (!h || !h.enabled || !h.key) throw new HttpError(403, 'Messages from outside are turned off');
    const given = String(req.headers['x-atlas-key'] || body.key || '');
    if (given.length !== h.key.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(h.key))) throw new HttpError(401, 'Wrong key');
    const minute = Math.floor(now / 60000);
    if (!db.hookRate || db.hookRate.minute !== minute) db.hookRate = { minute, n: 0 };
    if (++db.hookRate.n > 30) throw new HttpError(429, 'Too many messages – max 30 a minute');
    const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);
    const userIn = clean(body.user, 60), job = clean(body.job, 150), date = clean(body.date, 40), extra = clean(body.text, 500);
    if (!job && !extra) bad('Send at least "job" or "text"');
    const who = userIn ? db.users.find((u) => u.active !== false && String(u.name).trim().toLowerCase() === userIn.toLowerCase())
      || findUser(userIn) : null;
    const owner = db.users.find((u) => u.role === 'owner');
    const isPublic = h.mode === 'public';
    let g = isPublic ? agmGroup() : jobsPrivateGroup(now);
    if (!g) {
      g = { id: crypto.randomBytes(6).toString('hex'), name: 'AGM Group', photo: null, members: db.users.filter((u) => u.active !== false).map((u) => u.username), createdBy: owner?.username || 'admin', at: now, lastAt: now, lastText: 'Group created', lastAuthor: owner?.username || 'admin' };
      db.chatGroups.push(g);
    }
    const name = who ? who.name : userIn;
    const text = [`📋 ${[name, job, date].filter(Boolean).join(' – ')}`, extra].filter(Boolean).join('\n');
    const mentions = isPublic && who && g.members.includes(who.username) ? [who.username] : [];
    const msg = { id: crypto.randomBytes(8).toString('hex'), groupId: g.id, author: HOOK_AUTHOR, text, image: null, imageType: null, at: now, mentions };
    await chatStore.insert(msg);
    g.lastAt = now; g.lastText = text.slice(0, 200); g.lastAuthor = HOOK_AUTHOR;
    // notify everyone on Markups (the named person gets the stronger @mention one)
    // public: everyone on Markups; private (testing): only the owner
    const markupsPeople = isPublic ? [...new Set([...projectMembers('markups').map((u) => u.username), ...mentions])].filter((u) => g.members.includes(u)) : g.members.slice();
    if (mentions.length) pushLater(mentions, { title: `📋 Job update for you`, body: text.slice(0, 160), tag: `mention-${msg.id}`, url: `/#chat/${g.id}`, gid: g.id, important: true });
    pushLater(markupsPeople.filter((u) => !mentions.includes(u)), { title: `📋 ${g.name}`, body: text.slice(0, 160), tag: `chat-${g.id}`, url: `/#chat/${g.id}`, gid: g.id });
    h.lastAt = now; h.count = (h.count || 0) + 1;
    await saveDb();
    return send(res, 200, { ok: true, mode: isPublic ? 'public' : 'private', posted: text, group: g.name, matchedUser: who ? who.name : null, notified: markupsPeople.length });
  }
  if (p === '/api/logout' && m === 'POST') {
    const token = parseCookies(req).sid;
    if (token && db.sessions[token]) { delete db.sessions[token]; await saveDb(); }
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
  }

  const me = currentUser(req);
  if (!me) throw new HttpError(401, 'Please log in');
  if (req.headers['x-app-bg'] !== '1') presence.seen(me.username, now).catch(() => {}); // "last seen" (only while the app is open on screen)
  // set up the built-in 5-minute timer once (on any saved request) – replaces the outside cron service
  if (SERVERLESS && m !== 'GET') await setupDbTimer(req.headers['x-forwarded-host'] || req.headers.host, now).catch((e) => console.error('db timer:', e.message));

  /* ----- English trainer (dispatch dialogues) ----- */
  if (p.startsWith('/api/trainer')) {
    if (!canTrain(me)) throw new HttpError(403, 'The English trainer is only for the dispatch team');
    const T = (db.trainer = db.trainer || { users: ['aliakbar', 'raheel'], scores: {}, dialogues: [] });
    if (p === '/api/trainer' && m === 'GET') {
      const people = me.role === 'owner' ? Object.entries(T.scores || {}).map(([un, x]) => ({ username: un, name: displayName(un), ...x })) : null;
      const said = me.role === 'owner' ? Object.entries(T.said || {}).flatMap(([un, xs]) => xs.map((x) => ({ ...x, username: un, name: displayName(un) }))) : (T.said?.[me.username] || []).map((x) => ({ ...x, username: me.username }));
      return send(res, 200, { dialogues: T.dialogues, rules: T.rules || [], greeting: T.greeting || '', hold: T.hold || '', rapidSecs: T.rapidSecs || 90, ...(me.role === 'owner' ? { diags: T.diags || [] } : {}), ...(me.role === 'owner' || me.role === 'admin' ? { audios: (T.audios || []).slice().reverse() } : {}), eta: T.eta || '40 to 50 minutes', me: T.scores?.[me.username] || null, people, users: me.role === 'owner' ? T.users : undefined, said, drills: T.drills?.[me.username] || {}, botStats: T.botStats?.[me.username] || {}, alts: T.alts || {}, prefer: T.prefer || {}, accept: T.accept || {}, pending: me.role === 'owner' || me.role === 'admin' ? (T.pending || []).filter((x) => x.status === 'new') : null, course: T.course?.[me.username] || { steps: {}, dlg: [] }, isNewbie: (T.newbies || []).includes(me.username), coursePeople: me.role === 'owner' || me.role === 'admin' ? (T.newbies || []).map((un) => ({ username: un, name: displayName(un), steps: T.course?.[un]?.steps || {}, dlg: T.course?.[un]?.dlg || [], hist: T.course?.[un]?.hist || {}, restarts: T.course?.[un]?.restarts || 0, practice: T.scores?.[un] || null })) : null,
        staff: me.role === 'owner' || me.role === 'admin' ? db.users.filter((u) => u.role !== 'owner' && u.role !== 'admin' && u.active !== false).map((u) => ({ username: u.username, name: displayName(u.username) })) : null, botLearn: (T.botLogs || []).slice(0, 150).map((L) => ({ id: 'bot-' + L.id, party: L.party, title: '🤖 ' + L.title, lines: L.lines.reduce((out, l, i, all) => { // only caller line → good or corrected answer pairs
  if (l.who !== 'me') return out; const good = l.corrected || (l.score >= 80 && !(l.tips || []).length && String(l.text).split(' ').length >= 3 ? l.text : ''); const q = all[i - 1];
  if (good && q && q.who === 'them') out.push({ who: 'them', text: q.text }, { who: 'me', text: good }); return out; }, []) })).filter((d) => d.lines.length), botLogs: (T.botLogs || []).filter((x) => me.role === 'owner' || me.role === 'admin' || x.by === me.username).slice(0, 60) });
    }
    if (p === '/api/trainer' && m === 'POST') {
      const d = { id: crypto.randomBytes(6).toString('hex'), ...cleanDialogue(body), by: me.name || me.username, at: now };
      T.dialogues.push(d); await saveDb(); return send(res, 200, d);
    }
    const tm = p.match(/^\/api\/trainer\/([a-f0-9]{12})$/);
    if (tm && m === 'PUT') { const d = T.dialogues.find((x) => x.id === tm[1]); if (!d) throw new HttpError(404, 'Not found'); Object.assign(d, cleanDialogue(body, d), { editedBy: me.name || me.username, editedAt: now }); if (d.fromCall && (me.role === 'owner' || me.role === 'admin')) d.reviewed = body.reviewed !== false; /* fixed by the owner / admin = checked */ await saveDb(); return send(res, 200, d); }
    if (tm && m === 'DELETE') { T.dialogues = T.dialogues.filter((x) => x.id !== tm[1]); await saveDb(); return send(res, 200, { ok: true }); }
    if (p === '/api/trainer/said' && m === 'POST') { // what the dispatcher really said on calls (button held) – for the coach
      T.said = T.said || {};
      if (Array.isArray(body.remove)) { // take lines out of the coach (own lines; the owner can remove anyone's)
        const rm = new Set(body.remove.map((x) => String(x).toLowerCase()));
        for (const [un, xs] of Object.entries(T.said)) if (me.role === 'owner' || un === me.username) T.said[un] = xs.filter((x) => !rm.has(x.text.toLowerCase()));
        await saveDb(); return send(res, 200, { ok: true });
      }
      const list = T.said[me.username] = T.said[me.username] || [];
      for (const t of (Array.isArray(body.lines) ? body.lines : []).slice(0, 60)) { const text = fixTalk(String(t || '').trim()).slice(0, 400); if (text.split(/\s+/).length >= 3 && !list.some((x) => x.text.toLowerCase() === text.toLowerCase())) list.push({ text, at: now }); }
      if (list.length > 300) list.splice(0, list.length - 300);
      await saveDb(); return send(res, 200, { ok: true, count: list.length });
    }
    if (p === '/api/trainer/botlog' && m === 'POST') { // every call with the bot is kept, so it can be checked and corrected later
      const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 120).map((l) => ({ who: l.who === 'me' ? 'me' : 'them', text: fixTalk(l.text || '').slice(0, 400), ...(l.who === 'me' ? { score: Math.max(0, Math.min(100, Number(l.score) || 0)), best: String(l.best || '').slice(0, 400), tips: (Array.isArray(l.tips) ? l.tips : []).slice(0, 6).map((t) => String(t).slice(0, 200)), fixed: String(l.fixed || '').slice(0, 400) } : {}) })).filter((l) => l.text);
      if (!lines.length) bad('Empty call');
      T.botLogs = T.botLogs || [];
      const log = { id: crypto.randomBytes(6).toString('hex'), by: me.username, name: displayName(me.username), at: now, key: String(body.key || '').slice(0, 80), title: String(body.title || '').slice(0, 160), party: String(body.party || '').slice(0, 20), score: Math.max(0, Math.min(100, Number(body.score) || 0)), lines };
      T.botLogs.unshift(log); T.botLogs = T.botLogs.slice(0, 300);
      await saveDb(); return send(res, 200, log);
    }
    if (p.startsWith('/api/trainer/botlog/') && (m === 'DELETE' || m === 'PUT')) {
      const L = (T.botLogs || []).find((x) => x.id === p.split('/').pop()); if (!L) throw new HttpError(404, 'Not found');
      if (!(me.role === 'owner' || L.by === me.username)) throw new HttpError(403, 'Not yours');
      if (m === 'DELETE') T.botLogs = T.botLogs.filter((x) => x !== L);
      else { const i = Number(body.i); if (L.lines[i]?.who === 'me') { L.lines[i].corrected = String(body.text || '').trim().slice(0, 400); L.editedBy = me.username; } }
      await saveDb(); return send(res, 200, { ok: true });
    }
    if (p === '/api/trainer/prefer' && m === 'POST') { // 👍 the app's suggestion was good / 👎 the dispatcher's own answer is better – learn it
      const sug = String(body.suggested || '').trim().slice(0, 400);
      let better = String(body.better || '').trim().replace(/\s+/g, ' ').replace(/\bi\b/g, 'I').slice(0, 400); // tidy the spoken words
      if (better) { better = better.charAt(0).toUpperCase() + better.slice(1); if (!/[.?!]$/.test(better)) better += /^(can|could|may|what|where|when|how|is|are|do|does|will|would)\b/i.test(better) ? '?' : '.'; }
      if (!sug) bad('Missing suggestion');
      T.votes = T.votes || {}; const v = T.votes[sug] = T.votes[sug] || { up: 0, down: 0 };
      if (body.accept) { v.up++; if (T.prefer?.[sug] && body.keepOriginal) delete T.prefer[sug]; }
      else if (!(me.role === 'owner' || me.role === 'admin')) { // staff: the owner / admin checks it first
        if (!better || better.split(/\s+/).length < 3) bad('Your answer is too short');
        T.pending = T.pending || []; T.pending.push({ id: crypto.randomBytes(6).toString('hex'), status: 'new', party: ['driver', 'client', 'insurance'].includes(body.party) ? body.party : 'client', q: String(body.context || '').trim().slice(0, 400) || '(no question)', a: better, said: '', hint: sug, callId: '', callTitle: body.fromBot ? 'Bot call – “my answer is right”' : 'Live call – “mine is better”', by: me.username, name: displayName(me.username), at: now });
        await saveDb(); return send(res, 200, { prefer: T.prefer || {}, review: true });
      }
      else {
        if (!better || better.split(/\s+/).length < 4) bad('Your answer is too short – it may have been cut off');
        if (!better || better.split(/\s+/).length < 2) bad('Missing your answer');
        if (!body.learnOnly) { // (learnOnly: the app had no answer – only learn it for this question)
          v.down++; T.prefer = T.prefer || {}; T.prefer[sug] = better;
          T.alts = T.alts || {}; const a = T.alts[sug] = T.alts[sug] || []; if (!a.some((x) => x.toLowerCase() === better.toLowerCase())) { a.push(better); if (a.length > 6) a.shift(); }
        }
        const ctx = String(body.context || '').trim().slice(0, 400), party = ['driver', 'client', 'insurance'].includes(body.party) ? body.party : '';
        T.preferLog = (T.preferLog || []).concat({ sug, better, ctx, party, by: me.username, at: now }).slice(-300);
        if (ctx && party) { // the caller's words + the dispatcher's better answer → a learned dialogue (used by live hints and bot calls)
          const title = '🧠 Learned from the team – ' + { driver: 'driver', client: 'customer', insurance: 'insurance' }[party];
          let d = T.dialogues.find((x) => x.learned && x.party === party);
          if (!d) { d = { id: crypto.randomBytes(6).toString('hex'), party, title, situation: 'Answers the dispatchers said were better than the app\'s suggestion (👎 Mine is better).', by: displayName(me.username), at: now, learned: true, lines: [] }; T.dialogues.push(d); }
          const k = d.lines.findIndex((l, i) => l.who === 'them' && l.text.toLowerCase() === ctx.toLowerCase() && d.lines[i + 1]);
          if (k >= 0) d.lines[k + 1].text = better; else d.lines.push({ who: 'them', text: ctx }, { who: 'me', text: better });
          d.lines = d.lines.slice(-200); d.editedBy = me.username;
        }
      }
      await saveDb(); return send(res, 200, { prefer: T.prefer || {} });
    }
    /* ----- 🎙 audio test: upload a call recording, the browser writes what it hears, the result is kept ----- */
    const au = p.match(/^\/api\/trainer\/audio(?:\/([a-f0-9]{12}))?(\/part)?$/);
    if (au) {
      if (me.role !== 'owner' && me.role !== 'admin') throw new HttpError(403, 'Only the owner or admin can test audio files');
      T.audios = T.audios || [];
      const a = au[1] ? T.audios.find((x) => x.id === au[1]) : null;
      if (au[1] && !a) throw new HttpError(404, 'Audio not found');
      if (!au[1] && m === 'POST') {
        const size = Number(body.size) || 0, parts = Number(body.parts) || 0, type = String(body.type || '');
        if (!/^(audio|video)\/[\w.+-]{1,40}$/.test(type)) bad('Choose an audio file (mp3, m4a, wav, ogg, opus…)');
        if (!(size > 0 && size <= 25 * 1048576) || !(parts >= 1 && parts <= 14)) bad('The file must be under 25 MB');
        const x = { id: crypto.randomBytes(6).toString('hex'), name: String(body.name || 'audio').slice(0, 120), type, size, parts, got: 0, at: now, by: me.name, truth: String(body.truth || '').slice(0, 5000), text: '', pieces: [] };
        T.audios.push(x);
        while (T.audios.length > 30) { const old = T.audios.shift(); await audioStore.del(old.id).catch(() => {}); }
        await saveDb(); return send(res, 200, { id: x.id });
      }
      if (au[2] && m === 'POST') {
        const n = Number(body.n); if (!(Number.isInteger(n) && n >= 0 && n < a.parts)) bad('Bad part');
        const buf = Buffer.from(String(body.data || ''), 'base64'); if (!buf.length || buf.length > 2.2 * 1048576) bad('Bad part');
        await audioStore.putPart(a.id, n, buf); a.got = Math.max(a.got || 0, n + 1);
        await saveDb(); return send(res, 200, { ok: true });
      }
      if (a && m === 'GET') {
        const buf = await audioStore.get(a.id); if (!buf) throw new HttpError(404, 'The file is missing');
        res.writeHead(200, { 'Content-Type': a.type, 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(buf);
      }
      if (a && m === 'PUT') { // what the browser heard
        const txt = (v, n) => String(v ?? '').slice(0, n);
        if (body.truth !== undefined) a.truth = txt(body.truth, 5000);
        if (body.text !== undefined) {
          a.text = txt(body.text, 20000); a.pieces = (Array.isArray(body.pieces) ? body.pieces : []).slice(0, 400).map((x) => ({ from: Number(x.from) || 0, to: Number(x.to) || 0, text: txt(x.text, 1000), ms: Number(x.ms) || 0 }));
          a.heard = { at: now, by: me.name, model: txt(body.model, 20), device: txt(body.device, 300), ms: Number(body.ms) || 0, secs: Number(body.secs) || 0 };
          (a.runs = a.runs || []).push({ ...a.heard, text: a.text.slice(0, 3000) }); a.runs = a.runs.slice(-5);
        }
        await saveDb(); return send(res, 200, { ok: true });
      }
      if (a && m === 'DELETE') { T.audios = T.audios.filter((x) => x.id !== a.id); await audioStore.del(a.id).catch(() => {}); await saveDb(); return send(res, 200, { ok: true }); }
      throw new HttpError(405, 'Not allowed');
    }
    if (p === '/api/trainer/diag' && m === 'POST') { // the listening trail of a live call that had nothing to save (for fixing the helper; last 10 kept)
      T.diags = T.diags || []; T.diags.push({ by: me.name, at: now, diag: (Array.isArray(body.diag) ? body.diag : []).slice(-200).map((x) => String(x).slice(0, 300)) }); T.diags = T.diags.slice(-10);
      await saveDb(); return send(res, 200, { ok: true });
    }
    if (p === '/api/trainer/pending' && m === 'POST') { // question → answer pairs found in a live call, waiting for the owner / admin
      T.pending = T.pending || []; const key = (q, a) => (q + '|' + a).toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim(); const have = new Set(T.pending.map((x) => key(x.q, x.a))); let added = 0;
      for (const it of (Array.isArray(body.items) ? body.items : []).slice(0, 40)) {
        const q = fixTalk(String(it.q || '').trim()).slice(0, 400), a = fixTalk(String(it.a || '').trim()).slice(0, 400); if (!q || (!a && !it.open) || have.has(key(q, a))) continue; have.add(key(q, a));
        T.pending.push({ id: crypto.randomBytes(6).toString('hex'), status: 'new', party: TRAINER_PARTIES.includes(it.party) ? it.party : 'client', q, a, said: String(it.said || '').slice(0, 400), hint: String(it.hint || '').slice(0, 400), callId: String(it.callId || '').slice(0, 20), callTitle: String(it.callTitle || '').slice(0, 120), by: me.username, name: displayName(me.username), at: now }); added++;
      }
      T.pending = T.pending.slice(-500); await saveDb(); return send(res, 200, { added });
    }
    if (p.startsWith('/api/trainer/pending/') && m === 'PUT') {
      if (!(me.role === 'owner' || me.role === 'admin')) throw new HttpError(403, 'Owner or admin only');
      const it = (T.pending || []).find((x) => x.id === p.split('/').pop()); if (!it) throw new HttpError(404, 'Not found');
      if (body.q !== undefined) it.q = String(body.q).trim().slice(0, 400); if (body.a !== undefined) it.a = String(body.a).trim().slice(0, 400); if (TRAINER_PARTIES.includes(body.party)) it.party = body.party;
      if (body.action === 'reject') { it.status = 'rejected'; it.doneBy = me.username; it.doneAt = now; }
      if (body.action === 'approve') {
        if (!it.q || !it.a) bad('Question and answer are needed');
        const title = '✅ From live calls – ' + { driver: 'driver', client: 'customer', insurance: 'insurance' }[it.party];
        let d = T.dialogues.find((x) => x.approved && x.party === it.party);
        if (!d) { d = { id: crypto.randomBytes(6).toString('hex'), party: it.party, title, situation: 'Questions from real calls and the answers the owner / admin approved.', by: displayName(me.username), at: now, approved: true, lines: [] }; T.dialogues.push(d); }
        d.lines.push({ who: 'them', text: it.q }, { who: 'me', text: it.a }); d.lines = d.lines.slice(-200); d.editedBy = me.name || me.username; d.editedAt = now;
        it.status = 'approved'; it.doneBy = me.username; it.doneAt = now;
      }
      await saveDb(); return send(res, 200, it);
    }
    if (p === '/api/trainer/newbies' && m === 'PUT') { // who takes the 🎓 newbie course
      if (!(me.role === 'owner' || me.role === 'admin')) throw new HttpError(403, 'Owner or admin only');
      T.newbies = (Array.isArray(body.newbies) ? body.newbies : []).filter((un) => findUser(un)).map((un) => findUser(un).username); await saveDb(); return send(res, 200, { newbies: T.newbies });
    }
    if (p === '/api/trainer/course' && m === 'POST') { // 🎓 newbie course: a finished step (or dialogues read)
      T.course = T.course || {}; const c = T.course[me.username] = T.course[me.username] || { steps: {}, dlg: [] };
      const restart = (x) => { if (!x) return; x.hist = x.hist || {}; x.steps = {}; x.dlg = []; x.restarts = (x.restarts || 0) + 1; x.restartAt = now; }; // the score history is kept
      if (body.reset && me.role === 'owner') { restart(T.course[String(body.username || '')]); await saveDb(); return send(res, 200, { ok: true }); }
      if (body.restart) { restart(c); await saveDb(); return send(res, 200, c); }
      const step = String(body.step || '').slice(0, 120);
      if (step) {
        const score = Math.max(0, Math.min(100, Number(body.score ?? 100) || 0)), passed = body.passed !== false;
        c.hist = c.hist || {}; c.hist[step] = (c.hist[step] || []).concat({ at: now, score, passed, ...(body.note ? { note: String(body.note).slice(0, 60) } : {}) }).slice(-50); // every try, passed or not
        if (passed) { const old = c.steps[step]; c.steps[step] = { at: now, score, best: Math.max(score, old?.best ?? old?.score ?? 0) }; }
      }
      if (Array.isArray(body.dlg)) c.dlg = [...new Set([...c.dlg, ...body.dlg.map((x) => String(x).slice(0, 40))])].slice(-2000);
      await saveDb(); return send(res, 200, c);
    }
    if (p === '/api/trainer/botstat' && m === 'POST') { // how well this person handles each bot scenario (weak ones come back more often)
      T.botStats = T.botStats || {}; const st = T.botStats[me.username] = T.botStats[me.username] || {};
      const key = String(body.key || '').slice(0, 80); if (!key) bad('Missing key');
      const sc = Math.max(0, Math.min(100, Number(body.score) || 0)), o = st[key] || { n: 0, avg: 0 };
      st[key] = { n: o.n + 1, avg: Math.round((o.avg * Math.min(o.n, 4) + sc) / (Math.min(o.n, 4) + 1)), last: sc, at: now };
      await saveDb(); return send(res, 200, st[key]);
    }
    if (p === '/api/trainer/alt' && m === 'POST') { // a good answer in the dispatcher's own words – accepted next time too
      if (!(me.role === 'owner' || me.role === 'admin')) return send(res, 200, { ok: false }); // only the owner's / admin's wording is learned directly
      T.accept = T.accept || {}; const want = String(body.want || '').trim().slice(0, 400), said = String(body.said || '').trim().slice(0, 400);
      if (want && said && said.split(/\s+/).length >= 4) { const a = T.accept[want] = T.accept[want] || []; if (!a.some((x) => x.toLowerCase() === said.toLowerCase())) { a.push(said); if (a.length > 6) a.shift(); } }
      await saveDb(); return send(res, 200, { ok: true });
    }
    if (p === '/api/trainer/drill' && m === 'POST') { // a sentence practised 10 times
      T.drills = T.drills || {}; const dr = T.drills[me.username] = T.drills[me.username] || {};
      const key = String(body.text || '').trim().slice(0, 300); if (!key) bad('Missing sentence');
      dr[key] = { done: Math.max(0, Math.min(10, Number(body.done) || 0)), at: now };
      if (body.dismiss) dr[key].dismissed = true;
      await saveDb(); return send(res, 200, { ok: true });
    }
    if (p === '/api/trainer/score' && m === 'POST') {
      const sc = Math.max(0, Math.min(100, Number(body.score) || 0)), n = Math.max(0, Math.min(60, Number(body.lines) || 0));
      const cur = (T.scores = T.scores || {})[me.username] || { sessions: 0, lines: 0, total: 0 };
      cur.sessions++; cur.lines += n; cur.total += sc * n; cur.avg = cur.lines ? Math.round(cur.total / cur.lines) : 0; cur.last = now;
      T.scores[me.username] = cur; await saveDb(); return send(res, 200, cur);
    }
    if (p === '/api/trainer/rapid' && m === 'PUT') { // ⚡ rapid fire time bank – owner / admin only
      if (!(me.role === 'owner' || me.role === 'admin')) throw new HttpError(403, 'Owner or admin only');
      const n = Math.round(Number(body.secs)); if (!(n >= 20 && n <= 600)) bad('Pick between 20 and 600 seconds');
      T.rapidSecs = n; await saveDb(); return send(res, 200, { rapidSecs: n });
    }
    if (p === '/api/trainer/greeting' && m === 'PUT') { T.greeting = String(body.greeting || '').trim().slice(0, 200); if (body.hold !== undefined) T.hold = String(body.hold || '').trim().slice(0, 200); if (body.eta !== undefined) T.eta = String(body.eta || '').trim().slice(0, 60) || '40 to 50 minutes'; await saveDb(); return send(res, 200, { greeting: T.greeting, hold: T.hold }); }
    if (p === '/api/trainer/rules' && m === 'PUT') {
      T.rules = (Array.isArray(body.rules) ? body.rules : []).slice(0, 100).map((x) => ({ id: /^[a-f0-9]{12}$/.test(x.id) ? x.id : crypto.randomBytes(6).toString('hex'), when: String(x.when || '').trim().slice(0, 400), rule: String(x.rule || '').trim().slice(0, 300), say: String(x.say || '').trim().slice(0, 400) })).filter((x) => x.when && (x.rule || x.say));
      await saveDb(); return send(res, 200, { rules: T.rules });
    }
    if (p === '/api/trainer/users' && m === 'PUT') {
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      T.users = (Array.isArray(body.users) ? body.users : []).filter((un) => findUser(un)); await saveDb(); return send(res, 200, { users: T.users });
    }
    throw new HttpError(404, 'Not found');
  }
  if (p === '/api/push/key' && m === 'POST') {
    const v = pushSetup();
    await saveDb();
    return send(res, 200, { publicKey: v.publicKey });
  }
  if (p === '/api/push/subscribe' && m === 'POST') {
    const sub = body.subscription;
    if (!sub || typeof sub.endpoint !== 'string' || !(/^https:\/\//.test(sub.endpoint) || (process.env.PUSH_TEST === '1' && /^http:\/\/127\.0\.0\.1:/.test(sub.endpoint))) || !sub.keys?.p256dh || !sub.keys?.auth) bad('Bad subscription');
    db.pushSubs = db.pushSubs.filter((x) => x.endpoint !== sub.endpoint);
    db.pushSubs.push({ username: me.username, endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, ua: String(req.headers['user-agent'] || '').slice(0, 160), at: now });
    await saveDb();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/push/unsubscribe' && m === 'POST') {
    db.pushSubs = db.pushSubs.filter((x) => x.endpoint !== body.endpoint);
    await saveDb();
    return send(res, 200, { ok: true });
  }

  if (p === '/api/me' && m === 'GET') {
    return send(res, 200, {
      user: publicUser(me), today: todayStr(now), month: monthOf(todayStr(now)), monthStart: monthStart(monthOf(todayStr(now))), serverTime: now,
      perms: me.role === 'owner' ? ADMIN_PERM_DEFAULTS : me.role === 'admin' ? db.settings.adminPerms : undefined,
      settings: { companyName: db.settings.companyName, timezone: db.settings.timezone, startDate: db.settings.startDate, paidLeavesPerMonth: db.settings.paidLeavesPerMonth, lateLimit: db.settings.lateLimit, graceMinutes: db.settings.graceMinutes, hourlyReminder: db.settings.hourlyReminder, alertAfterMinutes: db.settings.alertAfterMinutes },
    });
  }
  // everyone edits their own profile: picture, a short "about" line, phone number
  if (p === '/api/me/profile' && m === 'PUT') {
    if (body.about !== undefined) me.about = String(body.about || '').replace(/\s+/g, ' ').trim().slice(0, 160);
    if (body.phone !== undefined) {
      const ph = String(body.phone || '').trim();
      if (ph && !/^\+?[\d\s()-]{7,20}$/.test(ph)) bad('Phone number looks wrong – use digits, e.g. 0300 1234567');
      if (ph && waDigits(ph).length < 10) bad('Phone number is too short');
      me.phone = ph.slice(0, 20);
    }
    if (body.photo !== undefined) {
      if (body.photo === null) { await avatarStore.del(me.username); me.photoAt = null; }
      else {
        const mm = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.photo));
        if (!mm) bad('Bad picture');
        const buf = Buffer.from(mm[2], 'base64'); if (buf.length > 300000) bad('Picture is too big');
        await avatarStore.put(me.username, buf, mm[1]); me.photoAt = now;
      }
    }
    await saveDb();
    return send(res, 200, publicUser(me));
  }
  const av = p.match(/^\/api\/avatar\/([a-z0-9._-]+)$/);
  if (av && m === 'GET') {
    const a = await avatarStore.get(av[1]);
    if (!a) throw new HttpError(404, 'No picture');
    res.writeHead(200, { 'Content-Type': a.type, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
    return res.end(a.data);
  }
  if (p === '/api/me/password' && m === 'POST') {
    if (!checkPassword(body.current || '', me)) bad('Current password is wrong');
    if (!body.next || String(body.next).length < 6) bad('New password must be at least 6 characters');
    Object.assign(me, hashPassword(body.next));
    await saveDb();
    return send(res, 200, { ok: true });
  }

  /* ---------------- Markups voice room ---------------- */
  if (p.startsWith('/api/voice/')) {
    if (!canVoice(me)) throw new HttpError(403, 'The voice room is for the Markups team');
    const everyone = async () => (await voice.list(now)).map((x) => ({ ...x, name: displayName(x.username), photoAt: findUser(x.username)?.photoAt || null }));
    const rooms = async () => { const all = await everyone(); return Object.keys(VOICE_ROOMS).filter((r2) => canRoom(me, r2)).map((r2) => ({ id: r2, name: VOICE_ROOMS[r2], people: all.filter((x) => x.room === r2) })); };
    const myRoom = async () => (await everyone()).find((x) => x.username === me.username)?.room || null;
    const people = async (room) => { const r2 = room || await myRoom(); return (await everyone()).filter((x) => x.room === r2); };
    const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, ...(Array.isArray(db.voiceRelay) ? db.voiceRelay : [])];
    if (p === '/api/voice/room' && m === 'GET') return send(res, 200, { rooms: await rooms(), people: await people('markups'), relay: Array.isArray(db.voiceRelay) && db.voiceRelay.length > 0 });
    if (p === '/api/voice/join' && m === 'POST') {
      const room = VOICE_ROOMS[body.room] ? body.room : 'markups';
      if (!canRoom(me, room)) throw new HttpError(403, 'This voice room is for the Markups team');
      await voice.rejoin(me.username, now, room);
      return send(res, 200, { me: me.username, room, people: await people(room), iceServers });
    }
    if (p === '/api/voice/relay' && (m === 'GET' || m === 'PUT')) { // owner: relay (TURN) servers so phones on different networks can connect
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      if (m === 'PUT') {
        let list = body.servers;
        if (typeof list === 'string') { const t = list.trim(); if (!t) list = []; else { try { list = JSON.parse(t.replace(/^[^[{]*/, '').replace(/;\s*$/, '')); } catch { bad('Paste the iceServers list exactly as the relay website shows it'); } } }
        if (list && !Array.isArray(list)) list = list.iceServers || [list];
        if (!Array.isArray(list) || list.length > 10) bad('Bad list');
        db.voiceRelay = list.map((x) => ({ urls: x.urls, ...(x.username ? { username: String(x.username) } : {}), ...(x.credential ? { credential: String(x.credential) } : {}) }))
          .filter((x) => (Array.isArray(x.urls) ? x.urls : [x.urls]).every((u) => /^(turns?|stun):[^\s]{3,200}$/.test(String(u))));
        await saveDb();
      }
      return send(res, 200, { servers: db.voiceRelay || [] });
    }
    if (p === '/api/voice/leave' && m === 'POST') { await voice.leave(me.username); return send(res, 200, { ok: true }); }
    if (p === '/api/voice/poll' && m === 'POST') {
      await voice.upsert(me.username, now, body.muted);
      const all = await everyone(); const mine = all.find((x) => x.username === me.username);
      const signals = await voice.take(me.username, now);
      return send(res, 200, { room: mine?.room || null, people: mine ? all.filter((x) => x.room === mine.room) : [], rooms: Object.keys(VOICE_ROOMS).filter((r2) => canRoom(me, r2)).map((r2) => ({ id: r2, name: VOICE_ROOMS[r2], people: all.filter((x) => x.room === r2) })), signals });
    }
    if (p === '/api/voice/signal' && m === 'POST') {
      const to = String(body.to || ''); const kind = String(body.kind || '');
      if (!findUser(to) || !['offer', 'answer', 'ice', 'bye'].includes(kind)) bad('Bad signal');
      const data = typeof body.data === 'string' ? body.data : JSON.stringify(body.data ?? null);
      if (data.length > 20000) bad('Too large');
      await voice.send(me.username, to, kind, data, now);
      return send(res, 200, { ok: true });
    }
    // invite people to a room: phone notification + "Join now" pop-up when they open the app
    if (p === '/api/voice/invite' && m === 'POST') {
      const room = VOICE_ROOMS[body.room] ? body.room : null; if (!room) bad('Pick a room');
      if (!canRoom(me, room)) throw new HttpError(403, 'Not your room');
      const inRoom = new Set((await everyone()).filter((x) => x.room === room).map((x) => x.username));
      const list = [...new Set((Array.isArray(body.usernames) ? body.usernames : []).map(String))]
        .map(findUser).filter((u) => u && u.active !== false && u.username !== me.username && canRoom(u, room) && !inRoom.has(u.username));
      if (!list.length) bad('Nobody to invite (they may already be in the room)');
      if (!db.voiceInvites) db.voiceInvites = {};
      for (const u of list) db.voiceInvites[u.username] = { from: me.username, room, at: now };
      pushLater(list.map((u) => u.username), { title: `🎧 ${me.name} invites you to talk`, body: `Join the ${VOICE_ROOMS[room]} voice room now`, tag: 'voice-invite', url: '/#chat', important: true });
      await saveDb();
      return send(res, 200, { ok: true, invited: list.map((u) => u.name) });
    }
    if (p === '/api/voice/invite/dismiss' && m === 'POST') {
      if (db.voiceInvites?.[me.username]) { delete db.voiceInvites[me.username]; await saveDb(); }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/voice/mute' && m === 'POST') { // owner/admin mutes someone (they can unmute only when allowed again)
      if (!isManager(me)) throw new HttpError(403, 'Only owner or admin can mute others');
      await voice.forceMute(String(body.username || ''), !!body.on);
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, 'Not found');
  }

  if (p === '/api/owner/jobs-post' && m === 'POST') { // owner approves: post the shift's markups total in the AGM Group
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    const g = db.chatGroups.find((x) => x.id === body.groupId); if (!g) bad('Unknown chat');
    const sum = await jobSummary(g.id, body.date, now);
    if (!sum.people.length) bad('No markups in this shift yet');
    const text = String(body.text || '').trim().slice(0, 2000) || `📋 Team markups today – ${sum.total}`;
    const who = null; // it is the team's total – no single person is named
    const ag = await postToAgm(me, text, who, now);
    await saveDb();
    return send(res, 200, { ok: true, group: ag.name, text });
  }
  /* ---------------- outside messages (job tracker) settings – owner only ---------------- */
  if (p === '/api/owner/hook' && (m === 'GET' || m === 'POST')) {
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    if (!db.hook) db.hook = { key: crypto.randomBytes(18).toString('base64url'), enabled: false, count: 0, lastAt: null };
    if (!db.hook.mode) db.hook.mode = 'public';
    if (m === 'POST') {
      if (body.action === 'regen') db.hook.key = crypto.randomBytes(18).toString('base64url');
      if (body.action === 'on') db.hook.enabled = true;
      if (body.action === 'off') db.hook.enabled = false;
      if (body.action === 'private' || body.action === 'public') db.hook.mode = body.action;
    }
    if (m === 'POST' || !db.hook.at) { db.hook.at = now; await saveDb(); }
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return send(res, 200, { ...db.hook, url: `https://${host}/api/hook/message`, origins: HOOK_ORIGINS, agm: agmGroup()?.name || 'AGM Group (made on first message)', privateGroup: db.chatGroups.find((x) => x.jobsPrivate)?.id || null });
  }

  /* ---------------- notification log + "post to AGM Group" (owner only) ---------------- */
  if (p === '/api/owner/notifications' && m === 'GET') {
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    const un = url.searchParams.get('username') || '';
    const list = await notifLog.list(un || null, Math.min(300, Number(url.searchParams.get('limit')) || 150));
    return send(res, 200, { agm: agmGroup()?.name || null, list: list.map((x) => ({ id: x.id, username: x.username, name: displayName(x.username), title: x.title, body: x.body, tag: x.tag, at: x.at, devices: x.devices, postedAt: x.posted_at, postedBy: x.posted_by ? displayName(x.posted_by) : null })) });
  }
  const ns = p.match(/^\/api\/owner\/notifications\/([a-f0-9]+)\/share$/);
  if (ns && m === 'POST') {
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    const n = await notifLog.get(ns[1]); if (!n) throw new HttpError(404, 'Notification not found');
    const text = String(body.text || '').trim().slice(0, 2000) || `📣 ${displayName(n.username)}: ${n.title}${n.body ? '\n' + n.body : ''}`;
    const g = await postToAgm(me, text, n.username, now);
    await notifLog.markPosted(n.id, me.username, now);
    await saveDb();
    return send(res, 200, { ok: true, groupId: g.id, group: g.name });
  }

  /* ---------------- badges under the owner's approval: give quietly, or give + post in the AGM Group ---------------- */
  if (p === '/api/owner/shoutouts' && m === 'GET') {
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    const all = achievementsAll(now);
    const pending = [], done = [];
    for (const o of Object.values(all)) {
      const u = findUser(o.username);
      for (const b of o.waiting) pending.push({ username: o.username, name: o.name, photoAt: u?.photoAt || null, badge: b, at: b.at, text: badgeText(o.name, b) });
      for (const b of o.badges) done.push({ username: o.username, name: o.name, photoAt: u?.photoAt || null, badge: b, at: b.at, status: 'given', posted: !!(db.badgePosted || {})[`${o.username}|${b.id}`] });
    }
    pending.sort((x, y) => (String(x.at) < String(y.at) ? 1 : -1));
    done.sort((x, y) => (String(x.at) < String(y.at) ? 1 : -1));
    return send(res, 200, { agm: agmGroup()?.name || null, pending, done: done.slice(0, 40) });
  }
  if (p === '/api/owner/shoutouts' && m === 'POST') {
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    const u = findUser(body.username); const b = BADGES.find((y) => y.id === body.badgeId);
    if (!u || !b) bad('Unknown person or badge');
    const all = achievementsAll(now);
    ensureBadgeInit(all);
    const o = all[u.username];
    if (!o || !o.earnedAll.some((y) => y.id === b.id)) bad(`${u.name} has not earned ${b.name} yet`);
    const given = db.awardedBadges[u.username];
    const has = given.some((y) => y.id === b.id);
    if (body.action === 'skip') {
      if (!db.badgeSkipped) db.badgeSkipped = {};
      db.badgeSkipped[u.username] = [...new Set([...(db.badgeSkipped[u.username] || []), b.id])];
      await saveDb(); return send(res, 200, { ok: true });
    }
    if (!has) {
      given.push({ id: b.id, at: todayStr(now), by: me.username });
      pushLater([u.username], { title: `${b.icon} New badge: ${b.name}!`, body: `${b.how}. Given by ${me.name} – shabash, keep it up! 👏`, tag: 'badge', url: '/#account' });
    }
    let g = null;
    if (body.action === 'post') {
      const text = String(body.text || '').trim().slice(0, 2000) || badgeText(u.name, b);
      g = await postToAgm(me, text, u.username, now);
      if (!db.badgePosted) db.badgePosted = {};
      db.badgePosted[`${u.username}|${b.id}`] = now;
    } else if (has) bad('Already given');
    await saveDb();
    return send(res, 200, { ok: true, group: g?.name || null, groupId: g?.id || null });
  }

  /* ---------------- achievements: streaks, badges, team board (everyone) ---------------- */
  if (p === '/api/achievements' && m === 'GET') {
    const all = achievementsAll(now);
    // only people who have work targets (not e.g. staff without a project)
    const board = Object.values(all).filter((x) => userAssignments(findUser(x.username)).length)
      .map((x) => ({ ...x, monthScore: Math.round((x.monthDone + (x.monthHours || 0)) * 100) / 100 }))
      .sort((a, b) => b.monthScore - a.monthScore || b.streak - a.streak);
    const strip = (o) => { if (!o) return o; const { earnedAll, waiting, ...rest } = o; void earnedAll; return me.role === 'owner' ? { ...rest, waitingCount: waiting.length } : rest; };
    return send(res, 200, { me: strip(all[me.username] || null), board: board.map(strip), catalog: BADGES });
  }

  /* ---------------- company radio (one for everyone) ---------------- */
  if (p === '/api/radio' && m === 'GET') return send(res, 200, companyRadio());
  if (p === '/api/radio' && m === 'PUT') {
    const mgr = isManager(me);
    if (body.locked !== undefined) {
      if (!mgr) throw new HttpError(403, 'Only the owner or admin can lock the radio');
      db.radioLocked = !!body.locked; db.radioLockedBy = me.username;
    }
    if (body.station !== undefined) {
      if (db.radioLocked && !mgr) throw new HttpError(403, `The radio is locked by ${displayName(db.radioLockedBy)}`);
      if (body.station === null) db.radio = null;
      else {
        const st = body.station || {};
        const url = String(st.url || '');
        if (!/^https:\/\/[^\s"'<>]{4,500}$/.test(url)) bad('This station has no secure link');
        const name = String(st.name || '').trim().slice(0, 80); if (!name) bad('Station needs a name');
        const logo = /^https:\/\/[^\s"'<>]{4,500}$/.test(String(st.logo || '')) ? String(st.logo) : '';
        db.radio = { id: String(st.id || '').slice(0, 64), name, url, logo, city: String(st.city || '').slice(0, 60), by: me.username, at: now, changed: !!db.radio };
      }
    }
    await saveDb();
    return send(res, 200, companyRadio());
  }

  /* ---------------- group chat ---------------- */
  if (p === '/api/chat/people' && m === 'GET') {
    const pr = await presence.all();
    return send(res, 200, db.users.filter((u) => u.active !== false).map((u) => ({ ...profileOf(u), seenAt: pr[u.username]?.seenAt || null, online: (pr[u.username]?.seenAt || 0) > now - ONLINE_MS })));
  }
  if (p === '/api/chat/groups' && m === 'GET') {
    const out = [];
    // this phone just fetched the chat list -> new messages count as "delivered" to it
    await presence.deliverNew(me.username, db.chatGroups, now);
    const pr = await presence.all();
    const isOn = (u) => (pr[u]?.seenAt || 0) > now - ONLINE_MS;
    const visible = db.chatGroups.filter((x) => canSeeGroup(x, me));
    const um = await chatStore.unreadMany(visible.filter((g) => g.lastAt > (db.chatRead[`${me.username}|${g.id}`] || 0)).map((g) => ({ gid: g.id, since: db.chatRead[`${me.username}|${g.id}`] || 0 })), me.username);
    for (const g of visible) {
      const read = db.chatRead[`${me.username}|${g.id}`] || 0;
      const unread = um[g.id]?.n || 0; void read;
      if (g.direct && !g.lastAuthor && g.createdBy !== me.username) continue; // empty private chat: only its starter sees it yet
      const other = g.direct ? g.members.find((u) => u !== me.username) : null;
      out.push({ ...g, ...(g.direct ? { name: displayName(other), other, photo: null, otherPhotoAt: findUser(other)?.photoAt || null, otherOnline: isOn(other) } : {}), member: g.members.includes(me.username),
        onlineCount: g.members.filter((u) => u !== me.username && isOn(u)).length, canManage: canManageGroup(g, me), unread, mentioned: um[g.id]?.m || 0,
        memberNames: g.members.map((x) => ({ username: x, name: displayName(x) })), lastAuthorName: g.lastAuthor ? displayName(g.lastAuthor) : null });
    }
    out.sort((a, b) => (b.lastAt || b.at) - (a.lastAt || a.at));
    const inv = db.voiceInvites?.[me.username];
    const voiceInvite = inv && inv.at > now - 10 * 60000 ? { ...inv, fromName: displayName(inv.from), roomName: VOICE_ROOMS[inv.room] } : null;
    return send(res, 200, { voiceInvite, radio: companyRadio(), groups: out, unreadTotal: out.reduce((a, g) => a + g.unread, 0), mentionedTotal: out.reduce((a, g) => a + g.mentioned, 0) });
  }
  // open (or start) a private chat with one person
  if (p === '/api/chat/direct' && m === 'POST') {
    const other = findUser(body.username);
    if (!other || other.active === false || other.username === me.username) bad('Pick someone to chat with');
    const pair = [me.username, other.username].sort();
    let g = db.chatGroups.find((x) => x.direct && x.members.length === 2 && [...x.members].sort().join('|') === pair.join('|'));
    if (!g) {
      g = { id: crypto.randomBytes(6).toString('hex'), direct: true, name: '', photo: null, members: pair, createdBy: me.username, at: now, lastAt: now, lastText: '', lastAuthor: null };
      db.chatGroups.push(g);
      await saveDb();
    }
    return send(res, 200, { id: g.id });
  }
  if (p === '/api/chat/groups' && m === 'POST') {
    const name = String(body.name || '').trim().slice(0, 50);
    if (!name) bad('Give the group a name');
    const members = [...new Set((Array.isArray(body.members) ? body.members : []).filter((u) => findUser(u)))];
    // the owner may make a group for staff only (without himself); everyone else is always in their own group
    if (!(me.role === 'owner' && body.includeMe === false) && !members.includes(me.username)) members.push(me.username);
    if (members.length < 2) bad('Pick at least one other person');
    const g = { id: crypto.randomBytes(6).toString('hex'), name, photo: cleanPhoto(body.photo ?? null), members, createdBy: me.username, at: now, lastAt: now, lastText: 'Group created', lastAuthor: me.username };
    db.chatGroups.push(g);
    await saveDb();
    return send(res, 200, g);
  }
  // edit your own message
  // "is typing…" (phones send this every few seconds while typing)
  const ct = p.match(/^\/api\/chat\/groups\/([a-f0-9]+)\/typing$/);
  if (ct && m === 'POST') {
    const g = db.chatGroups.find((x) => x.id === ct[1]);
    if (!g || !g.members.includes(me.username)) throw new HttpError(404, 'Group not found');
    await presence.typing(me.username, body.stop ? null : g.id, now);
    return send(res, 200, { ok: true });
  }
  // the phone's notification arrived (sent by the background worker) -> "delivered"
  if (p === '/api/chat/delivered' && m === 'POST') {
    const g = db.chatGroups.find((x) => x.id === String(body.groupId || ''));
    if (g) await presence.deliverNew(me.username, [g], now);
    return send(res, 200, { ok: true });
  }
  // emoji reaction: one per person per message; same emoji again removes it
  const cr = p.match(/^\/api\/chat\/groups\/([a-f0-9]+)\/messages\/([a-f0-9]+)\/react$/);
  if (cr && m === 'POST') {
    const g = db.chatGroups.find((x) => x.id === cr[1]);
    if (!g || !canSeeGroup(g, me)) throw new HttpError(404, 'Group not found');
    const o = await chatStore.get(cr[2]);
    if (!o || o.group_id !== g.id) throw new HttpError(404, 'Message not found');
    const emoji = String(body.emoji || '');
    if (emoji && (emoji.length > 16 || /[\w\s<>"'&]/.test(emoji))) bad('Pick an emoji');
    const rx = parseReacts(o.reactions);
    const had = Object.keys(rx).find((k) => (rx[k] || []).includes(me.username));
    for (const k of Object.keys(rx)) { rx[k] = rx[k].filter((u) => u !== me.username); if (!rx[k].length) delete rx[k]; }
    const added = emoji && had !== emoji;
    if (added) (rx[emoji] = rx[emoji] || []).push(me.username);
    await chatStore.react(o.id, rx, now);
    if (added && o.author !== me.username && g.members.includes(o.author)) {
      pushLater([o.author], { title: `${emoji} ${me.name} reacted`, body: o.body ? `to: ${String(o.body).slice(0, 100)}` : 'to your message', tag: `react-${o.id}`, url: `/#chat/${g.id}` });
    }
    return send(res, 200, { id: o.id, reactions: rx, changedAt: now });
  }
  const ce = p.match(/^\/api\/chat\/groups\/([a-f0-9]+)\/messages\/([a-f0-9]+)$/);
  if (ce && m === 'PUT') {
    const g = db.chatGroups.find((x) => x.id === ce[1]);
    if (!g || !canSeeGroup(g, me)) throw new HttpError(404, 'Group not found');
    const o = await chatStore.get(ce[2]);
    if (!o || o.group_id !== g.id) throw new HttpError(404, 'Message not found');
    if (o.author !== me.username) throw new HttpError(403, 'You can only edit your own messages');
    if (String(o.image_type || '').startsWith('audio/')) bad('Voice notes cannot be edited');
    const text = String(body.text || '').trim().slice(0, 2000);
    if (!text && !o.has_image) bad('Type a message');
    await chatStore.edit(o.id, text, now);
    if (g.lastAuthor === me.username && g.lastAt === Number(o.created_at)) { g.lastText = text || '📷 Photo'; }
    await saveDb();
    return send(res, 200, { id: o.id, text, editedAt: now });
  }
  const cg = p.match(/^\/api\/chat\/groups\/([a-f0-9]+)(\/messages|\/read)?$/);
  if (cg) {
    const g = db.chatGroups.find((x) => x.id === cg[1]);
    if (!g || !canSeeGroup(g, me)) throw new HttpError(404, 'Group not found');
    if (!cg[2] && m === 'PUT') {
      if (!canManageGroup(g, me)) throw new HttpError(403, 'Only the person who made the group (or the owner) can change it');
      if (body.name !== undefined) { const n = String(body.name).trim().slice(0, 50); if (!n) bad('Give the group a name'); g.name = n; }
      if (body.photo !== undefined) g.photo = cleanPhoto(body.photo);
      if (Array.isArray(body.members)) {
        const mem = [...new Set(body.members.filter((u) => findUser(u)))];
        if (mem.length < 2) bad('A group needs at least 2 people');
        g.members = mem;
      }
      await saveDb();
      return send(res, 200, g);
    }
    if (!cg[2] && m === 'DELETE') {
      if (!canManageGroup(g, me)) throw new HttpError(403, 'Only the person who made the group (or the owner) can delete it');
      db.chatGroups.splice(db.chatGroups.indexOf(g), 1);
      await chatStore.removeGroup(g.id);
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (cg[2] === '/read' && m === 'POST') {
      const prevRead = db.chatRead[`${me.username}|${g.id}`] || 0;
      db.chatRead[`${me.username}|${g.id}`] = Math.max(prevRead, Number(body.at) || now);
      if (g.lastAt > prevRead && g.lastAuthor !== me.username) await presence.receipt(me.username, [g.id], 'r', now);
      await chatPatch(g.id, null, `${me.username}|${g.id}`, db.chatRead[`${me.username}|${g.id}`]);
      return send(res, 200, { ok: true });
    }
    if (cg[2] === '/messages' && m === 'GET') {
      const after = Number(url.searchParams.get('after')) || 0;
      const list = await chatStore.list(g.id, after);
      // when each member last read this group -> "seen" ticks and "seen by" lists
      await presence.deliverNew(me.username, [g], now);
      const [rc, pr] = await Promise.all([presence.groupReceipts(g.id, now - 45 * 86400000), presence.all()]);
      const reads = g.members.map((u) => {
        const at = db.chatRead[`${u}|${g.id}`] || 0, p0 = pr[u] || {};
        return { username: u, name: displayName(u), at, d: rc[u]?.d || [], r: rc[u]?.r || [], seenAt: p0.seenAt || null,
          online: (p0.seenAt || 0) > now - ONLINE_MS, typing: u !== me.username && p0.typingGroup === g.id && p0.typingAt > now - 6000 };
      });
      return send(res, 200, { messages: list.map((x) => ({ ...x, authorName: displayName(x.author), mine: x.author === me.username })), reads, serverTime: now, radio: companyRadio() });
    }
    if (cg[2] === '/messages' && m === 'POST') {
      const text = String(body.text || '').trim().slice(0, 2000);
      let image = null, imageType = null;
      if (body.image) {
        const mm = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image));
        if (!mm) bad('Bad picture');
        image = Buffer.from(mm[2], 'base64'); imageType = mm[1];
        if (image.length > 2.5e6) bad('Picture is too big');
      } else if (body.audio) {
        // voice note (stored like a picture; kept on the server for CHAT_IMAGE_DAYS)
        const am = /^data:(audio\/(?:webm|ogg|mp4|mpeg|aac|x-m4a|wav))(?:;codecs=[^;,]+)?;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.audio));
        if (!am) bad('Bad voice note');
        image = Buffer.from(am[2], 'base64'); imageType = am[1];
        if (image.length > 2.5e6) bad('Voice note is too long');
      }
      if (!text && !image) bad('Type a message or add a picture');
      // @mentions: members only; "all" = everyone in the group
      let mentions = [...new Set((Array.isArray(body.mentions) ? body.mentions : []).map(String))];
      if (mentions.includes('all')) mentions = g.members.slice();
      mentions = mentions.filter((u) => g.members.includes(u) && u !== me.username);
      // reply to an earlier message: keep a small copy of it (still shows if the original is old)
      let reply = null;
      if (body.replyTo) {
        const o = await chatStore.get(String(body.replyTo).slice(0, 40));
        if (o && o.group_id === g.id) {
          const kind = String(o.image_type || '').startsWith('audio/') ? 'voice' : o.image_type ? 'photo' : 'text';
          reply = { id: o.id, author: o.author, text: String(o.body || '').slice(0, 140), kind };
        }
      }
      // the person you replied to gets a stronger notification (and the message is highlighted for them)
      const repliedTo = reply && reply.author !== me.username && g.members.includes(reply.author) && !mentions.includes(reply.author) ? reply.author : null;
      if (repliedTo) mentions.push(repliedTo);
      const msg = { id: crypto.randomBytes(8).toString('hex'), groupId: g.id, author: me.username, text, image, imageType, at: now, mentions, reply };
      presence.typing(me.username, null, now).catch(() => {}); // stopped typing
      await chatStore.insert(msg);
      const mediaLabel = imageType && imageType.startsWith('audio/') ? '🎤 Voice note' : '📷 Photo';
      g.lastAt = now; g.lastText = text || mediaLabel; g.lastAuthor = me.username;
      db.chatRead[`${me.username}|${g.id}`] = now;
      const where = g.direct ? 'a private chat' : g.name;
      if (repliedTo) pushLater([repliedTo], { title: `↩️ ${me.name} replied to you in ${where}`, body: text ? text.slice(0, 160) : mediaLabel, tag: `mention-${msg.id}`, url: `/#chat/${g.id}`, gid: g.id, important: true });
      const mentionedOnly = mentions.filter((u) => u !== repliedTo);
      if (mentionedOnly.length) pushLater(mentionedOnly, { title: `📣 ${me.name} mentioned you in ${where}`, body: text ? text.slice(0, 160) : mediaLabel, tag: `mention-${msg.id}`, url: `/#chat/${g.id}`, gid: g.id, important: true });
      pushLater(g.members.filter((u) => u !== me.username && !mentions.includes(u)), { title: g.direct ? `💬 ${me.name}` : g.name, body: g.direct ? (text ? text.slice(0, 160) : mediaLabel) : `${me.name}: ${text ? text.slice(0, 120) : mediaLabel}`, tag: `chat-${g.id}`, url: `/#chat/${g.id}`, gid: g.id });
      if (Math.random() < 0.1) await chatStore.purgeImages(now - CHAT_IMAGE_DAYS * 86400000);
      await chatPatch(g.id, { lastAt: g.lastAt, lastText: g.lastText, lastAuthor: g.lastAuthor }, `${me.username}|${g.id}`, now);
      return send(res, 200, { ...msgOut({ id: msg.id, group_id: g.id, author: me.username, body: text, has_image: !!image, image_type: imageType, created_at: now, mentions: mentions.join(','), reply: reply ? JSON.stringify(reply) : null }), authorName: displayName(me.username), mine: true });
    }
  }
  // job tracker summary for one work day: unique jobs per person, duplicates ignored
  const cj = p.match(/^\/api\/chat\/groups\/([a-f0-9]+)\/jobs$/);
  if (cj && m === 'GET') {
    const g = db.chatGroups.find((x) => x.id === cj[1]);
    if (!g || !canSeeGroup(g, me)) throw new HttpError(404, 'Group not found');
    return send(res, 200, await jobSummary(g.id, url.searchParams.get('date'), now));
  }
  const ci = p.match(/^\/api\/chat\/img\/([a-f0-9]+)$/);
  if (ci && m === 'GET') {
    const im = await chatStore.image(ci[1]);
    const g = im && db.chatGroups.find((x) => x.id === im.groupId);
    if (!im || !g || !canSeeGroup(g, me)) throw new HttpError(404, 'Not found');
    if (!im.data) throw new HttpError(410, 'This picture or voice note was removed from the server after 30 days');
    res.writeHead(200, { 'Content-Type': im.type || 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
    return res.end(im.data);
  }

  /* ---------------- project chart (admin: any project; staff: only their own projects) ---------------- */
  if (p === '/api/chart' && m === 'GET') {
    const mine = isManager(me) ? db.projects : db.projects.filter((x) => (me.projects || []).some((a) => a.projectId === x.id));
    const pr = mine.find((x) => x.id === url.searchParams.get('projectId')) || mine.find((x) => x.active) || mine[0];
    const month = url.searchParams.get('month') || monthOf(todayStr(now));
    if (!isMonth(month)) bad('Bad month');
    if (!pr) return send(res, 200, { projects: [], project: null });
    return send(res, 200, { projects: mine.map((x) => ({ id: x.id, name: x.name })), ...projectChart(pr, month, now, isManager(me)) });
  }

  /* ---------------- user routes ---------------- */
  if (p === '/api/markups-plan' && m === 'GET') { if (!isManager(me)) throw new HttpError(403, 'Admins only'); const d = url.searchParams.get('date'); return send(res, 200, { plan: markupsPlan(isDate(d) ? d : todayStr(now), now) }); } // admin / owner: everyone's markups today
  if (p.startsWith('/api/user/')) {
    if (me.role !== 'user') throw new HttpError(403, 'Staff only');

    if (p === '/api/user/markups' && m === 'GET') return send(res, 200, { mk: markupsToday(me, now) });
    if (p === '/api/user/today' && m === 'GET') {
      const sd = shiftDateFor(me, now);
      const open = openRecord(me, now);
      const rec = db.attendance[recKey(me.username, sd)] || null;
      const leave = db.leaves.find((l) => l.username === me.username && l.date === sd && l.status !== 'rejected') || null;
      return send(res, 200, {
        serverTime: now, shiftDate: sd, shiftStart: daySched(me, sd).start, shiftEnd: daySched(me, sd).end,
        record: rec, open: open ? { date: open.date, in: open.rec.in, shiftEndTs: shiftBounds(me, open.date).end, shiftEnd: daySched(me, open.date).end } : null,
        isOffDay: isOffDay(me, sd), holiday: holidayName(sd), leave, work: workForDay(me, sd, true),
        canPunchIn: (!rec?.in || !!(rec?.out && rec?.breakOut)) && !open, canPunchOut: !!open,
        breakWatch: breakWatched(me) && !!open, onBreak: open ? (openBreak(open.rec)?.from || null) : null, breakOut: rec?.breakOut || null,
        breakMaxMin: BREAK_MAX_MS / 60000, breaksToday: (rec?.breaks || []).map((x) => ({ from: x.from, to: x.to, why: x.why, autoOut: !!x.autoOut, again: !!x.again })),
        lateThreshold: shiftBounds(me, sd).start + db.settings.graceMinutes * 60000,
        shiftStartTs: shiftBounds(me, sd).start, shiftEndTs: shiftBounds(me, sd).end, next: nextShift(me, now),
      });
    }
    if (p === '/api/user/punch-in' && m === 'POST') {
      if (openRecord(me, now)) bad('You are already punched in.');
      const sd = shiftDateFor(me, now);
      const k = recKey(me.username, sd);
      const again = db.attendance[k]; // punched out by a long break: punch in again – the time away is a break (not counted)
      if (again?.in && again.out && again.breakOut && now - again.out < 20 * 3600000 && now < shiftBounds(me, sd).end + 4 * 3600000) {
        const loc = checkPunchLocation(me, body);
        const lb = (again.breaks || []).slice().reverse().find((x) => x.autoOut && x.from === again.out);
        if (lb) { lb.to = now; lb.again = true; } else (again.breaks = again.breaks || []).push({ from: again.out, to: now, why: 'long', again: true });
        (again.againLog = again.againLog || []).push({ out: again.out, in: now }); again.out = null; delete again.breakOut; delete again.askAt; again.seenAt = now; if (loc) again.againLoc = loc;
        await saveDb();
        return send(res, 200, { ok: true, date: sd, in: again.in, again: true });
      }
      if (db.attendance[k]?.in) bad('You already punched in for this shift.');
      const loc = checkPunchLocation(me, body);
      db.attendance[k] = { ...(db.attendance[k] || {}), in: now, out: null, seenAt: now, ...(loc ? { inLoc: loc } : {}) };
      await saveDb();
      return send(res, 200, { ok: true, date: sd, in: now });
    }
    if (p === '/api/user/where' && m === 'POST') { // ☕ location check while punched in
      const r = breakLocation(me, body, now);
      if (r.changed || r.state !== 'off') await saveDb();
      return send(res, 200, r);
    }
    if (p === '/api/user/punch-out' && m === 'POST') {
      const open = openRecord(me, now);
      if (!open) bad('You are not punched in.');
      const outLoc = checkPunchLocation(me, body, 'out'); // punch-out also only at the office
      if (breakTimeout(me, open, now)) { await saveDb(); bad(`Your break was over 1 hour, so you were already punched out at ${fmtClock(open.rec.out)}.`); }
      endBreak(open.rec, now); delete open.rec.awayAt; delete open.rec.askAt;
      open.rec.out = now; if (outLoc) open.rec.outLoc = outLoc;
      const auto = autoShiftHours(me, open.date);
      await saveDb();
      return send(res, 200, { ok: true, date: open.date, out: now, autoHours: auto });
    }
    if (p === '/api/user/month' && m === 'GET') {
      const month = url.searchParams.get('month') || monthOf(todayStr(now));
      if (!isMonth(month)) bad('Bad month');
      const r = computeMonth(me, month, now);
      // Staff see counts, not salary figures.
      delete r.perDay; r.user.salary = undefined;
      for (const k of ['salary', 'deduction', 'netSalary', 'waived', 'bonus', 'bonusNote', 'extraBonus', 'extraNote', 'slipNote', 'slipBy', 'minuteCut', 'lateHourCut', 'hourPay', 'hourlyRate']) delete r.totals[k];
      r.days.forEach((d) => { delete d.deduction; delete d.waived; delete d.minuteCut; delete d.lateHourCut; });
      return send(res, 200, r);
    }
    /* ----- staff report work done; admin verifies and adds it ----- */
    if (p === '/api/user/reports' && m === 'GET') {
      const date = shiftDateFor(me, now);
      return send(res, 200, { date, reports: db.reports.filter((r) => r.username === me.username && r.date >= addDays(date, -1)).sort((a, b) => b.at - a.at).map(reportOut) });
    }
    if (p === '/api/user/reports' && m === 'POST') {
      const pr = projectById(body.projectId);
      if (!pr || !(me.projects || []).some((a) => a.projectId === pr.id)) bad('Pick one of your projects');
      const count = Number(body.count);
      if (!Number.isFinite(count) || count < 0 || count > 10000 || (count === 0 && !parseHours(body.hours))) bad('Enter how many you finished (and/or hours)');
      const date = shiftDateFor(me, now);
      const hrs = parseHours(body.hours);
      if (hrs !== null && (!Number.isFinite(hrs) || hrs < 0 || hrs > 24)) bad('Hours must be 0–24');
      const r = { id: crypto.randomBytes(6).toString('hex'), username: me.username, projectId: pr.id, date, count: Math.round(count * 10) / 10, hours: hrs, note: String(body.note || '').trim().slice(0, 200), at: now, status: 'pending' };
      db.reports.push(r);
      for (const x of db.reports.slice()) if (x.date < addDays(todayStr(now), -60)) db.reports.splice(db.reports.indexOf(x), 1);
      pushLater(adminNames(), { title: `${me.name} reported ${r.count} ${pr.unit}`, body: `${pr.name}${r.note ? ' – ' + r.note : ''}. Open Daily work to verify.`, tag: `report-${r.id}`, url: '/' });
      await saveDb();
      return send(res, 200, reportOut(r));
    }
    const ur = p.match(/^\/api\/user\/reports\/([a-f0-9]+)$/);
    if (ur && m === 'DELETE') {
      const r = db.reports.find((x) => x.id === ur[1] && x.username === me.username);
      if (!r) throw new HttpError(404, 'Not found');
      if (r.status !== 'pending') bad('Already checked by admin');
      db.reports.splice(db.reports.indexOf(r), 1);
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/user/leaves' && m === 'GET') {
      return send(res, 200, db.leaves.filter((l) => l.username === me.username).sort((a, b) => b.createdAt - a.createdAt));
    }
    if (p === '/api/user/leaves' && m === 'POST') {
      const date = body.date;
      const reason = String(body.reason || '').trim();
      if (!isDate(date)) bad('Pick a date');
      if (date < todayStr(now)) bad('Leave can only be requested for today or a future date');
      if (date < db.settings.startDate) bad('Date is before the portal start date');
      if (reason.length < 3) bad('Please enter a reason');
      if (reason.length > 500) bad('Reason is too long');
      if (db.leaves.some((l) => l.username === me.username && l.date === date && l.status !== 'rejected')) bad('You already have a leave request for that date');
      const leave = { id: crypto.randomBytes(8).toString('hex'), username: me.username, name: me.name, date, reason, status: 'pending', createdAt: now, decidedAt: null, adminNote: '' };
      db.leaves.push(leave);
      pushLater(adminNames(), { title: `Leave request: ${me.name}`, body: `${date} – ${reason}`, tag: `leave-${leave.id}`, url: '/' });
      await saveDb();
      const usedOrPending = db.leaves.filter((l) => l.username === me.username && monthOf(l.date) === monthOf(date) && l.status !== 'rejected').length;
      return send(res, 200, { leave, overQuota: usedOrPending > db.settings.paidLeavesPerMonth });
    }
    const cancel = p.match(/^\/api\/user\/leaves\/([a-f0-9]+)$/);
    if (cancel && m === 'DELETE') {
      const i = db.leaves.findIndex((l) => l.id === cancel[1] && l.username === me.username);
      if (i < 0) throw new HttpError(404, 'Not found');
      if (db.leaves[i].status !== 'pending') bad('Only pending requests can be cancelled');
      db.leaves.splice(i, 1);
      await saveDb();
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, 'Not found');
  }

  /* ---------------- office expenses: owner, and admin if the owner allows it ---------------- */
  if (p === '/api/expenses' || p.startsWith('/api/expenses/') || p.startsWith('/api/recurring/')) {
    const owner = me.role === 'owner';
    if (!owner && !(me.role === 'admin' && db.settings.adminPerms.expenses)) throw new HttpError(403, 'The owner has not allowed you to manage office expenses');
    const month = url.searchParams.get('month') || monthOf(todayStr(now));
    if (!isMonth(month)) bad('Bad month');
    const clean = (b, e = {}) => {
      const name = String(b.name ?? e.name ?? '').trim().slice(0, 60); if (!name) bad('Enter a name for the expense');
      const amount = Number(b.amount ?? e.amount); if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) bad('Enter the amount');
      return { name, amount: r2(amount), category: String(b.category ?? e.category ?? 'Other').trim().slice(0, 40) || 'Other', note: String(b.note ?? e.note ?? '').trim().slice(0, 200) };
    };
    const canEdit = (addedBy, unpaid) => owner || (addedBy === me.username && unpaid);
    if (p === '/api/expenses' && m === 'GET') {
      const all = allExpenses(now).sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0));
      return send(res, 200, {
        month, expenses: all.filter((e) => e.date.startsWith(month)), dues: all.filter((e) => e.status === 'unpaid').sort((a, b) => a.date.localeCompare(b.date)),
        recurring: db.recurring.map((t) => ({ ...t, addedByName: findUser(t.addedBy)?.name || t.addedBy, active: !t.endMonth || t.endMonth >= todayStr(now).slice(0, 7) })),
        ...expenseSummary(month, now),
      });
    }
    if (p === '/api/expenses' && m === 'POST') {
      const c = clean(body);
      if (!isDate(body.date)) bad('Pick a date');
      if (body.recurring) {
        const t = { id: crypto.randomBytes(5).toString('hex'), ...c, startMonth: body.date.slice(0, 7), day: Number(body.date.slice(8)), endMonth: null, addedBy: me.username, at: now };
        db.recurring.push(t);
        if (owner && body.status === 'paid') db.recurringPaid[`${t.id}|${t.startMonth}`] = now;
        await saveDb();
        return send(res, 200, t);
      }
      const e = { id: crypto.randomBytes(6).toString('hex'), ...c, date: body.date, status: owner && body.status === 'paid' ? 'paid' : 'unpaid', addedBy: me.username, at: now };
      if (e.status === 'paid') e.paidAt = now;
      db.expenses.push(e);
      await saveDb();
      return send(res, 200, e);
    }
    // monthly repeating templates: change amount/name, or stop
    const rt = p.match(/^\/api\/recurring\/([a-f0-9]+)$/);
    if (rt) {
      const t = db.recurring.find((x) => x.id === rt[1]);
      if (!t) throw new HttpError(404, 'Not found');
      if (!canEdit(t.addedBy, true)) bad('You can only change monthly expenses you added');
      if (m === 'PUT') { Object.assign(t, clean(body, t)); await saveDb(); return send(res, 200, t); }
      if (m === 'DELETE') {
        // stop from next month; months already passed stay (paid or due)
        const cur = todayStr(now).slice(0, 7);
        if (t.startMonth > cur) db.recurring.splice(db.recurring.indexOf(t), 1); else t.endMonth = cur;
        await saveDb();
        return send(res, 200, { ok: true });
      }
    }
    const rm = p.match(/^\/api\/expenses\/rec-([a-f0-9]+)-(\d{4}-\d{2})$/);
    if (rm && m === 'PUT') {
      if (!owner) throw new HttpError(403, 'Only the owner marks expenses as paid');
      const k = `${rm[1]}|${rm[2]}`;
      if (body.status === 'paid') db.recurringPaid[k] = now; else delete db.recurringPaid[k];
      await saveDb();
      return send(res, 200, { ok: true });
    }
    const em = p.match(/^\/api\/expenses\/([a-f0-9]+)$/);
    const e = em && db.expenses.find((x) => x.id === em[1]);
    if (!e) throw new HttpError(404, 'Not found');
    if (m === 'PUT') {
      if (body.status !== undefined) {
        if (!owner) throw new HttpError(403, 'Only the owner marks expenses as paid');
        e.status = body.status === 'paid' ? 'paid' : 'unpaid';
        e.paidAt = e.status === 'paid' ? now : null;
      }
      if (['name', 'amount', 'date', 'category', 'note'].some((k) => body[k] !== undefined)) {
        if (!canEdit(e.addedBy, e.status === 'unpaid')) bad('You can only change your own unpaid expenses');
        if (body.date !== undefined && !isDate(body.date)) bad('Pick a date');
        Object.assign(e, clean(body, e), body.date ? { date: body.date } : {});
      }
      await saveDb();
      return send(res, 200, e);
    }
    if (m === 'DELETE') {
      if (!canEdit(e.addedBy, e.status === 'unpaid')) bad('You can only delete your own unpaid expenses');
      db.expenses.splice(db.expenses.indexOf(e), 1);
      await saveDb();
      return send(res, 200, { ok: true });
    }
    throw new HttpError(404, 'Not found');
  }

  /* ---------------- owner routes (Sidd) ---------------- */
  if (p.startsWith('/api/owner/')) {
    if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
    const month = url.searchParams.get('month') || monthOf(todayStr(now));
    if (!isMonth(month)) bad('Bad month');
    if (p === '/api/owner/perms' && m === 'GET') return send(res, 200, { perms: db.settings.adminPerms, labels: ADMIN_PERMS, admins: db.users.filter((u) => u.role === 'admin').map(publicUser) });
    if (p === '/api/owner/perms' && m === 'PUT') {
      for (const k of Object.keys(ADMIN_PERMS)) if (body[k] !== undefined) db.settings.adminPerms[k] = !!body[k];
      await saveDb();
      return send(res, 200, { perms: db.settings.adminPerms });
    }
    if (p === '/api/owner/admin' && m === 'PUT') {
      const a = db.users.find((u) => u.role === 'admin' && u.username === String(body.username || 'admin'));
      if (!a) bad('Admin account not found');
      if (body.password) {
        if (String(body.password).length < 6) bad('Password must be at least 6 characters');
        Object.assign(a, hashPassword(body.password));
        for (const [k, s2] of Object.entries(db.sessions)) if (s2.username === a.username) delete db.sessions[k];
      }
      if (body.active !== undefined) a.active = !!body.active;
      if (body.salary !== undefined) { const v = Number(body.salary); if (!(v >= 0)) bad('Bad salary'); a.salary = v; }
      await saveDb();
      return send(res, 200, { ...publicUser(a), salary: a.salary });
    }
    // secret value board: what each person earned the company this month (project rates) minus their salary
    if (p === '/api/owner/member-value' && m === 'GET') {
      autoFillHours(now);
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      const month = url.searchParams.get('month') || monthOf(todayStr(now));
      if (!isMonth(month)) bad('Bad month');
      const { rows, daysSoFar, dim } = memberValues(month, now);
      const fixed = db.projects.filter((pr) => pr.monthlyIncome && !pr.valuePerHour).map((pr) => ({ name: pr.name, amount: pr.monthlyIncome }));
      const noRate = db.projects.filter((pr) => pr.active !== false && !(pr.billing === 'hour' ? pr.valuePerHour || pr.incomePerHour : pr.incomePerUnit)).map((pr) => pr.name);
      return send(res, 200, { month, daysSoFar, daysInMonth: dim, rows, fixed, noRate, push: roiPush(month, now, { rows }), caps: db.profitGoal?.caps || { rosor: 140 }, totalValue: r2(rows.reduce((x, r3) => x + r3.value, 0)), totalSalary: r2(rows.reduce((x, r3) => x + r3.salary, 0)) });
    }
    if (p === '/api/owner/markups-forecast' && m === 'GET') {
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : monthOf(todayStr(now));
      return send(res, 200, markupsForecast(month, now));
    }
    if (p === '/api/owner/late-insights' && m === 'GET') {
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : monthOf(todayStr(now));
      return send(res, 200, lateInsights(month, now));
    }
    if (p === '/api/owner/markups-bonus' && m === 'PUT') {
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      const amount = Number(body.amount || 0);
      if (!['each', 'per10'].includes(body.mode) || !(amount >= 0) || amount > 1e6) bad('Bad bonus');
      db.markupsBonus = { mode: body.mode, amount }; await saveDb(); return send(res, 200, db.markupsBonus);
    }
    if (p === '/api/owner/roi-target' && m === 'PUT') {
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      const pct = Number(body.percent); if (!(pct >= 0 && pct <= 5000)) bad('Bad ROI target');
      db.profitGoal = db.profitGoal || {}; db.profitGoal.roiTarget = pct / 100;
      await saveDb(); return send(res, 200, { roiTarget: db.profitGoal.roiTarget });
    }
    if (p === '/api/owner/profit-goal/daily' && m === 'PUT') {
      if (!projectById(body.projectId)) bad('Unknown project');
      const g = db.profitGoal || (db.profitGoal = { monthly: 1000000, yearly: 10000000, caps: { rosor: 140 }, flex: { markups: true } });
      g.daily = { ...(g.daily || {}) };
      if (body.max === '' || body.max == null) delete g.daily[body.projectId];
      else { const d = Number(body.max); if (!(d > 0) || d > 1e5) bad('Bad daily maximum'); g.daily[body.projectId] = d; }
      await saveDb(); return send(res, 200, { daily: g.daily });
    }
    if (p === '/api/owner/profit-goal' && m === 'PUT') {
      const n = (v, label) => { const x = Number(String(v ?? '').replace(/[, ]/g, '')); if (!(x >= 0) || x > 1e11) bad(`Bad ${label}`); return Math.round(x); };
      const caps = {};
      for (const [k, v] of Object.entries(body.caps || {})) { if (v === '' || v == null) continue; const c = Number(v); if (!projectById(k) || !(c > 0) || c > 1e6) bad('Bad work limit'); caps[k] = c; }
      const startMonth = /^\d{4}-\d{2}$/.test(String(body.startMonth || '')) ? body.startMonth : db.profitGoal?.startMonth || monthOf(todayStr(now));
      const flex = {}; for (const [k, v] of Object.entries(body.flex || {})) if (v && projectById(k)) flex[k] = true;
      const daily = {}; for (const [k, v] of Object.entries(body.daily || {})) { if (v === '' || v == null) continue; const d = Number(v); if (!projectById(k) || !(d > 0) || d > 1e5) bad('Bad daily maximum'); daily[k] = d; }
      db.profitGoal = { monthly: n(body.monthly, 'monthly goal'), yearly: n(body.yearly, 'yearly goal'), startMonth, caps, flex, daily };
      await saveDb(); return send(res, 200, db.profitGoal);
    }
    if (p === '/api/owner/project-value' && m === 'GET' && !db.profitGoal?.startMonth) {
      db.profitGoal = { monthly: 1000000, yearly: 10000000, caps: { rosor: 140 }, ...(db.profitGoal || {}), startMonth: monthOf(todayStr(now)) }; await saveDb();
    }
    if (p === '/api/owner/project-value' && m === 'GET') {
      autoFillHours(now);
      if (me.role !== 'owner') throw new HttpError(403, 'Owner only');
      const month = url.searchParams.get('month') || monthOf(todayStr(now));
      if (!isMonth(month)) bad('Bad month');
      return send(res, 200, projectValues(month, now));
    }
    /* ----- owner's side deals (his own work with outside people / investments) – separate from company money ----- */
    /* ----- loans given by the owner: who owes him, roughly how much and since when ----- */
    if (p === '/api/owner/iowe' && m === 'GET') {
      const list = (db.iowe || []).map((x) => iOweOut(x, now)).sort((a, b) => b.owe - a.owe);
      return send(res, 200, { people: list, total: r2(list.reduce((a, x) => a + x.owe, 0)) });
    }
    if (p === '/api/owner/iowe' && m === 'POST') { // a new person
      const name = String(body.name || '').trim().slice(0, 80); if (!name) bad('Who paid?');
      const x = { id: crypto.randomBytes(6).toString('hex'), name, username: findUser(body.username)?.username || null, at: now, spent: [], paid: [] };
      if (body.amount) x.spent.push(iOweLine(body, false));
      (db.iowe ||= []).push(x); await saveDb(); return send(res, 200, iOweOut(x, now));
    }
    const iw = p.match(/^\/api\/owner\/iowe\/([a-f0-9]+)(?:\/(spent|paid)(?:\/([a-f0-9]+))?)?$/);
    if (iw) {
      const x = (db.iowe || []).find((y) => y.id === iw[1]); if (!x) throw new HttpError(404, 'Not found');
      if (!iw[2] && m === 'PUT') { const a = Number(body.planAmount); if (!a) delete x.plan; else { if (!(a > 0 && a < 1e8)) bad('Bad amount'); x.plan = { amount: r2(a), from: x.plan?.from || todayStr(now).slice(0, 7), day: Math.min(28, Math.max(1, Number(body.planDay) || x.plan?.day || 1)) }; } await saveDb(); return send(res, 200, iOweOut(x, now)); }
      if (!iw[2] && m === 'DELETE') { db.iowe = db.iowe.filter((y) => y !== x); await saveDb(); return send(res, 200, { ok: true }); }
      if (iw[2] && !iw[3] && m === 'POST') { x[iw[2]].push(iOweLine(body, iw[2] === 'spent')); await saveDb(); return send(res, 200, iOweOut(x)); } // they paid a cost / I paid them back
      if (iw[2] && iw[3] && m === 'DELETE') { x[iw[2]] = x[iw[2]].filter((y) => y.id !== iw[3]); await saveDb(); return send(res, 200, iOweOut(x)); }
    }
    if (p === '/api/owner/loans' && m === 'GET') {
      const list = (db.loans || []).map(loanOut).sort((a, b) => (a.settled - b.settled) || b.owed - a.owed);
      return send(res, 200, { loans: list, totals: { owed: r2(list.filter((x) => !x.settled).reduce((a, x) => a + x.owed, 0)), approx: list.some((x) => !x.settled && x.hasApprox), people: list.filter((x) => !x.settled).length },
        reminder: { on: db.loanReminder !== false, hour: db.loanReminderHour ?? 11 } });
    }
    if (p === '/api/owner/loans/settings' && m === 'PUT') {
      if (body.on !== undefined) db.loanReminder = !!body.on;
      if (body.hour !== undefined) { const h = Number(body.hour); if (!(h >= 6 && h <= 22)) bad('Pick an hour between 6 and 22'); db.loanReminderHour = h; }
      await saveDb(); return send(res, 200, { on: db.loanReminder !== false, hour: db.loanReminderHour ?? 11 });
    }
    const lm = p.match(/^\/api\/owner\/loans(?:\/([a-f0-9]+))?$/);
    if (lm && (m === 'POST' || m === 'PUT' || m === 'DELETE')) {
      if (!Array.isArray(db.loans)) db.loans = [];
      if (m === 'DELETE') { const i = db.loans.findIndex((x) => x.id === lm[1]); if (i < 0) throw new HttpError(404, 'Not found'); db.loans.splice(i, 1); await saveDb(); return send(res, 200, { ok: true }); }
      const l = validLoan(body);
      if (m === 'POST') { l.id = crypto.randomBytes(6).toString('hex'); l.at = now; db.loans.push(l); }
      else { const i = db.loans.findIndex((x) => x.id === lm[1]); if (i < 0) throw new HttpError(404, 'Not found'); l.id = lm[1]; l.at = db.loans[i].at; l.askedAt = db.loans[i].askedAt || null; db.loans[i] = l; }
      await saveDb(); return send(res, 200, loanOut(l));
    }
    const la = p.match(/^\/api\/owner\/loans\/([a-f0-9]+)\/asked$/);
    if (la && m === 'POST') { // "I asked today" -> no reminder for this person today
      const l = (db.loans || []).find((x) => x.id === la[1]); if (!l) throw new HttpError(404, 'Not found');
      l.askedAt = todayStr(now); l.lastAskNote = String(body.note || '').trim().slice(0, 200) || l.lastAskNote || '';
      await saveDb(); return send(res, 200, loanOut(l));
    }
    if (p === '/api/owner/code.js' && m === 'GET') { // owner-only screens: only the owner's login ever gets this file
      const buf = ASSETS?.['/__owner.js'] ? Buffer.from(ASSETS['/__owner.js'], 'base64') : fs.readFileSync(path.join(__dirname, 'private', 'owner.js'));
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(buf);
    }
    if (p === '/api/owner/move-db' && m === 'POST') { if (me.role !== 'owner') throw new HttpError(403, 'Owner only'); return moveDb(res, body); }
    if (p === '/api/owner/backup' && m === 'GET') { // download all important data as one file
      const day = todayStr(now);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="atlas-backup-${day}.json"`, 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ app: 'Atlas Geo Mapping', made: new Date(now).toISOString(), data: importantCopy() }));
    }
    // how much database space the app uses (Neon free plan: 0.5 GB)
    if (p === '/api/owner/storage' && m === 'GET') {
      const limit = STORE_LIMIT;
      if (!DATABASE_URL) { let bk = []; try { bk = fs.readdirSync(path.join(DATA_DIR, 'backups')).map((x) => x.slice(6, 16)).sort().reverse(); } catch {} return send(res, 200, { used: Buffer.byteLength(JSON.stringify(db)), limit, parts: [], local: true, backups: bk }); }
      const total = Number((await chatQuery('SELECT pg_database_size(current_database()) AS n')).rows[0].n);
      const parts = (await chatQuery(`SELECT relname AS name, pg_total_relation_size(c.oid) AS n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
        WHERE s.nspname = 'public' AND c.relkind = 'r' ORDER BY 2 DESC`)).rows.map((x) => ({ name: x.name, bytes: Number(x.n) }));
      const bk = (await chatQuery('SELECT day FROM state_backups ORDER BY day DESC')).rows.map((x) => x.day);
      return send(res, 200, { used: total, limit, parts, backups: bk, guard: db.lastSpaceGuard || null, newDb: !!NEW_DB_URL() });
    }
    if (p === '/api/owner/deals' && m === 'GET') {
      const list = (db.sideDeals || []).map(dealOut).sort((a, b) => (b.start || '').localeCompare(a.start || '') || b.at - a.at);
      const sum = (f) => r2(list.reduce((a, x) => a + f(x), 0));
      // finished deals = money really made; ongoing = still to come (not counted as profit yet)
      const done = list.filter((x) => x.status !== 'open'), open = list.filter((x) => x.status === 'open');
      const sumOf = (l, f) => r2(l.reduce((a, x) => a + f(x), 0));
      return send(res, 200, { deals: list, totals: { profit: sumOf(done, (x) => x.profit), received: sumOf(done, (x) => x.inAmount), paid: sumOf(done, (x) => x.outAmount), count: list.length,
        expectedProfit: sumOf(open, (x) => x.profit), expectedBack: sumOf(open, (x) => x.inAmount), tiedUp: sumOf(open, (x) => x.outAmount), openCount: open.length },
        due: (db.sideDeals || []).filter((d) => d.status === 'open' && d.end).map((d) => ({ id: d.id, title: d.title, end: d.end, left: Math.round((Date.parse(d.end) - Date.parse(todayStr(now))) / 86400000) })).filter((x) => x.left <= 15).sort((a, b) => a.left - b.left) });
    }
    const dm = p.match(/^\/api\/owner\/deals(?:\/([a-f0-9]+))?$/);
    if (dm && (m === 'POST' || m === 'PUT' || m === 'DELETE')) {
      if (!Array.isArray(db.sideDeals)) db.sideDeals = [];
      if (m === 'DELETE') { const i = db.sideDeals.findIndex((x) => x.id === dm[1]); if (i < 0) throw new HttpError(404, 'Not found'); db.sideDeals.splice(i, 1); await saveDb(); return send(res, 200, { ok: true }); }
      const d = validDeal(body);
      if (m === 'POST') { d.id = crypto.randomBytes(6).toString('hex'); d.at = now; db.sideDeals.push(d); }
      else { const i = db.sideDeals.findIndex((x) => x.id === dm[1]); if (i < 0) throw new HttpError(404, 'Not found'); d.id = dm[1]; d.at = db.sideDeals[i].at; db.sideDeals[i] = d; }
      await saveDb();
      return send(res, 200, dealOut(d));
    }
    if (p === '/api/owner/fixed-received' && m === 'PUT') {
      const pr = projectById(body.projectId); if (!pr) bad('Unknown project');
      if (!isMonth(body.month)) bad('Bad month');
      if (!db.fixedReceived) db.fixedReceived = {};
      db.fixedReceived[`${pr.id}|${body.month}`] = !!body.received;
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/owner/costs' && m === 'GET') {
      fillMonthlySalaries(now);
      const staff = db.users.filter((u) => u.role === 'user').map((u) => { const r = computeMonth(u, workMonthFor(month), now); return { username: u.username, name: u.name, role: 'staff', salary: r.totals.salary, deduction: r.totals.deduction, net: r.totals.netSalary }; });
      for (const a of db.users.filter((u) => u.role === 'admin')) staff.push({ username: a.username, name: a.name, role: 'admin', salary: salaryFor(a, workMonthFor(month)), deduction: 0, net: salaryFor(a, workMonthFor(month)) });
      for (const st of staff) { const parts0 = db.salaryPays[`${st.username}|${month}`] || []; if (parts0.some((x) => x.status === 'paid' && x.full)) st.net = r2(parts0.filter((x) => x.status === 'paid').reduce((a, x) => a + x.amount, 0)); }
      for (const st of staff) st.monthOnly = db.salaryMonth[`${st.username}|${month}`] != null;
      const expenses = allExpenses(now).filter((e) => e.date.startsWith(month));
      const mfig = db.monthFigures[month] || {};
      const payrollCalc = r2(staff.reduce((x, s2) => x + s2.net, 0));
      const payroll = mfig.salaries != null ? r2(mfig.salaries) : payrollCalc;
      const byCat = {};
      for (const e of expenses) {
        const c2 = (byCat[e.category] ||= { total: 0, paid: 0, due: 0 });
        c2.total = r2(c2.total + e.amount);
        if (e.status === 'paid') c2.paid = r2(c2.paid + e.amount); else c2.due = r2(c2.due + e.amount);
      }
      const projects = db.projects.map((pr) => ({ id: pr.id, name: pr.name, unit: pr.unit, billing: pr.billing || 'unit', incomePerUnit: pr.incomePerUnit || 0, incomePerHour: pr.incomePerHour || 0, monthlyIncome: pr.monthlyIncome || 0, incomeFrom: pr.incomeFrom || null, valuePerHour: pr.valuePerHour || 0, ...projectRevenue(pr, month) }));
      const sp2 = salaryPayments(month, now);
      const es = expenseSummary(month, now);
      const extraExp = Number(mfig.expenses) || 0;
      const extraIncome = Number(mfig.extraIncome) || 0;
      const salaryPaid = r2(sp2.reduce((a, x) => a + x.paid, 0));
      // per person: what is paid and still due (for the owner's tick boxes)
      for (const st of staff) { const x = sp2.find((y) => y.username === st.username); st.paid = x ? x.paid : 0; st.due = x?.full ? 0 : r2(Math.max(0, st.net - st.paid)); }
      // salaries the owner typed for the month + split payments (e.g. Raheel) ticked paid / still due
      const parts = Object.entries(db.salaryPays).filter(([k]) => k.endsWith('|' + month)).flatMap(([, l]) => l);
      const partsPaid = r2(parts.filter((x) => x.status === 'paid').reduce((a, x) => a + x.amount, 0));
      const partsDue = r2(parts.filter((x) => x.status !== 'paid').reduce((a, x) => a + x.amount, 0));
      // salaries of earlier months still not paid -> overdue (shown with the other dues)
      const salaryOverdue = [];
      for (const [k, l] of Object.entries(db.salaryPays)) {
        const [un, mo] = k.split('|'); if (!(mo < month)) continue;
        const amt = r2((l || []).filter((x) => x.status !== 'paid' && !(x.dueDate && x.dueDate > todayStr(now))).reduce((a, x) => a + x.amount, 0)); // not overdue before its date
        if (amt > 0) salaryOverdue.push({ username: un, name: findUser(un)?.name || un, month: mo, amount: amt });
      }
      salaryOverdue.sort((a, b) => (a.month < b.month ? -1 : 1));
      const salaryOverdueTotal = r2(salaryOverdue.reduce((a, x) => a + x.amount, 0));
      return send(res, 200, {
        salaryOverdue, salaryOverdueTotal, forMonth: workMonthFor(month),
        month, staff, payroll, payrollCalc, figures: mfig, ...es, extraExpenses: extraExp, extraIncome,
        salariesEntered: Number(mfig.salaries) || 0, partsPaid, partsDue, iowe: iOweCosts(month, now), profitEntered: mfig.profit ?? null,
        monthTotal: r2(es.monthTotal + extraExp),
        expPaid: r2(es.monthPaid + extraExp), expDue: es.monthUnpaid, // extra whole-month expenses count as paid
        salaryPaid, salaryDue: r2(Math.max(0, payroll - salaryPaid)),
        byCategory: byCat, projects, revenue: r2(projects.reduce((x, p2) => x + p2.revenue, 0) + extraIncome) });
    }
    if (p === '/api/owner/salary-pays' && m === 'GET') {
      fillMonthlySalaries(now);
      const list = salaryPayments(month, now);
      return send(res, 200, { month, forMonth: workMonthFor(month), people: list, paid: r2(list.reduce((a, x) => a + x.paid, 0)), due: r2(list.reduce((a, x) => a + x.due, 0)) });
    }
    if (p === '/api/owner/salary-pays' && m === 'POST') {
      const u = findUser(body.username);
      if (!u || u.role === 'owner') bad('Unknown person');
      if (!isMonth(body.month)) bad('Bad month');
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1e8) bad('Enter the amount');
      const part = { id: crypto.randomBytes(6).toString('hex'), amount: r2(amount), payer: String(body.payer || 'Owner').trim().slice(0, 40) || 'Owner', note: String(body.note || '').trim().slice(0, 200), status: body.status === 'paid' ? 'paid' : 'due', paidAt: body.status === 'paid' ? now : null, at: now };
      (db.salaryPays[`${u.username}|${body.month}`] ||= []).push(part);
      await saveDb();
      return send(res, 200, part);
    }
    const sp = p.match(/^\/api\/owner\/salary-pays\/([a-f0-9]+)$/);
    if (sp) {
      let list = null, part = null;
      for (const l of Object.values(db.salaryPays)) { const x = l.find((y) => y.id === sp[1]); if (x) { list = l; part = x; break; } }
      if (!part) throw new HttpError(404, 'Not found');
      if (m === 'PUT') {
        if (body.status !== undefined) { part.status = body.status === 'paid' ? 'paid' : 'due'; part.paidAt = part.status === 'paid' ? now : null; }
        if (body.amount !== undefined) { const a = Number(body.amount); if (!Number.isFinite(a) || a <= 0) bad('Enter the amount'); part.amount = r2(a); }
        if (body.payer !== undefined) part.payer = String(body.payer).trim().slice(0, 40) || 'Owner';
        if (body.note !== undefined) part.note = String(body.note).trim().slice(0, 200);
        if (body.full !== undefined) { if (body.full) part.full = true; else delete part.full; }
        await saveDb();
        return send(res, 200, part);
      }
      if (m === 'DELETE') {
        list.splice(list.indexOf(part), 1);
        if (!list.length) { const key = Object.keys(db.salaryPays).find((k) => db.salaryPays[k] === list); if (key) (db.salaryPlanSkip ||= {})[key] = true; } // removed on purpose – don't fill it again
        await saveDb(); return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/owner/profit-history' && m === 'GET') {
      // income, costs and profit per month for a range (owner reports)
      const from = url.searchParams.get('from'), to = url.searchParams.get('to') || monthOf(todayStr(now));
      if (!isMonth(from) || !isMonth(to) || from > to) bad('Bad range');
      const first = firstDataMonth();
      const months = monthsBetween(from < first && to >= first ? first : from, to); // nothing before the app's first month
      if (months.length > 36) bad('Pick up to 36 months');
      fillMonthlySalaries(now);
      const all = allExpenses(now);
      const rows = months.map((mo) => {
        const f = db.monthFigures[mo] || {};
        const income = r2(db.projects.reduce((a, pr) => a + projectRevenue(pr, mo).revenue, 0) + (Number(f.extraIncome) || 0));
        const parts = (Object.entries(db.salaryPays).filter(([k]) => k.endsWith('|' + mo)).flatMap(([, l]) => l)).reduce((a, x) => a + x.amount, 0);
        const salaries = r2((Number(f.salaries) || 0) + parts);
        const expenses = r2(all.filter((e) => e.date.startsWith(mo)).reduce((a, e) => a + e.amount, 0) + (Number(f.expenses) || 0));
        const costs = r2(salaries + expenses);
        const typed = f.profit != null;
        return { month: mo, income, salaries, expenses, costs, profit: typed ? f.profit : r2(income - costs), profitTyped: typed };
      });
      return send(res, 200, { from, to, months: rows });
    }
    if (p === '/api/owner/reserve' && m === 'GET') {
      // what it costs to keep the office running with no project income
      const people = db.users.filter((u) => u.role === 'user' || u.role === 'admin').filter((u) => u.active !== false).map((u) => ({ username: u.username, name: u.name, role: u.role === 'admin' ? 'admin' : 'staff', salary: Number(u.salary) || 0 }));
      const cur = todayStr(now).slice(0, 7);
      const recurring = db.recurring.filter((t) => !t.endMonth || t.endMonth >= cur).map((t) => ({ id: t.id, name: t.name, category: t.category, amount: t.amount }));
      return send(res, 200, { people, recurring });
    }
    if (p === '/api/owner/move-work' && m === 'POST') {
      // move a day's work (counts, hours, shared work, admin count) to another date, e.g. typed in December but belongs to November
      if (!isDate(body.from) || !isDate(body.to) || body.from === body.to) bad('Pick two different dates');
      if (body.to > todayStr(now)) bad('That date is in the future');
      const pids = body.projectId ? [body.projectId] : db.projects.map((x) => x.id);
      let moved = 0;
      for (const store of [db.work, db.hours]) {
        for (const [k, v] of Object.entries(store)) {
          const [un, pid, d] = k.split('|');
          if (d !== body.from || !pids.includes(pid)) continue;
          const nk = `${un}|${pid}|${body.to}`;
          store[nk] = r2((store[nk] || 0) + v);
          delete store[k]; moved++;
        }
      }
      for (const pid of pids) {
        const fk = sharedKey(pid, body.from), tk = sharedKey(pid, body.to);
        if (db.shared[fk]) { db.shared[tk] = [...(db.shared[tk] || []), ...db.shared[fk]]; delete db.shared[fk]; moved++; }
        if (db.workUpdated[fk]) { db.workUpdated[tk] = now; delete db.workUpdated[fk]; }
      }
      for (const r of db.reports) if (r.date === body.from && pids.includes(r.projectId)) r.date = body.to;
      await saveDb();
      return send(res, 200, { ok: true, moved });
    }
    if (p === '/api/owner/month-salary' && m === 'PUT') {
      const u = findUser(body.username);
      if (!u || u.role === 'owner') bad('Unknown person');
      if (!isMonth(body.month)) bad('Bad month');
      const k = `${u.username}|${body.month}`;
      if (body.amount === null || body.amount === '' || body.amount === undefined) delete db.salaryMonth[k];
      else { const v = Number(body.amount); if (!Number.isFinite(v) || v < 0 || v > 1e8) bad('Bad salary'); db.salaryMonth[k] = r2(v); }
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/owner/month-figures' && m === 'PUT') {
      if (!isMonth(body.month)) bad('Bad month');
      const num0 = (v, label) => { if (v === '' || v === null || v === undefined) return null; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 1e9) bad(`Bad ${label}`); return r2(n); };
      const f = { projects: {}, salaries: num0(body.salaries, 'salaries'), expenses: num0(body.expenses, 'expenses'), extraIncome: num0(body.extraIncome, 'income') };
      // profit typed directly (old months where only the profit is known); may be negative
      if (body.profit !== undefined && body.profit !== null && body.profit !== '') { const pv = Number(body.profit); if (!Number.isFinite(pv) || Math.abs(pv) > 1e10) bad('Bad profit'); f.profit = r2(pv); }
      for (const [pid, v] of Object.entries(body.projects || {})) {
        if (!projectById(pid)) continue;
        const units = num0(v.units, 'tasks'), hours = parseHours(v.hours, 'Hours', 100000) || 0;
        if (units || hours) f.projects[pid] = { units: units || 0, hours: hours || 0 };
      }
      const empty = !Object.keys(f.projects).length && f.salaries == null && f.expenses == null && f.extraIncome == null && f.profit == null;
      if (empty) delete db.monthFigures[body.month]; else db.monthFigures[body.month] = f;
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/owner/project-income' && m === 'PUT') {
      const pr = projectById(body.projectId);
      if (!pr) bad('Unknown project');
      if (body.billing !== undefined) pr.billing = body.billing === 'hour' ? 'hour' : 'unit';
      if (body.incomeFrom !== undefined) { if (body.incomeFrom && !isMonth(body.incomeFrom)) bad('Bad month'); pr.incomeFrom = body.incomeFrom || null; }
      for (const k of ['incomePerUnit', 'incomePerHour', 'monthlyIncome', 'valuePerHour']) if (body[k] !== undefined) { const v = Number(body[k] || 0); if (!(v >= 0) || v > 1e9) bad('Bad amount'); pr[k] = v; }
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/owner/people' && m === 'GET') {
      return send(res, 200, db.users.filter((u) => u.role !== 'owner').map((u) => ({ ...publicUser(u), salary: u.salary })));
    }
    if (p === '/api/owner/role' && m === 'PUT') {
      // make a staff member the admin, or an admin back into staff
      const u = findUser(body.username);
      if (!u || u.role === 'owner') bad('Unknown person');
      if (!['admin', 'user'].includes(body.role)) bad('Role must be admin or staff');
      if (u.role === 'admin' && body.role === 'user' && db.users.filter((x) => x.role === 'admin').length === 1 && !body.force) bad('This is the only admin. Make someone else admin first, or confirm.');
      u.role = body.role;
      if (u.role === 'user') { scheduleOf(u); if (!Array.isArray(u.projects)) u.projects = []; }
      for (const [k, s2] of Object.entries(db.sessions)) if (s2.username === u.username) delete db.sessions[k]; // log them in again with the new role
      await saveDb();
      return send(res, 200, publicUser(u));
    }
    throw new HttpError(404, 'Not found');
  }

  /* ---------------- admin routes ---------------- */
  if (p.startsWith('/api/admin/')) {
    if (!isManager(me)) throw new HttpError(403, 'Admin only');
    const month = url.searchParams.get('month') || monthOf(todayStr(now));
    if (!isMonth(month)) bad('Bad month');

    // The owner decides what the admin may do.
    if (me.role === 'admin') {
      const perm = (() => {
        if (p === '/api/admin/salary-unlock') return 'salaries';
        if (p === '/api/admin/slip') return 'salaries';
        if (p.startsWith('/api/admin/users') && m !== 'GET') return 'staff';
        if (p.startsWith('/api/admin/projects') && m !== 'GET') return 'projects';
        if (p.startsWith('/api/admin/leaves/') && m === 'POST') return 'leaves';
        if ((p === '/api/admin/production' && m === 'PUT') || (p.startsWith('/api/admin/reports/') && m === 'POST')) return 'work';
        if (p === '/api/admin/attendance') return 'attendance';
        if (p === '/api/admin/alerts' && m === 'POST' && body.action === 'leave') return 'leaves';
        if (p === '/api/admin/settings' && m === 'PUT') return 'settings';
        if (p === '/api/admin/export') return 'export';
        return null;
      })();
      if (perm && !db.settings.adminPerms[perm]) throw new HttpError(403, `The owner has not allowed the admin to: ${ADMIN_PERMS[perm].toLowerCase()}`);
    }

    /* ----- salary privacy: money is only sent after the admin re-enters their password (owner always sees it) ----- */
    const sess = db.sessions[parseCookies(req).sid];
    const moneyVisible = me.role === 'owner' || !!(sess && sess.salaryUntil > now);
    if (p === '/api/admin/salary-unlock' && m === 'POST') {
      if (!checkPassword(body.password || '', me)) { await new Promise((r) => setTimeout(r, 600)); bad('Wrong password'); }
      sess.salaryUntil = now + SALARY_UNLOCK_MIN * 60000;
      await saveDb();
      return send(res, 200, { ok: true, until: sess.salaryUntil });
    }
    if (p === '/api/admin/salary-lock' && m === 'POST') {
      if (sess) delete sess.salaryUntil;
      await saveDb();
      return send(res, 200, { ok: true });
    }
    const hideUser = (pu) => { if (!moneyVisible) delete pu.salary; return pu; };
    const hideMonth = (r) => {
      r.moneyVisible = moneyVisible;
      if (moneyVisible) return r;
      delete r.perDay; hideUser(r.user);
      for (const k of ['salary', 'deduction', 'netSalary', 'waived', 'bonus', 'bonusNote', 'extraBonus', 'extraNote', 'minuteCut', 'lateHourCut', 'hourPay', 'hourlyRate']) delete r.totals[k];
      r.days.forEach((d) => { delete d.deduction; delete d.waived; delete d.minuteCut; delete d.lateHourCut; });
      return r;
    };
    if (p === '/api/admin/plan' && m === 'GET') {
      const wp = workPlan(now); if (!wp) return send(res, 200, { rows: [] });
      const { doneOn, ...out } = wp; void doneOn;
      return send(res, 200, out);
    }
    if (p === '/api/admin/plan/ack' && m === 'POST') {
      if (me.role !== 'admin') bad('Only the admin confirms the plan');
      db.planAck = db.planAck || {}; const d = todayStr(now);
      db.planAck[d] = { by: me.name || me.username, username: me.username, at: now };
      for (const k of Object.keys(db.planAck).sort().slice(0, -60)) delete db.planAck[k];
      await saveDb(); return send(res, 200, { ack: db.planAck[d] });
    }
    if (p === '/api/admin/slip' && m === 'PUT') { // salary slip: don't deduct chosen days / all, and a bonus
      if (!moneyVisible) throw new HttpError(403, 'Enter your password to show salaries first');
      const u = findUser(body.username); if (!u || u.role !== 'user') bad('Unknown person');
      if (!isMonth(body.month)) bad('Bad month');
      const k = `${u.username}|${body.month}`; db.slips = db.slips || {};
      const cur0 = db.slips[k] || {};
      const next = { ...cur0 };
      if (body.waiveAll !== undefined) next.waiveAll = !!body.waiveAll;
      if (body.waived !== undefined) { if (!Array.isArray(body.waived) || body.waived.some((d) => !isDate(d) || monthOf(d) !== body.month)) bad('Bad days'); next.waived = [...new Set(body.waived)].sort(); }
      if (body.bonus !== undefined) { const b = Number(String(body.bonus).replace(/[, ]/g, '')) || 0; if (!(b >= 0 && b <= 1e7)) bad('Bad bonus'); next.bonus = r2(b); }
      if (body.bonusNote !== undefined) next.bonusNote = String(body.bonusNote).trim().slice(0, 120);
      if (body.extra !== undefined) { const b = Number(String(body.extra).replace(/[, ]/g, '')) || 0; if (!(b >= 0 && b <= 1e7)) bad('Bad extra bonus'); next.extra = r2(b); }
      if (body.extraNote !== undefined) next.extraNote = String(body.extraNote).trim().slice(0, 120);
      if (body.note !== undefined) next.note = String(body.note).trim().slice(0, 300);
      next.by = me.name || me.username; next.at = now;
      db.slips[k] = next;
      await saveDb();
      return send(res, 200, hideMonth(computeMonth(u, body.month, now)));
    }

    if (p === '/api/admin/raise' && m === 'POST') {
      const u = findUser(body.username);
      if (!u?.pendingRaise) bad('No raise waiting for approval');
      if (todayStr(now) < u.pendingRaise.from) bad('Not due yet');
      if (body.action === 'approve') {
        const r = u.pendingRaise;
        u.pastSalaries = [...(u.pastSalaries || []), { before: r.from, salary: Number(u.salary) || 0 }];
        u.salary = r.salary; u.raiseApproved = { by: me.username, at: now, from: r.from, salary: r.salary };
        delete u.pendingRaise;
      } else if (body.action === 'later') {
        u.pendingRaise.snoozeUntil = now + 24 * 3600000;
      } else bad('Bad action');
      await saveDb(); return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/overview' && m === 'GET') {
      const staff = db.users.filter((u) => u.role === 'user').map((u) => {
        const r = computeMonth(u, month, now);
        const sd = shiftDateFor(u, now);
        const rec = db.attendance[recKey(u.username, sd)] || null;
        // one entry per day for the "at a glance" strip
        const strip = r.days.map((d) => ({ n: Number(d.date.slice(8)), s: d.status, in: d.in || null, out: d.out || null, late: d.lateMinutes || 0, early: d.earlyMinutes || 0, short: d.shortMinutes || 0, half: d.halfReason || null, leave: d.leave?.reason || null }));
        hideMonth(r);
        return { strip, user: r.user, totals: r.totals, perDay: r.perDay, work: r.work, today: { date: sd, in: rec?.in || null, out: rec?.out || null, offDay: isOffDay(u, sd), shift: daySched(u, sd), startTs: shiftBounds(u, sd).start, endTs: shiftBounds(u, sd).end, onLeave: onApprovedLeave(u, sd), next: nextShift(u, now) } };
      });
      const raises = dueRaises(now).filter((x) => !(findUser(x.username).pendingRaise.snoozeUntil > now)).map((x) => (moneyVisible ? x : { ...x, salary: null, current: null }));
      return send(res, 200, { raises, month, today: todayStr(now), serverTime: now, staff, moneyVisible, salaryUntil: moneyVisible ? sess.salaryUntil : null, pendingLeaves: db.leaves.filter((l) => l.status === 'pending').length });
    }
    const um = p.match(/^\/api\/admin\/users\/([a-z0-9._-]+)(\/month)?$/);
    if (um) {
      const u = findUser(um[1]);
      if (!u || u.role !== 'user') throw new HttpError(404, 'User not found');
      if (um[2] && m === 'GET') {
        const r = hideMonth(computeMonth(u, month, now));
        // for the salary slip: what they did this month (markups / hours) – no rates
        r.slipWork = workForMonth(u, month).map((w) => { const pr = projectById(w.projectId); const perHour = pr?.billing === 'hour'; let done = w.done; if (!perHour && u.username === adminProfileUser() && pr?.includeAdmin) done += adminMonthDone(pr.id, month) || 0; return { name: w.name, unit: perHour ? 'hours' : w.unit, perHour, qty: perHour ? w.hours : Math.round(done * 10) / 10 }; });
        if (me.role === 'owner') { // client income for projects only this person works on (e.g. Ali's weekday dispatch Rs 1 lakh)
          const own = db.projects.filter((pr) => pr.monthlyIncome && (u.projects || []).some((a) => a.projectId === pr.id) && projectMembers(pr.id).every((x) => x.username === u.username));
          if (own.length) { const inc = own.reduce((a, pr) => a + pr.monthlyIncome, 0); r.clientPays = { amount: inc, names: own.map((pr) => pr.name), keep: r2(inc - r.totals.netSalary) }; }
        }
        return send(res, 200, r);
      }
      if (!um[2] && m === 'PUT') {
        if (body.name !== undefined) { const n = String(body.name).trim(); if (!n) bad('Name required'); u.name = n; }
        if (body.schedule !== undefined) u.schedule = validSchedule(body.schedule);
        if (body.salary !== undefined && !moneyVisible) throw new HttpError(403, 'Enter your password to show salaries before changing a salary');
        if (body.salary !== undefined) { const v = Number(body.salary); if (!(v >= 0)) bad('Bad salary'); u.salary = v; }
        if (body.active !== undefined) u.active = !!body.active;
        if (body.noAttendance !== undefined) u.noAttendance = !!body.noAttendance;
        if (body.minuteCut !== undefined) u.minuteCut = !!body.minuteCut;
        if (body.anyLocation !== undefined) u.anyLocation = !!body.anyLocation;
        if (body.anyTime !== undefined) u.anyTime = !!body.anyTime;
        if (body.projects !== undefined) u.projects = validAssignments(body.projects);
        if (body.password) {
          if (String(body.password).length < 6) bad('Password must be at least 6 characters');
          Object.assign(u, hashPassword(body.password));
          for (const [k, s] of Object.entries(db.sessions)) if (s.username === u.username) delete db.sessions[k];
        }
        await saveDb();
        return send(res, 200, hideUser(publicUser(u)));
      }
      if (!um[2] && m === 'DELETE') {
        // Permanently remove the profile and everything recorded for it.
        db.users.splice(db.users.indexOf(u), 1);
        for (const k of Object.keys(db.attendance)) if (k.startsWith(u.username + '|')) delete db.attendance[k];
        for (const k of Object.keys(db.work)) if (k.startsWith(u.username + '|')) delete db.work[k];
        db.reports = db.reports.filter((r) => r.username !== u.username);
        for (const g of db.chatGroups) g.members = g.members.filter((x) => x !== u.username);
        for (const k of Object.keys(db.hours)) if (k.startsWith(u.username + '|')) delete db.hours[k];
        for (const [k, list] of Object.entries(db.shared)) {
          // give a deleted person's share back to the others equally
          db.shared[k] = list.map((e) => {
            const gone = e.people.find((x) => x.username === u.username);
            const rest = e.people.filter((x) => x.username !== u.username);
            if (!gone || !rest.length) return rest.length ? e : null;
            const add = gone.share / rest.length;
            return { ...e, people: rest.map((x) => ({ ...x, share: Math.round((x.share + add) * 100) / 100 })) };
          }).filter(Boolean);
          if (!db.shared[k].length) delete db.shared[k];
        }
        for (const [k, sess] of Object.entries(db.sessions)) if (sess.username === u.username) delete db.sessions[k];
        db.leaves = db.leaves.filter((l) => l.username !== u.username);
        await saveDb();
        return send(res, 200, { ok: true });
      }
    }
    if (p === '/api/admin/users' && m === 'POST') {
      const username = String(body.username || '').toLowerCase().trim();
      if (!/^[a-z0-9._-]{2,30}$/.test(username)) bad('Username: 2-30 letters/numbers');
      if (findUser(username)) bad('Username already exists');
      if (!body.password || String(body.password).length < 6) bad('Password must be at least 6 characters');
      const u = {
        username, name: String(body.name || username).trim(), role: 'user', ...hashPassword(body.password),
        schedule: body.schedule ? validSchedule(body.schedule) : defaultSchedule(isTime(body.shiftStart) ? body.shiftStart : '09:00', isTime(body.shiftEnd) ? body.shiftEnd : '18:00'),
        salary: moneyVisible && Number(body.salary) >= 0 ? Number(body.salary) : 0, active: true,
        projects: body.projects ? validAssignments(body.projects) : db.projects.filter((p) => p.active).map((p) => ({ projectId: p.id, dailyTarget: null, monthlyTarget: null })),
      };
      db.users.push(u);
      await saveDb();
      return send(res, 200, hideUser(publicUser(u)));
    }
    if (p === '/api/admin/leaves' && m === 'GET') {
      return send(res, 200, db.leaves.slice().sort((a, b) => (b.status === 'pending') - (a.status === 'pending') || b.createdAt - a.createdAt).map((l) => {
        const u = findUser(l.username);
        const r = u ? computeMonth(u, monthOf(l.date), now) : null;
        return { ...l, name: u?.name || l.name, paidLeavesUsed: r?.totals.paidLeaves ?? 0 };
      }));
    }
    const lm = p.match(/^\/api\/admin\/leaves\/([a-f0-9]+)$/);
    if (lm && m === 'POST') {
      const l = db.leaves.find((x) => x.id === lm[1]);
      if (!l) throw new HttpError(404, 'Not found');
      if (!['approved', 'rejected'].includes(body.status)) bad('Status must be approved or rejected');
      l.status = body.status;
      l.adminNote = String(body.note || '').slice(0, 300);
      l.decidedAt = now;
      pushLater([l.username], { title: `Leave ${l.status}`, body: `Your leave for ${l.date} was ${l.status}.${l.adminNote ? ' Note: ' + l.adminNote : ''}`, tag: `leave-${l.id}`, url: '/' });
      await saveDb();
      return send(res, 200, l);
    }
    /* ----- projects ----- */
    if (p === '/api/admin/projects' && m === 'GET') {
      return send(res, 200, db.projects.map((pr) => {
        const members = projectMembers(pr.id).map((u) => {
          const a = u.projects.find((x) => x.projectId === pr.id);
          const w = workForMonth(u, month).find((x) => x.projectId === pr.id);
          return { username: u.username, name: u.name, dailyTarget: a.dailyTarget, monthlyTarget: a.monthlyTarget, days: a.days || null, schedule: scheduleOf(u).map((d) => d.on), monthDone: w.done, monthTarget: w.target };
        });
        const { incomePerUnit, incomePerHour, monthlyIncome, billing, ...prPublic } = pr; void incomePerUnit; void incomePerHour; void monthlyIncome; void billing; // income is owner-only
        return {
          ...prPublic, autoDailyTarget: autoDailyTarget(pr.id), autoMonthlyShare: autoMonthlyShare(pr.id), members,
          adminMonthDone: adminMonthDone(pr.id, month),
          monthDone: members.reduce((x, m2) => x + m2.monthDone, 0) + (pr.includeAdmin ? adminMonthDone(pr.id, month) : 0),
          monthTarget: teamMonthlyFor(pr, month) ?? round1(members.reduce((x, m2) => x + m2.monthTarget, 0)), perPerson: perPersonOn(pr, month) ? pr.perPerson.target : null,
        };
      }));
    }
    if (p === '/api/admin/projects' && m === 'POST') {
      const pr = { id: crypto.randomBytes(5).toString('hex'), ...validProject(body), active: body.active === undefined ? true : !!body.active };
      if (db.projects.some((x) => x.name.toLowerCase() === pr.name.toLowerCase())) bad('A project with this name already exists');
      db.projects.push(pr);
      if (body.members !== undefined) setProjectMembers(pr.id, body.members);
      await saveDb();
      return send(res, 200, pr);
    }
    const pm = p.match(/^\/api\/admin\/projects\/([a-z0-9-]+)$/);
    if (pm) {
      const pr = projectById(pm[1]);
      if (!pr) throw new HttpError(404, 'Project not found');
      if (m === 'PUT') {
        Object.assign(pr, validProject({ ...pr, ...body }));
        if (body.active !== undefined) pr.active = !!body.active;
        if (body.members !== undefined) setProjectMembers(pr.id, body.members);
        await saveDb();
        return send(res, 200, pr);
      }
      if (m === 'DELETE') {
        db.projects.splice(db.projects.indexOf(pr), 1);
        for (const u of db.users) if (u.projects) u.projects = u.projects.filter((a) => a.projectId !== pr.id);
        for (const k of Object.keys(db.work)) if (k.split('|')[1] === pr.id) delete db.work[k];
        for (const k of Object.keys(db.shared)) if (k.split('|')[0] === pr.id) delete db.shared[k];
        db.reports = db.reports.filter((r) => r.projectId !== pr.id);
        for (const k of Object.keys(db.hours)) if (k.split('|')[1] === pr.id) delete db.hours[k];
        await saveDb();
        return send(res, 200, { ok: true });
      }
    }
    /* ----- daily markups entry ----- */
    if (p === '/api/admin/production' && m === 'GET') {
      autoFillHours(now);
      const date = url.searchParams.get('date') || todayStr(now);
      if (!isDate(date)) bad('Bad date');
      const mo = monthOf(date);
      const projects = db.projects.filter((pr) => pr.active).map((pr) => {
        const members = projectMembers(pr.id).map((u) => {
          const a = u.projects.find((x) => x.projectId === pr.id);
          const mw = workForMonth(u, mo).find((w) => w.projectId === pr.id);
          return {
            username: u.username, name: u.name, target: dailyTargetFor(u, a, date), base: baseTargetOn(u, a, date), pace: teamPlan(pr.id, date <= todayStr(now) ? date : todayStr(now)).factor?.[u.username] ?? 1, custom: a.dailyTarget != null,
            leaveDays: monthWorkDays(u, mo, a).work - monthWorkDays(u, mo, a).available,
            done: doneFor(u.username, pr.id, date), own: db.work[workKey(u.username, pr.id, date)] ?? null, hours: db.hours[workKey(u.username, pr.id, date)] ?? null, monthHours: mw.hours, weekHours: pr.billing === 'hour' ? weekHoursFor(u.username, pr, date) : null, sharedPart: sharedShare(u.username, pr.id, date), sharedFull: sharedFull(u.username, pr.id, date).full, partnerPart: sharedFull(u.username, pr.id, date).partners, offDay: isOffDay(u, date), notOnProject: !isOffDay(u, date) && !worksOnProject(u, a, date), onLeave: onApprovedLeave(u, date),
            monthDone: mw.done, monthTarget: mw.target, hourPlan: hourPlan(u, a, date),
          };
        });
        return {
          id: pr.id, name: pr.name, unit: pr.unit, teamDailyTarget: pr.teamDailyTarget, members, includeAdmin: pr.includeAdmin,
          adminTarget: adminSilentTarget(pr, mo), unlockAt: bonusUnlockAt(pr, mo, now), teamGoal: perPersonOn(pr, mo) ? pr.perPerson.goal || null : null, adminDone: adminDone(pr.id, date), adminOwn: db.work[workKey(ADMIN_KEY, pr.id, date)] ?? null, adminShared: sharedShare(ADMIN_KEY, pr.id, date), adminMonthDone: adminMonthDone(pr.id, mo),
          staffDone: members.reduce((x, m2) => x + (m2.done || 0), 0),
          shared: sharedFor(pr.id, date).map((e) => ({ ...e, people: e.people.map((x) => ({ ...x, name: findUser(x.username)?.name || x.username })) })),
          sharedTotal: sharedFor(pr.id, date).reduce((x, e) => x + e.count, 0),
          teamTarget: round1(members.reduce((x, m2) => x + m2.target, 0)),
          teamDone: Math.round((members.reduce((x, m2) => x + (m2.done || 0), 0) + (pr.includeAdmin ? adminDone(pr.id, date) || 0 : 0)) * 100) / 100,
          teamMonthDone: members.reduce((x, m2) => x + m2.monthDone, 0) + (pr.includeAdmin ? adminMonthDone(pr.id, mo) : 0),
          teamMonthTarget: round1(members.reduce((x, m2) => x + m2.monthTarget, 0)), teamStretch: stretchFor(pr, mo), perHour: pr.billing === 'hour', week: pr.billing === 'hour' ? { ...weekRange(pr, date), startDay: weekStartOf(pr) } : null, autoRule: (() => { const r0 = autoRuleFor(pr.id); return r0 ? { hoursPerDay: r0.hoursPerDay, monthlyHours: r0.monthlyHours || null, days: r0.days, split: Object.entries(r0.split).map(([un, f]) => ({ name: findUser(un)?.name || un, hours: Math.round(r0.hoursPerDay * f * 60) / 60 })) } : null; })(),
        };
      });
      return send(res, 200, { date, today: todayStr(now), editableFrom: editableFrom(me, now), projects });
    }
    if (p === '/api/admin/production' && m === 'PUT') {
      if (!isDate(body.date)) bad('Bad date');
      assertEditable(me, body.date, now);
      if (body.reset && projectById(body.reset)) {
        for (const k of Object.keys(db.hours)) { const [, pid, d] = k.split('|'); if (pid === body.reset && d === body.date) delete db.hours[k]; }
        // clear one project's day: everyone's counts, admin's count and shared entries
        for (const k of Object.keys(db.work)) { const [, pid, d] = k.split('|'); if (pid === body.reset && d === body.date) delete db.work[k]; }
        delete db.shared[sharedKey(body.reset, body.date)];
        db.workUpdated[sharedKey(body.reset, body.date)] = now;
        await saveDb();
        return send(res, 200, { ok: true });
      }
      if (!Array.isArray(body.entries)) bad('No entries');
      // shared work per project: { projectId: [{ count, people: [{ username, share? }] }] } replaces that day's list
      const sharedIn = body.shared && typeof body.shared === 'object' ? body.shared : {};
      const sharedOut = {};
      for (const [pid, list] of Object.entries(sharedIn)) {
        if (!projectById(pid)) bad('Unknown project');
        sharedOut[pid] = validShared(list, pid);
      }
      const touched = new Set();
      for (const pid of new Set([...body.entries.map((e) => e.projectId), ...Object.keys(sharedOut)]))
        for (const m2 of projectMembers(pid)) touched.add(`${m2.username}|${pid}`);
      const before = {};
      for (const k of touched) { const [un, pid] = k.split('|'); before[k] = doneFor(un, pid, body.date); }
      for (const e of body.entries) {
        const u = e.username === ADMIN_KEY ? { username: ADMIN_KEY, name: 'Admin' } : findUser(e.username);
        if (!u || (u.username !== ADMIN_KEY && u.role !== 'user') || !projectById(e.projectId)) bad('Unknown user or project');
        const k = workKey(u.username, e.projectId, body.date);
        if (e.hours !== undefined) {
          if (e.hours === null || e.hours === '') delete db.hours[k];
          else db.hours[k] = parseHours(e.hours, `Hours for ${u.name}`);
          if (db.hoursAuto && db.hours[k] !== db.hoursAuto[k]) delete db.hoursAuto[k];
        }
        if (e.done === null || e.done === '' || e.done === undefined) { delete db.work[k]; continue; }
        const v = Number(e.done);
        if (!Number.isFinite(v) || v < 0 || v > 100000) bad(`Bad number for ${u.name}`);
        db.work[k] = Math.round(v * 10) / 10;
      }
      for (const [pid, list] of Object.entries(sharedOut)) {
        if (list.length) db.shared[sharedKey(pid, body.date)] = list; else delete db.shared[sharedKey(pid, body.date)];
      }
      for (const pid of new Set([...body.entries.map((e) => e.projectId), ...Object.keys(sharedOut)])) db.workUpdated[sharedKey(pid, body.date)] = now;
      // keep only recent update times
      for (const k of Object.keys(db.workUpdated)) if (k.split('|')[1] < addDays(todayStr(now), -40)) delete db.workUpdated[k];
      // tell staff whose credited count changed (not on their leave/off days)
      for (const k of touched) {
        const [un, pid] = k.split('|');
        const after = doneFor(un, pid, body.date);
        const u = findUser(un);
        if (after === before[k] || after === null || quietDay(u, body.date)) continue;
        const w = workForDay(u, body.date, true).find((x) => x.projectId === pid);
        const shared = w.sharedWith.length ? ` (${w.typed} typed, shared with ${w.sharedWith.flatMap((x) => x.with).join(', ')})` : '';
        pushLater([un], { title: `${w.name} count updated`, body: `${after} / ${w.target} ${w.unit}${shared}. Team today ${w.teamDone} / ${w.teamTarget}.`, tag: `count-${pid}`, url: '/' });
      }
      // new badges (streaks, centuries, team goal …) -> a little "well done" on their phone
      try { notifyNewBadges(db.users.filter((u) => u.role === 'user' && u.active !== false).map((u) => u.username), now); } catch (e) { console.error('badges:', e.message); }
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/attendance' && m === 'DELETE') {
      // Reset a day: removes punch in/out, override and note so the staff member can punch again.
      const u = findUser(body.username);
      if (!u || u.role !== 'user') bad('Unknown user');
      if (!isDate(body.date)) bad('Bad date');
      assertEditable(me, body.date, now);
      delete db.attendance[recKey(u.username, body.date)];
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/attendance' && m === 'PUT') {
      const u = findUser(body.username);
      if (!u || u.role !== 'user') bad('Unknown user');
      if (!isDate(body.date)) bad('Bad date');
      assertEditable(me, body.date, now);
      const tz = db.settings.timezone;
      const k = recKey(u.username, body.date);
      const rec = { ...(db.attendance[k] || {}) };
      if (body.in !== undefined) {
        if (body.in === '' || body.in === null) { rec.in = null; rec.out = null; } else {
          if (!isTime(body.in)) bad('Bad punch-in time');
          // For night shifts, early-morning times belong to the next calendar day.
          const ds = daySched(u, body.date);
          const nextDay = ds.on && overnight(ds) && toMin(body.in) <= toMin(ds.end) + 360 && toMin(body.in) < toMin(ds.start) - 120;
          rec.in = zonedToUtc(nextDay ? addDays(body.date, 1) : body.date, body.in, tz);
        }
      }
      if (body.out !== undefined) {
        if (body.out === '' || body.out === null) rec.out = null; else {
          if (!isTime(body.out)) bad('Bad punch-out time');
          if (!rec.in) bad('Set a punch-in time first');
          let out = zonedToUtc(localParts(rec.in, tz).date, body.out, tz);
          if (out <= rec.in) out = zonedToUtc(addDays(localParts(rec.in, tz).date, 1), body.out, tz);
          rec.out = out;
        }
      }
      if (body.override !== undefined) {
        if (![null, '', 'present', 'halfday', 'absent', 'leave', 'off'].includes(body.override)) bad('Bad override');
        rec.override = body.override || null;
      }
      if (body.note !== undefined) rec.note = String(body.note).slice(0, 300);
      if (!rec.in && !rec.override && !rec.note) delete db.attendance[k]; else db.attendance[k] = rec;
      autoShiftHours(u, body.date); // admin corrected the times -> per-hour project hours follow
      await saveDb();
      return send(res, 200, { ok: true });
    }
    /* ----- late punch-in alerts ----- */
    if (p === '/api/admin/alerts' && m === 'GET') return send(res, 200, { alerts: lateAlerts(now), outAlerts: punchOutAlerts(now), workReminder: workReminder(now), reports: db.reports.filter((r) => r.status === 'pending').map(reportOut), starting: startingSoon(now), serverTime: now });
    if (p === '/api/admin/reports' && m === 'GET') {
      const date = url.searchParams.get('date');
      return send(res, 200, db.reports.filter((r) => (date ? r.date === date : true) && (url.searchParams.get('all') ? true : r.status === 'pending')).sort((a, b) => a.at - b.at).map(reportOut));
    }
    const ar = p.match(/^\/api\/admin\/reports\/([a-f0-9]+)$/);
    if (ar && m === 'POST') {
      const r = db.reports.find((x) => x.id === ar[1]);
      if (!r) throw new HttpError(404, 'Not found');
      if (r.status !== 'pending') bad('This report was already checked');
      const u = findUser(r.username); const pr = projectById(r.projectId);
      if (body.action === 'accept') {
        assertEditable(me, r.date, now);
        // add the verified number (and hours) to the person's count for that day
        const k = workKey(r.username, r.projectId, r.date);
        const addH = body.hours !== undefined && body.hours !== '' ? parseHours(body.hours) : r.hours;
        if (addH) db.hours[k] = Math.round(((db.hours[k] || 0) + addH) * 60) / 60;
        r.addedHours = addH || 0;
        const add = body.count !== undefined && body.count !== '' ? Number(body.count) : r.count;
        if (!Number.isFinite(add) || add < 0 || add > 10000) bad('Bad number');
        db.work[k] = Math.round(((db.work[k] || 0) + add) * 10) / 10;
        db.workUpdated[sharedKey(r.projectId, r.date)] = now;
        r.status = 'accepted'; r.added = add;
      } else if (body.action === 'reject') r.status = 'rejected';
      else bad('Unknown action');
      r.decidedAt = now; r.adminNote = String(body.note || '').slice(0, 200);
      if (u && pr) pushLater([u.username], r.status === 'accepted'
        ? { title: `${pr.name}: ${r.added} verified ✓`, body: `Admin added ${r.added} ${pr.unit} to your count. Today: ${doneFor(u.username, pr.id, r.date)} credited.`, tag: `report-${r.id}`, url: '/' }
        : { title: `${pr.name}: report not accepted`, body: `Your report of ${r.count} ${pr.unit} was not accepted.${r.adminNote ? ' ' + r.adminNote : ''}`, tag: `report-${r.id}`, url: '/' });
      await saveDb();
      return send(res, 200, { ...reportOut(r), typed: db.work[workKey(r.username, r.projectId, r.date)] ?? null });
    }
    if (p === '/api/admin/alerts' && m === 'POST' && body.action === 'work-snooze') {
      db.alerts['work|reminder'] = { snoozeUntil: now + (Number(body.minutes) || 15) * 60000 };
      await saveDb();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/alerts' && m === 'POST') {
      const u = findUser(body.username);
      if (!u || u.role !== 'user') bad('Unknown user');
      if (!isDate(body.date)) bad('Bad date');
      const k = recKey(u.username, body.date);
      if (body.action === 'pre-snooze') db.alerts[k + '|pre'] = { snoozeUntil: now + 5 * 60000 };
      else if (body.action === 'pre-reminded') db.alerts[k + '|pre'] = { done: 'reminded', at: now };
      else if (body.action === 'out-snooze') db.alerts[k + '|out'] = { snoozeUntil: now + 5 * 60000 };
      else if (body.action === 'out-reminded') db.alerts[k + '|out'] = { done: 'reminded', at: now };
      else if (body.action === 'out-set') {
        // close the forgotten shift at its scheduled end time
        const rec = db.attendance[k];
        if (!rec?.in || rec.out) bad('This shift is not open');
        rec.out = Math.max(rec.in + 60000, shiftBounds(u, body.date).end);
        rec.note = rec.note || 'Punch-out set to shift end by admin (forgot to punch out)';
        db.alerts[k + '|out'] = { done: 'set', at: now };
      }
      else if (body.action === 'snooze') db.alerts[k] = { snoozeUntil: now + 5 * 60000 };
      else if (body.action === 'reminded') db.alerts[k] = { done: 'reminded', at: now };
      else if (body.action === 'leave') {
        db.alerts[k] = { done: 'leave', at: now };
        const existing = db.leaves.find((l) => l.username === u.username && l.date === body.date && l.status !== 'rejected');
        if (existing) { existing.status = 'approved'; existing.decidedAt = now; existing.adminNote = existing.adminNote || 'Marked on leave by admin'; }
        else db.leaves.push({ id: crypto.randomBytes(8).toString('hex'), username: u.username, name: u.name, date: body.date, reason: String(body.reason || 'Marked on leave by admin').slice(0, 500), status: 'approved', createdAt: now, decidedAt: now, adminNote: 'Added by admin from late alert' });
      } else bad('Unknown action');
      // keep the alert list small: forget entries older than 3 days
      for (const key of Object.keys(db.alerts)) if (key.split('|')[1] < addDays(todayStr(now), -3)) delete db.alerts[key];
      await saveDb();
      return send(res, 200, { ok: true, alerts: lateAlerts(now), outAlerts: punchOutAlerts(now) });
    }
    if (p === '/api/admin/push/info' && m === 'POST') {
      pushSetup();
      await saveDb();
      const proto = req.headers['x-forwarded-proto'] || 'http';
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const devices = {};
      for (const x of db.pushSubs) devices[x.username] = (devices[x.username] || 0) + 1;
      return send(res, 200, {
        cronUrl: `${proto}://${host}/api/cron?key=${db.cronKey}`, lastCronRun: db.lastCronRun || null, dbTimer: db.dbTimer ? { ok: db.dbTimer.ok, at: db.dbTimer.at, error: db.dbTimer.error || null } : null,
        people: db.users.filter((u) => me.role === 'owner' || u.role !== 'owner').map((u) => ({ username: u.username, name: u.name, role: u.role, devices: devices[u.username] || 0 })),
      });
    }
    if (p === '/api/admin/push/test' && m === 'POST') {
      const to = body.username ? [body.username] : [me.username];
      const n = await pushTo(to, { title: 'Test notification', body: 'Notifications are working on this phone.', tag: 'test', url: '/' });
      await saveDb();
      return send(res, 200, { sent: n });
    }
    if (p === '/api/admin/settings' && m === 'GET') return send(res, 200, db.settings);
    if (p === '/api/admin/settings' && m === 'PUT') {
      const s = db.settings;
      if (body.companyName !== undefined) s.companyName = String(body.companyName).trim() || s.companyName;
      s.timezone = 'Asia/Karachi'; // the app always runs on Pakistan time
      if (body.startDate !== undefined) { if (!isDate(body.startDate)) bad('Bad start date'); s.startDate = body.startDate; }
      if (body.hourlyReminder !== undefined) s.hourlyReminder = !!body.hourlyReminder;
      if (body.office !== undefined) {
        const o = body.office || {}; const lat = Number(o.lat), lng = Number(o.lng), m = Number(o.radiusM);
        if (o.off) s.office = { ...(s.office || {}), off: true };
        else { if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) bad('Bad office location'); if (!(m >= 10 && m <= 15000)) bad('Distance must be 10 – 15,000 meters'); s.office = { lat, lng, radiusM: Math.round(m) }; }
      }
      for (const k of ['graceMinutes', 'paidLeavesPerMonth', 'lateLimit', 'alertAfterMinutes', 'workReminderMinutes', 'adminPreShiftMinutes']) {
        if (body[k] !== undefined) { const v = Number(body[k]); if (!Number.isInteger(v) || v < 0 || v > 600) bad(`Bad ${k}`); s[k] = v; }
      }
      if (body.weeklyOff !== undefined) {
        if (!Array.isArray(body.weeklyOff) || body.weeklyOff.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) bad('Bad weekly off days');
        s.weeklyOff = [...new Set(body.weeklyOff)].sort();
      }
      if (body.holidays !== undefined) {
        if (!Array.isArray(body.holidays) || body.holidays.some((h) => !isDate(h.date))) bad('Bad holidays');
        s.holidays = body.holidays.map((h) => ({ date: h.date, name: String(h.name || 'Holiday').slice(0, 60) })).sort((a, b) => a.date.localeCompare(b.date));
      }
      await saveDb();
      return send(res, 200, s);
    }
    if (p === '/api/admin/export' && m === 'GET') {
      const prj = db.projects;
      const rows = [['Name', 'Username', 'Month', 'Salary', 'Per day (salary/30)', 'Present', 'Lates', 'Late half days', 'Half days total', 'Paid leaves', 'Unpaid leaves', 'Absents (incl. unpaid leave)', 'Deduction days', 'Deduction', 'Net salary', ...prj.flatMap((x) => [`${x.name} done`, `${x.name} target`, `${x.name} hours`])]];
      for (const u of db.users.filter((x) => x.role === 'user')) {
        const r = computeMonth(u, month, now); const t = r.totals;
        const $ = (v) => (moneyVisible ? v : 'hidden');
        rows.push([u.name, u.username, month, $(t.salary), $(r.perDay), t.present, t.lates, t.lateHalfDays, t.halfDays, t.paidLeaves, t.unpaidLeaves, t.absents, t.deductionDays, $(t.deduction), $(t.netSalary),
          ...prj.flatMap((x) => { const w = r.work.find((y) => y.projectId === x.id); return w ? [w.done, w.target, w.hours] : ['', '', '']; })]);
      }
      rows.push(['Admin (own markups)', 'admin', month, '', '', '', '', '', '', '', '', '', '', '', '', ...prj.flatMap((x) => [adminMonthDone(x.id, month), x.includeAdmin ? 'counted in team' : 'not counted', ''])]);
      const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
      return send(res, 200, csv, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="attendance-${month}.csv"` });
    }
    throw new HttpError(404, 'Not found');
  }
  throw new HttpError(404, 'Not found');
}

/* ------------------------------------------------------------------ */
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  // Vercel rewrite passes the original path as ?__p=...
  const fwd = url.searchParams.get('__p');
  if (fwd !== null) { url.pathname = '/api/' + fwd; url.searchParams.delete('__p'); }
  const st = url.searchParams.get('__s'); // Vercel fallback for page files
  if (st !== null) { url.pathname = '/' + st.replace(/^\/+/, ''); url.searchParams.delete('__s'); }
  try {
    const isHook = url.pathname === '/api/hook/message';
    if (isHook) {
      // the job tracker on another website may call this one address (only this, only from the allowed site)
      const origin = req.headers.origin;
      if (origin && HOOK_ORIGINS.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Atlas-Key'); res.setHeader('Access-Control-Max-Age', '86400');
      }
      if (req.method === 'OPTIONS') { res.writeHead(origin && HOOK_ORIGINS.includes(origin) ? 204 : 403); return res.end(); }
      if (origin && !HOOK_ORIGINS.includes(origin) && new URL(origin).host !== (req.headers['x-forwarded-host'] || req.headers.host)) throw new HttpError(403, 'This website may not send messages');
    }
    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.headers.origin && !isHook) {
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        if (new URL(req.headers.origin).host !== host) throw new HttpError(403, 'Bad origin');
      }
      const body = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : {};
      // sending a chat message / marking read skips the big lock (see chatPatch) -> the ✓ comes back faster
      const light = !isHook && req.method === 'POST' && url.pathname.startsWith('/api/voice/') && !url.pathname.startsWith('/api/voice/invite') || !isHook && req.method === 'POST' && /^\/api\/chat\/groups\/[a-f0-9]+\/(messages|read|typing|messages\/[a-f0-9]+\/react)$/.test(url.pathname) || url.pathname === '/api/chat/delivered';
      const changes = (req.method !== 'GET' || url.pathname === '/api/cron') && url.pathname !== '/api/owner/move-db';
      if (SERVERLESS) await withDb(!light && (req.method !== 'GET' || url.pathname === '/api/cron'), () => api(req, res, url, body), changes);
      else await api(req, res, url, body);
    } else if (url.pathname === '/hear-engine.js') sendStatic(req, res, '/hear-engine.js', await hearEngine());
    else serveStatic(req, res, url.pathname);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (!res.headersSent) {
      // /api/health shows the real database problem so it can be fixed; other pages show a short message
      if (url.pathname === '/api/health') return send(res, 500, { ok: false, version: 'fast-chat', problem: String(e.message || e).slice(0, 300), code: e.code || null });
      send(res, e.status || 500, { error: e.status ? e.message : (e.message?.includes('DATABASE_URL') ? e.message : 'Server error – please try again in a minute') });
    }
  }
}
function createServer() { return http.createServer(handle); }

process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));

// Export the request handler itself (Vercel's Node preset can use it directly),
// with helpers attached for tests and api/index.js.
module.exports = handle;
Object.assign(handle, { markupsPlan, markupsToday, markupsAlerts, breakWatch, breakLocation, roiPush, projectValues, workPlan, planNotifications, markupsCoverage, adviser, monthStart, monthEnd, monthOf, monthDates, projectTargets, fillMonthlySalaries, salaryPayments, projectRevenue, firstDataMonth, memberValues, distM, autoPunchOut, lateInsights, fillSalaryPlans, weekRange, hourRateOn, hourIncome, autoFillHours, dailyBackup, spaceGuard, loanReminders, dealsDue, dealReminders, migrate, salaryPayments, allExpenses, startingSoon, nextShift, runNotifications, pushTo, loadDb, createServer, handle, computeMonth, zonedToUtc, localParts, shiftDateFor, lateAlerts, punchOutAlerts, workReminder });
Object.defineProperty(handle, 'db', { get: () => cur() });

if (require.main === module) {
  const listen = () => createServer().listen(PORT, () => console.log(`Atlas Geo Mapping portal running on port ${PORT} (storage: ${SERVERLESS ? 'Postgres per request' : DATABASE_URL ? 'Postgres' : DB_FILE})`));
  if (SERVERLESS) listen(); // data is loaded from Postgres on every request
  else loadDb().then(listen).catch((e) => { console.error('Failed to load database:', e.message); process.exit(1); });
}
