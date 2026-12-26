// Let YouTube load its own continuation rows within the same signed-in origin.
// The separate viewport scrolls independently; it never navigates the user's tab.
async function loadSubscriptionPages(channels, onProgress, signal) {
  signal.throwIfAborted();
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.inert = true;
  frame.style.cssText =
    'position:fixed;left:0;top:0;width:min(960px,100vw);height:min(680px,100vh);opacity:0;pointer-events:none;border:0;z-index:-1';
  frame.src = '/feed/channels';
  const firstCount = channels.size;
  let lastCount = firstCount,
    lastProgress = Date.now(),
    finishedSince = 0;
  const remove = () => frame.remove();
  signal.addEventListener('abort', remove);
  document.body.append(frame);
  try {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      const doc = frame.contentDocument;
      if (!chrome.runtime?.id || !frame.isConnected || Date.now() - lastProgress > 20000)
        throw Error('訂閱清單載入逾時');
      if (!doc || doc.location.pathname !== '/feed/channels' || !doc.scrollingElement) continue;
      let resolvedRows = 0;
      const accept = (e) => {
        if (typeof e.detail !== 'string' || e.detail.length > 2000000) return;
        let rows;
        try {
          rows = JSON.parse(e.detail);
        } catch {
          return;
        }
        if (Array.isArray(rows))
          for (const c of rows) {
            SubYT.mergeChannel(channels, c);
            if (channels.has(c?.id)) resolvedRows++;
          }
      };
      doc.addEventListener('my-subs-rows', accept, { once: true });
      doc.dispatchEvent(new Event('my-subs-read-rows'));
      doc.removeEventListener('my-subs-rows', accept);
      for (const c of SubYT.visibleChannels([...channels.values()], doc)) SubYT.mergeChannel(channels, c);
      if (channels.size !== lastCount) {
        lastProgress = Date.now();
        lastCount = channels.size;
        onProgress(lastCount);
      }
      const more = doc.querySelector(
        'ytd-browse:not([hidden]) ytd-continuation-item-renderer, ytd-browse:not([hidden]) yt-continuation-item-renderer',
      );
      const loading = doc.querySelector(
        'ytd-browse:not([hidden]) :is(tp-yt-paper-spinner[active],#spinner[active])',
      );
      const rows = doc.querySelectorAll(
        'ytd-browse:not([hidden]) :is(ytd-channel-renderer,yt-lockup-view-model)',
      ).length;
      const done =
        !more &&
        !loading &&
        rows > 0 &&
        channels.size > firstCount &&
        rows <= Math.max(channels.size, resolvedRows);
      finishedSince = done ? finishedSince || Date.now() : 0;
      if (finishedSince && Date.now() - finishedSince >= 1000 && Date.now() - lastProgress >= 1000) return;
      doc.defaultView.scrollTo({ top: doc.scrollingElement.scrollHeight, behavior: 'instant' });
    }
  } finally {
    signal.removeEventListener('abort', remove);
    frame.remove();
  }
}
