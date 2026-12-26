// One queue for every YouTube tab. Only public channel feeds are fetched here.
const pending = new Map();
const waiting = [];
let running = 0;
let resumeAt = 0;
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
  const response = await fetch('https://www.youtube.com/feeds/videos.xml?channel_id=' + id, {
    credentials: 'omit',
    signal: AbortSignal.timeout(12000),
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
chrome.action.onClicked.addListener(async (tab) => {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'manage' });
  } catch {
    await chrome.tabs.create({ url: 'https://www.youtube.com/#my-subs/manage' });
  }
});
