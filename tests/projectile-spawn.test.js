'use strict';

// 弹体出生点扫掠的确定性测试（不监听端口，直接驱动 Room）：
//   1. 空旷处子弹仍从正常的炮口位置射出，方向不变；
//   2. 10px 标准墙贴墙开火：子弹从墙面近侧反射，不会出现在墙后；
//   3. 1px 超薄墙贴墙开火：修复前会直接出现在墙后，修复后必须从近侧反射；
//   4. 弹体半径放大（仍小于坦克半径）时，炮口距离和扫掠半径一起自适应。

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Room,
  AMMO_MAX,
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SPEED,
} = require('../server');
const physics = require('../physics');

function makeWs() {
  const messages = [];
  return {
    readyState: 1,
    messages,
    send(data) {
      messages.push(JSON.parse(data));
    },
  };
}

function makePlayer(id, ws) {
  return {
    id,
    name: id,
    ws,
    color: '#ffffff',
    team: null,
    score: 0,
    x: 0,
    y: 0,
    angle: 0,
    alive: true,
    hp: 5,
    cooldown: 0,
    input: { forward: false, backward: false, left: false, right: false, shoot: false },
    shield: false,
    speedBoostRemaining: 0,
    tripleReady: false,
    homingReady: false,
    laserReady: false,
    mineReady: false,
    invisibleRemaining: 0,
    spawnProtectRemaining: 0,
    spawnAnimRemaining: 0,
    ammo: AMMO_MAX,
    ammoReloadAcc: 0,
    ammoPickupGain: 0,
    respawnRemaining: 0,
  };
}

function makeRoom() {
  const room = new Room('TEST');
  room.mode = 'classic';
  room.state = 'playing';
  const ws = makeWs();
  const p = makePlayer('p1', ws);
  room.players.set(p.id, p);
  room.startRound();
  room.stopTicking();
  room.maze.rects = [];
  room.items = [];
  room.mines = [];
  p.spawnAnimRemaining = 0;
  p.spawnProtectRemaining = 0;
  p.hp = room.maxHp;
  p.ammo = AMMO_MAX;
  p.cooldown = 0;
  p.input.shoot = false;
  return { room, p };
}

function place(p, x, y, angle = 0) {
  p.x = x;
  p.y = y;
  p.angle = angle;
}

function assertClear(rects, x, y, radius) {
  for (const rect of rects) {
    assert.equal(
      physics.circleRectOverlap(x, y, radius, rect),
      null,
      `弹体出生点嵌进了墙体: (${x}, ${y})`
    );
  }
}

test('空旷处子弹仍从正常炮口位置射出', () => {
  const { room, p } = makeRoom();
  try {
    place(p, 300, 300, 0);
    const spawn = room.resolveProjectileSpawn(p, 0, BULLET_RADIUS, BULLET_SPEED);

    const muzzleDist = TANK_RADIUS + BULLET_RADIUS + 2;
    assert.ok(Math.abs(spawn.x - (300 + muzzleDist)) < 1e-6, `炮口 x 异常: ${spawn.x}`);
    assert.ok(Math.abs(spawn.y - 300) < 1e-6, `炮口 y 异常: ${spawn.y}`);
    assert.ok(Math.abs(spawn.vx - BULLET_SPEED) < 1e-6, `速度 x 异常: ${spawn.vx}`);
    assert.ok(Math.abs(spawn.vy) < 1e-6, `速度 y 异常: ${spawn.vy}`);
  } finally {
    room.stopTicking();
  }
});

test('10px 标准墙：贴墙开火从墙面近侧反射，不会出现在墙后', () => {
  const { room, p } = makeRoom();
  try {
    place(p, 300, 300, 0);
    const wall = { cx: 320, cy: 300, hw: 5, hh: 100, angle: 0 };
    room.maze.rects = [wall];

    const spawn = room.resolveProjectileSpawn(p, 0, BULLET_RADIUS, BULLET_SPEED);
    const nearFace = 315;
    assert.ok(spawn.vx < 0, `贴墙开火应朝反方向反射，实际 vx=${spawn.vx}`);
    assert.ok(spawn.x < nearFace, `子弹不应出现在墙后，实际 x=${spawn.x}`);
    assert.ok(
      Math.abs(spawn.x - (nearFace - BULLET_RADIUS)) < 0.05,
      `出生点应贴在墙面近侧，实际 x=${spawn.x}`
    );
    assertClear(room.maze.rects, spawn.x, spawn.y, BULLET_RADIUS);
  } finally {
    room.stopTicking();
  }
});

test('1px 超薄墙：贴墙开火不会越到墙后', () => {
  const { room, p } = makeRoom();
  try {
    place(p, 300, 300, 0);
    // 近面 x=315、远面 x=316：旧逻辑的炮口点在 321，会直接出现在墙后。
    const wall = { cx: 315.5, cy: 300, hw: 0.5, hh: 100, angle: 0 };
    room.maze.rects = [wall];

    const spawn = room.resolveProjectileSpawn(p, 0, BULLET_RADIUS, BULLET_SPEED);
    assert.ok(spawn.vx < 0, `贴墙开火应朝反方向反射，实际 vx=${spawn.vx}`);
    assert.ok(spawn.x < 315, `子弹不应越过薄墙，实际 x=${spawn.x}`);
    assert.ok(spawn.x < 300 + TANK_RADIUS + BULLET_RADIUS + 2, '出生点不应是越墙的旧炮口点');
    assertClear(room.maze.rects, spawn.x, spawn.y, BULLET_RADIUS);

    // 走真实开火路径，确认 tick 里也确实使用这套出生点逻辑。
    p.ammo = AMMO_MAX;
    p.cooldown = 0;
    p.input.shoot = true;
    room.tick();
    p.input.shoot = false;

    const bullet = room.bullets[0];
    assert.ok(bullet, '应打出一发子弹');
    assert.ok(bullet.vx < 0, `实际子弹应反射，实际 vx=${bullet.vx}`);
    assert.ok(bullet.x < 315, `实际子弹不应在薄墙另一侧，实际 x=${bullet.x}`);
  } finally {
    room.stopTicking();
  }
});

test('弹体半径放大但小于坦克半径时，出生点扫掠仍自适应', () => {
  const { room, p } = makeRoom();
  try {
    place(p, 300, 300, 0);
    const wall = { cx: 320, cy: 300, hw: 5, hh: 100, angle: 0 };
    room.maze.rects = [wall];

    const radius = TANK_RADIUS - 1;
    const spawn = room.resolveProjectileSpawn(p, 0, radius, BULLET_SPEED);
    assert.ok(spawn.vx < 0, `放大半径后仍应反射，实际 vx=${spawn.vx}`);
    assert.ok(spawn.x < 315, `放大半径后仍不应越墙，实际 x=${spawn.x}`);
    assert.ok(
      Math.abs(spawn.x - (315 - radius)) < 0.05,
      `出生点应随半径贴到墙面近侧，实际 x=${spawn.x}`
    );
    assertClear(room.maze.rects, spawn.x, spawn.y, radius);
  } finally {
    room.stopTicking();
  }
});
