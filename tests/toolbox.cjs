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
          body: '<title>Research ' + url.pathname + '</title><main>test</main>',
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
    await desk.locator('input[type=checkbox]').nth(1).check();
    await menu('儲存設定');
    await wait(async () => (await send('list')).settings.skipPinned);
    const mainId = await desk.evaluate(async () => (await chrome.windows.getCurrent()).id);
    const ids = await desk.evaluate(async () => {
      const create = await chrome.windows.create({
        url: [
          'https://docs.example/a',
          'https://docs.example/b',
          'https://keep.example/c',
          'https://pin.example/d',
        ],
      });
      const tabs = await chrome.tabs.query({ windowId: create.id });
      const groupId = await chrome.tabs.group({
        tabIds: tabs.slice(0, 2).map((t) => t.id),
        createProperties: { windowId: create.id },
      });
      await chrome.tabGroups.update(groupId, { title: 'Project', color: 'blue' });
      await chrome.tabs.update(tabs[3].id, { pinned: true });
      return { windowId: create.id, tabId: tabs[0].id };
    });
    const windowTabs = () => desk.evaluate((w) => chrome.tabs.query({ windowId: w }), ids.windowId);
    await wait(async () => (await windowTabs()).every((t) => t.url.startsWith('https:') && !t.pendingUrl));
    const captured = await send('capture', { ...ids, scope: 'all', name: '研究資料' });
    assert.equal(captured.count, 2);
    assert.equal(captured.skipped, 2);
    assert.equal((await windowTabs()).length, 2);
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
    const result = await send('restore', { id: g.id, rev: before.rev, windowId: mainId, target: 'new' });
    assert.deepEqual(result, { opened: 2, failed: 0, warnings: 0 });
    assert.equal((await get()).groups.length, 1);
    const nativeGroups = await desk.evaluate(() => chrome.tabGroups.query({ title: 'Project' }));
    assert.ok(nativeGroups.some((n) => n.color === 'blue'));
    await desk.bringToFront();
    await desk.locator('button[title="解除鎖定"]').click();
    await wait(async () => !(await get()).groups[0].locked);
    await menu('還原');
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
    assert.deepEqual(
      JSON.parse(require('node:fs').readFileSync(await f.path(), 'utf8')).tabs.groups,
      all.tabs.groups,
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
    await menu('影片筆記');
    await desk.getByRole('button', { name: '刪除筆記' }).last().click();
    await menu('確認刪除');
    await wait(async () => (await send('notes')).length === 2);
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
