'use strict';

// 编辑器页面的静态接线测试（无需浏览器）：
//   - editor.html / editor.css / editor.js / editor-core.js 都存在；
//   - 脚本按 map-core → editor-core → editor 的顺序加载；
//   - editor.js 里 $('xxx') 用到的每个 id 在 HTML 里都有；
//   - 首页首屏提供地图编辑器入口，大厅/房间列表不再提供；
//   - 静态服务器认识 .html/.js/.css。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');

function read(name) {
  return fs.readFileSync(path.join(PUBLIC, name), 'utf8');
}

test('编辑器文件齐全，脚本按依赖顺序加载', () => {
  for (const file of ['editor.html', 'editor.css', 'editor.js', 'editor-core.js', 'map-core.js']) {
    assert.ok(fs.existsSync(path.join(PUBLIC, file)), `缺少 public/${file}`);
  }
  const html = read('editor.html');
  const order = ['map-core.js', 'editor-core.js', 'editor.js'].map((f) => html.indexOf(`src="${f}"`));
  assert.ok(order.every((i) => i >= 0), '脚本标签不完整');
  assert.deepEqual(order, [...order].sort((a, b) => a - b), '脚本顺序必须是 map-core → editor-core → editor');
  assert.match(html, /href="editor\.css"/);
  assert.match(html, /href="style\.css"/);
});

test('editor.js 用到的 DOM id 在页面里都存在', () => {
  const html = read('editor.html');
  const js = read('editor.js');
  const ids = new Set();
  for (const match of js.matchAll(/\$\('([^']+)'\)/g)) ids.add(match[1]);
  assert.ok(ids.size > 20, `只找到 ${ids.size} 个 id，可能漏了 DOM 引用`);
  for (const id of ids) {
    assert.match(html, new RegExp(`id="${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`), `HTML 缺少 #${id}`);
  }
});

test('编辑器工具按钮与快捷键使用的工具名一致', () => {
  const html = read('editor.html');
  const js = read('editor.js');
  const tools = [...html.matchAll(/data-tool="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tools.sort(), ['eraser', 'pan', 'rect', 'select', 'wall', 'zone']);
  for (const toolName of tools) {
    assert.match(js, new RegExp(`setTool\\('${toolName}'\\)`), `快捷键里缺少 ${toolName}`);
  }
});

test('编辑器提供团队出生区的工具、预览与属性面板', () => {
  const html = read('editor.html');
  const js = read('editor.js');
  const core = read('editor-core.js');
  assert.match(html, /data-tool="zone"/);
  assert.match(html, /class="ed-tool-name">出生</);
  assert.match(html, /id="ed-zone-options"/);
  assert.match(html, /data-team="red"/);
  assert.match(html, /data-team="blue"/);
  assert.match(html, /id="ed-zones-clear"/);
  assert.doesNotMatch(html, /id="ed-toggle-zones"/, '出生区不应再单独占一个预览开关');
  assert.match(html, /id="ed-legend-team-red"/);
  assert.match(html, /id="ed-legend-team-blue"/);
  assert.match(html, /id="ed-stat-red"/);
  assert.match(html, /id="ed-stat-blue"/);
  assert.match(html, /id="ed-zone-inspector"/);
  assert.match(html, /id="ed-zone-x"/);
  assert.match(html, /id="ed-zone-y"/);
  assert.match(html, /id="ed-zone-w"/);
  assert.match(html, /id="ed-zone-h"/);
  assert.match(html, /id="ed-zone-delete"/);
  assert.match(core, /TEAM_KEYS/);
  assert.match(core, /makeZone/);
  assert.match(core, /findZoneAt/);
  assert.match(js, /drawTeamSpawns/);
  assert.match(js, /syncZoneInspector/);
  assert.match(js, /teamSpawnStats/);
});

test('编辑器提供墙壁 / 地板配色与预设', () => {
  const html = read('editor.html');
  const js = read('editor.js');
  assert.match(html, /id="ed-floor-color"/);
  assert.match(html, /id="ed-floor-hex"/);
  assert.match(html, /id="ed-wall-color"/);
  assert.match(html, /id="ed-wall-hex"/);
  assert.match(html, /id="ed-color-presets"/);
  assert.match(html, /id="ed-colors-reset"/);
  assert.match(read('editor-core.js'), /COLOR_PRESETS/);
  assert.match(js, /bindColorPicker/);
  assert.match(js, /applyColorPreset/);
});

test('首页首屏提供地图编辑器入口', () => {
  const html = read('index.html');
  // 只截首屏，避免大厅/房间列表里的链接混进来把断言蒙混过去
  const landing = html.slice(html.indexOf('id="view-landing"'), html.indexOf('id="view-settings"'));
  assert.match(landing, /href="editor\.html"/, '首屏缺少 editor.html 链接');
  assert.match(landing, /class="landing-pill landing-editor"/, '入口应与「设置」共用同一套胶囊样式');
  assert.match(landing, /class="landing-pill landing-settings"/, '「设置」也走同一套胶囊样式');
  assert.match(landing, />地图编辑器/, '入口需要有可读的文案');
  assert.match(landing, /target="_blank"/, '应在新标签页打开，不打断首页状态');
  assert.match(landing, /rel="noopener"/, '新标签页需要 rel="noopener"');
  // 图标和设置一样用 svg；末尾箭头提示会在新标签页打开
  assert.match(landing, /class="landing-pill-icon"/, '图标需要是 svg 而不是文字符号');
  assert.match(landing, /class="landing-editor-ext"/, '缺少「新标签页打开」的箭头');

  const css = read('style.css');
  assert.match(css, /\.landing-settings\s*\{[\s\S]*?left:\s*max\(/, '设置按钮固定在左上角');
  assert.match(css, /\.landing-editor\s*\{[\s\S]*?right:\s*max\(/, '编辑器入口固定在右上角');
  assert.match(css, /\.landing-pill\s*\{[\s\S]*?color:\s*var\(--text\)/, '入口文字应与设置按钮同为白色');
});

test('大厅与房间列表不再提供地图编辑器入口', () => {
  const html = read('index.html');
  const lobbyStart = html.indexOf('id="view-lobby"');
  assert.ok(lobbyStart > 0, '找不到大厅视图');
  assert.doesNotMatch(html.slice(lobbyStart), /editor\.html/);
  assert.doesNotMatch(read('style.css'), /\.editor-link/);
});

test('大厅有「地图选择」与「地图列表」设置区块', () => {
  const html = read('index.html');
  assert.match(html, /<span class="settings-label">地图选择<\/span>/);
  assert.match(html, /id="map-source-picker"/);
  assert.match(html, /<span class="settings-label">地图列表<\/span>/);
  assert.match(html, /id="custom-map-picker"/);
  assert.match(html, /id="custom-map-empty"/);
  assert.match(html, /还没有自定义地图/);
  assert.match(read('client.js'), /还没有自定义地图/);
  assert.match(read('client.js'), /type: 'set_map_source'/);
  assert.match(read('client.js'), /type: 'set_custom_map'/);
});

test('大厅设置区块顺序：地图选择在地图类型上方，地图列表在地图大小下方', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('>地图选择<') > 0);
  assert.ok(html.indexOf('>地图选择<') < html.indexOf('>地图类型<'), '地图选择应在地图类型上方');
  assert.ok(html.indexOf('>地图类型<') < html.indexOf('>地图大小<'));
  assert.ok(html.indexOf('>地图列表<') > html.indexOf('>地图大小<'));
  assert.ok(html.indexOf('>初始血量<') > html.indexOf('>胜利分数<'));
});

test('编辑器校验：出生区容量提示先声明 warnings 再使用', () => {
  const js = read('editor.js');
  const start = js.indexOf('function updateValidation()');
  assert.ok(start >= 0, '找不到 updateValidation');
  // 截到下一个顶层函数（编辑器 IIFE 内缩进 2 空格），避免把后面的代码算进来。
  const nextFn = js.indexOf('\n  function ', start + 1);
  const body = js.slice(start, nextFn > start ? nextFn : undefined);
  const declared = body.indexOf('const warnings =');
  const firstPush = body.indexOf('warnings.push(');
  assert.ok(declared >= 0, 'updateValidation 里缺少 warnings 声明');
  assert.ok(firstPush > declared, 'warnings 必须在第一次 push 之前声明，否则会触发 TDZ');
});

test('静态服务器为页面/脚本/样式配置了 MIME', () => {
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.match(server, /'\.html': 'text\/html; charset=utf-8'/);
  assert.match(server, /'\.js': 'text\/javascript; charset=utf-8'/);
  assert.match(server, /'\.css': 'text\/css; charset=utf-8'/);
  assert.match(server, /Cache-Control': 'no-store'/);
});
