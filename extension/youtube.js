const SubYT = (() => {
  const { channelId, videoId } = SubCore;
  // Read data already embedded in a YouTube page. Never run script from the response.
  function initial(source) {
    const match =
      /(?:var\s+ytInitialData|window\s*\[\s*["']ytInitialData["']\s*\])\s*=\s*(\{.*?\})\s*;\s*(?:<\/script>|$)/s.exec(
        source,
      );
    if (!match) throw Error('找不到頁面資料，請確認已登入 YouTube。');
    const obj = JSON.parse(match[1]);
    if (!obj.contents) throw Error('YouTube 沒有傳回訂閱內容，請確認登入狀態。');
    return obj.contents;
  }
  function checkLimit(r) {
    if (r.status !== 429) return;
    const hint = r.headers.get('Retry-After');
    const retry = Number(hint) ? Date.now() + Number(hint) * 1000 : Date.parse(hint);
    throw Object.assign(Error('請求過於頻繁'), { retryAt: Math.max(Date.now() + 300000, retry || 0) });
  }
  async function page(path, signal) {
    const r = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(16000)]),
    });
    checkLimit(r);
    if (!r.ok || new URL(r.url).pathname !== path) throw Error('無法讀取訂閱頁，請檢查登入狀態。');
    return initial(await r.text());
  }
  function visit(value, fn) {
    if (!value || typeof value !== 'object' || fn(value) === false) return;
    for (const child of Object.values(value)) visit(child, fn);
  }
  const text = (t) => t?.content || t?.simpleText || t?.runs?.map((r) => r.text).join('') || '';
  function seconds(value) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  }
  function durationFrom(labels) {
    for (const label of labels) {
      if (typeof label !== 'string') continue;
      const m = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)$/.exec(label.trim());
      if (!m || (m[1] && Number(m[2]) >= 60)) continue;
      const n = seconds(Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]));
      if (n) return n;
    }
  }
  function formatDuration(n) {
    if (!seconds(n)) return '';
    const pad = (part) => String(part).padStart(2, '0');
    const minutes = Math.floor(n / 60);
    const prefix = minutes >= 60 ? Math.floor(minutes / 60) + ':' + pad(minutes % 60) : minutes;
    return prefix + ':' + pad(n % 60);
  }
  async function videoDuration(id, signal) {
    if (!videoId.test(id)) return;
    const response = await fetch('/watch?v=' + id, {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    checkLimit(response);
    if (!response.ok) return;
    const match = /ytInitialPlayerResponse\s*=\s*(\{.*?\})\s*;\s*(?:<\/script>|var\s|$)/s.exec(
      await response.text(),
    );
    if (!match) return;
    const player = JSON.parse(match[1]);
    const details = player.videoDetails;
    const meta = player.microformat?.playerMicroformatRenderer;
    if (details?.videoId !== id || details.isLive || details.isUpcoming || meta?.liveBroadcastDetails?.isLiveNow)
      return;
    return seconds(details.lengthSeconds ?? meta?.lengthSeconds);
  }
  function avatarUrl(raw) {
    if (typeof raw !== 'string' || raw.length > 2048) return '';
    try {
      const url = new URL(raw, 'https://www.youtube.com');
      if (
        url.protocol === 'https:' &&
        /(^|\.)(ytimg\.com|ggpht\.com|googleusercontent\.com)$/.test(url.hostname)
      )
        return url.href;
    } catch {
      /* A missing or malformed avatar uses the channel initial. */
    }
    return '';
  }
  function channelAvatar(c) {
    const sources =
      c.thumbnail?.thumbnails ||
      c.avatar?.thumbnails ||
      c.contentImage?.avatarViewModel?.image?.sources ||
      c.contentImage?.decoratedAvatarViewModel?.avatar?.avatarViewModel?.image?.sources ||
      [];
    return avatarUrl((sources.find((s) => s.width >= 48) || sources[0])?.url);
  }
  function mergeChannel(map, c) {
    if (typeof c?.id !== 'string' || !channelId.test(c.id) || typeof c.name !== 'string' || !c.name.trim())
      return;
    const old = map.get(c.id);
    const handle =
      typeof c.handle === 'string' && c.handle.startsWith('@') ? c.handle.slice(0, 200) : old?.handle || '';
    const avatar = avatarUrl(c.avatar) || old?.avatar;
    map.set(c.id, { id: c.id, name: c.name.trim().slice(0, 150), handle, ...(avatar ? { avatar } : {}) });
  }
  function channelList(contents) {
    const channels = new Map();
    let more = false;
    visit(contents, (node) => {
      if (node.continuationItemRenderer || node.nextContinuationData?.continuation) more = true;
      const c = node.channelRenderer || node.gridChannelRenderer || node.lockupViewModel;
      if (!c) return;
      const id = c.channelId || c.contentId;
      const name = text(c.title || c.metadata?.lockupMetadataViewModel?.title);
      if (channelId.test(id) && name) {
        const path =
          c.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl ||
          c.rendererContext?.commandContext?.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata
            ?.url;
        mergeChannel(channels, {
          id,
          name,
          handle: path?.startsWith('/@') ? path.split('/')[1] : '',
          avatar: channelAvatar(c),
        });
        return false;
      }
    });
    return { channels: [...channels.values()], more };
  }
  function rss(xml, id) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.documentElement.localName !== 'feed' || doc.querySelector('parsererror'))
      throw Error('無法讀取頻道動態');
    const items = [];
    for (const e of doc.getElementsByTagName('entry')) {
      const value = (key) => e.getElementsByTagName(key)[0]?.textContent?.trim();
      const key = value('yt:videoId'),
        time = Date.parse(value('published'));
      if (!videoId.test(key) || !Number.isFinite(time) || value('yt:channelId') !== id) continue;
      const url = e.querySelector('link[rel="alternate"]')?.getAttribute('href') || '';
      const duration = seconds(e.getElementsByTagName('media:content')[0]?.getAttribute('duration'));
      items.push({
        id: key,
        channel: id,
        title: value('title') || key,
        time,
        kind: url.includes('/shorts/') ? 'short' : 'video',
        ...(duration && { duration }),
      });
    }
    if (!items.length && doc.querySelector('entry')) throw Error('頻道動態格式已變更');
    return { items, name: doc.querySelector('feed > title')?.textContent || id, at: Date.now() };
  }

  function kindFrom(labels, styles, isStreamTab = false) {
    if (
      /UPCOMING|即將直播|即將開始|預定發布|預定播出|排定時間|首播時間|Upcoming|Scheduled for|Premieres (?:in|on)/i.test(
        labels + ' ' + styles,
      )
    )
      return 'upcoming';
    if (
      /(?:^|[ _])LIVE(?:_NOW)?\b/.test(styles) ||
      /^(?:直播|直播中|正在直播|LIVE|LIVE NOW)$|人正在觀看| watching now/i.test(labels)
    )
      return 'live';
    if (
      isStreamTab ||
      /直播時間|曾經直播|已直播|串流直播時間|Streamed (?:live )?[\d]|Streamed live on/i.test(labels)
    )
      return 'replay';
    return 'video';
  }
  function feedCards(contents, streamTab = false) {
    const cards = new Map();
    visit(contents, (node) => {
      const v = node.videoRenderer || node.gridVideoRenderer || node.lockupViewModel;
      const id = v?.videoId || v?.contentId;
      if (!videoId.test(id)) return;
      const meta = v.metadata?.lockupMetadataViewModel;
      const title = text(v.title || meta?.title);
      if (!title) return;
      const badges = [],
        styles = [],
        lines = [];
      let channel = '',
        name = text(v.ownerText || v.shortBylineText);
      visit(v, (o) => {
        const badge =
          o.thumbnailBadgeViewModel || o.thumbnailOverlayTimeStatusRenderer || o.metadataBadgeRenderer;
        if (badge) {
          badges.push(typeof badge.text === 'string' ? badge.text : text(badge.text) || badge.label);
          styles.push(badge.badgeStyle || badge.style);
        }
        if (o.browseEndpoint && channelId.test(o.browseEndpoint.browseId) && !channel)
          channel = o.browseEndpoint.browseId;
        if (o.upcomingEventData) styles.push('UPCOMING');
      });
      const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
      for (const row of rows) for (const part of row.metadataParts || []) lines.push(text(part.text));
      if (!name && channel) name = lines[0];
      const labels = [...badges, ...lines, text(v.publishedTimeText), text(v.viewCountText)].filter(Boolean);
      let kind = kindFrom(labels.join(' · '), styles.join(' '), streamTab);
      if (kind !== 'upcoming' && badges.some((b) => /^(直播|直播中|正在直播|LIVE|LIVE NOW)$/i.test(b)))
        kind = 'live';
      const duration =
        kind !== 'live' && kind !== 'upcoming' &&
        (seconds(v.lengthSeconds) || durationFrom([text(v.lengthText), ...badges]));
      cards.set(id, { id, title, kind, channel, name: name || '', time: 0, ...(duration && { duration }) });
      return false;
    });
    return [...cards.values()];
  }
  // Some channels without a Streams tab return their Home tab (including
  // recommendations from other channels). Only trust the selected Streams tab.
  function channelStreams(contents, id) {
    const tabs =
      contents?.twoColumnBrowseResultsRenderer?.tabs || contents?.singleColumnBrowseResultsRenderer?.tabs;
    const selected = tabs?.find((t) => t.tabRenderer?.selected)?.tabRenderer;
    const endpoint = selected?.endpoint;
    const owner = endpoint?.browseEndpoint?.browseId;
    const path =
      endpoint?.commandMetadata?.webCommandMetadata?.url || endpoint?.browseEndpoint?.canonicalBaseUrl;
    if (!selected?.content || !path || (owner && owner !== id)) throw Error('無法確認頻道直播分頁');
    if (!/\/streams(?:[/?#]|$)/.test(path)) return [];
    return feedCards(selected.content, true).filter((v) => !v.channel || v.channel === id);
  }

  function guideLive(channels) {
    const found = new Set();
    const byPath = new Map();
    for (const { id, handle } of channels) {
      byPath.set('/channel/' + id, id);
      if (handle) byPath.set('/' + handle.toLowerCase(), id);
    }
    for (const row of document.querySelectorAll('ytd-guide-entry-renderer')) {
      const marker =
        '[line-end-style*="live" i], [is-live], [badge-style*="live" i], .badge-style-type-live-now, #live-badge:not([hidden])';
      const a = row.querySelector('a[href]');
      if (
        !a ||
        !(
          row.matches(marker) ||
          row.querySelector(marker) ||
          /直播中|正在直播|live now|currently live/i.test(a.getAttribute('aria-label') || '')
        )
      )
        continue;
      const path = a.pathname.match(/^\/(?:@[^/]+|channel\/[^/]+)/)?.[0];
      const id = byPath.get(path?.startsWith('/@') ? path.toLowerCase() : path);
      if (id) found.add(id);
    }
    return [...found];
  }
  // Additional rows that YouTube renders after the user scrolls the native list.
  function visibleChannels(known, doc = document) {
    const handles = new Map(known.filter((c) => c.handle).map((c) => [c.handle, c.id]));
    const names = new Map(known.map((c) => [c.id, c.name]));
    const result = new Map();
    for (const row of doc.querySelectorAll(
      'ytd-browse:not([hidden]) ytd-channel-renderer, ytd-browse:not([hidden]) yt-lockup-view-model',
    )) {
      const link = row.querySelector('a[href^="/channel/"],a[href^="/@"]');
      const path = link?.getAttribute('href') || '';
      const handle = path.startsWith('/@') ? path.split('/')[1] : '';
      const id =
        row.querySelector('a[href^="/channel/"]')?.getAttribute('href').split('/')[2] ||
        row.querySelector('[data-channel-external-id]')?.dataset.channelExternalId ||
        (handle && handles.get(handle));
      // A title container can also hold a hidden copy of the name for the tooltip.
      const name =
        names.get(id) ||
        row.querySelector('#channel-title #text, #text.ytd-channel-name, h3 a')?.innerText.trim() ||
        row.querySelector('#channel-title, h3')?.innerText.trim() ||
        link?.innerText.trim();
      const img = row.querySelector('img');
      if (channelId.test(id) && name)
        mergeChannel(result, { id, name, handle, avatar: img?.currentSrc || img?.src });
    }
    return [...result.values()];
  }
  // YouTube may append cards after the initial page. Keep any extra stream badges
  // the user sees, including those below the first batch of subscriptions.
  function visibleCards() {
    const result = new Map();
    const selector =
      'ytd-browse:not([hidden]) :is(ytd-rich-item-renderer,ytd-grid-video-renderer,ytd-video-renderer)';
    for (const row of document.querySelectorAll(selector)) {
      const a = row.querySelector('a[href^="/watch?v="]');
      if (!a) continue;
      const id = new URL(a.href).searchParams.get('v');
      if (!videoId.test(id)) continue;
      const title = row.querySelector('h3,#video-title')?.textContent?.trim();
      if (!title) continue;
      const labels = [
        ...row.querySelectorAll(
          'yt-badge-shape, ytd-badge-supported-renderer, ytd-thumbnail-overlay-time-status-renderer, .yt-badge-shape__text',
        ),
      ];
      const meta = row.querySelector('yt-content-metadata-view-model,#metadata-line')?.textContent || '';
      const marker = labels.some((n) => /^(直播|直播中|LIVE)$/i.test(n.textContent.trim())) ? 'LIVE' : '';
      const kind = kindFrom(labels.map((n) => n.textContent).join(' ') + meta, marker);
      const duration =
        kind !== 'live' && kind !== 'upcoming' && durationFrom(labels.map((n) => n.textContent));
      if (kind === 'video' && !duration) continue;
      const name =
        row.querySelector('a[href^="/@"], a[href^="/channel/"], ytd-channel-name')?.textContent.trim() || '';
      result.set(id, { id, title, name, kind, time: 0, ...(duration && { duration }) });
    }
    return [...result.values()];
  }
  return {
    initial,
    page,
    videoDuration,
    formatDuration,
    channelList,
    mergeChannel,
    avatarUrl,
    rss,
    feedCards,
    channelStreams,
    guideLive,
    visibleChannels,
    visibleCards,
    kindFrom,
  };
})();
if (typeof module !== 'undefined') module.exports = SubYT;
