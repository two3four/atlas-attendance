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
  assert.equal(g.came, 21); assert.equal(g.lates, 21); assert.equal(g.median, 7); assert.equal(g.max, 40);
  assert.equal(g.byDay.find((x) => x.day === 'Mon').minutes, 40 * 4);
  assert.ok(g.tips.some((t) => t.k === 'small'), 'small habitual lateness spotted');
  assert.ok(g.tips.some((t) => t.k === 'big'), 'big lates spotted');
  assert.ok(g.tips.some((t) => t.k === 'limit'), 'late limit spotted');
  assert.ok(!r.people.some((p) => p.username === 'admin'), 'admins not listed');
  console.log('Late insight tests passed ✔');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
