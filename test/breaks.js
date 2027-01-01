'use strict';
// ☕ automatic breaks: node test/breaks.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.SKIP_COMPANY_DATA = '1';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'att-'));
const realNow = Date.now;
let T = null; Date.now = () => (T == null ? realNow() : T);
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
  for (const n of ['usman', 'gull']) assert.equal((await call(n, 'POST', '/api/login', { username: n, password: `${n}@0092` })).status, 200, n);
  await call('admin', 'POST', '/api/login', { username: 'admin', password: 'admin@0092' });
  const sched = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '09:00', end: '18:00' }));
  for (const n of ['usman', 'gull']) assert.equal((await call('admin', 'PUT', '/api/admin/users/' + n, { schedule: sched })).status, 200);
  const o = app.db.settings.office; assert.equal(o.radiusM, 50);
  const at = { lat: o.lat, lng: o.lng, accuracy: 10 }, away = { lat: o.lat + 0.003, lng: o.lng, accuracy: 10 }; // ~330 m away
  // 10:00 Pakistan time today
  const day = new Date(realNow() + 5 * 3600000).toISOString().slice(0, 10);
  const t0 = Date.parse(day + 'T05:00:00Z'); T = t0;
  app.db.users.find((u) => u.username === 'gull').anyLocation = true;
  assert.equal((await call('usman', 'POST', '/api/user/punch-in', at)).status, 200);
  assert.equal((await call('gull', 'POST', '/api/user/punch-in', away)).status, 200, 'Gull from anywhere');
  let td = (await call('usman', 'GET', '/api/user/today')).d; assert.equal(td.breakWatch, true); assert.equal(td.onBreak, null);
  assert.equal((await call('gull', 'GET', '/api/user/today')).d.breakWatch, false, 'not on Gull');
  assert.equal((await call('gull', 'POST', '/api/user/where', away)).d.state, 'off');
  // one reading outside: not yet; second 2 min later: break from the first
  T = t0 + 3600000; let r = (await call('usman', 'POST', '/api/user/where', away)).d; assert.equal(r.state, 'work');
  T += 120000; r = (await call('usman', 'POST', '/api/user/where', away)).d; assert.equal(r.state, 'break'); assert.equal(r.since, t0 + 3600000); assert.ok(r.changed);
  // rough GPS changes nothing
  T += 60000; assert.equal((await call('usman', 'POST', '/api/user/where', { ...at, accuracy: 900 })).d.state, 'break');
  // back after 20 min → on work
  T = t0 + 3600000 + 20 * 60000; r = (await call('usman', 'POST', '/api/user/where', at)).d; assert.equal(r.state, 'work'); assert.ok(r.changed);
  // second break, over 1 hour → punched out at the break start
  const b2 = t0 + 3 * 3600000; T = b2; await call('usman', 'POST', '/api/user/where', away); T += 100000; await call('usman', 'POST', '/api/user/where', away);
  T = b2 + 65 * 60000; await app.breakWatch(T);
  const k = 'usman|' + day; assert.equal(app.db.attendance[k].out, b2, 'punch-out time = break start');
  td = (await call('usman', 'GET', '/api/user/today')).d; assert.equal(td.canPunchIn, true); assert.ok(td.breakOut); assert.equal(td.canPunchOut, false);
  // punch in again at the office: the time away becomes a break
  T = b2 + 90 * 60000; r = await call('usman', 'POST', '/api/user/punch-in', at); assert.equal(r.status, 200); assert.equal(r.d.again, true);
  assert.equal(app.db.attendance[k].in, t0, 'first punch-in kept'); assert.equal(app.db.attendance[k].out, null);
  // app closed: no location 30 min → ask; no answer 15 min → break from the ask
  T += 31 * 60000; await app.breakWatch(T); const ask = app.db.attendance[k].askAt; assert.equal(ask, T);
  T += 16 * 60000; await app.breakWatch(T); assert.equal(app.db.attendance[k].breaks.at(-1).why, 'noreply'); assert.equal(app.db.attendance[k].breaks.at(-1).from, ask);
  // opens the app at the office → on work; punch out at 18:00
  T += 60000; assert.equal((await call('usman', 'POST', '/api/user/where', at)).d.state, 'work');
  T = t0 + 8 * 3600000; assert.equal((await call('usman', 'POST', '/api/user/punch-out', at)).status, 200);
  // worked time = 8 h − breaks (20 min + 90 min + 17 min)
  let d = null;
  for (const mo of [day.slice(0, 7), new Date(Date.parse(day) - 20 * 86400000).toISOString().slice(0, 7), new Date(Date.parse(day) + 20 * 86400000).toISOString().slice(0, 7)]) {
    const mon = (await call('usman', 'GET', '/api/user/month?month=' + mo)).d; d = d || (mon.days || []).find((x) => x.date === day);
  }
  console.log(JSON.stringify(d.breaks.map((x) => [(x.from - t0) / 60000, x.to && (x.to - t0) / 60000, x.why])), d.breakMinutes, d.workedMinutes);
  assert.equal(d.breakMinutes, 20 + 90 + 17); assert.equal(d.workedMinutes, 480 - 127); assert.equal(d.breaks.length, 3); assert.ok(d.breaks[1].autoOut && d.breaks[1].again);
  console.log('breaks OK');
  server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
