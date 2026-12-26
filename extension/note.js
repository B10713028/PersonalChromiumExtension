(() => {
  const root = document.documentElement;
  const status = dim('');
  status.setAttribute('role', 'status');
  const toggle = btn('影片筆記', () => expand(!opened), 'note', 'quiet');
  const down = tool('展開筆記', () => expand(!opened), 'down');
  const smaller = btn('A−', () => fontSize(size - 2), null, 'font');
  const larger = btn('A+', () => fontSize(size + 2), null, 'font');
  smaller.title = '縮小文字';
  larger.title = '放大文字';
  const bar = row(toggle, status, el('span', 'grow'), smaller, larger, down);
  const area = el('textarea', 'writing');
  area.maxLength = 100000;
  area.placeholder = '寫下筆記或歌詞…';
  area.spellcheck = false;
  area.autocomplete = 'off';
  area.setAttribute('aria-label', '這部影片的筆記');
  area.disabled = true;
  document.body.append(bar, area);
  let video = '',
    tabId,
    title = '',
    size = 18,
    opened = false,
    request = 0,
    composing = false;
  const pending = new Map();
  const message = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('warn', error);
    status.title = text;
  };
  function font(value) {
    size = value;
    area.style.fontSize = value + 'px';
    smaller.disabled = value <= 12;
    larger.disabled = value >= 48;
  }
  async function fontSize(value) {
    font(Math.max(12, Math.min(48, value)));
    await call('font', { font: size });
  }
  async function expand(value, save = true) {
    opened = value;
    down.replaceChildren(icon(value ? 'up' : 'down'));
    const label = value ? '收合筆記' : '展開筆記';
    down.title = label;
    down.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(value));
    area.hidden = !value;
    if (save && area.value)
      call('expand', { videoId: video, open: opened }).catch(() => message('未記住展開狀態', true));
    if (tabId) {
      const reply = await chrome.tabs
        .sendMessage(tabId, { type: 'kit.layout', open: value, id: video }, { frameId: 0 })
        .catch(() => null);
      if (reply) root.toggleAttribute('dark', reply.dark);
    }
    if (save && value) area.focus();
  }
  function write() {
    if (!video || area.disabled) return;
    if (area.value.length > 100000) {
      message('筆記超出上限', true);
      return;
    }
    const note = { videoId: video, title, text: area.value, open: opened };
    pending.set(video, note);
    message('儲存中');
    call('write', { note })
      .then(() => {
        if (pending.get(note.videoId) !== note) return;
        pending.delete(note.videoId);
        if (note.videoId === video) message('已儲存');
      })
      .catch(() => {
        if (pending.get(note.videoId) === note) {
          note.failed = true;
          message('未儲存，請重試', true);
        }
      });
  }
  async function load(force = false) {
    const seq = ++request;
    const current = await call('current').catch(() => null);
    if (!current || seq !== request) return;
    tabId = current.tab;
    font(current.font);
    const changed = video !== current.id;
    if (!changed && current.title) title = current.title;
    if (!changed && (!force || composing || pending.has(video))) return;
    video = current.id;
    const note = pending.get(video) || current.note;
    title = current.title || note?.title || '';
    area.disabled = false;
    if (changed) {
      area.replaceWith(area);
      area.value = note?.text || '';
      area.scrollTop = 0;
      message(note?.failed ? '未儲存，請重試' : '', !!note?.failed);
      await expand(!!note?.open, false);
    } else if (area.value !== (note?.text || '')) {
      const pos = area.selectionStart,
        scroll = area.scrollTop;
      area.value = note?.text || '';
      area.setSelectionRange(pos, pos);
      area.scrollTop = scroll;
      message('已同步');
    }
  }
  area.oninput = write;
  area.oncompositionstart = () => {
    composing = true;
  };
  area.oncompositionend = () => {
    composing = false;
    write();
  };
  status.onclick = () => {
    if (pending.get(video)?.failed) write();
  };
  window.addEventListener('beforeunload', (e) => {
    if ([...pending.values()].some((n) => n.failed)) e.preventDefault();
  });
  for (const type of ['dragover', 'drop'])
    document.addEventListener(type, (e) => {
      if (e.target !== area || e.dataTransfer?.types.includes('Files')) e.preventDefault();
    });
  chrome.runtime.onMessage.addListener((m, sender) => {
    if (sender.id !== chrome.runtime.id) return;
    if (m.type === 'kit.video' && sender.tab?.id === tabId) {
      root.toggleAttribute('dark', m.dark);
      if (m.id !== video) load();
      else expand(opened, false);
    }
    if (
      m.type === 'kit.changed' &&
      (['settings', 'all'].includes(m.area) || (m.id === video && !pending.has(video)))
    )
      load(true);
  });
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (tabId === id && (change.url || change.title)) load();
  });
  area.hidden = true;
  load();
})();
