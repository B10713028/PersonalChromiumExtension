// Real extension, disposable Brave profile, local YouTube fixtures only.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');
const id = (i) => String(i).padStart(11, '0');
const channel = 'UC' + '1'.repeat(22);
const now = Date.now();
const items = Array.from({ length: 30 }, (_, i) => ({
  id: id(i), channel, time: now - i, title: 'Clip ' + i, kind: i === 1 ? 'short' : 'video',
}));
const prefs = {
  channels: [{ id: channel, name: 'Test' }],
  groups: [{ id: 'test', name: 'Group', ids: [channel], seen: now }],
  synced: now,
  syncInfo: { version: 3 },
  streamScan: { checks: { [channel]: { at: now } } },
  ['feed:' + channel]: { items, at: now },
};
const feed = ['DEFAULT', 'LIVE', 'UPCOMING'].map((style, i) => ({
  videoRenderer: {
    videoId: id(i === 0 ? 0 : i + 2),
    title: { simpleText: 'Clip' },
    thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style, text: { simpleText: '12:34' } } }],
  },
}));
feed.push({
  videoRenderer: {
    videoId: id(2),
    title: { simpleText: 'Replay' },
    publishedTimeText: { simpleText: 'Streamed 2 hours ago' },
  },
});
const shell = '<!doctype html><html dark><body style="margin:0"><div id="guide-inner-content"></div>' +
  '<ytd-page-manager id="page-manager"></ytd-page-manager>';
(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    executablePath: process.env.BRAVE_EXE ||
      path.join(process.env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    headless: true,
    viewport: { width: 1280, height: 850 },
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir, '--disable-background-networking'],
  });
  try {
    const requests = [];
    let running = 0, peak = 0, limited = false;
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.protocol === 'chrome-extension:') return route.continue();
      if (url.hostname !== 'www.youtube.com') return route.abort();
      const reply = (body) => route.fulfill({ contentType: 'text/html', body });
      if (url.pathname === '/feed/subscriptions')
        return reply('<script>var ytInitialData = ' + JSON.stringify({ contents: feed }) + ';</script>');
      if (url.pathname !== '/watch') return reply(shell);
      const videoId = url.searchParams.get('v');
      const n = Number(videoId);
      requests.push(n);
      peak = Math.max(peak, ++running);
      await new Promise((resolve) => setTimeout(resolve, 75));
      running--;
      if (limited) return route.fulfill({ status: 429, headers: { 'Retry-After': '600' }, body: '' });
      if (n === 6) return route.abort('internetdisconnected');
      const videoDetails = {
        videoId: n === 5 ? id(0) : videoId,
        lengthSeconds: String(n === 1 ? 45 : n === 2 ? 3723 : 61),
        isLive: n === 7,
        isLiveContent: n === 2,
      };
      return reply('<script>var ytInitialPlayerResponse = ' + JSON.stringify({ videoDetails }) + ';</script>');
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
    await worker.evaluate((data) => chrome.storage.local.set(data), prefs);
    const page = ctx.pages()[0];
    page.setDefaultTimeout(6000);
    await page.goto('https://www.youtube.com/');
    const main = page.locator('my-subs-page');
    const card = (n) => main.locator('.card[data-id="' + id(n) + '"]');
    const badge = (n) => card(n).locator('.duration');
    await page.locator('my-subs-side a.live .badge').waitFor();
    await page.locator('my-subs-side .groupName').click();
    await badge(2).waitFor();
    assert.equal(await badge(0).textContent(), '12:34');
    assert.equal(await badge(1).textContent(), '0:45');
    assert.equal(await badge(2).textContent(), '1:02:03');
    assert.equal(await card(3).locator('.type.live').count(), 1);
    assert.equal(await badge(3).count(), 0);
    assert.equal(await card(4).count(), 0);
    assert.equal(peak, 2);
    assert.ok(!requests.some((n) => [0, 3, 4, 29].includes(n)));
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 850 });
      await page.evaluate((dark) => document.documentElement.toggleAttribute('dark', dark), width === 1280);
      for (const n of [1, 2]) {
        assert.ok(await card(n).evaluate((node) => {
          const rect = (sel) => node.querySelector(sel).getBoundingClientRect();
          const thumb = rect('.thumb'), type = rect('.type'), duration = rect('.duration');
          return type.left > thumb.left && type.right < duration.left &&
            Math.abs(thumb.right - duration.right - 8) < 1 && Math.abs(thumb.bottom - duration.bottom - 8) < 1;
        }));
      }
    }
    await page.reload();
    await badge(1).waitFor();
    assert.equal(requests.filter((n) => n === 1).length, 1);
    await page.setViewportSize({ width: 1280, height: 850 });
    await badge(8).waitFor();
    for (const n of [5, 6, 7]) {
      assert.ok(requests.includes(n));
      assert.equal(await badge(n).count(), 0);
    }
    assert.ok(!requests.includes(29));
    await card(29).scrollIntoViewIfNeeded();
    await badge(29).waitFor();
    limited = true;
    await card(16).scrollIntoViewIfNeeded();
    await page.waitForTimeout(1100);
    assert.ok(await worker.evaluate(async () =>
      (await chrome.storage.local.get('durationPause')).durationPause > Date.now() + 590000));
    const count = requests.length;
    await card(12).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    assert.equal(requests.length, count);
    console.log('PASS duration badges, layout, lazy loading, cache, offline, mismatched videos and 429 pause');
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
