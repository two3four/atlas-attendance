'use strict';
// End-to-end smoke test: node test/smoke.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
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

  // Admin sets shift + salary
  assert.equal((await call('admin', 'PUT', '/api/admin/users/usman', { shiftStart: '09:00', shiftEnd: '18:00', salary: 60000 })).status, 200);

  // Punch in / out
  assert.equal((await call('usman', 'POST', '/api/user/punch-in')).status, 200);
  assert.equal((await call('usman', 'POST', '/api/user/punch-in')).status, 400, 'no double punch in');
  assert.equal((await call('usman', 'POST', '/api/user/punch-out')).status, 200);
  assert.equal((await call('usman', 'POST', '/api/user/punch-out')).status, 400);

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
  h.salary = 30000; db.settings.startDate = '2026-12-01'; db.settings.weeklyOff = [0, 6];
  for (const k of Object.keys(db.attendance)) if (k.startsWith('hamza|')) delete db.attendance[k];
  db.leaves = db.leaves.filter((l) => l.username !== 'hamza');
  const tz = db.settings.timezone;
  const punch = (date, inT, outT = '18:00') => { db.attendance[`hamza|${date}`] = { in: app.zonedToUtc(date, inT, tz), out: app.zonedToUtc(date, outT, tz) }; };
  // Dec 2026: 1 Tue ... working days through Dec 11 (Fri)
  punch('2026-12-01', '09:00');           // on time
  punch('2026-12-02', '09:20');           // late 1
  punch('2026-12-03', '09:10');           // late 2
  punch('2026-12-04', '09:30');           // late 3
  punch('2026-12-07', '09:05');           // late 4 -> half day
  // 12-08 leave 1, 12-09 leave 2, 12-10 leave 3 (over quota -> absent), 12-11 nothing -> absent
  for (const d of ['2026-12-08', '2026-12-09', '2026-12-10']) db.leaves.push({ id: 'x' + d.slice(-2), username: 'hamza', date: d, reason: 'r', status: 'approved', createdAt: 0 });
  const nowTs = app.zonedToUtc('2026-12-12', '12:00', tz); // Saturday
  const r = app.computeMonth(h, '2026-12', nowTs);
  const t = r.totals;
  console.log(r.days.filter((d) => d.status !== 'upcoming').map((d) => `${d.date} ${d.status}`).join('\n'));
  assert.equal(t.lates, 4);
  assert.equal(t.lateHalfDays, 1);
  assert.equal(t.paidLeaves, 2);
  assert.equal(t.unpaidLeaves, 1);
  assert.equal(t.absents, 2);
  assert.equal(r.perDay, 1000);
  assert.equal(t.deduction, 2500);
  assert.equal(t.netSalary, 27500);

  // Night shift: 21:00-06:00, punch in at 00:30 belongs to previous date and is late
  h.shiftStart = '21:00'; h.shiftEnd = '06:00';
  db.attendance['hamza|2026-12-01'] = { in: app.zonedToUtc('2026-12-02', '00:30', tz), out: app.zonedToUtc('2026-12-02', '06:00', tz) };
  const r2 = app.computeMonth(h, '2026-12', nowTs);
  assert.equal(r2.days[0].lateMinutes, 210);

  // CSV export
  const csv = await call('admin', 'GET', '/api/admin/export?month=2026-12');
  assert.equal(csv.status, 200); assert.ok(String(csv.d).includes('Usman'));

  server.close();
  console.log('\nAll smoke tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
