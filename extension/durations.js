// Duration metadata is shared across groups and tabs, independently of RSS refreshes.
function subscriptionDurations(stored, signal) {
  const local = chrome.storage.local;
  const prefix = 'duration:';
  const cache = new Map();
  const visible = new Set();
  let cards = new Map();
  let pausedUntil = stored.durationPause || 0;
  let timer,
    running = false;

  const expired = [];
  for (const [key, entry] of Object.entries(stored)) {
    if (!key.startsWith(prefix)) continue;
    if (entry?.until > Date.now()) cache.set(key.slice(prefix.length), entry);
    else expired.push(key);
  }
  if (expired.length) local.remove(expired).catch(() => {});

  function cached(id) {
    const entry = cache.get(id);
    if (entry?.until > Date.now()) return entry;
  }
  function display(node) {
    const { id, kind } = node.dataset;
    const label = kind === 'live' ? '' : SubYT.formatDuration(cached(id)?.seconds);
    const badge = node.querySelector('.duration');
    if (!label) badge?.remove();
    else if (!badge) node.firstElementChild.append(SubUI.el('b', 'duration', label));
    else if (badge.textContent !== label) badge.textContent = label;
  }
  function update(key, value) {
    if (key === 'durationPause') pausedUntil = value || 0;
    else if (key.startsWith(prefix)) {
      const id = key.slice(prefix.length);
      if (value) cache.set(id, value);
      else cache.delete(id);
      if (cards.has(id)) display(cards.get(id));
    } else return false;
    return true;
  }
  async function remember(items) {
    if (signal.aborted) return;
    const changes = {};
    for (const { id, duration } of items) {
      if (!duration || cached(id)?.seconds === duration) continue;
      changes[prefix + id] = { seconds: duration, until: Date.now() + 30 * 86400000 };
      update(prefix + id, changes[prefix + id]);
    }
    if (Object.keys(changes).length) await local.set(changes).catch(() => {});
  }

  async function lookup(id) {
    try {
      const duration = await SubYT.videoDuration(id, signal);
      if (duration) {
        if (!cached(id)?.seconds) await remember([{ id, duration }]);
        return;
      }
    } catch (error) {
      if (signal.aborted) return;
      if (error.retryAt) {
        pausedUntil = Math.max(pausedUntil, error.retryAt);
        await local.set({ durationPause: pausedUntil }).catch(() => {});
        return;
      }
    }
    // A missing length should never prevent opening the video.
    if (!cached(id)?.seconds) cache.set(id, { until: Date.now() + 300000 });
  }
  function missing() {
    const ids = [];
    for (const node of visible) {
      const { id, kind } = node.dataset;
      if (!node.isConnected || kind === 'live' || cached(id)) continue;
      ids.push(id);
      if (ids.length === 2) break;
    }
    return ids;
  }
  function schedule(delay = 150) {
    if (signal.aborted || running || document.hidden || !chrome.runtime?.id) return;
    clearTimeout(timer);
    if (missing().length) timer = setTimeout(run, Math.max(delay, pausedUntil - Date.now()));
  }
  async function run() {
    running = true;
    try {
      // Check visibility again after waiting for another tab's pair of lookups.
      await navigator.locks.request('my-subs:durations', async () => {
        if (signal.aborted || document.hidden || pausedUntil > Date.now() || !chrome.runtime?.id) return;
        await Promise.all(missing().map(lookup));
      });
    } finally {
      running = false;
      schedule(300);
    }
  }
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && cards.get(target.dataset.id) === target) visible.add(target);
      else visible.delete(target);
    }
    schedule();
  });
  function sync(grid) {
    const next = new Map([...grid.children].map((node) => [node.dataset.id, node]));
    for (const [id, node] of cards) {
      if (next.get(id) === node) continue;
      observer.unobserve(node);
      visible.delete(node);
    }
    for (const [id, node] of next) {
      display(node);
      if (cards.get(id) !== node) observer.observe(node);
    }
    cards = next;
    schedule();
  }
  document.addEventListener('visibilitychange', () => schedule(), { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    observer.disconnect();
  });
  return { update, remember, sync };
}
