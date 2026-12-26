// Squad Warfare — standalone server. Zero dependencies (Node built-ins only).
// Serves the game client and runs authoritative room simulation:
// players send position/aim/fire; the server simulates zombies, bots and
// bullets and broadcasts snapshots to every phone in the room over SSE.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const WORLD = { w: 1600, h: 1200 };
const OBSTACLES = [
  { x: 300, y: 220, w: 180, h: 60 }, { x: 1120, y: 220, w: 180, h: 60 },
  { x: 300, y: 920, w: 180, h: 60 }, { x: 1120, y: 920, w: 180, h: 60 },
  { x: 730, y: 520, w: 140, h: 160 }, { x: 120, y: 560, w: 60, h: 160 },
  { x: 1420, y: 560, w: 60, h: 160 }, { x: 730, y: 90, w: 140, h: 50 },
  { x: 730, y: 1060, w: 140, h: 50 },
];
const WEAPONS = {
  pistol:  { dmg: 12, rate: 320, speed: 620, pellets: 1, spread: 0.03, mag: 12, reload: 900 },
  smg:     { dmg: 8,  rate: 95,  speed: 660, pellets: 1, spread: 0.09, mag: 32, reload: 1200 },
  shotgun: { dmg: 9,  rate: 750, speed: 560, pellets: 6, spread: 0.22, mag: 6,  reload: 1600 },
  rifle:   { dmg: 18, rate: 150, speed: 820, pellets: 1, spread: 0.02, mag: 30, reload: 1400 },
  sniper:  { dmg: 70, rate: 1100,speed: 1150,pellets: 1, spread: 0.0,  mag: 5,  reload: 2000 },
  minigun: { dmg: 7,  rate: 55,  speed: 700, pellets: 1, spread: 0.13, mag: 120,reload: 2600 },
};
const rooms = new Map();
const id = () => crypto.randomBytes(6).toString('hex');
const code4 = () => Array.from({ length: 5 }, () =>
  'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function makePlayer(name, isHost) {
  return {
    id: id(), name: String(name || 'لاعب').slice(0, 16), isHost: !!isHost,
    x: 200 + Math.random() * 1200, y: 200 + Math.random() * 800,
    angle: 0, hp: 100, maxHp: 100, score: 0, kills: 0, coins: 0,
    weapon: 'pistol', owned: ['pistol'], ammo: WEAPONS.pistol.mag,
    reloadingUntil: 0, lastShot: 0, dead: false, respawnAt: 0, lastSeen: Date.now(),
    color: ['#ffd23f', '#53b5f9', '#75f94c', '#ff7ab6', '#ffa53f', '#b78bff'][Math.floor(Math.random() * 6)],
  };
}
function makeRoom(mode, hostName) {
  let code = code4();
  while (rooms.has(code)) code = code4();
  const host = makePlayer(hostName, true);
  const room = {
    code, mode: mode === 'versus' ? 'versus' : 'zombie', hostId: host.id,
    started: false, createdAt: Date.now(), endsAt: 0,
    players: new Map([[host.id, host]]), zombies: [], bots: [], bullets: [],
    wave: 0, waveState: 'waiting', nextWaveAt: 0, clients: new Set(), tick: 0,
  };
  rooms.set(code, room);
  return { room, player: host };
}
function snapshot(room) {
  return {
    code: room.code, mode: room.mode, started: room.started, hostId: room.hostId,
    wave: room.wave, endsAt: room.endsAt, serverTime: Date.now(),
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, isHost: p.isHost, x: Math.round(p.x), y: Math.round(p.y),
      angle: +p.angle.toFixed(2), hp: Math.ceil(p.hp), maxHp: p.maxHp, score: p.score,
      kills: p.kills, coins: p.coins, weapon: p.weapon, ammo: p.ammo,
      reloading: Date.now() < p.reloadingUntil, dead: p.dead, color: p.color,
    })),
    zombies: room.zombies.map(z => ({
      id: z.id, x: Math.round(z.x), y: Math.round(z.y), hp: Math.ceil(z.hp),
      maxHp: z.maxHp, giant: z.giant, angle: +z.angle.toFixed(2),
    })),
    bots: room.bots.map(b => ({
      id: b.id, name: b.name, x: Math.round(b.x), y: Math.round(b.y),
      angle: +b.angle.toFixed(2), hp: Math.ceil(b.hp), maxHp: 100, score: b.score, dead: b.dead, color: b.color, weapon: b.weapon || 'rifle',
    })),
    bullets: room.bullets.map(b => ({ x: Math.round(b.x), y: Math.round(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy), team: b.team })),
  };
}
function broadcast(room) {
  const data = `data: ${JSON.stringify(snapshot(room))}\n\n`;
  for (const res of room.clients) { try { res.write(data); } catch (e) { /* closed */ } }
}
function collideObstacles(e, r) {
  for (const o of OBSTACLES) {
    const cx = clamp(e.x, o.x, o.x + o.w), cy = clamp(e.y, o.y, o.y + o.h);
    const dx = e.x - cx, dy = e.y - cy, d2 = dx * dx + dy * dy;
    if (d2 < r * r) {
      if (d2 === 0) { e.y = o.y - r; continue; }
      const d = Math.sqrt(d2); e.x = cx + dx / d * r; e.y = cy + dy / d * r;
    }
  }
  e.x = clamp(e.x, r, WORLD.w - r); e.y = clamp(e.y, r, WORLD.h - r);
}
function bulletBlocked(b) {
  return OBSTACLES.some(o => b.x > o.x && b.x < o.x + o.w && b.y > o.y && b.y < o.y + o.h);
}
function spawnWave(room) {
  room.wave += 1;
  const count = 4 + room.wave * 3;
  for (let i = 0; i < count; i++) {
    const edge = Math.floor(Math.random() * 4);
    const z = {
      id: id(), giant: false,
      x: edge === 0 ? 40 : edge === 1 ? WORLD.w - 40 : Math.random() * WORLD.w,
      y: edge === 2 ? 40 : edge === 3 ? WORLD.h - 40 : Math.random() * WORLD.h,
      hp: 40 + room.wave * 14, speed: 55 + Math.random() * 35 + room.wave * 3,
      dmg: 8 + room.wave, angle: 0, lastHit: 0,
    };
    z.maxHp = z.hp; room.zombies.push(z);
  }
  if (room.wave % 5 === 0) {
    const g = { id: id(), giant: true, x: WORLD.w / 2, y: 80, hp: 900 + room.wave * 160,
      speed: 42, dmg: 30, angle: 0, lastHit: 0 };
    g.maxHp = g.hp; room.zombies.push(g);
  }
  room.waveState = 'active';
}
function spawnBots(room) {
  const names = ['الصقر', 'الذئب', 'العقرب', 'النمر', 'الثعلب'];
  room.bots = names.map((name, i) => ({
    id: 'bot' + i, name, x: 200 + i * 300, y: 200 + (i % 2) * 800, angle: 0,
    hp: 100, score: 0, dead: false, respawnAt: 0, lastShot: 0, wanderAt: 0,
    tx: 800, ty: 600, weapon: ['rifle','smg','shotgun','sniper','minigun'][i], color: ['#ff5a4e', '#ff9f43', '#c56cf0', '#4ecdc4', '#f7d154'][i],
  }));
}
function hurtPlayer(room, p, dmg, attacker) {
  if (p.dead) return;
  p.hp -= dmg;
  if (p.hp <= 0) {
    p.hp = 0; p.dead = true; p.respawnAt = Date.now() + 3000;
    if (attacker) { attacker.score += 100; attacker.kills += 1; attacker.coins += 15; }
  }
}
function tickRoom(room, dt) {
  if (!room.started) return;
  const now = Date.now();
  const alive = [...room.players.values()].filter(p => !p.dead);
  // respawns + idle cleanup
  for (const p of room.players.values()) {
    if (p.dead && now >= p.respawnAt) {
      p.dead = false; p.hp = p.maxHp; p.x = 200 + Math.random() * 1200; p.y = 200 + Math.random() * 800;
      p.ammo = WEAPONS[p.weapon].mag;
    }
  }
  if (room.mode === 'zombie') {
    if (room.waveState === 'waiting' && now >= room.nextWaveAt) spawnWave(room);
    if (room.waveState === 'active' && room.zombies.length === 0) {
      room.waveState = 'waiting'; room.nextWaveAt = now + 4000;
      for (const p of room.players.values()) { p.coins += 10 + room.wave * 2; p.hp = Math.min(p.maxHp, p.hp + 25); }
    }
    for (const z of room.zombies) {
      if (!alive.length) break;
      const target = alive.reduce((a, b) => dist2(z, a) < dist2(z, b) ? a : b);
      const dx = target.x - z.x, dy = target.y - z.y, d = Math.hypot(dx, dy) || 1;
      z.angle = Math.atan2(dy, dx);
      if (d > (z.giant ? 46 : 30)) { z.x += dx / d * z.speed * dt; z.y += dy / d * z.speed * dt; collideObstacles(z, z.giant ? 34 : 18); }
      else if (now - z.lastHit > 700) { z.lastHit = now; hurtPlayer(room, target, z.dmg, null); }
    }
  } else {
    if (now >= room.endsAt) { room.started = false; room.bullets = []; }
    for (const b of room.bots) {
      if (b.dead) {
        if (now >= b.respawnAt) { b.dead = false; b.hp = 100; b.x = 200 + Math.random() * 1200; b.y = 200 + Math.random() * 800; }
        continue;
      }
      const targets = alive.filter(p => dist2(b, p) < 520 ** 2);
      const target = targets.sort((a, c) => dist2(b, a) - dist2(b, c))[0];
      if (target) {
        b.angle = Math.atan2(target.y - b.y, target.x - b.x);
        const d = Math.hypot(target.x - b.x, target.y - b.y);
        if (d > 260) { b.x += Math.cos(b.angle) * 150 * dt; b.y += Math.sin(b.angle) * 150 * dt; }
        if (now - b.lastShot > 650 && d < 480) {
          b.lastShot = now;
          const a = b.angle + (Math.random() - 0.5) * 0.12;
          room.bullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 640, vy: Math.sin(a) * 640, dmg: 7, team: 'bot', owner: b, life: 1.2 });
        }
      } else {
        if (now > b.wanderAt) { b.wanderAt = now + 2500; b.tx = 150 + Math.random() * 1300; b.ty = 150 + Math.random() * 900; }
        const a = Math.atan2(b.ty - b.y, b.tx - b.x); b.angle = a;
        b.x += Math.cos(a) * 130 * dt; b.y += Math.sin(a) * 130 * dt;
      }
      collideObstacles(b, 18);
    }
  }
  // bullets
  room.bullets = room.bullets.filter(b => {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < 0 || b.y < 0 || b.x > WORLD.w || b.y > WORLD.h || bulletBlocked(b)) return false;
    if (b.team === 'player') {
      for (const z of room.zombies) {
        if (dist2(b, z) < (z.giant ? 38 : 22) ** 2) {
          z.hp -= b.dmg;
          if (z.hp <= 0) {
            room.zombies = room.zombies.filter(x => x !== z);
            if (b.owner) { b.owner.score += z.giant ? 300 : 50; b.owner.kills += 1; b.owner.coins += z.giant ? 60 : 7; }
          }
          return false;
        }
      }
      for (const bot of room.bots) {
        if (!bot.dead && dist2(b, bot) < 22 ** 2) {
          bot.hp -= b.dmg;
          if (bot.hp <= 0) { bot.dead = true; bot.respawnAt = now + 3000;
            if (b.owner) { b.owner.score += 100; b.owner.kills += 1; b.owner.coins += 15; } }
          return false;
        }
      }
      if (room.mode === 'versus') {
        for (const p of room.players.values()) {
          if (p !== b.owner && !p.dead && dist2(b, p) < 22 ** 2) { hurtPlayer(room, p, b.dmg, b.owner); return false; }
        }
      }
    } else {
      for (const p of room.players.values()) {
        if (!p.dead && dist2(b, p) < 22 ** 2) { hurtPlayer(room, p, b.dmg, b.owner); return false; }
      }
    }
    return true;
  });
}
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    for (const [pid, p] of room.players) {
      if (now - p.lastSeen > 45000) room.players.delete(pid);
    }
    if (room.players.size === 0 && now - room.createdAt > 60000) { rooms.delete(code); continue; }
    if (!room.players.has(room.hostId) && room.players.size) {
      const next = room.players.values().next().value; next.isHost = true; room.hostId = next.id;
    }
    tickRoom(room, 0.05);
    room.tick += 1;
    if (room.clients.size) broadcast(room);
  }
}, 50);

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise(resolve => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 65536) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); } });
  });
}
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (parts[0] === 'api' && parts[1] === 'health') return sendJson(res, 200, { ok: true, rooms: rooms.size });
    if (parts[0] === 'api' && parts[1] === 'rooms' && req.method === 'POST' && parts.length === 2) {
      const body = await readBody(req);
      const { room, player } = makeRoom(body.mode, body.name);
      if (Array.isArray(body.owned)) player.owned = body.owned.filter(w => WEAPONS[w]);
      if (WEAPONS[body.weapon] && player.owned.includes(body.weapon)) { player.weapon = body.weapon; player.ammo = WEAPONS[body.weapon].mag; }
      return sendJson(res, 200, { code: room.code, playerId: player.id, snapshot: snapshot(room) });
    }
    if (parts[0] === 'api' && parts[1] === 'rooms' && parts[2]) {
      const room = rooms.get(parts[2].toUpperCase());
      if (!room) return sendJson(res, 404, { error: 'الغرفة مش موجودة، اتأكد من الكود' });
      const action = parts[3];
      if (action === 'join' && req.method === 'POST') {
        const body = await readBody(req);
        if (room.players.size >= 8) return sendJson(res, 403, { error: 'الغرفة مليانة' });
        const player = makePlayer(body.name, false);
        if (Array.isArray(body.owned)) player.owned = body.owned.filter(w => WEAPONS[w]);
        if (WEAPONS[body.weapon] && player.owned.includes(body.weapon)) { player.weapon = body.weapon; player.ammo = WEAPONS[body.weapon].mag; }
        room.players.set(player.id, player);
        broadcast(room);
        return sendJson(res, 200, { code: room.code, playerId: player.id, snapshot: snapshot(room) });
      }
      if (action === 'events' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
          Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`data: ${JSON.stringify(snapshot(room))}\n\n`);
        room.clients.add(res);
        const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 20000);
        req.on('close', () => { clearInterval(ping); room.clients.delete(res); });
        return;
      }
      if (action === 'start' && req.method === 'POST') {
        const body = await readBody(req);
        if (body.playerId !== room.hostId) return sendJson(res, 403, { error: 'صاحب الغرفة بس يقدر يبدأ' });
        room.started = true; room.bullets = []; room.zombies = []; room.wave = 0;
        room.waveState = 'waiting'; room.nextWaveAt = Date.now() + 1500;
        room.endsAt = Date.now() + 180000;
        for (const p of room.players.values()) { p.hp = p.maxHp; p.dead = false; p.score = 0; p.kills = 0; p.coins = 0; }
        if (room.mode === 'versus') spawnBots(room); else room.bots = [];
        broadcast(room);
        return sendJson(res, 200, { ok: true, snapshot: snapshot(room) });
      }
      if (action === 'state' && req.method === 'POST') {
        const body = await readBody(req);
        const p = room.players.get(body.playerId);
        if (!p) return sendJson(res, 404, { error: 'اللاعب مش موجود' });
        p.lastSeen = Date.now();
        if (!p.dead && room.started) {
          if (typeof body.x === 'number') p.x = clamp(body.x, 18, WORLD.w - 18);
          if (typeof body.y === 'number') p.y = clamp(body.y, 18, WORLD.h - 18);
          if (typeof body.angle === 'number') p.angle = body.angle;
          collideObstacles(p, 18);
          if (WEAPONS[body.weapon] && p.owned.includes(body.weapon) && body.weapon !== p.weapon) {
            p.weapon = body.weapon; p.ammo = WEAPONS[body.weapon].mag; p.reloadingUntil = 0;
          }
          const w = WEAPONS[p.weapon], now = Date.now();
          if (body.reload && p.ammo < w.mag && now >= p.reloadingUntil) p.reloadingUntil = now + w.reload;
          if (p.reloadingUntil && now >= p.reloadingUntil) { p.ammo = w.mag; p.reloadingUntil = 0; }
          if (body.firing && now - p.lastShot >= w.rate && now >= p.reloadingUntil) {
            if (p.ammo <= 0) { p.reloadingUntil = now + w.reload; }
            else {
              p.lastShot = now; p.ammo -= 1;
              for (let i = 0; i < w.pellets; i++) {
                const a = p.angle + (Math.random() - 0.5) * 2 * w.spread;
                room.bullets.push({ x: p.x + Math.cos(p.angle) * 24, y: p.y + Math.sin(p.angle) * 24,
                  vx: Math.cos(a) * w.speed, vy: Math.sin(a) * w.speed, dmg: w.dmg, team: 'player', owner: p, life: 1.4 });
              }
              if (p.ammo === 0) p.reloadingUntil = now + w.reload;
            }
          }
        }
        return sendJson(res, 200, { ok: true });
      }
      if (!action && req.method === 'GET') return sendJson(res, 200, snapshot(room));
    }
    // static files
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const full = path.join(__dirname, 'public', path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
    if (!full.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('مش موجود'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream',
        'Cache-Control': file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600' });
      res.end(data);
    });
  } catch (e) {
    sendJson(res, 500, { error: 'حصل خطأ، حاول تاني' });
  }
});
server.listen(PORT, () => console.log('Squad Warfare listening on port ' + PORT));
