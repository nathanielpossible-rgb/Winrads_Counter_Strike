// Don Winrad's Counter Strike - authoritative multiplayer server
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const TITLE = "Don Winrad's Counter Strike";
const CFG = {
  MAX_PLAYERS: 10, MAX_PER_TEAM: 5,
  HP: 100, MAG: 30, DAMAGE: 20,
  FIRE_COOLDOWN_MS: 280, RELOAD_MS: 1800,
  COUNTDOWN_S: 3, ROUND_S: 180, END_PAUSE_S: 9,
  SPAWN_PROTECT_MS: 1500,
  GRACE_LOBBY_MS: 15000, GRACE_LIVE_MS: 60000
};

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
const rooms = new Map();

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_, res) => res.json({ ok: true, game: TITLE, rooms: rooms.size }));

/* ---------- helpers ---------- */
const cleanRoom = v => String(v || 'WINRADS1').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 16) || 'WINRADS1';
const cleanName = v => String(v || 'Player').replace(/[<>&"']/g, '').trim().slice(0, 18) || 'Player';
const cleanToken = v => String(v || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
const other = t => (t === 'RED' ? 'BLUE' : 'RED');

function getRoom(code) {
  let r = rooms.get(code);
  if (!r) {
    r = { code, phase: 'LOBBY', round: 0, scores: { RED: 0, BLUE: 0 }, endsAt: 0, players: new Map(), timers: {} };
    rooms.set(code, r);
  }
  return r;
}
const list = r => [...r.players.values()];
const teamOf = (r, t) => list(r).filter(p => p.team === t);
const isAlive = p => p.hp > 0; // a dropped phone stays in the fight during its rejoin window
const aliveOf = (r, t) => teamOf(r, t).filter(isAlive);

// RED uses marker IDs 0-4, BLUE uses 5-9 (so printed sheets are easy to hand out)
function freeMarker(r, team) {
  const base = team === 'RED' ? 0 : 5;
  const used = new Set(teamOf(r, team).map(p => p.marker));
  for (let i = base; i < base + CFG.MAX_PER_TEAM; i++) if (!used.has(i)) return i;
  return -1;
}
function chooseTeam(r, want) {
  const n = { RED: teamOf(r, 'RED').length, BLUE: teamOf(r, 'BLUE').length };
  if (n.RED >= CFG.MAX_PER_TEAM && n.BLUE >= CFG.MAX_PER_TEAM) return null;
  if (want === 'RED' || want === 'BLUE') return n[want] < CFG.MAX_PER_TEAM ? want : other(want);
  if (n.RED === n.BLUE) return Math.random() < 0.5 ? 'RED' : 'BLUE';
  return n.RED < n.BLUE ? 'RED' : 'BLUE';
}
function snapshot(r) {
  return {
    phase: r.phase, round: r.round, scores: r.scores, endsAt: r.endsAt, now: Date.now(),
    players: list(r).map(p => ({
      marker: p.marker, name: p.name, team: p.team, hp: p.hp,
      kills: p.kills, deaths: p.deaths, ready: p.ready, connected: p.connected
    }))
  };
}
const publish = r => io.to(r.code).emit('state', snapshot(r));
function sendYou(r, p) {
  if (p.socketId) io.to(p.socketId).emit('you', {
    marker: p.marker, team: p.team, hp: p.hp, ammo: p.ammo, reloading: Date.now() < p.reloadUntil
  });
}
function clearTimers(r) { Object.values(r.timers).forEach(clearTimeout); r.timers = {}; }

/* ---------- round flow ---------- */
function maybeStart(r) {
  if (r.phase !== 'LOBBY') return;
  const on = list(r).filter(p => p.connected);
  if (on.length < 2) return;
  if (!on.some(p => p.team === 'RED') || !on.some(p => p.team === 'BLUE')) return;
  if (on.every(p => p.ready)) startCountdown(r);
}
function startCountdown(r) {
  r.phase = 'COUNTDOWN'; r.round++;
  r.endsAt = Date.now() + CFG.COUNTDOWN_S * 1000;
  for (const p of list(r)) {
    p.hp = CFG.HP; p.ammo = CFG.MAG; p.reloadUntil = 0; p.kills = 0; p.deaths = 0; p.ready = false;
  }
  publish(r); list(r).forEach(p => sendYou(r, p));
  r.timers.countdown = setTimeout(() => goLive(r), CFG.COUNTDOWN_S * 1000);
}
function goLive(r) {
  r.phase = 'LIVE';
  r.endsAt = Date.now() + CFG.ROUND_S * 1000;
  const now = Date.now();
  list(r).forEach(p => { p.protectUntil = now + CFG.SPAWN_PROTECT_MS; });
  r.timers.round = setTimeout(() => timeUp(r), CFG.ROUND_S * 1000);
  publish(r);
  io.to(r.code).emit('live', { roundSeconds: CFG.ROUND_S });
  checkWipe(r);
}
function totalHp(r, t) { return aliveOf(r, t).reduce((s, p) => s + p.hp, 0); }
function timeUp(r) {
  if (r.phase !== 'LIVE') return;
  const a = totalHp(r, 'RED'), b = totalHp(r, 'BLUE');
  endRound(r, a === b ? 'DRAW' : (a > b ? 'RED' : 'BLUE'), 'TIME UP');
}
function checkWipe(r) {
  if (r.phase !== 'LIVE') return;
  const red = aliveOf(r, 'RED').length, blue = aliveOf(r, 'BLUE').length;
  if (red && blue) return;
  endRound(r, !red && !blue ? 'DRAW' : (!red ? 'BLUE' : 'RED'), 'ELIMINATION');
}
function endRound(r, winner, reason) {
  if (r.phase !== 'LIVE') return;
  clearTimers(r);
  r.phase = 'ENDED';
  if (winner !== 'DRAW') r.scores[winner]++;
  r.endsAt = Date.now() + CFG.END_PAUSE_S * 1000;
  const board = list(r).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths)
    .map(p => ({ name: p.name, team: p.team, kills: p.kills, deaths: p.deaths }));
  io.to(r.code).emit('roundEnd', { winner, reason, scores: r.scores, board, round: r.round });
  publish(r);
  r.timers.end = setTimeout(() => backToLobby(r), CFG.END_PAUSE_S * 1000);
}
function backToLobby(r) {
  r.phase = 'LOBBY'; r.endsAt = 0;
  for (const p of list(r)) {
    if (!p.connected) { r.players.delete(p.token); continue; }
    p.ready = false; p.hp = CFG.HP; p.ammo = CFG.MAG; p.reloadUntil = 0;
  }
  if (!r.players.size) return dropRoom(r);
  publish(r); list(r).forEach(p => sendYou(r, p));
}
function dropRoom(r) { clearTimers(r); rooms.delete(r.code); }
function removePlayer(r, p) {
  clearTimeout(p.dropTimer);
  r.players.delete(p.token);
  if (!r.players.size) return dropRoom(r);
  publish(r); checkWipe(r); maybeStart(r);
}

/* ---------- sockets ---------- */
io.on('connection', socket => {
  const ctx = () => {
    const r = rooms.get(socket.data.room);
    const p = r && r.players.get(socket.data.token);
    return p && p.socketId === socket.id ? { r, p } : null;
  };

  socket.on('join', (data = {}) => {
    const code = cleanRoom(data.room);
    const token = cleanToken(data.token) || socket.id;
    const r = getRoom(code);
    let p = r.players.get(token);

    if (p) { // rejoin after a dropped connection
      clearTimeout(p.dropTimer);
      if (p.socketId && p.socketId !== socket.id) io.sockets.sockets.get(p.socketId)?.disconnect(true);
      p.socketId = socket.id; p.connected = true;
    } else {
      if (r.players.size >= CFG.MAX_PLAYERS) { socket.emit('errorMessage', 'ROOM FULL (10 PLAYERS MAX)'); return; }
      const team = chooseTeam(r, String(data.team || 'AUTO').toUpperCase());
      if (!team) { socket.emit('errorMessage', 'ROOM FULL'); return; }
      p = {
        token, socketId: socket.id, connected: true, name: cleanName(data.name), team,
        marker: freeMarker(r, team), hp: r.phase === 'LOBBY' ? CFG.HP : 0, ammo: CFG.MAG, reloadUntil: 0,
        lastFire: 0, protectUntil: 0, kills: 0, deaths: 0, ready: false, dropTimer: null
      };
      r.players.set(token, p);
    }
    socket.data.room = code; socket.data.token = token;
    socket.join(code);
    socket.emit('joined', { room: code, cfg: CFG, title: TITLE });
    sendYou(r, p); publish(r);
  });

  socket.on('setTeam', team => {
    const c = ctx(); if (!c || c.r.phase !== 'LOBBY') return;
    const { r, p } = c;
    if (team !== 'RED' && team !== 'BLUE') return;
    if (team === p.team) return;
    if (teamOf(r, team).length >= CFG.MAX_PER_TEAM) { socket.emit('errorMessage', team + ' TEAM IS FULL'); return; }
    p.team = team; p.marker = freeMarker(r, team); p.ready = false;
    sendYou(r, p); publish(r);
  });

  socket.on('ready', v => {
    const c = ctx(); if (!c || c.r.phase !== 'LOBBY') return;
    c.p.ready = !!v; publish(c.r); maybeStart(c.r);
  });

  socket.on('reload', () => {
    const c = ctx(); if (!c) return;
    startReload(c.r, c.p);
  });

  socket.on('fire', (data = {}) => {
    const c = ctx(); if (!c) return;
    const { r, p } = c, now = Date.now();
    const reply = (result, extra) => socket.emit('shotResult', Object.assign({ result }, extra));
    if (r.phase !== 'LIVE') return reply('NOT_LIVE');
    if (p.hp <= 0) return reply('DEAD');
    if (now - p.lastFire < CFG.FIRE_COOLDOWN_MS) return;            // rate limit (silent)
    if (now < p.reloadUntil) return reply('RELOADING');
    if (p.ammo <= 0) { startReload(r, p); return reply('EMPTY'); }
    p.lastFire = now; p.ammo--;
    socket.emit('ammo', { ammo: p.ammo, reloading: false });
    if (p.ammo === 0) startReload(r, p);

    const m = Number.isInteger(data.marker) ? data.marker : null;
    const target = m === null ? null : list(r).find(t => t.marker === m);
    if (!target || target === p || !isAlive(target)) return reply('MISS');
    if (target.team === p.team) return reply('FRIENDLY', { name: target.name });
    if (now < target.protectUntil) return reply('PROTECTED', { name: target.name });

    target.hp = Math.max(0, target.hp - CFG.DAMAGE);
    if (target.socketId) io.to(target.socketId).emit('hurt', { hp: target.hp, from: p.name });
    if (target.hp === 0) {
      p.kills++; target.deaths++;
      io.to(r.code).emit('kill', { killer: p.name, killerTeam: p.team, victim: target.name, victimTeam: target.team });
      reply('KILL', { name: target.name });
      publish(r); checkWipe(r);
    } else {
      reply('HIT', { name: target.name, hp: target.hp });
      publish(r);
    }
  });

  socket.on('disconnect', () => {
    const c = ctx(); if (!c) return;
    const { r, p } = c;
    p.connected = false; p.socketId = null; p.ready = false;
    publish(r);
    checkWipe(r);
    p.dropTimer = setTimeout(() => removePlayer(r, p), r.phase === 'LOBBY' ? CFG.GRACE_LOBBY_MS : CFG.GRACE_LIVE_MS);
    maybeStart(r);
  });
});

function startReload(r, p) {
  const now = Date.now();
  if (r.phase !== 'LIVE' || p.hp <= 0 || now < p.reloadUntil || p.ammo >= CFG.MAG) return;
  p.reloadUntil = now + CFG.RELOAD_MS;
  if (p.socketId) io.to(p.socketId).emit('ammo', { ammo: p.ammo, reloading: true });
  setTimeout(() => {
    if (p.reloadUntil && Date.now() >= p.reloadUntil - 5) {
      p.ammo = CFG.MAG; p.reloadUntil = 0;
      if (p.socketId) io.to(p.socketId).emit('ammo', { ammo: p.ammo, reloading: false });
    }
  }, CFG.RELOAD_MS);
}

const port = process.env.PORT || 3000;
if (require.main === module) server.listen(port, () => console.log(TITLE + ' server listening on ' + port));
module.exports = { server, io, CFG, rooms };
