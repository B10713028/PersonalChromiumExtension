const SubUI = (() => {
  const paths = {
    kit: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h16v6H4z',
    note: 'M5 3h14v12l-6 6H5zM13 21v-6h6M8 8h8M8 11h5',
    tabs: 'M3 7h18v13H3zM7 3h10M3 11h18M7 7v4',
    open: 'M14 4h6v6M20 4l-10 10M10 5H4v15h15v-6',
    lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
    unlock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0M12 14v3',
    undo: 'M9 5 3 11l6 6M3 11h12a5 5 0 0 1 0 10',
    save: 'M4 4h13l3 3v13H4zM8 4v6h7V4M8 20v-6h8v6',
    merge: 'M4 4h3c4 0 2 8 6 8h7M4 20h3c4 0 2-8 6-8M16 8l4 4-4 4',
    copy: 'M8 8h12v13H8zM15 5V3H4v13h1',
    dots: 'M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2M12 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2M19 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
    pin: 'M8 4h8l-1 7 4 4H5l4-4zM12 15v6',
    grip: 'M9 5h.1M15 5h.1M9 10h.1M15 10h.1M9 15h.1M15 15h.1M9 20h.1M15 20h.1',
    history: 'M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2',
    playlists: 'M3 5h18M3 10h18M3 15h9M3 20h9M16 14l6 3.5-6 3.5z',
    live: 'M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M8 8a6 6 0 0 0 0 8M16 8a6 6 0 0 1 0 8M10 12a2 2 0 1 0 4 0 2 2 0 0 0-4 0',
    groups: 'M2 6a2 2 0 0 1 2-2h6l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z',
    channels: 'M3 8h18v13H3zM5 5h14M8 2h8M10 12l5 2.5-5 2.5z',
    plus: 'M5 12h14M12 5v14',
    close: 'M6 6l12 12M18 6 6 18',
    right: 'M9 6l6 6-6 6',
    refresh: 'M21 11a9 9 0 1 0-2 7M21 4v7h-7',
    up: 'M6 15l6-6 6 6',
    down: 'M6 9l6 6 6-6',
    settings: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 5v4h4V5zM13 15v4h4v-4z',
    edit: 'M4 16 17 3l4 4-13 13-5 1zM14 6l4 4',
    delete: 'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7M14 10v7',
    search: 'M17 17l5 5M18 11a7 7 0 1 0-14 0 7 7 0 0 0 14 0',
    back: 'M20 12H4m7-7-7 7 7 7',
    check: 'M4 12l5 5L20 6',
    import: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    export: 'M12 15V3M7 8l5-5 5 5M4 16v5h16v-5',
  };
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children.filter((c) => c != null));
    return node;
  }
  function icon(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', paths[key]);
    svg.append(p);
    return svg;
  }
  function btn(label, fn, glyph, cls = '') {
    const node = el('button', cls, glyph ? icon(glyph) : null, label);
    node.type = 'button';
    node.onclick = fn;
    return node;
  }
  function tool(label, fn, glyph) {
    const b = btn('', fn, glyph, 'tool');
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
  }
  function link(href, cls, ...children) {
    const node = el('a', cls, ...children);
    node.href = href;
    return node;
  }
  function avatar(label, src) {
    const box = el('span', 'avatar', [...label][0] || '?');
    const url = SubYT.avatarUrl(src);
    if (url) {
      const image = el('img');
      image.alt = '';
      image.loading = 'lazy';
      image.draggable = false;
      image.referrerPolicy = 'no-referrer';
      image.onerror = () => image.remove();
      image.src = url;
      box.append(image);
    }
    return box;
  }
  function input(label, value = '', type = 'text') {
    const item = el('input');
    item.type = type;
    item.placeholder = label;
    item.setAttribute('aria-label', label);
    item.value = value;
    return item;
  }
  function select(options, initial, fn) {
    const node = el('select');
    for (const [key, label] of Object.entries(options)) node.add(new Option(label, key));
    node.value = initial;
    if (fn) node.onchange = () => fn(node.value);
    return node;
  }
  function checkbox(label, checked, fn) {
    const box = input(label, '', 'checkbox');
    box.checked = checked;
    box.onchange = () => fn(box.checked);
    return el('label', 'check', box, label);
  }
  function surface(name) {
    const host = el('my-subs-' + name);
    const root = host.attachShadow({ mode: 'open' });
    const styles = el('link');
    styles.rel = 'stylesheet';
    styles.href = chrome.runtime.getURL('theme.css');
    const box = el('div', name);
    root.append(styles, box);
    return { host, box };
  }
  function draggable(item, type, key, drop) {
    item.draggable = true;
    item.ondragstart = (e) => {
      e.stopPropagation();
      e.dataTransfer.setData('application/x-my-' + type, key);
      e.dataTransfer.effectAllowed = 'move';
    };
    dropTarget(item, type, drop);
  }
  function dropTarget(item, type, fn) {
    const key = 'application/x-my-' + type;
    item.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes(key)) return;
      e.preventDefault();
      e.stopPropagation();
      item.classList.add('target');
    });
    item.addEventListener('dragleave', () => item.classList.remove('target'));
    item.addEventListener('drop', (e) => {
      item.classList.remove('target');
      const data = e.dataTransfer.getData(key);
      if (data) {
        e.stopPropagation();
        e.preventDefault();
        fn(data);
      }
    });
  }
  return { el, icon, btn, tool, link, avatar, input, select, checkbox, surface, draggable, dropTarget };
})();
