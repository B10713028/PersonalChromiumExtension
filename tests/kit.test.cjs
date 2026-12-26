const test = require('node:test');
const assert = require('node:assert/strict');
global.SubCore = require('../extension/core.js');
const kit = require('../extension/kit.js');

test('tab addresses are normalized and excluded domains include their subdomains', () => {
  for (const invalid of [
    'brave://settings',
    'chrome://newtab',
    'about:blank',
    'data:text/plain,abc',
    'file://server/share/a',
    'file:////server/share',
    'file:///%5cserver/',
    'https://example.com/\nfoo',
    'javascript:void(0)',
  ]) {
    assert.equal(kit.safeURL(invalid), '');
  }
  assert.equal(kit.safeURL('https://user:pwd@example.com/path'), 'https://example.com/path');
  assert.equal(kit.safeURL('file:///C:/docs/one.txt'), 'file:///C:/docs/one.txt');
  const prefs = kit.prefs({ exclude: '*.Site.example, calendar.example' });
  assert.equal(kit.excluded('https://wiki.site.example', prefs), true);
  assert.equal(kit.excluded('https://othersite.example', prefs), false);
});
test('native groups with the same key remain distinct across merge, move, and deduplication', () => {
  const book = kit.empty();
  const a = kit.group('one'),
    b = kit.group('two');
  for (const g of [a, b]) {
    g.nativeGroups.push({ key: 'g0', title: g.name, color: 'blue' });
    g.tabs.push({ id: g.name, url: 'https://example.com/', nativeGroupKey: 'g0' });
    book.groups.push(g);
  }
  kit.edit(book, { kind: 'merge', ids: [a.id, b.id] });
  assert.equal(new Set(a.tabs.map((t) => t.nativeGroupKey)).size, 2);
  const c = kit.group('destination');
  book.groups.push(c);
  kit.edit(book, { kind: 'moveTab', id: a.id, to: c.id, tab: 'two' });
  assert.equal(c.nativeGroups[0].title, 'two');
  assert.equal(a.nativeGroups.length, 1);
  kit.edit(book, { kind: 'merge', ids: [a.id, c.id] });
  kit.edit(book, { kind: 'dedupe', id: a.id });
  assert.equal(a.tabs.length, 1);
  assert.equal(a.nativeGroups.length, 1);
});
test('imports validate individual URLs and do not reuse backup IDs or override preferences', () => {
  const data = SubCore.backup('tabs', {
    settings: { close: false },
    tabs: {
      folders: [{ name: 'F', id: 'old' }],
      groups: [
        {
          id: 'g',
          folderId: 'old',
          name: 'A',
          updatedAt: 12345,
          tabs: [
            { id: 'tab', url: 'https://one.example/' },
            { id: 'bad', url: 'brave://settings' },
          ],
        },
      ],
    },
  });
  const result = kit.unpack(data, []);
  assert.equal(result.skipped, 1);
  assert.equal(result.settings, undefined);
  const { folders, groups } = result.book;
  assert.equal(groups[0].folderId, folders[0].id);
  assert.equal(groups[0].updatedAt, 12345);
  assert.notEqual(folders[0].id, 'old');
  assert.notEqual(groups[0].tabs[0].id, 'tab');
  assert.throws(() => kit.unpack({ ...data, version: 999 }, []));
});
test('only current toolbox backups are accepted', () => {
  for (const raw of [
    { format: 'youtube-video-notes', version: 1, notes: [] },
    { format: 'tabs-saver-export', version: 1, folders: [], groups: [] },
    { format: 'my-subscriptions-v1', groups: [] },
    { 旅行: ['UC' + '3'.repeat(22)] },
    { ...kit.pack('all', kit.empty(), [], kit.defaultPrefs(), SubCore.defaults()), version: 1 },
  ])
    assert.throws(() => kit.unpack(raw, []), /個人工具箱/);
  for (const [kind, key] of [
    ['notes', 'notes'],
    ['tabs', 'book'],
    ['subscriptions', 'groups'],
  ]) {
    const data = kit.pack(kind, kit.empty(), [], kit.defaultPrefs(), SubCore.defaults());
    assert.equal(data.kind, kind);
    assert.equal(data.version, 2);
    assert.deepEqual(kit.unpack(data, [])[key], key === 'book' ? kit.empty() : []);
  }
});
test('full backups cover settings, notes, sidebar and subscription groups without the subscription cache', () => {
  const yt = SubCore.defaults();
  yt.channels.push({ id: 'UC' + '3'.repeat(22), name: 'private' });
  yt.groups.push(SubCore.makeGroup('Work', [yt.channels[0].id]));
  yt.expanded = [yt.groups[0].id];
  const notes = [{ videoId: 'abcdefghijk', text: '漢字\n筆記', updatedAt: 123, title: 'Work', open: true }];
  const data = kit.pack('all', kit.empty(), notes, { ...kit.defaultPrefs(), font: 24 }, yt);
  assert.ok(!JSON.stringify(data).includes('private'));
  const parsed = kit.unpack(data, yt.channels);
  assert.equal(parsed.settings.font, 24);
  assert.equal(parsed.sidebar.expanded[0], parsed.groups[0].id);
  assert.deepEqual(parsed.notes, notes);
  assert.throws(() => kit.unpack({ ...data, notes: [...notes, ...notes] }, []));
});
test('notes over the limit and invalid video ids cannot replace saved text', () => {
  assert.throws(() => kit.note({ videoId: '123', text: 'fail' }));
  assert.throws(() => kit.note({ videoId: '01234567890', text: 'a'.repeat(100001) }));
  assert.equal(kit.note({ videoId: '01234567890', text: 'a'.repeat(100000) }).text.length, 100000);
});
