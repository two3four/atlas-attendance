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
  for (const [u, pw] of [['admin', 'admin@0092'], ['usman', 'usman@0092'], ['gull', 'gull@0092']]) assert.equal((await call(u, 'POST', '/api/login', { username: u, password: pw })).status, 200);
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
  const me = r.d.me; const ids = me.badges.map((b) => b.id);
  assert.equal(me.streak, days, 'every working day on target');
  for (const id of ['first_target', 'fire5', 'fire10', 'fire20', 'over150', 'pb', 'c100', 'c200', 'c300', 'teamgoal', 'star']) assert.ok(ids.includes(id), 'has ' + id);
  assert.ok(!ids.includes('ontime') && !ids.includes('teamplayer'), 'no attendance / shared work -> not earned');
  assert.equal(me.bestDay, 16); assert.ok(me.newest);
  assert.ok(!r.d.board.some((x) => x.username === 'gull'), 'people without a project are not on the board'); assert.equal(r.d.catalog.length, 15);
  // a missed day breaks the streak
  db.work[`usman|markups|${addDays(today, -1)}`] = 2;
  const r2 = (await call('gull', 'GET', '/api/achievements')).d;
  assert.equal(r2.board.find((x) => x.username === 'usman').streak, 0, 'yesterday missed');
  assert.ok(r2.board.find((x) => x.username === 'usman').bestStreak >= days - 1, 'best streak kept');
  assert.ok(ms < 3000, `fast enough (${ms} ms)`);
  srv.close();
  console.log(`Achievement tests passed ✔ (${ms} ms)`);
})().catch((e) => { console.error(e); process.exit(1); });
