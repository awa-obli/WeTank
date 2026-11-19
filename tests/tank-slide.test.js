'use strict';

// 坦克贴斜墙滑行的回归测试：
// 旧实现"先走 x、再走 y，任一轴重叠就取消该轴"，在 45° 斜墙上会交替出现
// (0.57, 0) 和 (0.57, 3.28) 这种台阶；新实现应该沿墙切线稳定滑行。
//
// 这里直接驱动 Room.moveTank，不启动网络，也不依赖渲染。

const test = require('node:test');
const assert = require('node:assert/strict');
const { Room, TANK_RADIUS } = require('../server');
const mapCore = require('../public/map-core');

const TICK = 1 / 30;
const SPEED = 100;

function makeRoom(rects, worldW = 800, worldH = 640) {
  const room = new Room('SIM');
  room.cols = worldW / 80;
  room.rows = worldH / 80;
  room.worldW = worldW;
  room.worldH = worldH;
  room.maze = { wallsV: null, wallsH: null, rects };
  room.freeSpace = null;
  return room;
}

function stepVec(angle) {
  return { dx: Math.cos(angle) * SPEED * TICK, dy: Math.sin(angle) * SPEED * TICK };
}

test('贴 45° 斜墙滑行：每一步都沿墙切线、长度稳定，没有台阶', () => {
  const wall = { cx: 400, cy: 320, hw: 220, hh: 8, angle: Math.PI / 4 };
  const room = makeRoom(mapCore.addBorderRects([wall], 800, 640));
  const p = { x: 400, y: 240 };
  const { dx, dy } = stepVec(1.4); // 斜着撞向墙，旧实现会一顿一顿

  const points = [{ x: p.x, y: p.y }];
  for (let i = 0; i < 60; i++) {
    room.moveTank(p, dx, dy);
    points.push({ x: p.x, y: p.y });
    assert.ok(
      mapCore.isCircleClear(room.maze.rects, p.x, p.y, TANK_RADIUS),
      `第 ${i} 步压进墙里: (${p.x}, ${p.y})`
    );
  }

  // 接触后（前 20 步用于靠近墙）的位移：必须每一步都在动，且方向贴着墙切线。
  const tangent = { x: Math.cos(Math.PI / 4), y: Math.sin(Math.PI / 4) };
  const lens = [];
  for (let i = 21; i < points.length; i++) {
    const sx = points[i].x - points[i - 1].x;
    const sy = points[i].y - points[i - 1].y;
    const len = Math.hypot(sx, sy);
    lens.push(len);
    assert.ok(len > 1.5, `第 ${i} 步几乎没动（台阶特征）: len=${len.toFixed(3)}`);
    const dot = (sx * tangent.x + sy * tangent.y) / len;
    assert.ok(dot > 0.99, `第 ${i} 步没有沿墙切线: dot=${dot.toFixed(3)}`);
  }
  const min = Math.min(...lens);
  const max = Math.max(...lens);
  assert.ok(max / min < 1.05, `滑行速度不稳定: min=${min.toFixed(3)} max=${max.toFixed(3)}`);
});

test('正面撞斜墙：不穿透，沿墙滑走', () => {
  // 墙足够长，保证 60 tick 内坦克不会滑到墙的端点外面去
  const wall = { cx: 400, cy: 320, hw: 1000, hh: 8, angle: Math.PI / 4 };
  const room = makeRoom(mapCore.addBorderRects([wall], 800, 640));
  const p = { x: 400, y: 240 };
  const { dx, dy } = stepVec(Math.PI / 2); // 竖直向下撞 45° 墙

  const ys = [];
  for (let i = 0; i < 60; i++) {
    room.moveTank(p, dx, dy);
    ys.push(p.y);
    assert.ok(
      mapCore.isCircleClear(room.maze.rects, p.x, p.y, TANK_RADIUS),
      `第 ${i} 步压进墙里: (${p.x}, ${p.y})`
    );
  }
  // 墙在局部坐标里是 |ly| <= 8；坦克半径 15，圆心必须满足 ly <= -23。
  // 用局部坐标判断是否穿透，而不是看世界 y——贴 45° 墙滑动时世界 y 本来就会增大。
  const c = Math.cos(Math.PI / 4);
  const s = Math.sin(Math.PI / 4);
  const lx = (p.x - wall.cx) * c + (p.y - wall.cy) * s;
  const ly = -(p.x - wall.cx) * s + (p.y - wall.cy) * c;
  assert.ok(ly < -22.5, `坦克穿过了斜墙: 局部 ly=${ly.toFixed(3)}`);
  assert.ok(lx > 0, `应沿墙滑走而不是卡死: 局部 lx=${lx.toFixed(1)}`);
});

test('缓慢贴边滑到墙的端点：转向连续，不会在顶点抖两下', () => {
  // 一条 45°、长 160px 的短墙。坦克沿上表面慢慢滑向右端点，带一点压向墙面的分量。
  const wall = { cx: 400, cy: 320, hw: 80, hh: 8, angle: Math.PI / 4 };
  const room = makeRoom(mapCore.addBorderRects([wall], 800, 640));
  const c = Math.cos(wall.angle);
  const s = Math.sin(wall.angle);
  // 上表面法线 = (s, -c)，让坦克贴着墙面开始
  const p = {
    x: wall.cx + (wall.hh + TANK_RADIUS + 0.5) * s,
    y: wall.cy - (wall.hh + TANK_RADIUS + 0.5) * c,
  };
  const moveAngle = wall.angle + 0.3; // 沿墙滑、同时轻微压向墙面
  const { dx, dy } = stepVec(moveAngle);
  const speedScale = 24 / SPEED; // 慢速
  const zone = [];
  const lxOf = (pt) => (pt.x - wall.cx) * c + (pt.y - wall.cy) * s;

  for (let i = 0; i < 240; i++) {
    const before = { x: p.x, y: p.y };
    room.moveTank(p, dx * speedScale, dy * speedScale);
    assert.ok(
      mapCore.isCircleClear(room.maze.rects, p.x, p.y, TANK_RADIUS),
      `第 ${i} 步压进墙里: (${p.x}, ${p.y})`
    );
    const step = { dx: p.x - before.x, dy: p.y - before.y, lx: lxOf(p) };
    // 只关心绕过端点前后的一小段
    if (step.lx > wall.hw - 15 && step.lx < wall.hw + 30) zone.push(step);
    if (step.lx > wall.hw + 30) break;
  }

  assert.ok(zone.length > 10, `端点附近样本太少: ${zone.length}`);
  let maxTurn = 0;
  for (let i = 1; i < zone.length; i++) {
    const a0 = Math.atan2(zone[i - 1].dy, zone[i - 1].dx);
    const a1 = Math.atan2(zone[i].dy, zone[i].dx);
    let delta = Math.abs(a1 - a0);
    if (delta > Math.PI) delta = Math.PI * 2 - delta;
    if (delta > maxTurn) maxTurn = delta;
  }
  // 旧的面法线实现在这里会突然换向（实测最大 17°–81°），看起来就是抖两下。
  assert.ok(
    maxTurn < (10 * Math.PI) / 180,
    `端点处转向突变过大: ${(maxTurn * 180 / Math.PI).toFixed(1)}°`
  );
  for (let i = 2; i < zone.length; i++) {
    const d0 = zone[i - 1].lx - zone[i - 2].lx;
    const d1 = zone[i].lx - zone[i - 1].lx;
    assert.ok(d0 * d1 >= -1e-9, '端点处出现了沿墙方向的来回抖动');
  }
});

test('无墙时按期望方向精确移动', () => {
  const room = makeRoom(mapCore.addBorderRects([], 800, 640));
  const p = { x: 100, y: 100 };
  room.moveTank(p, 3, 4);
  assert.ok(Math.abs(p.x - 103) < 1e-9);
  assert.ok(Math.abs(p.y - 104) < 1e-9);
});

test('横平竖直的墙仍可正常滑行', () => {
  // 竖直墙：x=400 处一堵上下贯通的墙
  const wall = { cx: 400, cy: 320, hw: 5, hh: 220, angle: 0 };
  const room = makeRoom(mapCore.addBorderRects([wall], 800, 640));
  const p = { x: 380, y: 200 };
  const { dx, dy } = stepVec(0.35); // 向右下斜着走
  for (let i = 0; i < 40; i++) {
    room.moveTank(p, dx, dy);
    assert.ok(mapCore.isCircleClear(room.maze.rects, p.x, p.y, TANK_RADIUS));
  }
  assert.ok(p.x < 400, '不应穿过竖直墙');
  assert.ok(p.y > 230, '应沿墙向下滑行');
});
