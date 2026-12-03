'use strict';
// Checks the one-time company figures (salaries, monthly expenses, overdue) are applied once.
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'co-'));
const app = require('../server.js');
(async () => {
  await app.loadDb();
  const db = app.db; const sal = Object.fromEntries(db.users.map((u) => [u.username, u.salary]));
  assert.deepEqual([sal.hamza, sal.zubair, sal.usman, sal.gull, sal.raheel], [11000, 31000, 12000, 18000, 130000]);
  assert.equal(db.salaryMonth['hamza|2026-11'], 7333, 'November keeps the old salary'); assert.equal(db.salaryMonth['hamza|2026-12'], undefined, 'December uses 11,000');
  const all = app.allExpenses();
  assert.equal(all.find((e) => e.name === 'Previous overdue').amount, 82510);
  assert.deepEqual(db.recurring.map((t) => [t.name, t.amount]), [['Office rent', 6000], ['Milk', 2700], ['Internet', 7000]]);
  const mo = app.localParts(Date.now(), db.settings.timezone).date.slice(0, 7);
  assert.deepEqual(db.salaryPays[`raheel|${mo}`].map((x) => [x.amount, x.payer, x.status]), [[40000, 'Third party', 'due'], [90000, 'Owner', 'due']]);
  const spR = app.salaryPayments(mo).find((x) => x.username === 'raheel');
  assert.equal(spR.net, 130000); assert.equal(spR.unplanned, 0, '40k + 90k covers it');
  // owner changes a salary later -> not overwritten on the next load
  db.users.find((u) => u.username === 'usman').salary = 15000;
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'db.json'), JSON.stringify(db));
  delete require.cache[require.resolve('../server.js')];
  const app2 = require('../server.js'); await app2.loadDb();
  assert.equal(app2.db.users.find((u) => u.username === 'usman').salary, 15000);
  assert.equal(app2.db.recurring.length, 3, 'no duplicates');
  console.log('Company data tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
