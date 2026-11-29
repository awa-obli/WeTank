'use strict';

/**
 * 地图核心几何：任意旋转矩形墙体的净空检测、可达区域、自由点采样，
 * 以及自定义地图 JSON 的校验与转换。
 *
 * 为什么单独抽一个 UMD 模块：
 *   - 服务端要用它给出生点/道具/钻石/据点找"不压墙"的位置；
 *   - 阶段 B 的编辑器页面也要用它显示"可用出生点"和可达区域；
 *   - 单元测试同时 require 它，保证两边算的是同一套几何。
 *
 * 注意：这里的圆-矩形检测与 physics.js 的 circleRectOverlap 是同一套数学，
 * 但 physics.js 是 CommonJS、只在服务端用，所以这里独立实现一份，
 * 并由 tests/map-core.test.js 与 physics 做随机对拍，防止两边漂移。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TankMapCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DEFAULT_CELL = 80;
  const DEFAULT_TANK_RADIUS = 15;
  const DEFAULT_WALL_THICK = 10;
  const MIN_COLS = 5;
  const MAX_COLS = 30;
  const MIN_ROWS = 4;
  const MAX_ROWS = 20;
  const MAX_WALLS = 1000;
  const MAP_FORMAT = 'tank-map';
  const MAP_VERSION = 1;

  // 自定义地图的默认配色：和改版前的固定配色完全一致，旧地图/旧客户端看起来不变。
  const DEFAULT_WALL_COLOR = '#06110F';
  const DEFAULT_FLOOR_COLOR = '#1B4B43';
  const DEFAULT_MAP_COLORS = Object.freeze({
    wall: DEFAULT_WALL_COLOR,
    floor: DEFAULT_FLOOR_COLOR,
  });
  const COLOR_KEYS = ['wall', 'floor'];
  // 只接受 #RGB / #RRGGBB（# 可省略）。不接受透明色/命名颜色，避免 JSON 里出现
  // canvas 能吃、但服务端校验和旧客户端都读不懂的颜色。
  const COLOR_PATTERN = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  // 墙色和地板色的 RGB 距离小于这个值时，游戏里很难分辨。只警告，不拦截。
  const COLOR_CLOSE_DISTANCE = 30;

  // ---------- 团队出生区 ----------
  // 可选字段 teamSpawns：每队一组轴对齐矩形（世界坐标，左上角 x/y + 宽高 w/h）。
  // 缺省或空数组表示旧行为（整张图随机出生）；只有团队模式会用它，非团队模式完全忽略。
  const TEAM_KEYS = ['red', 'blue'];
  const TEAM_NAMES = Object.freeze({ red: '红队', blue: '蓝队' });
  const TEAM_COLORS = Object.freeze({ red: '#E63946', blue: '#3A86FF' });
  const MAX_TEAM_SPAWN_ZONES = 12;
  // 小于这个边长的区域几乎不可能放下坦克，直接在 JSON 校验阶段拦掉。
  const MIN_TEAM_SPAWN_SIZE = 8;

  // 墙体帧缓存：角度三角函数和包围圆半径只算一次。
  // 一张图的墙在一回合内是静态的，但可达网格会对同一个矩形调用上万次。
  const frameCache = new WeakMap();

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function isFiniteRect(rect) {
    return !!rect
      && Number.isFinite(rect.cx)
      && Number.isFinite(rect.cy)
      && Number.isFinite(rect.hw)
      && Number.isFinite(rect.hh)
      && rect.hw > 0
      && rect.hh > 0;
  }

  function rectFrame(rect) {
    const angle = Number.isFinite(rect.angle) ? rect.angle : 0;
    let frame = frameCache.get(rect);
    if (!frame || frame.angle !== angle) {
      frame = {
        angle,
        c: Math.cos(angle),
        s: Math.sin(angle),
        bound: Math.hypot(rect.hw, rect.hh),
      };
      frameCache.set(rect, frame);
    }
    return frame;
  }

  /**
   * 圆与旋转矩形的重叠检测（与 physics.circleRectOverlap 等价）：
   * 把圆心变换到矩形局部坐标，取局部矩形上的最近点，比较距离。
   */
  function circleRectOverlap(cx, cy, radius, rect) {
    if (!isFiniteRect(rect) || !(radius > 0)) return false;
    const f = rectFrame(rect);
    const dx = cx - rect.cx;
    const dy = cy - rect.cy;
    // 粗筛：圆心到墙心的距离超过包围圆半径，一定不接触。
    const reach = f.bound + radius;
    if (dx * dx + dy * dy >= reach * reach) return false;

    const lx = dx * f.c + dy * f.s;
    const ly = -dx * f.s + dy * f.c;
    const qx = clamp(lx, -rect.hw, rect.hw);
    const qy = clamp(ly, -rect.hh, rect.hh);
    const ex = lx - qx;
    const ey = ly - qy;
    return ex * ex + ey * ey < radius * radius;
  }

  /** 圆是否与任意一面墙重叠；rects 为空表示全图净空。 */
  function isCircleClear(rects, x, y, radius) {
    if (!Array.isArray(rects) || rects.length === 0) return true;
    for (let i = 0; i < rects.length; i++) {
      if (circleRectOverlap(x, y, radius, rects[i])) return false;
    }
    return true;
  }

  /**
   * 旋转矩形的四个角（世界坐标，顺序：左上、右上、右下、左下，均指局部坐标）。
   */
  function rectCorners(rect) {
    if (!isFiniteRect(rect)) return [];
    const f = rectFrame(rect);
    const hw = rect.hw;
    const hh = rect.hh;
    const locals = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    return locals.map(([lx, ly]) => ({
      x: rect.cx + lx * f.c - ly * f.s,
      y: rect.cy + lx * f.s + ly * f.c,
    }));
  }

  /**
   * 与 maps.js buildRects 完全一致的外围边界矩形（游戏世界自带，不写进地图 JSON）。
   * 边界墙整体位于地图内侧，中心离边缘半个墙厚，这样画面上的 10px 边框和碰撞面重合。
   */
  function borderRects(worldW, worldH, wallThick = DEFAULT_WALL_THICK) {
    const half = wallThick / 2;
    return [
      { cx: worldW / 2, cy: half, hw: worldW / 2 + wallThick, hh: half, border: true },
      { cx: worldW / 2, cy: worldH - half, hw: worldW / 2 + wallThick, hh: half, border: true },
      { cx: half, cy: worldH / 2, hw: half, hh: worldH / 2 + wallThick, border: true },
      { cx: worldW - half, cy: worldH / 2, hw: half, hh: worldH / 2 + wallThick, border: true },
    ];
  }

  function addBorderRects(rects, worldW, worldH, wallThick = DEFAULT_WALL_THICK) {
    return rects.concat(borderRects(worldW, worldH, wallThick));
  }

  /**
   * 用规则网格采样"坦克中心可以站立"的点，并做四邻域连通分量分析。
   *
   * 返回的 spots 只包含面积最大的那个连通分量，这样出生点/道具/据点
   * 不会落进被墙围死的空腔里。封闭空腔本身是合法的（允许封闭区域），
   * 只是不会被用来放东西。
   *
   * @param {object} opts { rects, worldW, worldH, step=10, radius=15 }
   * @returns {{
   *   step:number, gw:number, gh:number, worldW:number, worldH:number, radius:number,
   *   clear:Uint8Array, reachable:Uint8Array, spots:Array<{x:number,y:number}>,
   *   totalClear:number, largestCount:number, componentCount:number
   * }}
   */
  function buildFreeSpace(opts = {}) {
    const rects = Array.isArray(opts.rects) ? opts.rects : [];
    const worldW = Number(opts.worldW);
    const worldH = Number(opts.worldH);
    const step = Number(opts.step) > 0 ? Number(opts.step) : 10;
    const radius = Number(opts.radius) >= 0 ? Number(opts.radius) : 0;

    const empty = {
      step,
      gw: 0,
      gh: 0,
      worldW: Number.isFinite(worldW) ? worldW : 0,
      worldH: Number.isFinite(worldH) ? worldH : 0,
      radius,
      clear: new Uint8Array(0),
      reachable: new Uint8Array(0),
      spots: [],
      totalClear: 0,
      largestCount: 0,
      componentCount: 0,
    };
    if (!(worldW > 0) || !(worldH > 0)) return empty;

    const gw = Math.floor(worldW / step) + 1;
    const gh = Math.floor(worldH / step) + 1;
    const total = gw * gh;
    const clear = new Uint8Array(total);

    let totalClear = 0;
    for (let gy = 0; gy < gh; gy++) {
      const y = gy * step;
      if (y < radius || y > worldH - radius) continue;
      for (let gx = 0; gx < gw; gx++) {
        const x = gx * step;
        if (x < radius || x > worldW - radius) continue;
        if (isCircleClear(rects, x, y, radius)) {
          clear[gy * gw + gx] = 1;
          totalClear += 1;
        }
      }
    }

    // 四邻域 BFS：同一连通分量打同一个 id，最后只保留最大的那一块。
    const comp = new Int32Array(total).fill(-1);
    const queue = new Int32Array(total);
    let componentCount = 0;
    let largestId = -1;
    let largestCount = 0;

    for (let start = 0; start < total; start++) {
      if (!clear[start] || comp[start] !== -1) continue;
      const id = componentCount++;
      let head = 0;
      let tail = 0;
      queue[tail++] = start;
      comp[start] = id;
      let count = 0;
      while (head < tail) {
        const idx = queue[head++];
        count += 1;
        const gx = idx % gw;
        const gy = (idx - gx) / gw;
        // 上
        if (gy > 0) {
          const n = idx - gw;
          if (clear[n] && comp[n] === -1) { comp[n] = id; queue[tail++] = n; }
        }
        // 下
        if (gy + 1 < gh) {
          const n = idx + gw;
          if (clear[n] && comp[n] === -1) { comp[n] = id; queue[tail++] = n; }
        }
        // 左
        if (gx > 0) {
          const n = idx - 1;
          if (clear[n] && comp[n] === -1) { comp[n] = id; queue[tail++] = n; }
        }
        // 右
        if (gx + 1 < gw) {
          const n = idx + 1;
          if (clear[n] && comp[n] === -1) { comp[n] = id; queue[tail++] = n; }
        }
      }
      if (count > largestCount) {
        largestCount = count;
        largestId = id;
      }
    }

    const reachable = new Uint8Array(total);
    const spots = [];
    if (largestId >= 0) {
      for (let idx = 0; idx < total; idx++) {
        if (comp[idx] !== largestId) continue;
        reachable[idx] = 1;
        const gx = idx % gw;
        const gy = (idx - gx) / gw;
        spots.push({ x: gx * step, y: gy * step });
      }
    }

    return {
      step,
      gw,
      gh,
      worldW,
      worldH,
      radius,
      clear,
      reachable,
      spots,
      totalClear,
      largestCount,
      componentCount,
    };
  }

  /**
   * 服务端与编辑器共用的"可玩区域"：
   * 先按 10px 网格采样；可用点不足 minSpots（默认 10 人）时再退到 5px 网格，
   * 取点数更多的那个。
   *
   * 编辑器页面显示"可用出生点数量"时必须调用这个函数，而不是自己写一遍采样逻辑，
   * 否则页面上的数字和服务端"能否开局"的判定会漂移。
   */
  function buildPlayableFreeSpace(opts = {}) {
    const rects = Array.isArray(opts.rects) ? opts.rects : [];
    const worldW = Number(opts.worldW);
    const worldH = Number(opts.worldH);
    const radius = Number(opts.radius) >= 0 ? Number(opts.radius) : DEFAULT_TANK_RADIUS;
    const minSpots = Number(opts.minSpots) >= 0 ? Number(opts.minSpots) : 10;

    let freeSpace = buildFreeSpace({ rects, worldW, worldH, step: 10, radius });
    if (freeSpace.spots.length < minSpots) {
      const fine = buildFreeSpace({ rects, worldW, worldH, step: 5, radius });
      if (fine.spots.length > freeSpace.spots.length) freeSpace = fine;
    }
    return freeSpace;
  }

  /**
   * 某个点是否落在 freeSpace 的最大连通分量里。
   * 只对与采样网格对齐的点（格心、自由采样点）有意义；默认地图没有 freeSpace 时视为可达。
   */
  function isPointReachable(freeSpace, x, y) {
    if (!freeSpace || !freeSpace.reachable || !(freeSpace.step > 0)) return true;
    const gx = Math.round(x / freeSpace.step);
    const gy = Math.round(y / freeSpace.step);
    if (Math.abs(gx * freeSpace.step - x) > 1e-6 || Math.abs(gy * freeSpace.step - y) > 1e-6) {
      return false;
    }
    const idx = gy * freeSpace.gw + gx;
    return idx >= 0 && idx < freeSpace.reachable.length && freeSpace.reachable[idx] === 1;
  }

  function distanceSq(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  }

  /**
   * 从可达点里随机挑 count 个点：
   *   - spacing > 0 时，点与点之间至少间隔 spacing；
   *   - avoid 里的点在 avoidDist 内不要；
   *   - avoidZones 是圆形禁区（据点/钻石），圆心在圈内不要。
   *
   * 找不到足够位置时先放宽 spacing，再退化成"只保证不重复"。
   * 返回的每个点都来自最大连通分量，已经保证不压墙。
   */
  function pickFreeSpots(opts = {}) {
    const freeSpace = opts.freeSpace;
    const count = Math.max(0, Math.floor(Number(opts.count) || 0));
    if (!freeSpace || !Array.isArray(freeSpace.spots) || freeSpace.spots.length === 0 || count === 0) {
      return [];
    }
    const spots = freeSpace.spots;
    const rand = typeof opts.rand === 'function' ? opts.rand : Math.random;
    const avoid = Array.isArray(opts.avoid) ? opts.avoid : [];
    const avoidDist = Number(opts.avoidDist) > 0 ? Number(opts.avoidDist) : 0;
    const avoidZones = Array.isArray(opts.avoidZones) ? opts.avoidZones : [];
    const spacing0 = Number(opts.spacing) > 0 ? Number(opts.spacing) : 0;

    function acceptable(spot, picked, spacing) {
      for (let i = 0; i < avoidZones.length; i++) {
        const z = avoidZones[i];
        if (!z) continue;
        const r = Number(z.r) > 0 ? Number(z.r) : 0;
        if (distanceSq(spot, z) < r * r) return false;
      }
      if (avoidDist > 0) {
        for (let i = 0; i < avoid.length; i++) {
          const a = avoid[i];
          if (!a) continue;
          if (distanceSq(spot, a) < avoidDist * avoidDist) return false;
        }
      }
      for (let i = 0; i < picked.length; i++) {
        const p = picked[i];
        if (p === spot) return false;
        if (spacing > 0 && distanceSq(spot, p) < spacing * spacing) return false;
      }
      return true;
    }

    function sample(spacing, tries) {
      const picked = [];
      let attempts = 0;
      while (picked.length < count && attempts < tries) {
        attempts += 1;
        const spot = spots[Math.floor(rand() * spots.length)];
        if (!spot) continue;
        if (acceptable(spot, picked, spacing)) picked.push(spot);
      }
      return picked;
    }

    const baseTries = Math.max(400, count * 600);
    let picked = sample(spacing0, baseTries);
    if (picked.length < count && spacing0 > 0) {
      // 空间紧张时放宽间距，保证人数凑得齐（游戏规则只要求不在同一格）。
      picked = sample(spacing0 / 2, baseTries);
    }
    if (picked.length < count) {
      picked = sample(0, baseTries);
    }
    return picked.slice(0, count);
  }

  // ---------- 团队出生区 ----------

  function round2(v) {
    return Math.round(v * 100) / 100 + 0;
  }

  function normalizeTeamSpawnZone(zone) {
    if (!zone || typeof zone !== 'object' || Array.isArray(zone)) return null;
    const x = Number(zone.x);
    const y = Number(zone.y);
    const w = Number(zone.w);
    const h = Number(zone.h);
    if (![x, y, w, h].every(Number.isFinite)) return null;
    if (!(w > 0) || !(h > 0)) return null;
    return { x: round2(x), y: round2(y), w: round2(w), h: round2(h) };
  }

  /**
   * 容错读取 teamSpawns：缺字段/非法条目都跳过，返回每队都存在的数组。
   * 严格校验（越界、太小、未知队伍）在 validateMapRecord 里做，这里只服务于渲染和草稿恢复。
   */
  function normalizeTeamSpawns(raw) {
    const out = { red: [], blue: [] };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const team of TEAM_KEYS) {
      if (!Array.isArray(raw[team])) continue;
      for (const zone of raw[team]) {
        const normalized = normalizeTeamSpawnZone(zone);
        if (normalized) out[team].push(normalized);
        if (out[team].length >= MAX_TEAM_SPAWN_ZONES) break;
      }
    }
    return out;
  }

  function hasTeamSpawns(teamSpawns) {
    if (!teamSpawns || typeof teamSpawns !== 'object') return false;
    return TEAM_KEYS.some((team) => Array.isArray(teamSpawns[team]) && teamSpawns[team].length > 0);
  }

  /** 点 (x,y) 是否落在某个出生区矩形内（含边界）。 */
  function pointInZone(zone, x, y) {
    if (!zone) return false;
    return x >= zone.x && x <= zone.x + zone.w && y >= zone.y && y <= zone.y + zone.h;
  }

  function pointInZones(zones, x, y) {
    if (!Array.isArray(zones)) return false;
    for (let i = 0; i < zones.length; i++) {
      if (pointInZone(zones[i], x, y)) return true;
    }
    return false;
  }

  /** 只保留落在任意出生区内的点；zones 为空时原样返回（调用方自行决定是否复制）。 */
  function filterSpotsByZones(spots, zones) {
    if (!Array.isArray(spots)) return [];
    if (!Array.isArray(zones) || zones.length === 0) return spots;
    return spots.filter((spot) => pointInZones(zones, spot.x, spot.y));
  }

  /** 两个轴对齐矩形是否有面积重叠（只用于红蓝出生区互相压到的提示）。 */
  function zonesOverlap(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  }

  /**
   * 每队出生区的可用出生点统计，服务端开局校验和编辑器"检查"面板共用同一份算法：
   *   - cells：格心候选（净空 + 可达，和服务端 pickSpawnCells 的过滤条件一致）
   *   - free ：10/5px 可达采样点里落进区域、且不是格心的那些（格心不够时的兜底池）
   *   - usable：cells + free，即这张图在该区域里最多能排出多少个不同位置
   *   - zonesWithSpace：至少有一个可用点的区域块数（编辑器用来提示哪块画废了）
   */
  function teamSpawnStats(opts = {}) {
    const rects = Array.isArray(opts.rects) ? opts.rects : [];
    const freeSpace = opts.freeSpace || null;
    const cols = Number(opts.cols);
    const rows = Number(opts.rows);
    const cell = Number(opts.cell) > 0 ? Number(opts.cell) : DEFAULT_CELL;
    const radius = Number(opts.tankRadius) >= 0 ? Number(opts.tankRadius) : DEFAULT_TANK_RADIUS;
    const teamSpawns = normalizeTeamSpawns(opts.teamSpawns);
    const out = {};

    for (const team of TEAM_KEYS) {
      const zones = teamSpawns[team];
      const stats = {
        zones: zones.length,
        zonesWithSpace: 0,
        cells: 0,
        free: 0,
        usable: 0,
      };
      out[team] = stats;
      if (zones.length === 0) continue;
      if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols <= 0 || rows <= 0) continue;

      const zoneHasSpace = zones.map(() => false);
      function markZone(x, y) {
        for (let i = 0; i < zones.length; i++) {
          if (pointInZone(zones[i], x, y)) zoneHasSpace[i] = true;
        }
      }

      const seen = new Set();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * cell + cell / 2;
          const y = r * cell + cell / 2;
          if (!pointInZones(zones, x, y)) continue;
          if (!isCircleClear(rects, x, y, radius + 1)) continue;
          if (freeSpace && !isPointReachable(freeSpace, x, y)) continue;
          const key = `${x},${y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          markZone(x, y);
          stats.cells += 1;
        }
      }
      if (freeSpace && Array.isArray(freeSpace.spots)) {
        for (const spot of freeSpace.spots) {
          if (!pointInZones(zones, spot.x, spot.y)) continue;
          const key = `${spot.x},${spot.y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          markZone(spot.x, spot.y);
          stats.free += 1;
        }
      }
      stats.usable = stats.cells + stats.free;
      stats.zonesWithSpace = zoneHasSpace.filter(Boolean).length;
    }
    return out;
  }

  function normalizeAngle(angle) {
    const full = Math.PI * 2;
    let a = angle % full;
    if (a > Math.PI) a -= full;
    else if (a <= -Math.PI) a += full;
    return a;
  }

  // ---------- 配色 ----------

  /** 归一化单色：#abc / abc / #AABBCC → #AABBCC；非法返回 null。 */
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

  /** 容错读取配色：缺字段/非法值都回退到默认色，只用于渲染兜底。 */
  function normalizeMapColors(raw) {
    const out = { ...DEFAULT_MAP_COLORS };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const key of COLOR_KEYS) {
      if (raw[key] == null) continue;
      const color = normalizeColor(raw[key]);
      if (color) out[key] = color;
    }
    return out;
  }

  function hexChannels(hex) {
    const color = normalizeColor(hex);
    if (!color) return null;
    return [
      parseInt(color.slice(1, 3), 16),
      parseInt(color.slice(3, 5), 16),
      parseInt(color.slice(5, 7), 16),
    ];
  }

  /** 两个颜色的 RGB 欧氏距离；任一非法返回 Infinity（视为足够不同）。 */
  function colorDistance(a, b) {
    const ca = hexChannels(a);
    const cb = hexChannels(b);
    if (!ca || !cb) return Infinity;
    return Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]);
  }

  /** WCAG 相对亮度（0–1），编辑器用它决定网格/描边该用深色还是浅色。 */
  function colorLuminance(value) {
    const channels = hexChannels(value);
    if (!channels) return 0;
    const linear = channels.map((channel) => {
      const v = channel / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }

  /**
   * 校验一份自定义地图 JSON。
   * 返回 { ok, errors, warnings, map }，map 只在 ok 时有值。
   *
   * 这里只拦"数据不合法"（尺寸、非有限数、零面积墙等），
   * 不拦封闭区域、重叠、连通性——这些是允许的地图设计。
   */
  function validateMapRecord(raw) {
    const errors = [];
    const warnings = [];

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, errors: ['地图数据必须是一个 JSON 对象'], warnings, map: null };
    }
    if (raw.format != null && raw.format !== MAP_FORMAT) {
      errors.push(`不支持的地图格式：${String(raw.format)}`);
    }
    if (raw.version != null && raw.version !== MAP_VERSION) {
      errors.push(`不支持的地图版本：${String(raw.version)}`);
    }

    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!name) errors.push('地图名称不能为空');
    else if (name.length > 40) errors.push('地图名称不能超过 40 个字符');

    const cols = Number(raw.cols);
    const rows = Number(raw.rows);
    if (!Number.isInteger(cols) || cols < MIN_COLS || cols > MAX_COLS) {
      errors.push(`列数必须是 ${MIN_COLS}–${MAX_COLS} 之间的整数`);
    }
    if (!Number.isInteger(rows) || rows < MIN_ROWS || rows > MAX_ROWS) {
      errors.push(`行数必须是 ${MIN_ROWS}–${MAX_ROWS} 之间的整数`);
    }

    const cell = raw.cell == null ? DEFAULT_CELL : Number(raw.cell);
    if (cell !== DEFAULT_CELL) {
      errors.push(`只支持 ${DEFAULT_CELL}px 的格子（当前 ${String(raw.cell)}）`);
    }

    // 配色是可选的：缺省用默认色，旧地图不需要改文件。给了就必须是合法十六进制，
    // 否则宁可报错也不静默换成默认色——那样用户会以为自己的配色生效了。
    const colors = { ...DEFAULT_MAP_COLORS };
    let colorsValid = true;
    if (raw.colors != null) {
      if (typeof raw.colors !== 'object' || Array.isArray(raw.colors)) {
        errors.push('colors 必须是包含 wall / floor 的对象');
        colorsValid = false;
      } else {
        for (const key of COLOR_KEYS) {
          if (raw.colors[key] == null) continue;
          const color = normalizeColor(raw.colors[key]);
          if (!color) {
            errors.push(`${key === 'wall' ? '墙体' : '地板'}颜色必须是 #RGB 或 #RRGGBB 格式`);
            colorsValid = false;
          } else {
            colors[key] = color;
          }
        }
      }
    }
    if (colorsValid && colorDistance(colors.wall, colors.floor) < COLOR_CLOSE_DISTANCE) {
      warnings.push('墙体和地板颜色太接近，游戏里可能看不清墙体');
    }
    if (colorsValid && colorLuminance(colors.floor) < 0.015) {
      warnings.push('地板颜色接近纯黑，暗黑模式下视野边界可能不明显');
    }

    // 团队出生区同样是可选项：两个字段都不写（或都为空）的旧地图完全不受影响，
    // 此时服务端会按和自动生成地图相同的算法补左右出生带。一旦要画，红蓝必须同时画。
    // 这里拦"数据不合法"（越界、太小、未知队伍、只画一队），容量和重叠交给运行时统计/警告。
    const teamSpawns = { red: [], blue: [] };
    if (raw.teamSpawns != null) {
      if (typeof raw.teamSpawns !== 'object' || Array.isArray(raw.teamSpawns)) {
        errors.push('teamSpawns 必须是包含 red / blue 的对象');
      } else {
        for (const key of Object.keys(raw.teamSpawns)) {
          if (!TEAM_KEYS.includes(key)) {
            errors.push(`teamSpawns 不支持队伍「${key}」（只支持 red / blue）`);
          }
        }
        const worldW = Number.isInteger(cols) ? cols * cell : null;
        const worldH = Number.isInteger(rows) ? rows * cell : null;
        for (const team of TEAM_KEYS) {
          const list = raw.teamSpawns[team];
          if (list == null) continue;
          if (!Array.isArray(list)) {
            errors.push(`${TEAM_NAMES[team]}出生区必须是数组`);
            continue;
          }
          if (list.length > MAX_TEAM_SPAWN_ZONES) {
            errors.push(`${TEAM_NAMES[team]}出生区最多 ${MAX_TEAM_SPAWN_ZONES} 块`);
            continue;
          }
          list.forEach((zone, i) => {
            const label = `${TEAM_NAMES[team]}第 ${i + 1} 块出生区`;
            if (!zone || typeof zone !== 'object' || Array.isArray(zone)) {
              errors.push(`${label}格式错误`);
              return;
            }
            const x = Number(zone.x);
            const y = Number(zone.y);
            const w = Number(zone.w);
            const h = Number(zone.h);
            if (![x, y, w, h].every(Number.isFinite)) {
              errors.push(`${label}包含非有限数值`);
              return;
            }
            if (!(w > 0) || !(h > 0)) {
              errors.push(`${label}的宽高必须大于 0`);
              return;
            }
            if (w < MIN_TEAM_SPAWN_SIZE || h < MIN_TEAM_SPAWN_SIZE) {
              errors.push(`${label}太小（宽高至少 ${MIN_TEAM_SPAWN_SIZE}px）`);
              return;
            }
            if (worldW != null && worldH != null
              && (x < -1e-6 || y < -1e-6 || x + w > worldW + 1e-6 || y + h > worldH + 1e-6)) {
              errors.push(`${label}超出地图边界`);
              return;
            }
            teamSpawns[team].push({ x: round2(x), y: round2(y), w: round2(w), h: round2(h) });
          });
        }
        const hasRed = teamSpawns.red.length > 0;
        const hasBlue = teamSpawns.blue.length > 0;
        if (hasRed !== hasBlue) {
          errors.push(`红蓝两队的出生区必须同时设置（当前只设置了${hasRed ? '红队' : '蓝队'}）`);
        }
        if (hasRed && hasBlue) {
          const overlap = teamSpawns.red.some((red) => (
            teamSpawns.blue.some((blue) => zonesOverlap(red, blue))
          ));
          if (overlap) warnings.push('红队和蓝队的出生区有重叠，两队可能在同一位置出生');
        }
      }
    }

    const walls = [];
    if (!Array.isArray(raw.walls)) {
      errors.push('walls 必须是墙体数组');
    } else if (raw.walls.length > MAX_WALLS) {
      errors.push(`墙体数量过多（最多 ${MAX_WALLS} 面）`);
    } else {
      raw.walls.forEach((w, i) => {
        const label = `第 ${i + 1} 面墙`;
        if (!w || typeof w !== 'object' || Array.isArray(w)) {
          errors.push(`${label}格式错误`);
          return;
        }
        const cx = Number(w.cx);
        const cy = Number(w.cy);
        const hw = Number(w.hw);
        const hh = Number(w.hh);
        const angle = w.angle == null ? 0 : Number(w.angle);
        if (![cx, cy, hw, hh, angle].every(Number.isFinite)) {
          errors.push(`${label}包含非有限数值`);
          return;
        }
        if (!(hw > 0) || !(hh > 0)) {
          errors.push(`${label}的宽高必须大于 0`);
          return;
        }
        if (hw < 0.5 || hh < 0.5) {
          warnings.push(`${label}非常薄（${(hw * 2).toFixed(2)}×${(hh * 2).toFixed(2)}px）`);
        }
        walls.push({ cx, cy, hw, hh, angle: normalizeAngle(angle) });
      });
    }

    if (Array.isArray(raw.walls) && raw.walls.length === 0) {
      warnings.push('地图没有墙体，将是一张纯空旷地图');
    }

    // 完全在地图外的墙：不影响物理，但通常是编辑器里误拖出去忘了删。
    if (Number.isInteger(cols) && Number.isInteger(rows) && walls.length > 0) {
      const worldW = cols * cell;
      const worldH = rows * cell;
      let outside = 0;
      for (const w of walls) {
        const bound = Math.hypot(w.hw, w.hh);
        if (w.cx + bound < 0 || w.cx - bound > worldW
          || w.cy + bound < 0 || w.cy - bound > worldH) {
          outside += 1;
        }
      }
      if (outside > 0) warnings.push(`有 ${outside} 面墙完全在地图外`);
    }

    const ok = errors.length === 0;
    return {
      ok,
      errors,
      warnings,
      map: ok
        ? {
          format: MAP_FORMAT,
          version: MAP_VERSION,
          name,
          cell: DEFAULT_CELL,
          cols,
          rows,
          colors,
          teamSpawns,
          walls,
        }
        : null,
    };
  }

  /**
   * 校验后的地图记录 → 游戏直接可用的 maze 数据（矩形墙 + 外边界）。
   * 外边界由游戏统一加，不写进 JSON，避免编辑器导出两份边界。
   */
  function recordToMaze(map, wallThick = DEFAULT_WALL_THICK) {
    if (!map || !Number.isInteger(map.cols) || !Number.isInteger(map.rows)) {
      throw new Error('地图记录不完整');
    }
    const cell = map.cell || DEFAULT_CELL;
    const worldW = map.cols * cell;
    const worldH = map.rows * cell;
    const walls = (Array.isArray(map.walls) ? map.walls : []).map((w) => ({
      cx: w.cx,
      cy: w.cy,
      hw: w.hw,
      hh: w.hh,
      angle: Number.isFinite(w.angle) ? w.angle : 0,
    }));
    const rects = addBorderRects(walls, worldW, worldH, wallThick);
    return {
      name: map.name || '',
      cols: map.cols,
      rows: map.rows,
      cell,
      wallThick,
      worldW,
      worldH,
      colors: normalizeMapColors(map.colors),
      teamSpawns: normalizeTeamSpawns(map.teamSpawns),
      rects,
      wallsV: null,
      wallsH: null,
    };
  }

  function mapSummary(map) {
    if (!map) return null;
    return {
      name: map.name || '',
      cols: map.cols,
      rows: map.rows,
      wallCount: Array.isArray(map.walls) ? map.walls.length : 0,
    };
  }

  return {
    DEFAULT_CELL,
    DEFAULT_TANK_RADIUS,
    DEFAULT_WALL_THICK,
    MIN_COLS,
    MAX_COLS,
    MIN_ROWS,
    MAX_ROWS,
    MAX_WALLS,
    MAP_FORMAT,
    MAP_VERSION,
    DEFAULT_WALL_COLOR,
    DEFAULT_FLOOR_COLOR,
    DEFAULT_MAP_COLORS,
    TEAM_KEYS,
    TEAM_NAMES,
    TEAM_COLORS,
    MAX_TEAM_SPAWN_ZONES,
    MIN_TEAM_SPAWN_SIZE,
    normalizeColor,
    normalizeMapColors,
    normalizeTeamSpawns,
    hasTeamSpawns,
    pointInZone,
    pointInZones,
    filterSpotsByZones,
    zonesOverlap,
    teamSpawnStats,
    colorDistance,
    colorLuminance,
    normalizeAngle,
    circleRectOverlap,
    isCircleClear,
    rectCorners,
    borderRects,
    addBorderRects,
    buildFreeSpace,
    buildPlayableFreeSpace,
    isPointReachable,
    pickFreeSpots,
    validateMapRecord,
    recordToMaze,
    mapSummary,
  };
});
