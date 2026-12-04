'use strict';
// Group chat tests: node test/chat.js
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.SKIP_COMPANY_DATA = '1';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-'));
const app = require('../server.js');
(async () => {
  await app.loadDb();
  const srv = app.createServer().listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const jar = {};
  const call = async (who, method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) jar[who] = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, d: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), type: ct };
  };
  for (const [u, pw] of [['sidd', '00920092'], ['admin', 'admin@0092'], ['usman', 'usman@0092'], ['gull', 'gull@0092'], ['hamza', 'hamza@0092']]) assert.equal((await call(u, 'POST', '/api/login', { username: u, password: pw })).status, 200);
  // staff creates a group with gull
  const dp = 'data:image/png;base64,' + Buffer.from('fake-png').toString('base64');
  const g1 = await call('usman', 'POST', '/api/chat/groups', { name: 'Markups team', members: ['gull'], photo: dp });
  assert.equal(g1.status, 200); assert.deepEqual(g1.d.members.sort(), ['gull', 'usman']);
  // owner makes a staff-only group without himself
  const g2 = await call('sidd', 'POST', '/api/chat/groups', { name: 'Staff only', members: ['usman', 'hamza'], includeMe: false });
  assert.ok(!g2.d.members.includes('sidd'));
  // visibility: hamza sees only g2; owner sees both; admin sees none
  assert.deepEqual((await call('hamza', 'GET', '/api/chat/groups')).d.groups.map((g) => g.name), ['Staff only']);
  assert.equal((await call('sidd', 'GET', '/api/chat/groups')).d.groups.length, 2);
  assert.equal((await call('admin', 'GET', '/api/chat/groups')).d.groups.length, 0);
  assert.equal((await call('hamza', 'GET', `/api/chat/groups/${g1.d.id}/messages`)).status, 404, 'not a member');
  // messages: text + picture
  const m1 = await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: 'Done 40 markups' });
  assert.equal(m1.status, 200);
  const img = 'data:image/jpeg;base64,' + Buffer.from('JPEGDATA').toString('base64');
  const m2 = await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { image: img, text: '' });
  assert.equal(m2.d.hasImage, true);
  let gl = (await call('gull', 'GET', '/api/chat/groups')).d;
  assert.equal(gl.unreadTotal, 2); assert.equal(gl.groups[0].lastText, '📷 Photo');
  const msgs = (await call('gull', 'GET', `/api/chat/groups/${g1.d.id}/messages`)).d.messages;
  assert.equal(msgs.length, 2); assert.equal(msgs[0].authorName, 'Usman'); assert.equal(msgs[0].mine, false);
  const pic = await call('gull', 'GET', `/api/chat/img/${m2.d.id}`);
  assert.equal(pic.status, 200); assert.equal(pic.d.toString(), 'JPEGDATA'); assert.equal(pic.type, 'image/jpeg');
  assert.equal((await call('hamza', 'GET', `/api/chat/img/${m2.d.id}`)).status, 404, 'non-member cannot load picture');
  // voice note
  const voice = 'data:audio/webm;codecs=opus;base64,' + Buffer.from('OPUSDATA').toString('base64');
  const m3 = await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { audio: voice });
  assert.equal(m3.status, 200); assert.equal(m3.d.hasAudio, true); assert.equal(m3.d.hasImage, false);
  const au = await call('gull', 'GET', `/api/chat/img/${m3.d.id}`);
  assert.equal(au.type, 'audio/webm'); assert.equal(au.d.toString(), 'OPUSDATA');
  assert.equal((await call('gull', 'GET', '/api/chat/groups')).d.groups.find((x) => x.id === g1.d.id).lastText, '🎤 Voice note');
  assert.equal((await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { audio: 'data:text/html;base64,AAAA' })).status, 400);
  // newer-than polling
  const after = (await call('gull', 'GET', `/api/chat/groups/${g1.d.id}/messages`)).d.messages.slice(-1)[0].at;
  await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: 'Great!' });
  const newer = (await call('usman', 'GET', `/api/chat/groups/${g1.d.id}/messages?after=${after}`)).d.messages;
  assert.equal(newer.length, 1); assert.equal(newer[0].text, 'Great!');
  // read clears unread
  await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/read`, {});
  assert.equal((await call('gull', 'GET', '/api/chat/groups')).d.unreadTotal, 0);
  // @mentions: gull mentioned -> counted as mention for gull only; non-members ignored
  const mm = await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: '@Gull please check block B', mentions: ['gull', 'hamza'] });
  assert.deepEqual(mm.d.mentions, ['gull'], 'hamza is not in this group yet');
  let gm = (await call('gull', 'GET', '/api/chat/groups')).d;
  assert.equal(gm.mentionedTotal, 1); assert.equal(gm.groups.find((x) => x.id === g1.d.id).mentioned, 1);
  const allm = await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: '@everyone meeting at 5', mentions: ['all'] });
  assert.deepEqual(allm.d.mentions, ['usman']);
  await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/read`, {});
  assert.equal((await call('gull', 'GET', '/api/chat/groups')).d.mentionedTotal, 0, 'reading clears mentions');
  // seen by: gull read the group above; hamza not a member yet; usman sees reads
  const rd = (await call('usman', 'GET', `/api/chat/groups/${g1.d.id}/messages`)).d;
  const gullRead = rd.reads.find((x) => x.username === 'gull');
  assert.ok(gullRead.at >= rd.messages[0].at, 'gull has seen the first message');
  assert.equal(gullRead.name, 'Gull');
  // owner posts in a staff-only group (shown as Owner)
  await call('sidd', 'POST', `/api/chat/groups/${g2.d.id}/messages`, { text: 'Hello team' });
  assert.equal((await call('hamza', 'GET', `/api/chat/groups/${g2.d.id}/messages`)).d.messages[0].authorName, 'Sidd');
  // manage: gull (not creator) cannot rename; usman can; owner can
  assert.equal((await call('gull', 'PUT', `/api/chat/groups/${g1.d.id}`, { name: 'x' })).status, 403);
  assert.equal((await call('usman', 'PUT', `/api/chat/groups/${g1.d.id}`, { name: 'Markups crew', members: ['usman', 'gull', 'hamza'] })).status, 200);
  assert.equal((await call('hamza', 'GET', '/api/chat/groups')).d.groups.length, 2, 'hamza added');
  // company radio (one for everyone): anyone sets it, owner/admin lock it, staff blocked while locked
  const st = { id: 's1', name: 'FM 100', url: 'https://stream.test/fm100', logo: 'javascript:x', city: 'Lahore' };
  const r1 = await call('usman', 'PUT', '/api/radio', { station: st });
  assert.equal(r1.status, 200); assert.equal(r1.d.station.byName, 'Usman'); assert.equal(r1.d.station.logo, '', 'unsafe logo dropped');
  assert.equal((await call('hamza', 'GET', '/api/chat/groups')).d.radio.station.name, 'FM 100', 'everyone sees the same radio');
  assert.equal((await call('gull', 'PUT', '/api/radio', { locked: true })).status, 403, 'staff cannot lock');
  assert.equal((await call('admin', 'PUT', '/api/radio', { locked: true })).d.locked, true, 'admin can lock');
  const blocked = await call('gull', 'PUT', '/api/radio', { station: { ...st, name: 'Other' } });
  assert.equal(blocked.status, 403); assert.match(blocked.d.error, /locked by/);
  assert.equal((await call('sidd', 'PUT', '/api/radio', { station: { ...st, name: 'Radio Pakistan' } })).d.station.byName, 'Sidd');
  await call('sidd', 'PUT', '/api/radio', { locked: false });
  assert.equal((await call('gull', 'PUT', '/api/radio', { station: { ...st, url: 'http://plain.test/x' } })).status, 400, 'http refused');
  const ch = await call('gull', 'PUT', '/api/radio', { station: { ...st, name: 'City FM' } });
  assert.equal(ch.d.station.byName, 'Gull'); assert.equal(ch.d.station.changed, true);
  assert.equal((await call('hamza', 'GET', `/api/chat/groups/${g1.d.id}/messages`)).d.radio.station.name, 'City FM');
  assert.equal((await call('usman', 'PUT', '/api/radio', { station: null })).d.station, null, 'turned off');
  // reply to a message: quoted copy is kept, the replied person gets it as a mention
  const orig = (await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: 'Is the Rosor file ready?' })).d;
  const rep = await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: 'Yes, uploaded', replyTo: orig.id });
  assert.equal(rep.status, 200); assert.equal(rep.d.reply.id, orig.id); assert.equal(rep.d.reply.text, 'Is the Rosor file ready?'); assert.equal(rep.d.reply.authorName, 'Gull');
  assert.ok(rep.d.mentions.includes('gull'), 'replied person is notified');
  const other = (await call('sidd', 'POST', `/api/chat/groups/${g2.d.id}/messages`, { text: 'other group' })).d;
  assert.equal((await call('usman', 'POST', `/api/chat/groups/${g1.d.id}/messages`, { text: 'x', replyTo: other.id })).d.reply, null, 'cannot quote another group');
  const listed = (await call('hamza', 'GET', `/api/chat/groups/${g1.d.id}/messages`)).d.messages.find((x) => x.id === rep.d.id);
  assert.equal(listed.reply.text, 'Is the Rosor file ready?');
  // edit: only your own message; others see the new text + "edited"; polling with ?after picks up edits
  const before = Date.now() - 1;
  assert.equal((await call('gull', 'PUT', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}`, { text: 'hacked' })).status, 403, 'not your message');
  const ed = await call('usman', 'PUT', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}`, { text: 'Yes, uploaded to Drive' });
  assert.equal(ed.status, 200); assert.ok(ed.d.editedAt);
  assert.equal((await call('usman', 'PUT', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}`, { text: '  ' })).status, 400, 'empty edit refused');
  const upd = (await call('gull', 'GET', `/api/chat/groups/${g1.d.id}/messages?after=${before}`)).d.messages.find((x) => x.id === rep.d.id);
  assert.equal(upd.text, 'Yes, uploaded to Drive'); assert.ok(upd.editedAt); assert.equal(upd.reply.id, orig.id, 'reply kept after edit');
  // private chats: only the two people (not even the owner); same pair reuses the chat; no settings
  const dm = await call('gull', 'POST', '/api/chat/direct', { username: 'hamza' });
  assert.equal(dm.status, 200);
  assert.equal((await call('hamza', 'POST', '/api/chat/direct', { username: 'gull' })).d.id, dm.d.id, 'same chat both ways');
  assert.equal((await call('gull', 'POST', `/api/chat/groups/${dm.d.id}/messages`, { text: 'hi Hamza' })).status, 200);
  const hg = (await call('hamza', 'GET', '/api/chat/groups')).d.groups.find((x) => x.id === dm.d.id);
  assert.ok(hg.direct); assert.equal(hg.name, 'Gull', 'shown as the other person'); assert.equal(hg.unread, 1); assert.equal(hg.canManage, false);
  assert.equal((await call('gull', 'GET', '/api/chat/groups')).d.groups.find((x) => x.id === dm.d.id).name, 'Hamza');
  assert.ok(!(await call('sidd', 'GET', '/api/chat/groups')).d.groups.some((x) => x.id === dm.d.id), 'owner cannot see private chats');
  assert.equal((await call('sidd', 'GET', `/api/chat/groups/${dm.d.id}/messages`)).status, 404);
  assert.equal((await call('usman', 'GET', `/api/chat/groups/${dm.d.id}/messages`)).status, 404);
  assert.equal((await call('gull', 'PUT', `/api/chat/groups/${dm.d.id}`, { name: 'x' })).status, 403);
  assert.equal((await call('gull', 'POST', '/api/chat/direct', { username: 'gull' })).status, 400, 'not with yourself');
  const fresh = (await call('usman', 'POST', '/api/chat/direct', { username: 'hamza' })).d.id;
  assert.ok(!(await call('hamza', 'GET', '/api/chat/groups')).d.groups.some((x) => x.id === fresh), 'empty chat hidden from the other person');
  // profiles: everyone edits their own picture / about / phone; others see it with a WhatsApp number
  const png = 'data:image/png;base64,' + Buffer.from('fake-avatar').toString('base64');
  const pr = await call('gull', 'PUT', '/api/me/profile', { about: 'GIS mapper · night shift', phone: '0300 1234567', photo: png });
  assert.equal(pr.status, 200); assert.ok(pr.d.photoAt); assert.equal(pr.d.phone, '0300 1234567');
  assert.equal((await call('gull', 'PUT', '/api/me/profile', { phone: 'call me' })).status, 400, 'bad phone refused');
  const gp = (await call('usman', 'GET', '/api/chat/people')).d.find((x) => x.username === 'gull');
  assert.equal(gp.about, 'GIS mapper · night shift'); assert.equal(gp.wa, '923001234567', 'Pakistani number -> WhatsApp format');
  const avr = await call('usman', 'GET', '/api/avatar/gull'); assert.equal(avr.status, 200); assert.equal(avr.type, 'image/png'); assert.equal(avr.d.toString(), 'fake-avatar');
  await call('hamza', 'PUT', '/api/me/profile', { phone: '+44 7700 900123' });
  assert.equal((await call('usman', 'GET', '/api/chat/people')).d.find((x) => x.username === 'hamza').wa, '447700900123');
  assert.equal((await call('gull', 'PUT', '/api/me/profile', { photo: null })).d.photoAt, null);
  assert.equal((await call('usman', 'GET', '/api/avatar/gull')).status, 404, 'picture removed');
  assert.equal((await call('hamza', 'GET', '/api/chat/groups')).d.groups.find((x) => x.id === dm.d.id).otherPhotoAt, null);
  // reactions: one per person, same emoji again removes it, others see it via ?after polling
  const t0 = Date.now() - 1;
  const ra = await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}/react`, { emoji: '👍' });
  assert.equal(ra.status, 200); assert.deepEqual(ra.d.reactions, { '👍': ['gull'] });
  await call('hamza', 'POST', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}/react`, { emoji: '👍' });
  assert.deepEqual((await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}/react`, { emoji: '❤️' })).d.reactions, { '👍': ['hamza'], '❤️': ['gull'] }, 'switching emoji');
  assert.deepEqual((await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}/react`, { emoji: '❤️' })).d.reactions, { '👍': ['hamza'] }, 'same emoji removes');
  assert.equal((await call('gull', 'POST', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}/react`, { emoji: '<b>' })).status, 400);
  assert.equal((await call('admin', 'POST', `/api/chat/groups/${g1.d.id}/messages/${rep.d.id}/react`, { emoji: '👍' })).status, 404, 'not in group');
  const seenR = (await call('usman', 'GET', `/api/chat/groups/${g1.d.id}/messages?after=${t0}`)).d.messages.find((x) => x.id === rep.d.id);
  assert.deepEqual(seenR.reactions, { '👍': ['hamza'] }); assert.ok(seenR.changedAt);
  // typing, last seen, delivered + seen receipts
  const tg = (await call('gull', 'POST', '/api/chat/groups', { name: 'Receipts', members: ['hamza'] })).d;
  assert.equal((await call('gull', 'POST', `/api/chat/groups/${tg.id}/typing`, {})).status, 200);
  let rr = (await call('hamza', 'GET', `/api/chat/groups/${tg.id}/messages`)).d.reads;
  assert.equal(rr.find((x) => x.username === 'gull').typing, true, 'hamza sees gull typing');
  assert.equal(rr.find((x) => x.username === 'gull').online, true, 'gull is online');
  await new Promise((r) => setTimeout(r, 15)); // the earlier receipt must be strictly before this message
  const sentM = (await call('gull', 'POST', `/api/chat/groups/${tg.id}/messages`, { text: 'receipt test' })).d;
  rr = (await call('gull', 'GET', `/api/chat/groups/${tg.id}/messages`)).d.reads;
  assert.equal(rr.find((x) => x.username === 'gull').typing, false, 'sending stops typing');
  assert.ok(!(rr.find((x) => x.username === 'hamza').d || []).some((t) => t >= sentM.at), 'not delivered yet');
  await call('hamza', 'GET', '/api/chat/groups'); // hamza's phone fetches the list -> delivered
  await call('hamza', 'POST', '/api/chat/delivered', { groupId: tg.id }); // (push arrival does the same; no double receipt)
  rr = (await call('gull', 'GET', `/api/chat/groups/${tg.id}/messages`)).d.reads;
  const hz = rr.find((x) => x.username === 'hamza');
  assert.equal(hz.d.filter((t) => t >= sentM.at).length, 1, 'one delivered receipt'); assert.equal(hz.r.length, 0, 'not read yet');
  await call('hamza', 'POST', `/api/chat/groups/${tg.id}/read`, {});
  const hz2 = (await call('gull', 'GET', `/api/chat/groups/${tg.id}/messages`)).d.reads.find((x) => x.username === 'hamza');
  assert.ok(hz2.r[0] >= sentM.at, 'seen receipt'); assert.ok(hz2.at >= sentM.at);
  assert.equal((await call('usman', 'POST', `/api/chat/groups/${tg.id}/typing`, {})).status, 404, 'not a member');
  assert.ok((await call('gull', 'GET', '/api/chat/people')).d.find((x) => x.username === 'hamza').seenAt, 'last seen known');
  // pictures removed from server after 30 days, message stays
  const chatStoreFile = path.join(process.env.DATA_DIR, 'chat.json');
  const raw = JSON.parse(fs.readFileSync(chatStoreFile, 'utf8')); raw.forEach((x) => { x.created_at -= 31 * 86400000; }); fs.writeFileSync(chatStoreFile, JSON.stringify(raw));
  delete require.cache[require.resolve('../server.js')];
  await app.runNotifications(Date.now()).catch(() => {});
  // (fresh module state for the file store)
  const app2 = require('../server.js'); await app2.loadDb(); await app2.runNotifications(Date.now());
  const raw2 = JSON.parse(fs.readFileSync(chatStoreFile, 'utf8'));
  assert.ok(raw2.every((x) => !x.image), 'old pictures removed'); assert.ok(raw2.some((x) => x.image_purged));
  // delete group
  assert.equal((await call('sidd', 'DELETE', `/api/chat/groups/${g2.d.id}`)).status, 200);
  srv.close();
  console.log('Chat tests passed ✔');
})().catch((e) => { console.error(e); process.exit(1); });
