'use strict';

// 地雷道具的确定性单元测试（不监听端口，直接驱动 Room）：
//   1. 道具池包含 mine，常量与设计一致；
//   2. 拾取后进入 mineReady，与三连发/追踪弹/激光互斥；
//   3. 投掷消耗 1 发弹药、不产生实体子弹；0 弹时打不出去且保持就绪；
//   4. 飞行/反弹：无墙飞满抛出距离；撞墙、旋转墙、狭窄走廊连续反弹；
//      贴墙投掷不会穿墙；飞行中不造成伤害；
//   5. 可见性：飞行中所有人可见，布防后只有本人和观战者收得到；
//   6. 踩中：敌人掉 1 血、地雷移除、广播 mine_explode，爆炸不溅射旁边的人；
//   7. 护盾抵挡、出生保护吸收、团队模式队友不触发、自己会踩炸自己；
//   8. 击杀归属沿用子弹逻辑；新回合 / 复活重置 mineReady 并清空地雷。

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  Room,
  ITEM_TYPES,
  AMMO_MAX,
  BRAWL_RESPAWN_DELAY,
  TANK_RADIUS,
  MINE_RADIUS,
  MINE_THROW_DISTANCE,
  MINE_THROW_SPEED,
  MINE_ARM_TIME,
  MINE_TRIGGER_RADIUS,
  MINE_DAMAGE,
} = require('../server');
const physics = require('../physics');

const DT = 1 / 30;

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

// 默认造一个无内墙的空地房间；具体位置由各用例自己摆。
function makeRoom(playerCount = 3, mode = 'brawl') {
  const room = new Room('TEST');
  room.mode = mode;
  room.state = 'playing';
  const sockets = [];
  for (let i = 0; i < playerCount; i++) {
    const ws = makeWs();
    sockets.push(ws);
    const p = makePlayer(`p${i + 1}`, ws);
    room.players.set(p.id, p);
  }
  room.startRound();
  room.stopTicking(); // 测试里手动 tick，不让真实定时器参与
  room.maze.rects = [];
  room.items = [];
  room.mines = [];
  for (const p of room.players.values()) {
    // 跳过开局的凝聚动画和出生保护，直接进入可受击状态
    p.spawnAnimRemaining = 0;
    p.spawnProtectRemaining = 0;
    p.hp = room.maxHp;
    p.ammo = AMMO_MAX;
    p.cooldown = 0;
    p.input.shoot = false;
  }
  return { room, sockets };
}

function place(p, x, y, angle = 0) {
  p.x = x;
  p.y = y;
  p.angle = angle;
}

function addSpectator(room, id = 'spec') {
  const ws = makeWs();
  room.spectators.set(id, { id, name: id, ws });
  return ws;
}

function messagesOf(socket, type) {
  return socket.messages.filter((m) => m.type === type);
}

function lastState(socket) {
  return messagesOf(socket, 'state').pop();
}

// 直接摆一颗已布防的地雷，跳过飞行阶段。
function addArmedMine(room, owner, x, y, team = null) {
  const mine = {
    id: room.nextMineId++,
    owner: typeof owner === 'string' ? owner : owner.id,
    team,
    x,
    y,
    vx: 0,
    vy: 0,
    traveled: MINE_THROW_DISTANCE,
    state: 'armed',
    armRemaining: 0,
    age: 0,
  };
  room.mines.push(mine);
  return mine;
}

function readyToThrow(p) {
  p.mineReady = true;
  p.cooldown = 0;
  p.input.shoot = true;
}

test('道具池包含 mine，地雷常量与设计一致', () => {
  assert.ok(ITEM_TYPES.includes('mine'), '道具池里应该有地雷');
  assert.equal(MINE_RADIUS, 9);
  assert.equal(MINE_THROW_DISTANCE, 50);
  assert.equal(MINE_THROW_SPEED, 150);
  assert.equal(MINE_ARM_TIME, 0.35);
  assert.equal(MINE_TRIGGER_RADIUS, 9);
  assert.equal(MINE_DAMAGE, 1);
});

test('拾取地雷进入 mineReady，并与其他下一发道具互斥', () => {
  const { room, sockets } = makeRoom(2);
  try {
    const [a, b] = [...room.players.values()];
    place(a, 300, 300);
    place(b, 600, 450);
    a.tripleReady = true;
    a.homingReady = true;
    a.laserReady = true;

    room.items.push({ id: 1, type: 'mine', x: a.x, y: a.y, cellR: 0, cellC: 0 });
    room.itemSpawnAcc = 0;
    room.tick();

    assert.equal(a.mineReady, true, '拾取地雷后应就绪');
    assert.equal(a.tripleReady, false);
    assert.equal(a.homingReady, false);
    assert.equal(a.laserReady, false);
    assert.equal(room.items.length, 0, '地雷道具应被拾取');
    assert.ok(room.mines.length === 0, '拾取本身不会直接放一颗地雷');

    const state = lastState(sockets[0]);
    const tankA = state.tanks.find((t) => t.id === a.id);
    assert.equal(tankA.mineReady, true, 'state 里应同步 mineReady');
    assert.equal(lastState(sockets[1]).tanks.find((t) => t.id === a.id).mineReady, true);

    // 反向：再捡三连发应清掉地雷就绪
    room.items.push({ id: 2, type: 'triple', x: a.x, y: a.y, cellR: 0, cellC: 0 });
    room.tick();
    assert.equal(a.tripleReady, true);
    assert.equal(a.mineReady, false, '后拾取的三连发应覆盖地雷');
  } finally {
    room.stopTicking();
  }
});

test('投掷地雷消耗 1 发弹药、不产生子弹；0 弹时打不出去且保持就绪', () => {
  const { room, sockets } = makeRoom(2);
  try {
    const [a, b] = [...room.players.values()];
    place(a, 300, 300, 0);
    place(b, 600, 450);
    a.ammo = AMMO_MAX;
    readyToThrow(a);

    room.tick();

    assert.equal(room.bullets.length, 0, '地雷不应产生实体子弹');
    assert.equal(room.mines.length, 1, '应生成一颗飞行中的地雷');
    const mine = room.mines[0];
    assert.equal(mine.state, 'flying');
    assert.equal(mine.owner, a.id);
    // 创建地雷的同一帧也会推进一次飞行，所以位置 = 炮口 + 本帧位移
    const muzzleX = 300 + TANK_RADIUS + MINE_RADIUS + 2;
    assert.ok(Math.abs(mine.x - (muzzleX + mine.traveled)) < 1e-6, '应从炮口前方扔出');
    assert.equal(a.ammo, AMMO_MAX - 1, '应消耗 1 发弹药');
    assert.equal(a.mineReady, false, '用掉后应清空 mineReady');
    assert.equal(a.spawnProtectRemaining, 0, '投掷也应解除出生保护');
    assert.equal(b.ammo, AMMO_MAX, '别人弹药不应变化');

    // 0 弹：打不出去，地雷保持就绪
    a.ammo = 0;
    a.mineReady = true;
    a.cooldown = 0;
    a.input.shoot = true;
    const before = room.mines.length;
    room.tick();
    assert.equal(room.mines.length, before, '0 弹时不应扔出地雷');
    assert.equal(a.ammo, 0, '打不出去时不应扣弹药');
    assert.equal(a.mineReady, true, '地雷道具应保持就绪，等装填够了再用');
    assert.ok(messagesOf(sockets[0], 'ammo').length > 0, '本人应继续收到弹药消息');
  } finally {
    room.stopTicking();
  }
});

test('飞行：无墙飞满抛出距离，撞墙反弹后继续飞满距离，飞行中不造成伤害', () => {
  const { room } = makeRoom(2);
  try {
    const [a, b] = [...room.players.values()];
    place(a, 300, 300, 0);
    place(b, 600, 450);
    readyToThrow(a);
    room.tick();
    a.input.shoot = false; // 只扔这一颗，避免后续帧继续自动开火干扰断言
    const mine = room.mines[0];
    const muzzleX = 300 + TANK_RADIUS + MINE_RADIUS + 2;

    // 把 b 直接摆在飞行路径上：地雷从它身上飞过时不应像子弹一样结算伤害。
    // 50px 的抛出距离只够飞 6 帧，这里只跑前 2 帧，确认穿过之后再把人挪走。
    place(b, mine.x + 12, 300);
    const hpBefore = b.hp;
    for (let i = 0; i < 2; i++) room.tick();
    assert.equal(mine.state, 'flying', '此时地雷应该还在飞行');
    assert.equal(b.hp, hpBefore, '飞行阶段穿过坦克不造成伤害');

    place(b, 600, 450);
    for (let i = 0; i < 40; i++) room.tick();

    assert.equal(mine.state, 'armed', '飞满距离后应布防');
    assert.ok(Math.abs(mine.traveled - MINE_THROW_DISTANCE) < 1e-6, `抛出距离异常: ${mine.traveled}`);
    assert.ok(
      Math.abs(mine.x - (muzzleX + MINE_THROW_DISTANCE)) < 1e-6,
      `无墙时应落在抛出距离终点，实际 x=${mine.x}`
    );
    assert.equal(b.hp, hpBefore, '飞行阶段不造成伤害');

    // 撞墙反弹：把地雷重新扔向 x=365 的墙（先把 b 挪出飞行路线/触发范围）
    room.mines = [];
    room.maze.rects = [{ cx: 370, cy: 300, hw: 5, hh: 100, angle: 0 }];
    place(b, 600, 200);
    place(a, 300, 300, 0);
    a.ammo = AMMO_MAX;
    a.mineReady = true;
    a.cooldown = 0;
    a.input.shoot = true;
    room.tick();
    a.input.shoot = false;
    const wallMine = room.mines[0];
    for (let i = 0; i < 40; i++) room.tick();

    assert.equal(wallMine.state, 'armed', '反弹后飞满距离应布防');
    assert.ok(
      Math.abs(wallMine.traveled - MINE_THROW_DISTANCE) < 1e-6,
      `反弹不应缩短抛出距离: ${wallMine.traveled}`
    );
    // 炮口在 x=326，墙前接触点在 x=356；反弹后把剩余 20px 飞完，落点约 x=336。
    assert.ok(
      Math.abs(wallMine.x - 336) < 0.5,
      `地雷应被墙弹回，实际 x=${wallMine.x}`
    );
    assert.ok(wallMine.vx < 0, '撞墙后应朝反方向反弹');
  } finally {
    room.stopTicking();
  }
});

test('反弹：旋转墙体按面法线反射，速度大小不变且不穿墙', () => {
  const { room } = makeRoom(1);
  try {
    const [a] = [...room.players.values()];
    place(a, 300, 300, 0);
    // 45° 斜墙：+X 方向飞来的地雷应被反射成 +Y 方向。
    room.maze.rects = [{ cx: 370, cy: 300, hw: 5, hh: 100, angle: Math.PI / 4 }];
    a.ammo = AMMO_MAX;
    a.mineReady = true;
    a.cooldown = 0;
    a.input.shoot = true;
    room.tick();
    a.input.shoot = false;

    const mine = room.mines[0];
    const speed = Math.hypot(mine.vx, mine.vy);
    for (let i = 0; i < 40; i++) room.tick();

    assert.equal(mine.state, 'armed', '反弹后飞满距离应布防');
    assert.ok(Math.abs(mine.traveled - MINE_THROW_DISTANCE) < 1e-6, `抛出距离异常: ${mine.traveled}`);
    assert.ok(mine.bounces >= 1, `应至少反弹一次，实际 ${mine.bounces}`);
    assert.ok(
      Math.abs(Math.hypot(mine.vx, mine.vy) - speed) < 1e-6,
      '反弹不应改变速度大小'
    );
    // 45° 墙的入射方向是 +X，反射后水平分量应归零、垂直分量大小不变。
    // 具体朝上还是朝下取决于撞到哪一面/哪个角，这里只校验镜面反射本身。
    assert.ok(
      Math.abs(mine.vx) < 1 && Math.abs(Math.abs(mine.vy) - speed) < 1e-6,
      `45° 墙应把 +X 速度反射成垂直方向，实际 vx=${mine.vx}, vy=${mine.vy}`
    );
    assert.ok(mine.x < 370, `不应穿到墙后，实际 x=${mine.x}`);
    for (const rect of room.maze.rects) {
      assert.equal(
        physics.circleRectOverlap(mine.x, mine.y, MINE_RADIUS, rect),
        null,
        '布防点不应嵌在墙里'
      );
    }
  } finally {
    room.stopTicking();
  }
});

test('反弹：狭窄走廊内连续反弹，每一帧都不会嵌进墙体', () => {
  const { room } = makeRoom(1);
  try {
    const [a] = [...room.players.values()];
    place(a, 300, 300, Math.PI / 4);
    // 上下两条平行长墙，形成一条宽 30px 的走廊；地雷斜着扔进去会反复反弹。
    room.maze.rects = [
      { cx: 400, cy: 280, hw: 200, hh: 5, angle: 0 },
      { cx: 400, cy: 320, hw: 200, hh: 5, angle: 0 },
    ];
    a.ammo = AMMO_MAX;
    a.mineReady = true;
    a.cooldown = 0;
    a.input.shoot = true;
    room.tick();
    a.input.shoot = false;

    const mine = room.mines[0];
    for (let i = 0; i < 45; i++) {
      room.tick();
      for (const rect of room.maze.rects) {
        assert.equal(
          physics.circleRectOverlap(mine.x, mine.y, MINE_RADIUS, rect),
          null,
          `第 ${i + 1} 帧地雷嵌进了墙体`
        );
      }
    }

    assert.equal(mine.state, 'armed', '多次反弹后仍应在飞满距离时布防');
    assert.ok(mine.bounces >= 2, `应在走廊里至少反弹两次，实际 ${mine.bounces}`);
    assert.ok(Math.abs(mine.traveled - MINE_THROW_DISTANCE) < 1e-6, `抛出距离异常: ${mine.traveled}`);
  } finally {
    room.stopTicking();
  }
});

test('反弹：贴墙投掷不会穿墙，会从墙面这一侧反弹', () => {
  const { room } = makeRoom(1);
  try {
    const [a] = [...room.players.values()];
    place(a, 300, 300, 0);
    // 墙的近面在 x=315，而炮口在 326：炮口已经越过墙。
    // 地雷必须从墙面这一侧（x≈306）出发并反弹，不能直接穿到墙后。
    room.maze.rects = [{ cx: 320, cy: 300, hw: 5, hh: 100, angle: 0 }];
    a.ammo = AMMO_MAX;
    a.mineReady = true;
    a.cooldown = 0;
    a.input.shoot = true;
    room.tick();
    a.input.shoot = false;

    const mine = room.mines[0];
    assert.ok(mine.vx < 0, `贴墙投掷时应立刻朝反方向反弹，实际 vx=${mine.vx}`);
    for (let i = 0; i < 40; i++) room.tick();

    assert.equal(mine.state, 'armed', '反弹后飞满距离应布防');
    assert.ok(Math.abs(mine.traveled - MINE_THROW_DISTANCE) < 1e-6, `抛出距离异常: ${mine.traveled}`);
    assert.ok(mine.x < 300, `地雷应被弹回坦克后方，实际 x=${mine.x}`);
    assert.ok(Math.abs(mine.x - 256) < 1, `反弹落点应在 x≈256，实际 x=${mine.x}`);
    for (const rect of room.maze.rects) {
      assert.equal(
        physics.circleRectOverlap(mine.x, mine.y, MINE_RADIUS, rect),
        null,
        '布防点不应嵌在墙里'
      );
    }
  } finally {
    room.stopTicking();
  }
});

test('可见性：飞行中、布防倒计时中所有人可见，完全部署后只有本人和观战者收得到', () => {
  const { room, sockets } = makeRoom(3);
  const specWs = addSpectator(room);
  try {
    const [a, b, c] = [...room.players.values()];
    place(a, 100, 100);
    place(b, 150, 100);
    place(c, 200, 100);

    const flying = {
      id: room.nextMineId++,
      owner: a.id,
      team: null,
      x: 400,
      y: 400,
      vx: Math.cos(0) * MINE_THROW_SPEED,
      vy: 0,
      traveled: 0,
      state: 'flying',
      armRemaining: 0,
      age: 0,
    };
    room.mines.push(flying);
    room.tick();

    for (const ws of [...sockets, specWs]) {
      const m = lastState(ws).mines.find((x) => x.id === flying.id);
      assert.ok(m, '飞行中的地雷应该所有人可见');
      assert.equal(m.deployed, false, '飞行中的地雷还不算完全部署，客户端应不透明绘制');
    }

    // 落地进入布防倒计时：仍然所有人可见、不透明，只是还不会触发。
    flying.state = 'armed';
    flying.armRemaining = MINE_ARM_TIME;
    room.tick();

    for (const ws of [...sockets, specWs]) {
      const m = lastState(ws).mines.find((x) => x.id === flying.id);
      assert.ok(m, '布防倒计时中的地雷应该所有人可见');
      assert.equal(m.deployed, false, '布防倒计时中的地雷还不算完全部署，客户端应不透明绘制');
      assert.ok(m.arm > 0, '布防倒计时中应带上剩余布防时间');
    }

    // 布防倒计时走完：变成隐藏雷，只有本人和观战者还能收到。
    while (flying.armRemaining > 0) room.tick();

    const own = lastState(sockets[0]).mines.find((x) => x.id === flying.id);
    assert.ok(own, '本人应看到完全部署的地雷');
    assert.equal(own.deployed, true, '完全部署后应标记 deployed');
    assert.equal(own.arm, 0, '完全部署后剩余布防时间应为 0');
    assert.ok(!lastState(sockets[1]).mines.some((m) => m.id === flying.id), '其他玩家不该收到完全部署地雷');
    assert.ok(!lastState(sockets[2]).mines.some((m) => m.id === flying.id), '其他玩家不该收到完全部署地雷');
    const specMine = lastState(specWs).mines.find((x) => x.id === flying.id);
    assert.ok(specMine, '观战者应看到完全部署地雷');
    assert.equal(specMine.deployed, true, '观战者收到的完全部署地雷也应标记 deployed');
  } finally {
    room.stopTicking();
  }
});

test('踩中：敌人掉 1 血、地雷移除、广播 mine_explode，且不溅射旁边的人', () => {
  const { room, sockets } = makeRoom(3);
  try {
    const [a, b, c] = [...room.players.values()];
    place(a, 100, 100);
    place(b, 400, 400);
    place(c, 460, 400); // 在触发半径外，也在爆炸视觉范围外
    c.hp = room.maxHp;

    const mine = addArmedMine(room, a, 400, 400);
    room.tick();

    assert.equal(b.hp, room.maxHp - 1, '踩中的敌人应掉 1 点血');
    assert.equal(c.hp, room.maxHp, '爆炸不应溅射旁边的人');
    assert.ok(!room.mines.some((m) => m.id === mine.id), '触发后地雷应移除');

    const explode = messagesOf(sockets[0], 'mine_explode').pop();
    assert.ok(explode, '应广播 mine_explode');
    assert.equal(explode.mines.length, 1);
    assert.equal(explode.mines[0].playerId, b.id);
    assert.equal(explode.mines[0].x, 400);
    assert.equal(explode.mines[0].y, 400);

    const damage = messagesOf(sockets[0], 'damage').pop();
    assert.ok(damage, '应广播 damage');
    assert.ok(damage.hits.some((h) => h.playerId === b.id && h.hp === room.maxHp - 1));
    assert.ok(!damage.hits.some((h) => h.playerId === c.id), '旁边的人不应掉血');
  } finally {
    room.stopTicking();
  }
});

test('护盾抵挡、出生保护吸收、团队队友不触发、自己会踩炸自己', () => {
  const { room } = makeRoom(2);
  try {
    const [a, b] = [...room.players.values()];
    place(a, 100, 100);
    place(b, 400, 400);
    b.hp = room.maxHp;

    // 护盾：挡下伤害并消耗护盾，地雷仍然爆炸消失
    b.shield = true;
    let mine = addArmedMine(room, a, b.x, b.y);
    room.tick();
    assert.equal(b.hp, room.maxHp, '护盾应挡下地雷伤害');
    assert.equal(b.shield, false, '护盾应被消耗');
    assert.ok(!room.mines.some((m) => m.id === mine.id), '被护盾挡下后地雷也应消失');

    // 出生保护：吸收伤害，地雷消失并广播 spawn_block
    b.spawnProtectRemaining = 1;
    mine = addArmedMine(room, a, b.x, b.y);
    room.tick();
    assert.equal(b.hp, room.maxHp, '出生保护应吸收地雷伤害');
    assert.ok(!room.mines.some((m) => m.id === mine.id), '被出生保护吸收后地雷也应消失');

    // 团队模式：队友踩上去不触发、不掉血，地雷留在原地
    room.teamMode = true;
    a.team = 'red';
    b.team = 'red';
    b.spawnProtectRemaining = 0;
    mine = addArmedMine(room, a, b.x, b.y, 'red');
    room.tick();
    assert.equal(b.hp, room.maxHp, '队友不应被自己队的地雷炸到');
    assert.ok(room.mines.some((m) => m.id === mine.id), '队友不应触发地雷，地雷应留在原地');

    // 换成敌人后同一颗地雷立刻生效
    b.team = 'blue';
    room.tick();
    assert.equal(b.hp, room.maxHp - 1, '敌人应触发地雷');
    assert.ok(!room.mines.some((m) => m.id === mine.id));

    // 自己踩自己的雷：会掉血，但不计击杀分
    room.teamMode = false;
    a.team = null;
    b.team = null;
    a.hp = room.maxHp;
    a.score = 0;
    addArmedMine(room, a, a.x, a.y);
    room.tick();
    assert.equal(a.hp, room.maxHp - 1, '自己踩到自己的地雷也应掉血');
    assert.equal(a.score, 0, '自己炸自己不应计击杀分');
  } finally {
    room.stopTicking();
  }
});

test('贴墙投掷保护：投掷者站在雷上不会立即自爆，离开触发圈后再回来才炸', () => {
  const { room } = makeRoom(1);
  try {
    const [a] = [...room.players.values()];
    place(a, 300, 300);
    const mine = addArmedMine(room, a, a.x, a.y);
    // 模拟"贴墙投掷，雷被推到脚边"：投掷者尚未离开过触发圈
    mine.ownerClear = false;

    room.tick();
    assert.equal(a.hp, room.maxHp, '投掷者站在雷上时不应立即自爆');
    assert.ok(room.mines.some((m) => m.id === mine.id), '保护期内雷应留在原地');

    // 离开触发圈：保护解除，但人不在雷上，不会掉血
    place(a, a.x + 100, a.y);
    room.tick();
    assert.equal(a.hp, room.maxHp, '离开触发圈不应掉血');
    assert.equal(mine.ownerClear, true, '离开触发圈后保护应解除');

    // 再踩回去：此时会正常触发
    place(a, mine.x, mine.y);
    room.tick();
    assert.equal(a.hp, room.maxHp - 1, '保护解除后再踩回去应正常触发');
  } finally {
    room.stopTicking();
  }
});

test('击杀归属沿用子弹逻辑；新回合与复活重置 mineReady 并清空地雷', () => {
  const { room } = makeRoom(2);
  try {
    const [a, b] = [...room.players.values()];
    place(a, 100, 100);
    place(b, 400, 400);
    b.hp = 1;
    a.score = 0;
    addArmedMine(room, a, b.x, b.y);
    room.tick();

    assert.equal(b.alive, false, '血量归零应阵亡');
    assert.equal(a.score, 1, '地雷击杀应记在投掷者头上');
    assert.equal(b.respawnRemaining, BRAWL_RESPAWN_DELAY, '大乱斗应进入复活倒计时');

    a.mineReady = true;
    addArmedMine(room, a, 200, 200);
    room.startRound();
    room.stopTicking();

    assert.equal(room.mines.length, 0, '新回合应清空所有地雷');
    for (const p of room.players.values()) {
      assert.equal(p.mineReady, false, '新回合应清空 mineReady');
    }

    // 复活同样重置下一发状态
    a.mineReady = true;
    room.respawnPlayer(a);
    assert.equal(a.mineReady, false, '复活应清空 mineReady');
  } finally {
    room.stopTicking();
  }
});
