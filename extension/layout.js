// Use the space that YouTube actually covers, including the second sticky row
// some Home layouts keep above the feed. Avoid double-counting native margins.
function subscriptionLayout(host, signal) {
  let frame = 0,
    bottom = 0;
  const selector =
    '#masthead-container, ytd-masthead, #frosted-glass, #chips-wrapper, ytd-feed-filter-chip-bar-renderer';
  const observed = new Set();
  const resize = new ResizeObserver(schedule);
  function measure() {
    frame = 0;
    if (!host.isConnected) {
      resize.disconnect();
      observed.clear();
      return;
    }
    const rect = host.getBoundingClientRect();
    const bars = [...document.querySelectorAll(selector)];
    const elements = new Set([host.parentElement, ...bars]);
    for (const node of observed) {
      if (!elements.has(node)) {
        resize.unobserve(node);
        observed.delete(node);
      }
    }
    for (const node of elements)
      if (!observed.has(node)) {
        resize.observe(node);
        observed.add(node);
      }
    bottom = 0;
    const boxes = bars.map((node) => node.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    for (const box of boxes) {
      if (box.width > rect.width / 2 && box.top <= bottom + 3 && box.height < 220)
        bottom = Math.max(bottom, box.bottom);
    }
    const space = Math.max(0, Math.ceil(bottom - rect.top - window.scrollY));
    const offset = space + 'px';
    if (host.style.getPropertyValue('--subs-offset') !== offset)
      host.style.setProperty('--subs-offset', offset);
  }
  function schedule() {
    if (!frame && (host.isConnected || observed.size)) frame = requestAnimationFrame(measure);
  }
  window.addEventListener('resize', schedule, { signal });
  window.visualViewport?.addEventListener('resize', schedule, { signal });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
  });
  return { schedule, bottom: () => bottom };
}
