'use strict';

// 游戏内 UI 主题色的单元测试：
//   1. 默认地图推导结果必须和旧色板几乎一样（换主题不能让默认图变样）；
//   2. 三张自定义地图的主题色相跟随各自配色（棕 / 蓝灰 / 紫）；
//   3. 任意随机墙/地板配色下，正文和次要文字都达到可读对比度；
//   4. 非法/缺失颜色回退到默认色，不抛错；
//   5. 游戏页确实加载了主题模块，并把变量写进 #view-game。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const theme = require('../public/theme.js');

const ROOT = path.join(__dirname, '..');
const OLD_PALETTE = {
  bg: '#0E2A28',
  panel: '#123832',
  panel2: '#16423B',
  ink: '#06110F',
  text: '#F2FBF9',
  muted: '#8FBDB6',
};
const DEFAULT_COLORS = { wall: '#06110F', floor: '#1B4B43' };
const MAPS = {
  desert: { wall: '#4A3218', floor: '#D9B26A' },
  temple: { wall: '#2A3F52', floor: '#E6EFF3' },
  city: { wall: '#1B1230', floor: '#5B4A7A' },
};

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

function randomHex(rand) {
  const channel = () => Math.floor(rand() * 256).toString(16).padStart(2, '0');
  return `#${channel()}${channel()}${channel()}`;
}

function channelDistance(a, b) {
  const ca = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const cb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return Math.max(...ca.map((v, i) => Math.abs(v - cb[i])));
}

test('默认地图的主题色与旧色板基本一致', () => {
  const actual = theme.buildMapTheme(DEFAULT_COLORS);
  for (const key of Object.keys(OLD_PALETTE)) {
    assert.ok(
      channelDistance(actual[key], OLD_PALETTE[key]) <= 4,
      `${key} 偏离旧色板过多：${actual[key]} vs ${OLD_PALETTE[key]}`,
    );
  }
  // 默认图的 ink 必须仍然是原来的深绿黑，边框/阴影的观感才完全不变。
  assert.equal(actual.ink, OLD_PALETTE.ink);
  // 画布外底色、面板、文字只允许一两个通道的取整误差。
  assert.ok(channelDistance(actual.bg, OLD_PALETTE.bg) <= 4);
  assert.ok(channelDistance(actual.text, OLD_PALETTE.text) <= 2);
});

test('自定义地图的 UI 色相跟随墙/地板配色', () => {
  const checks = [
    ['desert', 25, 45],
    ['temple', 190, 215],
    ['city', 250, 272],
  ];
  for (const [key, minHue, maxHue] of checks) {
    const built = theme.buildMapTheme(MAPS[key]);
    const panelHsl = theme.hexToHsl(built.panel);
    assert.ok(
      panelHsl.h >= minHue && panelHsl.h <= maxHue,
      `${key} 的主题色相 ${panelHsl.h.toFixed(1)} 不在 ${minHue}–${maxHue} 内`,
    );
    // 只借用色相/饱和度，面板仍然要够暗，白字才能稳定可读。
    assert.ok(panelHsl.l <= 18, `${key} 的面板过亮：${panelHsl.l}`);
    assert.ok(theme.contrastRatio(built.text, built.panel) >= 10);
    assert.ok(theme.contrastRatio(built.muted, built.panel) >= 6);
  }
});

test('任意随机配色下文字都有足够对比度', () => {
  const rand = makeRng(20261120);
  for (let i = 0; i < 500; i++) {
    const built = theme.buildMapTheme({
      wall: randomHex(rand),
      floor: randomHex(rand),
    });
    assert.match(built.bg, /^#[0-9A-F]{6}$/);
    assert.match(built.panel, /^#[0-9A-F]{6}$/);
    assert.match(built.banner, /^#[0-9A-F]{6}$/);
    assert.ok(
      theme.contrastRatio(built.text, built.panel) >= 10,
      `正文对比度不足 wall=${built.wall} floor=${built.floor} text=${built.text} panel=${built.panel}`,
    );
    assert.ok(
      theme.contrastRatio(built.muted, built.panel) >= 6,
      `次要文字对比度不足 wall=${built.wall} floor=${built.floor} muted=${built.muted} panel=${built.panel}`,
    );
    // 「我方」/「观战」小标签是深色字压在弱化色上，也必须能看清。
    assert.ok(
      theme.contrastRatio(built.ink, built.muted) >= 4.5,
      `标签文字对比度不足 wall=${built.wall} floor=${built.floor}`,
    );
    const panelHsl = theme.hexToHsl(built.panel);
    assert.ok(panelHsl.s <= theme.MAX_SATURATION + 0.01);
  }
});

test('非法或缺失配色回退到默认色', () => {
  const defaultTheme = theme.buildMapTheme(DEFAULT_COLORS);
  for (const raw of [null, undefined, {}, { wall: 'red', floor: '#12345' }, { wall: 12, floor: [] }]) {
    assert.deepEqual(theme.buildMapTheme(raw), defaultTheme);
  }
});

test('rgb 三元组可直接用于 rgba(var(--x), a)', () => {
  const built = theme.buildMapTheme(MAPS.desert);
  assert.equal(built.rgb.panel, '57, 41, 16');
  assert.equal(built.rgb.ink, '18, 13, 5');
  assert.match(built.rgb.text, /^\d{1,3}, \d{1,3}, \d{1,3}$/);
});

test('游戏页在 client.js 之前加载主题模块，并在开局写入 #view-game', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const client = fs.readFileSync(path.join(ROOT, 'public', 'client.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

  const themeTag = html.indexOf('src="theme.js"');
  const clientTag = html.indexOf('src="client.js"');
  assert.ok(themeTag > 0, 'index.html 缺少 theme.js');
  assert.ok(themeTag < clientTag, 'theme.js 必须在 client.js 之前加载');
  assert.match(client, /window\.TankTheme/);
  assert.match(client, /buildMapTheme/);
  assert.match(client, /applyMapTheme/);
  // 画布里的血条底板、车体描边、小地图外框也要走主题 ink，不能继续写死旧深绿。
  assert.doesNotMatch(client, /ctx\.(?:fillStyle|strokeStyle) = '#06110F'/);
  assert.match(client, /ctx\.fillStyle = gameInkHex\(\)/);
  const gameStart = client.slice(
    client.indexOf("case 'game_start':"),
    client.indexOf("case 'ammo':"),
  );
  assert.ok(gameStart.indexOf('applyMapTheme()') > 0, 'game_start 没有应用地图主题');
  assert.ok(
    gameStart.indexOf('applyMapTheme()') < gameStart.indexOf("showView('game')"),
    '必须先应用主题再显示游戏视图，避免闪一帧旧配色',
  );

  // 游戏界面必须用主题变量，而不是继续写死旧绿色。
  const gameCss = css.slice(css.indexOf('/* ---------- 游戏界面 ---------- */'));
  assert.match(gameCss, /#view-game\s*\{[\s\S]*?background:\s*var\(--bg\)/);
  assert.match(gameCss, /#view-game\s*\{[\s\S]*?color:\s*var\(--text\)/);
  assert.match(gameCss, /rgba\(var\(--game-ink-rgb\)/);
  assert.match(gameCss, /rgba\(var\(--game-panel-rgb\)/);
  assert.match(gameCss, /var\(--game-floor\)/);
  assert.doesNotMatch(gameCss, /rgba\(6, 17, 15/);
});
