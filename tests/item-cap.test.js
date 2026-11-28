'use strict';

// 场上普通道具数量上限的确定性单元测试（不监听端口，直接驱动 Room）：
//   1. 上限常量与设计一致（10 个）；
//   2. 场上达到上限后，刷新计时到点也不再生成；
//   3. 少于上限时仍按 15 秒间隔补刷；
//   4. 拾取腾出位置后不会立刻补刷，要继续等下一次计时。

const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, ITEM_MAX_ON_FIELD } = require('../server');

function makeWs() {
  const messages = [];
  return {
    readyState: 1, // WebSocket.OPEN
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
    score: 0,
    x: 0,
    y: 0,
    angle: 0,
    alive: true,
    cooldown: 0,
    input: { forward: false, backward: false, left: false, right: false, shoot: false },
    shield: false,
    speedBoostRemaining: 0,
    tripleReady: false,
    homingReady: false,
    invisibleRemaining: 0,
    spawnProtectRemaining: 0,
    spawnAnimRemaining: 0,
  };
}

function makeRoom(playerCount = 2) {
  const room = new Room('TEST');
  // 用经典模式避免复活逻辑干扰；本文件只关心刷新与拾取本身。
  room.mode = 'classic';
  room.state = 'playing';
  const sockets = [];
  for (let i = 0; i < playerCount; i++) {
    const ws = makeWs();
    sockets.push(ws);
    const p = makePlayer(`p${i + 1}`, ws);
    room.players.set(p.id, p);
  }
  room.startRound();
  room.stopTicking(); // 测试里手动调用 tick()，不让真实定时器参与
  // 默认跳过开局重生动画；需要"不参与拾取"的用例再把 spawnAnimRemaining 设回去。
  for (const p of room.players.values()) p.spawnAnimRemaining = 0;
  return { room, sockets };
}

// 造一批假道具：坐标只要远离实体坦克即可（拾取逻辑只按距离判定，
// 不校验道具本身是否压墙），id 避开 nextItemId，避免和后续刷新撞号。
function makeItems(count, x0, y0) {
  return Array.from({ length: count }, (_, i) => ({
    id: 100 + i,
    type: 'shield',
    x: x0 + i * 40,
    y: y0,
    cellR: 0,
    cellC: 0,
  }));
}

test('场上普通道具上限为 10 个', () => {
  assert.equal(ITEM_MAX_ON_FIELD, 10);
});

test('场上道具达到上限后，刷新计时到点也不再生成', () => {
  const { room } = makeRoom(2);
  try {
    room.items = makeItems(ITEM_MAX_ON_FIELD, 100, 100);
    // 玩家留在重生动画里（不参与拾取），避免脚下的道具被捡走影响数量断言
    for (const p of room.players.values()) p.spawnAnimRemaining = 999;
    // 连续多次走满刷新间隔，场上数量始终不应超过上限
    for (let i = 0; i < 20; i++) {
      room.itemSpawnAcc = 15;
      room.tick();
    }
    assert.equal(room.items.length, ITEM_MAX_ON_FIELD, '达到上限后不应继续生成');
    assert.ok(room.itemSpawnAcc < 15, '到上限时刷新计时仍应被消耗');
  } finally {
    room.stopTicking();
  }
});

test('场上道具少于上限时，计时到点会补刷一个', () => {
  const { room } = makeRoom(2);
  try {
    room.items = makeItems(ITEM_MAX_ON_FIELD - 1, 100, 100);
    for (const p of room.players.values()) p.spawnAnimRemaining = 999;
    room.itemSpawnAcc = 15;
    room.tick();
    assert.equal(room.items.length, ITEM_MAX_ON_FIELD, '未到上限时应补刷一个');
  } finally {
    room.stopTicking();
  }
});

test('拾取道具腾出位置后不会立刻补刷，要等下一次刷新计时', () => {
  const { room, sockets } = makeRoom(2);
  try {
    const [a, b] = [...room.players.values()];
    // 只有 a 是实体：放在 a 脚下的那颗会被捡走，其余 9 颗在远处不受影响。
    a.spawnAnimRemaining = 0;
    b.spawnAnimRemaining = 999;
    const items = makeItems(ITEM_MAX_ON_FIELD - 1, a.x + 200, a.y);
    items.push({ id: 999, type: 'shield', x: a.x, y: a.y, cellR: 0, cellC: 1 });
    room.items = items;
    room.itemSpawnAcc = 0;
    room.tick();

    assert.equal(room.items.length, ITEM_MAX_ON_FIELD - 1, '踩到的道具应被拾取');
    const pickups = sockets[0].messages.filter((m) => m.type === 'item_pickup');
    assert.equal(pickups.length, 1, '应广播一次道具拾取');
    assert.equal(pickups[0].pickups[0].playerId, a.id);

    // 计时刚归零（这一帧只累加了 1/30 秒），下一帧不应立刻补刷
    room.tick();
    assert.equal(room.items.length, ITEM_MAX_ON_FIELD - 1, '不应立刻补刷');

    // 等到刷新计时；此时两个玩家都不可拾取，补刷的道具会留在场上
    for (const p of room.players.values()) p.spawnAnimRemaining = 999;
    room.itemSpawnAcc = 15;
    room.tick();
    assert.equal(room.items.length, ITEM_MAX_ON_FIELD, '计时到点应补回上限');
  } finally {
    room.stopTicking();
  }
});
