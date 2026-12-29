// The feed is fast but incomplete. A missing card is not evidence that a stream ended.
function mergeStreams(live, cards, { source, channel, now = Date.now(), subscribed }) {
  const items = new Map(live.items.map((item) => [item.id, item]));
  const status = live.status;
  if (source === 'feed') {
    for (const [id, s] of Object.entries(status)) {
      if (now - s.at > (s.kind === 'replay' ? 30 * 86400000 : 1800000)) delete status[id];
    }
    for (const [id, item] of items) {
      if (!status[id] || (item.channel && subscribed.size && !subscribed.has(item.channel))) items.delete(id);
      else if (!item.channel && !item.observed) items.delete(id);
    }
    live.at = now;
    live.problem = '';
  }
  if (channel) {
    const current = new Set(cards.filter((c) => c.kind === 'live').map((c) => c.id));
    for (const [id, item] of items) {
      if (item.channel === channel.id && !current.has(id)) {
        items.delete(id);
        status[id] = { kind: 'replay', at: now };
      }
    }
  }
  for (const card of cards) {
    const old = items.get(card.id);
    if (card.kind === 'video') {
      if (status[card.id]?.kind === 'upcoming') delete status[card.id];
      continue;
    }
    status[card.id] = { kind: card.kind, at: now };
    if (card.kind !== 'live') {
      items.delete(card.id);
      continue;
    }
    const id = channel?.id || card.channel || old?.channel || '';
    if (id && subscribed.size && !subscribed.has(id)) {
      items.delete(card.id);
      continue;
    }
    items.set(card.id, {
      ...card,
      channel: id,
      name: channel?.name || card.name || old?.name || '',
      observed: source === 'visible',
      feedAt: source === 'feed' ? now : old?.feedAt || 0,
    });
  }
  live.items = [...items.values()];
}

function subscriptionLive(state, redraw, persist, signal, rememberDurations) {
  const minute = 60000,
    period = 30 * minute;
  const live = { items: [], status: {}, at: 0, problem: '' };
  let scan = { checks: {} },
    checking,
    timer,
    scanning = false;
  const priority = new Map();
  signal.addEventListener('abort', () => clearTimeout(timer));
  const subscribed = () => new Set(state.channels.map((c) => c.id));
  function setLive(key, value) {
    if (key === 'live' && value) Object.assign(live, value);
    if (key === 'streamScan' && value) scan = value;
  }
  // Serialize short batches across tabs. Always merge into the latest stored list.
  function locked(job) {
    return navigator.locks.request('my-subs:live', async () => {
      if (signal.aborted || !chrome.runtime?.id) return;
      const latest = await chrome.storage.local.get(['live', 'streamScan']);
      for (const [key, value] of Object.entries(latest)) setLive(key, value);
      if (!signal.aborted) return job();
    });
  }
  function prioritize(manual) {
    const candidates = new Set(SubYT.guideLive(state.channels));
    for (const item of live.items) {
      if (item.channel && (manual || item.feedAt !== live.at)) candidates.add(item.channel);
    }
    for (const id of candidates) priority.set(id, manual || priority.get(id) || false);
  }
  function scheduleScan(delay = 0) {
    if (
      signal.aborted ||
      document.hidden ||
      !chrome.runtime?.id ||
      !state.channels.length ||
      scanning ||
      timer
    )
      return;
    timer = setTimeout(runBatch, delay);
  }
  function due(id, now) {
    return now - (scan.checks[id]?.at || 0) >= period;
  }
  function scanNote() {
    const now = Date.now();
    if (scan.pausedUntil > now) return 'YouTube 暫時限制請求，稍後自動重試';
    const total = state.channels.length;
    if (!total) return '';
    const done = state.channels.filter((c) => !due(c.id, now)).length;
    const failed = state.channels.filter((c) => scan.checks[c.id]?.failed && !due(c.id, now)).length;
    const text = done < total ? '分批檢查頻道 ' + done + ' / ' + total : '已檢查 ' + total + ' 個頻道';
    return text + (failed ? '，其中 ' + failed + ' 個未能確認' : '');
  }
  async function runBatch() {
    timer = null;
    if (!chrome.runtime?.id || document.hidden || scanning) return;
    scanning = true;
    let delay;
    try {
      await locked(async () => {
        const now = Date.now();
        if (document.hidden || scan.pausedUntil > now) return;
        if (scan.nextAt > now) {
          delay = scan.nextAt - now;
          return;
        }
        const ids = subscribed();
        const batch = [];
        // Reserve a place in each batch for the next unchecked subscription.
        const pending = [...ids].filter((id) => due(id, now));
        for (const [id, manual] of priority) {
          priority.delete(id);
          if (ids.has(id) && now - (scan.checks[id]?.at || 0) >= (manual ? 3000 : 55000)) batch.push(id);
          if (batch.length === (pending.length ? 1 : 2)) break;
        }
        for (const id of pending) {
          if (batch.length === 2) break;
          if (!batch.includes(id)) batch.push(id);
        }
        if (!batch.length) return;
        const results = await Promise.all(
          batch.map(async (id) => {
            try {
              const contents = await SubYT.page('/channel/' + id + '/streams', signal);
              return { id, cards: SubYT.channelStreams(contents, id) };
            } catch (error) {
              return { id, error };
            }
          }),
        );
        const checkedAt = Date.now();
        let changed = false;
        for (const { id, cards, error } of results) {
          const channel = state.channels.find((c) => c.id === id);
          if (!channel) continue;
          if (error?.retryAt) {
            scan.pausedUntil = Math.max(scan.pausedUntil || 0, error.retryAt);
            continue;
          }
          scan.checks[id] = { at: checkedAt, failed: !!error };
          if (error) continue;
          rememberDurations(cards);
          if (!cards.some((v) => v.kind === 'live') && !live.items.some((v) => v.channel === id)) continue;
          mergeStreams(
            live,
            cards.filter((v) => v.kind === 'live'),
            { channel, now: checkedAt, subscribed: ids },
          );
          changed = true;
        }
        scan.nextAt = checkedAt + 3000;
        const update = { streamScan: scan };
        if (changed) update.live = live;
        await persist(update);
        if (priority.size || state.channels.some((c) => due(c.id, checkedAt))) delay = 3000;
      });
    } finally {
      scanning = false;
      if (delay !== undefined) scheduleScan(delay);
    }
  }
  function refreshLive(manual = false) {
    if (checking) return checking;
    checking = locked(async () => {
      if (scan.pausedUntil > Date.now()) return;
      if (!manual && Date.now() - (scan.feedAttempt || live.at) < 59000) return;
      scan.feedAttempt = Date.now();
      const ids = subscribed();
      for (const id of Object.keys(scan.checks)) if (!ids.has(id)) delete scan.checks[id];
      try {
        const cards = SubYT.feedCards(await SubYT.page('/feed/subscriptions', signal));
        if (!cards.length) throw Error('沒有讀到影片');
        rememberDurations(cards);
        mergeStreams(live, cards, { source: 'feed', subscribed: ids });
      } catch (error) {
        if (error.retryAt) scan.pausedUntil = error.retryAt;
        live.problem =
          live.at || live.items.length
            ? '無法更新直播，暫時顯示上次的結果。'
            : '無法讀取訂閱頁，請確認已登入 YouTube。';
      }
      await persist({ live, streamScan: scan });
    }).finally(() => {
      checking = null;
      if (signal.aborted) return;
      prioritize(manual);
      scheduleScan();
      redraw();
    });
    redraw();
    return checking;
  }
  function tickLive() {
    if (!state.channels.length && !state.groups.length && location.hash !== '#my-subs/live') return;
    prioritize(false);
    if (Date.now() - (scan.feedAttempt || live.at) >= 59000) refreshLive();
    else scheduleScan();
  }
  function observeSubscriptions() {
    if (location.pathname !== '/feed/subscriptions') return;
    const rows = SubYT.visibleCards();
    rememberDurations(rows);
    const cards = rows.filter((c) => c.kind !== 'video');
    if (
      !cards.some(
        (c) =>
          live.status[c.id]?.kind !== c.kind ||
          (c.kind === 'live' && !live.items.some((item) => item.id === c.id)),
      )
    )
      return;
    locked(async () => {
      mergeStreams(live, cards, { source: 'visible', subscribed: subscribed() });
      await persist({ live });
    });
  }
  function classifyStreams() {
    if (!location.pathname.endsWith('/streams')) return;
    const script = [...document.scripts].find((s) => !s.src && s.textContent.includes('var ytInitialData ='));
    if (!script) return;
    const channel = state.channels.find(
      (c) =>
        location.pathname === '/channel/' + c.id + '/streams' ||
        (c.handle && location.pathname === '/' + c.handle + '/streams'),
    );
    if (!channel) return;
    let cards;
    try {
      cards = SubYT.channelStreams(SubYT.initial(script.textContent), channel.id);
    } catch {
      return;
    }
    locked(async () => {
      rememberDurations(cards);
      mergeStreams(live, cards, { channel, subscribed: subscribed() });
      await persist({ live });
    });
  }
  return {
    live,
    setLive,
    refreshLive,
    tickLive,
    observeSubscriptions,
    classifyStreams,
    scanNote,
    checking: () => Boolean(checking),
  };
}
