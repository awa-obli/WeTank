(() => {
  'use strict';

  // ---------- 视图切换 ----------
  const views = {
    landing: document.getElementById('view-landing'),
    settings: document.getElementById('view-settings'),
    rooms: document.getElementById('view-rooms'),
    lobby: document.getElementById('view-lobby'),
    game: document.getElementById('view-game'),
  };
  function showView(name) {
    for (const k in views) views[k].classList.toggle('hidden', k !== name);
  }

  // ---------- DOM 元素 ----------
  const nicknameEl = document.getElementById('nickname');
  const btnEnterRooms = document.getElementById('btn-enter-rooms');
  const landingError = document.getElementById('landing-error');
  const btnOpenSettings = document.getElementById('btn-open-settings');
  const btnSettingsBack = document.getElementById('btn-settings-back');
  const controlPicker = document.getElementById('control-picker');
  const controlDescEl = document.getElementById('control-desc');

  const roomsListEl = document.getElementById('rooms-list');
  const roomsEmptyEl = document.getElementById('rooms-empty');
  const roomsCountEl = document.getElementById('rooms-count');
  const roomsErrorEl = document.getElementById('rooms-error');
  const roomsNicknameEl = document.getElementById('rooms-nickname');
  const btnCreateRoom = document.getElementById('btn-create-room');
  const btnJoinRoom = document.getElementById('btn-join-room');
  const btnBackHome = document.getElementById('btn-back-home');

  const modalCreate = document.getElementById('modal-create');
  const modalJoin = document.getElementById('modal-join');
  const formCreate = document.getElementById('form-create');
  const createRoomNameEl = document.getElementById('create-room-name');
  const createErrorEl = document.getElementById('create-error');
  const formJoin = document.getElementById('form-join');
  const joinCodeEl = document.getElementById('join-code');
  const joinErrorEl = document.getElementById('join-error');
  const toastEl = document.getElementById('toast');

  const lobbyNameEl = document.getElementById('lobby-name');
  const lobbyCodeEl = document.getElementById('lobby-code');
  const lobbyPlayersEl = document.getElementById('lobby-players');
  const mapPickerEl = document.getElementById('map-picker');
  const mapSourcePickerEl = document.getElementById('map-source-picker');
  const mapTypePickerEl = document.getElementById('map-type-picker');
  const mapTypeGroupEl = document.getElementById('map-type-group');
  const mapSizeGroupEl = document.getElementById('map-size-group');
  const customMapGroupEl = document.getElementById('custom-map-group');
  const customMapPickerEl = document.getElementById('custom-map-picker');
  const customMapEmptyEl = document.getElementById('custom-map-empty');
  const hpInputEl = document.getElementById('hp-input');
  const btnHpMinus = document.getElementById('btn-hp-minus');
  const btnHpPlus = document.getElementById('btn-hp-plus');
  const modePickerEl = document.getElementById('mode-picker');
  const modeDescEl = document.getElementById('mode-desc');
  const btnTeamMode = document.getElementById('btn-team-mode');
  const teamSubOptionsEl = document.getElementById('team-sub-options');
  const btnFixedTeamSpawns = document.getElementById('btn-fixed-team-spawns');
  const btnDarkMode = document.getElementById('btn-dark-mode');
  const btnShuffleTeams = document.getElementById('btn-shuffle-teams');
  const killTargetGroup = document.getElementById('kill-target-group');
  const killTargetLabelEl = document.getElementById('kill-target-label');
  const killTargetInputEl = document.getElementById('kills-input');
  const btnKillsMinus = document.getElementById('btn-kills-minus');
  const btnKillsPlus = document.getElementById('btn-kills-plus');
  const captureTargetGroup = document.getElementById('capture-target-group');
  const captureTargetInputEl = document.getElementById('capture-input');
  const btnCaptureMinus = document.getElementById('btn-capture-minus');
  const btnCapturePlus = document.getElementById('btn-capture-plus');
  const collectTargetGroup = document.getElementById('collect-target-group');
  const collectTargetInputEl = document.getElementById('collect-input');
  const btnCollectMinus = document.getElementById('btn-collect-minus');
  const btnCollectPlus = document.getElementById('btn-collect-plus');
  const winScoreGroup = document.getElementById('win-score-group');
  const winScoreInputEl = document.getElementById('win-score-input');
  const btnWinMinus = document.getElementById('btn-win-minus');
  const btnWinPlus = document.getElementById('btn-win-plus');
  const btnStart = document.getElementById('btn-start');
  const btnLeaveLobby = document.getElementById('btn-leave-lobby');

  const hudScores = document.getElementById('hud-scores');
  const matchIntroEl = document.getElementById('match-intro');
  const matchIntroModeEl = document.getElementById('match-intro-mode');
  const matchIntroGoalEl = document.getElementById('match-intro-goal');
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  // 小地图是独立覆盖层，内部 480×320 固定尺寸，CSS 负责显示大小（见 style.css）
  const minimapCanvas = document.getElementById('minimap');
  const minimapCtx = minimapCanvas.getContext('2d');
  const spectatorBanner = document.getElementById('spectator-banner');
  const respawnBanner = document.getElementById('respawn-banner');
  // 观战控制条：模式切换 + 跟随对象切换（上一个 / 当前玩家 / 下一个）
  const spectatorBar = document.getElementById('spectator-bar');
  const btnSpectateFull = document.getElementById('btn-spectate-full');
  const btnSpectateFollow = document.getElementById('btn-spectate-follow');
  const spectateTargetNav = document.getElementById('spectate-target-nav');
  const btnSpectatePrev = document.getElementById('btn-spectate-prev');
  const btnSpectateNext = document.getElementById('btn-spectate-next');
  const spectateTargetDot = document.getElementById('spectate-target-dot');
  const spectateTargetName = document.getElementById('spectate-target-name');
  const spectateTargetStateEl = document.getElementById('spectate-target-state');
  const overlayRound = document.getElementById('overlay-round');
  const overlayTitle = document.getElementById('overlay-title');
  const overlaySub = document.getElementById('overlay-sub');

  const joystickZone = document.getElementById('joystick-zone');
  const joystickStick = document.getElementById('joystick-stick');
  const btnViewToggle = document.getElementById('btn-view-toggle');
  const btnMoveToggle = document.getElementById('btn-move-toggle');
  const btnFire = document.getElementById('btn-fire');
  const touchControls = document.getElementById('touch-controls');

  // ---------- 状态 ----------
  let ws = null;
  let myId = null;
  let hostId = null;
  let roomCode = null;
  let roomName = '';
  let players = [];
  let spectators = [];
  let spectating = false; // true 时自己是观战者：没有坦克、不能操作，整场比赛结束后转正
  // 观战视角（仅观战者使用）：full=整图；follow=跟随某名玩家。
  // 默认看全图；切到跟随时默认跟随玩家列表里的第一个人（不区分是否存活）。
  let spectateMode = 'full';
  let spectateTargetId = null;
  let spectateTargetIndex = 0;        // 目标在 players 里的位置：目标离房后按这个位置顺延
  let spectateTargetDirty = false;    // 下一帧从当前视口平移到新目标，而不是硬切
  let spectateTargetAlivePrev = null; // 目标上一帧是否存活，用于复活时补一次平移
  let roomList = [];
  let toastTimer = null;
  let joinPendingCode = null;
  let joinPendingTimer = null;
  // 开局公告：本场是否还欠一次「模式 + 目标」的展示。
  // 在 joined 时置位、game_start 时消费，保证每场只在第一次进入对局时显示一次。
  let matchIntroPending = false;
  let matchIntroTimer = null;
  let matchIntroHideTimer = null;
  // 整场结算遮罩期间保持最后一帧 HUD，不把服务端刚转正的观战者立刻画进队伍区块。
  let matchEndOverlayActive = false;
  const NICKNAME_KEY = 'tank.nickname';
  // 触屏虚拟按键的控制方式：joystick=摇杆（默认）/ dpad=十字键，只保存在本机
  const CONTROL_MODE_KEY = 'tank.controlMode';
  const CONTROL_MODE_INFO = {
    joystick: '拖动摇杆指向想去的方向，坦克会自动转向；用右侧「移动/静止」切换前进或只转向。',
    dpad: '十字键：◀ ▶ 原地转向，▲ 前进，▼ 后退。',
  };
  let controlMode = 'joystick';
  let mapSize = 'medium'; // 房间级设置，以服务端广播为准；只有房主能改（不进入房间列表）
  let mapType = 'maze'; // 房间级设置：maze/open/symmetric/scatter，以服务端广播为准
  // 地图来源：generated=按类型/大小生成，custom=使用 data/maps 里的地图。
  // 服务端权威；切到 custom 时即使没有地图也保留来源，由下面的空列表提示说明。
  let mapSource = 'generated';
  // 大厅「地图列表」区块：当前实际选中的地图摘要 { key, name, cols, rows }，未选中为 null。
  let customMapInfo = null;
  let customMaps = []; // 服务端从 data/maps 自动加载的可用地图列表
  let maxHp = 5; // 房间级设置：每回合初始血量，以服务端广播为准；只有房主能改
  let mode = 'brawl'; // 房间级设置：brawl=大乱斗 / collect=收集 / capture=占点 / classic=经典
  let teamMode = false; // 房间级开关：对所有模式生效，开启后红蓝分队、胜负按队伍统计
  // 团队模式的子开关：固定团队出生区。默认打开；自定义地图没画出生区时，
  // 服务端会按和自动生成地图相同的左右出生带算法生成，所以始终可用。
  let fixedTeamSpawns = true;
  let darkMode = false; // 房间级开关：开启后客户端只渲染面朝 90° 扇形 + 近身小圈，墙体遮挡，其余全黑
  let killTarget = 10; // 大乱斗胜利所需击杀数（团队对抗下为队伍总击杀），以服务端广播为准
  let captureTarget = 3; // 占点模式胜利所需占领次数（团队对抗下为队伍占领数），以服务端广播为准
  let collectTarget = 10; // 收集模式胜利所需钻石数（团队对抗下为队伍总钻石），以服务端广播为准
  let captureTime = 10; // 占点一次所需秒数，以服务端广播为准（仅用于文案）
  let winScore = 5; // 经典模式胜利所需回合数（团队对抗下为队伍胜场），以服务端广播为准
  // 团队对抗的房间级统计。个人分只用于展示个人贡献，胜负看这些团队分。
  let teamKills = { red: 0, blue: 0 }; // 大乱斗：队伍总击杀
  let teamCaptures = { red: 0, blue: 0 }; // 占点：队伍占领次数
  let teamDiamonds = { red: 0, blue: 0 }; // 收集：队伍总钻石
  let teamWins = { red: 0, blue: 0 }; // 经典：队伍回合胜场
  let myTeam = null; // 自己所在队伍（red / blue），团队对抗关闭或观战时为 null
  const MIN_HP = 1;
  const MAX_HP = 10;
  const MIN_KILLS = 5;
  const MAX_KILLS = 30;
  const MIN_CAPTURE_TARGET = 1;
  const MAX_CAPTURE_TARGET = 10;
  const MIN_COLLECT_TARGET = 5;
  const MAX_COLLECT_TARGET = 30;
  const MIN_WIN_SCORE = 1;
  const MAX_WIN_SCORE = 10;
  let maze = null;
  // 当前对局的地图 UI 主题（由 TankTheme.buildMapTheme 生成）；画布里的深色描边/
  // 底板也用它，保证自定义地图不会在车体、血条、小地图上继续露出旧深绿。
  let gameTheme = null;
  // 暗黑模式："填黑 → 挖洞"用的离屏遮罩；墙体阴影每帧由 maze.rects 现算。
  let darkMaskCanvas = null;
  let darkMaskCtx = null;
  let worldW = 960, worldH = 640;
  let tanks = [];
  let bullets = [];
  let items = []; // 场上道具：{id, type, x, y}
  let mines = []; // 地雷：{id, x, y, owner, flying, deployed, arm}；完全部署的只有本人/观战者收得到
  let diamonds = []; // 收集模式的钻石：{id, x, y}
  // 占点模式当前据点：{ id, x, y, radius, progress, ownerId, ownerColor, status }。
  // 其他模式为 null；x/y/radius 在换点时变化，progress 每帧同步。
  let capturePoint = null;
  let pointCaptureFx = []; // 占领完成 / 换点时的扩散圆环特效
  let explosions = []; // 死亡爆炸特效：{x, y, color, startTime}
  let mineFx = []; // 地雷爆炸特效：{x, y, particles, start}
  let trails = []; // 加速拖尾粒子：{x, y, start}
  let spawnBlockFx = []; // 出生保护格挡火花：{x, y, start}
  let laserFx = []; // 激光光束特效：{points, hits, start}，只活一小段时间
  let laserPreview = null; // 激光就绪时服务端私发的预览折线（只有自己收得到）
  let prevPos = {}; // id -> 上一帧坐标 {x, y}，用来算加速拖尾的运动方向
  let prevShield = {}; // id -> 上一帧是否有护盾，用来检测"护盾刚被打破"这一瞬间
  const ITEM_COLORS = { shield: '#3A86FF', speed: '#FFD60A', triple: '#E63946', homing: '#B565D8', invisible: '#8FBDB6', repair: '#2ECC71', laser: '#00E5FF', ammo: '#FF8C1A', mine: '#B05A3C' };
  const ITEM_GLYPHS = { shield: '盾', speed: '速', triple: '三', homing: '追', invisible: '隐', repair: '修', laser: '光', ammo: '弹', mine: '雷' };
  // 收集模式的钻石颜色 / 绘制半径，绘制半径与服务端 DIAMOND_RADIUS 保持一致。
  const DIAMOND_COLOR = '#4CC9F0';
  const DIAMOND_ICON_RADIUS = 14;
  // 与服务端 MAP_PRESETS 一一对应：这里只用 key 发请求、用尺寸做展示文案，
  // 真正的行列数以服务端开局广播的 game_start 为准。
  const MAP_OPTIONS = [
    { key: 'small', name: '小', cols: 9, rows: 6 },
    { key: 'medium', name: '中', cols: 12, rows: 8 },
    { key: 'large', name: '大', cols: 15, rows: 10 },
  ];
  // 与服务端 MAP_TYPES 一一对应：这里只用 key 发请求、用名称/摘要做展示，
  // 真正的墙体和碰撞数据以服务端 game_start 广播的 maze 为准。
  const MAP_TYPE_OPTIONS = [
    { key: 'maze', name: '迷宫', desc: '随机通道' },
    { key: 'open', name: '空旷', desc: '无内墙' },
    { key: 'symmetric', name: '对称', desc: '中心堡垒' },
    { key: 'scatter', name: '散块', desc: '随机短墙' },
  ];
  // 地图来源：自动生成走地图类型/大小，自定义地图使用 data/maps 里的文件。
  const MAP_SOURCE_OPTIONS = [
    { key: 'generated', name: '自动生成', desc: '按类型与大小生成' },
    { key: 'custom', name: '自定义地图', desc: '使用地图文件' },
  ];
  // 与服务端 MODES 一一对应。大乱斗是默认模式；团队对抗是独立的房间开关，不是模式。
  const MODE_OPTIONS = [
    { key: 'brawl', name: '大乱斗模式', tagline: '连续混战，抢击杀' },
    { key: 'capture', name: '占点模式', tagline: '抢占随机据点，站圈得分' },
    { key: 'collect', name: '收集模式', tagline: '抢钻石，阵亡掉一半' },
    { key: 'classic', name: '经典模式', tagline: '回合淘汰赛，活到最后' },
  ];
  function modeName(key) {
    const found = MODE_OPTIONS.find((m) => m.key === key);
    return found ? found.name : '大乱斗模式';
  }
  function mapTypeName(key) {
    const found = MAP_TYPE_OPTIONS.find((m) => m.key === key);
    return found ? found.name : '迷宫';
  }
  function mapSizeName(key) {
    const found = MAP_OPTIONS.find((m) => m.key === key);
    return found ? found.name : '中';
  }
  // 房间列表的地图标签：自定义图显示地图名，自动生成显示「类型 · 大小」。
  function roomMapLabel(room) {
    if (room.mapSource === 'custom' && room.customMap) return room.customMap.name;
    return `${mapTypeName(room.mapType)} · ${mapSizeName(room.mapSize)}`;
  }

  // 与服务端 TEAMS 一一对应。服务端只下发队伍 key，名称/颜色在客户端统一映射，
  // 坦克、HUD、大厅徽章和结算文案都走这一份配置。
  const TEAM_META = {
    red: { name: '红队', color: '#E63946' },
    blue: { name: '蓝队', color: '#3A86FF' },
  };
  const TEAM_KEYS = ['red', 'blue'];
  function teamName(key) {
    return TEAM_META[key] ? TEAM_META[key].name : '未分队';
  }
  function teamColor(key) {
    return TEAM_META[key] ? TEAM_META[key].color : '#F2FBF9';
  }
  function otherTeamKey(key) {
    return key === 'red' ? 'blue' : 'red';
  }
  function isTeamMode() {
    return teamMode;
  }
  function isDarkMode() {
    return darkMode;
  }
  // 固定团队出生区是否真的生效：团队模式开 + 子开关开。
  // 大厅勾选框按这个“有效状态”渲染。
  function isFixedTeamSpawnsActive() {
    return isTeamMode() && fixedTeamSpawns;
  }
  function isCaptureMode() {
    return mode === 'capture';
  }
  function isCollectMode() {
    return mode === 'collect';
  }
  // 大乱斗、占点模式、收集模式都有 10 秒复活；经典模式没有。团队对抗不改变这一点。
  function hasRespawn() {
    return mode === 'brawl' || mode === 'capture' || mode === 'collect';
  }
  // 团队对抗下坦克/爆炸统一使用队伍色；个人颜色只在普通模式使用。
  function displayColor(t) {
    if (isTeamMode() && t && TEAM_META[t.team]) return TEAM_META[t.team].color;
    return (t && t.color) || '#F2FBF9';
  }

  // 当前模式下团队分用哪一份统计、目标是多少、HUD 里叫什么。
  // 四个模式共用一个开关，但胜负口径不同，这里集中映射，避免各处散落 if。
  function teamScoreOf(key) {
    if (mode === 'capture') return teamCaptures[key] ?? 0;
    if (mode === 'collect') return teamDiamonds[key] ?? 0;
    if (mode === 'classic') return teamWins[key] ?? 0;
    return teamKills[key] ?? 0;
  }
  function teamTargetOf() {
    if (mode === 'capture') return captureTarget;
    if (mode === 'collect') return collectTarget;
    if (mode === 'classic') return winScore;
    return killTarget;
  }
  function teamScoreLabel() {
    if (mode === 'capture') return '占领';
    if (mode === 'collect') return '钻石';
    if (mode === 'classic') return '胜场';
    return '击杀';
  }
  const SELF_INVISIBLE_ALPHA = 0.35; // 自己隐身时车身/光环/拖尾的半透明程度（不含昵称、血条、弹药面板）
  // 团队对抗下队友子弹的不透明度：压低队友弹，敌方子弹保持满亮度，敌我一眼可分。
  const TEAMMATE_BULLET_ALPHA = 0.6;
  const TANK_RADIUS = 15; // 仅用于绘制光环/角标的偏移，需与服务端坦克半径保持一致
  const SPAWN_PROTECT_TIME = 3; // 与服务端 SPAWN_PROTECT_TIME 一致，用于把剩余秒数换算成进度弧比例
  const SPAWN_ANIM_SCALE = 5; // 重生动画的起始放大倍数，收缩到正常 1 倍
  const SPAWN_ANIM_ALPHA = 0; // 起始不透明度：0 = 完全透明，随动画淡入到 1
  let spawnAnimTime = 0.75; // 重生动画总时长（秒），开局时以 game_start 广播为准
  const AMMO_MAX = 5; // 与服务端 AMMO_MAX 一致，仅作为 ammo 消息到达前的初始显示值
  // 弹药是个人资源，服务端只私发本人的数量；这里只会存自己这一份，
  // 所以其他坦克身上根本没有弹药数据，界面上也无从显示。
  let myAmmo = AMMO_MAX;
  let myAmmoMax = AMMO_MAX;
  let myAmmoReload = 0; // 当前这一发的装填进度 0..1，满弹时为 0
  let prevAlive = {};  // id -> 上一帧是否存活，用来检测"刚刚死亡"这一瞬间
  let lastHp = {};     // id -> 最近一次收到的血量，用于 HUD 在回合结束/重开时仍显示正确数值
  let hitFlash = {};   // id -> 最近一次受击的时间戳，用来在车身上闪一层白

  // 名字标签贴边时用来把绘制坐标钳制在 canvas 内的内边距
  const LABEL_PAD = 4;
  const LABEL_TOP_PAD = 14; // 需要能容下 13px 字体的整行高度，不然顶部还是会被裁一点
  function clampNum(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${proto}://${location.host}`);
    ws = socket;
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', () => {
      if (ws !== socket) return; // 已经被新连接替换掉的旧 socket，忽略
      ws = null;
      closeAllModals();
      if (views.landing.classList.contains('hidden')) {
        showView('landing');
        showToast('与服务器断开连接，请重新开始');
      } else {
        landingErrorShow('与服务器断开连接，请刷新页面重试');
      }
    });
    return new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
  }

  async function ensureConnected() {
    if (ws && ws.readyState === WebSocket.OPEN) return true;
    try {
      await connect();
      return true;
    } catch (e) {
      ws = null;
      return false;
    }
  }

  function landingErrorShow(msg) { landingError.textContent = msg; }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3200);
  }

  // 房间列表可能很长，点下面的房间失败时只在顶部写一行会看不到，所以同时弹一个轻提示。
  function roomsErrorShow(msg) {
    roomsErrorEl.textContent = msg;
    showToast(msg);
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function nicknameValue() {
    return nicknameEl.value.trim();
  }

  // 昵称保存在本地，下次打开页面自动带出来；主页仍然只有一个「开始游戏」按钮。
  try {
    nicknameEl.value = localStorage.getItem(NICKNAME_KEY) || '';
  } catch (e) {
    // 隐私模式下 localStorage 可能不可用，忽略即可
  }
  nicknameEl.addEventListener('input', () => {
    try {
      localStorage.setItem(NICKNAME_KEY, nicknameEl.value);
    } catch (e) {
      // 忽略存储失败，不影响游戏
    }
  });

  // ---------- 主页 / 房间列表 ----------
  btnEnterRooms.addEventListener('click', async () => {
    landingErrorShow('');
    try {
      localStorage.setItem(NICKNAME_KEY, nicknameEl.value);
    } catch (e) {
      // 忽略存储失败
    }
    const ok = await ensureConnected();
    if (!ok) {
      landingErrorShow('无法连接服务器');
      return;
    }
    roomsErrorEl.textContent = '';
    roomsNicknameEl.textContent = nicknameValue() || '未命名指挥官';
    showView('rooms');
    send({ type: 'list_rooms' });
  });

  btnBackHome.addEventListener('click', () => {
    showView('landing');
  });

  function openModal(modal, focusEl) {
    modal.classList.remove('hidden');
    // 等 hidden 移除、元素可聚焦后再 focus，避免部分浏览器里 focus 落空
    setTimeout(() => focusEl.focus(), 0);
  }

  function closeModal(modal) {
    modal.classList.add('hidden');
  }

  function closeAllModals() {
    closeModal(modalCreate);
    closeModal(modalJoin);
  }

  btnCreateRoom.addEventListener('click', () => {
    createRoomNameEl.value = '';
    createErrorEl.textContent = '';
    openModal(modalCreate, createRoomNameEl);
  });

  createRoomNameEl.addEventListener('input', () => {
    createErrorEl.textContent = '';
  });

  btnJoinRoom.addEventListener('click', () => {
    joinCodeEl.value = '';
    joinErrorEl.textContent = '';
    openModal(modalJoin, joinCodeEl);
  });

  joinCodeEl.addEventListener('input', () => {
    joinCodeEl.value = joinCodeEl.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    joinErrorEl.textContent = '';
  });

  formCreate.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newRoomName = createRoomNameEl.value.trim();
    if (!newRoomName) {
      createErrorEl.textContent = '请先填写房间名';
      createRoomNameEl.focus();
      return;
    }
    createErrorEl.textContent = '';
    if (!(await ensureConnected())) {
      createErrorEl.textContent = '无法连接服务器';
      return;
    }
    send({ type: 'create_room', name: nicknameValue(), roomName: newRoomName });
  });

  formJoin.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = joinCodeEl.value.trim().toUpperCase();
    if (code.length !== 4) {
      joinErrorEl.textContent = '请输入 4 位房间码';
      joinCodeEl.focus();
      return;
    }
    joinErrorEl.textContent = '';
    if (!(await ensureConnected())) {
      joinErrorEl.textContent = '无法连接服务器';
      return;
    }
    send({ type: 'join_room', name: nicknameValue(), code });
  });

  modalCreate.querySelector('[data-close]').addEventListener('click', () => closeModal(modalCreate));
  modalJoin.querySelector('[data-close]').addEventListener('click', () => closeModal(modalJoin));
  [modalCreate, modalJoin].forEach((modal) => {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal(modal);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // 设置页用 Esc 返回开始页，比弹窗关闭优先
    if (!views.settings.classList.contains('hidden')) {
      showView('landing');
      return;
    }
    closeAllModals();
  });

  btnStart.addEventListener('click', () => send({ type: 'start_game' }));
  btnTeamMode.addEventListener('click', () => {
    if (myId !== hostId) return;
    send({ type: 'set_team_mode', enabled: !isTeamMode() });
  });
  btnFixedTeamSpawns.addEventListener('click', () => {
    if (myId !== hostId || !isTeamMode()) return;
    send({ type: 'set_fixed_team_spawns', enabled: !isFixedTeamSpawnsActive() });
  });
  btnDarkMode.addEventListener('click', () => {
    if (myId !== hostId) return;
    send({ type: 'set_dark_mode', enabled: !isDarkMode() });
  });
  btnShuffleTeams.addEventListener('click', () => {
    if (myId !== hostId) return;
    send({ type: 'shuffle_teams' });
  });
  btnLeaveLobby.addEventListener('click', () => {
    send({ type: 'leave_room' });
    resetAfterLeave();
    roomsErrorEl.textContent = '';
    roomsNicknameEl.textContent = nicknameValue() || '未命名指挥官';
    showView('rooms');
    send({ type: 'list_rooms' });
  });

  // ---------- 消息处理 ----------
  function onMessage(evt) {
    const msg = JSON.parse(evt.data);
    switch (msg.type) {
      case 'room_list':
        roomList = Array.isArray(msg.rooms) ? msg.rooms : [];
        renderRooms();
        break;

      case 'joined':
        joinPendingCode = null;
        clearTimeout(joinPendingTimer);
        myId = msg.playerId;
        hostId = msg.hostId;
        roomCode = msg.code;
        roomName = msg.roomName || '';
        players = msg.players || [];
        spectators = msg.spectators || [];
        spectating = !!msg.spectating;
        // 每次进入观战席都从默认视角开始：先看全图，跟随目标取玩家列表第一个
        // （不区分是否存活）；以正式玩家身份加入时清掉上一场可能残留下来的观战选择。
        resetSpectateState();
        if (spectating && players.length > 0) spectateTargetId = players[0].id;
        // 每次进新房都从零开始，避免上一场大厅残留的团队分/队伍高亮。
        resetTeamStats();
        myTeam = null;
        // 中途加入的观战者不播开局公告；只有以玩家身份进入下一场时才欠一次展示。
        matchIntroPending = !spectating;
        mapType = msg.mapType || 'maze';
        mapSize = msg.mapSize || 'medium';
        mapSource = msg.mapSource === 'custom' ? 'custom' : 'generated';
        customMapInfo = msg.customMap || null;
        customMaps = Array.isArray(msg.customMaps) ? msg.customMaps : [];
        maxHp = msg.maxHp || 5;
        syncModeSettings(msg);
        syncMyTeam();
        lobbyCodeEl.textContent = roomCode;
        lobbyNameEl.textContent = roomName || '未命名房间';
        roomsErrorEl.textContent = '';
        closeAllModals();
        renderLobby();
        // 观战者先停在当前页，等服务端紧接着补发的 game_start 快照再切到对局画面。
        if (!spectating) showView('lobby');
        updateSpectatorUi();
        break;

      case 'error': {
        joinPendingCode = null;
        clearTimeout(joinPendingTimer);
        const message = msg.message || '操作失败';
        if (!modalCreate.classList.contains('hidden')) {
          createErrorEl.textContent = message;
        } else if (!modalJoin.classList.contains('hidden')) {
          joinErrorEl.textContent = message;
        } else if (!views.rooms.classList.contains('hidden')) {
          roomsErrorShow(message);
        } else if (!views.landing.classList.contains('hidden')) {
          landingErrorShow(message);
        } else {
          // 大厅/游戏里没有主页错误行，用轻提示，避免错误信息被隐藏
          showToast(message);
        }
        break;
      }

      case 'room_update':
        hostId = msg.hostId;
        roomName = msg.roomName || roomName;
        players = msg.players || players;
        spectators = Array.isArray(msg.spectators) ? msg.spectators : spectators;
        if (myId) {
          if (players.some((p) => p.id === myId)) spectating = false;
          else if (spectators.some((s) => s.id === myId)) spectating = true;
        }
        mapType = msg.mapType || mapType;
        mapSize = msg.mapSize || mapSize;
        mapSource = msg.mapSource === 'custom' ? 'custom' : 'generated';
        customMapInfo = msg.customMap || null;
        maxHp = msg.maxHp || maxHp;
        syncModeSettings(msg);
        syncMyTeam();
        lobbyNameEl.textContent = roomName || '未命名房间';
        renderLobby();
        // 游戏中玩家进出不一定伴随 state 变化，这里立即按最新名单重建顶部标签。
        // 整场结算遮罩期间例外：此时服务端已把观战者转正，重建会把观战者塞进队伍区块，
        // 因此沿用遮罩前最后一帧 HUD，等 2.5 秒结算结束回大厅后再按新名单处理。
        if (!views.game.classList.contains('hidden')) {
          if (!matchEndOverlayActive) {
            renderHud();
            renderHudFromTanks();
          }
          updateSpectatorUi();
        }
        break;

      case 'game_start':
        maze = msg.maze;
        // 先按这张图的 wall/floor 推导游戏内 UI 主题，再 showView，避免先闪一帧旧绿色。
        // 变量只写到 #view-game 上：大厅、房间列表继续用全局固定色板。
        applyMapTheme();
        worldW = msg.worldW;
        worldH = msg.worldH;
        mapType = msg.mapType || mapType;
        mapSource = msg.mapSource === 'custom' ? 'custom' : 'generated';
        customMapInfo = msg.customMap || null;
        maxHp = msg.maxHp || maxHp;
        syncModeSettings(msg);
        spawnAnimTime = msg.spawnMaterialize || spawnAnimTime; // 重生动画总时长，与服务端保持一致
        // 画布固定按 3:2 渲染（TankCamera.RENDER_W×RENDER_H），不再跟随地图尺寸：
        // 自定义正方形/超宽地图只改变世界内容，游戏窗口的比例始终不变。
        // 世界坐标仍用 worldW/worldH，相机变换负责把世界映射到这块固定画布。
        canvas.width = TankCamera.RENDER_W;
        canvas.height = TankCamera.RENDER_H;
        players = msg.players || [];
        spectators = msg.spectators || [];
        // 观战快照会显式带 spectating；下一回合的普通 game_start 则通过"自己是否在 players 里"判断。
        spectating = !!msg.spectating || !players.some((p) => p.id === myId);
        syncMyTeam();
        // 消费本场的公告机会：只有以玩家身份进入对局才展示，观战快照不展示。
        const showIntro = matchIntroPending && !spectating;
        matchIntroPending = false;
        explosions = [];
        trails = [];
        spawnBlockFx = [];
        laserFx = [];
        laserPreview = null;
        hitSparks = [];
        floatTexts = [];
        hitFlash = {};
        lastHp = {};
        items = [];
        // 地雷每回合清空：开局不会有残留的布防地雷。
        mines = [];
        mineFx = [];
        // 收集模式：开局钻石由 game_start 下发；其他模式为空数组。
        diamonds = msg.diamonds || [];
        // 占点模式：开局据点由 game_start 下发；其他模式为 null。
        capturePoint = msg.point || null;
        pointCaptureFx = [];
        prevAlive = {};
        prevShield = {};
        prevPos = {};
        resetFollowCamera(); // 新回合从"直接跟随新坦克"开始，不做上一局遗留下来的过渡
        // 新回合满弹：先按本地默认值重置，服务端第一帧 ammo 消息会立刻覆盖
        myAmmo = AMMO_MAX;
        myAmmoMax = AMMO_MAX;
        myAmmoReload = 0;
        overlayRound.classList.add('hidden');
        matchEndOverlayActive = false;
        respawnBanner.classList.add('hidden');
        resetMoveToggleForRespawn();
        renderHud();
        showView('game');
        updateSpectatorUi();
        if (spectating && isTouchDevice) touchControls.classList.add('hidden');
        // 注意：必须等 showView('game') 之后再播，否则公告条在隐藏的视图里就把过渡走完了。
        if (showIntro) showMatchIntro();
        else hideMatchIntro();
        break;

      case 'ammo':
        // 服务端每 tick 只私发本人的弹药，不触发重绘——
        // 紧接着到达的 state 消息会统一 draw()，那时用的就是这里刚更新的值。
        // 激光就绪时这条消息还带 laserPreview（反弹路径折线）；没就绪/已发射时为 null。
        myAmmo = msg.ammo;
        myAmmoMax = msg.max || AMMO_MAX;
        myAmmoReload = msg.reload || 0;
        laserPreview = Array.isArray(msg.laserPreview) ? msg.laserPreview : null;
        // 弹药箱：服务端只把本次实际补充量私发给本人；满弹时补充量为 0，不飘字。
        if (msg.pickup > 0) {
          const self = tanks.find((t) => t.id === myId);
          if (self) spawnFloatText(self.x, self.y - 30, `+${msg.pickup} 弹药`, ITEM_COLORS.ammo, self.id);
        }
        break;

      case 'state': {
        const prevSpecIds = spectators.map((s) => s.id).join('|');
        spectators = Array.isArray(msg.spectators) ? msg.spectators : spectators;
        if (typeof msg.teamMode === 'boolean') teamMode = msg.teamMode;
        if (typeof msg.darkMode === 'boolean') darkMode = msg.darkMode;
        const activeChanged = syncPlayersFromTanks(msg.tanks);
        const scoreChanged = syncScoresFromTanks(msg.tanks);
        const teamChanged = syncTeamStats(msg);
        const specChanged = prevSpecIds !== spectators.map((s) => s.id).join('|');
        if (myId) {
          if (players.some((p) => p.id === myId)) spectating = false;
          else if (spectators.some((s) => s.id === myId)) spectating = true;
        }
        syncMyTeam();

        detectDeaths(msg.tanks);
        updateSpeedTrails(msg.tanks);
        tanks = msg.tanks;
        trackSelfAlive(); // 记录自己刚阵亡/刚复活的时刻，供镜头切换用
        trackSpectateTarget(); // 目标阵亡/复活只影响观战控制条；复活时补一次平移
        msg.tanks.forEach((t) => { lastHp[t.id] = t.hp; });
        bullets = msg.bullets;
        items = msg.items || [];
        // 地雷：服务端已按观看者过滤，完全部署的只会出现在本人（或观战者）的 state 里；
        // 飞行中/布防倒计时中的雷所有玩家都会收到。
        mines = Array.isArray(msg.mines) ? msg.mines : [];
        // 收集模式的钻石每帧同步；其他模式为空数组。
        diamonds = msg.diamonds || [];
        // 占点模式：每帧同步据点进度；id 变化说明旧据点被占领、换到新位置了，
        // 在新位置补一个短暂的白色扩散环，提醒玩家新据点在哪儿。
        const prevPointId = capturePoint ? capturePoint.id : null;
        capturePoint = msg.point || null;
        if (capturePoint && prevPointId !== null && capturePoint.id !== prevPointId) {
          pointCaptureFx.push({
            x: capturePoint.x,
            y: capturePoint.y,
            color: '#F2FBF9',
            start: performance.now(),
            kind: 'spawn',
          });
        }
        // 名单有进出、个人分或团队分变化时立即重建顶部标签。
        if (activeChanged || specChanged || scoreChanged || teamChanged) renderHud();
        syncSelfState(); // 自己阵亡/观战时收起触屏控件并清空输入
        applyJoystickSteering(); // 用刚收到的最新朝向重新计算该转左还是转右
        renderHudFromTanks();
        updateRespawnBanner();
        updateSpectatorUi();
        draw();
        break;
      }

      case 'spawn_block':
        // 出生保护挡下子弹：在命中点放一圈很快扩散消失的白色火花
        (msg.blocks || []).forEach((b) => spawnBlockFx.push({ x: b.x, y: b.y, start: performance.now() }));
        break;

      case 'laser':
        // 激光：服务端已经把整条反弹折线算好了，这里只负责播一次渐隐特效。
        laserFx.push({
          points: msg.points || [],
          hits: msg.hits || [],
          start: performance.now(),
        });
        break;

      case 'mine_explode':
        // 地雷爆炸：冲击环 + 火花。伤害数字/车身闪白仍由随后的 damage 消息处理。
        (msg.mines || []).forEach((m) => spawnMineExplosion(m.x, m.y));
        break;

      case 'damage':
        // 真正掉血：车身闪白 + 命中点火花 + 飘一个 -1
        (msg.hits || []).forEach((h) => {
          hitFlash[h.playerId] = performance.now();
          spawnHitSpark(h.x, h.y);
          spawnFloatText(h.x, h.y - 8, '-1', '#FF6B6B', h.playerId);
        });
        break;

      case 'item_pickup':
        // 钻石：拾取后飘 +1；维修包回血：在坦克上方飘一个绿色 +1。
        // 满血捡维修包时 heal 为 0，不飘字。
        (msg.pickups || []).forEach((p) => {
          if (p.type === 'diamond') {
            const tank = tanks.find((t) => t.id === p.playerId);
            if (tank) spawnFloatText(tank.x, tank.y - 30, '+1 钻石', DIAMOND_COLOR, p.playerId);
            return;
          }
          if (p.type !== 'repair' || !p.heal) return;
          const tank = tanks.find((t) => t.id === p.playerId);
          if (tank) spawnFloatText(tank.x, tank.y - 30, '+1', '#06D6A0', p.playerId);
        });
        break;

      case 'diamond_drop': {
        // 收集模式阵亡掉落：在死亡位置飘一个 "-N 钻石"，钻石实体由随后的 state 同步。
        spawnFloatText(msg.x, msg.y - 24, `-${msg.count} 钻石`, '#FF6B6B', msg.playerId);
        break;
      }

      case 'point_captured': {
        // 占点完成：旧据点位置播放扩散环 + 飘字；紧接着的 state 会把据点换到新位置。
        const color = msg.color || '#F2FBF9';
        pointCaptureFx.push({ x: msg.x, y: msg.y, color, start: performance.now(), kind: 'capture' });
        spawnFloatText(msg.x, msg.y - 24, '+1 占领', color, msg.playerId);
        break;
      }

      case 'round_end':
        players = msg.scores || players;
        spectators = Array.isArray(msg.spectators) ? msg.spectators : spectators;
        syncTeamStats(msg);
        renderHud();
        // renderHud 会重建 HUD，死状态（删除线/红心）会丢；用最后一帧坦克状态补回来，
        // 让结算展示期间阵亡玩家继续显示红色 + 删除线。
        renderHudFromTanks();
        if (isTeamMode() && mode === 'classic') {
          // 经典团队对抗：winnerTeam 为 null 表示双方同时全灭的平局。
          overlayTitle.textContent = msg.winnerTeam && TEAM_META[msg.winnerTeam]
            ? `${teamName(msg.winnerTeam)} 赢下本回合！`
            : '平局！';
        } else {
          overlayTitle.textContent = msg.winnerId
            ? `${nameOf(msg.winnerId)} 获胜本回合！`
            : '平局！';
        }
        // 决胜回合 3 秒后会直接广播 match_end 回大厅，这里不能说"下一回合即将开始"。
        overlaySub.textContent = msg.final
          ? '比赛结束，即将返回房间…'
          : '下一回合即将开始…';
        overlayRound.classList.remove('hidden');
        hideTouchControlsForSettlement(); // 结算遮罩期间收起摇杆和虚拟按钮，避免误触
        break;

      case 'match_end':
        matchEndOverlayActive = true;
        players = msg.scores || players;
        spectators = Array.isArray(msg.spectators) ? msg.spectators : [];
        if (msg.hostId) hostId = msg.hostId;
        syncModeSettings(msg);
        // 整场比赛结束后服务端会把观战者转正；这里同步切换成正式玩家。
        if (myId) {
          if (players.some((p) => p.id === myId)) spectating = false;
          else if (spectators.some((s) => s.id === myId)) spectating = true;
        }
        syncMyTeam();
        updateSpectatorUi();
        // 服务端在整场结束时会把观战者转正；控制条已经隐藏，顺手清掉跟随选择，
        // 下一场再进入观战席时重新从"跟随第一个玩家"开始。
        if (!spectating) resetSpectateState();
        // 关键：这里不能重建 HUD。服务端在 match_end 里已经把观战者转正，
        // 如果按新名单重绘，观战者会立刻从"观战"行跳进红蓝队伍区块；
        // 保留最后一帧 HUD（参赛名单 + 观战行），等遮罩结束回大厅后下一局再重建。
        renderHudFromTanks();
        respawnBanner.classList.add('hidden');
        // 整场结束：收掉可能还在播的开局公告，并给下一场重新记一次展示机会。
        matchIntroPending = true;
        hideMatchIntro();
        if (msg.reason === 'not_enough_players') {
          overlayTitle.textContent = '对手已离开';
          overlaySub.textContent = '即将返回房间…';
        } else if (isTeamMode()) {
          // 团队对抗：winnerTeam 为 null 表示平局（经典团队双灭等）。
          if (msg.winnerTeam && TEAM_META[msg.winnerTeam]) {
            overlayTitle.textContent = `🏆 ${teamWinText(msg.winnerTeam)}`;
          } else {
            overlayTitle.textContent = '平局！';
          }
          overlaySub.textContent = '即将返回房间…';
        } else if (mode === 'brawl') {
          const champion = players.find((p) => p.id === msg.winnerId);
          overlayTitle.textContent = champion
            ? `🏆 ${champion.name} 以 ${champion.score} 杀赢得整场比赛！`
            : `🏆 ${nameOf(msg.winnerId)} 赢得整场比赛！`;
          overlaySub.textContent = '即将返回房间…';
        } else if (mode === 'capture') {
          const champion = players.find((p) => p.id === msg.winnerId);
          overlayTitle.textContent = champion
            ? `🏆 ${champion.name} 以 ${champion.score} 次占领赢得比赛！`
            : `🏆 ${nameOf(msg.winnerId)} 赢得比赛！`;
          overlaySub.textContent = '即将返回房间…';
        } else if (mode === 'collect') {
          const champion = players.find((p) => p.id === msg.winnerId);
          overlayTitle.textContent = champion
            ? `🏆 ${champion.name} 以 ${champion.score} 颗钻石赢得比赛！`
            : `🏆 ${nameOf(msg.winnerId)} 赢得比赛！`;
          overlaySub.textContent = '即将返回房间…';
        } else {
          overlayTitle.textContent = `🏆 ${nameOf(msg.winnerId)} 赢得整场比赛！`;
          overlaySub.textContent = '即将返回房间…';
        }
        overlayRound.classList.remove('hidden');
        hideTouchControlsForSettlement(); // 整场结算同样收起触屏控件
        setTimeout(() => {
          matchEndOverlayActive = false;
          overlayRound.classList.add('hidden');
          capturePoint = null;
          pointCaptureFx = [];
          renderLobby();
          showView('lobby');
        }, 2500);
        break;
    }
  }

  function nameOf(id) {
    const p = players.find((x) => x.id === id);
    return p ? p.name : '玩家';
  }

  // 团队整场结算文案：按当前模式把团队分换算成"击杀 / 占领 / 钻石 / 胜场"。
  function teamWinText(team) {
    const value = teamScoreOf(team);
    const who = teamName(team);
    if (mode === 'capture') return `${who} 以 ${value} 次占领赢得比赛！`;
    if (mode === 'collect') return `${who} 以 ${value} 颗钻石赢得比赛！`;
    if (mode === 'classic') return `${who} 以 ${value} 个回合胜场赢得比赛！`;
    return `${who} 以 ${value} 杀赢得整场比赛！`;
  }

  // 房间级模式设置统一从服务端消息同步，避免 joined / room_update / game_start 各写一套。
  // 注意：不能再用"非 classic 即 brawl"的二元判断，否则 collect / capture 会被静默改成大乱斗。
  function syncModeSettings(msg) {
    if (msg.mode === 'brawl' || msg.mode === 'collect' || msg.mode === 'capture' || msg.mode === 'classic') {
      mode = msg.mode;
    } else {
      mode = 'brawl';
    }
    if (typeof msg.teamMode === 'boolean') teamMode = msg.teamMode;
    if (typeof msg.fixedTeamSpawns === 'boolean') fixedTeamSpawns = msg.fixedTeamSpawns;
    if (typeof msg.darkMode === 'boolean') darkMode = msg.darkMode;
    if (Number.isInteger(msg.killTarget)) killTarget = msg.killTarget;
    if (Number.isInteger(msg.captureTarget)) captureTarget = msg.captureTarget;
    if (Number.isInteger(msg.collectTarget)) collectTarget = msg.collectTarget;
    if (Number.isInteger(msg.winScore)) winScore = msg.winScore;
    if (Number.isFinite(msg.captureTime)) captureTime = msg.captureTime;
    // 只有消息里显式带了 point 才覆盖：match_end 等消息不带据点，不能把上一帧的据点清掉。
    if (msg.point !== undefined) capturePoint = msg.point || null;
    syncTeamStats(msg);
  }

  function normalizeTeamStat(raw) {
    return {
      red: raw && Number.isFinite(raw.red) ? raw.red : 0,
      blue: raw && Number.isFinite(raw.blue) ? raw.blue : 0,
    };
  }

  function sameTeamStat(a, b) {
    return a.red === b.red && a.blue === b.blue;
  }

  // 四类团队统计统一同步：只在真的变化时返回 true，避免 30Hz 的 state 反复重建 HUD DOM。
  function syncTeamStats(msg) {
    if (!msg || typeof msg !== 'object') return false;
    let changed = false;
    const pairs = [
      ['teamKills', 'teamKills'],
      ['teamCaptures', 'teamCaptures'],
      ['teamDiamonds', 'teamDiamonds'],
      ['teamWins', 'teamWins'],
    ];
    for (const [msgKey, localKey] of pairs) {
      if (!msg[msgKey] || typeof msg[msgKey] !== 'object') continue;
      const next = normalizeTeamStat(msg[msgKey]);
      const current = { teamKills, teamCaptures, teamDiamonds, teamWins }[localKey];
      if (sameTeamStat(current, next)) continue;
      if (localKey === 'teamKills') teamKills = next;
      else if (localKey === 'teamCaptures') teamCaptures = next;
      else if (localKey === 'teamDiamonds') teamDiamonds = next;
      else teamWins = next;
      changed = true;
    }
    return changed;
  }

  function resetTeamStats() {
    teamKills = { red: 0, blue: 0 };
    teamCaptures = { red: 0, blue: 0 };
    teamDiamonds = { red: 0, blue: 0 };
    teamWins = { red: 0, blue: 0 };
  }

  function syncMyTeam() {
    const me = players.find((p) => p.id === myId);
    myTeam = me && (me.team === 'red' || me.team === 'blue') ? me.team : null;
  }

  // 对比本帧与上一帧的存活状态，一旦发现"从活着变成死亡"就在坦克当前位置生成一次爆炸特效；
  // 同时对比护盾状态，一旦发现"护盾刚被打破"（人还活着）就生成一次小一号的蓝色火花特效
  function detectDeaths(newTanks) {
    newTanks.forEach((t) => {
      if (prevAlive[t.id] && !t.alive) {
        // 团队对抗用队伍色，普通模式用个人色。
        spawnExplosion(t.x, t.y, displayColor(t));
      } else if (t.alive && prevShield[t.id] && !t.shield) {
        spawnShieldBreak(t.x, t.y);
      }
      prevAlive[t.id] = t.alive;
      prevShield[t.id] = t.shield;
    });
  }

  // ---------- 房间列表渲染 ----------
  // 列表只展示选房间需要的信息：房间名、房间码、人数、状态、房主，
  // 以及开局后的游戏模式和本局地图标签；等待中的房间不展示地图设置。
  function roomStatus(room) {
    if (room.playerCount >= room.maxPlayers) return { label: '已满', cls: 'full' };
    if (room.state !== 'lobby') return { label: '游戏中', cls: 'playing' };
    return { label: '等待中', cls: 'waiting' };
  }

  // 列表项本身就是按钮：等待中的房间直接加入；游戏中的房间以观战身份进入，整场比赛结束后转正。
  function joinRoomFromList(room) {
    if (joinPendingCode) return; // 上一次加入请求还没回来，避免连点发出多个 join_room
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      roomsErrorShow('与服务器断开连接，请重新开始');
      return;
    }
    if (room.playerCount >= room.maxPlayers) {
      roomsErrorShow(`房间已满（最多${room.maxPlayers}人）`);
      return;
    }
    roomsErrorEl.textContent = '';
    joinPendingCode = room.code;
    clearTimeout(joinPendingTimer);
    joinPendingTimer = setTimeout(() => {
      joinPendingCode = null;
    }, 4000);
    send({ type: 'join_room', name: nicknameValue(), code: room.code });
  }

  function renderRooms() {
    roomsListEl.replaceChildren();
    const hasRooms = roomList.length > 0;
    roomsEmptyEl.classList.toggle('hidden', hasRooms);
    roomsCountEl.textContent = hasRooms
      ? `共 ${roomList.length} 个房间`
      : '暂无房间';

    roomList.forEach((room) => {
      // 用 button 而不是 article：整张卡片可点击、可键盘聚焦，按 Enter/空格也能直接加入。
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'room-card';
      card.dataset.code = room.code;
      const status = roomStatus(room);
      const joinable = room.playerCount < room.maxPlayers;
      card.classList.toggle('room-card-joinable', joinable);
      card.title = !joinable ? '房间已满' : `点击加入「${room.name || '未命名房间'}」`;
      card.addEventListener('click', () => joinRoomFromList(room));

      const main = document.createElement('span');
      main.className = 'room-main';

      const top = document.createElement('span');
      top.className = 'room-top';
      const name = document.createElement('span');
      name.className = 'room-name';
      name.textContent = room.name || '未命名房间';
      const badge = document.createElement('span');
      badge.className = `room-badge ${status.cls}`;
      badge.textContent = status.label;
      top.appendChild(name);
      top.appendChild(badge);

      const meta = document.createElement('span');
      meta.className = 'room-meta';

      const codeLabel = document.createElement('span');
      codeLabel.append('房间码 ');
      const code = document.createElement('span');
      code.className = 'room-code';
      code.textContent = room.code;
      codeLabel.appendChild(code);
      meta.appendChild(codeLabel);

      const count = document.createElement('span');
      count.textContent = `玩家 ${room.playerCount}/${room.maxPlayers}`;
      meta.appendChild(count);

      if (room.hostName) {
        const host = document.createElement('span');
        host.textContent = `房主 ${room.hostName}`;
        meta.appendChild(host);
      }

      // 模式与地图徽章：列表只突出"这个房间打什么模式、用什么地图"，
      // 两者都只在开局后显示；等待中的房间还没锁定本局地图。
      if (room.state !== 'lobby') {
        const roomMode = document.createElement('span');
        roomMode.className = 'room-mode';
        roomMode.textContent = `${modeName(room.mode)}${room.teamMode ? ' · 团队' : ''}${room.darkMode ? ' · 暗黑' : ''}`;
        meta.appendChild(roomMode);

        const roomMap = document.createElement('span');
        roomMap.className = 'room-map';
        roomMap.textContent = `地图 ${roomMapLabel(room)}`;
        roomMap.title = room.mapSource === 'custom' && room.customMap
          ? `自定义地图：${room.customMap.name}`
          : `地图类型：${mapTypeName(room.mapType)}，大小：${mapSizeName(room.mapSize)}`;
        meta.appendChild(roomMap);
      }

      main.appendChild(top);
      main.appendChild(meta);
      card.appendChild(main);

      if (joinable) {
        const enter = document.createElement('span');
        enter.className = 'room-enter';
        enter.textContent = '加入 →';
        card.appendChild(enter);
      }

      roomsListEl.appendChild(card);
    });
  }

  // 离开房间后回到列表：清掉上一局的本地状态，避免残留的 HUD/画布数据影响下一次进入房间。
  function resetAfterLeave() {
    myId = null;
    hostId = null;
    roomCode = null;
    roomName = '';
    players = [];
    spectators = [];
    spectating = false;
    resetSpectateState();
    teamMode = false;
    fixedTeamSpawns = true;
    darkMode = false;
    mapSource = 'generated';
    customMapInfo = null;
    customMaps = [];
    resetTeamStats();
    myTeam = null;
    roomList = [];
    maze = null;
    tanks = [];
    bullets = [];
    items = [];
    mines = [];
    diamonds = [];
    capturePoint = null;
    pointCaptureFx = [];
    explosions = [];
    mineFx = [];
    trails = [];
    spawnBlockFx = [];
    hitSparks = [];
    floatTexts = [];
    prevAlive = {};
    prevShield = {};
    prevPos = {};
    hitFlash = {};
    lastHp = {};
    lobbyNameEl.textContent = '----';
    lobbyCodeEl.textContent = '----';
    lobbyPlayersEl.replaceChildren();
    hudScores.replaceChildren();
    hudScores.classList.remove('hud-team-mode');
    matchIntroPending = false;
    matchEndOverlayActive = false;
    hideMatchIntro();
    spectatorBanner.classList.add('hidden');
    respawnBanner.classList.add('hidden');
    overlayRound.classList.add('hidden');
    renderRooms();
  }

  // ---------- 大厅渲染 ----------
  function teamCountsFromPlayers() {
    let red = 0;
    let blue = 0;
    for (const p of players) {
      if (p.team === 'red') red += 1;
      else if (p.team === 'blue') blue += 1;
    }
    return { red, blue };
  }

  function makeLobbyPlayerRow(p) {
    const row = document.createElement('div');
    row.className = 'player-row';
    const dot = document.createElement('span');
    dot.className = 'player-dot';
    // 团队对抗下圆点用队伍色，一眼能看出队友/对手；普通模式保留个人色。
    dot.style.background = isTeamMode() ? teamColor(p.team) : p.color;
    const name = document.createElement('span');
    name.className = 'player-name';
    name.textContent = p.name;
    row.appendChild(dot);
    row.appendChild(name);
    if (p.id === hostId) {
      const tag = document.createElement('span');
      tag.className = 'player-tag';
      tag.textContent = '房主';
      row.appendChild(tag);
    }
    if (isTeamMode()) {
      const badge = document.createElement('span');
      badge.className = `player-team-badge ${p.team === 'blue' ? 'blue' : 'red'}`;
      badge.textContent = teamName(p.team);
      row.appendChild(badge);

      // 只有房主能换队；点击后等服务端 room_update 回来再刷新，不做本地乐观更新。
      if (myId === hostId) {
        const targetTeam = p.team === 'blue' ? 'red' : 'blue';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'player-team-btn';
        btn.textContent = `换到${teamName(targetTeam)}`;
        btn.addEventListener('click', () => {
          send({ type: 'set_player_team', targetId: p.id, team: targetTeam });
        });
        row.appendChild(btn);
      }
    }
    return row;
  }

  function renderLobbyPlayers() {
    lobbyPlayersEl.innerHTML = '';
    if (!isTeamMode()) {
      players.forEach((p) => lobbyPlayersEl.appendChild(makeLobbyPlayerRow(p)));
      return;
    }

    // 团队对抗按红/蓝分组显示，队伍人数直接写在组标题右侧。
    const groups = TEAM_KEYS.map((key) => ({ key, list: players.filter((p) => p.team === key) }));
    const unassigned = players.filter((p) => !TEAM_META[p.team]);
    if (unassigned.length > 0) groups.push({ key: null, list: unassigned });

    groups.forEach(({ key, list }) => {
      const section = document.createElement('div');
      section.className = 'lobby-team-section';
      const head = document.createElement('div');
      head.className = 'lobby-team-head';
      const label = document.createElement('span');
      label.textContent = key ? teamName(key) : '未分队';
      if (key) label.style.color = teamColor(key);
      const count = document.createElement('span');
      count.className = 'lobby-team-count';
      count.textContent = `${list.length} 人`;
      head.appendChild(label);
      head.appendChild(count);
      section.appendChild(head);
      list.forEach((p) => section.appendChild(makeLobbyPlayerRow(p)));
      lobbyPlayersEl.appendChild(section);
    });
  }

  function renderLobby() {
    lobbyNameEl.textContent = roomName || '未命名房间';
    lobbyNameEl.title = lobbyNameEl.textContent;
    lobbyCodeEl.textContent = roomCode || '----';
    renderLobbyPlayers();

    const amHost = myId === hostId;
    const counts = teamCountsFromPlayers();
    if (amHost) {
      if (mapSource === 'custom' && customMaps.length === 0) {
        // 来源选了自定义但一张图都没有：先别让房主白点一次开始。
        btnStart.disabled = true;
        btnStart.textContent = '还没有自定义地图';
      } else if (players.length < 2) {
        btnStart.disabled = true;
        btnStart.textContent = '等待玩家加入…';
      } else if (isTeamMode() && (counts.red === 0 || counts.blue === 0)) {
        btnStart.disabled = true;
        btnStart.textContent = '等待两队都有玩家…';
      } else {
        btnStart.disabled = false;
        btnStart.textContent = isTeamMode()
          ? `开始游戏（红 ${counts.red} · 蓝 ${counts.blue}）`
          : `开始游戏（${players.length}人）`;
      }
    } else {
      btnStart.disabled = true;
      btnStart.textContent = '等待房主开始…';
    }

    renderModePicker();
    renderTeamModeSetting();
    renderFixedTeamSpawnsSetting();
    renderDarkModeSetting();
    renderMapSourcePicker();
    renderMapTypePicker();
    renderCustomMapPicker();
    renderMapPicker();
    renderHpSetting();
    renderKillTargetSetting();
    renderCaptureTargetSetting();
    renderCollectTargetSetting();
    renderWinScoreSetting();
  }

  // 团队模式勾选框：只做只读渲染，点击后等服务端 room_update 回来再更新。
  // 固定团队出生区和「重新分队」都收在 #team-sub-options 里，随团队模式一起显隐。
  function renderTeamModeSetting() {
    const amHost = myId === hostId;
    const on = isTeamMode();
    btnTeamMode.disabled = !amHost;
    btnTeamMode.setAttribute('aria-checked', on ? 'true' : 'false');
    teamSubOptionsEl.classList.toggle('hidden', !on);
    btnShuffleTeams.disabled = !amHost;
  }

  // 固定团队出生区：团队模式的子开关，显隐由 #team-sub-options 统一控制。
  // 自定义地图没画出生区时服务端会按同样的左右出生带算法生成，因此不需要禁用。
  function renderFixedTeamSpawnsSetting() {
    const amHost = myId === hostId;
    btnFixedTeamSpawns.disabled = !amHost;
    btnFixedTeamSpawns.setAttribute('aria-checked', isFixedTeamSpawnsActive() ? 'true' : 'false');
  }

  // 暗黑模式勾选框：与团队模式一样只做只读渲染，点击后等服务端 room_update 回来再更新。
  function renderDarkModeSetting() {
    const amHost = myId === hostId;
    btnDarkMode.disabled = !amHost;
    btnDarkMode.setAttribute('aria-checked', isDarkMode() ? 'true' : 'false');
  }

  // 大厅右侧的地图来源选择：自动生成（按类型/大小）或自定义地图。
  // 和地图类型/大小一样只做只读渲染，点击后等服务端 room_update 回来再改高亮。
  function renderMapSourcePicker() {
    if (!mapSourcePickerEl) return;
    const amHost = myId === hostId;
    mapSourcePickerEl.innerHTML = '';
    MAP_SOURCE_OPTIONS.forEach((opt) => {
      const isActive = opt.key === mapSource;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-type-option' + (isActive ? ' active' : '');
      btn.dataset.mapSource = opt.key;
      btn.disabled = !amHost;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const name = document.createElement('span');
      name.className = 'map-type-option-name';
      name.textContent = opt.name;

      const desc = document.createElement('span');
      desc.className = 'map-type-option-desc';
      desc.textContent = opt.desc;

      btn.appendChild(name);
      btn.appendChild(desc);
      btn.addEventListener('click', () => {
        if (myId !== hostId || mapSource === opt.key) return;
        send({ type: 'set_map_source', source: opt.key });
      });
      mapSourcePickerEl.appendChild(btn);
    });
    syncMapSourcePanels();
  }

  // 来源决定下面显示哪一组：自动生成显示类型/大小，自定义显示地图列表。
  function syncMapSourcePanels() {
    const custom = mapSource === 'custom';
    if (mapTypeGroupEl) mapTypeGroupEl.classList.toggle('hidden', custom);
    if (mapSizeGroupEl) mapSizeGroupEl.classList.toggle('hidden', custom);
    if (customMapGroupEl) customMapGroupEl.classList.toggle('hidden', !custom);
  }

  // 大厅右侧的地图类型选择：房主可点，其他玩家只能看到当前类型（按钮禁用，保持只读）。
  // 来源为自定义地图时整组隐藏，按钮也统一置灰，避免误以为还能改生成参数。
  // 和地图大小一样不做本地乐观更新，点击后等服务端 room_update 回来再改高亮。
  function renderMapTypePicker() {
    const amHost = myId === hostId;
    const locked = mapSource === 'custom';
    mapTypePickerEl.innerHTML = '';
    MAP_TYPE_OPTIONS.forEach((opt) => {
      const isActive = opt.key === mapType;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-type-option' + (isActive ? ' active' : '');
      btn.dataset.mapType = opt.key;
      btn.disabled = !amHost || locked;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const name = document.createElement('span');
      name.className = 'map-type-option-name';
      name.textContent = opt.name;

      const desc = document.createElement('span');
      desc.className = 'map-type-option-desc';
      desc.textContent = opt.desc;

      btn.appendChild(name);
      btn.appendChild(desc);
      btn.addEventListener('click', () => {
        if (myId !== hostId || mapType === opt.key) return;
        send({ type: 'set_map_type', mapType: opt.key });
      });
      mapTypePickerEl.appendChild(btn);
    });
  }

  // 大厅右侧的「地图列表」区块：选项来自服务端启动时自动加载的 data/maps/*.json。
  // 没有地图时不隐藏整个区块：保留「自定义地图」来源的选中态并显示空列表提示。
  function renderCustomMapPicker() {
    if (!customMapPickerEl) return;
    const amHost = myId === hostId;
    customMapPickerEl.innerHTML = '';
    const activeKey = customMapInfo ? customMapInfo.key : '';

    customMaps.forEach((map) => {
      const isActive = map.key === activeKey;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-option' + (isActive ? ' active' : '');
      btn.dataset.customMap = map.key;
      btn.disabled = !amHost;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const name = document.createElement('span');
      name.className = 'map-option-name';
      name.textContent = map.name;

      const dims = document.createElement('span');
      dims.className = 'map-option-dims';
      dims.textContent = `${map.cols}×${map.rows}`;

      btn.appendChild(name);
      btn.appendChild(dims);
      btn.addEventListener('click', () => {
        if (myId !== hostId || activeKey === map.key) return;
        send({ type: 'set_custom_map', customMap: map.key });
      });
      customMapPickerEl.appendChild(btn);
    });

    if (customMapEmptyEl) {
      customMapEmptyEl.classList.toggle('hidden', customMaps.length > 0);
    }
  }

  // 大厅右侧的地图大小选择：房主可点，其他玩家只能看到当前档位（按钮禁用，保持只读）。
  // 不做本地乐观更新——点击后等服务端 room_update 回来再改高亮，
  // 这样房主改档位时所有人的显示始终来自同一份权威状态。
  function renderMapPicker() {
    const amHost = myId === hostId;
    const locked = mapSource === 'custom';
    mapPickerEl.innerHTML = '';
    MAP_OPTIONS.forEach((opt) => {
      const isActive = opt.key === mapSize;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'map-option' + (isActive ? ' active' : '');
      btn.dataset.size = opt.key;
      btn.disabled = !amHost || locked;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const name = document.createElement('span');
      name.className = 'map-option-name';
      name.textContent = opt.name;

      const dims = document.createElement('span');
      dims.className = 'map-option-dims';
      dims.textContent = `${opt.cols} × ${opt.rows}`;

      btn.appendChild(name);
      btn.appendChild(dims);
      btn.addEventListener('click', () => {
        if (myId !== hostId || mapSize === opt.key) return;
        send({ type: 'set_map_size', size: opt.key });
      });
      mapPickerEl.appendChild(btn);
    });
  }

  // ---------- 游戏模式 ----------
  // 大厅右侧的模式选择：大乱斗 / 占点 / 收集 / 经典。团队对抗是下面的独立开关。
  // 和地图/血量一样只做只读渲染，点击后等服务端 room_update 回来再改高亮，
  // 保证所有人看到同一份权威状态。
  function renderModePicker() {
    const amHost = myId === hostId;
    modePickerEl.innerHTML = '';
    MODE_OPTIONS.forEach((opt) => {
      const isActive = opt.key === mode;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mode-option' + (isActive ? ' active' : '');
      btn.dataset.mode = opt.key;
      btn.disabled = !amHost;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');

      const name = document.createElement('span');
      name.className = 'mode-option-name';
      name.textContent = opt.name;

      const tagline = document.createElement('span');
      tagline.className = 'mode-option-tagline';
      tagline.textContent = opt.tagline;

      btn.appendChild(name);
      btn.appendChild(tagline);
      btn.addEventListener('click', () => {
        if (myId !== hostId || mode === opt.key) return;
        send({ type: 'set_mode', mode: opt.key });
      });
      modePickerEl.appendChild(btn);
    });

    modeDescEl.textContent = modeDescription();
    killTargetGroup.classList.toggle('hidden', mode !== 'brawl');
    winScoreGroup.classList.toggle('hidden', mode !== 'classic');
  }

  // 模式说明会随团队对抗开关切换：同一个模式，单人/团队两种胜负口径要说清楚。
  function modeDescription() {
    if (isTeamMode()) {
      if (mode === 'capture') {
        return `红蓝两队抢同一个据点，同队成员合力推进进度；先占领 ${captureTarget} 次的队伍获胜。`;
      }
      if (mode === 'collect') {
        return `钻石计入团队总分，阵亡会掉一半并扣除团队分；先收集 ${collectTarget} 颗的队伍获胜。`;
      }
      if (mode === 'classic') {
        return `每回合淘汰制，淘汰对方全队才算赢下回合；先赢 ${winScore} 个回合的队伍获胜。`;
      }
      return `红蓝两队连续混战，队友免伤；先拿到 ${killTarget} 次团队击杀的队伍获胜。`;
    }
    if (mode === 'brawl') {
      return `所有人连续混战，击毁后还能再上场；先拿到 ${killTarget} 次击杀的人获胜。`;
    }
    if (mode === 'capture') {
      return `场上会刷新一个据点；独自站在圈内 ${captureTime} 秒即可占领一次，先占 ${captureTarget} 次的人获胜。`;
    }
    if (mode === 'collect') {
      return `捡起场上的钻石来加分；阵亡会掉一半已收集的钻石，先收集 ${collectTarget} 颗的人获胜。`;
    }
    return `每回合淘汰制，活到最后的人拿下一回合；先赢 ${winScore} 个回合的人获胜。`;
  }

  // ---------- 大乱斗击杀目标 ----------
  function clampKillTarget(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return killTarget;
    return clampNum(n, MIN_KILLS, MAX_KILLS);
  }

  function renderKillTargetSetting() {
    const amHost = myId === hostId;
    if (document.activeElement !== killTargetInputEl) killTargetInputEl.value = String(killTarget);
    // 团队对抗下同一个输入框表示"队伍总击杀目标"，标题跟着开关切换。
    killTargetLabelEl.textContent = isTeamMode() ? '团队击杀目标' : '击杀目标';
    const disabled = !amHost || mode !== 'brawl';
    killTargetInputEl.disabled = disabled;
    btnKillsMinus.disabled = disabled;
    btnKillsPlus.disabled = disabled;
  }

  function requestKillTarget(value) {
    if (mode !== 'brawl') return;
    const next = clampKillTarget(value);
    killTargetInputEl.value = String(next);
    if (next !== killTarget) send({ type: 'set_kill_target', kills: next });
  }

  killTargetInputEl.addEventListener('change', () => requestKillTarget(killTargetInputEl.value));
  btnKillsMinus.addEventListener('click', () => requestKillTarget(clampKillTarget(killTargetInputEl.value) - 1));
  btnKillsPlus.addEventListener('click', () => requestKillTarget(clampKillTarget(killTargetInputEl.value) + 1));

  // ---------- 占点模式占领目标 ----------
  function clampCaptureTarget(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return captureTarget;
    return clampNum(n, MIN_CAPTURE_TARGET, MAX_CAPTURE_TARGET);
  }

  function renderCaptureTargetSetting() {
    const amHost = myId === hostId;
    captureTargetGroup.classList.toggle('hidden', mode !== 'capture');
    if (document.activeElement !== captureTargetInputEl) captureTargetInputEl.value = String(captureTarget);
    const disabled = !amHost || mode !== 'capture';
    captureTargetInputEl.disabled = disabled;
    btnCaptureMinus.disabled = disabled;
    btnCapturePlus.disabled = disabled;
  }

  function requestCaptureTarget(value) {
    if (mode !== 'capture') return;
    const next = clampCaptureTarget(value);
    captureTargetInputEl.value = String(next);
    if (next !== captureTarget) send({ type: 'set_capture_target', target: next });
  }

  captureTargetInputEl.addEventListener('change', () => requestCaptureTarget(captureTargetInputEl.value));
  btnCaptureMinus.addEventListener('click', () => requestCaptureTarget(clampCaptureTarget(captureTargetInputEl.value) - 1));
  btnCapturePlus.addEventListener('click', () => requestCaptureTarget(clampCaptureTarget(captureTargetInputEl.value) + 1));

  // ---------- 收集模式收集目标 ----------
  function clampCollectTarget(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return collectTarget;
    return clampNum(n, MIN_COLLECT_TARGET, MAX_COLLECT_TARGET);
  }

  function renderCollectTargetSetting() {
    const amHost = myId === hostId;
    collectTargetGroup.classList.toggle('hidden', mode !== 'collect');
    if (document.activeElement !== collectTargetInputEl) collectTargetInputEl.value = String(collectTarget);
    const disabled = !amHost || mode !== 'collect';
    collectTargetInputEl.disabled = disabled;
    btnCollectMinus.disabled = disabled;
    btnCollectPlus.disabled = disabled;
  }

  function requestCollectTarget(value) {
    if (mode !== 'collect') return;
    const next = clampCollectTarget(value);
    collectTargetInputEl.value = String(next);
    if (next !== collectTarget) send({ type: 'set_collect_target', target: next });
  }

  collectTargetInputEl.addEventListener('change', () => requestCollectTarget(collectTargetInputEl.value));
  btnCollectMinus.addEventListener('click', () => requestCollectTarget(clampCollectTarget(collectTargetInputEl.value) - 1));
  btnCollectPlus.addEventListener('click', () => requestCollectTarget(clampCollectTarget(collectTargetInputEl.value) + 1));

  // ---------- 经典模式胜利分数 ----------
  function clampWinScore(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return winScore;
    return clampNum(n, MIN_WIN_SCORE, MAX_WIN_SCORE);
  }

  function renderWinScoreSetting() {
    const amHost = myId === hostId;
    if (document.activeElement !== winScoreInputEl) winScoreInputEl.value = String(winScore);
    const disabled = !amHost || mode !== 'classic';
    winScoreInputEl.disabled = disabled;
    btnWinMinus.disabled = disabled;
    btnWinPlus.disabled = disabled;
  }

  function requestWinScore(value) {
    if (mode !== 'classic') return;
    const next = clampWinScore(value);
    winScoreInputEl.value = String(next);
    if (next !== winScore) send({ type: 'set_win_score', score: next });
  }

  winScoreInputEl.addEventListener('change', () => requestWinScore(winScoreInputEl.value));
  btnWinMinus.addEventListener('click', () => requestWinScore(clampWinScore(winScoreInputEl.value) - 1));
  btnWinPlus.addEventListener('click', () => requestWinScore(clampWinScore(winScoreInputEl.value) + 1));

  // ---------- 初始血量设置 ----------
  // 大厅右侧的初始血量：房主可直接输入 1–10 的整数，也可以用两侧的 −/+ 微调；
  // 其他玩家只能看到当前数值（控件禁用）。和地图大小一样不做本地乐观更新：
  // 改完等服务端 room_update 回来，所有人看到的血量上限始终来自同一份权威状态。
  function clampHpValue(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return maxHp;
    return clampNum(n, MIN_HP, MAX_HP);
  }

  function renderHpSetting() {
    const amHost = myId === hostId;
    // 正在输入时不要覆盖用户正在敲的内容；失焦/发送后自然会被服务端值收敛
    if (document.activeElement !== hpInputEl) hpInputEl.value = String(maxHp);
    hpInputEl.disabled = !amHost;
    btnHpMinus.disabled = !amHost;
    btnHpPlus.disabled = !amHost;
  }

  function requestHp(value) {
    const next = clampHpValue(value);
    hpInputEl.value = String(next);
    if (next !== maxHp) send({ type: 'set_hp', hp: next });
  }

  hpInputEl.addEventListener('change', () => requestHp(hpInputEl.value));
  btnHpMinus.addEventListener('click', () => requestHp(clampHpValue(hpInputEl.value) - 1));
  btnHpPlus.addEventListener('click', () => requestHp(clampHpValue(hpInputEl.value) + 1));

  // ---------- HUD ----------
  // 顶部血量的爱心用内联 SVG 画，颜色跟随 .hud-hp 的 currentColor（残血时整组变红）
  const HEART_PATH = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';

  function makeHeartIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'hud-hp-icon');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', HEART_PATH);
    svg.appendChild(path);
    return svg;
  }

  // 用 state 里的坦克名单兜底同步正式玩家名单：即使某条 room_update 没到，顶部标签也不会残留。
  function syncPlayersFromTanks(currentTanks) {
    if (!Array.isArray(currentTanks)) return false;
    const prevIds = players.map((p) => p.id).join('|');
    const nextIds = currentTanks.map((t) => t.id).join('|');
    if (prevIds === nextIds) return false;
    const oldById = new Map(players.map((p) => [p.id, p]));
    players = currentTanks.map((t) => {
      const old = oldById.get(t.id);
      return {
        id: t.id, name: t.name, color: t.color,
        team: t.team || null,
        score: typeof t.score === 'number' ? t.score : (old ? old.score : 0),
        connected: true,
      };
    });
    return true;
  }

  // 大乱斗没有 round_end 可以携带分数，击杀数只能从每帧 state 同步；
  // 只有真的变化时才要求重建 HUD，避免 30Hz 全量重绘 DOM。
  function syncScoresFromTanks(currentTanks) {
    if (!Array.isArray(currentTanks)) return false;
    let changed = false;
    for (const t of currentTanks) {
      if (typeof t.score !== 'number') continue;
      const p = players.find((x) => x.id === t.id);
      if (p && p.score !== t.score) {
        p.score = t.score;
        changed = true;
      }
    }
    return changed;
  }

  // ---------- 开局公告 ----------
  // 模式与胜负目标只在进入对局时短暂出现一次，不在对局中常驻，避免遮挡地图；
  // 中途加入的观战者不显示（matchIntroPending 在 joined 里就按身份决定是否置位）。
  const MATCH_INTRO_VISIBLE_MS = 2000; // 淡入 0.2s + 停留 1.8s
  const MATCH_INTRO_FADE_OUT_MS = 350; // 与 .match-intro.leaving 的 transition-duration 对齐

  function clearMatchIntroTimers() {
    clearTimeout(matchIntroTimer);
    clearTimeout(matchIntroHideTimer);
    matchIntroTimer = null;
    matchIntroHideTimer = null;
  }

  function showMatchIntro() {
    clearMatchIntroTimers();
    matchIntroEl.classList.remove('hidden', 'leaving');
    // 先让 live region 可见再写文案，读屏才会把这次公告读出来
    matchIntroModeEl.textContent = isTeamMode()
      ? `${modeName(mode)} · 团队对抗`
      : modeName(mode);
    if (isTeamMode()) {
      if (mode === 'capture') {
        matchIntroGoalEl.textContent = `先占领 ${captureTarget} 次据点`;
      } else if (mode === 'collect') {
        matchIntroGoalEl.textContent = `先收集 ${collectTarget} 颗钻石`;
      } else if (mode === 'classic') {
        matchIntroGoalEl.textContent = `先赢 ${winScore} 回合`;
      } else {
        matchIntroGoalEl.textContent = `先达到 ${killTarget} 次团队击杀`;
      }
    } else if (mode === 'brawl') {
      matchIntroGoalEl.textContent = `先达到 ${killTarget} 次击杀`;
    } else if (mode === 'capture') {
      matchIntroGoalEl.textContent = `先占领 ${captureTarget} 次据点`;
    } else if (mode === 'collect') {
      matchIntroGoalEl.textContent = `先收集 ${collectTarget} 颗钻石`;
    } else {
      matchIntroGoalEl.textContent = `先赢 ${winScore} 回合`;
    }
    // 强制回流：从 display:none 切出来的同一帧直接加 .show 不会触发过渡
    void matchIntroEl.offsetWidth;
    matchIntroEl.classList.add('show');
    matchIntroEl.parentElement.classList.add('showing-intro');
    matchIntroTimer = setTimeout(() => {
      matchIntroEl.classList.remove('show');
      matchIntroEl.classList.add('leaving');
      matchIntroHideTimer = setTimeout(() => {
        matchIntroEl.classList.add('hidden');
        matchIntroEl.classList.remove('leaving');
        // 等公告条完全淡出后再让观战横幅回位，避免淡出过程中两者短暂重叠
        matchIntroEl.parentElement.classList.remove('showing-intro');
        matchIntroHideTimer = null;
      }, MATCH_INTRO_FADE_OUT_MS);
      matchIntroTimer = null;
    }, MATCH_INTRO_VISIBLE_MS);
  }

  function hideMatchIntro() {
    clearMatchIntroTimers();
    matchIntroEl.classList.remove('show', 'leaving');
    matchIntroEl.classList.add('hidden');
    matchIntroEl.parentElement.classList.remove('showing-intro');
  }

  // 自己阵亡时在画布上显示复活倒计时；复活、观战、经典模式都自动隐藏。
  function updateRespawnBanner() {
    const self = tanks.find((t) => t.id === myId);
    const showing = hasRespawn() && !spectating && self && !self.alive && self.respawn > 0;
    if (!showing) {
      respawnBanner.classList.add('hidden');
      return;
    }
    respawnBanner.textContent = `${Math.ceil(self.respawn)}s 后复活`;
    respawnBanner.classList.remove('hidden');
  }

  // ---------- 观战控制条 ----------
  // 观战者没有自己的坦克：可以看整图，也可以跟随某名玩家。
  // 控制条悬浮在画布底部：左边是「全图 / 跟随」，只有跟随模式才在右边显示
  // 「上一个 · 当前玩家 · 下一个」，不把全部玩家标签排成一行。
  function updateText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  // 进入 / 离开观战席时复位：默认看全图；跟随目标先取名单第一个（不区分是否存活）。
  function resetSpectateState() {
    spectateMode = 'full';
    spectateTargetId = null;
    spectateTargetIndex = 0;
    spectateTargetDirty = false;
    spectateTargetAlivePrev = null;
  }

  function spectateTargetPlayer() {
    return players.find((p) => p.id === spectateTargetId) || null;
  }

  function spectateTargetTank() {
    return tanks.find((t) => t.id === spectateTargetId) || null;
  }

  // 跟随目标失效（离房）时按它在名单里的原位置顺延；没有目标时取第一个玩家。
  // 这里不看存活状态：阵亡玩家同样可以被跟随，镜头就停在其阵亡位置。
  function ensureSpectateTarget() {
    if (!spectating || spectateMode !== 'follow') return false;
    const index = players.findIndex((p) => p.id === spectateTargetId);
    if (index >= 0) {
      spectateTargetIndex = index;
      return false;
    }
    if (players.length === 0) {
      spectateTargetId = null;
      return false;
    }
    const fallback = players[Math.min(Math.max(spectateTargetIndex, 0), players.length - 1)];
    spectateTargetId = fallback.id;
    spectateTargetIndex = players.indexOf(fallback);
    spectateTargetAlivePrev = null;
    spectateTargetDirty = true;
    return true;
  }

  function setSpectateMode(next) {
    const targetMode = next === 'follow' ? 'follow' : 'full';
    if (spectateMode === targetMode) return;
    spectateMode = targetMode;
    if (spectateMode === 'follow') {
      ensureSpectateTarget();
      // 房间里已经没有任何正式玩家时没有可跟随的人，退回全图，避免镜头无处可去。
      if (!spectateTargetPlayer()) spectateMode = 'full';
    } else {
      spectateTargetDirty = false;
    }
    syncSpectateBar();
    if (!views.game.classList.contains('hidden')) draw(); // 立即重绘，镜头过渡从这一刻开始
  }

  // 「上一个 / 下一个」：按玩家列表顺序循环，不跳过阵亡玩家。
  function stepSpectateTarget(delta) {
    if (players.length === 0) return;
    let index = players.findIndex((p) => p.id === spectateTargetId);
    if (index < 0) index = 0;
    index = (index + delta + players.length) % players.length;
    spectateTargetId = players[index].id;
    spectateTargetIndex = index;
    spectateTargetAlivePrev = null;
    spectateTargetDirty = true; // 从当前视口平移到新目标
    spectateMode = 'follow';
    syncSpectateBar();
    if (!views.game.classList.contains('hidden')) draw();
  }

  // 跟随目标复活时补一次平移：镜头从阵亡位置推到新的出生点。
  // 目标阵亡时只更新控制条文字，镜头停在原地，不做自动换人。
  function trackSpectateTarget() {
    if (!spectating || spectateMode !== 'follow') {
      spectateTargetAlivePrev = null;
      return;
    }
    const tank = spectateTargetTank();
    if (!tank) {
      spectateTargetAlivePrev = null;
      return;
    }
    const alive = !!tank.alive;
    if (spectateTargetAlivePrev === false && alive) spectateTargetDirty = true;
    spectateTargetAlivePrev = alive;
  }

  // 控制条显隐与内容。30Hz 的 state 每帧都会调用，所以只在文字真的变化时写 DOM。
  function syncSpectateBar() {
    const visible = spectating && !views.game.classList.contains('hidden');
    spectatorBar.classList.toggle('hidden', !visible);
    if (!visible) return;

    const follow = spectateMode === 'follow';
    btnSpectateFull.classList.toggle('active', !follow);
    btnSpectateFull.setAttribute('aria-pressed', follow ? 'false' : 'true');
    btnSpectateFollow.classList.toggle('active', follow);
    btnSpectateFollow.setAttribute('aria-pressed', follow ? 'true' : 'false');
    // 全图模式不显示右侧的玩家切换选项。
    spectateTargetNav.classList.toggle('hidden', !follow);
    if (!follow) return;

    const player = spectateTargetPlayer();
    if (!player) {
      spectateTargetDot.style.background = 'var(--muted)';
      updateText(spectateTargetName, '暂无玩家');
      spectateTargetStateEl.classList.add('hidden');
      btnSpectatePrev.disabled = true;
      btnSpectateNext.disabled = true;
      return;
    }

    spectateTargetDot.style.background = isTeamMode() ? teamColor(player.team) : player.color;
    updateText(spectateTargetName, player.name);

    const tank = spectateTargetTank();
    let stateText = '';
    if (tank && !tank.alive) {
      // 阵亡后镜头停在原地；有复活机制时把倒计时一并显示，方便判断还要等多久。
      stateText = hasRespawn() && tank.respawn > 0 ? `阵亡 ${Math.ceil(tank.respawn)}s` : '阵亡';
    } else if (tank && tank.invisible) {
      stateText = '隐身';
    }
    updateText(spectateTargetStateEl, stateText);
    spectateTargetStateEl.classList.toggle('hidden', !stateText);
    spectateTargetStateEl.classList.toggle('dead', !!(tank && !tank.alive));

    const canStep = players.length > 1;
    btnSpectatePrev.disabled = !canStep;
    btnSpectateNext.disabled = !canStep;
  }

  function updateSpectatorUi() {
    spectatorBanner.classList.toggle('hidden', !spectating);
    if (spectating && isTouchDevice) touchControls.classList.add('hidden');
    // 观战者没有坦克：按当前视角模式补齐跟随目标（默认名单第一个玩家），再刷新控制条。
    if (spectating) ensureSpectateTarget();
    syncSpectateBar();
  }

  function makeHudPlayerItem(p) {
    const item = document.createElement('div');
    item.className = 'hud-item';
    item.id = 'hud-' + p.id;
    const dot = document.createElement('span');
    dot.className = 'hud-dot';
    // 团队对抗下 HUD 圆点也用队伍色，和坦克车身保持一致。
    dot.style.background = isTeamMode() ? teamColor(p.team) : p.color;
    const label = document.createElement('span');
    label.className = 'hud-label';
    // 昵称和比分拆成两个 span：阵亡删除线只画在昵称上，比分数字保持清晰可读。
    const name = document.createElement('span');
    name.className = 'hud-name';
    name.textContent = p.name;
    const score = document.createElement('span');
    score.className = 'hud-score';
    score.textContent = ` · ${p.score}`;
    label.appendChild(name);
    label.appendChild(score);
    const hp = document.createElement('span');
    hp.className = 'hud-hp';
    hp.id = 'hud-hp-' + p.id;
    hp.appendChild(makeHeartIcon());
    const hpText = document.createElement('span');
    hpText.className = 'hud-hp-text';
    // 刚开局还没收到 state 时先按满血显示，收到第一帧后就会被真实血量覆盖
    hpText.textContent = `${lastHp[p.id] ?? maxHp}/${maxHp}`;
    hp.appendChild(hpText);
    item.appendChild(dot);
    item.appendChild(label);
    item.appendChild(hp);
    return item;
  }

  function makeHudSpectatorItem(s) {
    const item = document.createElement('div');
    item.className = 'hud-item hud-item-spectator';
    item.id = 'hud-' + s.id;
    const dot = document.createElement('span');
    dot.className = 'hud-dot hud-dot-spectator';
    const label = document.createElement('span');
    label.className = 'hud-label';
    label.textContent = s.name;
    const tag = document.createElement('span');
    tag.className = 'hud-spectator-tag';
    tag.textContent = '观战';
    item.appendChild(dot);
    item.appendChild(label);
    item.appendChild(tag);
    return item;
  }

  // 团队对抗 HUD：红蓝两块面板，标题显示当前模式的团队分 / 目标，下面挂队员。
  function renderTeamHud() {
    const groups = TEAM_KEYS.map((key) => ({
      key,
      list: players.filter((p) => p.team === key),
    }));
    // 理论上开赛后不会出现未分队的人；兜底显示，避免有人从 HUD 里消失。
    const unassigned = players.filter((p) => !TEAM_META[p.team]);
    if (unassigned.length > 0) groups.push({ key: null, list: unassigned });

    groups.forEach(({ key, list }) => {
      const panel = document.createElement('div');
      panel.className = 'hud-team' + (key ? ` team-${key}` : '');
      if (key) panel.dataset.team = key;

      const head = document.createElement('div');
      head.className = 'hud-team-head';
      // 队伍名和「我方」标签放在同一个左侧分组里，标签才会紧跟在队名后面，
      // 而不是被右侧比分挤到中间。
      const title = document.createElement('span');
      title.className = 'hud-team-title';
      const name = document.createElement('span');
      name.className = 'hud-team-name';
      name.textContent = key ? teamName(key) : '未分队';
      if (key) name.style.color = teamColor(key);
      title.appendChild(name);
      if (key && key === myTeam) {
        const selfTag = document.createElement('span');
        selfTag.className = 'hud-team-self-tag';
        selfTag.textContent = '我方';
        title.appendChild(selfTag);
      }

      const score = document.createElement('span');
      score.className = 'hud-team-score';
      // 同一个位置按模式显示"击杀 / 占领 / 钻石 / 胜场 X / 目标"。
      score.textContent = key ? `${teamScoreLabel()} ${teamScoreOf(key)} / ${teamTargetOf()}` : '';
      head.appendChild(title);
      head.appendChild(score);

      const members = document.createElement('div');
      members.className = 'hud-team-members';
      list.forEach((p) => members.appendChild(makeHudPlayerItem(p)));
      panel.appendChild(head);
      panel.appendChild(members);
      hudScores.appendChild(panel);
    });
  }

  function renderHud() {
    hudScores.innerHTML = '';
    const teamActive = isTeamMode();
    hudScores.classList.toggle('hud-team-mode', teamActive);

    if (teamActive) {
      renderTeamHud();
    } else {
      players.forEach((p) => hudScores.appendChild(makeHudPlayerItem(p)));
    }

    // 观战者仍然出现在顶部，但不显示血量/分数，用虚线和「观战」徽章区分。
    // 团队对抗下单独占一行，避免混进某个队伍的成员区。
    if (teamActive && spectators.length > 0) {
      const wrap = document.createElement('div');
      wrap.className = 'hud-spectators';
      spectators.forEach((s) => wrap.appendChild(makeHudSpectatorItem(s)));
      hudScores.appendChild(wrap);
    } else {
      spectators.forEach((s) => hudScores.appendChild(makeHudSpectatorItem(s)));
    }
  }
  function renderHudFromTanks() {
    tanks.forEach((t) => {
      const el = document.getElementById('hud-' + t.id);
      if (el) el.classList.toggle('dead', !t.alive);
      const hpEl = document.getElementById('hud-hp-' + t.id);
      if (hpEl) {
        const hpTextEl = hpEl.querySelector('.hud-hp-text');
        if (hpTextEl) hpTextEl.textContent = `${t.hp}/${maxHp}`;
        // 残血（1/3 及以下）用红色提醒；阵亡后移除红色，恢复成正常绿色。
        // 这里用显式 add/remove 而不是 toggle，保证死亡瞬间一定会清掉 low。
        if (t.alive && t.hp > 0 && t.hp <= maxHp / 3) hpEl.classList.add('low');
        else hpEl.classList.remove('low');
      }
    });
  }

  // ---------- Canvas 绘制 ----------
  // 地图配色由服务端随 game_start 的 maze 下发；缺字段/旧服务端时回退到改版前的固定色。
  const DEFAULT_WALL_COLOR = '#06110F';
  const DEFAULT_FLOOR_COLOR = '#1B4B43';
  const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

  function safeMapColor(value, fallback) {
    return typeof value === 'string' && HEX_COLOR_PATTERN.test(value) ? value : fallback;
  }

  function mapColors() {
    const raw = maze && maze.colors && typeof maze.colors === 'object' ? maze.colors : null;
    return {
      wall: safeMapColor(raw && raw.wall, DEFAULT_WALL_COLOR),
      floor: safeMapColor(raw && raw.floor, DEFAULT_FLOOR_COLOR),
    };
  }

  // 游戏内 UI 主题：色相/饱和度取自当前地图，明暗层级由 TankTheme 统一推导。
  // 只覆盖 #view-game 上的 CSS 变量，所以大厅/房间列表/设置页仍保持原来的固定色板；
  // 语义色（血量、红蓝队、得分黄、据点/道具）不在这里，继续走全局 --green/--red/--blue/--yellow。
  function applyMapTheme() {
    const themeApi = window.TankTheme;
    if (!themeApi || typeof themeApi.buildMapTheme !== 'function') return;
    const palette = themeApi.buildMapTheme(mapColors());
    gameTheme = palette;
    const style = views.game.style;
    style.setProperty('--bg', palette.bg);
    style.setProperty('--panel', palette.panel);
    style.setProperty('--panel-2', palette.panel2);
    style.setProperty('--ink', palette.ink);
    style.setProperty('--text', palette.text);
    style.setProperty('--muted', palette.muted);
    // 半透明底板（触屏控件）和阴影需要纯 RGB 分量，才能保持原来的透明度层级；
    // 这里不靠加一层深色描边/深底来压对比度，颜色本身已经过对比度校验。
    style.setProperty('--game-panel-rgb', palette.rgb.panel);
    style.setProperty('--game-ink-rgb', palette.rgb.ink);
    style.setProperty('--game-text-rgb', palette.rgb.text);
    // 开局公告/观战/复活条使用不透明的主题深色，文字对比度不随地图明暗变化。
    style.setProperty('--game-banner', palette.banner);
    // 画布底色直接使用地图自己的 floor，和场景无缝衔接。
    style.setProperty('--game-floor', palette.floor);
  }

  // 画布里的深色描边/底板统一走主题 ink：默认图仍是原来的 #06110F，
  // 自定义图则变成同色相的很深一档，不会在棕/紫地图上留下绿边。
  function gameInkHex() {
    return gameTheme ? gameTheme.ink : DEFAULT_WALL_COLOR;
  }

  function gameInkRgba(alpha) {
    const rgb = gameTheme ? gameTheme.rgb.ink : '6, 17, 15';
    return `rgba(${rgb}, ${alpha})`;
  }

  // 昵称颜色跟着地板走：浅色地板用深色字，深色地板用浅色字。
  // 暗黑模式下墙体统一画成纯黑，昵称仍然按地板判断，避免浅色图整片看不清。
  // 亮度公式与 map-core.colorLuminance 一致（WCAG 相对亮度）。
  function hexLuminance(value) {
    if (typeof value !== 'string' || !HEX_COLOR_PATTERN.test(value)) return 0;
    const channels = [
      parseInt(value.slice(1, 3), 16) / 255,
      parseInt(value.slice(3, 5), 16) / 255,
      parseInt(value.slice(5, 7), 16) / 255,
    ].map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  // 浅色地板用主题 ink 当字色，深色地板用主题 text；两者都来自当前地图色相，
  // 默认图分别等于原来的 #06110F / #F2FBF9，观感不变。
  function labelUsesDarkText() {
    return hexLuminance(mapColors().floor) > 0.45;
  }

  function labelTextColor() {
    if (labelUsesDarkText()) return gameInkHex();
    return gameTheme ? gameTheme.text : '#F2FBF9';
  }

  // 墙体统一按服务端下发的 rects 画：每面墙都是"中心 + 半宽高 + 角度"，
  // 旋转矩形在 ctx 里先 translate 再 rotate 即可。外边界矩形带 border 标记，
  // 这里跳过它们，继续用 strokeRect 画边框，厚度和边界碰撞墙同为 10px。
  function drawMaze() {
    if (!maze) return;
    const rects = Array.isArray(maze.rects) ? maze.rects : [];
    const colors = mapColors();
    // 暗黑模式下墙体只用纯黑：自定义墙色只在亮处展示，避免视野边缘露出彩色碎片。
    const wallColor = isDarkMode() && !spectating ? '#000000' : colors.wall;
    ctx.fillStyle = wallColor;

    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i];
      if (!rect || rect.border || !(rect.hw > 0) || !(rect.hh > 0)) continue;
      const angle = Number.isFinite(rect.angle) ? rect.angle : 0;
      ctx.save();
      ctx.translate(rect.cx, rect.cy);
      if (angle) ctx.rotate(angle);
      ctx.fillRect(-rect.hw, -rect.hh, rect.hw * 2, rect.hh * 2);
      ctx.restore();
    }
    // 外边框仍用原来的 strokeRect 画；厚度与服务端 WALL_THICK 一致（10px）。
    ctx.strokeStyle = wallColor;
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, worldW - 10, worldH - 10);
  }

  // ---------- 占点模式的据点 ----------
  // 画在地板之上、迷宫墙之下：压在墙上的那一段圆环会被墙盖住，据点看起来是"埋"在场景里，
  // 而不是浮在所有东西最上层。圈本身仍然允许跨墙，只是被墙切断的那截不可见。
  // 一圈搞定，不再分内外：灰色圆槽常驻（圈在哪、还剩多少空间），
  // 进度条同半径、同宽直接压在槽上（谁占了多少）。槽用偏暗的灰而不是浅灰，
  // 这样任何车色压在槽上都比槽亮，灰色玩家（10 号）的进度条也不会和槽糊在一起。
  // 槽是实色而不是半透明，保证跨墙时颜色一致，圆圈不会因为压到迷宫墙而断掉。
  // 争夺状态只由服务端冻结进度，这里不做任何额外样式变化（不换色、不改虚线）。
  const POINT_COLOR = '#F2FBF9';
  const POINT_SLOT_COLOR = '#5C6863';
  const POINT_SLOT_WIDTH = 6;

  function drawCapturePoint() {
    if (!isCaptureMode() || !capturePoint) return;
    const { x, y, radius, progress } = capturePoint;
    // 进度条用占领者颜色：圈是中立的，但"谁在占"必须一眼看出来。
    const ownerColor = capturePoint.ownerColor || POINT_COLOR;
    ctx.save();

    // 槽内极淡底色：只用来快速分辨"圈里 / 圈外"，透明度低到不会压住坦克和子弹
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = POINT_SLOT_COLOR;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();

    // 灰槽：常驻的一圈轨道，空圈时它就是据点的全部信息
    ctx.globalAlpha = 1;
    ctx.strokeStyle = POINT_SLOT_COLOR;
    ctx.lineWidth = POINT_SLOT_WIDTH;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    // 进度条：和槽完全重合（同半径、同线宽），从 12 点方向顺时针把槽填满。
    // 争夺时只是不再增长，形状和颜色都不变。
    if (progress > 0) {
      ctx.strokeStyle = ownerColor;
      ctx.lineWidth = POINT_SLOT_WIDTH;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  // 占领完成 / 换点的扩散环，给玩家一个"刚才发生了什么"的瞬时反馈。
  function drawPointCaptureFx(now) {
    const LIFE = 900;
    pointCaptureFx = pointCaptureFx.filter((f) => now - f.start < LIFE);
    pointCaptureFx.forEach((f) => {
      const t = Math.min(1, (now - f.start) / LIFE);
      ctx.save();
      ctx.globalAlpha = Math.max(0, (1 - t) * 0.85);
      ctx.strokeStyle = f.color;
      ctx.lineWidth = f.kind === 'spawn' ? 2 : 3;
      ctx.beginPath();
      ctx.arc(f.x, f.y, 16 + 84 * t, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    });
  }

  // ---------- 头顶血条 ----------
  const HP_BAR_WIDTH_MAX = 56;

  // 血条颜色随剩余比例变化：绿 → 黄 → 红，残血一眼就能看出来
  function hpColor(ratio) {
    if (ratio > 0.6) return '#06D6A0';
    if (ratio > 0.3) return '#FFD60A';
    return '#E63946';
  }

  // 分段血条：格数 = 房间设置的初始血量（1–10），掉一格就是少 1 点。
  // 格数多时自动收窄格宽，整条宽度封顶 56px，不会比坦克大太多。
  function drawHpBar(t, barY) {
    const total = Math.max(1, maxHp);
    const hp = clampNum(t.hp == null ? total : t.hp, 0, total);
    const gap = total >= 10 ? 1 : 2;
    const barW = Math.min(HP_BAR_WIDTH_MAX, total * 8);
    const segW = (barW - (total - 1) * gap) / total;
    const x0 = clampNum(t.x - barW / 2, LABEL_PAD, worldW - barW - LABEL_PAD);
    const y = clampNum(barY, 2, worldH - 9);
    const color = hpColor(hp / total);

    ctx.save();
    // 深色背板：用主题 ink，压在绿色地面、白色名字还是特效上都看得清
    ctx.fillStyle = gameInkHex();
    ctx.beginPath();
    ctx.roundRect(x0 - 2, y - 2, barW + 4, 9, 3);
    ctx.fill();

    for (let i = 0; i < total; i++) {
      ctx.fillStyle = i < hp ? color : 'rgba(242, 251, 249, 0.16)';
      ctx.fillRect(x0 + i * (segW + gap), y, segW, 5);
    }
    ctx.restore();
  }

  // 车身上方的状态文字：分段血条 + 昵称。向上放不下时整体挪到车下。
  // 单独抽出来，暗黑遮罩画完后会再调用一次，把自己的昵称/血量盖回黑幕之上。
  function drawTankLabel(t) {
    ctx.save();
    const textColor = labelTextColor();
    ctx.fillStyle = textColor;
    // 名字可能压到墙上：用相反色描一圈细边，浅色地板和深色墙都能看清。
    // 深色那一侧同样跟随主题 ink，避免棕/紫地图的昵称边还是绿色。
    ctx.strokeStyle = labelUsesDarkText()
      ? 'rgba(242, 251, 249, 0.85)'
      : gameInkRgba(0.85);
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.font = '600 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    // 血条紧贴车身上沿，名字再往上一点。坦克可以贴着地图边缘移动，
    // 上方空间不够时（名字会顶出 canvas）就把"血条+名字"整体挪到坦克下方，
    // 两者不会互相压住，也不会被裁掉。
    const belowLabel = t.y - 29 < LABEL_TOP_PAD;
    drawHpBar(t, belowLabel ? t.y + 20 : t.y - 22);

    const textWidth = ctx.measureText(t.name).width;
    const labelX = clampNum(t.x, textWidth / 2 + LABEL_PAD, worldW - textWidth / 2 - LABEL_PAD);
    const labelY = clampNum(belowLabel ? t.y + 40 : t.y - 29, LABEL_TOP_PAD, worldH - LABEL_PAD);
    ctx.strokeText(t.name, labelX, labelY);
    ctx.fillText(t.name, labelX, labelY);
    ctx.restore();
  }

  function drawTank(t, now) {
    const isSelf = t.id === myId;
    // 阵亡后不画任何残影：车体直接消失，只留死亡爆炸特效
    if (!t.alive) return;
    // 别人视角：隐身的坦克完全不画（车身、炮管、护盾光环、名字全部跳过）
    if (t.invisible && !isSelf) return;
    // 重生动画期间：服务端判定这辆坦克还没有实体，所以只画正在凝聚的车身，
    // 名字、血条、护盾环、出生保护环全部等实体出现后再画。
    const spawning = t.spawnAnim > 0;
    // 团队对抗统一用队伍色；普通模式保留每名玩家的个人颜色。
    const bodyColor = displayColor(t);

    ctx.save();
    ctx.translate(t.x, t.y);
    // 自己视角：自己隐身时整体变半透明，直观提示"我现在是隐身状态"
    if (t.invisible && isSelf) ctx.globalAlpha *= SELF_INVISIBLE_ALPHA;
    ctx.rotate(t.angle);

    ctx.strokeStyle = gameInkHex();
    ctx.lineWidth = 3;

    // 重生动画：从 5 倍大小、完全透明开始，一边收缩一边淡入到正常大小。
    // 用 easeOutCubic 让收缩先快后慢，落定感更自然。
    if (spawning) {
      const p = clampNum(1 - t.spawnAnim / spawnAnimTime, 0, 1);
      const e = 1 - Math.pow(1 - p, 3);
      const s = SPAWN_ANIM_SCALE + (1 - SPAWN_ANIM_SCALE) * e;
      ctx.scale(s, s);
      // 描边宽度要除以缩放倍数，否则放大阶段描边会跟着变粗
      ctx.lineWidth = 3 / s;
      ctx.globalAlpha *= SPAWN_ANIM_ALPHA + (1 - SPAWN_ANIM_ALPHA) * e;
    }

    // 车身（最底层的方形履带车体）
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.roundRect(-15, -15, 30, 30, 6);
    ctx.fill();
    ctx.stroke();

    // 炮管（叠在车身之上，从中心向车头方向伸出；根部会被后画的炮塔圆盘盖住）
    ctx.fillStyle = gameInkHex();
    ctx.fillRect(0, -4, 24, 8);

    // 三连发就绪：主炮管两侧各加一根短侧炮管，视觉上变成三管炮，
    // 直观对应"下一发会打出扇形三连发"，用完（tripleReady 变 false）侧炮管立刻消失。
    if (t.alive && t.tripleReady) {
      ctx.fillStyle = ITEM_COLORS.triple;
      ctx.fillRect(2, -11, 16, 5);
      ctx.fillRect(2, 6, 16, 5);
    } else if (t.alive && t.homingReady) {
      // 追踪弹就绪：炮口加一个紫色菱形标记，直观对应"下一发会拐弯追人"，
      // 和三连发互斥，用完（homingReady 变 false）标记立刻消失。
      ctx.save();
      ctx.translate(26, 0);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = ITEM_COLORS.homing;
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2;
      ctx.fillRect(-5, -5, 10, 10);
      ctx.strokeRect(-5, -5, 10, 10);
      ctx.restore();
    } else if (t.alive && t.laserReady) {
      // 激光就绪：炮口前端加一个青色发射器标记（竖直发光块），
      // 直观对应"下一发会射出一条反弹射线"；四者互斥，用完立刻消失。
      ctx.save();
      ctx.translate(19, 0);
      ctx.fillStyle = ITEM_COLORS.laser;
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2;
      ctx.fillRect(-2, -7, 5, 14);
      ctx.strokeRect(-2, -7, 5, 14);
      ctx.restore();
    } else if (t.alive && t.mineReady) {
      // 地雷就绪：炮口前端画一个深色地雷盘 + 红色指示灯，
      // 直观对应"下一发会向前抛出地雷"；与另外三种"下一发"道具互斥。
      ctx.save();
      ctx.translate(19, 0);
      ctx.fillStyle = ITEM_COLORS.mine;
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FF3B30';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 炮塔圆盘（最上层，压住炮管根部，只露出伸出去的炮管）
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 受击闪白：命中后的一小段时间里在车身上叠一层白色，给出"挨打了"的即时反馈
    const flashStart = hitFlash[t.id];
    if (flashStart !== undefined) {
      const flashT = (now - flashStart) / HIT_FLASH_DURATION;
      if (flashT < 1) {
        ctx.globalAlpha *= 0.65 * (1 - flashT);
        ctx.fillStyle = '#F2FBF9';
        ctx.beginPath();
        ctx.roundRect(-15, -15, 30, 30, 6);
        ctx.fill();
      }
    }

    ctx.restore();

    if (t.alive && !spawning) {
      ctx.save();
      if (t.invisible && isSelf) ctx.globalAlpha *= SELF_INVISIBLE_ALPHA;

      // 护盾：一圈蓝色虚线光环，直观提示"还能再扛一发"
      if (t.shield) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(t.x, t.y, TANK_RADIUS + 7, 0, Math.PI * 2);
        ctx.strokeStyle = ITEM_COLORS.shield;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // 出生无敌：白色细环 + 剩余时间进度弧。和道具护盾（蓝色虚线环）在颜色和
      // 线型上都不同，玩家一眼能分清"刚出生的 3 秒保护"和"捡到的护盾"。
      // spawnProtect 是剩余秒数，进度弧随剩余时间收短。
      if (t.spawnProtect > 0) {
        const remain = Math.min(SPAWN_PROTECT_TIME, Math.max(0, t.spawnProtect));
        const frac = remain / SPAWN_PROTECT_TIME;
        const ringR = TANK_RADIUS + 10;

        ctx.save();
        ctx.beginPath();
        ctx.arc(t.x, t.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(242, 251, 249, 0.25)';
        ctx.lineWidth = 2;
        ctx.stroke();

        // 进度弧从 12 点方向顺时针展开，弧长 = 剩余时间比例
        ctx.beginPath();
        ctx.arc(t.x, t.y, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.strokeStyle = '#F2FBF9';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    // 昵称/血条不在这里画：统一由 drawOtherTankLabels() / drawSelfStatus() 在车体和特效之后绘制。
  }

  // 别人的标签：先于别人的飘字和黑幕绘制；暗黑模式下会被黑幕压暗。
  function drawOtherTankLabels() {
    for (const t of tanks) {
      if (t.id === myId) continue; // 自己的标签由 drawSelfStatus 统一画
      if (!t.alive || t.spawnAnim > 0) continue; // 阵亡 / 重生动画期间没有实体
      if (t.invisible) continue; // 别人隐身时整辆坦克都看不到，标签也不画
      drawTankLabel(t);
    }
  }


  // ---------- 车旁弹药指示器（只有自己看得到） ----------
  // 服务端只把弹药私发给本人，其他坦克没有弹药数据，所以这里只画 myId 这一辆。
  // 位置默认贴在车身右侧；右边放不下就翻到左侧，再 clamp 进画布，避免贴边被裁。
  const AMMO_PIP_W = 4;
  const AMMO_PIP_H = 9;
  const AMMO_PIP_GAP = 2;
  const AMMO_BADGE_PAD_X = 6;
  const AMMO_BADGE_H = 25; // 上内边距 + 弹条高 + 进度条 + 下内边距

  function drawAmmoBadge() {
    const self = tanks.find((t) => t.id === myId);
    if (!self || !self.alive) return;
    if (self.spawnAnim > 0) return; // 重生动画期间还没有实体，角标等实体出现后再显示

    const max = Math.max(1, myAmmoMax);
    const ammo = clampNum(myAmmo, 0, max);
    const empty = ammo <= 0;
    const contentW = max * AMMO_PIP_W + (max - 1) * AMMO_PIP_GAP;
    const badgeW = contentW + AMMO_BADGE_PAD_X * 2;

    let bx = self.x + TANK_RADIUS + 12;
    if (bx + badgeW > worldW - LABEL_PAD) {
      bx = self.x - TANK_RADIUS - 12 - badgeW;
    }
    bx = clampNum(bx, LABEL_PAD, worldW - badgeW - LABEL_PAD);
    const by = clampNum(self.y - AMMO_BADGE_H / 2, LABEL_PAD, worldH - AMMO_BADGE_H - LABEL_PAD);

    ctx.save();

    // 空弹只保留静态红边提示，不做闪烁/脉冲动画
    ctx.fillStyle = gameInkRgba(0.80);
    ctx.beginPath();
    ctx.roundRect(bx, by, badgeW, AMMO_BADGE_H, 5);
    ctx.fill();
    ctx.strokeStyle = empty ? '#E63946' : 'rgba(242, 251, 249, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 弹条：实心 = 还能打，空心 = 已经打掉
    const pipY = by + 5;
    for (let i = 0; i < max; i++) {
      const px = bx + AMMO_BADGE_PAD_X + i * (AMMO_PIP_W + AMMO_PIP_GAP);
      ctx.fillStyle = i < ammo ? '#FFD60A' : 'rgba(242, 251, 249, 0.14)';
      ctx.beginPath();
      ctx.roundRect(px, pipY, AMMO_PIP_W, AMMO_PIP_H, 1.5);
      ctx.fill();
    }

    // 装填进度：只显示"当前这一发"的进度条，满弹时为空
    const barX = bx + AMMO_BADGE_PAD_X;
    const barW = badgeW - AMMO_BADGE_PAD_X * 2;
    const barY = by + 19;
    ctx.fillStyle = 'rgba(242, 251, 249, 0.14)';
    ctx.fillRect(barX, barY, barW, 2.5);
    if (ammo < max && myAmmoReload > 0) {
      ctx.fillStyle = '#FFD60A';
      ctx.fillRect(barX, barY, barW * clampNum(myAmmoReload, 0, 1), 2.5);
    }
    ctx.restore();
  }

  // 自己的昵称、分段血条、弹药面板：两种模式都在同一位置绘制。
  // 这三样是操作必需的信息，但都画在世界坐标里：昵称/血条可能被贴身的墙挡进阴影，
  // 弹药角标挂在车身侧面、本来就有一部分超出 60px 近身圈，背对时会被涂黑。
  // 暗黑模式下它画在黑幕之上，其他玩家仍然照常被视野遮挡，只有自己这一份永远可见。
  function drawSelfStatus() {
    if (spectating) return;
    const self = tanks.find((t) => t.id === myId);
    if (!self || !self.alive || self.spawnAnim > 0) return;
    drawTankLabel(self);
    drawAmmoBadge();
  }

  function drawBullet(b) {
    // 团队对抗下弱化队友的子弹。
    const owner = tanks.find((t) => t.id === b.owner);
    const isTeammateBullet = isTeamMode()
      && !!myTeam
      && b.owner !== myId
      && !!owner
      && owner.team === myTeam;

    if (isTeammateBullet) {
      ctx.save();
      ctx.globalAlpha *= TEAMMATE_BULLET_ALPHA;
    }
    ctx.beginPath();
    ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = b.homing ? ITEM_COLORS.homing : '#F2FBF9';
    ctx.strokeStyle = gameInkHex();
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    if (isTeammateBullet) ctx.restore();
  }

  // ---------- 死亡爆炸特效 ----------
  const EXPLOSION_DURATION = 420; // ms，短促干脆，不拖沓
  const EXPLOSION_PARTICLES = 9;

  function spawnExplosion(x, y, color) {
    const particles = [];
    for (let i = 0; i < EXPLOSION_PARTICLES; i++) {
      // 均匀分布一圈角度，再加一点随机抖动，避免看起来太规整
      const angle = (Math.PI * 2 * i) / EXPLOSION_PARTICLES + (Math.random() - 0.5) * 0.5;
      const dist = 22 + Math.random() * 20; // 每个碎片最终飞出的距离(px)
      const size = 3 + Math.random() * 3;
      particles.push({ angle, dist, size });
    }
    explosions.push({ x, y, color, particles, start: performance.now() });
  }

  function drawExplosions(now) {
    explosions = explosions.filter((e) => now - e.start < EXPLOSION_DURATION);
    explosions.forEach((e) => {
      const t = (now - e.start) / EXPLOSION_DURATION; // 0..1
      const ease = 1 - Math.pow(1 - t, 2); // 先快后慢，冲击感更强
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);

      // 飞散的坦克碎片，用坦克自身颜色 + 统一的深色描边，贴合整体扁平描边风格
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2;
      ctx.fillStyle = e.color;
      e.particles.forEach((p) => {
        const px = e.x + Math.cos(p.angle) * p.dist * ease;
        const py = e.y + Math.sin(p.angle) * p.dist * ease;
        const r = Math.max(0.1, p.size * (1 - t));
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });

      ctx.restore();
    });
  }

  // ---------- 护盾破碎小火花 ----------
  let shieldBreaks = [];
  const SHIELD_BREAK_DURATION = 300; // ms，比死亡爆炸更短促
  const SHIELD_BREAK_PARTICLES = 6;

  function spawnShieldBreak(x, y) {
    const particles = [];
    for (let i = 0; i < SHIELD_BREAK_PARTICLES; i++) {
      const angle = (Math.PI * 2 * i) / SHIELD_BREAK_PARTICLES + (Math.random() - 0.5) * 0.4;
      const dist = 14 + Math.random() * 10;
      particles.push({ angle, dist });
    }
    shieldBreaks.push({ x, y, particles, start: performance.now() });
  }

  function drawShieldBreaks(now) {
    shieldBreaks = shieldBreaks.filter((e) => now - e.start < SHIELD_BREAK_DURATION);
    shieldBreaks.forEach((e) => {
      const t = (now - e.start) / SHIELD_BREAK_DURATION;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = ITEM_COLORS.shield;
      e.particles.forEach((p) => {
        const px = e.x + Math.cos(p.angle) * p.dist * t;
        const py = e.y + Math.sin(p.angle) * p.dist * t;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.1, 2.5 * (1 - t)), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });
  }

  // ---------- 出生保护格挡火花 ----------
  // 服务端在子弹被 3 秒出生保护吸收时广播 spawn_block（带命中点），
  // 这里画一圈快速扩散淡出的白色圆环，比只让子弹凭空消失更容易看懂。
  const SPAWN_BLOCK_DURATION = 300; // ms

  function drawSpawnBlocks(now) {
    spawnBlockFx = spawnBlockFx.filter((e) => now - e.start < SPAWN_BLOCK_DURATION);
    spawnBlockFx.forEach((e) => {
      const t = (now - e.start) / SPAWN_BLOCK_DURATION; // 0..1
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.beginPath();
      ctx.arc(e.x, e.y, 5 + 14 * t, 0, Math.PI * 2);
      ctx.strokeStyle = '#F2FBF9';
      ctx.lineWidth = 2.5 * (1 - t) + 0.5;
      ctx.stroke();
      ctx.restore();
    });
  }

  // ---------- 激光光束 ----------
  // 服务端在发射的同一 tick 广播一次激光折线；这里用 0.35 秒把它画成
  // "外层青色辉光 + 内层白色芯线"并整体淡出，命中点补一圈小光晕。
  const LASER_FX_DURATION = 350; // ms
  const LASER_GLOW_WIDTH = 9;
  const LASER_CORE_WIDTH = 2.5;

  function strokeLaserPath(points) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
  }

  function drawLasers(now) {
    laserFx = laserFx.filter((e) => now - e.start < LASER_FX_DURATION);
    laserFx.forEach((e) => {
      const t = (now - e.start) / LASER_FX_DURATION; // 0..1
      const alpha = Math.max(0, 1 - t);
      const points = e.points || [];
      if (points.length < 2) return;

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // 外层辉光：宽、透明度低；用 lighter 让它在深色地面上更像"发光"
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * 0.35;
      ctx.strokeStyle = ITEM_COLORS.laser;
      ctx.lineWidth = LASER_GLOW_WIDTH;
      strokeLaserPath(points);

      // 内层白色芯线：细、亮，保证任何背景上都看得清路径
      ctx.globalAlpha = alpha * 0.95;
      ctx.strokeStyle = '#F2FBF9';
      ctx.lineWidth = LASER_CORE_WIDTH;
      strokeLaserPath(points);

      // 命中点小光晕：和 damage 的黄色火花叠加时不会打架
      ctx.globalAlpha = alpha * 0.8;
      ctx.fillStyle = ITEM_COLORS.laser;
      (e.hits || []).forEach((h) => {
        ctx.beginPath();
        ctx.arc(h.x, h.y, 5 + 6 * t, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });
  }

  // ---------- 受击火花 / 掉血飘字 ----------
  // 服务端把真正掉血的命中点广播成 damage，这里画几颗短促的黄色火花并飘一个 -1；
  // 死亡爆炸仍然由 detectDeaths 负责，两者互不冲突。
  const HIT_FLASH_DURATION = 160; // ms，车身闪白
  const HIT_SPARK_DURATION = 260; // ms
  const HIT_SPARK_PARTICLES = 5;
  let hitSparks = []; // 受击火花：{x, y, particles, start}
  let floatTexts = []; // 飘字：{x, y, text, color, start}

  function spawnHitSpark(x, y) {
    const particles = [];
    for (let i = 0; i < HIT_SPARK_PARTICLES; i++) {
      const angle = (Math.PI * 2 * i) / HIT_SPARK_PARTICLES + (Math.random() - 0.5) * 0.6;
      const dist = 10 + Math.random() * 8;
      particles.push({ angle, dist });
    }
    hitSparks.push({ x, y, particles, start: performance.now() });
  }

  function drawHitSparks(now) {
    hitSparks = hitSparks.filter((e) => now - e.start < HIT_SPARK_DURATION);
    hitSparks.forEach((e) => {
      const t = (now - e.start) / HIT_SPARK_DURATION; // 0..1
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#FFD60A';
      e.particles.forEach((p) => {
        const px = e.x + Math.cos(p.angle) * p.dist * t;
        const py = e.y + Math.sin(p.angle) * p.dist * t;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.1, 2.5 * (1 - t)), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });
  }

  const FLOAT_TEXT_DURATION = 700; // ms

  // ownerId 用来区分“自己的飘字”和“别人的飘字”：暗黑模式下自己的飘字要
  // 补画在黑幕之上，压住自己的标签和弹药面板；别人的飘字仍然留在黑幕之下。
  function spawnFloatText(x, y, text, color, ownerId = null) {
    floatTexts.push({ x, y, text, color, start: performance.now(), ownerId });
  }

  function drawFloatTexts(now, scope = 'all') {
    floatTexts = floatTexts.filter((f) => now - f.start < FLOAT_TEXT_DURATION);
    floatTexts.forEach((f) => {
      const isSelf = myId !== null && f.ownerId === myId;
      if (scope === 'self' && !isSelf) return;
      if (scope === 'others' && isSelf) return;
      const t = (now - f.start) / FLOAT_TEXT_DURATION; // 0..1
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = f.color;
      ctx.font = '800 14px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // 一边上飘一边淡出
      ctx.fillText(f.text, f.x, f.y - 22 * t);
      ctx.restore();
    });
  }

  // ---------- 加速拖尾特效 ----------
  // 只要坦克处于加速状态且这一帧确实发生了位移，就在"车身移动前的位置"撒一颗
  // 会原地淡出的粒子，坦克跑过去后连续的粒子自然连成一条跟随移动方向的尾迹；
  // 静止不动（比如加速中被墙卡住）时不再产生新粒子，尾迹也就自然收尾变短。
  const TRAIL_DURATION = 380; // ms
  const TRAIL_MIN_MOVE = 0.6; // px，这一帧位移小于此值视为没有移动，不生成粒子

  function updateSpeedTrails(newTanks) {
    newTanks.forEach((t) => {
      const prev = prevPos[t.id];
      if (t.alive && t.speedBoost && prev) {
        const dx = t.x - prev.x;
        const dy = t.y - prev.y;
        const dist = Math.hypot(dx, dy);
        if (dist > TRAIL_MIN_MOVE) {
          // 粒子生成在坦克中心稍微往"来时方向"偏移一点的位置，让尾迹看起来是
          // 从车身后方甩出来的，而不是刚好叠在车身正中心
          const nx = dx / dist, ny = dy / dist;
          trails.push({
            x: t.x - nx * TANK_RADIUS * 0.5,
            y: t.y - ny * TANK_RADIUS * 0.5,
            start: performance.now(),
            ownerId: t.id,
            invisible: !!t.invisible,
          });
        }
      }
      prevPos[t.id] = { x: t.x, y: t.y };
    });
  }

  function drawTrails(now) {
    trails = trails.filter((p) => now - p.start < TRAIL_DURATION);
    trails.forEach((p) => {
      if (p.invisible && p.ownerId !== myId) return; // 别人隐身时，拖尾也要完全隐藏
      const t = (now - p.start) / TRAIL_DURATION; // 0..1
      ctx.save();
      let alpha = Math.max(0, 0.55 * (1 - t));
      if (p.invisible && p.ownerId === myId) alpha *= SELF_INVISIBLE_ALPHA; // 自己视角看自己的拖尾也是半透明
      ctx.globalAlpha = alpha;
      ctx.fillStyle = ITEM_COLORS.speed;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.1, 8 * (1 - t)), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // ---------- 场上道具 ----------
  const ITEM_ICON_RADIUS = 13;

  function drawItems() {
    items.forEach((it) => {
      const color = ITEM_COLORS[it.type] || '#F2FBF9';
      ctx.save();
      ctx.translate(it.x, it.y);

      ctx.beginPath();
      ctx.arc(0, 0, ITEM_ICON_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2.5;
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = gameInkHex();
      ctx.font = '800 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ITEM_GLYPHS[it.type] || '?', 0, 1);
      ctx.restore();
    });
  }

  // ---------- 地雷 ----------
  // 服务端只把"完全部署"的地雷发给本人（观战者除外）；飞行中、布防倒计时中的雷
  // 所有人都收得到。所以这里收到什么就画什么，只有 deployed 的隐藏雷才半透明。
  // 造型保持简洁：深色圆盘 + 红色中心点；飞行和布防使用同一套样式。
  const MINE_ICON_RADIUS = 8;
  const MINE_HIDDEN_ALPHA = 0.45;
  const MINE_FX_DURATION = 520;
  const MINE_FX_PARTICLES = 10;

  function drawMines() {
    mines.forEach((m) => {
      const isSelf = myId !== null && m.owner === myId;
      // 只有完全部署完成（deployed）的雷才是隐藏雷：本人/观战者用半透明画。
      // 飞行中、布防倒计时中的雷对所有玩家和观战者都可见，保持完全不透明。
      const hiddenMine = m.deployed === true && (isSelf || spectating);

      ctx.save();
      ctx.translate(m.x, m.y);

      if (hiddenMine) ctx.globalAlpha *= MINE_HIDDEN_ALPHA;

      ctx.fillStyle = ITEM_COLORS.mine;
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, MINE_ICON_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FF3B30';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // ---------- 地雷爆炸 ----------
  function spawnMineExplosion(x, y) {
    const particles = [];
    for (let i = 0; i < MINE_FX_PARTICLES; i++) {
      const angle = (Math.PI * 2 * i) / MINE_FX_PARTICLES + (Math.random() - 0.5) * 0.5;
      const dist = 18 + Math.random() * 18;
      particles.push({ angle, dist, size: 2 + Math.random() * 2.5 });
    }
    mineFx.push({ x, y, particles, start: performance.now() });
  }

  function drawMineExplosions(now) {
    mineFx = mineFx.filter((e) => now - e.start < MINE_FX_DURATION);
    mineFx.forEach((e) => {
      const t = Math.min(1, (now - e.start) / MINE_FX_DURATION);
      ctx.save();
      // 冲击环
      ctx.globalAlpha = Math.max(0, 0.9 * (1 - t));
      ctx.strokeStyle = '#FF8A3D';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(e.x, e.y, 8 + 40 * t, 0, Math.PI * 2);
      ctx.stroke();
      // 中心闪光
      ctx.globalAlpha = Math.max(0, 0.45 * (1 - t));
      ctx.fillStyle = '#FFD60A';
      ctx.beginPath();
      ctx.arc(e.x, e.y, 14 * (1 - t) + 2, 0, Math.PI * 2);
      ctx.fill();
      // 火花
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#FF8A3D';
      e.particles.forEach((p) => {
        const px = e.x + Math.cos(p.angle) * p.dist * t;
        const py = e.y + Math.sin(p.angle) * p.dist * t;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.1, p.size * (1 - t)), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    });
  }

  // ---------- 收集模式的钻石 ----------
  // 用简洁的切面宝石造型：平顶、宽肩、尖底，顶部一块亮面，不再用菱形轮廓。
  // 钻石画在地板/迷宫之上、坦克之下；贴墙时被坦克挡住也不会影响拾取判定。
  function drawDiamonds() {
    if (!isCollectMode()) return;
    const r = DIAMOND_ICON_RADIUS;
    const topY = -r * 0.62;
    const shoulderY = -r * 0.06;
    const topHalf = r * 0.5;
    const sideX = r * 0.9;
    const bottomY = r * 0.9;

    diamonds.forEach((d) => {
      ctx.save();
      ctx.translate(d.x, d.y);

      // 宝石主体
      ctx.beginPath();
      ctx.moveTo(-topHalf, topY);
      ctx.lineTo(topHalf, topY);
      ctx.lineTo(sideX, shoulderY);
      ctx.lineTo(0, bottomY);
      ctx.lineTo(-sideX, shoulderY);
      ctx.closePath();
      ctx.fillStyle = DIAMOND_COLOR;
      ctx.strokeStyle = gameInkHex();
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.fill();
      ctx.stroke();

      // 顶部切面：比主体亮一号，做出宝石的切割感
      ctx.beginPath();
      ctx.moveTo(-topHalf, topY);
      ctx.lineTo(topHalf, topY);
      ctx.lineTo(r * 0.28, -r * 0.16);
      ctx.lineTo(-r * 0.28, -r * 0.16);
      ctx.closePath();
      ctx.fillStyle = '#A9E9FF';
      ctx.fill();
      ctx.strokeStyle = gameInkRgba(0.45);
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // 两道从顶部切面收到尖底的棱线
      ctx.beginPath();
      ctx.moveTo(-r * 0.28, -r * 0.16);
      ctx.lineTo(0, bottomY);
      ctx.lineTo(r * 0.28, -r * 0.16);
      ctx.stroke();

      ctx.restore();
    });
  }

  // ---------- 激光路径预览 ----------
  // 只有自己手里有激光时，服务端才会在 ammo 消息里私发这条折线；
  // 用虚线画在坦克/子弹下面，发射前就能看到反弹后的整条路径。
  // 预览不参与命中判定，开火后服务端下一帧会把它置空，虚线立即消失。
  function drawLaserPreview() {
    if (spectating) return;
    const self = tanks.find((t) => t.id === myId);
    if (!self || !self.alive || !self.laserReady) return;
    const points = laserPreview;
    if (!points || points.length < 2) return;

    ctx.save();
    ctx.strokeStyle = ITEM_COLORS.laser;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.65;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 终点小圆点：提示固定长度会在哪里耗尽
    const end = points[points.length - 1];
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = ITEM_COLORS.laser;
    ctx.beginPath();
    ctx.arc(end.x, end.y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ---------- 暗黑模式：视野遮罩 ----------
  // 视野形状 = 面朝 90° 扇形 + 近身小圈，直接按理想形状挖出硬边视野，
  // 再用每堵墙的阴影多边形把墙后整块涂黑；视野边界保持硬边，不做渐变。
  // 观战者不受影响（看全图），自己阵亡时画面全黑、复活后恢复。
  const DARK_FOV = (90 * Math.PI) / 180;
  const DARK_RANGE = 250;
  const DARK_NEAR_RADIUS = 60;

  // 离屏遮罩与主画布等大：先填满纯黑，再用 destination-out 挖出可见区域。
  function ensureDarkMask() {
    if (!darkMaskCanvas) {
      darkMaskCanvas = document.createElement('canvas');
      darkMaskCtx = darkMaskCanvas.getContext('2d');
    }
    if (darkMaskCanvas.width !== canvas.width || darkMaskCanvas.height !== canvas.height) {
      darkMaskCanvas.width = canvas.width;
      darkMaskCanvas.height = canvas.height;
    }
    return darkMaskCtx;
  }

  function tracePolygon(c, points) {
    c.beginPath();
    c.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) c.lineTo(points[i].x, points[i].y);
    c.closePath();
  }

  // 暗黑视野的两块几何（都是世界坐标，主画面和小地图共用，保证两者看到的范围一致）：
  //   ideal    理想视野形状（扇形 + 近身圈，不含墙体遮挡），用于挖洞；
  //   shadows  每堵墙后面的阴影多边形，用于把墙后硬切成全黑。
  function buildVisionGeometry(self) {
    const ideal = TankVision.visibilityPolygon({
      segments: [],
      x: self.x,
      y: self.y,
      angle: self.angle,
      fov: DARK_FOV,
      range: DARK_RANGE,
      nearRadius: DARK_NEAR_RADIUS,
    });
    const shadowLength = DARK_RANGE + 8;
    const rects = (maze && Array.isArray(maze.rects)) ? maze.rects : [];
    return {
      ideal,
      shadows: TankVision.wallShadowPolygons(rects, self.x, self.y, shadowLength),
    };
  }

  function drawDarkness(camera) {
    if (!isDarkMode() || spectating) return;
    const self = tanks.find((t) => t.id === myId);
    const mask = ensureDarkMask();
    const width = darkMaskCanvas.width;
    const height = darkMaskCanvas.height;

    // 每次重画前把离屏遮罩的绘制状态复位，避免上一帧的合成模式 / alpha 残留。
    mask.setTransform(1, 0, 0, 1, 0, 0);
    mask.globalCompositeOperation = 'source-over';
    mask.globalAlpha = 1;
    mask.clearRect(0, 0, width, height);
    mask.fillStyle = '#000';
    mask.fillRect(0, 0, width, height);

    // 阵亡时没有坦克（state 里 alive=false 或本帧还没出现），不挖洞 → 全黑。
    if (self && self.alive) {
      const { ideal, shadows } = buildVisionGeometry(self);

      // 黑幕先在屏幕坐标铺满整块固定 3:2 画布，再套用和主画面相同的相机变换，
      // 用世界坐标的视野多边形挖洞。这样画布不再等于世界尺寸后，
      // 视野边界、墙体阴影和地图外留边仍然与主画面完全对齐。
      const scale = camera && Number.isFinite(camera.scale) ? camera.scale : 1;
      const tx = camera && Number.isFinite(camera.tx) ? camera.tx : 0;
      const ty = camera && Number.isFinite(camera.ty) ? camera.ty : 0;
      mask.setTransform(scale, 0, 0, scale, tx, ty);

      // 1) 理想视野形状（扇形 + 近身圈，不含墙体遮挡）：直接挖出硬边视野。
      if (ideal.length >= 3) {
        mask.globalCompositeOperation = 'destination-out';
        mask.globalAlpha = 1;
        tracePolygon(mask, ideal);
        mask.fill();
      }

      // 2) 墙后阴影整块涂黑：墙前（包括撞墙前的扇形边界）保持可见。
      mask.globalCompositeOperation = 'source-over';
      mask.fillStyle = '#000';
      for (const shadow of shadows) {
        if (shadow.length < 3) continue;
        tracePolygon(mask, shadow);
        mask.fill();
      }
    }

    // 黑幕本身是屏幕坐标的，绘制时不能再叠加相机变换。
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(darkMaskCanvas, 0, 0);
    ctx.restore();
  }

  // ---------- 小地图 ----------
  // 独立覆盖层 canvas：不参与主画布的相机变换，也不会被主画面的暗黑遮罩涂黑，
  // 所以两种模式的显示规则都在这里实现：
  //   - 非暗黑 / 观战：整张地图结构 + 所有存活玩家 + 模式目标；
  //   - 暗黑模式：先画同一份场景，再把主画面同款的视野遮罩缩小盖上去。
  //     不额外做"谁可见"的判断——墙、玩家、目标被同一块黑幕裁掉，
  //     视野边界、墙角遮挡和主画面完全一致；自己最后画在黑幕之上，永不被遮。
  // 观战者没有自己的坦克，按"看全图"处理（主画面本来就不套黑幕）。
  const MINIMAP_PAD = 6;             // 地图四周留白（小地图像素）
  const MINIMAP_DOT_MIN = 6;         // 玩家圆点最小半径，小地图缩小时也不会踩不到
  const MINIMAP_DOT_SCALE = 1.25;    // 圆点相对坦克实际半径的放大倍数：小地图上比车身略大更好认
  let minimapMaskCanvas = null;      // 小地图的暗黑遮罩离屏画布（与小地图等大）
  let minimapMaskCtx = null;

  function ensureMinimapMask() {
    if (!minimapMaskCanvas) {
      minimapMaskCanvas = document.createElement('canvas');
      minimapMaskCtx = minimapMaskCanvas.getContext('2d');
    }
    if (minimapMaskCanvas.width !== minimapCanvas.width) {
      minimapMaskCanvas.width = minimapCanvas.width;
    }
    if (minimapMaskCanvas.height !== minimapCanvas.height) {
      minimapMaskCanvas.height = minimapCanvas.height;
    }
    return minimapMaskCtx;
  }

  // 地图底与墙体：服务端下发的 rects 和碰撞、视野射线用的是同一套矩形；
  // 外围边框矩形在边缘内侧、半宽仍超出地图（覆盖角落），所以先裁到地图矩形再画。
  // 墙体可能带任意旋转角度，这里按 layout 等比缩放后做 translate/rotate。
  function drawMinimapWalls(c, layout, wallColor) {
    if (!maze || !Array.isArray(maze.rects)) return;
    const scale = layout.scale;
    c.fillStyle = wallColor;
    for (const rect of maze.rects) {
      if (!rect || !(rect.hw > 0) || !(rect.hh > 0)) continue;
      const angle = Number.isFinite(rect.angle) ? rect.angle : 0;
      const cx = layout.x + rect.cx * scale;
      const cy = layout.y + rect.cy * scale;
      c.save();
      c.translate(cx, cy);
      if (angle) c.rotate(angle);
      c.fillRect(-rect.hw * scale, -rect.hh * scale, rect.hw * 2 * scale, rect.hh * 2 * scale);
      c.restore();
    }
  }

  // 模式目标：占点圈画成与实际半径等比的细环（带进度），钻石画成小圆点。
  // 这些标记在主画面里也属于"场景"，暗黑模式下会被随后的小地图遮罩一起裁掉。
  function drawMinimapObjectives(c, layout) {
    if (isCaptureMode() && capturePoint) {
      const p = TankMinimap.worldToMini(layout, capturePoint.x, capturePoint.y);
      const r = Math.max(3, capturePoint.radius * layout.scale);
      c.beginPath();
      c.arc(p.x, p.y, r, 0, Math.PI * 2);
      c.strokeStyle = POINT_SLOT_COLOR;
      c.lineWidth = 2;
      c.stroke();
      if (capturePoint.progress > 0) {
        c.beginPath();
        c.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + capturePoint.progress * Math.PI * 2);
        c.strokeStyle = capturePoint.ownerColor || POINT_COLOR;
        c.lineWidth = 2.5;
        c.lineCap = 'round';
        c.stroke();
      }
    }
    if (isCollectMode()) {
      for (const d of diamonds) {
        const p = TankMinimap.worldToMini(layout, d.x, d.y);
        const r = Math.max(3, DIAMOND_ICON_RADIUS * layout.scale);
        c.beginPath();
        c.arc(p.x, p.y, r, 0, Math.PI * 2);
        c.fillStyle = DIAMOND_COLOR;
        c.fill();
        c.strokeStyle = gameInkHex();
        c.lineWidth = 1;
        c.stroke();
      }
    }
  }

  // 玩家圆点：颜色沿用主画面的 displayColor（团队模式自动变成队伍色）。
  // 自己的点带白色描边 + 朝向短线，团队模式下和同色队友也能一眼分开。
  function drawMinimapPlayerDot(c, layout, t, isSelf) {
    const p = TankMinimap.worldToMini(layout, t.x, t.y);
    const r = Math.max(MINIMAP_DOT_MIN, TANK_RADIUS * layout.scale * MINIMAP_DOT_SCALE);
    c.beginPath();
    c.arc(p.x, p.y, r, 0, Math.PI * 2);
    c.fillStyle = displayColor(t);
    c.fill();
    c.strokeStyle = isSelf ? '#F2FBF9' : gameInkHex();
    c.lineWidth = isSelf ? 2 : 1.5;
    c.stroke();
    if (!isSelf) return;
    const ax = Math.cos(t.angle);
    const ay = Math.sin(t.angle);
    c.beginPath();
    c.moveTo(p.x + ax * r, p.y + ay * r);
    c.lineTo(p.x + ax * r * 2.1, p.y + ay * r * 2.1);
    c.strokeStyle = '#F2FBF9';
    c.lineWidth = 2;
    c.lineCap = 'round';
    c.stroke();
  }

  // 把主画面同款视野遮罩缩到小地图上：同样先整块填黑、用理想视野挖洞，
  // 再把墙后阴影涂黑；和主画面一样使用硬边。
  function drawMinimapDarkness(c, layout, self) {
    const width = minimapCanvas.width;
    const height = minimapCanvas.height;
    const { ideal, shadows } = buildVisionGeometry(self);
    const idealMini = TankMinimap.toMiniPolygon(layout, ideal);
    if (idealMini.length < 3) {
      // 理论上不会发生（暗黑模式下自己一定活着且视野参数合法）；
      // 万一几何退化，直接整块涂成主题深色，绝不能把全图露出来。
      c.fillStyle = gameInkHex();
      c.fillRect(0, 0, width, height);
      return;
    }

    const mask = ensureMinimapMask();
    mask.setTransform(1, 0, 0, 1, 0, 0);
    mask.globalCompositeOperation = 'source-over';
    mask.globalAlpha = 1;
    mask.clearRect(0, 0, width, height);
    mask.fillStyle = gameInkHex();
    mask.fillRect(0, 0, width, height);

    mask.globalCompositeOperation = 'destination-out';
    tracePolygon(mask, idealMini);
    mask.fill();

    mask.globalCompositeOperation = 'source-over';
    for (const shadow of shadows) {
      const mini = TankMinimap.toMiniPolygon(layout, shadow);
      if (mini.length < 3) continue;
      tracePolygon(mask, mini);
      mask.fill();
    }
    c.drawImage(minimapMaskCanvas, 0, 0);
  }

  function drawMinimap() {
    if (!maze) return;
    const c = minimapCtx;
    const width = minimapCanvas.width;
    const height = minimapCanvas.height;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, width, height);

    const self = tanks.find((t) => t.id === myId);
    const dark = isDarkMode() && !spectating;
    // 暗黑模式下自己阵亡 = 没有视野：主画面是全黑，小地图同样保持空白（CSS 底色）。
    if (dark && (!self || !self.alive)) return;
    const layout = TankMinimap.computeLayout(worldW, worldH, width, height, MINIMAP_PAD);
    const colors = mapColors();

    // 整块画布先铺主题深色，再铺地图地板；暗黑模式下图外留白和视野外区域连成一片。
    c.fillStyle = gameInkHex();
    c.fillRect(0, 0, width, height);
    c.fillStyle = colors.floor;
    c.fillRect(layout.x, layout.y, layout.w, layout.h);

    // 墙体与目标压在地图矩形内（外围边框矩形会超出世界，必须裁掉）。
    c.save();
    c.beginPath();
    c.rect(layout.x, layout.y, layout.w, layout.h);
    c.clip();
    drawMinimapWalls(c, layout, dark ? '#000000' : colors.wall);
    drawMinimapObjectives(c, layout);
    c.restore();

    // 所有存活且未隐身的玩家；隐身的敌人和主画面一样完全不显示。
    for (const t of tanks) {
      if (t.id === myId || !t.alive || t.invisible) continue;
      drawMinimapPlayerDot(c, layout, t, false);
    }

    if (dark) drawMinimapDarkness(c, layout, self);

    // 自己最后画：暗黑模式下永远压在黑幕之上（和主画面单独补画自己的状态一致）。
    if (self && self.alive) drawMinimapPlayerDot(c, layout, self, true);
  }


  // ---------- 视野跟随 ----------
  // 视野永远保持 3:2：视口固定 720×480 世界像素（9×6 格，正好等于最小档地图，
  // 见 camera.js），画布也固定按 960×640 渲染。不管屏幕多大、地图是什么比例，
  // 游戏窗口的形状都不会变；画面中心逐渐追着自己的坦克走（平滑跟随，见下），
  // 贴到地图边缘时视口夹紧。
  // 阵亡后先保持跟随视角 2 秒（镜头停在阵亡位置），再用过渡动画拉远到整张地图；
  // 复活时再用过渡动画推回坦克。
  // 观战者没有自己的坦克：默认看全图；底部控制条切到跟随后，跟随选中的玩家，
  // 并可用左右方向键或「上一个 / 下一个」切换（缩放与游戏内跟随一致）。
  // 全图视野会把整张地图装进一个 3:2 的矩形里：非 3:2 的自定义地图会在地图外留边，
  // 但整张图始终完整可见，过渡过程中的视口也保持 3:2。
  // 活着时还可以手动在全图 / 跟随之间切换（桌面 V 键、移动端右侧的视野按钮），
  // 切换同样走这里的过渡动画；手动全图打开后会一直保持（阵亡后也不拉回），
  // 每回合开局复位成默认的跟随视角。
  const DEATH_FULL_VIEW_DELAY = 2000; // 阵亡后保持跟随视角的时长（ms）
  const VIEW_ZOOM_OUT_MS = 600;       // 切到全图的过渡时长（阵亡拉远 / 手动切换）
  const VIEW_ZOOM_IN_MS = 500;        // 切回跟随的过渡时长（复活推近 / 手动切换）
  // 观战换人 / 跟随目标复活时的平移时长。只挪位置、不变缩放，
  // 所以比全图 ⇄ 跟随的缩放过渡更短，切换玩家时不会拖沓。
  const SPECTATE_TARGET_PAN_MS = 350;
  // 跟随平滑：普通移动时视口不直接贴在坦克上，而是按指数曲线逐渐追上去，
  // 于是移动中坦克会暂时偏离画面中心（100px/s 时稳态落后约 48px，加速道具约 72px），
  // 停下后约 1 秒滑回正中。τ 越大镜头越"拖"，调手感只改这一个常量。
  const FOLLOW_SMOOTH_TAU_MS = 500;   // 跟随追赶的时间常数（ms）
  // 镜头最多落后坦克多少世界像素。正常移动（含加速）都碰不到，
  // 只兜底瞬移 / 丢包合并 / 切后台回来，保证坦克永远不会被甩出画面。
  const FOLLOW_MAX_LAG_X = 110;
  const FOLLOW_MAX_LAG_Y = 80;
  // 两帧间隔超过这个值就按这个值算：切后台回来不会一次瞬移到位，而是接着追。
  const FOLLOW_MAX_STEP_MS = 100;
  let selfDeadSince = null;   // 自己阵亡的时刻（performance.now()），活着时为 null
  let selfAlivePrev = null;   // 上一帧自己是否存活，用来检测"刚阵亡 / 刚复活"
  let cameraMode = null;      // 'follow' | 'full'：模式变化时启动过渡动画
  let cameraTransition = null; // { from, start, duration }：视口矩形插值过渡
  let lastCameraView = null;   // 上一帧实际使用的视口：既是过渡起点，也是平滑的追赶状态
  let lastCameraAt = 0;        // 上一帧相机时刻（performance.now()），0 表示还没画过
  let fullViewManual = false;  // 玩家手动切到全图视野（活着时才能切换；阵亡后保持，新回合复位）

  // 自己存活状态变化：刚阵亡记下时刻（2 秒后才拉远到全图），刚复活清掉。
  // 状态消息 30Hz 推送，所以这里的"阵亡时刻"最多晚 33ms，可以忽略。
  function trackSelfAlive() {
    const self = tanks.find((t) => t.id === myId);
    const alive = !!(self && self.alive);
    if (selfAlivePrev === true && !alive) selfDeadSince = performance.now();
    else if (selfAlivePrev === false && alive) selfDeadSince = null;
    selfAlivePrev = alive;
  }

  // 新回合 / 重连时清空相机状态，让第一帧直接贴到坦克上（不做过渡）。
  // 手动全图也一起复位：每回合默认从跟随视角开始。
  function resetFollowCamera() {
    selfDeadSince = null;
    selfAlivePrev = null;
    cameraMode = null;
    cameraTransition = null;
    lastCameraView = null;
    lastCameraAt = 0;
    fullViewManual = false;
    // 观战者跨回合保留"跟随谁"的选择，但相机本身要直接到位，不能从上一回合的视口滑过来。
    spectateTargetDirty = false;
    spectateTargetAlivePrev = null;
    updateViewToggleUi();
  }

  // 视野按钮显示当前实际生效的视角（跟随 / 全图）。
  // 跟随是默认视角，按钮高亮成黄色；切到全图后改用深色，和移动切换的「静止」态一致。
  // 镜头模式只在 draw() 里变化，所以这里由 draw() 在切模式时调用。
  function updateViewToggleUi() {
    const full = cameraMode === 'full';
    btnViewToggle.textContent = full ? '全图' : '跟随';
    btnViewToggle.classList.toggle('full', full);
    btnViewToggle.setAttribute('aria-pressed', full ? 'true' : 'false');
  }

  // 本帧应该用哪种视角。view 是视口矩形：跟随 = 720×480；
  // 全图 = 完整包含世界、且同样保持 3:2 的矩形（非 3:2 地图会在地图外留边）。
  // focus 是跟随模式下"应该出现在画面中心"的点（坦克位置），平滑跟随用它做安全绳；
  // 全图模式没有中心点，focus 为 null。
  // 观战者：跟随选中的玩家（与游戏内完全相同的 720×480 视口、平滑和边界规则），
  // 选「全图」或目标暂时不存在时才回到整图。
  // 正式玩家：手动全图优先，并且阵亡后继续保持（否则会先被拉近到尸体再拉远，
  // 镜头来回抖一下）；没有手动全图时：活着跟随；阵亡后前 2 秒停在阵亡位置，
  // 之后自动拉远到全图。
  function desiredCamera(now) {
    if (spectating) {
      if (spectateMode === 'follow') {
        const target = spectateTargetTank();
        if (target) {
          return {
            mode: 'follow',
            view: TankCamera.computeView(target.x, target.y, worldW, worldH),
            focus: { x: target.x, y: target.y },
          };
        }
      }
      return { mode: 'full', view: TankCamera.fullView(worldW, worldH), focus: null };
    }
    const self = tanks.find((t) => t.id === myId);
    if (!self) return { mode: 'full', view: TankCamera.fullView(worldW, worldH), focus: null };
    if (fullViewManual) return { mode: 'full', view: TankCamera.fullView(worldW, worldH), focus: null };
    if (!self.alive && selfDeadSince !== null && now - selfDeadSince >= DEATH_FULL_VIEW_DELAY) {
      return { mode: 'full', view: TankCamera.fullView(worldW, worldH), focus: null };
    }
    return {
      mode: 'follow',
      view: TankCamera.computeView(self.x, self.y, worldW, worldH),
      focus: { x: self.x, y: self.y },
    };
  }

  // V 键 / 移动端视野按钮：在全图与跟随之间切换。
  // 观战者切换的是观战视角（全图 / 跟随当前玩家）；正式玩家活着时才能切，
  // 阵亡时按键不生效（移动端按钮也随控件一起收起）；已打开的手动全图会保持到复活后。
  function toggleViewMode() {
    if (views.game.classList.contains('hidden')) return;
    if (spectating) {
      setSpectateMode(spectateMode === 'follow' ? 'full' : 'follow');
      return;
    }
    const self = tanks.find((t) => t.id === myId);
    if (!self || !self.alive) return;
    fullViewManual = !fullViewManual;
    draw(); // 立即按新模式重绘一次，过渡动画就从这一刻开始
  }

  function draw() {
    const now = performance.now();
    // 每帧先把画布变换复位：上一帧可能留下了视野跟随的相机变换。
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // 画布固定 3:2；非 3:2 地图的全图视野会在画面里留出一圈地图外区域，
    // 这里先铺成主题 ink，地图地板稍后按世界矩形单独绘制。
    ctx.fillStyle = gameInkHex();
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 视野跟随：把视口铺满整个画布，之后所有世界坐标绘制都自动跟着走。
    // 暗黑遮罩内部也使用同一个相机变换来挖洞，所以视野边界和场景完全对齐。
    // 普通移动时视口不直接贴在坦克上，而是按指数曲线逐渐追上去（坦克会暂时偏离
    // 画面中心，停下后约 1 秒滑回正中）；"跟随 ⇄ 全图"的模式切换（阵亡拉远 /
    // 复活推近 / 手动切换）仍走缓入缓出的矩形插值，两者不叠加。
    const desired = desiredCamera(now);
    if (desired.mode !== cameraMode) {
      if (cameraMode !== null && lastCameraView) {
        cameraTransition = {
          from: { ...lastCameraView },
          start: now,
          duration: desired.mode === 'full' ? VIEW_ZOOM_OUT_MS : VIEW_ZOOM_IN_MS,
        };
      } else {
        cameraTransition = null; // 第一帧 / 新回合：直接到位，不做过渡
      }
      cameraMode = desired.mode;
      updateViewToggleUi(); // 全图 / 跟随按钮的文字和高亮跟着镜头模式走
      spectateTargetDirty = false; // 缩放过渡优先，不再叠加同一次切换的平移
    } else if (spectateTargetDirty && lastCameraView) {
      // 观战换人 / 跟随目标复活：缩放不变，只把视口平移过去。
      cameraTransition = {
        from: { ...lastCameraView },
        start: now,
        duration: SPECTATE_TARGET_PAN_MS,
      };
    }
    spectateTargetDirty = false; // 第一帧没有上一视口时直接到位，无需补动画
    let view = desired.view;
    if (cameraTransition) {
      const p = clampNum((now - cameraTransition.start) / cameraTransition.duration, 0, 1);
      view = TankCamera.lerpView(cameraTransition.from, view, TankCamera.easeInOutCubic(p));
      if (p >= 1) cameraTransition = null;
    } else if (desired.mode === 'follow' && lastCameraView) {
      // 跟随平滑：视口向"以坦克为中心的目标视口"指数逼近。
      // 模式切换的过渡优先（这里不叠加，否则会双重滞后）；过渡结束后的第一帧
      // 以过渡终点为起点接着平滑，所以交接处不会跳变。
      const dt = lastCameraAt > 0 ? clampNum(now - lastCameraAt, 0, FOLLOW_MAX_STEP_MS) : 0;
      view = TankCamera.followView(lastCameraView, view, dt, FOLLOW_SMOOTH_TAU_MS);
      // 安全绳：落后超过上限（瞬移 / 丢包合并 / 切后台回来）就把镜头拉回，
      // 再按地图边界夹紧——平滑出来的视口和直接跟随遵守同一套边界规则。
      view = TankCamera.leashView(
        view,
        desired.focus.x,
        desired.focus.y,
        FOLLOW_MAX_LAG_X,
        FOLLOW_MAX_LAG_Y
      );
      view = TankCamera.clampView(view, worldW, worldH);
    }
    lastCameraView = view;
    lastCameraAt = now;

    const camera = TankCamera.computeTransform(view, canvas.width, canvas.height);
    ctx.setTransform(camera.scale, 0, 0, camera.scale, camera.tx, camera.ty);

    // 地板只铺世界矩形：全图视野装下非 3:2 地图时，地图外的部分保持上面的深色底。
    ctx.fillStyle = mapColors().floor;
    ctx.fillRect(0, 0, worldW, worldH);

    drawCapturePoint(); // 压在地板之上、迷宫墙之下：墙体挡住的那一截会被墙盖住
    drawMaze();
    drawMines(); // 地雷压在地板上、道具/坦克之下
    drawItems();
    drawDiamonds();
    drawLaserPreview();
    drawTrails(now);
    // 第一遍只画车体、炮管和光环；昵称/血条留到后面的统一图层再画。
    tanks.forEach((t) => drawTank(t, now));
    bullets.forEach(drawBullet);
    drawLasers(now);
    drawExplosions(now);
    drawMineExplosions(now);
    drawShieldBreaks(now);
    drawSpawnBlocks(now);
    drawPointCaptureFx(now);
    drawHitSparks(now);
    // 统一的两段式图层：先画“别人的信息”，再画“自己的信息”；
    // 暗黑模式只是在两者之间多盖一层黑幕，绘制顺序与非暗黑完全一致。
    drawOtherTankLabels();
    drawFloatTexts(now, 'others');
    // 非暗黑模式下 drawDarkness 内部直接返回；暗黑模式下它压在别人的标签/飘字之上。
    drawDarkness(camera);
    // 自己的标签 + 弹药面板：两种模式同一位置，暗黑模式下位于黑幕之上。
    drawSelfStatus();
    drawFloatTexts(now, 'self');

    drawMinimap(); // 独立覆盖层：自带坐标变换，不受上面的相机变换和黑幕影响

    ctx.setTransform(1, 0, 0, 1, 0, 0); // 复位，界面类绘制（暂无）保持屏幕坐标
  }

  // ---------- 键盘输入 ----------
  const keyState = { forward: false, backward: false, left: false, right: false, shoot: false };
  let lastSent = null;

  const KEY_MAP = {
    ArrowUp: 'forward', KeyW: 'forward',
    ArrowDown: 'backward', KeyS: 'backward',
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    Space: 'shoot',
  };

  function updateInput() {
    if (spectating) return; // 观战者没有坦克，绝不发送输入
    const snapshot = JSON.stringify(keyState);
    if (snapshot !== lastSent) {
      lastSent = snapshot;
      send({ type: 'input', keys: keyState });
    }
  }

  window.addEventListener('keydown', (e) => {
    const key = KEY_MAP[e.code];
    if (!key) return;
    if (views.game.classList.contains('hidden')) return;
    e.preventDefault(); // 观战时也拦住方向键/空格，避免页面滚动
    if (spectating) {
      // 跟随视角下用左右方向键切换玩家；长按只算一次，避免一路跳过好几个人。
      // 全图模式下切换器是隐藏的，方向键不生效。
      if (
        !e.repeat &&
        spectateMode === 'follow' &&
        players.length > 1 &&
        (e.code === 'ArrowLeft' || e.code === 'ArrowRight')
      ) {
        stepSpectateTarget(e.code === 'ArrowLeft' ? -1 : 1);
      }
      return;
    }
    keyState[key] = true;
    updateInput();
  });
  window.addEventListener('keyup', (e) => {
    const key = KEY_MAP[e.code];
    if (!key) return;
    keyState[key] = false;
    updateInput();
  });
  window.addEventListener('blur', () => {
    for (const k in keyState) keyState[k] = false;
    updateInput();
  });

  // V：全图 / 跟随视野切换（桌面快捷键；移动端用右侧的视野按钮）。
  // 只在游戏界面里生效，避免在大厅输入房间名等场景误触；
  // 带 Ctrl/Cmd/Alt 的组合键（例如粘贴 Ctrl+V）不拦。
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyV' || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (views.game.classList.contains('hidden')) return;
    const target = e.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    e.preventDefault();
    toggleViewMode();
  });

  // ---------- 移动端：虚拟摇杆 + 移动切换 + 视野切换 + 开火按钮 ----------
  // 用 pointer:coarse 判断是否为触屏设备（比单纯看屏幕宽度更可靠，
  // 能避免把触屏笔记本/平板误判，也能兼容小尺寸横屏手机）。
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

  // 自己阵亡、或者重生动画还没播完（坦克还没出现）时，收起摇杆/开火/移动切换/视野切换：
  // 这些状态下按了也没用，露出来只会误触。阵亡时同时清空本地输入，
  // 免得复活瞬间还带着死前按住的方向。
  //
  // 大乱斗的复活不经过 game_start，所以这里记下自己上一帧是否可操作：
  // 从"阵亡 / 凝聚动画"恢复为可操作时补一次移动切换的复位，
  // 保证复活后按钮总是回到默认的「移动」态，而不是沿用死前的选择。
  let selfWasControllable = true;

  // 回合结算 / 整场结算遮罩出现时立即收起触屏控件，并松开所有虚拟按键：
  // 此时战况已经定格，继续露着摇杆和按钮只会误触；手指若还按着控件，
  // 控件隐藏后可能收不到 pointerup，也要主动释放指针捕获。
  // 遮罩消失后的下一帧 state 会再走 syncSelfState，按新的存活状态决定是否显示。
  function hideTouchControlsForSettlement() {
    if (!isTouchDevice) return;
    touchControls.classList.add('hidden');
    joystickVector = null;
    lastUseBackward = false;
    if (resetJoystickDrag) resetJoystickDrag();
    if (resetFireButton) resetFireButton();
    if (resetDpadPointers) resetDpadPointers();
    keyState.forward = false;
    keyState.backward = false;
    keyState.left = false;
    keyState.right = false;
    keyState.shoot = false;
    updateInput();
  }

  function syncSelfState() {
    if (spectating) {
      // 观战者没有自己的坦克：收起控件、清空可能残留的按键。
      if (isTouchDevice) touchControls.classList.add('hidden');
      joystickVector = null;
      lastUseBackward = false;
      if (resetJoystickDrag) resetJoystickDrag();
      if (resetFireButton) resetFireButton();
      if (resetDpadPointers) resetDpadPointers();
      keyState.forward = false;
      keyState.backward = false;
      keyState.left = false;
      keyState.right = false;
      keyState.shoot = false;
      return;
    }
    const self = tanks.find((t) => t.id === myId);
    const alive = !!self && self.alive;
    // 实体真正出现（存活且重生动画播完）之前都算“还没上场”，控件保持隐藏
    const canAct = alive && !(self.spawnAnim > 0);
    // 结算遮罩期间即使自己还活着也收起控件；遮罩消失后由下一帧自动恢复。
    const settling = !overlayRound.classList.contains('hidden');
    // 重新上场（大乱斗复活 / 回合开局凝聚动画结束）时把移动切换复位为默认移动态
    if (canAct && !selfWasControllable) resetMoveToggleForRespawn();
    selfWasControllable = canAct;
    if (isTouchDevice) touchControls.classList.toggle('hidden', !canAct || settling);
    if (!alive) {
      joystickVector = null;
      lastUseBackward = false;
      if (resetJoystickDrag) resetJoystickDrag(); // 手还按在摇杆上时也要松开，否则复活后摇杆不响应
      if (resetFireButton) resetFireButton(); // 开火键同理
      if (resetDpadPointers) resetDpadPointers(); // 十字键也松开，避免复活后方向键一直按着
      keyState.forward = false;
      keyState.backward = false;
      keyState.left = false;
      keyState.right = false;
      keyState.shoot = false;
      updateInput();
    }
  }

  // 新回合重生时，移动/静止切换恢复为默认的“移动”态，不沿用上一局死前的选择。
  function resetMoveToggleForRespawn() {
    isMoving = true;
    lastUseBackward = false;
    btnMoveToggle.classList.toggle('active', true);
    btnMoveToggle.textContent = '移动';
  }

  // 摇杆代表"希望坦克朝哪个方向走"，而不是直接的"前后/左右"按键：
  // 每次收到服务端的 state（带最新车身朝向 angle）都会重新计算一次。
  //
  // 是否移动由 btn-move-toggle 这颗切换按钮决定（点一下切一次状态），不再看摇杆推动幅度：
  //   isMoving = false（静止态）  只转向、不移动：把车头转向摇杆方向
  //   isMoving = true （移动态）  智能前进/后退：默认前进，只有摇杆方向和"车尾"朝向的夹角
  //                               在 45° 以内(BACKWARD_ENTER_ANGLE)才判定为倒退更合适，
  //                               改为倒退并把车尾转向目标；其余情况都前进、把车头转向目标。
  // 倒退状态一旦进入，要偏出到 135°(BACKWARD_EXIT_ANGLE)才会切回前进——进入和退出用
  // 两个不同阈值（滞回/hysteresis），避免拐弯时夹角在 45° 附近来回穿越导致前进/倒退
  // 每帧闪烁横跳（这种游戏躲子弹全靠身法，抖一下方向可能就是致命的）。
  // 左转/右转始终取夹角更小的那一边，对齐后（夹角进 TURN_DEADZONE 内）就只移动/不再转向修正
  // ——玩家只需要把摇杆推向想去的方向即可。
  //
  // 坐标系说明：摇杆的 dx/dy 是屏幕像素差值（右正、下正），
  // 服务端的 angle 用的正是同一套约定：angle=0 朝右(+x)，
  // input.right 使 angle 增大 == 顺时针（因为 y 轴向下），
  // 所以 Math.atan2(dy, dx) 算出来的目标角度可以直接和 tank.angle 比较，不需要转换。
  // 车尾朝向就是车头朝向 +π，绕车身中心转向时车头车尾同步转动，
  // 所以用"目标方向 - 车尾朝向"算出来的夹角符号，同样是正确的左转/右转依据。
  let joystickVector = null; // {x, y}，归一化到 -1..1；居中/松开时为 null
  let resetJoystickDrag = null; // 由 setupJoystick 赋值：阵亡时强制松开摇杆、释放指针捕获
  let resetFireButton = null; // 由 setupFireButton 赋值：阵亡时强制松开开火键、释放指针捕获
  let resetDpadPointers = null; // 由 setupDpad 赋值：阵亡/切换方式时强制松开所有十字键
  let isMoving = true;       // false=静止(只转向)，true=移动(前进/倒退)；由 btn-move-toggle 切换，默认移动态
  let lastUseBackward = false; // 上一帧是否处于倒退，用于滞回判断；松开摇杆/切静止/坦克未就绪时重置
  const JOY_DEADZONE = 0.25;    // 摇杆推动幅度小于此值时视为居中，不移动、不转向
  const TURN_DEADZONE = 0.12;   // 朝向与目标方向的夹角小于此值(约7°)时视为已对准，停止转向修正
  const BACKWARD_ENTER_ANGLE = Math.PI / 4;       // 45°，还没倒退时，要收紧到此角度内才开始倒退
  const BACKWARD_EXIT_ANGLE = Math.PI * 3 / 4;    // 135°，已经在倒退时，要偏出此角度才切回前进

  function normalizeAngle(a) {
    // 归一化到 (-π, π]
    return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  }

  function applyJoystickSteering() {
    if (!isTouchDevice) return;
    if (controlMode !== 'joystick') return; // 十字键模式下由按键直接控制，不做摇杆的智能转向
    if (!joystickVector) return; // 松开摇杆的情况在 endDrag 里已经单独清过 keyState，这里不用重复处理

    const mag = Math.hypot(joystickVector.x, joystickVector.y);
    if (mag < JOY_DEADZONE) {
      keyState.forward = false;
      keyState.backward = false;
      keyState.left = false;
      keyState.right = false;
      lastUseBackward = false; // 摇杆回中，倒退状态不该带到下一次推杆里
      updateInput();
      return;
    }

    const myTank = tanks.find((t) => t.id === myId);
    if (!myTank || !myTank.alive) {
      // 还没收到过 state，或者自己已经阵亡：先不移动，等下一帧 state 到来再决定
      keyState.forward = false;
      keyState.backward = false;
      keyState.left = false;
      keyState.right = false;
      lastUseBackward = false;
      updateInput();
      return;
    }

    const targetAngle = Math.atan2(joystickVector.y, joystickVector.x);

    if (!isMoving) {
      // 静止态：只把车头转向目标方向，不前进也不后退
      const diff = normalizeAngle(targetAngle - myTank.angle);
      keyState.forward = false;
      keyState.backward = false;
      keyState.left = diff < -TURN_DEADZONE;
      keyState.right = diff > TURN_DEADZONE;
      lastUseBackward = false; // 静止态没有前进/倒退可言，重置滞回状态，避免带入下次移动
      updateInput();
      return;
    }

    const diffFront = normalizeAngle(targetAngle - myTank.angle);
    const diffBack = normalizeAngle(targetAngle - normalizeAngle(myTank.angle + Math.PI));

    // 滞回判断：还没倒退时用 BACKWARD_ENTER_ANGLE(45°)收紧触发条件，
    // 已经在倒退时改用宽得多的 BACKWARD_EXIT_ANGLE(135°)才允许切回前进——
    // 拐弯时夹角在 45° 附近小幅摆动不会再导致来回横跳，必须明显甩出去
    // （偏到接近车头方向）才会真正判定为"该前进了"。
    const useBackward = lastUseBackward
      ? Math.abs(diffBack) <= BACKWARD_EXIT_ANGLE
      : Math.abs(diffBack) <= BACKWARD_ENTER_ANGLE;
    lastUseBackward = useBackward;
    const diff = useBackward ? diffBack : diffFront;

    keyState.forward = !useBackward;
    keyState.backward = useBackward;
    keyState.left = diff < -TURN_DEADZONE;  // 目标在当前参照朝向的逆时针一侧 -> 左转
    keyState.right = diff > TURN_DEADZONE;  // 目标在当前参照朝向的顺时针一侧 -> 右转
    updateInput();
  }

  function setupViewToggle() {
    // 按钮初始文字/高亮与当前镜头模式对齐（新回合复位成跟随）
    updateViewToggleUi();
    // 和移动切换一样用 pointerdown：按下即切，不用等 click 合成，
    // 这样手指还按着摇杆/开火键时，另一根手指也能立刻切视野。
    btnViewToggle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      toggleViewMode();
    });
  }

  function setupSpectatorBar() {
    // 观战者没有坦克/虚拟摇杆，这条控制条在桌面和触屏上都要能点。
    // 用 click 而不是 pointerdown：切换后按钮会保持焦点，键盘/读屏也能正常操作。
    btnSpectateFull.addEventListener('click', () => setSpectateMode('full'));
    btnSpectateFollow.addEventListener('click', () => setSpectateMode('follow'));
    btnSpectatePrev.addEventListener('click', () => stepSpectateTarget(-1));
    btnSpectateNext.addEventListener('click', () => stepSpectateTarget(1));
  }

  function setupMoveToggle() {
    // 按钮初始视觉状态要跟 isMoving 的默认值（移动态）对齐，不然会显示"静止"但实际在走
    btnMoveToggle.classList.toggle('active', isMoving);
    btnMoveToggle.textContent = isMoving ? '移动' : '静止';

    // 用 pointerdown 而不是 click：手指按下的瞬间就切换状态，且和摇杆各自独立
    // （摇杆用另一根手指的 pointerId 做 setPointerCapture，互不干扰），
    // 这样才能保证"一根手指按住摇杆拖动的同时，另一根手指点这个按钮"能立刻生效——
    // click 是浏览器在 touchstart/touchend 之后合成的事件，在多点触控同时进行时
    // 不一定会按预期触发，pointerdown 则是每根手指落下就立即派发，更可靠。
    btnMoveToggle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      isMoving = !isMoving;
      btnMoveToggle.classList.toggle('active', isMoving);
      btnMoveToggle.textContent = isMoving ? '移动' : '静止';
      applyJoystickSteering(); // 立即按新状态重新计算一次，不用等下一帧 state
    });
  }

  function setupJoystick() {
    let pointerId = null;
    let centerX = 0, centerY = 0, maxRadius = 1;

    function beginDrag(e) {
      if (pointerId !== null) return; // 已经有手指在控制摇杆，忽略新的触点
      pointerId = e.pointerId;
      const rect = joystickZone.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      centerY = rect.top + rect.height / 2;
      maxRadius = rect.width / 2;
      joystickZone.classList.add('active');
      joystickZone.setPointerCapture(pointerId);
      updateFromPoint(e.clientX, e.clientY);
    }

    function updateFromPoint(clientX, clientY) {
      let dx = clientX - centerX;
      let dy = clientY - centerY;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      joystickStick.style.transform = `translate(${dx}px, ${dy}px)`;

      joystickVector = { x: dx / maxRadius, y: dy / maxRadius }; // -1..1，右/下为正
      applyJoystickSteering();
    }

    function endDrag(e) {
      if (pointerId !== e.pointerId) return;
      pointerId = null;
      joystickZone.classList.remove('active');
      joystickStick.style.transform = 'translate(0, 0)';
      joystickVector = null;
      keyState.forward = false;
      keyState.backward = false;
      keyState.left = false;
      keyState.right = false;
      lastUseBackward = false; // 松开摇杆，滞回状态清零，下次推杆重新从"进入阈值"判断起步
      updateInput();
    }

    joystickZone.addEventListener('pointerdown', (e) => { e.preventDefault(); beginDrag(e); });
    joystickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId) return;
      e.preventDefault();
      updateFromPoint(e.clientX, e.clientY);
    });
    joystickZone.addEventListener('pointerup', endDrag);
    joystickZone.addEventListener('pointercancel', endDrag);

    // 阵亡时控件会被隐藏，手指如果还按在摇杆上，pointerup 可能永远到不了 endDrag；
    // 这里主动释放指针捕获并清空拖动状态，避免复活后摇杆因为 pointerId 一直占着而不响应。
    resetJoystickDrag = function () {
      if (pointerId !== null) {
        try {
          joystickZone.releasePointerCapture(pointerId);
        } catch (e) {
          // 指针已经不在捕获状态，忽略即可
        }
      }
      pointerId = null;
      joystickZone.classList.remove('active');
      joystickStick.style.transform = 'translate(0, 0)';
    };
  }

  function setupFireButton() {
    let pointerId = null;

    function start(e) {
      e.preventDefault();
      if (pointerId !== null) return;
      pointerId = e.pointerId;
      btnFire.setPointerCapture(pointerId);
      btnFire.classList.add('active');
      keyState.shoot = true;
      updateInput();
    }
    function stop(e) {
      if (pointerId !== null && e.pointerId !== pointerId) return;
      pointerId = null;
      btnFire.classList.remove('active');
      keyState.shoot = false;
      updateInput();
    }

    btnFire.addEventListener('pointerdown', start);
    btnFire.addEventListener('pointerup', stop);
    btnFire.addEventListener('pointercancel', stop);
    btnFire.addEventListener('pointerleave', stop);

    // 和摇杆同理：阵亡时按钮被隐藏，按住的指针可能收不到 pointerup，
    // 主动释放捕获，避免复活后开火键因为 pointerId 一直占着而不响应。
    resetFireButton = function () {
      if (pointerId !== null) {
        try {
          btnFire.releasePointerCapture(pointerId);
        } catch (e) {
          // 指针已经不在捕获状态，忽略即可
        }
      }
      pointerId = null;
      btnFire.classList.remove('active');
    };
  }

  // ---------- 十字键（触屏虚拟按键的另一种控制方式） ----------
  function setupDpad() {
    const keys = Array.from(document.querySelectorAll('.dpad-key'));
    const pointers = new Map(); // pointerId -> { btn, dir }，支持多指同时按住不同方向
    const dirCounts = { forward: 0, backward: 0, left: 0, right: 0 };

    function press(e) {
      const btn = e.currentTarget;
      const dir = btn.dataset.dir;
      if (!dir || pointers.has(e.pointerId)) return;
      e.preventDefault();
      pointers.set(e.pointerId, { btn, dir });
      dirCounts[dir] += 1;
      try {
        btn.setPointerCapture(e.pointerId);
      } catch (err) {
        // 个别浏览器不支持指针捕获时忽略，pointerup 仍然能正常结束
      }
      btn.classList.add('active');
      keyState[dir] = true;
      updateInput();
    }

    function release(e) {
      const rec = pointers.get(e.pointerId);
      if (!rec) return;
      pointers.delete(e.pointerId);
      dirCounts[rec.dir] = Math.max(0, dirCounts[rec.dir] - 1);
      if (dirCounts[rec.dir] === 0) {
        rec.btn.classList.remove('active');
        keyState[rec.dir] = false;
        updateInput();
      }
    }

    keys.forEach((btn) => {
      btn.addEventListener('pointerdown', press);
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
      // 指针捕获被系统收走（来电、切后台等）时也要松开，避免按键卡住
      btn.addEventListener('lostpointercapture', release);
    });

    // 阵亡 / 观战 / 切换控制方式时统一松开：控件隐藏后 pointerup 可能收不到
    resetDpadPointers = function () {
      let changed = false;
      pointers.forEach((rec, id) => {
        try {
          rec.btn.releasePointerCapture(id);
        } catch (e) {
          // 指针已经不在捕获状态，忽略即可
        }
        if (keyState[rec.dir]) changed = true;
        keyState[rec.dir] = false;
      });
      pointers.clear();
      for (const dir in dirCounts) dirCounts[dir] = 0;
      keys.forEach((btn) => btn.classList.remove('active'));
      if (changed) updateInput();
    };
  }

  // ---------- 设置页：控制方式切换 ----------
  function applyControlMode(next, persist) {
    controlMode = next === 'dpad' ? 'dpad' : 'joystick';
    document.body.classList.toggle('control-dpad', controlMode === 'dpad');
    document.body.classList.toggle('control-joystick', controlMode === 'joystick');
    controlPicker.querySelectorAll('.control-option').forEach((btn) => {
      const on = btn.dataset.control === controlMode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    controlDescEl.textContent = CONTROL_MODE_INFO[controlMode];

    // 切换时清空两种虚拟控件的残留输入，避免切过去以后还带着旧按键
    if (resetDpadPointers) resetDpadPointers();
    if (resetJoystickDrag) resetJoystickDrag();
    joystickVector = null;
    lastUseBackward = false;
    keyState.forward = false;
    keyState.backward = false;
    keyState.left = false;
    keyState.right = false;
    updateInput();

    if (persist) {
      try {
        localStorage.setItem(CONTROL_MODE_KEY, controlMode);
      } catch (e) {
        // 隐私模式下存储失败也不影响本次使用
      }
    }
  }

  btnOpenSettings.addEventListener('click', () => {
    landingErrorShow('');
    showView('settings');
  });
  btnSettingsBack.addEventListener('click', () => showView('landing'));
  controlPicker.addEventListener('click', (e) => {
    const btn = e.target.closest('.control-option');
    if (!btn) return;
    applyControlMode(btn.dataset.control, true);
  });

  // 读取上次保存的控制方式（默认摇杆），再初始化触屏控件。
  // 这些调用必须放在 joystickVector / resetJoystickDrag / resetDpadPointers 等
  // let 声明之后，否则会因 TDZ 抛错。
  try {
    const savedControlMode = localStorage.getItem(CONTROL_MODE_KEY);
    if (savedControlMode === 'dpad' || savedControlMode === 'joystick') controlMode = savedControlMode;
  } catch (e) {
    // localStorage 不可用时保持默认
  }
  applyControlMode(controlMode, false);
  setupSpectatorBar();

  if (isTouchDevice) {
    document.body.classList.add('is-touch');
    setupJoystick();
    setupMoveToggle();
    setupViewToggle();
    setupFireButton();
    setupDpad();
  }
})();