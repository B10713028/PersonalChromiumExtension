// Run in a disposable profile. Only the local fixtures below answer YouTube requests.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');
const executablePath =
  process.env.BRAVE_EXE ||
  path.join(process.env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe');
const channels = Array.from({ length: 4 }, (_, i) => ({
  id: 'UC' + String(i).padStart(22, '0'),
  name: '頻道 ' + i,
  handle: '@test' + i,
}));
const html = (contents) => '<script>var ytInitialData = ' + JSON.stringify({ contents }) + ';</script>';
const video = (i, style = 'LIVE') => ({
  videoRenderer: {
    videoId: String(i).padStart(11, '0'),
    title: { simpleText: '影片 ' + i },
    thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style } }],
    ownerText: {
      runs: [{ text: '頻道 ' + i, navigationEndpoint: { browseEndpoint: { browseId: channels[i]?.id } } }],
    },
  },
});
const shell = `<!DOCTYPE html><body><div id="guide-inner-content">
  <ytd-guide-entry-renderer line-end-style="badge-style-type-live-now">
    <a href="/@test3">頻道 3</a>
  </ytd-guide-entry-renderer>
  <ytd-guide-entry-renderer is-live><a href="/@unknown">其他頻道</a></ytd-guide-entry-renderer>
  </div><ytd-page-manager id="page-manager"></ytd-page-manager>`;
(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    executablePath,
    headless: true,
    args: [
      '--disable-extensions-except=' + dir,
      '--load-extension=' + dir,
      '--disable-sync',
      '--disable-background-networking',
    ],
  });
  try {
    let feedRequests = 0,
      ended = false,
      limit = false;
    const requests = [];
    await ctx.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.protocol === 'chrome-extension:') return r.continue();
      if (url.hostname !== 'www.youtube.com') return r.abort();
      const reply = (body) => r.fulfill({ contentType: 'text/html; charset=utf-8', body });
      if (url.pathname === '/feed/subscriptions') {
        feedRequests++;
        return reply(html([video(0), video(1, 'UPCOMING')]));
      }
      const match = url.pathname.match(/^\/channel\/(UC[\w-]{22})\/streams$/);
      if (!match) return reply(shell);
      const n = channels.findIndex((c) => c.id === match[1]);
      requests.push(n);
      if (limit) return r.fulfill({ status: 429, headers: { 'Retry-After': '600' }, body: '' });
      const cards = n === 3 && ended ? [video(3, 'DEFAULT')] : n === 1 ? [video(1, 'UPCOMING')] : [video(n)];
      return reply(
        html({
          twoColumnBrowseResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  selected: true,
                  endpoint: {
                    browseEndpoint: { browseId: match[1] },
                    commandMetadata: { webCommandMetadata: { url: '/@test' + n + '/streams' } },
                  },
                  content: cards,
                },
              },
            ],
          },
        }),
      );
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
    await worker.evaluate(
      (channels) => chrome.storage.local.set({ channels, synced: Date.now(), syncInfo: { version: 3 } }),
      channels,
    );
    const p = ctx.pages()[0];
    p.setDefaultTimeout(8500);
    await p.goto('https://www.youtube.com/#my-subs/live');
    const main = p.locator('my-subs-page');
    const cards = main.locator('.card');
    const refresh = main.getByRole('button', { name: '重新整理' });
    await main.getByText('影片 3', { exact: true }).waitFor();
    assert.deepEqual([...requests].sort(), [0, 3]);
    assert.equal(await cards.count(), 2);
    const second = await ctx.newPage();
    await second.goto(p.url());
    await main.getByText(/已檢查 4 個頻道/).waitFor();
    assert.equal(feedRequests, 1);
    assert.deepEqual([...requests].sort(), [0, 1, 2, 3]);
    assert.deepEqual((await cards.locator('strong').allTextContents()).sort(), [
      '影片 0',
      '影片 2',
      '影片 3',
    ]);
    await second.close();
    await p.bringToFront();
    await refresh.click();
    await p.waitForFunction(
      () =>
        document.querySelector('my-subs-page').shadowRoot.querySelector('header button').disabled === false,
    );
    assert.equal(feedRequests, 2);
    assert.equal(await cards.count(), 3);
    ended = true;
    await main.getByText('影片 3', { exact: true }).waitFor({ state: 'detached' });
    assert.equal(await cards.count(), 2);
    assert.equal(
      await worker.evaluate(
        async () => (await chrome.storage.local.get('live')).live.status['00000000003'].kind,
      ),
      'replay',
    );
    console.log(
      'PASS sidebar priority, full scan, tab sharing, feed deduplication, scheduled and ended streams',
    );
    // Move one check past the half-hour boundary. A rate limit must keep the last good cards.
    limit = true;
    await worker.evaluate(async (id) => {
      const { streamScan } = await chrome.storage.local.get('streamScan');
      streamScan.checks[id].at = Date.now() - 1801000;
      streamScan.feedAttempt = Date.now() - 61000;
      await chrome.storage.local.set({ streamScan });
    }, channels[1].id);
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await main.getByText(/暫時限制請求/).waitFor();
    assert.ok(requests.slice(4).includes(1));
    assert.equal(feedRequests, 3);
    const before = [feedRequests, requests.length];
    await refresh.click();
    await p.waitForTimeout(500);
    assert.deepEqual([feedRequests, requests.length], before);
    assert.equal(await cards.count(), 2);
    assert.ok(
      await worker.evaluate(
        async () =>
          (await chrome.storage.local.get('streamScan')).streamScan.pausedUntil > Date.now() + 590000,
      ),
    );
    console.log('PASS minute feed check, 30-minute rescan and shared 429 Retry-After pause');
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
