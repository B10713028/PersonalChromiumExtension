// Regression scenarios using the unpacked extension in a disposable Brave profile.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = path.resolve(__dirname, '../extension');
const executablePath =
  process.env.BRAVE_EXE ||
  path.join(process.env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe');
const ids = Array.from({ length: 300 }, (_, i) => 'UC' + String(i).padStart(22, '0'));
const avatar = 'https://yt3.ggpht.com/mock-avatar';
const channels = ids.map((channelId, i) => ({
  channelRenderer: {
    channelId,
    title: { simpleText: i === 0 ? 'EPG' : i === 100 ? 'Go Go' : '頻道 ' + (i + 1) },
    navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: '/@test' + i } },
    thumbnail: { thumbnails: [{ width: 48, url: avatar }] },
  },
}));
const initial = (contents) => '<script>var ytInitialData = ' + JSON.stringify({ contents }) + ';</script>';
const live = initial([
  {
    videoRenderer: {
      videoId: '00000000000',
      title: { simpleText: '直播測試' },
      thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style: 'LIVE' } }],
    },
  },
]);
const first = initial([...channels.slice(0, 99), { continuationItemRenderer: {} }]);
// Exercise YouTube's native incremental rendering, including rows whose links
// only expose @handles. Their public IDs are held on the page's row models.
const paginated =
  '<!doctype html><meta charset="utf-8"><body><ytd-browse><ytd-continuation-item-renderer>…</ytd-continuation-item-renderer></ytd-browse>' +
  first +
  `<script>
const items=${JSON.stringify(channels)};
const end=document.querySelector('ytd-continuation-item-renderer');
let total=0;
function appendRows(to) {
  for(;total<to;total++){
    const row=document.createElement('ytd-channel-renderer');
    row.data=items[total].channelRenderer;
    row.style='display:block;height:35px';
    const name=row.data.title.simpleText;
    row.innerHTML='<a href="/@test'+total+'"><h3>'+name+'<span hidden>'+name+'</span></h3></a>';
    if(total===100) row.data={...row.data,title:{runs:[{text:'Go '},{text:'Go'}]}};
    if(total===299) {
      row.querySelector('a').href='/channel/'+row.data.channelId;
      row.innerHTML+='<img src="${avatar}">';
      row.data=null;
    }
    end.before(row);
  }
  if(total===300) end.remove();
}
appendRows(99);
window.addEventListener('scroll',()=>{
  if (scrollY+innerHeight>=document.scrollingElement.scrollHeight-2) {
    if(total===99) appendRows(198);
    else if(total===198 && !window.pauseLastPage) appendRows(300);
  }
});
</script>`;
const shell = `<!DOCTYPE html><html dark><meta charset="utf-8">
<style>
body{display:flex;margin:0;background:#141414;color:white}
#guide-inner-content{width:240px;flex:none;overflow:auto;height:100vh}
#page-manager{flex:1;margin-top:56px;min-width:0}
#masthead-container,#frosted-glass{position:fixed;top:0;left:0;right:0;background:#141414;height:56px;z-index:5}
#frosted-glass{height:112px;pointer-events:none}
#logo{position:absolute;right:12px;top:12px;color:white}
@media(max-width:800px){#guide-inner-content{display:none}}
</style><body><div id="frosted-glass"></div><div id="masthead-container"><a id="logo" href="/" onclick="return false">YouTube</a></div>
<div id="guide-inner-content" style="padding-top:112px;box-sizing:border-box"></div>
<ytd-page-manager id="page-manager"><div id="native">首頁</div></ytd-page-manager></body></html>`;
const groups = Array.from({ length: 15 }, (_, i) => ({
  name: '測試群組 ' + (i + 1),
  id: 'g' + i,
  ids: [ids[i]],
  seen: 1,
}));
const prefs = {
  groups,
  expanded: ['channels'],
  channels: [{ id: ids[0], name: 'EPGEPG' }],
  synced: Date.now(),
  syncInfo: { version: 2 },
};
for (const [i, id] of ids.slice(0, 15).entries())
  prefs['feed:' + id] = {
    at: Date.now(),
    items: Array.from({ length: 24 }, (_, j) => ({
      id: String(i * 100 + j).padStart(11, '0'),
      time: Date.now() - j * 1000,
      channel: id,
      title: '測試影片 ' + j,
      kind: 'video',
    })),
  };
const image =
  '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="24" fill="blue"/></svg>';

async function checkProgressiveUpdates(main, worker) {
  // Send separate feed results through the same storage events as background refreshes.
  const extra = ids.slice(15, 21);
  await worker.evaluate(async (extra) => {
    const { groups } = await chrome.storage.local.get('groups');
    groups[0].ids.push(...extra);
    const updates = { groups };
    for (const id of extra) updates['feed:' + id] = { at: Date.now(), items: [] };
    await chrome.storage.local.set(updates);
  }, extra);
  await main.getByText('7 個頻道', { exact: true }).waitFor();
  const send = (start, size) =>
    worker.evaluate(
      async ({ batch, start, size }) => {
        for (const [i, channel] of batch.entries()) {
          const items = Array.from({ length: size }, (_, j) => {
            const n = (start + i) * 100 + j;
            return {
              channel,
              id: String(5000 + n).padStart(11, '0'),
              title: '新片 ' + n,
              time: Date.now() + n * 1000,
              kind: 'video',
            };
          });
          await chrome.storage.local.set({ ['feed:' + channel]: { at: Date.now() + 1, items } });
        }
      },
      { batch: extra.slice(start, start + 3), start, size },
    );
  const grid = main.locator('.grid');
  await grid.evaluate((grid) => {
    const cards = [...grid.children];
    window.probe = { grid, cards, images: cards.map((c) => c.querySelector('img')), batches: 0, removed: 0 };
    new MutationObserver((records) => {
      window.probe.batches++;
      for (const record of records) window.probe.removed += record.removedNodes.length;
    }).observe(grid, { childList: true });
  });
  await send(0, 2);
  await main.getByText('30 部 · 最新優先').waitFor();
  assert.ok(
    await grid.evaluate((grid) => {
      const { cards, images, batches, removed } = window.probe;
      return (
        window.probe.grid === grid &&
        batches === 1 &&
        !removed &&
        scrollY === 0 &&
        cards.every((c, i) => c === grid.children[i + 6] && c.querySelector('img') === images[i])
      );
    }),
  );
  await grid.evaluate((grid) => {
    const node = grid.children[8];
    window.scrollBy(0, node.getBoundingClientRect().top - 120);
    window.probe.anchor = node;
    window.probe.y = node.getBoundingClientRect().top;
  });
  await send(3, 15);
  await main.getByText('75 部 · 最新優先').waitFor();
  const result = await grid.evaluate((grid) => {
    const { anchor, y } = window.probe;
    return {
      delta: anchor.getBoundingClientRect().top - y,
      index: [...grid.children].indexOf(anchor),
      latest: grid.firstElementChild.title,
      size: grid.childElementCount,
    };
  });
  assert.ok(Math.abs(result.delta) <= 1, JSON.stringify(result));
  assert.equal(result.index, 53);
  assert.equal(result.size, 72);
  assert.equal(result.latest, '新片 514');
  await main.getByRole('button', { name: '顯示更多' }).click();
  assert.equal(await grid.locator('.card').count(), 75);
  await worker.evaluate(async (key) => {
    const feed = (await chrome.storage.local.get(key))[key];
    Object.assign(feed.items[1], { title: '修正標題', kind: 'short' });
    await chrome.storage.local.set({ [key]: { ...feed, at: Date.now() } });
  }, 'feed:' + ids[0]);
  await main.getByText('修正標題').waitFor();
  assert.ok(
    await grid.evaluate(() => {
      const { cards, images } = window.probe;
      return (
        cards[1].isConnected &&
        cards[1].querySelector('img') === images[1] &&
        cards[1].pathname === '/shorts/00000000001' &&
        cards[1].querySelector('.type').textContent === 'Shorts'
      );
    }),
  );
  console.log(
    'PASS incremental refresh, batched inserts, thumbnail reuse, scroll position, pagination and metadata',
    result,
  );
}

(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    executablePath,
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: [
      '--disable-extensions-except=' + dir,
      '--load-extension=' + dir,
      '--disable-sync',
      '--disable-background-networking',
    ],
  });
  try {
    const p = ctx.pages()[0];
    p.setDefaultTimeout(6500);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    let fail = false,
      interrupt = false;
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.protocol === 'chrome-extension:') return r.continue();
      if (u.hostname.endsWith('.ggpht.com') || u.hostname.endsWith('.ytimg.com'))
        return r.fulfill({ contentType: 'image/svg+xml', body: image });
      if (u.hostname !== 'www.youtube.com') return r.abort();
      const sub = u.pathname === '/feed/channels';
      if (sub && fail) return r.abort();
      const batches = interrupt
        ? paginated.replace('let total=0', 'window.pauseLastPage=true; let total=0')
        : paginated;
      return r.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: sub
          ? r.request().isNavigationRequest()
            ? batches
            : first
          : u.pathname === '/feed/subscriptions'
            ? live
            : shell,
      });
    });
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
    await worker.evaluate((prefs) => chrome.storage.local.set(prefs), prefs);
    await p.goto('https://www.youtube.com/');
    const side = p.locator('my-subs-side'),
      main = p.locator('my-subs-page'),
      modal = p.locator('my-subs-panel dialog');
    const status = side.locator('section.channels .syncNote');
    await status.filter({ hasText: '99 個' }).waitFor();
    await side.locator('section.channels .bar small').filter({ hasText: '300' }).waitFor();
    assert.equal(await side.locator('.channelList .channel').count(), 300);
    assert.equal(await p.locator('iframe').count(), 0);
    const values = await worker.evaluate(async () => (await chrome.storage.local.get('channels')).channels);
    assert.deepEqual(
      values.map((c) => c.id),
      ids,
    );
    assert.ok(values.every((c) => c.avatar === avatar));
    assert.deepEqual(
      values.map((c) => c.name),
      channels.map((c) => c.channelRenderer.title.simpleText),
    );
    assert.equal(await side.locator('.channelList .channel .clip').first().textContent(), 'EPG');
    assert.equal(await side.locator('.channelList .channel .clip').nth(100).textContent(), 'Go Go');
    fail = true;
    await side.locator('[title=同步訂閱]').click();
    await status.filter({ hasText: '重試' }).waitFor();
    assert.equal(await side.locator('.channelList .channel').count(), 300);
    fail = false;
    interrupt = true;
    await side.locator('[title=同步訂閱]').click();
    await status.filter({ hasText: '198 個' }).waitFor();
    await p.locator('iframe').evaluate((frame) => frame.remove());
    await status.filter({ hasText: '同步中斷' }).waitFor();
    assert.equal(await side.locator('.channelList .channel').count(), 300);
    assert.equal(
      await worker.evaluate(async () => (await chrome.storage.local.get('channels')).channels.length),
      300,
    );
    interrupt = false;
    await side.locator('[title=同步訂閱]').click();
    await status.filter({ hasText: '同步中 ·' }).waitFor();
    await status.waitFor({ state: 'detached' });
    assert.equal(await side.locator('.channelList .channel').count(), 300);
    console.log('PASS 99 + 99 + 102, avatars and sync failure recovery');
    await side.getByRole('button', { name: '新增群組', exact: true }).click();
    const field = modal.locator('input');
    await field.fill('中文輸入');
    await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
    assert.ok(await modal.isVisible());
    await field.press('Enter');
    await side.getByText('中文輸入', { exact: true }).waitFor();
    assert.equal(await modal.isVisible(), false);
    assert.equal(await side.locator('.groupRow').count(), 16);
    await side.locator('.groupName').first().click();
    await main.locator('h1').waitFor();
    await p.locator('#logo').click();
    await p.locator('#native').waitFor();
    assert.equal(p.url(), 'https://www.youtube.com/');
    await p.goBack();
    await main.locator('h1').waitFor();
    await p.goForward();
    await p.locator('#native').waitFor();
    await side.locator('a.live').click();
    await main.locator('h1').waitFor();
    await p.locator('#logo').click();
    await p.locator('#native').waitFor();
    console.log('PASS Chinese composition, Enter, logo, back and forward');
    await side.locator('.groupName').first().click();
    await main.locator('.card').first().waitFor();
    await p.locator('#frosted-glass').evaluate((node) => (node.style.height = '136px'));
    await p.waitForFunction(
      () =>
        document.querySelector('my-subs-page').shadowRoot.querySelector('h1').getBoundingClientRect().top >=
        136,
    );
    await p.locator('#frosted-glass').evaluate((node) => (node.style.height = '112px'));
    let widest = 0;
    for (const width of [360, 480, 720, 960, 1280, 1920, 3840]) {
      await p.setViewportSize({ width, height: width < 800 ? 550 : 900 });
      await p.waitForTimeout(150);
      const result = await main.evaluate((host) => {
        const q = (s) => host.shadowRoot.querySelector(s);
        const head = q('h1').getBoundingClientRect();
        const thumb = q('.thumb').getBoundingClientRect();
        return {
          y: head.top,
          overflow: q('.page').scrollWidth - q('.page').clientWidth,
          ratio: thumb.width / thumb.height,
          columns: getComputedStyle(q('.grid')).gridTemplateColumns.split(' ').length,
        };
      });
      assert.ok(result.y >= 112, JSON.stringify(result));
      assert.equal(result.overflow, 0);
      assert.ok(Math.abs(result.ratio - 16 / 9) < 0.01);
      assert.ok(result.columns >= widest);
      widest = result.columns;
      if (width === 360) {
        assert.equal(result.columns, 1);
        await main.locator('[title=管理群組]').click();
        assert.ok(
          await modal.evaluate(
            (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().bottom <= innerHeight,
          ),
        );
        await p.keyboard.press('Escape');
      }
    }
    assert.ok(widest >= 10);
    await p.setViewportSize({ width: 1440, height: 900 });
    for (const factor of [0.8, 1, 1.25, 1.5, 1.75, 1]) {
      await worker.evaluate(async (factor) => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        await chrome.tabs.setZoom(tab.id, factor);
      }, factor);
      await p.waitForTimeout(180);
      const dims = await main.evaluate((host) => [
        host.shadowRoot.querySelector('h1').getBoundingClientRect().top,
        host.shadowRoot.querySelector('.page').scrollWidth - host.clientWidth,
        devicePixelRatio,
      ]);
      assert.ok(dims[0] >= 111 && dims[1] <= 1, JSON.stringify(dims));
      assert.ok(Math.abs(dims[2] - factor) < 0.02, JSON.stringify(dims));
    }
    console.log('PASS 360–3840px, 80–175% zoom, two fixed header rows, responsive grid and narrow manager');
    await checkProgressiveUpdates(main, worker);
    await p.goto('https://www.youtube.com/@test1');
    const plus = p.locator('my-subs-shortcut button');
    await p.evaluate(() => {
      const header = document.createElement('yt-page-header-renderer');
      header.style = 'position:fixed;bottom:10px;right:5px;display:flex';
      header.innerHTML = '<h1>Test</h1><button>訂閱</button>';
      document.body.append(header);
    });
    await p.waitForTimeout(250);
    assert.equal(await plus.count(), 0);
    await p.locator('yt-page-header-renderer>button').evaluate((b) => (b.textContent = '已訂閱'));
    await plus.click();
    await modal.getByPlaceholder('搜尋群組').fill('群組 3');
    await modal.getByText('測試群組 3', { exact: true }).click();
    assert.ok(
      await modal.evaluate(
        (d) =>
          d.getBoundingClientRect().bottom <= innerHeight && d.getBoundingClientRect().right <= innerWidth,
      ),
    );
    await modal.getByRole('button', { name: '新增群組' }).click();
    await modal.getByPlaceholder('群組名稱').fill('新群組');
    await modal.getByPlaceholder('群組名稱').press('Enter');
    await modal.getByText('新群組', { exact: true }).waitFor();
    await p.mouse.click(10, 10);
    await modal.waitFor({ state: 'hidden' });
    const saved = await worker.evaluate(async () => (await chrome.storage.local.get('groups')).groups);
    assert.ok(saved[2].ids.includes(ids[1]) && saved.at(-1).ids.includes(ids[1]));
    await p.evaluate(() => {
      history.pushState({}, '', '/watch?v=00000000000');
      const owner = document.createElement('ytd-watch-metadata');
      owner.style = 'display:block;position:fixed;top:200px;right:8px';
      owner.innerHTML =
        '<div id="owner"><a href="/@test2">Test 2</a><div id="subscribe-button"><ytd-subscribe-button-renderer subscribed><button>已訂閱</button></ytd-subscribe-button-renderer></div></div>';
      document.body.append(owner);
      window.dispatchEvent(new Event('yt-navigate-finish'));
    });
    const watch = p.locator('#owner my-subs-shortcut button');
    await watch.click();
    assert.equal(await plus.count(), 1);
    assert.ok(await modal.getByText('測試群組 3', { exact: true }).locator('input').isChecked());
    await p.keyboard.press('Escape');
    await p.locator('ytd-subscribe-button-renderer').evaluate((n) => n.removeAttribute('subscribed'));
    await plus.waitFor({ state: 'detached' });
    console.log('PASS subscription-only group shortcuts, search, creation, SPA changes and dismissal');
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
