import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const port = Number(process.env.E2E_PORT ?? 18080);
const baseUrl = `http://127.0.0.1:${port}`;
const outputDir = process.env.E2E_OUTPUT_DIR
  ? path.resolve(process.env.E2E_OUTPUT_DIR)
  : path.join(root, "test-results");
mkdirSync(outputDir, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PASSWORD = "Secret-123";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].filter(Boolean);
  const executablePath = candidates.find((candidate) => existsSync(candidate));
  if (!executablePath) {
    throw new Error("No Chrome or Edge executable found. Set BROWSER_PATH to a Chromium-based browser.");
  }
  return executablePath;
}

async function waitForHealth(server, logs) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Server exited before ready.\n${logs()}`);
    try {
      if ((await fetch(`${baseUrl}/healthz`)).ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error(`Server did not become ready at ${baseUrl}.\n${logs()}`);
}

function inviteCodesFromLogs(logs) {
  const match = logs.match(/\[bootstrap\][^\n]*：\s*([A-Z0-9 ]+)/);
  if (!match) return [];
  return match[1].trim().split(/\s+/).filter(Boolean);
}

async function waitForInviteCodes(logs) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const codes = inviteCodesFromLogs(logs());
    if (codes.length >= 3) return codes;
    await sleep(50);
  }
  throw new Error(`Bootstrap invite codes were not printed.\n${logs()}`);
}

async function waitLive(page) {
  await page.waitForFunction(
    () => document.querySelector(".connection-pill")?.textContent?.includes("在线"),
    null,
    { timeout: 8000 },
  );
}

async function registerPage(page, username, inviteCode) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.locator(".auth-view").waitFor({ state: "visible", timeout: 5000 });
  await page.locator('.auth-segmented button').filter({ hasText: "注册" }).click();
  const form = page.locator(".auth-form");
  await form.getByLabel("用户名", { exact: true }).fill(username);
  await form.getByLabel("密码", { exact: true }).fill(PASSWORD);
  await form.getByLabel("确认密码", { exact: true }).fill(PASSWORD);
  await form.getByLabel("邀请码", { exact: true }).fill(inviteCode);
  await form.locator('button[type="submit"]').click();
  await page.locator(".app-shell").waitFor({ state: "visible", timeout: 10000 });
  await waitLive(page);
}

async function main() {
  const executablePath = findBrowser();
  const databaseFile = path.join(outputDir, `e2e-auth-${Date.now()}.db`);
  const mapStoreFile = path.join(outputDir, `e2e-maps-${Date.now()}.json`);
  const server = spawn(process.execPath, ["apps/server/dist/index.js"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOST: "127.0.0.1",
      WEB_DIST_DIR: path.join(root, "apps/web/dist"),
      DATABASE_FILE: databaseFile,
      MAP_STORE_FILE: mapStoreFile,
      DISCONNECT_GRACE_MS: "900",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLogs = "";
  server.stdout.on("data", (chunk) => { serverLogs += chunk.toString(); });
  server.stderr.on("data", (chunk) => { serverLogs += chunk.toString(); });

  let browser;
  const browserErrors = [];
  try {
    await waitForHealth(server, () => serverLogs);
    const codes = await waitForInviteCodes(() => serverLogs);

    browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        "--ignore-gpu-blocklist",
        "--use-angle=swiftshader",
        "--enable-webgl",
        "--disable-dev-shm-usage",
      ],
    });

    const contexts = await Promise.all([
      browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }),
      browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }),
      browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }),
      browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }),
    ]);
    const [page1, page2, page3, page4] = await Promise.all(contexts.map((context) => context.newPage()));
    for (const [label, page] of [["Alpha", page1], ["Beta", page2], ["Watcher", page3], ["Visitor", page4]]) {
      page.on("pageerror", (error) => browserErrors.push(`${label} pageerror: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        // GET /api/me deliberately answers 401 before the first login; Chrome
        // logs that expected network response as a console error.
        if (message.text().includes("status of 401")) return;
        browserErrors.push(`${label} console: ${message.text()}`);
      });
    }

    await Promise.all([
      registerPage(page1, "Alpha", codes[0]),
      registerPage(page2, "Beta", codes[1]),
      registerPage(page3, "Watcher", codes[2]),
      registerPage(page4, "Visitor", codes[3]),
    ]);

    // User profile: immutable username display, rating badge, account type and invite gate.
    await page1.locator(".topbar-profile-button").click();
    await page1.locator(".profile-view").waitFor({ state: "visible", timeout: 5000 });
    const profileBadge = (await page1.locator(".profile-identity .player-label-badge").textContent())?.trim();
    assert(profileBadge?.includes("0.00"), `Profile rating badge was not two-decimal: ${profileBadge}`);
    assert((await page1.locator(".profile-meta").textContent())?.includes("普通用户"), "Account type missing");
    assert(
      await page1.getByRole("button", { name: "生成邀请码", exact: true }).isDisabled(),
      "Zero rating should not allow generating an invite",
    );
    await page1.locator('.profile-top button').filter({ hasText: "返回" }).click();
    await page1.locator(".lobby-dashboard").waitFor({ state: "visible" });

    // Global rating leaderboard is loaded from the authenticated HTTP API and
    // includes every freshly registered player, even with zero games.
    await page1.locator(".rating-board-row").first().waitFor({ state: "visible", timeout: 5000 });
    await page1.waitForFunction(() => document.querySelectorAll(".rating-board-row").length === 4);
    const initialBoard = await page1.locator(".rating-board-row").evaluateAll((rows) => rows.map((row) => ({
      name: row.querySelector(".player-label-name")?.textContent?.trim() ?? "",
      badge: row.querySelector(".player-label-badge")?.textContent?.trim() ?? "",
      record: row.querySelector(".rating-board-record")?.textContent?.trim() ?? "",
      rank: row.querySelector(".rating-board-rank")?.textContent?.trim() ?? "",
    })));
    assert(initialBoard.length === 4, `Initial global leaderboard row count was ${initialBoard.length}`);
    assert(
      initialBoard.every((entry) => entry.badge.includes("0.00") && entry.record === "新晋"),
      `Initial global leaderboard was not zero-rated newcomers: ${JSON.stringify(initialBoard)}`,
    );
    assert(
      initialBoard.map((entry) => entry.rank).join(",") === "01,02,03,04",
      `Initial global leaderboard ranks were not contiguous: ${JSON.stringify(initialBoard)}`,
    );

    // Operations-only admin invite -> admin system backend controls only future rules.
    const adminCode = execFileSync(
      process.execPath,
      ["apps/server/dist/index.js", "--generate-admin-invite"],
      { cwd: root, env: { ...process.env, DATABASE_FILE: databaseFile }, encoding: "utf8" },
    ).trim();
    const adminContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page5 = await adminContext.newPage();
    page5.on("pageerror", (error) => browserErrors.push(`Admin pageerror: ${error.message}`));
    page5.on("console", (message) => {
      if (message.type() !== "error") return;
      if (message.text().includes("status of 401")) return;
      browserErrors.push(`Admin console: ${message.text()}`);
    });
    await registerPage(page5, "Root", adminCode);
    await page5.locator(".topbar-admin-link").click();
    await page5.locator(".admin-view").waitFor({ state: "visible", timeout: 5000 });
    await page5.waitForFunction(() => document.querySelector(".admin-formula")?.textContent?.includes("Elo 70%"));
    const adminDefaults = (await page5.locator(".admin-formula").textContent())?.trim() ?? "";
    assert(
      adminDefaults.includes("Elo 70%") && adminDefaults.includes("第一名 +0.30") && adminDefaults.includes("邀请码 1.00 rating"),
      `Admin backend defaults were wrong: ${adminDefaults}`,
    );
    await page5.locator("#admin-elo-weight").fill("50");
    await page5.locator("#admin-first-place-bonus").fill("2");
    await page5.locator("#admin-invite-price").fill("2");
    await page5.locator('.admin-form button[type="submit"]').click();
    await page5.locator(".admin-saved").waitFor({ state: "visible", timeout: 5000 });
    assert(
      (await page5.locator(".admin-saved").textContent())?.includes("仅对后续结算与邀请码生成生效"),
      "Admin backend did not confirm non-retroactive save",
    );
    await page5.screenshot({ path: path.join(outputDir, "generals-web-admin.png") });

    // Lobby/room construction: no room name, no code join, create button in the room panel.
    assert((await page1.locator("#room-name").count()) === 0, "Room name input must stay removed");
    assert((await page1.locator("#room-code").count()) === 0, "Join-by-code input must stay removed");
    assert((await page1.getByRole("button", { name: "刷新房间" }).count()) === 0, "Refresh button must stay removed");
    await page1.getByRole("button", { name: "创建房间", exact: true }).click();
    await page1.locator(".room-grid").waitFor({ state: "visible", timeout: 5000 });
    const roomTitle = (await page1.locator(".room-code-title").textContent())?.trim() ?? "";
    const roomId = roomTitle.replace(/[\[\]]/g, "");
    assert(roomId.length >= 4, `Room code was not rendered: ${roomTitle}`);

    await page2.locator(".lobby-room-waiting").filter({ hasText: `[${roomId}]` }).waitFor({ state: "visible" });
    await page2.locator(".lobby-room-waiting").filter({ hasText: `[${roomId}]` }).click();
    await page2.locator(".room-grid").waitFor({ state: "visible", timeout: 5000 });
    await page1.waitForFunction(() => document.querySelectorAll(".player-card").length === 2);

    assert((await page1.locator('label:has-text("最大玩家数")').count()) === 0, "Max players UI must stay removed");
    assert((await page1.getByRole("button", { name: "开始游戏" }).count()) === 0, "Host force-start must stay removed");

    // Host transfer needs a second click and moves the badge to Beta.
    const betaCard = page1.locator(".player-card.is-transferable").filter({ hasText: "Beta" });
    await betaCard.click();
    await page1.locator(".transfer-confirm-hint").waitFor({ state: "visible" });
    await betaCard.click();
    await page2.locator(".player-card").filter({ hasText: "Beta" }).locator(".host-badge").waitFor({ state: "visible" });

    // The hide-Mountains/Cities switch is available to the host and readable by guests.
    const intelSwitch = page2.getByRole("switch", { name: "初始隐藏地形/守军" });
    await intelSwitch.waitFor({ state: "visible", timeout: 3000 });
    assert((await intelSwitch.getAttribute("aria-checked")) === "false", "Mountain/City intel should default to visible");
    await intelSwitch.click();
    await page1.waitForFunction(() => document.querySelector(".intel-summary-value")?.textContent?.includes("隐藏"));
    await page2.waitForFunction(() => document.querySelector(".room-switch")?.getAttribute("aria-checked") === "true");
    assert((await intelSwitch.getAttribute("aria-checked")) === "true", "Mountain/City intel switch did not turn on");
    await intelSwitch.click();
    await page1.waitForFunction(() => document.querySelector(".intel-summary-value")?.textContent?.includes("显示"));
    await page2.waitForFunction(() => document.querySelector(".room-switch")?.getAttribute("aria-checked") === "false");
    assert((await intelSwitch.getAttribute("aria-checked")) === "false", "Mountain/City intel switch did not turn off");

    // Rated/unrated is host-controlled and visually marked; changing it clears votes.
    await page2.getByRole("button", { name: /^休闲/ }).click();
    await page1.waitForFunction(() => document.querySelector(".room-mode-chip")?.textContent?.includes("休闲"));
    await page2.locator(".mode-option-casual.active").waitFor({ state: "visible", timeout: 3000 });
    const casualModeStyle = await page1.locator(".room-mode-chip").evaluate((el) => {
      const style = getComputedStyle(el);
      return { className: el.className, color: style.color, background: style.backgroundColor };
    });
    assert(casualModeStyle.className.includes("is-casual"), `Room mode chip lost casual class: ${JSON.stringify(casualModeStyle)}`);
    await page2.getByRole("button", { name: /^计分/ }).click();
    await page1.waitForFunction(() => document.querySelector(".room-mode-chip")?.textContent?.includes("计分"));
    await page2.locator(".mode-option-rated.active").waitFor({ state: "visible", timeout: 3000 });
    const ratedModeStyle = await page1.locator(".room-mode-chip").evaluate((el) => {
      const style = getComputedStyle(el);
      return { className: el.className, color: style.color, background: style.backgroundColor };
    });
    assert(ratedModeStyle.className.includes("is-rated"), `Room mode chip lost rated class: ${JSON.stringify(ratedModeStyle)}`);
    assert(
      casualModeStyle.background !== ratedModeStyle.background || casualModeStyle.color !== ratedModeStyle.color,
      `Rated/casual styles are not visually distinct: ${JSON.stringify({ casualModeStyle, ratedModeStyle })}`,
    );

    // 70% ceil threshold: with two players both votes are required.
    await page1.getByRole("button", { name: "投票开局", exact: true }).click();
    await page1.waitForTimeout(250);
    assert((await page1.locator(".pixi-host canvas").count()) === 0, "Game started after only one of two votes");
    const roomLayout = await page1.evaluate(() => {
      const topbar = document.querySelector(".topbar")?.getBoundingClientRect();
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scrollY: window.scrollY,
        topbar: topbar ? { left: topbar.left, top: topbar.top, right: topbar.right, bottom: topbar.bottom } : null,
        players: Array.from(document.querySelectorAll(".player-card")).map((card) => {
          const name = card.querySelector(".player-label-name");
          const label = card.querySelector(".player-label");
          return {
            name: name?.textContent ?? "",
            nameClientWidth: name?.clientWidth ?? 0,
            nameScrollWidth: name?.scrollWidth ?? 0,
            labelWidth: label?.getBoundingClientRect().width ?? 0,
            cardWidth: card.getBoundingClientRect().width,
          };
        }),
      };
    });
    assert(roomLayout.topbar, "Room topbar was not mounted");
    assert(
      roomLayout.topbar.top >= -1 && roomLayout.topbar.bottom <= roomLayout.viewport.height + 1,
      `Room topbar left the viewport: ${JSON.stringify(roomLayout)}`,
    );
    for (const player of roomLayout.players) {
      assert(
        player.nameClientWidth + 1 >= player.nameScrollWidth,
        `Room player name was clipped: ${JSON.stringify({ player, roomLayout })}`,
      );
    }
    await page1.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page1.waitForTimeout(150);
    await page1.screenshot({ path: path.join(outputDir, "generals-web-room.png") });
    await page2.getByRole("button", { name: "投票开局", exact: true }).click();
    await page1.locator(".start-countdown").waitFor({ state: "visible", timeout: 5000 });
    await page1.bringToFront();
    const countdownNumber = (await page1.locator(".start-countdown-number").textContent())?.trim() ?? "";
    assert(/^[1-5]$/.test(countdownNumber), `Start countdown number was invalid: ${countdownNumber}`);
    const countdownCopy = (await page1.locator(".start-countdown").textContent()) ?? "";
    assert(countdownCopy.includes(roomId), `Start countdown lost room code: ${countdownCopy}`);
    const countdownSurface = await page1.locator(".start-countdown").evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        backgroundColor: style.backgroundColor,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };
    });
    assert(
      countdownSurface.backgroundColor === "rgb(4, 7, 11)",
      `Countdown overlay was not opaque near-black: ${JSON.stringify(countdownSurface)}`,
    );
    assert(
      countdownSurface.left <= 0 && countdownSurface.top <= 0
        && countdownSurface.right >= countdownSurface.viewport.width
        && countdownSurface.bottom >= countdownSurface.viewport.height,
      `Countdown overlay did not cover the viewport: ${JSON.stringify(countdownSurface)}`,
    );
    await page1.screenshot({ path: path.join(outputDir, "generals-web-countdown.png") });
    await page1.locator(".pixi-host canvas").waitFor({ state: "visible", timeout: 16000 });
    await page2.locator(".pixi-host canvas").waitFor({ state: "visible", timeout: 16000 });
    await page1.locator(".start-countdown").waitFor({ state: "hidden", timeout: 3000 }).catch(() => {});
    await page1.waitForFunction(() => document.querySelectorAll(".leaderboard-table tbody tr").length === 2);
    await page1.waitForTimeout(800);
    const gameModeStyle = await page1.locator(".game-mode-chip").evaluate((el) => {
      const style = getComputedStyle(el);
      return { text: el.textContent?.trim() ?? "", className: el.className, color: style.color, background: style.backgroundColor };
    });
    assert(
      gameModeStyle.text.includes("计分") && gameModeStyle.className.includes("is-rated"),
      `Rated game HUD marker missing: ${JSON.stringify(gameModeStyle)}`,
    );
    const badgeGeometry = await page1.evaluate(() => {
      const label = document.querySelector(".leaderboard-player-label");
      const name = label?.querySelector(".player-label-name")?.getBoundingClientRect();
      const badge = label?.querySelector(".player-label-badge");
      const badgeRect = badge?.getBoundingClientRect();
      return {
        nameCenter: name ? name.top + name.height / 2 : null,
        badgeCenter: badgeRect ? badgeRect.top + badgeRect.height / 2 : null,
        badgeFontSize: badge ? Number.parseFloat(getComputedStyle(badge).fontSize) : 0,
        badgeHeight: badgeRect?.height ?? 0,
      };
    });
    assert(badgeGeometry.nameCenter !== null && badgeGeometry.badgeCenter !== null, "Leaderboard rating badge missing");
    assert(
      Math.abs(badgeGeometry.nameCenter - badgeGeometry.badgeCenter) <= 1.25,
      `Rating badge is not centered on the name midline: ${JSON.stringify(badgeGeometry)}`,
    );
    assert(
      badgeGeometry.badgeFontSize >= 11 && badgeGeometry.badgeHeight >= 15,
      `Rating badge is too small: ${JSON.stringify(badgeGeometry)}`,
    );
    await page1.screenshot({ path: path.join(outputDir, "generals-web-game.png") });

    // Keep one waiting room alive so the lobby screenshot can verify both
    // "playing" and "waiting" rows and their [code] + usernames format.
    await page3.getByRole("button", { name: "创建房间", exact: true }).click();
    await page3.locator(".room-grid").waitFor({ state: "visible", timeout: 5000 });
    const waitingTitle = (await page3.locator(".room-code-title").textContent())?.trim() ?? "";
    const waitingRoomId = waitingTitle.replace(/[\[\]]/g, "");
    // Make this second room casual so the lobby screenshot shows rated and
    // unrated side by side without relying on colour alone.
    await page3.getByRole("button", { name: /^休闲/ }).click();
    await page3.locator(".room-mode-chip.is-casual").waitFor({ state: "visible", timeout: 3000 });
    await page4.locator(".lobby-room-waiting").filter({ hasText: `[${waitingRoomId}]` }).waitFor({ state: "visible", timeout: 5000 });
    await page4.locator(".lobby-room-waiting").filter({ hasText: `[${waitingRoomId}]` }).click();
    await page4.locator(".room-grid").waitFor({ state: "visible", timeout: 5000 });
    await page3.locator(".room-header-actions .ghost-button").click();
    await page3.locator(".lobby-dashboard").waitFor({ state: "visible", timeout: 5000 });
    await page3.locator(".lobby-room-playing").filter({ hasText: `[${roomId}]` }).waitFor({ state: "visible", timeout: 5000 });
    await page3.locator(".lobby-room-waiting").filter({ hasText: `[${waitingRoomId}]` }).waitFor({ state: "visible", timeout: 5000 });
    const playingRowText = (await page3.locator(".lobby-room-playing").filter({ hasText: `[${roomId}]` }).textContent()) ?? "";
    assert(
      playingRowText.includes("Alpha") && playingRowText.includes("Beta") && playingRowText.includes("计分"),
      `Playing lobby row lost [code] + usernames/rated format: ${playingRowText}`,
    );
    const waitingRowText = (await page3.locator(".lobby-room-waiting").filter({ hasText: `[${waitingRoomId}]` }).textContent()) ?? "";
    assert(
      waitingRowText.includes("Visitor") && waitingRowText.includes("休闲"),
      `Waiting lobby row lost [code] + usernames/casual format: ${waitingRowText}`,
    );
    assert(
      (await page3.locator(".lobby-room-waiting .lobby-rated-tag.is-casual").count()) >= 1,
      "Waiting lobby row did not render the casual tag variant",
    );
    await page3.waitForFunction(() => {
      const letters = Array.from(document.querySelectorAll(".hero-wordmark-letter"));
      return letters.length === 8 && letters.every((letter) => Number.parseFloat(getComputedStyle(letter).opacity) > 0.95);
    }, null, { timeout: 3000 });
    const wordmark = await page3.evaluate(() => {
      const stage = document.querySelector(".hero-wordmark-stage");
      const mark = document.querySelector(".hero-wordmark");
      const rect = mark?.getBoundingClientRect();
      return {
        letters: document.querySelectorAll(".hero-wordmark-letter").length,
        stageWidth: stage?.getBoundingClientRect().width ?? 0,
        mark: rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height } : null,
      };
    });
    assert(
      wordmark.letters === 8 && wordmark.mark && wordmark.mark.width > 200 && wordmark.mark.height > 40,
      `Lobby wordmark did not settle visibly: ${JSON.stringify(wordmark)}`,
    );
    await page3.locator(".rating-board-row").first().waitFor({ state: "visible", timeout: 5000 });
    await page3.waitForFunction(() => document.querySelectorAll(".rating-board-row").length === 5);
    await page3.screenshot({ path: path.join(outputDir, "generals-web-lobby.png") });

    // A non-seated user can join an in-progress game directly as a full-map spectator.
    await page3.locator(".lobby-room-playing").filter({ hasText: `[${roomId}]` }).click();
    // Four headless software-WebGL contexts can starve the third page's main
    // thread for several seconds; allow it to mount before asserting.
    await page3.locator(".game-screen").waitFor({ state: "visible", timeout: 30000 });
    await page3.locator(".spectator-banner").waitFor({ state: "visible", timeout: 30000 });
    await page3.waitForFunction(() => document.querySelector(".game-screen")?.getAttribute("data-spectating") === "true");
    // Bring the spectator tab to the foreground so its HUD entrance animations
    // advance instead of being throttled behind the other WebGL pages.
    await page3.bringToFront();
    await page3.waitForFunction(() => {
      const selectors = [".turn-cluster", ".leaderboard-panel", ".player-dock", ".spectator-banner", ".spectator-zoom"];
      return selectors.every((selector) => {
        const el = document.querySelector(selector);
        if (!el) return false;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== "none" && Number(style.opacity) >= 0.99
          && rect.width > 0 && rect.height > 0;
      });
    }, { timeout: 4000 });
    const spectatorHud = await page3.evaluate(() => {
      const selectors = [".turn-cluster", ".leaderboard-panel", ".player-dock", ".spectator-banner", ".spectator-zoom"];
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        items: selectors.map((selector) => {
          const el = document.querySelector(selector);
          const rect = el?.getBoundingClientRect();
          return {
            selector,
            opacity: el ? Number(getComputedStyle(el).opacity) : 0,
            rect: rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null,
          };
        }),
      };
    });
    for (const item of spectatorHud.items) {
      assert(
        item.rect && item.opacity >= 0.99
          && item.rect.left >= -1 && item.rect.top >= -1
          && item.rect.right <= spectatorHud.viewport.width + 1
          && item.rect.bottom <= spectatorHud.viewport.height + 1,
        `Spectator HUD was missing or clipped: ${JSON.stringify({ item, spectatorHud })}`,
      );
    }
    await page3.screenshot({ path: path.join(outputDir, "generals-web-spectator.png") });
    await page1.bringToFront();

    // Chat and cursor movement still work for seated players.
    await page1.locator(".chat-toggle").click();
    const chatInput = page1.locator('#game-chat-drawer input[aria-label="聊天消息"]');
    await chatInput.fill("signal check");
    await chatInput.press("Enter");
    await page2.locator(".chat-toggle").click();
    await page2.getByText("signal check", { exact: true }).waitFor({ state: "visible", timeout: 3000 });
    await page1.locator(".chat-toggle").click();
    await page2.locator(".chat-toggle").click();

    await page1.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    const dock = page1.locator(".player-dock");
    const beforeDock = (await dock.textContent())?.trim() ?? "";
    let focusMoved = false;
    for (const key of ["d", "s", "a", "w"]) {
      await page1.keyboard.press(key);
      await page1.waitForTimeout(220);
      const afterDock = (await dock.textContent())?.trim() ?? "";
      if (afterDock !== beforeDock) {
        focusMoved = true;
        break;
      }
    }
    assert(focusMoved, "Keyboard movement did not update the selected target.");

    const tickBefore = (await page1.locator(".turn-counter strong").textContent()) ?? "";
    await page1.waitForFunction(
      (before) => (document.querySelector(".turn-counter strong")?.textContent ?? "") !== before,
      tickBefore,
      { timeout: 4000 },
    );

    // Opponent disconnect ends the match: no blocking result modal, direct spectator + replay timeline.
    await page2.close();
    await page1.locator(".replay-timeline").waitFor({ state: "visible", timeout: 7000 });
    await page1.waitForFunction(() => document.querySelector(".game-screen")?.getAttribute("data-spectating") === "true");
    assert((await page1.locator(".game-over-card").count()) === 0, "Blocking game-over modal returned");
    const replayEntries = await page1.locator(".replay-entry").count();
    assert(replayEntries >= 2, `Expected elimination + final timeline entries, got ${replayEntries}`);
    await page1.locator(".replay-entry-final").first().click();
    await page1.waitForFunction(() => document.querySelector(".game-screen")?.getAttribute("data-replaying") === "true");
    await page1.waitForTimeout(300);
    const replayMode = await page1.locator(".replay-mode-chip").evaluate((el) => ({
      text: el.textContent?.trim() ?? "",
      className: el.className,
    }));
    assert(
      replayMode.text.includes("计分") && replayMode.className.includes("is-rated"),
      `Replay rated marker missing: ${JSON.stringify(replayMode)}`,
    );
    const replayLayout = await page1.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height } : null;
      };
      const game = document.querySelector(".game-screen");
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scroll: { x: window.scrollX, y: window.scrollY },
        root: game ? { left: game.scrollLeft, top: game.scrollTop } : null,
        rootRect: rect(".game-screen"),
        turn: rect(".turn-cluster"),
        dock: rect(".player-dock"),
        rail: rect(".game-right-rail"),
      };
    });
    assert(
      replayLayout.root && replayLayout.root.left === 0 && replayLayout.root.top === 0,
      `Game root itself was scrolled: ${JSON.stringify(replayLayout)}`,
    );
    for (const [name, box] of [["turn cluster", replayLayout.turn], ["player dock", replayLayout.dock], ["right rail", replayLayout.rail]]) {
      assert(box, `Replay ${name} was not mounted`);
      assert(
        box.left >= -1 && box.top >= -1 && box.right <= replayLayout.viewport.width + 1 && box.bottom <= replayLayout.viewport.height + 1,
        `Replay ${name} was clipped: ${JSON.stringify({ box, layout: replayLayout })}`,
      );
    }
    await page1.screenshot({ path: path.join(outputDir, "generals-web-replay.png") });
    await page1.locator(".replay-return-button").click();
    await page1.waitForFunction(() => document.querySelector(".game-screen")?.getAttribute("data-replaying") === "false");
    await page3.locator(".replay-timeline").waitFor({ state: "visible", timeout: 5000 });

    // The configured 50% Elo / +2 first-place / +2 invite rules apply to the match.
    await page1.locator(".leave-button").click();
    await page1.locator(".lobby-dashboard").waitFor({ state: "visible", timeout: 5000 });
    await page1.waitForFunction(() => {
      const first = document.querySelector(".rating-board-row");
      return first?.querySelector(".player-label-name")?.textContent?.trim() === "Alpha"
        && first?.querySelector(".player-label-badge")?.textContent?.includes("2.50")
        && first?.querySelector(".rating-board-rank")?.textContent?.trim() === "01";
    }, null, { timeout: 5000 });
    const settledBoard = await page1.locator(".rating-board-row").first().evaluate((row) => ({
      name: row.querySelector(".player-label-name")?.textContent?.trim() ?? "",
      badge: row.querySelector(".player-label-badge")?.textContent?.trim() ?? "",
      record: row.querySelector(".rating-board-record")?.textContent?.trim() ?? "",
    }));
    assert(
      settledBoard.name === "Alpha" && settledBoard.badge.includes("2.50")
        && settledBoard.record === "1 胜 / 1 场",
      `Global leaderboard did not reflect the configured rated result: ${JSON.stringify(settledBoard)}`,
    );

    // Finished room history stays in the lobby with room code, rank order, and deltas.
    const endedRow = page1.locator(".lobby-room-group-ended .lobby-ended-match").filter({ hasText: `[${roomId}]` });
    await endedRow.waitFor({ state: "visible", timeout: 5000 });
    const endedSummary = await endedRow.evaluate((row) => ({
      code: row.querySelector(".room-code")?.textContent?.trim() ?? "",
      players: Array.from(row.querySelectorAll(".lobby-ended-player")).map((player) => ({
        rank: player.querySelector(".lobby-ended-rank")?.textContent?.trim() ?? "",
        name: player.querySelector(".player-label-name")?.textContent?.trim() ?? "",
        delta: player.querySelector(".lobby-ended-delta")?.textContent?.trim() ?? "",
      })),
    }));
    assert(
      endedSummary.code === `[${roomId}]`
        && endedSummary.players.length === 2
        && endedSummary.players[0].rank === "rk1"
        && endedSummary.players[0].name === "Alpha"
        && endedSummary.players[0].delta === "+2.50"
        && endedSummary.players[1].rank === "rk2"
        && endedSummary.players[1].name === "Beta",
      `Ended-room history was wrong: ${JSON.stringify(endedSummary)}`,
    );
    await page1.screenshot({ path: path.join(outputDir, "generals-web-lobby-ended.png") });

    // Leaderboard rows open a read-only public profile without invite/account controls.
    await page1.locator(".rating-board-row-button").filter({ hasText: "Beta" }).click();
    await page1.locator(".public-profile-view").waitFor({ state: "visible", timeout: 5000 });
    await page1.waitForFunction(() => document.querySelector(".public-profile-view .profile-match-result")?.textContent?.trim() === "rk2");
    assert((await page1.locator(".public-profile-view .profile-invites").count()) === 0, "Public profile leaked invite controls");
    assert((await page1.locator(".public-profile-view").getByRole("button", { name: "退出登录" }).count()) === 0, "Public profile leaked logout controls");
    assert((await page1.locator(".public-profile-view .profile-match-result").first().textContent())?.trim() === "rk2", "Public profile match rank was not rk2");
    await page1.screenshot({ path: path.join(outputDir, "generals-web-public-profile.png") });
    await page1.locator(".public-profile-view .profile-top button").filter({ hasText: "返回" }).click();
    await page1.locator(".lobby-dashboard").waitFor({ state: "visible", timeout: 5000 });

    // Own profile: coloured stats, rk labels, and dynamic invite price.
    await page1.locator(".topbar-profile-button").click();
    await page1.locator(".profile-view").waitFor({ state: "visible", timeout: 5000 });
    const wonBadge = (await page1.locator(".profile-identity .player-label-badge").textContent())?.trim();
    assert(wonBadge?.includes("2.50"), `Winner rating did not settle to 2.50: ${wonBadge}`);
    const profileColors = await page1.locator(".profile-stats").evaluate((section) => ({
      texts: Array.from(section.querySelectorAll("strong")).map((node) => ({ text: node.textContent?.trim(), color: getComputedStyle(node).color })),
      tiers: Array.from(section.querySelectorAll(".profile-stat-colored")).map((node) => ({
        tier: node.getAttribute("data-rating-tier"),
        winBand: node.getAttribute("data-winrate-band"),
      })),
    }));
    assert(
      profileColors.tiers.some((item) => item.tier === "blue")
        && profileColors.tiers.some((item) => item.winBand === "high")
        && profileColors.texts.filter((item) => item.text === "2.50").every((item) => item.color !== "rgb(21, 23, 28)")
        && new Set(profileColors.texts.filter((item) => item.text === "2.50").map((item) => item.color)).size === 1
        && profileColors.texts.some((item) => item.color === "rgb(23, 99, 61)"),
      `Profile stats colours were missing: ${JSON.stringify(profileColors)}`,
    );
    const profileMatchMode = await page1.locator(".profile-match-mode").first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { text: el.textContent?.trim() ?? "", className: el.className, background: style.backgroundColor };
    });
    assert(
      profileMatchMode.text.includes("计分") && profileMatchMode.className.includes("is-rated"),
      `Profile match history lost rated marker: ${JSON.stringify(profileMatchMode)}`,
    );
    assert((await page1.locator(".profile-match-result").first().textContent())?.trim() === "rk1", "Own match history did not use rk1");
    assert((await page1.locator(".profile-match-participants").first().textContent())?.includes("rk1"), "Own match participants were not rank-labelled");
    assert((await page1.locator(".profile-invites .profile-section-head").textContent())?.includes("2.00"), "Profile invite price did not follow admin settings");
    await page1.screenshot({ path: path.join(outputDir, "generals-web-profile.png") });

    if (browserErrors.length > 0) {
      throw new Error(`Browser errors detected:\n${browserErrors.join("\n")}`);
    }

    console.log(JSON.stringify({
      ok: true,
      browser: executablePath,
      roomId,
      screenshots: [
        path.join(outputDir, "generals-web-lobby.png"),
        path.join(outputDir, "generals-web-room.png"),
        path.join(outputDir, "generals-web-countdown.png"),
        path.join(outputDir, "generals-web-game.png"),
        path.join(outputDir, "generals-web-spectator.png"),
        path.join(outputDir, "generals-web-replay.png"),
        path.join(outputDir, "generals-web-admin.png"),
        path.join(outputDir, "generals-web-lobby-ended.png"),
        path.join(outputDir, "generals-web-public-profile.png"),
        path.join(outputDir, "generals-web-profile.png"),
      ],
    }, null, 2));
  } catch (error) {
    if (browserErrors.length > 0) console.error(browserErrors.join("\n"));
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

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
