// ===== X SECTION =====
// Public X (Twitter) timelines, read on the device through RSS mirrors by the
// app's own server (/api/x/user). Laid out like the Tumblr section: rows of
// accounts, "open any account" box, folders, photo zoom, progressive posts.
var _xRecentKey = 'x_recents';
var _xFolderKey = 'x_folders';
var _xActiveHandle = '';
var _xAliasKey = 'x_aliases';
var _xHiddenKey = 'x_hidden';
var _xFolder = '';
var _xBrowseName = '';
var _xDeleteArm = '';

// X usernames are case-insensitive, so handles are stored and compared in
// lower case; otherwise "@NASA" and "@nasa" show up as two accounts.
function _xNorm(h) { return String(h == null ? '' : h).trim().replace(/^@/, '').toLowerCase(); }

function xRecall() {
  try {
    var raw = localStorage.getItem(_xRecentKey);
    var list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length && out.length < 8; i++) {
      var h = _xNorm(list[i]);
      if (!h || seen[h]) continue;
      seen[h] = 1;
      out.push(h);
    }
    return out;
  } catch (e) {
    return [];
  }
}

function xRemember(name) {
  var h = _xNorm(name);
  if (!h) return;
  var list = xRecall().filter(function (v) { return v !== h; });
  list.unshift(h);
  try { localStorage.setItem(_xRecentKey, JSON.stringify(list.slice(0, 8))); } catch (e) {}
}

function _xRead(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    var val = raw ? JSON.parse(raw) : fallback;
    return val == null ? fallback : val;
  } catch (e) {
    return fallback;
  }
}

function _xWrite(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}

function xFolders() {
  var list = _xRead(_xFolderKey, []);
  if (!Array.isArray(list)) return [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var f = list[i];
    if (!f || !f.id) continue;
    var blogs = [];
    var seen = {};
    if (Array.isArray(f.blogs)) {
      for (var b = 0; b < f.blogs.length; b++) {
        var h = _xNorm(f.blogs[b]);
        if (h && !seen[h]) { seen[h] = 1; blogs.push(h); }
      }
    }
    out.push({ id: String(f.id), name: String(f.name || ''), blogs: blogs });
  }
  return out;
}

function xAliases() {
  var m = _xRead(_xAliasKey, {});
  return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
}

function xAlias(handle) {
  var m = xAliases();
  var v = m[handle];
  if (typeof v !== 'string') v = m[_xNorm(handle)];
  return typeof v === 'string' ? v : '';
}

function xHidden() {
  var list = _xRead(_xHiddenKey, []);
  if (!Array.isArray(list)) return [];
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var h = _xNorm(list[i]);
    if (h && !seen[h]) { seen[h] = 1; out.push(h); }
  }
  return out;
}

function _xFolderById(id) {
  var list = xFolders();
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

// X accounts the server already lists (channels named "x/<user>") plus the ones
// opened on this phone.
function _xChannelEntries() {
  var out = [];
  var items = typeof tumblrChannels === 'function' ? tumblrChannels() : [];
  for (var i = 0; i < items.length; i++) {
    var name = (items[i].ch.Name || items[i].ch.name || '');
    if (!/^@?x\//i.test(name)) continue;
    out.push({ handle: _xNorm(name.replace(/^@?x\//i, '')), idx: items[i].idx, ch: items[i].ch });
  }
  return out;
}

function xEntries() {
  if (_xFolder) {
    var f = _xFolderById(_xFolder);
    if (!f) { _xFolder = ''; return xEntries(); }
    var fout = [];
    var fseen = {};
    for (var fi = 0; fi < f.blogs.length; fi++) {
      var fh = _xNorm(f.blogs[fi]);
      if (!fh || fseen[fh]) continue;
      fseen[fh] = 1;
      fout.push({ handle: fh, idx: -1, ch: null });
    }
    return fout;
  }
  var out = [];
  var seen = {};
  var hidden = xHidden();
  var channels = _xChannelEntries();
  for (var i = 0; i < channels.length; i++) {
    var ch = _xNorm(channels[i].handle);
    if (!ch || hidden.indexOf(ch) >= 0 || seen[ch]) continue;
    channels[i].handle = ch;
    out.push(channels[i]);
    seen[ch] = 1;
  }
  var recents = xRecall();
  for (var r = 0; r < recents.length; r++) {
    if (seen[recents[r]] || hidden.indexOf(recents[r]) >= 0) continue;
    out.push({ handle: recents[r], idx: -1, ch: null });
    seen[recents[r]] = 1;
  }
  return out;
}

// "name", "@name", "x.com/name", "https://twitter.com/name/status/1" → name.
function xHandleFromInput(raw) {
  var s = String(raw || '').trim().replace(/^@/, '');
  s = s.replace(/^https?:\/\//i, '');
  var host = s.split(/[/?#]/)[0].toLowerCase();
  var rest = s.slice(host.length).replace(/^[/?#]+/, '');
  if (host === 'x.com' || host === 'www.x.com' || host === 'mobile.x.com' ||
      host === 'twitter.com' || host === 'www.twitter.com' ||
      host === 'm.twitter.com' || host === 'mobile.twitter.com') {
    return _xNorm((rest.split(/[/?#]/)[0] || '').replace(/^@/, ''));
  }
  return _xNorm(host);
}

function openXSection() {
  document.documentElement.classList.add('x-open');
  var sec = document.getElementById('xSection');
  if (sec) sec.setAttribute('aria-hidden', 'false');
  if (typeof setActiveTab === 'function') setActiveTab('x');
  renderXList();
}

function xCloseForNav() {
  document.documentElement.classList.remove('x-open');
  var sec = document.getElementById('xSection');
  if (sec) sec.setAttribute('aria-hidden', 'true');
  var detail = document.getElementById('xDetail');
  if (detail) detail.hidden = true;
  var main = document.getElementById('xSection');
  document.documentElement.classList.remove('x-detail-open');
  xSheetClose();
}

function renderXList() {
  var box = document.getElementById('xList');
  if (!box) return;
  renderXRecent();
  renderXFolders();
  var empty = document.getElementById('xEmpty');
  var items = xEntries();
  box.textContent = '';
  if (!items.length) {
    if (empty) {
      empty.hidden = false;
      var tEl = empty.querySelector('.tmb-empty-title');
      var hEl = empty.querySelector('.tmb-empty-hint');
      if (_xFolder) {
        if (tEl) tEl.textContent = t('tumblr_folder_empty');
        if (hEl) hEl.hidden = true;
      } else {
        if (tEl) tEl.textContent = t('x_empty_title');
        if (hEl) { hEl.hidden = false; hEl.textContent = t('x_empty_hint'); }
      }
    }
    return;
  }
  if (empty) empty.hidden = true;
  var frag = document.createDocumentFragment();
  for (var i = 0; i < items.length; i++) frag.appendChild(_xEntryRow(items[i]));
  box.appendChild(frag);
}

function renderXRecent() {
  var bar = document.getElementById('xRecent');
  if (!bar) return;
  var list = xRecall();
  bar.textContent = '';
  bar.hidden = !list.length;
  if (!list.length) return;
  for (var i = 0; i < list.length; i++) {
    (function (name) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'tmb-chip';
      var bdi = document.createElement('bdi');
      bdi.setAttribute('dir', 'ltr');
      bdi.textContent = '@' + name;
      chip.appendChild(bdi);
      chip.addEventListener('click', function () { xBrowse(name); });
      bar.appendChild(chip);
    })(list[i]);
  }
  var clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'tmb-chip tmb-chip-clear';
  clear.textContent = t('search_clear');
  clear.title = t('search_clear');
  clear.addEventListener('click', function () {
    try { localStorage.removeItem(_xRecentKey); } catch (e) {}
    renderXRecent();
  });
  bar.appendChild(clear);
}

function _xEntryRow(entry) {
  var wrap = document.createElement('div');
  wrap.className = 'tmb-item';

  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'tmb-row';
  row.setAttribute('role', 'listitem');

  var av = document.createElement('span');
  av.className = 'tmb-avatar';
  av.textContent = (xAlias(entry.handle) || entry.handle || '?').trim().charAt(0).toUpperCase();
  row.appendChild(av);

  var body = document.createElement('span');
  body.className = 'tmb-body';
  var nameEl = document.createElement('span');
  nameEl.className = 'tmb-name';
  nameEl.textContent = xAlias(entry.handle) || (entry.ch && (entry.ch.DisplayName || entry.ch.displayName)) || entry.handle;
  var subEl = document.createElement('span');
  subEl.className = 'tmb-sub';
  var handleEl = document.createElement('bdi');
  handleEl.setAttribute('dir', 'ltr');
  handleEl.textContent = '@' + entry.handle;
  subEl.appendChild(handleEl);
  body.appendChild(nameEl);
  body.appendChild(subEl);
  row.appendChild(body);

  row.addEventListener('click', function () { xBrowse(entry.handle); });
  wrap.appendChild(row);

  var kebab = document.createElement('button');
  kebab.type = 'button';
  kebab.className = 'tmb-kebab';
  kebab.setAttribute('aria-label', t('tumblr_blog_menu'));
  kebab.textContent = '⋯';
  kebab.addEventListener('click', function (ev) {
    if (ev) ev.stopPropagation();
    openXBlogSheet(entry.handle);
  });
  wrap.appendChild(kebab);

  var del = document.createElement('button');
  del.type = 'button';
  del.className = 'tmb-remove';
  del.setAttribute('aria-label', t('tumblr_remove'));
  del.title = t('tumblr_remove');
  del.textContent = '✕';
  del.addEventListener('click', function (ev) {
    if (ev) ev.stopPropagation();
    _xRemoveBlog(entry.handle);
    renderXList();
  });
  wrap.appendChild(del);
  return wrap;
}

function renderXFolders() {
  var bar = document.getElementById('xFolders');
  if (!bar) return;
  var list = xFolders();
  bar.textContent = '';
  bar.hidden = !list.length && !_xFolder;

  var all = document.createElement('button');
  all.type = 'button';
  all.className = 'tmb-folder' + (_xFolder ? '' : ' active');
  all.setAttribute('role', 'tab');
  all.textContent = t('tumblr_folders_all');
  all.addEventListener('click', function () { _xFolder = ''; renderXList(); });
  bar.appendChild(all);

  for (var i = 0; i < list.length; i++) {
    (function (f) {
      var chip = document.createElement('span');
      chip.className = 'tmb-folder-group' + (_xFolder === f.id ? ' active' : '');
      var open = document.createElement('button');
      open.type = 'button';
      open.className = 'tmb-folder';
      open.textContent = f.name + ' (' + f.blogs.length + ')';
      open.addEventListener('click', function () { _xFolder = f.id; renderXList(); });
      chip.appendChild(open);
      var menu = document.createElement('button');
      menu.type = 'button';
      menu.className = 'tmb-folder-menu';
      menu.setAttribute('aria-label', t('tumblr_folder_menu'));
      menu.textContent = '⋯';
      menu.addEventListener('click', function (ev) {
        if (ev) ev.stopPropagation();
        openXFolderSheet(f.id);
      });
      chip.appendChild(menu);
      bar.appendChild(chip);
    })(list[i]);
  }

  var add = document.createElement('button');
  add.type = 'button';
  add.className = 'tmb-folder tmb-folder-add';
  add.textContent = '＋ ' + t('tumblr_new_folder');
  add.addEventListener('click', function () { _xNewFolderEditor(bar, null); });
  bar.appendChild(add);
}

function _xNewFolderEditor(bar, onCreated) {
  bar.hidden = false;
  bar.textContent = '';
  var form = document.createElement('form');
  form.className = 'tmb-folder-edit';
  form.onsubmit = function (ev) { if (ev) ev.preventDefault(); return false; };
  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'tmb-folder-input';
  input.maxLength = 40;
  input.placeholder = t('tumblr_name_placeholder');
  form.appendChild(input);
  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'tmb-folder-save';
  save.textContent = t('tumblr_save');
  form.appendChild(save);
  var cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'tmb-folder-cancel';
  cancel.textContent = t('tumblr_cancel');
  form.appendChild(cancel);
  function commit() {
    var name = (input.value || '').trim().slice(0, 40);
    if (!name) { input.focus(); return; }
    var list = xFolders();
    var folder = { id: 'xf' + Date.now().toString(36), name: name, blogs: [] };
    list.push(folder);
    _xWrite(_xFolderKey, list);
    if (typeof onCreated === 'function') onCreated(folder);
    renderXList();
  }
  save.addEventListener('click', commit);
  input.addEventListener('keydown', function (ev) {
    if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) { ev.preventDefault(); commit(); }
  });
  cancel.addEventListener('click', function () { renderXList(); });
  bar.appendChild(form);
  input.focus();
}

function xSheetClose() {
  var wrap = document.getElementById('xSheetWrap');
  if (wrap) wrap.hidden = true;
  _xDeleteArm = '';
}

function _xSheet(title) {
  var wrap = document.getElementById('xSheetWrap');
  var body = document.getElementById('xSheetBody');
  var head = document.getElementById('xSheetTitle');
  if (!wrap || !body) return null;
  wrap.hidden = false;
  body.textContent = '';
  if (head) head.textContent = title || '';
  _xDeleteArm = '';
  return body;
}

function _xBtn(label, onClick, extra) {
  var b = document.createElement('button');
  b.type = 'button';
  b.className = 'tmb-sheet-btn' + (extra ? ' ' + extra : '');
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function _xNote(text) {
  var p = document.createElement('p');
  p.className = 'tmb-sheet-note';
  p.textContent = text;
  return p;
}

function openXBlogSheet(handle) {
  var body = _xSheet(xAlias(handle) || handle);
  if (!body) return;
  body.appendChild(_xBtn(t('tumblr_rename'), function () { _xRenameBlog(body, handle); }));
  body.appendChild(_xBtn(t('tumblr_move_to'), function () { _xMoveBlog(body, handle); }));
  body.appendChild(_xBtn(t('tumblr_delete'), function (ev) {
    if (_xDeleteArm !== 'blog:' + handle) {
      _xDeleteArm = 'blog:' + handle;
      ev.target.textContent = t('tumblr_confirm_delete');
      ev.target.classList.add('danger');
      return;
    }
    _xRemoveBlog(handle);
    xSheetClose();
    renderXList();
  }, 'danger'));
}

function _xRenameBlog(body, handle) {
  body.textContent = '';
  var form = document.createElement('form');
  form.className = 'tmb-sheet-form';
  form.onsubmit = function (ev) { if (ev) ev.preventDefault(); return false; };
  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'tmb-folder-input';
  input.maxLength = 40;
  input.value = xAlias(handle);
  input.placeholder = handle;
  form.appendChild(input);
  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'tmb-folder-save';
  save.textContent = t('tumblr_save');
  form.appendChild(save);
  body.appendChild(form);
  function commit() {
    var m = xAliases();
    var key = _xNorm(handle);
    var name = (input.value || '').trim().slice(0, 40);
    for (var old in m) {
      if (old !== key && _xNorm(old) === key) delete m[old];
    }
    if (name) m[key] = name; else delete m[key];
    _xWrite(_xAliasKey, m);
    xSheetClose();
    renderXList();
  }
  save.addEventListener('click', commit);
  input.addEventListener('keydown', function (ev) {
    if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) { ev.preventDefault(); commit(); }
  });
}

function _xMoveBlog(body, handle) {
  body.textContent = '';
  var key = _xNorm(handle);
  var folders = xFolders();
  body.appendChild(_xNote(t('tumblr_move_to')));
  if (!folders.length) body.appendChild(_xNote(t('tumblr_no_folders_yet')));
  for (var i = 0; i < folders.length; i++) {
    (function (f) {
      var has = f.blogs.indexOf(key) >= 0;
      body.appendChild(_xBtn((has ? '✓ ' : '') + f.name, function () {
        var all = xFolders();
        for (var j = 0; j < all.length; j++) {
          var k = all[j].blogs.indexOf(key);
          if (all[j].id === f.id) {
            if (k < 0) all[j].blogs.push(key);
          } else if (k >= 0) {
            all[j].blogs.splice(k, 1);
          }
        }
        _xWrite(_xFolderKey, all);
        xSheetClose();
        renderXList();
      }));
    })(folders[i]);
  }
  body.appendChild(_xBtn('＋ ' + t('tumblr_new_folder'), function () {
    body.textContent = '';
    _xNewFolderEditor(body, function (folder) {
      var all = xFolders();
      for (var j = 0; j < all.length; j++) if (all[j].id === folder.id && all[j].blogs.indexOf(key) < 0) all[j].blogs.push(key);
      _xWrite(_xFolderKey, all);
      xSheetClose();
    });
  }));
}

function _xRemoveBlog(handle) {
  var key = _xNorm(handle);
  var hidden = xHidden();
  if (hidden.indexOf(key) < 0) hidden.push(key);
  _xWrite(_xHiddenKey, hidden);
  var recents = xRecall().filter(function (x) { return x !== key; });
  try { localStorage.setItem(_xRecentKey, JSON.stringify(recents)); } catch (e) {}
  var folders = xFolders();
  for (var i = 0; i < folders.length; i++) {
    var k = folders[i].blogs.indexOf(key);
    if (k >= 0) folders[i].blogs.splice(k, 1);
  }
  _xWrite(_xFolderKey, folders);
  var m = xAliases();
  for (var old in m) {
    if (_xNorm(old) === key) delete m[old];
  }
  _xWrite(_xAliasKey, m);
}

function openXFolderSheet(id) {
  var f = _xFolderById(id);
  if (!f) return;
  var body = _xSheet(f.name);
  if (!body) return;
  body.appendChild(_xBtn(t('tumblr_rename'), function () { _xRenameFolder(body, f); }));
  body.appendChild(_xBtn(t('tumblr_delete'), function (ev) {
    if (_xDeleteArm !== 'folder:' + id) {
      _xDeleteArm = 'folder:' + id;
      ev.target.textContent = t('tumblr_confirm_delete');
      ev.target.classList.add('danger');
      return;
    }
    _xDeleteFolder(f);
    xSheetClose();
    renderXList();
  }, 'danger'));
}

function _xRenameFolder(body, folder) {
  body.textContent = '';
  var form = document.createElement('form');
  form.className = 'tmb-sheet-form';
  form.onsubmit = function (ev) { if (ev) ev.preventDefault(); return false; };
  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'tmb-folder-input';
  input.maxLength = 40;
  input.value = folder.name;
  form.appendChild(input);
  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'tmb-folder-save';
  save.textContent = t('tumblr_save');
  form.appendChild(save);
  body.appendChild(form);
  function commit() {
    var name = (input.value || '').trim().slice(0, 40);
    if (!name) { input.focus(); return; }
    var all = xFolders();
    for (var i = 0; i < all.length; i++) if (all[i].id === folder.id) all[i].name = name;
    _xWrite(_xFolderKey, all);
    xSheetClose();
    renderXList();
  }
  save.addEventListener('click', commit);
  input.addEventListener('keydown', function (ev) {
    if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) { ev.preventDefault(); commit(); }
  });
  input.focus();
}

function _xDeleteFolder(folder) {
  var all = xFolders().filter(function (f) { return f.id !== folder.id; });
  _xWrite(_xFolderKey, all);
  var recents = xRecall();
  for (var i = folder.blogs.length - 1; i >= 0; i--) {
    if (recents.indexOf(folder.blogs[i]) < 0) recents.unshift(folder.blogs[i]);
  }
  try { localStorage.setItem(_xRecentKey, JSON.stringify(recents.slice(0, 8))); } catch (e) {}
  if (_xFolder === folder.id) _xFolder = '';
}

function xOpenAccount(ev) {
  if (ev) ev.preventDefault();
  var input = document.getElementById('xOpenInput');
  var value = input ? input.value : '';
  if (input) input.value = '';
  xBrowse(value);
  return false;
}

function xOpenKey(ev) {
  if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) {
    ev.preventDefault();
    xOpenAccount(ev);
    return false;
  }
  return true;
}

function xBackToList() {
  _xBrowseName = '';
  var sec = document.getElementById('xSection');
  document.documentElement.classList.remove('x-detail-open');
  var detail = document.getElementById('xDetail');
  if (detail) detail.hidden = true;
  renderXList();
}

function reloadXPosts() {
  if (_xBrowseName) xBrowse(_xBrowseName);
}

async function xBrowse(raw) {
  var name = xHandleFromInput(raw);
  if (!name) return;
  _xBrowseName = name;
  _xActiveHandle = name;
  var detail = document.getElementById('xDetail');
  var posts = document.getElementById('xPosts');
  var title = document.getElementById('xDetailTitle');
  var sec = document.getElementById('xSection');
  document.documentElement.classList.add('x-detail-open');
  if (detail) detail.hidden = false;
  if (title) title.textContent = '@' + name;
  if (posts) {
    posts.textContent = '';
    var note = document.createElement('p');
    note.className = 'tmb-posts-note';
    note.textContent = t('tumblr_loading');
    posts.appendChild(note);
  }
  try {
    var r = await fetch('/api/x/user?name=' + encodeURIComponent(name), { cache: 'no-store' });
    var data = await r.json().catch(function () { return null; });
    if (_xBrowseName !== name) return;
    if (!r.ok || !data || !data.posts) {
      var e0 = new Error((data && data.error) || 'failed');
      e0.code = data && data.code;
      throw e0;
    }
    xRemember(name);
    renderXRecent();
    if (title) title.textContent = data.title || ('@' + name);
    if (!posts) return;
    posts.textContent = '';
    if (!data.posts.length) {
      var none = document.createElement('p');
      none.className = 'tmb-posts-note';
      none.textContent = t('tumblr_no_posts');
      posts.appendChild(none);
      return;
    }
    var PAGE = 8;
    var start = 0;
    var frag = document.createDocumentFragment();
    for (; start < Math.min(data.posts.length, PAGE); start++) frag.appendChild(_xPostNode(data.posts[start]));
    posts.appendChild(frag);
    if (typeof appendXMore === 'function') appendXMore(posts, name, data, start, _xPostNode);
  } catch (e) {
    if (_xBrowseName !== name || !posts) return;
    posts.textContent = '';
    var err = document.createElement('p');
    err.className = 'tmb-posts-note';
    err.textContent = (e && e.code === 'rate_limited' ? t('x_rate_limited') : t('x_open_failed')) + ' @' + name;
    posts.appendChild(err);
    // X throttles a burst from one address: a tap retries the same handle
    // instead of making the user retype it.
    var again = document.createElement('button');
    again.type = 'button';
    again.className = 'tmb-chip';
    again.textContent = t('retry');
    again.addEventListener('click', function () { xBrowse(name); });
    posts.appendChild(again);
  }
}

// appendXMore renders the rest of the first page in batches of eight, then
// follows the reader API's cursor for older posts, so a profile keeps loading
// instead of stopping at the first page.
function appendXMore(box, name, data, from, make) {
  var queue = data.posts.slice(from);
  var next = data.next || '';
  var seen = {};
  for (var i = 0; i < from; i++) if (data.posts[i]) seen[String(data.posts[i].id)] = true;
  var busy = false;

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tmb-load-more';
  btn.textContent = t('tumblr_load_more');

  var sentinel = document.createElement('div');
  sentinel.className = 'tmb-sentinel';
  sentinel.setAttribute('aria-hidden', 'true');

  function stop() {
    if (btn.parentNode) btn.parentNode.removeChild(btn);
    if (sentinel.parentNode) sentinel.parentNode.removeChild(sentinel);
    if (observed && typeof observed.disconnect === 'function') observed.disconnect();
  }

  function paint() {
    if (_xBrowseName !== name || !box.isConnected) return;
    var frag = document.createDocumentFragment();
    var added = 0;
    while (added < 8 && queue.length) {
      var p = queue.shift();
      var key = String(p.id || '');
      if (key && seen[key]) continue;
      if (key) seen[key] = true;
      frag.appendChild(make(p));
      added++;
    }
    if (added) box.insertBefore(frag, btn);
    if (queue.length || next) {
      busy = false;
      // Inserting cards can leave the sentinel on screen without a new
      // intersection callback; keep going until the view is filled.
      if (next && !queue.length && _xSentinelInView(sentinel)) setTimeout(more, 0);
      return;
    }
    stop();
  }

  function more() {
    if (busy || _xBrowseName !== name) return;
    if (queue.length) { paint(); return; }
    if (!next) { stop(); return; }
    busy = true;
    btn.textContent = t('tumblr_loading');
    fetch('/api/x/user?name=' + encodeURIComponent(name) + '&cursor=' + encodeURIComponent(next), { cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return null; }); })
      .then(function (d) {
        if (_xBrowseName !== name || !box.isConnected) return;
        if (!d || !Array.isArray(d.posts)) throw new Error('failed');
        queue = queue.concat(d.posts);
        next = d.next || '';
        btn.textContent = t('tumblr_load_more');
        paint();
      })
      .catch(function () {
        busy = false;
        if (btn.isConnected) btn.textContent = t('tumblr_load_failed');
      });
  }

  var observed = null;
  btn.addEventListener('click', more);
  box.appendChild(btn);
  box.appendChild(sentinel);
  if (!queue.length && !next) { stop(); return; }
  if (typeof IntersectionObserver === 'function') {
    observed = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) if (entries[i].isIntersecting) { more(); break; }
    }, { rootMargin: '200px 0px' });
    observed.observe(sentinel);
  }
}

function _xSentinelInView(el) {
  if (!el || !el.isConnected) return false;
  var r = el.getBoundingClientRect();
  return r.top < (window.innerHeight + 200) && r.bottom > -200;
}

function _xPostNode(post) {
  var art = document.createElement('article');
  art.className = 'tmb-post tmb-post-browse';

  if (post.title && post.title !== post.text) {
    var h = document.createElement('h3');
    h.className = 'tmb-post-title';
    h.textContent = post.title;
    art.appendChild(h);
  }
  if (post.timestamp) {
    var time = document.createElement('time');
    time.className = 'tmb-post-time';
    try {
      time.dateTime = new Date(post.timestamp * 1000).toISOString();
      time.textContent = new Date(post.timestamp * 1000).toLocaleString(typeof _tmbLocale === 'function' ? _tmbLocale() : undefined);
    } catch (e) {
      time.textContent = '';
    }
    art.appendChild(time);
  }
  if (post.text) {
    var p = document.createElement('p');
    p.className = 'tmb-post-text';
    p.textContent = post.text;
    art.appendChild(p);
  }
  var imgs = post.images || [];
  // A video post plays in place: X's mp4 with the tweet's still as poster.
  if (post.video) {
    var vid = document.createElement('video');
    vid.className = 'tmb-post-video';
    vid.controls = true;
    vid.preload = 'none';
    vid.playsInline = true;
    vid.setAttribute('playsinline', '');
    if (imgs.length) vid.poster = browseImg(imgs[0]);
    var source = document.createElement('source');
    source.src = post.video;
    source.type = 'video/mp4';
    vid.appendChild(source);
    art.appendChild(vid);
  }
  if (imgs.length && !post.video) {
    var gallery = document.createElement('div');
    gallery.className = 'tmb-gallery';
    var more = null;
    var meta = { link: post.link, handle: _xActiveHandle, kind: 'x' };
    // Grid thumbnails use X's "small" variant (~680 px, a fraction of the
    // bytes of name=large). On a throttled link the large files time out and
    // the photo never appears; the zoom still opens the original.
    function thumb(src) {
      if (src.indexOf('twimg.com/') === -1) return src;
      if (/[?&]name=/.test(src)) return src.replace(/([?&])name=[^&]*/, '$1name=small');
      return src + (src.indexOf('?') >= 0 ? '&' : '?') + 'name=small';
    }
    function addImage(src, idx) {
      var img = document.createElement('img');
      img.className = 'tmb-post-img';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      // Proxy first (works when the carrier blocks the CDN), then the same
      // small file straight from the phone (works over a VPN), and only then
      // the full-size original. The old order asked the phone for the large
      // file second, which times out on a throttled link, so the photo stayed
      // missing even though a small copy was one request away.
      var chain = [browseImg(thumb(src)), thumb(src), src].filter(function (u, i, all) {
        return u && all.indexOf(u) === i;
      });
      var step = 0;
      img.addEventListener('error', function () {
        step++;
        if (step < chain.length) {
          img.src = chain[step];
          return;
        }
        img.remove();
      });
      img.src = chain[0];
      img.addEventListener('click', function () { openPhotoZoom(imgs, idx, meta); });
      var holder = document.createElement('div');
      holder.className = 'tmb-img-holder';
      holder.appendChild(img);
      holder.appendChild(favButton(src, meta, 'fav-on-photo'));
      gallery.appendChild(holder);
    }
    var limit = Math.min(imgs.length, 3);
    for (var i = 0; i < limit; i++) addImage(imgs[i], i);
    if (imgs.length > limit) {
      more = document.createElement('button');
      more.type = 'button';
      more.className = 'tmb-gallery-more';
      more.textContent = t('tumblr_show_more_photos').replace('{n}', imgs.length - limit);
      more.addEventListener('click', function () {
        for (var k = limit; k < imgs.length; k++) addImage(imgs[k], k);
        if (more && more.parentNode) more.parentNode.removeChild(more);
      });
      gallery.appendChild(more);
    }
    art.appendChild(gallery);
  }
  if (post.link) {
    var a = document.createElement('a');
    a.className = 'tmb-post-link';
    a.href = post.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = t('x_open_post');
    art.appendChild(a);
  }
  return art;
}