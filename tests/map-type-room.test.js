'use strict';

// 地图类型设置的端到端测试（需要先启动服务端，默认连 ws://127.0.0.1:8080）：
//   1. 新房默认地图类型是 maze，新加入的玩家同样能看到
//   2. 非房主修改被拒绝，且不会产生 room_update 广播
//   3. 非法类型（包括 'constructor' 这种原型链 key）被拒绝
//   4. 房主修改后所有玩家同步；类型和大小互不影响
//   5. 开局广播的 mapType / 墙体数据与所选类型一致
//   6. 对局进行中不允许修改地图类型
//   7. 地图来源可在自动生成 / 自定义地图间切换，并恢复上次选择
const WebSocket = require('ws');

const URL = process.env.WS_URL || 'ws://127.0.0.1:8080';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  const ws = new WebSocket(URL);
  const messages = [];
  ws.on('message', (raw) => {
    try {
      messages.push(JSON.parse(raw));
    } catch (e) {
      // 忽略非 JSON 消息（不会出现，防御性处理）
    }
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return { ws, messages };
}

function send(client, obj) {
  client.ws.send(JSON.stringify(obj));
}

function waitForMsg(client, predicate, label, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const timer = setInterval(() => {
      const idx = client.messages.findIndex(predicate);
      if (idx !== -1) {
        clearInterval(timer);
        const [msg] = client.messages.splice(idx, 1);
        resolve(msg);
      } else if (Date.now() > deadline) {
        clearInterval(timer);
        reject(new Error(`等待 ${label} 超时`));
      }
    }, 15);
  });
}

const failures = [];
function check(ok, label) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) failures.push(label);
}

async function createRoom(name) {
  const client = await connect();
  send(client, { type: 'create_room', name, roomName: `${name}的房间` });
  const joined = await waitForMsg(client, (m) => m.type === 'joined', 'joined(房主)');
  return { client, joined };
}

async function joinRoom(name, code) {
  const client = await connect();
  send(client, { type: 'join_room', name, code });
  const joined = await waitForMsg(client, (m) => m.type === 'joined', `joined(${name})`);
  return { client, joined };
}

async function main() {
  // ---------- 场景一：默认值 + 权限 + 类型切换 + 与大小独立 ----------
  const host = await createRoom('房主');
  check(host.joined.mapType === 'maze', `新房默认地图类型是 maze（实际 ${host.joined.mapType}）`);

  const guest = await joinRoom('队员', host.joined.code);
  check(guest.joined.mapType === 'maze', '新加入的玩家收到当前地图类型');
  await waitForMsg(host.client, (m) => m.type === 'room_update' && m.players.length === 2, 'room_update(2人)');

  // 非房主修改
  send(guest.client, { type: 'set_map_type', mapType: 'open' });
  const denied = await waitForMsg(guest.client, (m) => m.type === 'error', 'error(非房主)');
  check(/房主/.test(denied.message), `非房主修改被拒绝：${denied.message}`);

  await sleep(300);
  const leakedUpdate = host.client.messages.find((m) => m.type === 'room_update' && m.mapType === 'open');
  check(!leakedUpdate, '非房主修改没有产生 room_update 广播');

  // 非法类型
  send(host.client, { type: 'set_map_type', mapType: 'huge' });
  const invalid = await waitForMsg(host.client, (m) => m.type === 'error', 'error(非法类型)');
  check(/无效/.test(invalid.message), `非法类型被拒绝：${invalid.message}`);

  // 已移除的 random 类型也必须被拒绝
  send(host.client, { type: 'set_map_type', mapType: 'random' });
  const randomGone = await waitForMsg(host.client, (m) => m.type === 'error', 'error(random 已移除)');
  check(/无效/.test(randomGone.message), `random 类型已被拒绝：${randomGone.message}`);

  // 原型链上的 key 也不能绕过类型校验
  send(host.client, { type: 'set_map_type', mapType: 'constructor' });
  const protoKey = await waitForMsg(host.client, (m) => m.type === 'error', 'error(原型链 key)');
  check(/无效/.test(protoKey.message), `原型链 key 被拒绝：${protoKey.message}`);

  // 房主改成 open，双方都要收到更新
  send(host.client, { type: 'set_map_type', mapType: 'open' });
  const updateHost = await waitForMsg(host.client, (m) => m.type === 'room_update' && m.mapType === 'open', 'room_update(open, 房主)');
  const updateGuest = await waitForMsg(guest.client, (m) => m.type === 'room_update' && m.mapType === 'open', 'room_update(open, 队员)');
  check(updateHost.mapType === 'open' && updateGuest.mapType === 'open', '房主切换类型后所有玩家同步');

  // 类型和大小互不影响：改成 large 后，类型仍然是 open
  send(host.client, { type: 'set_map_size', size: 'large' });
  const sizeUpdate = await waitForMsg(host.client, (m) => m.type === 'room_update' && m.mapSize === 'large', 'room_update(large)');
  check(sizeUpdate.mapType === 'open', `改地图大小不影响类型（实际 ${sizeUpdate.mapType}）`);

  // 开局：large + open
  send(host.client, { type: 'start_game' });
  const start = await waitForMsg(host.client, (m) => m.type === 'game_start', 'game_start(large/open)');
  check(start.mapType === 'open', `game_start 带地图类型 open（实际 ${start.mapType}）`);
  check(start.worldW === 1200 && start.worldH === 800, `large 世界尺寸 1200×800（实际 ${start.worldW}×${start.worldH}）`);
  const noVerticalWalls = start.maze.wallsV.every((row) => row.every((w) => w === false));
  const noHorizontalWalls = start.maze.wallsH.every((row) => row.every((w) => w === false));
  check(noVerticalWalls && noHorizontalWalls, '空旷图开局没有任何内墙');

  // 对局中不允许修改
  send(host.client, { type: 'set_map_type', mapType: 'scatter' });
  const midGame = await waitForMsg(host.client, (m) => m.type === 'error', 'error(游戏中)');
  check(/进行中/.test(midGame.message), `对局中修改被拒绝：${midGame.message}`);

  guest.client.ws.close();
  host.client.ws.close();
  await sleep(200);

  // ---------- 场景二：散块 ----------
  const host2 = await createRoom('房主2');
  const guest2 = await joinRoom('队员2', host2.joined.code);
  await waitForMsg(host2.client, (m) => m.type === 'room_update' && m.players.length === 2, 'room_update(2人, 场景二)');

  send(host2.client, { type: 'set_map_type', mapType: 'scatter' });
  await waitForMsg(host2.client, (m) => m.type === 'room_update' && m.mapType === 'scatter', 'room_update(scatter)');
  send(host2.client, { type: 'start_game' });
  const scatterStart = await waitForMsg(host2.client, (m) => m.type === 'game_start', 'game_start(scatter)');
  const scatterWalls = scatterStart.maze.wallsV.flat().filter(Boolean).length
    + scatterStart.maze.wallsH.flat().filter(Boolean).length;
  check(scatterStart.mapType === 'scatter', '散块图开局类型正确');
  check(scatterWalls > 0, `散块图确实有短墙（${scatterWalls} 条）`);

  guest2.client.ws.close();
  host2.client.ws.close();
  await sleep(200);

  // ---------- 场景三：地图来源切换 ----------
  const host3 = await createRoom('房主3');
  const guest3 = await joinRoom('队员3', host3.joined.code);
  await waitForMsg(host3.client, (m) => m.type === 'room_update' && m.players.length === 2, 'room_update(2人, 来源)');

  send(host3.client, { type: 'set_map_source', source: 'custom' });
  const customUpdate = await waitForMsg(
    host3.client,
    (m) => m.type === 'room_update' && m.mapSource === 'custom',
    'room_update(自定义来源)'
  );
  const selectedKey = customUpdate.customMap ? customUpdate.customMap.key : null;
  check(customUpdate.customMap === null || typeof selectedKey === 'string', '切到自定义来源后地图状态合法');

  send(host3.client, { type: 'set_map_source', source: 'generated' });
  const generatedUpdate = await waitForMsg(
    host3.client,
    (m) => m.type === 'room_update' && m.mapSource === 'generated',
    'room_update(自动生成来源)'
  );
  check(generatedUpdate.customMap === null, '自动生成来源不携带自定义地图');

  send(host3.client, { type: 'set_map_source', source: 'custom' });
  const customAgain = await waitForMsg(
    host3.client,
    (m) => m.type === 'room_update' && m.mapSource === 'custom',
    'room_update(切回自定义来源)'
  );
  check(
    selectedKey === null ? customAgain.customMap === null : customAgain.customMap && customAgain.customMap.key === selectedKey,
    '切回自定义来源恢复上次选择'
  );

  if (customAgain.customMap) {
    send(host3.client, { type: 'start_game' });
    const customStart = await waitForMsg(host3.client, (m) => m.type === 'game_start', 'game_start(custom)');
    check(
      customStart.mapSource === 'custom' && customStart.customMap && customStart.customMap.key === selectedKey,
      `自定义来源开局使用选中地图（实际 ${customStart.customMap && customStart.customMap.key}）`
    );
  } else {
    // 没有任何自定义地图时来源仍可切，但开局必须被拒绝。
    send(host3.client, { type: 'start_game' });
    const noMapError = await waitForMsg(host3.client, (m) => m.type === 'error', 'error(没有自定义地图)');
    check(/自定义地图/.test(noMapError.message), `没有自定义地图时拒绝开局：${noMapError.message}`);
  }

  guest3.client.ws.close();
  host3.client.ws.close();
  await sleep(200);

  if (failures.length > 0) {
    console.error(`\nMAP TYPE FAIL (${failures.length}):`);
    for (const f of failures) console.error(`- ${f}`);
    process.exit(1);
  }
  console.log('\nMAP TYPE OK');
  process.exit(0);
}

main().catch((e) => {
  console.error('MAP TYPE ERROR:', e);
  process.exit(1);
});
