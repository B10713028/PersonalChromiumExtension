// Extension-origin storage keeps saved URLs and private notes out of YouTube content scripts.
const Vault = (() => {
  let database;
  const db = () =>
    (database ||= new Promise((resolve, reject) => {
      const request = indexedDB.open('personal-toolbox', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('desk');
        request.result.createObjectStore('notes', { keyPath: 'videoId' });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }));
  async function transaction(mode, work) {
    const tx = (await db()).transaction(['desk', 'notes'], mode);
    return new Promise((resolve, reject) => {
      let requests;
      tx.oncomplete = () => resolve(requests?.map((r) => r.result));
      tx.onabort = () => reject(tx.error || Error('儲存未完成'));
      try {
        requests = work(tx.objectStore('desk'), tx.objectStore('notes'));
      } catch (e) {
        tx.abort();
        reject(e);
      }
    });
  }
  const read = (fn) => transaction('readonly', fn);
  const write = (fn) => transaction('readwrite', fn);
  const signal = (area, id) => chrome.runtime.sendMessage({ type: 'kit.changed', area, id }).catch(() => {});
  async function features() {
    return SubCore.features((await chrome.storage.local.get('features')).features);
  }
  async function list() {
    const [book, settings, undo] = await read((d) => [d.get('book'), d.get('settings'), d.get('undoInfo')]);
    if (undo && undo.expires <= Date.now()) await clearUndo();
    return {
      book: book || Kit.empty(),
      settings: settings || Kit.defaultPrefs(),
      features: await features(),
      undo: undo?.expires > Date.now() && undo?.rev === book?.rev ? undo : null,
    };
  }
  function clearUndo() {
    return write((d) => {
      d.delete('undo');
      d.delete('undoInfo');
    });
  }
  async function commit(book, previous, label) {
    book.rev++;
    await write((d) => {
      d.put(book, 'book');
      if (previous) {
        d.put(previous, 'undo');
        d.put({ label, expires: Date.now() + 600000, rev: book.rev }, 'undoInfo');
      } else {
        d.delete('undo');
        d.delete('undoInfo');
      }
    });
    signal('tabs');
  }
  async function change(op, rev) {
    const { book, undo } = await list();
    Kit.requireValue(rev === book.rev, '分頁已變更，請重新整理後再試。');
    if (op.kind === 'undo') {
      Kit.requireValue(undo, '復原已過期');
      const [before] = await read((d) => [d.get('undo')]);
      before.rev = book.rev;
      await commit(before);
      return;
    }
    const prior = structuredClone(book);
    Kit.edit(book, op);
    await commit(book, prior, '上次編輯');
  }
  async function settings(patch) {
    const old = (await list()).settings;
    const next = Kit.prefs({ ...old, ...patch });
    await write((d) => {
      d.put(next, 'settings');
    });
    signal('settings');
    return next;
  }
  async function notes() {
    const [all] = await read((_, n) => [n.getAll()]);
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async function getNote(id) {
    const [note] = await read((_, n) => [n.get(id)]);
    return note || null;
  }
  async function panel(id) {
    const [note, settings] = await read((d, n) => [n.get(id), d.get('settings')]);
    return { note: note || null, font: settings?.font ?? Kit.defaultPrefs().font };
  }
  async function expand(id, open) {
    const note = await getNote(id);
    if (note && note.open !== open)
      await write((_, n) => {
        n.put({ ...note, open });
      });
  }
  async function saveNote(item) {
    const note = Kit.note(item);
    if (!note.title && note.text) note.title = (await getNote(note.videoId))?.title || '';
    note.updatedAt = Date.now();
    await write((_, n) => {
      if (note.text) n.put(note);
      else n.delete(note.videoId);
    });
    signal('notes', note.videoId);
    return note.updatedAt;
  }
  async function fillTitle(videoId, title) {
    // Read and patch in one transaction. An edit or deletion during the fetch wins.
    let changed = false;
    await write((_, n) => {
      const request = n.get(videoId);
      request.onsuccess = () => {
        const current = request.result;
        if (!current || current.title) return;
        n.put({ ...current, title });
        changed = true;
      };
    });
    if (changed) signal('titles', videoId);
  }
  const ytState = () => chrome.storage.local.get(SubCore.defaults());
  async function exportData(kind) {
    const { book, settings, features } = await list();
    return Kit.pack(
      kind,
      book,
      kind === 'all' || kind === 'notes' ? await notes() : [],
      { ...settings, features },
      await ytState(),
    );
  }
  async function importData(raw, mode, includePrefs) {
    const yt = await ytState(),
      { book } = await list();
    const data = Kit.unpack(raw, yt.channels);
    const replace = mode === 'replace';
    const updates = {};
    if (data.features && includePrefs) {
      yt.features = await features();
      updates.features = data.features;
    }
    if (data.groups) {
      updates.groups = SubCore.mergeGroups(replace ? [] : yt.groups, data.groups);
      if (data.sidebar && includePrefs) {
        Object.assign(updates, data.sidebar);
        updates.expanded = data.sidebar.expanded
          .map((id) => {
            const g = data.groups.find((x) => x.id === id);
            return g ? updates.groups.find((x) => x.name === g.name)?.id : id;
          })
          .filter(Boolean);
      }
    }
    if (replace && (data.skipped || data.invalid)) throw Error('檔案中有無效項目，請使用合併模式。');
    if (data.book) {
      if (replace) {
        book.groups = [];
        book.folders = [];
      }
      book.groups = book.groups.concat(data.book.groups);
      book.folders = book.folders.concat(data.book.folders);
      book.rev++;
    }
    const known = data.notes && !replace ? new Set((await read((_, n) => [n.getAllKeys()]))[0]) : new Set();
    const keys = Object.keys(updates);
    if (keys.length) await chrome.storage.local.set(updates);
    try {
      await write((d, n) => {
        if (data.settings && includePrefs) d.put(data.settings, 'settings');
        if (data.book) {
          d.put(book, 'book');
          d.delete('undo');
          d.delete('undoInfo');
        }
        if (data.notes) {
          if (replace) n.clear();
          for (const entry of data.notes) if (!known.has(entry.videoId) || mode === 'overwrite') n.put(entry);
        }
      });
    } catch (e) {
      if (keys.length) await chrome.storage.local.set(Object.fromEntries(keys.map((k) => [k, yt[k]])));
      throw e;
    }
    signal('all');
  }
  return {
    list,
    features,
    fillTitle,
    commit,
    clearUndo,
    change,
    settings,
    notes,
    getNote,
    panel,
    expand,
    saveNote,
    exportData,
    importData,
  };
})();
