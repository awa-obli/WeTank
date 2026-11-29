'use strict';

// 固定团队出生区（团队模式的子开关）的单元测试：
//   1. 自动生成地图的左右出生带：不越界、不重叠、整高、容量够满编；
//   2. 开关默认打开，但只有团队模式开启时才真正生效；
//   3. 自动生成地图的开局与复活都固定在本队出生带内，跨回合区域几何不变；
//   4. 关闭开关后回到全图随机（room.teamSpawns 为 null）；
//   5. 自定义地图有出生区时按地图的来；没有出生区时按同一套左右出生带算法自动生成。

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildTeamSpawnZones } = require('../maps');
const mapCore = require('../public/map-core');
const {
  Room,
  MAX_PLAYERS,
  MAP_PRESETS,
  registerCustomMap,
  clearCustomMaps,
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
    mineReady: false,
    invisibleRemaining: 0,
    spawnProtectRemaining: 0,
    spawnAnimRemaining: 0,
    ammo: 5,
    ammoReloadAcc: 0,
    ammoPickupGain: 0,
    respawnRemaining: 0,
  };
}

function makeRoom(playerCount = 2) {
  const room = new Room('TEST');
  const sockets = [];
  for (let i = 0; i < playerCount; i++) {
    const ws = makeWs();
    sockets.push(ws);
    room.players.set(`p${i + 1}`, makePlayer(`p${i + 1}`, ws));
  }
  return { room, sockets };
}

function selectCustomMap(room, key) {
  room.customMapKey = key;
  room.mapSource = 'custom';
}

function sampleRecord() {
  return {
    format: 'tank-map',
    version: 1,
    name: '团队出生点测试图',
    cols: 12,
    rows: 8,
    cell: 80,
    walls: [{ cx: 480, cy: 320, hw: 120, hh: 8, angle: Math.PI / 4 }],
  };
}

function inZone(x, y, zone) {
  return x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h;
}

function latestMessage(sockets, type) {
  for (let i = sockets.length - 1; i >= 0; i--) {
    const found = sockets[i].messages.filter((m) => m.type === type).pop();
    if (found) return found;
  }
  return null;
}

test('buildTeamSpawnZones：红左蓝右、整高、互不重叠，容量足够满编', () => {
  for (const [size, preset] of Object.entries(MAP_PRESETS)) {
    const cell = 80;
    const worldW = preset.cols * cell;
    const worldH = preset.rows * cell;
    const zones = buildTeamSpawnZones(preset.cols, preset.rows, cell);
    const [red] = zones.red;
    const [blue] = zones.blue;

    assert.equal(red.x, 0, `${size}: 红队出生带应贴左边`);
    assert.equal(red.y, 0, `${size}: 出生带应整高`);
    assert.equal(red.h, worldH, `${size}: 出生带高度应等于地图高度`);
    assert.equal(blue.y, 0, `${size}: 蓝队出生带应整高`);
    assert.equal(blue.h, worldH, `${size}: 蓝队出生带高度应等于地图高度`);
    assert.equal(blue.x + blue.w, worldW, `${size}: 蓝队出生带应贴右边`);
    assert.ok(red.x + red.w <= blue.x, `${size}: 红蓝出生带不能重叠`);

    const stats = mapCore.teamSpawnStats({
      cols: preset.cols,
      rows: preset.rows,
      cell,
      tankRadius: 15,
      teamSpawns: zones,
    });
    assert.ok(stats.red.usable >= MAX_PLAYERS, `${size}: 红队容量应 >= ${MAX_PLAYERS}（实际 ${stats.red.usable}）`);
    assert.ok(stats.blue.usable >= MAX_PLAYERS, `${size}: 蓝队容量应 >= ${MAX_PLAYERS}（实际 ${stats.blue.usable}）`);
  }
});

test('固定团队出生区：默认打开，但只有团队模式开启时才真正生效', () => {
  const { room } = makeRoom(2);
  try {
    assert.equal(room.fixedTeamSpawns, true, '新房默认打开固定团队出生区');
    assert.equal(room.usesFixedTeamSpawns(), false, '非团队模式不生效');

    room.setTeamMode(true);
    assert.equal(room.usesFixedTeamSpawns(), true, '团队模式 + 自动生成地图应生效');

    assert.equal(room.setFixedTeamSpawns(false), true);
    assert.equal(room.usesFixedTeamSpawns(), false, '关闭子开关后不生效');
    assert.equal(room.setFixedTeamSpawns(false), false, '重复设置同一值不应报告变化');
    assert.equal(room.setFixedTeamSpawns(true), true);
    assert.equal(room.usesFixedTeamSpawns(), true, '重新打开后恢复生效');
  } finally {
    room.stopTicking();
  }
});

test('自动生成地图：开局与复活都固定在本队出生带内，跨回合区域不变', () => {
  const { room } = makeRoom(6);
  room.mapSize = 'medium';
  room.setTeamMode(true);
  try {
    const zones = buildTeamSpawnZones(MAP_PRESETS.medium.cols, MAP_PRESETS.medium.rows, 80);
    assert.equal(room.startMatch(), true, room.startError);
    assert.deepEqual(room.teamSpawns, zones, '本局应使用自动生成的左右出生带');
    assert.ok(room.teamSpawnStats, '应同时带上容量统计');

    for (const p of room.players.values()) {
      assert.ok(inZone(p.x, p.y, zones[p.team][0]), `${p.team} 开局越界: (${p.x}, ${p.y})`);
    }

    for (const p of room.players.values()) {
      for (let i = 0; i < 20; i++) {
        room.respawnPlayer(p);
        assert.ok(inZone(p.x, p.y, zones[p.team][0]), `${p.team} 复活越界: (${p.x}, ${p.y})`);
      }
    }

    // 下一回合会重新生成墙体，但出生带几何只跟地图尺寸有关，不应换边。
    room.startRound();
    assert.deepEqual(room.teamSpawns, zones, '跨回合出生带几何应保持不变');
    for (const p of room.players.values()) {
      assert.ok(inZone(p.x, p.y, zones[p.team][0]), `${p.team} 新回合开局越界: (${p.x}, ${p.y})`);
    }
  } finally {
    room.stopTicking();
  }
});

test('自动生成地图：关闭固定团队出生区后回到全图随机', () => {
  const { room } = makeRoom(4);
  room.setTeamMode(true);
  room.setFixedTeamSpawns(false);
  try {
    assert.equal(room.startMatch(), true, room.startError);
    assert.equal(room.teamSpawns, null, '关闭后不应再有分区出生');
    assert.equal(room.teamSpawnStats, null);
  } finally {
    room.stopTicking();
  }
});

test('自定义地图没有出生区：按同一套左右出生带算法自动生成', () => {
  clearCustomMaps();
  const map = registerCustomMap(sampleRecord(), 'plain.json');
  const zones = buildTeamSpawnZones(map.cols, map.rows, map.cell);
  const { room } = makeRoom(2);
  selectCustomMap(room, map.key);
  room.setTeamMode(true);
  try {
    assert.deepEqual(map.teamSpawns, zones, '加载时就应补上和自动生成地图一样的出生带');
    assert.ok(map.teamSpawnStats, '自动补的出生带也要有容量统计');
    assert.ok(map.teamSpawnStats.red.usable >= 2, '红队出生带应能放下两人');
    assert.ok(map.teamSpawnStats.blue.usable >= 2, '蓝队出生带应能放下两人');
    assert.equal(room.usesFixedTeamSpawns(), true);

    assert.equal(room.startMatch(), true, room.startError);
    assert.deepEqual(room.teamSpawns, zones);
    for (const p of room.players.values()) {
      assert.ok(inZone(p.x, p.y, zones[p.team][0]), `${p.team} 开局越界: (${p.x}, ${p.y})`);
    }
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('自定义地图有出生区：按地图画的范围，关闭后不再固定', () => {
  clearCustomMaps();
  const red = { x: 0, y: 0, w: 320, h: 640 };
  const blue = { x: 640, y: 0, w: 320, h: 640 };
  const map = registerCustomMap({
    ...sampleRecord(),
    name: '带出生区',
    teamSpawns: { red: [{ ...red }], blue: [{ ...blue }] },
  }, 'team.json');
  const { room } = makeRoom(2);
  selectCustomMap(room, map.key);
  room.setTeamMode(true);
  try {
    assert.equal(room.usesFixedTeamSpawns(), true);
    assert.equal(room.startMatch(), true, room.startError);
    assert.deepEqual(room.teamSpawns, { red: [red], blue: [blue] });

    room.state = 'lobby';
    assert.equal(room.setFixedTeamSpawns(false), true);
    assert.equal(room.usesFixedTeamSpawns(), false);
    assert.equal(room.startMatch(), true, room.startError);
    assert.equal(room.teamSpawns, null, '关闭开关后不再使用地图上的出生区');
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});

test('room_update：带固定团队出生区开关', () => {
  clearCustomMaps();
  const { room, sockets } = makeRoom(2);
  try {
    room.broadcastRoom();
    const auto = latestMessage(sockets, 'room_update');
    assert.equal(auto.fixedTeamSpawns, true, '自动生成地图默认打开固定出生区');

    const plain = registerCustomMap(sampleRecord(), 'plain.json');
    selectCustomMap(room, plain.key);
    room.broadcastRoom();
    const custom = latestMessage(sockets, 'room_update');
    assert.equal(custom.fixedTeamSpawns, true, '自定义地图不需要额外禁用，开关状态照常下发');
  } finally {
    room.stopTicking();
    clearCustomMaps();
  }
});
