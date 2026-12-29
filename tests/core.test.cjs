const test = require('node:test');
const assert = require('node:assert/strict');
const core = (global.SubCore = require('../extension/core.js'));
const yt = require('../extension/youtube.js');
const channel = (i) => 'UC' + String(i).padStart(22, '0');
const [a, b, c] = [channel(1), channel(2), channel(3)];
const clip = (n, time = n) => ({ id: String(n).padStart(11, '0'), kind: 'video', time });

test('group changes never unsubscribe a channel or duplicate membership', () => {
  const g = core.makeGroup('旅行', [a, b]);
  const h = core.makeGroup('語言', [a]);
  core.assign(g, [b, c]);
  core.assign(g, [a], true);
  assert.deepEqual(g.ids, [b, c]);
  assert.deepEqual(h.ids, [a]);
  assert.deepEqual(core.move([a, b, c], c, a), [c, a, b]);
});
test('mixed channels, new count resets per group, hides upcoming and deduplicates', () => {
  const g = core.makeGroup('旅遊', [a, b]);
  const cache = { [a]: { items: [clip(1), clip(4)] }, [b]: { items: [clip(1), clip(2), clip(3)] } };
  const status = { [clip(4).id]: { kind: 'upcoming' }, [clip(3).id]: { kind: 'live' } };
  const items = core.timeline(g.ids, cache, status);
  assert.deepEqual(
    items.map((v) => v.time),
    [3, 2, 1],
  );
  assert.equal(items[0].kind, 'live');
  g.seen = 1;
  assert.equal(core.badge(g, 'new', cache, status), '2');
  g.seen = 3;
  assert.equal(core.badge(g, 'new', cache, status), '');
  assert.equal(core.badge(g, 'total', cache, status), '2');
});
test('subscription import warnings, merge and backup round trip', () => {
  const backup = (groups) => core.backup('subscriptions', { subscriptions: { groups } });
  const result = core.parseBackup(
    backup([
      { name: '旅行', ids: [a, b, b, 'bad'] },
      { name: '語言', ids: [b] },
    ]),
    [{ id: a }],
  );
  assert.deepEqual(result.missing, [b]);
  assert.equal(result.invalid.length, 1);
  const first = [core.makeGroup('旅行', [c])];
  const merged = core.mergeGroups(first, result.groups);
  assert.deepEqual(merged[0].ids, [c, a, b]);
  assert.deepEqual(first[0].ids, [c]);
  const restored = core.parseBackup(backup(merged), []);
  assert.deepEqual(
    restored.groups.map((g) => g.ids),
    [[c, a, b], [b]],
  );
  assert.throws(() => core.parseBackup({ 旅行: [a] }, []));
  assert.throws(() => core.parseBackup({ format: 'my-subscriptions-v1', groups: merged }, []));
  assert.throws(() => core.parseBackup(backup([{ name: '旅行', ids: ['bad'] }]), []));
});
test('subscription page handles channelRenderer and current lockups', () => {
  const data = {
    contents: {
      items: [
        { channelRenderer: { channelId: a, title: { simpleText: 'A' } } },
        {
          lockupViewModel: {
            contentId: b,
            metadata: { lockupMetadataViewModel: { title: { content: 'B' } } },
          },
        },
        { continuationItemRenderer: {} },
      ],
    },
  };
  const parsed = yt.initial('<script>var ytInitialData = ' + JSON.stringify(data) + ';</script>');
  assert.deepEqual(
    yt.channelList(parsed).channels.map((c) => c.id),
    [a, b],
  );
  assert.equal(yt.channelList(parsed).more, true);
  assert.throws(() => yt.initial('<html>login</html>'));
});
test('distinguish on air, scheduled, replay, and ordinary videos', () => {
  const cards = [
    ['直播', 'LIVE'],
    ['即將直播', 'DEFAULT'],
    ['直播時間：3 天前', 'DEFAULT'],
    ['5:44', 'DEFAULT'],
  ].map(([label, style], n) => ({
    videoRenderer: {
      videoId: clip(n).id,
      title: { simpleText: 'A' },
      thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { text: { simpleText: label }, style } }],
    },
  }));
  assert.deepEqual(
    yt.feedCards(cards).map((v) => v.kind),
    ['live', 'upcoming', 'replay', 'video'],
  );
  assert.equal(yt.feedCards(cards)[3].duration, 344);
  assert.equal(yt.kindFrom('300 watching now', ''), 'live');
  assert.equal(yt.kindFrom('Scheduled for 6pm', ''), 'upcoming');
});
test('only positive, complete duration labels produce thumbnail times', () => {
  const card = (text, badgeStyle = 'DEFAULT') => ({
    lockupViewModel: {
      contentId: clip(1).id,
      metadata: { lockupMetadataViewModel: { title: { content: 'Trailer 1:23' } } },
      badge: { thumbnailBadgeViewModel: { text, badgeStyle } },
    },
  });
  const replay = yt.feedCards(card('8:11:13'), true)[0];
  assert.equal(replay.duration, 29473);
  assert.equal(yt.formatDuration(replay.duration), '8:11:13');
  for (const label of ['0:00', '1:70', '1:61:01', 'LIVE', 'Starts at 4:30'])
    assert.equal(yt.feedCards(card(label))[0].duration, undefined);
  for (const style of ['LIVE', 'UPCOMING'])
    assert.equal(yt.feedCards(card('5:55', style))[0].duration, undefined);
  const gridVideoRenderer = {
    videoId: clip(2).id,
    title: { simpleText: 'Short' },
    lengthText: { runs: [{ text: '0:09' }] },
  };
  assert.equal(yt.feedCards({ gridVideoRenderer })[0].duration, 9);
  assert.deepEqual([undefined, 0, -1, 9, 60, 3599, 3600, 90002].map(yt.formatDuration), [
    '', '', '', '0:09', '1:00', '59:59', '1:00:00', '25:00:02',
  ]);
});
test('channel check trusts the selected Streams tab, not Home recommendations or titles', () => {
  const tab = {
    selected: true,
    endpoint: {
      browseEndpoint: { browseId: a },
      commandMetadata: { webCommandMetadata: { url: '/@test/streams' } },
    },
    content: ['UPCOMING', 'LIVE', 'DEFAULT'].map((tag, i) => ({
      lockupViewModel: {
        contentId: clip(i).id,
        metadata: { lockupMetadataViewModel: { title: { content: 'LIVE recorded' } } },
        badge: { thumbnailBadgeViewModel: { badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_' + tag } },
      },
    })),
  };
  const contents = { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: tab }] } };
  assert.deepEqual(
    yt.channelStreams(contents, a).map((v) => v.kind),
    ['upcoming', 'live', 'replay'],
  );
  assert.throws(() => yt.channelStreams(contents, b));
  tab.endpoint.commandMetadata.webCommandMetadata.url = '/@test/featured';
  assert.deepEqual(yt.channelStreams(contents, a), []);
});
test('300 subscriptions across 15 groups', () => {
  const ids = Array.from({ length: 300 }, (_, n) => channel(n));
  const cache = Object.fromEntries(
    ids.map((id, n) => [id, { items: Array.from({ length: 15 }, (_, i) => clip(n * 15 + i)) }]),
  );
  const groups = Array.from({ length: 15 }, (_, n) =>
    core.makeGroup('群組' + n, ids.slice(n * 20, n * 20 + 20)),
  );
  assert.equal(groups.flatMap((g) => core.timeline(g.ids, cache)).length, 4500);
});
