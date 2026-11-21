'use strict';

/**
 * 游戏内 UI 主题色推导。
 *
 * 为什么单独抽一个纯函数模块：
 *   - 只有游戏页（#view-game）需要跟着地图换色，服务端不关心 UI 配色；
 *   - 颜色算法放在这里可以被 tests/theme.test.js 直接 require，不用启动浏览器；
 *   - client.js 只负责把结果写进 CSS 变量，样式仍然集中在 style.css。
 *
 * 推导思路（为什么不直接取墙色和地板色的中间色）：
 *   地图的"个性"主要是色相和饱和度，明暗关系则应该保持 UI 原有的层级。
 *   因此这里只从 wall / floor 提取色相 + 饱和度，再套用旧色板的固定明度：
 *   bg 11% / panel 14.5% / panel2 17.3% / ink 4.5% / text 96.7% / muted 65.1%。
 *   这样无论地图是棕、灰、紫还是高饱和霓虹，UI 都保持同一套深浅对比，
 *   默认图代入后也会落回原来的深绿色板，不会出现"换主题就换了一套设计"。
 *
 *   文字色不直接使用地板色（浅色地板会把 HUD 文字冲淡），而是沿用旧色板
 *   的高明度；muted（次要文字）还会按 WCAG 对比度自动提亮，保证任何色相下
 *   都至少达到 6:1，不靠描边或半透明深底来补救。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TankTheme = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // 与 map-core 的默认配色保持一致；缺字段/旧客户端回退时使用。
  const DEFAULT_WALL = '#06110F';
  const DEFAULT_FLOOR = '#1B4B43';
  // 旧 style.css :root 色板的明度层级（百分比）。只换色相/饱和度，不换层级。
  const LEVEL = Object.freeze({
    bg: 11,
    panel: 14.5,
    panel2: 17.3,
    ink: 4.5,
    text: 96.7,
    muted: 65.1,
    banner: 7.3,
  });
  // 旧色板里 muted 的饱和度约为基础色的 0.544（25.8 / 47.45），
  // 保留这个"弱化"比例，次要文字才不会和正文抢。
  const MUTED_SAT_SCALE = 0.544;
  // UI 大面积色块不适合跟着地图一起艳到 100%；上限略高于旧色板的 50%，
  // 高饱和地图仍然有性格，但不会变成刺眼的荧光面板。
  const MAX_SATURATION = 60;
  // 次要文字与面板的最低对比度。默认图的旧色板约为 6.18:1，不会被改动。
  const MIN_MUTED_CONTRAST = 6;
  const HEX_PATTERN = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

  /** #abc / abc / #AABBCC → #AABBCC；非法返回 null。 */
  function normalizeHex(value) {
    if (typeof value !== 'string') return null;
    const match = HEX_PATTERN.exec(value.trim());
    if (!match) return null;
    let hex = match[1];
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    return `#${hex.toUpperCase()}`;
  }

  function hexToRgb(hex) {
    const color = normalizeHex(hex);
    if (!color) return null;
    return [
      parseInt(color.slice(1, 3), 16),
      parseInt(color.slice(3, 5), 16),
      parseInt(color.slice(5, 7), 16),
    ];
  }

  /** sRGB → HSL；h 为 0–360，s/l 为 0–100。 */
  function rgbToHsl(rgb) {
    const r = rgb[0] / 255;
    const g = rgb[1] / 255;
    const b = rgb[2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l: l * 100 };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    return { h: h * 60, s: s * 100, l: l * 100 };
  }

  function hueToChannel(p, q, t) {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  }

  /** HSL（h 0–360，s/l 0–100）→ #RRGGBB。 */
  function hslToHex(h, s, l) {
    const hue = ((h % 360) + 360) % 360;
    const sat = Math.min(100, Math.max(0, s)) / 100;
    const light = Math.min(100, Math.max(0, l)) / 100;
    let r;
    let g;
    let b;
    if (sat === 0) {
      r = light;
      g = light;
      b = light;
    } else {
      const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
      const p = 2 * light - q;
      r = hueToChannel(p, q, hue / 360 + 1 / 3);
      g = hueToChannel(p, q, hue / 360);
      b = hueToChannel(p, q, hue / 360 - 1 / 3);
    }
    const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
  }

  function hexToHsl(hex) {
    const rgb = hexToRgb(hex);
    return rgb ? rgbToHsl(rgb) : null;
  }

  /** WCAG 相对亮度（0–1），与服务端 map-core.colorLuminance 同一公式。 */
  function relativeLuminance(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return 0;
    const linear = rgb.map((channel) => {
      const v = channel / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }

  /** WCAG 对比度（1–21）。 */
  function contrastRatio(a, b) {
    const la = relativeLuminance(a);
    const lb = relativeLuminance(b);
    const light = Math.max(la, lb);
    const dark = Math.min(la, lb);
    return (light + 0.05) / (dark + 0.05);
  }

  /** CSS rgba(var(--x), a) 需要 "r, g, b" 形式。 */
  function rgbTriplet(hex) {
    const rgb = hexToRgb(hex);
    return rgb ? `${rgb[0]}, ${rgb[1]}, ${rgb[2]}` : '';
  }

  /**
   * 把次要文字提亮到与面板至少 minRatio 的对比度。
   * 只动明度、不动色相/饱和度，所以主题色不会跑偏；默认图本来就达标，不会变。
   */
  function ensureContrast(hex, h, s, background, minRatio) {
    let out = hex;
    let level = hexToHsl(hex).l;
    while (contrastRatio(out, background) < minRatio && level < 94) {
      level += 1;
      out = hslToHex(h, s, level);
    }
    return out;
  }

  /**
   * 地图配色 → 游戏内 UI 主题。
   *
   * @param {{wall?:string, floor?:string}} raw 地图的 colors 字段（可缺省/非法）
   * @returns {{
   *   wall:string, floor:string,
   *   bg:string, panel:string, panel2:string, ink:string, text:string,
   *   muted:string, banner:string,
   *   rgb:{bg:string,panel:string,panel2:string,ink:string,text:string,muted:string}
   * }}
   */
  function buildMapTheme(raw) {
    const wall = normalizeHex(raw && raw.wall) || DEFAULT_WALL;
    const floor = normalizeHex(raw && raw.floor) || DEFAULT_FLOOR;
    const wallHsl = hexToHsl(wall);
    const floorHsl = hexToHsl(floor);

    // 用饱和度做权重：接近灰的颜色色相不可靠（比如近黑墙），不应该把 UI 拉灰/拉偏。
    // 两个颜色色相接近时（普通地图）结果就是它们的共同色相；接近互补时向量会
    // 互相抵消，此时退回到"更鲜艳的那个颜色"，避免平均值落到一个谁都不像的色相。
    const wWall = wallHsl.s;
    const wFloor = floorHsl.s;
    const totalWeight = wWall + wFloor;
    let hue = 0;
    let saturation = 0;
    if (totalWeight > 1e-6) {
      const wallRad = (wallHsl.h * Math.PI) / 180;
      const floorRad = (floorHsl.h * Math.PI) / 180;
      const x = Math.cos(wallRad) * wWall + Math.cos(floorRad) * wFloor;
      const y = Math.sin(wallRad) * wWall + Math.sin(floorRad) * wFloor;
      const length = Math.hypot(x, y);
      if (length < totalWeight * 0.12) {
        // 两种颜色接近互补时，圆形平均会互相抵消；平手时优先地板色，
        // 因为地板占画面面积更大，用它当 UI 底色更接近玩家对这张图的第一印象。
        hue = wFloor >= wWall ? floorHsl.h : wallHsl.h;
      } else {
        hue = (Math.atan2(y, x) * 180) / Math.PI;
        if (hue < 0) hue += 360;
      }
      saturation = (wallHsl.s * wWall + floorHsl.s * wFloor) / totalWeight;
    }
    saturation = Math.min(MAX_SATURATION, Math.max(0, saturation));

    const bg = hslToHex(hue, saturation, LEVEL.bg);
    const panel = hslToHex(hue, saturation, LEVEL.panel);
    const panel2 = hslToHex(hue, saturation, LEVEL.panel2);
    const ink = hslToHex(hue, saturation, LEVEL.ink);
    const text = hslToHex(hue, saturation, LEVEL.text);
    const banner = hslToHex(hue, saturation, LEVEL.banner);
    const mutedBase = hslToHex(hue, saturation * MUTED_SAT_SCALE, LEVEL.muted);
    const muted = ensureContrast(
      mutedBase,
      hue,
      saturation * MUTED_SAT_SCALE,
      panel,
      MIN_MUTED_CONTRAST,
    );

    return {
      wall,
      floor,
      bg,
      panel,
      panel2,
      ink,
      text,
      muted,
      banner,
      rgb: {
        bg: rgbTriplet(bg),
        panel: rgbTriplet(panel),
        panel2: rgbTriplet(panel2),
        ink: rgbTriplet(ink),
        text: rgbTriplet(text),
        muted: rgbTriplet(muted),
      },
    };
  }

  return {
    DEFAULT_WALL,
    DEFAULT_FLOOR,
    LEVEL,
    MAX_SATURATION,
    MIN_MUTED_CONTRAST,
    normalizeHex,
    rgbToHsl,
    hslToHex,
    hexToHsl,
    relativeLuminance,
    contrastRatio,
    rgbTriplet,
    buildMapTheme,
  };
});
