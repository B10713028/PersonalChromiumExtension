// Only layout signals cross the page boundary. The editor and its data live on the extension origin.
function mountNote(signal) {
  const panel = document.createElement('div');
  panel.id = 'toolbox-video-notes';
  panel.style.cssText = 'width:100%;min-width:0;margin-bottom:16px;display:none';
  const frame = document.createElement('iframe');
  frame.title = '影片筆記';
  frame.style.cssText = 'width:100%;height:100%;display:block;border:0;border-radius:14px';
  frame.src = chrome.runtime.getURL('note.html');
  panel.attachShadow({ mode: 'closed' }).append(frame);
  let opened = false,
    scheduled,
    player,
    current = '',
    lastTheme,
    active = false;
  const resize = new ResizeObserver(schedule);
  const classes = new MutationObserver(schedule);
  const dark = () => document.documentElement.hasAttribute('dark');
  function height() {
    const preferred = player?.getBoundingClientRect().height || 380;
    const h = opened ? Math.max(180, Math.min(innerHeight * 0.78, preferred)) : 50;
    const value = Math.round(h) + 'px';
    if (panel.style.height !== value) panel.style.height = value;
  }
  function layout() {
    scheduled = 0;
    if (!chrome.runtime?.id) {
      panel.remove();
      return;
    }
    const flex = document.querySelector('ytd-watch-flexy:not([hidden])');
    const id =
      location.pathname === '/watch'
        ? new URLSearchParams(location.search).get('v')
        : location.pathname.match(/^\/live\/([^/]+)$/)?.[1];
    if (
      !flex ||
      !SubCore.videoId.test(id) ||
      document.fullscreenElement ||
      (flex.getAttribute('video-id') && flex.getAttribute('video-id') !== id)
    ) {
      panel.style.display = 'none';
      active = false;
      return;
    }
    const next = flex.querySelector('#movie_player');
    if (player !== next) {
      resize.disconnect();
      classes.disconnect();
      player = next;
      if (player) {
        resize.observe(player);
        classes.observe(player, { attributes: true, attributeFilter: ['class'], subtree: true });
      }
    }
    const chat = flex.querySelector('ytd-live-chat-frame iframe');
    let path = '';
    if (chat) {
      try {
        path = chat.contentWindow.location.pathname;
      } catch {}
      if (!path || path === 'blank' || path === '/live_chat') scheduled = setTimeout(layout, 850);
    }
    const live =
      path === '/live_chat' ||
      player?.matches('.ytp-live') ||
      player?.querySelector('.ytp-live') ||
      flex.matches('[is-live]:not([is-live="false"])') ||
      (player?.matches('.ad-showing') && (!active || id !== current) && path !== '/live_chat_replay');
    if (live) {
      panel.style.display = 'none';
      active = false;
      return;
    }
    const side = flex.querySelector('#secondary-inner');
    const visible = (n) =>
      n?.getClientRects().length && n.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const first = side && [...side.children].find((n) => n !== panel);
    const below = [
      ...flex.querySelectorAll('ytd-playlist-panel-renderer#playlist,#chat-container,#related'),
    ].find(visible);
    const marker =
      visible(side) &&
      first &&
      (side.contains(below) || [...side.children].some((c) => c !== panel && visible(c)))
        ? first
        : below;
    const parent = marker?.parentElement || (visible(side) ? side : null);
    if (!parent) {
      panel.style.display = 'none';
      active = false;
      return;
    }
    if (current !== id) opened = false;
    if (panel.parentElement !== parent || panel.nextElementSibling !== (marker || null)) {
      if (panel.isConnected && parent.moveBefore) parent.moveBefore(panel, marker || null);
      else parent.insertBefore(panel, marker || null);
    }
    panel.style.display = 'block';
    height();
    if (!active || current !== id || lastTheme !== dark()) {
      current = id;
      lastTheme = dark();
      active = true;
      chrome.runtime.sendMessage({ type: 'kit.video', dark: lastTheme, id }).catch(() => {});
    }
  }
  function schedule() {
    if (!scheduled) scheduled = setTimeout(layout, 100);
  }
  function onLayout(m, sender, reply) {
    if (m?.type !== 'kit.layout' || sender.url !== chrome.runtime.getURL('note.html')) return;
    if (current === m.id) {
      opened = m.open === true;
      height();
    }
    reply({ dark: dark() });
  }
  chrome.runtime.onMessage.addListener(onLayout);
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['dark', 'video-id', 'is-live', 'src', 'hidden'],
  });
  for (const event of ['resize', 'yt-navigate-finish', 'popstate', 'fullscreenchange'])
    window.addEventListener(event, schedule, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(scheduled);
    observer.disconnect();
    resize.disconnect();
    classes.disconnect();
    chrome.runtime.onMessage.removeListener(onLayout);
    panel.remove();
  });
  layout();
}
