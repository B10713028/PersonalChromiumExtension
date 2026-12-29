async function subscriptionData(redraw, notify, signal) {
  const local = chrome.storage.local;
  const { unique, defaults, channelId } = SubCore;
  let progress = '';
  const state = defaults(),
    cache = Object.create(null);
  const params = Object.keys(state);
  const ttl = 15 * 60 * 1000;
  const syncVersion = 3;
  const retry = new Map(),
    queue = new Set(),
    active = new Set();
  let subs = {},
    syncing,
    running = false,
    refreshTimer;
  function set(key, value) {
    if (params.includes(key)) state[key] = value ?? defaults()[key];
    if (key.startsWith('feed:')) cache[key.slice(5)] = value;
    streams.setLive(key, value);
    if (key === 'syncInfo') subs = value || {};
  }
  const stored = await local.get(null);
  if (signal.aborted) return;
  const durations = subscriptionDurations(stored, signal);
  const streams = subscriptionLive(state, redraw, persist, signal, durations.remember);
  for (const [key, val] of Object.entries(stored)) set(key, val);
  function onStorage(changes, area) {
    if (signal.aborted || area !== 'local') return;
    const keys = Object.keys(changes).filter((key) => !durations.update(key, changes[key].newValue));
    if (!keys.length) return;
    for (const key of keys) set(key, changes[key].newValue);
    if (changes.groups || changes.channels) {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(tick, 350);
    }
    if (changes.streamScan && keys.length === 1 && location.hash !== '#my-subs/live') return;
    redraw(keys.every((key) => key.startsWith('feed:')));
  }
  chrome.storage.onChanged.addListener(onStorage);
  signal.addEventListener('abort', () => {
    chrome.storage.onChanged.removeListener(onStorage);
    clearTimeout(refreshTimer);
    queue.clear();
  });
  function persist(data) {
    if (signal.aborted) return;
    return local.set(data).catch(() => notify('無法儲存設定，請檢查擴充功能的可用空間'));
  }
  function save(...keys) {
    redraw();
    return persist(Object.fromEntries(keys.map((k) => [k, state[k]])));
  }
  async function importGroups(incoming, replace) {
    signal.throwIfAborted();
    const groups = SubCore.mergeGroups(replace ? [] : state.groups, incoming);
    const expanded = state.expanded.filter(
      (key) => key === 'channels' || key === 'groups' || groups.some((g) => g.id === key),
    );
    // Keep the current groups visible until the entire import has been saved.
    await local.set({ groups, expanded });
    if (signal.aborted) return;
    state.groups = groups;
    state.expanded = expanded;
    redraw();
  }
  const allChannels = () =>
    unique([...state.channels.map((c) => c.id), ...state.groups.flatMap((g) => g.ids)]);
  const channelLabel = (id) => state.channels.find((c) => c.id === id)?.name || cache[id]?.name || id;
  const avatar = (id) => SubUI.avatar(channelLabel(id), state.channels.find((c) => c.id === id)?.avatar);

  // Never discard an existing subscription list on logout, an empty response or an incomplete page.
  async function readChannels(manual) {
    const map = new Map();
    const report = (count) => {
      progress = '同步中 · 已取得 ' + count + ' 個頻道';
      redraw();
    };
    report(0);
    try {
      const { channels, more } = SubYT.channelList(await SubYT.page('/feed/channels', signal));
      if (!channels.length) throw Error('尚未讀到頻道，請確認 YouTube 登入狀態。');
      channels.forEach((c) => map.set(c.id, c));
      report(map.size);
      if (more) await loadSubscriptionPages(map, report, signal);
      const previous = new Map(state.channels.map((c) => [c.id, c]));
      for (const channel of map.values()) {
        const before = previous.get(channel.id);
        if (!channel.avatar && before?.avatar) channel.avatar = before.avatar;
        if (!channel.handle && before?.handle) channel.handle = before.handle;
      }
      state.channels = [...map.values()];
      state.synced = Date.now();
      subs = { note: '', more: false, version: syncVersion };
      await persist({ channels: state.channels, synced: state.synced, syncInfo: subs });
      if (manual) notify('已取得 ' + state.channels.length + ' 個訂閱頻道');
    } catch (e) {
      subs = {
        ...subs,
        tried: Date.now(),
        more: true,
        note: map.size
          ? '同步中斷，已讀取 ' + map.size + ' 個頻道，請重試。'
          : '同步未完成，請確認已登入 YouTube 並重試。',
      };
      if (map.size) {
        const partial = new Map(state.channels.map((c) => [c.id, c]));
        for (const c of map.values()) SubYT.mergeChannel(partial, c);
        state.channels = [...partial.values()];
        await persist({ channels: state.channels, syncInfo: subs });
      }
      if (manual) notify(subs.note);
    } finally {
      progress = '';
      syncing = null;
      redraw();
    }
  }
  function sync(manual = true) {
    if (syncing) return syncing;
    // Multiple visible windows can share a single full subscription refresh.
    if (!navigator.locks) return (syncing = readChannels(manual));
    syncing = navigator.locks.request('my-subs:refresh-channels', { ifAvailable: true }, async (lock) => {
      if (lock && !signal.aborted) return readChannels(manual);
      if (manual) notify('另一個 YouTube 分頁正在同步訂閱');
      syncing = null;
    });
    return syncing;
  }
  function collectRows(extra = []) {
    if (location.pathname !== '/feed/channels') return;
    const rows = [...SubYT.visibleChannels(state.channels), ...extra];
    if (!rows.length) return;
    const map = new Map(state.channels.map((c) => [c.id, c]));
    for (const c of rows) SubYT.mergeChannel(map, c);
    if (JSON.stringify([...map.values()]) !== JSON.stringify(state.channels)) {
      state.channels = [...map.values()];
      save('channels');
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
      redraw(true);
    }
  }
  async function pump() {
    if (running) return;
    if (!queue.size) return;
    running = true;
    while (!signal.aborted && queue.size && chrome.runtime?.id && !document.hidden) {
      const batch = [...queue].slice(0, 3);
      batch.forEach((id) => queue.delete(id));
      await Promise.all(batch.filter((id) => state.groups.some((g) => g.ids.includes(id))).map(readFeed));
      if (queue.size) await new Promise((r) => setTimeout(r, 500));
    }
    running = false;
    redraw(true);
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
  function tick() {
    if (signal.aborted || document.hidden || !chrome.runtime?.id) return;
    const now = Date.now();
    if (
      (subs.version !== syncVersion || subs.more || now - state.synced > ttl) &&
      now - (subs.tried || 0) > ttl
    ) {
      subs.tried = now;
      sync(false);
    }
    streams.tickLive();
    refresh(unique(state.groups.flatMap((g) => g.ids)), false, false);
  }
  return {
    state,
    cache,
    durations,
    ...streams,
    save,
    importGroups,
    sync,
    refresh,
    tick,
    collectRows,
    allChannels,
    channelLabel,
    avatar,
    progress: () => progress,
    message: () => progress || subs.note || '',
    loading: (id) => queue.has(id) || active.has(id),
    failed: (id) => retry.has(id),
  };
}
