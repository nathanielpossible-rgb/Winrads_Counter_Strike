// End-to-end rules test: spins up the real server and plays a scripted match with fake phones.
const assert = require('assert');
const { io: connect } = require('socket.io-client');
process.env.PORT = 0;
const { server, CFG } = require('../server.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
function phone(url, name, team, token, room = 'test', mode = 'TEAMS') {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  const me = { s, name, you: null, snap: null, results: [], events: [], hurt: [] };
  s.on('you', y => (me.you = y));
  s.on('state', st => (me.snap = st));
  s.on('shotResult', r => me.results.push(r));
  s.on('roundEnd', e => me.events.push(e));
  s.on('hurt', h => me.hurt.push(h));
  s.on('ammo', a => (me.ammo = a));
  s.on('errorMessage', m => (me.err = m));
  s.on('connect', () => s.emit('join', { room, name, team, token, mode }));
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

  // ---- auto-detect (no marker on target) ----
  A.s.emit('fire', { marker: null, auto: { team: 'BLUE' } }); await sleep(150);
  let rr = A.results.at(-1);
  assert.strictEqual(rr.result, 'HIT'); assert.strictEqual(rr.via, 'GUESS'); step('auto-detect hit with no marker (only one enemy -> certain)');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);
  A.s.emit('fire', { marker: null, auto: { team: 'RED' } }); await sleep(150);
  assert.strictEqual(A.results.at(-1).result, 'FRIENDLY'); step('auto-detect on a teammate (RED shirt) is refused');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);

  // finish the round by elimination
  for (let i = 0; i < 6 && !A.events.length; i++) { A.s.emit('fire', { marker: 5 }); await sleep(CFG.FIRE_COOLDOWN_MS + 20); }
  await waitFor(() => A.events.length, 3000, 'roundEnd');
  const e = A.events[0];
  assert.strictEqual(e.winner, 'RED'); assert.strictEqual(e.reason, 'ELIMINATION'); assert.strictEqual(e.scores.RED, 1);
  assert.ok(e.board[0].kills >= 1); step('elimination ends round, RED scores, scoreboard sent');
  await waitFor(() => A.snap.phase === 'LOBBY', (CFG.END_PAUSE_S + 2) * 1000, 'back to lobby'); step('returns to lobby for next round');


  // ---- auto-detect picks the enemy whose camera sees the shooter ----
  const DR1 = phone(url, 'Shooter', 'RED', 'r1', 'duel'), DB1 = phone(url, 'Far', 'BLUE', 'b1', 'duel'), DB2 = phone(url, 'Facing', 'BLUE', 'b2', 'duel');
  await waitFor(() => DR1.you && DB1.you && DB2.you, 3000, 'duel join');
  [DR1, DB1, DB2].forEach(p => p.s.emit('ready', true));
  await waitFor(() => DR1.snap.phase === 'LIVE', (CFG.COUNTDOWN_S + 2) * 1000, 'duel live');
  await sleep(CFG.SPAWN_PROTECT_MS + 150);
  DB1.s.emit('seen', { team: 'RED', off: 0.6 }); DB2.s.emit('seen', { team: 'RED', off: 0.05 }); await sleep(120);
  DR1.s.emit('fire', { marker: null, auto: { team: 'BLUE' } }); await sleep(150);
  rr = DR1.results.at(-1);
  assert.strictEqual(rr.result, 'HIT'); assert.strictEqual(rr.via, 'VISION'); assert.strictEqual(rr.name, 'Facing'); step('with 2 enemies, the one looking at the shooter (closest to centre) takes the hit');
  assert.strictEqual(DB1.snap.players.find(p => p.name === 'Far').hp, 100); step('the other enemy is untouched');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);
  DB2.s.emit('seen', { team: null, off: 1 }); DB1.s.emit('seen', { team: 'BLUE', off: 0.1 }); await sleep(120);
  DR1.s.emit('fire', { marker: 5 + 0, auto: null }); await sleep(150);   // explicit marker still wins (DB1 = marker 5)
  assert.strictEqual(DR1.results.at(-1).via, 'MARKER'); step('a readable marker always overrides the guess');

  // ---- free-for-all: no shirts, no markers, everyone is an enemy ----
  const F1 = phone(url, 'Ann', 'AUTO', 'f1', 'ffa', 'FFA'), F2 = phone(url, 'Ben', 'AUTO', 'f2', 'ffa', 'FFA'), F3 = phone(url, 'Cy', 'AUTO', 'f3', 'ffa', 'FFA');
  await waitFor(() => F1.you && F2.you && F3.you, 3000, 'ffa join');
  assert.deepStrictEqual([F1.you.marker, F2.you.marker, F3.you.marker], [0, 1, 2]); assert.strictEqual(F1.snap.mode, 'FFA');
  assert.notStrictEqual(F1.you.team, F2.you.team); step('FFA: everyone gets their own team id and marker');
  F1.s.emit('setTeam', 'RED'); await sleep(100); assert.notStrictEqual(F1.you.team, 'RED'); step('FFA: team switching disabled');
  [F1, F2, F3].forEach(p => p.s.emit('ready', true));
  await waitFor(() => F1.snap.phase === 'LIVE', (CFG.COUNTDOWN_S + 2) * 1000, 'ffa live');
  await sleep(CFG.SPAWN_PROTECT_MS + 150);
  F1.s.emit('fire', { marker: null, auto: { team: '?' } }); await sleep(150);
  assert.strictEqual(F1.results.at(-1).result, 'MISS'); assert.strictEqual(F1.results.at(-1).why, 'NOT_CONFIRMED'); step('FFA: nobody confirms the shooter -> no random victim');
  await sleep(CFG.FIRE_COOLDOWN_MS + 20);
  F3.s.emit('seen', { team: '?', off: 0.04 }); F2.s.emit('seen', { team: '?', off: 0.5 }); await sleep(120);
  F1.s.emit('fire', { marker: null, auto: { team: '?' } }); await sleep(150);
  assert.strictEqual(F1.results.at(-1).name, 'Cy'); assert.strictEqual(F1.results.at(-1).via, 'VISION'); step('FFA: the player whose camera sees the shooter takes the hit');
  for (let i = 0; i < 6 && F3.snap.players.find(p => p.name === 'Cy').hp > 0; i++) { await sleep(CFG.FIRE_COOLDOWN_MS + 20); F1.s.emit('fire', { marker: 2 }); await sleep(60); }
  for (let i = 0; i < 6 && !F1.events.length; i++) { await sleep(CFG.FIRE_COOLDOWN_MS + 20); F1.s.emit('fire', { marker: 1 }); await sleep(60); }
  await waitFor(() => F1.events.length, 3000, 'ffa roundEnd');
  assert.strictEqual(F1.events[0].winnerName, 'Ann'); assert.strictEqual(F1.events[0].scores.Ann, 1); step('FFA: last player standing wins the round');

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
