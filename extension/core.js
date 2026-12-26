const SubCore = (() => {
  const channelId = /^UC[\w-]{22}$/;
  const videoId = /^[\w-]{11}$/;
  const features = (raw) => ({
    tabs: raw?.tabs !== false,
    subscriptions: raw?.subscriptions !== false,
    notes: raw?.notes !== false,
  });
  const sections = ['history', 'playlists', 'live', 'groups', 'channels'];
  const kinds = { video: '影片', short: 'Shorts', live: '直播', replay: '直播回放' };
  const defaults = () => ({
    groups: [],
    channels: [],
    order: [...sections],
    hidden: [],
    expanded: [],
    counts: 'new',
    filters: Object.keys(kinds),
    synced: 0,
  });
  const unique = (values) => [...new Set(values)];
  const nameOf = (raw) =>
    String(raw || '')
      .trim()
      .slice(0, 100);
  function move(list, from, to) {
    const next = [...list];
    const a = next.indexOf(from),
      b = next.indexOf(to);
    if (a !== -1 && b !== -1) next.splice(b, 0, ...next.splice(a, 1));
    return next;
  }
  function makeGroup(name, ids = []) {
    return { id: crypto.randomUUID(), name: nameOf(name), ids: unique(ids), seen: Date.now() };
  }
  function assign(group, ids, remove = false) {
    group.ids = remove ? group.ids.filter((id) => !ids.includes(id)) : unique([...group.ids, ...ids]);
  }
  function timeline(ids, cache, status = {}) {
    const byId = new Map();
    for (const id of ids) {
      for (const item of cache[id]?.items || []) {
        const kind = status[item.id]?.kind || item.kind;
        if (kinds[kind]) byId.set(item.id, { ...item, kind });
      }
    }
    return [...byId.values()].sort((a, b) => b.time - a.time || a.id.localeCompare(b.id));
  }
  function badge(group, mode, cache, status) {
    if (mode === 'off') return '';
    if (mode === 'total') return String(group.ids.length);
    return String(timeline(group.ids, cache, status).filter((v) => v.time > group.seen).length || '');
  }
  // The YouTube panel and the toolbox use the same file format.
  const backupKinds = ['all', 'subscriptions', 'tabs', 'notes'];
  function backup(kind, fields) {
    if (!backupKinds.includes(kind)) throw Error('未知的備份類型。');
    return { format: 'personal-toolbox', version: 2, kind, exportedAt: new Date().toISOString(), ...fields };
  }
  function backupKind(data) {
    if (data?.format !== 'personal-toolbox' || data.version !== 2 || !backupKinds.includes(data.kind))
      throw Error('請選擇個人工具箱 0.2.1 或更新版本匯出的 JSON 備份。');
    return data.kind;
  }
  function parseBackup(data, channels) {
    if (!['subscriptions', 'all'].includes(backupKind(data)) || !Array.isArray(data.subscriptions?.groups))
      throw Error('這份備份沒有訂閱群組。');
    const known = new Set(channels.map((c) => c.id));
    const groups = [],
      invalid = [],
      missing = new Set();
    for (const entry of data.subscriptions.groups) {
      const name = typeof entry?.name === 'string' && nameOf(entry.name);
      if (!name || !Array.isArray(entry.ids)) throw Error('缺少群組名稱或頻道清單');
      const ids = [];
      for (const id of entry.ids) {
        if (typeof id !== 'string' || !channelId.test(id))
          invalid.push(name + ' · ' + String(id ?? '未知項目').slice(0, 80));
        else {
          ids.push(id);
          if (!known.has(id)) missing.add(id);
        }
      }
      if (entry.ids.length && !ids.length) continue;
      const group = makeGroup(name, ids);
      if (Number.isFinite(entry.seen) && entry.seen > 0 && entry.seen <= Date.now()) group.seen = entry.seen;
      groups.push(group);
    }
    if (!groups.length && invalid.length) throw Error('找不到有效的訂閱群組。');
    return { groups, invalid, missing: [...missing] };
  }
  function mergeGroups(previous, incoming) {
    const result = structuredClone(previous);
    for (const group of incoming) {
      const target = result.find((g) => g.name === group.name);
      if (target) assign(target, group.ids);
      else result.push(structuredClone(group));
    }
    return result;
  }
  return {
    channelId,
    videoId,
    features,
    defaults,
    sections,
    kinds,
    unique,
    move,
    makeGroup,
    assign,
    timeline,
    badge,
    backup,
    backupKind,
    parseBackup,
    mergeGroups,
  };
})();
if (typeof module !== 'undefined') module.exports = SubCore;
