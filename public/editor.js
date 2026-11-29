'use strict';

/**
 * 地图编辑器页面：事件绑定 + Canvas 绘制 + 导入导出 + 草稿。
 *
 * 几何和状态逻辑都在 editor-core.js（可单测），这里只负责：
 *   - 指针 / 键盘交互（选择、移动、8 手柄缩放、旋转、平移、缩放）
 *   - 画布渲染（网格、墙体、选中框、可达区域、出生点示例、坦克参考）
 *   - 右侧属性面板 / 校验列表 / 可用出生点统计
 *   - 导入导出 JSON、localStorage 草稿
 *
 * 页面通过 <script> 顺序加载 map-core.js → editor-core.js → editor.js，
 * 所以这里直接使用 window.TankMapCore / window.TankEditorCore。
 */
(function () {
  const M = window.TankMapCore;
  const E = window.TankEditorCore;
  if (!M || !E) {
    document.body.innerHTML = '<p style="padding:24px;color:#fff">地图模块加载失败，请刷新页面。</p>';
    return;
  }

  const TANK_RADIUS = M.DEFAULT_TANK_RADIUS;
  const MAX_PLAYERS = 10;
  const TEAM_FULL_SIZE = Math.ceil(MAX_PLAYERS / 2); // 团队模式满编时每队 5 人
  const DRAFT_KEY = 'tank-map-editor-draft-v1';
  const ZOOM_STEP = 1.25;
  // 选中框的手柄在屏幕上保持固定大小，绘制/命中时再换算成世界单位。
  const HANDLE_SIZE = 8;
  const HANDLE_HIT = 10;
  const ROTATE_GAP = 30;

  const $ = (id) => document.getElementById(id);

  const els = {
    stage: $('ed-stage'),
    canvas: $('ed-canvas'),
    name: $('ed-name'),
    undo: $('ed-undo'),
    redo: $('ed-redo'),
    importBtn: $('ed-import'),
    exportBtn: $('ed-export'),
    helpBtn: $('ed-help'),
    clear: $('ed-clear'),
    thickness: $('ed-thickness'),
    thicknessField: $('ed-thickness-field'),
    zoneOptions: $('ed-zone-options'),
    zonesClear: $('ed-zones-clear'),
    grid: $('ed-grid'),
    angle: $('ed-angle-snap'),
    cols: $('ed-cols'),
    rows: $('ed-rows'),
    presetRow: document.querySelector('.ed-preset-row'),
    toggleReach: $('ed-toggle-reach'),
    toggleTank: $('ed-toggle-tank'),
    toggleGame: $('ed-toggle-game'),
    floorColor: $('ed-floor-color'),
    floorHex: $('ed-floor-hex'),
    wallColor: $('ed-wall-color'),
    wallHex: $('ed-wall-hex'),
    colorPresets: $('ed-color-presets'),
    colorsReset: $('ed-colors-reset'),
    emptyHint: $('ed-empty-hint'),
    legend: $('ed-legend'),
    legendTeamRed: $('ed-legend-team-red'),
    legendTeamBlue: $('ed-legend-team-blue'),
    coords: $('ed-coords'),
    zoomOut: $('ed-zoom-out'),
    zoomIn: $('ed-zoom-in'),
    zoomLabel: $('ed-zoom-label'),
    fit: $('ed-fit'),
    statSpots: $('ed-stat-spots'),
    statCells: $('ed-stat-cells'),
    statRed: $('ed-stat-red'),
    statBlue: $('ed-stat-blue'),
    statRegions: $('ed-stat-regions'),
    statWalls: $('ed-stat-walls'),
    statSize: $('ed-stat-size'),
    statStep: $('ed-stat-step'),
    spawnStatus: $('ed-spawn-status'),
    inspector: $('ed-inspector'),
    zoneInspector: $('ed-zone-inspector'),
    zoneTeam: $('ed-zone-team'),
    zoneX: $('ed-zone-x'),
    zoneY: $('ed-zone-y'),
    zoneW: $('ed-zone-w'),
    zoneH: $('ed-zone-h'),
    zoneDelete: $('ed-zone-delete'),
    hintPanel: $('ed-hint-panel'),
    cx: $('ed-cx'),
    cy: $('ed-cy'),
    w: $('ed-w'),
    h: $('ed-h'),
    angleInput: $('ed-angle'),
    duplicate: $('ed-duplicate'),
    resetAngle: $('ed-reset-angle'),
    deleteBtn: $('ed-delete'),
    errors: $('ed-errors'),
    warnings: $('ed-warnings'),
    validNote: $('ed-valid-note'),
    saveStatus: $('ed-save-status'),
    modalExport: $('ed-modal-export'),
    exportText: $('ed-export-text'),
    exportCopy: $('ed-export-copy'),
    exportDownload: $('ed-export-download'),
    modalImport: $('ed-modal-import'),
    importText: $('ed-import-text'),
    importFile: $('ed-import-file'),
    importError: $('ed-import-error'),
    importConfirm: $('ed-import-confirm'),
    modalHelp: $('ed-modal-help'),
    toast: $('ed-toast'),
  };

  const ctx = els.canvas.getContext('2d');

  // ---------- 编辑器状态 ----------
  let state = E.createState();
  const history = E.createHistory(E.HISTORY_LIMIT);
  let view = { scale: 1, ox: 0, oy: 0 };
  let selected = -1;
  let tool = 'select';
  let grid = E.DEFAULT_GRID;
  let angleSnap = E.DEFAULT_ANGLE_SNAP;
  let thickness = E.DEFAULT_THICKNESS;
  let showReach = false;
  let showTank = false;
  let gameView = false;

  // 团队出生区：当前正在画的队伍，以及选中的区域（选中后可以数值微调/拖动）。
  let zoneTeam = 'red';
  let selectedZone = null; // { team, index }

  let altDown = false;
  let spaceDown = false;
  let drag = null;
  let cursor = null;      // 指针的世界坐标；离开画布时为 null
  let cursorScreen = null; // 指针的屏幕坐标，视图变化后用它重算世界坐标
  let dpr = 1;
  let labels = [];        // 本帧需要在屏幕空间画的尺寸标签

  let reach = null;
  let reachBitmap = null;
  let reachStats = {
    spots: 0,
    step: 10,
    cellReachable: 0,
    cellTotal: 0,
    regions: 0,
    spawnCells: [],
  };
  let reachComputing = false;
  let reachTimer = null;
  let reachToken = 0;
  // 每队出生区的可用点统计（与更新后的 reach 一起计算，供"检查"面板和校验使用）。
  let teamStats = null;
  // 统计对应的出生区快照：区域被改过但还没重算时，校验先跳过容量判断，避免用过期的数字。
  let teamStatsSignature = null;

  let saveTimer = null;
  let savedAt = 0;
  let toastTimer = null;
  let openModalEl = null;

  // ---------- 小工具 ----------
  function formatTime(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function clampNum(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function isTypingTarget(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  function showToast(message, ms = 2400) {
    clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), ms);
  }

  function openModal(el) {
    closeModal();
    openModalEl = el;
    el.classList.remove('hidden');
  }

  function closeModal() {
    if (!openModalEl) return;
    openModalEl.classList.add('hidden');
    openModalEl = null;
  }

  // Alt 是否正在临时关闭吸附。
  function snapBypass() {
    return altDown;
  }

  function effectiveGrid() {
    return snapBypass() ? 0 : grid;
  }

  // ---------- 团队出生区 ----------
  function hasZones() {
    return E.hasTeamSpawns(state.teamSpawns);
  }

  function zonesSignature() {
    return JSON.stringify(E.normalizeTeamSpawns(state.teamSpawns));
  }

  // 出生区跟着「可达区域 / 出生点」一起显示；正在用出生区工具或选中区域时也临时显示，
  // 避免在预览关闭的情况下画完看不到结果。
  function zonesVisible() {
    return !gameView && (showReach || tool === 'zone' || !!selectedZone);
  }

  function zoneList(team) {
    const list = state.teamSpawns && state.teamSpawns[team];
    return Array.isArray(list) ? list : [];
  }

  /** 校验当前选中的区域是否还存在；撤销/导入/删除后可能已经失效。 */
  function selectedZoneRef() {
    if (!selectedZone) return null;
    const list = zoneList(selectedZone.team);
    if (selectedZone.index < 0 || selectedZone.index >= list.length) {
      selectedZone = null;
      return null;
    }
    return { team: selectedZone.team, index: selectedZone.index, zone: list[selectedZone.index] };
  }

  function setZoneTeam(team) {
    if (!E.TEAM_KEYS.includes(team)) return;
    zoneTeam = team;
    document.querySelectorAll('.ed-team-chip').forEach((btn) => {
      const active = btn.dataset.team === team;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncZoneInspector(force = false) {
    const ref = selectedZoneRef();
    els.zoneInspector.classList.toggle('hidden', !ref);
    els.hintPanel.classList.toggle('hidden', !!ref || (selected >= 0 && selected < state.walls.length));
    updateZoneLegend();
    if (!ref) return;
    els.zoneTeam.textContent = `${E.TEAM_NAMES[ref.team]} · 第 ${ref.index + 1} 块`;
    const setVal = (el, v) => {
      if (!force && document.activeElement === el) return;
      el.value = String(Math.round(v * 10) / 10);
    };
    setVal(els.zoneX, ref.zone.x);
    setVal(els.zoneY, ref.zone.y);
    setVal(els.zoneW, ref.zone.w);
    setVal(els.zoneH, ref.zone.h);
  }

  function updateZoneLegend() {
    const showTeamLegend = zonesVisible() && hasZones();
    els.legendTeamRed.classList.toggle('hidden', !showTeamLegend || zoneList('red').length === 0);
    els.legendTeamBlue.classList.toggle('hidden', !showTeamLegend || zoneList('blue').length === 0);
    els.legend.classList.toggle('hidden', gameView || !(showReach || showTeamLegend));
  }

  // ---------- 配色 ----------
  // 编辑器的辅助线（网格 / 出生点 / 坦克参考）跟着地板亮度换深色或浅色，
  // 否则浅色地板上原来的半透明白线会直接消失。
  function isLightColor(hex) {
    return M.colorLuminance(hex) > 0.45;
  }

  function contrastInk(hex, alpha) {
    return isLightColor(hex)
      ? `rgba(6, 17, 15, ${alpha})`
      : `rgba(242, 251, 249, ${alpha})`;
  }

  /** 十六进制色 → rgba()，用于出生区半透明填充。非法色回退白色。 */
  function rgbaColor(hex, alpha) {
    const color = M.normalizeColor(hex) || '#FFFFFF';
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function floorInk(alpha) {
    return contrastInk(state.colors.floor, alpha);
  }

  function syncColorInputs() {
    const active = document.activeElement;
    // 正在输入的十六进制框不要被归一化回写打断（用户可能刚敲到 #1B4）。
    if (active !== els.floorHex) els.floorHex.value = state.colors.floor;
    if (active !== els.wallHex) els.wallHex.value = state.colors.wall;
    els.floorColor.value = state.colors.floor;
    els.wallColor.value = state.colors.wall;
  }

  /**
   * 改一路颜色并立即预览，但不提交历史。
   * 取色器拖动 / 十六进制输入会连续触发；等 change（松手/失焦）再统一提交一次，
   * 避免一次拖动往撤销栈里塞几十条记录。
   */
  function setMapColor(key, value) {
    const color = E.normalizeColor(value);
    if (!color || (key !== 'wall' && key !== 'floor')) return false;
    if (state.colors[key] === color) return false;
    state.colors = { ...state.colors, [key]: color };
    syncColorInputs();
    updateValidation();
    render();
    scheduleSave();
    return true;
  }

  function commitColorChange() {
    if (history.commit(state)) updateHistoryButtons();
  }

  function applyColorPreset(key) {
    const preset = E.COLOR_PRESETS.find((p) => p.key === key);
    if (!preset) return;
    if (state.colors.wall === preset.wall && state.colors.floor === preset.floor) {
      showToast(`已经是「${preset.name}」配色`);
      return;
    }
    state.colors = { wall: preset.wall, floor: preset.floor };
    syncColorInputs();
    updateValidation();
    render();
    history.commit(state);
    updateHistoryButtons();
    scheduleSave();
    showToast(`已应用「${preset.name}」配色`);
  }

  function resetColors() {
    if (state.colors.wall === E.DEFAULT_WALL_COLOR && state.colors.floor === E.DEFAULT_FLOOR_COLOR) {
      showToast('已经是默认配色');
      return;
    }
    state.colors = { ...E.DEFAULT_COLORS };
    syncColorInputs();
    updateValidation();
    render();
    history.commit(state);
    updateHistoryButtons();
    scheduleSave();
    showToast('已恢复默认配色');
  }

  function fillColorPresets() {
    if (!els.colorPresets) return;
    els.colorPresets.innerHTML = E.COLOR_PRESETS.map((preset) => (
      `<button class="ed-chip" type="button" data-color-preset="${preset.key}" `
      + `title="墙壁 ${preset.wall} · 地板 ${preset.floor}">`
      + `<i class="ed-swatch" style="background:${preset.floor};box-shadow:inset 0 0 0 2px ${preset.wall}"></i>`
      + `${preset.name}</button>`
    )).join('');
  }

  function worldSizeNow() {
    return E.worldSize(state);
  }

  function isInsideWorld(p) {
    const size = worldSizeNow();
    return p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height;
  }

  /** 把墙平移回地图内；放不下（比地图还大）时返回 null。 */
  function fitWallToWorld(wall) {
    const size = worldSizeNow();
    return E.clampRectToWorld(wall, size.width, size.height);
  }

  function wallFitsWorld(wall) {
    const size = worldSizeNow();
    return E.rectFitsWorld(wall, size.width, size.height);
  }

  // ---------- 填充下拉框 ----------
  function fillSelects() {
    els.grid.innerHTML = E.GRID_OPTIONS
      .map((g) => `<option value="${g}">${g} px</option>`)
      .join('');
    els.angle.innerHTML = E.ANGLE_OPTIONS
      .map((deg) => `<option value="${deg}">${deg === 0 ? '自由' : `${deg}°`}</option>`)
      .join('');
    let colOptions = '';
    for (let c = E.MIN_COLS; c <= E.MAX_COLS; c++) colOptions += `<option value="${c}">${c}</option>`;
    els.cols.innerHTML = colOptions;
    let rowOptions = '';
    for (let r = E.MIN_ROWS; r <= E.MAX_ROWS; r++) rowOptions += `<option value="${r}">${r}</option>`;
    els.rows.innerHTML = rowOptions;
    fillColorPresets();
  }

  // ---------- 同步界面 ----------
  function syncInputs() {
    if (document.activeElement !== els.name) els.name.value = state.name;
    els.cols.value = String(state.cols);
    els.rows.value = String(state.rows);
    els.grid.value = String(grid);
    els.angle.value = String(angleSnap);
    els.thickness.value = String(thickness);
    els.toggleReach.checked = showReach;
    els.toggleTank.checked = showTank;
    els.toggleGame.checked = gameView;
    syncColorInputs();
    els.statWalls.textContent = String(state.walls.length);
    els.statSize.textContent = `${state.cols}×${state.rows} 格 · ${state.cols * E.CELL}×${state.rows * E.CELL} px`;
    els.emptyHint.classList.toggle('hidden', state.walls.length > 0 || gameView);
    updateZoneLegend();
    updateZoomLabel();
    syncInspector();
    syncZoneInspector();
    updateHistoryButtons();
  }

  function syncInspector(force = false) {
    const wall = selected >= 0 ? state.walls[selected] : null;
    els.inspector.classList.toggle('hidden', !wall);
    els.hintPanel.classList.toggle('hidden', !!wall || !!selectedZoneRef());
    if (!wall) return;
    const setVal = (el, v) => {
      if (!force && document.activeElement === el) return;
      el.value = String(Math.round(v * 10) / 10);
    };
    setVal(els.cx, wall.cx);
    setVal(els.cy, wall.cy);
    setVal(els.w, wall.hw * 2);
    setVal(els.h, wall.hh * 2);
    setVal(els.angleInput, E.radToDeg(wall.angle));
  }

  function updateHistoryButtons() {
    els.undo.disabled = !history.canUndo;
    els.redo.disabled = !history.canRedo;
  }

  function updateZoomLabel() {
    els.zoomLabel.textContent = `${Math.round(view.scale * 100)}%`;
  }

  function updateCoords(world) {
    if (!world) {
      els.coords.textContent = 'x — · y —';
      return;
    }
    els.coords.textContent = `x ${Math.round(world.x)} · y ${Math.round(world.y)}`;
  }

  // ---------- 校验 ----------
  function currentValidation() {
    return M.validateMapRecord(E.stateToRecord(state, { updatedAt: false }));
  }

  function renderIssues(container, items, kind, limit = 8) {
    container.innerHTML = '';
    const shown = items.slice(0, limit);
    for (const text of shown) {
      const div = document.createElement('div');
      div.className = `ed-issue ${kind}`;
      div.textContent = text;
      container.appendChild(div);
    }
    if (items.length > limit) {
      const div = document.createElement('div');
      div.className = `ed-issue ${kind}`;
      div.textContent = `还有 ${items.length - limit} 条…`;
      container.appendChild(div);
    }
  }

  function updateValidation() {
    const result = currentValidation();
    const size = worldSizeNow();
    const outside = state.walls.filter((wall) => (
      !E.rectFitsWorld(wall, size.width, size.height)
    )).length;

    const errors = result.errors.slice();
    // map-core 的"完全在地图外"提示和上面的越界错误重复，过滤掉。
    // 必须先声明 warnings 再往下追加：下面的出生区容量检查也会 push 提示。
    const warnings = result.warnings.filter((text) => !text.includes('完全在地图外'));
    if (outside > 0) {
      errors.push(`有 ${outside} 面墙超出地图边界，请拖回地图内`);
    }
    // 团队出生区容量：来自最近一次可达计算（只要图里有出生区，即使关闭可达预览也会算）。
    // 区域刚改过、统计还没跟上时先跳过，等 computeReach 完成后会以新数字重新校验。
    const zoneStatsReady = teamStats && teamStatsSignature === zonesSignature();
    if (hasZones() && zoneStatsReady) {
      for (const team of E.TEAM_KEYS) {
        const list = zoneList(team);
        if (list.length === 0) continue;
        const stats = teamStats[team];
        const usable = stats ? stats.usable : 0;
        const name = E.TEAM_NAMES[team];
        if (usable === 0) {
          errors.push(`${name}出生区里没有坦克可以站立的位置`);
        } else if (usable < TEAM_FULL_SIZE) {
          warnings.push(`${name}出生区只能容纳 ${usable} 人（满编 ${TEAM_FULL_SIZE} 人）`);
        }
        if (stats && stats.zonesWithSpace < stats.zones) {
          warnings.push(`${name}有 ${stats.zones - stats.zonesWithSpace} 块出生区完全放不下坦克`);
        }
      }
    }
    const ok = result.ok && outside === 0;

    renderIssues(els.errors, errors, 'error');
    renderIssues(els.warnings, warnings, 'warning');
    if (ok) {
      els.validNote.textContent = warnings.length
        ? '地图合法，可以导出；上面只是提示。'
        : '地图合法，可以导出。';
      els.validNote.className = 'ed-hint';
    } else {
      els.validNote.textContent = '修正上面的错误后才能导出。';
      els.validNote.className = 'ed-hint';
    }
    els.exportBtn.disabled = !ok;
    els.exportBtn.setAttribute('aria-disabled', ok ? 'false' : 'true');
    return { ...result, ok, errors, warnings };
  }

  // ---------- 可达区域 / 出生点预览 ----------
  /**
   * 和服务端 buildCustomMap 完全同一条路径：
   * state → 地图记录 → recordToMaze（含外边界）→ buildPlayableFreeSpace。
   * 这样右侧显示的"可用出生点"就是服务端判断能否开局的数字。
   */
  function computeReach() {
    const token = ++reachToken;
    let freeSpace;
    try {
      const maze = M.recordToMaze(E.stateToRecord(state, { updatedAt: false }));
      freeSpace = M.buildPlayableFreeSpace({
        rects: maze.rects,
        worldW: maze.worldW,
        worldH: maze.worldH,
        radius: TANK_RADIUS,
        minSpots: MAX_PLAYERS,
      });
      if (token !== reachToken) return;

      // 格心候选：和服务端 pickSpawnCells 的过滤条件一致（半径 +1 的余量）。
      // 这整张列表就是"全图随机"的池子，编辑器用小白点把它画出来。
      const spawnCells = [];
      let cellReachable = 0;
      let cellTotal = 0;
      for (let r = 0; r < state.rows; r++) {
        for (let c = 0; c < state.cols; c++) {
          const x = c * E.CELL + E.CELL / 2;
          const y = r * E.CELL + E.CELL / 2;
          cellTotal += 1;
          if (!M.isCircleClear(maze.rects, x, y, TANK_RADIUS + 1)) continue;
          if (!M.isPointReachable(freeSpace, x, y)) continue;
          cellReachable += 1;
          spawnCells.push({ x, y });
        }
      }

      reach = freeSpace;
      reachStats = {
        spots: freeSpace.spots.length,
        step: freeSpace.step,
        cellReachable,
        cellTotal,
        regions: Math.max(0, freeSpace.componentCount - 1),
        spawnCells,
      };
      // 团队出生区容量：和右键"检查"、导出校验共用同一份统计。
      const teamSpawns = E.normalizeTeamSpawns(state.teamSpawns);
      teamStats = M.teamSpawnStats({
        rects: maze.rects,
        freeSpace,
        cols: state.cols,
        rows: state.rows,
        cell: E.CELL,
        tankRadius: TANK_RADIUS,
        teamSpawns,
      });
      teamStatsSignature = JSON.stringify(teamSpawns);
      reachBitmap = makeReachBitmap(freeSpace);
      reachComputing = false;
      updateStats();
      updateValidation();
      render();
    } catch (err) {
      reach = null;
      reachBitmap = null;
      teamStats = null;
      teamStatsSignature = null;
      reachComputing = false;
      updateStats();
      showToast(`可达区域计算失败：${err.message}`);
    }
  }

  function makeReachBitmap(freeSpace) {
    const gw = freeSpace.gw;
    const gh = freeSpace.gh;
    const c = document.createElement('canvas');
    c.width = gw;
    c.height = gh;
    const g = c.getContext('2d');
    if (!g) return null;
    const img = g.createImageData(gw, gh);
    const data = img.data;
    for (let i = 0; i < freeSpace.clear.length; i++) {
      const o = i * 4;
      if (freeSpace.reachable[i]) {
        data[o] = 6; data[o + 1] = 214; data[o + 2] = 160; data[o + 3] = 42;
      } else if (freeSpace.clear[i]) {
        data[o] = 230; data[o + 1] = 57; data[o + 2] = 70; data[o + 3] = 46;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  function scheduleReach(delay = 40) {
    clearTimeout(reachTimer);
    reachTimer = null;
    // 没有出生区时行为不变：关闭可达预览就不算。图上画了出生区时即使预览关闭也要算，
    // 否则"检查"面板和导出校验拿不到每队容量。
    if (!showReach && !hasZones()) {
      reach = null;
      reachBitmap = null;
      teamStats = null;
      teamStatsSignature = null;
      reachComputing = false;
      updateStats();
      render();
      return;
    }
    const wasComputing = reachComputing;
    reachComputing = true;
    if (!wasComputing) updateStats();
    reachTimer = setTimeout(() => {
      reachTimer = null;
      computeReach();
    }, delay);
  }

  function setStatCell(el, text, cls) {
    el.textContent = text;
    el.className = cls;
  }

  function updateTeamStats(zonesActive, computing) {
    const describe = (team) => {
      if (!zonesActive || zoneList(team).length === 0) {
        return { text: '—', cls: 'ed-stat-value' };
      }
      if (computing || !teamStats) return { text: '…', cls: 'ed-stat-value' };
      const usable = teamStats[team] ? teamStats[team].usable : 0;
      return {
        text: String(usable),
        cls: `ed-stat-value${usable === 0 ? ' bad' : usable < TEAM_FULL_SIZE ? ' warn' : ''}`,
      };
    };
    const red = describe('red');
    const blue = describe('blue');
    setStatCell(els.statRed, red.text, red.cls);
    setStatCell(els.statBlue, blue.text, blue.cls);
  }

  function updateStats() {
    const zonesActive = hasZones();
    const computing = reachComputing || (showReach && !reach) || (zonesActive && !teamStats);

    // 右侧文案只跟"可达预览开没开"有关，不因为地图有没有团队出生区而变化。
    if (!showReach) {
      setStatCell(els.statSpots, '—', 'ed-stat-value');
      setStatCell(els.statCells, '—', 'ed-stat-value');
      setStatCell(els.statRegions, '—', 'ed-stat-value');
      els.statStep.textContent = '可达预览已关闭';
      els.spawnStatus.textContent = '打开「可达区域」以检查出生点';
      els.spawnStatus.className = 'ed-spawn-status';
      updateTeamStats(zonesActive, computing);
      return;
    }

    if (computing) {
      els.spawnStatus.textContent = '正在计算可用出生点…';
      els.spawnStatus.className = 'ed-spawn-status';
      if (!reach) {
        setStatCell(els.statSpots, '…', 'ed-stat-value');
        setStatCell(els.statCells, '…', 'ed-stat-value');
        setStatCell(els.statRegions, '…', 'ed-stat-value');
        els.statStep.textContent = '采样网格：计算中';
      }
      updateTeamStats(zonesActive, true);
      return;
    }

    const spots = reachStats.spots;
    const enough = spots >= MAX_PLAYERS;
    setStatCell(
      els.statSpots,
      String(spots),
      `ed-stat-value${spots === 0 ? ' bad' : enough ? '' : ' warn'}`
    );
    setStatCell(
      els.statCells,
      `${reachStats.cellReachable}/${reachStats.cellTotal}`,
      `ed-stat-value${reachStats.cellReachable === 0 ? ' warn' : ''}`
    );
    setStatCell(els.statRegions, String(reachStats.regions), 'ed-stat-value');
    els.statStep.textContent = `采样网格：${reachStats.step}px（与服务端一致）`;

    if (spots === 0) {
      els.spawnStatus.textContent = '没有坦克能站立的空间，服务端会拒绝加载这张图';
      els.spawnStatus.className = 'ed-spawn-status bad';
    } else if (!enough) {
      els.spawnStatus.textContent = `只能容纳 ${spots} 人；10 人局会拒绝开局`;
      els.spawnStatus.className = 'ed-spawn-status warn';
    } else {
      els.spawnStatus.textContent = `可容纳 ${MAX_PLAYERS} 人开局`;
      els.spawnStatus.className = 'ed-spawn-status';
    }
    updateTeamStats(zonesActive, false);
  }

  // ---------- 渲染 ----------
  function render() {
    const rect = els.stage.getBoundingClientRect();
    const cssW = Math.max(1, rect.width);
    const cssH = Math.max(1, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const bw = Math.max(1, Math.round(cssW * dpr));
    const bh = Math.max(1, Math.round(cssH * dpr));
    if (els.canvas.width !== bw || els.canvas.height !== bh) {
      els.canvas.width = bw;
      els.canvas.height = bh;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#071A18';
    ctx.fillRect(0, 0, cssW, cssH);

    labels = [];
    const size = E.worldSize(state);
    ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.ox, dpr * view.oy);
    ctx.fillStyle = state.colors.floor;
    ctx.fillRect(0, 0, size.width, size.height);

    if (!gameView) drawGrid(size);

    const editing = drag && isEditDrag(drag.mode);
    if (showReach && reach && reachBitmap && !editing) drawReach(size);
    if (zonesVisible()) drawTeamSpawns();
    drawWalls();
    if (showReach && reach && !editing) {
      drawSpawnCells();
    }
    drawBorder(size);
    drawGhost();
    if (!gameView) drawSelection();
    if (showTank && cursor) drawTankRef(cursor);

    // 屏幕空间：尺寸标签 / 坦克参考文字
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const label of labels) drawScreenLabel(label);
  }

  function drawGrid(size) {
    const s = view.scale;
    ctx.save();
    ctx.lineWidth = 1 / s;
    ctx.strokeStyle = floorInk(0.09);
    ctx.beginPath();
    for (let x = 0; x <= size.width + 0.01; x += E.CELL) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.height);
    }
    for (let y = 0; y <= size.height + 0.01; y += E.CELL) {
      ctx.moveTo(0, y);
      ctx.lineTo(size.width, y);
    }
    ctx.stroke();

    // 细网格：5px 在整图缩放下可能只有 2–3 个屏幕像素间距。
    // 只要不是密到看不清，就按间距降低透明度画出来，而不是直接不画。
    const spacing = s * grid;
    if (grid > 0 && grid < E.CELL && spacing >= 1.5) {
      const alpha = Math.min(0.05, Math.max(0.014, spacing * 0.0085));
      ctx.strokeStyle = floorInk(alpha.toFixed(3));
      ctx.beginPath();
      for (let x = grid; x < size.width; x += grid) {
        if (x % E.CELL === 0) continue;
        ctx.moveTo(x, 0);
        ctx.lineTo(x, size.height);
      }
      for (let y = grid; y < size.height; y += grid) {
        if (y % E.CELL === 0) continue;
        ctx.moveTo(0, y);
        ctx.lineTo(size.width, y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawReach(size) {
    const step = reach.step;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, size.width, size.height);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    // 采样点代表的是"以该点为中心的一小片净空"，所以整体向左上偏移半个格子，
    // 让最外圈的采样点不会画到地图外面。
    ctx.drawImage(
      reachBitmap,
      -step / 2,
      -step / 2,
      reach.gw * step,
      reach.gh * step
    );
    ctx.restore();
  }

  function drawWalls() {
    const s = view.scale;
    for (const wall of state.walls) {
      ctx.save();
      ctx.translate(wall.cx, wall.cy);
      ctx.rotate(wall.angle);
      ctx.fillStyle = state.colors.wall;
      ctx.fillRect(-wall.hw, -wall.hh, wall.hw * 2, wall.hh * 2);
      if (!gameView) {
        ctx.strokeStyle = contrastInk(state.colors.wall, 0.22);
        ctx.lineWidth = 1 / s;
        ctx.strokeRect(-wall.hw, -wall.hh, wall.hw * 2, wall.hh * 2);
      }
      ctx.restore();
    }
  }

  function drawBorder(size) {
    // 和服务端 WALL_THICK 一致：地图四周的边界墙也是 10px 厚。
    const thick = M.DEFAULT_WALL_THICK;
    ctx.strokeStyle = state.colors.wall;
    ctx.lineWidth = thick;
    ctx.strokeRect(thick / 2, thick / 2, size.width - thick, size.height - thick);
    if (!gameView) {
      ctx.strokeStyle = floorInk(0.28);
      ctx.lineWidth = 1 / view.scale;
      ctx.strokeRect(0, 0, size.width, size.height);
    }
  }

  /** 全部可用出生格心：用小方点铺满整张图，表示随机池子有多大。 */
  function drawSpawnCells() {
    const cells = reachStats.spawnCells;
    if (!cells || cells.length === 0) return;
    const half = 1.3 / view.scale;
    const zonesActive = hasZones();
    const teamSpawns = state.teamSpawns;
    ctx.save();
    for (const c of cells) {
      let fill = floorInk(0.42);
      if (zonesActive) {
        for (const team of E.TEAM_KEYS) {
          if (M.pointInZones(teamSpawns[team], c.x, c.y)) {
            fill = rgbaColor(E.TEAM_COLORS[team], 0.9);
            break;
          }
        }
      }
      ctx.fillStyle = fill;
      ctx.fillRect(c.x - half, c.y - half, half * 2, half * 2);
    }
    ctx.restore();
  }

  /** 团队出生区：半透明色块 + 虚线边框；选中的那块实线加粗并显示尺寸。 */
  function drawTeamSpawns() {
    const s = view.scale;
    for (const team of E.TEAM_KEYS) {
      const list = zoneList(team);
      const color = E.TEAM_COLORS[team];
      for (let i = 0; i < list.length; i++) {
        const zone = list[i];
        const active = selectedZone && selectedZone.team === team && selectedZone.index === i;
        ctx.save();
        ctx.fillStyle = rgbaColor(color, active ? 0.26 : 0.15);
        ctx.fillRect(zone.x, zone.y, zone.w, zone.h);
        ctx.strokeStyle = color;
        ctx.lineWidth = (active ? 2.5 : 1.5) / s;
        if (!active) ctx.setLineDash([6 / s, 4 / s]);
        ctx.strokeRect(zone.x, zone.y, zone.w, zone.h);
        ctx.restore();
        if (zone.w * s > 74 && zone.h * s > 26) {
          labels.push({
            text: `${E.TEAM_NAMES[team]}出生区`,
            x: zone.x + zone.w / 2,
            y: zone.y + zone.h / 2,
            color,
          });
          if (active) {
            labels.push({
              text: `${Math.round(zone.w)} × ${Math.round(zone.h)} px`,
              x: zone.x + zone.w / 2,
              y: zone.y + zone.h / 2 + 26 / s,
              color,
            });
          }
        }
      }
    }
  }

  function drawSelection() {
    if (selected < 0 || selected >= state.walls.length) return;
    const wall = state.walls[selected];
    const s = view.scale;
    const gap = ROTATE_GAP / s;
    ctx.save();
    ctx.translate(wall.cx, wall.cy);
    ctx.rotate(wall.angle);
    ctx.strokeStyle = '#FFD60A';
    ctx.lineWidth = 2 / s;
    ctx.strokeRect(-wall.hw, -wall.hh, wall.hw * 2, wall.hh * 2);
    // 旋转手柄的连接线
    ctx.beginPath();
    ctx.moveTo(0, -wall.hh);
    ctx.lineTo(0, -wall.hh - gap);
    ctx.stroke();
    ctx.restore();

    for (const h of E.handlePoints(wall, gap)) {
      if (h.type === 'rotate') {
        ctx.beginPath();
        ctx.arc(h.x, h.y, 5.5 / s, 0, Math.PI * 2);
        ctx.fillStyle = '#FFD60A';
        ctx.fill();
        ctx.lineWidth = 1.5 / s;
        ctx.strokeStyle = '#06110F';
        ctx.stroke();
      } else {
        const half = HANDLE_SIZE / 2 / s;
        ctx.fillStyle = '#FFD60A';
        ctx.fillRect(h.x - half, h.y - half, half * 2, half * 2);
        ctx.lineWidth = 1.5 / s;
        ctx.strokeStyle = '#06110F';
        ctx.strokeRect(h.x - half, h.y - half, half * 2, half * 2);
      }
    }
  }

  function drawGhost() {
    if (!drag) return;
    if (drag.mode === 'zone-create') {
      drawZoneGhost();
      return;
    }
    if (drag.mode !== 'create') return;
    const s = view.scale;
    const p = drag.preview;
    ctx.save();
    ctx.strokeStyle = '#FFD60A';
    ctx.fillStyle = 'rgba(255, 214, 10, 0.12)';
    ctx.lineWidth = 2 / s;
    ctx.setLineDash([6 / s, 5 / s]);
    if (p) {
      ctx.save();
      ctx.translate(p.cx, p.cy);
      ctx.rotate(p.angle);
      ctx.fillRect(-p.hw, -p.hh, p.hw * 2, p.hh * 2);
      ctx.strokeRect(-p.hw, -p.hh, p.hw * 2, p.hh * 2);
      ctx.restore();
      if (drag.shape === 'rect') {
        labels.push({
          text: `${Math.round(p.hw * 2)} × ${Math.round(p.hh * 2)} px`,
          x: p.cx,
          y: p.cy,
          color: '#FFD60A',
        });
      } else {
        const deg = Math.round(E.radToDeg(p.angle));
        labels.push({
          text: `${Math.round(p.hw * 2)} px · ${deg}°`,
          x: p.cx,
          y: p.cy - (p.hh + 20 / s),
          color: '#FFD60A',
        });
      }
    } else {
      const c = drag.current || drag.start;
      ctx.beginPath();
      ctx.moveTo(c.x - 6 / s, c.y);
      ctx.lineTo(c.x + 6 / s, c.y);
      ctx.moveTo(c.x, c.y - 6 / s);
      ctx.lineTo(c.x, c.y + 6 / s);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawZoneGhost() {
    const s = view.scale;
    const color = E.TEAM_COLORS[drag.team] || E.TEAM_COLORS.red;
    const p = drag.preview;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = rgbaColor(color, 0.18);
    ctx.lineWidth = 2 / s;
    ctx.setLineDash([6 / s, 5 / s]);
    if (p) {
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeRect(p.x, p.y, p.w, p.h);
      labels.push({
        text: `${E.TEAM_NAMES[drag.team]} · ${Math.round(p.w)} × ${Math.round(p.h)} px`,
        x: p.x + p.w / 2,
        y: p.y + p.h / 2,
        color,
      });
    } else {
      const c = drag.current || drag.start;
      ctx.beginPath();
      ctx.moveTo(c.x - 6 / s, c.y);
      ctx.lineTo(c.x + 6 / s, c.y);
      ctx.moveTo(c.x, c.y - 6 / s);
      ctx.lineTo(c.x, c.y + 6 / s);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTankRef(p) {    const s = view.scale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x, p.y, TANK_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = floorInk(0.10);
    ctx.fill();
    ctx.strokeStyle = floorInk(0.55);
    ctx.lineWidth = 1 / s;
    ctx.setLineDash([3 / s, 3 / s]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(p.x - TANK_RADIUS, p.y);
    ctx.lineTo(p.x + TANK_RADIUS, p.y);
    ctx.moveTo(p.x, p.y - TANK_RADIUS);
    ctx.lineTo(p.x, p.y + TANK_RADIUS);
    ctx.strokeStyle = floorInk(0.28);
    ctx.stroke();
    ctx.restore();
  }

  function drawScreenLabel(label) {
    const p = E.worldToScreen(view, label.x, label.y);
    ctx.save();
    ctx.font = '600 11px Inter, system-ui, sans-serif';
    const w = ctx.measureText(label.text).width;
    const boxW = w + 12;
    const boxH = 19;
    ctx.fillStyle = 'rgba(6, 17, 15, 0.88)';
    ctx.strokeStyle = 'rgba(255, 214, 10, 0.55)';
    ctx.lineWidth = 1;
    const x = Math.round(p.x - boxW / 2);
    const y = Math.round(p.y - boxH / 2);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, boxW, boxH, 5);
    else ctx.rect(x, y, boxW, boxH);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = label.color || '#FFD60A';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.text, p.x, p.y + 0.5);
    ctx.restore();
  }

  // ---------- 视图操作 ----------
  function fitView() {
    if (drag) return;
    const rect = els.stage.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    const size = E.worldSize(state);
    view = E.createView(size.width, size.height, rect.width, rect.height, 56);
    updateZoomLabel();
    refreshCursorWorld();
    render();
  }

  function zoomAtScreen(sx, sy, factor) {
    if (drag) return;
    view = E.zoomViewAt(view, sx, sy, factor);
    updateZoomLabel();
    refreshCursorWorld();
    render();
  }

  function zoomAtCenter(factor) {
    const rect = els.stage.getBoundingClientRect();
    zoomAtScreen(rect.width / 2, rect.height / 2, factor);
  }

  // ---------- 状态提交 ----------
  function afterChange() {
    syncInspector();
    syncZoneInspector();
    updateZoneLegend();
    updateHistoryButtons();
    updateValidation();
    els.statWalls.textContent = String(state.walls.length);
    els.statSize.textContent = `${state.cols}×${state.rows} 格 · ${state.cols * E.CELL}×${state.rows * E.CELL} px`;
    els.emptyHint.classList.toggle('hidden', state.walls.length > 0 || gameView);
    scheduleReach();
    scheduleSave();
    render();
  }

  function commit() {
    history.commit(state);
    afterChange();
  }

  function adoptState(next) {
    state = next;
    selected = -1;
    selectedZone = null;
    syncInputs();
    updateValidation();
    scheduleReach();
    scheduleSave();
    render();
  }

  function undo() {
    if (drag) return;
    const prev = history.undo();
    if (!prev) return;
    adoptState(prev);
    showToast('已撤销');
  }

  function redo() {
    if (drag) return;
    const next = history.redo();
    if (!next) return;
    adoptState(next);
    showToast('已重做');
  }

  function selectWall(index) {
    selected = index;
    selectedZone = null;
    syncInspector(true);
    syncZoneInspector(true);
    render();
  }

  function deleteSelected() {
    const zoneRef = selectedZoneRef();
    if (zoneRef) {
      zoneList(zoneRef.team).splice(zoneRef.index, 1);
      afterZoneRemoved(zoneRef.team, zoneRef.index);
      commit();
      showToast(`已删除${E.TEAM_NAMES[zoneRef.team]}出生区`);
      return;
    }
    if (selected < 0 || selected >= state.walls.length) return;
    state.walls.splice(selected, 1);
    selected = -1;
    commit();
    showToast('已删除墙体');
  }

  function duplicateSelected() {
    if (selected < 0 || selected >= state.walls.length) return;
    const offset = Math.max(grid || 20, 10);
    const size = worldSizeNow();
    const copy = E.clampRectToWorld(
      E.duplicateWall(state.walls[selected], offset, offset),
      size.width,
      size.height
    );
    if (!copy) {
      showToast('墙体超出地图边界，先把它拖回地图内');
      return;
    }
    state.walls.push(copy);
    selected = state.walls.length - 1;
    commit();
    showToast('已复制墙体');
  }

  function updateSelected(mutator) {
    if (selected < 0 || selected >= state.walls.length) return;
    state.walls[selected] = mutator(state.walls[selected]);
    commit();
  }

  /**
   * 改地图尺寸。缩小地图时保留当前视图，让越界的墙仍然看得见，
   * 可以拖回来；只有在放大时才自动适应窗口。
   */
  function applyMapSize(cols, rows) {
    if (!Number.isFinite(cols) || !Number.isFinite(rows)) return;
    const prev = worldSizeNow();
    state.cols = clampNum(Math.round(cols), E.MIN_COLS, E.MAX_COLS);
    state.rows = clampNum(Math.round(rows), E.MIN_ROWS, E.MAX_ROWS);
    els.cols.value = String(state.cols);
    els.rows.value = String(state.rows);
    commit();
    const next = worldSizeNow();
    if (next.width >= prev.width && next.height >= prev.height) fitView();
    else render();
  }

  /**
   * 属性面板改几何：先尝试平移回地图内，再检查是否放得下。
   * 放不下（墙比地图还大 / 旋转后越界）就拒绝并恢复输入框。
   */
  function applySelectedRect(candidate, message) {
    const current = selected >= 0 ? state.walls[selected] : null;
    if (!candidate || !current) {
      syncInspector(true);
      if (message) showToast(message);
      return false;
    }
    const size = worldSizeNow();
    const wasInside = E.rectFitsWorld(current, size.width, size.height);
    let adjusted = candidate;
    if (!E.rectFitsWorld(adjusted, size.width, size.height)) {
      // 原本就在地图内的墙：越界就拒绝（不偷偷挪位置）。
      // 原本就在地图外的墙（旧草稿/导入）：允许通过改属性把它拉回来。
      adjusted = wasInside ? null : E.clampRectToWorld(adjusted, size.width, size.height);
    }
    if (!adjusted || !E.rectFitsWorld(adjusted, size.width, size.height)) {
      syncInspector(true);
      if (message) showToast(message);
      return false;
    }
    updateSelected(() => adjusted);
    return true;
  }

  /**
   * 属性面板改出生区：宽高至少 16px；x/y 越界直接拒绝并恢复输入框，
   * 和墙体属性面板的行为保持一致（不偷偷挪位置）。
   */
  function applyZoneField(field, value) {
    const ref = selectedZoneRef();
    if (!ref) return;
    if (!Number.isFinite(value)) {
      syncZoneInspector(true);
      return;
    }
    const zone = ref.zone;
    let candidate;
    if (field === 'x') candidate = E.setZoneRect(zone, value, zone.y, zone.w, zone.h);
    else if (field === 'y') candidate = E.setZoneRect(zone, zone.x, value, zone.w, zone.h);
    else if (field === 'w') candidate = E.setZoneRect(zone, zone.x, zone.y, value, zone.h);
    else candidate = E.setZoneRect(zone, zone.x, zone.y, zone.w, value);
    const size = worldSizeNow();
    if (!candidate || !E.zoneFitsWorld(candidate, size.width, size.height)) {
      syncZoneInspector(true);
      showToast('出生区必须在地图内');
      return;
    }
    zoneList(ref.team)[ref.index] = candidate;
    selectedZone = { team: ref.team, index: ref.index };
    commit();
  }

  // ---------- 草稿 ----------
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveDraft();
    }, 500);
    updateSaveStatus();
  }

  function saveDraft() {
    try {
      const payload = {
        version: 1,
        record: E.stateToRecord(state, { updatedAt: false }),
        settings: { tool, grid, angleSnap, thickness, showTank, gameView, zoneTeam },
        savedAt: Date.now(),
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
      savedAt = payload.savedAt;
      updateSaveStatus();
    } catch (err) {
      updateSaveStatus('草稿保存失败：浏览器存储不可用');
      els.saveStatus.className = 'ed-save-status error';
    }
  }

  function updateSaveStatus(message) {
    if (message) {
      els.saveStatus.textContent = message;
      els.saveStatus.className = 'ed-save-status error';
      return;
    }
    if (saveTimer) {
      els.saveStatus.textContent = '正在保存草稿…';
      els.saveStatus.className = 'ed-save-status pending';
      return;
    }
    if (savedAt) {
      els.saveStatus.textContent = `草稿已保存 · ${formatTime(savedAt)}`;
      els.saveStatus.className = 'ed-save-status';
      return;
    }
    els.saveStatus.textContent = '草稿会自动保存在本机浏览器';
    els.saveStatus.className = 'ed-save-status';
  }

  function readDraft() {
    let raw;
    try {
      raw = localStorage.getItem(DRAFT_KEY);
    } catch (err) {
      return null;
    }
    if (!raw) return null;
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      return null;
    }
    if (!data || !data.record) return null;
    const result = M.validateMapRecord(data.record);
    if (result.ok) {
      return {
        state: E.recordToState(result.map),
        settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
        savedAt: Number(data.savedAt) || 0,
      };
    }
    // 草稿可能只是名称被清空（非结构性错误），此时仍然恢复几何，
    // 让用户自己修名称；否则一次误删名称就会丢整张图。
    const relaxed = E.recordToState(data.record);
    if (!relaxed) return null;
    const colsOk = Number.isInteger(relaxed.cols)
      && relaxed.cols >= E.MIN_COLS && relaxed.cols <= E.MAX_COLS;
    const rowsOk = Number.isInteger(relaxed.rows)
      && relaxed.rows >= E.MIN_ROWS && relaxed.rows <= E.MAX_ROWS;
    if (!colsOk || !rowsOk) return null;
    return {
      state: relaxed,
      settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
      savedAt: Number(data.savedAt) || 0,
    };
  }

  function applySettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    if (E.GRID_OPTIONS.includes(settings.grid)) grid = settings.grid;
    if (E.ANGLE_OPTIONS.includes(settings.angleSnap)) angleSnap = settings.angleSnap;
    if (Number.isFinite(settings.thickness)) {
      thickness = clampNum(settings.thickness, E.MIN_THICKNESS, E.MAX_THICKNESS);
    }
    // 恢复上次使用的工具；没有草稿或字段非法时才保持默认的「选择」。
    if (settings.tool === 'select' || settings.tool === 'rect'
      || settings.tool === 'wall' || settings.tool === 'zone'
      || settings.tool === 'eraser' || settings.tool === 'pan') {
      tool = settings.tool;
    }
    if (typeof settings.showTank === 'boolean') showTank = settings.showTank;
    if (typeof settings.gameView === 'boolean') gameView = settings.gameView;
    if (E.TEAM_KEYS.includes(settings.zoneTeam)) zoneTeam = settings.zoneTeam;
    updateToolButtons();
  }

  // ---------- 工具 ----------
  function updateToolButtons() {
    document.querySelectorAll('.ed-tool').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tool === tool);
    });
    els.thicknessField.classList.toggle('hidden', tool !== 'wall');
    els.zoneOptions.classList.toggle('hidden', tool !== 'zone');
    updateZoneLegend();
    if (!drag) updateCursor();
  }

  function setTool(next) {
    if (drag) return;
    tool = next;
    updateToolButtons();
    render();
  }

  function updateCursor() {
    if (drag && drag.mode === 'pan') {
      els.canvas.style.cursor = 'grabbing';
      return;
    }
    if (spaceDown || tool === 'pan') {
      els.canvas.style.cursor = 'grab';
      return;
    }
    if (tool === 'select') {
      els.canvas.style.cursor = 'default';
      return;
    }
    els.canvas.style.cursor = tool === 'eraser' ? 'pointer' : 'crosshair';
  }

  // ---------- 指针交互 ----------
  function pointerInfo(e) {
    const rect = els.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    return { screen: { x: sx, y: sy }, world: E.screenToWorld(view, sx, sy) };
  }

  function setCursorAt(screen) {
    cursorScreen = screen;
    cursor = E.screenToWorld(view, screen.x, screen.y);
    updateCoords(cursor);
  }

  function refreshCursorWorld() {
    if (cursorScreen) setCursorAt(cursorScreen);
  }

  function isEditDrag(mode) {
    return mode === 'create' || mode === 'move' || mode === 'resize' || mode === 'rotate'
      || mode === 'zone-create' || mode === 'zone-move';
  }

  // 删除一块出生区后，修正选中下标（同一队后面的区域会整体前移）。
  function afterZoneRemoved(team, index) {
    if (!selectedZone || selectedZone.team !== team) return;
    if (selectedZone.index === index) selectedZone = null;
    else if (selectedZone.index > index) selectedZone.index -= 1;
  }

  function onPointerDown(e) {
    if (drag) return;
    const info = pointerInfo(e);
    setCursorAt(info.screen);

    // 中键 / 空格 / 抓手：平移
    if (e.button === 1 || spaceDown || tool === 'pan') {
      e.preventDefault();
      drag = {
        mode: 'pan',
        pointerId: e.pointerId,
        startScreen: info.screen,
        startView: { ...view },
      };
      capturePointer(e);
      updateCursor();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();

    // 画布外围的深色留白不属于地图：从这里按下不开始画墙/画区域，
    // 避免一不小心把墙或出生区放到地图外面。
    if ((tool === 'rect' || tool === 'wall' || tool === 'zone') && !isInsideWorld(info.world)) return;

    capturePointer(e);

    if (tool === 'eraser') {
      const idx = E.findWallIndex(state.walls, info.world.x, info.world.y, 6 / view.scale);
      if (idx >= 0) {
        state.walls.splice(idx, 1);
        if (selected === idx) selected = -1;
        else if (selected > idx) selected -= 1;
        commit();
        showToast('已删除墙体');
        return;
      }
      // 没有点到墙时再判断出生区；区域永远画在墙下面，和视觉层次一致。
      const zoneHit = E.findZoneAt(state.teamSpawns, info.world.x, info.world.y, 6 / view.scale);
      if (zoneHit) {
        state.teamSpawns[zoneHit.team].splice(zoneHit.index, 1);
        afterZoneRemoved(zoneHit.team, zoneHit.index);
        commit();
        showToast(`已删除${E.TEAM_NAMES[zoneHit.team]}出生区`);
      }
      return;
    }

    if (tool === 'zone') {
      const hit = E.findZoneAt(state.teamSpawns, info.world.x, info.world.y, 6 / view.scale);
      selected = -1;
      if (hit) {
        // 拖动已有区域：按住哪块就拖哪块，不改它的队伍归属。
        selectedZone = { team: hit.team, index: hit.index };
        drag = {
          mode: 'zone-move',
          pointerId: e.pointerId,
          team: hit.team,
          index: hit.index,
          startWorld: info.world,
          original: E.cloneZone(hit.zone),
          moved: false,
        };
      } else {
        const size = worldSizeNow();
        const snapped = E.snapPoint(info.world.x, info.world.y, effectiveGrid());
        const start = {
          x: clampNum(snapped.x, 0, size.width),
          y: clampNum(snapped.y, 0, size.height),
        };
        selectedZone = null;
        drag = {
          mode: 'zone-create',
          pointerId: e.pointerId,
          team: zoneTeam,
          start,
          current: start,
          preview: null,
          moved: false,
        };
      }
      syncInspector(true);
      syncZoneInspector(true);
      updateCursor();
      render();
      return;
    }

    if (tool === 'rect' || tool === 'wall') {
      const size = worldSizeNow();
      let start = E.snapPoint(info.world.x, info.world.y, effectiveGrid());
      if (tool === 'wall') {
        // 墙段有厚度，起点按半厚度内缩，保证整面墙都在地图内。
        const inset = Math.min(thickness / 2, size.width / 2, size.height / 2);
        start = {
          x: clampNum(start.x, inset, size.width - inset),
          y: clampNum(start.y, inset, size.height - inset),
        };
      } else {
        start = {
          x: clampNum(start.x, 0, size.width),
          y: clampNum(start.y, 0, size.height),
        };
      }
      drag = {
        mode: 'create',
        shape: tool,
        pointerId: e.pointerId,
        start,
        current: start,
        preview: null,
        moved: false,
      };
      updateCursor();
      render();
      return;
    }

    // 选择工具
    const pad = 6 / view.scale;
    if (selected >= 0 && selected < state.walls.length) {
      const wall = state.walls[selected];
      const handle = E.hitTestHandle(
        wall,
        info.world.x,
        info.world.y,
        HANDLE_HIT / view.scale,
        ROTATE_GAP / view.scale
      );
      if (handle === 'rotate') {
        drag = {
          mode: 'rotate',
          pointerId: e.pointerId,
          index: selected,
          original: E.cloneWall(wall),
        };
        return;
      }
      if (handle) {
        drag = {
          mode: 'resize',
          pointerId: e.pointerId,
          index: selected,
          handle,
          original: E.cloneWall(wall),
        };
        return;
      }
    }

    const idx = E.findWallIndex(state.walls, info.world.x, info.world.y, pad);
    if (idx >= 0) {
      selectWall(idx);
      drag = {
        mode: 'move',
        pointerId: e.pointerId,
        index: idx,
        startWorld: info.world,
        original: E.cloneWall(state.walls[idx]),
        moved: false,
      };
      updateCursorForHover();
      render();
      return;
    }

    // 空白处压着出生区：选中并允许直接拖动。
    const zoneHit = E.findZoneAt(state.teamSpawns, info.world.x, info.world.y, pad);
    if (zoneHit) {
      selected = -1;
      selectedZone = { team: zoneHit.team, index: zoneHit.index };
      drag = {
        mode: 'zone-move',
        pointerId: e.pointerId,
        team: zoneHit.team,
        index: zoneHit.index,
        startWorld: info.world,
        original: E.cloneZone(zoneHit.zone),
        moved: false,
      };
      syncInspector(true);
      syncZoneInspector(true);
      updateCursorForHover();
      render();
      return;
    }

    // 空白：先按"可能平移"处理，松手没动就取消选择。
    drag = {
      mode: 'maybe-pan',
      pointerId: e.pointerId,
      startScreen: info.screen,
      startView: { ...view },
      moved: false,
    };
  }

  function onPointerMove(e) {
    const info = pointerInfo(e);
    setCursorAt(info.screen);

    if (!drag) {
      if (showTank) render();
      updateCursorForHover();
      return;
    }
    if (drag.pointerId !== e.pointerId) return;

    if (drag.mode === 'pan') {
      const dx = info.screen.x - drag.startScreen.x;
      const dy = info.screen.y - drag.startScreen.y;
      view = { scale: drag.startView.scale, ox: drag.startView.ox + dx, oy: drag.startView.oy + dy };
      updateZoomLabel();
      refreshCursorWorld();
      render();
      return;
    }

    if (drag.mode === 'maybe-pan') {
      const dx = info.screen.x - drag.startScreen.x;
      const dy = info.screen.y - drag.startScreen.y;
      if (!drag.moved && Math.hypot(dx, dy) > 3) {
        drag.moved = true;
        drag.mode = 'pan';
        updateCursor();
      }
      if (drag.moved) {
        view = { scale: drag.startView.scale, ox: drag.startView.ox + dx, oy: drag.startView.oy + dy };
        updateZoomLabel();
        render();
      }
      return;
    }

    if (drag.mode === 'create') {
      drag.moved = true;
      const size = worldSizeNow();
      if (drag.shape === 'rect') {
        let end = E.snapPoint(info.world.x, info.world.y, effectiveGrid());
        end = {
          x: clampNum(end.x, 0, size.width),
          y: clampNum(end.y, 0, size.height),
        };
        drag.current = end;
        drag.preview = E.makeRect(drag.start, end);
      } else {
        const end = wallEndPoint(drag.start, info.world, size);
        drag.current = end;
        drag.preview = E.makeSegment(drag.start, end, thickness);
      }
      render();
      scheduleReach(200);
      return;
    }

    if (drag.mode === 'zone-create') {
      drag.moved = true;
      const size = worldSizeNow();
      const snapped = E.snapPoint(info.world.x, info.world.y, effectiveGrid());
      drag.current = {
        x: clampNum(snapped.x, 0, size.width),
        y: clampNum(snapped.y, 0, size.height),
      };
      drag.preview = E.makeZone(drag.start, drag.current, 0);
      render();
      return;
    }

    if (drag.mode === 'zone-move') {
      const dx = info.world.x - drag.startWorld.x;
      const dy = info.world.y - drag.startWorld.y;
      if (!drag.moved && Math.hypot(dx, dy) * view.scale > 2) drag.moved = true;
      const delta = E.snapMoveDelta(dx, dy, effectiveGrid());
      const size = worldSizeNow();
      const candidate = E.clampZoneToWorld(
        {
          ...drag.original,
          x: drag.original.x + delta.dx,
          y: drag.original.y + delta.dy,
        },
        size.width,
        size.height
      );
      if (candidate) state.teamSpawns[drag.team][drag.index] = candidate;
      syncZoneInspector();
      render();
      return;
    }

    if (drag.mode === 'move') {
      const dx = info.world.x - drag.startWorld.x;
      const dy = info.world.y - drag.startWorld.y;
      if (!drag.moved && Math.hypot(dx, dy) * view.scale > 2) drag.moved = true;
      const delta = E.snapMoveDelta(dx, dy, effectiveGrid());
      const size = worldSizeNow();
      const candidate = E.clampRectToWorld(
        {
          ...drag.original,
          cx: drag.original.cx + delta.dx,
          cy: drag.original.cy + delta.dy,
        },
        size.width,
        size.height
      );
      if (candidate) state.walls[drag.index] = candidate;
      syncInspector();
      render();
      scheduleReach(200);
      return;
    }

    if (drag.mode === 'resize') {
      drag.moved = true;
      const g = effectiveGrid();
      const p = g > 0 ? E.snapPoint(info.world.x, info.world.y, g) : info.world;
      const size = worldSizeNow();
      const wasInside = E.rectFitsWorld(drag.original, size.width, size.height);
      let candidate = E.resizeRect(drag.original, drag.handle, p.x, p.y);
      if (!E.rectFitsWorld(candidate, size.width, size.height)) {
        // 正常墙越界时手柄停住；原本就在地图外的墙允许通过缩小把它拉回来。
        candidate = wasInside ? null : E.clampRectToWorld(candidate, size.width, size.height);
      }
      if (candidate && E.rectFitsWorld(candidate, size.width, size.height)) {
        state.walls[drag.index] = candidate;
        syncInspector();
      }
      render();
      scheduleReach(200);
      return;
    }

    if (drag.mode === 'rotate') {
      drag.moved = true;
      const snapping = !snapBypass() && angleSnap > 0;
      const angle = E.rotateToPoint(
        drag.original,
        info.world.x,
        info.world.y,
        angleSnap,
        snapping
      );
      const size = worldSizeNow();
      const wasInside = E.rectFitsWorld(drag.original, size.width, size.height);
      let candidate = { ...drag.original, angle };
      if (!E.rectFitsWorld(candidate, size.width, size.height)) {
        candidate = wasInside ? null : E.clampRectToWorld(candidate, size.width, size.height);
      }
      if (candidate && E.rectFitsWorld(candidate, size.width, size.height)) {
        state.walls[drag.index] = candidate;
        syncInspector();
      }
      const shownAngle = state.walls[drag.index].angle;
      labels = [];
      render();
      // 角度标签画在指针旁边（屏幕空间）
      labels.push({
        text: `${Math.round(E.radToDeg(shownAngle))}°`,
        x: info.world.x,
        y: info.world.y - 22 / view.scale,
        color: '#FFD60A',
      });
      drawLabelsOnly();
      scheduleReach(200);
    }
  }

  function drawLabelsOnly() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const label of labels) drawScreenLabel(label);
  }

  function onPointerUp(e) {
    if (!drag) return;
    if (drag.pointerId !== e.pointerId) return;
    releasePointer(e);

    const finished = drag;
    drag = null;

    if (finished.mode === 'pan' || finished.mode === 'maybe-pan') {
      if (finished.mode === 'maybe-pan' && !finished.moved) {
        selected = -1;
        selectedZone = null;
        syncInspector(true);
        syncZoneInspector(true);
      }
      updateCursor();
      render();
      return;
    }

    if (finished.mode === 'zone-create') {
      const size = worldSizeNow();
      let zone = E.makeZone(finished.start, finished.current, E.MIN_ZONE_SIZE);
      if (zone) zone = E.clampZoneToWorld(zone, size.width, size.height);
      const list = zoneList(finished.team);
      if (!zone || !E.zoneFitsWorld(zone, size.width, size.height)) {
        if (finished.preview) showToast(`出生区至少 ${E.MIN_ZONE_SIZE}×${E.MIN_ZONE_SIZE} px`);
        scheduleReach(0);
        render();
      } else if (list.length >= E.MAX_ZONES_PER_TEAM) {
        showToast(`${E.TEAM_NAMES[finished.team]}最多 ${E.MAX_ZONES_PER_TEAM} 块出生区`);
        scheduleReach(0);
        render();
      } else {
        list.push(zone);
        selectedZone = { team: finished.team, index: list.length - 1 };
        commit();
        showToast(`已添加${E.TEAM_NAMES[finished.team]}出生区`);
      }
      updateCursor();
      return;
    }

    if (finished.mode === 'zone-move') {
      const current = zoneList(finished.team)[finished.index];
      const changed = JSON.stringify(current) !== JSON.stringify(finished.original);
      if (changed) {
        commit();
      } else {
        syncZoneInspector(true);
        scheduleReach(0);
        render();
      }
      updateCursor();
      return;
    }

    if (finished.mode === 'create') {
      let wall = finished.preview;
      const size = worldSizeNow();
      // 没有拖出面积时：矩形工具放一个 1 格实心块；墙段工具要求真的拖出一段。
      if (!wall && finished.shape === 'rect') {
        wall = E.makeBlock(finished.start.x, finished.start.y, E.CELL);
      }
      if (wall) wall = E.clampRectToWorld(wall, size.width, size.height);
      if (wall && E.rectFitsWorld(wall, size.width, size.height)) {
        state.walls.push(wall);
        selected = state.walls.length - 1;
        commit();
        showToast(finished.shape === 'rect' ? '已添加矩形' : '已添加墙段');
      } else {
        if (finished.preview) showToast('墙体必须在地图内');
        scheduleReach(0);
        render();
      }
      updateCursor();
      return;
    }

    if (finished.mode === 'move' || finished.mode === 'resize' || finished.mode === 'rotate') {
      const current = state.walls[finished.index];
      const changed = JSON.stringify(current) !== JSON.stringify(finished.original);
      if (changed) commit();
      else {
        syncInspector(true);
        scheduleReach(0);
        render();
      }
    }
    updateCursor();
  }

  function onPointerCancel(e) {
    if (!drag || drag.pointerId !== e.pointerId) return;
    releasePointer(e);
    // 取消拖拽：视图/墙体恢复到拖拽前的状态（不写历史）。
    if (drag.mode === 'pan' || drag.mode === 'maybe-pan') {
      view = drag.startView;
      updateZoomLabel();
    } else if (drag.mode === 'zone-move') {
      state.teamSpawns[drag.team][drag.index] = drag.original;
    } else if (drag.index != null && drag.original) {
      state.walls[drag.index] = drag.original;
    }
    drag = null;
    refreshCursorWorld();
    syncInspector(true);
    syncZoneInspector(true);
    scheduleReach(0);
    updateCursor();
    render();
  }

  function capturePointer(e) {
    try { els.canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
  }

  function releasePointer(e) {
    try { els.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
  }

  // 墙段终点：先按角度吸附，再把长度裁到地图内（墙有厚度，按半厚度内缩的盒子计算），
  // 最后把长度吸附到网格。这样拖到地图边缘时墙会停在边上，而不是整面墙被平移。
  function wallEndPoint(start, world, size) {
    const dx = world.x - start.x;
    const dy = world.y - start.y;
    let angle = Math.atan2(dy, dx);
    if (!snapBypass() && angleSnap > 0) angle = E.snapAngle(angle, angleSnap, true);

    const hh = thickness / 2;
    const maxLen = E.boxRayLength(
      start.x,
      start.y,
      angle,
      hh,
      hh,
      size.width - hh,
      size.height - hh
    );
    let length = Math.min(Math.hypot(dx, dy), maxLen);

    if (!snapBypass() && grid > 0) {
      const snapped = Math.round(length / grid) * grid;
      // 吸附后不能越过地图边界；越过就退到边界内的最后一个网格点。
      length = snapped <= maxLen ? snapped : Math.floor(maxLen / grid) * grid;
      if (length < 0) length = 0;
    }

    return {
      x: start.x + Math.cos(angle) * length,
      y: start.y + Math.sin(angle) * length,
    };
  }

  const HANDLE_CURSORS = {
    n: 'ns-resize',
    s: 'ns-resize',
    e: 'ew-resize',
    w: 'ew-resize',
    ne: 'nesw-resize',
    sw: 'nesw-resize',
    nw: 'nwse-resize',
    se: 'nwse-resize',
    rotate: 'grab',
  };

  function updateCursorForHover() {
    if (drag) return;
    if (spaceDown || tool === 'pan') {
      els.canvas.style.cursor = 'grab';
      return;
    }
    if (tool === 'select' && cursor) {
      if (selected >= 0 && selected < state.walls.length) {
        const handle = E.hitTestHandle(
          state.walls[selected],
          cursor.x,
          cursor.y,
          HANDLE_HIT / view.scale,
          ROTATE_GAP / view.scale
        );
        if (handle) {
          els.canvas.style.cursor = HANDLE_CURSORS[handle] || 'pointer';
          return;
        }
      }
      const idx = E.findWallIndex(state.walls, cursor.x, cursor.y, 6 / view.scale);
      if (idx >= 0) {
        els.canvas.style.cursor = 'move';
        return;
      }
      // 墙体优先；空白处如果压着出生区，也允许拖动。
      const zone = E.findZoneAt(state.teamSpawns, cursor.x, cursor.y, 6 / view.scale);
      els.canvas.style.cursor = zone ? 'move' : 'default';
      return;
    }
    if (tool === 'zone' && cursor) {
      const zone = E.findZoneAt(state.teamSpawns, cursor.x, cursor.y, 6 / view.scale);
      els.canvas.style.cursor = zone ? 'move' : 'crosshair';
      return;
    }
    updateCursor();
  }

  function onWheel(e) {
    e.preventDefault();
    const info = pointerInfo(e);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
    const factor = Math.exp(-e.deltaY * unit * 0.0015);
    zoomAtScreen(info.screen.x, info.screen.y, factor);
  }

  // ---------- 键盘 ----------
  function onKeyDown(e) {
    if (e.key === 'Escape') {
      if (isTypingTarget(e.target)) {
        e.target.blur();
        return;
      }
      if (openModalEl) {
        closeModal();
        return;
      }
      if (drag) {
        if (drag.mode === 'pan' || drag.mode === 'maybe-pan') {
          view = drag.startView;
          updateZoomLabel();
        } else if (drag.mode === 'zone-move') {
          state.teamSpawns[drag.team][drag.index] = drag.original;
        } else if (drag.index != null && drag.original) {
          state.walls[drag.index] = drag.original;
        }
        drag = null;
        syncInspector(true);
        syncZoneInspector(true);
        scheduleReach(0);
        render();
        return;
      }
      if (selected >= 0 || selectedZone) {
        selected = -1;
        selectedZone = null;
        syncInspector(true);
        syncZoneInspector(true);
        render();
      }
      return;
    }

    if (isTypingTarget(e.target)) return;
    // 弹窗打开时只响应 Esc（上面已处理），避免在弹窗后面误改地图。
    if (openModalEl) return;

    if (e.key === 'Alt') {
      altDown = true;
      return;
    }
    if (e.code === 'Space' || e.key === ' ') {
      if (!spaceDown) {
        spaceDown = true;
        updateCursor();
      }
      e.preventDefault();
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && key === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (mod && key === 'd') {
      e.preventDefault();
      duplicateSelected();
      return;
    }
    if (mod && key === 's') {
      e.preventDefault();
      openExport();
      return;
    }
    if (mod) return;

    if (key === 'v') { setTool('select'); return; }
    if (key === 'r') { setTool('rect'); return; }
    if (key === 'w') { setTool('wall'); return; }
    if (key === 's') { setTool('zone'); return; }
    if (key === 'e') { setTool('eraser'); return; }
    if (key === 'h') { setTool('pan'); return; }
    if (key === 'f') { fitView(); return; }
    if (key === '?') { openModal(els.modalHelp); return; }
    if (key === '=' || key === '+') { zoomAtCenter(ZOOM_STEP); return; }
    if (key === '-' || key === '_') { zoomAtCenter(1 / ZOOM_STEP); return; }

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteSelected();
      return;
    }
    if (e.key === '0') {
      if (selected < 0 || selected >= state.walls.length) return;
      const size = worldSizeNow();
      const wall = state.walls[selected];
      const candidate = { ...wall, angle: 0 };
      if (!E.rectFitsWorld(candidate, size.width, size.height)) {
        showToast('旋转后会超出地图边界');
        return;
      }
      updateSelected(() => candidate);
      return;
    }
    if (e.key === '[' || e.key === ']') {
      if (selected < 0) return;
      const stepDeg = e.shiftKey ? 15 : (angleSnap || 1);
      const delta = E.degToRad((e.key === ']' ? 1 : -1) * stepDeg);
      const size = worldSizeNow();
      updateSelected((wall) => {
        const candidate = E.rotateBy(wall, delta);
        return E.rectFitsWorld(candidate, size.width, size.height) ? candidate : wall;
      });
      return;
    }
    if (e.key.startsWith('Arrow')) {
      const step = e.shiftKey ? Math.max(grid || 20, 1) : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const size = worldSizeNow();
      const zoneRef = selectedZoneRef();
      if (zoneRef) {
        e.preventDefault();
        const candidate = E.clampZoneToWorld(
          { ...zoneRef.zone, x: zoneRef.zone.x + dx, y: zoneRef.zone.y + dy },
          size.width,
          size.height
        );
        if (candidate) {
          zoneList(zoneRef.team)[zoneRef.index] = candidate;
          commit();
        }
        return;
      }
      if (selected < 0) return;
      e.preventDefault();
      updateSelected((wall) => E.clampRectToWorld(
        { ...wall, cx: wall.cx + dx, cy: wall.cy + dy },
        size.width,
        size.height
      ) || wall);
    }
  }

  function onKeyUp(e) {
    if (e.key === 'Alt') {
      altDown = false;
      updateCursorForHover();
      return;
    }
    if (e.code === 'Space' || e.key === ' ') {
      spaceDown = false;
      updateCursorForHover();
    }
  }

  // ---------- 导入 ----------
  function showImportError(message) {
    els.importError.textContent = message || '';
  }

  function importJsonText(text) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      showImportError(`JSON 解析失败：${err.message}`);
      return false;
    }
    const result = M.validateMapRecord(raw);
    if (!result.ok) {
      showImportError(result.errors.join('\n'));
      return false;
    }
    state = E.recordToState(result.map);
    selected = -1;
    selectedZone = null;
    history.reset(state);
    showImportError('');
    els.importText.value = '';
    els.importFile.value = '';
    closeModal();
    syncInputs();
    updateValidation();
    fitView();
    scheduleReach();
    saveDraft();
    showToast(`已导入「${state.name}」`);
    return true;
  }

  function importFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      els.importText.value = text;
      importJsonText(text);
    };
    reader.onerror = () => showImportError('文件读取失败');
    reader.readAsText(file);
  }

  // ---------- 导出 ----------
  function openExport() {
    // 出生区刚改过时，先同步重算一次容量，避免在防抖窗口内导出还没检查过的图。
    if (hasZones() && teamStatsSignature !== zonesSignature()) {
      clearTimeout(reachTimer);
      reachTimer = null;
      computeReach();
    }
    const result = updateValidation();
    if (!result.ok) {
      showToast('地图还有校验错误，先修正再导出');
      return;
    }
    const record = {
      ...result.map,
      updatedAt: new Date().toISOString(),
    };
    els.exportText.value = JSON.stringify(record, null, 2);
    openModal(els.modalExport);
  }

  function safeFileName() {
    const base = String(state.name || 'map').trim()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40);
    return `${base || 'map'}.json`;
  }

  function downloadExport() {
    const text = els.exportText.value;
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const name = safeFileName();
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已下载 ${name}`);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) { /* 回退到 execCommand */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  // ---------- 事件绑定 ----------
  function bindEvents() {
    // 工具
    document.querySelectorAll('.ed-tool').forEach((btn) => {
      btn.addEventListener('click', () => setTool(btn.dataset.tool));
    });
    // 出生区队伍切换
    document.querySelectorAll('.ed-team-chip').forEach((btn) => {
      btn.addEventListener('click', () => setZoneTeam(btn.dataset.team));
    });
    els.zonesClear.addEventListener('click', () => {
      if (!hasZones()) {
        showToast('还没有出生区');
        return;
      }
      const total = zoneList('red').length + zoneList('blue').length;
      const ok = window.confirm(`确定清空全部 ${total} 块出生区？可以用 Ctrl+Z 撤销。`);
      if (!ok) return;
      state.teamSpawns = { red: [], blue: [] };
      selectedZone = null;
      commit();
      showToast('已清空出生区，可用 Ctrl+Z 撤销');
    });

    // 撤销 / 重做 / 导入 / 导出 / 帮助
    els.undo.addEventListener('click', undo);
    els.redo.addEventListener('click', redo);
    els.importBtn.addEventListener('click', () => {
      showImportError('');
      openModal(els.modalImport);
    });
    els.exportBtn.addEventListener('click', openExport);
    els.helpBtn.addEventListener('click', () => openModal(els.modalHelp));

    // 名称：输入时立即更新状态，失焦时才记一步历史。
    els.name.addEventListener('input', () => {
      state.name = els.name.value;
      updateValidation();
      scheduleSave();
    });
    els.name.addEventListener('change', () => {
      state.name = els.name.value;
      history.commit(state);
      updateHistoryButtons();
      updateValidation();
      scheduleSave();
    });

    // 吸附 / 粗细
    els.grid.addEventListener('change', () => {
      grid = Number(els.grid.value);
      scheduleSave();
      render();
    });
    els.angle.addEventListener('change', () => {
      angleSnap = Number(els.angle.value);
      scheduleSave();
    });
    els.thickness.addEventListener('change', () => {
      thickness = clampNum(Number(els.thickness.value) || E.DEFAULT_THICKNESS, E.MIN_THICKNESS, E.MAX_THICKNESS);
      els.thickness.value = String(thickness);
      scheduleSave();
    });

    // 地图尺寸
    els.cols.addEventListener('change', () => {
      applyMapSize(Number(els.cols.value), state.rows);
    });
    els.rows.addEventListener('change', () => {
      applyMapSize(state.cols, Number(els.rows.value));
    });
    els.presetRow.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset]');
      if (!btn) return;
      const preset = E.SIZE_PRESETS.find((p) => p.key === btn.dataset.preset);
      if (!preset) return;
      applyMapSize(preset.cols, preset.rows);
    });

    // 配色
    function bindColorPicker(picker, hexInput, key) {
      picker.addEventListener('input', () => {
        setMapColor(key, picker.value);
      });
      picker.addEventListener('change', () => {
        setMapColor(key, picker.value);
        commitColorChange();
        syncColorInputs();
      });
      hexInput.addEventListener('input', () => {
        const color = E.normalizeColor(hexInput.value);
        if (color) setMapColor(key, color);
      });
      hexInput.addEventListener('change', () => {
        const color = E.normalizeColor(hexInput.value);
        if (!color) {
          syncColorInputs();
          showToast('颜色格式应为 #RRGGBB');
          return;
        }
        hexInput.value = color;
        setMapColor(key, color);
        commitColorChange();
      });
      hexInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          hexInput.blur();
        }
      });
      hexInput.addEventListener('blur', () => {
        const color = E.normalizeColor(hexInput.value);
        if (!color) {
          syncColorInputs();
          return;
        }
        hexInput.value = color;
      });
    }
    bindColorPicker(els.floorColor, els.floorHex, 'floor');
    bindColorPicker(els.wallColor, els.wallHex, 'wall');
    els.colorPresets.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-color-preset]');
      if (!btn) return;
      applyColorPreset(btn.dataset.colorPreset);
    });
    els.colorsReset.addEventListener('click', resetColors);

    // 预览开关
    els.toggleReach.addEventListener('change', () => {
      showReach = els.toggleReach.checked;
      updateZoneLegend();
      scheduleReach(0);
      scheduleSave();
      updateStats();
    });
    els.toggleTank.addEventListener('change', () => {
      showTank = els.toggleTank.checked;
      scheduleSave();
      render();
    });
    els.toggleGame.addEventListener('change', () => {
      gameView = els.toggleGame.checked;
      updateZoneLegend();
      els.emptyHint.classList.toggle('hidden', state.walls.length > 0 || gameView);
      scheduleSave();
      render();
    });

    // 清空：墙体和出生区一起清掉，撤销一次就能整体恢复。
    els.clear.addEventListener('click', () => {
      const wallCount = state.walls.length;
      const zoneCount = zoneList('red').length + zoneList('blue').length;
      if (wallCount === 0 && zoneCount === 0) {
        showToast('地图已经是空的');
        return;
      }
      const ok = window.confirm('确定清空地图？可以用 Ctrl+Z 撤销。');
      if (!ok) return;
      state.walls = [];
      state.teamSpawns = { red: [], blue: [] };
      selected = -1;
      selectedZone = null;
      commit();
      showToast('已清空，可用 Ctrl+Z 撤销');
    });

    // 属性面板
    els.cx.addEventListener('change', () => {
      const v = parseFloat(els.cx.value);
      if (!Number.isFinite(v)) { syncInspector(true); return; }
      const wall = state.walls[selected];
      if (!wall) { syncInspector(true); return; }
      applySelectedRect({ ...wall, cx: v }, '墙体必须在地图内');
    });
    els.cy.addEventListener('change', () => {
      const v = parseFloat(els.cy.value);
      if (!Number.isFinite(v)) { syncInspector(true); return; }
      const wall = state.walls[selected];
      if (!wall) { syncInspector(true); return; }
      applySelectedRect({ ...wall, cy: v }, '墙体必须在地图内');
    });
    els.w.addEventListener('change', () => {
      const v = parseFloat(els.w.value);
      if (!Number.isFinite(v)) { syncInspector(true); return; }
      const wall = state.walls[selected];
      if (!wall) { syncInspector(true); return; }
      applySelectedRect(E.setWallSize(wall, v, wall.hh * 2), '尺寸超出地图边界');
    });
    els.h.addEventListener('change', () => {
      const v = parseFloat(els.h.value);
      if (!Number.isFinite(v)) { syncInspector(true); return; }
      const wall = state.walls[selected];
      if (!wall) { syncInspector(true); return; }
      applySelectedRect(E.setWallSize(wall, wall.hw * 2, v), '尺寸超出地图边界');
    });
    els.angleInput.addEventListener('change', () => {
      const v = parseFloat(els.angleInput.value);
      if (!Number.isFinite(v)) { syncInspector(true); return; }
      const wall = state.walls[selected];
      if (!wall) { syncInspector(true); return; }
      applySelectedRect(
        { ...wall, angle: E.normalizeAngle(E.degToRad(v)) },
        '旋转后会超出地图边界'
      );
    });
    [els.cx, els.cy, els.w, els.h, els.angleInput].forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          input.blur();
        }
      });
    });
    els.duplicate.addEventListener('click', duplicateSelected);
    els.resetAngle.addEventListener('click', () => {
      const wall = state.walls[selected];
      if (!wall) return;
      applySelectedRect({ ...wall, angle: 0 }, '旋转后会超出地图边界');
    });
    els.deleteBtn.addEventListener('click', deleteSelected);

    // 出生区属性面板
    const zoneFields = [
      [els.zoneX, 'x'],
      [els.zoneY, 'y'],
      [els.zoneW, 'w'],
      [els.zoneH, 'h'],
    ];
    for (const [input, field] of zoneFields) {
      input.addEventListener('change', () => {
        const v = parseFloat(input.value);
        applyZoneField(field, v);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          input.blur();
        }
      });
    }
    els.zoneDelete.addEventListener('click', deleteSelected);

    // 画布
    els.canvas.addEventListener('pointerdown', onPointerDown);
    els.canvas.addEventListener('pointermove', onPointerMove);
    els.canvas.addEventListener('pointerup', onPointerUp);
    els.canvas.addEventListener('pointercancel', onPointerCancel);
    els.canvas.addEventListener('pointerleave', () => {
      if (drag) return;
      cursor = null;
      cursorScreen = null;
      updateCoords(null);
      if (showTank) render();
    });
    els.canvas.addEventListener('wheel', onWheel, { passive: false });
    els.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    els.canvas.addEventListener('auxclick', (e) => e.preventDefault());

    // 缩放按钮
    els.zoomIn.addEventListener('click', () => zoomAtCenter(ZOOM_STEP));
    els.zoomOut.addEventListener('click', () => zoomAtCenter(1 / ZOOM_STEP));
    els.fit.addEventListener('click', fitView);

    // 弹窗
    document.querySelectorAll('.ed-modal').forEach((modal) => {
      modal.addEventListener('pointerdown', (e) => {
        if (e.target === modal) closeModal();
      });
      modal.querySelectorAll('[data-close]').forEach((btn) => {
        btn.addEventListener('click', closeModal);
      });
    });
    els.exportCopy.addEventListener('click', async () => {
      const ok = await copyText(els.exportText.value);
      showToast(ok ? 'JSON 已复制到剪贴板' : '复制失败，请手动选择文本');
    });
    els.exportDownload.addEventListener('click', downloadExport);
    els.importConfirm.addEventListener('click', () => {
      if (!els.importText.value.trim()) {
        showImportError('请先粘贴 JSON 或选择文件');
        return;
      }
      importJsonText(els.importText.value);
    });
    els.importFile.addEventListener('change', () => {
      importFile(els.importFile.files && els.importFile.files[0]);
    });

    // 把 JSON 文件直接拖到画布上
    els.stage.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.stage.classList.add('drop');
    });
    els.stage.addEventListener('dragleave', (e) => {
      if (e.target === els.stage) els.stage.classList.remove('drop');
    });
    els.stage.addEventListener('drop', (e) => {
      e.preventDefault();
      els.stage.classList.remove('drop');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) {
        els.importError.textContent = '';
        openModal(els.modalImport);
        importFile(file);
      }
    });

    // 键盘
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => {
      altDown = false;
      spaceDown = false;
      updateCursorForHover();
    });

    // 窗口尺寸变化：只重绘，不重置用户的缩放
    const onResize = () => render();
    window.addEventListener('resize', onResize);
    if (window.ResizeObserver) {
      new ResizeObserver(onResize).observe(els.stage);
    }

    // 关页前把未落盘的草稿写掉
    window.addEventListener('beforeunload', () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        saveDraft();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        saveDraft();
      }
    });
  }

  // ---------- 启动 ----------
  function boot() {
    fillSelects();

    const draft = readDraft();
    if (draft) {
      state = draft.state;
      applySettings(draft.settings);
      savedAt = draft.savedAt;
    } else {
      state = E.createState();
    }

    history.reset(state);
    bindEvents();
    updateToolButtons();
    setZoneTeam(zoneTeam);

    els.name.value = state.name;
    els.cols.value = String(state.cols);
    els.rows.value = String(state.rows);
    syncInputs();
    updateValidation();
    updateSaveStatus();
    updateStats();

    requestAnimationFrame(() => {
      fitView();
      scheduleReach(0);
      if (draft) {
        const time = draft.savedAt ? `（${formatTime(draft.savedAt)}）` : '';
        showToast(`已恢复上次草稿${time}`);
      }
    });
  }

  boot();
})();
