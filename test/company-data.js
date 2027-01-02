'use strict';
// Checks the one-time company figures (salaries, monthly expenses, overdue) are applied once.
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'co-'));
const app = require('../server.js');
(async () => {
  await app.loadDb();
  const db = app.db; const sal = Object.fromEntries(db.users.map((u) => [u.username, u.salary]));
  assert.deepEqual([sal.hamza, sal.zubair, sal.usman, sal.gull, sal.raheel], [11000, 35000, 12000, 18000, 130000]);
  assert.equal(db.salaryMonth['zubair|2026-12'], 31000, 'Zubair: December keeps 31,000 (35,000 from January 2027)');
  assert.deepEqual(db.salaryPays['zubair|2027-01'].map((x) => [x.amount, x.status]), [[35000, 'paid']]);
  assert.deepEqual(db.salaryPays['raheel|2027-01'].map((x) => [x.amount, x.payer, x.status]), [[40000, 'Dispatch (third party)', 'due'], [90000, 'Owner', 'paid']]);
  assert.equal(db.salaryMonth['hamza|2026-11'], 7333, 'November keeps the old salary'); assert.equal(db.salaryMonth['hamza|2026-12'], undefined, 'December uses 11,000');
  const dsp = db.projects.find((x) => /dispatch/i.test(x.name));
  assert.ok(dsp && dsp.monthlyIncome === 40000 && dsp.valuePerHour === 416, 'Dispatch 40k / 416 per hour');
  assert.deepEqual(db.autoHours[0].split, { hamza: 0.5, raheel: 0.5 }); assert.equal(db.autoHours[0].hoursPerDay, 12); assert.equal(db.autoHours[0].monthlyHours, 96);
  assert.ok(db.users.find((u) => u.username === 'hamza').projects.some((a2) => a2.projectId === dsp.id), 'Hamza on Dispatch');
  { const hs = db.users.find((u) => u.username === 'hamza').schedule; const mins = hs.map((d) => (((Number(d.end.slice(0, 2)) * 60 + Number(d.end.slice(3))) - (Number(d.start.slice(0, 2)) * 60 + Number(d.start.slice(3))) + 1440) % 1440) || 1440);
    assert.deepEqual(mins, [420, 120, 120, 120, 120, 120, 720], 'Hamza: Sun 7 h, Mon–Fri 2 h, Sat 12 h'); }
  { const a5 = db.attendance['hamza|2026-12-05'], a6 = db.attendance['hamza|2026-12-06'];
    assert.equal((a5.out - a5.in) / 36e5, 12); assert.equal((a6.out - a6.in) / 36e5, 7); assert.equal(a5.override, 'present'); }
  { const al = db.users.find((u) => u.username === 'aliakbar');
    assert.ok(al && al.name === 'Ali Akbar' && al.salary === 25000 && db.salaryMonth['aliakbar|2026-12'] == null && al.breakMinutes === 30 && al.noOutReminder && al.preShiftMinutes === 10);
    assert.deepEqual(al.schedule.map((d) => d.on), [true, true, true, true, true, true, true]); assert.equal(al.schedule[1].start, '17:00'); assert.ok(al.anyTime);
    const hr0 = al.hourly; delete al.hourly; // salary rules below (proration, raise) – hourly pay is checked separately
    assert.equal(app.computeMonth(al, '2026-12').totals.salary, 15441.18, 'Dec (1 Dec – 3 Jan, 34 days): 25,000 × 21/34 days');
    assert.equal(al.salary, 25000); assert.deepEqual({ s: al.pendingRaise.salary, f: al.pendingRaise.from }, { s: 30000, f: '2027-01-13' });
    assert.equal(app.computeMonth(al, '2027-01').totals.salary, 25000, 'not approved: stays 25k');
    // approval: from 13 Jan at 30k -> Jan (Mon 4 – Sun 31 Jan) = 9 days at 25k + 19 days at 30k
    al.pastSalaries = [{ before: '2027-01-13', salary: 25000 }]; al.salary = 30000;
    assert.equal(app.computeMonth(al, '2027-01').totals.salary, Math.round(((9 * 25000 + 19 * 30000) / 28) * 100) / 100);
    assert.equal(app.computeMonth(al, '2027-02').totals.salary, 30000);
    assert.equal(app.computeMonth(al, '2026-12').totals.salary, 15441.18, 'December unchanged');
    al.salary = 25000; delete al.pastSalaries; al.hourly = hr0;
    assert.ok(require('crypto').scryptSync('aliakbar@0092', al.salt, 64).toString('hex') === al.hash, 'password');
    assert.ok(al.projects.length === 1 && /dispatch/i.test(db.projects.find((p2) => p2.id === al.projects[0].projectId).name), 'Dispatch only'); }
  { const ro = db.projects.find((p2) => p2.id === 'rosor');
    assert.equal(app.hourRateOn(ro, '2026-12-13'), 2430); assert.equal(app.hourRateOn(ro, '2026-12-14'), 2916); assert.equal(app.hourRateOn(ro, '2027-01-05'), 2916);
    db.hours['zubair|rosor|2026-12-13'] = 2; db.hours['zubair|rosor|2026-12-14'] = 3;
    assert.equal(app.db.users.find((u) => u.username === "gull").anyLocation, true, "Gull can punch in from anywhere");
    assert.equal(app.hourIncome(ro, ['zubair'], '2026-12'), 2 * 2430 + 3 * 2916, 'each day at its own rate');
    { const da = app.db.projects.find((x) => x.id === "dispatch-ali"); assert.equal(da.monthlyIncome, 100000); assert.equal(da.billing, "hour");
      const al2 = app.db.users.find((u) => u.username === "aliakbar"); assert.deepEqual(al2.projects.map((a) => a.projectId), ["dispatch-ali"], "Ali on his own dispatch project");
      assert.equal(app.db.projects.find((x) => x.id === "dispatch").monthlyIncome, 40000, "weekend dispatch stays 40k"); }
    { const da = app.db.projects.find((x) => x.id === "dispatch-ali"); assert.equal(da.incomeFrom, "2027-01");
      const all = app.db.projects;
      const rev = (mo) => all.reduce((a, pr) => a + app.projectRevenue(pr, mo).expected, 0);
      assert.equal(app.projectRevenue(da, "2026-12").fixed, 0, "Ali's 1 lakh not in December"); assert.equal(app.projectRevenue(da, "2027-01").fixed, 100000, "from January");
      assert.equal(app.projectRevenue(all.find((x) => x.id === "dispatch"), "2026-03").fixed, 0, "no fixed income before the app's first month"); void rev; }
    { const g = app.db.profitGoal; assert.deepEqual([g.yearly, g.monthly, g.startMonth], [13000000, 1083333, "2027-01"], "2027 goal 1.3 crore");
      const mkp = app.db.projects.find((x) => x.id === "markups"), r0 = mkp.incomePerUnit; mkp.incomePerUnit = 340;
      const t = app.projectTargets({ month: "2027-01", projects: [], daysSoFar: 0, daysInMonth: 31 }, g.monthly);
      assert.equal(t.rows.find((x) => x.id === "rosor").qty, 150, "Rosor 150 h a month"); assert.equal(app.db.profitGoal.caps.rosor, 150); assert.ok(app.db.profitGoal.clientDriven.samih); assert.equal(t.rows.find((x) => x.id === "samih").qty, 172); assert.equal(t.rows.find((x) => x.id === "baba-gutter").qty, 68);
      assert.ok(t.markups.cover * 340 >= t.salaries && (t.markups.cover - 1) * 340 < t.salaries, "Markups covers every salary");
      assert.ok(t.profit >= g.monthly, "targets reach the monthly goal");
      // a much bigger goal: Markups first up to what it can do (749), then the others up to their best month, the rest is short
      const big = app.projectTargets({ month: "2027-01", projects: [], daysSoFar: 0, daysInMonth: 28 }, 3000000);
      const bm = big.rows.find((x) => x.id === "markups"), br = big.rows.find((x) => x.id === "rosor");
      assert.equal(bm.qty, 740, "Markups pushed to its most: best day 37 × 20 working days in Jan 2027"); assert.equal(app.db.profitGoal.daily.markups, 37); assert.equal(br.qty, 150, "Rosor never above 150 h"); assert.equal(big.rows.find((x) => x.id === "samih").qty, 172, "Samih (client work) never pushed");
      assert.ok(big.shortfall > 0, "what even full capacity cannot reach is shown as short");
      // mid-month Samih gets less client work (20 h in 10 of 28 days → ~56 h): his target follows it and Markups takes the gap
      const pvMid = { month: "2027-01", daysSoFar: 10, daysInMonth: 28, projects: [{ id: "samih", income: 0, people: [{ work: [{ qty: 20 }] }] }] };
      const mid = app.projectTargets(pvMid, g.monthly), ms = mid.rows.find((x) => x.id === "samih"), mm = mid.rows.find((x) => x.id === "markups");
      assert.equal(ms.qty, 56); assert.deepEqual(ms.clientNote, { normal: 172, pace: 56 });
      assert.ok(mm.qty > t.rows.find((x) => x.id === "markups").qty, "Markups target goes up to cover Samih's gap");
      // Markups coverage: times with nobody on a Markups shift, and 3+ at once
      const cv = app.markupsCoverage("markups"); assert.ok(Array.isArray(cv.gaps) && Array.isArray(cv.crowded) && cv.people > 0);
      mkp.incomePerUnit = r0; }
    { // Raheel's management credit: Rs 15,000 of Ali's dispatch value from Jan 2027, salaries unchanged
      const c = app.db.mgmtCredits.find((x) => x.username === "raheel"); assert.equal(c.amount, 15000); assert.equal(c.projectId, "dispatch-ali");
      const t0 = Date.UTC(2027, 0, 20); app.db.hours["aliakbar|dispatch-ali|2027-01-05"] = 100;
      const mv = app.memberValues("2027-01", t0), ra = mv.rows.find((x) => x.username === "raheel"), al = mv.rows.find((x) => x.username === "aliakbar");
      const m = ra.projects.find((x) => x.mgmt); assert.equal(m.value, 15000);
      assert.ok(Math.abs(al.projects.find((x) => x.id === "dispatch-ali").value - (100 * 416.67 - 15000)) < 1, "taken from Ali's dispatch value");
      const pv = app.projectValues("2027-01", t0, true), pa = pv.projects.find((x) => x.id === "dispatch-ali");
      assert.equal(pa.people.find((x) => x.username === "raheel").salaryFull, 0, "no Raheel salary moved to Ali's project");
      delete app.db.hours["aliakbar|dispatch-ali|2027-01-05"];
    }
    { // ROI push list: below 300% → extra work in their own units
      const rp = app.roiPush("2026-12", Date.UTC(2026, 11, 20)); assert.equal(rp.target, 3);
      for (const x of rp.rows) { assert.equal(x.need, Math.round(x.salary * 4 * 100) / 100); if (!x.ok && x.rate) assert.ok(Math.abs(x.extra * x.rate - x.gap) <= x.rate); }
    }
    { // Ali: any day, any time, paid for every hour, no cuts, no cap
      const al2 = app.db.users.find((u) => u.username === "aliakbar"), tz = app.db.settings.timezone;
      assert.ok(al2.anyTime && al2.hourly.noCap); assert.ok(al2.schedule.every((d) => d.on && d.start === "17:00" && d.end === "05:00"));
      const saved = { ...app.db.attendance };
      for (const k of Object.keys(app.db.attendance)) if (k.startsWith("aliakbar|2027-02")) delete app.db.attendance[k];
      // Feb 2027 (Mon 1 Feb – Sun 28 Feb): Sat 6 Feb 17:00–05:00, and 25 nights of 12 h (300 h – above 240)
      for (let d = 1; d <= 25; d++) { const date = `2027-02-${String(d).padStart(2, "0")}`; app.db.attendance[`aliakbar|${date}`] = { in: app.zonedToUtc(date, "17:00", tz), out: app.zonedToUtc(date, "17:00", tz) + 12 * 3600000 }; }
      const cm = app.computeMonth(al2, "2027-02", Date.UTC(2027, 2, 5));
      assert.equal(cm.totals.deduction, 0); assert.equal(cm.totals.lates, 0); assert.equal(cm.totals.absents, 0);
      assert.equal(cm.totals.hourPay.hours, 287.5, "12 h nights minus the 30 min break"); assert.ok(!cm.totals.hourPay.capped);
      assert.ok(Math.abs(cm.totals.netSalary - 287.5 * cm.totals.hourPay.rate) < 1, "every hour paid, above the monthly hours too");
      // forgotten punch-out: closed after 12 hours
      const k = "aliakbar|2027-02-26"; const tin = app.zonedToUtc("2027-02-26", "17:00", tz); app.db.attendance[k] = { in: tin, out: null };
      app.autoPunchOut(tin + 11 * 3600000); assert.equal(app.db.attendance[k].out, null);
      app.autoPunchOut(tin + 12.5 * 3600000); assert.equal(app.db.attendance[k].out, tin + 12 * 3600000);
      // a punch longer than 12 h counts as 12 h; an old forgotten punch (days ago) is closed at 12 h too
      app.db.attendance["aliakbar|2027-02-27"] = { in: app.zonedToUtc("2027-02-27", "17:00", tz), out: app.zonedToUtc("2027-02-28", "11:00", tz) };
      const d27 = app.computeMonth(al2, "2027-02", Date.UTC(2027, 2, 5)).days.find((x) => x.date === "2027-02-27"); assert.equal(d27.workedMinutes, 12 * 60 - 30);
      const old = "aliakbar|2027-02-20"; const t20 = app.db.attendance[old].in; app.db.attendance[old].out = null;
      app.autoPunchOut(t20 + 9 * 24 * 3600000); assert.equal(app.db.attendance[old].out, t20 + 12 * 3600000);
      app.db.attendance = saved;
    }
    { // English trainer: owner, admin, Ali and Raheel only; starter dialogues
      const T = app.db.trainer; assert.ok(T.dialogues.length >= 7); assert.deepEqual(T.users, ["aliakbar", "raheel"]);
      assert.ok(["insurance", "driver", "client"].every((k) => T.dialogues.some((d) => d.party === k)));
    }
    { // admin's daily work plan: Mon 4 Jan 2027 – card data, 6 PM push, next-morning summary
      const mkp2 = app.db.projects.find((x) => x.id === "markups"), r1 = mkp2.incomePerUnit; mkp2.incomePerUnit = 340;
      const tz = app.db.settings.timezone, six = app.zonedToUtc("2027-01-04", "18:30", tz);
      const wp = app.workPlan(six); assert.equal(wp.month, "2027-01");
      const wm = wp.rows.find((x) => x.id === "markups"); assert.ok(wm && wm.needPerDay > 0 && wm.target >= 668, "Markups in the plan");
      assert.ok(!wp.rows.some((x) => "income" in x || "rate" in x), "no money in the admin plan");
      app.db.pushLog = app.db.pushLog || {};
      await app.planNotifications(app.zonedToUtc("2027-01-04", "17:00", tz)); assert.ok(!app.db.pushLog["plan|2027-01-04"], "not before 6 PM");
      await app.planNotifications(six); assert.ok(app.db.pushLog["plan|2027-01-04"], "plan sent at 6 PM"); assert.ok(app.db.planDay["2027-01-04"].length);
      await app.planNotifications(app.zonedToUtc("2027-01-05", "09:00", tz)); assert.ok(app.db.pushLog["plansum|2027-01-04"], "morning summary");
      await app.planNotifications(app.zonedToUtc("2027-01-09", "18:30", tz)); assert.ok(!app.db.pushLog["plan|2027-01-09"], "no plan on Saturday");
      mkp2.incomePerUnit = r1;
    }
    { const ro = app.db.projects.find((x) => x.id === "rosor"); assert.deepEqual(ro.prepaid.map((x) => [x.from, x.to, x.hours]), [["2026-12-27", "2027-01-02", 35]]);
      assert.equal(app.projectRevenue(ro, "2026-12").prepaidHours, 35, "whole prepaid week is in December (Dec runs to Sun 3 Jan)"); assert.equal(app.projectRevenue(ro, "2027-01").prepaidHours, 0);
      const zub = app.db.users.find((u) => ro && (u.projects || []).some((x) => x.projectId === "rosor"));
      if (zub) { const before = app.projectRevenue(ro, "2026-12").revenue; app.db.hours[`${zub.username}|rosor|2026-12-28`] = 9; assert.equal(app.projectRevenue(ro, "2026-12").revenue, before, "logged hours in a prepaid week add nothing"); delete app.db.hours[`${zub.username}|rosor|2026-12-28`]; } }
    assert.deepEqual(app.db.users.find((u) => u.username === "aliakbar").hourly, { hoursPerMonth: 240, noCap: true }, "Ali paid for every hour");
    { const mo = app.localParts(Date.now(), app.db.settings.timezone).date.slice(0, 7); const parts = app.db.salaryPays[`raheel|${mo}`] || []; assert.ok(parts.some((x) => x.amount === 40000 && /dispatch/i.test(x.payer) && x.dueDate && x.dueDate.endsWith("-15") && x.dueDate.slice(0, 7) > mo), "dispatch 40k due on the 15th of next month"); assert.ok(parts.some((x) => x.amount === 90000 && x.payer === "Owner"), "owner pays 90k"); const ids = parts.map((x) => x.id).join(); app.fillSalaryPlans(app.db); assert.equal((app.db.salaryPays[`raheel|${mo}`] || []).map((x) => x.id).join(), ids, "same parts on every load"); }
    assert.deepEqual(app.db.markupsBonus, { mode: "each", amount: 50 }, "Rs 50 per markup above target");
    assert.ok(["2026-12-24", "2026-12-25"].every((d) => app.db.settings.holidays.some((h) => h.date === d)), "24-25 Dec are holidays");
    delete db.hours['zubair|rosor|2026-12-13']; delete db.hours['zubair|rosor|2026-12-14']; }
  for (const un of ['usman', 'gull', 'hamza']) assert.ok(db.users.find((u) => u.username === un).minuteCut, un + ' short time cut on');
  const all = app.allExpenses();
  assert.equal(all.find((e) => e.name === 'Previous overdue').amount, 82510);
  assert.deepEqual(db.recurring.filter((t) => !t.endMonth || t.endMonth > '2026-12').map((t) => [t.name, t.amount]), [['Internet', 6700]], 'from January 2027 only Internet – rent / milk are paid by Raheel (I owe)');
  { const ra = db.iowe.find((x) => x.username === 'raheel'); assert.equal(ra.spent[0].amount, 56160); assert.equal(ra.plan.amount, 10000); }
  const mo = app.localParts(Date.now(), db.settings.timezone).date.slice(0, 7);
  assert.deepEqual(db.salaryPays[`raheel|${mo}`].map((x) => [x.amount, x.payer, x.status]), [[40000, 'Dispatch (third party)', 'due'], [90000, 'Owner', mo === '2027-01' ? 'paid' : 'due']]); // January 2027: the owner's part was paid
  const spR = app.salaryPayments(mo).find((x) => x.username === 'raheel');
  assert.equal(spR.net, 130000); assert.equal(spR.unplanned, 0, '40k + 90k covers it');
  // owner changes a salary later -> not overwritten on the next load
  db.users.find((u) => u.username === 'usman').salary = 15000;
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'db.json'), JSON.stringify(db));
  delete require.cache[require.resolve('../server.js')];
  const app2 = require('../server.js'); await app2.loadDb();
  assert.equal(app2.db.users.find((u) => u.username === 'usman').salary, 15000);
  assert.equal(app2.db.recurring.length, 1, 'no duplicates (rent / milk not added back)'); assert.equal(app2.db.iowe.length, 1, 'I owe not added twice');
  { const mk = app2.db.projects.find((x) => x.id === 'markups'), tg = (un) => app2.db.users.find((u) => u.username === un).projects.find((x) => x.projectId === 'markups');
    assert.deepEqual(['gull', 'usman', 'hamza'].map((un) => [tg(un).personTarget, tg(un).personUnlock]), [[175, 200], [150, 175], [125, 150]], 'markups targets by salary');
    assert.equal(mk.perPerson.goal, 700); assert.equal(mk.perPerson.must, 625); }
  console.log('Company data tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
