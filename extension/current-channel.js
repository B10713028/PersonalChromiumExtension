// Only expose the public channel ID associated with the visible YouTube header.
document.addEventListener('my-subs-get-id', (event) => {
  const root = event.target;
  if (!(root instanceof HTMLElement)) return;
  let id;
  if (location.pathname === '/watch') {
    const owner = root.querySelector('ytd-video-owner-renderer');
    id =
      owner?.data?.navigationEndpoint?.browseEndpoint?.browseId ||
      root.querySelector('ytd-subscribe-button-renderer')?.data?.channelId;
  } else {
    const page = root.closest('ytd-browse');
    id =
      page?.data?.metadata?.channelMetadataRenderer?.externalId ||
      page?.data?.header?.c4TabbedHeaderRenderer?.channelId ||
      root.querySelector('ytd-subscribe-button-renderer')?.data?.channelId;
  }
  if (/^UC[\w-]{22}$/.test(id)) root.dispatchEvent(new CustomEvent('my-subs-current-id', { detail: id }));
});
