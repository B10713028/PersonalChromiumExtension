(() => {
  const main = el('main', 'workspace');
  const nav = el('nav', 'bar');
  const pages = {
    tabs: ['分頁管理', 'tabs'],
    subscriptions: ['訂閱管理', 'channels'],
    notes: ['影片筆記', 'note'],
    backup: ['匯入與備份', 'export'],
    settings: ['設定', 'settings'],
  };
  const selected = new Set(),
    folded = new Set(),
    closedFolders = new Set();
  let state,
    folder = '*',
    query = '',
    drag,
    section,
    revision = 0;
  const change = (op) => call('change', { op, rev: state.book.rev });
  const empty = (key, title, tip) => el('div', 'vacant', icon(key), el('h3', '', title), dim(tip));
  const counter = (n, label) => el('span', 'counter', n + ' ' + label);
  function named(title, name, run) {
    const field = input('名稱', name);
    field.required = true;
    field.maxLength = 200;
    box(title, field, '儲存', () => run(field.value));
    field.select();
  }
  function dropping(node, types, run) {
    node.addEventListener('dragover', (e) => {
      if (!drag || !types.includes(drag.type)) return;
      e.preventDefault();
      e.stopPropagation();
      node.classList.add('drop');
    });
    node.addEventListener('dragleave', () => node.classList.remove('drop'));
    node.addEventListener('drop', (e) => {
      if (!drag || !types.includes(drag.type)) return;
      e.preventDefault();
      e.stopPropagation();
      node.classList.remove('drop');
      const data = drag;
      drag = null;
      const rect = node.getBoundingClientRect();
      run(data, e.clientY > rect.top + rect.height / 2);
    });
  }
  function draggable(node, info) {
    node.draggable = true;
    node.ondragstart = (e) => {
      e.stopPropagation();
      drag = info;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('application/x-toolbox', '1');
    };
    node.ondragend = () => {
      drag = null;
      document.querySelectorAll('.drop').forEach((n) => n.classList.remove('drop'));
    };
  }
  function folderChoices() {
    return Object.fromEntries([['', '未分類'], ...state.book.folders.map((f) => [f.id, f.name])]);
  }
  function filing() {
    const { groups, folders } = state.book;
    const rail = el('aside', 'filing stack');
    const choose = (id, name, glyph, count) => {
      const b = btn(
        '',
        () => {
          folder = id;
          query = '';
          selected.clear();
          shelf();
        },
        glyph,
        'folder grow' + (id === folder ? ' current' : ''),
      );
      b.append(el('span', 'clip grow', name), dim(count));
      b.title = name;
      if (id !== '*') dropping(b, ['group'], (d) => change({ kind: 'move', id: d.id, folderId: id }));
      return b;
    };
    rail.append(
      choose('*', '全部收藏', 'tabs', groups.length),
      choose(null, '未分類', 'groups', groups.filter((g) => !g.folderId).length),
      el('hr'),
      row(
        el('strong', 'grow', '資料夾'),
        tool('新增資料夾', () => named('新增資料夾', '', (name) => change({ kind: 'folder', name })), 'plus'),
      ),
    );
    for (const f of folders) {
      const items = groups.filter((g) => g.folderId === f.id);
      const toggle = tool(
        '展開或收合 ' + f.name,
        () => {
          if (closedFolders.has(f.id)) closedFolders.delete(f.id);
          else closedFolders.add(f.id);
          rail.replaceWith(filing());
        },
        closedFolders.has(f.id) ? 'right' : 'down',
      );
      const menu = tool(
        '管理資料夾 ' + f.name,
        () => {
          const title = input('名稱', f.name);
          const remove = btn(
            '刪除資料夾',
            () => {
              const contents = checkbox('一併刪除內含的 ' + items.length + ' 個群組', false, () => {});
              dialog.close();
              box(
                '刪除「' + f.name + '」？',
                stack(dim('保留的群組會移到未分類。'), contents),
                '確認刪除',
                () =>
                  change({
                    kind: 'folderDelete',
                    id: f.id,
                    contents: contents.querySelector('input').checked,
                  }),
              );
            },
            'delete',
            'danger',
          );
          const dialog = box('管理資料夾', stack(title, remove), '儲存', () =>
            change({ kind: 'folderName', id: f.id, name: title.value }),
          );
        },
        'dots',
      );
      const line = row(toggle, choose(f.id, f.name, null, items.length), menu);
      draggable(line, { id: f.id, type: 'folder' });
      dropping(line, ['folder', 'group'], (d, after) => {
        if (d.type === 'group') return change({ kind: 'move', id: d.id, folderId: f.id });
        const before = after ? folders[folders.indexOf(f) + 1]?.id : f.id;
        if (d.id !== f.id && d.id !== before) change({ kind: 'folderMove', id: d.id, before });
      });
      rail.append(line);
      if (!closedFolders.has(f.id))
        for (const g of items) {
          const child = btn('', () => jump(g.id), null, 'branch');
          child.append(el('i', 'dot ' + g.color), el('span', 'clip', g.name));
          child.title = g.name;
          rail.append(child);
        }
    }
    return rail;
  }
  function jump(id) {
    const g = state.book.groups.find((g) => g.id === id);
    if (!g) return;
    folder = g.folderId;
    query = '';
    folded.delete(id);
    selected.clear();
    shelf();
    document.getElementById(id)?.scrollIntoView({ block: 'start' });
  }
  function removeGroups(ids) {
    box('刪除 ' + ids.length + ' 個群組？', dim('群組中的分頁也會從收藏移除。'), '刪除', async () => {
      await change({ kind: 'delete', ids });
      selected.clear();
    });
  }
  function details(g) {
    const name = input('群組名稱', g.name);
    name.required = true;
    const colors = picker(Kit.colors, g.color, '顏色');
    const dest = picker(folderChoices(), g.folderId || '', '資料夾');
    const options = stack(
      name,
      row(dim('顏色'), colors, dim('資料夾'), dest),
      btn(
        '移除重複網址',
        async () => {
          await change({ kind: 'dedupe', id: g.id });
          dialog.close();
        },
        'copy',
      ),
      btn(
        '刪除群組',
        () => {
          dialog.close();
          removeGroups([g.id]);
        },
        'delete',
        'danger',
      ),
    );
    const dialog = box('編輯群組', options, '儲存', () =>
      change({ kind: 'update', id: g.id, name: name.value, folderId: dest.value, color: colors.value }),
    );
  }
  function collection(g, items, selection) {
    const { book } = state;
    const card = el('article', 'paper collection');
    card.id = g.id;
    const handle = el('span', 'grip', icon('grip'));
    handle.title = '拖曳排列群組或移入資料夾';
    draggable(handle, { type: 'group', id: g.id });
    const check = input('選取 ' + g.name, '', 'checkbox');
    check.checked = selected.has(g.id);
    check.onchange = () => {
      if (check.checked) selected.add(g.id);
      else selected.delete(g.id);
      selection();
    };
    const name = el('strong', 'clip', g.name);
    name.title = g.name;
    const label = btn(
      '',
      () => {
        if (folded.has(g.id)) folded.delete(g.id);
        else folded.add(g.id);
        card.replaceWith(collection(g, items, selection));
      },
      null,
      'bundle grow',
    );
    label.append(el('i', 'dot ' + g.color), name, dim(g.tabs.length + ' 頁 · ' + stamp(g.createdAt)));
    function launch(key, label, glyph) {
      const button = btn(label, () => restore(g, book, null, key), glyph, 'compact');
      button.disabled = !g.tabs.length;
      button.title = '還原至' + label + (g.locked ? '並保留收藏' : '，已開啟的分頁會移出收藏');
      return button;
    }
    const bar = row(
      handle,
      check,
      label,
      row(launch('current', '目前視窗', 'tabs'), launch('new', '新視窗', 'open')),
      tool(
        g.locked ? '解除鎖定' : '鎖定，還原後保留收藏',
        () => change({ kind: 'lock', id: g.id }),
        g.locked ? 'lock' : 'unlock',
      ),
      tool('編輯 ' + g.name, () => details(g), 'dots'),
    );
    bar.classList.add('collection-head');
    card.append(bar);
    const tabDrop = (d, before) => {
      if (d.tab !== before) change({ kind: 'moveTab', id: d.id, tab: d.tab, to: g.id, before });
    };
    dropping(card, ['tab', 'group'], (d, after) => {
      const before = after ? (book.groups[book.groups.indexOf(g) + 1]?.id ?? null) : g.id;
      if (d.type === 'tab') tabDrop(d);
      else if (d.id !== g.id && d.id !== before)
        change({ kind: 'move', id: d.id, folderId: g.folderId, before });
    });
    if (!folded.has(g.id) || query) {
      if (!items.length) card.append(el('p', 'placeholder', '拖曳分頁到這裡，或用右鍵加入群組'));
      for (const t of items) {
        const native = g.nativeGroups.find((n) => n.key === t.nativeGroupKey);
        const entry = row(el('span', 'grip', icon('grip')), tabButton(g, t, book));
        if (native)
          entry.append(el('small', 'clip chip', el('i', 'dot ' + native.color), native.title || '原生群組'));
        entry.append(
          tool('移除 ' + t.title, () => change({ kind: 'removeTab', id: g.id, tab: t.id }), 'close'),
        );
        entry.classList.add('saved');
        draggable(entry, { type: 'tab', id: g.id, tab: t.id });
        dropping(entry, ['tab'], (d, after) => {
          if (d.tab !== t.id) tabDrop(d, after ? g.tabs[g.tabs.indexOf(t) + 1]?.id : t.id);
        });
        card.append(entry);
      }
    }
    return card;
  }
  function shelf() {
    const { groups, folders } = state.book;
    if (folder && folder !== '*' && !folders.some((f) => f.id === folder)) folder = '*';
    for (const id of selected) if (!groups.some((g) => g.id === id)) selected.delete(id);
    const list = el('div', 'stack'),
      bulk = el('div', 'bar wrap');
    const { holder, field } = searchBox('搜尋群組、網頁標題或網址');
    field.value = query;
    const title = folder === '*' ? '全部收藏' : folderChoices()[folder || ''];
    const add = btn(
      '新增群組',
      () =>
        named('新增分頁群組', '', (name) =>
          change({ kind: 'create', folderId: folder === '*' ? null : folder, name }),
        ),
      'plus',
      'primary',
    );
    const count = dim('');
    function selection() {
      const ids = [...selected];
      bulk.replaceChildren();
      if (ids.length) {
        const merge = btn(
          '合併',
          () =>
            box(
              '合併群組',
              dim('選取的分頁將合併到「' + Kit.find(groups, ids[0]).name + '」。'),
              '確認合併',
              async () => {
                await change({ kind: 'merge', ids });
                selected.clear();
              },
            ),
          'merge',
        );
        merge.disabled = ids.length < 2;
        bulk.append(
          dim('已選取 ' + ids.length + ' 組'),
          merge,
          btn('刪除', () => removeGroups(ids), 'delete', 'danger'),
        );
      }
    }
    function fill() {
      list.replaceChildren();
      let total = 0;
      for (const g of groups) {
        if (folder !== '*' && g.folderId !== folder) continue;
        const hits = matches(query, g.name) ? g.tabs : g.tabs.filter((t) => matches(query, t.title, t.url));
        if (query && !hits.length && !matches(query, g.name)) continue;
        total += hits.length;
        list.append(collection(g, hits, selection));
      }
      selection();
      count.textContent = list.childElementCount + ' 個群組 · ' + total + ' 個分頁';
      if (!list.children.length)
        list.append(
          empty(
            'tabs',
            query ? '找不到符合的分頁' : '還沒有收藏',
            query ? '試試其他關鍵字' : '從瀏覽器工具列或右鍵選單儲存分頁。',
          ),
        );
    }
    field.oninput = () => {
      query = field.value;
      selected.clear();
      fill();
    };
    fill();
    const actions = row(holder, undoControl(state), add);
    actions.classList.add('wrap');
    main.replaceChildren(
      el(
        'div',
        'library',
        filing(),
        el('div', 'stack bodycol', row(el('h1', 'grow', title), count), actions, bulk, list),
      ),
    );
  }

  let refreshNotes, noteTimer;
  async function notebook() {
    let notes = [];
    const count = counter(0, '則');
    const { holder, field } = searchBox('搜尋影片標題、影片 ID 或筆記內容');
    const list = el('div', 'noteList');
    const open = (n) => chrome.tabs.create({ url: 'https://www.youtube.com/watch?v=' + n.videoId });
    function fill() {
      list.replaceChildren();
      for (const n of notes.filter((n) => matches(field.value, n.title, n.videoId, n.text))) {
        const title = n.title || 'YouTube · ' + n.videoId;
        const edit = () => {
          const editor = el('textarea', 'writing');
          editor.value = n.text;
          editor.maxLength = 100000;
          const dialog = box(
            title,
            stack(editor, dim('上次編輯 ' + stamp(n.updatedAt))),
            '儲存',
            async () => {
              Kit.requireValue(editor.value.length, '若要刪除筆記，請使用刪除功能。');
              await call('write', { note: { ...n, text: editor.value }, expected: n.updatedAt });
            },
          );
          dialog.classList.add('wide');
        };
        const remove = () =>
          box('刪除這則筆記？', dim(title), '確認刪除', () =>
            call('write', { note: { ...n, text: '' }, expected: n.updatedAt }),
          );
        const text = btn('', edit, null, 'paper noteCard');
        text.title = title;
        text.append(el('strong', '', title), el('span', 'excerpt', n.text));
        const actions = row(
          dim(stamp(n.updatedAt)),
          el('span', 'grow'),
          tool('前往影片', () => open(n), 'open'),
          tool('編輯筆記', edit, 'edit'),
          tool('刪除筆記', remove, 'delete'),
        );
        list.append(el('article', 'paper entryCard', text, actions));
      }
      if (!list.children.length)
        list.append(
          empty(
            'note',
            field.value ? '找不到符合的筆記' : '還沒有影片筆記',
            '在 YouTube 影片旁展開「影片筆記」就能開始記錄。',
          ),
        );
    }
    field.oninput = fill;
    refreshNotes = async () => {
      notes = await call('notes');
      count.textContent = notes.length + ' 則';
      fill();
    };
    main.replaceChildren(stack(row(el('h1', 'grow', '影片筆記'), count), holder, list));
    await refreshNotes();
    if (notes.some((n) => !n.title) && section === 'notes') await call('titles');
  }
  function settings() {
    const prefs = state.settings;
    const close = checkbox('儲存成功後關閉分頁', prefs.close, () => {});
    const pinned = checkbox('儲存全部分頁時略過釘選分頁', prefs.skipPinned, () => {});
    const target = picker({ current: '目前視窗', new: '新視窗' }, prefs.target, '還原位置');
    const exclude = el('textarea', 'domains');
    exclude.placeholder = 'example.com';
    exclude.value = prefs.exclude.join('\n');
    const size = picker(
      Object.fromEntries(Array.from({ length: 37 }, (_, i) => [12 + i, 12 + i + ' px'])),
      prefs.font,
      '筆記字級',
    );
    const save = async () => {
      const config = {};
      if (state.features.tabs)
        Object.assign(config, {
          close: close.firstChild.checked,
          skipPinned: pinned.firstChild.checked,
          target: target.value,
          exclude: Kit.domains(exclude.value),
        });
      if (state.features.notes) config.font = Number(size.value);
      await call('settings', { settings: config });
      tell('設定已儲存');
    };
    const panels = {
      tabs: el(
        'div',
        'paper pad stack',
        row(icon('tabs'), heading('分頁收藏')),
        close,
        pinned,
        row(el('span', 'grow', '工具列快速還原位置'), target),
        el('label', 'stack', '排除網站', exclude),
        dim('每行一個網域，同時排除其子網域。儲存視窗的最後一頁可能會關閉視窗。'),
      ),
      notes: el(
        'div',
        'paper pad stack',
        row(icon('note'), heading('影片筆記')),
        row(el('span', 'grow', '所有影片的文字大小'), size),
      ),
      subscriptions: el(
        'div',
        'paper pad stack',
        row(
          icon('channels'),
          heading('YouTube 訂閱'),
          btn('側欄設定', () => call('subscriptions', { section: 'settings' }), 'open'),
        ),
      ),
    };
    const switches = el('section', 'paper pad stack', heading('功能管理'));
    const footer = el('footer', 'bar', btn('儲存設定', save, 'check', 'primary'));
    function update(features) {
      for (const [key, panel] of Object.entries(panels)) {
        panel.hidden = !features[key];
        switches.querySelector('[data-key="' + key + '"]').checked = features[key];
      }
      footer.hidden = !features.tabs && !features.notes;
    }
    for (const key of ['tabs', 'subscriptions', 'notes']) {
      const [label, glyph] = pages[key];
      const name = key === 'tabs' ? label : 'YouTube ' + label;
      const toggle = input(name, '', 'checkbox');
      toggle.dataset.key = key;
      toggle.setAttribute('role', 'switch');
      toggle.onchange = async () => {
        toggle.disabled = true;
        try {
          update(await call('feature', { key, enabled: toggle.checked }));
        } catch (error) {
          update(state.features);
          tell(error.message);
        } finally {
          toggle.disabled = false;
        }
      };
      switches.append(el('label', 'feature', icon(glyph), el('span', 'grow', name), toggle));
    }
    switches.append(dim('開關立即生效，關閉後仍會保留資料與設定。'));
    update(state.features);
    updateSwitches = update;
    const settingsPanel = el(
      'div',
      'narrow stack',
      el('h1', '', '設定'),
      switches,
      ...Object.values(panels),
      footer,
    );
    main.replaceChildren(settingsPanel);
  }
  async function download(kind) {
    const data = await call('export', { kind });
    const blob = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = link(blob, '');
    a.download = 'toolbox-' + kind + '-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(blob), 30000);
  }
  function backup() {
    const file = input('選擇 JSON 備份', '', 'file');
    file.accept = '.json,application/json';
    const preview = el('div', 'stack');
    const kind = picker(
      { all: '全部資料與設定', tabs: '分頁收藏', notes: '影片筆記', subscriptions: '訂閱群組' },
      'all',
      '匯出範圍',
    );
    const panel = el(
      'div',
      'narrow stack',
      el('h1', '', '匯入與備份'),
      el(
        'section',
        'paper pad stack',
        heading('匯出備份'),
        dim('完整備份包含分頁、影片筆記、訂閱群組和設定。檔案未加密，請妥善保管。'),
        row(
          kind,
          btn('匯出 JSON', () => download(kind.value), 'export', 'primary'),
        ),
      ),
      el(
        'section',
        'paper pad stack',
        heading('從檔案匯入'),
        dim('選擇個人工具箱的完整或個別 JSON 備份，確認前會先顯示預覽。'),
        file,
        preview,
      ),
    );
    main.replaceChildren(panel);
    file.onchange = async () => {
      preview.replaceChildren();
      const chosen = file.files[0];
      if (!chosen) return;
      try {
        Kit.requireValue(chosen.size <= 40 * 1024 * 1024, '檔案超過 40 MB，請分開匯入。');
        const raw = JSON.parse((await chosen.text()).replace(/^\uFEFF/, ''));
        const yt = await chrome.storage.local.get(SubCore.defaults());
        const data = Kit.unpack(raw, yt.channels);
        const notes = data.notes ? await call('notes') : [];
        if (file.files[0] !== chosen) return;
        const fields = [];
        if (data.book) {
          const total = data.book.groups.reduce((n, g) => n + g.tabs.length, 0);
          const hosts = [
            ...new Set(
              data.book.groups.flatMap((g) => g.tabs.map((t) => new URL(t.url).hostname || '本機檔案')),
            ),
          ];
          fields.push(
            '分頁收藏 · ' +
              data.book.folders.length +
              ' 個資料夾，' +
              data.book.groups.length +
              ' 個群組，' +
              total +
              ' 個分頁',
          );
          if (hosts.length)
            fields.push('網站 · ' + hosts.slice(0, 6).join('、') + (hosts.length > 6 ? ' 等' : ''));
        }
        if (data.notes) {
          const byId = new Map(notes.map((n) => [n.videoId, n.text]));
          const changed = data.notes.filter(
            (n) => byId.has(n.videoId) && byId.get(n.videoId) !== n.text,
          ).length;
          fields.push('影片筆記 · ' + data.notes.length + ' 則，其中 ' + changed + ' 則與現有內容不同');
        }
        if (data.groups)
          fields.push('訂閱群組 · ' + data.groups.length + ' 個，' + data.missing + ' 個頻道未在目前訂閱中');
        const bad = (data.skipped || 0) + (data.invalid || 0);
        const choices = { merge: data.notes ? '合併並保留現有筆記' : '合併並保留現有資料' };
        if (data.notes) choices.overwrite = '合併並更新同一影片的筆記';
        if (!bad) choices.replace = '取代檔案涵蓋的資料';
        const mode = picker(choices, 'merge', '匯入方式');
        const prefs = checkbox('一併套用備份中的工具箱與側欄設定', false, () => {});
        const run = async () => {
          if (mode.value === 'replace' && !confirm('現有的對應資料會被移除，確定要取代？')) return;
          if (mode.value === 'overwrite' && !confirm('確定要覆寫相同影片的筆記？')) return;
          submit.disabled = true;
          try {
            await call('import', { raw, mode: mode.value, includePrefs: prefs.firstChild.checked });
            file.value = '';
            preview.replaceChildren(el('strong', '', '已完成匯入'));
          } finally {
            submit.disabled = false;
          }
        };
        const submit = btn('確認匯入', run, 'import', 'primary');
        preview.append(el('hr'), heading('匯入預覽'), ...fields.map((x) => el('p', '', x)));
        if (bad) preview.append(el('p', 'warn', bad + ' 個無效項目會略過。'));
        preview.append(mode, dim('合併會新增分頁群組，並合併同名的訂閱群組。'));
        if (data.settings) preview.append(prefs);
        preview.append(submit);
      } catch (e) {
        preview.replaceChildren(
          el('p', 'warn', e instanceof SyntaxError ? 'JSON 格式錯誤，未變更資料。' : e.message),
        );
      }
    };
  }
  let updateSwitches;
  function navigation() {
    document.title = pages[section][0] + ' · 個人工具箱';
    nav.replaceChildren();
    for (const [k, [label, glyph]] of Object.entries(pages)) {
      if (state.features[k] === false) continue;
      const button = btn(
        label,
        () => {
          if (k === 'subscriptions') return visit(k);
          location.hash = k;
        },
        glyph,
        k === section ? 'current' : '',
      );
      nav.append(button);
    }
  }
  async function show() {
    const seq = ++revision;
    const [key, id] = location.hash.slice(1).split('/');
    const result = await call('list');
    if (seq !== revision) return;
    state = result;
    const fallback = state.features.tabs ? 'tabs' : state.features.notes ? 'notes' : 'settings';
    section =
      Object.hasOwn(pages, key) && key !== 'subscriptions' && state.features[key] !== false ? key : fallback;
    if (key && key !== section) history.replaceState(null, '', '#' + section);
    navigation();
    if (section === 'tabs') {
      if (id && state.book.groups.some((g) => g.id === id)) jump(id);
      else shelf();
    }
    if (section === 'notes') await notebook();
    if (section === 'settings') settings();
    if (section === 'backup') backup();
  }
  window.addEventListener('hashchange', show);
  chrome.storage.local.onChanged.addListener(({ features }) => {
    if (!features || !state) return;
    state.features = SubCore.features(features.newValue);
    if (state.features[section] === false) {
      for (const dialog of document.querySelectorAll('dialog')) dialog.close();
      location.hash = 'settings';
      return;
    }
    navigation();
    if (section === 'settings') updateSwitches(state.features);
  });
  chrome.runtime.onMessage.addListener(asyncMessage);
  function asyncMessage(m) {
    if (m.type !== 'kit.changed') return;
    if (section === 'tabs' && ['tabs', 'all', 'settings'].includes(m.area)) {
      call('list').then((result) => {
        if (section !== 'tabs') return;
        const focused = main.querySelector('input[type=search]:focus');
        const pos = focused?.selectionStart;
        state = result;
        shelf();
        if (focused) {
          const field = main.querySelector('input[type=search]');
          field.focus({ preventScroll: true });
          field.setSelectionRange(pos, pos);
        }
      });
    }
    if (section === 'notes' && ['notes', 'titles', 'all'].includes(m.area)) {
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => {
        if (section === 'notes') refreshNotes?.();
      }, 200);
    }
  }
  document.body.append(el('header', 'topbar bar', brand(), nav), main);
  show();
})();
