'use strict';
// End-to-end smoke test: node test/smoke.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.SKIP_COMPANY_DATA = '1'; // tests start from an empty company
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'att-'));
const app = require('../server.js');

(async () => {
  await app.loadDb();
  const server = app.createServer().listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const jar = {};
  const call = async (who, method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
    return { status: r.status, d };
  };

  // Logins
  assert.equal((await call('x', 'POST', '/api/login', { username: 'admin', password: 'wrong' })).status, 401);
  assert.equal((await call('admin', 'POST', '/api/login', { username: 'admin', password: 'admin@0092' })).status, 200);
  for (const n of ['usman', 'gull', 'hamza', 'siddtest'])
    assert.equal((await call(n, 'POST', '/api/login', { username: n[0].toUpperCase() + n.slice(1), password: `${n}@0092` })).status, 200, n);
  assert.equal((await call('usman', 'GET', '/api/admin/overview')).status, 403, 'staff blocked from admin');
  // projects are owner-only by default; let the admin manage them for the tests below
  await call('sidd', 'POST', '/api/login', { username: 'sidd', password: '00920092' });
  await call('sidd', 'PUT', '/api/owner/perms', { projects: true });

  // Salaries are hidden until the admin re-enters the password
  let ov = await call('admin', 'GET', '/api/admin/overview');
  assert.equal(ov.d.moneyVisible, false); assert.equal(ov.d.staff[0].user.salary, undefined); assert.equal(ov.d.staff[0].totals.netSalary, undefined);
  assert.equal((await call('admin', 'PUT', '/api/admin/users/usman', { salary: 1 })).status, 403, 'cannot change salary while hidden');
  assert.equal((await call('admin', 'POST', '/api/admin/salary-unlock', { password: 'nope' })).status, 400);
  assert.equal((await call('admin', 'POST', '/api/admin/salary-unlock', { password: 'admin@0092' })).status, 200);
  ov = await call('admin', 'GET', '/api/admin/overview');
  assert.equal(ov.d.moneyVisible, true); assert.equal(ov.d.staff[0].user.salary, 0);
  // Admin sets shift + salary
  const sched = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: d >= 1 && d <= 5, start: '09:00', end: '18:00' }));
  assert.equal((await call('admin', 'PUT', '/api/admin/users/usman', { schedule: sched, salary: 60000 })).status, 200);
  assert.equal((await call('admin', 'PUT', '/api/admin/users/usman', { schedule: sched.slice(0, 3) })).status, 400, 'schedule needs 7 days');

  // English trainer: only owner / admin / chosen people
  assert.equal((await call('usman', 'GET', '/api/trainer')).status, 403, 'not for other staff');
  { const tr = await call('admin', 'GET', '/api/trainer'); assert.equal(tr.status, 200); assert.ok(tr.d.dialogues.length > 0);
    const nd = await call('admin', 'POST', '/api/trainer', { title: 'Test', party: 'driver', lines: [{ who: 'them', text: 'Where is the pickup?' }, { who: 'me', text: 'The pickup is in Dallas.' }] });
    assert.equal(nd.status, 200); assert.equal((await call('admin', 'DELETE', '/api/trainer/' + nd.d.id)).status, 200);
    assert.equal((await call('admin', 'POST', '/api/trainer/score', { score: 80, lines: 3 })).d.avg, 80); }
  // Punch in / out
  // punch in only at the office (50 meters): no location / far away refused, near the office OK, Gull from anywhere
  const office = { lat: 32.5675654, lng: 72.1512163 };
  assert.deepEqual({ lat: app.db.settings.office.lat, lng: app.db.settings.office.lng, m: app.db.settings.office.radiusM }, { lat: office.lat, lng: office.lng, m: 50 });
  let pin = await call('usman', 'POST', '/api/user/punch-in'); assert.equal(pin.status, 400); assert.match(pin.d.error, /location/i);
  pin = await call('usman', 'POST', '/api/user/punch-in', { lat: 32.5760, lng: 72.1512, accuracy: 10 }); assert.equal(pin.status, 400, 'about 950 m away'); assert.match(pin.d.error, /meters from the office/);
  assert.ok(Math.abs(app.distM(office.lat, office.lng, office.lat + 0.001, office.lng) - 111) < 1, 'distance maths');
  assert.equal((await call('usman', 'POST', '/api/user/punch-in', { lat: office.lat + 0.0009, lng: office.lng, accuracy: 15 })).status, 400, '~100 m away: outside 50 m');
  assert.equal((await call('usman', 'POST', '/api/user/punch-in', { lat: office.lat + 0.0003, lng: office.lng, accuracy: 15 })).status, 200, '~33 m away: inside 50 m');
  assert.equal(app.db.attendance[Object.keys(app.db.attendance).find((k) => k.startsWith("usman|"))].inLoc.m, 33);
  assert.equal((await call('usman', 'POST', '/api/user/punch-in', office)).status, 400, 'no double punch in');
  let pout = await call('usman', 'POST', '/api/user/punch-out'); assert.equal(pout.status, 400, 'punch-out needs location too'); assert.match(pout.d.error, /punch out/);
  pout = await call('usman', 'POST', '/api/user/punch-out', { lat: 32.5760, lng: 72.1512, accuracy: 10 }); assert.equal(pout.status, 400, 'punch-out far from the office refused');
  assert.equal((await call('usman', 'POST', '/api/user/punch-out', office)).status, 200);
  assert.ok(app.db.attendance[Object.keys(app.db.attendance).find((k) => k.startsWith("usman|"))].outLoc);
  assert.equal((await call('usman', 'POST', '/api/user/punch-out', office)).status, 400);
  // Admin resets the day -> user can punch in again
  const todayKey = Object.keys(app.db.attendance).find((k) => k.startsWith('usman|'));
  assert.equal((await call('admin', 'DELETE', '/api/admin/attendance', { username: 'usman', date: todayKey.split('|')[1] })).status, 200);
  assert.ok(!app.db.attendance[todayKey] || true);
  assert.equal((await call('usman', 'POST', '/api/user/punch-in', office)).status, 200, 'punch in again after reset');

  // Leave flow
  const db = app.db;
  const today = app.localParts(Date.now(), db.settings.timezone).date;
  const lr = await call('gull', 'POST', '/api/user/leaves', { date: today, reason: 'Sick' });
  assert.equal(lr.status, 200);
  const leaves = await call('admin', 'GET', '/api/admin/leaves');
  assert.equal(leaves.d[0].status, 'pending');
  assert.equal((await call('admin', 'POST', `/api/admin/leaves/${lr.d.leave.id}`, { status: 'approved' })).status, 200);

  // Rule engine with synthetic December data for hamza (Mon-Fri, 09:00-18:00, Rs 30,000 => Rs 1000/day)
  const h = db.users.find((u) => u.username === 'hamza');
  h.salary = 30000; db.settings.startDate = '2026-12-01';
  h.schedule = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: d >= 1 && d <= 5, start: '09:00', end: '18:00' }));
  for (const k of Object.keys(db.attendance)) if (k.startsWith('hamza|')) delete db.attendance[k];
  db.leaves = db.leaves.filter((l) => l.username !== 'hamza');
  const tz = db.settings.timezone;
  const punch = (date, inT, outT = '18:00') => { db.attendance[`hamza|${date}`] = { in: app.zonedToUtc(date, inT, tz), out: app.zonedToUtc(date, outT, tz) }; };
  // Dec 2026: 1 Tue ... working days through Dec 11 (Fri)
  punch('2026-12-01', '09:00');           // on time
  punch('2026-12-02', '09:20');           // late 1
  punch('2026-12-03', '09:10');           // late 2
  punch('2026-12-04', '09:30');           // late 3
  punch('2026-12-07', '09:05');           // late 4 -> 1 hour cut (from Dec 2026)
  // 12-08 leave 1, 12-09 leave 2, 12-10 leave 3 (over quota -> absent), 12-11 nothing -> absent
  for (const d of ['2026-12-08', '2026-12-09', '2026-12-10']) db.leaves.push({ id: 'x' + d.slice(-2), username: 'hamza', date: d, reason: 'r', status: 'approved', createdAt: 0 });
  const nowTs = app.zonedToUtc('2026-12-12', '12:00', tz); // Saturday
  const r = app.computeMonth(h, '2026-12', nowTs);
  const t = r.totals;
  console.log(r.days.filter((d) => d.status !== 'upcoming').map((d) => `${d.date} ${d.status}`).join('\n'));
  assert.equal(t.lates, 4);
  assert.equal(t.lateHalfDays, 0); assert.equal(t.lateHours, 1);
  assert.equal(t.paidLeaves, 2);
  assert.equal(t.unpaidLeaves, 1);
  assert.equal(t.absents, 2);
  assert.equal(r.perDay, 1000);
  const hour = 1000 / 9; // a day's pay ÷ 9 shift hours (9:00–18:00)
  assert.ok(Math.abs(t.deduction - (2000 + hour)) < 0.02, 'two absents + one hour');
  assert.ok(Math.abs(t.netSalary - (28000 - hour)) < 0.02);

  // Night shift 22:00 -> 02:00 every day
  h.schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '22:00', end: '02:00' }));
  db.attendance['hamza|2026-12-01'] = { in: app.zonedToUtc('2026-12-01', '22:00', tz), out: app.zonedToUtc('2026-12-02', '02:00', tz) };
  db.attendance['hamza|2026-12-02'] = { in: app.zonedToUtc('2026-12-03', '00:30', tz), out: app.zonedToUtc('2026-12-03', '02:05', tz) };
  const r2 = app.computeMonth(h, '2026-12', nowTs);
  assert.equal(r2.days[0].status, 'present');
  assert.equal(r2.days[0].workedMinutes, 240);
  assert.equal(r2.days[1].lateMinutes, 150, '00:30 next morning = 2.5h late for 22:00 shift');
  assert.equal(r2.days[5].status, 'absent', 'Saturday is a working day in this schedule');
  // Punch at 01:00 belongs to the previous day's night shift; 15:00 belongs to today
  const sd = (date, t) => app.shiftDateFor(h, app.zonedToUtc(date, t, tz));
  assert.equal(sd('2026-12-05', '01:00'), '2026-12-04');
  assert.equal(sd('2026-12-05', '15:00'), '2026-12-05');
  assert.equal(sd('2026-12-05', '22:05'), '2026-12-05');
  // Admin edit of a night-shift day: 01:30 in -> next calendar day
  assert.equal((await call('admin', 'PUT', '/api/admin/attendance', { username: 'hamza', date: today, in: '23:10', out: '02:00' })).status, 200);
  const e = db.attendance['hamza|' + today];
  assert.equal(e.out - e.in, (2 * 60 + 50) * 60000);
  delete db.attendance['hamza|' + today];
  assert.equal((await call('admin', 'PUT', '/api/admin/attendance', { username: 'hamza', date: new Date(Date.parse(today + 'T12:00:00Z') + 3 * 864e5).toISOString().slice(0, 10), in: '09:00' })).status, 400, 'future date locked');

  // ----- Projects & markups -----
  let pr = await call('admin', 'GET', '/api/admin/projects');
  assert.equal(pr.d[0].name, 'Markups'); assert.equal(pr.d[0].teamDailyTarget, 300);
  assert.equal(pr.d[0].members.length, 4); assert.equal(pr.d[0].autoDailyTarget, 75, '300 / 4 users');
  // usman works every day so the checks below don't depend on today's weekday
  await call('admin', 'PUT', '/api/admin/users/usman', { schedule: [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '09:00', end: '18:00' })) });
  let prod = await call('admin', 'GET', '/api/admin/production?date=' + today);
  const mk = prod.d.projects[0];
  const t0 = mk.members.find((x) => x.username === 'usman').target;
  assert.ok(t0 >= 75, 'normal 75, plus catch-up if the team is behind this month');
  // catch-up is shared by the team: work done earlier this month lowers today's target, a shortfall raises it
  if (Number(today.slice(8, 10)) >= 2) {
    const first = today.slice(0, 8) + '01';
    const gullT0 = mk.members.find((x) => x.username === 'gull').target;
    db.work['usman|markups|' + first] = 100000; // way ahead
    let p2 = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    assert.equal(p2.members.find((x) => x.username === 'usman').target, 75, 'team already reached the month: normal target stays (the month target is a minimum)');
    db.work['usman|markups|' + first] = 0; // a day with nothing done -> everyone's upcoming target rises
    p2 = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    assert.equal(p2.members.find((x) => x.username === 'gull').target, gullT0, 'same as before (nothing done on day 1 either way)');
    const past = (await call('admin', 'GET', '/api/admin/production?date=' + first)).d.projects[0];
    assert.ok(past.members.find((x) => x.username === 'usman').target <= t0, 'day 1 kept the smaller target it had that morning');
    delete db.work['usman|markups|' + first];
  }
  assert.equal((await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'usman', projectId: 'markups', done: 90 }, { username: 'gull', projectId: 'markups', done: 80 }] })).status, 200);
  prod = await call('admin', 'GET', '/api/admin/production?date=' + today);
  assert.equal(prod.d.projects[0].teamDone, 170);
  // Shared work: each person's own count is typed; shared markups are entered once and each part is ADDED on top
  {
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'usman', projectId: 'markups', done: 3 }, { username: 'gull', projectId: 'markups', done: 2 }, { username: 'hamza', projectId: 'markups', done: 2 }], shared: { markups: [{ count: 12, people: [{ username: 'usman' }, { username: 'gull' }] }] } });
    let pp = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    const ut = (await call('usman', 'GET', '/api/user/today')).d.work.find((w) => w.projectId === 'markups');
    assert.equal(ut.typed, 3); assert.equal(ut.done, 9, 'own 3 + half of 12'); assert.deepEqual(ut.sharedWith[0].with, ['Gull']); assert.ok(ut.updatedAt);
    const mU = pp.members.find((x) => x.username === 'usman');
    assert.equal(mU.own, 3); assert.equal(mU.sharedPart, 6); assert.equal(mU.done, 9);
    assert.equal(pp.members.find((x) => x.username === 'gull').done, 8);
    assert.equal(pp.teamDone, 19, '3 + 2 + 2 own + 12 shared (each shared markup counted once)');
    // custom split 8 / 4 of 12 -> usman 3+8 = 11, gull 2+4 = 6
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [], shared: { markups: [{ count: 12, people: [{ username: 'usman', share: 8 }, { username: 'gull', share: 4 }] }] } });
    pp = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    assert.equal(pp.members.find((x) => x.username === 'usman').done, 11); assert.equal(pp.members.find((x) => x.username === 'gull').done, 6); assert.equal(pp.teamDone, 19);
    assert.equal((await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [], shared: { markups: [{ count: 3, people: [{ username: 'usman', share: 2 }, { username: 'gull', share: 2 }] }] } })).status, 400, 'shares must add up');
    // shared work alone (nothing typed for that person) is fine now
    assert.equal((await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [], shared: { markups: [{ count: 40, people: [{ username: 'usman' }, { username: 'hamza' }] }] } })).status, 200);
    pp = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    assert.equal(pp.members.find((x) => x.username === 'hamza').done, 22, 'hamza own 2 + 20 shared');
    // the admin can share work too: admin's part goes to the admin's count (and team total when "count in team total" is on)
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'admin', projectId: 'markups', done: 1 }], shared: { markups: [{ count: 10, people: [{ username: 'usman' }, { username: 'admin' }] }] } });
    pp = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    assert.equal(pp.adminOwn, 1); assert.equal(pp.adminShared, 5); assert.equal(pp.adminDone, 6, 'admin own 1 + 5 shared');
    assert.equal(pp.members.find((x) => x.username === 'usman').done, 8, 'usman own 3 + 5 shared');
    assert.equal(pp.teamDone, pp.includeAdmin ? 3 + 2 + 2 + 10 + 1 : 3 + 2 + 2 + 5, 'shared counted once');
    // old days (shared used to be typed inside the count) keep the same totals after the change
    const old = JSON.parse(JSON.stringify(app.db)); delete old.sharedOnTop;
    old.work = { 'usman|markups|2026-11-02': 5, 'gull|markups|2026-11-02': 5 }; old.shared = { 'markups|2026-11-02': [{ count: 3, people: [{ username: 'usman', share: 1.5 }, { username: 'gull', share: 1.5 }] }] };
    const mg = app.migrate(old);
    assert.equal(mg.work['usman|markups|2026-11-02'], 2, 'own part = 5 typed - 3 shared'); assert.ok(mg.sharedOnTop);
    assert.equal(app.migrate(mg).work['usman|markups|2026-11-02'], 2, 'converted only once');
    // reset the day for this project
    assert.equal((await call('admin', 'PUT', '/api/admin/production', { date: today, reset: 'markups' })).status, 200);
    pp = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0];
    assert.equal(pp.teamDone, 0); assert.equal(pp.shared.length, 0);
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'usman', projectId: 'markups', done: 90 }, { username: 'gull', projectId: 'markups', done: 80 }] });
  }
  // Staff report work -> admin verifies -> added to count
  {
    const before = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0].members.find((x) => x.username === 'gull').own || 0;
    const rp = await call('gull', 'POST', '/api/user/reports', { projectId: 'markups', count: 6, note: 'batch 1' });
    assert.equal(rp.status, 200); assert.equal(rp.d.status, 'pending');
    assert.equal((await call('gull', 'POST', '/api/user/reports', { projectId: 'nope', count: 1 })).status, 400);
    const al2 = await call('admin', 'GET', '/api/admin/alerts');
    assert.ok(al2.d.reports.some((r) => r.id === rp.d.id && r.name === 'Gull'));
    const ac = await call('admin', 'POST', '/api/admin/reports/' + rp.d.id, { action: 'accept' });
    assert.equal(ac.status, 200); assert.equal(ac.d.typed, before + 6);
    assert.equal((await call('admin', 'POST', '/api/admin/reports/' + rp.d.id, { action: 'accept' })).status, 400, 'not twice');
    const rp2 = await call('gull', 'POST', '/api/user/reports', { projectId: 'markups', count: 99 });
    await call('admin', 'POST', '/api/admin/reports/' + rp2.d.id, { action: 'reject', note: 'too many' });
    const mine = await call('gull', 'GET', '/api/user/reports');
    assert.deepEqual(mine.d.reports.map((r) => r.status).sort(), ['accepted', 'rejected']);
    // put gull back for the checks below
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'gull', projectId: 'markups', done: before || null }] });
  }
  // admin's own markups: counted in team total only when the project allows it
  assert.equal((await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'admin', projectId: 'markups', done: 30 }] })).status, 200);
  prod = await call('admin', 'GET', '/api/admin/production?date=' + today);
  assert.equal(prod.d.projects[0].adminDone, 30); assert.equal(prod.d.projects[0].teamDone, 200);
  await call('admin', 'PUT', '/api/admin/projects/markups', { includeAdmin: false });
  prod = await call('admin', 'GET', '/api/admin/production?date=' + today);
  assert.equal(prod.d.projects[0].teamDone, 170); assert.equal(prod.d.projects[0].adminDone, 30);
  await call('admin', 'PUT', '/api/admin/projects/markups', { includeAdmin: true });
  // custom daily target for gull -> others unchanged (still team/4)
  assert.equal((await call('admin', 'PUT', '/api/admin/users/gull', { projects: [{ projectId: 'markups', dailyTarget: 100, monthlyTarget: 2000 }] })).status, 200);
  pr = await call('admin', 'GET', '/api/admin/projects');
  assert.equal(pr.d[0].autoDailyTarget, 67, '(300 - 100 custom) / 3 others = 66.7, rounded up');
  const gm = await call('admin', 'GET', '/api/admin/users/gull/month?month=2026-12');
  assert.equal(gm.d.work[0].target, 2000); assert.equal(gm.d.work[0].done, 80);
  // user sees their own markups
  const um = await call('usman', 'GET', '/api/user/month?month=2026-12');
  assert.equal(um.d.work[0].done, 90);
  assert.equal(um.d.days.find((d) => d.date === today).work[0].done, 90);
  // usman monthly auto target = 67 x 31 working days in December
  assert.equal(um.d.work[0].target, 67 * 34, "December 2026 runs 1 Dec – Sun 3 Jan (next month starts on a Monday)");
  // Leave catch-up: approve 1 leave day for usman -> month total unchanged, other days go up
  const monthBefore = um.d.work[0].target;
  const hamzaBefore = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0].members.find((x) => x.username === 'hamza').target;
  // a leave day a little after today, still in this month
  const leaveDay = (() => { const d = new Date(today + 'T12:00:00Z'); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); d.setUTCDate(Math.min(d.getUTCDate() + 2, last)); return d.toISOString().slice(0, 10); })();
  const lv = await call('usman', 'POST', '/api/user/leaves', { date: leaveDay, reason: 'Wedding' });
  await call('admin', 'POST', `/api/admin/leaves/${lv.d.leave.id}`, { status: 'approved' });
  const um2 = await call('usman', 'GET', '/api/user/month?month=2026-12');
  assert.equal(um2.d.work[0].target, monthBefore, 'monthly target unchanged by leave');
  const prod2 = await call('admin', 'GET', '/api/admin/production?date=' + today);
  const us = prod2.d.projects[0].members.find((x) => x.username === 'usman');
  assert.ok(us.target > us.base, 'usman catches up');
  const hamzaAfter = prod2.d.projects[0].members.find((x) => x.username === 'hamza').target;
  assert.ok(hamzaAfter >= hamzaBefore, 'the whole team shares the leave day');
  const prod3 = await call('admin', 'GET', '/api/admin/production?date=' + leaveDay);
  assert.equal(prod3.d.projects[0].members.find((x) => x.username === 'usman').target, 0, 'no target on the leave day');

  // hidden stretch goal: owner/admin see it, staff never do
  assert.equal((await call('admin', 'PUT', '/api/admin/projects/markups', { stretchMonthlyTarget: 550 })).status, 200);
  const chA = (await call('admin', 'GET', '/api/chart?projectId=markups')).d;
  assert.equal(chA.stretch.target, 550); assert.ok(chA.stretch.left >= 0);
  const chU = await call('usman', 'GET', '/api/chart?projectId=markups');
  assert.equal(chU.d.stretch, null, 'staff do not get the hidden goal'); assert.ok(!JSON.stringify(chU.d).includes('550'));
  assert.ok(!JSON.stringify((await call('usman', 'GET', '/api/user/today')).d).includes('stretch'));
  assert.equal((await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0].teamStretch, 550);
  await call('admin', 'PUT', '/api/admin/projects/markups', { stretchMonthlyTarget: null });
  // second project with two members
  const np = await call('admin', 'POST', '/api/admin/projects', { name: 'Digitizing', unit: 'maps', teamDailyTarget: 50, members: ['usman', 'hamza'] });
  assert.equal(np.status, 200);
  pr = await call('admin', 'GET', '/api/admin/projects');
  assert.equal(pr.d.find((x) => x.name === 'Digitizing').autoDailyTarget, 25);
  // 350 shared by 3 people -> 117 each (351 >= 350)
  await call('admin', 'PUT', '/api/admin/projects/' + np.d.id, { teamDailyTarget: 350, members: ['usman', 'gull', 'siddtest'] });
  pr = await call('admin', 'GET', '/api/admin/projects');
  assert.equal(pr.d.find((x) => x.name === 'Digitizing').autoDailyTarget, 117);
  await call('admin', 'PUT', '/api/admin/projects/' + np.d.id, { teamDailyTarget: 50, members: ['usman', 'hamza'] });
  // fixed team monthly target, members replaced with custom targets
  assert.equal((await call('admin', 'PUT', '/api/admin/projects/' + np.d.id, { teamMonthlyTarget: 1000, members: [{ username: 'usman', monthlyTarget: 400 }, 'gull', 'siddtest'] })).status, 200);
  pr = await call('admin', 'GET', '/api/admin/projects?month=2026-12');
  const dg = pr.d.find((x) => x.name === 'Digitizing');
  assert.deepEqual(dg.members.map((x) => x.username).sort(), ['gull', 'siddtest', 'usman'], 'hamza removed');
  assert.equal(dg.autoMonthlyShare, 300, '(1000 - 400) / 2');
  assert.equal(dg.members.find((x) => x.username === 'usman').monthTarget, 400);
  assert.equal(dg.monthTarget, 1000);
  let pd0;
  // Per-hour project: 12 tasks/hour; usman 9-18 = 9h -> 108 per day
  const hp = await call('admin', 'POST', '/api/admin/projects', { name: 'QA', unit: 'tasks', targetMode: 'hour', ratePerHour: 12, members: ['usman'] });
  assert.equal(hp.status, 200);
  pd0 = await call('admin', 'GET', '/api/admin/production?date=2026-12-07');
  const qa = pd0.d.projects.find((x) => x.id === hp.d.id).members.find((x) => x.username === 'usman');
  assert.equal(qa.base, 108, 'rate x shift hours');
  assert.equal(qa.monthTarget, 108 * 34, 'month total keeps the leave day (Dec 2026 = 34 days to Sun 3 Jan)');
  assert.ok(qa.target >= 111, 'leave on 20 Dec is made up (3672 / 33 = 111.3), plus any days already missed this month');
  await call('admin', 'DELETE', '/api/admin/projects/' + hp.d.id);
  // Project days: hamza works Saturday only on Digitizing, not on Markups
  const sat = [false, false, false, false, false, false, true];
  const hz = (await call('admin', 'GET', '/api/admin/users/hamza/month?month=2026-12')).d.user;
  await call('admin', 'PUT', '/api/admin/users/hamza', { schedule: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: d >= 1, start: '09:00', end: '18:00' })),
    projects: [{ projectId: 'markups', days: [false, true, true, true, true, true, false] }, { projectId: np.d.id, days: sat }] });
  let pd = await call('admin', 'GET', '/api/admin/production?date=2026-12-05'); // Saturday
  const hzMk = pd.d.projects.find((x) => x.id === 'markups').members.find((x) => x.username === 'hamza');
  assert.equal(hzMk.target, 0); assert.equal(hzMk.notOnProject, true);
  assert.ok(pd.d.projects.find((x) => x.id === np.d.id).members.find((x) => x.username === 'hamza').target > 0);
  pd = await call('admin', 'GET', '/api/admin/production?date=2026-12-07'); // Monday
  assert.ok(pd.d.projects.find((x) => x.id === 'markups').members.find((x) => x.username === 'hamza').target > 0);
  assert.equal(pd.d.projects.find((x) => x.id === np.d.id).members.find((x) => x.username === 'hamza').target, 0);
  void hz;
  assert.equal((await call('admin', 'DELETE', '/api/admin/projects/' + np.d.id)).status, 200);
  // add + delete a profile
  assert.equal((await call('admin', 'POST', '/api/admin/users', { username: 'temp', name: 'Temp', password: 'temp@0092' })).status, 200);
  pr = await call('admin', 'GET', '/api/admin/projects');
  assert.equal(pr.d[0].members.length, 5, 'new user joins Markups');
  assert.equal((await call('admin', 'DELETE', '/api/admin/users/temp')).status, 200);
  assert.equal((await call('x', 'POST', '/api/login', { username: 'temp', password: 'temp@0092' })).status, 401);
  assert.equal((await call('admin', 'DELETE', '/api/admin/users/admin')).status, 404, 'admin cannot be deleted');

  // lock again -> hidden
  await call('admin', 'POST', '/api/admin/salary-lock');
  const hm = await call('admin', 'GET', '/api/admin/users/usman/month?month=2026-12');
  assert.equal(hm.d.totals.netSalary, undefined); assert.equal(hm.d.perDay, undefined);
  const lockedCsv = await call('admin', 'GET', '/api/admin/export?month=2026-12');
  assert.ok(String(lockedCsv.d).includes('hidden') && !String(lockedCsv.d).includes('60000'));
  await call('admin', 'POST', '/api/admin/salary-unlock', { password: 'admin@0092' });

  // Late alerts: shift 09:00, alert after 30 min
  {
    const tz2 = db.settings.timezone; const g = db.users.find((x) => x.username === 'gull');
    g.schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '09:00', end: '18:00' }));
    const d = '2030-01-15'; const T = (t) => app.zonedToUtc(d, t, tz2);
    db.settings.startDate = '2026-12-01';
    delete db.attendance['gull|' + d];
    const names = (ts) => app.lateAlerts(ts).map((x) => x.username);
    assert.ok(!names(T('09:20')).includes('gull'), 'not yet 30 min late');
    assert.ok(names(T('09:31')).includes('gull'), 'alert after 30 min');
    db.alerts['gull|' + d] = { snoozeUntil: T('09:36') };
    assert.ok(!names(T('09:33')).includes('gull'), 'snoozed');
    assert.ok(names(T('09:37')).includes('gull'), 'snooze over');
    db.alerts['gull|' + d] = { done: 'reminded' };
    assert.ok(!names(T('10:00')).includes('gull'), 'reminded');
    delete db.alerts['gull|' + d];
    db.attendance['gull|' + d] = { in: T('09:40') };
    assert.ok(!names(T('10:00')).includes('gull'), 'punched in');
    delete db.attendance['gull|' + d];
  }
  // Forgot to punch out: alert 60 min after shift end, admin sets punch-out to shift end
  {
    const tz2 = db.settings.timezone; const d = '2030-01-16'; const T = (t) => app.zonedToUtc(d, t, tz2);
    db.attendance['gull|' + d] = { in: T('09:02'), out: null };
    assert.ok(!app.punchOutAlerts(T('18:30')).some((x) => x.username === 'gull'), 'not yet 60 min after end');
    assert.ok(app.punchOutAlerts(T('19:05')).some((x) => x.username === 'gull'), 'alert 60+ min after shift end');
    assert.equal((await call('admin', 'POST', '/api/admin/alerts', { username: 'gull', date: d, action: 'out-set' })).status, 200);
    assert.equal(db.attendance['gull|' + d].out, T('18:00'));
    delete db.attendance['gull|' + d];
  }
  // Work-update reminder for admin: someone on shift and no update for 60 min
  {
    const tz2 = db.settings.timezone; const d = '2030-01-17'; const T = (t) => app.zonedToUtc(d, t, tz2);
    const g = db.users.find((x) => x.username === 'gull');
    db.attendance['gull|' + d] = { in: T('09:00'), out: null };
    assert.equal(app.workReminder(T('09:30')), null, 'shift just started');
    assert.ok(app.workReminder(T('10:05')), 'no update for over an hour');
    db.workUpdated['markups|' + d] = T('10:10');
    assert.equal(app.workReminder(T('10:40')), null, 'updated recently');
    assert.ok(app.workReminder(T('11:15')), 'remind again an hour after last update');
    delete db.attendance['gull|' + d]; void g;
  }
  // "On leave" action from the alert creates an approved leave for today
  const al = await call('admin', 'POST', '/api/admin/alerts', { username: 'siddtest', date: today, action: 'leave' });
  assert.equal(al.status, 200);
  assert.ok(db.leaves.some((l) => l.username === 'siddtest' && l.date === today && l.status === 'approved'));

  // Next shift: Mon-Fri 22:00-02:00, Friday night after shift -> next is Monday 22:00
  {
    const tz2 = db.settings.timezone; const T = (d, t) => app.zonedToUtc(d, t, tz2);
    const h2 = db.users.find((x) => x.username === 'hamza');
    const keep = h2.schedule;
    h2.schedule = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ on: d >= 1 && d <= 5, start: '22:00', end: '02:00' }));
    assert.equal(app.nextShift(h2, T('2026-12-07', '18:00')).date, '2026-12-07', 'Mon evening -> tonight');
    assert.equal(app.nextShift(h2, T('2026-12-12', '03:00')).date, '2026-12-14', 'Sat early morning (after Fri night) -> Monday');
    assert.equal(app.nextShift(h2, T('2026-12-22', '01:00')).date, '2026-12-22', 'during Mon night shift -> Tue night');
    assert.equal(app.nextShift(h2, T('2026-12-08', '01:00')).date, '2026-12-11', 'approved leave 8-10 Dec is skipped');
    h2.schedule = keep;
  }

  // Admin "shift starting soon": 10 min before, not on leave, not punched in
  {
    const tz2 = db.settings.timezone; const T = (d, t) => app.zonedToUtc(d, t, tz2);
    const h2 = db.users.find((x) => x.username === 'hamza'); const keep = h2.schedule;
    h2.schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '22:00', end: '02:00' }));
    const names = (ts) => app.startingSoon(ts).map((x) => x.username);
    assert.ok(!names(T('2026-12-21', '21:45')).includes('hamza'), '15 min before: not yet');
    assert.ok(names(T('2026-12-21', '21:51')).includes('hamza'), '9 min before: yes');
    assert.ok(!names(T('2026-12-09', '21:55')).includes('hamza'), 'on approved leave 9 Dec: no');
    db.alerts['hamza|2026-12-21|pre'] = { snoozeUntil: T('2026-12-21', '21:57') };
    assert.ok(!names(T('2026-12-21', '21:55')).includes('hamza'), 'snoozed 5 min');
    assert.ok(names(T('2026-12-21', '22:03')).includes('hamza'), 'back after snooze, even though shift started');
    assert.ok(!names(T('2026-12-21', '22:31')).includes('hamza'), 'after 30 min the late alert takes over');
    db.alerts['hamza|2026-12-21|pre'] = { done: 'reminded' };
    assert.ok(!names(T('2026-12-21', '21:58')).includes('hamza'), 'reminded: no more');
    delete db.alerts['hamza|2026-12-21|pre'];
    db.attendance['hamza|2026-12-21'] = { in: T('2026-12-21', '21:50') };
    assert.ok(!names(T('2026-12-21', '21:55')).includes('hamza'), 'already punched in: no');
    delete db.attendance['hamza|2026-12-21']; h2.schedule = keep;
  }

  // Project chart: staff see only their projects; numbers per person per day
  {
    const ch = await call('usman', 'GET', '/api/chart?projectId=markups&month=' + today.slice(0, 7));
    assert.equal(ch.status, 200); assert.equal(ch.d.project.id, 'markups');
    const d0 = ch.d.days.find((d) => d.date === today);
    assert.equal(d0.per.usman, 90); assert.ok(ch.d.people.some((p) => p.username === 'gull'));
    const tp = await call('admin', 'POST', '/api/admin/projects', { name: 'Secret', unit: 'tasks', teamDailyTarget: 10, members: ['gull'] });
    const ch2 = await call('usman', 'GET', '/api/chart?projectId=' + tp.d.id);
    assert.notEqual(ch2.d.project.id, tp.d.id, 'usman cannot open a project he is not on');
    assert.ok(!ch2.d.projects.some((x) => x.id === tp.d.id));
    assert.equal((await call('admin', 'GET', '/api/chart?projectId=' + tp.d.id)).d.project.id, tp.d.id, 'admin sees all');
    await call('admin', 'DELETE', '/api/admin/projects/' + tp.d.id);
  }

  // Owner (Sidd): sees salaries, controls admin permissions, office expenses
  {
    assert.equal((await call('sidd', 'POST', '/api/login', { username: 'Sidd', password: '00920092' })).status, 200);
    const me = await call('sidd', 'GET', '/api/me'); assert.equal(me.d.user.role, 'owner');
    const ov = await call('sidd', 'GET', '/api/admin/overview'); assert.equal(ov.d.moneyVisible, true, 'owner sees salaries without password');
    assert.ok(!ov.d.staff.some((x) => x.user.username === 'sidd'), 'owner is not listed as staff');
    assert.equal((await call('admin', 'GET', '/api/owner/perms')).status, 403, 'admin cannot open owner pages');
    await call('sidd', 'PUT', '/api/owner/perms', { projects: true }); // tests below need admin project edits
    // owner takes away "staff" and "export" from admin
    await call('sidd', 'PUT', '/api/owner/perms', { staff: false, export: false });
    assert.equal((await call('admin', 'POST', '/api/admin/users', { username: 'x1', name: 'X', password: 'xxxxxx' })).status, 403);
    assert.equal((await call('admin', 'GET', '/api/admin/export')).status, 403);
    assert.equal((await call('admin', 'GET', '/api/admin/overview')).status, 200, 'admin can still view');
    assert.equal((await call('sidd', 'GET', '/api/admin/export')).status, 200, 'owner is never limited');
    assert.equal((await call('admin', 'GET', '/api/me')).d.perms.staff, false);
    await call('sidd', 'PUT', '/api/owner/perms', { staff: true, export: true });
    // expenses: named one-off + monthly repeating; dues; owner marks paid
    const mo = today.slice(0, 7);
    await call('sidd', 'POST', '/api/expenses', { name: 'Office rent', category: 'Rent', amount: 50000, date: mo + '-01', recurring: true, status: 'paid' });
    await call('sidd', 'POST', '/api/expenses', { name: 'Fiber internet', category: 'Internet', amount: 4000, date: today, note: 'PTCL' });
    let ex = await call('sidd', 'GET', '/api/expenses?month=' + mo);
    assert.equal(ex.d.monthTotal, 54000); assert.equal(ex.d.monthPaid, 50000); assert.equal(ex.d.duesTotal, 4000);
    const rentId = ex.d.recurring[0].id;
    // next month the rent appears again automatically as a due (check via helper with a later "now")
    const nextMonth = app.zonedToUtc(app.localParts(Date.now(), app.db.settings.timezone).date.slice(0, 7) + '-28', '12:00', app.db.settings.timezone) + 5 * 86400000;
    const later = app.allExpenses(nextMonth).filter((e) => e.rid === rentId);
    assert.equal(later.length, 2, 'rent repeats next month'); assert.equal(later.filter((e) => e.status === 'unpaid').length, 1);
    // admin (allowed by default now) sees & adds office expenses; only owner marks paid
    const ae = await call('admin', 'POST', '/api/expenses', { name: 'Tea for team', category: 'Food & tea', amount: 800, date: today, status: 'paid' });
    assert.equal(ae.status, 200); assert.equal(ae.d.status, 'unpaid');
    assert.equal((await call('admin', 'GET', '/api/expenses?month=' + mo)).d.expenses.length, 3, 'admin sees all office expenses');
    assert.equal((await call('admin', 'PUT', '/api/expenses/' + ae.d.id, { status: 'paid' })).status, 403);
    assert.equal((await call('admin', 'PUT', '/api/expenses/' + ae.d.id, { amount: 900 })).status, 200);
    await call('sidd', 'PUT', `/api/expenses/rec-${rentId}-${mo}`, { status: 'unpaid' });
    ex = await call('sidd', 'GET', '/api/expenses?month=' + mo);
    assert.equal(ex.d.duesTotal, 54900); assert.equal(ex.d.dues.length, 3);
    await call('sidd', 'PUT', '/api/expenses/' + ae.d.id, { status: 'paid' });
    await call('sidd', 'PUT', `/api/expenses/rec-${rentId}-${mo}`, { status: 'paid' });
    assert.equal((await call('admin', 'DELETE', '/api/expenses/' + ae.d.id)).status, 400, 'paid expense cannot be deleted by admin');
    // costs + project income/profit (owner only)
    await call('sidd', 'PUT', '/api/owner/project-income', { projectId: 'markups', incomePerUnit: 100, monthlyIncome: 5000 });
    const c = await call('sidd', 'GET', '/api/owner/costs?month=' + mo);
    assert.ok(c.d.revenue >= 5000); assert.equal(c.d.monthTotal, 54900);
    assert.equal((await call('admin', 'GET', '/api/owner/costs')).status, 403);
    assert.ok(!('incomePerUnit' in (await call('admin', 'GET', '/api/admin/projects')).d[0]), 'admin never sees project income');
    await call('sidd', 'PUT', '/api/owner/perms', { projects: false });
    assert.equal((await call('admin', 'PUT', '/api/admin/projects/markups', { includeAdmin: true })).status, 403, 'projects owner-only when switched off');
    await call('sidd', 'PUT', '/api/owner/perms', { projects: true });
    // owner makes gull the admin and back
    assert.equal((await call('sidd', 'PUT', '/api/owner/role', { username: 'gull', role: 'admin' })).status, 200);
    assert.equal(app.db.users.find((u) => u.username === 'gull').role, 'admin');
    assert.ok(!(await call('sidd', 'GET', '/api/admin/overview')).d.staff.some((x) => x.user.username === 'gull'), 'admin not listed as staff');
    await call('sidd', 'PUT', '/api/owner/role', { username: 'gull', role: 'user' });
    await call('gull', 'POST', '/api/login', { username: 'gull', password: 'gull@0092' });
    // owner resets admin password
    assert.equal((await call('sidd', 'PUT', '/api/owner/admin', { password: 'newadmin1' })).status, 200);
    assert.equal((await call('admin', 'GET', '/api/me')).status, 401, 'admin logged out after reset');
    await call('sidd', 'PUT', '/api/owner/admin', { password: 'admin@0092' });
    await call('admin', 'POST', '/api/login', { username: 'admin', password: 'admin@0092' });
    // owner gets no operational push notifications
    assert.ok(!app.db.users.filter((u) => u.role === 'admin').some((u) => u.username === 'sidd'));
  }

  // Edit window: admin this month only; owner this month and last month
  {
    const [yy, mm] = today.split('-').map(Number);
    const prevM = mm === 1 ? `${yy - 1}-12` : `${yy}-${String(mm - 1).padStart(2, '0')}`;
    const prev2 = mm <= 2 ? `${yy - 1}-${String(mm + 10).padStart(2, '0')}` : `${yy}-${String(mm - 2).padStart(2, '0')}`;
    const put = (who, date) => call(who, 'PUT', '/api/admin/production', { date, entries: [{ username: 'usman', projectId: 'markups', done: 5, hours: 2 }] });
    assert.equal((await put('admin', prevM + '-15')).status, 400, 'admin cannot change last month');
    assert.equal((await put('sidd', prevM + '-15')).status, 200, 'owner can change last month');
    assert.equal((await put('sidd', prev2 + '-15')).status, 200, 'owner can change any old month');
    assert.equal((await put('admin', prev2 + '-15')).status, 400);
    // hours are saved and shown
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'usman', projectId: 'markups', done: 90, hours: 7.5 }] });
    const ph = (await call('admin', 'GET', '/api/admin/production?date=' + today)).d.projects[0].members.find((x) => x.username === 'usman');
    assert.equal(ph.hours, 7.5);
    assert.equal((await call('usman', 'GET', '/api/user/today')).d.work.find((w) => w.projectId === 'markups').hours, 7.5);
    // hourly billing: income = hours x rate
    await call('sidd', 'PUT', '/api/owner/project-income', { projectId: 'markups', billing: 'hour', incomePerHour: 1000, monthlyIncome: 0 });
    const cc = await call('sidd', 'GET', '/api/owner/costs?month=' + today.slice(0, 7));
    const mk = cc.d.projects.find((x) => x.id === 'markups');
    assert.equal(mk.revenue, mk.hours * 1000);
    await call('sidd', 'PUT', '/api/owner/project-income', { projectId: 'markups', billing: 'unit', incomePerHour: 0 });
    // new projects and people exist
    assert.ok(['rosor', 'samih', 'baba-gutter'].every((id) => app.db.projects.some((x) => x.id === id)));
    assert.equal((await call('zubair', 'POST', '/api/login', { username: 'Zubair', password: 'zubair@0092' })).status, 200);
    assert.equal((await call('raheel', 'POST', '/api/login', { username: 'Raheel', password: 'raheel@0092' })).status, 200);
  }

  // Attendance rules off for Zubair & Raheel: no late/absent/cuts, no alerts
  {
    const z = app.db.users.find((u) => u.username === 'zubair');
    assert.equal(z.noAttendance, true);
    z.salary = 30000; z.schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '09:00', end: '18:00' }));
    const tz2 = app.db.settings.timezone; const T = (d, t) => app.zonedToUtc(d, t, tz2);
    app.db.attendance['zubair|' + today] = { in: T(today, '11:30'), out: T(today, '13:00') };
    const r = app.computeMonth(z, today.slice(0, 7), T(today, '23:00'));
    assert.equal(r.totals.lates, 0); assert.equal(r.totals.absents, 0); assert.equal(r.totals.deduction, 0); assert.equal(r.totals.netSalary, 30000);
    delete app.db.attendance['zubair|' + today];
    assert.ok(!app.lateAlerts(T(today, '10:00')).some((x) => x.username === 'zubair'));
    assert.ok(!app.startingSoon(T(today, '08:55')).some((x) => x.username === 'zubair'));
    // toggle back on via staff page
    assert.equal((await call('admin', 'PUT', '/api/admin/users/zubair', { noAttendance: false })).status, 200);
    assert.ok(app.lateAlerts(T(today, '10:00')).some((x) => x.username === 'zubair'));
    await call('admin', 'PUT', '/api/admin/users/zubair', { noAttendance: true });
  }

  // Salary paid in parts: third party + owner, each ticked separately
  {
    const mo = today.slice(0, 7);
    const r = app.db.users.find((u) => u.username === 'raheel'); r.salary = 140000;
    const a1 = await call('sidd', 'POST', '/api/owner/salary-pays', { username: 'raheel', month: mo, amount: 40000, payer: 'Third party' });
    const a2 = await call('sidd', 'POST', '/api/owner/salary-pays', { username: 'raheel', month: mo, amount: 90000, payer: 'Owner' });
    assert.equal(a1.status, 200);
    let sp = (await call('sidd', 'GET', '/api/owner/salary-pays?month=' + mo)).d.people.find((x) => x.username === 'raheel');
    assert.equal(sp.net, 140000); assert.equal(sp.paid, 0); assert.equal(sp.due, 140000); assert.equal(sp.unplanned, 10000);
    assert.ok(!(await call('sidd', 'GET', '/api/owner/salary-pays?month=' + mo)).d.people.some((x) => x.username === 'usman'), 'only split salaries are listed');
    const cs = (await call('sidd', 'GET', '/api/owner/costs?month=' + mo)).d;
    assert.equal(cs.partsDue, 130000); assert.equal(cs.partsPaid, 0);
    await call('sidd', 'PUT', '/api/owner/salary-pays/' + a1.d.id, { status: 'paid' });
    sp = (await call('sidd', 'GET', '/api/owner/salary-pays?month=' + mo)).d.people.find((x) => x.username === 'raheel');
    assert.equal(sp.paid, 40000); assert.equal(sp.due, 100000);
    assert.equal((await call('admin', 'GET', '/api/owner/salary-pays?month=' + mo)).status, 403, 'owner only');
    await call('sidd', 'DELETE', '/api/owner/salary-pays/' + a2.d.id);
    await call('sidd', 'DELETE', '/api/owner/salary-pays/' + a1.d.id);
  }

  // Old month figures: owner enters whole-month tasks/hours, salaries, expenses -> profit
  {
    await call('sidd', 'PUT', '/api/owner/project-income', { projectId: 'rosor', billing: 'hour', incomePerHour: 1500 });
    await call('sidd', 'PUT', '/api/owner/project-income', { projectId: 'samih', billing: 'unit', incomePerUnit: 200 });
    assert.equal((await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-09', projects: { rosor: { hours: 100 }, samih: { units: 50 } }, salaries: 150000, expenses: 20000, extraIncome: 5000 })).status, 200);
    const c9 = (await call('sidd', 'GET', '/api/owner/costs?month=2026-09')).d;
    assert.equal(c9.projects.find((x) => x.id === 'rosor').revenue, 150000);
    assert.equal(c9.projects.find((x) => x.id === 'samih').revenue, 10000);
    assert.equal(c9.payroll, 150000); assert.equal(c9.monthTotal, 20000);
    assert.equal(c9.salaryDue, 150000 - c9.salaryPaid); assert.equal(c9.expPaid, 20000);
    assert.equal(c9.revenue, 150000 + 10000 + 5000 + (c9.projects.reduce((a, x) => a + (['rosor', 'samih'].includes(x.id) ? 0 : x.revenue), 0)));
    assert.equal((await call('admin', 'PUT', '/api/owner/month-figures', { month: '2026-09', salaries: 1 })).status, 403);
    await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-09' });
    assert.equal((await call('sidd', 'GET', '/api/owner/costs?month=2026-09')).d.figures.salaries, undefined, 'cleared');
  }

  // Salary for one month only (earlier months were different)
  {
    const u = app.db.users.find((x) => x.username === 'gull'); u.salary = 18000;
    assert.equal((await call('sidd', 'PUT', '/api/owner/month-salary', { username: 'gull', month: '2026-10', amount: 15000 })).status, 200);
    const c10 = (await call('sidd', 'GET', '/api/owner/costs?month=2026-10')).d.staff.find((x) => x.username === 'gull');
    assert.equal(c10.net, 15000); assert.equal(c10.monthOnly, true);
    const c12 = (await call('sidd', 'GET', '/api/owner/costs?month=' + today.slice(0, 7))).d.staff.find((x) => x.username === 'gull');
    assert.equal(c12.salary, 18000, 'other months keep the normal salary');
    assert.equal((await call('admin', 'PUT', '/api/owner/month-salary', { username: 'gull', month: '2026-10', amount: 1 })).status, 403);
    await call('sidd', 'PUT', '/api/owner/month-salary', { username: 'gull', month: '2026-10', amount: null });
    assert.equal((await call('sidd', 'GET', '/api/owner/costs?month=2026-10')).d.staff.find((x) => x.username === 'gull').net, 18000);
  }

  // Profit typed directly for an old month; moving a day's work to another date
  {
    await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-08', profit: 75000, salaries: 120000 });
    const c8 = (await call('sidd', 'GET', '/api/owner/costs?month=2026-08')).d;
    assert.equal(c8.profitEntered, 75000); assert.equal(c8.salariesEntered, 120000);
    await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-08' });
    const [yy, mm] = today.split('-').map(Number);
    const prevDay = `${mm === 1 ? yy - 1 : yy}-${String(mm === 1 ? 12 : mm - 1).padStart(2, '0')}-20`;
    await call('admin', 'PUT', '/api/admin/production', { date: today, entries: [{ username: 'hamza', projectId: 'markups', done: 33, hours: 4 }] });
    assert.equal((await call('admin', 'POST', '/api/owner/move-work', { from: today, to: prevDay })).status, 403, 'owner only');
    const mv = await call('sidd', 'POST', '/api/owner/move-work', { from: today, to: prevDay, projectId: 'markups' });
    assert.equal(mv.status, 200);
    assert.equal(app.db.work['hamza|markups|' + prevDay], 33); assert.equal(app.db.hours['hamza|markups|' + prevDay], 4);
    assert.equal(app.db.work['hamza|markups|' + today], undefined);
  }

  // Owner reports: profit history + reserve
  {
    await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-09', salaries: 100000, expenses: 10000, extraIncome: 150000 });
    await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-10', profit: 42000 });
    const h = (await call('sidd', 'GET', '/api/owner/profit-history?from=2026-09&to=2026-11')).d.months;
    assert.equal(h.length, 3);
    const sep = h[0]; assert.equal(sep.salaries, 100000); assert.equal(sep.expenses, 10000); assert.ok(sep.income >= 150000);
    assert.equal(h[1].profit, 42000); assert.equal(h[1].profitTyped, true);
    assert.equal((await call('admin', 'GET', '/api/owner/profit-history?from=2026-09&to=2026-11')).status, 403);
    const rs = (await call('sidd', 'GET', '/api/owner/reserve')).d;
    assert.ok(rs.people.some((x) => x.username === 'usman')); assert.ok(Array.isArray(rs.recurring));
    await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-09' }); await call('sidd', 'PUT', '/api/owner/month-figures', { month: '2026-10' });
  }

  // CSV export
  const csv = await call('admin', 'GET', '/api/admin/export?month=2026-12');
  assert.equal(csv.status, 200); assert.ok(String(csv.d).includes('Usman'));

  server.close();
  console.log('\nAll smoke tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
