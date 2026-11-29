'use strict';

// 地图核心几何 / 自定义地图格式的单元测试（node --test 直接跑）：
//   1. 圆-矩形净空检测与 physics.circleRectOverlap 随机对拍，防止两份实现漂移；
//   2. 可达区域：封闭空腔不会被算进最大连通分量；
//   3. 自由点采样：间距、禁区、可达点；
//   4. 自定义地图 JSON 校验：尺寸/名称/非有限数/零面积墙/警告；
//   5. 记录 → maze：外边界、尺寸、wallsV/wallsH 为空。

const test = require('node:test');
const assert = require('node:assert/strict');
const physics = require('../physics');
const mapCore = require('../public/map-core');

function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('圆-矩形净空检测与 physics 完全一致（含任意旋转角）', () => {
  const rand = makeRng(20261114);
  for (let i = 0; i < 300; i++) {
    const rect = {
      cx: rand() * 400 - 100,
      cy: rand() * 300 - 50,
      hw: 2 + rand() * 60,
      hh: 2 + rand() * 60,
      angle: rand() * Math.PI * 2 - Math.PI,
    };
    for (let j = 0; j < 20; j++) {
      const x = rand() * 400 - 50;
      const y = rand() * 300 - 50;
      const radius = 1 + rand() * 20;
      const expected = !!physics.circleRectOverlap(x, y, radius, rect);
      const actual = mapCore.circleRectOverlap(x, y, radius, rect);
      assert.equal(
        actual,
        expected,
        `不一致 rect=${JSON.stringify(rect)} point=(${x},${y}) r=${radius}`
      );
    }
  }
});

test('isCircleClear：空数组全净空，任意一面墙重叠就不净空', () => {
  assert.equal(mapCore.isCircleClear([], 10, 10, 5), true);
  assert.equal(mapCore.isCircleClear(null, 10, 10, 5), true);
  const rect = { cx: 100, cy: 100, hw: 20, hh: 5, angle: 0 };
  assert.equal(mapCore.isCircleClear([rect], 100, 100, 5), false);
  assert.equal(mapCore.isCircleClear([rect], 100, 140, 5), true);
});

test('矩形四角：旋转 90° 后长宽互换', () => {
  const corners = mapCore.rectCorners({ cx: 100, cy: 100, hw: 40, hh: 10, angle: Math.PI / 2 });
  assert.equal(corners.length, 4);
  // 旋转 90° 后，原来 x 方向的半宽 40 变成 y 方向
  const ys = corners.map((p) => p.y);
  const xs = corners.map((p) => p.x);
  assert.ok(Math.min(...ys) <= 60 + 1e-6 && Math.max(...ys) >= 140 - 1e-6);
  assert.ok(Math.min(...xs) >= 90 - 1e-6 && Math.max(...xs) <= 110 + 1e-6);
});

test('可达区域：封闭空腔内部清晰可见，但不属于最大连通分量', () => {
  const worldW = 320;
  const worldH = 240;
  // 中心一个 72×72 的封闭空腔（四面墙），空腔内部对坦克半径 15 是净空的。
  const room = [
    { cx: 160, cy: 80, hw: 48, hh: 4, angle: 0 },
    { cx: 160, cy: 160, hw: 48, hh: 4, angle: 0 },
    { cx: 120, cy: 120, hw: 4, hh: 48, angle: 0 },
    { cx: 200, cy: 120, hw: 4, hh: 48, angle: 0 },
  ];
  const rects = mapCore.addBorderRects(room, worldW, worldH);
  const free = mapCore.buildFreeSpace({ rects, worldW, worldH, step: 5, radius: 15 });

  const idxInside = (120 / 5) * free.gw + 160 / 5;
  assert.equal(free.clear[idxInside], 1, '封闭空腔内部应该是净空的');
  assert.equal(free.reachable[idxInside], 0, '封闭空腔内部不应属于最大连通分量');

  const idxOutside = (40 / 5) * free.gw + 40 / 5;
  assert.equal(free.reachable[idxOutside], 1, '外部空地应该是可达的');

  // spots 里不允许出现空腔内部的点
  for (const spot of free.spots) {
    const inside = spot.x > 124 && spot.x < 196 && spot.y > 84 && spot.y < 156;
    assert.ok(!inside, `可达点不应落在封闭空腔里: (${spot.x}, ${spot.y})`);
  }
  assert.ok(free.spots.length > 0);
});

test('可达区域：完全被实心块覆盖时没有可用点', () => {
  const worldW = 160;
  const worldH = 160;
  const rects = mapCore.addBorderRects([{ cx: 80, cy: 80, hw: 200, hh: 200, angle: 0 }], worldW, worldH);
  const free = mapCore.buildFreeSpace({ rects, worldW, worldH, step: 10, radius: 15 });
  assert.equal(free.spots.length, 0);
  assert.equal(free.largestCount, 0);
});

test('isPointReachable：封闭空腔内部的格心不可达，外部格心可达', () => {
  const worldW = 320;
  const worldH = 240;
  const room = [
    { cx: 160, cy: 80, hw: 48, hh: 4, angle: 0 },
    { cx: 160, cy: 160, hw: 48, hh: 4, angle: 0 },
    { cx: 120, cy: 120, hw: 4, hh: 48, angle: 0 },
    { cx: 200, cy: 120, hw: 4, hh: 48, angle: 0 },
  ];
  const rects = mapCore.addBorderRects(room, worldW, worldH);
  const free = mapCore.buildFreeSpace({ rects, worldW, worldH, step: 10, radius: 15 });
  assert.equal(mapCore.isPointReachable(free, 160, 120), false, '封闭房间中心不可达');
  assert.equal(mapCore.isPointReachable(free, 40, 40), true, '外部格心可达');
  // 与采样网格不对齐的点无法用这张网格判断，保守返回 false
  assert.equal(mapCore.isPointReachable(free, 43, 47), false);
});

test('自由点采样：数量、间距、禁区、避让距离都生效', () => {
  const worldW = 400;
  const worldH = 300;
  const rects = mapCore.addBorderRects([], worldW, worldH);
  const free = mapCore.buildFreeSpace({ rects, worldW, worldH, step: 10, radius: 15 });
  const rand = makeRng(7);
  const picked = mapCore.pickFreeSpots({
    freeSpace: free,
    count: 5,
    spacing: 60,
    avoidZones: [{ x: 200, y: 150, r: 90 }],
    avoid: [{ x: 40, y: 40 }],
    avoidDist: 80,
    rand,
  });
  assert.equal(picked.length, 5);
  const seen = new Set();
  for (const p of picked) {
    assert.ok(mapCore.isCircleClear(rects, p.x, p.y, 15), `点压墙: (${p.x}, ${p.y})`);
    assert.ok(Math.hypot(p.x - 200, p.y - 150) >= 90, '点落在禁区里');
    assert.ok(Math.hypot(p.x - 40, p.y - 40) >= 80, '点离规避点太近');
    const key = `${p.x},${p.y}`;
    assert.ok(!seen.has(key), '点重复');
    seen.add(key);
  }
  for (let i = 0; i < picked.length; i++) {
    for (let j = i + 1; j < picked.length; j++) {
      assert.ok(
        Math.hypot(picked[i].x - picked[j].x, picked[i].y - picked[j].y) >= 60,
        '两点间距不足'
      );
    }
  }
});

test('自由点采样：放不下时放宽间距，但绝不返回压墙点', () => {
  const worldW = 200;
  const worldH = 200;
  const rects = mapCore.addBorderRects([], worldW, worldH);
  const free = mapCore.buildFreeSpace({ rects, worldW, worldH, step: 10, radius: 15 });
  const picked = mapCore.pickFreeSpots({
    freeSpace: free,
    count: 1000,
    spacing: 400,
    rand: makeRng(3),
  });
  assert.ok(picked.length > 0);
  for (const p of picked) {
    assert.ok(mapCore.isCircleClear(rects, p.x, p.y, 15));
  }
  assert.ok(picked.length <= free.spots.length);
});

test('validateMapRecord：合法记录、警告和错误', () => {
  const valid = {
    format: 'tank-map',
    version: 1,
    name: '测试图',
    cols: 12,
    rows: 8,
    cell: 80,
    walls: [
      { cx: 480, cy: 320, hw: 100, hh: 5, angle: Math.PI * 1.5 },
      { cx: 200, cy: 200, hw: 40, hh: 40, angle: 0 },
    ],
  };
  const ok = mapCore.validateMapRecord(valid);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.map.walls.length, 2);
  // 角度归一化到 (-π, π]
  assert.ok(Math.abs(ok.map.walls[0].angle + Math.PI / 2) < 1e-9);

  const lowCols = mapCore.validateMapRecord({ ...valid, cols: 2 });
  assert.equal(lowCols.ok, false);
  assert.ok(lowCols.errors.some((e) => e.includes('列数')));

  const badName = mapCore.validateMapRecord({ ...valid, name: '   ' });
  assert.equal(badName.ok, false);
  assert.ok(badName.errors.some((e) => e.includes('名称')));

  const zeroWall = mapCore.validateMapRecord({
    ...valid,
    walls: [{ cx: 10, cy: 10, hw: 0, hh: 5, angle: 0 }],
  });
  assert.equal(zeroWall.ok, false);

  const nanWall = mapCore.validateMapRecord({
    ...valid,
    walls: [{ cx: NaN, cy: 10, hw: 5, hh: 5, angle: 0 }],
  });
  assert.equal(nanWall.ok, false);

  const empty = mapCore.validateMapRecord({ ...valid, walls: [] });
  assert.equal(empty.ok, true);
  assert.ok(empty.warnings.some((w) => w.includes('没有墙体')));

  const outside = mapCore.validateMapRecord({
    ...valid,
    walls: [{ cx: 5000, cy: 5000, hw: 10, hh: 10, angle: 0 }],
  });
  assert.equal(outside.ok, true);
  assert.ok(outside.warnings.some((w) => w.includes('地图外')));
});

test('配色：缺省用默认值，支持 #RGB / #RRGGBB 归一化，非法值报错', () => {
  const valid = {
    format: 'tank-map',
    version: 1,
    name: '配色测试',
    cols: 12,
    rows: 8,
    cell: 80,
    walls: [],
  };

  const plain = mapCore.validateMapRecord(valid);
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.map.colors, mapCore.DEFAULT_MAP_COLORS);

  const custom = mapCore.validateMapRecord({
    ...valid,
    colors: { wall: '#abc', floor: '1b4b43' },
  });
  assert.equal(custom.ok, true);
  assert.deepEqual(custom.map.colors, { wall: '#AABBCC', floor: '#1B4B43' });

  const badColor = mapCore.validateMapRecord({
    ...valid,
    colors: { wall: 'red', floor: '#12345' },
  });
  assert.equal(badColor.ok, false);
  assert.ok(badColor.errors.some((e) => e.includes('墙体颜色')));
  assert.ok(badColor.errors.some((e) => e.includes('地板颜色')));

  const badShape = mapCore.validateMapRecord({ ...valid, colors: '#123456' });
  assert.equal(badShape.ok, false);
  assert.ok(badShape.errors.some((e) => e.includes('colors')));

  const close = mapCore.validateMapRecord({
    ...valid,
    colors: { wall: '#1B4B43', floor: '#1B4B43' },
  });
  assert.equal(close.ok, true, '颜色太接近只警告，不阻止导出');
  assert.ok(close.warnings.some((w) => w.includes('太接近')));

  const darkFloor = mapCore.validateMapRecord({
    ...valid,
    colors: { wall: '#FFFFFF', floor: '#000000' },
  });
  assert.equal(darkFloor.ok, true);
  assert.ok(darkFloor.warnings.some((w) => w.includes('暗黑模式')));

  assert.equal(mapCore.normalizeColor('#abc'), '#AABBCC');
  assert.equal(mapCore.normalizeColor('1b4b43'), '#1B4B43');
  assert.equal(mapCore.normalizeColor('#12345'), null);
  assert.equal(mapCore.normalizeColor('rgba(0,0,0,0.5)'), null);
  assert.equal(mapCore.normalizeColor(null), null);
});

test('recordToMaze：默认配色和自定义配色都会带到 maze 上', () => {
  const base = {
    format: 'tank-map',
    version: 1,
    name: '配色地图',
    cols: 9,
    rows: 6,
    cell: 80,
    walls: [],
  };
  const plain = mapCore.validateMapRecord(base).map;
  assert.deepEqual(mapCore.recordToMaze(plain).colors, mapCore.DEFAULT_MAP_COLORS);

  const custom = mapCore.validateMapRecord({
    ...base,
    colors: { wall: '#102030', floor: '#E0D0B0' },
  }).map;
  assert.deepEqual(mapCore.recordToMaze(custom).colors, {
    wall: '#102030',
    floor: '#E0D0B0',
  });
  // 未经校验的旧 map 对象也要能兜底
  assert.deepEqual(mapCore.recordToMaze({ ...plain, colors: undefined }).colors, mapCore.DEFAULT_MAP_COLORS);
});

test('recordToMaze：补外边界、尺寸正确、不生成 wallsV/wallsH', () => {
  const map = mapCore.validateMapRecord({
    format: 'tank-map',
    version: 1,
    name: '边框图',
    cols: 12,
    rows: 8,
    cell: 80,
    walls: [{ cx: 480, cy: 320, hw: 100, hh: 5, angle: Math.PI / 4 }],
  }).map;
  const maze = mapCore.recordToMaze(map);
  assert.equal(maze.worldW, 960);
  assert.equal(maze.worldH, 640);
  assert.equal(maze.rects.length, 5, '1 面墙 + 4 条外边界');
  assert.equal(maze.wallsV, null);
  assert.equal(maze.wallsH, null);
  // 外边界墙整体在地图内侧：中心离边缘半个墙厚
  const half = mapCore.DEFAULT_WALL_THICK / 2;
  assert.ok(maze.rects.some((r) => r.cx === half && r.cy === 320));
  assert.ok(maze.rects.some((r) => r.cx === 960 - half && r.cy === 320));
  assert.ok(maze.rects.some((r) => r.cy === half && r.cx === 480));
  assert.ok(maze.rects.some((r) => r.cy === 640 - half && r.cx === 480));
});

test('addBorderRects 不修改传入数组', () => {
  const walls = [{ cx: 10, cy: 10, hw: 5, hh: 5, angle: 0 }];
  const all = mapCore.addBorderRects(walls, 100, 100);
  assert.equal(walls.length, 1);
  assert.equal(all.length, 5);
});

// ---------- 团队出生区 ----------

function teamBase() {
  return {
    format: 'tank-map',
    version: 1,
    name: '团队测试图',
    cols: 12,
    rows: 8,
    cell: 80,
    walls: [],
  };
}

test('团队出生区：可选字段，越界 / 未知队伍 / 太小 / 只画一队报错，重叠只警告', () => {
  // 旧地图没有该字段：校验通过，归一化成两个空数组。
  const plain = mapCore.validateMapRecord(teamBase());
  assert.equal(plain.ok, true, plain.errors.join('；'));
  assert.deepEqual(plain.map.teamSpawns, { red: [], blue: [] });
  assert.equal(mapCore.hasTeamSpawns(plain.map.teamSpawns), false);

  const good = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: {
      red: [{ x: 0, y: 0, w: 320, h: 640 }],
      blue: [{ x: 640, y: 0, w: 320, h: 640 }],
    },
  });
  assert.equal(good.ok, true, good.errors.join('；'));
  assert.deepEqual(good.map.teamSpawns.red, [{ x: 0, y: 0, w: 320, h: 640 }]);
  assert.deepEqual(good.map.teamSpawns.blue, [{ x: 640, y: 0, w: 320, h: 640 }]);
  assert.equal(mapCore.hasTeamSpawns(good.map.teamSpawns), true);

  const unknown = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: { green: [{ x: 0, y: 0, w: 100, h: 100 }] },
  });
  assert.equal(unknown.ok, false);
  assert.ok(unknown.errors.some((e) => e.includes('只支持 red / blue')));

  const outside = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: { red: [{ x: 900, y: 0, w: 200, h: 100 }] },
  });
  assert.equal(outside.ok, false);
  assert.ok(outside.errors.some((e) => e.includes('超出地图边界')));

  const tiny = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: { red: [{ x: 0, y: 0, w: 4, h: 100 }] },
  });
  assert.equal(tiny.ok, false);
  assert.ok(tiny.errors.some((e) => e.includes('太小')));

  const badShape = mapCore.validateMapRecord({ ...teamBase(), teamSpawns: '#fff' });
  assert.equal(badShape.ok, false);
  assert.ok(badShape.errors.some((e) => e.includes('teamSpawns')));

  const onlyRed = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: { red: [{ x: 0, y: 0, w: 320, h: 640 }] },
  });
  assert.equal(onlyRed.ok, false, '只画一队必须报错，不能导出');
  assert.ok(onlyRed.errors.some((e) => e.includes('必须同时设置')));

  const overlap = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: {
      red: [{ x: 0, y: 0, w: 500, h: 640 }],
      blue: [{ x: 400, y: 0, w: 560, h: 640 }],
    },
  });
  assert.equal(overlap.ok, true);
  assert.ok(overlap.warnings.some((w) => w.includes('有重叠')));
});

test('团队出生区：recordToMaze 带上归一化后的区域，非法条目被跳过', () => {
  const map = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: {
      red: [{ x: 0, y: 0, w: 320.126, h: 640 }],
      blue: [{ x: 640, y: 0, w: 320, h: 640 }],
    },
  }).map;
  const maze = mapCore.recordToMaze(map);
  assert.deepEqual(maze.teamSpawns.red, [{ x: 0, y: 0, w: 320.13, h: 640 }]);

  const messy = mapCore.normalizeTeamSpawns({
    red: [{ x: 1, y: 2, w: 3, h: 4 }, { x: 'bad' }, null],
    blue: 'nope',
  });
  assert.deepEqual(messy, { red: [{ x: 1, y: 2, w: 3, h: 4 }], blue: [] });
  assert.deepEqual(mapCore.normalizeTeamSpawns(null), { red: [], blue: [] });
});

test('团队出生区：pointInZones / filterSpotsByZones / zonesOverlap', () => {
  const zones = [{ x: 0, y: 0, w: 100, h: 100 }];
  assert.equal(mapCore.pointInZones(zones, 50, 50), true);
  assert.equal(mapCore.pointInZones(zones, 100, 100), true, '边界包含在内');
  assert.equal(mapCore.pointInZones(zones, 101, 50), false);
  assert.equal(mapCore.pointInZones([], 50, 50), false);

  const spots = [{ x: 10, y: 10 }, { x: 90, y: 90 }, { x: 200, y: 50 }];
  assert.deepEqual(mapCore.filterSpotsByZones(spots, zones), [{ x: 10, y: 10 }, { x: 90, y: 90 }]);
  assert.equal(mapCore.filterSpotsByZones(spots, []), spots, '没有区域时原样返回');

  assert.equal(
    mapCore.zonesOverlap({ x: 0, y: 0, w: 100, h: 100 }, { x: 99, y: 99, w: 100, h: 100 }),
    true
  );
  assert.equal(
    mapCore.zonesOverlap({ x: 0, y: 0, w: 100, h: 100 }, { x: 100, y: 0, w: 100, h: 100 }),
    false,
    '只贴边不算重叠'
  );
});

test('teamSpawnStats：只统计区域内的净空可达点，被墙埋住的区域为 0', () => {
  const map = mapCore.validateMapRecord({
    ...teamBase(),
    teamSpawns: {
      red: [{ x: 0, y: 0, w: 320, h: 640 }],
      blue: [{ x: 640, y: 0, w: 320, h: 640 }],
    },
  }).map;
  const maze = mapCore.recordToMaze(map);
  const freeSpace = mapCore.buildPlayableFreeSpace({
    rects: maze.rects,
    worldW: maze.worldW,
    worldH: maze.worldH,
    radius: mapCore.DEFAULT_TANK_RADIUS,
    minSpots: 10,
  });
  const stats = mapCore.teamSpawnStats({
    rects: maze.rects,
    freeSpace,
    cols: maze.cols,
    rows: maze.rows,
    cell: maze.cell,
    tankRadius: mapCore.DEFAULT_TANK_RADIUS,
    teamSpawns: maze.teamSpawns,
  });
  // 4 列 × 8 行格心 = 32 个格心，外加 10px 可达采样点。
  assert.equal(stats.red.cells, 32);
  assert.equal(stats.blue.cells, 32);
  assert.ok(stats.red.free > 0);
  assert.equal(stats.red.usable, stats.red.cells + stats.red.free);
  assert.equal(stats.red.zonesWithSpace, 1);

  // 把红队区域整个埋进实心墙：格心与采样点都不再可用。
  const blocked = mapCore.validateMapRecord({
    ...teamBase(),
    walls: [{ cx: 160, cy: 320, hw: 180, hh: 340, angle: 0 }],
    teamSpawns: {
      red: [{ x: 0, y: 0, w: 320, h: 640 }],
      blue: [{ x: 640, y: 0, w: 320, h: 640 }],
    },
  }).map;
  const blockedMaze = mapCore.recordToMaze(blocked);
  const blockedFree = mapCore.buildPlayableFreeSpace({
    rects: blockedMaze.rects,
    worldW: blockedMaze.worldW,
    worldH: blockedMaze.worldH,
    radius: mapCore.DEFAULT_TANK_RADIUS,
    minSpots: 10,
  });
  const blockedStats = mapCore.teamSpawnStats({
    rects: blockedMaze.rects,
    freeSpace: blockedFree,
    cols: blockedMaze.cols,
    rows: blockedMaze.rows,
    cell: blockedMaze.cell,
    tankRadius: mapCore.DEFAULT_TANK_RADIUS,
    teamSpawns: blockedMaze.teamSpawns,
  });
  assert.equal(blockedStats.red.usable, 0);
  assert.equal(blockedStats.red.zonesWithSpace, 0);
  assert.ok(blockedStats.blue.usable > 0, '蓝队区域不受影响');
});
