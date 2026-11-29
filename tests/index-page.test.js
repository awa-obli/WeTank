'use strict';

// 首页对局界面的静态接线测试（无需浏览器）：
//   1. client.js 里用 getElementById 引用的每个 id 都存在于 index.html；
//   2. 观战控制条位于画布容器内、结算遮罩之前（遮罩出现时会压住它）；
//   3. 控制条需要的按钮 / 文本节点齐全，样式表里也有对应规则；
//   4. 脚本按依赖顺序加载（主题 → 视野 → 相机 → 小地图 → 客户端）。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

function read(name) {
  return fs.readFileSync(path.join(PUBLIC, name), 'utf8');
}

test('index.html 与 client.js 的 DOM id 一一对应', () => {
  const html = read('index.html');
  const js = read('client.js');
  const ids = new Set();
  for (const match of js.matchAll(/getElementById\('([^']+)'\)/g)) ids.add(match[1]);
  assert.ok(ids.size > 40, `只找到 ${ids.size} 个 id，可能漏读了 client.js`);
  for (const id of ids) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(html, new RegExp(`id="${escaped}"`), `index.html 缺少 #${id}`);
  }
});

test('观战控制条在画布容器内、结算遮罩之前', () => {
  const html = read('index.html');
  const shell = html.indexOf('class="canvas-shell"');
  const bar = html.indexOf('id="spectator-bar"');
  const overlay = html.indexOf('id="overlay-round"');
  assert.ok(shell >= 0, 'index.html 缺少 .canvas-shell');
  assert.ok(bar > shell, '观战控制条必须在 canvas-shell 内');
  assert.ok(overlay > bar, '结算遮罩必须排在控制条之后（层级压在它上面）');

  for (const id of [
    'btn-spectate-full',
    'btn-spectate-follow',
    'spectate-target-nav',
    'btn-spectate-prev',
    'btn-spectate-next',
    'spectate-target-dot',
    'spectate-target-name',
    'spectate-target-state',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `index.html 缺少 #${id}`);
  }

  const css = read('style.css');
  for (const selector of ['.spectator-bar', '.spectate-mode', '.spectate-step', '.spectate-target']) {
    assert.match(css, new RegExp(`${selector.replace(/\./g, '\\.')}\\s*\\{`), `style.css 缺少 ${selector}`);
  }
});

test('脚本按依赖顺序加载', () => {
  const html = read('index.html');
  const files = ['theme.js', 'vision.js', 'camera.js', 'minimap.js', 'client.js'];
  const order = files.map((file) => html.indexOf(`src="${file}"`));
  assert.ok(order.every((i) => i >= 0), 'script 标签不完整');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), `脚本顺序必须是 ${files.join(' → ')}`);
});

test('团队模式的子选项嵌在团队模式块内，并用缩进和虚线引导线体现层级', () => {
  const html = read('index.html');
  const teamBtn = html.indexOf('id="btn-team-mode"');
  const sub = html.indexOf('id="team-sub-options"');
  const dark = html.indexOf('id="btn-dark-mode"');
  assert.ok(teamBtn >= 0, 'index.html 缺少 #btn-team-mode');
  assert.ok(sub > teamBtn, '#team-sub-options 必须排在团队模式之后');
  assert.ok(dark > sub, '暗黑模式应排在团队子选项之后，保持顶层开关位置');

  const block = html.slice(sub, dark);
  for (const id of ['btn-fixed-team-spawns', 'btn-shuffle-teams']) {
    assert.match(block, new RegExp(`id="${id}"`), `团队子选项容器里缺少 #${id}`);
  }

  const css = read('style.css');
  const subRule = /\.team-sub-options\s*\{([^}]*)\}/.exec(css);
  assert.ok(subRule, 'style.css 缺少 .team-sub-options 规则');
  assert.match(subRule[1], /border-left:\s*2px\s+dashed/, '子选项应有虚线引导线');
  assert.match(subRule[1], /padding-left:\s*\d+px/, '子选项应有缩进');
});
