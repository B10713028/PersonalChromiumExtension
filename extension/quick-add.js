// Bind to the native subscribe control for the current channel/video only.
// Native navigation may replace this control without reloading the document.
function subscriptionShortcut(api, manager, signal) {
  const { host, box } = SubUI.surface('shortcut');
  const add = SubUI.tool(
    '加入群組',
    () => {
      update();
      if (host.isConnected && current) manager.quick(current, add, label);
    },
    'plus',
  );
  box.append(add);
  let current = '',
    label = '',
    scheduled = 0;
  function visible(node) {
    return (
      node?.getClientRects().length &&
      node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  }
  function getTarget() {
    const watch = location.pathname === '/watch';
    const path = location.pathname.split('/');
    if (!watch && !/^\/(?:@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/|$)/.test(location.pathname)) return;
    const selector = watch
      ? 'ytd-watch-flexy:not([hidden]) ytd-watch-metadata #owner, ytd-watch-metadata:not([hidden]) #owner, ytd-video-secondary-info-renderer #owner'
      : 'yt-page-header-renderer, ytd-c4-tabbed-header-renderer, yt-page-header-view-model, #channel-header';
    const root = [...document.querySelectorAll(selector)].find(visible);
    if (!root) return;
    const video = root.closest('ytd-watch-flexy')?.getAttribute('video-id');
    if (watch && video && video !== new URL(location.href).searchParams.get('v')) return;
    const link = root.querySelector(
      'ytd-video-owner-renderer a[href^="/@"], a[href^="/@"], a[href^="/channel/"]',
    );
    const slug = watch ? link?.getAttribute('href')?.split('/')[1] : path[1];
    const match = api.state.channels.find(
      (c) => c.handle && slug && c.handle.toLowerCase() === slug.toLowerCase(),
    );
    const id =
      (watch
        ? link?.getAttribute('href')?.match(/^\/channel\/(UC[\w-]{22})/)?.[1]
        : path[1] === 'channel'
          ? path[2]
          : null) ||
      match?.id ||
      nativeId(root) ||
      (!watch &&
      performance.getEntriesByType('navigation')[0]?.name.split(/[?#]/)[0] ===
        location.origin + location.pathname
        ? document.querySelector('link[rel=canonical]')?.href.match(/\/channel\/(UC[\w-]{22})/)?.[1]
        : null);
    if (!SubCore.channelId.test(id)) return;
    const native = root.querySelector('ytd-subscribe-button-renderer');
    const hasState = native?.hasAttribute('subscribed') && native.getAttribute('subscribed') !== 'false';
    let control;
    if (native && visible(native)) {
      // The watch page keeps a hidden "Subscribed" button even for guests.
      if (!hasState) return;
      control = native.closest('#subscribe-button') || native;
    } else {
      const buttons = [...root.querySelectorAll('button')].filter(visible);
      const subscribed = buttons.find(
        (b) =>
          /^(已訂閱|已订阅|subscribed)$/i.test(b.textContent.trim()) ||
          /^(已訂閱|已订阅|subscribed\b)/i.test(b.ariaLabel || '') ||
          b.closest('yt-subscribe-button-view-model[subscribed]:not([subscribed="false"])'),
      );
      if (!subscribed) return;
      control =
        subscribed.closest(
          '.ytFlexibleActionsViewModelAction, yt-subscribe-button-view-model, button-view-model',
        ) || subscribed;
    }
    const title = root.querySelector('ytd-channel-name a, h1, #channel-name a')?.textContent.trim();
    return { id, title, control };
  }
  function nativeId(root) {
    let id;
    const receive = (e) => {
      if (typeof e.detail === 'string' && SubCore.channelId.test(e.detail)) id = e.detail;
    };
    root.addEventListener('my-subs-current-id', receive, { once: true });
    root.dispatchEvent(new Event('my-subs-get-id', { bubbles: true }));
    root.removeEventListener('my-subs-current-id', receive);
    return id;
  }
  function update() {
    const target = getTarget();
    if (!target || current !== target.id || host.previousElementSibling !== target.control) {
      manager.dismissShortcut();
      host.remove();
      current = '';
    }
    if (!target) return;
    current = target.id;
    label = target.title || api.channelLabel(current);
    if (!host.isConnected) target.control.after(host);
  }
  function schedule() {
    if (scheduled) return;
    scheduled = setTimeout(() => {
      scheduled = 0;
      update();
    }, 120);
  }
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['subscribed', 'aria-label', 'hidden', 'video-id'],
  });
  window.addEventListener(
    'yt-navigate-start',
    () => {
      host.remove();
      current = '';
      manager.dismissShortcut();
    },
    { signal },
  );
  window.addEventListener('yt-navigate-finish', schedule, { signal });
  window.addEventListener('resize', schedule, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(scheduled);
    observer.disconnect();
    host.remove();
  });
  schedule();
  return schedule;
}
