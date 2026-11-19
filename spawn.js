'use strict';

/**
 * 出生点随机化：默认地图把整张地图的所有格子中心当作候选点，洗牌后取前 count 个；
 * 自定义地图（任意旋转矩形墙）下，格心可能被墙盖住，所以先过滤不净空的格心，
 * 格心不够时再从"最大可达区域"的网格点里兜底采样。
 *
 * 为什么默认地图仍然只用格心：
 *   - 迷宫墙体全部画在格子边界上（半厚 WALL_THICK/2），格子中心到任意墙面的距离
 *     至少是 CELL/2 - WALL_THICK/2，远大于坦克半径，所以随机到任何格子都不会卡墙；
 *   - 不需要再做"和墙重叠就重新随机"的拒绝采样，逻辑简单、结果可预期。
 *
 * 自定义地图不再有这个前提：墙可以放在任意位置、任意角度，格心完全可能被实心块覆盖。
 * 因此 map-core.js 里的净空检测和可达区域采样成了兜底路径；默认地图的格心全部净空，
 * 会走和以前完全相同的洗牌逻辑，随机序列不变。
 */
const mapCore = require('./public/map-core');

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// 把任意世界坐标点换算成所在格号（只用于兼容旧字段 r/c；坐标本身保持小数）。
function toCellSpot(spot, cell, cols, rows) {
  return {
    x: spot.x,
    y: spot.y,
    r: clamp(Math.floor(spot.y / cell), 0, rows - 1),
    c: clamp(Math.floor(spot.x / cell), 0, cols - 1),
  };
}

function inAnyZone(spot, avoidZones) {
  for (let i = 0; i < avoidZones.length; i++) {
    const z = avoidZones[i];
    if (!z) continue;
    const dx = spot.x - z.x;
    const dy = spot.y - z.y;
    const r = z.r > 0 ? z.r : 0;
    if (dx * dx + dy * dy < r * r) return true;
  }
  return false;
}

function nearestAvoidSq(spot, avoid) {
  let best = Infinity;
  for (let i = 0; i < avoid.length; i++) {
    const a = avoid[i];
    if (!a) continue;
    const dx = spot.x - a.x;
    const dy = spot.y - a.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < best) best = d2;
  }
  return best;
}

function buildFallbackFreeSpace(rects, cols, rows, cell, tankRadius) {
  return mapCore.buildFreeSpace({
    rects,
    worldW: cols * cell,
    worldH: rows * cell,
    step: 10,
    radius: tankRadius,
  });
}

/**
 * 开局出生点。
 *
 * @param {object} opts
 *   cols, rows, cell, count, avoidZones, rand
 *   rects       可选：墙体矩形；不传时保持旧行为（纯格心洗牌）
 *   freeSpace   可选：已算好的可达区域，避免重复构建
 *   tankRadius  可选：坦克半径，默认 15
 * @returns {Array<{x:number,y:number,r:number,c:number}>}
 */
function pickSpawnCells({
  cols,
  rows,
  cell,
  count,
  avoidZones = [],
  rand = Math.random,
  rects = null,
  freeSpace = null,
  tankRadius = 15,
}) {
  const total = cols * rows;
  const need = Math.max(0, Math.min(count, total));

  const spots = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      spots.push({ r, c, x: c * cell + cell / 2, y: r * cell + cell / 2 });
    }
  }

  // 默认地图 rects 为空（或所有格心都净空）：保持原来的池子和洗牌顺序。
  // 自定义图如果传了 freeSpace，还要排除"净空但被围死"的格心（封闭房间内部）。
  const clearSpots = rects
    ? spots.filter((s) => (
      mapCore.isCircleClear(rects, s.x, s.y, tankRadius + 1)
      && (!freeSpace || mapCore.isPointReachable(freeSpace, s.x, s.y))
    ))
    : spots;

  // 占点模式的据点圆圈：开局出生点不要落在圈内，否则一出生就开始占点。
  const zoneSafe = avoidZones.length === 0
    ? clearSpots
    : clearSpots.filter((s) => !inAnyZone(s, avoidZones));

  if (!rects) {
    // 旧路径：正常情况下用 zoneSafe；极端拥挤时退回全图，保证能开局。
    const pool = zoneSafe.length >= need ? zoneSafe : spots;
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, need);
  }

  if (zoneSafe.length >= need) {
    for (let i = zoneSafe.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [zoneSafe[i], zoneSafe[j]] = [zoneSafe[j], zoneSafe[i]];
    }
    return zoneSafe.slice(0, need);
  }

  // 格心不够：从最大可达区域里采样。默认地图永远不会走到这里。
  const fs = freeSpace || buildFallbackFreeSpace(rects, cols, rows, cell, tankRadius);
  let picked = mapCore.pickFreeSpots({
    freeSpace: fs,
    count: need,
    spacing: tankRadius * 2 + 4,
    avoidZones,
    rand,
  });
  // 据点圈 / 钻石圈可能把可达点压得太少。开局人数优先，退回"忽略禁区"再采一次，
  // 宁可有人出生在据点圈里，也不要因为禁区导致开局失败或有人没有出生点。
  if (picked.length < need && avoidZones.length > 0) {
    picked = mapCore.pickFreeSpots({
      freeSpace: fs,
      count: need,
      spacing: tankRadius * 2 + 4,
      rand,
    });
  }
  return picked.map((p) => toCellSpot(p, cell, cols, rows));
}

/**
 * 大乱斗 / 占点 / 收集模式的复活点：优先从格心里随机挑，避开与存活坦克贴脸的位置；
 * 自定义地图下先过滤不净空的格心，格心全被盖住时从可达区域兜底。
 *
 * @param {object} opts
 *   cols, rows, cell, avoid, avoidZones, minDist, rand
 *   rects, freeSpace, tankRadius 同上
 * @returns {{x:number,y:number,r:number,c:number}|null}
 */
function pickRespawnCell({
  cols,
  rows,
  cell,
  avoid = [],
  avoidZones = [],
  minDist = 0,
  rand = Math.random,
  rects = null,
  freeSpace = null,
  tankRadius = 15,
}) {
  const all = [];
  const safe = [];
  const zoneSafe = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const spot = { r, c, x: c * cell + cell / 2, y: r * cell + cell / 2 };
      if (rects && !mapCore.isCircleClear(rects, spot.x, spot.y, tankRadius + 1)) continue;
      if (freeSpace && !mapCore.isPointReachable(freeSpace, spot.x, spot.y)) continue;
      all.push(spot);
      const inZone = inAnyZone(spot, avoidZones);
      if (!inZone) zoneSafe.push(spot);
      const clear = minDist <= 0 || nearestAvoidSq(spot, avoid) >= minDist * minDist;
      if (clear && !inZone) safe.push(spot);
    }
  }

  // 优先"既不贴脸坦克、也不在据点圈内"；拥挤时至少保证不在据点圈内；
  // 仍然拥挤就退回所有净空格心。
  const pool = safe.length ? safe : (zoneSafe.length ? zoneSafe : all);
  if (pool.length > 0) {
    return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
  }

  // 所有格心都被墙盖住：从最大可达区域里找。
  const fs = freeSpace || buildFallbackFreeSpace(rects || [], cols, rows, cell, tankRadius);
  const picked = mapCore.pickFreeSpots({
    freeSpace: fs,
    count: 1,
    avoid,
    avoidDist: minDist,
    avoidZones,
    rand,
  });
  return picked.length ? toCellSpot(picked[0], cell, cols, rows) : null;
}

module.exports = {
  pickSpawnCells,
  pickRespawnCell,
  buildFallbackFreeSpace,
};
