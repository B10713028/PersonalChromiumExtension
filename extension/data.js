async function subscriptionData(redraw, notify) {
  const local = chrome.storage.local;
  const { unique, defaults, channelId } = SubCore;
  const state = defaults(),
    cache = Object.create(null);
  const params = Object.keys(state);
  const ttl = 15 * 60 * 1000;
  const retry = new Map(),
    queue = new Set(),
    active = new Set();
  let subs = {},
    syncing,
    checking,
    running = false,
    refreshTimer,
    lastAttempt = 0;
  const live = { items: [], status: {}, at: 0, problem: '' };
  function set(key, value) {
    if (params.includes(key)) state[key] = value ?? defaults()[key];
    if (key.startsWith('feed:')) cache[key.slice(5)] = value;
    if (key === 'live' && value) Object.assign(live, value);
    if (key === 'syncInfo') subs = value || {};
  }
  const stored = await local.get(null);
  for (const [key, val] of Object.entries(stored)) set(key, val);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const [key, change] of Object.entries(changes)) set(key, change.newValue);
    if (changes.groups) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => tick(false), 350);
    }
    redraw();
  });
  function persist(data) {
    return local.set(data).catch(() => notify('無法儲存設定，請檢查擴充功能的可用空間'));
  }
  function save(...keys) {
    redraw();
    return persist(Object.fromEntries(keys.map((k) => [k, state[k]])));
  }
  const allChannels = () =>
    unique([...state.channels.map((c) => c.id), ...state.groups.flatMap((g) => g.ids)]);
  const channelLabel = (id) => state.channels.find((c) => c.id === id)?.name || cache[id]?.name || id;

  // Never discard an existing subscription list on logout, an empty response or an incomplete page.
  async function readChannels(manual) {
    try {
      const { channels, more } = SubYT.channelList(await SubYT.page('/feed/channels'));
      if (!channels.length) throw Error('尚未讀到頻道，請確認 YouTube 登入狀態。');
      const map = new Map((more ? state.channels : []).map((c) => [c.id, c]));
      channels.forEach((c) => map.set(c.id, c));
      state.channels = [...map.values()];
      state.synced = Date.now();
      subs = { note: more ? '訂閱清單尚未載入完畢，請開啟完整清單並捲到底。' : '', more };
      await persist({ channels: state.channels, synced: state.synced, syncInfo: subs });
      if (manual) notify('已取得 ' + state.channels.length + ' 個訂閱頻道');
    } catch (e) {
      subs.note = '同步未完成，請確認已登入 YouTube 並重試。';
      if (manual) notify(subs.note);
    } finally {
      syncing = null;
      redraw();
    }
  }
  function sync(manual = true) {
    return (syncing ||= readChannels(manual));
  }
  function collectRows(extra = []) {
    if (location.pathname !== '/feed/channels') return;
    const rows = [...extra, ...SubYT.visibleChannels(state.channels)];
    if (!rows.length) return;
    const map = new Map(state.channels.map((c) => [c.id, c]));
    for (const c of rows) {
      if (channelId.test(c.id) && typeof c.name === 'string' && c.name && !map.has(c.id))
        map.set(c.id, { id: c.id, name: c.name.slice(0, 150) });
    }
    if (map.size !== state.channels.length) {
      state.channels = [...map.values()];
      save('channels');
    }
  }
  async function checkLive() {
    try {
      const cards = SubYT.feedCards(await SubYT.page('/feed/subscriptions'));
      if (!cards.length) throw Error('沒有讀到影片');
      const now = Date.now();
      const status = Object.fromEntries(
        Object.entries(live.status).filter(
          ([, v]) => now - v.at < (v.kind === 'replay' ? 30 * 86400000 : ttl),
        ),
      );
      for (const c of cards) {
        if (c.kind !== 'video') status[c.id] = { kind: c.kind, at: now };
        else if (status[c.id]?.kind === 'live') status[c.id] = { kind: 'replay', at: now };
        else if (status[c.id]?.kind === 'upcoming') delete status[c.id];
      }
      live.items = cards.filter((c) => c.kind === 'live');
      Object.assign(live, { status, at: now, problem: '' });
      await persist({ live });
    } catch {
      live.problem = live.at
        ? '無法更新直播，暫時顯示上次的結果。'
        : '無法讀取訂閱頁，請確認已登入 YouTube。';
    } finally {
      checking = null;
      redraw();
    }
  }
  function refreshLive() {
    if (!checking) {
      lastAttempt = Date.now();
      checking = checkLive();
      redraw();
    }
    return checking;
  }
  function observeSubscriptions() {
    if (location.pathname !== '/feed/subscriptions') return;
    const items = new Map(live.items.map((v) => [v.id, v]));
    let changed = false;
    for (const card of SubYT.visibleStreams()) {
      if (live.status[card.id]?.kind === card.kind && (card.kind !== 'live' || items.has(card.id))) continue;
      live.status[card.id] = { kind: card.kind, at: Date.now() };
      if (card.kind === 'live') items.set(card.id, card);
      else items.delete(card.id);
      changed = true;
    }
    if (changed) {
      live.items = [...items.values()];
      persist({ live });
    }
  }
  function classifyStreams() {
    if (!location.pathname.endsWith('/streams')) return;
    const script = [...document.scripts].find((s) => !s.src && s.textContent.includes('var ytInitialData ='));
    if (!script) return;
    try {
      const items = SubYT.feedCards(SubYT.initial(script.textContent), true);
      if (!items.length) return;
      for (const card of items) live.status[card.id] = { kind: card.kind, at: Date.now() };
      persist({ live });
    } catch {
      /* Channel pages may be unavailable. */
    }
  }
  async function readFeed(id) {
    active.add(id);
    try {
      const response = await chrome.runtime.sendMessage({ type: 'feed', id });
      if (!response?.xml) throw Error('feed');
      const fresh = SubYT.rss(response.xml, id);
      retry.delete(id);
      cache[id] = fresh;
      await persist({ ['feed:' + id]: fresh });
    } catch {
      retry.set(id, Date.now());
    } finally {
      active.delete(id);
      redraw();
    }
  }
  async function pump() {
    if (running) return;
    if (!queue.size) return;
    running = true;
    while (queue.size && chrome.runtime?.id && !document.hidden) {
      const batch = [...queue].slice(0, 3);
      batch.forEach((id) => queue.delete(id));
      await Promise.all(batch.filter((id) => state.groups.some((g) => g.ids.includes(id))).map(readFeed));
      if (queue.size) await new Promise((r) => setTimeout(r, 500));
    }
    running = false;
    redraw();
  }
  function refresh(ids, force = false, first = true) {
    const next = ids.filter(
      (id) =>
        channelId.test(id) &&
        !active.has(id) &&
        (force || (Date.now() - (cache[id]?.at || 0) > ttl && Date.now() - (retry.get(id) || 0) > 120000)),
    );
    if (first && next.length) {
      const tail = [...queue];
      queue.clear();
      next.forEach((id) => queue.add(id));
      tail.forEach((id) => queue.add(id));
    } else next.forEach((id) => queue.add(id));
    pump();
  }
  function tick(isLive) {
    if (document.hidden || !chrome.runtime?.id) return;
    const now = Date.now();
    if (now - state.synced > ttl && now - (subs.tried || 0) > ttl) {
      subs.tried = now;
      sync(false);
    }
    if (now - Math.max(live.at, lastAttempt) > (isLive ? 59000 : ttl) && (isLive || state.groups.length))
      refreshLive();
    refresh(unique(state.groups.flatMap((g) => g.ids)), false, false);
  }
  return {
    state,
    cache,
    live,
    save,
    sync,
    refresh,
    tick,
    refreshLive,
    collectRows,
    observeSubscriptions,
    classifyStreams,
    allChannels,
    channelLabel,
    message: () => subs.note || '',
    checking: () => Boolean(checking),
    loading: (id) => queue.has(id) || active.has(id),
    failed: (id) => retry.has(id),
  };
}
