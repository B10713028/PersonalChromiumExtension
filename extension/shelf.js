// Browser operations run in the worker, so closing a popup cannot interrupt a save.
const Shelf = (() => {
  const blank = new Set(['brave://newtab/', 'chrome://newtab/', 'chrome://new-tab-page/', 'edge://newtab/']);
  const disposable = (t) =>
    [t.url, t.pendingUrl]
      .filter(Boolean)
      .every((s) => blank.has(s) || s.split('#')[0] === chrome.runtime.getURL('desk.html')) && !!t.url;
  const filePermission = () => new Promise((resolve) => chrome.extension.isAllowedFileSchemeAccess(resolve));
  async function capture({ scope, windowId, tabId, name, groupId }) {
    const { book, settings } = await Vault.list();
    Kit.requireValue(
      Number.isInteger(windowId) && windowId >= 0 && ['one', 'selected', 'all'].includes(scope),
      '找不到原來的視窗。',
    );
    const all = scope === 'all',
      selected = scope === 'selected';
    const source = await chrome.tabs.query({ windowId });
    const chosen = source.filter((t) => all || (selected ? t.highlighted : t.id === tabId));
    const files = await filePermission();
    const g = groupId ? Kit.find(book.groups, groupId) : Kit.group(name);
    const native = new Map(),
      saved = new Map();
    let skipped = 0;
    for (const t of chosen) {
      if (all && disposable(t)) continue;
      const url = Kit.safeURL(t.url);
      if (
        t.incognito ||
        !url ||
        (all && settings.skipPinned && t.pinned) ||
        (!files && url.startsWith('file:')) ||
        Kit.excluded(url, settings) ||
        (t.pendingUrl && t.url !== t.pendingUrl)
      ) {
        skipped++;
        continue;
      }
      if (all && t.groupId >= 0 && !native.has(t.groupId)) {
        const info = await chrome.tabGroups.get(t.groupId).catch(() => null);
        if (info) {
          const key = 'g' + g.nativeGroups.length;
          native.set(t.groupId, key);
          g.nativeGroups.push({
            key,
            title: Kit.clean(info.title),
            color: info.color,
            collapsed: info.collapsed,
          });
        }
      }
      g.tabs.push({
        id: crypto.randomUUID(),
        title: Kit.clean(t.title, 1024) || url,
        url,
        pinned: !!t.pinned,
        nativeGroupKey: native.get(t.groupId) || null,
        savedAt: Date.now(),
      });
      saved.set(t.id, t.url);
    }
    Kit.requireValue(saved.size, '沒有可儲存的分頁，請檢查排除網站及分頁類型。');
    if (!groupId) book.groups.unshift(g);
    await Vault.commit(book);
    let left = 0;
    if (settings.close) {
      const current = await chrome.tabs.query({ windowId });
      const closing = current.filter(
        (t) =>
          saved.has(t.id) &&
          t.url === saved.get(t.id) &&
          (!t.pendingUrl || t.pendingUrl === t.url) &&
          !t.incognito &&
          !(all && settings.skipPinned && t.pinned),
      );
      const ids = closing.map((t) => t.id);
      left = saved.size - ids.length;
      if (all && !skipped && !left && current.every((t) => saved.has(t.id) || disposable(t))) {
        for (const t of current) if (!saved.has(t.id) && !(settings.skipPinned && t.pinned)) ids.push(t.id);
      }
      if (ids.length) {
        await Promise.race([
          chrome.tabs.remove(ids).catch(() => {}),
          new Promise((r) => setTimeout(r, 1800)),
        ]);
        const remaining = await chrome.tabs.query({ windowId }).catch(() => []);
        left = remaining.filter((t) => saved.has(t.id)).length;
      }
    }
    return { count: saved.size, skipped, left };
  }
  async function restore({ id, tab, windowId, target, confirmed, rev }) {
    const { book, settings } = await Vault.list();
    Kit.requireValue(rev === book.rev, '收藏已更新，請重新選擇。');
    const group = Kit.find(book.groups, id);
    const chosen = tab ? [Kit.find(group.tabs, tab)] : group.tabs;
    Kit.requireValue(chosen.length, '這個群組還沒有分頁。');
    Kit.requireValue(chosen.length <= 50 || confirmed, '請確認大量開啟分頁。');
    const files = await filePermission();
    const opened = new Set(),
      clusters = new Map();
    let newWindow = !tab && (target || settings.target) === 'new',
      warnings = 0;
    if (!newWindow) {
      const w = await chrome.windows.get(windowId);
      Kit.requireValue(!w.incognito, '請在一般視窗中還原。');
    }
    for (const item of chosen) {
      const url = Kit.safeURL(item.url);
      if (!url || (!files && url.startsWith('file:'))) continue;
      try {
        let t;
        if (newWindow) {
          const win = await chrome.windows.create({ url, incognito: false });
          windowId = win.id;
          newWindow = false;
          t = win.tabs?.[0] || (await chrome.tabs.query({ windowId }))[0];
          if (item.pinned) await chrome.tabs.update(t.id, { pinned: true });
        } else t = await chrome.tabs.create({ windowId, url, active: !!tab, pinned: item.pinned });
        if (!Number.isInteger(t?.id)) continue;
        opened.add(item.id);
        if (!tab && item.nativeGroupKey && !item.pinned) {
          if (!clusters.has(item.nativeGroupKey)) clusters.set(item.nativeGroupKey, []);
          clusters.get(item.nativeGroupKey).push(t.id);
        }
      } catch {
        /* Keep tabs which could not be opened in storage. */
      }
    }
    for (const [key, tabIds] of clusters) {
      const meta = group.nativeGroups.find((g) => g.key === key);
      if (!meta) continue;
      try {
        const gid = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
        await chrome.tabGroups.update(gid, {
          title: meta.title,
          color: meta.color,
          collapsed: meta.collapsed,
        });
      } catch {
        warnings++;
      }
    }
    Kit.requireValue(opened.size, '分頁無法開啟，原有收藏已保留。');
    if (!tab && !group.locked && !warnings) {
      const before = structuredClone(book);
      group.tabs = group.tabs.filter((t) => !opened.has(t.id));
      if (!group.tabs.length) book.groups = book.groups.filter((g) => g !== group);
      await Vault.commit(book, before, '還原前的收藏');
    }
    return { opened: opened.size, failed: chosen.length - opened.size, warnings };
  }
  return { capture, restore };
})();
