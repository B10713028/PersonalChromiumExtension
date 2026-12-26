// All toolbox mutations are ordered, including saves started by a context menu.
let sequence = Promise.resolve();
function ordered(task) {
  const result = sequence.then(task);
  sequence = result.catch(() => {});
  return result;
}
function videoAt(tab) {
  if (!tab?.url) return '';
  const u = new URL(tab.url);
  if (u.origin !== 'https://www.youtube.com') return '';
  const id = u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.match(/^\/live\/([^/]+)$/)?.[1];
  return SubCore.videoId.test(id) ? id : '';
}
async function menus() {
  const { book, features } = await Vault.list();
  await new Promise((resolve) => chrome.contextMenus.removeAll(resolve));
  if (!features.tabs) return;
  const contexts = ['page', 'action'];
  for (const [id, title] of Object.entries({
    one: '儲存目前分頁',
    selected: '儲存選取的分頁',
    all: '儲存這個視窗的全部分頁',
  })) {
    chrome.contextMenus.create({ id, title, contexts });
  }
  if (book.groups.length) {
    chrome.contextMenus.create({ id: 'add', title: '將目前分頁加入群組', contexts });
    for (const g of book.groups)
      chrome.contextMenus.create({
        id: 'add:' + g.id,
        title: g.name.replaceAll('%', '％'),
        parentId: 'add',
        contexts,
      });
  }
}
let clearBadge;
function badge(text, problem = false) {
  clearTimeout(clearBadge);
  chrome.action.setBadgeBackgroundColor({ color: problem ? '#995300' : '#bd243b' });
  chrome.action.setBadgeText({ text });
  clearBadge = setTimeout(() => chrome.action.setBadgeText({ text: '' }), 3000);
}
async function command(m, sender) {
  const source = sender.url?.split(/[?#]/)[0];
  const panel = source === chrome.runtime.getURL('note.html');
  const desk = source === chrome.runtime.getURL('desk.html');
  const popup = source === chrome.runtime.getURL('popup.html');
  const ok = Kit.requireValue;
  ok(sender.id === chrome.runtime.id && !sender.tab?.incognito && (desk || popup || panel), '來源不符');
  if (panel || ['write', 'titles'].includes(m.action)) ok((await Vault.features()).notes, '影片筆記已關閉');
  if (['capture', 'restore', 'change'].includes(m.action))
    ok((await Vault.features()).tabs, '分頁管理已關閉');
  if (panel) {
    const id = videoAt(sender.tab);
    ok(id && sender.frameId > 0, '請在影片頁面使用筆記');
    if (m.action === 'current') {
      return {
        id,
        tab: sender.tab.id,
        title: tabTitle(sender.tab.title),
        ...(await Vault.panel(id)),
      };
    }
    if (m.action === 'expand' && id === m.videoId) return Vault.expand(id, m.open === true);
    if (m.action === 'font') return (await Vault.settings({ font: m.font })).font;
    ok(m.action === 'write' && m.note.videoId === id, '影片已切換，請檢查上一部影片的筆記。');
    return Vault.saveNote(m.note);
  }
  ok(!sender.frameId, '請在獨立視窗使用管理功能');
  switch (m.action) {
    case 'list':
      return Vault.list();
    case 'capture': {
      const result = await Shelf.capture(m);
      badge(
        '+' + result.count + (result.skipped || result.left ? '!' : ''),
        !!(result.skipped || result.left),
      );
      await menus();
      return result;
    }
    case 'restore': {
      const result = await Shelf.restore(m);
      await menus();
      return result;
    }
    case 'change':
      await Vault.change(m.op, m.rev);
      await menus();
      return;
    case 'settings':
      return Vault.settings(m.settings);
    case 'feature': {
      const features = await Vault.features();
      ok(Object.hasOwn(features, m.key) && typeof m.enabled === 'boolean');
      features[m.key] = m.enabled;
      await chrome.storage.local.set({ features });
      if (m.key === 'tabs') await menus();
      return features;
    }
    case 'titles':
      refreshTitles();
      return;
    case 'notes':
      return Vault.notes();
    case 'write': {
      const old = await Vault.getNote(m.note.videoId);
      ok(old?.updatedAt === m.expected, '筆記已在其他分頁變更，請重新開啟編輯。');
      return Vault.saveNote({ ...m.note, open: old?.open });
    }
    case 'export':
      return Vault.exportData(m.kind);
    case 'import':
      await Vault.importData(m.raw, m.mode, m.includePrefs);
      await menus();
      return;
    case 'subscriptions': {
      ok((await Vault.features()).subscriptions, '訂閱管理已關閉');
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (active?.url?.startsWith('https://www.youtube.com/')) {
        try {
          if (
            await chrome.tabs.sendMessage(active.id, { type: 'manage', section: m.section }, { frameId: 0 })
          )
            return;
        } catch {}
      }
      await chrome.tabs.create({
        url: 'https://www.youtube.com/#my-subs/' + (m.section === 'settings' ? 'settings' : 'manage'),
      });
      return;
    }
    default:
      throw Error('無法辨識操作');
  }
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg?.type !== 'kit') return;
  ordered(() => command(msg, sender)).then(
    (value) => respond({ value }),
    (e) => respond({ error: e.message || '操作失敗' }),
  );
  return true;
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || tab.incognito) return;
  const [scope, groupId] = String(info.menuItemId).split(':');
  ordered(async () => {
    if (!(await Vault.features()).tabs) return;
    const result = await Shelf.capture({
      scope: groupId ? 'one' : scope,
      groupId,
      windowId: tab.windowId,
      tabId: tab.id,
    });
    const warn = result.skipped || result.left;
    badge('+' + result.count + (warn ? '!' : ''), !!warn);
    await menus();
  }).catch(() => badge('!', true));
});
chrome.runtime.onInstalled.addListener(() => {
  ordered(menus);
  refreshTitles();
});
chrome.runtime.onStartup.addListener(() => {
  chrome.action.setBadgeText({ text: '' });
  ordered(Vault.clearUndo);
  ordered(menus);
});
const logo = new OffscreenCanvas(64, 64);
const pen = logo.getContext('2d');
function rounded(x, y, w, h, r, fill) {
  pen.fillStyle = fill;
  pen.beginPath();
  pen.roundRect(x, y, w, h, r);
  pen.fill();
}
rounded(0, 0, 64, 64, 15, '#cd263a');
rounded(13, 15, 16, 16, 4, 'white');
rounded(35, 15, 16, 16, 4, 'white');
rounded(13, 37, 38, 12, 4, 'white');
chrome.action.setIcon({ imageData: pen.getImageData(0, 0, 64, 64) });
