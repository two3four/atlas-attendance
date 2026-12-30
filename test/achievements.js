'use strict';
// Streaks, badges and team board: node test/achievements.js
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.SKIP_COMPANY_DATA = '1';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ach-'));
const app = require('../server.js');
(async () => {
  await app.loadDb();
  const db = app.db;
  const srv = app.createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const jar = {};
  const call = async (who, method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    return { status: r.status, d: await r.json() };
  };
  for (const [u, pw] of [['sidd', '00920092'], ['admin', 'admin@0092'], ['usman', 'usman@0092'], ['gull', 'gull@0092']]) assert.equal((await call(u, 'POST', '/api/login', { username: u, password: pw })).status, 200);
  const today = (await call('usman', 'GET', '/api/user/today')).d.date || new Intl.DateTimeFormat('en-CA', { timeZone: db.settings.timezone }).format(new Date());
  const addDays = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  // usman alone on Markups, 10 a day, works every day; gull on no project
  const every = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '09:00', end: '18:00' }));
  await call('admin', 'PUT', '/api/admin/users/usman', { schedule: every, projects: [{ projectId: 'markups', dailyTarget: 10 }] });
  for (const u of ['gull', 'hamza', 'siddtest']) await call('admin', 'PUT', '/api/admin/users/' + u, { projects: [] });
  db.settings.startDate = '2020-01-01';
  // every day from the 1st of last month until yesterday: exactly on target; 3 days ago: 16 (150%+, personal best)
  const [y, mo] = today.split('-').map(Number);
  const firstPrev = mo === 1 ? `${y - 1}-12-01` : `${y}-${String(mo - 1).padStart(2, '0')}-01`;
  let days = 0;
  for (let d = firstPrev; d < today; d = addDays(d, 1)) { db.work[`usman|markups|${d}`] = 10; days++; }
  db.work[`usman|markups|${addDays(today, -3)}`] = 16;
  const t0 = Date.now();
  const r = await call('usman', 'GET', '/api/achievements');
  const ms = Date.now() - t0;
  assert.equal(r.status, 200);
  const me = r.d.me;
  assert.equal(me.badges.length, 0, 'everyone starts with zero badges');
  assert.equal(me.waiting, undefined, 'staff never see waiting badges');
  const earnedOf = async (un) => { const so0 = (await call('sidd', 'GET', '/api/owner/shoutouts')).d; return [...so0.pending, ...so0.done].filter((x) => x.username === un).map((x) => x.badge.id); };
  const ids = await earnedOf('usman');
  assert.equal(me.streak, days, 'every working day on target');
  for (const id of ['first_target', 'fire5', 'fire10', 'fire20', 'over150', 'pb', 'c100', 'c200', 'c300', 'teamgoal', 'star']) assert.ok(ids.includes(id), 'has ' + id);
  assert.ok(!ids.includes('ontime') && !ids.includes('teamplayer'), 'no attendance / shared work -> not earned');
  assert.equal(me.bestDay, 16); assert.equal(me.newest, null);
  assert.ok(!r.d.board.some((x) => x.username === 'gull'), 'people without a project are not on the board'); assert.equal(r.d.catalog.length, 17);
  // a missed day breaks the streak
  db.work[`usman|markups|${addDays(today, -1)}`] = 2;
  const r2 = (await call('gull', 'GET', '/api/achievements')).d;
  assert.equal(r2.board.find((x) => x.username === 'usman').streak, 0, 'yesterday missed');
  assert.ok(r2.board.find((x) => x.username === 'usman').bestStreak >= days - 1, 'best streak kept');
  assert.ok(ms < 3000, `fast enough (${ms} ms)`);
  // projects without a daily target (Raheel, Zubair …): days with work count, they get badges too
  const pr = (await call('sidd', 'POST', '/api/admin/projects', { name: 'Side tasks', unit: 'tasks', teamDailyTarget: 0 })).d;
  assert.ok(pr.id, 'project made');
  assert.equal((await call('admin', 'PUT', '/api/admin/users/gull', { schedule: every, projects: [{ projectId: pr.id }] })).status, 200);
  for (let n = 1; n <= 6; n++) db.work[`gull|${pr.id}|${addDays(today, -n)}`] = 3;
  const g = (await call('gull', 'GET', '/api/achievements')).d.me;
  assert.ok(g.streak >= 6, 'streak from days with work: ' + g.streak);
  const gids = await earnedOf('gull');
  for (const id of ['contributor', 'first_target', 'fire5']) assert.ok(gids.includes(id), 'gull has ' + id);
  db.work[`gull|${pr.id}|${addDays(today, -1)}`] = 0; // a working day with nothing done breaks it
  assert.equal((await call('gull', 'GET', '/api/achievements')).d.me.streak, 0);
  // notification log: only the owner sees who got what; he can post one to the AGM Group
  await call('admin', 'POST', '/api/admin/push/test', { username: 'gull' }).catch(() => {});
  const lv = await call('usman', 'POST', '/api/user/leaves', { date: addDays(today, 5), reason: 'Family' }); // notifies the admin
  assert.equal(lv.status, 200);
  await new Promise((r2) => setTimeout(r2, 150)); // the log is written just after sending
  assert.equal((await call('admin', 'GET', '/api/owner/notifications')).status, 403, 'admin cannot read the log');
  assert.equal((await call('gull', 'GET', '/api/owner/notifications')).status, 403);
  const nl = (await call('sidd', 'GET', '/api/owner/notifications')).d;
  const n = nl.list.find((x) => x.username === 'admin');
  assert.ok(n, 'admin got the leave notification'); assert.equal(n.devices, 0, 'no phone set up'); assert.equal(n.postedAt, null);
  const sh = await call('sidd', 'POST', `/api/owner/notifications/${n.id}/share`, { text: '📣 Well done team!' });
  assert.equal(sh.status, 200); assert.equal(sh.d.group, 'AGM Group');
  const gl = (await call('gull', 'GET', '/api/chat/groups')).d.groups.find((x) => x.id === sh.d.groupId);
  assert.ok(gl, 'everyone is in the AGM Group'); assert.equal(gl.lastText, '📣 Well done team!');
  assert.ok((await call('sidd', 'GET', '/api/owner/notifications')).d.list.find((x) => x.id === n.id).postedAt, 'marked as posted');
  const sh2 = await call('sidd', 'POST', `/api/owner/notifications/${n.id}/share`, {});
  assert.equal(sh2.d.groupId, sh.d.groupId, 'the same AGM Group is reused');
  // badges under the owner's approval
  await call('sidd', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'gull', projectId: pr.id, done: 0 }] }); // saves "one badge each"
  let so = (await call('sidd', 'GET', '/api/owner/shoutouts')).d;
  assert.ok(so.pending.some((x) => x.username === 'usman' && x.badge.id === 'fire20'), 'the rest of usman\'s badges wait for approval');
  assert.equal((await call('admin', 'GET', '/api/owner/shoutouts')).status, 403, 'owner only');
  for (let n = 1; n <= 12; n++) db.work[`gull|${pr.id}|${addDays(today, -n)}`] = 3; // 12 days in a row -> Blazing (10)
  await call('sidd', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'gull', projectId: pr.id, done: 4 }] });
  so = (await call('sidd', 'GET', '/api/owner/shoutouts')).d;
  const blaze = so.pending.find((x) => x.username === 'gull' && x.badge.id === 'fire10');
  assert.ok(blaze, 'Blazing waits for approval'); assert.match(blaze.text, /Congratulations Gull/);
  assert.ok(!(await call('gull', 'GET', '/api/achievements')).d.me.badges.some((b) => b.id === 'fire10'), 'gull does not see it yet');
  // give + post
  const ap = await call('sidd', 'POST', '/api/owner/shoutouts', { username: 'gull', badgeId: 'fire10', action: 'post' });
  assert.equal(ap.status, 200);
  assert.ok((await call('gull', 'GET', '/api/achievements')).d.me.badges.some((b) => b.id === 'fire10'), 'now gull has it');
  const agm = (await call('usman', 'GET', `/api/chat/groups/${ap.d.groupId}/messages`)).d.messages.pop();
  assert.match(agm.text, /Congratulations Gull/); assert.deepEqual(agm.mentions, ['gull']);
  assert.equal((await call('sidd', 'POST', '/api/owner/shoutouts', { username: 'gull', badgeId: 'fire10', action: 'give' })).status, 400, 'already given');
  // give quietly, and skip
  assert.equal((await call('sidd', 'POST', '/api/owner/shoutouts', { username: 'usman', badgeId: 'fire20', action: 'give' })).status, 200);
  assert.equal((await call('usman', 'GET', '/api/achievements')).d.me.badges.length, 1, 'only the one Sidd gave');
  assert.equal((await call('sidd', 'POST', '/api/owner/shoutouts', { username: 'usman', badgeId: 'pb', action: 'skip' })).status, 200);
  so = (await call('sidd', 'GET', '/api/owner/shoutouts')).d;
  assert.ok(!so.pending.some((x) => x.username === 'usman' && ['fire20', 'pb'].includes(x.badge.id)), 'given / skipped leave the list');
  assert.equal((await call('sidd', 'POST', '/api/owner/shoutouts', { username: 'usman', badgeId: 'teamplayer', action: 'post' })).status, 400, 'only earned badges');
  // the admin login is Raheel: the admin's own work counts for Raheel's performance (not in team totals twice)
  const admU = db.users.find((u) => u.role === 'admin'); const oldName = admU.name; admU.name = 'Raheel';
  assert.ok(db.users.find((u) => u.username === 'raheel'), 'raheel staff profile exists');
  const before = (await call('sidd', 'GET', '/api/achievements')).d.board.find((x) => x.username === 'raheel');
  db.users.find((u) => u.username === 'raheel').projects = [{ projectId: pr.id }];
  db.work[`admin|markups|${addDays(today, -1)}`] = 25;
  const rh = (await call('sidd', 'GET', '/api/achievements')).d.board.find((x) => x.username === 'raheel');
  assert.ok(rh.includesAdminWork); assert.ok(rh.monthDone >= ((before && before.monthDone) || 0), 'still counted');
  const so2 = (await call('sidd', 'GET', '/api/owner/shoutouts')).d.pending.filter((x) => x.username === 'raheel').map((x) => x.badge.id);
  assert.ok(so2.includes('contributor'), 'raheel earns badges from his admin work');
  admU.name = oldName; delete db.work[`admin|markups|${addDays(today, -1)}`];
  // per-hour project: hours from a finished shift are filled in on punch-out (e.g. Hamza's Sat/Sun dispatch)
  const disp = (await call('sidd', 'POST', '/api/admin/projects', { name: 'Truck Dispatch', unit: 'hours', teamDailyTarget: 0 })).d;
  await call('sidd', 'PUT', '/api/admin/projects/' + disp.id, { billing: 'hour' });
  db.projects.find((x) => x.id === disp.id).billing = 'hour';
  const wd = new Date(today + 'T12:00:00Z').getUTCDay();
  const pDays = [0, 1, 2, 3, 4, 5, 6].map((d) => d === wd);
  await call('sidd', 'PUT', '/api/admin/users/hamza', { schedule: [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '00:00', end: '23:59' })), projects: [{ projectId: 'markups', days: pDays.map((x) => !x) }, { projectId: disp.id, days: pDays }] });
  await call('hamza', 'POST', '/api/login', { username: 'hamza', password: 'hamza@0092' });
  const hk = `hamza|${disp.id}|${today}`;
  db.attendance[`hamza|${today}`] = { in: Date.now() - 6.5 * 3600000 };
  const OFF = { lat: 32.5675654, lng: 72.1512163, accuracy: 10 }; const po = await call('hamza', 'POST', '/api/user/punch-out', OFF);
  assert.equal(po.status, 200); assert.equal(po.d.autoHours.hours, 6.5, '6h30 shift -> 6.5 H'); assert.equal(db.hours[hk], 6.5);
  // the admin's typed hours are not overwritten
  await call('sidd', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'hamza', projectId: disp.id, done: null, hours: 7 }] });
  db.attendance[`hamza|${today}`] = { in: Date.now() - 3 * 3600000 };
  await call('hamza', 'POST', '/api/user/punch-out', OFF);
  assert.equal(db.hours[hk], 7, 'typed hours kept');
  const hz = (await call('sidd', 'GET', '/api/achievements')).d.board.find((x) => x.username === 'hamza');
  assert.ok(hz.monthHours >= 7, 'hours show on the board');
  // hours typed as 11:20 (11 h 20 min) or decimals; kept to the minute; profit uses the exact time
  const put = (h) => call('sidd', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'hamza', projectId: disp.id, done: null, hours: h }] });
  assert.equal((await put('11:20')).status, 200); assert.equal(Math.round(db.hours[hk] * 60), 680, '11:20 = 680 minutes');
  await put('5:39'); assert.equal(Math.round(db.hours[hk] * 60), 339);
  await put('7.5'); assert.equal(db.hours[hk], 7.5);
  await put('8h 15m'); assert.equal(Math.round(db.hours[hk] * 60), 495);
  assert.equal((await put('5:75')).status, 400, 'minutes over 59');
  assert.equal((await put('abc')).status, 400);
  assert.equal((await put('25:00')).status, 400, 'more than a day');
  await put('11:20');
  await call('sidd', 'PUT', '/api/owner/project-income', { projectId: disp.id, billing: 'hour', incomePerHour: 600 });
  const mo2 = today.slice(0, 7);
  const ip = (await call('sidd', 'GET', '/api/owner/costs?month=' + mo2)).d.projects.find((x) => x.id === disp.id);
  assert.equal(ip.revenue, Math.round((680 / 60) * 600 * 100) / 100, '11:20 x Rs 600 = Rs 6,800');
  // counts typed in the old box of a per-hour project were hours: moved to H once, never counted as markups
  const st2 = JSON.parse(JSON.stringify(db)); delete st2.hourCountsMoved;
  st2.projects.find((x) => x.id === disp.id).billing = 'hour';
  st2.work = { [`zubair|${disp.id}|2026-12-01`]: 9, [`zubair|${disp.id}|2026-12-02`]: 8, 'zubair|markups|2026-12-02': 4 };
  st2.hours = { [`zubair|${disp.id}|2026-12-02`]: 8 };
  const mg2 = app.migrate(st2);
  assert.equal(mg2.hours[`zubair|${disp.id}|2026-12-01`], 9, 'count -> hours'); assert.equal(mg2.hours[`zubair|${disp.id}|2026-12-02`], 8, 'typed hours kept (no double)');
  assert.equal(mg2.work[`zubair|${disp.id}|2026-12-01`], undefined); assert.equal(mg2.work['zubair|markups|2026-12-02'], 4, 'markups untouched');
  // ranking: 1 markup = 1 hour
  const bd = (await call('sidd', 'GET', '/api/achievements')).d.board;
  for (let i = 1; i < bd.length; i++) assert.ok(bd[i - 1].monthScore >= bd[i].monthScore, 'sorted by markups + hours');
  const hzb = bd.find((x) => x.username === 'hamza'); assert.ok(hzb.monthScore >= hzb.monthDone + 11, 'hours count in the score');
  // secret value board (owner only): work x project rate - salary
  assert.equal((await call('admin', 'GET', '/api/owner/member-value')).status, 403);
  assert.equal((await call('usman', 'GET', '/api/owner/member-value')).status, 403);
  await call('sidd', 'PUT', '/api/owner/project-income', { projectId: 'markups', billing: 'unit', incomePerUnit: 50 });
  const vb = (await call('sidd', 'GET', '/api/owner/member-value?month=' + today.slice(0, 7))).d;
  const hzv = vb.rows.find((x) => x.username === 'hamza');
  const dsp = hzv.projects.find((x) => x.id === disp.id);
  assert.equal(dsp.value, Math.round((680 / 60) * 600 * 100) / 100, 'hours x Rs 600');
  assert.equal(hzv.profit, Math.round((hzv.value - hzv.salary) * 100) / 100);
  for (let i = 1; i < vb.rows.length; i++) assert.ok(vb.rows[i - 1].profit >= vb.rows[i].profit, 'sorted by profit');
  // project value board: owner only; each person's salary share adds up to their salary
  assert.equal((await call('admin', 'GET', '/api/owner/project-value')).status, 403);
  const pvb = (await call('sidd', 'GET', '/api/owner/project-value?month=' + today.slice(0, 7))).d;
  const mvb = (await call('sidd', 'GET', '/api/owner/member-value?month=' + today.slice(0, 7))).d;
  const hzShare = pvb.projects.flatMap((x) => x.people).filter((x) => x.username === 'hamza').reduce((a, x) => a + x.salary, 0);
  assert.ok(Math.abs(hzShare - mvb.rows.find((x) => x.username === 'hamza').salary) < 0.05, 'salary split across projects adds up');
  // owner side deals: deal (got X, paid people) and investment (put in, got back) with days
  assert.equal((await call('admin', 'GET', '/api/owner/deals')).status, 403, 'owner only');
  const dl = (await call('sidd', 'POST', '/api/owner/deals', { type: 'deal', title: 'Website job', start: '2026-11-01', end: '2026-11-10', received: '100,000', payments: [{ to: 'Ali', amount: 40000 }, { to: 'Bilal', amount: 20000, paid: false }] })).d;
  assert.equal(dl.profit, 40000); assert.equal(dl.daysUsed, 10); assert.equal(dl.perDay, 4000); assert.equal(dl.unpaid, 20000); assert.equal(dl.margin, 40);
  const inv = (await call('sidd', 'POST', '/api/owner/deals', { type: 'investment', title: 'Stock', invested: 200000, returned: 230000, days: 90 })).d;
  assert.equal(inv.profit, 30000); assert.equal(inv.roi, 15); assert.equal(inv.yearly, 60.8);
  const all = (await call('sidd', 'GET', '/api/owner/deals')).d;
  assert.equal(all.totals.profit, 70000); assert.equal(all.totals.count, 2);
  await call('sidd', 'PUT', '/api/owner/deals/' + inv.id, { type: 'investment', title: 'Stock', invested: 200000, returned: 230000, days: 90, status: 'open' });
  const t2 = (await call('sidd', 'GET', '/api/owner/deals')).d.totals;
  assert.equal(t2.profit, 40000, 'ongoing not counted as made');
  // end-date reminders: 15 days, 5 days, on the day (once each), only for ongoing deals
  const tz = db.settings.timezone; const at9 = (d) => Date.parse(d + 'T10:00:00Z'); // 3 pm Karachi
  await call('sidd', 'PUT', '/api/owner/deals/' + inv.id, { type: 'investment', title: 'Stock', invested: 200000, returned: 230000, start: '2026-11-01', end: '2027-02-28', status: 'open' });
  const steps = (d) => app.dealsDue(at9(d)).filter((x) => x.d.id === inv.id).map((x) => x.step);
  assert.deepEqual(steps('2027-02-13'), [15]); assert.deepEqual(steps('2027-02-23'), [5]); assert.deepEqual(steps('2027-02-28'), [0]); assert.deepEqual(steps('2027-02-20'), []);
  db.pushLog = db.pushLog || {};
  await app.dealReminders(at9('2027-02-23')); await app.dealReminders(at9('2027-02-23') + 3600000);
  assert.equal(Object.keys(db.pushLog).filter((k) => k.startsWith('deal|' + inv.id)).length, 1, 'sent once');
  void tz; assert.equal(t2.expectedProfit, 30000); assert.equal(t2.tiedUp, 200000);
  assert.equal((await call('sidd', 'PUT', '/api/owner/deals/' + inv.id, { type: 'investment', title: 'Stock', invested: 200000, returned: 190000, days: 90 })).d.profit, -10000, 'losses too');
  assert.equal((await call('sidd', 'POST', '/api/owner/deals', { type: 'deal', title: 'x', start: '2026-11-10', end: '2026-11-01' })).status, 400);
  assert.equal((await call('sidd', 'DELETE', '/api/owner/deals/' + dl.id)).status, 200);
  // loans given: approx amounts, part payments, daily reminder once, skipped after "asked today"
  assert.equal((await call('admin', 'GET', '/api/owner/loans')).status, 403);
  const ln = (await call('sidd', 'POST', '/api/owner/loans', { name: 'Kashif', phone: '0300 1112223', given: [{ amount: '50,000', approx: true, when: '2025-03' }, { amount: 20000, when: '2025-08' }], back: [{ amount: 10000 }] })).d;
  assert.equal(ln.total, 70000); assert.equal(ln.owed, 60000); assert.equal(ln.hasApprox, true); assert.equal(ln.since, '2025-03'); assert.equal(ln.wa, '923001112223');
  assert.equal((await call('sidd', 'POST', '/api/owner/loans', { name: 'X', given: [] })).status, 400);
  db.loanReminderHour = 11; db.pushLog = db.pushLog || {};
  const at = (h) => Date.parse(today + 'T00:00:00Z') + (h - 5) * 3600000; // h o'clock Karachi
  await app.loanReminders(at(9)); assert.ok(!db.pushLog['loans|' + today], 'not before the chosen hour');
  await app.loanReminders(at(12)); await app.loanReminders(at(13));
  assert.ok(db.pushLog['loans|' + today], 'reminded'); assert.equal(Object.keys(db.pushLog).filter((k) => k.startsWith('loans|')).length, 1, 'once a day');
  await call('sidd', 'POST', `/api/owner/loans/${ln.id}/asked`, { note: 'next week' });
  assert.equal((await call('sidd', 'GET', '/api/owner/loans')).d.loans[0].lastAskNote, 'next week');
  await call('sidd', 'DELETE', '/api/owner/loans/' + ln.id);
  // profit goal: owner sets it; month pace + push per project
  assert.equal((await call('admin', 'PUT', '/api/owner/profit-goal', { monthly: 1, yearly: 1 })).status, 403);
  await call('sidd', 'PUT', '/api/owner/profit-goal', { monthly: '10,00,000', yearly: 10000000 });
  const pg = (await call('sidd', 'GET', '/api/owner/project-value?month=' + today.slice(0, 7))).d.goal;
  assert.equal(pg.monthly, 1000000); assert.equal(pg.yearly, 10000000);
  if (pg.shortfall === 0 && pg.daysLeft > 0) assert.ok(Math.abs(pg.projects.reduce((a, x) => a + x.expected, 0) - 1000000) < 5, 'plan adds up to the goal');
  // with Markups marked "can push extra" (and no work limit), every extra unit goes there and nowhere else
  await call('sidd', 'PUT', '/api/owner/profit-goal', { monthly: 1000000, yearly: 10000000, flex: { markups: true } });
  const pg1 = (await call('sidd', 'GET', '/api/owner/project-value?month=' + today.slice(0, 7))).d.goal;
  const mk = pg1.projects.find((x) => x.id === 'markups');
  // realistic most per day caps the push; the rest shows as still missing (not pushed onto client-driven projects)
  await call('sidd', 'PUT', '/api/owner/profit-goal/daily', { projectId: 'markups', max: 2 });
  const pg3 = (await call('sidd', 'GET', '/api/owner/project-value?month=' + today.slice(0, 7))).d.goal;
  const mk3 = pg3.projects.find((x) => x.id === 'markups');
  if (mk3 && mk3.rate && pg3.daysLeft > 0) { assert.ok(mk3.needUnitsPerDay <= 2.05, 'never above the realistic max'); assert.ok(pg3.projects.filter((x) => !x.flex).every((x) => !x.extraPerDay)); }
  await call('sidd', 'PUT', '/api/owner/profit-goal/daily', { projectId: 'markups', max: '' });
  if (mk && mk.rate && pg1.daysLeft > 0) { assert.ok(mk.flex); assert.ok(pg1.projects.filter((x) => !x.flex).every((x) => !x.extraPerDay), 'extra only on can-push projects'); }
  assert.equal(pg.startMonth, today.slice(0, 7), 'goal year starts this month by default');
  assert.equal((await call('usman', 'GET', '/api/owner/project-value')).status, 403, 'nobody but the owner');
  await call('sidd', 'PUT', '/api/owner/profit-goal', { monthly: 1000000, yearly: 10000000, startMonth: '2026-10', caps: { [disp.id]: 1 } });
  const pg2 = (await call('sidd', 'GET', '/api/owner/project-value?month=' + today.slice(0, 7))).d.goal;
  assert.equal(pg2.startMonth, '2026-10'); assert.equal(pg2.yearEnd, '2027-09');
  const dp = pg2.projects.find((x) => x.id === disp.id);
  if (dp && dp.rate) assert.ok(dp.capLeft != null && dp.capLeft >= 0, 'work limit applied');
  // People tab and Projects tab agree: same salaries; same work value on projects valued at the client rate
  { const mo = today.slice(0, 7);
    const pvx = (await call('sidd', 'GET', '/api/owner/project-value?month=' + mo)).d, mvx = (await call('sidd', 'GET', '/api/owner/member-value?month=' + mo)).d;
    assert.ok(Math.abs(pvx.totalSalary - mvx.totalSalary) < 1, 'same staff cost in both tabs');
    const plain = new Set(db.projects.filter((x) => !x.valuePerHour).map((x) => x.id));
    const fromPeople = mvx.rows.flatMap((r) => r.projects).filter((x) => plain.has(x.id)).reduce((a2, x) => a2 + x.value, 0);
    const fromProjects = pvx.projects.filter((x) => plain.has(x.id)).reduce((a2, x) => a2 + x.workValue, 0);
    assert.ok(Math.abs(fromPeople - fromProjects) < 1, 'same work value in both tabs');
    const withCap = mvx.rows.filter((r) => r.capacity); for (const r of withCap) assert.ok(['room', 'full', 'over'].includes(r.capacity.status)); }
  // short time cut at the hourly rate: 30 min late + 60 min early on an 8 h shift = 90/480 of a day's pay
  if (Number(today.slice(8, 10)) >= 3) {
    const u = db.users.find((x) => x.username === 'gull'); const keepU = JSON.parse(JSON.stringify(u)); const keepS = { ...db.settings };
    const d = addDays(today, -1);
    u.minuteCut = true; u.noAttendance = false; u.salary = 30000; db.settings.graceMinutes = 0; db.settings.lateLimit = 99; db.settings.startDate = today.slice(0, 8) + '01';
    u.schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '09:00', end: '17:00' }));
    db.settings.holidays = [];
    const tz = db.settings.timezone; const keepA = db.attendance['gull|' + d];
    db.attendance['gull|' + d] = { in: app.zonedToUtc(d, '09:30', tz), out: app.zonedToUtc(d, '16:00', tz) };
    const day = app.computeMonth(u, d.slice(0, 7)).days.find((x) => x.date === d);
    assert.equal(day.earlyMinutes, 60); assert.equal(day.shortMinutes, 90);
    const perMin = 30000 / (app.computeMonth(u, d.slice(0, 7)).days.length * 480); // every day on, 8 h shifts
    assert.ok(Math.abs(day.minuteCut - perMin * 90) < 0.05, 'cut ' + day.minuteCut);
    db.attendance['gull|' + d] = { in: app.zonedToUtc(d, '09:00', tz), out: app.zonedToUtc(d, '19:00', tz) };
    assert.equal(app.computeMonth(u, d.slice(0, 7)).days.find((x) => x.date === d).deduction, 0, 'staying late: no cut, no extra');
    { const dd = app.computeMonth(u, d.slice(0, 7)).days.find((x) => x.date === d); assert.equal(dd.workedMinutes, 480, 'only shift time counts'); assert.equal(dd.extraMinutes, 120); }
    // worked less than half the shift (3 h of 8) = half day, cut at least half the day's pay
    db.attendance['gull|' + d] = { in: app.zonedToUtc(d, '09:00', tz), out: app.zonedToUtc(d, '12:00', tz) };
    { const dd = app.computeMonth(u, d.slice(0, 7)).days.find((x) => x.date === d); assert.equal(dd.status, 'halfday'); assert.ok(Math.abs(dd.deduction - perMin * 300) < 0.05, 'cut 5 h missed: ' + dd.deduction); }
    db.attendance['gull|' + d] = { in: app.zonedToUtc(d, '09:00', tz), out: app.zonedToUtc(d, '13:30', tz) };
    assert.notEqual(app.computeMonth(u, d.slice(0, 7)).days.find((x) => x.date === d).status, 'halfday', 'more than half: not a half day');
    if (keepA) db.attendance['gull|' + d] = keepA; else delete db.attendance['gull|' + d];
    Object.keys(u).forEach((k) => delete u[k]); Object.assign(u, keepU); Object.assign(db.settings, keepS);
  }
  // salary raise after 30 days: waits for owner/admin approval
  { const z = db.users.find((u) => u.username === 'usman'); const keep = JSON.parse(JSON.stringify(z));
    z.salary = 20000; z.pendingRaise = { salary: 24000, from: today };
    const ov = (await call('admin', 'GET', '/api/admin/overview')).d; assert.ok(ov.raises.some((x) => x.username === 'usman'), 'shown when due');
    assert.equal((await call('usman', 'POST', '/api/admin/raise', { username: 'usman', action: 'approve' })).status, 403, 'staff cannot approve');
    assert.equal((await call('admin', 'POST', '/api/admin/raise', { username: 'usman', action: 'approve' })).status, 200);
    assert.equal(z.salary, 24000); assert.ok(!z.pendingRaise); assert.equal(z.pastSalaries.at(-1).before, today);
    Object.keys(z).forEach((k) => delete z[k]); Object.assign(z, keep); }
  // work week: Rosor from Sunday, others from Monday
  { const ro = { id: 'rosor' }, sa = { id: 'samih' };
    assert.equal(app.weekRange(ro, '2026-12-16').from, '2026-12-13', 'Rosor week starts Sunday'); // Wed 16 Dec
    assert.equal(app.weekRange(sa, '2026-12-16').from, '2026-12-14', 'Samih week starts Monday');
    assert.equal(app.weekRange(sa, '2026-12-13').from, '2026-12-07', 'Sunday belongs to the week that began Monday before'); }
  // markups forecast & bonus: owner only
  assert.equal((await call('admin', 'GET', '/api/owner/markups-forecast')).status, 403);
  { const fc = (await call('sidd', 'GET', '/api/owner/markups-forecast')).d; if (fc) { assert.ok(Array.isArray(fc.people)); for (const x of fc.people) assert.ok(x.projected >= x.done); }
    assert.equal((await call('sidd', 'PUT', '/api/owner/markups-bonus', { mode: 'per10', amount: 500 })).status, 200);
    assert.deepEqual(db.markupsBonus, { mode: 'per10', amount: 500 }); }
  // Dispatch-style: fixed Rs 40,000 income, each hour valued at Rs 416 on the board only (not double income)
  await call('sidd', 'PUT', '/api/owner/project-income', { projectId: disp.id, billing: 'hour', incomePerHour: 0, monthlyIncome: 40000, valuePerHour: 416 });
  const inc = (await call('sidd', 'GET', '/api/owner/costs?month=' + today.slice(0, 7))).d.projects.find((x) => x.id === disp.id);
  const mon = today.slice(0, 7); const costs = async () => (await call('sidd', 'GET', '/api/owner/costs?month=' + mon)).d.projects.find((x) => x.id === disp.id);
  if (mon >= '2026-12') assert.equal(inc.revenue, 0, 'fixed 40k not counted until received');
  assert.equal(inc.expected, 40000);
  await call('sidd', 'PUT', '/api/owner/fixed-received', { projectId: disp.id, month: mon, received: true });
  assert.equal((await costs()).revenue, 40000, 'counted once received');
  assert.equal((await call('admin', 'PUT', '/api/owner/fixed-received', { projectId: disp.id, month: mon, received: false })).status, 403, 'owner only');
  const vb2 = (await call('sidd', 'GET', '/api/owner/member-value?month=' + today.slice(0, 7))).d;
  assert.equal(vb2.rows.find((x) => x.username === 'hamza').projects.find((x) => x.id === disp.id).value, Math.round((680 / 60) * 416 * 100) / 100, '11:20 x 416');
  // salaries not paid in an earlier month show as overdue in the next month
  const curM = today.slice(0, 7); const [cy2, cm2] = curM.split('-').map(Number); const prevM = cm2 === 1 ? `${cy2 - 1}-12` : `${cy2}-${String(cm2 - 1).padStart(2, '0')}`;
  db.salaryPays[`gull|${prevM}`] = [{ id: 'x1', amount: 18000, payer: 'Owner', status: 'due' }];
  db.salaryPays[`usman|${prevM}`] = [{ id: 'x2', amount: 12000, payer: 'Owner', status: 'paid' }];
  const cc = (await call('sidd', 'GET', '/api/owner/costs?month=' + curM)).d;
  assert.equal(cc.salaryOverdueTotal, 18000, 'only the unpaid one'); assert.equal(cc.salaryOverdue[0].name, 'Gull');
  assert.equal((await call('sidd', 'GET', '/api/owner/costs?month=' + prevM)).d.salaryOverdueTotal, 0, 'not overdue in its own month');
  delete db.salaryPays[`gull|${prevM}`]; delete db.salaryPays[`usman|${prevM}`];
  // backups: one per day, no login sessions inside; download is owner only
  assert.equal(await app.dailyBackup(Date.now()), true); assert.equal(await app.dailyBackup(Date.now()), false, 'once a day');
  const stg = (await call('sidd', 'GET', '/api/owner/storage')).d; assert.ok(stg.backups.length >= 1);
  const bkr = await fetch(base + '/api/owner/backup', { headers: { cookie: jar.sidd } }); const bkj = await bkr.json();
  assert.ok(bkj.data.work && bkj.data.users && !bkj.data.sessions, 'important data, no sessions');
  assert.equal((await call('admin', 'GET', '/api/owner/backup')).status, 403);
  // markups targets follow how each person is doing: the stronger one takes more of the catch-up
  if (Number(today.slice(8, 10)) >= 4) {
    const pf = (await call('sidd', 'POST', '/api/admin/projects', { name: 'Perf test', unit: 'markups', teamDailyTarget: 20, teamMonthlyTarget: 2000 })).d;
    await call('sidd', 'PUT', '/api/admin/users/usman', { schedule: every, projects: [{ projectId: pf.id }] });
    await call('sidd', 'PUT', '/api/admin/users/hamza', { schedule: every, projects: [{ projectId: pf.id }] });
    for (let n = 1; n < Number(today.slice(8, 10)); n++) { const d = addDays(today, -n); db.work[`usman|${pf.id}|${d}`] = 15; db.work[`hamza|${pf.id}|${d}`] = 4; }
    const prod = (await call('sidd', 'GET', '/api/admin/production?date=' + today)).d.projects.find((x) => x.id === pf.id);
    const tu = prod.members.find((x) => x.username === 'usman').target, th = prod.members.find((x) => x.username === 'hamza').target;
    assert.ok(tu > th, `usman (doing more) gets the bigger target: ${tu} vs ${th}`);
    assert.ok(th >= prod.members.find((x) => x.username === 'hamza').base, 'nobody goes below their normal target');
    await call('sidd', 'DELETE', '/api/admin/projects/' + pf.id);
  }
  // fixed weekly hours (Dispatch): every Sat & Sun 12 h, half Hamza / half Raheel; typed hours are kept
  { const keep = db.autoHours; db.autoHours = [{ projectId: disp.id, days: [6, 0], hoursPerDay: 12, split: { hamza: 0.5, raheel: 0.5 } }];
    const first = today.slice(0, 8) + '01';
    let sat = null; for (let d = first; d <= today; d = addDays(d, 1)) if (new Date(d + 'T12:00:00Z').getUTCDay() === 6) { sat = d; break; }
    if (sat) {
      for (const un of ['hamza', 'raheel']) delete db.hours[`${un}|${disp.id}|${sat}`];
      db.hours[`raheel|${disp.id}|${sat}`] = 4; // typed by the admin
      app.autoFillHours(Date.now());
      assert.equal(db.hours[`hamza|${disp.id}|${sat}`], 6, 'Hamza 6 h'); assert.equal(db.hours[`raheel|${disp.id}|${sat}`], 4, 'typed hours kept');
      const mon = addDays(sat, 2); if (mon <= today) assert.equal(db.hours[`hamza|${disp.id}|${mon}`] ?? null, null, 'not on weekdays');
    }
    // monthly cap: never more than 48 h each, even with extra weekend days
    db.autoHours = [{ projectId: disp.id, days: [0, 1, 2, 3, 4, 5, 6], hoursPerDay: 12, monthlyHours: 24, split: { hamza: 0.5, raheel: 0.5 } }];
    for (const k of Object.keys(db.hours)) if (k.startsWith(`hamza|${disp.id}|${today.slice(0, 7)}`)) delete db.hours[k];
    app.autoFillHours(Date.now());
    const hz = Object.keys(db.hours).filter((k) => k.startsWith(`hamza|${disp.id}|${today.slice(0, 7)}`)).reduce((a2, k) => a2 + db.hours[k], 0);
    assert.ok(hz <= 12.001, 'stops at the monthly share: ' + hz);
    db.autoHours = keep; }
  // old "best badge" given automatically at the start is taken away again
  const st = JSON.parse(JSON.stringify(db)); delete st.badgesZeroStart;
  st.awardedBadges = { usman: [{ id: 'c300', at: '2026-11', by: 'start' }, { id: 'fire20', at: '2026-12-01', by: 'sidd' }] };
  assert.deepEqual(app.migrate(st).awardedBadges.usman.map((x) => x.id), ['fire20']);
  srv.close();
  console.log(`Achievement tests passed ✔ (${ms} ms)`);
})().catch((e) => { console.error(e); process.exit(1); });
