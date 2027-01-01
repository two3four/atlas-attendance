'use strict';
// Push notification test: node test/push.js  (uses a fake push service on localhost)
const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const crypto = require('crypto');
process.env.SKIP_COMPANY_DATA = '1'; // tests start from an empty company
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
process.env.PUSH_TEST = '1';
const app = require('../server.js');
const b64u = (b) => Buffer.from(b).toString('base64url');

(async () => {
  await app.loadDb();
  // Intercept sending: still build the real encrypted request (checks keys/payload), but don't hit the network.
  const received = [];
  const webpush = require('web-push');
  webpush.sendNotification = async (sub, payload, opts) => {
    const reqd = webpush.generateRequestDetails(sub, payload, opts);
    assert.ok(reqd.headers.Authorization.startsWith('vapid '), 'VAPID auth header');
    assert.ok(reqd.body.length > 0, 'encrypted body');
    received.push(sub.endpoint.split('/').pop());
    return { statusCode: 201 };
  };
  const fake = { address: () => ({ port: 9 }), close() {} };
  const srv = app.createServer().listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const jar = {};
  const call = async (who, method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    return { status: r.status, d: await r.json().catch(() => null) };
  };
  const subscribe = async (who) => {
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const sub = { endpoint: `http://127.0.0.1:${fake.address().port}/${who}`, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
    assert.equal((await call(who, 'POST', '/api/push/subscribe', { subscription: sub })).status, 200);
  };
  for (const [u, pw] of [['admin', 'admin@0092'], ['usman', 'usman@0092'], ['gull', 'gull@0092']]) {
    await call(u, 'POST', '/api/login', { username: u, password: pw });
    assert.equal((await call(u, 'POST', '/api/push/key')).status, 200);
    await subscribe(u);
  }
  const db = app.db; const tz = db.settings.timezone; db.settings.startDate = '2026-12-01';
  db.settings.office = { ...db.settings.office, off: true }; // location breaks have their own test (breaks.js)
  const T = (d, t) => app.zonedToUtc(d, t, tz);
  for (const n of ['usman', 'gull', 'hamza', 'siddtest']) db.users.find((x) => x.username === n).schedule = [0, 1, 2, 3, 4, 5, 6].map(() => ({ on: true, start: '22:00', end: '02:00' }));
  db.users.find((x) => x.username === 'hamza').active = false; db.users.find((x) => x.username === 'siddtest').active = false;
  // Gull is on approved leave on 18 Dec -> no notifications for her that day
  db.leaves.push({ id: 'lv1', username: 'gull', name: 'Gull', date: '2026-12-18', reason: 'x', status: 'approved', createdAt: 0 });
  const D = '2026-12-18';
  const run = async (t) => { received.length = 0; await app.runNotifications(t); await new Promise((r) => setTimeout(r, 100)); return received.slice().sort(); };
  assert.deepEqual(await run(T(D, '21:50')), ['admin', 'usman'], 'shift starts soon: usman told, admin told 10 min before (gull on leave: nothing)');
  assert.deepEqual(await run(T(D, '21:55')), [], 'no repeat');
  assert.deepEqual(await run(T(D, '22:35')), ['admin', 'usman'], 'late: usman told, admin told');
  db.attendance[`usman|${D}`] = { in: T(D, '22:40') };
  db.work[`usman|markups|${D}`] = 20;
  assert.deepEqual(await run(T(D, '23:45')), ['admin', 'usman'], 'hourly work update for usman + admin "update daily work" (65 min, no update)');
  assert.deepEqual(await run(T('2026-12-19', '00:10')), ['usman'], 'hour 2 for usman; admin not reminded again within the hour');
  assert.deepEqual(await run(T('2026-12-19', '00:50')), ['admin'], 'admin reminded again 1h later');
  assert.ok((await run(T('2026-12-19', '02:05'))).includes('usman'), 'shift ended, punch out');
  assert.deepEqual(await run(T('2026-12-19', '02:10')), [], 'not again within 15 min');
  // 10 min after the shift end the app punched usman out at the shift end, so no more "still in" alerts
  assert.equal(db.attendance[`usman|${D}`].out, T('2026-12-19', '02:00')); assert.ok(db.attendance[`usman|${D}`].autoOut, 'auto punch-out');
  const late = await run(T('2026-12-19', '03:10'));
  assert.ok(!late.includes('usman') && !late.includes('admin'), 'punched out automatically: no forgot-punch-out alerts');
  assert.ok(!late.includes('gull'), 'nothing for gull on her leave day');
  // cron endpoint needs the key
  const info = await call('admin', 'POST', '/api/admin/push/info');
  assert.ok(info.d.cronUrl.includes('/api/cron?key='));
  assert.equal((await fetch(base + '/api/cron?key=wrong')).status, 403);
  assert.equal((await fetch(base + '/api/cron?key=' + info.d.cronUrl.split('key=')[1])).status, 200);
  // leave request -> admin; decision -> staff
  received.length = 0;
  const today = app.localParts(Date.now(), tz).date;
  const lv = await call('usman', 'POST', '/api/user/leaves', { date: today, reason: 'Doctor' });
  await call('admin', 'POST', `/api/admin/leaves/${lv.d.leave.id}`, { status: 'approved' });
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(received.sort(), ['admin', 'usman']);
  srv.close(); fake.close();
  console.log('Push notification tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
