// Run with playwright-core on NODE_PATH and a local Brave binary. Uses a disposable profile.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');
const executablePath =
  process.env.BRAVE_EXE ||
  path.join(process.env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe');
const code = (i, size = 11) => String(i).padStart(size, '0');
const ids = Array.from({ length: 300 }, (_, i) => 'UC' + code(i, 22));
const videos = ['LIVE', 'UPCOMING', 'DEFAULT'].map((style, i) => ({
  videoRenderer: {
    videoId: code(i),
    title: { simpleText: ['LIVE channel', 'Not yet', '普通影片'][i] },
    ownerText: { simpleText: '台北頻道' },
    thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style } }],
  },
}));
const channels = ids.map((channelId, i) => ({
  channelRenderer: { channelId, title: { simpleText: '攝影頻道 ' + (i + 1) } },
}));
const html = (contents) => '<script>var ytInitialData = ' + JSON.stringify({ contents }) + ';</script>';

// Exercise the real import dialog with a storage write we can pause and reject.
async function checkImportFailure(ctx, backup) {
  const page = await ctx.newPage();
  page.setDefaultTimeout(4000);
  await page.route('https://import.example/', (r) => r.fulfill({ contentType: 'text/html', body: '<body>' }));
  await page.goto('https://import.example/');
  for (const name of ['core', 'ui', 'youtube', 'live', 'durations', 'data', 'manager'])
    await page.addScriptTag({ path: path.join(dir, name + '.js') });
  await page.evaluate(async () => {
    window.messages = [];
    const notify = (m) => messages.push(m);
    const local = {
      get: async () => ({ groups: [{ id: 'old', name: '原群組', ids: [] }], expanded: ['groups', 'old'] }),
      set: (data) => {
        window.pending = { data, ...Promise.withResolvers() };
        return pending.promise;
      },
    };
    window.chrome = {
      runtime: { getURL: () => 'data:text/css,' },
      storage: { local, onChanged: { addListener() {}, removeListener() {} } },
    };
    const signal = new AbortController().signal;
    const api = await subscriptionData(() => {}, notify, signal);
    window.snapshot = () => [api.state.groups.map((g) => g.name), api.state.expanded, messages];
    subscriptionManager({ ...api, notify }, signal).open('backup');
  });
  await page.locator('input[type=file]').setInputFiles(backup);
  const mode = page.locator('select');
  await mode.selectOption('replace');
  page.on('dialog', (dialog) => dialog.accept());
  const submit = page.getByRole('button', { name: '確認匯入' });
  const before = await page.evaluate(() => snapshot());
  await submit.click();
  assert.deepEqual(await page.evaluate(() => snapshot()), before);
  assert.ok(await submit.isDisabled());
  assert.ok(await mode.isDisabled());
  assert.ok(await page.locator('input[type=file]').isDisabled());
  const attempt = await page.evaluate(() => pending.data);
  assert.deepEqual(attempt.groups.map((g) => g.name), ['工具']);
  assert.deepEqual(attempt.expanded, ['groups']);
  await page.evaluate(() => pending.reject(Error('write failed')));
  await page.getByText(/匯入失敗/).waitFor();
  assert.deepEqual(await page.evaluate(() => snapshot()), before);
  assert.equal(await mode.inputValue(), 'replace');
  await submit.click();
  assert.deepEqual(await page.evaluate(() => pending.data), attempt);
  await page.evaluate(() => pending.resolve());
  await page.getByPlaceholder('搜尋頻道').waitFor();
  assert.deepEqual(await page.evaluate(() => snapshot()), [['工具'], ['groups'], ['群組已匯入']]);
  await page.close();
  console.log('PASS delayed import, failed replacement, unchanged groups and retry');
}

const shell =
  '<!DOCTYPE html><html dark lang="zh-TW"><meta charset="utf-8"><body style="display:flex;background:#0f0f0f;margin:0"><div style="width:240px;height:100vh;overflow:auto;flex:none" id="guide-inner-content"><p>native list</p></div><ytd-page-manager style="flex:1" id="page-manager"><div>native content</div></ytd-page-manager></body></html>';
const preferences = {
  groups: Array.from({ length: 15 }, (_, i) => ({
    name: '群組 ' + (i + 1),
    id: 'g' + i,
    ids: ids.slice(i * 20, (i + 1) * 20),
    seen: 1,
  })),
};
const now = Date.now();
for (const [i, id] of ids.entries()) {
  preferences['feed:' + id] = {
    at: now,
    name: '攝影頻道 ' + (i + 1),
    items: Array.from({ length: 15 }, (_, j) => ({
      channel: id,
      time: now - (15 * i + j) * 1000,
      title: '近期影片 ' + (15 * i + j),
      kind: j === 3 ? 'short' : 'video',
      id: code(i * 15 + j),
    })),
  };
}
(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    executablePath,
    headless: true,
    viewport: { width: 1440, height: 880 },
    args: [
      '--disable-extensions-except=' + dir,
      '--load-extension=' + dir,
      '--disable-sync',
      '--disable-background-networking',
    ],
  });
  try {
    const errors = [];
    let offline = false;
    const page = ctx.pages()[0];
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && m.location().url.startsWith('chrome-extension')) errors.push(m.text());
    });
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.protocol === 'chrome-extension:') return r.continue();
      if (u.hostname !== 'www.youtube.com') return r.abort();
      if (offline && u.pathname.startsWith('/feed/')) return r.abort('internetdisconnected');
      return r.fulfill({
        contentType: 'text/html; charset=utf-8',
        body:
          u.pathname === '/feed/channels'
            ? html(channels)
            : u.pathname === '/feed/subscriptions'
              ? html(videos)
              : shell,
      });
    });
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }));
    await sw.evaluate((p) => chrome.storage.local.set(p), preferences);
    await page.goto('https://www.youtube.com/');
    const side = page.locator('my-subs-side');
    const main = page.locator('my-subs-page');
    const dialog = page.locator('my-subs-panel dialog');
    await side.locator('.channels small').filter({ hasText: '300' }).first().waitFor();
    assert.equal(await side.locator('.groupName').count(), 15);
    await side.locator('.groupName').first().click();
    await main.getByText('近期影片 0', { exact: true }).waitFor();
    assert.equal(await main.locator('.card').count(), 36);
    assert.equal(await side.locator('.groupName .badge').first().textContent(), '');
    await main.getByRole('button', { name: 'Shorts', exact: true }).click();
    await main.locator('button.on').filter({ hasText: 'Shorts' }).waitFor();
    assert.equal(await main.locator('.card').count(), 20);
    await main.getByRole('button', { name: '全部' }).click();
    await side.locator('a.live').click();
    await main.getByText('LIVE channel').waitFor();
    assert.equal(await main.locator('.card').count(), 1);
    offline = true;
    await main.getByRole('button', { name: '重新整理' }).click();
    await main.getByText(/無法更新直播/).waitFor();
    assert.equal(await main.locator('.card').count(), 1);
    offline = false;
    await main.getByRole('button', { name: '重新整理' }).click();
    await main.getByText(/無法更新直播/).waitFor({ state: 'hidden' });
    await page.goBack();
    await main.getByText('近期影片 0', { exact: true }).waitFor();
    await side.getByRole('button', { name: '展開群組 1', exact: true }).click();
    const direct = side.locator('a.channel').first();
    await direct.click();
    await page.waitForURL('**/channel/' + ids[0] + '/videos');
    await page.goBack();
    await main.getByText('近期影片 0', { exact: true }).waitFor();
    await side.getByRole('button', { name: '管理訂閱' }).click();
    await dialog.getByPlaceholder('搜尋頻道').fill('攝影頻道 300');
    await dialog.locator('.entry input').first().check();
    await dialog.getByRole('button', { name: '加入', exact: true }).click();
    await page.waitForTimeout(300);
    assert.equal(
      await sw.evaluate(async () => (await chrome.storage.local.get('groups')).groups[0].ids.length),
      21,
    );
    if (process.env.SMOKE) await page.screenshot({ path: process.env.SMOKE + '/manager.png' });
    await dialog.getByText('側欄設定').click();
    await dialog.getByText('播放清單').click();
    await dialog.getByText('匯入與備份').click();
    await dialog
      .locator('input[type=file]')
      .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await dialog.getByText(/JSON 格式錯誤/).waitFor();
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'old.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ 工具: [ids[0], ids[3]] })),
    });
    await dialog.getByText(/請選擇個人工具箱 0\.2\.1/).waitFor();
    assert.equal(await dialog.getByText('確認匯入').count(), 0);
    assert.equal(await sw.evaluate(async () => (await chrome.storage.local.get('groups')).groups.length), 15);
    const download = page.waitForEvent('download');
    await dialog.getByText('匯出 JSON').click();
    const exported = JSON.parse(require('node:fs').readFileSync(await (await download).path(), 'utf8'));
    assert.equal(exported.kind, 'subscriptions');
    assert.equal(exported.subscriptions.groups.length, 15);
    const backup = {
      name: 'test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ...exported,
          subscriptions: { groups: [{ name: '工具', ids: [ids[0], ids[3]] }] },
        }),
      ),
    };
    await dialog.locator('input[type=file]').setInputFiles(backup);
    await dialog.getByText('確認匯入').click();
    await dialog.getByPlaceholder('搜尋頻道').waitFor();
    await dialog.getByRole('button', { name: '關閉' }).click();
    await page.reload();
    await side.getByText('工具', { exact: true }).waitFor();
    assert.equal(await side.locator('.playlists').count(), 0);
    assert.equal(await side.locator('.groupName').count(), 16);
    await side.getByRole('button', { name: '展開訂閱頻道' }).click();
    await side.getByPlaceholder('搜尋頻道').fill('攝影頻道 300');
    assert.equal(await side.locator('.channelList .channel').count(), 1);
    await side.locator('.groupName').nth(1).click();
    await main.getByText('近期影片 300', { exact: true }).waitFor();
    await side.getByRole('button', { name: '收合群組 1', exact: true }).click();
    await side.locator('.nested').waitFor({ state: 'detached' });
    await side.locator('.groupRow').first().scrollIntoViewIfNeeded();
    await side.locator('.groupRow').nth(1).dragTo(side.locator('.groupRow').first());
    await side.locator('.groupName').first().filter({ hasText: '群組 2' }).waitFor();
    await side.getByRole('button', { name: '側欄設定' }).click();
    await dialog.getByRole('button', { name: '下移' }).first().click();
    await dialog.getByRole('button', { name: '關閉' }).click();
    await page.waitForTimeout(250);
    assert.equal(
      await sw.evaluate(async () => (await chrome.storage.local.get('order')).order[0]),
      'playlists',
    );
    await side.getByRole('button', { name: '新增群組', exact: true }).click();
    await dialog.getByPlaceholder('群組名稱').fill('戶外活動');
    await dialog.getByRole('button', { name: '儲存' }).click();
    await side.getByText('戶外活動').waitFor();
    await side.locator('.channelList .channelRow .tool').first().click();
    await dialog.getByText('戶外活動', { exact: true }).click();
    await page.waitForTimeout(180);
    await dialog.getByText('工具', { exact: true }).click();
    await dialog.getByRole('button', { name: '完成' }).click();
    const saved = await sw.evaluate(async () => (await chrome.storage.local.get('groups')).groups);
    assert.ok(
      saved.filter((g) => ['戶外活動', '工具'].includes(g.name)).every((g) => g.ids.includes(ids[299])),
    );
    assert.deepEqual(errors, []);
    await checkImportFailure(ctx, backup);
    console.log(
      'PASS Brave: 300 channels / 15 groups / 4500 videos, filter, navigation, count, bulk edit, settings, import and reload.',
    );
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
