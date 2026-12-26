// Shared format rules for the worker, import previews and local regression tests.
const Kit = (() => {
  const colors = {
    grey: '灰',
    blue: '藍',
    red: '紅',
    yellow: '黃',
    green: '綠',
    pink: '粉紅',
    purple: '紫',
    cyan: '青',
    orange: '橘',
  };
  const uid = () => crypto.randomUUID();
  const clean = (s, n = 200) =>
    typeof s === 'string'
      ? s
          .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
          .trim()
          .slice(0, n)
      : '';
  const color = (v) => (typeof v === 'string' && Object.hasOwn(colors, v) ? v : 'grey');
  const defaultPrefs = () => ({ close: true, skipPinned: false, exclude: [], target: 'current', font: 18 });
  const empty = () => ({ groups: [], folders: [], rev: 0 });
  const requireValue = (ok, msg = '資料格式不正確，未匯入。') => {
    if (!ok) throw Error(msg);
  };
  const validDate = (value) =>
    Number.isSafeInteger(value) && value > 0 && value < 8640000000000000 ? value : Date.now();
  function safeURL(raw) {
    if (
      typeof raw !== 'string' ||
      raw.length > 32768 ||
      /[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\\]/.test(raw)
    )
      return '';
    try {
      const u = new URL(raw);
      if (u.protocol === 'file:') {
        if (
          u.host ||
          !/^file:\/\/\/(?!\/)/i.test(raw) ||
          /^\/(?:\/|%2f|%5c)/i.test(u.pathname) ||
          /%00|%5c|%2f/i.test(u.pathname)
        )
          return '';
      } else if (!['https:', 'http:'].includes(u.protocol)) return '';
      u.username = '';
      u.password = '';
      return u.href;
    } catch {
      return '';
    }
  }
  function domains(raw) {
    const list = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,，]+/);
    return [
      ...new Set(
        list.filter(Boolean).map((d) => {
          const value = clean(d, 255).replace(/^\*\./, '').replace(/\.$/, '');
          requireValue(value && !/[\s\\/:@#?%]/.test(value), '排除網站請輸入網域，例如 example.com');
          return new URL('https://' + value).hostname;
        }),
      ),
    ];
  }
  function prefs(raw) {
    return {
      close: raw?.close !== false,
      skipPinned: raw?.skipPinned === true,
      exclude: domains(raw?.exclude),
      target: raw?.target === 'new' ? 'new' : 'current',
      font: Number.isInteger(raw?.font) ? Math.max(12, Math.min(48, raw.font)) : 18,
    };
  }
  function excluded(url, settings) {
    const host = new URL(url).hostname.replace(/\.$/, '');
    return settings.exclude.some((d) => host === d || host.endsWith('.' + d));
  }
  function group(name, folderId = null) {
    return {
      id: uid(),
      name: clean(name) || '已儲存的分頁',
      folderId,
      locked: false,
      color: 'grey',
      tabs: [],
      nativeGroups: [],
      createdAt: Date.now(),
    };
  }
  const find = (list, id) => {
    const item = list.find((x) => x.id === id);
    requireValue(item, '項目已變更，請重新整理。');
    return item;
  };
  function insert(list, item, before) {
    const n = list.findIndex((x) => x.id === before);
    list.splice(n < 0 ? list.length : n, 0, item);
  }
  // Native tab group keys are scoped to one collection. Remap when combining collections.
  function transfer(from, to, tabs) {
    const keys = new Map();
    for (const t of tabs) {
      const old = t.nativeGroupKey;
      const native = old && from.nativeGroups.find((g) => g.key === old);
      if (native && !keys.has(old)) {
        let i = to.nativeGroups.length;
        while (to.nativeGroups.some((g) => g.key === 'g' + i)) i++;
        keys.set(old, 'g' + i);
        to.nativeGroups.push({ ...native, key: keys.get(old) });
      }
      to.tabs.push({ ...t, nativeGroupKey: keys.get(old) || null });
    }
  }
  function edit(book, op) {
    const { groups, folders } = book;
    const name = clean(op.name);
    const requestedName = () => {
      requireValue(name, '請輸入名稱');
      return name;
    };
    const folderId = () => (op.folderId ? find(folders, op.folderId).id : null);
    const target = () => find(groups, op.id);
    const remove = (list, item) => list.splice(list.indexOf(item), 1);
    switch (op.kind) {
      case 'folder':
        folders.push({ id: uid(), name: requestedName(), createdAt: Date.now() });
        break;
      case 'folderName':
        find(folders, op.id).name = requestedName();
        break;
      case 'folderMove': {
        const f = find(folders, op.id);
        remove(folders, f);
        insert(folders, f, op.before);
        break;
      }
      case 'folderDelete': {
        remove(folders, find(folders, op.id));
        if (op.contents) book.groups = groups.filter((g) => g.folderId !== op.id);
        else for (const g of groups) if (g.folderId === op.id) g.folderId = null;
        break;
      }
      case 'create':
        groups.unshift(group(requestedName(), folderId()));
        break;
      case 'update':
        Object.assign(target(), { name: requestedName(), folderId: folderId(), color: color(op.color) });
        break;
      case 'lock': {
        const g = target();
        g.locked = !g.locked;
        break;
      }
      case 'move': {
        const g = target();
        g.folderId = folderId();
        if (op.before !== undefined) {
          remove(groups, g);
          insert(groups, g, op.before);
        }
        break;
      }
      case 'merge':
      case 'delete': {
        const chosen = [...new Set(op.ids)].map((id) => find(groups, id));
        if (op.kind === 'merge') {
          requireValue(chosen.length >= 2, '請先選取兩個群組');
          const dest = chosen.shift();
          for (const x of chosen) transfer(x, dest, x.tabs);
        }
        book.groups = groups.filter((g) => !chosen.includes(g));
        break;
      }
      case 'dedupe': {
        const seen = new Set();
        target().tabs = target().tabs.filter((t) => !seen.has(t.url) && seen.add(t.url));
        break;
      }
      case 'moveTab':
      case 'removeTab': {
        const g = target(),
          tab = find(g.tabs, op.tab);
        remove(g.tabs, tab);
        if (op.kind === 'moveTab') {
          const dest = find(groups, op.to);
          if (g !== dest) {
            transfer(g, dest, [tab]);
            insert(dest.tabs, dest.tabs.pop(), op.before);
          } else insert(g.tabs, tab, op.before);
        }
        if (!g.tabs.length && !g.locked) remove(groups, g);
        break;
      }
      default:
        throw Error('無法辨識操作');
    }
    for (const g of book.groups) {
      const keys = new Set(g.tabs.map((t) => t.nativeGroupKey));
      g.nativeGroups = g.nativeGroups.filter((x) => keys.has(x.key));
    }
  }
  function readTabs(raw) {
    requireValue(
      raw?.format === 'tabs-saver-export' &&
        raw.version === 1 &&
        Array.isArray(raw.groups) &&
        Array.isArray(raw.folders),
    );
    const book = empty(),
      ids = new Map();
    let skipped = 0;
    for (const f of raw.folders) {
      requireValue(typeof f?.id === 'string' && !ids.has(f.id) && clean(f.name));
      const id = uid();
      ids.set(f.id, id);
      book.folders.push({ id, name: clean(f.name), createdAt: validDate(f.createdAt) });
    }
    for (const g of raw.groups) {
      requireValue(Array.isArray(g?.tabs));
      const dest = group(g.name, ids.get(g.folderId) || null);
      dest.createdAt = validDate(g.createdAt);
      dest.locked = g.locked === true;
      dest.color = color(g.color);
      for (const n of g.nativeGroups || []) {
        if (/^g\d+$/.test(n?.key))
          dest.nativeGroups.push({
            key: n.key,
            title: clean(n.title),
            color: color(n.color),
            collapsed: n.collapsed === true,
          });
      }
      for (const t of g.tabs) {
        const url = safeURL(t?.url);
        if (!url) {
          skipped++;
          continue;
        }
        dest.tabs.push({
          id: uid(),
          url,
          title: clean(t.title, 1024) || url,
          pinned: t.pinned === true,
          savedAt: validDate(t.savedAt),
          nativeGroupKey: dest.nativeGroups.some((n) => n.key === t.nativeGroupKey) ? t.nativeGroupKey : null,
        });
      }
      book.groups.push(dest);
    }
    return { book, skipped };
  }
  function note(entry) {
    requireValue(
      typeof entry?.videoId === 'string' &&
        SubCore.videoId.test(entry.videoId) &&
        typeof entry.text === 'string' &&
        entry.text.length <= 100000,
      '筆記內容無效或超過 10 萬字。',
    );
    return {
      videoId: entry.videoId,
      text: entry.text.replace(/\r\n?/g, '\n'),
      title: clean(entry.title, 500),
      updatedAt: validDate(entry.updatedAt),
      open: entry.open === true,
    };
  }
  function readNotes(raw) {
    requireValue(raw?.format === 'youtube-video-notes' && raw.version === 1 && Array.isArray(raw.notes));
    const ids = new Set();
    return raw.notes.map((n) => {
      const item = note(n);
      requireValue(!ids.has(item.videoId) && item.text.length > 0, '備份中有重複或空白的筆記。');
      ids.add(item.videoId);
      return item;
    });
  }
  const backup = (format, values) => ({
    format,
    version: 1,
    exportedAt: new Date().toISOString(),
    ...values,
  });
  function pack(kind, book, notes, settings, yt) {
    const tabs = backup('tabs-saver-export', { folders: book.folders, groups: book.groups });
    const memo = backup('youtube-video-notes', { notes });
    const subscriptions = { format: 'my-subscriptions-v1', groups: yt.groups };
    if (kind === 'tabs') return tabs;
    if (kind === 'notes') return memo;
    if (kind === 'subscriptions') return subscriptions;
    const { groups, channels, ...sidebar } = yt;
    return backup('personal-toolbox', { tabs, notes: memo, subscriptions, settings, sidebar });
  }
  function unpack(raw, channels) {
    const all = raw?.format === 'personal-toolbox';
    const out = {};
    if (all) {
      requireValue(
        raw.version === 1 &&
          raw.subscriptions?.format === 'my-subscriptions-v1' &&
          raw.settings &&
          raw.sidebar,
      );
      const { order, hidden, filters, counts, expanded } = raw.sidebar;
      const { sections, kinds } = SubCore;
      requireValue(
        Array.isArray(order) &&
          order.length === sections.length &&
          sections.every((k) => order.includes(k)) &&
          Array.isArray(hidden) &&
          Array.isArray(filters) &&
          filters.length &&
          filters.every((k) => Object.hasOwn(kinds, k)),
      );
      out.settings = prefs(raw.settings);
      out.sidebar = {
        order,
        hidden: hidden.filter((k) => sections.includes(k)),
        filters,
        counts: ['new', 'total', 'off'].includes(counts) ? counts : 'new',
        expanded: Array.isArray(expanded) ? expanded.filter((k) => typeof k === 'string') : [],
      };
    }
    if (all || raw?.format === 'tabs-saver-export') Object.assign(out, readTabs(all ? raw.tabs : raw));
    if (all || raw?.format === 'youtube-video-notes') out.notes = readNotes(all ? raw.notes : raw);
    if (all || (!out.book && !out.notes)) {
      const src = all ? raw.subscriptions : raw;
      requireValue(!src?.format || src.format === 'my-subscriptions-v1', '備份格式不受支援。');
      const parsed =
        src?.format === 'my-subscriptions-v1' && Array.isArray(src.groups) && !src.groups.length
          ? { groups: [], invalid: [], missing: [] }
          : SubCore.parseBackup(JSON.stringify(src), channels);
      out.groups = parsed.groups;
      out.invalid = parsed.invalid.length;
      out.missing = parsed.missing.length;
      if (all)
        out.sidebar.expanded = out.sidebar.expanded
          .map((id) => {
            const i = src.groups.findIndex((g) => g.id === id);
            return i >= 0 ? out.groups[i]?.id : id;
          })
          .filter(Boolean);
    }
    return out;
  }
  return {
    empty,
    group,
    clean,
    safeURL,
    domains,
    excluded,
    defaultPrefs,
    prefs,
    find,
    edit,
    note,
    pack,
    unpack,
    colors,
    requireValue,
  };
})();
if (typeof module !== 'undefined') module.exports = Kit;
