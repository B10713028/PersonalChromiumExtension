importScripts('core.js', 'kit.js', 'vault.js', 'shelf.js', 'commands.js', 'titles.js');
// One queue for every YouTube tab. Only public channel feeds are fetched here.
const pending = new Map();
const waiting = [];
let running = 0;
let resumeAt = 0;
let feeds = new AbortController();
chrome.storage.local.onChanged.addListener(({ features }) => {
  if (!features || SubCore.features(features.newValue).subscriptions) return;
  feeds.abort();
  feeds = new AbortController();
  for (const { id, resolve } of waiting.splice(0)) {
    pending.delete(id);
    resolve({ error: 'disabled' });
  }
});
function drain() {
  while (running < 3 && waiting.length) {
    const { id, resolve } = waiting.shift();
    running++;
    load(id)
      .then(resolve, () => resolve({ error: 'network' }))
      .finally(() => {
        pending.delete(id);
        running--;
        drain();
      });
  }
}
async function load(id) {
  if (Date.now() < resumeAt) return { error: 'busy' };
  const { signal } = feeds;
  if (!(await Vault.features()).subscriptions) return { error: 'disabled' };
  const response = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + id, {
    credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    redirect: 'error',
  });
  if (response.status === 429) resumeAt = Date.now() + 300000;
  if (!response.ok) return { error: String(response.status) };
  return { xml: await response.text() };
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== 'feed' || !/^UC[\w-]{22}$/.test(msg.id) || sender.origin !== 'https://www.youtube.com')
    return;
  const id = msg.id;
  if (!pending.has(id)) {
    pending.set(id, new Promise((resolve) => waiting.push({ id, resolve })));
    drain();
  }
  pending.get(id).then(reply);
  return true;
});
