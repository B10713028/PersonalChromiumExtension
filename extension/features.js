// Each YouTube feature owns its events, requests and page elements until disabled.
(() => {
  const running = new Map();
  function apply(raw) {
    const enabled = SubCore.features(raw);
    for (const [key, start] of Object.entries({ subscriptions: startSubscriptions, notes: mountNote })) {
      if (!enabled[key]) {
        running.get(key)?.abort();
        running.delete(key);
      } else if (!running.has(key)) {
        const controller = new AbortController();
        running.set(key, controller);
        start(controller.signal);
      }
    }
  }
  let initialized = false;
  chrome.storage.local.onChanged.addListener((changes) => {
    if (!changes.features) return;
    initialized = true;
    apply(changes.features.newValue);
  });
  chrome.storage.local.get('features').then(({ features }) => {
    if (!initialized) apply(features);
  });
})();
