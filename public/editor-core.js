'use strict';

/**
 * 地图编辑器的纯逻辑核心（UMD，浏览器 / Node 共用）。
 *
 * 这里只放"给定数值算出数值"的东西：
 *   - 新墙体的构造（实心矩形 / 任意方向墙段）
 *   - 吸附（网格 / 角度）
 *   - 命中检测、8 个缩放手柄、旋转
 *   - 缩放视图的坐标换算
 *   - 撤销/重做快照
 *   - 编辑器状态 ⇄ 地图 JSON 记录（含墙壁 / 地板配色与预设）
 *
 * 刻意不碰 DOM / Canvas / localStorage：这样 Node 单测可以直接 require 它，
 * editor.js 只负责事件和绘制。几何的最终裁决仍然在 map-core.js（净空 / 可达），
 * 两边通过 tests/editor-core.test.js 与服务端 buildCustomMap 做数量对拍。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TankEditorCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CELL = 80;
  const MIN_COLS = 5;
  const MAX_COLS = 30;
  const MIN_ROWS = 4;
  const MAX_ROWS = 20;
  const DEFAULT_COLS = 12;
  const DEFAULT_ROWS = 8;

  // 地图尺寸的三档快捷入口，和游戏大厅的三档保持一致。
  const SIZE_PRESETS = [
    { key: 'small', name: '小 9×6', cols: 9, rows: 6 },
    { key: 'medium', name: '中 12×8', cols: 12, rows: 8 },
    { key: 'large', name: '大 15×10', cols: 15, rows: 10 },
  ];

  const GRID_OPTIONS = [5, 10, 20, 40, 80];
  const DEFAULT_GRID = 20;
  const ANGLE_OPTIONS = [0, 5, 15, 30, 45, 90];
  const DEFAULT_ANGLE_SNAP = 15;
  const DEFAULT_THICKNESS = 10;
  const MIN_THICKNESS = 2;
  const MAX_THICKNESS = 80;

  // 半宽/半高的下限：允许画很薄的墙，但不允许零面积（服务端会拒绝）。
  const MIN_HALF_SIZE = 0.5;
  const HISTORY_LIMIT = 100;

  const MAP_FORMAT = 'tank-map';
  const MAP_VERSION = 1;

  // 默认配色与 map-core 保持一致；两边各存一份是为了 editor-core 能独立 require，
  // tests/editor-core.test.js 会断言两处默认值和预设都合法且不漂移。
  const DEFAULT_WALL_COLOR = '#06110F';
  const DEFAULT_FLOOR_COLOR = '#1B4B43';
  const DEFAULT_COLORS = Object.freeze({
    wall: DEFAULT_WALL_COLOR,
    floor: DEFAULT_FLOOR_COLOR,
  });
  // 预设只改变颜色，不改变几何；每组的墙/地板都拉开足够距离，避免墙贴在地板上看不清。
  const COLOR_PRESETS = Object.freeze([
    { key: 'classic', name: '经典', wall: '#06110F', floor: '#1B4B43' },
    { key: 'desert', name: '沙漠', wall: '#4A3218', floor: '#D9B26A' },
    { key: 'snow', name: '雪原', wall: '#2A3F52', floor: '#E6EFF3' },
    { key: 'dusk', name: '暮色', wall: '#1B1230', floor: '#5B4A7A' },
  ]);
  const COLOR_PATTERN = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

  // ---------- 团队出生区 ----------
  // 与 map-core 保持同一套队伍 key / 名称 / 颜色；tests/editor-core.test.js 会断言两边不漂移。
  // 区域只存世界坐标的轴对齐矩形 {x,y,w,h}（左上角 + 宽高），导出时保留 2 位小数。
  const TEAM_KEYS = ['red', 'blue'];
  const TEAM_NAMES = Object.freeze({ red: '红队', blue: '蓝队' });
  const TEAM_COLORS = Object.freeze({ red: '#E63946', blue: '#3A86FF' });
  // 拖拽创建区域时的最小边长：再小就没法放下坦克，也几乎点不中。
  const MIN_ZONE_SIZE = 16;
  const MAX_ZONES_PER_TEAM = 12;

  const HANDLE_SIGNS = {
    n: [0, -1],
    ne: [1, -1],
    e: [1, 0],
    se: [1, 1],
    s: [0, 1],
    sw: [-1, 1],
    w: [-1, 0],
    nw: [-1, -1],
  };
  const HANDLE_IDS = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function roundTo(v, digits) {
    const p = Math.pow(10, digits);
    return Math.round(v * p) / p;
  }

  // ---------- 配色 ----------

  /** #abc / abc / #AABBCC → #AABBCC；非法返回 null。 */
  function normalizeColor(value) {
    if (typeof value !== 'string') return null;
    const match = COLOR_PATTERN.exec(value.trim());
    if (!match) return null;
    let hex = match[1];
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    return `#${hex.toUpperCase()}`;
  }

  /** 容错读取一套配色；缺字段/非法值回退默认色，保证编辑器永远有颜色可画。 */
  function normalizeColors(raw) {
    const out = { ...DEFAULT_COLORS };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (raw.wall != null) {
      const wall = normalizeColor(raw.wall);
      if (wall) out.wall = wall;
    }
    if (raw.floor != null) {
      const floor = normalizeColor(raw.floor);
      if (floor) out.floor = floor;
    }
    return out;
  }

  function normalizeAngle(angle) {
    const full = Math.PI * 2;
    let a = Number(angle);
    if (!Number.isFinite(a)) return 0;
    a %= full;
    if (a > Math.PI) a -= full;
    else if (a <= -Math.PI) a += full;
    return a;
  }

  // ---------- 团队出生区 ----------

  function normalizeZone(zone) {
    if (!zone || typeof zone !== 'object' || Array.isArray(zone)) return null;
    const x = Number(zone.x);
    const y = Number(zone.y);
    const w = Number(zone.w);
    const h = Number(zone.h);
    if (![x, y, w, h].every(Number.isFinite)) return null;
    if (!(w > 0) || !(h > 0)) return null;
    return { x: roundTo(x, 2) + 0, y: roundTo(y, 2) + 0, w: roundTo(w, 2) + 0, h: roundTo(h, 2) + 0 };
  }

  /** 容错读取 teamSpawns：缺字段/非法条目跳过，始终返回 { red:[], blue:[] }。 */
  function normalizeTeamSpawns(raw) {
    const out = { red: [], blue: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const team of TEAM_KEYS) {
      if (!Array.isArray(raw[team])) continue;
      for (const zone of raw[team]) {
        const normalized = normalizeZone(zone);
        if (normalized) out[team].push(normalized);
        if (out[team].length >= MAX_ZONES_PER_TEAM) break;
      }
    }
    return out;
  }

  function hasTeamSpawns(teamSpawns) {
    if (!teamSpawns || typeof teamSpawns !== 'object') return false;
    return TEAM_KEYS.some((team) => Array.isArray(teamSpawns[team]) && teamSpawns[team].length > 0);
  }

  function cloneZone(zone) {
    return { x: zone.x, y: zone.y, w: zone.w, h: zone.h };
  }

  /** 由拖拽的两个对角点构造轴对齐区域；minSize 默认 16px，预览时可以传 0。 */
  function makeZone(a, b, minSize = MIN_ZONE_SIZE) {
    const x0 = Math.min(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const min = Number(minSize) >= 0 ? Number(minSize) : MIN_ZONE_SIZE;
    if (x1 - x0 < min || y1 - y0 < min) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** 区域是否完全在地图内；允许 1e-6 的浮点误差。 */
  function zoneFitsWorld(zone, worldW, worldH, epsilon = 1e-6) {
    const w = Number(worldW);
    const h = Number(worldH);
    if (!zone || !(w > 0) || !(h > 0)) return false;
    const eps = Number(epsilon) >= 0 ? Number(epsilon) : 0;
    return zone.x >= -eps && zone.y >= -eps
      && zone.x + zone.w <= w + eps && zone.y + zone.h <= h + eps;
  }

  /**
   * 把区域平移/收缩回地图内（保持"左上角 + 宽高"的语义）：
   * 先夹尺寸，再夹位置，保证结果一定在地图内。
   */
  function clampZoneToWorld(zone, worldW, worldH) {
    const w = Number(worldW);
    const h = Number(worldH);
    if (!zone || !(w > 0) || !(h > 0)) return null;
    const z = normalizeZone(zone);
    if (!z) return null;
    const width = clamp(z.w, MIN_ZONE_SIZE, w);
    const height = clamp(z.h, MIN_ZONE_SIZE, h);
    return {
      x: clamp(z.x, 0, Math.max(0, w - width)),
      y: clamp(z.y, 0, Math.max(0, h - height)),
      w: width,
      h: height,
    };
  }

  function hitTestZone(zone, x, y, pad = 0) {
    if (!zone) return false;
    const p = Number(pad) > 0 ? Number(pad) : 0;
    return x >= zone.x - p && x <= zone.x + zone.w + p
      && y >= zone.y - p && y <= zone.y + zone.h + p;
  }

  /** 命中最上层出生区（绘制顺序红→蓝，所以命中时蓝队优先）；没有则 null。 */
  function findZoneAt(teamSpawns, x, y, pad = 0) {
    if (!teamSpawns || typeof teamSpawns !== 'object') return null;
    for (let t = TEAM_KEYS.length - 1; t >= 0; t--) {
      const team = TEAM_KEYS[t];
      const list = Array.isArray(teamSpawns[team]) ? teamSpawns[team] : [];
      for (let i = list.length - 1; i >= 0; i--) {
        if (hitTestZone(list[i], x, y, pad)) return { team, index: i, zone: list[i] };
      }
    }
    return null;
  }

  function moveZone(zone, dx, dy) {
    return { ...zone, x: zone.x + dx, y: zone.y + dy };
  }

  /** 属性面板改区域：宽高至少 MIN_ZONE_SIZE，负值取绝对值，非法值回退原值。 */
  function setZoneRect(zone, x, y, w, h) {
    const nx = Number.isFinite(Number(x)) ? Number(x) : zone.x;
    const ny = Number.isFinite(Number(y)) ? Number(y) : zone.y;
    const nw = Math.max(MIN_ZONE_SIZE, Math.abs(Number(w)) || 0);
    const nh = Math.max(MIN_ZONE_SIZE, Math.abs(Number(h)) || 0);
    const next = { x: nx, y: ny, w: nw, h: nh };
    return normalizeZone(next) || cloneZone(zone);
  }

  function radToDeg(rad) {
    return normalizeAngle(rad) * 180 / Math.PI;
  }

  function degToRad(deg) {
    const d = Number(deg);
    return Number.isFinite(d) ? d * Math.PI / 180 : 0;
  }

  function worldSize(state) {
    const cols = state && Number.isInteger(state.cols) ? state.cols : DEFAULT_COLS;
    const rows = state && Number.isInteger(state.rows) ? state.rows : DEFAULT_ROWS;
    return { width: cols * CELL, height: rows * CELL };
  }

  // ---------- 吸附 ----------

  /** 网格吸附；grid <= 0 表示自由移动（按住 Alt 时走这里）。 */
  function snapValue(v, grid) {
    const g = Number(grid);
    if (!(g > 0) || !Number.isFinite(v)) return v;
    // + 0 把 -0 归一成 0，避免导出的 JSON / 断言里出现 -0。
    return Math.round(v / g) * g + 0;
  }

  function snapPoint(x, y, grid) {
    return { x: snapValue(x, grid), y: snapValue(y, grid) };
  }

  /** 角度吸附；snapDeg <= 0 或 enabled=false 时只做归一化。 */
  function snapAngle(angle, snapDeg, enabled = true) {
    const deg = Number(snapDeg);
    if (!enabled || !(deg > 0)) return normalizeAngle(angle);
    const step = degToRad(deg);
    return normalizeAngle(Math.round(angle / step) * step);
  }

  // ---------- 墙体构造 ----------

  function cloneWall(wall) {
    return {
      cx: wall.cx,
      cy: wall.cy,
      hw: wall.hw,
      hh: wall.hh,
      angle: normalizeAngle(wall.angle),
    };
  }

  /** 实心矩形：拖拽的起止点即外接矩形的两个对角。 */
  function makeRect(a, b) {
    const x0 = Math.min(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    if (x1 - x0 < MIN_HALF_SIZE * 2 || y1 - y0 < MIN_HALF_SIZE * 2) return null;
    return {
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
      hw: (x1 - x0) / 2,
      hh: (y1 - y0) / 2,
      angle: 0,
    };
  }

  /** 单击空白时放一个格子大小的实心块，省得每次都拖。 */
  function makeBlock(cx, cy, size = CELL) {
    const half = Math.max(MIN_HALF_SIZE, Number(size) / 2 || CELL / 2);
    return { cx, cy, hw: half, hh: half, angle: 0 };
  }

  /**
   * 墙段：a → b 的线段变成一面薄墙。
   * 长度 = 两点距离，厚度 = 2*hh，角度 = 线段方向。
   */
  function makeSegment(a, b, thickness = DEFAULT_THICKNESS) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (!(len > MIN_HALF_SIZE * 2)) return null;
    const t = clamp(Number(thickness) || DEFAULT_THICKNESS, MIN_THICKNESS, MAX_THICKNESS);
    return {
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      hw: len / 2,
      hh: t / 2,
      angle: Math.atan2(dy, dx),
    };
  }

  // ---------- 坐标与命中 ----------

  function rectFrame(rect) {
    const angle = normalizeAngle(rect.angle);
    return { angle, c: Math.cos(angle), s: Math.sin(angle) };
  }

  function toLocal(rect, x, y) {
    const f = rectFrame(rect);
    const dx = x - rect.cx;
    const dy = y - rect.cy;
    return { x: dx * f.c + dy * f.s, y: -dx * f.s + dy * f.c };
  }

  function toWorld(rect, lx, ly) {
    const f = rectFrame(rect);
    return {
      x: rect.cx + lx * f.c - ly * f.s,
      y: rect.cy + lx * f.s + ly * f.c,
    };
  }

  function rectCorners(rect) {
    const hw = rect.hw;
    const hh = rect.hh;
    return [
      toWorld(rect, -hw, -hh),
      toWorld(rect, hw, -hh),
      toWorld(rect, hw, hh),
      toWorld(rect, -hw, hh),
    ];
  }

  function rectBounds(rect) {
    const corners = rectCorners(rect);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of corners) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  /**
   * 旋转矩形的外接盒是否完全落在地图内。
   * 地图边界由游戏自带，墙不能画到外面；允许 1e-6 的浮点误差。
   */
  function rectFitsWorld(rect, worldW, worldH, epsilon = 1e-6) {
    const w = Number(worldW);
    const h = Number(worldH);
    if (!(w > 0) || !(h > 0)) return false;
    const eps = Number(epsilon) >= 0 ? Number(epsilon) : 0;
    const b = rectBounds(rect);
    return b.minX >= -eps && b.minY >= -eps && b.maxX <= w + eps && b.maxY <= h + eps;
  }

  /**
   * 把一个已经"放不下"的墙平移回地图内（保持尺寸和角度）。
   * 如果墙本身就比地图还大，返回 null——这种情况只能缩小，平移救不了。
   */
  function clampRectToWorld(rect, worldW, worldH) {
    const w = Number(worldW);
    const h = Number(worldH);
    if (!(w > 0) || !(h > 0)) return null;
    const b = rectBounds(rect);
    if (b.width > w + 1e-6 || b.height > h + 1e-6) return null;
    let dx = 0;
    let dy = 0;
    if (b.minX < 0) dx = -b.minX;
    else if (b.maxX > w) dx = w - b.maxX;
    if (b.minY < 0) dy = -b.minY;
    else if (b.maxY > h) dy = h - b.maxY;
    return {
      cx: rect.cx + dx,
      cy: rect.cy + dy,
      hw: rect.hw,
      hh: rect.hh,
      angle: normalizeAngle(rect.angle),
    };
  }

  /**
   * 从点 (x,y) 沿 angle 方向射出，到矩形盒 [minX,maxX]×[minY,maxY] 边界的长度。
   * 点必须在盒内；用于"墙段拖到地图边缘就停住"，这样不用平移整面墙。
   */
  function boxRayLength(x, y, angle, minX, minY, maxX, maxY) {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let t = Infinity;
    if (dx > 1e-9) t = Math.min(t, (maxX - x) / dx);
    else if (dx < -1e-9) t = Math.min(t, (minX - x) / dx);
    if (dy > 1e-9) t = Math.min(t, (maxY - y) / dy);
    else if (dy < -1e-9) t = Math.min(t, (minY - y) / dy);
    if (!Number.isFinite(t)) return 0;
    return Math.max(0, t);
  }

  /** pad 是世界单位：细墙点不中时给一点额外容差。 */
  function hitTestRect(rect, x, y, pad = 0) {
    const local = toLocal(rect, x, y);
    const p = Number(pad) > 0 ? Number(pad) : 0;
    return Math.abs(local.x) <= rect.hw + p && Math.abs(local.y) <= rect.hh + p;
  }

  /** 返回最上层（数组末尾）命中的墙体下标，没有则 -1。 */
  function findWallIndex(walls, x, y, pad = 0) {
    if (!Array.isArray(walls)) return -1;
    for (let i = walls.length - 1; i >= 0; i--) {
      if (hitTestRect(walls[i], x, y, pad)) return i;
    }
    return -1;
  }

  function pointInRectBounds(rect, x, y, pad = 0) {
    const b = rectBounds(rect);
    const p = Number(pad) > 0 ? Number(pad) : 0;
    return x >= b.minX - p && x <= b.maxX + p && y >= b.minY - p && y <= b.maxY + p;
  }

  // ---------- 移动 / 缩放 / 旋转 ----------

  function moveWall(rect, dx, dy) {
    return { ...rect, cx: rect.cx + dx, cy: rect.cy + dy };
  }

  /**
   * 拖动墙身时吸附"位移量"，而不是吸附中心点。
   *
   * 矩形宽/高是网格的奇数倍时（例如 10px 网格、10px 高的墙），
   * 中心会落在半格上（100~110 的中心是 105）。如果吸附中心，
   * 第一次拖动就会把中心从 105 吸到 110，肉眼看到的就是"必定跳 5px"。
   * 吸附位移可以保持墙边缘和网格的相对位置，移动时不会先跳一下。
   */
  function snapMoveDelta(dx, dy, grid) {
    const g = Number(grid);
    if (!(g > 0)) return { dx, dy };
    return {
      dx: Math.round(dx / g) * g + 0,
      dy: Math.round(dy / g) * g + 0,
    };
  }

  /** 属性面板改宽高：输入的是整宽/整高。 */
  function setWallSize(rect, width, height) {
    return {
      ...rect,
      hw: Math.max(MIN_HALF_SIZE, Math.abs(Number(width)) / 2 || MIN_HALF_SIZE),
      hh: Math.max(MIN_HALF_SIZE, Math.abs(Number(height)) / 2 || MIN_HALF_SIZE),
    };
  }

  /**
   * 拖拽缩放手柄。角度保持不变，手柄对边（或对角）固定。
   * 指针拖过固定边时不做翻转，只夹到最小尺寸，避免墙体突然镜像。
   */
  function resizeRect(rect, handle, x, y) {
    const signs = HANDLE_SIGNS[handle];
    if (!signs) return cloneWall(rect);
    const local = toLocal(rect, x, y);

    let lx = local.x;
    let ly = local.y;
    let hw = rect.hw;
    let hh = rect.hh;
    let ox = 0;
    let oy = 0;

    if (signs[0] !== 0) {
      const fixedX = -signs[0] * rect.hw;
      if (signs[0] > 0) lx = Math.max(lx, fixedX + MIN_HALF_SIZE * 2);
      else lx = Math.min(lx, fixedX - MIN_HALF_SIZE * 2);
      hw = Math.max(MIN_HALF_SIZE, Math.abs(lx - fixedX) / 2);
      ox = fixedX + signs[0] * hw;
    }
    if (signs[1] !== 0) {
      const fixedY = -signs[1] * rect.hh;
      if (signs[1] > 0) ly = Math.max(ly, fixedY + MIN_HALF_SIZE * 2);
      else ly = Math.min(ly, fixedY - MIN_HALF_SIZE * 2);
      hh = Math.max(MIN_HALF_SIZE, Math.abs(ly - fixedY) / 2);
      oy = fixedY + signs[1] * hh;
    }

    const f = rectFrame(rect);
    return {
      cx: rect.cx + ox * f.c - oy * f.s,
      cy: rect.cy + ox * f.s + oy * f.c,
      hw,
      hh,
      angle: f.angle,
    };
  }

  /** 旋转手柄通常画在顶边上方，所以角度要补 90°。 */
  function angleToPoint(rect, x, y) {
    return Math.atan2(y - rect.cy, x - rect.cx) + Math.PI / 2;
  }

  function rotateToPoint(rect, x, y, snapDeg = 0, snapEnabled = true) {
    const raw = angleToPoint(rect, x, y);
    return snapAngle(raw, snapDeg, snapEnabled);
  }

  function rotateBy(rect, deltaRad) {
    return { ...rect, angle: normalizeAngle(rect.angle + deltaRad) };
  }

  /**
   * 8 个缩放手柄 + 1 个旋转手柄的世界坐标。
   * rotateGap 是世界单位，由调用方按 1/scale 换算，保证屏幕上间距恒定。
   */
  function handlePoints(rect, rotateGap = 24) {
    const points = HANDLE_IDS.map((id) => {
      const signs = HANDLE_SIGNS[id];
      const p = toWorld(rect, signs[0] * rect.hw, signs[1] * rect.hh);
      return { id, type: 'resize', x: p.x, y: p.y };
    });
    const rotate = toWorld(rect, 0, -rect.hh - Math.max(0, rotateGap));
    points.push({ id: 'rotate', type: 'rotate', x: rotate.x, y: rotate.y });
    return points;
  }

  /** 命中手柄；返回手柄 id，没有则 null。tolerance 是世界单位。 */
  function hitTestHandle(rect, x, y, tolerance = 8, rotateGap = 24) {
    const tol = Math.max(0, Number(tolerance) || 0);
    let best = null;
    let bestDist = Infinity;
    for (const h of handlePoints(rect, rotateGap)) {
      const d = Math.hypot(x - h.x, y - h.y);
      if (d <= tol && d < bestDist) {
        best = h.id;
        bestDist = d;
      }
    }
    return best;
  }

  // ---------- 视图（缩放 / 平移） ----------

  const MIN_ZOOM = 0.08;
  const MAX_ZOOM = 12;

  function createView(worldW, worldH, viewW, viewH, padding = 48) {
    const w = Math.max(1, Number(worldW) || 1);
    const h = Math.max(1, Number(worldH) || 1);
    const vw = Math.max(1, Number(viewW) || 1);
    const vh = Math.max(1, Number(viewH) || 1);
    const pad = Number(padding) >= 0 ? Number(padding) : 48;
    const fit = Math.min((vw - pad * 2) / w, (vh - pad * 2) / h);
    const scale = clamp(Number.isFinite(fit) ? fit : MIN_ZOOM, MIN_ZOOM, MAX_ZOOM);
    return {
      scale,
      ox: (vw - w * scale) / 2,
      oy: (vh - h * scale) / 2,
    };
  }

  function screenToWorld(view, sx, sy) {
    return { x: (sx - view.ox) / view.scale, y: (sy - view.oy) / view.scale };
  }

  function worldToScreen(view, x, y) {
    return { x: x * view.scale + view.ox, y: y * view.scale + view.oy };
  }

  /** 以屏幕点为中心缩放，光标下的世界点保持不动。 */
  function zoomViewAt(view, sx, sy, factor) {
    const next = clamp(view.scale * (Number(factor) || 1), MIN_ZOOM, MAX_ZOOM);
    if (next === view.scale) return { ...view };
    const w = screenToWorld(view, sx, sy);
    return { scale: next, ox: sx - w.x * next, oy: sy - w.y * next };
  }

  function panView(view, dx, dy) {
    return { scale: view.scale, ox: view.ox + dx, oy: view.oy + dy };
  }

  // ---------- 状态 / 历史 ----------

  function createState(opts = {}) {
    return {
      name: typeof opts.name === 'string' ? opts.name : '我的地图',
      cols: clamp(Number(opts.cols) || DEFAULT_COLS, MIN_COLS, MAX_COLS),
      rows: clamp(Number(opts.rows) || DEFAULT_ROWS, MIN_ROWS, MAX_ROWS),
      colors: normalizeColors(opts.colors),
      teamSpawns: normalizeTeamSpawns(opts.teamSpawns),
      walls: [],
    };
  }

  function cloneState(state) {
    const teamSpawns = normalizeTeamSpawns(state.teamSpawns);
    return {
      name: typeof state.name === 'string' ? state.name : '',
      cols: Number(state.cols),
      rows: Number(state.rows),
      colors: normalizeColors(state.colors),
      teamSpawns: {
        red: teamSpawns.red.map(cloneZone),
        blue: teamSpawns.blue.map(cloneZone),
      },
      walls: (Array.isArray(state.walls) ? state.walls : []).map(cloneWall),
    };
  }

  function statesEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /**
   * 快照式撤销栈：调用方在"一次操作完成"后 commit 当前状态。
   * 拖拽过程中的临时修改不 commit，松手后只留一条记录。
   */
  function createHistory(limit = HISTORY_LIMIT) {
    const maxSteps = Math.max(2, Math.floor(Number(limit) || HISTORY_LIMIT));
    // 快照包含"当前状态"，所以 100 步可撤销需要 101 份快照。
    const maxEntries = maxSteps + 1;
    let entries = [];
    let index = -1;

    function reset(state) {
      entries = [cloneState(state)];
      index = 0;
    }

    function commit(state) {
      const snapshot = cloneState(state);
      if (index >= 0 && statesEqual(entries[index], snapshot)) return false;
      entries = entries.slice(0, index + 1);
      entries.push(snapshot);
      if (entries.length > maxEntries) entries.splice(0, entries.length - maxEntries);
      index = entries.length - 1;
      return true;
    }

    return {
      reset,
      commit,
      undo() {
        if (index <= 0) return null;
        index -= 1;
        return cloneState(entries[index]);
      },
      redo() {
        if (index < 0 || index >= entries.length - 1) return null;
        index += 1;
        return cloneState(entries[index]);
      },
      current() {
        return index >= 0 ? cloneState(entries[index]) : null;
      },
      get canUndo() {
        return index > 0;
      },
      get canRedo() {
        return index >= 0 && index < entries.length - 1;
      },
      get size() {
        return entries.length;
      },
      get limit() {
        return maxSteps;
      },
    };
  }

  // ---------- 状态 ⇄ 地图 JSON ----------

  /**
   * 导出记录。坐标保留 2 位小数；角度保留 6 位（45° ≈ 0.785398，
   * 如果只留 2 位会变成 45.26°，肉眼可见地歪）。
   */
  function stateToRecord(state, opts = {}) {
    const walls = (Array.isArray(state.walls) ? state.walls : []).map((w) => ({
      cx: roundTo(w.cx, 2),
      cy: roundTo(w.cy, 2),
      hw: roundTo(Math.max(MIN_HALF_SIZE, w.hw), 2),
      hh: roundTo(Math.max(MIN_HALF_SIZE, w.hh), 2),
      angle: roundTo(normalizeAngle(w.angle), 6),
    }));
    const record = {
      format: MAP_FORMAT,
      version: MAP_VERSION,
      name: String(state.name || '').trim(),
      cell: CELL,
      cols: state.cols,
      rows: state.rows,
      colors: normalizeColors(state.colors),
    };
    // 没有出生区时不写这个字段：旧地图导出后仍然和以前一模一样。
    const teamSpawns = normalizeTeamSpawns(state.teamSpawns);
    if (hasTeamSpawns(teamSpawns)) {
      record.teamSpawns = {
        red: teamSpawns.red.map(cloneZone),
        blue: teamSpawns.blue.map(cloneZone),
      };
    }
    record.walls = walls;
    if (opts.updatedAt !== false) {
      record.updatedAt = typeof opts.updatedAt === 'string'
        ? opts.updatedAt
        : new Date().toISOString();
    }
    return record;
  }

  /** 只做结构搬运，合法性交给 map-core.validateMapRecord。 */
  function recordToState(record) {
    if (!record || typeof record !== 'object') return null;
    const walls = (Array.isArray(record.walls) ? record.walls : [])
      .filter((w) => w && Number.isFinite(Number(w.cx)) && Number.isFinite(Number(w.cy))
        && Number(w.hw) > 0 && Number(w.hh) > 0)
      .map((w) => ({
        cx: Number(w.cx),
        cy: Number(w.cy),
        hw: Number(w.hw),
        hh: Number(w.hh),
        angle: normalizeAngle(w.angle),
      }));
    return {
      name: typeof record.name === 'string' ? record.name : '',
      cols: Number(record.cols),
      rows: Number(record.rows),
      colors: normalizeColors(record.colors),
      teamSpawns: normalizeTeamSpawns(record.teamSpawns),
      walls,
    };
  }

  function duplicateWall(wall, dx = DEFAULT_GRID, dy = DEFAULT_GRID) {
    return { ...cloneWall(wall), cx: wall.cx + dx, cy: wall.cy + dy };
  }

  function mapStats(state) {
    const size = worldSize(state);
    return {
      walls: Array.isArray(state.walls) ? state.walls.length : 0,
      width: size.width,
      height: size.height,
    };
  }

  return {
    CELL,
    MIN_COLS,
    MAX_COLS,
    MIN_ROWS,
    MAX_ROWS,
    DEFAULT_COLS,
    DEFAULT_ROWS,
    SIZE_PRESETS,
    GRID_OPTIONS,
    DEFAULT_GRID,
    ANGLE_OPTIONS,
    DEFAULT_ANGLE_SNAP,
    DEFAULT_THICKNESS,
    MIN_THICKNESS,
    MAX_THICKNESS,
    MIN_HALF_SIZE,
    HISTORY_LIMIT,
    MAP_FORMAT,
    MAP_VERSION,
    DEFAULT_WALL_COLOR,
    DEFAULT_FLOOR_COLOR,
    DEFAULT_COLORS,
    COLOR_PRESETS,
    TEAM_KEYS,
    TEAM_NAMES,
    TEAM_COLORS,
    MIN_ZONE_SIZE,
    MAX_ZONES_PER_TEAM,
    HANDLE_IDS,
    MIN_ZOOM,
    MAX_ZOOM,
    clamp,
    roundTo,
    normalizeAngle,
    normalizeColor,
    normalizeColors,
    normalizeZone,
    normalizeTeamSpawns,
    hasTeamSpawns,
    cloneZone,
    makeZone,
    zoneFitsWorld,
    clampZoneToWorld,
    hitTestZone,
    findZoneAt,
    moveZone,
    setZoneRect,
    radToDeg,
    degToRad,
    worldSize,
    snapValue,
    snapPoint,
    snapAngle,
    cloneWall,
    makeRect,
    makeBlock,
    makeSegment,
    rectFrame,
    toLocal,
    toWorld,
    rectCorners,
    rectBounds,
    rectFitsWorld,
    clampRectToWorld,
    boxRayLength,
    hitTestRect,
    findWallIndex,
    pointInRectBounds,
    moveWall,
    snapMoveDelta,
    setWallSize,
    resizeRect,
    angleToPoint,
    rotateToPoint,
    rotateBy,
    handlePoints,
    hitTestHandle,
    createView,
    screenToWorld,
    worldToScreen,
    zoomViewAt,
    panView,
    createState,
    cloneState,
    statesEqual,
    createHistory,
    stateToRecord,
    recordToState,
    duplicateWall,
    mapStats,
  };
});
