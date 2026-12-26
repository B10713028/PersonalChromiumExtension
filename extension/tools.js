const { el, icon, btn, tool, link, input, select, checkbox } = SubUI;
const row = (...items) => el('div', 'bar', ...items);
const stack = (...items) => el('div', 'stack', ...items);
const dim = (text) => el('small', '', text);
const heading = (text) => el('h2', 'grow', text);
const brand = () => row(el('span', 'mark', icon('kit')), el('strong', 'brand', '個人工具箱'));
const stamp = (value) =>
  new Date(value).toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
const scheme = matchMedia('(prefers-color-scheme: dark)');
const syncTheme = () => document.documentElement.toggleAttribute('dark', scheme.matches);
syncTheme();
scheme.addEventListener('change', syncTheme);
async function call(action, data = {}) {
  const response = await chrome.runtime.sendMessage({ type: 'kit', action, ...data });
  if (!response || response.error) throw Error(response?.error || '請重新載入擴充功能');
  return response.value;
}
let toastTimer;
const toast = el('div', 'toast');
toast.setAttribute('role', 'status');
function tell(text) {
  clearTimeout(toastTimer);
  toast.textContent = text;
  document.body.append(toast);
  toastTimer = setTimeout(() => toast.remove(), 3800);
}
window.addEventListener('unhandledrejection', (e) => {
  tell(e.reason?.message || '操作未完成');
  e.preventDefault();
});
function box(title, content, action, run) {
  const dialog = el('dialog');
  const form = el(
    'form',
    'stack pad',
    row(
      heading(title),
      tool('關閉', () => dialog.close(), 'close'),
    ),
    content,
  );
  if (action) {
    const ok = btn(action, null, null, 'primary');
    ok.type = 'submit';
    form.append(
      el(
        'footer',
        'bar',
        btn('取消', () => dialog.close()),
        ok,
      ),
    );
    form.onsubmit = async (e) => {
      e.preventDefault();
      ok.disabled = true;
      try {
        await run();
        dialog.close();
      } catch (e) {
        const warn = form.querySelector('.warn') || el('p', 'warn');
        warn.textContent = e.message;
        form.append(warn);
      } finally {
        ok.disabled = false;
      }
    };
  }
  dialog.append(form);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  dialog.querySelector('input:not([type=checkbox]),textarea')?.focus();
  return dialog;
}
function picker(options, value, label) {
  const s = select(options, value, null);
  s.setAttribute('aria-label', label);
  return s;
}
function visit(section) {
  if (section === 'subscriptions') return call('subscriptions');
  return chrome.tabs.create({ url: chrome.runtime.getURL('desk.html#' + section) });
}
function searchBox(hint) {
  const field = input(hint, '', 'search');
  return { field, holder: el('label', 'lookup bar', icon('search'), field) };
}
function pageIcon(t) {
  const img = el('img', 'favicon');
  img.alt = '';
  img.loading = 'lazy';
  const src = new URL(chrome.runtime.getURL('_favicon/'));
  src.searchParams.set('pageUrl', t.url);
  src.searchParams.set('size', '32');
  img.src = src.href;
  img.onerror = () => img.replaceWith(icon('tabs'));
  return img;
}
function tabButton(g, t, book) {
  const u = new URL(t.url);
  const b = btn('', () => restore(g, book, t), '', 'site grow');
  b.title = t.url;
  b.append(pageIcon(t), el('span', 'clip', t.title), el('small', 'clip', u.hostname || '本機檔案'));
  if (t.pinned) b.append(icon('pin'));
  return b;
}
async function restore(g, book, tab, target) {
  const confirmed = !tab && g.tabs.length > 50;
  if (confirmed && !confirm('一次開啟 ' + g.tabs.length + ' 個分頁？')) return;
  const { id: windowId } = await chrome.windows.getCurrent();
  const outcome = await call('restore', {
    id: g.id,
    tab: tab?.id,
    target,
    rev: book.rev,
    windowId,
    confirmed,
  });
  tell(
    '已開啟 ' +
      outcome.opened +
      ' 個分頁' +
      (outcome.failed ? '，另有 ' + outcome.failed + ' 個保留在收藏' : '') +
      (outcome.warnings ? '，原生群組未完全還原，已保留收藏' : ''),
  );
}
function undoControl(state) {
  if (!state.undo) return null;
  const b = btn('復原', () => call('change', { op: { kind: 'undo' }, rev: state.book.rev }), 'undo', 'quiet');
  b.title = '復原' + state.undo.label;
  return b;
}
function matches(query, ...values) {
  return values.some((v) => v?.toLowerCase().includes(query.trim().toLowerCase()));
}
