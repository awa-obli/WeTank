'use strict';

// 视野跟随相机的单元测试：直接跑 `node tests/camera.test.js` 即可，无额外依赖。
// 重点覆盖：
//   1. 跟随视口固定为 720×480，全图视口也始终保持 3:2（与地图比例无关）；
//   2. 视口以坦克为中心；碰到地图边界夹紧；地图不比视口大时整图居中；
//   3. 目标坐标缺失/非法时有安全回退；
//   4. 世界坐标视口 → 固定 3:2 画布的变换：铺满画布、非 3:2 地图完整可见。

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  VIEW_W,
  VIEW_H,
  RENDER_W,
  RENDER_H,
  computeView,
  computeTransform,
  fullView,
  lerpView,
  easeInOutCubic,
} = require('../public/camera');

const ASPECT = VIEW_W / VIEW_H; // 3:2 = 1.5

function close(actual, expected, msg = '', eps = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg} expected ${expected}, got ${actual} (diff ${Math.abs(actual - expected)})`
  );
}

// 三档预设地图 + 各种比例的自定义地图。后四种专门覆盖正方形/超宽/超高/小图。
const MAPS = [
  { name: 'small 720×480', w: 720, h: 480 },
  { name: 'medium 960×640', w: 960, h: 640 },
  { name: 'large 1200×800', w: 1200, h: 800 },
  { name: 'square custom 720×720', w: 720, h: 720 },
  { name: 'wide custom 2400×320', w: 2400, h: 320 },
  { name: 'tall custom 720×1600', w: 720, h: 1600 },
  { name: 'tiny custom 400×400', w: 400, h: 400 },
];

test('跟随视口是 720×480（3:2，9×6 格，与最小地图同尺寸）', () => {
  assert.equal(VIEW_W, 720);
  assert.equal(VIEW_H, 480);
  close(VIEW_W / VIEW_H, ASPECT, '跟随视口比例 ');
  const view = computeView(600, 400, 1200, 800);
  assert.equal(view.w, VIEW_W);
  assert.equal(view.h, VIEW_H);
});

test('画布固定按 3:2 渲染，和地图尺寸无关', () => {
  assert.equal(RENDER_W, 960);
  assert.equal(RENDER_H, 640);
  close(RENDER_W / RENDER_H, ASPECT, '画布比例 ');
});

test('地图比视口大时，视口以坦克为中心', () => {
  const view = computeView(600, 400, 1200, 800);
  assert.equal(view.x, 240);
  assert.equal(view.y, 160);
});

test('视口碰到地图边界时夹紧，不会露出地图外', () => {
  const world = { w: 1200, h: 800 };
  assert.deepEqual(computeView(0, 0, world.w, world.h), { x: 0, y: 0, w: VIEW_W, h: VIEW_H });
  assert.deepEqual(computeView(world.w, world.h, world.w, world.h), {
    x: world.w - VIEW_W,
    y: world.h - VIEW_H,
    w: VIEW_W,
    h: VIEW_H,
  });
  for (const [tx, ty] of [[-500, -500], [0, 800], [1200, 0], [9999, 9999]]) {
    const view = computeView(tx, ty, world.w, world.h);
    assert.ok(view.x >= 0 && view.x + view.w <= world.w, `x 越界: ${view.x}`);
    assert.ok(view.y >= 0 && view.y + view.h <= world.h, `y 越界: ${view.y}`);
  }
});

test('中图：视口只在 240×160 的范围内移动', () => {
  const center = computeView(480, 320, 960, 640);
  assert.equal(center.x, 120);
  assert.equal(center.y, 80);
});

test('小图（地图不大于视口）：整图居中，视口不动', () => {
  assert.deepEqual(computeView(360, 240, 720, 480), { x: 0, y: 0, w: VIEW_W, h: VIEW_H });
  assert.deepEqual(computeView(-999, 999, 720, 480), { x: 0, y: 0, w: VIEW_W, h: VIEW_H });
  // 比视口更小的地图：两侧露出地图外（调用方负责铺底），视口坐标是负数
  assert.deepEqual(computeView(100, 100, 600, 400), { x: -60, y: -40, w: VIEW_W, h: VIEW_H });
});

test('目标坐标缺失/非法时按地图中心处理', () => {
  const expected = computeView(600, 400, 1200, 800);
  assert.deepEqual(computeView(NaN, undefined, 1200, 800), expected);
  assert.deepEqual(computeView(Infinity, null, 1200, 800), expected);
});

test('全图视口：3:2 地图就是整个世界', () => {
  for (const map of MAPS.filter((m) => Math.abs(m.w / m.h - ASPECT) < 1e-9)) {
    assert.deepEqual(fullView(map.w, map.h), { x: 0, y: 0, w: map.w, h: map.h });
  }
});

test('全图视口：非 3:2 地图完整装进 3:2 矩形并居中', () => {
  // 正方形：左右各留 180px，整图可见
  assert.deepEqual(fullView(720, 720), { x: -180, y: 0, w: 1080, h: 720 });
  // 超宽：上下补到 3:2
  assert.deepEqual(fullView(2400, 320), { x: 0, y: -640, w: 2400, h: 1600 });
  // 超高：左右补到 3:2
  assert.deepEqual(fullView(720, 1600), { x: -840, y: 0, w: 2400, h: 1600 });
  // 非法尺寸退回到默认小图，不产生 NaN
  assert.deepEqual(fullView(0, NaN), { x: 0, y: 0, w: 720, h: 480 });
});

test('全图视口：任何地图比例下都保持 3:2 且完整包含世界', () => {
  for (const map of MAPS) {
    const view = fullView(map.w, map.h);
    close(view.w / view.h, ASPECT, `${map.name} 比例 `);
    assert.ok(view.x <= 0 && view.y <= 0, `${map.name} 左上角应覆盖世界`);
    assert.ok(view.x + view.w >= map.w, `${map.name} 右边界应覆盖世界`);
    assert.ok(view.y + view.h >= map.h, `${map.name} 下边界应覆盖世界`);
  }
});

test('变换：跟随视口铺满固定 3:2 画布', () => {
  const view = computeView(600, 400, 1200, 800); // {240, 160, 720, 480}
  const { scale, tx, ty } = computeTransform(view, RENDER_W, RENDER_H);
  close(scale, RENDER_W / VIEW_W, 'scale ');
  close(view.x * scale + tx, 0, '左上 x ');
  close(view.y * scale + ty, 0, '左上 y ');
  close((view.x + view.w) * scale + tx, RENDER_W, '右下 x ');
  close((view.y + view.h) * scale + ty, RENDER_H, '右下 y ');
});

test('变换：视口没有被地图边界夹紧时，坦克落在画布中心', () => {
  for (const map of MAPS.filter((m) => m.w >= VIEW_W && m.h >= VIEW_H)) {
    const cx = map.w / 2;
    const cy = map.h / 2;
    const view = computeView(cx, cy, map.w, map.h);
    const { scale, tx, ty } = computeTransform(view, RENDER_W, RENDER_H);
    close(cx * scale + tx, RENDER_W / 2, `${map.name} 画布中心 x `);
    close(cy * scale + ty, RENDER_H / 2, `${map.name} 画布中心 y `);
  }
});

test('变换：全图视野下整张地图都落在 3:2 画布内（不裁切）', () => {
  for (const map of MAPS) {
    const view = fullView(map.w, map.h);
    const { scale, tx, ty } = computeTransform(view, RENDER_W, RENDER_H);
    const corners = [
      [0, 0],
      [map.w, 0],
      [0, map.h],
      [map.w, map.h],
    ];
    for (const [x, y] of corners) {
      const sx = x * scale + tx;
      const sy = y * scale + ty;
      assert.ok(sx >= -1e-6 && sx <= RENDER_W + 1e-6, `${map.name} 世界点 x 超出画布: ${sx}`);
      assert.ok(sy >= -1e-6 && sy <= RENDER_H + 1e-6, `${map.name} 世界点 y 超出画布: ${sy}`);
    }
    // 地图居中：左右 / 上下留白对称
    close(0 * scale + tx, RENDER_W - map.w * scale - tx, `${map.name} 水平居中 `);
    close(0 * scale + ty, RENDER_H - map.h * scale - ty, `${map.name} 垂直居中 `);
  }
});

test('变换：任意世界点按 (p - 视口左上角) × scale 映射到画布', () => {
  const view = computeView(200, 500, 1200, 800); // {x:0, y:260, w:720, h:480}
  assert.equal(view.x, 0);
  assert.equal(view.y, 260);
  const { scale, tx, ty } = computeTransform(view, RENDER_W, RENDER_H);
  close(scale, RENDER_W / VIEW_W, 'scale ');
  close(333 * scale + tx, 444, 'x ');
  close(444 * scale + ty, (444 - 260) * (RENDER_W / VIEW_W), 'y ');
});

test('兜底：非 3:2 画布仍按覆盖式缩放，居中裁切', () => {
  const view = { x: 0, y: 0, w: VIEW_W, h: VIEW_H };
  const { scale, tx, ty } = computeTransform(view, 900, 800);
  close(scale, 800 / 480, 'scale 取较大一侧 ');
  close((view.x + view.w / 2) * scale + tx, 450, '中心 x ');
  close((view.y + view.h / 2) * scale + ty, 400, '中心 y ');
  assert.ok(view.x * scale + tx < 0 && (view.x + view.w) * scale + tx > 900);
  close(view.x * scale + tx, -(VIEW_W * scale - 900) / 2, '左右裁切对称 ');
});

test('视口插值：端点精确、越界夹紧', () => {
  const a = { x: 240, y: 160, w: 720, h: 480 };
  const b = { x: 0, y: 0, w: 1200, h: 800 };
  assert.deepEqual(lerpView(a, b, 0), a);
  assert.deepEqual(lerpView(a, b, 1), b);
  assert.deepEqual(lerpView(a, b, -5), a);
  assert.deepEqual(lerpView(a, b, 5), b);
  assert.deepEqual(lerpView(a, b, 0.5), { x: 120, y: 80, w: 960, h: 640 });
});

test('阵亡拉远过渡：任何地图比例下视口始终是 3:2', () => {
  for (const map of MAPS) {
    const targets = [
      [map.w / 2, map.h / 2],
      [10, 10],
      [map.w - 10, map.h - 10],
    ];
    for (const [tx, ty] of targets) {
      const from = computeView(tx, ty, map.w, map.h);
      const to = fullView(map.w, map.h);
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        const view = lerpView(from, to, p);
        close(view.w / view.h, ASPECT, `${map.name} t=${p} 保持 3:2 `);
      }
      // 拉到全图后必须完整包含世界（非 3:2 地图会在视口里留边）
      const last = lerpView(from, to, 1);
      assert.ok(last.x <= 0 && last.y <= 0, `${map.name} 全图左上角`);
      assert.ok(last.x + last.w >= map.w && last.y + last.h >= map.h, `${map.name} 全图右下角`);
    }
  }
});

test('缓入缓出：0→0、1→1、中点对称、单调递增', () => {
  close(easeInOutCubic(0), 0);
  close(easeInOutCubic(1), 1);
  close(easeInOutCubic(0.5), 0.5);
  close(easeInOutCubic(-1), 0);
  close(easeInOutCubic(2), 1);
  for (const t of [0.1, 0.25, 0.4, 0.6, 0.75, 0.9]) {
    close(easeInOutCubic(t) + easeInOutCubic(1 - t), 1, `t=${t} 前后对称 `, 1e-12);
  }
  let prev = -1;
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const v = easeInOutCubic(t);
    assert.ok(v >= prev - 1e-12, `t=${t} 应单调`);
    prev = v;
  }
});
