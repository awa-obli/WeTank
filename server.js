'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const WebSocket = require('ws');
const physics = require('./physics');
const { pickSpawnCells, pickRespawnCell } = require('./spawn');
const { generateMap, buildTeamSpawnZones } = require('./maps');
const mapCore = require('./public/map-core');
const {
  LASER_LENGTH,
  LASER_MAX_BOUNCES,
  LASER_HALF_WIDTH,
  LASER_DAMAGE,
  LASER_MUZZLE_OFFSET,
  traceLaserPath,
  collectLaserHits,
} = require('./laser');
const {
  CAPTURE_RADIUS,
  CAPTURE_TIME,
  DECAY_EMPTY_TIME,
  DECAY_NEUTRALIZE_TIME,
  createCapturePoint,
  stepCapture,
  stepTeamCapture,
  isInside,
} = require('./capture');

// ---------- 常量配置 ----------
const PORT = process.env.PORT || 8080;
const HOST = process.env.HOST || '0.0.0.0';

const CELL = 80;
const WALL_THICK = 10;

// ---------- 地图尺寸 ----------
// 房间级设置：房主在大厅里选择，开局时按当前类型/档位生成地图。
// 三档预设统一保持 3:2 的宽高比（720×480 / 960×640 / 1200×800）；
// 客户端视野固定 3:2 渲染，自定义地图尺寸只改变世界内容，不改变游戏窗口比例。
const MAP_PRESETS = {
  small: { cols: 9, rows: 6 },
  medium: { cols: 12, rows: 8 },
  large: { cols: 15, rows: 10 },
};
const DEFAULT_MAP_SIZE = 'medium';

// ---------- 地图类型 ----------
// 地图类型和地图大小是两个独立设置：类型决定布局，大小决定网格尺寸。
// maze 是原有默认值，保证老客户端/旧房间行为不变。
const MAP_TYPES = {
  maze: { key: 'maze', name: '迷宫' },
  open: { key: 'open', name: '空旷' },
  symmetric: { key: 'symmetric', name: '对称' },
  scatter: { key: 'scatter', name: '散块' },
};
const DEFAULT_MAP_TYPE = 'maze';

const TANK_RADIUS = mapCore.DEFAULT_TANK_RADIUS;
const TANK_SPEED = 100;       // 前进 px/s
const TANK_REVERSE_SPEED = 100; // 后退 px/s
const TANK_ROT_SPEED = 4.0;   // rad/s

const BULLET_RADIUS = 4;
const BULLET_SPEED = 150;
const BULLET_LIFETIME = 10; // 子弹存活时间(秒)，超过后自动消失，不再按反弹次数限制
const SHOOT_COOLDOWN = 0.25;
const BULLET_OWNER_GRACE = 0.1; // 出生后一小段时间内不会打到自己

// ---------- 弹药机制 ----------
// 弹药是个人资源：每回合开局满 5 发，单发消耗 1 发，每 5 秒自动补 1 发，上限 5 发。
// 弹药数量只私发给本人（tick 里的 ammo 消息），公共 state 里不带，别人看不到。
// 有了弹药之后，"同屏存活子弹数"不再是必要的限制（否则会出现有弹却打不出去），
// 旧版 MAX_BULLETS_PER_PLAYER 上限已移除。
const AMMO_MAX = 5;
const AMMO_REGEN_INTERVAL = 5; // 秒，每补 1 发所需的装填时间
const AMMO_COST_NORMAL = 1;
const AMMO_COST_TRIPLE = 1; // 三连发一次打出 3 颗子弹，但只按 1 发弹药结算
// 弹药箱道具：拾取后直接补满（封顶 AMMO_MAX）。满弹时仍会拾取、道具消失，实际补充 0，
// 与维修包"满血也捡"的规则保持一致。
const AMMO_REFILL = AMMO_MAX;

const TICK_RATE = 30;
const DT = 1 / TICK_RATE;
const ROUND_RESTART_DELAY = 3000; // ms

// 子弹每帧的位移(BULLET_SPEED*DT ≈ 10.7px)可能大于墙体厚度(WALL_THICK=10px)。
// 现在墙体碰撞用的是"圆扫掠"连续检测（见 physics.js），沿子步的整段位移求
// 最早接触点，本身就不会跨过墙体；这里的子步主要用于让子弹与坦克的命中判定
// 保持细粒度，并限制单次解算的位移上限。
const BULLET_MAX_STEP = 3; // 每个子步最大位移(px)，需明显小于 WALL_THICK
const BULLET_SUBSTEPS = Math.max(1, Math.ceil((BULLET_SPEED * DT) / BULLET_MAX_STEP));
const BULLET_SUB_DT = DT / BULLET_SUBSTEPS;

// ---------- 游戏模式 ----------
// brawl（大乱斗）是默认模式：单局连续死斗，阵亡 10 秒后在随机位置复活，
// 先达到房间设置的击杀目标者获胜；capture（占点模式）也沿用复活节奏，目标改为占据场上唯一的据点：
// 单人站圈 10 秒占领一次得 1 分，据点随后随机换位，先达到房间设置的占领目标者获胜；
// collect（收集模式）同样阵亡复活，目标是收集地图上的钻石，先达到收集目标者获胜；
// classic（经典模式）保留原玩法：淘汰制回合计分。
// 团队对抗不再是一个独立模式，而是所有模式通用的房间开关（Room.teamMode）。
const MODES = {
  brawl: { key: 'brawl', name: '大乱斗模式' },
  capture: { key: 'capture', name: '占点模式' },
  collect: { key: 'collect', name: '收集模式' },
  classic: { key: 'classic', name: '经典模式' },
};
const DEFAULT_MODE = 'brawl';

// 团队对抗的固定队伍配置。服务端只下发队伍 key，名称和颜色由客户端按同一份配置渲染；
// 红/蓝两色沿用原有色板，保证坦克、HUD、结算文案视觉一致。
const TEAMS = {
  red: { key: 'red', name: '红队', color: '#E63946' },
  blue: { key: 'blue', name: '蓝队', color: '#3A86FF' },
};
const TEAM_KEYS = ['red', 'blue'];

function otherTeam(team) {
  return team === 'red' ? 'blue' : 'red';
}

// 大乱斗、占点模式、收集模式都是"连续复活、按目标定胜负"，经典模式没有复活机制。
// 团队对抗只是把胜负统计从个人换成队伍，不改变各模式是否有复活。
function hasRespawn(mode) {
  return mode === 'brawl' || mode === 'capture' || mode === 'collect';
}

// 大乱斗：复活等待时长（秒，固定）与击杀目标（房间级设置，房主可改）。
// 团队对抗下同一个 killTarget 的含义从"个人击杀"变成"队伍总击杀"。
const BRAWL_RESPAWN_DELAY = 10;
const DEFAULT_KILL_TARGET = 10;
const MIN_KILL_TARGET = 5;
const MAX_KILL_TARGET = 30;

// 占点模式：占领目标（房间级设置，房主可改，默认 3 次）。
// 占点一次得 1 分，达到目标即结束整场；据点被占领后随机换位。
const DEFAULT_CAPTURE_TARGET = 3;
const MIN_CAPTURE_TARGET = 1;
const MAX_CAPTURE_TARGET = 10;

// 经典模式：胜利所需回合数（房间级设置，房主可改，默认即原来的 5 回合）
const DEFAULT_WIN_SCORE = 5;
const MIN_WIN_SCORE = 1;
const MAX_WIN_SCORE = 10;

// ---------- 收集模式：钻石 ----------
// 开局在场上放 2 颗钻石，之后每 10 秒自动补 1 颗，自动刷新上限 5 颗。
// 阵亡会掉落已收集钻石的一半（向下取整），掉落的钻石不受自动刷新上限限制——
// 它们会额外落在死亡位置附近，之后自动刷新会暂停，直到场上数量降回 5 颗以下。
// 收集目标默认 10 颗，房主可在 5–30 颗之间调整。
const DEFAULT_COLLECT_TARGET = 10;
const MIN_COLLECT_TARGET = 5;
const MAX_COLLECT_TARGET = 30;
const COLLECT_INITIAL_DIAMONDS = 2;
const COLLECT_DIAMONDS_ON_FIELD = 5;
const COLLECT_DIAMOND_INTERVAL = 10; // 秒
const DIAMOND_RADIUS = 14; // 拾取判定与绘制半径

// ---------- 血量机制 ----------
// 房间级设置：每回合开局把所有人血量补满，每发子弹固定造成 1 点伤害。
// 房主在大厅里可以自由设置 1–10 点，默认 5 点；1 点即等同于旧版的一击必杀。
const DEFAULT_MAX_HP = 5;
const MIN_MAX_HP = 1;
const MAX_MAX_HP = 10;
const BULLET_DAMAGE = 1;
// 维修包道具：拾取后回 1 点，不超过房间的血量上限；满血时仍然会拾取，但回血为 0、道具消失。
const REPAIR_HEAL = 1;

// 色板长度必须 >= MAX_PLAYERS，否则房间没满就可能出现两人同色。
// 第 10 位用中性灰而不是白色：白色留给据点圆环、名字文字等"中立"元素，
// 否则白车开在白圈里会互相吃掉轮廓。
const PLAYER_COLORS = [
  '#E63946', '#3A86FF', '#FFD60A', '#06D6A0', '#FF8A3D',
  '#C77DFF', '#FF5DA2', '#00C2FF', '#A8E10C', '#A9A9A9',
];
const MAX_PLAYERS = 10;
// 房间名只用于列表展示，限制长度并清理控制字符即可；重名允许，房间码才是唯一标识。
const MAX_ROOM_NAME = 20;

// 出生保护：每回合开局给所有玩家 3 秒无敌，期间子弹被吸收、不掉血；
// 一旦开火立即解除（避免"守在别人出生点旁边、靠无敌白嫖击杀"）。
const SPAWN_PROTECT_TIME = 3;

// 重生动画：每回合开局所有人先在地图上"凝聚" 0.75 秒，这期间坦克还没有实体——
// 不响应输入、不参与碰撞/拾取/受击，出生保护的 3 秒也要等动画播完才开始倒计时。
const SPAWN_MATERIALIZE_TIME = 0.75;

// ---------- 道具系统 ----------
// repair 是血量机制配套的回血道具（维修包），laser 是一次性的反弹射线，
// ammo 是弹药箱：拾取后直接补满弹药，mine 是地雷：
// 拾取后下一发变成向前抛出的一颗地雷；其余 5 种是原有的增益道具。
const ITEM_TYPES = ['shield', 'speed', 'triple', 'homing', 'invisible', 'repair', 'laser', 'ammo', 'mine'];
const ITEM_SPAWN_INTERVAL = 15; // 秒，每隔这么久尝试刷新一个新的
// 场上同时存在的普通道具上限：到上限后不再生成，拾取腾出位置后按同样的间隔补刷。
// 用来限制持续模式下道具无限堆积（一场 10 分钟最多 40 个）；正常 4 人以上对局的
// 稳态通常只有 2–4 个，不会触发这个上限，节奏与原来一致。
const ITEM_MAX_ON_FIELD = 10;
const ITEM_RADIUS = 14; // 拾取判定半径（视觉半径同用这个）
const SPEED_BOOST_DURATION = 6; // 秒
const SPEED_BOOST_MULT = 1.5; // 移动 & 转向速度倍率
const TRIPLE_SPREAD_RAD = (12 * Math.PI) / 180; // 三连发扇形半张角
const HOMING_TURN_RATE = 3; // rad/s，追踪弹每秒最多能修正的转向角速度
const INVISIBLE_DURATION = 8; // 秒，隐身持续时间

// 地雷：拾取后"下一发"不再打子弹，而是朝车头方向抛出一颗地雷。
// 飞行中、以及落地后的布防倒计时中，地雷对所有玩家和观战者可见；
// 布防倒计时走完（完全部署）后才只私发给本人，对其他玩家完全隐藏。
// 触发规则：踩中的玩家（队友除外，团队模式无友伤）受到 1 点伤害；自己也会踩炸自己。
const MINE_RADIUS = 9; // 地雷碰撞/绘制半径
const MINE_THROW_DISTANCE = 50; // 抛出距离（px，约 0.6 格）
const MINE_THROW_SPEED = 150; // 飞行速度（px/s），约 0.33 秒落地
const MINE_ARM_TIME = 0.35; // 落地后的布防时间（秒），期间不会触发
const MINE_TRIGGER_RADIUS = 9; // 踩中判定半径（加上 TANK_RADIUS 后约 24px）
const MINE_DAMAGE = 1; // 触发伤害；护盾/出生保护仍按 applyHit 的规则处理

// 地雷是否"完全部署"：落地且布防倒计时归零。只有这种雷才是隐藏雷——
// 场上其他玩家收不到它的坐标，本人/观战者用半透明绘制。
// 飞行中、布防倒计时中的雷是公开信息：所有玩家都能收到，客户端不透明绘制。
function isMineDeployed(m) {
  return m.state === 'armed' && m.armRemaining <= 0;
}

// 出生点不再固定四角：每回合由 spawn.js 在全图格心里随机抽取互不重复的位置，
// 具体规则（只要求不同格、随机朝向）见 startRound 与 spawn.js 的注释。

// ---------- 房间存储 ----------
/** @type {Map<string, Room>} */
const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function makeId() {
  return crypto.randomBytes(8).toString('hex');
}

// 正式参战玩家的完整初始状态；建房、加入大厅、观战者转正都复用同一份字段。
function makePlayer(id, name, ws, room) {
  return {
    id, name, ws, color: room.assignColor(),
    // 团队对抗下为红/蓝队伍 key；开关关闭时保持 null。
    team: null,
    score: 0, x: 0, y: 0, angle: 0, alive: true, hp: room.maxHp, cooldown: 0,
    input: { forward: false, backward: false, left: false, right: false, shoot: false },
    shield: false, speedBoostRemaining: 0, tripleReady: false, homingReady: false, laserReady: false, mineReady: false, invisibleRemaining: 0,
    spawnProtectRemaining: 0, spawnAnimRemaining: 0,
    ammo: AMMO_MAX, ammoReloadAcc: 0, ammoPickupGain: 0,
    // 大乱斗专用：阵亡后的复活倒计时（秒），0 表示活着或不在等待复活。
    respawnRemaining: 0,
  };
}

// 在网格里随机挑一个格子的中心点作为道具生成位置。
// 默认地图的墙体都在格子边界上，格心一定是空地；自定义地图可能把实心块
// 放在任意位置，所以额外接受一个 isClear(x, y) 回调，格心被墙盖住时继续换格子。
// 尽量避开已经放了道具的格子，避免两个道具重叠在同一个点；
// 格子数量有限，找不到空位时就交给调用方用可达区域兜底，或等下一轮再刷。
function pickRandomItemCell(occupiedCells, cols, rows, isClear = null) {
  const maxTries = 20;
  for (let i = 0; i < maxTries; i++) {
    const r = Math.floor(Math.random() * rows);
    const c = Math.floor(Math.random() * cols);
    const key = `${r},${c}`;
    if (occupiedCells.has(key)) continue;
    const x = c * CELL + CELL / 2;
    const y = r * CELL + CELL / 2;
    if (isClear && !isClear(x, y)) continue;
    return { r, c, x, y };
  }
  return null;
}

// ---------- 自定义地图 ----------
// data/maps/ 下的 tank-map JSON 在启动时全部自动加载，作为大厅「地图列表」区块的选项。
// 房间用 customMapKey 单独记住选中的地图；每回合开始时按 key 取回预先展开好的墙体与可达区域。
const CUSTOM_MAP_DIR = path.join(__dirname, 'data', 'maps');
const CUSTOM_MAP_PREFIX = 'custom:';
const customMaps = new Map(); // key -> 已展开的自定义地图

// 校验地图记录、展开成 rects（含外边界），并预计算最大可达区域。
// 可达区域在整场比赛里不变，这里只算一次；后面出生点/道具/据点都直接复用。
function buildCustomMap(record, source = '') {
  const result = mapCore.validateMapRecord(record);
  if (!result.ok) throw new Error(result.errors.join('；'));
  const maze = mapCore.recordToMaze(result.map);
  // 先按 10px 网格采样；如果可用点不够 10 人（窄走廊可能被网格漏掉），
  // 再退到 5px 网格重算一次。自定义图只在启动时算一次，成本可以接受。
  // 这段逻辑抽在 map-core.buildPlayableFreeSpace 里，编辑器页面调用同一个函数，
  // 保证"编辑器显示的可用出生点"和这里能否开局的判定完全一致。
  const freeSpace = mapCore.buildPlayableFreeSpace({
    rects: maze.rects,
    worldW: maze.worldW,
    worldH: maze.worldH,
    radius: TANK_RADIUS,
    minSpots: MAX_PLAYERS,
  });
  if (freeSpace.spots.length === 0) {
    throw new Error('地图里没有坦克可以站立的空间');
  }
  // 团队出生区：地图里画了就用地图的；没画（旧地图）就用和自动生成地图相同的
  // 左右出生带算法（红队贴左、蓝队贴右），按这张图的实际尺寸与墙体统计容量。
  // 两种来源都在加载时预计算一次，开局前再按实际红蓝人数校验。
  const teamSpawns = mapCore.normalizeTeamSpawns(result.map.teamSpawns);
  if (!mapCore.hasTeamSpawns(teamSpawns)) {
    const zones = buildTeamSpawnZones(maze.cols, maze.rows, maze.cell);
    teamSpawns.red = zones.red;
    teamSpawns.blue = zones.blue;
  }
  const teamSpawnStats = mapCore.teamSpawnStats({
    rects: maze.rects,
    freeSpace,
    cols: maze.cols,
    rows: maze.rows,
    cell: maze.cell,
    tankRadius: TANK_RADIUS,
    teamSpawns,
  });
  return {
    name: result.map.name,
    cols: maze.cols,
    rows: maze.rows,
    cell: maze.cell,
    worldW: maze.worldW,
    worldH: maze.worldH,
    colors: maze.colors,
    teamSpawns,
    teamSpawnStats,
    rects: maze.rects,
    freeSpace,
    source,
    warnings: result.warnings,
  };
}

// 注册一张自定义地图，key 用文件名（同一目录下不会重名；重复时追加序号）。
function registerCustomMap(record, source = '') {
  const map = buildCustomMap(record, source);
  const base = source
    ? path.basename(source, path.extname(source))
    : (map.name || 'map');
  let key = `${CUSTOM_MAP_PREFIX}${base}`;
  let suffix = 2;
  while (customMaps.has(key)) key = `${CUSTOM_MAP_PREFIX}${base}-${suffix++}`;
  map.key = key;
  customMaps.set(key, map);
  return map;
}

function clearCustomMaps() {
  customMaps.clear();
}

function getCustomMap(key) {
  return customMaps.get(key) || null;
}

// 大厅「地图列表」区块的选项列表；自定义来源下没有地图时列表为空。
function getCustomMapList() {
  return [...customMaps.values()].map((map) => ({
    key: map.key,
    name: map.name,
    cols: map.cols,
    rows: map.rows,
  }));
}

// 下发给客户端的当前选中地图摘要；未选中时为 null。
function getCustomMapSummary(key) {
  const map = getCustomMap(key);
  if (!map) return null;
  return { key: map.key, name: map.name, cols: map.cols, rows: map.rows };
}

// 扫描目录并加载全部合法地图；单个文件出错只告警，不影响服务器启动。
function loadCustomMapsFromDir(dir = CUSTOM_MAP_DIR) {
  let files;
  try {
    files = fs.readdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const loaded = [];
  for (const file of files.sort()) {
    if (!file.toLowerCase().endsWith('.json')) continue;
    const absPath = path.join(dir, file);
    try {
      const raw = JSON.parse(fs.readFileSync(absPath, 'utf8'));
      const map = registerCustomMap(raw, absPath);
      if (map.freeSpace.spots.length < MAX_PLAYERS) {
        console.warn(
          `自定义地图「${map.name}」可用站立点只有 ${map.freeSpace.spots.length} 个，`
          + `不足 ${MAX_PLAYERS} 人`
        );
      }
      loaded.push(map);
    } catch (err) {
      console.warn(`自定义地图加载失败（${file}）：${err.message}`);
    }
  }
  return loaded;
}


// ---------- 地图生成 ----------
// 具体的迷宫 / 空旷 / 对称 / 散块布局和碰撞矩形都在 maps.js 里生成，
// 这里只负责按房间设置选类型，并把结果存进 maze。wallsV/wallsH 的坐标约定见 maps.js。

// ---------- 碰撞辅助 ----------
function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// ---------- 房间类 ----------
class Room {
  constructor(code, name = '') {
    this.code = code;
    this.name = name;
    this.createdAt = Date.now(); // 房间列表按创建时间排序，避免人数变化时行序来回跳
    this.hostId = null;
    this.players = new Map(); // id -> player（正式参战玩家）
    this.spectators = new Map(); // id -> { id, name, ws }（观战者，不参与对局）
    this.state = 'lobby'; // lobby | playing | round_pending | round_over
    this.maze = null;
    this.bullets = [];
    this.tickHandle = null;
    this.nextBulletId = 1;
    this.pendingWinnerId = null; // 经典单人模式：只剩最后一人存活时，先记下这个人是谁，等 5 秒观察期结束再真正判定
    this.pendingWinnerTeam = null; // 经典团队对抗：只剩最后一队存活时先记下队伍，观察期结束再判定
    this.pendingTimeout = null;  // 5 秒观察期的定时器句柄
    this.roundEndTimeout = null; // 回合结算后等待进入下一阶段的定时器
    this.joinCounter = 0; // 按加入顺序递增，用来给没填昵称的玩家生成"玩家 N"这样的默认名
    this.items = []; // 场上道具：{ id, type, x, y }
    this.nextItemId = 1;
    // 场上地雷：飞行中的 { state:'flying' } 与已布防的 { state:'armed' } 共用一份数组。
    // 只有"完全部署"（布防倒计时走完）的地雷才只私发给本人（以及观战者），
    // 飞行中/布防倒计时中的雷所有玩家都能在 state 里收到。
    this.mines = [];
    this.nextMineId = 1;
    this.itemSpawnAcc = 0; // 距离上次刷新道具经过的秒数，累计到 ITEM_SPAWN_INTERVAL 就刷一个
    // 收集模式专用：场上钻石 { id, x, y, cellR, cellC }，以及自动刷新计时。
    // 钻石与普通道具分开存：它们不计入道具池，也不会被道具刷新逻辑当成占位。
    this.diamonds = [];
    this.nextDiamondId = 1;
    this.diamondSpawnAcc = 0;
    // 地图类型/大小与初始血量都是房间级设置：房主在大厅里改，每回合开始时按它生成地图/补满血量。
    this.mapType = DEFAULT_MAP_TYPE;
    this.mapSize = DEFAULT_MAP_SIZE;
    // 地图来源：generated 按类型/大小生成；custom 使用 data/maps 里的地图。
    // customMapKey 记住选中的自定义地图，切回 generated 时保留，方便切回来恢复上次选择。
    this.mapSource = 'generated';
    this.customMapKey = null;
    this.maxHp = DEFAULT_MAX_HP;
    // 游戏模式与各模式的胜利目标同样是房间级设置，只在大厅可改：
    //   brawl   → killTarget（击杀数）
    //   capture → captureTarget（占领次数）
    //   collect → collectTarget（收集钻石数）
    //   classic → winScore（回合胜场数）
    this.mode = DEFAULT_MODE;
    this.killTarget = DEFAULT_KILL_TARGET;
    this.captureTarget = DEFAULT_CAPTURE_TARGET;
    this.collectTarget = DEFAULT_COLLECT_TARGET;
    this.winScore = DEFAULT_WIN_SCORE;
    // 团队对抗开关：对所有模式生效，只在大厅可改。关闭时所有人的 team=null，
    // 开启时由 ensureTeams 自动分成红/蓝两队。
    this.teamMode = false;
    // 团队模式的子开关：固定团队出生区，默认打开。自动生成地图按尺寸生成左右两条
    // 出生带；自定义地图优先用编辑器画好的 teamSpawns，没画时按同一套算法自动补上。
    this.fixedTeamSpawns = true;
    // 暗黑模式开关：与团队对抗并列的房间级开关，同样只在大厅可改。
    // 开启后由客户端按"面朝 90° 扇形 + 近身小圈、墙体遮挡"裁掉视野，服务端只负责广播标志。
    this.darkMode = false;
    // 占点模式当前据点：{ id, x, y, radius, progress, ownerId, ownerTeam, ownerColor, status }。
    // 只有 capture 模式在 startRound 时生成；其他模式保持 null。
    this.point = null;
    this.nextPointId = 1;
    // 团队对抗的房间级统计。个人贡献仍记在 p.score（击杀/参与占领/携带钻石/回合胜场），
    // 团队分独立累计，这样中途有人离开时，他此前为队伍拿到的分不会跟着消失。
    this.teamKills = { red: 0, blue: 0 };      // 大乱斗：队伍总击杀
    this.teamCaptures = { red: 0, blue: 0 };   // 占点：队伍占领次数
    this.teamDiamonds = { red: 0, blue: 0 };   // 收集：队伍总钻石
    this.teamWins = { red: 0, blue: 0 };       // 经典：队伍回合胜场
    // 开局失败时的具体原因（自定义地图缺失 / 可用出生点不足）。
    // startMatch 返回 false 后由 start_game 处理器读出来发给房主。
    this.startError = null;
    // 自定义地图的可达区域缓存；默认地图按需构建，自定义图直接复用加载时算好的结果。
    this.freeSpace = null;
    // 本局使用的团队出生区（仅自定义地图 + 团队模式生效）；按类型生成时为 null。
    this.teamSpawns = null;
    this.teamSpawnStats = null;
    const preset = MAP_PRESETS[this.mapSize];
    this.cols = preset.cols;
    this.rows = preset.rows;
    this.worldW = preset.cols * CELL;
    this.worldH = preset.rows * CELL;
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (p.ws.readyState === WebSocket.OPEN) p.ws.send(data);
    }
    // 观战者也要看到完整对局，才能实时观战；他们不在 players 里，不会被判定/计分。
    for (const s of this.spectators.values()) {
      if (s.ws.readyState === WebSocket.OPEN) s.ws.send(data);
    }
  }

  // 每帧状态按"观看者"分别序列化：地雷在飞行中和布防倒计时中所有人都能看到，
  // 完全部署后才只发给本人；观战者拿到全部。地雷坐标因此不会出现在
  // 其他玩家的协议数据里，而不是发下去再让客户端自己隐藏。
  // 其余消息（伤害、拾取、激光等）仍然共用一份广播，不受影响。
  broadcastState() {
    for (const p of this.players.values()) {
      if (p.ws.readyState !== WebSocket.OPEN) continue;
      p.ws.send(JSON.stringify(this.stateMessage(p.id)));
    }
    for (const s of this.spectators.values()) {
      if (s.ws.readyState !== WebSocket.OPEN) continue;
      s.ws.send(JSON.stringify(this.stateMessage(null)));
    }
  }

  // 大厅状态统一从这里广播，房主变更、玩家进出、地图大小改动都走同一条消息，
  // 避免以后新增房间设置时漏掉某个调用点导致客户端不同步。
  broadcastRoom() {
    this.broadcast({
      type: 'room_update',
      roomName: this.name,
      hostId: this.hostId,
      players: this.playerList(),
      spectators: this.spectatorList(),
      mapType: this.mapType,
      mapSize: this.mapSize,
      // generated=按类型/大小生成，custom=使用选中地图；自定义列表由 joined 消息单独下发。
      mapSource: this.mapSource,
      // 当前实际使用的自定义地图摘要；按类型生成时为 null。
      customMap: this.mapSource === 'custom' ? getCustomMapSummary(this.customMapKey) : null,
      maxHp: this.maxHp,
      mode: this.mode,
      // 团队对抗开关与四类团队统计都下发，客户端按当前模式选用对应的一份。
      teamMode: this.teamMode,
      // 团队模式的子开关：固定团队出生区（默认打开）。
      fixedTeamSpawns: this.fixedTeamSpawns,
      darkMode: this.darkMode,
      teamKills: { ...this.teamKills },
      teamCaptures: { ...this.teamCaptures },
      teamDiamonds: { ...this.teamDiamonds },
      teamWins: { ...this.teamWins },
      killTarget: this.killTarget,
      captureTarget: this.captureTarget,
      collectTarget: this.collectTarget,
      winScore: this.winScore,
      captureTime: CAPTURE_TIME,
    });
  }

  playerList() {
    return [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      // 团队对抗：red / blue；开关关闭时为 null，客户端据此决定是否显示队伍徽章。
      team: p.team || null,
      score: p.score,
      connected: true,
    }));
  }

  spectatorList() {
    return [...this.spectators.values()].map((s) => ({ id: s.id, name: s.name }));
  }

  // 据点的公开快照：x/y/radius 只在换点时变化，progress/owner/status 每帧都可能变。
  // 非占点模式没有据点，统一返回 null，客户端只需判空。
  pointMessage() {
    if (!this.point) return null;
    const p = this.point;
    return {
      id: p.id,
      x: p.x,
      y: p.y,
      radius: p.radius,
      progress: Math.round(p.progress * 1000) / 1000,
      ownerId: p.ownerId,
      // 团队对抗下据点归属是队伍；普通占点模式恒为 null。
      ownerTeam: p.ownerTeam || null,
      ownerColor: p.ownerColor,
      status: p.status,
    };
  }

  // 钻石的公开快照：收集模式之外统一为空数组，客户端无需判断模式。
  diamondList() {
    return this.diamonds.map((d) => ({ id: d.id, x: d.x, y: d.y }));
  }

  // 地雷的按观看者快照。只有"完全部署"（落地且布防倒计时走完）的地雷才是隐藏雷：
  //   viewerId === null        → 观战者，返回全部
  //   viewerId === 某玩家 id   → 飞行中/布防倒计时中的全部可见；完全部署后只返回 owner 是自己的
  // 其他玩家连"完全部署地雷在哪"都收不到，而不是靠客户端不画。
  mineList(viewerId = null) {
    return this.mines
      .filter((m) => !isMineDeployed(m) || viewerId == null || m.owner === viewerId)
      .map((m) => ({
        id: m.id,
        x: m.x,
        y: m.y,
        owner: m.owner,
        // flying=true：还在空中，所有人可见且不透明。
        flying: m.state === 'flying',
        // deployed=true：落地且布防倒计时走完，属于隐藏雷（本人/观战者半透明绘制）。
        deployed: isMineDeployed(m),
        // 布防剩余时间（秒）：布防倒计时阶段所有人可见，客户端可用于进度提示。
        arm: Math.round(Math.max(0, m.armRemaining) * 100) / 100,
      }));
  }

  memberCount() {
    return this.players.size + this.spectators.size;
  }

  assignColor() {
    const used = new Set([...this.players.values()].map((p) => p.color));
    const free = PLAYER_COLORS.filter((c) => !used.has(c));
    return free.length ? free[0] : '#A9A9A9'; // 色板用完只是兜底，正常情况下 10 人以内不会走到这里
  }

  // ---------- 团队对抗：分队与统计 ----------
  // team 只保存队伍 key，名称/颜色由客户端按同一份 TEAM 配置渲染。
  teamCount(team) {
    let n = 0;
    for (const p of this.players.values()) {
      if (p.team === team) n += 1;
    }
    return n;
  }

  teamCounts() {
    return { red: this.teamCount('red'), blue: this.teamCount('blue') };
  }

  // 新玩家自动补到人少的一队；人数相同时优先红队，保证连续加入时两队人数差不超过 1。
  assignTeam(p) {
    const counts = this.teamCounts();
    p.team = counts.red <= counts.blue ? 'red' : 'blue';
  }

  setPlayerTeam(p, team) {
    if (!this.teamMode) return false;
    if (!p || !Object.prototype.hasOwnProperty.call(TEAMS, team)) return false;
    p.team = team;
    return true;
  }

  // 开关团队对抗。开启时自动补队；关闭时清空所有队伍标记，避免普通模式残留队伍色。
  // 返回是否真的发生了变化，方便调用方决定要不要广播。
  setTeamMode(enabled) {
    const next = !!enabled;
    if (this.teamMode === next) return false;
    this.teamMode = next;
    if (next) {
      this.ensureTeams();
    } else {
      for (const p of this.players.values()) p.team = null;
    }
    return true;
  }

  // 开启团队对抗、观战者转正等场景下补齐没有队伍的人；已有的分队不会被覆盖。
  ensureTeams() {
    if (!this.teamMode) return;
    for (const p of this.players.values()) {
      if (!Object.prototype.hasOwnProperty.call(TEAMS, p.team || '')) this.assignTeam(p);
    }
  }

  // 本回合是否真的使用固定团队出生区：团队模式 + 子开关。
  // 自定义地图没有画出生区时也会按同一套左右出生带算法生成，所以不需要额外的可用性判断。
  // 关闭时 teamSpawns 保持 null，开局/复活回到全图随机。
  usesFixedTeamSpawns() {
    return this.teamMode && this.fixedTeamSpawns;
  }

  // 固定团队出生区子开关。是否允许切换（团队模式已开）由消息处理器校验。
  setFixedTeamSpawns(enabled) {
    const next = !!enabled;
    if (this.fixedTeamSpawns === next) return false;
    this.fixedTeamSpawns = next;
    return true;
  }

  // 这一局该用的出生区与容量统计；不使用固定出生区时返回 null。
  // 自动生成地图按地图档位预算（startMatch 时 this.cols 可能还没跟上刚改的地图大小），
  // 自定义地图直接复用加载时算好的 teamSpawns / teamSpawnStats
  // （没画出生区的图在 buildCustomMap 里已经补上和自动生成地图一样的左右出生带）。
  upcomingTeamSpawns() {
    if (!this.usesFixedTeamSpawns()) return null;
    if (this.mapSource === 'custom') {
      const custom = getCustomMap(this.customMapKey);
      if (!custom) return null;
      return { spawns: custom.teamSpawns, stats: custom.teamSpawnStats };
    }
    const preset = MAP_PRESETS[this.mapSize];
    const spawns = buildTeamSpawnZones(preset.cols, preset.rows, CELL);
    const stats = mapCore.teamSpawnStats({
      cols: preset.cols,
      rows: preset.rows,
      cell: CELL,
      tankRadius: TANK_RADIUS,
      teamSpawns: spawns,
    });
    return { spawns, stats };
  }

  // 开关暗黑模式。视野裁剪完全是客户端渲染行为，这里只保存并广播标志；
  // 与团队对抗、具体游戏模式都互相独立，互不影响。
  setDarkMode(enabled) {
    const next = !!enabled;
    if (this.darkMode === next) return false;
    this.darkMode = next;
    return true;
  }

  // 重新分队：洗牌后按红蓝交替分配，人数差最多 1；起始队伍随机，
  // 避免每次洗牌都是红队多一人。
  shuffleTeams() {
    if (!this.teamMode) return;
    const ids = [...this.players.keys()];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    const start = Math.random() < 0.5 ? 'red' : 'blue';
    ids.forEach((id, i) => {
      const p = this.players.get(id);
      if (p) p.team = i % 2 === 0 ? start : otherTeam(start);
    });
  }

  resetTeamScores() {
    this.teamKills = { red: 0, blue: 0 };
    this.teamCaptures = { red: 0, blue: 0 };
    this.teamDiamonds = { red: 0, blue: 0 };
    this.teamWins = { red: 0, blue: 0 };
  }

  // 团队目标达成判定：任意一队达到目标即结束整场。同一 tick 两队同时达标时先比总成绩，
  // 完全相同则判平局（winnerTeam=null、reason='draw'）。
  teamTargetResult(counter, target) {
    const reached = TEAM_KEYS.filter((team) => counter[team] >= target);
    if (reached.length === 1) return { winnerTeam: reached[0], reason: null };
    if (reached.length > 1) {
      const [a, b] = reached;
      if (counter[a] !== counter[b]) {
        return { winnerTeam: counter[a] > counter[b] ? a : b, reason: null };
      }
      return { winnerTeam: null, reason: 'draw' };
    }
    return null;
  }

  // 对局中某一队的人全部离开：即使总人数仍然 >= 2，也无法继续团队对抗。
  teamDepleted() {
    return this.teamMode && this.state !== 'lobby'
      && (this.teamCount('red') === 0 || this.teamCount('blue') === 0);
  }

  startMatch() {
    this.startError = null;
    // 团队对抗开赛前再兜底一次分队，并拒绝"某一队没人"的开局。
    if (this.teamMode) {
      this.ensureTeams();
      const counts = this.teamCounts();
      if (counts.red === 0 || counts.blue === 0) {
        this.startError = '团队对抗需要红蓝两队都至少有一名玩家';
        return false;
      }
    }
    // 选择自定义来源但没有可用地图（例如 data/maps 为空）时不能开局；
    // 选中的自定义地图可用出生点也可能少于房间人数，同样必须拦下。
    const custom = this.mapSource === 'custom' ? getCustomMap(this.customMapKey) : null;
    if (this.mapSource === 'custom' && !custom) {
      this.startError = '还没有可用的自定义地图，请先添加地图文件';
      return false;
    }
    if (custom && custom.freeSpace.spots.length < this.players.size) {
      const available = custom.freeSpace.spots.length;
      this.startError = `自定义地图「${custom.name}」可用出生点不足（需要 ${this.players.size} 个，当前 ${available} 个）`;
      return false;
    }
    // 固定团队出生区：按实际红蓝人数检查各自区域能不能放下。
    // 队长手动换队可能造成 8:2 这种不均衡，所以必须按真实人数而不是固定 5 人校验。
    // 自动生成地图用地图档位预算（此时 this.cols 可能还没跟上刚改的地图大小）。
    const teamSpawnSetup = this.upcomingTeamSpawns();
    if (teamSpawnSetup) {
      const counts = this.teamCounts();
      for (const team of TEAM_KEYS) {
        if (!Array.isArray(teamSpawnSetup.spawns[team]) || teamSpawnSetup.spawns[team].length === 0) continue;
        const need = counts[team];
        const teamStats = teamSpawnSetup.stats && teamSpawnSetup.stats[team];
        const usable = teamStats ? teamStats.usable : 0;
        if (usable < need) {
          const where = custom ? `自定义地图「${custom.name}」` : '当前地图';
          const hint = custom ? '请换队或调整地图' : '请换队或调整地图大小';
          this.startError = `${where}${mapCore.TEAM_NAMES[team]}出生区放不下 ${need} 人`
            + `（可用出生点 ${usable} 个），${hint}`;
          return false;
        }
      }
    }
    for (const p of this.players.values()) p.score = 0;
    this.resetTeamScores();
    this.state = 'playing';
    this.startRound();
    broadcastRoomList(); // 房间列表里的状态从"等待中"变成"游戏中"
    return true;
  }

  // 开局广播也用于中途加入的观战者补发快照：extra 里可以带 spectating: true。
  gameStartMessage(extra = {}) {
    return {
      type: 'game_start',
      // 墙体数据：rects 是物理/激光/视野/绘制共用的同一套矩形；
      // 默认地图额外带 wallsV/wallsH（旧客户端兼容），自定义地图这两项为 null，
      // 客户端统一按 rects + angle 绘制。
      maze: {
        wallsV: this.maze.wallsV || null,
        wallsH: this.maze.wallsH || null,
        rects: this.maze.rects,
        colors: this.maze.colors || { ...mapCore.DEFAULT_MAP_COLORS },
        cell: CELL,
        cols: this.cols,
        rows: this.rows,
        wallThick: WALL_THICK,
      },
      players: this.playerList(),
      spectators: this.spectatorList(),
      worldW: this.worldW,
      worldH: this.worldH,
      mapType: this.mapType,
      mapSource: this.mapSource,
      mapSize: this.mapSize,
      // 本局实际使用的自定义地图摘要；按类型生成时为 null。
      customMap: this.mapSource === 'custom' ? getCustomMapSummary(this.customMapKey) : null,
      maxHp: this.maxHp,
      mode: this.mode,
      teamMode: this.teamMode,
      darkMode: this.darkMode,
      killTarget: this.killTarget,
      captureTarget: this.captureTarget,
      collectTarget: this.collectTarget,
      winScore: this.winScore,
      // 占点模式：CAPTURE_TIME 用于大厅/开局公告文案，point 是本局当前的据点。
      captureTime: CAPTURE_TIME,
      point: this.pointMessage(),
      // 收集模式的钻石：开局快照 / 观战补发都带上，客户端不用等第一帧 state。
      diamonds: this.diamondList(),
      // 团队统计：普通模式也带全 0 的对象，客户端可以无脑读取。
      teamKills: { ...this.teamKills },
      teamCaptures: { ...this.teamCaptures },
      teamDiamonds: { ...this.teamDiamonds },
      teamWins: { ...this.teamWins },
      respawnDelay: BRAWL_RESPAWN_DELAY,
      // 重生动画总时长（秒）：客户端用它把每帧的剩余时间换算成缩放/透明度进度。
      spawnMaterialize: SPAWN_MATERIALIZE_TIME,
      ...extra,
    };
  }

  // 对局状态；中途加入的观战者也会收到一份同样的快照。
  // viewerId 只影响 mines：完全部署的地雷只发给本人，观战者（null）拿到全部。
  stateMessage(viewerId = null) {
    return {
      type: 'state',
      tanks: [...this.players.values()].map((p) => ({
        id: p.id,
        x: p.x,
        y: p.y,
        angle: p.angle,
        alive: p.alive,
        hp: p.hp,
        color: p.color,
        // 团队对抗：red / blue；开关关闭时为 null。
        team: p.team || null,
        name: p.name,
        // 大乱斗里 score 就是个人击杀数；占点是个人参与占领次数；收集是个人携带钻石；
        // 经典是回合胜场数。团队对抗下这些只是个人贡献展示，胜负看房间级团队统计。
        score: p.score,
        shield: p.shield,
        speedBoost: p.speedBoostRemaining > 0,
        tripleReady: p.tripleReady,
        homingReady: p.homingReady,
        laserReady: p.laserReady,
        mineReady: !!p.mineReady,
        invisible: p.invisibleRemaining > 0,
        // 出生保护剩余秒数（保留 1 位小数）：客户端用它画光环进度弧，
        // 0 表示没有保护；和道具护盾的 shield 字段完全独立。
        spawnProtect: Math.round(p.spawnProtectRemaining * 10) / 10,
        // 重生动画剩余秒数（保留 2 位小数）：>0 表示坦克还在凝聚、没有实体，
        // 客户端据此画"放大 + 半透明"的出生动画；0 表示已经正常出现。
        spawnAnim: Math.round(p.spawnAnimRemaining * 100) / 100,
        // 大乱斗阵亡后的复活倒计时（秒，保留 1 位小数），0 表示活着或不在等待复活；
        // 经典模式没有复活机制，这里恒为 0。
        respawn: Math.round(p.respawnRemaining * 10) / 10,
      })),
      bullets: this.bullets.map((b) => ({ id: b.id, x: b.x, y: b.y, owner: b.owner, homing: b.homing })),
      items: this.items.map((it) => ({ id: it.id, type: it.type, x: it.x, y: it.y })),
      // 地雷：按 viewerId 过滤，完全部署的只出现在本人的 state 里；
      // 飞行中/布防倒计时中的所有人都会收到。
      mines: this.mineList(viewerId),
      // 收集模式的钻石；其他模式为空数组。
      diamonds: this.diamondList(),
      // 占点模式的据点：进度、占领者、争夺/衰减状态；其他模式恒为 null。
      point: this.pointMessage(),
      // 团队统计：和每帧 state 一起下发，客户端 HUD 只在对应值变化时重建。
      teamMode: this.teamMode,
      darkMode: this.darkMode,
      teamKills: { ...this.teamKills },
      teamCaptures: { ...this.teamCaptures },
      teamDiamonds: { ...this.teamDiamonds },
      teamWins: { ...this.teamWins },
      spectators: this.spectatorList(),
    };
  }

  startRound() {
    // 每回合都按房间当前的地图类型/大小重新生成，尺寸在世界坐标里是"真"的，
    // 坦克碰撞、子弹反弹、边界 clamp 全部直接用这套尺寸，客户端只负责按 worldW/worldH 缩放显示。
    // 地图来源为自定义时，尺寸/墙体全部以那张图为准，忽略地图类型/大小设置。
    this.freeSpace = null;
    this.teamSpawns = null;
    this.teamSpawnStats = null;
    // startMatch 已保证 custom 来源一定有可用地图；这里异常状态下取不到时退回生成，
    // 避免定时器路径因为坏状态直接抛错。
    const custom = this.mapSource === 'custom' ? getCustomMap(this.customMapKey) : null;
    if (custom) {
      this.cols = custom.cols;
      this.rows = custom.rows;
      this.worldW = custom.worldW;
      this.worldH = custom.worldH;
      this.maze = {
        wallsV: null,
        wallsH: null,
        rects: custom.rects,
        colors: custom.colors,
      };
      // 自定义图整场比赛不变，加载时算好的可达区域直接复用。
      this.freeSpace = custom.freeSpace;
    } else {
      const preset = MAP_PRESETS[this.mapSize];
      this.cols = preset.cols;
      this.rows = preset.rows;
      this.worldW = preset.cols * CELL;
      this.worldH = preset.rows * CELL;
      const map = generateMap(this.mapType, {
        cols: this.cols,
        rows: this.rows,
        cell: CELL,
        wallThick: WALL_THICK,
      });
      this.maze = {
        wallsV: map.wallsV,
        wallsH: map.wallsH,
        rects: map.rects,
        colors: { ...mapCore.DEFAULT_MAP_COLORS },
      };
    }
    // 固定团队出生区：团队模式 + 子开关时，本回合按队伍分区出生/复活。
    // 自动生成地图用左右两条出生带（红左蓝右）；自定义地图优先用编辑器画好的区域，
    // 没画时按同一套算法自动补上。条件不满足时保持 null，回到全图随机。
    const teamSpawnSetup = this.upcomingTeamSpawns();
    if (teamSpawnSetup) {
      this.teamSpawns = teamSpawnSetup.spawns;
      this.teamSpawnStats = teamSpawnSetup.stats;
    }
    this.bullets = [];
    this.items = [];
    this.itemSpawnAcc = 0;
    // 地雷是回合内的一次性陷阱：新回合全部清空，避免上一局的隐藏雷跨回合残留。
    this.mines = [];
    // 收集模式：每局重新摆 2 颗钻石，并清空上一局的自动刷新计时。
    this.diamonds = [];
    this.diamondSpawnAcc = 0;
    // 占点模式每局重新生成一个据点；其他模式没有据点。
    // 据点允许跨墙，圆心完全随机，只保留一个半径的边距让整个圆留在图内。
    this.point = null;
    if (this.mode === 'capture') this.point = this.createNewPoint();
    if (this.pendingTimeout) {
      clearTimeout(this.pendingTimeout);
      this.pendingTimeout = null;
    }
    this.pendingWinnerId = null;
    this.pendingWinnerTeam = null;
    // 出生点每回合重新随机，范围覆盖整张地图的所有格心（见 spawn.js）。
    // 占点模式额外避开据点圈：否则一出生就站在圈里，白拿占领进度。
    // 团队模式 + 地图设置了出生区时，红蓝两队各自在本队区域内挑点。
    const avoidZones = this.point
      ? [{ x: this.point.x, y: this.point.y, r: this.point.radius + TANK_RADIUS + 4 }]
      : [];
    const spawnOpts = {
      cols: this.cols,
      rows: this.rows,
      cell: CELL,
      avoidZones,
      rects: this.maze.rects,
      freeSpace: this.freeSpace,
      tankRadius: TANK_RADIUS,
    };
    const playerList = [...this.players.values()];
    const spawnFor = new Map();
    if (this.teamMode && this.teamSpawns) {
      // 先红后蓝分别挑点；第二队避开第一队已用的位置，防止出生区重叠时两人重合。
      const taken = [];
      for (const team of TEAM_KEYS) {
        const members = playerList.filter((p) => p.team === team);
        if (members.length === 0) continue;
        const spots = pickSpawnCells({
          ...spawnOpts,
          count: members.length,
          zones: this.teamSpawns[team] || [],
          avoid: taken,
          avoidDist: TANK_RADIUS * 2,
        });
        members.forEach((p, i) => {
          if (!spots[i]) return;
          spawnFor.set(p.id, spots[i]);
          taken.push({ x: spots[i].x, y: spots[i].y });
        });
      }
      // 队内区域实在放不下 / 还没分队的人：退回全图兜底，保证每个人都有出生点。
      // 正常路径下 startMatch 已经按区域容量拦过，不会走到这里。
      const missing = playerList.filter((p) => !spawnFor.has(p.id));
      if (missing.length > 0) {
        const spots = pickSpawnCells({
          ...spawnOpts,
          count: missing.length,
          avoid: taken,
          avoidDist: TANK_RADIUS * 2,
        });
        missing.forEach((p, i) => {
          if (spots[i]) spawnFor.set(p.id, spots[i]);
        });
      }
    } else {
      const spawns = pickSpawnCells({ ...spawnOpts, count: playerList.length });
      playerList.forEach((p, i) => {
        if (spawns[i]) spawnFor.set(p.id, spawns[i]);
      });
    }
    playerList.forEach((p) => {
      const spot = spawnFor.get(p.id);
      // startMatch 已经校验过可达点数量；这里只是防御性兜底，避免异常地图让整局崩掉。
      if (!spot) return;
      p.x = spot.x;
      p.y = spot.y;
      p.angle = Math.random() * Math.PI * 2;
      p.alive = true;
      p.hp = this.maxHp; // 每回合开局满血，回合内只会因中弹/维修包变化
      p.cooldown = 0;
      p.input = { forward: false, backward: false, left: false, right: false, shoot: false };
      p.shield = false;
      p.speedBoostRemaining = 0;
      p.tripleReady = false;
      p.homingReady = false;
      p.laserReady = false;
      p.mineReady = false;
      p.invisibleRemaining = 0;
      // 弹药和血量一样每回合重置：开局满弹，装填进度清零
      p.ammo = AMMO_MAX;
      p.ammoReloadAcc = 0;
      p.ammoPickupGain = 0;
      // 每回合开局都重新给满 3 秒出生保护，开火会提前结束（见 tick 的射击分支）。
      // 保护倒计时先冻结，等 0.75 秒重生动画播完、坦克真正出现后才开始走。
      p.spawnProtectRemaining = SPAWN_PROTECT_TIME;
      p.spawnAnimRemaining = SPAWN_MATERIALIZE_TIME;
      // 开局重新站上出生点，清掉上一场可能残留的复活倒计时。
      p.respawnRemaining = 0;
    });

    // 收集模式：开局先摆 2 颗钻石。此时玩家位置已确定，生成时会避开坦克所在格。
    if (this.mode === 'collect') {
      for (let i = 0; i < COLLECT_INITIAL_DIAMONDS; i++) this.spawnDiamond();
    }

    this.broadcast(this.gameStartMessage());

    if (!this.tickHandle) {
      this.tickHandle = setInterval(() => this.tick(), 1000 / TICK_RATE);
    }
  }

  // 生成一个新据点（id 递增，客户端据此判断"换点了"）。
  // 位置仍然完全随机、允许跨墙，但自定义地图的实心块可能把圆心整个埋住，
  // 所以这里要求圆心至少能让坦克站下（净空检测）；找不到时从可达区域兜底。
  createNewPoint() {
    // 自定义地图：优先从最大可达区域里取圆心，避免把据点放进被墙围死的空腔。
    // 圆心仍允许跨墙（圆圈本来就是跨墙设计），只是圆心本身必须站得下坦克。
    if (this.freeSpace) {
      const free = this.getFreeSpace();
      const candidates = free.spots.filter((s) => (
        s.x >= CAPTURE_RADIUS && s.x <= this.worldW - CAPTURE_RADIUS
        && s.y >= CAPTURE_RADIUS && s.y <= this.worldH - CAPTURE_RADIUS
      ));
      const pool = candidates.length ? candidates : free.spots;
      if (pool.length) {
        const spot = pool[Math.floor(Math.random() * pool.length)];
        const point = createCapturePoint({
          cols: this.cols,
          rows: this.rows,
          cell: CELL,
          radius: CAPTURE_RADIUS,
        });
        point.x = spot.x;
        point.y = spot.y;
        point.id = this.nextPointId++;
        return point;
      }
    }

    for (let i = 0; i < 40; i++) {
      const point = createCapturePoint({
        cols: this.cols,
        rows: this.rows,
        cell: CELL,
        radius: CAPTURE_RADIUS,
      });
      if (mapCore.isCircleClear(this.maze.rects, point.x, point.y, TANK_RADIUS)) {
        point.id = this.nextPointId++;
        return point;
      }
    }
    // 极端地图（大面积实心块）兜底：从最大可达区域里取一个点，并保留半径边距。
    const free = this.getFreeSpace();
    const spot = free.spots.length
      ? free.spots[Math.floor(Math.random() * free.spots.length)]
      : { x: this.worldW / 2, y: this.worldH / 2 };
    const point = createCapturePoint({
      cols: this.cols,
      rows: this.rows,
      cell: CELL,
      radius: CAPTURE_RADIUS,
    });
    point.x = clamp(spot.x, CAPTURE_RADIUS, Math.max(CAPTURE_RADIUS, this.worldW - CAPTURE_RADIUS));
    point.y = clamp(spot.y, CAPTURE_RADIUS, Math.max(CAPTURE_RADIUS, this.worldH - CAPTURE_RADIUS));
    point.id = this.nextPointId++;
    return point;
  }

  // ---------- 自由点采样 ----------
  // 默认地图的格心一定净空，这个缓存通常用不到；自定义地图在加载时已经算好，
  // startRound 会直接把它赋给 this.freeSpace。
  getFreeSpace() {
    if (this.freeSpace) return this.freeSpace;
    let free = mapCore.buildFreeSpace({
      rects: this.maze.rects,
      worldW: this.worldW,
      worldH: this.worldH,
      step: 10,
      radius: TANK_RADIUS,
    });
    // 默认地图不会用到；自定义图如果 10px 网格漏掉了窄走廊，再用 5px 补一次。
    if (free.spots.length < MAX_PLAYERS) {
      const fine = mapCore.buildFreeSpace({
        rects: this.maze.rects,
        worldW: this.worldW,
        worldH: this.worldH,
        step: 5,
        radius: TANK_RADIUS,
      });
      if (fine.spots.length > free.spots.length) free = fine;
    }
    this.freeSpace = free;
    return this.freeSpace;
  }

  // 某个格心是否在最大可达区域里（自定义图的封闭房间内部会返回 false）。
  // 默认地图没有 freeSpace 缓存，直接视为可达。
  isSpotReachable(x, y) {
    if (!this.freeSpace) return true;
    return mapCore.isPointReachable(this.freeSpace, x, y);
  }

  // 在可达区域里找一个半径 radius 的圆不与墙/已有道具/玩家重叠的位置。
  // 道具和钻石的格心候选失败时才会走到这里，默认地图不会触发。
  pickFreePlacement(radius) {
    const avoid = [];
    for (const it of this.items) avoid.push({ x: it.x, y: it.y });
    for (const d of this.diamonds) avoid.push({ x: d.x, y: d.y });
    for (const p of this.players.values()) {
      if (p.alive) avoid.push({ x: p.x, y: p.y });
    }
    const free = this.getFreeSpace();
    const spot = mapCore.pickFreeSpots({
      freeSpace: free,
      count: 1,
      avoid,
      avoidDist: radius * 2 + 4,
    })[0];
    if (!spot) return null;
    return {
      x: spot.x,
      y: spot.y,
      r: clamp(Math.floor(spot.y / CELL), 0, this.rows - 1),
      c: clamp(Math.floor(spot.x / CELL), 0, this.cols - 1),
    };
  }

  // 道具/钻石共用的位置选择：先随机格心（保持默认地图原有行为），
  // 格心被实心块盖住或没有空位时，再从可达区域兜底。
  pickItemSpot(radius) {
    const occupied = new Set();
    for (const it of this.items) occupied.add(`${it.cellR},${it.cellC}`);
    for (const d of this.diamonds) occupied.add(`${d.cellR},${d.cellC}`);
    const cell = pickRandomItemCell(
      occupied,
      this.cols,
      this.rows,
      (x, y) => mapCore.isCircleClear(this.maze.rects, x, y, radius)
        && this.isSpotReachable(x, y),
    );
    return cell || this.pickFreePlacement(radius);
  }

  // ---------- 收集模式：钻石 ----------
  // 自动刷新：在随机空格心放一颗；没有空位时返回 null。
  // 生成时避开普通道具、已有钻石和所有存活坦克所在格，避免一刷出来就被脚下的人白捡。
  spawnDiamond() {
    if (this.mode !== 'collect') return null;
    const occupied = new Set();
    for (const it of this.items) occupied.add(`${it.cellR},${it.cellC}`);
    for (const d of this.diamonds) occupied.add(`${d.cellR},${d.cellC}`);
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const c = clamp(Math.floor(p.x / CELL), 0, this.cols - 1);
      const r = clamp(Math.floor(p.y / CELL), 0, this.rows - 1);
      occupied.add(`${r},${c}`);
    }
    const cell = pickRandomItemCell(
      occupied,
      this.cols,
      this.rows,
      (x, y) => mapCore.isCircleClear(this.maze.rects, x, y, DIAMOND_RADIUS)
        && this.isSpotReachable(x, y),
    );
    // 格心全被实心块盖住时从可达区域兜底（默认地图不会走到这里）。
    const spot = cell || this.pickFreePlacement(DIAMOND_RADIUS);
    if (!spot) return null;
    const diamond = {
      id: this.nextDiamondId++,
      x: spot.x,
      y: spot.y,
      cellR: spot.r,
      cellC: spot.c,
    };
    this.diamonds.push(diamond);
    return diamond;
  }

  // 死亡掉落用：在死亡点附近找一个不压墙、不贴边界的位置。
  // 坦克死亡位置本身一定是空地，所以随机偏移都失败时直接退回死亡点。
  isDiamondSpotClear(x, y) {
    if (x < DIAMOND_RADIUS || x > this.worldW - DIAMOND_RADIUS
      || y < DIAMOND_RADIUS || y > this.worldH - DIAMOND_RADIUS) return false;
    for (const rect of this.maze.rects) {
      if (physics.circleRectOverlap(x, y, DIAMOND_RADIUS, rect)) return false;
    }
    return true;
  }

  // index / total 用来把同一名玩家掉落的几颗钻石沿圆周分散开，避免全部叠在一个点。
  spawnDiamondNear(x, y, index = 0, total = 1) {
    const baseAngle = (Math.PI * 2 * index) / Math.max(1, total);
    let sx = x;
    let sy = y;
    for (let i = 0; i < 10; i++) {
      const angle = baseAngle + (i / 10) * Math.PI * 2 + Math.random() * 0.45;
      const dist = 18 + Math.random() * 22;
      const nx = x + Math.cos(angle) * dist;
      const ny = y + Math.sin(angle) * dist;
      const tooClose = this.diamonds.some((d) => {
        const dx = d.x - nx;
        const dy = d.y - ny;
        return dx * dx + dy * dy < (DIAMOND_RADIUS * 2) * (DIAMOND_RADIUS * 2);
      }) || this.items.some((it) => {
        const dx = it.x - nx;
        const dy = it.y - ny;
        return dx * dx + dy * dy < (DIAMOND_RADIUS + ITEM_RADIUS) * (DIAMOND_RADIUS + ITEM_RADIUS);
      });
      // 掉落点不能隔着墙：从死亡点扫到候选点，扫掠命中说明中间有墙（可能掉进封闭房间）。
      const blocked = physics.sweepCircleVsRects(
        x, y, nx - x, ny - y, DIAMOND_RADIUS, this.maze.rects
      );
      if (!tooClose && !blocked && this.isDiamondSpotClear(nx, ny)) {
        sx = nx;
        sy = ny;
        break;
      }
    }
    const diamond = {
      id: this.nextDiamondId++,
      x: sx,
      y: sy,
      cellR: clamp(Math.floor(sx / CELL), 0, this.cols - 1),
      cellC: clamp(Math.floor(sy / CELL), 0, this.rows - 1),
    };
    this.diamonds.push(diamond);
    return diamond;
  }

  // 阵亡掉落：已收集钻石的一半（向下取整，1 颗时不掉落），落在死亡点附近。
  // 掉落数量不受自动刷新上限限制；自动刷新会在场上数量降回 5 颗以下后继续。
  dropDiamonds(p) {
    if (this.mode !== 'collect' || !p || p.score <= 0) return 0;
    const count = Math.floor(p.score / 2);
    if (count <= 0) return 0;
    p.score -= count;
    // 团队对抗下，个人携带的钻石同时也是团队总分的一部分：掉落多少就从团队分扣多少，
    // 钻石实体回到场上，队友可以捡回来。团队分不会低于 0（中途离队等边缘情况兜底）。
    if (this.teamMode && p.team) {
      this.teamDiamonds[p.team] = Math.max(0, this.teamDiamonds[p.team] - count);
    }
    for (let i = 0; i < count; i++) this.spawnDiamondNear(p.x, p.y, i, count);
    // 让客户端在死亡位置飘一个 "-N 钻石"，并和随后到达的 state 保持同一份分数。
    this.broadcast({
      type: 'diamond_drop',
      playerId: p.id,
      count,
      score: p.score,
      // 团队对抗下附带队伍与团队总分，客户端可以据此更新团队 HUD。
      team: this.teamMode ? (p.team || null) : null,
      teamScore: this.teamMode && p.team ? this.teamDiamonds[p.team] : null,
      x: p.x,
      y: p.y,
    });
    return count;
  }

  // 每 10 秒自动补 1 颗，最多补到 5 颗。到上限后计时照常走，但不会生成。
  updateDiamondSpawns() {
    if (this.mode !== 'collect' || this.state !== 'playing') return;
    this.diamondSpawnAcc += DT;
    while (this.diamondSpawnAcc >= COLLECT_DIAMOND_INTERVAL - 1e-6) {
      this.diamondSpawnAcc -= COLLECT_DIAMOND_INTERVAL;
      if (this.diamonds.length < COLLECT_DIAMONDS_ON_FIELD) this.spawnDiamond();
    }
  }

  // 计算弹体从坦克中心朝 angle 射出的出生状态：起点 + 速度（可能已因贴墙而反射）。
  // 从坦克中心向预期炮口做一次圆扫掠；如果这段距离里有墙，出生点就贴到墙面近侧
  // 并立即反射，避免炮口点直接落在薄墙的另一侧。
  // 前提：坦克中心本身在墙外（坦克碰撞/出生点已经保证），且所有弹体都走这份逻辑。
  resolveProjectileSpawn(p, angle, radius, speed) {
    const muzzleDist = TANK_RADIUS + radius + 2;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    let x = p.x + dirX * muzzleDist;
    let y = p.y + dirY * muzzleDist;
    let vx = dirX * speed;
    let vy = dirY * speed;
    const hit = physics.sweepCircleVsRects(
      p.x, p.y, dirX * muzzleDist, dirY * muzzleDist, radius, this.maze.rects
    );
    if (hit) {
      x = hit.x + hit.nx * physics.DEFAULT_SKIN;
      y = hit.y + hit.ny * physics.DEFAULT_SKIN;
      const bounced = physics.reflectVelocity(vx, vy, hit.nx, hit.ny);
      vx = bounced.vx;
      vy = bounced.vy;
    }
    return { x, y, vx, vy };
  }

  // 地雷每帧推进：飞行中的先沿路径移动/反弹，飞满距离后落地布防；
  // 布防完成的再检测是否被踩中。
  // 返回过滤后的 solidPlayers：本帧被地雷炸死的人不再参与后续道具拾取。
  updateMines(solidPlayers, damageHits, spawnBlocks) {
    if (this.mines.length === 0) return solidPlayers;

    const exploded = [];
    const survivors = [];

    for (const m of this.mines) {
      if (m.state === 'flying') {
        // 本帧最多走 MINE_THROW_SPEED * DT，并且不超过剩余抛出距离。
        // 复用子弹的连续扫掠：碰到墙就按面法线反射，反弹消耗的仍然是抛出距离，
        // 所以地雷会在几面墙之间弹几下，然后落在抛出距离的终点。
        const remaining = Math.max(0, MINE_THROW_DISTANCE - m.traveled);
        const stepDist = Math.min(MINE_THROW_SPEED * DT, remaining);
        const step = physics.stepBullet(
          m, MINE_RADIUS, stepDist / MINE_THROW_SPEED, this.maze.rects
        );
        m.traveled += stepDist;
        if (step.stuck) {
          // 极端几何下无法解算：直接移除，避免地雷卡进墙体形成看不见的陷阱。
          continue;
        }
        if (m.traveled >= MINE_THROW_DISTANCE - 1e-6) {
          m.state = 'armed';
          m.armRemaining = MINE_ARM_TIME;
        }
        survivors.push(m);
        continue;
      }

      // 已布防：先走完布防时间；只有正常对局中才会触发。
      m.age += DT;
      if (m.armRemaining > 0) {
        m.armRemaining = Math.max(0, m.armRemaining - DT);
      }

      // 贴墙投掷的自保：投掷者离开触发圈之后，这颗雷才重新对他有威胁。
      // 只影响 owner 本人，其他玩家踩上去仍然照常触发。
      if (m.ownerClear === false) {
        const owner = this.players.get(m.owner);
        const triggerDist = TANK_RADIUS + MINE_TRIGGER_RADIUS;
        if (!owner || !owner.alive) {
          m.ownerClear = true;
        } else {
          const odx = owner.x - m.x;
          const ody = owner.y - m.y;
          if (odx * odx + ody * ody > triggerDist * triggerDist) m.ownerClear = true;
        }
      }

      if (this.state !== 'playing' || m.armRemaining > 0) {
        survivors.push(m);
        continue;
      }

      let victim = null;
      for (const p of solidPlayers) {
        if (!p.alive) continue;
        // 团队对抗关闭友伤：队友踩上去不会触发（地雷对队友完全无害）。
        if (this.teamMode && m.team && p.team === m.team && p.id !== m.owner) continue;
        // 刚贴墙扔到脚边的雷，投掷者本人暂时免疫，避免 0.35 秒后原地自爆。
        if (p.id === m.owner && m.ownerClear === false) continue;
        const dx = p.x - m.x;
        const dy = p.y - m.y;
        if (dx * dx + dy * dy < (TANK_RADIUS + MINE_TRIGGER_RADIUS) * (TANK_RADIUS + MINE_TRIGGER_RADIUS)) {
          victim = p;
          break;
        }
      }

      if (!victim) {
        survivors.push(m);
        continue;
      }

      // 命中结算复用 applyHit：出生保护、护盾、掉血、阵亡、击杀计分全部一致。
      // 按确认的方案"只伤踩中者"：爆炸是视觉表现，不会再溅射到旁边的人。
      this.applyHit(victim, m.owner, m.team, m.x, m.y, MINE_DAMAGE, damageHits, spawnBlocks);
      exploded.push({ x: m.x, y: m.y, ownerId: m.owner, playerId: victim.id });
    }

    this.mines = survivors;
    if (exploded.length > 0) {
      this.broadcast({ type: 'mine_explode', mines: exploded });
    }
    return solidPlayers.filter((p) => p.alive);
  }

  tick() {
    if (this.state !== 'playing' && this.state !== 'round_pending') return;
    // 大乱斗 / 占点 / 收集：先推进阵亡玩家的复活倒计时，到点的人在这一帧重新上场；
    // 随后再统一计算存活名单，复活者会带着出生动画进入下面的移动/碰撞逻辑。
    if (hasRespawn(this.mode) && this.state === 'playing') this.updateRespawns();
    // 收集模式：每 10 秒自动补 1 颗钻石（上限 5 颗），与复活计时互不影响。
    if (this.mode === 'collect' && this.state === 'playing') this.updateDiamondSpawns();
    const alivePlayers = [...this.players.values()].filter((p) => p.alive);
    // 本帧开火产生的激光先记下来，等坦克移动/推挤完成、拿到最终位置后再统一求路径。
    const pendingLasers = [];

    // --- 坦克移动 ---
    for (const p of alivePlayers) {
      const input = p.input;

      // 重生动画：刚开局的 0.75 秒里坦克还没有实体，不响应输入，出生保护的倒计时也冻结。
      // 动画播完的这一帧把保护重置为满值，从下一帧开始正常计时。
      if (p.spawnAnimRemaining > 0) {
        p.spawnAnimRemaining = Math.max(0, p.spawnAnimRemaining - DT);
        if (p.spawnAnimRemaining < 1e-6) {
          p.spawnAnimRemaining = 0;
          p.spawnProtectRemaining = SPAWN_PROTECT_TIME;
        }
        continue;
      }

      // 出生保护：只按时间递减；开火会立即清零（见下面的射击分支），所以无敌可能在 3 秒前结束
      if (p.spawnProtectRemaining > 0) {
        p.spawnProtectRemaining = Math.max(0, p.spawnProtectRemaining - DT);
      }

      // 加速道具：剩余时间在这里统一倒计时，倒计时期间移动/转向速度按倍率放大
      if (p.speedBoostRemaining > 0) {
        p.speedBoostRemaining = Math.max(0, p.speedBoostRemaining - DT);
      }
      const speedMult = p.speedBoostRemaining > 0 ? SPEED_BOOST_MULT : 1;

      // 隐身道具：剩余时间倒计时，只影响其他玩家客户端的渲染（服务端逻辑不受影响）
      if (p.invisibleRemaining > 0) {
        p.invisibleRemaining = Math.max(0, p.invisibleRemaining - DT);
      }

      // 弹药自动装填：只在正常对局中、且弹药未满时计时，每满 5 秒补 1 发。
      // 满弹时进度归零（不囤积），这样打空后的第一发永远要等满 5 秒，
      // 不会出现"满弹挂机很久、开一枪立刻又回满"的爆发优势。
      // 阵亡后不在 alivePlayers 里，自然停止回复；残局观察期（round_pending）也冻结进度。
      if (this.state === 'playing') {
        if (p.ammo < AMMO_MAX) {
          p.ammoReloadAcc += DT;
          // 30Hz 下 5 秒 = 150 个 DT，浮点累加会得到 4.999999999999992，
          // 用极小容差兜住，保证正好第 150 个 tick 就补弹，而不是拖到 151 个。
          if (p.ammoReloadAcc >= AMMO_REGEN_INTERVAL - 1e-6) {
            p.ammoReloadAcc -= AMMO_REGEN_INTERVAL;
            p.ammo += 1;
            if (p.ammo >= AMMO_MAX) {
              p.ammo = AMMO_MAX;
              p.ammoReloadAcc = 0;
            }
          }
        } else {
          p.ammoReloadAcc = 0;
        }
      }

      let rot = 0;
      if (input.left) rot -= TANK_ROT_SPEED * speedMult * DT;
      if (input.right) rot += TANK_ROT_SPEED * speedMult * DT;
      p.angle += rot;

      let speed = 0;
      if (input.forward) speed = TANK_SPEED * speedMult;
      else if (input.backward) speed = -TANK_REVERSE_SPEED * speedMult;

      if (speed !== 0) {
        const dx = Math.cos(p.angle) * speed * DT;
        const dy = Math.sin(p.angle) * speed * DT;
        this.moveTank(p, dx, dy);
      }

      // 射击：冷却结束 + 弹药足够才打得出去。
      // 普通单发、三连发、激光、地雷都只消耗 1 发弹药；三连发一次打出 3 颗子弹。
      // 0 弹时整发打不出去（下一发类道具保持就绪，等装填够了再用）。
      p.cooldown = Math.max(0, p.cooldown - DT);
      // 三连发道具：拾取后下一次射击打出扇形三发子弹，用一次就消耗掉；
      // 不是"充能次数"，触发一次后立即回落为普通单发。
      const useTriple = p.tripleReady;
      const useHoming = p.homingReady;
      const useLaser = p.laserReady;
      const useMine = !!p.mineReady;
      const ammoCost = useTriple ? AMMO_COST_TRIPLE : AMMO_COST_NORMAL;
      if (input.shoot && p.cooldown <= 0 && p.ammo >= ammoCost) {
        if (useMine) {
          // 地雷不是子弹：在炮口前方生成一颗飞行中的地雷，落地后布防。
          // 飞行阶段和布防倒计时中所有人都看得见（能看清是谁扔的、扔向哪），
          // 布防倒计时走完（完全部署）后才对其他玩家隐藏。
          const spawn = this.resolveProjectileSpawn(p, p.angle, MINE_RADIUS, MINE_THROW_SPEED);
          this.mines.push({
            id: this.nextMineId++,
            owner: p.id,
            // 发射瞬间记录队伍：团队模式的地雷对队友不触发、也不造成伤害。
            team: p.team || null,
            x: spawn.x,
            y: spawn.y,
            vx: spawn.vx,
            vy: spawn.vy,
            traveled: 0,
            state: 'flying',
            armRemaining: 0,
            age: 0,
            // 贴墙投掷时地雷可能被推到投掷者脚下：在投掷者离开触发圈之前，
            // 这颗雷不会炸投掷者本人（对其他人仍然正常）。离开一次后恢复正常。
            ownerClear: false,
          });
        } else if (useLaser) {
          // 激光不是实体子弹：只记录发射参数，本帧稍后统一求路径并结算伤害。
          pendingLasers.push({
            ownerId: p.id,
            team: p.team || null,
            x: p.x + Math.cos(p.angle) * LASER_MUZZLE_OFFSET,
            y: p.y + Math.sin(p.angle) * LASER_MUZZLE_OFFSET,
            angle: p.angle,
          });
        } else {
          const angles = useTriple
            ? [p.angle - TRIPLE_SPREAD_RAD, p.angle, p.angle + TRIPLE_SPREAD_RAD]
            : [p.angle];
          for (const shotAngle of angles) {
            // 和地雷共用同一套出生点扫掠：贴墙开火时子弹从墙面近侧反射，
            // 不会因为炮口点越过薄墙而出现在墙的另一侧。
            const spawn = this.resolveProjectileSpawn(p, shotAngle, BULLET_RADIUS, BULLET_SPEED);
            this.bullets.push({
              id: this.nextBulletId++,
              owner: p.id,
              // 发射瞬间记录队伍：关闭友伤、以及击杀者中途离场后的团队分归属都依赖它。
              team: p.team || null,
              x: spawn.x,
              y: spawn.y,
              vx: spawn.vx,
              vy: spawn.vy,
              bounces: 0,
              age: 0,
              homing: useHoming,
            });
          }
        }
        p.ammo -= ammoCost;
        if (useTriple) p.tripleReady = false;
        if (useHoming) p.homingReady = false;
        if (useLaser) p.laserReady = false;
        if (useMine) p.mineReady = false;
        p.cooldown = SHOOT_COOLDOWN;
        // 开火即解除出生保护：这一发打出去的同时无敌消失，不给"贴脸无敌期白嫖"留空间
        p.spawnProtectRemaining = 0;
      }
    }

    // 坦克各自移动完之后，再统一处理坦克间的重叠：谁都不允许穿过谁，
    // 而是互相往对方相反方向各推开重叠量的一半，做出"推挤"的手感。
    // 重生动画中的坦克没有实体，不参与推挤、拾取、索敌和受击，下面统一用 solidPlayers。
    let solidPlayers = alivePlayers.filter((p) => p.spawnAnimRemaining <= 0);
    this.resolveTankCollisions(solidPlayers);

    // --- 激光结算 ---
    // 激光是瞬发路径伤害：等移动/推挤都完成、位置最终确定后，再求这一帧的折线路径。
    // 路径碰到的每个敌人各掉 1 点血（穿透，不会停在第一个敌人身上）。
    // 伤害/格挡记录和子弹共用同一组数组，本帧末尾统一广播一次。
    const spawnBlocks = []; // 本帧被出生保护挡下的命中位置，循环结束后统一广播
    const damageHits = [];  // 本帧真正造成伤害的命中，循环结束后统一广播给客户端做反馈
    if (pendingLasers.length > 0) {
      for (const shot of pendingLasers) {
        const path = traceLaserPath(shot.x, shot.y, shot.angle, this.maze.rects, {
          length: LASER_LENGTH,
          maxBounces: LASER_MAX_BOUNCES,
        });
        const hits = collectLaserHits(path.points, solidPlayers, {
          ownerId: shot.ownerId,
          ownerTeam: shot.team,
          teamMode: this.teamMode,
          hitRadius: TANK_RADIUS + LASER_HALF_WIDTH,
        });
        for (const hit of hits) {
          this.applyHit(hit.player, shot.ownerId, shot.team, hit.x, hit.y, LASER_DAMAGE, damageHits, spawnBlocks);
        }
        // 光束只用于客户端画一次渐隐特效，不进入每帧 state。
        this.broadcast({
          type: 'laser',
          ownerId: shot.ownerId,
          points: path.points,
          hits: hits.map((h) => ({ playerId: h.playerId, x: h.x, y: h.y })),
        });
      }
      // 被激光打死的玩家本帧不再参与拾取（子弹伤害在拾取之后结算，这里保持"先死后拾取"）。
      solidPlayers = solidPlayers.filter((p) => p.alive);
    }

    // --- 地雷：飞行 / 布防 / 踩中触发 ---
    // 放在道具拾取之前：本帧被地雷炸死的人不再捡道具，和激光的"先死后拾取"一致。
    solidPlayers = this.updateMines(solidPlayers, damageHits, spawnBlocks);

    // --- 道具刷新 ---
    // 每隔 ITEM_SPAWN_INTERVAL 秒尝试刷新一个新道具；场上普通道具达到
    // ITEM_MAX_ON_FIELD 后只走计时、不生成，和钻石上限的做法一致（见 updateDiamondSpawns）。
    // 残局观察期不停刷新，保持全局节奏统一。
    this.itemSpawnAcc += DT;
    if (this.itemSpawnAcc >= ITEM_SPAWN_INTERVAL) {
      this.itemSpawnAcc -= ITEM_SPAWN_INTERVAL;
      if (this.items.length < ITEM_MAX_ON_FIELD) {
        const spot = this.pickItemSpot(ITEM_RADIUS);
        if (spot) {
          // 1 点血模式下一发就淘汰，血量不是 0 就是满的，维修包永远回不了血，
          // 直接从刷新池里去掉，避免地图上出现没有意义的道具。
          const pool = this.maxHp > 1 ? ITEM_TYPES : ITEM_TYPES.filter((t) => t !== 'repair');
          this.items.push({
            id: this.nextItemId++,
            type: pool[Math.floor(Math.random() * pool.length)],
            x: spot.x,
            y: spot.y,
            cellR: spot.r,
            cellC: spot.c,
          });
        }
      }
    }

    // --- 道具拾取 ---
    // 碰撞即拾取即生效，不做背包；同一帧可以同时拾到多个道具。
    // 护盾/加速/隐身存在不同的字段里，天然可以同时生效、互不覆盖；
    // 三连发/追踪弹/激光/地雷都是"下一发"状态，四者互斥，后拾取的会覆盖先前的。
    const pickups = [];
    if (this.items.length > 0) {
      const remainingItems = [];
      for (const it of this.items) {
        let takenBy = null;
        for (const p of solidPlayers) {
          const dx = p.x - it.x;
          const dy = p.y - it.y;
          if (dx * dx + dy * dy < (TANK_RADIUS + ITEM_RADIUS) * (TANK_RADIUS + ITEM_RADIUS)) {
            takenBy = p;
            break;
          }
        }
        if (takenBy) {
          const hpBefore = takenBy.hp;
          if (it.type === 'shield') takenBy.shield = true;
          else if (it.type === 'speed') takenBy.speedBoostRemaining = SPEED_BOOST_DURATION;
          else if (it.type === 'triple') { takenBy.tripleReady = true; takenBy.homingReady = false; takenBy.laserReady = false; takenBy.mineReady = false; }
          else if (it.type === 'homing') { takenBy.homingReady = true; takenBy.tripleReady = false; takenBy.laserReady = false; takenBy.mineReady = false; }
          else if (it.type === 'laser') { takenBy.laserReady = true; takenBy.tripleReady = false; takenBy.homingReady = false; takenBy.mineReady = false; }
          else if (it.type === 'mine') { takenBy.mineReady = true; takenBy.tripleReady = false; takenBy.homingReady = false; takenBy.laserReady = false; }
          else if (it.type === 'invisible') takenBy.invisibleRemaining = INVISIBLE_DURATION;
          else if (it.type === 'repair') takenBy.hp = Math.min(this.maxHp, takenBy.hp + REPAIR_HEAL);
          else if (it.type === 'ammo') {
            const ammoBefore = takenBy.ammo;
            takenBy.ammo = Math.min(AMMO_MAX, ammoBefore + AMMO_REFILL);
            // 本次实际补充量只私发给本人（见下方 ammo 消息），公共广播不带，避免泄露弹药数
            takenBy.ammoPickupGain += takenBy.ammo - ammoBefore;
            // 补满后装填进度归零：和"满弹不囤积进度"的规则保持一致
            if (takenBy.ammo >= AMMO_MAX) takenBy.ammoReloadAcc = 0;
          }
          // heal 是这次拾取实际回复的血量：满血捡维修包时为 0，客户端据此决定要不要飘 +1
          pickups.push({ playerId: takenBy.id, type: it.type, x: it.x, y: it.y, heal: takenBy.hp - hpBefore });
        } else {
          remainingItems.push(it);
        }
      }
      this.items = remainingItems;
    }

    // --- 钻石拾取 ---
    // 与普通道具一样，碰撞即拾取、立刻加分。放在子弹结算之前：
    // 本帧刚捡到的钻石先计入分数，随后被打死时再按新的分数掉落一半。
    if (this.mode === 'collect' && this.diamonds.length > 0) {
      const remainingDiamonds = [];
      for (const d of this.diamonds) {
        let takenBy = null;
        for (const p of solidPlayers) {
          const dx = p.x - d.x;
          const dy = p.y - d.y;
          if (dx * dx + dy * dy < (TANK_RADIUS + DIAMOND_RADIUS) * (TANK_RADIUS + DIAMOND_RADIUS)) {
            takenBy = p;
            break;
          }
        }
        if (takenBy) {
          takenBy.score += 1;
          // 团队对抗：钻石同时计入团队总分，个人携带数只用于展示和阵亡掉落。
          if (this.teamMode && takenBy.team) this.teamDiamonds[takenBy.team] += 1;
          pickups.push({
            playerId: takenBy.id,
            type: 'diamond',
            x: d.x,
            y: d.y,
            score: takenBy.score,
            team: this.teamMode ? (takenBy.team || null) : null,
            teamScore: this.teamMode && takenBy.team ? this.teamDiamonds[takenBy.team] : null,
          });
        } else {
          remainingDiamonds.push(d);
        }
      }
      this.diamonds = remainingDiamonds;
    }

    if (pickups.length > 0) {
      this.broadcast({ type: 'item_pickup', pickups });
    }

    // --- 子弹移动与碰撞 ---
    // 每个子步调用 physics.stepBullet：它沿子步位移做"圆扫掠"连续检测，
    // 只取最早接触点、按矩形面的法线反射（法线只可能是四个面之一，
    // 旋转后的墙也适用），并且能在一次调用里处理连续多次反弹。子步本身保证坦克命中判定的粒度。
    const survivingBullets = [];
    for (const b of this.bullets) {
      b.age += DT;
      // 子弹发射时记录过队伍；老测试/旧子弹没有这个字段时按当前 owner 兜底。
      const bulletOwner = this.players.get(b.owner);
      const bulletTeam = b.team || (bulletOwner ? bulletOwner.team : null);

      // 追踪弹：每帧朝当前最近的存活敌方坦克小幅修正飞行方向（限速转向，
      // 不是瞬间锁死），速度大小保持不变，所以拐弯躲开是甩得掉的。
      // 团队对抗下只锁敌人，不会转头去追队友。
      if (b.homing) {
        let target = null;
        let bestDist2 = Infinity;
        for (const p of solidPlayers) {
          if (p.id === b.owner) continue;
          if (this.teamMode && bulletTeam && p.team === bulletTeam) continue;
          const ddx = p.x - b.x;
          const ddy = p.y - b.y;
          const dist2 = ddx * ddx + ddy * ddy;
          if (dist2 < bestDist2) {
            bestDist2 = dist2;
            target = p;
          }
        }
        if (target) {
          const curAngle = Math.atan2(b.vy, b.vx);
          const desiredAngle = Math.atan2(target.y - b.y, target.x - b.x);
          let diff = desiredAngle - curAngle;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = HOMING_TURN_RATE * DT;
          diff = Math.max(-maxTurn, Math.min(maxTurn, diff));
          const newAngle = curAngle + diff;
          const speed = Math.hypot(b.vx, b.vy);
          b.vx = Math.cos(newAngle) * speed;
          b.vy = Math.sin(newAngle) * speed;
        }
      }

      // 存活时间到了就自动消失，不再看反弹了多少次
      let dead = b.age >= BULLET_LIFETIME;

      for (let s = 0; s < BULLET_SUBSTEPS && !dead; s++) {
        const step = physics.stepBullet(b, BULLET_RADIUS, BULLET_SUB_DT, this.maze.rects);
        if (step.stuck) {
          // 子弹卡死在墙体几何里（正常飞行不会出现，多见于极端出生位置），
          // 直接移除，避免它从墙里穿出去。
          dead = true;
          break;
        }

        for (const p of solidPlayers) {
          // 同一帧多颗子弹打在同一个人身上时，已经阵亡的目标不再重复结算伤害/击杀。
          if (!p.alive) continue;
          if (b.owner === p.id && b.age < BULLET_OWNER_GRACE) continue;
          // 团队对抗关闭友伤：子弹直接穿过队友（自己的跳弹仍然可以命中自己）。
          if (this.teamMode && bulletTeam && p.team === bulletTeam && p.id !== b.owner) continue;
          const ddx = b.x - p.x;
          const ddy = b.y - p.y;
          if (ddx * ddx + ddy * ddy < (BULLET_RADIUS + TANK_RADIUS) * (BULLET_RADIUS + TANK_RADIUS)) {
            // 统一的命中结算：出生保护吸收 / 护盾抵消 / 扣血 + 击杀计分都在 applyHit 里。
            // 子弹无论是否造成伤害都会消失，所以结算完直接置 dead。
            this.applyHit(p, b.owner, bulletTeam, b.x, b.y, BULLET_DAMAGE, damageHits, spawnBlocks);
            dead = true;
            break;
          }
        }
      }

      if (!dead) survivingBullets.push(b);
    }
    this.bullets = survivingBullets;

    if (spawnBlocks.length > 0) {
      this.broadcast({ type: 'spawn_block', blocks: spawnBlocks });
    }
    if (damageHits.length > 0) {
      this.broadcast({ type: 'damage', hits: damageHits });
    }

    // --- 占点模式：据点进度 ---
    // 放在子弹结算之后，保证本帧刚被打死的玩家不会继续占点/争夺。
    // 出生保护不影响占点（需求确认：进圈不解除保护，保护期内也正常参与判定）。
    // 团队对抗下改用队伍状态机：同队多人共同推进同一份进度，敌我同圈时冻结/清退。
    let captureWinner = null;
    let captureWinnerTeam = null;
    if (this.mode === 'capture' && this.point && this.state === 'playing') {
      const occupants = [];
      for (const p of this.players.values()) {
        if (!p.alive || p.spawnAnimRemaining > 0) continue;
        if (isInside(this.point, p.x, p.y)) occupants.push(p);
      }
      const completed = this.teamMode
        ? stepTeamCapture(this.point, occupants, DT, (p) => p.team, TEAMS)
        : stepCapture(this.point, occupants, DT);
      if (completed) {
        if (this.teamMode) {
          const team = this.point.ownerTeam;
          if (team && Object.prototype.hasOwnProperty.call(TEAMS, team)) {
            this.teamCaptures[team] += 1;
            // 个人贡献：占领完成时仍在圈内的该队成员各 +1（只用于 HUD 展示，不决定胜负）。
            for (const p of occupants) {
              if (p.team === team) p.score += 1;
            }
            this.broadcast({
              type: 'point_captured',
              playerId: null,
              team,
              teamName: TEAMS[team].name,
              color: TEAMS[team].color,
              teamScore: this.teamCaptures[team],
              target: this.captureTarget,
              x: this.point.x,
              y: this.point.y,
              radius: this.point.radius,
            });
            if (this.teamCaptures[team] >= this.captureTarget) {
              captureWinnerTeam = team;
            } else {
              this.point = this.createNewPoint();
            }
          }
        } else {
          const owner = this.players.get(this.point.ownerId);
          if (owner) {
            owner.score += 1;
            // 先广播占领完成（带旧据点的位置），客户端据此在旧位置播放特效；
            // 然后再决定是结束整场，还是随机换一个新据点。
            this.broadcast({
              type: 'point_captured',
              playerId: owner.id,
              name: owner.name,
              color: owner.color,
              score: owner.score,
              target: this.captureTarget,
              x: this.point.x,
              y: this.point.y,
              radius: this.point.radius,
            });
            if (owner.score >= this.captureTarget) {
              captureWinner = owner;
            } else {
              // 换点完全随机：可能直接刷在某个存活玩家脚下，不再刻意避开。
              this.point = this.createNewPoint();
            }
          }
        }
      }
    }

    // --- 私发弹药 + 激光预览 ---
    // 弹药是个人资源，绝不放进公共 state：每个玩家只收到自己那一份，
    // "只能看到自己的弹药"是协议层面的保证，而不是靠客户端自觉隐藏。
    // 激光就绪时顺便把这条反弹路径私发给本人，客户端用虚线画在车下；
    // 其他玩家收不到，避免提前暴露瞄准线。
    // 放在 state 之前发送，客户端处理 state 触发重绘时拿到的就是最新数据。
    for (const p of this.players.values()) {
      if (!p.ws || p.ws.readyState !== WebSocket.OPEN) {
        p.ammoPickupGain = 0; // 掉线时没发出去的补充量不保留，避免重连后误报
        continue;
      }
      const msg = {
        type: 'ammo',
        ammo: p.ammo,
        max: AMMO_MAX,
        reload: p.ammo < AMMO_MAX
          ? Math.round((p.ammoReloadAcc / AMMO_REGEN_INTERVAL) * 100) / 100
          : 0,
        // 本帧拾取弹药箱实际补了几发；没拾取时为 0。只发本人，不进入公共 state。
        pickup: p.ammoPickupGain,
        laserPreview: null,
      };
      // 死亡 / 凝聚动画中不显示预览；预览与真正发射使用同一套炮口偏移和反弹参数。
      if (p.laserReady && p.alive && p.spawnAnimRemaining <= 0) {
        const preview = traceLaserPath(
          p.x + Math.cos(p.angle) * LASER_MUZZLE_OFFSET,
          p.y + Math.sin(p.angle) * LASER_MUZZLE_OFFSET,
          p.angle,
          this.maze.rects,
          { length: LASER_LENGTH, maxBounces: LASER_MAX_BOUNCES }
        );
        msg.laserPreview = preview.points;
      }
      p.ws.send(JSON.stringify(msg));
      p.ammoPickupGain = 0;
    }

    // --- 广播状态 ---
    // 状态里带地雷，必须按玩家分别过滤：完全部署的地雷只发给本人。
    this.broadcastState();

    // --- 占点模式胜负判断 ---
    // 先让客户端收到"占领者得分 + 旧据点 100%"的最后一帧 state，再广播 match_end。
    if (captureWinnerTeam) {
      this.endMatch({ winnerTeam: captureWinnerTeam });
      return;
    }
    if (captureWinner) {
      this.advanceAfterRound(captureWinner);
      return;
    }

    // --- 大乱斗胜负判断 ---
    // 普通模式以个人击杀数为胜利条件；团队对抗下改成队伍总击杀。
    // 放在 state 广播之后，保证客户端先看到最后一杀的画面和最新击杀数，再收到 match_end。
    if (this.mode === 'brawl') {
      if (this.teamMode) {
        const result = this.teamTargetResult(this.teamKills, this.killTarget);
        if (result) {
          this.endMatch(result);
          return;
        }
      } else {
        let champion = null;
        for (const p of this.players.values()) {
          if (p.score >= this.killTarget && (!champion || p.score > champion.score)) champion = p;
        }
        if (champion) {
          // 复用整场结束流程：停 tick、回大厅、观战者转正、广播 match_end。
          this.advanceAfterRound(champion);
          return;
        }
      }
    }

    // --- 收集模式胜负判断 ---
    // 普通模式按个人钻石数；团队对抗下按队伍总钻石数。
    // 同样放在 state 广播之后，保证客户端先看到最后一颗钻石的拾取画面，再收到 match_end。
    if (this.mode === 'collect') {
      if (this.teamMode) {
        const result = this.teamTargetResult(this.teamDiamonds, this.collectTarget);
        if (result) {
          this.endMatch(result);
          return;
        }
      } else {
        let champion = null;
        for (const p of this.players.values()) {
          if (p.score >= this.collectTarget && (!champion || p.score > champion.score)) champion = p;
        }
        if (champion) {
          this.advanceAfterRound(champion);
          return;
        }
      }
    }

    // --- 经典模式回合结束判断 ---
    // 普通模式只剩 1 人（或恰好 0 人，双方同归于尽）存活时进入 5 秒观察期；
    // 团队对抗模式则看"还剩几队有人"：只剩一队（或 0 队）时进入观察期。
    // 观察期一方面给死亡爆炸特效留出播放时间，另一方面场上可能还有飞行中的子弹，
    // 如果这 5 秒内最后一方也被打光，就直接判定平局（不给任何队伍加分）。
    const total = this.players.size;
    const stillAlive = [...this.players.values()].filter((p) => p.alive);

    if (this.mode === 'classic' && this.state === 'playing' && total >= 2) {
      if (this.teamMode) {
        const aliveTeams = TEAM_KEYS.filter((team) => [...this.players.values()]
          .some((p) => p.alive && p.team === team));
        if (aliveTeams.length <= 1) {
          this.state = 'round_pending';
          this.pendingWinnerId = null;
          this.pendingWinnerTeam = aliveTeams.length === 1 ? aliveTeams[0] : null;
          this.pendingTimeout = setTimeout(() => {
            this.pendingTimeout = null;
            if (this.state !== 'round_pending') return;
            this.endTeamRound(this.pendingWinnerTeam);
          }, 5000);
        }
      } else if (stillAlive.length <= 1) {
        this.state = 'round_pending';
        this.pendingWinnerId = stillAlive.length === 1 ? stillAlive[0].id : null;
        this.pendingTimeout = setTimeout(() => {
          this.pendingTimeout = null;
          if (this.state !== 'round_pending') return; // 已经因为平局提前结束了
          const winner = this.pendingWinnerId ? this.players.get(this.pendingWinnerId) : null;
          this.endRound(winner || null);
        }, 5000);
      }
    } else if (this.mode === 'classic' && this.state === 'round_pending') {
      if (this.teamMode) {
        if (this.pendingWinnerTeam) {
          const hasAlive = [...this.players.values()]
            .some((p) => p.alive && p.team === this.pendingWinnerTeam);
          if (!hasAlive) {
            // 观察期内领先方也被打光：改成平局，沿用已经开始的 5 秒倒计时。
            this.pendingWinnerTeam = null;
          }
        }
      } else if (this.pendingWinnerId) {
        const w = this.players.get(this.pendingWinnerId);
        if (!w || !w.alive) {
          // 观察期内，原本"存活的最后一人"也阵亡了：把待定结果改成平局，
          // 但不重开计时器——沿用进入观察期时就已经开始的那个 5 秒倒计时，
          // 时间到了之后 pendingWinnerId 已经是 null，自然就会按平局结算。
          this.pendingWinnerId = null;
        }
      }
    }
  }

  // ---------- 大乱斗 / 占点 / 收集复活 ----------
  // 阵亡玩家的倒计时只在比赛进行中推进；每减去一个 DT 就检查是否到点。
  // 浮点累减会有极小误差，用 1e-6 容差兜住，保证正好 10 秒（300 tick）复活。
  updateRespawns() {
    for (const p of this.players.values()) {
      if (p.alive || p.respawnRemaining <= 0) continue;
      p.respawnRemaining = Math.max(0, p.respawnRemaining - DT);
      if (p.respawnRemaining < 1e-6) {
        p.respawnRemaining = 0;
        this.respawnPlayer(p);
      }
    }
  }

  // 复活 = 一次单人版的"开局重置"：随机格心、随机朝向、满血满弹、清空所有增益，
  // 并重新给 0.75 秒凝聚动画 + 3 秒出生保护（保护在动画播完后才开始倒计时）。
  respawnPlayer(p) {
    const avoid = [...this.players.values()]
      .filter((o) => o !== p && o.alive)
      .map((o) => ({ x: o.x, y: o.y }));
    // 占点模式：复活点不要落在当前据点圈内，避免一复活就开始白拿进度。
    // 收集模式：复活点也不要直接踩在钻石上，否则一落地就白捡。
    const avoidZones = [];
    if (this.point) {
      avoidZones.push({ x: this.point.x, y: this.point.y, r: this.point.radius + TANK_RADIUS + 4 });
    }
    if (this.mode === 'collect') {
      for (const d of this.diamonds) {
        avoidZones.push({ x: d.x, y: d.y, r: TANK_RADIUS + DIAMOND_RADIUS + 4 });
      }
    }
    const spot = pickRespawnCell({
      cols: this.cols,
      rows: this.rows,
      cell: CELL,
      avoid,
      avoidZones,
      minDist: TANK_RADIUS * 2,
      rects: this.maze.rects,
      freeSpace: this.freeSpace,
      tankRadius: TANK_RADIUS,
      // 团队模式：在本队出生区内复活；区域失效时 pickRespawnCell 会自动退回全图。
      zones: this.teamMode && this.teamSpawns && p.team
        ? (this.teamSpawns[p.team] || [])
        : [],
    });
    if (spot) {
      p.x = spot.x;
      p.y = spot.y;
    }
    p.angle = Math.random() * Math.PI * 2;
    p.alive = true;
    p.hp = this.maxHp;
    p.cooldown = 0;
    p.input = { forward: false, backward: false, left: false, right: false, shoot: false };
    p.shield = false;
    p.speedBoostRemaining = 0;
    p.tripleReady = false;
    p.homingReady = false;
    p.laserReady = false;
    p.mineReady = false;
    p.invisibleRemaining = 0;
    p.ammo = AMMO_MAX;
    p.ammoReloadAcc = 0;
    p.ammoPickupGain = 0;
    p.spawnProtectRemaining = SPAWN_PROTECT_TIME;
    p.spawnAnimRemaining = SPAWN_MATERIALIZE_TIME;
    p.respawnRemaining = 0;
  }

  // 统一的命中结算：子弹和激光共用。
  // 返回 true 表示真正扣了血；出生保护/护盾挡下时返回 false。
  // 调用方自己决定命中后弹体是否继续：子弹会消失，激光会穿透继续结算后面的敌人。
  applyHit(target, ownerId, ownerTeam, hitX, hitY, damage, damageHits, spawnBlocks) {
    if (target.spawnProtectRemaining > 0) {
      // 出生保护：这一下被吸收，不掉血、不消耗道具护盾；
      // 记下命中位置，稍后广播给客户端播放格挡火花。
      spawnBlocks.push({ x: hitX, y: hitY, ownerId: target.id });
      return false;
    }
    if (target.shield) {
      // 护盾挡下这一下：伤害被免疫，护盾消耗掉，坦克本身不掉血。
      target.shield = false;
      return false;
    }

    // 固定 1 点伤害：血量归零才真正阵亡，否则继续以残血留在场上。
    // 命中信息记下来，稍后广播，客户端据此播放受击火花、掉血数字和车身闪白。
    const amount = damage == null ? BULLET_DAMAGE : damage;
    target.hp = Math.max(0, target.hp - amount);
    if (target.hp <= 0) {
      target.alive = false;
      target.lastHitBy = ownerId;
      // 收集模式：阵亡掉落已收集钻石的一半。先扣分、再进入复活倒计时，
      // 这样死亡瞬间的 state / diamond_drop 里看到的就是扣完后的分数。
      if (this.mode === 'collect') this.dropDiamonds(target);
      if (hasRespawn(this.mode)) {
        // 大乱斗 / 占点 / 收集里阵亡不是退场：开始 10 秒复活倒计时，
        // 由 updateRespawns 放回场上。
        target.respawnRemaining = BRAWL_RESPAWN_DELAY;
        // 死亡瞬间清空输入，避免复活时还带着死前按住的方向/开火。
        target.input = { forward: false, backward: false, left: false, right: false, shoot: false };
        // 击杀统计：自己打自己（跳弹命中自己）不计分；
        // 已经阵亡的击杀者生前打出的子弹仍然算他的击杀。
        // 占点模式的 score 是"占领次数"、收集是"个人钻石"，击杀不直接得分，
        // 所以这里只给大乱斗累计击杀分。团队对抗下再额外累计队伍总击杀。
        if (this.mode === 'brawl') {
          const killer = this.players.get(ownerId);
          if (killer && killer.id !== target.id) killer.score += 1;
          // 团队总分独立累计：只统计跨队击杀，自杀不计。
          // 击杀者中途离场时用弹体上记录的 team，保证这一分仍归原队伍。
          if (this.teamMode) {
            const killerTeam = (killer && killer.team) || ownerTeam || null;
            if (killerTeam && target.team && killerTeam !== target.team) {
              this.teamKills[killerTeam] += 1;
            }
          }
        }
      }
    }
    damageHits.push({
      playerId: target.id,
      by: ownerId,
      x: hitX,
      y: hitY,
      hp: target.hp,
      dead: !target.alive,
    });
    return true;
  }

  // 玩家操控的坦克移动：沿期望方向走，碰到任意角度的墙时贴着墙滑，而不是整轴取消。
  //
  // 旧实现是"先走 x、再走 y，任一轴重叠就放弃这一轴"，对横平竖直的墙没问题，
  // 但斜墙会把位移切成"走 x / 走 y"的台阶，看起来一顿一顿的。
  // 这里按 2px 子步推进；子步内用圆-旋转矩形穿透检测把坦克推回墙面，
  // 再把剩余速度投影到墙面切线（v' = v - (v·n)n），下一子步沿墙继续滑。
  moveTank(p, dx, dy) {
    const skin = 0.01;
    const distance = Math.hypot(dx, dy);
    if (!(distance > 1e-9)) return;

    // 30Hz 下速度 100px/s 每帧约 3.3px，加速状态约 5px；2px 子步足够细，
    // 又能把"斜墙滑动"的折线误差控制到肉眼不可见。
    const steps = Math.max(1, Math.ceil(distance / 2));
    let vx = dx / steps;
    let vy = dy / steps;

    for (let s = 0; s < steps; s++) {
      if (Math.abs(vx) < 1e-9 && Math.abs(vy) < 1e-9) break;
      let nx = p.x + vx;
      let ny = p.y + vy;

      // 一帧可能同时压到多面墙（墙角/两面斜墙），迭代几次把重叠推干净。
      for (let iter = 0; iter < 4; iter++) {
        let worst = null;
        for (let i = 0; i < this.maze.rects.length; i++) {
          const rect = this.maze.rects[i];
          const overlap = physics.circleRectOverlap(nx, ny, TANK_RADIUS, rect);
          if (!overlap) continue;
          // 关键：用"最近点 → 圆心"的径向法线，而不是 `circleRectPenetration`
          // 在角点处按较大分离轴挑一个面法线。面法线经过矩形顶点时会突然换向，
          // 贴着墙滑到端点时会表现为抖两下；径向法线在圆角上是连续变化的。
          let nxr;
          let nyr;
          let depth;
          if (overlap.dist > 1e-9) {
            nxr = overlap.dx / overlap.dist;
            nyr = overlap.dy / overlap.dist;
            depth = TANK_RADIUS - overlap.dist;
          } else {
            // 圆心已经在矩形内部（正常游戏里只有极端推挤才会发生）：
            // 没有径向方向可用，退回按速度反方向挑一个面。
            const hit = physics.circleRectPenetration(nx, ny, TANK_RADIUS, rect, vx, vy);
            if (!hit) continue;
            nxr = hit.nx;
            nyr = hit.ny;
            depth = hit.depth;
          }
          if (depth > 0 && (!worst || depth > worst.depth)) {
            worst = { nx: nxr, ny: nyr, depth };
          }
        }
        if (!worst) break;
        // 沿法线推出，留一点点 skin，避免下一子步又判定为重叠。
        nx += worst.nx * (worst.depth + skin);
        ny += worst.ny * (worst.depth + skin);
        // 只保留沿墙切线方向的速度分量；迎面分量被墙吃掉，坦克就自然滑行。
        const dot = vx * worst.nx + vy * worst.ny;
        if (dot < 0) {
          vx -= dot * worst.nx;
          vy -= dot * worst.ny;
        }
      }

      p.x = clamp(nx, TANK_RADIUS, this.worldW - TANK_RADIUS);
      p.y = clamp(ny, TANK_RADIUS, this.worldH - TANK_RADIUS);
    }
  }

  // 坦克间的推挤碰撞：两两检测圆形重叠，重叠时沿两车圆心连线方向各退半步。
  // 复用 moveTank，推挤时也会贴着墙滑，不会把对方顶进墙里或卡在斜墙上；
  // 多组坦克同时挤在一起时单次求解不够，所以跑几轮迭代让重叠量收敛得更干净。
  resolveTankCollisions(alivePlayers) {
    const minDist = TANK_RADIUS * 2;
    const iterations = 3;
    for (let iter = 0; iter < iterations; iter++) {
      for (let i = 0; i < alivePlayers.length; i++) {
        for (let j = i + 1; j < alivePlayers.length; j++) {
          const a = alivePlayers[i];
          const b = alivePlayers[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let dist = Math.hypot(dx, dy);
          if (dist >= minDist) continue;
          if (dist < 0.0001) {
            // 极端情况下两车中心完全重合，随便指定一个方向把它们分开，避免除以 0
            dx = 1;
            dy = 0;
            dist = 1;
          }
          const overlap = minDist - dist;
          const nx = dx / dist;
          const ny = dy / dist;
          const pushX = (nx * overlap) / 2;
          const pushY = (ny * overlap) / 2;
          this.moveTank(a, -pushX, -pushY);
          this.moveTank(b, pushX, pushY);
        }
      }
    }
  }

  endRound(winner) {
    this.state = 'round_over';
    if (winner) winner.score += 1;

    const scores = this.playerList();
    const champion = scores.find((s) => s.score >= this.winScore);
    // final 表示这局结束后整场比赛就结束了：冠军已产生，或人数已经不够再开一局。
    // 客户端拿它区分结算文案，避免决胜回合先显示"下一回合即将开始"、3 秒后又跳成"即将返回房间"。
    this.broadcast({
      type: 'round_end',
      winnerId: winner ? winner.id : null,
      winnerTeam: null,
      scores,
      spectators: this.spectatorList(),
      final: Boolean(champion) || this.players.size < 2,
      mode: this.mode,
      teamMode: this.teamMode,
      darkMode: this.darkMode,
      teamWins: { ...this.teamWins },
      winScore: this.winScore,
    });
    broadcastRoomList(); // 回合结算期间不算"等待中"，列表状态同步更新

    this.roundEndTimeout = setTimeout(() => {
      this.roundEndTimeout = null;
      if (!rooms.has(this.code)) return; // 房间已销毁
      this.advanceAfterRound(champion);
    }, ROUND_RESTART_DELAY);
  }

  // 经典团队对抗的一回合结算：淘汰对方全队才算赢。队伍胜场先到 winScore 结束整场；
  // 双方同时全灭时 winnerTeam=null，判平局，两队都不加分。
  endTeamRound(winnerTeam) {
    const team = Object.prototype.hasOwnProperty.call(TEAMS, winnerTeam || '') ? winnerTeam : null;
    this.state = 'round_over';
    if (team) {
      this.teamWins[team] += 1;
      // 个人分和队伍胜场保持一致，只用于 HUD 展示；胜负只看 teamWins。
      for (const p of this.players.values()) {
        if (p.team === team) p.score += 1;
      }
    }

    const scores = this.playerList();
    const champion = Boolean(team) && this.teamWins[team] >= this.winScore;
    this.broadcast({
      type: 'round_end',
      winnerId: null,
      winnerTeam: team,
      scores,
      spectators: this.spectatorList(),
      final: champion || this.players.size < 2,
      mode: this.mode,
      teamMode: true,
      darkMode: this.darkMode,
      teamWins: { ...this.teamWins },
      winScore: this.winScore,
    });
    broadcastRoomList();

    this.roundEndTimeout = setTimeout(() => {
      this.roundEndTimeout = null;
      if (!rooms.has(this.code)) return; // 房间已销毁
      this.advanceAfterRound(null, { winnerTeam: team, matchOver: champion });
    }, ROUND_RESTART_DELAY);
  }

  // 整场比赛结束：清掉定时器、回到大厅，并把等待中的观战者转正。
  promoteSpectators() {
    if (this.spectators.size === 0) return;
    for (const s of this.spectators.values()) {
      const p = makePlayer(s.id, s.name, s.ws, this);
      this.players.set(p.id, p);
      // 团队对抗下转正的人也要立刻分到人少的一队，大厅才能直接显示队伍。
      if (this.teamMode) this.assignTeam(p);
    }
    this.spectators.clear();
    if (!this.hostId || !this.players.has(this.hostId)) {
      this.hostId = [...this.players.keys()][0] || null;
    }
  }

  // 统一的整场结束流程：个人冠军（winnerId）、团队胜者（winnerTeam）或人数不足（reason）三者取其一。
  // 所有模式都走这里，保证 match_end 的字段集合一致。
  endMatch({ winnerId = null, winnerTeam = null, reason = null } = {}) {
    this.stopTicking();
    this.state = 'lobby';
    this.pendingWinnerId = null;
    this.pendingWinnerTeam = null;
    this.promoteSpectators();
    this.broadcast({
      type: 'match_end',
      winnerId,
      winnerTeam,
      teamKills: { ...this.teamKills },
      teamCaptures: { ...this.teamCaptures },
      teamDiamonds: { ...this.teamDiamonds },
      teamWins: { ...this.teamWins },
      scores: this.playerList(),
      hostId: this.hostId,
      spectators: [],
      reason,
      mode: this.mode,
      teamMode: this.teamMode,
      darkMode: this.darkMode,
      killTarget: this.killTarget,
      captureTarget: this.captureTarget,
      collectTarget: this.collectTarget,
      winScore: this.winScore,
    });
    this.broadcastRoom();
    broadcastRoomList();
  }

  // 人数不足、最后一名正式玩家离开等情况下提前结束整场比赛。
  finishMatch(reason) {
    this.endMatch({ reason });
  }

  // 结算展示结束后的去向：产生冠军/队伍胜者、或人数不足都回大厅，否则开下一局。
  // 个人经典模式用 champion；团队经典模式用 opts.winnerTeam + opts.matchOver。
  advanceAfterRound(champion, { winnerTeam = null, matchOver = Boolean(champion) } = {}) {
    if (matchOver) {
      this.endMatch({ winnerId: champion ? champion.id : null, winnerTeam });
    } else if (this.players.size >= 2) {
      this.state = 'playing';
      this.startRound();
    } else {
      // 有人在结算展示期间退出、人数不够开下一局：也必须广播 match_end，
      // 否则剩下的玩家会一直停在"下一回合即将开始…"的遮罩上，等不到任何后续消息。
      this.finishMatch('not_enough_players');
    }
    // 回到大厅或开下一局都会影响房间列表里的状态与人数，统一在分支结束后同步一次。
    broadcastRoomList();
  }

  stopTicking() {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
    if (this.pendingTimeout) {
      clearTimeout(this.pendingTimeout);
      this.pendingTimeout = null;
    }
    if (this.roundEndTimeout) {
      clearTimeout(this.roundEndTimeout);
      this.roundEndTimeout = null;
    }
  }
}

// ---------- HTTP 静态文件服务 ----------
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const server = http.createServer((req, res) => {
  let reqPath = decodeURIComponent(req.url.split('?')[0]);
  if (reqPath === '/') reqPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, reqPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    // 页面/脚本/样式都是每次请求现读磁盘，开发期改动频繁；禁止浏览器缓存，
    // 避免玩家刷新后仍在跑旧版 client.js / style.css（血量颜色等修复不生效）。
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  });
});

const wss = new WebSocket.Server({ server });

// ---------- 房间列表 ----------
// 房间列表只暴露"选房间"需要的信息；等待中的房间不暴露地图档位、初始血量等内部设置。
// 开局后地图已经确定，才把本局地图标签需要的信息一并下发。
function roomSummary(room) {
  const host = room.hostId ? room.players.get(room.hostId) : null;
  return {
    code: room.code,
    name: room.name,
    // 列表里的"人数"包含正式玩家和观战者，与 10 人上限保持一致。
    playerCount: room.memberCount(),
    maxPlayers: MAX_PLAYERS,
    state: room.state,
    hostName: host ? host.name : '',
    // 模式是选房时会关心的公开信息（列表卡片上显示徽章），团队对抗/暗黑模式开关同理。
    mode: room.mode,
    teamMode: room.teamMode,
    darkMode: room.darkMode,
    // 本局地图标签：只有开局后才有意义，等待中的房间保持旧列表字段不变。
    ...(room.state !== 'lobby' ? {
      mapSource: room.mapSource,
      mapType: room.mapType,
      mapSize: room.mapSize,
      customMap: room.mapSource === 'custom' ? getCustomMapSummary(room.customMapKey) : null,
    } : {}),
  };
}

function roomListPayload() {
  return [...rooms.values()]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(roomSummary);
}

function sendRoomList(ws) {
  if (ws.readyState !== WebSocket.OPEN) return;
  ws.send(JSON.stringify({ type: 'room_list', rooms: roomListPayload() }));
}

// 只推给"当前不在任何房间里"的连接；进入房间后 _roomCode 有值，就不再收列表广播。
function broadcastRoomList() {
  const data = JSON.stringify({ type: 'room_list', rooms: roomListPayload() });
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN && !ws._roomCode) ws.send(data);
  }
}

wss.on('connection', (ws) => {
  let currentRoom = null;
  let playerId = null;

  ws._roomCode = null;
  // 连上就推一份，客户端点"开始游戏"后不用等自己的 list_rooms 请求往返。
  sendRoomList(ws);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }

    if (msg.type === 'list_rooms') {
      sendRoomList(ws);
      return;
    }

    if (msg.type === 'create_room') {
      if (currentRoom) {
        ws.send(JSON.stringify({ type: 'error', message: '你已经在房间里了，请先离开当前房间' }));
        return;
      }
      const roomName = sanitizeRoomName(msg.roomName);
      if (!roomName) {
        ws.send(JSON.stringify({ type: 'error', message: '请先填写房间名' }));
        return;
      }
      const code = makeRoomCode();
      const room = new Room(code, roomName);
      rooms.set(code, room);
      room.joinCounter += 1;
      const name = sanitizeName(msg.name, room.joinCounter);
      playerId = makeId();
      const player = makePlayer(playerId, name, ws, room);
      room.players.set(playerId, player);
      room.hostId = playerId;
      currentRoom = room;
      ws._roomCode = code;
      ws.send(JSON.stringify({
        type: 'joined', code, roomName: room.name, playerId, hostId: room.hostId,
        spectating: false, players: room.playerList(), spectators: [],
        mapType: room.mapType, mapSize: room.mapSize, mapSource: room.mapSource, maxHp: room.maxHp,
        mode: room.mode, teamMode: room.teamMode, darkMode: room.darkMode,
        fixedTeamSpawns: room.fixedTeamSpawns,
        killTarget: room.killTarget, captureTarget: room.captureTarget,
        collectTarget: room.collectTarget, winScore: room.winScore, captureTime: CAPTURE_TIME,
        respawnDelay: BRAWL_RESPAWN_DELAY,
        customMap: room.mapSource === 'custom' ? getCustomMapSummary(room.customMapKey) : null,
        customMaps: getCustomMapList(),
      }));
      broadcastRoomList();
      return;
    }

    if (msg.type === 'join_room') {
      if (currentRoom) {
        ws.send(JSON.stringify({ type: 'error', message: '你已经在房间里了，请先离开当前房间' }));
        return;
      }
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) {
        ws.send(JSON.stringify({ type: 'error', message: '房间不存在，请检查房间码' }));
        return;
      }
      if (room.memberCount() >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ type: 'error', message: `房间已满（最多${MAX_PLAYERS}人）` }));
        return;
      }

      room.joinCounter += 1;
      const name = sanitizeName(msg.name, room.joinCounter);

      // 游戏中加入：先进入观战席，不占出生点、不计分；整场比赛结束后统一转正。
      if (room.state !== 'lobby') {
        playerId = makeId();
        room.spectators.set(playerId, { id: playerId, name, ws });
        currentRoom = room;
        ws._roomCode = code;
        ws.send(JSON.stringify({
          type: 'joined', code, roomName: room.name, playerId, hostId: room.hostId,
          spectating: true, players: room.playerList(), spectators: room.spectatorList(),
          mapType: room.mapType, mapSize: room.mapSize, mapSource: room.mapSource, maxHp: room.maxHp,
          mode: room.mode, teamMode: room.teamMode, darkMode: room.darkMode,
          fixedTeamSpawns: room.fixedTeamSpawns,
          killTarget: room.killTarget, captureTarget: room.captureTarget,
          collectTarget: room.collectTarget, winScore: room.winScore, captureTime: CAPTURE_TIME,
          respawnDelay: BRAWL_RESPAWN_DELAY,
          customMap: room.mapSource === 'custom' ? getCustomMapSummary(room.customMapKey) : null,
          customMaps: getCustomMapList(),
        }));
        // 补发当前迷宫和状态，观战者不用等下一帧也能立即看到完整对局。
        ws.send(JSON.stringify(room.gameStartMessage({ spectating: true })));
        ws.send(JSON.stringify(room.stateMessage()));
        room.broadcastRoom();
        broadcastRoomList();
        return;
      }

      playerId = makeId();
      const player = makePlayer(playerId, name, ws, room);
      room.players.set(playerId, player);
      // 开启团队对抗的大厅里，新玩家直接补到人少的一队；关闭时保持 team=null。
      if (room.teamMode) room.assignTeam(player);
      currentRoom = room;
      ws._roomCode = code;
      ws.send(JSON.stringify({
        type: 'joined', code, roomName: room.name, playerId, hostId: room.hostId,
        spectating: false, players: room.playerList(), spectators: room.spectatorList(),
        mapType: room.mapType, mapSize: room.mapSize, mapSource: room.mapSource, maxHp: room.maxHp,
        mode: room.mode, teamMode: room.teamMode, darkMode: room.darkMode,
        fixedTeamSpawns: room.fixedTeamSpawns,
        killTarget: room.killTarget, captureTarget: room.captureTarget,
        collectTarget: room.collectTarget, winScore: room.winScore, captureTime: CAPTURE_TIME,
        respawnDelay: BRAWL_RESPAWN_DELAY,
        customMap: room.mapSource === 'custom' ? getCustomMapSummary(room.customMapKey) : null,
        customMaps: getCustomMapList(),
      }));
      room.broadcastRoom();
      broadcastRoomList();
      return;
    }

    if (!currentRoom || !playerId) return;

    if (msg.type === 'set_map_size') {
      // 地图大小是房主专属设置，且只在大厅（尚未开局）时可改：
      // 对局中改尺寸会让已经按旧尺寸生成的迷宫/出生点/子弹坐标对不上，必须拒绝。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改地图大小' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改地图大小' }));
        return;
      }
      const size = String(msg.size || '');
      // 用 hasOwnProperty 而不是直接取值，避免 'constructor' 之类的原型链 key 被当成合法档位
      if (!Object.prototype.hasOwnProperty.call(MAP_PRESETS, size)) {
        ws.send(JSON.stringify({ type: 'error', message: '无效的地图大小' }));
        return;
      }
      if (currentRoom.mapSize !== size) {
        currentRoom.mapSize = size;
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_map_source') {
      // 地图来源（自动生成 / 自定义地图）是房主专属、且只在大厅可改：
      // 开局后切换会让已经生成的墙体与房间设置对不上。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改地图选择' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改地图选择' }));
        return;
      }
      const source = String(msg.source || '');
      if (source !== 'generated' && source !== 'custom') {
        ws.send(JSON.stringify({ type: 'error', message: '无效的地图选择' }));
        return;
      }
      let changed = false;
      if (currentRoom.mapSource !== source) {
        currentRoom.mapSource = source;
        changed = true;
      }
      // 第一次切到自定义来源时自动选中列表里的第一张；没有任何自定义地图时
      // 保持 customMapKey 为空，由大厅显示空列表提示，startMatch 会拒绝开局。
      if (source === 'custom' && !getCustomMap(currentRoom.customMapKey)) {
        const first = getCustomMapList()[0];
        const nextKey = first ? first.key : null;
        if (currentRoom.customMapKey !== nextKey) {
          currentRoom.customMapKey = nextKey;
          changed = true;
        }
      }
      if (changed) currentRoom.broadcastRoom();
      return;
    }

    if (msg.type === 'set_map_type') {
      // 地图类型和地图大小一样是房主专属、且只在大厅可改：
      // 对局中换布局会让已经生成的墙体/出生点/子弹坐标对不上。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改地图类型' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改地图类型' }));
        return;
      }
      const mapType = String(msg.mapType || '');
      // 同样用 hasOwnProperty 防止 'constructor' 之类的原型链 key 混进来。
      if (!Object.prototype.hasOwnProperty.call(MAP_TYPES, mapType)) {
        ws.send(JSON.stringify({ type: 'error', message: '无效的地图类型' }));
        return;
      }
      if (currentRoom.mapType !== mapType) {
        currentRoom.mapType = mapType;
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_custom_map') {
      // 自定义地图是独立于地图类型/大小的房主设置，且只在大厅可改。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改自定义地图' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改自定义地图' }));
        return;
      }
      const key = String(msg.customMap || '');
      if (key && !getCustomMap(key)) {
        ws.send(JSON.stringify({ type: 'error', message: '无效的自定义地图' }));
        return;
      }
      const next = key || null;
      let changed = false;
      if (currentRoom.customMapKey !== next) {
        currentRoom.customMapKey = next;
        changed = true;
      }
      // 选具体地图时自动切到自定义来源；传空值保持旧客户端「不使用」的语义，
      // 回到按地图类型/大小生成。
      const nextSource = next ? 'custom' : 'generated';
      if (currentRoom.mapSource !== nextSource) {
        currentRoom.mapSource = nextSource;
        changed = true;
      }
      if (changed) currentRoom.broadcastRoom();
      return;
    }

    if (msg.type === 'set_hp') {
      // 初始血量同样是房主专属、且只在大厅可改：对局中改会让已经打掉的血量和上限对不上。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改初始血量' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改初始血量' }));
        return;
      }
      const raw = msg.hp;
      // 只接受数字或字符串：null/true/false 等如果直接走 Number() 会被悄悄转成 0/1，
      // 必须在类型这一层就拒绝，后面的整数区间校验才有意义。
      const validType = typeof raw === 'number' || typeof raw === 'string';
      const hp = validType && String(raw).trim() !== '' ? Number(raw) : NaN;
      if (!Number.isInteger(hp) || hp < MIN_MAX_HP || hp > MAX_MAX_HP) {
        ws.send(JSON.stringify({ type: 'error', message: `初始血量必须是 ${MIN_MAX_HP}–${MAX_MAX_HP} 之间的整数` }));
        return;
      }
      if (currentRoom.maxHp !== hp) {
        currentRoom.maxHp = hp;
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_mode') {
      // 模式和地图/血量一样是房主专属、只在大厅可改：开局后再换模式会让进行中的对局语义混乱。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改游戏模式' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改游戏模式' }));
        return;
      }
      const mode = String(msg.mode || '');
      if (!Object.prototype.hasOwnProperty.call(MODES, mode)) {
        ws.send(JSON.stringify({ type: 'error', message: '无效的游戏模式' }));
        return;
      }
      if (currentRoom.mode !== mode) {
        currentRoom.mode = mode;
        // 团队对抗是独立开关，换模式不会清掉队伍；这里只需同步新模式的胜负目标。
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_team_mode') {
      // 团队对抗开关和模式一样是房主专属、只在大厅可改。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改团队对抗开关' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改团队对抗开关' }));
        return;
      }
      if (currentRoom.setTeamMode(msg.enabled === true)) currentRoom.broadcastRoom();
      return;
    }

    if (msg.type === 'set_fixed_team_spawns') {
      // 固定团队出生区是团队模式的子开关，同样只有房主、只有大厅可改；
      // 团队模式没开时不允许修改。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改固定团队出生区' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改固定团队出生区' }));
        return;
      }
      if (!currentRoom.teamMode) {
        ws.send(JSON.stringify({ type: 'error', message: '请先开启团队模式' }));
        return;
      }
      if (currentRoom.setFixedTeamSpawns(msg.enabled === true)) currentRoom.broadcastRoom();
      return;
    }

    if (msg.type === 'set_dark_mode') {
      // 暗黑模式和团队对抗一样是房主专属、只在大厅可改；两者互不影响。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改暗黑模式' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改暗黑模式' }));
        return;
      }
      if (currentRoom.setDarkMode(msg.enabled === true)) currentRoom.broadcastRoom();
      return;
    }

    if (msg.type === 'set_kill_target') {
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改击杀目标' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改击杀目标' }));
        return;
      }
      if (currentRoom.mode !== 'brawl') {
        ws.send(JSON.stringify({ type: 'error', message: '只有大乱斗模式可以设置击杀目标' }));
        return;
      }
      const kills = parseInteger(msg.kills);
      if (!Number.isInteger(kills) || kills < MIN_KILL_TARGET || kills > MAX_KILL_TARGET) {
        ws.send(JSON.stringify({ type: 'error', message: `击杀目标必须是 ${MIN_KILL_TARGET}–${MAX_KILL_TARGET} 之间的整数` }));
        return;
      }
      if (currentRoom.killTarget !== kills) {
        currentRoom.killTarget = kills;
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_capture_target') {
      // 占领目标与击杀目标一样是房主专属、只在大厅可改。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改占领目标' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改占领目标' }));
        return;
      }
      if (currentRoom.mode !== 'capture') {
        ws.send(JSON.stringify({ type: 'error', message: '只有占点模式可以设置占领目标' }));
        return;
      }
      const target = parseInteger(msg.target);
      if (!Number.isInteger(target) || target < MIN_CAPTURE_TARGET || target > MAX_CAPTURE_TARGET) {
        ws.send(JSON.stringify({ type: 'error', message: `占领目标必须是 ${MIN_CAPTURE_TARGET}–${MAX_CAPTURE_TARGET} 之间的整数` }));
        return;
      }
      if (currentRoom.captureTarget !== target) {
        currentRoom.captureTarget = target;
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_collect_target') {
      // 收集目标与占领目标一样是房主专属、只在大厅可改。
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改收集目标' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改收集目标' }));
        return;
      }
      if (currentRoom.mode !== 'collect') {
        ws.send(JSON.stringify({ type: 'error', message: '只有收集模式可以设置收集目标' }));
        return;
      }
      const target = parseInteger(msg.target);
      if (!Number.isInteger(target) || target < MIN_COLLECT_TARGET || target > MAX_COLLECT_TARGET) {
        ws.send(JSON.stringify({ type: 'error', message: `收集目标必须是 ${MIN_COLLECT_TARGET}–${MAX_COLLECT_TARGET} 之间的整数` }));
        return;
      }
      if (currentRoom.collectTarget !== target) {
        currentRoom.collectTarget = target;
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'set_win_score') {
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以修改胜利分数' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能修改胜利分数' }));
        return;
      }
      if (currentRoom.mode !== 'classic') {
        ws.send(JSON.stringify({ type: 'error', message: '只有经典模式可以设置胜利分数' }));
        return;
      }
      const score = parseInteger(msg.score);
      if (!Number.isInteger(score) || score < MIN_WIN_SCORE || score > MAX_WIN_SCORE) {
        ws.send(JSON.stringify({ type: 'error', message: `胜利分数必须是 ${MIN_WIN_SCORE}–${MAX_WIN_SCORE} 之间的整数` }));
        return;
      }
      if (currentRoom.winScore !== score) {
        currentRoom.winScore = score;
        currentRoom.broadcastRoom();
      }
      return;
    }

    // 团队对抗：房主在大厅手动换队。只在开关开启时可用，避免普通模式出现无意义的队伍字段。
    if (msg.type === 'set_player_team') {
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以调整队伍' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能调整队伍' }));
        return;
      }
      if (!currentRoom.teamMode) {
        ws.send(JSON.stringify({ type: 'error', message: '请先开启团队对抗' }));
        return;
      }
      const target = currentRoom.players.get(String(msg.targetId || ''));
      if (!target) {
        ws.send(JSON.stringify({ type: 'error', message: '玩家不存在或已离开房间' }));
        return;
      }
      const team = String(msg.team || '');
      if (!Object.prototype.hasOwnProperty.call(TEAMS, team)) {
        ws.send(JSON.stringify({ type: 'error', message: '无效的队伍' }));
        return;
      }
      if (target.team !== team) {
        currentRoom.setPlayerTeam(target, team);
        currentRoom.broadcastRoom();
      }
      return;
    }

    if (msg.type === 'shuffle_teams') {
      if (currentRoom.hostId !== playerId) {
        ws.send(JSON.stringify({ type: 'error', message: '只有房主可以重新分队' }));
        return;
      }
      if (currentRoom.state !== 'lobby') {
        ws.send(JSON.stringify({ type: 'error', message: '游戏进行中不能重新分队' }));
        return;
      }
      if (!currentRoom.teamMode) {
        ws.send(JSON.stringify({ type: 'error', message: '请先开启团队对抗' }));
        return;
      }
      currentRoom.shuffleTeams();
      currentRoom.broadcastRoom();
      return;
    }

    if (msg.type === 'start_game') {
      if (currentRoom.hostId !== playerId) return;
      if (currentRoom.players.size < 2) {
        ws.send(JSON.stringify({ type: 'error', message: '至少需要2名玩家才能开始' }));
        return;
      }
      // startMatch 内部会再兜底分队；返回 false 表示两队没有都分到人，
      // 或自定义地图的可用出生点不够。具体原因放在 startError 里。
      if (!currentRoom.startMatch()) {
        ws.send(JSON.stringify({
          type: 'error',
          message: currentRoom.startError || '团队对抗需要红蓝两队都至少有一名玩家',
        }));
        return;
      }
      return;
    }

    if (msg.type === 'input') {
      const p = currentRoom.players.get(playerId);
      if (!p || !msg.keys) return;
      p.input = {
        forward: !!msg.keys.forward,
        backward: !!msg.keys.backward,
        left: !!msg.keys.left,
        right: !!msg.keys.right,
        shoot: !!msg.keys.shoot,
      };
      return;
    }

    if (msg.type === 'leave_room') {
      handleLeave();
      return;
    }
  });

  ws.on('close', handleLeave);

  function handleLeave() {
    if (!currentRoom || !playerId) return;
    const room = currentRoom;
    ws._roomCode = null;
    const wasPlayer = room.players.delete(playerId);
    const wasSpectator = room.spectators.delete(playerId);
    if (!wasPlayer && !wasSpectator) {
      currentRoom = null;
      playerId = null;
      return;
    }

    if (wasPlayer) {
      if (room.hostId === playerId && room.players.size > 0) {
        room.hostId = [...room.players.keys()][0];
      }
      if (room.players.size === 0) {
        // 最后一名正式玩家离开：如果还有观战者，房间保留并让他们转正；否则销毁房间。
        if (room.spectators.size > 0) {
          room.finishMatch('not_enough_players');
        } else {
          room.stopTicking();
          rooms.delete(room.code);
        }
      } else if (room.state !== 'lobby' && room.players.size < 2) {
        // 人数不够继续比赛：提前结束整场，观战者一并转正回大厅。
        room.finishMatch('not_enough_players');
      } else if (room.teamDepleted()) {
        // 团队对抗下总人数还够，但某一队已经没人了，无法继续对抗。
        room.finishMatch('not_enough_players');
      } else {
        room.broadcastRoom();
      }
    } else {
      // 观战者离开只影响名单，不影响对局。
      if (room.players.size === 0) {
        if (room.spectators.size === 0) {
          room.stopTicking();
          rooms.delete(room.code);
        } else {
          room.finishMatch('not_enough_players');
        }
      } else {
        room.broadcastRoom();
      }
    }

    broadcastRoomList();
    currentRoom = null;
    playerId = null;
  }
});

// 解析房间设置里的整数：只接受 number / 非空数字字符串。
// null/true/false 等如果直接走 Number() 会被悄悄转成 0/1，必须在类型层就拒绝。
function parseInteger(raw) {
  const validType = typeof raw === 'number' || typeof raw === 'string';
  return validType && String(raw).trim() !== '' ? Number(raw) : NaN;
}

function sanitizeName(name, fallbackNumber) {
  const n = String(name || '').trim().slice(0, 12);
  return n.length ? n : `玩家 ${fallbackNumber}`;
}

function sanitizeRoomName(name) {
  return String(name || '')
    .replace(/[\u0000-\u001F\u007F]/g, '') // 去掉换行等控制字符，防止列表排版被破坏
    .trim()
    .slice(0, MAX_ROOM_NAME);
}

// 直接 `node server.js` 时才真正监听端口；被测试 require 时只导出 Room 等符号，
// 这样 tests/room.test.js 可以不起网络、直接驱动房间逻辑做确定性测试。
if (require.main === module) {
  // 启动时自动加载 data/maps/ 下的全部自定义地图，作为大厅「地图选择 → 自定义地图」里的选项。
  // 单个文件坏了只告警并跳过，不影响服务器启动。
  const loadedMaps = loadCustomMapsFromDir();
  if (loadedMaps.length === 0) {
    console.log(`未发现自定义地图（${CUSTOM_MAP_DIR}）`);
  }
  for (const map of loadedMaps) {
    console.log(
      `已加载自定义地图：${map.name}`
      + `（${map.cols}×${map.rows}，${map.rects.length - 4} 面墙，`
      + `可用站立点 ${map.freeSpace.spots.length} 个）`
    );
    for (const warning of map.warnings) console.warn(`地图警告（${map.name}）：${warning}`);
  }
  server.listen(PORT, HOST, () => {
    console.log(`坦克大战服务器已启动: http://localhost:${PORT}`);
    console.log('局域网内其他人可通过 http://<你的局域网IP>:' + PORT + ' 访问加入');
  });
}

module.exports = {
  Room,
  MAX_PLAYERS,
  MAX_ROOM_NAME,
  PLAYER_COLORS,
  SPAWN_PROTECT_TIME,
  SPAWN_MATERIALIZE_TIME,
  MAP_PRESETS,
  MAP_TYPES,
  DEFAULT_MAP_TYPE,
  MODES,
  DEFAULT_MODE,
  TEAMS,
  TEAM_KEYS,
  CUSTOM_MAP_DIR,
  buildCustomMap,
  registerCustomMap,
  clearCustomMaps,
  getCustomMap,
  getCustomMapList,
  getCustomMapSummary,
  loadCustomMapsFromDir,
  BRAWL_RESPAWN_DELAY,
  DEFAULT_KILL_TARGET,
  MIN_KILL_TARGET,
  MAX_KILL_TARGET,
  DEFAULT_CAPTURE_TARGET,
  MIN_CAPTURE_TARGET,
  MAX_CAPTURE_TARGET,
  DEFAULT_COLLECT_TARGET,
  MIN_COLLECT_TARGET,
  MAX_COLLECT_TARGET,
  COLLECT_INITIAL_DIAMONDS,
  COLLECT_DIAMONDS_ON_FIELD,
  COLLECT_DIAMOND_INTERVAL,
  DIAMOND_RADIUS,
  CAPTURE_RADIUS,
  CAPTURE_TIME,
  DECAY_EMPTY_TIME,
  DECAY_NEUTRALIZE_TIME,
  DEFAULT_WIN_SCORE,
  MIN_WIN_SCORE,
  MAX_WIN_SCORE,
  CELL,
  TANK_RADIUS,
  BULLET_RADIUS,
  BULLET_SPEED,
  AMMO_MAX,
  AMMO_REGEN_INTERVAL,
  AMMO_REFILL,
  DEFAULT_MAX_HP,
  MIN_MAX_HP,
  MAX_MAX_HP,
  BULLET_DAMAGE,
  REPAIR_HEAL,
  ITEM_TYPES,
  ITEM_MAX_ON_FIELD,
  ITEM_RADIUS,
  MINE_RADIUS,
  MINE_THROW_DISTANCE,
  MINE_THROW_SPEED,
  MINE_ARM_TIME,
  MINE_TRIGGER_RADIUS,
  MINE_DAMAGE,
  LASER_LENGTH,
  LASER_MAX_BOUNCES,
  LASER_HALF_WIDTH,
  LASER_DAMAGE,
};
