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
  const old = {
    format: 'tabs-saver-export',
    version: 1,
    settings: { close: false },
    folders: [{ name: 'F', id: 'old' }],
    groups: [
      {
        id: 'g',
        folderId: 'old',
        name: 'A',
        tabs: [
          { id: 'tab', url: 'https://one.example/' },
          { id: 'bad', url: 'brave://settings' },
        ],
      },
    ],
  };
  const result = kit.unpack(old, []);
  assert.equal(result.skipped, 1);
  assert.equal(result.settings, undefined);
  const { folders, groups } = result.book;
  assert.equal(groups[0].folderId, folders[0].id);
  assert.notEqual(folders[0].id, 'old');
  assert.notEqual(groups[0].tabs[0].id, 'tab');
  assert.throws(() => kit.unpack({ ...old, version: 999 }, []));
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
  assert.throws(() => kit.unpack({ ...data, notes: { ...data.notes, notes: [...notes, ...notes] } }, []));
});
test('notes over the limit and invalid video ids cannot replace saved text', () => {
  assert.throws(() => kit.note({ videoId: '123', text: 'fail' }));
  assert.throws(() => kit.note({ videoId: '01234567890', text: 'a'.repeat(100001) }));
  assert.equal(kit.note({ videoId: '01234567890', text: 'a'.repeat(100000) }).text.length, 100000);
});
