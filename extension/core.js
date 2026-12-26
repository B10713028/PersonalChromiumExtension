const SubCore = (() => {
  const channelId = /^UC[\w-]{22}$/;
  const videoId = /^[\w-]{11}$/;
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
  function parseBackup(text, channels) {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    const known = new Set(channels.map((c) => c.id));
    const own = data?.format === 'my-subscriptions-v1';
    const source =
      own ||
      (data?.groups && !Array.isArray(data.groups)) ||
      (Array.isArray(data?.groups) && typeof data.groups[0] === 'object')
        ? data.groups
        : data;
    if (!source || typeof source !== 'object') throw Error('無法辨識備份格式');
    const rows = Array.isArray(source)
      ? source.map((g) => [g.name ?? g.title, g.ids ?? g.channels])
      : Object.entries(source).filter(([, v]) => Array.isArray(v));
    const groups = [],
      invalid = [],
      missing = new Set();
    for (const [index, [rawName, members]] of rows.entries()) {
      const name = nameOf(rawName);
      if (!name || !Array.isArray(members)) throw Error('缺少群組名稱或頻道清單');
      const ids = [];
      for (const member of members) {
        const id = typeof member === 'string' ? member : (member?.id ?? member?.channelId);
        if (!channelId.test(id)) invalid.push(name + ' · ' + String(id ?? '未知項目').slice(0, 80));
        else {
          ids.push(id);
          if (!known.has(id)) missing.add(id);
        }
      }
      if (members.length && !ids.length) continue;
      const group = makeGroup(name, ids);
      if (own) {
        const seen = source[index]?.seen;
        if (Number.isFinite(seen) && seen > 0 && seen <= Date.now()) group.seen = seen;
      }
      groups.push(group);
    }
    if (!groups.length) throw Error('找不到可匯入的群組，請選擇群組 JSON 備份。');
    return { groups, invalid, missing: [...missing], own };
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
    defaults,
    sections,
    kinds,
    unique,
    move,
    makeGroup,
    assign,
    timeline,
    badge,
    parseBackup,
    mergeGroups,
  };
})();
if (typeof module !== 'undefined') module.exports = SubCore;
