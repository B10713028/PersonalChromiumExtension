(async () => {
  const name = input('群組名稱（選填）');
  name.maxLength = 200;
  const { field, holder } = searchBox('搜尋群組、標題或網址');
  const hint = dim(''),
    recent = el('div', 'recent'),
    caption = row();
  const nav = el('nav', 'bar');
  for (const [key, label, glyph] of [
    ['tabs', '分頁管理', 'tabs'],
    ['subscriptions', '訂閱管理', 'channels'],
    ['notes', '影片筆記', 'note'],
  ]) {
    nav.append(
      btn(
        label,
        async () => {
          await visit(key);
          window.close();
        },
        glyph,
      ),
    );
  }
  const actions = el('div', 'pick');
  let state;
  async function capture(scope) {
    for (const b of actions.children) b.disabled = true;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const result = await call('capture', {
        scope,
        tabId: tab.id,
        windowId: tab.windowId,
        name: name.value,
      });
      name.value = '';
      tell(
        '已儲存 ' +
          result.count +
          ' 個分頁' +
          (result.skipped ? '，略過 ' + result.skipped + ' 個' : '') +
          (result.left ? '，保留開啟 ' + result.left + ' 個' : ''),
      );
      await reload();
    } finally {
      for (const b of actions.children) b.disabled = false;
    }
  }
  for (const [key, label] of [
    ['one', '目前分頁'],
    ['selected', '選取分頁'],
    ['all', '全部分頁'],
  ]) {
    actions.append(btn(label, () => capture(key), null, key === 'one' ? 'primary' : ''));
  }
  const title = brand();
  title.append(
    el('span', 'grow'),
    tool('匯入與備份', () => visit('backup'), 'export'),
    tool('設定', () => visit('settings'), 'settings'),
  );
  document.body.append(
    title,
    stack(row(el('strong', 'grow', '儲存分頁'), hint), name, actions),
    el('hr'),
    holder,
    caption,
    recent,
    nav,
  );
  function show() {
    const { book, settings } = state;
    hint.textContent = settings.close ? '儲存後關閉分頁' : '儲存後保留分頁';
    caption.replaceChildren(el('strong', 'grow', field.value ? '搜尋結果' : '最近收藏'));
    if (state.undo) caption.append(undoControl(state));
    recent.replaceChildren();
    for (const g of [...book.groups].sort((a, b) => b.createdAt - a.createdAt)) {
      const hit = g.tabs.filter((t) => matches(field.value, t.title, t.url));
      if (!matches(field.value, g.name) && !hit.length) continue;
      const open = btn('', () => visit('tabs/' + g.id), null, 'bundle grow');
      open.append(
        icon(g.locked ? 'lock' : 'groups'),
        el('span', 'clip', g.name),
        dim(g.tabs.length + ' 頁 · ' + stamp(g.createdAt)),
      );
      const launch = tool('還原 ' + g.name, () => restore(g, book), 'open');
      launch.disabled = !g.tabs.length;
      recent.append(row(open, launch));
      if (field.value) for (const t of hit.slice(0, 5)) recent.append(tabButton(g, t, book));
      if (!field.value && recent.childElementCount >= 6) break;
    }
    if (!recent.children.length)
      recent.append(el('p', 'placeholder', field.value ? '找不到符合的分頁' : '儲存後，就能從這裡快速還原'));
  }
  async function reload() {
    state = await call('list');
    show();
  }
  field.oninput = () => {
    if (state) show();
  };
  name.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.repeat) actions.firstChild.click();
  };
  chrome.runtime.onMessage.addListener((m) => {
    if (m.type === 'kit.changed') reload();
  });
  await reload();
})();
