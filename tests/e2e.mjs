import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const port = Number(process.env.E2E_PORT ?? 18080);
const baseUrl = `http://127.0.0.1:${port}`;
const outputDir = process.env.E2E_OUTPUT_DIR
  ? path.resolve(process.env.E2E_OUTPUT_DIR)
  : path.join(root, 'test-results');
mkdirSync(outputDir, { recursive: true });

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
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].filter(Boolean);
  const executablePath = candidates.find((candidate) => existsSync(candidate));
  if (!executablePath) {
    throw new Error('No Chrome or Edge executable found. Set BROWSER_PATH to a Chromium-based browser.');
  }
  return executablePath;
}

async function waitForHealth(server, logs) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (server.exitCode !== null) {
      throw new Error(`Server exited before becoming ready.\n${logs()}`);
    }
    try {
      const response = await fetch(`${baseUrl}/healthz`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await sleep(100);
  }
  throw new Error(`Server did not become ready at ${baseUrl}.\n${logs()}`);
}

async function waitLive(page) {
  await page.waitForFunction(() => document.querySelector('.connection-pill')?.textContent?.includes('在线'), null, {
    timeout: 5000,
  });
}

/**
 * First visit is gated by NamePrompt (no app shell until a nickname is saved).
 * Fill the gate, submit with Enter, then wait for the lobby to come online.
 */
async function passNameGate(page, nickname) {
  await page.locator('.name-prompt').waitFor({ state: 'visible', timeout: 5000 });
  const input = page.locator('#name-prompt-input');
  await input.fill(nickname);
  await input.press('Enter');
  await page.locator('.app-shell').waitFor({ state: 'visible', timeout: 5000 });
  await waitLive(page);
}

async function run() {
  const executablePath = findBrowser();
  const server = spawn(process.execPath, ['apps/server/dist/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      WEB_DIST_DIR: path.join(root, 'apps/web/dist'),
      DISCONNECT_GRACE_MS: '900',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLogs = '';
  server.stdout.on('data', (chunk) => { serverLogs += chunk.toString(); });
  server.stderr.on('data', (chunk) => { serverLogs += chunk.toString(); });

  let browser;
  const browserErrors = [];
  try {
    await waitForHealth(server, () => serverLogs);
    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--ignore-gpu-blocklist',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--disable-dev-shm-usage',
      ],
    });

    const context1 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const context2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page1 = await context1.newPage();
    const page2 = await context2.newPage();

    for (const [label, page] of [['Alpha', page1], ['Beta', page2]]) {
      page.on('pageerror', (error) => browserErrors.push(`${label} pageerror: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') browserErrors.push(`${label} console: ${message.text()}`);
      });
    }

    await page1.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await passNameGate(page1, 'Alpha');
    await page1.waitForTimeout(250);
    await page1.screenshot({ path: path.join(outputDir, 'generals-web-lobby.png') });

    await page1.locator('#room-name').fill('E2E Command');
    await page1.getByRole('button', { name: '创建', exact: true }).click();
    await page1.locator('.room-grid').waitFor({ state: 'visible', timeout: 5000 });
    const roomId = (await page1.locator('.code-pill span').first().textContent())?.trim();
    assert(roomId && roomId.length >= 4, 'Room code was not rendered.');

    await page2.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await passNameGate(page2, 'Beta');
    await page2.locator('#room-code').fill(roomId);
    await page2.getByRole('button', { name: '加入', exact: true }).click();
    await page2.locator('.room-grid').waitFor({ state: 'visible', timeout: 5000 });

    await page1.waitForFunction(() => document.querySelectorAll('.player-card').length === 2);
    await page2.waitForFunction(() => document.querySelectorAll('.player-card').length === 2);
    await page1.waitForTimeout(500);
    assert((await page1.locator('.pixi-host canvas').count()) === 0, 'Game started before voting.');
    assert((await page2.locator('.pixi-host canvas').count()) === 0, 'Game started before voting.');
    await page1.screenshot({ path: path.join(outputDir, 'generals-web-room.png') });

    await page1.getByRole('button', { name: '投票开局', exact: true }).click();
    await page1.waitForTimeout(350);
    assert((await page2.locator('.pixi-host canvas').count()) === 0, 'Game started after only one vote.');
    await page2.getByRole('button', { name: '投票开局', exact: true }).click();

    await page1.locator('.pixi-host canvas').waitFor({ state: 'visible', timeout: 6000 });
    await page2.locator('.pixi-host canvas').waitFor({ state: 'visible', timeout: 6000 });
    await page1.waitForFunction(() => document.querySelectorAll('.leaderboard-table tbody tr').length === 2);
    await page2.waitForFunction(() => document.querySelectorAll('.leaderboard-table tbody tr').length === 2);
    await page1.waitForTimeout(900);
    await page1.screenshot({ path: path.join(outputDir, 'generals-web-game.png') });

    // In-game chat lives in a toggleable drawer on both clients.
    await page1.locator('.chat-toggle').click();
    const chatInput = page1.locator('#game-chat-drawer input[aria-label="聊天消息"]');
    await chatInput.fill('signal check');
    await chatInput.press('Enter');
    await page2.locator('.chat-toggle').click();
    await page2.getByText('signal check', { exact: true }).waitFor({ state: 'visible', timeout: 3000 });
    await page1.locator('.chat-toggle').click();
    await page2.locator('.chat-toggle').click();

    // Drop focus from inputs so window keydown handlers receive movement keys,
    // then try the four directions until one legal step moves the selected tile.
    await page1.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    const dock = page1.locator('.player-dock');
    const beforeDock = (await dock.textContent())?.trim() ?? '';
    let focusMoved = false;
    for (const key of ['d', 's', 'a', 'w']) {
      await page1.keyboard.press(key);
      await page1.waitForTimeout(220);
      const afterDock = (await dock.textContent())?.trim() ?? '';
      if (afterDock !== beforeDock) {
        focusMoved = true;
        break;
      }
    }
    assert(focusMoved, 'Keyboard movement did not update the selected target.');

    const tickBefore = (await page1.locator('.turn-counter strong').textContent()) ?? '';
    await page1.waitForTimeout(500);
    const tickAfter = (await page1.locator('.turn-counter strong').textContent()) ?? '';
    assert(tickBefore !== tickAfter, 'Authoritative game tick did not advance.');

    await page2.close();
    await page1.locator('.game-over-card').waitFor({ state: 'visible', timeout: 5000 });
    const resultTitle = (await page1.locator('.game-over-card h2').textContent())?.trim();
    assert(resultTitle === '胜利', `Expected Victory after opponent disconnect timeout, got: ${resultTitle}`);
    await page1.screenshot({ path: path.join(outputDir, 'generals-web-game-over.png') });

    if (browserErrors.length > 0) {
      throw new Error(`Browser errors detected:\n${browserErrors.join('\n')}`);
    }

    console.log(JSON.stringify({
      ok: true,
      browser: executablePath,
      roomId,
      screenshots: [
        path.join(outputDir, 'generals-web-lobby.png'),
        path.join(outputDir, 'generals-web-room.png'),
        path.join(outputDir, 'generals-web-game.png'),
        path.join(outputDir, 'generals-web-game-over.png'),
      ],
    }, null, 2));
  } catch (error) {
    if (browserErrors.length > 0) {
      console.error(browserErrors.join('\n'));
    }
    throw error;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server.exitCode === null) {
      server.kill();
      await sleep(250);
      if (server.exitCode === null) server.kill();
    }
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
