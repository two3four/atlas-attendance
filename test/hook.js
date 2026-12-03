'use strict';
// Messages from outside (job tracker): node test/hook.js
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.SKIP_COMPANY_DATA = '1';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hook-'));
const app = require('../server.js');
(async () => {
  await app.loadDb();
  const srv = app.createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const jar = {};
  const call = async (who, method, p, body, headers = {}) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '', ...headers }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
    return { status: r.status, d, h: r.headers };
  };
  for (const [u, pw] of [['sidd', '00920092'], ['admin', 'admin@0092'], ['gull', 'gull@0092'], ['usman', 'usman@0092']]) assert.equal((await call(u, 'POST', '/api/login', { username: u, password: pw })).status, 200);
  const msg = { user: 'Gull', job: 'Spring Run Apartments', date: '18-Nov-2026' };
  const ORIGIN = 'https://kensgs.azurewebsites.net';
  // only the owner sees / changes the settings
  assert.equal((await call('admin', 'GET', '/api/owner/hook')).status, 403);
  let h = (await call('sidd', 'GET', '/api/owner/hook')).d;
  assert.ok(h.key.length >= 20); assert.equal(h.enabled, false);
  assert.equal((await call(null, 'POST', '/api/hook/message', msg, { 'X-Atlas-Key': h.key })).status, 403, 'off by default');
  h = (await call('sidd', 'POST', '/api/owner/hook', { action: 'on' })).d; assert.equal(h.enabled, true);
  assert.equal((await call(null, 'POST', '/api/hook/message', msg, { 'X-Atlas-Key': 'wrong' })).status, 401, 'wrong key');
  assert.equal((await call(null, 'POST', '/api/hook/message', msg)).status, 401, 'no key');
  assert.equal((await call(null, 'GET', '/api/hook/message')).status, 405);
  assert.equal((await call(null, 'POST', '/api/hook/message', { user: 'Gull' }, { 'X-Atlas-Key': h.key })).status, 400, 'needs job or text');
  // CORS: preflight from the allowed site ok; another site refused
  const pre = await fetch(base + '/api/hook/message', { method: 'OPTIONS', headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-atlas-key' } });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN); assert.match(pre.headers.get('access-control-allow-headers'), /X-Atlas-Key/);
  assert.equal((await fetch(base + '/api/hook/message', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(null, 'POST', '/api/hook/message', msg, { 'X-Atlas-Key': h.key, Origin: 'https://evil.example' })).status, 403, 'other websites refused');
  // private (testing) mode: only the owner's private chat, others see nothing
  await call('sidd', 'POST', '/api/owner/hook', { action: 'private' });
  const pv = await call(null, 'POST', '/api/hook/message', { user: 'Raheel', job: 'Test Job', date: '03-Dec-2026' }, { 'X-Atlas-Key': h.key });
  assert.equal(pv.d.mode, 'private'); assert.equal(pv.d.group, 'Job tracker (only you)'); assert.equal(pv.d.notified, 1, 'only Sidd');
  assert.ok(!(await call('usman', 'GET', '/api/chat/groups')).d.groups.some((x) => x.jobsPrivate), 'staff cannot see it');
  const pg0 = (await call('sidd', 'GET', '/api/chat/groups')).d.groups.find((x) => x.jobsPrivate);
  assert.ok(pg0); assert.equal((await call('sidd', 'GET', `/api/chat/groups/${pg0.id}/jobs`)).d.people[0].count, 1);
  // Sidd approves -> today's total goes public in the AGM Group
  const ap = await call('sidd', 'POST', '/api/owner/jobs-post', { groupId: pg0.id });
  assert.equal(ap.status, 200); assert.equal(ap.d.text, '📋 Team markups today – 1');
  assert.equal((await call('admin', 'POST', '/api/owner/jobs-post', { groupId: pg0.id })).status, 403);
  h = (await call('sidd', 'POST', '/api/owner/hook', { action: 'public' })).d; assert.equal(h.mode, 'public');
  // the count includes BOTH chats (private + AGM Group), duplicates once
  await call(null, 'POST', '/api/hook/message', { user: 'Raheel', job: 'Public Job', date: '03-Dec-2026' }, { 'X-Atlas-Key': h.key });
  await call(null, 'POST', '/api/hook/message', { user: 'Raheel', job: 'Test Job', date: '03-Dec-2026' }, { 'X-Atlas-Key': h.key });
  const both = (await call('sidd', 'GET', `/api/chat/groups/${pg0.id}/jobs`)).d;
  assert.equal(both.people.find((x) => x.name === 'Raheel').count, 2, 'Test Job (private) + Public Job (AGM), duplicate Test Job once');
  // a real message from the allowed site
  const ok = await call(null, 'POST', '/api/hook/message', msg, { 'X-Atlas-Key': h.key, Origin: ORIGIN });
  assert.equal(ok.status, 200); assert.equal(ok.h.get('access-control-allow-origin'), ORIGIN);
  assert.equal(ok.d.posted, '📋 Gull – Spring Run Apartments – 18-Nov-2026'); assert.equal(ok.d.matchedUser, 'Gull'); assert.equal(ok.d.group, 'AGM Group');
  const g = (await call('usman', 'GET', '/api/chat/groups')).d.groups.find((x) => x.name === 'AGM Group');
  assert.ok(g, 'everyone sees the AGM Group');
  const last = (await call('usman', 'GET', `/api/chat/groups/${g.id}/messages`)).d.messages.pop();
  assert.equal(last.authorName, '🤖 Job tracker'); assert.deepEqual(last.mentions, ['gull']); assert.equal(last.mine, false);
  // today's job summary: duplicates (same person + job) counted once
  const before = ((await call('usman', 'GET', `/api/chat/groups/${g.id}/jobs`)).d.people.find((x) => x.name === 'Raheel') || { count: 0 }).count;
  for (const j of ['Fern Forest', 'Benson Village', 'fern forest', 'Benson  Village']) await call(null, 'POST', '/api/hook/message', { user: 'Raheel', job: j, date: '03-Dec-2026', text: 'Picked' }, { 'X-Atlas-Key': h.key });
  const js = (await call('usman', 'GET', `/api/chat/groups/${g.id}/jobs`)).d;
  const rh = js.people.find((x) => x.name === 'Raheel');
  assert.equal(rh.count - before, 2, 'Fern Forest + Benson Village, duplicates ignored'); assert.equal(js.people.find((x) => x.name === 'Gull').count, 1);
  await call(null, 'POST', '/api/hook/message', { user: 'Raymond Daive Cabasaa', job: 'Alur Apartments', date: '03-Dec-2026' }, { 'X-Atlas-Key': h.key });
  const js2 = (await call('usman', 'GET', `/api/chat/groups/${g.id}/jobs`)).d;
  assert.equal(js2.total, js.total, 'people outside our team are not counted'); assert.equal(js2.others[0].name, 'Raymond Daive Cabasaa');
  // the key cannot be used for anything else
  assert.equal((await call(null, 'GET', '/api/admin/overview', null, { 'X-Atlas-Key': h.key })).status, 401);
  // new key -> old one stops
  const old = h.key; h = (await call('sidd', 'POST', '/api/owner/hook', { action: 'regen' })).d;
  assert.notEqual(h.key, old);
  assert.equal((await call(null, 'POST', '/api/hook/message', msg, { 'X-Atlas-Key': old })).status, 401);
  // unknown user name still posts (no mention); turned off -> refused
  assert.equal((await call(null, 'POST', '/api/hook/message', { user: 'Someone', job: 'X' }, { 'X-Atlas-Key': h.key })).d.matchedUser, null);
  await call('sidd', 'POST', '/api/owner/hook', { action: 'off' });
  assert.equal((await call(null, 'POST', '/api/hook/message', msg, { 'X-Atlas-Key': h.key })).status, 403);
  // voice room: Markups people + owner/admin; hand-shake messages reach only the right person; owner can mute
  assert.equal((await call('gull', 'POST', '/api/voice/join', {})).status, 200);
  assert.equal((await call('usman', 'POST', '/api/voice/join', {})).d.people.length, 2);
  await call('gull', 'POST', '/api/voice/signal', { to: 'usman', kind: 'offer', data: { sdp: 'x' } });
  let pu = (await call('usman', 'POST', '/api/voice/poll', { muted: false })).d;
  assert.equal(pu.signals.length, 1); assert.equal(pu.signals[0].from, 'gull'); assert.equal(pu.signals[0].kind, 'offer');
  assert.equal((await call('usman', 'POST', '/api/voice/poll', {})).d.signals.length, 0, 'delivered once');
  assert.equal((await call('gull', 'POST', '/api/voice/signal', { to: 'usman', kind: 'evil', data: 1 })).status, 400);
  assert.equal((await call('gull', 'POST', '/api/voice/mute', { username: 'usman', on: true })).status, 403, 'staff cannot mute others');
  await call('sidd', 'POST', '/api/voice/mute', { username: 'usman', on: true });
  assert.equal((await call('usman', 'POST', '/api/voice/poll', {})).d.people.find((x) => x.username === 'usman').forceMuted, true);
  await call('gull', 'POST', '/api/voice/leave', {});
  assert.deepEqual((await call('usman', 'POST', '/api/voice/poll', {})).d.people.map((x) => x.username), ['usman']);
  // relay (TURN) servers: owner pastes the list; phones get it when they join
  assert.equal((await call('admin', 'PUT', '/api/voice/relay', { servers: '[]' })).status, 403);
  const paste = 'var iceServers = [{"urls":"stun:stun.relay.metered.ca:80"},{"urls":"turn:global.relay.metered.ca:80","username":"u1","credential":"c1"}];';
  assert.equal((await call('sidd', 'PUT', '/api/voice/relay', { servers: paste })).d.servers.length, 2, 'pasted snippet understood');
  assert.ok((await call('gull', 'POST', '/api/voice/join', {})).d.iceServers.some((x) => String(x.urls).startsWith('turn:')), 'phones get the relay');
  assert.equal((await call('sidd', 'PUT', '/api/voice/relay', { servers: 'nonsense' })).status, 400);
  // General room: everyone; Markups room: only the Markups team; rooms don't see each other
  app.db.users.find((u) => u.username === 'usman').projects = [];
  assert.equal((await call('usman', 'POST', '/api/voice/join', { room: 'markups' })).status, 403, 'not on Markups -> not the Markups room');
  const gj = await call('usman', 'POST', '/api/voice/join', { room: 'general' });
  assert.equal(gj.status, 200); assert.equal(gj.d.room, 'general');
  assert.deepEqual((await call('usman', 'GET', '/api/voice/room')).d.rooms.map((r) => r.id), ['general'], 'only rooms you may join are listed');
  await call('gull', 'POST', '/api/voice/join', { room: 'markups' });
  const pg = (await call('gull', 'POST', '/api/voice/poll', {})).d;
  assert.equal(pg.room, 'markups'); assert.deepEqual(pg.people.map((x) => x.username), ['gull'], 'markups room does not include general people');
  assert.equal(pg.rooms.find((r) => r.id === 'general').people[0].username, 'usman', 'but you can see who is in General');
  await call('gull', 'POST', '/api/voice/join', { room: 'general' }); // switch
  assert.deepEqual((await call('usman', 'POST', '/api/voice/poll', {})).d.people.map((x) => x.username).sort(), ['gull', 'usman']);
  // invites: notification + pop-up data; only people allowed in that room; not someone already inside
  const iv = await call('gull', 'POST', '/api/voice/invite', { room: 'general', usernames: ['hamza', 'usman', 'nobody'] });
  assert.equal(iv.status, 200); assert.deepEqual(iv.d.invited, ['Hamza'], 'usman is already in the room');
  const hz = (await call('sidd', 'GET', '/api/chat/groups')).d; assert.equal(hz.voiceInvite, null, 'sidd was not invited');
  await call('hamza', 'POST', '/api/login', { username: 'hamza', password: 'hamza@0092' });
  const hi = (await call('hamza', 'GET', '/api/chat/groups')).d.voiceInvite;
  assert.equal(hi.fromName, 'Gull'); assert.equal(hi.room, 'general');
  await call('hamza', 'POST', '/api/voice/invite/dismiss', {});
  assert.equal((await call('hamza', 'GET', '/api/chat/groups')).d.voiceInvite, null);
  assert.equal((await call('usman', 'POST', '/api/voice/invite', { room: 'markups', usernames: ['gull'] })).status, 403, 'usman is not on Markups');
  srv.close();
  console.log('Outside message tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
