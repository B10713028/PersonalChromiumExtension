// Read only public channel labels, avatars and IDs from rendered subscription rows.
// Page scripts do not have access to extension storage or privileged APIs.
(() => {
  document.addEventListener('my-subs-read-rows', () => {
    if (location.pathname !== '/feed/channels') return;
    const items = [];
    for (const row of document.querySelectorAll(
      'ytd-browse:not([hidden]) ytd-channel-renderer, ytd-browse:not([hidden]) yt-lockup-view-model',
    )) {
      const data = row.data || row.data_ || row.model;
      const info = data?.lockupViewModel || data?.channelRenderer || data;
      const id = info?.channelId || info?.contentId;
      const name =
        info?.title?.simpleText ||
        info?.title?.runs?.map((part) => part.text).join('') ||
        info?.metadata?.lockupMetadataViewModel?.title?.content;
      const src =
        info?.thumbnail?.thumbnails?.[0]?.url ||
        info?.contentImage?.avatarViewModel?.image?.sources?.[0]?.url ||
        info?.contentImage?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources?.[0]?.url ||
        row.querySelector('img')?.currentSrc;
      const handle = (
        row.querySelector('a[href^="/@"]')?.getAttribute('href') ||
        info?.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl ||
        info?.rendererContext?.commandContext?.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata
          ?.url
      )?.split('/')[1];
      if (id && name) items.push({ id, name, avatar: src, handle });
    }
    if (items.length)
      document.dispatchEvent(new CustomEvent('my-subs-rows', { detail: JSON.stringify(items) }));
  });
})();
