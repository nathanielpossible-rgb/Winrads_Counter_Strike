// End-to-end rules test: spins up the real server and plays a scripted match with fake phones.
const assert = require('assert');
const { io: connect } = require('socket.io-client');
process.env.PORT = 0;
const { server, CFG } = require('../server.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
function phone(url, name, team, token) {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  const me = { s, name, you: null, snap: null, results: [], events: [], hurt: [] };
  s.on('you', y => (me.you = y));
  s.on('state', st => (me.snap = st));
  s.on('shotResult', r => me.results.push(r));
  s.on('roundEnd', e => me.events.push(e));
  s.on('hurt', h => me.hurt.push(h));
  s.on('ammo', a => (me.ammo = a));
  s.on('errorMessage', m => (me.err = m));
  s.on('connect', () => s.emit('join', { room: 'test', name, team, token }));
  return me;
}
async function waitFor(fn, ms = 6000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await sleep(25); }
  throw new Error('timeout waiting for ' + label);
}
const step = n => console.log('  ok -', n);

(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://localhost:' + server.address().port;
  console.log('Test server at', url);

  const A = phone(url, 'Don', 'RED', 'tokA'), B = phone(url, 'Juvin', 'BLUE', 'tokB'), C = phone(url, 'Honey', 'RED', 'tokC');
  await waitFor(() => A.you && B.you && C.you, 3000, 'join');
  assert.strictEqual(A.you.marker, 0); assert.strictEqual(C.you.marker, 1); assert.strictEqual(B.you.marker, 5);
  step('RED gets markers 0-4, BLUE gets 5-9, unique per room');

  A.s.emit('fire', { marker: 5 }); await sleep(150);
  assert.strictEqual(A.results.at(-1).result, 'NOT_LIVE'); step('cannot shoot in lobby');

  // ready up -> countdown -> live
  [A, B, C].forEach(p => p.s.emit('ready', true));
  await waitFor(() => A.snap.phase === 'COUNTDOWN', 2000, 'countdown'); step('all ready starts countdown');
  await waitFor(() => A.snap.phase === 'LIVE', (CFG.COUNTDOWN_S + 2) * 1000, 'live'); step('round goes LIVE');

  A.s.emit('fire', { marker: 5 }); await sleep(120);
  assert.strictEqual(A.results.at(-1).result, 'PROTECTED'); step('spawn protection blocks first 1.5 s');
  await sleep(CFG.SPAWN_PROTECT_MS + 100);

  A.s.emit('fire', { marker: 1 }); await sleep(120);
  assert.strictEqual(A.results.at(-1).result, 'FRIENDLY'); step('no friendly fire');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);
  A.s.emit('fire', { marker: 9 }); await sleep(120);
  assert.strictEqual(A.results.at(-1).result, 'MISS'); step('unknown marker = miss');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);
  A.s.emit('fire', { marker: null }); await sleep(120);
  assert.strictEqual(A.results.at(-1).result, 'MISS'); step('no marker = miss');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);

  A.s.emit('fire', { marker: 5 }); A.s.emit('fire', { marker: 5 }); await sleep(150);
  const hits = A.results.filter(r => r.result === 'HIT').length;
  assert.strictEqual(hits, 1); step('rate limit: two instant shots -> one hit');
  assert.strictEqual(B.snap.players.find(p => p.marker === 5).hp, 100 - CFG.DAMAGE);
  assert.strictEqual(B.hurt.length, 1); step('server applies damage and tells the victim');

  // empty the magazine (client-side ammo cheating cannot help)
  for (let i = 0; i < 40; i++) { A.s.emit('fire', { marker: null }); await sleep(CFG.FIRE_COOLDOWN_MS + 10); if (A.ammo && A.ammo.reloading) break; }
  assert.ok(A.ammo && A.ammo.reloading, 'auto reload when empty'); step('magazine empties then auto-reloads');
  A.s.emit('fire', { marker: 5 }); await sleep(100);
  assert.strictEqual(A.results.at(-1).result, 'RELOADING'); step('cannot fire while reloading');
  await sleep(CFG.RELOAD_MS + 100);
  assert.strictEqual(A.ammo.ammo, CFG.MAG); assert.strictEqual(A.ammo.reloading, false); step('reload restores full magazine');

  // reconnect keeps HP
  const hpBefore = B.snap.players.find(p => p.marker === 5).hp;
  B.s.disconnect(); await sleep(200);
  const B2 = phone(url, 'Juvin', 'BLUE', 'tokB');
  await waitFor(() => B2.you, 2000, 'rejoin');
  assert.strictEqual(B2.you.marker, 5); assert.strictEqual(B2.you.hp, hpBefore); step('dropped phone rejoins with same marker and HP');

  // finish the round by elimination
  for (let i = 0; i < 6 && !A.events.length; i++) { A.s.emit('fire', { marker: 5 }); await sleep(CFG.FIRE_COOLDOWN_MS + 20); }
  await waitFor(() => A.events.length, 3000, 'roundEnd');
  const e = A.events[0];
  assert.strictEqual(e.winner, 'RED'); assert.strictEqual(e.reason, 'ELIMINATION'); assert.strictEqual(e.scores.RED, 1);
  assert.ok(e.board[0].kills >= 1); step('elimination ends round, RED scores, scoreboard sent');
  await waitFor(() => A.snap.phase === 'LOBBY', (CFG.END_PAUSE_S + 2) * 1000, 'back to lobby'); step('returns to lobby for next round');

  // room capacity and team limits
  const extra = [];
  for (let i = 0; i < 9; i++) extra.push(phone(url, 'P' + i, 'RED', 'x' + i));
  await sleep(600);
  const all = A.snap.players;
  assert.ok(all.length <= CFG.MAX_PLAYERS); assert.ok(all.filter(p => p.team === 'RED').length <= CFG.MAX_PER_TEAM);
  assert.ok(extra.some(p => p.err)); step('10-player cap and 5-per-team cap enforced');

  console.log('\nALL TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error('\nFAILED:', e.message); process.exit(1); });
