const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const dir = process.env.EXT_DIR || path.resolve(__dirname, '../extension');
(async () => {
  const ctx = await chromium.launchPersistentContext('', {
    headless: true,
    executablePath:
      process.env.BRAVE_EXE ||
      path.join(process.env.ProgramFiles, 'BraveSoftware/Brave-Browser/Application/brave.exe'),
    viewport: { width: 1300, height: 850 },
    locale: 'zh-TW',
    args: [
      '--load-extension=' + dir,
      '--disable-extensions-except=' + dir,
      '--disable-sync',
      '--disable-background-networking',
    ],
  });
  try {
    const errors = [];
    function listen(p) {
      p.setDefaultTimeout(4000);
      p.on('pageerror', (e) => {
        errors.push(e.message);
        console.log('page error', e.message);
      });
      p.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 180));
      });
    }
    ctx.on('page', listen);
    const desk = ctx.pages()[0];
    listen(desk);
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 6000 }));
    const ext =
      new URL(worker.url()).origin === 'null'
        ? worker.url().replace(/\/worker.js$/, '')
        : new URL(worker.url()).origin;
    const yt = 'https://www.youtube.com';
    const shell =
      '<!doctype html><html dark><meta charset="utf-8"><title>Test Clip - YouTube</title><body><div id="guide-inner-content"></div><ytd-page-manager id="page-manager"><ytd-watch-flexy style="display:flex"><div id="movie_player" style="height:500px;flex:1"></div><div id="secondary-inner" style="width:400px"><div id="related">Videos</div></div></ytd-watch-flexy></ytd-page-manager></body></html>';
    await ctx.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.protocol === 'chrome-extension:') return r.continue();
      if (url.hostname === 'www.youtube.com') return r.fulfill({ contentType: 'text/html', body: shell });
      if (url.hostname.endsWith('.example'))
        return r.fulfill({
          contentType: 'text/html',
          body: '<title>Research ' + url.pathname + '</title><main>test</main><textarea></textarea>',
        });
      return r.abort();
    });
    const shot = async (page, name) => {
      if (process.env.SMOKE)
        await page.screenshot({ path: path.join(process.env.SMOKE, 'kit-' + name + '.png') });
    };
    await desk.goto(ext + '/desk.html');
    await desk.waitForTimeout(250);
    const send = (action, options = {}) =>
      desk.evaluate(([action, options]) => call(action, options), [action, options]);

    const get = async () => (await send('list')).book;
    const by = (page, name) => page.getByRole('button', { name, exact: true });
    const wait = async (fn) => {
      for (let i = 0; i < 60; i++) {
        if (await fn()) return;
        await desk.waitForTimeout(90);
      }
      throw Error('timed out: ' + fn);
    };
    const menu = (key) => by(desk, key).click();
    const oldGroups = [{ id: 'old', name: '原本的訂閱', ids: ['UC' + '1'.repeat(22)], seen: 100 }];
    await worker.evaluate((groups) => chrome.storage.local.set({ groups }), oldGroups);
    assert.equal((await send('list')).settings.close, true);
    await menu('設定');
    await desk.locator('.domains').fill('keep.example');
    await desk.getByLabel('儲存全部分頁時略過釘選分頁').check();
    await menu('儲存設定');
    await wait(async () => (await send('list')).settings.skipPinned);
    const mainId = await desk.evaluate(async () => (await chrome.windows.getCurrent()).id);
    const article = 'https://docs.example/a?lesson=demo#part1';
    const ids = await desk.evaluate(async (article) => {
      const create = await chrome.windows.create({
        url: [article, 'https://docs.example/b', 'https://keep.example/c', 'https://pin.example/d'],
      });
      const tabs = await chrome.tabs.query({ windowId: create.id });
      const groupId = await chrome.tabs.group({
        tabIds: tabs.slice(0, 2).map((t) => t.id),
        createProperties: { windowId: create.id },
      });
      await chrome.tabGroups.update(groupId, { title: 'Project', color: 'blue' });
      await chrome.tabs.update(tabs[3].id, { pinned: true });
      return { windowId: create.id, tabId: tabs[0].id };
    }, article);
    const windowTabs = () => desk.evaluate((w) => chrome.tabs.query({ windowId: w }), ids.windowId);
    await wait(async () => (await windowTabs()).every((t) => t.url.startsWith('https:') && !t.pendingUrl));
    await wait(() => ctx.pages().some((p) => p.url() === article));
    const draft = ctx.pages().find((p) => p.url() === article);
    await draft.locator('textarea').fill('未送出的測試草稿');
    // Simulate a rejected storage write before letting the real capture proceed.
    await worker.evaluate(() => {
      self.originalCommit = Vault.commit;
      Vault.commit = async () => {
        throw Error('Simulated save failure');
      };
    });
    try {
      await assert.rejects(send('capture', { ...ids, scope: 'one' }), /Simulated save failure/);
      assert.equal((await get()).groups.length, 0);
      assert.equal((await windowTabs()).length, 4);
      assert.equal(await draft.locator('textarea').inputValue(), '未送出的測試草稿');
    } finally {
      await worker.evaluate(() => {
        Vault.commit = self.originalCommit;
        delete self.originalCommit;
      });
    }
    const captured = await send('capture', { ...ids, scope: 'all', name: '研究資料' });
    assert.equal(captured.count, 2);
    assert.equal(captured.skipped, 2);
    assert.equal((await windowTabs()).length, 2);
    await wait(() => draft.isClosed());
    await desk.bringToFront();
    await menu('分頁管理');
    await desk.locator('.saved').first().waitFor();
    const snap = await get(),
      g = snap.groups[0];
    assert.equal(g.nativeGroups[0].title, 'Project');
    await menu('新增資料夾');
    await desk.locator('dialog input').fill('工作');
    await desk.locator('dialog input').press('Enter');
    await desk.locator('.folder[title="工作"]').waitFor();
    await desk.locator('.collection-head .grip').first().dragTo(desk.locator('.folder[title="工作"]'));
    await wait(async () => !!(await get()).groups[0].folderId);
    await menu('編輯 研究資料');
    await desk.locator('dialog select').first().selectOption('blue');
    await desk.locator('dialog button.primary').click();
    await wait(async () => (await get()).groups[0].color === 'blue');
    await desk.locator('button[title^="鎖定"]').click();
    await wait(async () => (await get()).groups[0].locked);
    const before = await get();
    const oldWindows = await desk.evaluate(async () => (await chrome.windows.getAll()).map((w) => w.id));
    await menu('新視窗');
    await wait(() =>
      desk.evaluate(
        async (ids) =>
          (await chrome.windows.getAll({ populate: true })).some(
            (w) => !ids.includes(w.id) && w.tabs.length === 2 && w.tabs.some((t) => t.groupId !== -1),
          ),
        oldWindows,
      ),
    );
    assert.equal((await get()).groups.length, 1);
    await wait(() => ctx.pages().some((p) => p.url() === article));
    const reopened = ctx.pages().find((p) => p.url() === article);
    assert.equal(await reopened.locator('textarea').inputValue(), '');
    console.log('PASS rejected save leaves draft open, successful restore reopens URL without form data');
    const nativeGroups = await desk.evaluate(() => chrome.tabGroups.query({ title: 'Project' }));
    assert.ok(nativeGroups.some((n) => n.color === 'blue'));
    await desk.bringToFront();
    await desk.locator('button[title="解除鎖定"]').click();
    await wait(async () => !(await get()).groups[0].locked);
    await menu('目前視窗');
    await wait(async () => !(await get()).groups.length);
    await menu('復原');
    await wait(async () => (await get()).groups.length === 1);
    await assert.rejects(send('change', { op: { kind: 'undo' }, rev: before.rev }));
    await send('settings', { settings: { close: false } });
    await wait(async () =>
      desk.evaluate(
        async (w) =>
          (await chrome.tabs.query({ windowId: w })).filter((t) => t.url.startsWith('https://docs.example'))
            .length === 2,
        mainId,
      ),
    );
    const single = await desk.evaluate(
      async (w) =>
        (await chrome.tabs.query({ windowId: w })).find((t) => t.url.startsWith('https://docs.example')),
      mainId,
    );
    const one = await send('capture', { scope: 'one', tabId: single.id, windowId: mainId, name: '稍後閱讀' });
    assert.equal(one.count, 1);
    await desk.evaluate(async (w) => {
      const tabs = await chrome.tabs.query({ windowId: w });
      await chrome.tabs.highlight({
        windowId: w,
        tabs: tabs.filter((t) => t.url.startsWith('https://docs.example')).map((t) => t.index),
      });
    }, mainId);
    assert.equal((await send('capture', { scope: 'selected', windowId: mainId, name: '選取項目' })).count, 2);
    await desk.bringToFront();
    await menu('新增群組');
    await desk.locator('dialog input').fill('閱讀清單');
    await desk.locator('dialog input').press('Enter');
    await desk.locator('.collection').first().filter({ hasText: '閱讀清單' }).waitFor();
    await desk.locator('.saved').first().dragTo(desk.locator('.collection').first());
    await wait(async () => (await get()).groups[0].tabs.length === 1);
    await desk.locator('.collection input[type=checkbox]').nth(0).check();
    await desk.locator('.collection input[type=checkbox]').nth(1).check();
    await menu('合併');
    await menu('確認合併');
    await wait(async () => (await get()).groups[0].tabs.length === 2);
    await desk.waitForTimeout(120);
    await shot(desk, 'populated');
    await desk.emulateMedia({ colorScheme: 'dark' });
    await desk.setViewportSize({ width: 360, height: 680 });
    await desk.waitForTimeout(220);
    await shot(desk, 'narrow');
    const noOverflow = () => desk.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    assert.ok(await noOverflow());
    await desk.setViewportSize({ width: 1190, height: 800 });
    await shot(desk, 'dark');
    const pp = await ctx.newPage();
    await pp.setViewportSize({ width: 392, height: 555 });
    await pp.goto(ext + '/popup.html');
    await pp.locator('.bundle').first().waitFor();
    await pp.locator('input[type=search]').fill('docs.example');
    assert.ok((await pp.locator('.site').count()) >= 2);
    await pp.locator('input[type=search]').fill('');
    await shot(pp, 'recent');
    await pp.close();
    console.log(
      'PASS save/close, selected tabs, exclusions, pinned tabs, native group restore, lock, undo, folder and tab drag, merge, popup search',
    );

    const player = await ctx.newPage();
    await player.goto(yt + '/watch?v=00000000001');
    const host = player.locator('#toolbox-video-notes');
    await host.waitFor();
    const frame = player.frames().find((f) => f.url() === ext + '/note.html');
    assert.ok(frame);
    const area = frame.locator('textarea');
    await by(frame, '影片筆記').click();
    await area.fill('第一部影片的筆記\n換行測試');
    await frame.getByText('已儲存').waitFor();
    await by(frame, 'A+').click();
    await wait(async () => (await send('list')).settings.font === 20);
    assert.equal(await area.evaluate((t) => getComputedStyle(t).fontSize), '20px');
    const switchVideo = async (id) => {
      await player.evaluate((id) => {
        history.pushState({}, '', '/watch?v=' + id);
        document.title = 'Video ' + id + ' - YouTube';
        window.dispatchEvent(new Event('yt-navigate-finish'));
      }, id);
    };
    await switchVideo('00000000002');
    await area.waitFor({ state: 'hidden' });
    await by(frame, '展開筆記').click();
    assert.equal(await area.inputValue(), '');
    await area.fill('第二部');
    await wait(async () => (await send('notes')).length === 2);
    await switchVideo('00000000001');
    await wait(async () => (await area.inputValue()).startsWith('第一部'));
    await wait(async () => (await host.boundingBox())?.height > 150);
    await area.waitFor();
    await player.locator('#movie_player').evaluate((e) => e.classList.add('ytp-live'));
    await host.waitFor({ state: 'hidden' });
    await player.locator('#movie_player').evaluate((e) => e.classList.remove('ytp-live'));
    await host.waitFor();
    await by(frame, '收合筆記').click();
    await wait(async () => !(await send('notes')).find((n) => n.videoId === '00000000001').open);
    await by(frame, '展開筆記').click();
    await wait(async () => (await send('notes')).find((n) => n.videoId === '00000000001').open);
    await player.reload();
    await host.waitFor();
    await player.waitForTimeout(280);
    const next = player.frames().find((f) => f.url() === ext + '/note.html');
    await next.locator('textarea').waitFor();
    assert.equal(await next.locator('textarea').inputValue(), '第一部影片的筆記\n換行測試');
    assert.ok(await next.evaluate(() => document.documentElement.hasAttribute('dark')));
    await assert.rejects(next.evaluate(() => call('list')));
    const stored = await worker.evaluate(() => chrome.storage.local.get(null));
    assert.ok(
      !JSON.stringify(stored).includes('換行測試') && !JSON.stringify(stored).includes('docs.example'),
    );
    await desk.bringToFront();
    await menu('影片筆記');
    await desk.locator('.noteCard').first().waitFor();
    await desk.locator('input[type=search]').fill('換行');
    assert.equal(await desk.locator('.noteCard').count(), 1);
    await menu('編輯筆記');
    await desk.locator('dialog textarea').fill('由管理頁更新');
    await desk.locator('dialog button.primary').click();
    await wait(async () => (await next.locator('textarea').inputValue()) === '由管理頁更新');
    await desk.locator('input[type=search]').fill('');
    await desk.getByText('由管理頁更新', { exact: true }).waitFor();
    await shot(desk, 'notes');
    await menu('匯入與備份');
    const fixture = async (raw) => {
      await desk.locator('input[type=file]').setInputFiles({
        name: 'example.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(raw)),
      });
      await by(desk, '確認匯入').waitFor();
    };
    const noteFile = {
      ...(await send('export', { kind: 'notes' })),
      notes: [
        { videoId: '00000000001', text: '舊筆記', updatedAt: 23456 },
        { videoId: '00000000003', text: '匯入的內容', updatedAt: 34567 },
      ],
    };
    await fixture(noteFile);
    assert.equal((await send('notes')).length, 2);
    await menu('確認匯入');
    await desk.getByText('已完成匯入').waitFor();
    const merged = await send('notes');
    assert.equal(merged.length, 3);
    assert.equal(merged.find((n) => n.videoId === '00000000001').text, '由管理頁更新');
    const tabFile = {
      ...(await send('export', { kind: 'tabs' })),
      tabs: {
        folders: [{ name: '原始分類', id: 'a' }],
        groups: [
          {
            name: '舊分頁',
            id: 'b',
            folderId: 'a',
            nativeGroups: [],
            locked: true,
            color: 'red',
            tabs: [{ url: 'https://docs.example/old', title: '舊網頁', pinned: true }],
          },
        ],
      },
    };
    await fixture(tabFile);
    await menu('確認匯入');
    await desk.getByText('已完成匯入').waitFor();
    const all = await send('export', { kind: 'all' });
    assert.equal(all.subscriptions.groups[0].name, '原本的訂閱');
    assert.equal(all.tabs.groups.at(-1).folderId, all.tabs.folders.at(-1).id);
    assert.equal(all.notes.length, 3);
    assert.deepEqual(all.settings.exclude, ['keep.example']);
    const download = desk.waitForEvent('download');
    await menu('匯出 JSON');
    const f = await download;
    const downloaded = JSON.parse(require('node:fs').readFileSync(await f.path(), 'utf8'));
    assert.deepEqual(downloaded.tabs.groups, all.tabs.groups);
    assert.ok(downloaded.tabs.groups.some((g) => g.tabs.some((t) => t.url === article)));
    assert.deepEqual(downloaded.notes, all.notes);
    assert.deepEqual(downloaded.subscriptions, all.subscriptions);
    assert.ok(!JSON.stringify(downloaded).includes('未送出的測試草稿'));
    const subscriptions = await send('export', { kind: 'subscriptions' });
    assert.deepEqual(subscriptions.subscriptions, all.subscriptions);
    for (const key of ['tabs', 'notes', 'settings']) assert.ok(!(key in subscriptions));
    console.log(
      'PASS full JSON includes URL parameters, notes and groups, subscription export excludes tabs and notes',
    );
    await fixture(all);
    await shot(desk, 'backup');
    await desk.locator('select[aria-label=匯入方式]').selectOption('replace');
    await desk.locator('input[type=checkbox]').check();
    desk.once('dialog', (d) => d.accept());
    await menu('確認匯入');
    await desk.getByText('已完成匯入').waitFor();
    assert.equal((await get()).groups.length, all.tabs.groups.length);
    assert.equal((await send('notes')).length, 3);
    await assert.rejects(
      send('import', {
        raw: { ...noteFile, notes: [noteFile.notes[0], noteFile.notes[0]] },
        mode: 'replace',
      }),
    );
    await assert.rejects(
      send('import', {
        raw: { format: 'youtube-video-notes', version: 1, notes: [] },
        mode: 'replace',
      }),
    );
    assert.equal((await send('notes')).length, 3);
    const original = await send('export', { kind: 'all' });
    const invalid = structuredClone(original);
    invalid.tabs.groups[0].tabs.push({ url: 'not a URL' });
    invalid.notes = [];
    invalid.subscriptions.groups = [];
    await assert.rejects(send('import', { raw: invalid, mode: 'replace' }), /無效項目/);
    const unchanged = await send('export', { kind: 'all' });
    for (const part of ['tabs', 'notes', 'subscriptions', 'settings', 'sidebar'])
      assert.deepEqual(unchanged[part], original[part]);
    console.log('PASS rejected replacement preserves all five backup sections');
    await worker.evaluate(() => {
      self.lookups = [];
      self.fetch = async (url, init) => {
        const req = new Request(url, init);
        self.lookups.push([req.url, req.method, req.credentials, req.body === null, [...req.headers]]);
        return Response.json({ title: '補回的影片標題' });
      };
    });
    await menu('影片筆記');
    await desk.getByText('補回的影片標題', { exact: true }).waitFor();
    const found = (await send('notes')).find((n) => n.videoId === '00000000003');
    assert.equal(found.title, '補回的影片標題');
    assert.equal(found.updatedAt, 34567);
    assert.equal(found.text, '匯入的內容');
    await menu('分頁管理');
    await menu('影片筆記');
    await desk.getByText('補回的影片標題', { exact: true }).waitFor();
    const lookup = new URL('/oembed', yt);
    lookup.searchParams.set('format', 'json');
    lookup.searchParams.set('url', yt + '/watch?v=00000000003');
    assert.deepEqual(await worker.evaluate(() => self.lookups), [[lookup.href, 'GET', 'omit', true, []]]);
    console.log('PASS title lookup uses video URL and format without credentials, body or custom headers');
    await desk.getByRole('button', { name: '刪除筆記' }).last().click();
    await menu('確認刪除');
    await wait(async () => (await send('notes')).length === 2);
    // Delay two title responses while a user edits one note and removes the other.
    await worker.evaluate(() => {
      self.fetch = async (url) => {
        const request = new URL(url);
        if (request.pathname === '/watch') {
          const videoId = request.searchParams.get('v');
          return new Response(
            JSON.stringify({
              videoDetails: {
                videoId: videoId === '00000000006' ? 'wrong' : videoId,
                title: '標題 "測試"',
              },
            }),
          );
        }
        await new Promise((resolve) => {
          self.finishLookup = resolve;
        });
        return new Response(null, { status: 404 });
      };
    });
    const samples = ['00000000004', '00000000005', '00000000006'].map((videoId, i) => ({
      videoId,
      text: '暫存',
      updatedAt: 300 - i,
    }));
    await send('import', { raw: { ...noteFile, notes: samples }, mode: 'merge' });
    await send('titles');
    async function releaseLookup() {
      await wait(() => worker.evaluate(() => !!self.finishLookup));
      await worker.evaluate(() => {
        const run = self.finishLookup;
        self.finishLookup = null;
        run();
      });
    }
    await wait(() => worker.evaluate(() => !!self.finishLookup));
    await send('write', { note: { ...samples[0], text: '新內容' }, expected: 300 });
    await send('write', { note: { ...samples[1], text: '' }, expected: 299 });
    for (const sample of samples) await releaseLookup();
    await wait(() => worker.evaluate(() => !titleJob));
    const checked = await send('notes');
    const edited = checked.find((n) => n.videoId === samples[0].videoId);
    assert.equal(edited.title, '標題 "測試"');
    assert.equal(edited.text, '新內容');
    assert.ok(!checked.some((n) => n.videoId === samples[1].videoId));
    const unavailable = checked.find((n) => n.videoId === samples[2].videoId);
    assert.equal(unavailable.title, '');
    assert.equal(unavailable.text, '暫存');
    for (const note of [edited, unavailable])
      await send('write', { note: { ...note, text: '' }, expected: note.updatedAt });
    console.log('PASS video ID validation, title lookup during edits and deletion, unavailable videos');
    for (const page of ['設定', '匯入與備份', '影片筆記', '分頁管理']) {
      await desk.setViewportSize({ width: 360, height: 660 });
      await menu(page);
      await desk.waitForTimeout(160);
      assert.ok(await noOverflow(), page);
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS video changes, persisted edits, isolation, live/replay, font size, library search/edit/delete, previews, toolbox imports, full backup download and restore, responsive layout',
    );

    await desk.setViewportSize({ width: 1180, height: 960 });
    await menu('設定');
    const toggle = async (name, value) => {
      const control = desk.getByRole('switch', { name, exact: true });
      await control.setChecked(value);
      await wait(async () => (await control.isEnabled()) && (await control.isChecked()) === value);
    };
    const side = player.locator('my-subs-side');
    await side.waitFor();
    await shot(desk, 'features');
    const beforeOff = await send('export', { kind: 'all' });
    await toggle('YouTube 訂閱管理', false);
    await side.waitFor({ state: 'detached' });
    assert.equal(await player.locator('my-subs-panel').count(), 0);
    assert.ok(await host.isVisible());
    await assert.rejects(send('subscriptions'));
    await toggle('YouTube 影片筆記', false);
    await host.waitFor({ state: 'detached' });
    await toggle('分頁管理', false);
    await assert.rejects(send('capture', { scope: 'all' }));
    assert.deepEqual(await desk.locator('nav button').allTextContents(), ['匯入與備份', '設定']);
    const disabled = await send('export', { kind: 'all' });
    assert.deepEqual(disabled.settings.features, { tabs: false, subscriptions: false, notes: false });
    for (const part of ['notes', 'tabs', 'subscriptions']) assert.deepEqual(disabled[part], beforeOff[part]);
    const offPopup = await ctx.newPage();
    await offPopup.goto(ext + '/popup.html');
    await offPopup.getByText(/所有功能已關閉/).waitFor();
    assert.equal(await offPopup.locator('.pick:visible,nav button:visible').count(), 0);
    await offPopup.close();
    await player.reload();
    await player.waitForTimeout(300);
    assert.equal(await player.locator('my-subs-side,#toolbox-video-notes').count(), 0);
    await desk.reload();
    await toggle('YouTube 訂閱管理', true);
    await side.waitFor();
    assert.equal(await host.count(), 0);
    await toggle('YouTube 影片筆記', true);
    await host.waitFor();
    await toggle('分頁管理', true);
    await wait(async () => player.frames().some((f) => f.url() === ext + '/note.html'));
    const restored = player.frames().find((f) => f.url() === ext + '/note.html');
    await restored.locator('textarea').waitFor();
    assert.equal(await restored.locator('textarea').inputValue(), '由管理頁更新');
    await toggle('YouTube 訂閱管理', false);
    await toggle('YouTube 訂閱管理', true);
    await side.waitFor();
    assert.equal(await side.count(), 1);
    assert.equal(await player.locator('my-subs-panel').count(), 1);
    assert.deepEqual(errors, []);
    console.log(
      'PASS title backfill, cached titles, live switches, native sidebar, disabled popup, reactivation and persistence',
    );
    await send('settings', { settings: { close: true } });
    const popupTarget = await ctx.newPage();
    await popupTarget.goto('https://docs.example/toolbar');
    await popupTarget.bringToFront();
    await worker.evaluate(() => chrome.action.openPopup());
    await desk.waitForFunction(() =>
      chrome.extension.getViews({ type: 'popup' })[0]?.document.querySelector('.pick button'),
    );
    await desk.evaluate(() => {
      const view = chrome.extension.getViews({ type: 'popup' })[0];
      view.document.querySelector('input').value = '工具列實測';
      view.document.querySelector('.pick button').click();
    });
    await wait(async () => popupTarget.isClosed() && (await get()).groups[0].name === '工具列實測');
    console.log('PASS active tab saved and closed from the Brave toolbar popup');
  } finally {
    await ctx.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
