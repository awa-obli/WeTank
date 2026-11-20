'use strict';

// 随机出生点的单元测试（node --test 直接跑，不依赖服务端）：
//   1. 三种地图档位下都能给 10 人找到位置，且互不重复；
//   2. 所有出生点都落在格子中心，且在网格范围内；
//   3. 换种子/多跑若干次，出生点确实在变（不是每次都一样）；
//   4. count 超过格子总数时封顶，不会返回不存在的格子；
//   5. 大乱斗复活点：格心、尽量避开存活坦克、拥挤时仍能兜底返回。

const test = require('node:test');
const assert = require('node:assert/strict');
const { pickSpawnCells, pickRespawnCell } = require('../spawn');

const CELL = 80;
const PRESETS = {
  small: { cols: 9, rows: 6 },
  medium: { cols: 12, rows: 8 },
  large: { cols: 15, rows: 10 },
};
const MAX_PLAYERS = 10;

// mulberry32：足够小的确定性 PRNG，让"随机"测试可复现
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

function assertValidSpawns(spots, cols, rows, count) {
  assert.equal(spots.length, count);
  const seen = new Set();
  for (const s of spots) {
    assert.ok(Number.isInteger(s.r) && s.r >= 0 && s.r < rows, `行号越界: ${s.r}`);
    assert.ok(Number.isInteger(s.c) && s.c >= 0 && s.c < cols, `列号越界: ${s.c}`);
    const key = `${s.r},${s.c}`;
    assert.ok(!seen.has(key), `出生格重复: ${key}`);
    seen.add(key);
    assert.equal(s.x, s.c * CELL + CELL / 2, 'x 必须是格心');
    assert.equal(s.y, s.r * CELL + CELL / 2, 'y 必须是格心');
    assert.ok(s.x > 0 && s.x < cols * CELL, 'x 必须在地图内');
    assert.ok(s.y > 0 && s.y < rows * CELL, 'y 必须在地图内');
  }
}

for (const [name, preset] of Object.entries(PRESETS)) {
  test(`${name} 地图：10 人出生点互不重复且都在格心`, () => {
    const rng = makeRng(1234);
    // 多跑几十次，覆盖不同的洗牌结果
    for (let round = 0; round < 200; round++) {
      const spots = pickSpawnCells({ ...preset, cell: CELL, count: MAX_PLAYERS, rand: rng });
      assertValidSpawns(spots, preset.cols, preset.rows, MAX_PLAYERS);
    }
  });
}

test('出生点确实随机：不同种子会得到不同的位置集合', () => {
  const signature = (seed) => {
    const spots = pickSpawnCells({
      cols: 12, rows: 8, cell: CELL, count: MAX_PLAYERS, rand: makeRng(seed),
    });
    return spots.map((s) => `${s.r},${s.c}`).join('|');
  };
  const sigs = new Set();
  for (let seed = 1; seed <= 50; seed++) sigs.add(signature(seed));
  assert.ok(sigs.size > 40, `50 个种子只产生了 ${sigs.size} 种出生布局，随机性不足`);
});

test('同一种子可复现（测试与调试依赖这一点）', () => {
  const pick = (seed) => pickSpawnCells({
    cols: 9, rows: 6, cell: CELL, count: MAX_PLAYERS, rand: makeRng(seed),
  });
  assert.deepEqual(pick(42), pick(42));
});

test('2 人/5 人局也能拿到对应数量', () => {
  for (const count of [1, 2, 5]) {
    const spots = pickSpawnCells({ ...PRESETS.small, cell: CELL, count, rand: makeRng(7) });
    assertValidSpawns(spots, PRESETS.small.cols, PRESETS.small.rows, count);
  }
});

test('count 超过格子总数时按格子总数封顶', () => {
  const preset = { cols: 3, rows: 2 };
  const spots = pickSpawnCells({ ...preset, cell: CELL, count: 100, rand: makeRng(1) });
  assert.equal(spots.length, 6);
  assertValidSpawns(spots, 3, 2, 6);

  const none = pickSpawnCells({ ...preset, cell: CELL, count: 0, rand: makeRng(1) });
  assert.equal(none.length, 0);
});

test('复活点：始终是格心，并避开与存活坦克贴脸的格子', () => {
  const avoid = [{ x: CELL / 2, y: CELL / 2 }]; // 左上角格心有一辆存活坦克
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const spot = pickRespawnCell({
      cols: PRESETS.medium.cols,
      rows: PRESETS.medium.rows,
      cell: CELL,
      avoid,
      minDist: 30,
      rand: makeRng(seed),
    });
    assert.equal(spot.x, spot.c * CELL + CELL / 2, 'x 必须是格心');
    assert.equal(spot.y, spot.r * CELL + CELL / 2, 'y 必须是格心');
    assert.ok(spot.x > 0 && spot.x < PRESETS.medium.cols * CELL);
    assert.ok(spot.y > 0 && spot.y < PRESETS.medium.rows * CELL);
    assert.ok(
      Math.hypot(spot.x - avoid[0].x, spot.y - avoid[0].y) >= 30,
      `复活点贴脸了: ${spot.r},${spot.c}`
    );
    seen.add(`${spot.r},${spot.c}`);
  }
  assert.ok(seen.size > 20, `200 个种子的复活位置过于集中: ${seen.size}`);
});

test('复活点：所有格子都被占时仍能兜底返回一个格心', () => {
  const avoid = [];
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) avoid.push({ x: c * CELL + CELL / 2, y: r * CELL + CELL / 2 });
  }
  const spot = pickRespawnCell({
    cols: 2, rows: 2, cell: CELL, avoid, minDist: 100, rand: makeRng(3),
  });
  assert.ok(spot, '必须能返回一个兜底位置');
  assert.equal(spot.x, spot.c * CELL + CELL / 2);
  assert.equal(spot.y, spot.r * CELL + CELL / 2);
});

// ---------- 自定义地图：任意旋转矩形下的出生/复活 ----------
const mapCore = require('../public/map-core');

function customRects(cols, rows, walls) {
  const worldW = cols * CELL;
  const worldH = rows * CELL;
  return mapCore.addBorderRects(walls, worldW, worldH);
}

test('自定义图：被实心块盖住的格心不会作为出生点', () => {
  const cols = 12;
  const rows = 8;
  // 把左上角 (0,0) 整格盖死
  const rects = customRects(cols, rows, [
    { cx: CELL / 2, cy: CELL / 2, hw: CELL / 2 - 1, hh: CELL / 2 - 1, angle: 0 },
  ]);
  const rand = makeRng(99);
  for (let round = 0; round < 30; round++) {
    const spots = pickSpawnCells({ cols, rows, cell: CELL, count: MAX_PLAYERS, rects, rand });
    assert.equal(spots.length, MAX_PLAYERS);
    const seen = new Set();
    for (const s of spots) {
      assert.ok(mapCore.isCircleClear(rects, s.x, s.y, 15), `出生点压墙: (${s.x}, ${s.y})`);
      assert.ok(!(s.r === 0 && s.c === 0), '不应出生在被盖住的格心');
      const key = `${s.r},${s.c}`;
      assert.ok(!seen.has(key), '出生点重复');
      seen.add(key);
    }
  }
});

test('自定义图：格心全被小块盖住时，从可达区域兜底采样', () => {
  const cols = 12;
  const rows = 8;
  // 每个格心放一块 36×36 的实心块：格心全废，但块与块之间留下 44px 宽的走廊。
  const walls = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      walls.push({
        cx: c * CELL + CELL / 2,
        cy: r * CELL + CELL / 2,
        hw: 18,
        hh: 18,
        angle: 0,
      });
    }
  }
  const rects = customRects(cols, rows, walls);
  const spots = pickSpawnCells({
    cols, rows, cell: CELL, count: MAX_PLAYERS, rects, rand: makeRng(5),
  });
  assert.equal(spots.length, MAX_PLAYERS, '走廊里应该能找到 10 个位置');
  for (const s of spots) {
    assert.ok(mapCore.isCircleClear(rects, s.x, s.y, 15), `兜底出生点压墙: (${s.x}, ${s.y})`);
  }
});

test('自定义图：格心全被盖住时复活点也从可达区域取', () => {
  const cols = 12;
  const rows = 8;
  const walls = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      walls.push({ cx: c * CELL + CELL / 2, cy: r * CELL + CELL / 2, hw: 18, hh: 18, angle: 0 });
    }
  }
  const rects = customRects(cols, rows, walls);
  const spot = pickRespawnCell({
    cols,
    rows,
    cell: CELL,
    rects,
    minDist: 30,
    avoid: [{ x: 40, y: 40 }],
    rand: makeRng(11),
  });
  assert.ok(spot, '必须能找到兜底复活点');
  assert.ok(mapCore.isCircleClear(rects, spot.x, spot.y, 15), `复活点压墙: (${spot.x}, ${spot.y})`);
});

// ---------- 团队出生区约束 ----------

const RED_ZONE = [{ x: 0, y: 0, w: 320, h: 640 }];
const BLUE_ZONE = [{ x: 640, y: 0, w: 320, h: 640 }];

test('团队出生区：开局出生点全部落进本队区域', () => {
  const cols = 12;
  const rows = 8;
  const rects = customRects(cols, rows, []);
  const inZone = (spot, zones) => zones.some((z) => (
    spot.x >= z.x && spot.x <= z.x + z.w && spot.y >= z.y && spot.y <= z.y + z.h
  ));
  for (let seed = 1; seed <= 30; seed++) {
    const red = pickSpawnCells({
      cols, rows, cell: CELL, count: 5, rects, zones: RED_ZONE, rand: makeRng(seed),
    });
    const blue = pickSpawnCells({
      cols, rows, cell: CELL, count: 5, rects, zones: BLUE_ZONE, rand: makeRng(seed + 100),
    });
    assert.equal(red.length, 5);
    assert.equal(blue.length, 5);
    for (const spot of red) assert.ok(inZone(spot, RED_ZONE), `红队出生点越界: (${spot.x}, ${spot.y})`);
    for (const spot of blue) assert.ok(inZone(spot, BLUE_ZONE), `蓝队出生点越界: (${spot.x}, ${spot.y})`);
  }
});

test('团队出生区：第二队可以避开第一队已用的点，不会重合', () => {
  const cols = 12;
  const rows = 8;
  const rects = customRects(cols, rows, []);
  const first = pickSpawnCells({
    cols, rows, cell: CELL, count: 5, rects, zones: RED_ZONE, rand: makeRng(7),
  });
  const second = pickSpawnCells({
    cols,
    rows,
    cell: CELL,
    count: 5,
    rects,
    zones: RED_ZONE,
    avoid: first,
    avoidDist: 30,
    rand: makeRng(8),
  });
  assert.equal(second.length, 5);
  const used = new Set(first.map((s) => `${s.r},${s.c}`));
  for (const spot of second) {
    assert.ok(!used.has(`${spot.r},${spot.c}`), `与第一队出生点重合: (${spot.x}, ${spot.y})`);
  }
});

test('团队出生区：区域内放不下时人数优先，退回全图兜底', () => {
  const cols = 12;
  const rows = 8;
  const rects = customRects(cols, rows, []);
  // 16×16 的区域里只有 1 个 10px 采样点，塞不下 3 个人。
  const tiny = [{ x: 0, y: 0, w: 16, h: 16 }];
  const spots = pickSpawnCells({
    cols, rows, cell: CELL, count: 3, rects, zones: tiny, rand: makeRng(21),
  });
  assert.equal(spots.length, 3, '人数优先，不能因为区域小就少人');
  const keys = new Set(spots.map((s) => `${s.r},${s.c}`));
  assert.equal(keys.size, 3, '兜底也不能让两个人重合');
  assert.ok(spots.some((s) => s.x > 16 || s.y > 16), '至少有人落在区域外');
});

test('团队出生区：复活点落在本队区域内', () => {
  const cols = 12;
  const rows = 8;
  const rects = customRects(cols, rows, []);
  for (let seed = 1; seed <= 40; seed++) {
    const spot = pickRespawnCell({
      cols,
      rows,
      cell: CELL,
      rects,
      zones: BLUE_ZONE,
      minDist: 30,
      avoid: [{ x: 680, y: 40 }],
      rand: makeRng(seed),
    });
    assert.ok(spot, '必须能复活');
    assert.ok(spot.x >= 640 && spot.x <= 960, `蓝队复活点越界: (${spot.x}, ${spot.y})`);
  }
});

test('团队出生区：区域内没有可达格心时复活退回全图', () => {
  const cols = 12;
  const rows = 8;
  const rects = customRects(cols, rows, []);
  const tiny = [{ x: 0, y: 0, w: 16, h: 16 }];
  const spot = pickRespawnCell({
    cols,
    rows,
    cell: CELL,
    rects,
    zones: tiny,
    minDist: 30,
    rand: makeRng(31),
  });
  assert.ok(spot, '区域内没有格心时必须能兜底复活');
  assert.ok(mapCore.isCircleClear(rects, spot.x, spot.y, 15), `复活点压墙: (${spot.x}, ${spot.y})`);
});
