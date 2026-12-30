'use strict';
// Late insights for the owner: node test/late-insights.js
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.SKIP_COMPANY_DATA = '1';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'late-'));
const app = require('../server.js');
(async () => {
  await app.loadDb();
  const db = app.db; db.settings.startDate = '2020-01-01'; db.settings.graceMinutes = 0;
  const gull = db.users.find((u) => u.username === 'gull');
  gull.schedule = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ on: i >= 1 && i <= 5, start: '09:00', end: '17:00' }));
  gull.startDate = null;
  // March 2030: Fri 1. Late 7 min every weekday, but 40 min late every Monday
  for (let d = 1; d <= 29; d++) {
    const date = `2030-03-${String(d).padStart(2, '0')}`; const wd = new Date(date + 'T12:00:00Z').getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const late = wd === 1 ? 40 : 7;
    const inT = app.zonedToUtc(date, '09:00', db.settings.timezone) + late * 60000;
    db.attendance[`gull|${date}`] = { in: inT, out: app.zonedToUtc(date, '17:00', db.settings.timezone) };
  }
  const r = app.lateInsights('2030-03', Date.UTC(2030, 3, 5));
  const g = r.people.find((p) => p.username === 'gull');
  assert.equal(g.came, 20, "March 2030 work month = Mon 4 – Sun 31 Mar"); assert.equal(g.lates, 20); assert.equal(g.median, 7); assert.equal(g.max, 40);
  assert.equal(g.byDay.find((x) => x.day === 'Mon').minutes, 40 * 4);
  assert.ok(g.tips.some((t) => t.k === 'small'), 'small habitual lateness spotted');
  assert.ok(g.tips.some((t) => t.k === 'big'), 'big lates spotted');
  assert.ok(g.tips.some((t) => t.k === 'limit'), 'late limit spotted');
  assert.ok(!r.people.some((p) => p.username === 'admin'), 'admins not listed');
  // lates over the limit cut 1 hour of pay (from Dec 2026), not a half day
  const m = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5));
  const lim = db.settings.lateLimit;
  assert.equal(m.totals.lateHours, 20 - lim); assert.equal(m.totals.lateHalfDays, 0); assert.equal(m.totals.halfDays, 0);
  const d4 = m.days.filter((d) => d.status === 'late_hour')[0];
  const perDay = m.perDay; assert.ok(Math.abs(d4.deduction - perDay / 8) < 0.02, 'one hour = a day\'s pay ÷ 8 shift hours');
  // with the short-time cut: the hour at the hourly rate, plus the minutes late
  gull.minuteCut = true; const m2 = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5));
  const h = m2.totals.hourlyRate; const x = m2.days.find((d) => d.status === 'late_hour' && d.lateMinutes === 7);
  assert.ok(Math.abs(x.deduction - (h + h * 7 / 60)) < 0.05, 'hour + 7 minutes');
  // November 2026 (before the change) still uses half days
  for (let d = 2; d <= 6; d++) { const date = `2026-11-0${d}`; db.attendance[`gull|${date}`] = { in: app.zonedToUtc(date, '09:30', db.settings.timezone), out: app.zonedToUtc(date, '17:00', db.settings.timezone) }; }
  const nov = app.computeMonth(gull, '2026-11', Date.UTC(2026, 11, 5));
  assert.equal(nov.totals.lateHalfDays, 5 - lim); assert.equal(nov.totals.lateHours, 0);
  // paid by the hour: salary ÷ 240 h × counted hours, no late/absent cuts, never above the salary
  const hz = db.users.find((u) => u.username === 'hamza');
  hz.schedule = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ on: i >= 1 && i <= 5, start: '17:00', end: '05:00' })); hz.breakMinutes = 30; hz.salary = 24000; hz.minuteCut = false; hz.startDate = null;
  hz.hourly = { hoursPerMonth: 240 };
  const tz = db.settings.timezone;
  db.attendance['hamza|2030-04-01'] = { in: app.zonedToUtc('2030-04-01', '17:00', tz), out: app.zonedToUtc('2030-04-02', '05:00', tz) }; // 12 h − 30 min = 11.5 h
  db.attendance['hamza|2030-04-02'] = { in: app.zonedToUtc('2030-04-02', '18:00', tz), out: app.zonedToUtc('2030-04-03', '03:00', tz) }; // late, 9 h − 30 min = 8.5 h
  const hm = app.computeMonth(hz, '2030-04', Date.UTC(2030, 3, 10));
  assert.equal(hm.totals.hourPay.rate, 100); assert.equal(hm.totals.hourPay.hours, 20);
  assert.equal(hm.totals.netSalary, 2000, '20 h × Rs 100'); assert.equal(hm.totals.deduction, 0);
  { const mv = app.memberValues ? app.memberValues('2030-04', Date.UTC(2030, 3, 10)) : null; if (mv) { const row = mv.rows.find((x) => x.username === 'hamza'); assert.equal(row.salary, 2000, 'value board: hourly pay so far, not scaled by days again'); } }
  // auto punch-out 10 min after the shift end, at the shift end
  db.attendance['hamza|2030-04-10'] = { in: app.zonedToUtc('2030-04-10', '17:02', tz) };
  assert.equal(app.autoPunchOut(app.zonedToUtc('2030-04-11', '05:05', tz)), 0, 'not before 10 min');
  assert.equal(app.autoPunchOut(app.zonedToUtc('2030-04-11', '05:11', tz)), 1);
  assert.equal(db.attendance['hamza|2030-04-10'].out, app.zonedToUtc('2030-04-11', '05:00', tz)); assert.ok(db.attendance['hamza|2030-04-10'].autoOut);
  db.attendance['hamza|2030-04-13'] = { in: app.zonedToUtc('2030-04-13', '17:00', tz) }; // Saturday = off day: left alone
  app.autoPunchOut(app.zonedToUtc('2030-04-15', '12:00', tz)); assert.ok(!db.attendance['hamza|2030-04-13'].out);
  // salary slip: don't deduct some days, waive all, bonus
  delete gull.minuteCut;
  const before = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5)).totals;
  const lateDay = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5)).days.find((d) => d.status === 'late_hour');
  db.slips = { 'gull|2030-03': { waived: [lateDay.date], bonus: 1500, bonusNote: 'markups' } };
  const sl = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5)).totals;
  assert.ok(Math.abs(sl.waived - lateDay.deduction) < 0.02); assert.ok(Math.abs(sl.deduction - (before.deduction - lateDay.deduction)) < 0.02);
  assert.ok(Math.abs(sl.netSalary - (before.netSalary + lateDay.deduction + 1500)) < 0.02, 'net = salary − deductions left + bonus');
  db.slips['gull|2030-03'].waiveAll = true;
  const sa = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5)).totals;
  assert.equal(sa.deduction, 0); assert.equal(sa.netSalary, sa.salary + 1500);
  db.slips['gull|2030-03'].extra = 1000; db.slips['gull|2030-03'].extraNote = 'Eid';
  const sx = app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 5)).totals; assert.equal(sx.netSalary, sx.salary + 2500, 'extra bonus added'); assert.equal(sx.extraNote, 'Eid');
  delete db.slips;
  // salaries count in the month they are paid: on 1 Feb 2030 everyone gets a "due" entry with January's net
  db.salaryPays = {}; db.salaryPlans = {}; gull.salary = 30000;
  app.fillMonthlySalaries(Date.UTC(2030, 3, 2));
  const gp = db.salaryPays['gull|2030-04']; assert.ok(gp && gp[0].status === 'due' && gp[0].note === 'Salary for 2030-03');
  assert.equal(gp[0].amount, app.computeMonth(gull, '2030-03', Date.UTC(2030, 3, 2)).totals.netSalary);
  const ids = gp[0].id; app.fillMonthlySalaries(Date.UTC(2030, 3, 3)); assert.equal(db.salaryPays['gull|2030-04'][0].id, ids, 'not added twice');
  assert.equal(app.salaryPayments('2030-04', Date.UTC(2030, 3, 2)).find((x) => x.username === 'gull').net, gp[0].amount, 'Feb payments = January salary');
  // work months start on a fresh Monday from Jan 2027; December 2026 runs to Sun 3 Jan
  assert.deepEqual([app.monthStart('2026-12'), app.monthEnd('2026-12')], ['2026-12-01', '2027-01-03']);
  assert.deepEqual([app.monthStart('2027-01'), app.monthEnd('2027-01')], ['2027-01-04', '2027-01-31']);
  assert.deepEqual([app.monthStart('2027-02'), app.monthEnd('2027-02')], ['2027-02-01', '2027-02-28']);
  assert.deepEqual([app.monthStart('2027-03'), app.monthEnd('2027-03')], ['2027-03-01', '2027-04-04']);
  assert.equal(app.monthOf('2027-01-02'), '2026-12'); assert.equal(app.monthOf('2027-01-04'), '2027-01'); assert.equal(app.monthOf('2026-11-30'), '2026-11');
  for (const mo of ['2027-01', '2027-05', '2027-09', '2027-12']) assert.equal(new Date(app.monthStart(mo) + 'T00:00:00Z').getUTCDay(), 1, mo + ' starts on a Monday');
  const decDays = app.computeMonth(gull, '2026-12', Date.UTC(2027, 0, 10)).days.map((d) => d.date);
  assert.equal(decDays[0], '2026-12-01'); assert.equal(decDays[decDays.length - 1], '2027-01-03');
  console.log('Late insight tests passed ✔');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
