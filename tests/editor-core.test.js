'use strict';

// 地图编辑器纯逻辑的单元测试（node --test 直接跑）：
//   1. 吸附：网格 / 角度，Alt 关闭吸附时保持原值；
//   2. 构造：矩形、单击块、任意方向墙段；
//   3. 命中：旋转矩形内/外、最上层优先、缩放手柄；
//   4. 缩放：对边/对角固定，旋转墙也不漂移，最小尺寸夹紧；
//   5. 旋转：手柄方向 → 角度，15° 吸附；
//   6. 视图：适应窗口、坐标往返、以光标为中心缩放；
//   7. 历史：撤销/重做、100 步上限、撤销后提交会截断重做；
//   8. 导出/导入：角度精度、状态往返、非法墙被过滤；
//   9. 配色：默认值、十六进制归一化、历史快照、预设合法；
//   10. 与服务端一致：编辑器预览的可用出生点数量 == buildCustomMap 的结果。

const test = require('node:test');
const assert = require('node:assert/strict');
const editor = require('../public/editor-core');
const mapCore = require('../public/map-core');
const { buildCustomMap } = require('../server');

const DEG = Math.PI / 180;
const EPS = 1e-9;

function close(actual, expected, eps = 1e-6, msg = '') {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg} 期望 ${expected}，实际 ${actual}（差 ${Math.abs(actual - expected)}）`
  );
}

// 内联测试地图：12×8，含多面旋转墙，用于校验编辑器与服务端的出生点判定一致。
function fixtureRecord() {
  return {
    format: 'tank-map',
    version: 1,
    name: '旋转回廊',
    cell: 80,
    cols: 12,
    rows: 8,
    walls: [
      { cx: 480, cy: 320, hw: 170, hh: 8, angle: Math.PI / 4 },
      { cx: 480, cy: 320, hw: 8, hh: 170, angle: Math.PI / 4 },
      { cx: 240, cy: 120, hw: 60, hh: 5, angle: 0 },
      { cx: 240, cy: 200, hw: 60, hh: 5, angle: 0 },
      { cx: 180, cy: 160, hw: 5, hh: 40, angle: 0 },
      { cx: 300, cy: 160, hw: 5, hh: 40, angle: 0 },
      { cx: 760, cy: 200, hw: 90, hh: 7, angle: -Math.PI / 6 },
      { cx: 760, cy: 440, hw: 90, hh: 7, angle: Math.PI / 6 },
      { cx: 400, cy: 520, hw: 100, hh: 7, angle: 0 },
      { cx: 820, cy: 320, hw: 30, hh: 30, angle: Math.PI / 4 },
    ],
  };
}

// ---------- 吸附 ----------

test('网格吸附：默认 20px，0 表示自由', () => {
  assert.equal(editor.DEFAULT_GRID, 20);
  assert.equal(editor.snapValue(31, 20), 40);
  assert.equal(editor.snapValue(29, 20), 20);
  assert.equal(editor.snapValue(31, 0), 31);
  assert.equal(editor.snapValue(-9, 10), -10);
  assert.deepEqual(editor.snapPoint(31, -4, 20), { x: 40, y: 0 });
  assert.deepEqual(editor.snapPoint(31, -4, 0), { x: 31, y: -4 });
});

test('角度吸附：默认 15°，关闭时只归一化', () => {
  assert.equal(editor.DEFAULT_ANGLE_SNAP, 15);
  close(editor.snapAngle(22 * DEG, 15), 15 * DEG, EPS);
  close(editor.snapAngle(23 * DEG, 15), 30 * DEG, EPS);
  close(editor.snapAngle(22 * DEG, 15, false), 22 * DEG, EPS);
  close(editor.snapAngle(-10 * DEG, 15), -15 * DEG, EPS);
  close(editor.snapAngle(370 * DEG, 15), 15 * DEG, EPS);
  close(editor.snapAngle(22 * DEG, 0), 22 * DEG, EPS);
});

// ---------- 构造 ----------

test('实心矩形：反向拖拽也能得到正的半宽高', () => {
  const rect = editor.makeRect({ x: 200, y: 160 }, { x: 40, y: 20 });
  assert.deepEqual(rect, { cx: 120, cy: 90, hw: 80, hh: 70, angle: 0 });
  assert.equal(editor.makeRect({ x: 10, y: 10 }, { x: 10.5, y: 40 }), null);
});

test('单击块：以点击点为中心的 1 格实心块', () => {
  assert.deepEqual(editor.makeBlock(120, 80), { cx: 120, cy: 80, hw: 40, hh: 40, angle: 0 });
});

test('墙段：长度 = 两点距离，角度 = 线段方向，默认 10px 粗', () => {
  const flat = editor.makeSegment({ x: 0, y: 100 }, { x: 200, y: 100 });
  assert.deepEqual(flat, { cx: 100, cy: 100, hw: 100, hh: 5, angle: 0 });

  const diag = editor.makeSegment({ x: 0, y: 0 }, { x: 100, y: 100 }, 20);
  close(diag.hw, Math.hypot(100, 100) / 2, 1e-9);
  assert.equal(diag.hh, 10);
  close(diag.angle, Math.PI / 4, 1e-12);

  assert.equal(editor.makeSegment({ x: 10, y: 10 }, { x: 11, y: 10 }), null);
  // 厚度夹在 2–80 之间
  assert.equal(editor.makeSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, 1).hh, 1);
  assert.equal(editor.makeSegment({ x: 0, y: 0 }, { x: 100, y: 0 }, 999).hh, 40);
});

// ---------- 命中 ----------

test('旋转矩形命中：局部坐标判定，pad 放宽细墙', () => {
  const rect = { cx: 100, cy: 100, hw: 60, hh: 5, angle: 45 * DEG };
  assert.equal(editor.hitTestRect(rect, 100, 100), true);
  // 沿 45° 方向 50px 仍在墙内
  assert.equal(editor.hitTestRect(rect, 100 + 35.35, 100 + 35.35), true);
  // 垂直于墙 20px 一定在外面
  assert.equal(editor.hitTestRect(rect, 100 - 14.14, 100 + 14.14), false);
  assert.equal(editor.hitTestRect(rect, 100 + 20, 100, 10), true, 'pad 放宽后应命中');
  assert.equal(editor.hitTestRect(rect, 100 + 20, 100, 0), false);
});

test('findWallIndex：点中多面重叠墙时返回最上层（数组末尾）', () => {
  const walls = [
    { cx: 100, cy: 100, hw: 40, hh: 40, angle: 0 },
    { cx: 110, cy: 100, hw: 40, hh: 40, angle: 0 },
    { cx: 100, cy: 200, hw: 40, hh: 40, angle: 0 },
  ];
  assert.equal(editor.findWallIndex(walls, 105, 100), 1);
  assert.equal(editor.findWallIndex(walls, 100, 200), 2);
  assert.equal(editor.findWallIndex(walls, 300, 300), -1);
});

// ---------- 地图边界 ----------

test('rectFitsWorld：按旋转后的外接盒判断，完全在地图内才算', () => {
  assert.equal(editor.rectFitsWorld({ cx: 480, cy: 320, hw: 400, hh: 200, angle: 0 }, 960, 640), true);
  assert.equal(editor.rectFitsWorld({ cx: 40, cy: 100, hw: 40, hh: 10, angle: 0 }, 960, 640), true);
  assert.equal(editor.rectFitsWorld({ cx: 30, cy: 100, hw: 40, hh: 10, angle: 0 }, 960, 640), false);
  // 旋转 45° 后外接盒变大，中心离左上角太近就会越界
  assert.equal(editor.rectFitsWorld({ cx: 100, cy: 100, hw: 50, hh: 10, angle: 45 * DEG }, 960, 640), true);
  assert.equal(editor.rectFitsWorld({ cx: 30, cy: 30, hw: 50, hh: 10, angle: 45 * DEG }, 960, 640), false);
  // 浮点误差
  assert.equal(editor.rectFitsWorld({ cx: 40, cy: 100, hw: 40, hh: 10, angle: 0 }, 960, 640), true);
  assert.equal(editor.rectFitsWorld({ cx: 40 - 1e-9, cy: 100, hw: 40, hh: 10, angle: 0 }, 960, 640), true);
});

test('clampRectToWorld：平移回地图内，尺寸和角度不变', () => {
  const wall = { cx: -20, cy: 100, hw: 40, hh: 10, angle: 0 };
  const clamped = editor.clampRectToWorld(wall, 960, 640);
  close(clamped.cx, 40, EPS, '左边贴到 x=0');
  close(clamped.cy, 100, EPS);
  assert.equal(clamped.hw, 40);
  assert.equal(editor.rectFitsWorld(clamped, 960, 640), true);

  const rotated = { cx: 20, cy: 20, hw: 60, hh: 8, angle: 30 * DEG };
  const fixed = editor.clampRectToWorld(rotated, 960, 640);
  assert.equal(editor.rectFitsWorld(fixed, 960, 640), true);
  close(fixed.hw, 60, EPS);
  close(fixed.angle, rotated.angle, EPS);

  // 墙比地图还大：平移救不了
  assert.equal(editor.clampRectToWorld({ cx: 480, cy: 320, hw: 600, hh: 10, angle: 0 }, 960, 640), null);
});

test('boxRayLength：从点沿方向到盒边界的长度', () => {
  close(editor.boxRayLength(100, 100, 0, 0, 0, 200, 200), 100, EPS);
  close(editor.boxRayLength(100, 100, Math.PI / 2, 0, 0, 200, 200), 100, EPS);
  close(editor.boxRayLength(100, 100, -Math.PI / 2, 0, 0, 200, 200), 100, EPS);
  close(editor.boxRayLength(100, 100, Math.PI / 4, 0, 0, 200, 200), Math.SQRT2 * 100, 1e-9);
  // 已经在边界上还朝外：长度为 0（不会把墙画到外面）
  close(editor.boxRayLength(0, 100, Math.PI, 0, 0, 200, 200), 0, EPS);
  close(editor.boxRayLength(100, 0, -Math.PI / 2, 0, 0, 200, 200), 0, EPS);
});

// ---------- 移动 ----------

test('拖动吸附：按位移取整，半格中心的墙不会先跳 5px', () => {
  assert.deepEqual(editor.snapMoveDelta(3, 3, 10), { dx: 0, dy: 0 });
  assert.deepEqual(editor.snapMoveDelta(4.9, -4.9, 10), { dx: 0, dy: 0 });
  assert.deepEqual(editor.snapMoveDelta(6, -14, 10), { dx: 10, dy: -10 });
  assert.deepEqual(editor.snapMoveDelta(3, 3, 0), { dx: 3, dy: 3 });

  // 10px 网格、10px 高的矩形：中心在 115（半格），拖动 3px 后仍应是 115，
  // 而不是被吸到 120 造成 y 轴 +5px 的跳变。
  const original = { cx: 160, cy: 115, hw: 50, hh: 5, angle: 0 };
  const delta = editor.snapMoveDelta(3, 3, 10);
  assert.equal(original.cy + delta.dy, 115);
});

// ---------- 缩放 ----------

test('缩放手柄：轴向手柄只改一个方向，对边固定', () => {
  const rect = { cx: 100, cy: 100, hw: 40, hh: 20, angle: 0 };
  const east = editor.resizeRect(rect, 'e', 180, 100);
  assert.deepEqual(east, { cx: 120, cy: 100, hw: 60, hh: 20, angle: 0 });
  // 左边缘仍在 60
  close(east.cx - east.hw, 60, EPS);

  const south = editor.resizeRect(rect, 's', 100, 130);
  assert.deepEqual(south, { cx: 100, cy: 105, hw: 40, hh: 25, angle: 0 });
  close(south.cy - south.hh, 80, EPS);
});

test('缩放手柄：角手柄保持对角固定', () => {
  const rect = { cx: 100, cy: 100, hw: 40, hh: 20, angle: 0 };
  const next = editor.resizeRect(rect, 'nw', 40, 60);
  assert.deepEqual(next, { cx: 90, cy: 90, hw: 50, hh: 30, angle: 0 });
  // 原来的右下角 (140,120) 不动
  close(next.cx + next.hw, 140, EPS);
  close(next.cy + next.hh, 120, EPS);
});

test('缩放手柄：旋转 30° 的墙，被拖的对角在世界坐标里保持不动', () => {
  const rect = { cx: 300, cy: 220, hw: 70, hh: 12, angle: 30 * DEG };
  const cornersBefore = editor.rectCorners(rect);
  const fixed = cornersBefore[2]; // 右下角（局部 +hw,+hh）
  const next = editor.resizeRect(rect, 'nw', 180, 90);
  const cornersAfter = editor.rectCorners(next);
  close(cornersAfter[2].x, fixed.x, 1e-6, '右下角 x');
  close(cornersAfter[2].y, fixed.y, 1e-6, '右下角 y');
  close(next.angle, rect.angle, EPS);
});

test('缩放手柄：拖过对边只夹到最小尺寸，不镜像', () => {
  const rect = { cx: 100, cy: 100, hw: 40, hh: 20, angle: 0 };
  const next = editor.resizeRect(rect, 'e', 0, 100);
  assert.equal(next.hw, editor.MIN_HALF_SIZE);
  close(next.cx - next.hw, 60, EPS, '左边缘仍然固定');
});

// ---------- 旋转 / 手柄 ----------

test('旋转：手柄在正上方为 0°，正右方为 90°', () => {
  const rect = { cx: 100, cy: 100, hw: 40, hh: 20, angle: 0 };
  close(editor.rotateToPoint(rect, 100, 40, 0, false), 0, 1e-12);
  close(editor.rotateToPoint(rect, 160, 100, 0, false), Math.PI / 2, 1e-12);
  // 22° 在 15° 吸附下变成 15°
  close(editor.rotateToPoint(rect, 100 + Math.sin(22 * DEG) * 60, 100 - Math.cos(22 * DEG) * 60, 15), 15 * DEG, 1e-9);
});

test('手柄：8 个缩放手柄 + 1 个旋转手柄，旋转手柄在顶边外', () => {
  const rect = { cx: 100, cy: 100, hw: 40, hh: 20, angle: 0 };
  const handles = editor.handlePoints(rect, 30);
  assert.equal(handles.length, 9);
  assert.deepEqual(handles.map((h) => h.id), ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rotate']);
  const rotate = handles[8];
  close(rotate.x, 100, EPS);
  close(rotate.y, 50, EPS);
  assert.equal(editor.hitTestHandle(rect, 100, 50, 6, 30), 'rotate');
  assert.equal(editor.hitTestHandle(rect, 140, 100, 6, 30), 'e');
  assert.equal(editor.hitTestHandle(rect, 0, 0, 6, 30), null);
});

// ---------- 视图 ----------

test('适应窗口：世界居中，比例按短边贴合', () => {
  const view = editor.createView(960, 640, 1000, 700, 40);
  assert.equal(view.scale, 920 / 960);
  close(view.ox, (1000 - 960 * view.scale) / 2, EPS);
  close(view.oy, (700 - 640 * view.scale) / 2, EPS);
});

test('坐标往返与光标中心缩放', () => {
  const view = { scale: 1.5, ox: 30, oy: -10 };
  const back = editor.screenToWorld(view, ...Object.values(editor.worldToScreen(view, 123, 456)));
  close(back.x, 123, EPS);
  close(back.y, 456, EPS);

  const zoomed = editor.zoomViewAt(view, 300, 200, 2);
  assert.equal(zoomed.scale, 3);
  const before = editor.screenToWorld(view, 300, 200);
  const after = editor.screenToWorld(zoomed, 300, 200);
  close(after.x, before.x, EPS);
  close(after.y, before.y, EPS);
  // 缩放上下限
  assert.equal(editor.zoomViewAt({ scale: 10, ox: 0, oy: 0 }, 0, 0, 10).scale, editor.MAX_ZOOM);
  assert.equal(editor.zoomViewAt({ scale: 0.1, ox: 0, oy: 0 }, 0, 0, 0.01).scale, editor.MIN_ZOOM);
});

// ---------- 历史 ----------

test('历史：提交 / 撤销 / 重做，撤销后提交会截断重做', () => {
  const history = editor.createHistory(100);
  const state = editor.createState({ name: 'A' });
  history.reset(state);
  assert.equal(history.canUndo, false);

  state.walls.push({ cx: 100, cy: 100, hw: 10, hh: 5, angle: 0 });
  assert.equal(history.commit(state), true);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);

  const undone = history.undo();
  assert.equal(undone.walls.length, 0);
  assert.equal(history.canRedo, true);
  assert.equal(history.undo(), null);

  const redone = history.redo();
  assert.equal(redone.walls.length, 1);
  assert.equal(history.redo(), null);

  // 撤销后改图再提交：重做栈被丢掉
  history.undo();
  const changed = history.current();
  changed.name = 'B';
  history.commit(changed);
  assert.equal(history.canRedo, false);

  // 相同状态不产生新记录
  assert.equal(history.commit(changed), false);
});

test('历史：最多保留 100 步可撤销，超出后丢最旧的', () => {
  const history = editor.createHistory(editor.HISTORY_LIMIT);
  assert.equal(history.limit, 100);
  const state = editor.createState();
  history.reset(state);
  for (let i = 0; i < 150; i++) {
    state.walls = [{ cx: i * 10, cy: 100, hw: 5, hh: 5, angle: 0 }];
    history.commit(state);
  }
  // 100 步可撤销 = 101 份快照（含当前状态）
  assert.equal(history.size, 101);
  let steps = 0;
  while (history.undo()) steps += 1;
  assert.equal(steps, 100);
  // 最旧的记录已经被丢弃：第一面墙不是第 0 次提交
  assert.notEqual(history.current().walls[0].cx, 0);
});

// ---------- 导出 / 导入 ----------

test('导出：坐标 2 位小数、角度 6 位，导入后几何一致', () => {
  const state = {
    name: '  旋转测试  ',
    cols: 12,
    rows: 8,
    walls: [
      { cx: 120.123456, cy: 80.987654, hw: 40.005, hh: 5.004, angle: 45 * DEG },
      { cx: 300, cy: 200, hw: 10, hh: 10, angle: -30 * DEG },
    ],
  };
  const record = editor.stateToRecord(state, { updatedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(record.format, 'tank-map');
  assert.equal(record.version, 1);
  assert.equal(record.cell, 80);
  assert.equal(record.name, '旋转测试');
  assert.equal(record.updatedAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(record.walls[0], { cx: 120.12, cy: 80.99, hw: 40.01, hh: 5, angle: 0.785398 });

  const validation = mapCore.validateMapRecord(record);
  assert.equal(validation.ok, true, validation.errors.join('；'));

  const back = editor.recordToState(record);
  assert.equal(back.name, '旋转测试');
  assert.equal(back.walls.length, 2);
  close(back.walls[0].angle, 45 * DEG, 1e-6);
});

test('导入：缺字段的墙被过滤，角度归一化', () => {
  const state = editor.recordToState({
    name: 'x',
    cols: 9,
    rows: 6,
    walls: [
      { cx: 10, cy: 10, hw: 5, hh: 5, angle: 370 * DEG },
      { cx: 'bad', cy: 10, hw: 5, hh: 5, angle: 0 },
      { cx: 10, cy: 10, hw: 0, hh: 5, angle: 0 },
      null,
    ],
  });
  assert.equal(state.walls.length, 1);
  close(state.walls[0].angle, 10 * DEG, 1e-12);
  assert.equal(editor.recordToState(null), null);
});

test('配色：导出/导入往返，缺省回退默认色，历史快照包含颜色', () => {
  assert.deepEqual(editor.DEFAULT_COLORS, mapCore.DEFAULT_MAP_COLORS);

  const state = editor.createState();
  assert.deepEqual(state.colors, editor.DEFAULT_COLORS);

  state.name = '配色往返';
  state.colors = { wall: '#abc', floor: '#123456' };
  state.walls = [{ cx: 100, cy: 100, hw: 10, hh: 5, angle: 0 }];
  const record = editor.stateToRecord(state, { updatedAt: false });
  assert.deepEqual(record.colors, { wall: '#AABBCC', floor: '#123456' });
  assert.equal(record.version, 1, '增加可选配色不升版本，旧服务端仍能读');

  const back = editor.recordToState(record);
  assert.deepEqual(back.colors, record.colors);

  const missing = editor.recordToState({ name: '旧图', cols: 9, rows: 6, walls: [] });
  assert.deepEqual(missing.colors, editor.DEFAULT_COLORS);
  assert.deepEqual(
    editor.stateToRecord({ name: '缺配色', cols: 9, rows: 6, walls: [] }, { updatedAt: false }).colors,
    editor.DEFAULT_COLORS,
    '没有 colors 的旧状态导出时补默认色'
  );

  const history = editor.createHistory();
  history.reset(editor.createState());
  const next = editor.cloneState(editor.createState());
  next.colors = { wall: '#112233', floor: '#445566' };
  history.commit(next);
  assert.deepEqual(history.undo().colors, editor.DEFAULT_COLORS);
  assert.deepEqual(history.redo().colors, { wall: '#112233', floor: '#445566' });
});

test('预设配色：四组、墙地不撞色、经典组等于默认色', () => {
  assert.equal(editor.COLOR_PRESETS.length, 4);
  assert.deepEqual(editor.COLOR_PRESETS[0], {
    key: 'classic',
    name: '经典',
    wall: editor.DEFAULT_WALL_COLOR,
    floor: editor.DEFAULT_FLOOR_COLOR,
  });
  for (const preset of editor.COLOR_PRESETS) {
    assert.equal(editor.normalizeColor(preset.wall), preset.wall, `${preset.key} 墙色需已归一化`);
    assert.equal(editor.normalizeColor(preset.floor), preset.floor, `${preset.key} 地板色需已归一化`);
    assert.ok(
      mapCore.colorDistance(preset.wall, preset.floor) >= 30,
      `${preset.key} 的墙色和地板色太接近`
    );
  }
  assert.deepEqual(editor.normalizeColors({ wall: '#abc' }), {
    wall: '#AABBCC',
    floor: editor.DEFAULT_FLOOR_COLOR,
  });
});

// ---------- 与服务端一致 ----------

test('编辑器预览的可用出生点数量与服务端 buildCustomMap 完全一致', () => {
  const state = editor.recordToState(fixtureRecord());
  const record = editor.stateToRecord(state, { updatedAt: false });
  const validation = mapCore.validateMapRecord(record);
  assert.equal(validation.ok, true, validation.errors.join('；'));

  const maze = mapCore.recordToMaze(validation.map);
  const preview = mapCore.buildPlayableFreeSpace({
    rects: maze.rects,
    worldW: maze.worldW,
    worldH: maze.worldH,
    radius: mapCore.DEFAULT_TANK_RADIUS,
    minSpots: 10,
  });
  const serverMap = buildCustomMap(record);
  assert.equal(preview.step, serverMap.freeSpace.step);
  assert.equal(preview.spots.length, serverMap.freeSpace.spots.length);
  assert.ok(preview.spots.length >= 10, '测试图应能容纳 10 人');
});

test('buildPlayableFreeSpace：10px 点不够 minSpots 时退到 5px', () => {
  // 60×60、无墙、半径 1：10px 网格 25 个点，5px 网格 121 个点。
  const coarse = mapCore.buildPlayableFreeSpace({
    rects: [],
    worldW: 60,
    worldH: 60,
    radius: 1,
    minSpots: 10,
  });
  assert.equal(coarse.step, 10);
  assert.equal(coarse.spots.length, 25);

  const fine = mapCore.buildPlayableFreeSpace({
    rects: [],
    worldW: 60,
    worldH: 60,
    radius: 1,
    minSpots: 50,
  });
  assert.equal(fine.step, 5);
  assert.equal(fine.spots.length, 121);
});

// ---------- 团队出生区 ----------

test('团队出生区：队伍常量 / 默认值 / 归一化与地图核心一致', () => {
  assert.deepEqual(editor.TEAM_KEYS, mapCore.TEAM_KEYS);
  assert.deepEqual(editor.TEAM_NAMES, mapCore.TEAM_NAMES);
  assert.deepEqual(editor.TEAM_COLORS, mapCore.TEAM_COLORS);
  assert.ok(
    editor.MIN_ZONE_SIZE >= mapCore.MIN_TEAM_SPAWN_SIZE,
    '编辑器绘制下限不能小于服务端校验下限'
  );

  const fresh = editor.createState();
  assert.deepEqual(fresh.teamSpawns, { red: [], blue: [] });
  assert.equal(editor.hasTeamSpawns(fresh.teamSpawns), false);

  assert.deepEqual(
    editor.normalizeTeamSpawns({ red: [{ x: 1.234, y: 2, w: 3, h: 4 }, { x: 'bad' }], blue: 'x' }),
    { red: [{ x: 1.23, y: 2, w: 3, h: 4 }], blue: [] }
  );
  assert.deepEqual(editor.normalizeTeamSpawns(null), { red: [], blue: [] });
  assert.equal(editor.hasTeamSpawns({ red: [{ x: 0, y: 0, w: 10, h: 10 }], blue: [] }), true);
});

test('团队出生区：makeZone / 边界 / 平移 / 命中', () => {
  assert.deepEqual(editor.makeZone({ x: 100, y: 80 }, { x: 20, y: 20 }), {
    x: 20, y: 20, w: 80, h: 60,
  });
  assert.equal(
    editor.makeZone({ x: 10, y: 10 }, { x: 20, y: 20 }),
    null,
    '默认最小 16px'
  );
  assert.deepEqual(
    editor.makeZone({ x: 10, y: 10 }, { x: 20, y: 20 }, 0),
    { x: 10, y: 10, w: 10, h: 10 },
    '预览允许小于下限'
  );

  const zone = { x: 10, y: 10, w: 100, h: 50 };
  assert.equal(editor.zoneFitsWorld(zone, 960, 640), true);
  assert.equal(editor.zoneFitsWorld({ ...zone, x: -1 }, 960, 640), false);
  assert.equal(editor.zoneFitsWorld({ ...zone, w: 1000 }, 960, 640), false);
  assert.equal(editor.zoneFitsWorld({ ...zone, x: 0, w: 960.0000001 }, 960, 640), true, '允许浮点误差');

  const clamped = editor.clampZoneToWorld({ x: -20, y: 600, w: 100, h: 100 }, 960, 640);
  assert.deepEqual(clamped, { x: 0, y: 540, w: 100, h: 100 });
  const oversized = editor.clampZoneToWorld({ x: 0, y: 0, w: 2000, h: 2000 }, 960, 640);
  assert.deepEqual(oversized, { x: 0, y: 0, w: 960, h: 640 });

  assert.equal(editor.hitTestZone(zone, 10, 10), true);
  assert.equal(editor.hitTestZone(zone, 110, 60), true);
  assert.equal(editor.hitTestZone(zone, 111, 60), false);
  assert.equal(editor.hitTestZone(zone, 115, 60, 5), true, 'pad 放宽');

  assert.deepEqual(editor.moveZone(zone, 10, -10), { x: 20, y: 0, w: 100, h: 50 });

  const set = editor.setZoneRect(zone, 20, 30, 2, 4);
  assert.deepEqual(set, { x: 20, y: 30, w: editor.MIN_ZONE_SIZE, h: editor.MIN_ZONE_SIZE });
});

test('团队出生区：命中取最上层（蓝队优先），删除/导入后选中下标可恢复', () => {
  const teamSpawns = {
    red: [{ x: 0, y: 0, w: 100, h: 100 }],
    blue: [{ x: 0, y: 0, w: 100, h: 100 }],
  };
  const hit = editor.findZoneAt(teamSpawns, 50, 50);
  assert.equal(hit.team, 'blue');
  assert.equal(hit.index, 0);
  assert.equal(editor.findZoneAt(teamSpawns, 300, 300), null);

  const state = editor.createState();
  state.teamSpawns = {
    red: [{ x: 0, y: 0, w: 100, h: 100 }, { x: 200, y: 0, w: 100, h: 100 }],
    blue: [],
  };
  const record = editor.stateToRecord(state, { updatedAt: false });
  assert.deepEqual(record.teamSpawns, state.teamSpawns);
  assert.deepEqual(editor.recordToState(record).teamSpawns, state.teamSpawns);

  const history = editor.createHistory();
  history.reset(editor.createState());
  history.commit(state);
  const undone = history.undo();
  assert.deepEqual(undone.teamSpawns, { red: [], blue: [] }, '撤销要能撤掉出生区');
  assert.deepEqual(history.redo().teamSpawns, state.teamSpawns);
});

test('团队出生区：没有区域时导出不写字段，旧地图保持原样', () => {
  const record = editor.stateToRecord(editor.createState(), { updatedAt: false });
  assert.equal('teamSpawns' in record, false);

  const onlyWalls = { ...editor.createState(), walls: [{ cx: 100, cy: 100, hw: 10, hh: 5, angle: 0 }] };
  assert.equal('teamSpawns' in editor.stateToRecord(onlyWalls, { updatedAt: false }), false);
});

test('团队出生区：编辑器容量统计与服务端 buildCustomMap 完全一致', () => {
  const record = fixtureRecord();
  record.teamSpawns = {
    red: [{ x: 0, y: 0, w: 320, h: 640 }],
    blue: [{ x: 640, y: 0, w: 320, h: 640 }],
  };
  const state = editor.recordToState(record);
  const exported = editor.stateToRecord(state, { updatedAt: false });
  const validation = mapCore.validateMapRecord(exported);
  assert.equal(validation.ok, true, validation.errors.join('；'));

  const maze = mapCore.recordToMaze(validation.map);
  const freeSpace = mapCore.buildPlayableFreeSpace({
    rects: maze.rects,
    worldW: maze.worldW,
    worldH: maze.worldH,
    radius: mapCore.DEFAULT_TANK_RADIUS,
    minSpots: 10,
  });
  const preview = mapCore.teamSpawnStats({
    rects: maze.rects,
    freeSpace,
    cols: maze.cols,
    rows: maze.rows,
    cell: maze.cell,
    tankRadius: mapCore.DEFAULT_TANK_RADIUS,
    teamSpawns: maze.teamSpawns,
  });
  const serverMap = buildCustomMap(exported);
  assert.deepEqual(preview, serverMap.teamSpawnStats);
});
