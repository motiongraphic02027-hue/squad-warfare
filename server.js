// Squad Warfare — standalone server. Zero dependencies (Node built-ins only).
// Serves the game client and runs authoritative room simulation:
// zombie co-op waves, versus, and battle royale (loot, shrinking zone,
// gloo walls, grenades, medkits, armor, attachments, abilities, vehicles,
// boats, ziplines, airdrops, weather). Clients send position/aim/fire plus
// an actions queue; the server validates counts/cooldowns and broadcasts
// snapshots over SSE. Bots fill BR rooms to 20 and think on a stagger so
// the tick stays cheap.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const WORLD = { w: 2400, h: 1800 };
const OBSTACLES = [
  { x: 450, y: 330, w: 270, h: 90 }, { x: 1680, y: 330, w: 270, h: 90 },
  { x: 450, y: 1380, w: 270, h: 90 }, { x: 1680, y: 1380, w: 270, h: 90 },
  { x: 1095, y: 780, w: 210, h: 240 }, { x: 180, y: 840, w: 90, h: 240 },
  { x: 2130, y: 840, w: 90, h: 240 }, { x: 1095, y: 135, w: 210, h: 75 },
  { x: 1095, y: 1590, w: 210, h: 75 },
];
const WATER = { x: 1750, y: 1250, w: 650, h: 550 };
const ZIPLINES = [
  { id: 'zip1', x1: 560, y1: 430, x2: 1140, y2: 820 },
  { id: 'zip2', x1: 1880, y1: 430, x2: 1280, y2: 850 },
  { id: 'zip3', x1: 620, y1: 1360, x2: 1180, y2: 960 },
];
const WEAPONS = {
  pistol:  { dmg: 12, rate: 320, speed: 620, pellets: 1, spread: 0.03, mag: 12, reload: 900 },
  smg:     { dmg: 8,  rate: 95,  speed: 660, pellets: 1, spread: 0.09, mag: 32, reload: 1200 },
  shotgun: { dmg: 9,  rate: 750, speed: 560, pellets: 6, spread: 0.22, mag: 6,  reload: 1600 },
  rifle:   { dmg: 18, rate: 150, speed: 820, pellets: 1, spread: 0.02, mag: 30, reload: 1400 },
  sniper:  { dmg: 70, rate: 1100,speed: 1150,pellets: 1, spread: 0.0,  mag: 5,  reload: 2000 },
  minigun: { dmg: 7,  rate: 55,  speed: 700, pellets: 1, spread: 0.13, mag: 120,reload: 2600 },
};
const SKIN_IDS = ['classic','desert','forest','night','ocean','crimson','golden'];
const ABILITIES = { speed: 18, shield: 25, radar: 30, rocket: 16 };   // cooldown seconds
const BOT_NAMES = ['الصقر','الذئب','العقرب','النمر','الثعلب','الأسد','الوحش','القناص',
  'الظل','العاصفة','البرق','الحديد','الشبح','الصاعقة','الذيب','الكابتن',
  'الأسطورة','المحارب','القائد','الرعد','النسر','التمساح','البطل','الزعيم'];
const BOT_COLORS = ['#ff5a4e','#ff9f43','#c56cf0','#4ecdc4','#f7d154','#53b5f9','#75f94c','#ff7ab6'];
const MAX_BULLETS = 260, MAX_GRENADES = 24, MAX_GLOO = 40;
const ZONE_STAGES = [
  { wait: 35, shrink: 24, r: 950, dps: 2 }, { wait: 28, shrink: 20, r: 650, dps: 3 },
  { wait: 24, shrink: 18, r: 430, dps: 5 }, { wait: 20, shrink: 15, r: 270, dps: 7 },
  { wait: 16, shrink: 12, r: 160, dps: 9 }, { wait: 12, shrink: 10, r: 80,  dps: 12 },
  { wait: 10, shrink: 8,  r: 28,  dps: 16 },
];
const rooms = new Map();
const id = () => crypto.randomBytes(6).toString('hex');
const code4 = () => Array.from({ length: 5 }, () =>
  'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 31)]).join('');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const inWater = (x, y) => x > WATER.x && x < WATER.x + WATER.w && y > WATER.y && y < WATER.y + WATER.h;
const magSize = e => Math.round(WEAPONS[e.weapon].mag * (e.attach && e.attach.mag ? 1.5 : 1));

function blankFields(e) {
  e.slots = [null, null, 'pistol']; e.slot = 2;
  e.attach = { scope: 0, silencer: 0, mag: 0, grip: 0 };
  e.vest = 0; e.helmet = 0; e.gloo = 0; e.grenades = 0; e.medkits = 0;
  e.stance = 'stand'; e.emote = null; e.emoteUntil = 0; e.dropY = 0;
  e.skin = 'classic'; e.ability = 'speed'; e.abilityCdUntil = 0;
  e.shieldUntil = 0; e.revealUntil = 0; e.inVehicle = null; e.swimming = false;
  e.speedUntil = 0; e.zipline = null; e.placement = 0;
  e.ammoBySlot = [0, 0, WEAPONS.pistol.mag]; e.healUntil = 0; e.healRate = 0;
  e.vehHitAt = 0; e.vx = 0; e.vy = 0;
  return e;
}
function makePlayer(name, isHost) {
  return blankFields({
    id: id(), name: String(name || 'لاعب').slice(0, 16), isHost: !!isHost, team: 'player',
    x: 300 + Math.random() * 1800, y: 300 + Math.random() * 1200,
    angle: 0, hp: 100, maxHp: 100, score: 0, kills: 0, coins: 0,
    weapon: 'pistol', owned: ['pistol'], ammo: WEAPONS.pistol.mag,
    reloadingUntil: 0, lastShot: 0, dead: false, respawnAt: 0, lastSeen: Date.now(),
    pet: { x: 0, y: 0, angle: 0 },
    color: ['#ffd23f', '#53b5f9', '#75f94c', '#ff7ab6', '#ffa53f', '#b78bff'][Math.floor(Math.random() * 6)],
  });
}
function applyJoinPrefs(p, body) {
  if (Array.isArray(body.owned)) p.owned = body.owned.filter(w => WEAPONS[w]);
  if (!p.owned.includes('pistol')) p.owned.push('pistol');
  if (WEAPONS[body.weapon] && p.owned.includes(body.weapon)) p.weapon = body.weapon;
  if (SKIN_IDS.includes(body.skin)) p.skin = body.skin;
  if (ABILITIES[body.ability]) p.ability = body.ability;
}
function makeRoom(mode, hostName, weather) {
  let code = code4();
  while (rooms.has(code)) code = code4();
  const host = makePlayer(hostName, true);
  const room = {
    code, mode: ['zombie', 'versus', 'br'].includes(mode) ? mode : 'zombie',
    hostId: host.id, started: false, createdAt: Date.now(), startedAt: 0, endsAt: 0,
    players: new Map([[host.id, host]]), zombies: [], bots: [], bullets: [],
    loot: [], gloo: [], grenades: [], feed: [], hitEvents: [], vehicles: [],
    zone: null, airdrop: null, env: { weather: 'clear', timeOfDay: .35 },
    weather: ['auto','clear','rain','sunset','night'].includes(weather) ? weather : 'auto',
    autoWeather: null, winnerId: null, slowmoUntil: 0, totalPlayers: 0,
    wave: 0, waveState: 'waiting', nextWaveAt: 0, clients: new Set(), tick: 0,
    zoneStage: 0, airdropAt: 0, zoneDmgAt: 0, lootDirty: true, endAt: 0,
  };
  rooms.set(code, room);
  return { room, player: host };
}
function entSnap(e) {
  return {
    id: e.id, name: e.name, isHost: !!e.isHost, team: e.team,
    x: Math.round(e.x), y: Math.round(e.y), angle: +(+e.angle || 0).toFixed(2),
    hp: Math.ceil(e.hp), maxHp: e.maxHp, score: e.score, kills: e.kills, coins: e.coins,
    weapon: e.weapon, ammo: e.ammo, reloading: Date.now() < e.reloadingUntil,
    dead: e.dead, down: !!e.down, color: e.color,
    slots: e.slots, slot: e.slot, attach: e.attach, vest: e.vest, helmet: e.helmet,
    gloo: e.gloo, grenades: e.grenades, medkits: e.medkits, stance: e.stance,
    emote: e.emote, emoteUntil: e.emoteUntil, dropY: Math.round(e.dropY || 0),
    skin: e.skin, ability: e.ability, abilityCdUntil: e.abilityCdUntil,
    shieldUntil: e.shieldUntil, revealUntil: e.revealUntil, inVehicle: e.inVehicle,
    swimming: !!e.swimming, speedUntil: e.speedUntil, placement: e.placement || 0,
    zipline: e.zipline ? { id: e.zipline.id, t: +e.zipline.t.toFixed(3), dir: e.zipline.dir } : null,
    pet: e.pet ? { x: Math.round(e.pet.x), y: Math.round(e.pet.y), angle: +(+e.pet.angle || 0).toFixed(2) } : undefined,
  };
}
function snapshot(room, full) {
  const now = Date.now();
  const alive = [...room.players.values(), ...room.bots].filter(e => !e.dead).length;
  const snap = {
    code: room.code, mode: room.mode, started: room.started, hostId: room.hostId,
    wave: room.wave, endsAt: room.endsAt, serverTime: now, now,
    players: [...room.players.values()].map(entSnap),
    bots: room.bots.map(entSnap),
    zombies: room.zombies.map(z => ({
      id: z.id, x: Math.round(z.x), y: Math.round(z.y), hp: Math.ceil(z.hp),
      maxHp: z.maxHp, giant: z.giant, angle: +z.angle.toFixed(2),
    })),
    bullets: room.bullets.map(b => ({ x: Math.round(b.x), y: Math.round(b.y),
      vx: Math.round(b.vx), vy: Math.round(b.vy), team: b.team })),
    gloo: room.gloo.map(g => ({ id: g.id, x: g.x, y: g.y, angle: g.angle, hp: Math.ceil(g.hp), maxHp: g.maxHp })),
    grenades: room.grenades.map(g => ({ id: g.id, x: Math.round(g.x), y: Math.round(g.y),
      h: Math.round(g.h), angle: +g.angle.toFixed(2) })),
    zone: room.zone ? { x: Math.round(room.zone.x), y: Math.round(room.zone.y),
      r: Math.round(room.zone.r), targetR: room.zone.targetR,
      phase: room.zone.phase, shrinksAt: room.zone.shrinksAt } : null,
    feed: room.feed.slice(-6),
    alive, totalPlayers: room.totalPlayers,
    vehicles: room.vehicles.map(v => ({ id: v.id, x: Math.round(v.x), y: Math.round(v.y),
      angle: +(+v.angle || 0).toFixed(2), hp: Math.ceil(v.hp), maxHp: v.maxHp,
      type: v.type, driverId: v.driverId, speed: Math.round(v.speed || 0) })),
    airdrop: room.airdrop ? { x: Math.round(room.airdrop.x), y: Math.round(room.airdrop.y),
      h: Math.round(room.airdrop.h), state: room.airdrop.state,
      planeX: Math.round(room.airdrop.planeX), planeY: Math.round(room.airdrop.planeY),
      angle: room.airdrop.angle } : null,
    env: room.env,
    hitEvents: room.hitEvents.slice(-24),
    slowmoUntil: room.slowmoUntil, winnerId: room.winnerId,
  };
  // loot + ziplines are mostly static: only send when changed / on full snapshot
  if (full || room.lootDirty) { snap.loot = room.loot; snap.ziplines = ZIPLINES; }
  return snap;
}
function broadcast(room) {
  const data = `data: ${JSON.stringify(snapshot(room, false))}\n\n`;
  room.lootDirty = false;
  for (const res of room.clients) { try { res.write(data); } catch (e) { /* closed */ } }
}
function feedPush(room, text) {
  room.feed.push({ text, t: Date.now() });
  if (room.feed.length > 8) room.feed.splice(0, room.feed.length - 8);
}
function hitPush(room, owner, x, y, dmg, head) {
  room.hitEvents.push({ id: id(), x: Math.round(x), y: Math.round(y),
    dmg: Math.round(dmg), head: !!head, t: Date.now(), ownerId: owner ? owner.id : null });
  if (room.hitEvents.length > 40) room.hitEvents.splice(0, room.hitEvents.length - 40);
}
function collideObstacles(room, e, r) {
  for (const o of OBSTACLES) {
    const cx = clamp(e.x, o.x, o.x + o.w), cy = clamp(e.y, o.y, o.y + o.h);
    const dx = e.x - cx, dy = e.y - cy, d2 = dx * dx + dy * dy;
    if (d2 < r * r) {
      if (d2 === 0) { e.y = o.y - r; continue; }
      const d = Math.sqrt(d2); e.x = cx + dx / d * r; e.y = cy + dy / d * r;
    }
  }
  if (room) for (const g of room.gloo) {
    const dx = e.x - g.x, dy = e.y - g.y;
    if (dx > 60 || dx < -60 || dy > 60 || dy < -60) continue;
    const d2 = dx * dx + dy * dy, rr = r + 30;
    if (d2 < rr * rr && d2 > 0) { const d = Math.sqrt(d2); e.x = g.x + dx / d * rr; e.y = g.y + dy / d * rr; }
  }
  e.x = clamp(e.x, r, WORLD.w - r); e.y = clamp(e.y, r, WORLD.h - r);
}
function losClear(a, b) {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(2, Math.min(10, Math.round(d / 90)));
  for (const o of OBSTACLES) {
    for (let i = 1; i < steps; i++) {
      const x = a.x + (b.x - a.x) * i / steps, y = a.y + (b.y - a.y) * i / steps;
      if (x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h) return false;
    }
  }
  return true;
}
// ---------- loot ----------
const LOOT_LABELS = { medkit: '🩹 علبة علاج', grenade: '💣 قنبلة', gloo: '🧊 جدار طاقة',
  scope: '🔭 سكوب', silencer: '🤫 كاتم صوت', mag: '🧲 مخزن ممتد', grip: '✋ قبضة ثابتة' };
const WEAPON_NAMES = { pistol: '🔫 مسدس', smg: '💨 رشاش خفيف', shotgun: '💥 شوتجن',
  rifle: '🎯 بندقية هجومية', sniper: '🔭 قناصة', minigun: '🌪️ ميني جن' };
function makeLoot(x, y, force) {
  const roll = Math.random();
  let kind, item, rarity;
  if (force) { kind = force.kind; item = force.item; rarity = force.rarity || 'legendary'; }
  else if (roll < .30) { kind = 'weapon';
    item = ['smg','shotgun','rifle','smg','rifle','sniper','minigun'][Math.floor(Math.random() * 7)];
    rarity = item === 'sniper' || item === 'minigun' ? 'epic' : item === 'rifle' ? 'rare' : 'common';
  } else if (roll < .48) { kind = 'attach';
    item = ['scope','silencer','mag','grip'][Math.floor(Math.random() * 4)]; rarity = 'rare';
  } else if (roll < .62) { kind = 'medkit'; item = 'medkit'; rarity = 'common';
  } else if (roll < .74) { kind = 'grenade'; item = 'grenade'; rarity = 'common';
  } else if (roll < .86) { kind = 'gloo'; item = 'gloo'; rarity = 'common';
  } else if (roll < .93) { kind = 'vest'; item = 1 + Math.floor(Math.random() * 3);
    rarity = item === 3 ? 'epic' : item === 2 ? 'rare' : 'common';
  } else { kind = 'helmet'; item = 1 + Math.floor(Math.random() * 3);
    rarity = item === 3 ? 'epic' : item === 2 ? 'rare' : 'common'; }
  const label = kind === 'weapon' ? WEAPON_NAMES[item]
    : kind === 'vest' ? '🦺 صديري مستوى ' + item
    : kind === 'helmet' ? '⛑️ خوذة مستوى ' + item
    : LOOT_LABELS[item] || item;
  return { id: id(), x: Math.round(x), y: Math.round(y), kind, item, rarity, label };
}
function spawnLoot(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    let x, y, tries = 0;
    do { x = 90 + Math.random() * (WORLD.w - 180); y = 90 + Math.random() * (WORLD.h - 180); tries++; }
    while (tries < 8 && (inWater(x, y) ||
      OBSTACLES.some(o => x > o.x - 20 && x < o.x + o.w + 20 && y > o.y - 20 && y < o.y + o.h + 20)));
    out.push(makeLoot(x, y));
  }
  return out;
}
function swapSlot(ent, i) {
  if (!ent.slots[i] || ent.slot === i) return false;
  ent.ammoBySlot[ent.slot] = ent.ammo;
  ent.slot = i; ent.weapon = ent.slots[i];
  ent.ammo = ent.ammoBySlot[i] != null ? ent.ammoBySlot[i] : WEAPONS[ent.weapon].mag;
  ent.reloadingUntil = 0;
  return true;
}
function applyLoot(room, ent, l) {
  let ok = false;
  if (l.kind === 'weapon') {
    if (ent.slots.includes(l.item)) return false;
    const empty = ent.slots[0] ? (ent.slots[1] ? -1 : 1) : 0;
    if (empty < 0) {
      const cur = WEAPONS[ent.slots[0]].dmg * WEAPONS[ent.slots[0]].pellets;
      const nxt = WEAPONS[l.item].dmg * WEAPONS[l.item].pellets;
      if (nxt <= cur) return false;
      ent.slots[0] = l.item; ent.ammoBySlot[0] = WEAPONS[l.item].mag;
      if (ent.slot === 0) { ent.weapon = l.item; ent.ammo = ent.ammoBySlot[0]; }
    } else {
      ent.slots[empty] = l.item; ent.ammoBySlot[empty] = WEAPONS[l.item].mag;
      if (ent.slot === 2) swapSlot(ent, empty);
    }
    ok = true;
  } else if (l.kind === 'attach') {
    const max = (l.item === 'mag' || l.item === 'grip') ? 2 : 1;
    if ((ent.attach[l.item] || 0) >= max) return false;
    ent.attach[l.item] = (ent.attach[l.item] || 0) + 1; ok = true;
  } else if (l.kind === 'vest') { if (l.item <= ent.vest) return false; ent.vest = l.item; ok = true;
  } else if (l.kind === 'helmet') { if (l.item <= ent.helmet) return false; ent.helmet = l.item; ok = true;
  } else if (l.kind === 'medkit') { if (ent.medkits >= 5) return false; ent.medkits++; ok = true;
  } else if (l.kind === 'grenade') { if (ent.grenades >= 5) return false; ent.grenades++; ok = true;
  } else if (l.kind === 'gloo') { if (ent.gloo >= 6) return false; ent.gloo++; ok = true; }
  if (ok) room.lootDirty = true;
  return ok;
}
function spawnVehicles() {
  return [
    { id: 'car1', x: 620, y: 620, angle: .4, hp: 300, maxHp: 300, type: 'car', driverId: null, speed: 0 },
    { id: 'car2', x: 1820, y: 520, angle: 2.6, hp: 300, maxHp: 300, type: 'car', driverId: null, speed: 0 },
    { id: 'car3', x: 1200, y: 1280, angle: 0, hp: 300, maxHp: 300, type: 'car', driverId: null, speed: 0 },
    { id: 'car4', x: 700, y: 1520, angle: 1.2, hp: 300, maxHp: 300, type: 'car', driverId: null, speed: 0 },
    { id: 'boat1', x: 1980, y: 1480, angle: -.6, hp: 220, maxHp: 220, type: 'boat', driverId: null, speed: 0 },
    { id: 'boat2', x: 2200, y: 1640, angle: 2.9, hp: 220, maxHp: 220, type: 'boat', driverId: null, speed: 0 },
  ];
}
// ---------- combat ----------
function aliveEnts(room) {
  return [...room.players.values(), ...room.bots].filter(e => !e.dead);
}
function damageEntity(room, ent, dmg, attacker, opts) {
  opts = opts || {};
  if (ent.dead || !room.started) return false;
  const now = Date.now();
  if (now < (ent.shieldUntil || 0) && !opts.zone) return false;
  let d = dmg;
  if (!opts.zone) {
    d *= (1 - .12 * (ent.vest || 0));
    if (opts.head) d *= (1 - .18 * (ent.helmet || 0));
  }
  ent.hp -= d;
  if (attacker && attacker !== ent) hitPush(room, attacker, ent.x, ent.y, d, opts.head);
  if (ent.hp > 0) return false;
  ent.hp = 0;
  const aliveBefore = aliveEnts(room).length;
  ent.dead = true; ent.inVehicle = null; ent.zipline = null;
  for (const v of room.vehicles) if (v.driverId === ent.id) { v.driverId = null; v.speed = 0; }
  if (attacker && attacker !== ent) {
    attacker.kills++; attacker.score += 100;
    if (room.mode !== 'br') attacker.coins += 15;
  }
  if (room.mode === 'br') {
    ent.placement = aliveBefore;
    feedPush(room, opts.zone ? '🌀 ' + ent.name + ' مات بره الزون'
      : '🎯 ' + (attacker ? attacker.name : '؟') + ' قتل ' + ent.name + ' (مركز ' + aliveBefore + ')');
    room.loot.push(makeLoot(ent.x + 14, ent.y, { kind: 'medkit', item: 'medkit', rarity: 'rare' }));
    if (ent.gloo > 0) room.loot.push(makeLoot(ent.x - 14, ent.y, { kind: 'gloo', item: 'gloo', rarity: 'rare' }));
    room.lootDirty = true;
    checkBREnd(room, attacker);
  } else {
    ent.respawnAt = now + 3000;
    if (attacker && attacker !== ent) feedPush(room, '🎯 ' + attacker.name + ' قتل ' + ent.name);
  }
  return true;
}
function checkBREnd(room, lastAttacker) {
  if (room.mode !== 'br' || !room.started || room.winnerId) return;
  const alive = aliveEnts(room);
  if (alive.length <= 1) {
    const winner = alive[0] || lastAttacker;
    room.winnerId = winner ? winner.id : null;
    if (winner) winner.placement = 1;
    room.slowmoUntil = Date.now() + 2600;
    room.endAt = Date.now() + 2600;
    feedPush(room, '🏆 الفائز: ' + (winner ? winner.name : '؟'));
  }
}
function hurtZombie(room, z, dmg, attacker) {
  z.hp -= dmg;
  if (attacker) hitPush(room, attacker, z.x, z.y, dmg, false);
  if (z.hp <= 0) {
    room.zombies = room.zombies.filter(x => x !== z);
    if (attacker) {
      attacker.kills++; attacker.score += z.giant ? 300 : 50;
      attacker.coins += z.giant ? 60 : 7;
    }
    if (z.giant) feedPush(room, '👹 العملاق وقع!');
  }
}
function hurtVehicle(room, v, dmg, attacker) {
  if (v.hp <= 0) return;
  v.hp -= dmg;
  if (v.hp <= 0) {
    v.hp = 0;
    feedPush(room, (v.type === 'boat' ? '⛵' : '🚗') + ' عربية انفجرت!');
    const driver = [...room.players.values(), ...room.bots].find(e => e.id === v.driverId);
    v.driverId = null; v.speed = 0;
    if (driver) { driver.inVehicle = null;
      damageEntity(room, driver, 35, attacker === driver ? null : attacker, {}); }
  }
}
function explode(room, x, y, owner) {
  const R = 115;
  for (const e of [...room.players.values(), ...room.bots]) {
    if (e.dead) continue;
    const d = Math.hypot(e.x - x, e.y - y);
    if (d < R) damageEntity(room, e, 72 * (1 - d / R) + 8, owner === e ? null : owner, {});
  }
  for (const z of [...room.zombies]) {
    const d = Math.hypot(z.x - x, z.y - y);
    if (d < R + (z.giant ? 30 : 0)) hurtZombie(room, z, 90 * (1 - d / (R + 30)) + 10, owner);
  }
  for (const g of room.gloo) {
    const d = Math.hypot(g.x - x, g.y - y);
    if (d < R) g.hp -= 160 * (1 - d / R);
  }
  room.gloo = room.gloo.filter(g => g.hp > 0);
  for (const v of room.vehicles) {
    const d = Math.hypot(v.x - x, v.y - y);
    if (d < R + 30) hurtVehicle(room, v, 120 * (1 - d / (R + 30)), owner);
  }
}
function shoot(room, shooter, angle, dmgMul) {
  const now = Date.now();
  if (shooter.dead || shooter.dropY > 2 || shooter.inVehicle || shooter.zipline) return false;
  if (room.bullets.length >= MAX_BULLETS) return false;
  const w = WEAPONS[shooter.weapon];
  if (now - shooter.lastShot < w.rate || now < shooter.reloadingUntil) return false;
  if (shooter.ammo <= 0) { shooter.reloadingUntil = now + w.reload; return false; }
  shooter.lastShot = now; shooter.ammo -= 1;
  const spread = w.spread * (shooter.attach && shooter.attach.grip ? .55 : 1);
  for (let i = 0; i < w.pellets; i++) {
    const a = angle + (Math.random() - .5) * 2 * spread;
    room.bullets.push({ x: shooter.x + Math.cos(angle) * 24, y: shooter.y + Math.sin(angle) * 24,
      vx: Math.cos(a) * w.speed, vy: Math.sin(a) * w.speed, dmg: w.dmg * (dmgMul || 1),
      team: shooter.team, owner: shooter, life: 1.4 });
  }
  if (shooter.ammo === 0) shooter.reloadingUntil = now + w.reload;
  return true;
}
// ---------- validated actions ----------
function doAction(room, ent, act) {
  const now = Date.now();
  if (!act || ent.dead || !room.started) return;
  if (act.type === 'gloo') {
    if (ent.gloo <= 0 || room.gloo.length >= MAX_GLOO) return;
    ent.gloo--;
    room.gloo.push({ id: id(), x: Math.round(ent.x + Math.cos(ent.angle) * 52),
      y: Math.round(ent.y + Math.sin(ent.angle) * 52), angle: +ent.angle.toFixed(2),
      hp: 240, maxHp: 240, expiresAt: now + 50000 });
  } else if (act.type === 'grenade') {
    if (ent.grenades <= 0 || room.grenades.length >= MAX_GRENADES) return;
    ent.grenades--;
    room.grenades.push({ id: id(), x: ent.x, y: ent.y, h: 0, angle: ent.angle,
      vx: Math.cos(ent.angle) * 430, vy: Math.sin(ent.angle) * 430, t: 0, fuse: 1.15, owner: ent });
  } else if (act.type === 'medkit') {
    if (ent.medkits <= 0 || ent.hp >= ent.maxHp) return;
    ent.medkits--; ent.healUntil = now + 4000; ent.healRate = 55 / 4;
  } else if (act.type === 'ability') {
    if (now < ent.abilityCdUntil) return;
    ent.abilityCdUntil = now + (ABILITIES[ent.ability] || 18) * 1000;
    if (ent.ability === 'speed') ent.speedUntil = now + 4000;
    else if (ent.ability === 'shield') ent.shieldUntil = now + 3000;
    else if (ent.ability === 'radar') {
      for (const e of [...room.players.values(), ...room.bots])
        if (e !== ent && !e.dead && dist2(e, ent) < 900 ** 2) e.revealUntil = now + 6000;
    } else if (ent.ability === 'rocket') {
      ent.dropY = Math.max(ent.dropY || 0, 8);
      ent.x = clamp(ent.x + Math.cos(ent.angle) * 55, 18, WORLD.w - 18);
      ent.y = clamp(ent.y + Math.sin(ent.angle) * 55, 18, WORLD.h - 18);
    }
  } else if (act.type === 'emote') {
    if (['dance', 'wave', 'laugh'].includes(act.kind)) {
      ent.emote = act.kind; ent.emoteUntil = now + 2600;
    }
  } else if (act.type === 'interact') {
    if (ent.inVehicle) {
      const v = room.vehicles.find(x => x.id === ent.inVehicle);
      if (v) { v.driverId = null; v.speed = 0;
        ent.x = clamp(v.x + Math.cos(v.angle + Math.PI / 2) * 55, 18, WORLD.w - 18);
        ent.y = clamp(v.y + Math.sin(v.angle + Math.PI / 2) * 55, 18, WORLD.h - 18); }
      ent.inVehicle = null;
      return;
    }
    let bestV = null, bd = 95 ** 2;
    for (const v of room.vehicles) {
      if (v.driverId || v.hp <= 0) continue;
      const d = dist2(v, ent);
      if (d < bd) { bd = d; bestV = v; }
    }
    if (bestV) {
      bestV.driverId = ent.id; ent.inVehicle = bestV.id;
      ent.x = bestV.x; ent.y = bestV.y;
      feedPush(room, (bestV.type === 'boat' ? '⛵' : '🚗') + ' ' + ent.name + ' ركب ' +
        (bestV.type === 'boat' ? 'قارب' : 'عربية'));
      return;
    }
    for (const z of ZIPLINES) {
      if (dist2({ x: z.x1, y: z.y1 }, ent) < 85 ** 2) {
        ent.zipline = { id: z.id, t: 0, dir: 1, lastT: 0, stallAt: now }; return;
      }
      if (dist2({ x: z.x2, y: z.y2 }, ent) < 85 ** 2) {
        ent.zipline = { id: z.id, t: 1, dir: -1, lastT: 1, stallAt: now }; return;
      }
    }
  }
}
// ---------- bots ----------
function makeBot(room, i, brMode) {
  const weapons = ['rifle', 'smg', 'shotgun', 'sniper', 'minigun'];
  const b = blankFields({
    id: 'bot' + i, name: BOT_NAMES[i % BOT_NAMES.length], team: 'enemy', isHost: false,
    x: 220 + (i % 5) * 460 + Math.random() * 220,
    y: 220 + Math.floor(i / 5) * 400 + Math.random() * 220,
    angle: 0, hp: 115, maxHp: 115, score: 0, kills: 0, coins: 0,
    weapon: 'pistol', ammo: WEAPONS.pistol.mag, reloadingUntil: 0, lastShot: 0,
    dead: false, respawnAt: 0, color: BOT_COLORS[i % BOT_COLORS.length],
    weapons, skill: .85 + Math.random() * .3,
    nextThink: 0, targetRef: null, visible: false, seenAt: 0,
    burstLeft: 0, burstPauseUntil: 0, strafeDir: Math.random() < .5 ? -1 : 1, strafeAt: 0,
    tx: 1200, ty: 900, moveSpeed: 235, wanderAt: 0, glooAt: 0, grenadeAt: 0, abilityAt: 0,
  });
  b.skin = SKIN_IDS[1 + (i % (SKIN_IDS.length - 1))];
  b.ability = Object.keys(ABILITIES)[i % 4];
  if (brMode) {
    b.gloo = 1; b.dropY = 45 + Math.random() * 30;
    if (inWater(b.x, b.y)) { b.x = 1500; b.y = 500 + i * 30; }
  } else {
    b.slots = [weapons[i % weapons.length], weapons[(i + 1) % weapons.length], 'pistol'];
    b.slot = 0; b.weapon = b.slots[0]; b.ammo = WEAPONS[b.weapon].mag;
    b.ammoBySlot = [b.ammo, WEAPONS[b.slots[1]].mag, WEAPONS.pistol.mag];
    b.gloo = 2; b.grenades = 1; b.medkits = 1; b.vest = 1;
  }
  b.tx = b.x; b.ty = b.y;
  return b;
}
function botThink(room, bot, now) {
  if (bot.dead || bot.dropY > 0) return;
  for (let i = room.loot.length - 1; i >= 0; i--) {
    const l = room.loot[i];
    if (Math.abs(l.x - bot.x) < 48 && Math.abs(l.y - bot.y) < 48 &&
        dist2(l, bot) < 48 ** 2 && applyLoot(room, bot, l)) room.loot.splice(i, 1);
  }
  let target = null, bestScore = 1e18;
  const consider = e => {
    if (e === bot || e.dead || e.dropY > 2) return;
    const score = dist2(e, bot) + e.hp * 220;
    if (score < bestScore) { bestScore = score; target = e; }
  };
  for (const p of room.players.values()) consider(p);
  for (const b of room.bots) consider(b);
  if (!target) { bot.targetRef = null; bot.visible = false; brWander(room, bot, now); return; }
  const dist = Math.hypot(target.x - bot.x, target.y - bot.y);
  const visible = dist < 660 && losClear(bot, target);
  if (visible && bot.targetRef !== target) bot.seenAt = now;
  if (!visible) bot.seenAt = now;
  bot.targetRef = target; bot.visible = visible;
  // equip best slot in BR
  if (room.mode === 'br') {
    let best = bot.slot, bs = -1;
    bot.slots.forEach((s, i) => { if (s) { const sc = WEAPONS[s].dmg * WEAPONS[s].pellets;
      if (sc > bs) { bs = sc; best = i; } } });
    if (best !== bot.slot) swapSlot(bot, best);
  }
  const ideal = bot.weapon === 'shotgun' ? 155 : bot.weapon === 'sniper' ? 540 : 310;
  bot.moveSpeed = 238 * bot.skill * (now < bot.speedUntil ? 1.6 : 1);
  const zone = room.zone;
  const outsideZone = zone && Math.hypot(bot.x - zone.x, bot.y - zone.y) > zone.r - 30;
  if (room.mode === 'br' && outsideZone && (!visible || dist > 300)) {
    bot.tx = zone.x + (Math.random() - .5) * zone.r;
    bot.ty = zone.y + (Math.random() - .5) * zone.r;
    bot.moveSpeed *= 1.12;
  } else if (!visible || dist > ideal + 75) {
    if (room.mode === 'br' && !visible && dist > 700) brWander(room, bot, now);
    else { bot.tx = target.x; bot.ty = target.y; }
  } else if (dist < ideal - 95) {
    const away = Math.atan2(bot.y - target.y, bot.x - target.x);
    bot.tx = bot.x + Math.cos(away) * 170; bot.ty = bot.y + Math.sin(away) * 170;
  } else {
    if (now > bot.strafeAt) { bot.strafeAt = now + 500 + Math.random() * 900;
      if (Math.random() < .6) bot.strafeDir *= -1; }
    const a = Math.atan2(target.y - bot.y, target.x - bot.x) + Math.PI / 2 * bot.strafeDir;
    bot.tx = bot.x + Math.cos(a) * 150; bot.ty = bot.y + Math.sin(a) * 150;
    bot.moveSpeed *= 1.05;
  }
  const flight = dist / WEAPONS[bot.weapon].speed;
  bot.angle = Math.atan2(target.y + (target.vy || 0) * flight * .8 - bot.y,
                         target.x + (target.vx || 0) * flight * .8 - bot.x);
  // items + ability, occasionally
  if (bot.hp < bot.maxHp * .5 && bot.medkits > 0 && (!visible || dist > 380))
    doAction(room, bot, { type: 'medkit' });
  if (visible && bot.hp < bot.maxHp * .45 && bot.gloo > 0 && now > bot.glooAt) {
    bot.glooAt = now + 6000;
    if (Math.random() < .75) doAction(room, bot, { type: 'gloo' });
  }
  if (visible && bot.grenades > 0 && dist > 190 && dist < 440 &&
      now > bot.grenadeAt && Math.random() < .3) {
    bot.grenadeAt = now + 9000;
    doAction(room, bot, { type: 'grenade' });
  }
  if (now > bot.abilityAt && Math.random() < .2) {
    bot.abilityAt = now + 12000;
    if ((bot.ability === 'shield' && bot.hp < bot.maxHp * .5) ||
        (bot.ability === 'speed' && (!visible || dist > 420)) ||
        (bot.ability === 'radar' && !visible) ||
        (bot.ability === 'rocket' && visible && bot.hp < bot.maxHp * .4))
      doAction(room, bot, { type: 'ability' });
  }
}
function brWander(room, bot, now) {
  bot.moveSpeed = 220 * bot.skill * (now < bot.speedUntil ? 1.6 : 1);
  let best = null, bd = 850 ** 2;
  for (const l of room.loot) {
    const useful = l.kind === 'weapon' ? !bot.slots.includes(l.item)
      : l.kind === 'vest' ? l.item > bot.vest
      : l.kind === 'helmet' ? l.item > bot.helmet
      : l.kind === 'attach' ? (bot.attach[l.item] || 0) < 1 : true;
    if (!useful) continue;
    const d = dist2(l, bot);
    if (d < bd) { bd = d; best = l; }
  }
  const zone = room.zone;
  const outsideZone = zone && Math.hypot(bot.x - zone.x, bot.y - zone.y) > zone.r * .8;
  if (best && !outsideZone) { bot.tx = best.x; bot.ty = best.y; }
  else if (zone) {
    if (now > bot.wanderAt || outsideZone) {
      bot.wanderAt = now + 2600;
      const a = Math.random() * Math.PI * 2, rr = Math.random() * Math.max(40, zone.targetR * .7);
      bot.tx = clamp(zone.x + Math.cos(a) * rr, 60, WORLD.w - 60);
      bot.ty = clamp(zone.y + Math.sin(a) * rr, 60, WORLD.h - 60);
    }
  } else if (now > bot.wanderAt) {
    bot.wanderAt = now + 2200;
    bot.tx = 180 + Math.random() * 2040; bot.ty = 180 + Math.random() * 1440;
  }
  bot.angle = Math.atan2(bot.ty - bot.y, bot.tx - bot.x);
}
function botMove(room, bot, dt) {
  let dx = bot.tx - bot.x, dy = bot.ty - bot.y;
  const d = Math.hypot(dx, dy);
  if (d < 8 || bot.dead) { bot.vx = bot.vy = 0; return; }
  dx /= d; dy /= d;
  const px = bot.x + dx * 72, py = bot.y + dy * 72;
  for (const o of OBSTACLES) {
    if (px > o.x - 16 && px < o.x + o.w + 16 && py > o.y - 16 && py < o.y + o.h + 16) {
      dx += (bot.x < o.x + o.w / 2 ? -1 : 1) * .9;
      dy += (bot.y < o.y + o.h / 2 ? -1 : 1) * .9;
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      break;
    }
  }
  const sp = Math.min(bot.moveSpeed || 220, d / Math.max(dt, .001));
  bot.vx = dx * sp; bot.vy = dy * sp;
  bot.x += bot.vx * dt; bot.y += bot.vy * dt;
  if (bot.dropY <= 0) collideObstacles(room, bot, 18);
  bot.x = clamp(bot.x, 18, WORLD.w - 18); bot.y = clamp(bot.y, 18, WORLD.h - 18);
}
// ---------- match flow ----------
function pickEnv(room, now) {
  let weather = room.weather;
  if (weather === 'auto') {
    if (room.mode === 'br') {
      const s = (now - room.startedAt) / 1000;
      weather = s < 60 ? 'clear' : s < 120 ? 'sunset' : s < 185 ? 'night' : 'rain';
    } else weather = room.autoWeather || (room.autoWeather =
      ['clear', 'clear', 'sunset', 'night', 'rain'][Math.floor(Math.random() * 5)]);
  }
  return { weather, timeOfDay: { clear: .35, sunset: .78, night: .95, rain: .5 }[weather] };
}
function resetEntForMatch(room, p) {
  const br = room.mode === 'br';
  p.hp = p.maxHp; p.dead = false; p.score = 0; p.kills = 0; p.coins = 0;
  p.attach = { scope: 0, silencer: 0, mag: 0, grip: 0 };
  p.vest = 0; p.helmet = 0; p.stance = 'stand'; p.emote = null; p.emoteUntil = 0;
  p.abilityCdUntil = 0; p.shieldUntil = 0; p.revealUntil = 0; p.speedUntil = 0;
  p.inVehicle = null; p.zipline = null; p.placement = 0; p.healUntil = 0;
  p.reloadingUntil = 0; p.lastShot = 0;
  if (br) {
    p.slots = [null, null, 'pistol']; p.slot = 2; p.weapon = 'pistol';
    p.ammo = WEAPONS.pistol.mag; p.ammoBySlot = [0, 0, p.ammo];
    p.gloo = 1; p.grenades = 0; p.medkits = 0;
    p.x = 850 + Math.random() * 700; p.y = 550 + Math.random() * 600; p.dropY = 70;
  } else {
    const second = p.owned.find(w => w !== p.weapon && w !== 'pistol') || null;
    p.slots = [p.weapon, second, 'pistol']; p.slot = 0;
    p.ammo = WEAPONS[p.weapon].mag;
    p.ammoBySlot = [p.ammo, second ? WEAPONS[second].mag : 0, WEAPONS.pistol.mag];
    p.gloo = 2; p.grenades = 2; p.medkits = 2; p.dropY = 0;
    p.x = 900 + Math.random() * 600; p.y = 1050 + Math.random() * 300;
  }
  if (p.pet) { p.pet.x = p.x - 40; p.pet.y = p.y + 40; }
}
function startMatch(room) {
  const now = Date.now();
  room.started = true; room.startedAt = now; room.bullets = []; room.zombies = [];
  room.gloo = []; room.grenades = []; room.feed = []; room.hitEvents = [];
  room.winnerId = null; room.slowmoUntil = 0; room.endAt = 0; room.autoWeather = null;
  room.wave = 0; room.waveState = 'waiting'; room.nextWaveAt = now + 1500;
  room.endsAt = now + (room.mode === 'versus' ? 180000 : 420000);
  for (const p of room.players.values()) resetEntForMatch(room, p);
  if (room.mode === 'versus') room.bots = [0, 1, 2, 3, 4].map(i => makeBot(room, i, false));
  else if (room.mode === 'br') {
    const n = Math.max(0, 20 - room.players.size);
    room.bots = Array.from({ length: n }, (_, i) => makeBot(room, i, true));
  } else room.bots = [];
  room.totalPlayers = room.players.size + room.bots.length;
  room.loot = spawnLoot(room.mode === 'br' ? 90 : 26);
  room.lootDirty = true;
  room.vehicles = spawnVehicles();
  room.zoneStage = 0; room.zoneDmgAt = 0;
  room.zone = room.mode === 'br'
    ? { x: 1200, y: 900, r: 1500, targetR: 950, phase: 'waiting', shrinksAt: now + 35000 }
    : null;
  room.airdrop = null;
  room.airdropAt = room.mode === 'br' ? now + 65000 : 0;
  room.env = pickEnv(room, now);
  if (room.mode === 'br') feedPush(room, '🪂 الماتش بدأ! جمّع لوت وخليك جوه الزون');
}
function spawnWave(room) {
  room.wave += 1;
  const count = 4 + room.wave * 3;
  for (let i = 0; i < count; i++) {
    const edge = Math.floor(Math.random() * 4);
    const z = { id: id(), giant: false,
      x: edge === 0 ? 50 : edge === 1 ? WORLD.w - 50 : Math.random() * WORLD.w,
      y: edge === 2 ? 50 : edge === 3 ? WORLD.h - 50 : Math.random() * WORLD.h,
      hp: 40 + room.wave * 14, speed: 58 + Math.random() * 36 + room.wave * 3,
      dmg: 8 + room.wave, angle: 0, lastHit: 0, vx: 0, vy: 0 };
    z.maxHp = z.hp; room.zombies.push(z);
  }
  if (room.wave % 5 === 0) {
    const g = { id: id(), giant: true, x: WORLD.w / 2, y: 110,
      hp: 900 + room.wave * 160, speed: 44, dmg: 30, angle: 0, lastHit: 0, vx: 0, vy: 0 };
    g.maxHp = g.hp; room.zombies.push(g);
    feedPush(room, '👹 العملاق جاي!');
  }
  room.waveState = 'active';
}
function zoneTick(room, now) {
  const z = room.zone;
  if (!z) return;
  const stage = ZONE_STAGES[Math.min(room.zoneStage, ZONE_STAGES.length - 1)];
  if (z.phase === 'waiting' && now >= z.shrinksAt && room.zoneStage < ZONE_STAGES.length) {
    z.phase = 'shrinking';
    z.fromX = z.x; z.fromY = z.y; z.fromR = z.r;
    const a = Math.random() * Math.PI * 2;
    const rr = Math.random() * Math.max(0, z.r - stage.r) * .55;
    z.toX = clamp(z.x + Math.cos(a) * rr, stage.r * .4, WORLD.w - stage.r * .4);
    z.toY = clamp(z.y + Math.sin(a) * rr, stage.r * .4, WORLD.h - stage.r * .4);
    z.targetR = stage.r; z.shrinkStart = now; z.shrinkDur = stage.shrink * 1000;
    feedPush(room, '🌀 الزون بيضيق!');
  } else if (z.phase === 'shrinking') {
    const t = Math.min(1, (now - z.shrinkStart) / z.shrinkDur);
    z.x = z.fromX + (z.toX - z.fromX) * t;
    z.y = z.fromY + (z.toY - z.fromY) * t;
    z.r = z.fromR + (z.targetR - z.fromR) * t;
    if (t >= 1) {
      room.zoneStage++;
      if (room.zoneStage >= ZONE_STAGES.length) { z.phase = 'done'; z.shrinksAt = 0; }
      else { z.phase = 'waiting';
        z.shrinksAt = now + ZONE_STAGES[room.zoneStage].wait * 1000;
        z.targetR = ZONE_STAGES[room.zoneStage].r; }
    }
  }
  if (now >= room.zoneDmgAt) {
    room.zoneDmgAt = now + 500;
    const dps = ZONE_STAGES[Math.min(room.zoneStage, ZONE_STAGES.length - 1)].dps;
    for (const e of [...room.players.values(), ...room.bots]) {
      if (e.dead || e.dropY > 2) continue;
      if (Math.hypot(e.x - z.x, e.y - z.y) > z.r)
        damageEntity(room, e, Math.max(1, Math.round(dps / 2)), null, { zone: true });
    }
  }
}
function airdropTick(room, now, dt) {
  if (room.mode !== 'br') return;
  if (!room.airdrop && room.airdropAt && now >= room.airdropAt) {
    const zone = room.zone;
    const x = clamp(zone.x + (Math.random() - .5) * zone.r, 150, WORLD.w - 150);
    const y = clamp(zone.y + (Math.random() - .5) * zone.r, 150, WORLD.h - 150);
    room.airdrop = { x, y, h: 60, state: 'plane', planeX: -150, planeY: y, angle: 0, dropAt: now + 5200 };
    feedPush(room, '✈️ إنزال جوي في الطريق! لوت نادر جاي');
  }
  const a = room.airdrop;
  if (!a) return;
  if (a.state === 'plane') {
    a.planeX += 540 * dt;
    if (a.planeX >= a.x - 60 || now >= a.dropAt) { a.state = 'falling'; a.h = 60; }
  } else if (a.state === 'falling') {
    a.h = Math.max(0, a.h - 10 * dt);
    a.planeX += 540 * dt;
    if (a.h <= 0) {
      a.state = 'landed'; a.landedAt = now;
      room.loot.push(makeLoot(a.x, a.y, { kind: 'weapon',
        item: Math.random() < .5 ? 'sniper' : 'minigun', rarity: 'legendary' }));
      room.loot.push(makeLoot(a.x + 34, a.y + 10, { kind: 'vest', item: 3, rarity: 'legendary' }));
      room.loot.push(makeLoot(a.x - 34, a.y + 10, { kind: 'helmet', item: 3, rarity: 'legendary' }));
      room.loot.push(makeLoot(a.x, a.y + 40, { kind: 'attach', item: 'scope', rarity: 'legendary' }));
      room.loot.push(makeLoot(a.x + 20, a.y - 34, { kind: 'medkit', item: 'medkit', rarity: 'epic' }));
      room.lootDirty = true;
      feedPush(room, '📦 الإنزال الجوي وصل الأرض!');
    }
  } else if (a.state === 'landed' && now - a.landedAt > 45000) {
    room.airdrop = null;
    room.airdropAt = now + 75000;
  }
}
function ziplineTick(room, ent, dt, now) {
  const z = ZIPLINES.find(x => x.id === ent.zipline.id);
  if (!z) { ent.zipline = null; return; }
  const len = Math.hypot(z.x2 - z.x1, z.y2 - z.y1);
  if (Math.abs(ent.zipline.t - ent.zipline.lastT) > .0001) {
    ent.zipline.lastT = ent.zipline.t; ent.zipline.stallAt = now;
  } else if (now - ent.zipline.stallAt > 300) {
    ent.zipline.t += ent.zipline.dir * (210 * dt) / len;
    ent.zipline.lastT = ent.zipline.t;
  }
  const t = clamp(ent.zipline.t, 0, 1);
  ent.x = z.x1 + (z.x2 - z.x1) * t;
  ent.y = z.y1 + (z.y2 - z.y1) * t;
  if ((ent.zipline.dir > 0 && t >= 1) || (ent.zipline.dir < 0 && t <= 0)) ent.zipline = null;
}
function tickRoom(room, dt) {
  if (!room.started) return;
  const now = Date.now();
  // end conditions
  if (room.endAt && now >= room.endAt) { room.started = false; room.bullets = []; return; }
  if (room.mode === 'versus' && now >= room.endsAt) {
    const all = [...room.players.values(), ...room.bots].sort((a, b) => b.score - a.score);
    room.winnerId = all[0] ? all[0].id : null;
    room.started = false; room.bullets = []; return;
  }
  room.env = pickEnv(room, now);
  const ents = [...room.players.values(), ...room.bots];
  // per-entity upkeep
  for (const e of ents) {
    if (e.reloadingUntil && now >= e.reloadingUntil) { e.ammo = magSize(e); e.reloadingUntil = 0; }
    if (e.dropY > 0) e.dropY = Math.max(0, e.dropY - (e.dropY > 12 ? 17.5 : 11) * dt);
    e.swimming = !e.inVehicle && inWater(e.x, e.y) && e.dropY <= 0;
    if (e.healUntil && now < e.healUntil && !e.dead)
      e.hp = Math.min(e.maxHp, e.hp + (e.healRate || 0) * dt);
    if (e.zipline) ziplineTick(room, e, dt, now);
    if (room.mode !== 'br' && e.dead && now >= e.respawnAt) {
      e.dead = false; e.hp = e.maxHp; e.ammo = magSize(e);
      e.x = 250 + Math.random() * 1900; e.y = 250 + Math.random() * 1300;
      if (e.pet) { e.pet.x = e.x - 40; e.pet.y = e.y + 40; }
    }
  }
  // players: pet fetch + loot pickup
  for (const p of room.players.values()) {
    if (p.dead || p.dropY > 0) continue;
    if (p.pet) {
      let tx = p.x - Math.cos(p.angle) * 52, ty = p.y - Math.sin(p.angle) * 52, fetching = null;
      let bd = 320 ** 2;
      for (const l of room.loot) {
        const d = dist2(l, p);
        if (d < bd) { bd = d; fetching = l; }
      }
      if (fetching) { tx = fetching.x; ty = fetching.y; }
      const dx = tx - p.pet.x, dy = ty - p.pet.y, d = Math.hypot(dx, dy);
      if (d > 10) {
        const sp = Math.min(360, d / Math.max(dt, .001));
        p.pet.x += dx / d * sp * dt; p.pet.y += dy / d * sp * dt;
        p.pet.angle = Math.atan2(dy, dx);
      }
      if (fetching && Math.hypot(fetching.x - p.pet.x, fetching.y - p.pet.y) < 42 &&
          applyLoot(room, p, fetching)) {
        room.loot = room.loot.filter(l => l !== fetching);
        feedPush(room, '🐾 رفيق ' + p.name + ' جاب له: ' + fetching.label);
      }
    }
    for (let i = room.loot.length - 1; i >= 0; i--) {
      const l = room.loot[i];
      if (Math.abs(l.x - p.x) < 46 && Math.abs(l.y - p.y) < 46 && applyLoot(room, p, l)) {
        room.loot.splice(i, 1);
        feedPush(room, '🎒 ' + p.name + ' خد: ' + l.label);
      }
    }
  }
  if (room.mode === 'zombie') {
    if (room.waveState === 'waiting' && now >= room.nextWaveAt) spawnWave(room);
    if (room.waveState === 'active' && room.zombies.length === 0) {
      room.waveState = 'waiting'; room.nextWaveAt = now + 4000;
      for (const p of room.players.values()) {
        p.coins += 10 + room.wave * 2; p.hp = Math.min(p.maxHp, p.hp + 25);
      }
      feedPush(room, '✅ عدّيتوا الموجة ' + room.wave + '!');
    }
    const alive = [...room.players.values()].filter(p => !p.dead);
    for (const z of room.zombies) {
      if (!alive.length) break;
      const target = alive.reduce((a, b) => dist2(z, a) < dist2(z, b) ? a : b);
      const dx = target.x - z.x, dy = target.y - z.y, d = Math.hypot(dx, dy) || 1;
      z.angle = Math.atan2(dy, dx); z.vx = dx / d * z.speed; z.vy = dy / d * z.speed;
      if (d > (z.giant ? 50 : 32)) {
        z.x += z.vx * dt; z.y += z.vy * dt;
        collideObstacles(room, z, z.giant ? 34 : 18);
      } else if (now - z.lastHit > 700) {
        z.lastHit = now;
        damageEntity(room, target, z.dmg, null, {});
      }
    }
  }
  if (room.mode === 'br') { zoneTick(room, now); airdropTick(room, now, dt); }
  // bots: staggered think + cheap movement/shooting
  for (let i = 0; i < room.bots.length; i++) {
    const b = room.bots[i];
    if (now >= b.nextThink) {
      botThink(room, b, now);
      const nearPlayer = [...room.players.values()].some(p => dist2(p, b) < 1000 ** 2);
      b.nextThink = now + (nearPlayer ? 140 + (i % 5) * 18 : 380) + Math.random() * 40;
    }
    botMove(room, b, dt);
    const t = b.targetRef;
    if (t && b.visible && !b.dead && !t.dead && b.dropY <= 0) {
      const dist = Math.hypot(t.x - b.x, t.y - b.y);
      const react = 200 / b.skill * (t.attach && t.attach.silencer ? 1.5 : 1);
      if (dist < 660 && now - b.seenAt > react && now >= b.burstPauseUntil) {
        if (b.burstLeft <= 0) b.burstLeft = 6;
        const err = (Math.random() - .5) * 2 * .04 / b.skill *
          (t.stance === 'prone' ? 1.5 : t.stance === 'crouch' ? 1.25 : 1);
        if (shoot(room, b, b.angle + err, 1.05)) {
          b.burstLeft -= 1;
          if (b.burstLeft <= 0) b.burstPauseUntil = now + 320 * (.7 + Math.random() * .6);
        }
      }
    }
  }
  // grenades
  room.grenades = room.grenades.filter(g => {
    g.t += dt; g.x += g.vx * dt; g.y += g.vy * dt;
    g.h = Math.sin(Math.PI * Math.min(1, g.t / g.fuse)) * 42;
    if (g.t >= g.fuse) { explode(room, g.x, g.y, g.owner); return false; }
    return true;
  });
  if (room.gloo.length) room.gloo = room.gloo.filter(g => g.hp > 0 && now < g.expiresAt);
  // vehicles: run-over
  for (const v of room.vehicles) {
    if (!v.driverId || Math.abs(v.speed || 0) < 240 || v.hp <= 0) continue;
    const driver = ents.find(e => e.id === v.driverId);
    for (const e of ents) {
      if (e === driver || e.dead || e.inVehicle) continue;
      if (Math.abs(e.x - v.x) < 58 && Math.abs(e.y - v.y) < 58 &&
          dist2(e, v) < 52 ** 2 && now > (e.vehHitAt || 0)) {
        e.vehHitAt = now + 900;
        damageEntity(room, e, 48, driver, {});
        feedPush(room, '🚗 ' + (driver ? driver.name : '') + ' دهس ' + e.name + '!');
      }
    }
    for (const z of [...room.zombies])
      if (dist2(z, v) < 56 ** 2) hurtZombie(room, z, 80, driver);
  }
  // bullets
  room.bullets = room.bullets.filter(b => {
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < 0 || b.y < 0 || b.x > WORLD.w || b.y > WORLD.h) return false;
    for (const o of OBSTACLES)
      if (b.x > o.x && b.x < o.x + o.w && b.y > o.y && b.y < o.y + o.h) return false;
    for (const g of room.gloo) {
      if (Math.abs(b.x - g.x) > 40 || Math.abs(b.y - g.y) > 40) continue;
      if (dist2(b, g) < 36 ** 2) {
        g.hp -= b.dmg;
        if (g.hp <= 0) room.gloo = room.gloo.filter(x => x !== g);
        return false;
      }
    }
    for (const v of room.vehicles) {
      if (v.hp <= 0 || (b.owner && b.owner.id === v.driverId)) continue;
      if (Math.abs(b.x - v.x) < 46 && Math.abs(b.y - v.y) < 46 && dist2(b, v) < 44 ** 2) {
        hurtVehicle(room, v, b.dmg, b.owner); return false;
      }
    }
    if (b.team === 'player') {
      for (const z of room.zombies) {
        const r = z.giant ? 40 : 23;
        if (Math.abs(b.x - z.x) < r && Math.abs(b.y - z.y) < r && dist2(b, z) < r * r) {
          const head = Math.random() < .15;
          hurtZombie(room, z, b.dmg * (head ? 2 : 1), b.owner);
          return false;
        }
      }
    }
    for (const e of ents) {
      if (e === b.owner || e.dead || e.dropY > 3) continue;
      if (room.mode === 'zombie' && b.team === 'player') continue;   // no friendly fire in co-op
      const r = e.stance === 'prone' ? 14 : e.stance === 'crouch' ? 18 : 22;
      if (Math.abs(b.x - e.x) > r || Math.abs(b.y - e.y) > r) continue;
      if (dist2(b, e) < r * r) {
        const head = Math.random() < .18;
        damageEntity(room, e, b.dmg * (head ? 2 : 1), b.owner, { head });
        return false;
      }
    }
    return true;
  });
  if (room.hitEvents.length) room.hitEvents = room.hitEvents.filter(h => now - h.t < 1600);
  if (room.feed.length) room.feed = room.feed.filter(f => now - f.t < 9000);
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
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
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
    if (parts[0] === 'api' && parts[1] === 'health')
      return sendJson(res, 200, { ok: true, rooms: rooms.size });
    if (parts[0] === 'api' && parts[1] === 'rooms' && req.method === 'POST' && parts.length === 2) {
      const body = await readBody(req);
      const { room, player } = makeRoom(body.mode, body.name, body.weather);
      applyJoinPrefs(player, body);
      return sendJson(res, 200, { code: room.code, playerId: player.id, snapshot: snapshot(room, true) });
    }
    if (parts[0] === 'api' && parts[1] === 'rooms' && parts[2]) {
      const room = rooms.get(parts[2].toUpperCase());
      if (!room) return sendJson(res, 404, { error: 'الغرفة مش موجودة، اتأكد من الكود' });
      const action = parts[3];
      if (action === 'join' && req.method === 'POST') {
        const body = await readBody(req);
        if (room.players.size >= 8) return sendJson(res, 403, { error: 'الغرفة مليانة' });
        const player = makePlayer(body.name, false);
        applyJoinPrefs(player, body);
        room.players.set(player.id, player);
        broadcast(room);
        return sendJson(res, 200, { code: room.code, playerId: player.id, snapshot: snapshot(room, true) });
      }
      if (action === 'events' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
          Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(`data: ${JSON.stringify(snapshot(room, true))}\n\n`);
        room.clients.add(res);
        const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 20000);
        req.on('close', () => { clearInterval(ping); room.clients.delete(res); });
        return;
      }
      if (action === 'start' && req.method === 'POST') {
        const body = await readBody(req);
        if (body.playerId !== room.hostId)
          return sendJson(res, 403, { error: 'صاحب الغرفة بس يقدر يبدأ' });
        startMatch(room);
        room.lootDirty = true;
        broadcast(room);
        return sendJson(res, 200, { ok: true, snapshot: snapshot(room, true) });
      }
      if (action === 'state' && req.method === 'POST') {
        const body = await readBody(req);
        const p = room.players.get(body.playerId);
        if (!p) return sendJson(res, 404, { error: 'اللاعب مش موجود' });
        const now = Date.now();
        const prevX = p.x, prevY = p.y;
        p.lastSeen = now;
        if (SKIN_IDS.includes(body.skin)) p.skin = body.skin;
        if (ABILITIES[body.ability]) p.ability = body.ability;
        if (!p.dead && room.started) {
          if (typeof body.x === 'number') p.x = clamp(body.x, 18, WORLD.w - 18);
          if (typeof body.y === 'number') p.y = clamp(body.y, 18, WORLD.h - 18);
          if (typeof body.angle === 'number') p.angle = body.angle;
          p.vx = (p.x - prevX) * 12; p.vy = (p.y - prevY) * 12;
          if (!p.inVehicle && !p.zipline) collideObstacles(room, p, 18);
          if (['stand', 'crouch', 'prone'].includes(body.stance)) p.stance = body.stance;
          // slot swap (validated) / legacy weapon select outside BR
          if (Number.isInteger(body.slot) && body.slot >= 0 && body.slot <= 2)
            swapSlot(p, body.slot);
          if (room.mode !== 'br' && WEAPONS[body.weapon] && p.owned.includes(body.weapon) &&
              body.weapon !== p.weapon) {
            const i = p.slots.indexOf(body.weapon);
            if (i >= 0) swapSlot(p, i);
            else { p.slots[0] = body.weapon; p.ammoBySlot[0] = WEAPONS[body.weapon].mag; swapSlot(p, 0); }
          }
          // vehicle state accepted only from its driver
          if (body.vehicle && p.inVehicle === body.vehicle.id) {
            const v = room.vehicles.find(x => x.id === body.vehicle.id && x.driverId === p.id);
            if (v) {
              if (typeof body.vehicle.x === 'number') v.x = clamp(body.vehicle.x, 30, WORLD.w - 30);
              if (typeof body.vehicle.y === 'number') v.y = clamp(body.vehicle.y, 30, WORLD.h - 30);
              if (typeof body.vehicle.angle === 'number') v.angle = body.vehicle.angle;
              if (typeof body.vehicle.speed === 'number') v.speed = clamp(body.vehicle.speed, -260, 620);
              p.x = v.x; p.y = v.y;
            }
          }
          if (p.zipline && typeof body.ziplineT === 'number')
            p.zipline.t = clamp(body.ziplineT, 0, 1);
          if (Array.isArray(body.actions))
            for (const act of body.actions.slice(0, 8)) doAction(room, p, act);
          const w = WEAPONS[p.weapon];
          if (body.reload && p.ammo < magSize(p) && now >= p.reloadingUntil)
            p.reloadingUntil = now + w.reload;
          if (body.firing) shoot(room, p, p.angle, 1);
        }
        return sendJson(res, 200, { ok: true });
      }
      if (!action && req.method === 'GET') return sendJson(res, 200, snapshot(room, true));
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
