import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const port = Number(process.env.PERF_PORT ?? 18430);
const baseUrl = `http://127.0.0.1:${port}`;
const wsUrl = `ws://127.0.0.1:${port}/ws`;
const serverEntry = path.join(root, 'apps/server/dist/index.js');
const webDist = path.join(root, 'apps/web/dist');
const resultsDir = path.join(root, 'test-results');
mkdirSync(resultsDir, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  const executablePath = candidates.find((candidate) => existsSync(candidate));
  if (!executablePath) throw new Error('No Chromium browser found');
  return executablePath;
}
async function waitForHealth(server, logs) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Server exited before ready\n${logs()}`);
    try {
      if ((await fetch(`${baseUrl}/healthz`)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error(`Server not ready\n${logs()}`);
}
function inviteCodesFromLogs(logs) {
  const match = logs.match(/\[bootstrap\][^\n]*：\s*([A-Z0-9 ]+)/);
  if (!match) return [];
  return match[1].trim().split(/\s+/).filter(Boolean);
}
async function waitForInviteCodes(logs) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const codes = inviteCodesFromLogs(logs());
    if (codes.length >= 2) return codes;
    await sleep(50);
  }
  throw new Error(`Bootstrap invite codes were not printed.\n${logs()}`);
}
async function waitLive(page) {
  await page.waitForFunction(() => document.querySelector('.connection-pill')?.textContent?.includes('在线'), null, { timeout: 8000 });
}
async function registerPage(page, username, inviteCode) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('.auth-view').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('.auth-segmented button').filter({ hasText: '注册' }).click();
  const form = page.locator('.auth-form');
  await form.getByLabel('用户名', { exact: true }).fill(username);
  await form.getByLabel('密码', { exact: true }).fill('Secret-123');
  await form.getByLabel('确认密码', { exact: true }).fill('Secret-123');
  await form.getByLabel('邀请码', { exact: true }).fill(inviteCode);
  await form.locator('button[type="submit"]').click();
  await page.locator('.app-shell').waitFor({ state: 'visible', timeout: 10000 });
  await waitLive(page);
}
const TILE = { Empty: 1, Mountain: 2, Base: 3, City: 4, Ocean: 5, Neutral: 6 };
function encodeNibbles(values) {
  const packed = new Uint8Array(Math.ceil(values.length / 2));
  for (let i = 0; i < values.length; i += 2) {
    packed[i >> 1] = (values[i] & 0x0f) | (((values[i + 1] ?? 0) & 0x0f) << 4);
  }
  return Buffer.from(packed).toString('base64');
}
function makeStressPayload(name) {
  const width = 128;
  const height = 128;
  const cells = width * height;
  const tiles = new Uint8Array(cells).fill(TILE.Empty);
  const colors = new Uint8Array(cells);
  const armies = new Int16Array(cells);
  const set = (x, y, tile, army = 0, color = 0) => {
    const idx = y * width + x;
    tiles[idx] = tile;
    armies[idx] = army;
    colors[idx] = color;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const hash = (x * 17 + y * 31 + x * y) % 10;
      if (hash === 0) set(x, y, TILE.Mountain);
      else if (hash <= 6) set(x, y, TILE.City, 45);
      else if (hash <= 8) set(x, y, TILE.Neutral, 20);
    }
  }
  const bases = [
    [8, 8, 1],
    [119, 8, 2],
    [8, 119, 1],
    [119, 119, 2],
  ];
  for (const [bx, by, color] of bases) {
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) set(bx + dx, by + dy, TILE.Empty);
    }
    set(bx, by, TILE.Base, 0, color);
  }
  const armyBuf = Buffer.alloc(cells * 2);
  for (let i = 0; i < cells; i += 1) armyBuf.writeInt16LE(armies[i], i * 2);
  return {
    name,
    width,
    height,
    tiles: encodeNibbles(tiles),
    cityArmies: armyBuf.toString('base64'),
    baseColors: encodeNibbles(colors),
  };
}
async function publishMap(page, payload) {
  return await page.evaluate((mapPayload) => new Promise((resolve, reject) => {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${location.host}/ws`);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('publishMap timeout'));
    }, 8000);
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error('map websocket failed'));
    };
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'publishMap', ...mapPayload }));
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === 'mapPublished') {
        clearTimeout(timer);
        ws.close();
        resolve(message.map);
      } else if (message.type === 'error') {
        clearTimeout(timer);
        ws.close();
        reject(new Error(`${message.code}: ${message.message}`));
      }
    };
  }), payload);
}
async function collectRaf(page, durationMs) {
  return await page.evaluate((duration) => new Promise((resolve) => {
    const deltas = [];
    const longTasks = [];
    let start = 0;
    let last = 0;
    let observer = null;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) longTasks.push(entry.duration);
      });
      observer.observe({ entryTypes: ['longtask'] });
    } catch {}
    function frame(now) {
      if (!start) {
        start = now;
        last = now;
      } else {
        deltas.push(now - last);
        last = now;
      }
      if (now - start < duration) requestAnimationFrame(frame);
      else {
        observer?.disconnect();
        resolve({ deltas, longTasks, elapsed: now - start });
      }
    }
    requestAnimationFrame(frame);
  }), durationMs);
}
function summarizeRaf(sample) {
  const deltas = sample.deltas.filter((value) => Number.isFinite(value) && value > 0);
  const sorted = [...deltas].sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))] ?? 0;
  const mean = deltas.reduce((sum, value) => sum + value, 0) / Math.max(1, deltas.length);
  return {
    frames: sample.deltas.length,
    elapsedMs: Math.round(sample.elapsed),
    fps: Number((1000 / Math.max(0.001, mean)).toFixed(2)),
    meanMs: Number(mean.toFixed(2)),
    p95Ms: Number(at(0.95).toFixed(2)),
    maxMs: Number(Number(sorted.at(-1) ?? 0).toFixed(2)),
    longTasks: sample.longTasks.length,
    longTaskMs: Number(sample.longTasks.reduce((sum, value) => sum + value, 0).toFixed(2)),
  };
}
function metricNumber(metrics, name) {
  return metrics.find((metric) => metric.name === name)?.value ?? 0;
}

function perfDeltaBetween(before, after) {
  return {
    taskMs: Math.round((metricNumber(after, 'TaskDuration') - metricNumber(before, 'TaskDuration')) * 1000),
    scriptMs: Math.round((metricNumber(after, 'ScriptDuration') - metricNumber(before, 'ScriptDuration')) * 1000),
    layoutMs: Math.round((metricNumber(after, 'LayoutDuration') - metricNumber(before, 'LayoutDuration')) * 1000),
    styleMs: Math.round((metricNumber(after, 'RecalcStyleDuration') - metricNumber(before, 'RecalcStyleDuration')) * 1000),
    heapDeltaBytes: Math.round(metricNumber(after, 'JSHeapUsedSize') - metricNumber(before, 'JSHeapUsedSize')),
    nodes: Math.round(metricNumber(after, 'Nodes')),
  };
}

function resetNetwork(network) {
  network.receivedFrames = 0;
  network.receivedBytes = 0;
  network.sentFrames = 0;
  network.sentBytes = 0;
}

async function measureScenario(page, cdp, network, durationMs, action) {
  resetNetwork(network);
  const metricsBefore = (await cdp.send('Performance.getMetrics')).metrics;
  const rafPromise = collectRaf(page, durationMs);
  await action();
  const raf = await rafPromise;
  const metricsAfter = (await cdp.send('Performance.getMetrics')).metrics;
  return {
    raf: summarizeRaf(raf),
    network: {
      frames: network.receivedFrames,
      bytes: network.receivedBytes,
      sentFrames: network.sentFrames,
      sentBytes: network.sentBytes,
    },
    perfDelta: perfDeltaBetween(metricsBefore, metricsAfter),
  };
}

function summarizeCpuProfile(profile) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  const totals = new Map();
  let sampledUs = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const us = deltas[i] ?? 0;
    sampledUs += us;
    const node = nodes.get(samples[i]);
    if (!node) continue;
    const frame = node.callFrame;
    const key = `${frame.functionName || '(anonymous)'} @ ${frame.url || 'native'}:${frame.lineNumber + 1}`;
    totals.set(key, (totals.get(key) ?? 0) + us);
  }
  return {
    sampledMs: Math.round(sampledUs / 1000),
    topSelfTime: [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([name, us]) => ({ name, ms: Math.round(us / 1000), pct: Number((us / Math.max(1, sampledUs) * 100).toFixed(1)) })),
  };
}

async function main() {
  const browserPath = findBrowser();
  const server = spawn(process.execPath, [serverEntry], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      TICK_MS: '500',
      DISCONNECT_GRACE_MS: '1200',
      WEB_DIST_DIR: webDist,
      DATABASE_FILE: path.join(resultsDir, `perf-128-auth-${Date.now()}.db`),
      MAP_STORE_FILE: path.join(resultsDir, `perf-128-maps-${Date.now()}.json`),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  server.stdout.on('data', (data) => (logs += data));
  server.stderr.on('data', (data) => (logs += data));
  let browser;
  const errors = [];
  try {
    await waitForHealth(server, () => logs);
    const codes = await waitForInviteCodes(() => logs);
    browser = await chromium.launch({
      executablePath: browserPath,
      headless: true,
      args: ['--ignore-gpu-blocklist', '--enable-webgl', '--disable-dev-shm-usage'],
    });
    const context1 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const context2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page1 = await context1.newPage();
    const page2 = await context2.newPage();
    for (const [name, page] of [['Alpha', page1], ['Beta', page2]]) {
      page.on('pageerror', (error) => errors.push(`${name} pageerror: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() !== 'error') return;
        if (message.text().includes('status of 401')) return;
        const location = message.location();
        errors.push(`${name} console: ${message.text()} @ ${location.url || 'unknown'}:${location.lineNumber + 1}`);
      });
    }

    await Promise.all([
      registerPage(page1, 'Alpha', codes[0]),
      registerPage(page2, 'Beta', codes[1]),
    ]);
    const map = await publishMap(page1, makeStressPayload('性能验收-128x128满压力'));

    await page1.getByRole('button', { name: '创建房间', exact: true }).click();
    await page1.locator('.room-grid').waitFor({ state: 'visible', timeout: 5000 });
    const roomTitle = (await page1.locator('.room-code-title').textContent())?.trim() ?? '';
    const roomId = roomTitle.replace(/[\[\]]/g, '');
    assert(roomId, 'room id missing');
    await page1.waitForFunction((id) => {
      const select = document.querySelector('select[aria-label="选择对局地图"]');
      return select instanceof HTMLSelectElement && [...select.options].some((option) => option.value === id);
    }, map.id, { timeout: 8000 });
    await page1.locator('select[aria-label="选择对局地图"]').selectOption(map.id);

    await page2.locator('.lobby-room-waiting').filter({ hasText: `[${roomId}]` }).waitFor({ state: 'visible', timeout: 5000 });
    await page2.locator('.lobby-room-waiting').filter({ hasText: `[${roomId}]` }).click();
    await page2.locator('.room-grid').waitFor({ state: 'visible', timeout: 5000 });
    await page1.waitForFunction(() => document.querySelectorAll('.player-card').length === 2);
    await page1.getByRole('button', { name: '投票开局', exact: true }).click();
    await page2.getByRole('button', { name: '投票开局', exact: true }).click();
    await page1.locator('.pixi-host canvas').waitFor({ state: 'visible', timeout: 20000 });
    await page1.waitForFunction(() => document.querySelectorAll('.leaderboard-table tbody tr').length === 2, null, { timeout: 8000 });
    await page1.waitForTimeout(1500);

    const glRenderer = await page1.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      if (!gl) return 'WebGL unavailable';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });

    const cdp = await context1.newCDPSession(page1);
    await cdp.send('Performance.enable');
    await cdp.send('Network.enable');
    const network = {
      receivedFrames: 0,
      receivedBytes: 0,
      sentFrames: 0,
      sentBytes: 0,
    };
    cdp.on('Network.webSocketFrameReceived', (event) => {
      network.receivedFrames += 1;
      network.receivedBytes += event.response?.payloadData ? Buffer.from(event.response.payloadData, 'base64').length : 0;
    });
    cdp.on('Network.webSocketFrameSent', (event) => {
      network.sentFrames += 1;
      network.sentBytes += event.response?.payloadData ? Buffer.from(event.response.payloadData, 'base64').length : 0;
    });

    const metricsBefore = (await cdp.send('Performance.getMetrics')).metrics;
    const idleStart = Date.now();
    const idle = await measureScenario(page1, cdp, network, 3000, async () => {});
    const idleWallMs = Date.now() - idleStart;

    const canvasBox = await page1.locator('.pixi-host canvas').boundingBox();
    assert(canvasBox, 'canvas box missing');
    const cx = canvasBox.x + canvasBox.width / 2;
    const cy = canvasBox.y + canvasBox.height / 2;
    const gesture = await measureScenario(page1, cdp, network, 2600, async () => {
      await page1.mouse.move(cx, cy);
      for (let i = 0; i < 18; i += 1) {
        await page1.mouse.wheel(0, i % 2 === 0 ? -70 : 70);
        await page1.waitForTimeout(30);
      }
      for (let i = 0; i < 12; i += 1) {
        const dx = i % 2 === 0 ? 55 : -55;
        await page1.mouse.move(cx, cy);
        await page1.mouse.down();
        await page1.mouse.move(cx + dx, cy + (i % 3) * 9, { steps: 4 });
        await page1.mouse.up();
        await page1.waitForTimeout(20);
      }
    });

    // Maximum overview at the board's minimum zoom: the widest 128x128 view
    // available at 1440x900. Rapid full-canvas drags exercise culling, static
    // redraws, bloom and overview-label planning together.
    await page1.mouse.move(cx, cy);
    for (let i = 0; i < 4; i += 1) {
      await page1.mouse.wheel(0, 1000);
      await page1.waitForTimeout(35);
    }
    await page1.waitForTimeout(900);
    const profileWideDrag = process.env.PERF_PROFILE === '1';
    if (profileWideDrag) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
      await cdp.send('Profiler.start');
    }
    const wideViewFastDrag = await measureScenario(page1, cdp, network, 5200, async () => {
      await page1.mouse.move(cx, cy);
      await page1.mouse.down();
      const startedAt = Date.now();
      while (Date.now() - startedAt < 3600) {
        const t = (Date.now() - startedAt) / 1000;
        const x = cx + Math.sin(t * Math.PI * 2 * 2.2) * canvasBox.width * 0.38;
        const y = cy + Math.sin(t * Math.PI * 2 * 1.6 + 1.1) * canvasBox.height * 0.24;
        await page1.mouse.move(x, y, { steps: 2 });
        await page1.waitForTimeout(16);
      }
      await page1.mouse.up();
    });
    let wideViewCpuProfile = null;
    if (profileWideDrag) {
      const { profile } = await cdp.send('Profiler.stop');
      wideViewCpuProfile = summarizeCpuProfile(profile);
      writeFileSync(path.join(resultsDir, 'perf-128-profile.json'), JSON.stringify(wideViewCpuProfile, null, 2));
    }
    const metricsAfter = (await cdp.send('Performance.getMetrics')).metrics;

    const result = {
      ok: true,
      roomId,
      mapId: map.id,
      map: { width: 128, height: 128 },
      glRenderer,
      density: '60% City / 20% Neutral / 10% Mountain / 10% Empty',
      idleWallMs,
      idleRaf: idle.raf,
      gestureRaf: gesture.raf,
      wideViewFastDragRaf: wideViewFastDrag.raf,
      idleNetwork: idle.network,
      gestureNetwork: gesture.network,
      wideViewFastDragNetwork: wideViewFastDrag.network,
      idlePerfDelta: idle.perfDelta,
      gesturePerfDelta: gesture.perfDelta,
      wideViewFastDragPerfDelta: wideViewFastDrag.perfDelta,
      perfDelta: perfDeltaBetween(metricsBefore, metricsAfter),
      idle,
      gesture,
      wideViewFastDrag,
      wideViewCpuProfile,
      errors,
    };
    writeFileSync(path.join(resultsDir, 'perf-128.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
    assert(idle.raf.fps >= 30, `idle FPS ${idle.raf.fps} is below 30. WebGL renderer: ${glRenderer}`);
    assert(gesture.raf.fps >= 30, `gesture FPS ${gesture.raf.fps} is below 30. WebGL renderer: ${glRenderer}`);
    assert(wideViewFastDrag.raf.fps >= 30, `wide-view fast-drag FPS ${wideViewFastDrag.raf.fps} is below 30. WebGL renderer: ${glRenderer}`);
    assert(idle.network.frames === 0 && idle.network.bytes === 0, `idle network was not empty: ${JSON.stringify(idle.network)}`);
    assert(errors.length === 0, `browser errors: ${errors.join('\n')}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server.exitCode === null) {
      server.kill();
      await sleep(250);
      if (server.exitCode === null) server.kill();
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});

