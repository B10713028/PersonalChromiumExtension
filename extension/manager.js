function subscriptionManager(api, signal) {
  const { el, btn, tool, input, checkbox, select, draggable, surface } = SubUI;
  const { makeGroup, assign, move, parseBackup } = SubCore;
  const { state, save, notify, names, sections, channelLabel, allChannels } = api;
  const { box, host } = surface('panel');
  document.body.append(host);
  const modal = el('dialog');
  box.append(modal);
  let shortcut = null;
  function place() {
    if (!shortcut || !modal.open || !modal.classList.contains('anchored')) return;
    const bounds = shortcut.getBoundingClientRect();
    const w = document.documentElement.clientWidth,
      h = window.innerHeight;
    const above = bounds.top - 16,
      below = h - bounds.bottom - 16;
    const up = below < Math.min(380, modal.scrollHeight) && above > below;
    const center = Math.max(above, below) < 190;
    modal.style.maxHeight = (center ? h - 20 : up ? above : below) + 'px';
    modal.style.left =
      Math.max(8, Math.min(w - modal.offsetWidth - 8, bounds.right - modal.offsetWidth)) + 'px';
    modal.style.top =
      Math.max(
        8,
        center ? (h - modal.offsetHeight) / 2 : up ? bounds.top - modal.offsetHeight - 6 : bounds.bottom + 6,
      ) + 'px';
  }
  function dismissShortcut() {
    if (shortcut && modal.open) modal.close();
  }
  function resetPosition() {
    modal.classList.remove('anchored');
    modal.style.removeProperty('max-height');
    modal.style.removeProperty('left');
    modal.style.removeProperty('top');
  }
  modal.addEventListener('close', () => {
    if (!modal.open) {
      shortcut = null;
      resetPosition();
    }
  });
  modal.addEventListener('click', (event) => {
    if (event.target !== modal || !shortcut) return;
    const r = modal.getBoundingClientRect();
    if (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    )
      modal.close();
  });
  window.addEventListener('resize', place, { signal });
  const resize = new ResizeObserver(place);
  resize.observe(modal);
  signal.addEventListener('abort', () => {
    resize.disconnect();
    modal.close();
    host.remove();
  });
  let current = '',
    query = '',
    selected = new Set(),
    page = 'edit';

  function frame(title, ...body) {
    modal.replaceChildren(
      el(
        'header',
        'bar',
        el('h2', 'grow', title),
        tool('關閉', () => modal.close(), 'close'),
      ),
      ...body,
    );
    if (!modal.open) modal.showModal();
  }
  function groupName(group, back, channel) {
    resetPosition();
    const field = input('群組名稱', group?.name);
    field.maxLength = 100;
    const error = el('small', 'warn');
    function commit() {
      const name = field.value.trim();
      if (!name || state.groups.some((g) => g.name === name && g.id !== group?.id)) {
        error.textContent = '請填入尚未使用的群組名稱';
        return;
      }
      if (group) {
        const existing = state.groups.find((g) => g.id === group.id);
        if (!existing) {
          error.textContent = '群組已刪除，請重新開啟管理視窗。';
          return;
        }
        existing.name = name;
      } else {
        const fresh = makeGroup(name, channel ? [channel] : []);
        state.groups.push(fresh);
        current = fresh.id;
      }
      save('groups');
      if (back) back();
      else modal.close();
    }
    frame(
      group ? '重新命名' : '新增群組',
      el(
        'div',
        'pad stack',
        field,
        error,
        el('footer', 'bar', btn('取消', back || (() => modal.close())), btn('儲存', commit, null, 'primary')),
      ),
    );
    field.onkeydown = (e) => {
      if (e.key !== 'Enter') return;
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229) return;
      // Closing the dialog gives focus back to the add button. Prevent the
      // default Enter click from opening the dialog again on that button.
      e.preventDefault();
      if (!e.repeat) commit();
    };
    field.focus();
    field.select();
  }
  function quick(id, anchor = null, title = '') {
    shortcut = anchor;
    resetPosition();
    if (anchor) modal.classList.add('anchored');
    const list = el('div', 'stack scroll');
    const search = input('搜尋群組', '', 'search');
    const empty = el('small', 'muted', state.groups.length ? '沒有符合的群組' : '還沒有群組，請先新增。');
    for (const g of state.groups) {
      const choice = checkbox(g.name, g.ids.includes(id), (checked) => {
        const existing = state.groups.find((item) => item.id === g.id);
        if (!existing) return;
        assign(existing, [id], !checked);
        save('groups');
      });
      list.append(choice);
    }
    list.append(empty);
    search.oninput = () => {
      let found = false;
      for (const item of list.querySelectorAll('label')) {
        item.hidden = !item.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
        if (!item.hidden) found = true;
      }
      empty.hidden = found;
    };
    search.oninput();
    frame(
      anchor ? '加入群組' : channelLabel(id),
      el(
        'div',
        'pad stack',
        el('small', 'clip', title || '勾選要加入的群組，可複選'),
        search,
        list,
        el(
          'footer',
          'bar',
          btn('新增群組', () => groupName(null, () => quick(id, anchor, title), id), 'plus'),
          btn('完成', () => modal.close(), null, 'primary'),
        ),
      ),
    );
    place();
    if (anchor) search.focus({ preventScroll: true });
  }

  function settings() {
    const content = el('div', 'pad stack');
    content.append(el('h3', '', '左側面板'), el('small', '', '拖曳或使用箭頭排序，取消勾選即可隱藏。'));
    for (const [index, key] of state.order.entries()) {
      function sort(from) {
        if (!sections.includes(from)) return;
        state.order = move(state.order, from, key);
        save('order');
        render();
      }
      const row = el(
        'div',
        'bar setting',
        checkbox(names[key], !state.hidden.includes(key), (checked) => {
          state.hidden = state.hidden.filter((k) => k !== key);
          if (!checked) state.hidden.push(key);
          save('hidden');
        }),
        el('span', 'grow'),
      );
      if (index) row.append(tool('上移', () => sort(state.order[index - 1]), 'up'));
      if (index < state.order.length - 1)
        row.append(tool('下移', () => sort(state.order[index + 1]), 'down'));
      draggable(row, 'section', key, sort);
      content.append(row);
    }
    content.append(
      el(
        'label',
        'bar',
        '群組數字',
        select({ new: '上次開啟後的新片數', total: '頻道數量', off: '不顯示' }, state.counts, (v) => {
          state.counts = v;
          save('counts');
        }),
      ),
      el('small', '', '新片數在開啟群組時歸零。播放與觀看紀錄不受影響。'),
    );
    return content;
  }
  function download() {
    const data = SubCore.backup('subscriptions', { subscriptions: { groups: state.groups } });
    const link = el('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    link.download = 'toolbox-subscriptions-' + new Date().toISOString().slice(0, 10) + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
  function backup() {
    const preview = el('div', 'stack');
    const file = input('選擇 JSON 備份', '', 'file');
    file.accept = '.json,application/json';
    file.onchange = async () => {
      preview.replaceChildren();
      const f = file.files[0];
      if (!f) return;
      try {
        if (f.size > 16 * 1024 * 1024) throw Error('備份超過 16 MB，請檢查檔案。');
        const text = await f.text();
        if (file.files[0] !== f) return;
        const data = JSON.parse(text.replace(/^\uFEFF/, ''));
        if (SubCore.backupKind(data) !== 'subscriptions')
          throw Error('請在個人工具箱的「匯入與備份」使用完整備份，這裡只接受訂閱群組備份。');
        const { groups, missing, invalid } = parseBackup(data, state.channels);
        const choices = { merge: '合併同名群組，保留原有內容' };
        if (!invalid.length) choices.replace = '取代所有群組，移除舊分類';
        const mode = select(choices, 'merge', () => {});
        const rows = el(
          'div',
          'preview',
          ...groups.map((g) =>
            el(
              'details',
              '',
              el('summary', '', g.name + ' · ' + g.ids.length + ' 個頻道'),
              ...g.ids.map((id) => el('div', 'muted', channelLabel(id))),
            ),
          ),
        );
        preview.append(el('h3', '', '訂閱群組備份 · ' + groups.length + ' 個群組'), rows);
        if (invalid.length || missing.length) {
          const details = el(
            'details',
            'warn',
            el(
              'summary',
              '',
              missing.length + ' 個頻道不在訂閱清單，保留 ID。另有 ' + invalid.length + ' 個無效項目會略過。',
            ),
          );
          for (const value of [...missing, ...invalid]) details.append(el('div', '', value));
          preview.append(details);
        }
        const error = el('p', 'warn');
        error.hidden = true;
        const submit = btn('確認匯入', run, null, 'primary');
        async function run() {
          const replace = mode.value === 'replace';
          if (replace && !confirm('確定取代所有群組？建議先匯出原有備份。')) return;
          file.disabled = mode.disabled = submit.disabled = true;
          error.hidden = true;
          try {
            await api.importGroups(groups, replace);
          } catch {
            const message = '匯入失敗，原有群組未變更。請檢查可用空間後重試。';
            if (modal.open && submit.isConnected) {
              error.textContent = message;
              error.hidden = false;
            } else notify(message);
            return;
          } finally {
            file.disabled = mode.disabled = submit.disabled = false;
          }
          if (signal.aborted) return;
          if (modal.open && submit.isConnected) open('edit');
          notify('群組已匯入');
        }
        preview.append(mode, error, submit);
      } catch (e) {
        if (file.files[0] !== f) return;
        preview.append(
          el('p', 'warn', e instanceof SyntaxError ? 'JSON 格式錯誤，沒有變更資料。' : e.message),
        );
      }
    };
    return el(
      'div',
      'pad stack',
      el('div', 'bar', el('h3', 'grow', '備份群組'), btn('匯出 JSON', download, 'export')),
      el('small', '', '備份只包含群組和頻道 ID，請自行保管。'),
      el('hr'),
      el('h3', '', '匯入群組'),
      el('small', '', '請選擇個人工具箱匯出的訂閱群組 JSON 備份。確認前只會預覽。'),
      file,
      preview,
    );
  }
  function editor() {
    const left = el('aside', 'stack');
    const group = state.groups.find((g) => g.id === current);
    const all = allChannels();
    const grouped = new Set(state.groups.flatMap((g) => g.ids));
    const pick = (id, label, number) =>
      btn(
        label + '  ·  ' + number,
        () => {
          current = id;
          selected.clear();
          query = '';
          render();
        },
        null,
        'option ' + (current === id ? 'on' : ''),
      );
    left.append(
      btn('新增群組', () => groupName(null, render), 'plus', 'primary'),
      pick('', '所有頻道', all.length),
      pick('-', '未分類', all.filter((id) => !grouped.has(id)).length),
    );
    for (const g of state.groups) {
      const b = pick(g.id, g.name, g.ids.length);
      draggable(b, 'group', g.id, (id) => {
        api.reorder(id, g.id);
        render();
      });
      left.append(b);
    }
    const heading = el(
      'div',
      'bar',
      el('h3', 'grow', group?.name || (current === '-' ? '未分類' : '所有頻道')),
    );
    if (group)
      heading.append(
        tool('重新命名', () => groupName(group, render), 'edit'),
        tool(
          '刪除群組',
          () => {
            if (!confirm('刪除「' + group.name + '」？不會取消 YouTube 訂閱。')) return;
            state.groups = state.groups.filter((g) => g.id !== group.id);
            state.expanded = state.expanded.filter((key) => key !== group.id);
            current = '';
            selected.clear();
            save('groups', 'expanded');
            render();
          },
          'delete',
        ),
      );
    const search = input('搜尋頻道', query, 'search'),
      list = el('div', 'list'),
      actions = el('div', 'actions bar');
    const target = select(
      Object.fromEntries(state.groups.map((g) => [g.id, g.name])),
      group?.id || state.groups[0]?.id,
      () => {},
    );
    target.setAttribute('aria-label', '選擇群組');
    let visible = [];
    const change = (remove) => {
      const g = state.groups.find((g) => g.id === target.value);
      if (!g || !selected.size) return;
      assign(g, [...selected], remove);
      save('groups');
      selected.clear();
      render();
    };
    function refreshActions() {
      const checked = visible.length > 0 && visible.every((id) => selected.has(id));
      actions.replaceChildren(
        checkbox('全選', checked, (value) => {
          visible.forEach((id) => (value ? selected.add(id) : selected.delete(id)));
          update();
        }),
        el('small', 'grow', '已選 ' + selected.size),
      );
      if (state.groups.length)
        actions.append(
          target,
          btn('加入', () => change(false), null, 'primary'),
          btn('移出', () => change(true)),
        );
    }
    function update() {
      visible = all.filter(
        (id) =>
          (group ? group.ids.includes(id) : current !== '-' || !grouped.has(id)) &&
          channelLabel(id).toLowerCase().includes(query.trim().toLowerCase()),
      );
      list.replaceChildren();
      if (!visible.length)
        list.append(el('p', 'muted', all.length ? '沒有符合的頻道' : '尚未取得頻道，請同步訂閱或匯入備份。'));
      for (const id of visible) {
        const row = el(
          'div',
          'bar entry',
          api.avatar(id),
          checkbox(channelLabel(id), selected.has(id), (v) => {
            if (v) selected.add(id);
            else selected.delete(id);
            refreshActions();
          }),
          el(
            'small',
            'grow',
            state.groups
              .filter((g) => g.ids.includes(id))
              .map((g) => g.name)
              .join('、'),
          ),
          tool('編輯分組', () => quick(id), 'settings'),
        );
        list.append(row);
      }
      refreshActions();
    }
    search.oninput = () => {
      query = search.value;
      update();
    };
    update();
    const sync = btn(
      '同步訂閱',
      async () => {
        sync.disabled = true;
        sync.textContent = '同步中…';
        await api.sync();
        if (modal.open && page === 'edit') render();
      },
      'refresh',
    );
    const main = el('main', 'stack', heading, el('div', 'bar', search, sync), actions, list);
    main.append(el('small', 'syncStatus warn', api.message()));
    return el('div', 'editor', left, main);
  }
  function render() {
    const tabs = el('div', 'tabs bar');
    for (const [id, label] of Object.entries({
      edit: '群組與頻道',
      settings: '側欄設定',
      backup: '匯入與備份',
    })) {
      tabs.append(
        btn(
          label,
          () => {
            page = id;
            render();
          },
          null,
          page === id ? 'on' : '',
        ),
      );
    }
    frame('訂閱管理', tabs, page === 'edit' ? editor() : page === 'settings' ? settings() : backup());
  }
  function open(tab = 'edit') {
    page = tab;
    current = '';
    selected.clear();
    query = '';
    render();
  }
  function updateSync() {
    const status = modal.querySelector('.syncStatus');
    if (!status || !modal.open) return;
    if (status.textContent && !api.message()) render();
    else status.textContent = api.message();
  }
  return { open, quick, updateSync, dismissShortcut, add: () => groupName(null), dialog: modal };
}
