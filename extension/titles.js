function tabTitle(raw) {
  const value = Kit.clean(raw?.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''), 500);
  return /^(YouTube|https?:\/\/\S+)$/i.test(value) ? '' : value;
}

// One public lookup at a time. Never block saves while waiting for YouTube.
let titleJob;
let resumeTitlesAt = 0;
const retryTitle = new Map();
async function titleRequest(url, signal) {
  const response = await fetch(url, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (response.status === 429) resumeTitlesAt = Date.now() + 300000;
  return response;
}
async function publicTitle(videoId, signal) {
  const watch = 'https://www.youtube.com/watch?v=' + videoId;
  const url = new URL('https://www.youtube.com/oembed');
  url.searchParams.set('format', 'json');
  url.searchParams.set('url', watch);
  const response = await titleRequest(url, signal);
  if (response.ok) return Kit.clean((await response.json()).title, 500);
  // Some public videos disable embedding. Only trust matching player metadata.
  if (![401, 403, 404].includes(response.status)) return '';
  const page = await titleRequest(watch, signal);
  if (!page.ok) return '';
  const details = /"videoDetails":\s*\{\s*"videoId":\s*"([\w-]+)",\s*"title":\s*("(?:[^"\\]|\\.)*")/.exec(
    await page.text(),
  );
  return details?.[1] === videoId ? Kit.clean(JSON.parse(details[2]), 500) : '';
}
chrome.storage.local.onChanged.addListener(({ features }) => {
  if (features && !SubCore.features(features.newValue).notes) {
    titleJob?.abort();
    titleJob = null;
  }
});
async function refreshTitles() {
  if (titleJob || Date.now() < resumeTitlesAt) return;
  const job = new AbortController();
  titleJob = job;
  try {
    if (!(await Vault.features()).notes) return;
    for (const { videoId, title } of await Vault.notes()) {
      if (job.signal.aborted || Date.now() < resumeTitlesAt) break;
      if (title || !SubCore.videoId.test(videoId) || retryTitle.get(videoId) > Date.now()) continue;
      try {
        const name = await publicTitle(videoId, job.signal);
        if (name) {
          await ordered(async () => {
            if (!job.signal.aborted && (await Vault.features()).notes) await Vault.fillTitle(videoId, name);
          });
        } else retryTitle.set(videoId, Date.now() + 3600000);
      } catch {
        if (job.signal.aborted) break;
        retryTitle.set(videoId, Date.now() + 60000);
      }
    }
  } finally {
    if (titleJob === job) titleJob = null;
  }
}
