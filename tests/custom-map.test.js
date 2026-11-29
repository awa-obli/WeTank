'use strict';

// 自定义地图（自动加载 + 房间级设置）的集成测试：
//   1. 合法图能展开成 rects + 可达区域，并出现在「地图列表」里；
//   2. 非法图和"全被墙盖住"的图会抛错；
//   3. Room 选中自定义地图后，开局使用它的尺寸/墙体，出生点不压墙；
//   4. game_start 带 mapSource:'custom' 与 customMap 摘要，wallsV/wallsH 为 null；
//   5. 道具/钻石/据点都生成在净空位置；
//   6. 可用出生点不足时拒绝开局，并给出明确原因；
//   7. 目录扫描会自动加载合法 JSON、跳过坏文件；
//   8. 切回自动生成后恢复地图类型/大小生成，同时保留上次选的自定义图；
//   9. 自定义来源没有可用地图时拒绝开局。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mapCore = require('../public/map-core');
const { buildTeamSpawnZones } = require('../maps');
const {
  Room,
  TANK_RADIUS,
  DIAMOND_RADIUS,
  ITEM_RADIUS,
  COLLECT_INITIAL_DIAMONDS,
  registerCustomMap,
  clearCustomMaps,
  getCustomMap,
  getCustomMapList,
  getCustomMapSummary,
  loadCustomMapsFromDir,
} = require('../server');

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
    invisibleRemaining: 0,
    spawnProtectRemaining: 0,
    spawnAnimRemaining: 0,
    ammo: 5,
    ammoReloadAcc: 0,
    ammoPickupGain: 0,
    respawnRemaining: 0,
  };
}

function makeRoom(playerCount = 2, mode = 'brawl') {
  const room = new Room('TEST');
  room.mode = mode;
  const sockets = [];
  for (let i = 0; i < playerCount; i++) {
    const ws = makeWs();
    sockets.push(ws);
    room.players.set(`p${i + 1}`, makePlayer(`p${i + 1}`, ws));
  }
  return { room, sockets };
}

// 房间级地图来源和选中的 key 是两份状态：测试里模拟大厅同时设置两者。
function selectCustomMap(room, key) {
  room.customMapKey = key;
  room.mapSource = 'custom';
}

function sampleRecord() {
  return {
    format: 'tank-map',
    version: 1,
    name: '旋转测试图',
    cols: 12,
    rows: 8,
    cell: 80,
    walls: [
      // 一条 45° 斜墙 + 一个实心方块
      { cx: 480, cy: 320, hw: 120, hh: 8, angle: Math.PI / 4 },
      { cx: 200, cy: 200, hw: 40, hh: 40, angle: 0 },
    ],
  };
}

test('registerCustomMap：合法图展开为 rects，并出现在自定义地图列表里', () => {
  clearCustomMaps();
  try {
    const map = registerCustomMap(sampleRecord(), '旋转测试图.json');
    assert.equal(map.key, 'custom:旋转测试图');
    assert.equal(map.name, '旋转测试图');
    assert.equal(map.cols, 12);
    assert.equal(map.rows, 8);
    assert.equal(map.worldW, 960);
    assert.equal(map.worldH, 640);
    assert.equal(map.rects.length, 6, '2 面墙 + 4 条外边界');
    assert.ok(map.freeSpace.spots.length > 10);
    assert.deepEqual(map.colors, mapCore.DEFAULT_MAP_COLORS, '旧图没有 colors 时用默认配色');

    assert.deepEqual(getCustomMapList(), [{
      key: 'custom:旋转测试图',
      name: '旋转测试图',
      cols: 12,
      rows: 8,
    }]);
    assert.deepEqual(getCustomMapSummary(map.key), {
      key: 'custom:旋转测试图',
      name: '旋转测试图',
      cols: 12,
      rows: 8,
    });
    assert.equal(getCustomMapSummary(null), null);
    assert.equal(getCustomMap('custom:不存在'), null);
  } finally {
    clearCustomMaps();
  }
});

test('registerCustomMap：非法图和"全被墙盖住"的图会抛错', () => {
  clearCustomMaps();
  try {
    assert.throws(() => registerCustomMap({ ...sampleRecord(), cols: 2 }), /列数/);
    assert.throws(
      () => registerCustomMap({ ...sampleRecord(), walls: [{ cx: 0, cy: 0, hw: 0, hh: 0, angle: 0 }] }),
      /宽高/
    );
    assert.throws(
      () => registerCustomMap({
        ...sampleRecord(),
        walls: [{ cx: 480, cy: 320, hw: 900, hh: 900, angle: 0 }],
      }),
      /没有坦克可以站立/
    );
    assert.equal(getCustomMapList().length, 0, '失败的图不应注册');
  } finally {
    clearCustomMaps();
  }
});

test('房间选中自定义地图：尺寸/墙体/出生点/game_start 全部正确', () => {
  clearCustomMaps();
  const map = registerCustomMap(sampleRecord(), 'sample.json');
  const { room, sockets } = makeRoom(3);
  selectCustomMap(room, map.key);
  try {
    assert.equal(room.startMatch(), true);
    // 地图类型设置保持原样，真正生效的是 mapSource + customMapKey。
    assert.equal(room.mapType, 'maze');
    assert.equal(room.mapSource, 'custom');
    assert.equal(room.cols, 12);
    assert.equal(room.rows, 8);
    assert.equal(room.worldW, 960);
    assert.equal(room.worldH, 640);
    assert.equal(room.maze.wallsV, null);
    assert.equal(room.maze.wallsH, null);
    assert.equal(room.maze.rects.length, 6);

    for (const p of room.players.values()) {
      assert.ok(
        mapCore.isCircleClear(room.maze.rects, p.x, p.y, TANK_RADIUS),
        `出生点压墙: (${p.x}, ${p.y})`
      );
      assert.ok(p.x > 0 && p.x < room.worldW && p.y > 0 && p.y < room.worldH);
    }

    const start = sockets[0].messages.find((m) => m.type === 'game_start');
    assert.ok(start, '应广播 game_start');
    assert.equal(start.mapType, 'maze');
    assert.equal(start.mapSource, 'custom');
    assert.deepEqual(start.customMap, {
      key: 'custom:sample',
      name: '旋转测试图',
      cols: 12,
      rows: 8,
    });
    assert.equal(start.maze.wallsV, null);
    assert.equal(start.maze.rects.length, 6);
    assert.deepEqual(start.maze.colors, mapCore.DEFAULT_MAP_COLORS);
    assert.equal(start.worldW, 960);
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('自定义配色随地图加载，并原样下发到 game_start', () => {
  clearCustomMaps();
  const record = {
    ...sampleRecord(),
    name: '配色测试图',
    colors: { wall: '#102030', floor: '#E0D0B0' },
  };
  const map = registerCustomMap(record, 'colors.json');
  const { room, sockets } = makeRoom(2);
  selectCustomMap(room, map.key);
  try {
    assert.deepEqual(map.colors, { wall: '#102030', floor: '#E0D0B0' });

    assert.equal(room.startMatch(), true);
    assert.deepEqual(room.maze.colors, { wall: '#102030', floor: '#E0D0B0' });

    const start = sockets[0].messages.find((m) => m.type === 'game_start');
    assert.ok(start, '应广播 game_start');
    assert.deepEqual(start.maze.colors, { wall: '#102030', floor: '#E0D0B0' });
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('自动生成的地图也下发默认配色', () => {
  const { room, sockets } = makeRoom(2);
  try {
    assert.equal(room.startMatch(), true);
    const start = sockets[0].messages.find((m) => m.type === 'game_start');
    assert.ok(start, '应广播 game_start');
    assert.deepEqual(start.maze.colors, mapCore.DEFAULT_MAP_COLORS);
  } finally {
    room.stopTicking();
  }
});

function closedRoomRecord() {
  const record = sampleRecord();
  record.name = '封闭房间测试';
  // 中间一个 120×120 的封闭房间：内部有 4 个格心（200/280 × 120/200），
  // 它们净空但被四面墙围死，出生点/道具/据点都不能落进去。
  record.walls = [
    { cx: 240, cy: 100, hw: 60, hh: 5, angle: 0 },
    { cx: 240, cy: 220, hw: 60, hh: 5, angle: 0 },
    { cx: 180, cy: 160, hw: 5, hh: 60, angle: 0 },
    { cx: 300, cy: 160, hw: 5, hh: 60, angle: 0 },
  ];
  return record;
}

function insideClosedRoom(x, y) {
  return x > 185 && x < 295 && y > 105 && y < 215;
}

test('自定义图：封闭房间内部的净空格心不会被选为出生/道具/据点', () => {
  clearCustomMaps();
  const map = registerCustomMap(closedRoomRecord(), 'closed.json');
  const { room } = makeRoom(10);
  selectCustomMap(room, map.key);
  try {
    assert.equal(room.startMatch(), true);
    for (const p of room.players.values()) {
      assert.ok(
        !insideClosedRoom(p.x, p.y),
        `出生点落进封闭房间: (${p.x}, ${p.y})`
      );
    }
    // 道具位置连续取样，不能有任何一个落进封闭房间
    for (let i = 0; i < 30; i++) {
      const spot = room.pickItemSpot(ITEM_RADIUS);
      if (spot) assert.ok(!insideClosedRoom(spot.x, spot.y), `道具落进封闭房间: (${spot.x}, ${spot.y})`);
    }
    // 钻石同理
    const collect = makeRoom(2, 'collect').room;
    selectCustomMap(collect, map.key);
    collect.startRound();
    collect.stopTicking();
    for (let i = 0; i < 10; i++) collect.spawnDiamond();
    for (const d of collect.diamonds) {
      assert.ok(!insideClosedRoom(d.x, d.y), `钻石落进封闭房间: (${d.x}, ${d.y})`);
    }
    // 据点也不能落进封闭房间
    const capture = makeRoom(2, 'capture').room;
    selectCustomMap(capture, map.key);
    capture.startRound();
    capture.stopTicking();
    assert.ok(!insideClosedRoom(capture.point.x, capture.point.y), '据点落进封闭房间');
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('自定义图道具/钻石/据点：全部落在净空可达区', () => {
  clearCustomMaps();
  const map = registerCustomMap(sampleRecord(), 'sample.json');
  try {
    // 收集模式：开局 2 颗 + 额外刷新若干颗，必须不压墙
    const collect = makeRoom(2, 'collect').room;
    selectCustomMap(collect, map.key);
    collect.startRound();
    collect.stopTicking();
    assert.equal(collect.diamonds.length, COLLECT_INITIAL_DIAMONDS);
    for (let i = 0; i < 10; i++) collect.spawnDiamond();
    for (const d of collect.diamonds) {
      assert.ok(
        mapCore.isCircleClear(collect.maze.rects, d.x, d.y, DIAMOND_RADIUS),
        `钻石压墙: (${d.x}, ${d.y})`
      );
    }

    // 道具位置选择同样不能压墙
    const spot = collect.pickItemSpot(ITEM_RADIUS);
    if (spot) {
      assert.ok(
        mapCore.isCircleClear(collect.maze.rects, spot.x, spot.y, ITEM_RADIUS),
        `道具压墙: (${spot.x}, ${spot.y})`
      );
    }

    // 占点：圆心必须能让坦克站下
    const capture = makeRoom(2, 'capture').room;
    selectCustomMap(capture, map.key);
    capture.startRound();
    capture.stopTicking();
    assert.ok(capture.point, '占点模式应有据点');
    assert.ok(
      mapCore.isCircleClear(capture.maze.rects, capture.point.x, capture.point.y, TANK_RADIUS),
      `据点圆心压墙: (${capture.point.x}, ${capture.point.y})`
    );
  } finally {
    clearCustomMaps();
  }
});

test('自定义图可用出生点不足时拒绝开局，并给出原因', () => {
  clearCustomMaps();
  const map = registerCustomMap(sampleRecord(), 'sample.json');
  const original = map.freeSpace.spots;
  map.freeSpace.spots = original.slice(0, 2);
  try {
    const { room } = makeRoom(3);
    selectCustomMap(room, map.key);
    assert.equal(room.startMatch(), false);
    assert.match(room.startError, /可用出生点不足/);
    assert.match(room.startError, /旋转测试图/);
    assert.equal(room.state, 'lobby');
  } finally {
    map.freeSpace.spots = original;
    clearCustomMaps();
  }
});

test('loadCustomMapsFromDir：自动加载目录内合法地图，跳过坏文件和无关文件', () => {
  clearCustomMaps();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-maps-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ ...sampleRecord(), name: '图A' }));
    fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ ...sampleRecord(), name: '图B', cols: 2 }));
    fs.writeFileSync(path.join(dir, 'notes.txt'), '不是地图');
    const loaded = loadCustomMapsFromDir(dir);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].key, 'custom:a');
    assert.equal(loaded[0].name, '图A');
    assert.equal(getCustomMap('custom:a').name, '图A');
    assert.equal(getCustomMap('custom:b'), null, '坏文件不应注册');
  } finally {
    clearCustomMaps();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('地图来源为自定义但没有可用地图：拒绝开局并给出原因', () => {
  clearCustomMaps();
  const { room } = makeRoom(2);
  room.mapSource = 'custom';
  try {
    assert.equal(room.startMatch(), false);
    assert.match(room.startError, /自定义地图/);
    assert.equal(room.state, 'lobby');
  } finally {
    room.stopTicking();
  }
});

test('切回自动生成后恢复地图类型/大小生成，并记住上次选的自定义图', () => {
  clearCustomMaps();
  const map = registerCustomMap(sampleRecord(), 'sample.json');
  const { room } = makeRoom(2);
  selectCustomMap(room, map.key);
  try {
    room.startRound();
    assert.equal(room.mapSource, 'custom');
    assert.equal(room.maze.wallsV, null);

    // 切回自动生成：customMapKey 保留为上次选择，但本局按 mapType/大小生成。
    room.mapSource = 'generated';
    room.mapType = 'open';
    room.startRound();
    assert.equal(room.mapSource, 'generated');
    assert.equal(room.customMapKey, map.key, '应记住上次选的自定义图');
    assert.equal(room.mapType, 'open');
    assert.ok(Array.isArray(room.maze.wallsV), '默认地图仍带 wallsV');
    assert.ok(Array.isArray(room.maze.rects));
    assert.equal(room.cols, 12);
    assert.equal(room.rows, 8);
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

// ---------- 团队出生区 ----------

const RED_ZONE = { x: 0, y: 0, w: 320, h: 640 };
const BLUE_ZONE = { x: 640, y: 0, w: 320, h: 640 };

function teamSpawnRecord(overrides = {}) {
  return {
    ...sampleRecord(),
    name: '团队出生区测试',
    teamSpawns: {
      red: [{ ...RED_ZONE }],
      blue: [{ ...BLUE_ZONE }],
    },
    ...overrides,
  };
}

function inZone(x, y, zone) {
  return x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h;
}

function setTeams(room, teams) {
  room.teamMode = true;
  for (const [id, team] of Object.entries(teams)) {
    const p = room.players.get(id);
    if (p) p.team = team;
  }
}

test('buildCustomMap：团队出生区与容量统计随地图一起加载', () => {
  clearCustomMaps();
  try {
    const map = registerCustomMap(teamSpawnRecord(), 'team.json');
    assert.deepEqual(map.teamSpawns.red, [RED_ZONE]);
    assert.deepEqual(map.teamSpawns.blue, [BLUE_ZONE]);
    assert.ok(map.teamSpawnStats);
    assert.equal(map.teamSpawnStats.red.zones, 1);
    assert.ok(map.teamSpawnStats.red.usable > 30, '红队区域应能放下满编');
    assert.ok(map.teamSpawnStats.blue.usable > 30);

    // 没有 teamSpawns 的旧地图：按和自动生成地图相同的算法补上左右出生带。
    const plain = registerCustomMap({ ...sampleRecord(), name: '无出生区' }, 'plain.json');
    const fallback = buildTeamSpawnZones(plain.cols, plain.rows, plain.cell);
    assert.deepEqual(plain.teamSpawns, fallback);
    assert.ok(plain.teamSpawnStats, '自动补的出生带也要有容量统计');
    assert.equal(plain.teamSpawnStats.red.zones, 1);
    assert.ok(plain.teamSpawnStats.red.usable >= 10, '红队出生带应能放下满编');
    assert.ok(plain.teamSpawnStats.blue.usable >= 10, '蓝队出生带应能放下满编');
  } finally {
    clearCustomMaps();
  }
});

test('团队模式：红蓝两队开局分别在各自出生区内', () => {
  clearCustomMaps();
  const map = registerCustomMap(teamSpawnRecord(), 'team.json');
  const { room } = makeRoom(4);
  selectCustomMap(room, map.key);
  setTeams(room, { p1: 'red', p2: 'blue', p3: 'red', p4: 'blue' });
  try {
    assert.equal(room.startMatch(), true, room.startError);
    const red = [...room.players.values()].filter((p) => p.team === 'red');
    const blue = [...room.players.values()].filter((p) => p.team === 'blue');
    assert.equal(red.length, 2);
    assert.equal(blue.length, 2);
    for (const p of red) assert.ok(inZone(p.x, p.y, RED_ZONE), `红队越界: (${p.x}, ${p.y})`);
    for (const p of blue) assert.ok(inZone(p.x, p.y, BLUE_ZONE), `蓝队越界: (${p.x}, ${p.y})`);
    // 两队不能抢同一个位置
    const used = new Set(red.map((p) => `${p.x},${p.y}`));
    for (const p of blue) assert.ok(!used.has(`${p.x},${p.y}`), `两队出生点重合: (${p.x}, ${p.y})`);
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('团队模式：复活也在本队出生区内', () => {
  clearCustomMaps();
  const map = registerCustomMap(teamSpawnRecord(), 'team.json');
  const { room } = makeRoom(2);
  selectCustomMap(room, map.key);
  setTeams(room, { p1: 'red', p2: 'blue' });
  try {
    assert.equal(room.startMatch(), true, room.startError);
    const red = room.players.get('p1');
    for (let i = 0; i < 20; i++) {
      room.respawnPlayer(red);
      assert.ok(inZone(red.x, red.y, RED_ZONE), `红队复活越界: (${red.x}, ${red.y})`);
    }
    const blue = room.players.get('p2');
    for (let i = 0; i < 20; i++) {
      room.respawnPlayer(blue);
      assert.ok(inZone(blue.x, blue.y, BLUE_ZONE), `蓝队复活越界: (${blue.x}, ${blue.y})`);
    }
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('团队模式：出生区放不下该队人数时拒绝开局', () => {
  clearCustomMaps();
  // 20×20 的角落区域只有 1 个可用采样点（x/y=30），塞不下 2 个红队玩家。
  const map = registerCustomMap(teamSpawnRecord({
    name: '挤不下的出生区',
    teamSpawns: {
      red: [{ x: 10, y: 10, w: 20, h: 20 }],
      blue: [{ ...BLUE_ZONE }],
    },
  }), 'tiny.json');
  const { room } = makeRoom(3);
  selectCustomMap(room, map.key);
  setTeams(room, { p1: 'red', p2: 'red', p3: 'blue' });
  try {
    assert.equal(room.startMatch(), false);
    assert.match(room.startError, /红队出生区放不下 2 人/);
    assert.match(room.startError, /可用出生点 1 个/);
    assert.equal(room.state, 'lobby');
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('非团队模式忽略出生区；没有设置出生区的团队模式使用自动生成的出生带', () => {
  clearCustomMaps();
  const map = registerCustomMap(teamSpawnRecord(), 'team.json');
  // 非团队：即使地图有出生区也不启用，room.teamSpawns 保持 null。
  const solo = makeRoom(4).room;
  selectCustomMap(solo, map.key);
  try {
    assert.equal(solo.startMatch(), true, solo.startError);
    assert.equal(solo.teamSpawns, null);
    assert.equal(solo.teamSpawnStats, null);
  } finally {
    solo.stopTicking();
  }

  const plain = registerCustomMap({ ...sampleRecord(), name: '没有出生区' }, 'plain.json');
  const teamRoom = makeRoom(2).room;
  selectCustomMap(teamRoom, plain.key);
  setTeams(teamRoom, { p1: 'red', p2: 'blue' });
  try {
    const zones = buildTeamSpawnZones(plain.cols, plain.rows, plain.cell);
    assert.equal(teamRoom.startMatch(), true, teamRoom.startError);
    assert.deepEqual(teamRoom.teamSpawns, zones, '没有出生区时按同一套算法补左右出生带');
    assert.ok(inZone(teamRoom.players.get('p1').x, teamRoom.players.get('p1').y, zones.red[0]));
    assert.ok(inZone(teamRoom.players.get('p2').x, teamRoom.players.get('p2').y, zones.blue[0]));
  } finally {
    teamRoom.stopTicking();
    clearCustomMaps();
  }
});

test('团队出生区：非法区域和只画一队在加载阶段就被拒绝', () => {
  clearCustomMaps();
  try {
    assert.throws(
      () => registerCustomMap({
        ...teamSpawnRecord(),
        teamSpawns: { red: [{ x: 900, y: 0, w: 200, h: 100 }] },
      }, 'bad.json'),
      /超出地图边界/
    );
    assert.throws(
      () => registerCustomMap({
        ...teamSpawnRecord(),
        teamSpawns: { red: [{ x: 0, y: 0, w: 320, h: 640 }] },
      }, 'half.json'),
      /必须同时设置/
    );
    assert.throws(
      () => registerCustomMap({
        ...teamSpawnRecord(),
        teamSpawns: { green: [{ x: 0, y: 0, w: 100, h: 100 }] },
      }, 'bad2.json'),
      /只支持 red \/ blue/
    );
    assert.equal(getCustomMapList().length, 0, '失败的图不应注册');
  } finally {
    clearCustomMaps();
  }
});
