// Read only the IDs and titles of rows YouTube has rendered as the user scrolls.
// Page scripts do not have access to extension storage or privileged APIs.
(() => {
  document.addEventListener('my-subs-read-rows', () => {
    if (location.pathname !== '/feed/channels') return;
    const items = [];
    for (const row of document.querySelectorAll(
      'ytd-browse:not([hidden]) ytd-channel-renderer, ytd-browse:not([hidden]) yt-lockup-view-model',
    )) {
      const info = row.data || row.data_ || row.model;
      const id = info?.channelId || info?.contentId;
      const name =
        info?.title?.simpleText ||
        info?.title?.runs?.[0]?.text ||
        info?.metadata?.lockupMetadataViewModel?.title?.content;
      if (id && name) items.push({ id, name });
    }
    if (items.length)
      document.dispatchEvent(new CustomEvent('my-subs-rows', { detail: JSON.stringify(items) }));
  });
})();
