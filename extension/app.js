async function startSubscriptions(signal) {
  'use strict';
  const { el, icon, btn, tool, link, input, surface, draggable, dropTarget } = SubUI;
  const { kinds, move, sections, assign, timeline, badge } = SubCore;
  const side = surface('side'),
    mini = surface('mini'),
    page = surface('page'),
    toast = surface('toast');
  const names = {
    history: '觀看紀錄',
    playlists: '播放清單',
    live: '正在直播',
    groups: '訂閱群組',
    channels: '訂閱頻道',
  };
  const home = '/#my-subs/';
  const pageSize = 36;
  const layout = subscriptionLayout(page.host, signal);
  const path = { history: '/feed/history', playlists: '/feed/playlists', live: home + 'live' };
  let timer,
    renderTimer,
    previous = '',
    term = '',
    count = pageSize,
    channelPageTimer,
    dragging = false;
  let lastSide = '',
    view;
  const activeView = () =>
    location.pathname === '/' && location.hash.startsWith('#my-subs/') ? location.hash.slice(9) : '';
  const askRender = (feedUpdate = false) => {
    if (signal.aborted) return;
    // Batch nearby channel responses without delaying the first results.
    const delay = feedUpdate && view?.grid.childElementCount ? 350 : 150;
    renderTimer ||= setTimeout(() => {
      renderTimer = 0;
      render();
    }, delay);
  };
  function notify(message) {
    if (signal.aborted) return;
    toast.box.textContent = message;
    document.body.append(toast.host);
    clearTimeout(timer);
    timer = setTimeout(() => toast.host.remove(), 3500);
  }
  const data = await subscriptionData(askRender, notify, signal);
  if (signal.aborted) return;
  const { state, save, cache, live, channelLabel } = data;
  function reorder(id, to) {
    if (!state.groups.some((g) => g.id === id)) return;
    state.groups = move(
      state.groups,
      state.groups.find((g) => g.id === id),
      state.groups.find((g) => g.id === to),
    );
    save('groups');
  }
  const manager = subscriptionManager({ ...data, names, sections, notify, reorder }, signal);
  const updateShortcut = subscriptionShortcut(data, manager, signal);
  function collapseDrawer() {
    if (
      !document.querySelector('ytd-app[guide-persistent-and-visible]') &&
      document.querySelector('#guide[opened]')
    )
      document.querySelector('ytd-masthead #guide-button button')?.click();
  }
  function route(key) {
    if (location.pathname !== '/') {
      location.assign(home + key);
      return;
    }
    if (activeView() !== key) history.pushState(history.state, '', home + key);
    collapseDrawer();
    navigate();
  }
  // YouTube already considers /#my-subs/... to be Home, so its own router
  // can discard a logo click. Keep modifier clicks and other pages native.
  window.addEventListener(
    'click',
    (event) => {
      if (!activeView() || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return;
      const logo = event
        .composedPath()
        .find((node) =>
          node.matches?.('ytd-masthead a#logo, ytd-topbar-logo-renderer a, #masthead-container a#logo'),
        );
      if (!logo || logo.pathname !== '/') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      history.pushState(history.state, '', '/');
      navigate();
      window.scrollTo(0, 0);
    },
    { capture: true, signal },
  );
  function localLink(key, cls, ...parts) {
    const a = link(home + key, cls, ...parts);
    a.onclick = (e) => {
      if (e.ctrlKey || e.shiftKey || e.metaKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      route(key);
    };
    return a;
  }
  function on(id) {
    return state.expanded.includes(id);
  }
  function toggle(id) {
    state.expanded = on(id) ? state.expanded.filter((k) => k !== id) : [...state.expanded, id];
    save('expanded');
  }
  function disclosures(id, name, open) {
    const b = tool((open ? '收合' : '展開') + name, () => toggle(id), 'right');
    b.setAttribute('aria-expanded', String(open));
    return b;
  }
  function channelRow(id) {
    const label = channelLabel(id);
    const a = link('/channel/' + id + '/videos', 'channel grow', data.avatar(id), el('span', 'clip', label));
    a.title = label + ' · 影片';
    a.draggable = false;
    a.addEventListener('click', (e) => e.stopPropagation());
    const row = el(
      'div',
      'row channelRow',
      a,
      tool('設定 ' + label + ' 的群組', () => manager.quick(id), 'plus'),
    );
    row.draggable = true;
    row.ondragstart = (e) => {
      e.stopPropagation();
      e.dataTransfer.setData('application/x-my-channel', id);
    };
    return row;
  }
  function channels() {
    const list = el('div', 'channelList');
    const search = input('搜尋頻道', term, 'search');
    const rows = el('div');
    function update() {
      rows.replaceChildren();
      for (const { id } of state.channels) {
        if (channelLabel(id).toLowerCase().includes(term.trim().toLowerCase())) rows.append(channelRow(id));
      }
      if (!rows.childElementCount)
        rows.append(el('small', 'emptyText', term ? '沒有符合的頻道' : '尚未取得頻道'));
    }
    search.oninput = () => {
      term = search.value;
      update();
    };
    list.append(search, rows);
    update();
    return list;
  }
  function section(key) {
    const part = el('section', key);
    const open = key === 'groups' ? !on('groups') : on(key);
    const action =
      key === 'groups' ? tool('新增群組', manager.add, 'plus') : tool('同步訂閱', data.sync, 'refresh');
    part.append(
      el(
        'div',
        'bar',
        disclosures(key, names[key], open),
        btn(names[key], () => toggle(key), null, 'label grow'),
        el('small', '', String(key === 'groups' ? state.groups.length : state.channels.length)),
        action,
      ),
    );
    if (key === 'channels' && data.progress()) part.append(el('small', 'syncNote', data.progress()));
    if (!open) return part;
    if (key === 'channels') {
      if (data.message() && !data.progress()) part.append(link('/feed/channels', 'syncNote', data.message()));
      part.append(channels());
      return part;
    }
    if (!state.groups.length)
      part.append(
        btn('建立第一個群組', manager.add, 'plus', 'start'),
        btn('匯入群組', () => manager.open('backup'), 'import', 'start'),
      );
    for (const g of state.groups) {
      const count = badge(g, state.counts, cache, live.status);
      const a = localLink(
        g.id,
        'grow groupName',
        icon('groups'),
        el('span', 'clip', g.name),
        el('span', 'badge', count),
      );
      a.draggable = false;
      a.title = g.name;
      const countLabel = state.counts === 'total' ? ' 個頻道' : ' 部新片';
      a.setAttribute('aria-label', g.name + (count ? '，' + count + countLabel : ''));
      const row = el(
        'div',
        'row groupRow ' + (activeView() === g.id ? 'active' : ''),
        disclosures(g.id, g.name, on(g.id)),
        a,
      );
      draggable(row, 'group', g.id, (id) => reorder(id, g.id));
      dropTarget(row, 'channel', (id) => {
        if (!data.allChannels().includes(id)) return;
        assign(g, [id]);
        save('groups');
        notify('已加入「' + g.name + '」');
      });
      part.append(row);
      if (on(g.id))
        part.append(
          el(
            'div',
            'nested',
            ...g.ids.map(channelRow),
            g.ids.length ? null : el('small', 'emptyText', '拖曳頻道到群組名稱'),
          ),
        );
    }
    return part;
  }
  function sidebar() {
    // Unrelated feed updates must not reset the user's search, scroll or drag.
    const signature = JSON.stringify([
      state,
      activeView(),
      location.pathname,
      data.message(),
      live.items.length,
      state.groups.map((g) => badge(g, state.counts, cache, live.status)),
      state.groups
        .filter((g) => on(g.id) || on('channels'))
        .flatMap((g) => g.ids.map((id) => cache[id]?.name)),
    ]);
    if (signature === lastSide) return;
    lastSide = signature;
    const focus = side.box.getRootNode().activeElement;
    const pos = focus?.selectionStart;
    const scroll = side.host.parentElement?.scrollTop;
    const settings = tool('側欄設定', () => manager.open('settings'), 'settings');
    side.box.replaceChildren(
      el(
        'div',
        'bar top',
        btn('管理訂閱', () => manager.open(), 'channels', 'grow label'),
        settings,
      ),
    );
    mini.box.replaceChildren();
    for (const key of state.order) {
      if (state.hidden.includes(key)) continue;
      const title = names[key];
      if (path[key]) {
        const make = (cls, label) =>
          key === 'live' ? localLink(key, cls, icon(key), label) : link(path[key], cls, icon(key), label);
        const a = make('row nav ' + key, title);
        if ((key === 'live' && activeView() === 'live') || location.pathname === path[key])
          a.classList.add('active');
        if (key === 'live' && live.items.length) a.append(el('span', 'badge', String(live.items.length)));
        side.box.append(a);
        mini.box.append(make('miniLink ' + key, title));
      } else {
        side.box.append(section(key));
        mini.box.append(
          btn(
            title,
            () => {
              const hamburger = document.querySelector('ytd-masthead #guide-button button');
              if (!hamburger) return manager.open();
              if (key === 'channels' ? !on(key) : on(key)) toggle(key);
              hamburger.click();
              setTimeout(
                () => side.box.querySelector('section.' + key)?.scrollIntoView({ block: 'nearest' }),
                250,
              );
            },
            key,
            'miniLink',
          ),
        );
      }
    }
    mini.box.append(btn('設定', () => manager.open('settings'), 'settings', 'miniLink'));
    if (focus?.type === 'search') {
      const field = side.box.querySelector('input');
      field?.focus({ preventScroll: true });
      field?.setSelectionRange(pos, pos);
    }
    if (scroll && side.host.parentElement) side.host.parentElement.scrollTop = scroll;
  }

  // Keep the original image connected even when metadata or a live badge changes.
  function card(v, node) {
    if (!node) {
      const image = el('img');
      image.loading = 'lazy';
      image.alt = '';
      image.src = 'https://i.ytimg.com/vi/' + v.id + '/hqdefault.jpg';
      node = link('', 'card', el('div', 'thumb', image), el('strong'), el('div', 'meta'));
      node.dataset.id = v.id;
    }
    if (node.dataset.kind !== v.kind) {
      node.dataset.kind = v.kind;
      node.href = v.kind === 'short' ? '/shorts/' + v.id : '/watch?v=' + v.id;
      const thumb = node.firstElementChild;
      thumb.querySelector('.type')?.remove();
      if (v.kind !== 'video') thumb.append(el('b', 'type ' + v.kind, kinds[v.kind]));
    }
    if (node.title !== v.title) {
      node.title = v.title;
      node.querySelector('strong').textContent = v.title;
    }
    const name = v.name || (v.channel && channelLabel(v.channel)) || 'YouTube';
    const meta = name + (v.time ? ' · ' + new Date(v.time).toLocaleDateString('zh-TW') : '');
    if (node.lastElementChild.textContent !== meta) node.lastElementChild.textContent = meta;
    return node;
  }

  function updateGrid(grid, videos) {
    const existing = new Map([...grid.children].map((node) => [node.dataset.id, node]));
    const visible = videos.slice(0, count);
    data.durations.remember(visible);
    const wanted = new Set(visible.map((v) => v.id));
    for (const [id, node] of existing) if (!wanted.has(id)) node.remove();
    let next = grid.firstElementChild;
    for (const video of visible) {
      const node = card(video, existing.get(video.id));
      if (node !== next) grid.insertBefore(node, next);
      next = node.nextElementSibling;
    }
    data.durations.sync(grid);
  }

  // Keep the first visible row at the same height, including the final update.
  // If new videos push the reader past the page limit, reveal the next page.
  function readingPosition(grid, videos) {
    const edge = layout.bottom();
    if (!window.scrollY || grid.hidden || grid.getBoundingClientRect().top >= edge) return;
    const indices = new Map(videos.map((v, index) => [v.id, index]));
    let anchor;
    for (const node of grid.children) {
      const rect = node.getBoundingClientRect();
      if (rect.top >= innerHeight) break;
      const index = indices.get(node.dataset.id);
      if (rect.bottom <= edge || index === undefined) continue;
      anchor ||= { node, top: rect.top };
      if (index >= count) count = Math.ceil((index + 1) / pageSize) * pageSize;
    }
    return anchor;
  }

  function createView(key) {
    const isLive = key === 'live';
    const title = el('h1');
    const subtitle = el('small');
    const refresh = btn('重新整理', null, 'refresh');
    const header = el(
      'header',
      'bar',
      el('div', 'headIcon ' + (isLive ? 'live' : ''), icon(isLive ? 'live' : 'groups')),
      el('div', 'grow', title, subtitle),
      refresh,
    );
    const wrap = el('div', 'body', header);
    const filters = new Map();
    const summary = el('small', 'spacer');
    if (!isLive) {
      header.append(tool('管理群組', () => manager.open(), 'settings'));
      const toolbar = el('div', 'bar filters');
      for (const [kind, label] of Object.entries({ all: '全部', ...kinds })) {
        const b = btn(label, () => {
          if (kind === 'all') state.filters = Object.keys(kinds);
          else if (state.filters.length === 4) state.filters = [kind];
          else if (state.filters.includes(kind)) {
            state.filters = state.filters.filter((k) => k !== kind);
            if (!state.filters.length) state.filters = Object.keys(kinds);
          } else state.filters.push(kind);
          count = pageSize;
          save('filters');
          content(key);
        });
        filters.set(kind, b);
        toolbar.append(b);
      }
      toolbar.append(summary);
      wrap.append(toolbar);
    }
    const notices = el('div');
    const grid = el('div', 'grid');
    const empty = el('div', 'empty');
    const more = btn(
      '顯示更多',
      () => {
        count += pageSize;
        content(key);
      },
      'down',
      'more',
    );
    wrap.append(notices, grid, empty, more);
    page.box.replaceChildren(wrap);
    return { key, title, subtitle, refresh, filters, summary, notices, grid, empty, more };
  }

  function content(key) {
    const isLive = key === 'live',
      group = state.groups.find((g) => g.id === key);
    if (!isLive && !group) {
      view = null;
      page.box.replaceChildren(el('h2', '', '找不到這個群組'), link('/', 'start', '回到首頁'));
      return;
    }
    const ids = group?.ids || [];
    const loading = isLive ? data.checking() : ids.some(data.loading);
    const failed = ids.filter(data.failed);
    const scanNote = isLive ? data.scanNote() : '';
    const signature = JSON.stringify([
      key,
      group?.name,
      state.filters,
      count,
      loading,
      failed,
      live.at,
      live.problem,
      scanNote,
      ids.map((id) => [id, cache[id]?.at, channelLabel(id)]),
      isLive ? live.items : ids.map((id) => cache[id]?.items.map((v) => live.status[v.id]?.kind)),
    ]);
    if (view?.key !== key) view = createView(key);
    if (view.signature === signature) return;
    view.signature = signature;
    const { title, subtitle, refresh, filters, summary, notices, grid, empty, more } = view;
    let videos = isLive ? live.items : timeline(ids, cache, live.status);
    if (group) videos = videos.filter((v) => state.filters.includes(v.kind));
    const filterKey = state.filters.join(',');
    const anchor = view.filterKey === filterKey && readingPosition(grid, videos);
    view.filterKey = filterKey;

    const heading = group?.name || '正在直播';
    const description = isLive ? '所有訂閱頻道' : ids.length + ' 個頻道';
    if (title.textContent !== heading) title.textContent = heading;
    if (subtitle.textContent !== description) subtitle.textContent = description;
    if (refresh.disabled !== loading) {
      refresh.disabled = loading;
      refresh.lastChild.textContent = loading ? '更新中…' : '重新整理';
    }
    refresh.onclick = () => {
      data.refreshLive(true);
      if (group) data.refresh(failed.length ? failed : ids, true);
      content(key);
    };
    if (group) {
      const all = state.filters.length === 4;
      for (const [kind, b] of filters) {
        const selected = kind === 'all' ? all : !all && state.filters.includes(kind);
        b.classList.toggle('on', selected);
        b.setAttribute('aria-pressed', String(selected));
      }
      summary.textContent = videos.length + ' 部 · 最新優先';
    }
    notices.replaceChildren();
    if (failed.length) notices.append(el('p', 'warn', failed.length + ' 個頻道未更新，已保留可用的內容。'));
    if (live.problem)
      notices.append(
        el('p', 'warn', isLive ? live.problem : '直播狀態未更新，部分直播或回放可能顯示為一般影片。'),
      );
    if (isLive)
      notices.append(
        el(
          'p',
          'subtle',
          (live.at ? '訂閱動態更新於 ' + new Date(live.at).toLocaleTimeString('zh-TW') + ' · ' : '') +
            (scanNote ? scanNote + ' · ' : ''),
          link('/feed/subscriptions', '', '查看原始訂閱頁'),
        ),
      );
    grid.hidden = !videos.length;
    more.hidden = videos.length <= count;
    empty.hidden = !!videos.length;
    updateGrid(grid, videos);
    if (!videos.length) {
      const message = loading
        ? '正在取得影片…'
        : isLive
          ? live.problem
            ? '暫時無法確認直播狀態'
            : '目前尚未找到直播'
          : !ids.length
            ? '這個群組還沒有頻道'
            : failed.length
              ? '部分頻道無法載入'
              : '目前沒有符合條件的影片';
      empty.replaceChildren(
        icon(isLive ? 'live' : 'groups'),
        el('h3', '', message),
        !isLive && !ids.length ? btn('管理群組', () => manager.open(), 'plus', 'primary') : null,
      );
    }
    if (anchor) {
      const delta = anchor.node.getBoundingClientRect().top - anchor.top;
      if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
    }
  }
  function mount() {
    const parent = document.querySelector('#guide-inner-content');
    const bar = document.querySelector('ytd-mini-guide-renderer');
    const main = document.querySelector('ytd-page-manager#page-manager');
    if (parent && side.host.parentNode !== parent) parent.prepend(side.host);
    if (bar && mini.host.parentNode !== bar) bar.prepend(mini.host);
    if (main && activeView() && page.host.parentNode !== main) main.append(page.host);
    if (!activeView()) page.host.remove();
    layout.schedule();
  }
  function render() {
    if (!chrome.runtime?.id || dragging) return;
    sidebar();
    manager.updateSync();
    updateShortcut();
    const key = activeView();
    if (key && key !== 'manage') content(key);
    for (const item of [side, mini, page]) item.host.setAttribute('ready', '');
    mount();
  }
  function navigate() {
    const key = activeView();
    if (key === 'manage' || key === 'settings') {
      history.replaceState(null, '', '/');
      manager.open(key === 'settings' ? 'settings' : 'edit');
    } else if (key && key !== previous) {
      count = pageSize;
      window.scrollTo(0, 0);
      const g = state.groups.find((g) => g.id === key);
      if (g) {
        g.seen = Date.now();
        save('groups');
        data.refresh(g.ids);
      }
      if (key === 'live' || Date.now() - live.at > 900000) data.refreshLive();
    }
    previous = key;
    render();
  }
  function observe() {
    if (!chrome.runtime?.id) {
      observer.disconnect();
      return;
    }
    if (!side.host.isConnected || (activeView() && !page.host.isConnected) || !mini.host.isConnected) mount();
    if (activeView()) layout.schedule();
    if (['/feed/channels', '/feed/subscriptions'].includes(location.pathname) && !channelPageTimer)
      channelPageTimer = setTimeout(() => {
        channelPageTimer = null;
        if (location.pathname === '/feed/subscriptions') {
          data.observeSubscriptions();
          return;
        }
        data.collectRows();
        document.dispatchEvent(new Event('my-subs-read-rows'));
      }, 500);
  }
  const observer = new MutationObserver(observe);
  for (const surface of [side, manager.dialog]) {
    const root = surface.box || surface;
    root.addEventListener('dragstart', () => {
      dragging = true;
    });
    root.addEventListener('dragend', () => {
      dragging = false;
      askRender();
    });
    root.addEventListener(
      'drop',
      () => {
        dragging = false;
        askRender();
      },
      true,
    );
  }
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener(
    'my-subs-rows',
    (e) => {
      if (location.pathname !== '/feed/channels' || typeof e.detail !== 'string' || e.detail.length > 500000)
        return;
      try {
        const rows = JSON.parse(e.detail);
        if (Array.isArray(rows)) data.collectRows(rows.filter((c) => typeof c?.id === 'string'));
      } catch {
        /* Ignore malformed page data. */
      }
    },
    { signal },
  );
  observe();
  for (const event of ['popstate', 'hashchange', 'yt-navigate-finish'])
    window.addEventListener(event, navigate, { signal });
  function onManage(m, sender, reply) {
    if (m.type === 'manage' && sender.id === chrome.runtime.id) {
      manager.open(m.section === 'settings' ? 'settings' : 'edit');
      reply(true);
    }
  }
  chrome.runtime.onMessage.addListener(onManage);
  const tick = () => data.tick();
  document.addEventListener('visibilitychange', tick, { signal });
  navigate();
  data.classifyStreams();
  tick();
  const clock = setInterval(() => {
    if (!chrome.runtime?.id) {
      clearInterval(clock);
      return;
    }
    tick();
  }, 60000);
  signal.addEventListener('abort', () => {
    observer.disconnect();
    chrome.runtime.onMessage.removeListener(onManage);
    clearInterval(clock);
    clearTimeout(renderTimer);
    clearTimeout(channelPageTimer);
    clearTimeout(timer);
    for (const item of [side, mini, page, toast]) item.host.remove();
    if (activeView()) history.replaceState(history.state, '', '/');
  });
}
