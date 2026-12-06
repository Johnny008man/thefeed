// ===== TUMBLR SECTION =====
// Public Tumblr blogs (protocol ChatType 3) get their own nav section, laid
// out like the Mirror folder: a list pane with one row per blog, opened from
// the bottom nav. Picking a row opens that blog's posts inside the same pane
// (back arrow returns to the list) instead of jumping to the Feed tab.
var TUMBLR_CHAT_TYPE = 3;
var _tmbOpenIdx = -1;

function tumblrChannels() {
  var out = [];
  if (typeof channels === 'undefined' || !channels) return out;
  for (var i = 0; i < channels.length; i++) {
    var ch = channels[i];
    var ct = ch.ChatType || ch.chatType || 0;
    if (ct !== TUMBLR_CHAT_TYPE) continue;
    out.push({ ch: ch, idx: i });
  }
  return out;
}

function _tumblrNewBadge(ch) {
  if (typeof channelHasNew !== 'function' || !channelHasNew(ch)) return '';
  var name = ch.Name || ch.name || '';
  var last = ch.LastMsgID || ch.lastMsgID || 0;
  var seen = (typeof previousMsgIDs !== 'undefined' && previousMsgIDs[name]) || 0;
  var n = last - seen;
  var label = (n > 0 && n <= 99) ? String(n) : (n > 99 ? '99+' : t('tumblr_new'));
  return '<span class="tmb-new">' + label + '</span>';
}

function _tumblrRow(item) {
  var ch = item.ch;
  var nm = ch.Name || ch.name || '';
  var handle = _tmbNorm(nm.replace(/^tumblr\//i, ''));
  var lbl = tmbAlias(handle) || ch.DisplayName || ch.displayName || handle;

  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'tmb-row';
  row.setAttribute('role', 'listitem');
  if (item.idx + 1 === (typeof selectedChannel !== 'undefined' ? selectedChannel : 0)) {
    row.classList.add('active');
  }

  var av = document.createElement('span');
  av.className = 'tmb-avatar';
  av.textContent = (lbl || handle || '?').trim().charAt(0).toUpperCase();
  row.appendChild(av);

  var body = document.createElement('span');
  body.className = 'tmb-body';
  var nameEl = document.createElement('span');
  nameEl.className = 'tmb-name';
  nameEl.textContent = lbl || handle;
  var subEl = document.createElement('span');
  subEl.className = 'tmb-sub';
  // Isolate the handle so RTL layouts don't move the leading "@" to the end.
  var handleEl = document.createElement('bdi');
  handleEl.setAttribute('dir', 'ltr');
  handleEl.textContent = '@' + handle;
  subEl.appendChild(handleEl);
  body.appendChild(nameEl);
  body.appendChild(subEl);
  row.appendChild(body);

  var badge = _tumblrNewBadge(ch);
  if (badge) {
    var b = document.createElement('span');
    b.className = 'tmb-badge';
    b.innerHTML = badge;
    row.appendChild(b);
  }

  row.addEventListener('click', function () { openTumblrChannel(item.idx); });
  return row;
}

function renderTumblrList() {
  var box = document.getElementById('tmbList');
  if (!box) return;
  renderTumblrRecent();
  renderTumblrFolders();
  var empty = document.getElementById('tmbEmpty');
  var items = tmbEntries();

  box.textContent = '';
  if (!items.length) {
    if (empty) {
      empty.hidden = false;
      var titleEl = empty.querySelector('.tmb-empty-title');
      var hintEl = empty.querySelector('.tmb-empty-hint');
      if (_tmbFolder) {
        if (titleEl) titleEl.textContent = t('tumblr_folder_empty');
        if (hintEl) hintEl.hidden = true;
      } else {
        if (titleEl) titleEl.textContent = t('tumblr_empty_title');
        if (hintEl) { hintEl.hidden = false; hintEl.textContent = t('tumblr_empty_hint'); }
      }
    }
    return;
  }
  if (empty) empty.hidden = true;

  var frag = document.createDocumentFragment();
  for (var i = 0; i < items.length; i++) frag.appendChild(_tumblrEntryRow(items[i]));
  box.appendChild(frag);
}

function openTumblrChannel(idx) {
  var ch = channels[idx];
  if (!ch) return;
  _tmbOpenIdx = idx;
  var sec = document.getElementById('tmbSection');
  if (!sec) return;
  document.documentElement.classList.add('tmb-open');
  document.documentElement.classList.add('tmb-detail-open');
  sec.setAttribute('aria-hidden', 'false');

  var detail = document.getElementById('tmbDetail');
  var list = document.getElementById('tmbList');
  if (detail) detail.hidden = false;
  if (list) {
    // Drop the rows rather than only hiding them: the open blog's title then
    // exists once in the DOM, so nothing stale lingers for screen readers or
    // find-in-page.
    list.hidden = true;
    list.textContent = '';
  }

  var nm = ch.Name || ch.name || '';
  var handle = _tmbNorm(nm.replace(/^tumblr\//i, ''));
  var title = document.getElementById('tmbDetailTitle');
  if (title) title.textContent = ch.DisplayName || ch.displayName || handle;

  loadTumblrPosts(idx);
  _tmbSyncHeader();
}

function tumblrBackToList() {
  _tmbOpenIdx = -1;
  _tmbBrowseName = '';
  document.documentElement.classList.remove('tmb-detail-open');
  var detail = document.getElementById('tmbDetail');
  var list = document.getElementById('tmbList');
  if (detail) detail.hidden = true;
  if (list) list.hidden = false;
  renderTumblrList();
}

function reloadTumblrPosts() {
  if (_tmbOpenIdx >= 0) loadTumblrPosts(_tmbOpenIdx, true);
  else if (_tmbBrowseName) tumblrBrowse(_tmbBrowseName);
}

// The blog shown in the detail pane as a bare handle, '' when the list is up.
// A server channel and a browsed blog both land here.
function _tmbCurrentHandle() {
  if (_tmbOpenIdx >= 0 && typeof channels !== 'undefined' && channels[_tmbOpenIdx]) {
    var ch = channels[_tmbOpenIdx];
    return _tmbNorm(String(ch.Name || ch.name || '').replace(/^tumblr\//i, ''));
  }
  return _tmbNorm(_tmbBrowseName || _tmbActiveHandle);
}

// The bookmark in the detail header reflects "this blog is in my list" — the
// same thing the list filters through tmbHidden().
function _tmbSyncHeader() {
  var btn = document.querySelector('#tmbDetail .tmb-hd-save');
  if (!btn) return;
  var handle = _tmbCurrentHandle();
  var saved = !!handle && tmbHidden().indexOf(handle) < 0;
  btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
  if (saved) btn.classList.add('tmb-hd-on');
  else btn.classList.remove('tmb-hd-on');
}

function tumblrSaveCurrent() {
  var handle = _tmbCurrentHandle();
  if (!handle) return;
  var hidden = tmbHidden();
  var at = hidden.indexOf(handle);
  var saved = at < 0;
  // Saving keeps the blog in All and in the recents across restarts; tapping
  // again hides it without closing the posts.
  if (saved) {
    hidden.push(handle);
    _tmbWrite(_tmbHiddenKey, hidden);
  } else {
    tumblrRememberBlog(handle);
  }
  renderTumblrList();
  renderTumblrRecent();
  _tmbSyncHeader();
}

function tumblrMoveCurrent() {
  var handle = _tmbCurrentHandle();
  if (!handle) return;
  var body = _tmbSheet(tmbAlias(handle) || ('@' + handle));
  if (body) _tmbMoveBlog(body, handle);
}

function tumblrRemoveCurrent() {
  var handle = _tmbCurrentHandle();
  if (!handle) return;
  _tmbRemoveBlog(handle);
  tumblrBackToList();
  renderTumblrRecent();
}

// Long-press without moving (~450ms), the phone gesture users already expect
// on a chip or a row. A plain hold otherwise starts the WebView's text
// selection and offers Copy / Share instead of the app's own menu.
function _tmbLongPress(el, fn) {
  var timer = null;
  var x0 = 0;
  var y0 = 0;
  var fired = false;
  function stop() {
    if (timer) { clearTimeout(timer); timer = null; }
  }
  el.addEventListener('pointerdown', function (ev) {
    if (ev && ev.button > 0) return;
    stop();
    fired = false;
    x0 = ev.clientX;
    y0 = ev.clientY;
    timer = setTimeout(function () {
      timer = null;
      fired = true;
      fn();
    }, 450);
  });
  el.addEventListener('pointermove', function (ev) {
    if (!timer) return;
    if (Math.abs(ev.clientX - x0) > 8 || Math.abs(ev.clientY - y0) > 8) stop();
  });
  el.addEventListener('pointerup', stop);
  el.addEventListener('pointercancel', stop);
  el.addEventListener('pointerleave', stop);
  // The hold already opened the menu; don't also run the chip's tap action.
  el.addEventListener('click', function (ev) {
    if (!fired) return;
    fired = false;
    ev.preventDefault();
    ev.stopPropagation();
  }, true);
}

// Timestamps go through Intl so Persian users see the Jalali calendar;
// other languages get their system locale.
function _tumblrFormatTime(ts) {
  var d = new Date(ts * 1000);
  if (isNaN(d.getTime())) return '';
  var l = (typeof lang !== 'undefined' && lang) ||
    localStorage.getItem('thefeed_lang') || 'en';
  var locale = (l === 'fa') ? 'fa-IR-u-ca-persian' : undefined;
  try {
    return d.toLocaleString(locale, {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  } catch (e) {
    return d.toLocaleString();
  }
}

function _tumblrPostNode(msg) {
  var post = document.createElement('article');
  post.className = 'tmb-post';

  var id = msg.ID || msg.id || 0;
  var ts = msg.Timestamp || msg.timestamp || 0;
  var meta = document.createElement('div');
  meta.className = 'tmb-post-meta';
  meta.textContent = ts ? _tumblrFormatTime(ts) : ('#' + id);
  post.appendChild(meta);

  var body = document.createElement('div');
  body.className = 'tmb-post-text';
  body.textContent = msg.Text || msg.text || '';
  post.appendChild(body);

  return post;
}

// Handle of the Tumblr blog behind a channel index, or '' for anything else.
function _tmbChannelHandle(idx) {
  if (typeof channels === 'undefined' || !channels || !channels[idx]) return '';
  var ch = channels[idx];
  if ((ch.ChatType || ch.chatType || 0) !== TUMBLR_CHAT_TYPE) return '';
  return _tmbNorm((ch.Name || ch.name || '').replace(/^tumblr\//i, ''));
}

// Renders the live blog feed into the posts pane, 8 at a time, with the same
// endless scroll the browse view uses. Returns false when the feed is empty or
// unreachable so the caller can fall back to the stored channel messages.
var _tmbActiveHandle = '';

async function _tmbLoadFeedInto(box, handle, idx) {
  _tmbActiveHandle = handle || '';
  try {
    var r = await fetch('/api/tumblr/blog?name=' + encodeURIComponent(handle), { cache: 'no-store' });
    var data = await r.json().catch(function () { return null; });
    if (_tmbOpenIdx !== idx) return true;
    if (!r.ok || !data || !Array.isArray(data.posts) || !data.posts.length) return false;
    box.textContent = '';
    var end = Math.min(data.posts.length, 8);
    var seen = {};
    var frag = document.createDocumentFragment();
    for (var i = 0; i < end; i++) {
      seen[String(data.posts[i].id || '')] = 1;
      frag.appendChild(_tumblrBrowsePostNode(data.posts[i]));
    }
    box.appendChild(frag);
    appendFeedMore(box, handle, (data.start || 0) + end, !!data.more, _tumblrBrowsePostNode, seen);
    return true;
  } catch (e) {
    return false;
  }
}

async function loadTumblrPosts(idx, force) {
  var box = document.getElementById('tmbPosts');
  if (!box) return;
  if (_tmbOpenIdx !== idx) return;

  // A Tumblr channel stores only the messages the server has already polled,
  // which is why a freshly added blog could show two posts and then stop. Load
  // the live feed instead so the view pages through up to 30 posts end to end;
  // the stored messages remain the fallback when the feed is unreachable.
  var handle = _tmbChannelHandle(idx);
  if (handle) {
    var fed = await _tmbLoadFeedInto(box, handle, idx);
    if (fed || _tmbOpenIdx !== idx) return;
  }

  box.textContent = '';
  var loading = document.createElement('p');
  loading.className = 'tmb-posts-note';
  loading.textContent = t('tumblr_loading');
  box.appendChild(loading);

  try {
    if (force) {
      await fetch('/api/refresh?channel=' + (idx + 1), { method: 'POST' }).catch(function () {});
    }
    var r = await fetch('/api/messages/' + (idx + 1));
    var data = await r.json();
    if (_tmbOpenIdx !== idx) return;

    var msgs = (data && data.messages) || [];
    box.textContent = '';

    if (!msgs.length) {
      var none = document.createElement('p');
      none.className = 'tmb-posts-note';
      none.textContent = t('tumblr_no_posts');
      box.appendChild(none);
      return;
    }

    msgs = msgs.slice().sort(function (a, b) {
      return (b.ID || b.id || 0) - (a.ID || a.id || 0);
    });
    var frag = document.createDocumentFragment();
    for (var i = 0; i < msgs.length; i++) frag.appendChild(_tumblrPostNode(msgs[i]));
    box.appendChild(frag);
  } catch (e) {
    if (_tmbOpenIdx !== idx) return;
    box.textContent = '';
    var err = document.createElement('p');
    err.className = 'tmb-posts-note';
    err.textContent = t('tumblr_load_failed');
    box.appendChild(err);
  }
}

function openTumblr() {
  var sec = document.getElementById('tmbSection');
  if (!sec) return;
  // Tapping the nav tab always lands on the blog list, even when a blog was
  // left open in the section before navigating away.
  if (_tmbOpenIdx >= 0) tumblrBackToList();
  document.documentElement.classList.add('tmb-open');
  sec.setAttribute('aria-hidden', 'false');
  renderTumblrList();
  if (typeof loadChannels === 'function') {
    loadChannels().then(renderTumblrList).catch(function () {});
  }
}

function closeTumblr() {
  var sec = document.getElementById('tmbSection');
  document.documentElement.classList.remove('tmb-open');
  document.documentElement.classList.remove('tmb-detail-open');
  _tmbOpenIdx = -1;
  var detail = document.getElementById('tmbDetail');
  var list = document.getElementById('tmbList');
  if (detail) detail.hidden = true;
  if (list) list.hidden = false;
  if (sec) sec.setAttribute('aria-hidden', 'true');
}

// Called by navTo()'s close-everything pass: reports whether it closed.
function tumblrCloseForNav() {
  if (!document.documentElement.classList.contains('tmb-open')) return false;
  closeTumblr();
  return true;
}

// ===== BROWSE ANY BLOG (on-device) =====
// The app's own server fetches a public blog's RSS, so a blog can be opened
// by name even when no thefeed server is configured. Recents live in
// localStorage so the list survives restarts.
var _tmbBrowseName = '';
var _tmbRecentKey = 'tmb_recents';
// The hero picture of a freshly opened blog gets eager, high-priority loading.
var _tmbHeroDone = false;

// Tumblr blog handles are case-insensitive, so every handle is stored and
// compared in lower case. Without this "Cherwallyx" and "cherwallyx" become two
// entries of the same blog in the list.
function _tmbNorm(h) { return String(h == null ? '' : h).trim().replace(/^@/, '').toLowerCase(); }

function tumblrRecentBlogs() {
  try {
    var raw = localStorage.getItem(_tmbRecentKey);
    var list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length && out.length < 8; i++) {
      var h = _tmbNorm(list[i]);
      if (!h || seen[h]) continue;
      seen[h] = 1;
      out.push(h);
    }
    return out;
  } catch (e) {
    return [];
  }
}

function tumblrRememberBlog(name) {
  var h = _tmbNorm(name);
  if (!h) return;
  var list = tumblrRecentBlogs().filter(function (x) { return x !== h; });
  list.unshift(h);
  try { localStorage.setItem(_tmbRecentKey, JSON.stringify(list.slice(0, 8))); } catch (e) {}
}

function renderTumblrRecent() {
  var box = document.getElementById('tmbRecent');
  if (!box) return;
  var list = tumblrRecentBlogs();
  box.textContent = '';
  box.hidden = !list.length;
  if (!list.length) return;
  var frag = document.createDocumentFragment();
  for (var i = 0; i < list.length; i++) {
    (function (handle) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tmb-chip';
      b.textContent = '@' + handle;
      b.setAttribute('data-blog', handle);
      b.addEventListener('click', function () { tumblrBrowse(handle); });
      // Hold a chip to get the blog menu (open / rename / move / remove)
      // instead of the WebView's copy-and-share text selection.
      _tmbLongPress(b, function () { openBlogSheet(handle, -1); });
      frag.appendChild(b);
    })(list[i]);
  }
  box.appendChild(frag);
  var clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'tmb-chip tmb-chip-clear';
  clear.textContent = t('search_clear');
  clear.title = t('search_clear');
  clear.addEventListener('click', function () {
    try { localStorage.removeItem(_tmbRecentKey); } catch (e) {}
    renderTumblrRecent();
  });
  box.appendChild(clear);
}

function tumblrOpenBlog(ev) {
  if (ev) ev.preventDefault();
  var input = document.getElementById('tmbOpenInput');
  var name = input ? input.value : '';
  if (input) input.value = '';
  // A thefeed:// link pasted here carries the relay config and the DNS
  // resolver bank that make Tumblr reachable; apply it instead of treating
  // it as a blog handle.
  if (/^\s*thefeed:\/\//i.test(name)) {
    tumblrApplyFeedLink(name.trim());
    return false;
  }
  tumblrBrowse(name);
  return false;
}

// tumblrApplyFeedLink hands the pasted URI to the same importer the Configs
// panel uses: relay domains, server key and the r= resolver list land in the
// profile set and the shared bank, which is what Tumblr browsing resolves
// through.
async function tumblrApplyFeedLink(uri) {
  var box = document.getElementById('importUriInput');
  if (!box || typeof doImportUri !== 'function') {
    if (typeof showToast === 'function') showToast(t('tumblr_link_failed'));
    return;
  }
  box.value = uri;
  try {
    await doImportUri(true);
    if (typeof showToast === 'function') showToast(t('tumblr_link_imported'));
  } catch (e) {
    if (typeof showToast === 'function') showToast(t('tumblr_link_failed'));
  }
}

// tumblrCopyFeedLink builds the same kind of thefeed:// URI from the active
// profile and the resolvers in the bank, so it can be saved or sent to
// another device where importing it sets Tumblr up the same way.
async function tumblrCopyFeedLink() {
  if (typeof buildProfileUri !== 'function' || !activeProfileId) {
    if (typeof showToast === 'function') showToast(t('tumblr_link_failed'));
    return '';
  }
  var addrs = [];
  try {
    var r = await fetch('/api/resolvers/bank', { signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      var d = await r.json();
      addrs = (d.bank || []).map(function (b) { return b.addr }).filter(Boolean);
    }
  } catch (e) { }
  var uri = buildProfileUri(activeProfileId, addrs);
  if (!uri) {
    if (typeof showToast === 'function') showToast(t('tumblr_link_failed'));
    return '';
  }
  var box = document.getElementById('tmbOpenInput');
  if (box) box.value = uri;
  // Show the link itself so it can be long-pressed and copied even where the
  // clipboard API is unavailable.
  var out = document.getElementById('tmbLinkOut');
  if (out) { out.textContent = uri; out.hidden = false; }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      // Copy in the background; never wait on the clipboard, which some
      // WebViews leave pending forever.
      navigator.clipboard.writeText(uri).catch(function () { });
    }
  } catch (e) { }
  if (box) {
    box.focus();
    if (box.select) { try { box.select(); } catch (err) { } }
  }
  if (typeof showToast === 'function') showToast(t('tumblr_link_ready'));
  return uri;
}

function tumblrOpenKey(ev) {
  if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) {
    ev.preventDefault();
    tumblrOpenBlog(ev);
    return false;
  }
  return true;
}

// Accepts a handle, "@handle", "tumblr/handle", "handle.tumblr.com",
// "https://www.tumblr.com/handle", "https://www.tumblr.com/blog/handle" and a
// post link like "staff.tumblr.com/post/123" — all become the bare handle.
function tumblrHandleFromInput(raw) {
  var s = String(raw || '').trim();
  s = s.replace(/^@/, '').replace(/^tumblr\//i, '');
  s = s.replace(/^https?:\/\//i, '');
  var host = s.split(/[/?#]/)[0].toLowerCase();
  var rest = s.slice(host.length).replace(/^[/?#]+/, '');
  if (host === 'tumblr.com' || host === 'www.tumblr.com' || host === 'm.tumblr.com') {
    var parts = rest.split(/[/?#]/).filter(function (x) { return !!x; });
    var seg = parts[0] || '';
    if (seg === 'blog') seg = parts[1] || '';
    return _tmbNorm(seg);
  }
  return _tmbNorm(host.replace(/\.tumblr\.com$/i, ''));
}

async function tumblrBrowse(raw) {
  var name = tumblrHandleFromInput(raw);
  if (!name) return;
  _tmbActiveHandle = name;

  var sec = document.getElementById('tmbSection');
  if (!sec) return;
  var sec = document.getElementById('tmbSection');
  if (!sec) return;
  _tmbOpenIdx = -1;
  _tmbHeroDone = false;
  _tmbBrowseName = name;
  document.documentElement.classList.add('tmb-open');
  document.documentElement.classList.add('tmb-detail-open');
  sec.setAttribute('aria-hidden', 'false');

  var detail = document.getElementById('tmbDetail');
  var list = document.getElementById('tmbList');
  var title = document.getElementById('tmbDetailTitle');
  var box = document.getElementById('tmbPosts');
  if (detail) detail.hidden = false;
  if (list) { list.hidden = true; list.textContent = ''; }
  if (title) title.textContent = '@' + name;
  if (box) {
    box.textContent = '';
    var l = document.createElement('p');
    l.className = 'tmb-posts-note';
    l.textContent = t('tumblr_loading');
    box.appendChild(l);
  }
  var input = document.getElementById('tmbOpenInput');
  if (input) input.value = '';

  _tmbSyncHeader();

  try {
    var r = await fetch('/api/tumblr/blog?name=' + encodeURIComponent(name));
    var data = await r.json().catch(function () { return null; });
    if (_tmbBrowseName !== name) return;
    if (!r.ok || !data || !data.posts) throw new Error((data && data.error) || 'failed');
    tumblrRememberBlog(name);
    renderTumblrRecent();
    if (title) title.textContent = data.title || ('@' + name);
    if (!box) return;
    box.textContent = '';
    if (!data.posts.length) {
      var none = document.createElement('p');
      none.className = 'tmb-posts-note';
      none.textContent = t('tumblr_no_posts');
      box.appendChild(none);
      return;
    }
    var PAGE = 8;
    var start = 0;
    var seen = {};
    var frag = document.createDocumentFragment();
    for (; start < Math.min(data.posts.length, PAGE); start++) {
      seen[String(data.posts[start].id || '')] = 1;
      frag.appendChild(_tumblrBrowsePostNode(data.posts[start]));
    }
    box.appendChild(frag);
    appendFeedMore(box, name, (data.start || 0) + start, !!data.more, _tumblrBrowsePostNode, seen);
  } catch (e) {
    if (_tmbBrowseName !== name || !box) return;
    box.textContent = '';
    var err = document.createElement('p');
    err.className = 'tmb-posts-note';
    err.textContent = t('tumblr_open_failed') + ' @' + name;
    box.appendChild(err);
  }
}

function _tumblrBrowsePostNode(post) {
  var art = document.createElement('article');
  art.className = 'tmb-post tmb-post-browse';

  var when = document.createElement('div');
  when.className = 'tmb-post-time';
  if (post.timestamp) when.textContent = _tumblrFormatTime(post.timestamp);
  if (post.title) {
    var h = document.createElement('h3');
    h.className = 'tmb-post-title';
    h.textContent = post.title;
    art.appendChild(h);
  }
  if (when.textContent) art.appendChild(when);

  if (post.text) {
    var body = document.createElement('p');
    body.className = 'tmb-post-text';
    body.textContent = post.text;
    art.appendChild(body);
  }
  var imgs = post.images || [];
  if (imgs.length) {
    var gallery = document.createElement('div');
    gallery.className = 'tmb-gallery';
    var shown = 0;
    var more = null;

    function addImage(src) {
      var img = document.createElement('img');
      img.className = 'tmb-post-img';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      var size = _tmbImgSize(src);
      if (size) {
        img.width = size.width;
        if (size.height) img.height = size.height;
      }
      img.addEventListener('error', function () {
        // Old Tumblr photo URLs are http:// and the app's WebView refuses
        // cleartext, so retry once over https before dropping the image
        // instead of leaving an invisible broken one.
        img.removeAttribute('srcset');
        if (!img.dataset.retried && /^http:\/\//i.test(img.src)) {
          img.dataset.retried = '1';
          img.src = img.src.replace(/^http:\/\//i, 'https://');
          img.dataset.src = img.src;
          return;
        }
        // The server's proxy could not fetch it (blocked route, or the CDN
        // answered it nothing): let the phone try the CDN directly once.
        if (!img.dataset.direct && img.dataset.src) {
          img.dataset.direct = '1';
          img.src = img.dataset.src;
          return;
        }
        img.remove();
      });
      img.srcset = browseImg(src, 640) + ' 640w, ' + browseImg(src, 1280) + ' 1280w';
      img.sizes = '(min-width: 1100px) 1100px, 100vw';
      img.src = browseImg(src, 640);
      // The first picture of a freshly opened blog is what the reader waits
      // for, so it skips lazy loading and gets the high-priority slot.
      if (!_tmbHeroDone) {
        _tmbHeroDone = true;
        img.loading = 'eager';
        img.fetchPriority = 'high';
      }
      img.dataset.src = src;
      var meta = { link: post.link, handle: _tmbActiveHandle, kind: 'tumblr' };
      img.addEventListener('click', function () { openPhotoZoom(imgs, shown, meta); });
      var holder = document.createElement('div');
      holder.className = 'tmb-img-holder';
      holder.appendChild(img);
      holder.appendChild(favButton(src, meta, 'fav-on-photo'));
      gallery.appendChild(holder);
      return img;
    }

    var limit = Math.min(imgs.length, 3);
    for (shown = 0; shown < limit; shown++) addImage(imgs[shown]);

    if (imgs.length > limit) {
      var hiddenCount = imgs.length - limit;
      more = document.createElement('button');
      more.type = 'button';
      more.className = 'tmb-gallery-more';
      more.textContent = t('tumblr_show_more_photos').replace('{n}', hiddenCount);
      more.addEventListener('click', function () {
        for (var k = limit; k < imgs.length; k++) addImage(imgs[k]);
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
    a.textContent = t('tumblr_open_post');
    art.appendChild(a);
  }
  return art;
}

// ===== TUMBLR FOLDERS =====
// Saved blogs can be grouped into folders. Everything lives in localStorage on
// the phone, so folders work with no server: a folder is a list of handles, an
// alias is a display name for one handle, and a hidden handle is one removed
// from the "All" list.
var _tmbFolderKey = 'tmb_folders';
var _tmbAliasKey = 'tmb_aliases';
var _tmbHiddenKey = 'tmb_hidden';
var _tmbFolder = '';
var _tmbDeleteArm = '';

function _tmbRead(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    var val = raw ? JSON.parse(raw) : fallback;
    return val == null ? fallback : val;
  } catch (e) {
    return fallback;
  }
}

function _tmbWrite(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}

function tmbFolders() {
  var list = _tmbRead(_tmbFolderKey, []);
  if (!Array.isArray(list)) return [];
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var f = list[i];
    if (!f || !f.id) continue;
    var blogs = [];
    var seen = {};
    if (Array.isArray(f.blogs)) {
      for (var b = 0; b < f.blogs.length; b++) {
        var h = _tmbNorm(f.blogs[b]);
        if (h && !seen[h]) { seen[h] = 1; blogs.push(h); }
      }
    }
    out.push({ id: String(f.id), name: String(f.name || ''), blogs: blogs });
  }
  return out;
}

function tmbSaveFolders(list) { _tmbWrite(_tmbFolderKey, list); }

function tmbAliases() {
  var m = _tmbRead(_tmbAliasKey, {});
  return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
}

function tmbAlias(handle) {
  var m = tmbAliases();
  var v = m[handle];
  if (typeof v !== 'string') v = m[_tmbNorm(handle)];
  return typeof v === 'string' ? v : '';
}

function tmbHidden() {
  var list = _tmbRead(_tmbHiddenKey, []);
  if (!Array.isArray(list)) return [];
  var seen = {};
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var h = _tmbNorm(list[i]);
    if (h && !seen[h]) { seen[h] = 1; out.push(h); }
  }
  return out;
}

function _tmbFolderById(id) {
  var list = tmbFolders();
  for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

// Blogs shown in the list: a folder's handles, or every channel plus the
// recently opened ones that are not hidden.
function tmbEntries() {
  var out = [];
  var seen = {};
  if (_tmbFolder) {
    var f = _tmbFolderById(_tmbFolder);
    if (!f) { _tmbFolder = ''; return tmbEntries(); }
    for (var i = 0; i < f.blogs.length; i++) {
      var fh = _tmbNorm(f.blogs[i]);
      if (!fh || seen[fh]) continue;
      seen[fh] = 1;
      out.push({ handle: fh, idx: -1, ch: null });
    }
    return out;
  }
  var hidden = tmbHidden();
  var items = tumblrChannels();
  for (var k = 0; k < items.length; k++) {
    var ch = items[k].ch;
    var nm = _tmbNorm((ch.Name || ch.name || '').replace(/^tumblr\//i, ''));
    if (!nm || seen[nm] || hidden.indexOf(nm) >= 0) continue;
    out.push({ handle: nm, idx: items[k].idx, ch: ch });
    seen[nm] = 1;
  }
  var recents = tumblrRecentBlogs();
  for (var r = 0; r < recents.length; r++) {
    if (seen[recents[r]] || hidden.indexOf(recents[r]) >= 0) continue;
    out.push({ handle: recents[r], idx: -1, ch: null });
    seen[recents[r]] = 1;
  }
  return out;
}

function _tmbHandleRow(handle) {
  var row = document.createElement('button');
  row.type = 'button';
  row.className = 'tmb-row';
  row.setAttribute('role', 'listitem');

  var av = document.createElement('span');
  av.className = 'tmb-avatar';
  av.textContent = (tmbAlias(handle) || handle || '?').trim().charAt(0).toUpperCase();
  row.appendChild(av);

  var body = document.createElement('span');
  body.className = 'tmb-body';
  var nameEl = document.createElement('span');
  nameEl.className = 'tmb-name';
  nameEl.textContent = tmbAlias(handle) || handle;
  var subEl = document.createElement('span');
  subEl.className = 'tmb-sub';
  var handleEl = document.createElement('bdi');
  handleEl.setAttribute('dir', 'ltr');
  handleEl.textContent = '@' + handle;
  subEl.appendChild(handleEl);
  body.appendChild(nameEl);
  body.appendChild(subEl);
  row.appendChild(body);

  row.addEventListener('click', function () { tumblrBrowse(handle); });
  return row;
}

function _tumblrEntryRow(entry) {
  var wrap = document.createElement('div');
  wrap.className = 'tmb-item';

  var row = entry.idx >= 0 ? _tumblrRow({ ch: entry.ch, idx: entry.idx }) : _tmbHandleRow(entry.handle);
  wrap.appendChild(row);

  var kebab = document.createElement('button');
  kebab.type = 'button';
  kebab.className = 'tmb-kebab';
  kebab.setAttribute('aria-label', t('tumblr_blog_menu'));
  kebab.title = t('tumblr_blog_menu');
  kebab.textContent = '⋯';
  kebab.addEventListener('click', function (ev) {
    if (ev) ev.stopPropagation();
    openBlogSheet(entry.handle, entry.idx);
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
    _tmbRemoveBlog(entry.handle);
    renderTumblrList();
  });
  wrap.appendChild(del);
  return wrap;
}

function renderTumblrFolders() {
  var bar = document.getElementById('tmbFolders');
  if (!bar) return;
  var list = tmbFolders();
  bar.textContent = '';
  bar.hidden = !list.length && !_tmbFolder;

  var all = document.createElement('button');
  all.type = 'button';
  all.className = 'tmb-folder' + (_tmbFolder ? '' : ' active');
  all.setAttribute('role', 'tab');
  all.setAttribute('aria-selected', _tmbFolder ? 'false' : 'true');
  all.textContent = t('tumblr_folders_all');
  all.addEventListener('click', function () { _tmbFolder = ''; renderTumblrList(); });
  bar.appendChild(all);

  for (var i = 0; i < list.length; i++) {
    (function (f) {
      var chip = document.createElement('span');
      chip.className = 'tmb-folder-group' + (_tmbFolder === f.id ? ' active' : '');

      var open = document.createElement('button');
      open.type = 'button';
      open.className = 'tmb-folder';
      open.setAttribute('role', 'tab');
      open.setAttribute('aria-selected', _tmbFolder === f.id ? 'true' : 'false');
      open.textContent = f.name + ' (' + f.blogs.length + ')';
      open.addEventListener('click', function () { _tmbFolder = f.id; renderTumblrList(); });
      _tmbLongPress(open, function () { openFolderSheet(f.id); });
      chip.appendChild(open);

      var menu = document.createElement('button');
      menu.type = 'button';
      menu.className = 'tmb-folder-menu';
      menu.setAttribute('aria-label', t('tumblr_folder_menu'));
      menu.title = t('tumblr_folder_menu');
      menu.textContent = '⋯';
      menu.addEventListener('click', function (ev) {
        if (ev) ev.stopPropagation();
        openFolderSheet(f.id);
      });
      chip.appendChild(menu);
      bar.appendChild(chip);
    })(list[i]);
  }

  var add = document.createElement('button');
  add.type = 'button';
  add.className = 'tmb-folder tmb-folder-add';
  add.textContent = '＋ ' + t('tumblr_new_folder');
  add.addEventListener('click', function () { _tmbNewFolderEditor(bar); });
  bar.appendChild(add);
}

function _tmbNewFolderEditor(bar, onCreated) {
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
  input.setAttribute('aria-label', t('tumblr_new_folder'));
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
    var list = tmbFolders();
    var folder = { id: 'f' + Date.now().toString(36), name: name, blogs: [] };
    list.push(folder);
    tmbSaveFolders(list);
    if (typeof onCreated === 'function') onCreated(folder);
    renderTumblrList();
  }
  save.addEventListener('click', commit);
  input.addEventListener('keydown', function (ev) {
    if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) { ev.preventDefault(); commit(); }
    if (ev && ev.key === 'Escape') { renderTumblrList(); }
  });
  cancel.addEventListener('click', function () { renderTumblrList(); });
  bar.appendChild(form);
  input.focus();
}

function tumblrSheetClose() {
  var wrap = document.getElementById('tmbSheetWrap');
  if (wrap) wrap.hidden = true;
  document.documentElement.classList.remove('tmb-sheet-open');
  _tmbDeleteArm = '';
}

function _tmbSheet(title) {
  var wrap = document.getElementById('tmbSheetWrap');
  var body = document.getElementById('tmbSheetBody');
  var head = document.getElementById('tmbSheetTitle');
  if (!wrap || !body) return null;
  wrap.hidden = false;
  // The pane is its own stacking context (z-index 70), so the sheet inside it
  // can never outrank the floating nav bar. Lift the pane while a sheet is up.
  document.documentElement.classList.add('tmb-sheet-open');
  body.textContent = '';
  if (head) head.textContent = title || '';
  _tmbDeleteArm = '';
  return body;
}

function _tmbSheetButton(label, onClick, extra) {
  var b = document.createElement('button');
  b.type = 'button';
  b.className = 'tmb-sheet-btn' + (extra ? ' ' + extra : '');
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function _tmbSheetNote(text) {
  var p = document.createElement('p');
  p.className = 'tmb-sheet-note';
  p.textContent = text;
  return p;
}

function openBlogSheet(handle, idx) {
  var label = tmbAlias(handle) || handle;
  var body = _tmbSheet(label);
  if (!body) return;
  body.appendChild(_tmbSheetButton(t('tumblr_rename'), function () { _tmbRenameBlog(body, handle); }));
  body.appendChild(_tmbSheetButton(t('tumblr_move_to'), function () { _tmbMoveBlog(body, handle); }));
  body.appendChild(_tmbSheetButton(t('tumblr_delete'), function (ev) {
    if (_tmbDeleteArm !== 'blog:' + handle) {
      _tmbDeleteArm = 'blog:' + handle;
      ev.target.textContent = t('tumblr_confirm_delete');
      ev.target.classList.add('danger');
      return;
    }
    _tmbRemoveBlog(handle);
    tumblrSheetClose();
    renderTumblrList();
  }, 'danger'));
}

function _tmbRenameBlog(body, handle) {
  body.textContent = '';
  var form = document.createElement('form');
  form.className = 'tmb-sheet-form';
  form.onsubmit = function (ev) { if (ev) ev.preventDefault(); return false; };

  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'tmb-folder-input';
  input.maxLength = 40;
  input.value = tmbAlias(handle);
  input.placeholder = handle;
  input.setAttribute('aria-label', t('tumblr_rename'));
  form.appendChild(input);

  var save = document.createElement('button');
  save.type = 'button';
  save.className = 'tmb-folder-save';
  save.textContent = t('tumblr_save');
  form.appendChild(save);
  body.appendChild(form);

  function commit() {
    var m = tmbAliases();
    var key = _tmbNorm(handle);
    var name = (input.value || '').trim().slice(0, 40);
    for (var old in m) {
      if (old !== key && _tmbNorm(old) === key) delete m[old];
    }
    if (name) m[key] = name; else delete m[key];
    _tmbWrite(_tmbAliasKey, m);
    tumblrSheetClose();
    renderTumblrList();
  }
  save.addEventListener('click', commit);
  input.addEventListener('keydown', function (ev) {
    if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) { ev.preventDefault(); commit(); }
  });
}

function _tmbMoveBlog(body, handle) {
  body.textContent = '';
  var key = _tmbNorm(handle);
  var folders = tmbFolders();
  body.appendChild(_tmbSheetNote(t('tumblr_move_to')));
  if (!folders.length) body.appendChild(_tmbSheetNote(t('tumblr_no_folders_yet')));
  for (var i = 0; i < folders.length; i++) {
    (function (f) {
      var has = f.blogs.indexOf(key) >= 0;
      var label = (has ? '✓ ' : '') + f.name;
      body.appendChild(_tmbSheetButton(label, function () {
        var all = tmbFolders();
        for (var j = 0; j < all.length; j++) {
          var k = all[j].blogs.indexOf(key);
          if (all[j].id === f.id) {
            if (k < 0) all[j].blogs.push(key);
          } else if (k >= 0) {
            all[j].blogs.splice(k, 1);
          }
        }
        tmbSaveFolders(all);
        tumblrSheetClose();
        renderTumblrList();
      }));
    })(folders[i]);
  }
  body.appendChild(_tmbSheetButton('＋ ' + t('tumblr_new_folder'), function () {
    body.textContent = '';
    _tmbNewFolderEditor(body, function (folder) {
      var all = tmbFolders();
      for (var j = 0; j < all.length; j++) if (all[j].id === folder.id && all[j].blogs.indexOf(key) < 0) all[j].blogs.push(key);
      tmbSaveFolders(all);
      tumblrSheetClose();
    });
  }));
}

function _tmbRemoveBlog(handle) {
  var key = _tmbNorm(handle);
  var hidden = tmbHidden();
  if (hidden.indexOf(key) < 0) hidden.push(key);
  _tmbWrite(_tmbHiddenKey, hidden);
  var recents = tumblrRecentBlogs().filter(function (x) { return x !== key; });
  try { localStorage.setItem(_tmbRecentKey, JSON.stringify(recents)); } catch (e) {}
  var folders = tmbFolders();
  for (var i = 0; i < folders.length; i++) {
    var k = folders[i].blogs.indexOf(key);
    if (k >= 0) folders[i].blogs.splice(k, 1);
  }
  tmbSaveFolders(folders);
  var m = tmbAliases();
  for (var old in m) {
    if (_tmbNorm(old) === key) delete m[old];
  }
  _tmbWrite(_tmbAliasKey, m);
}

function openFolderSheet(id) {
  var f = _tmbFolderById(id);
  if (!f) return;
  var body = _tmbSheet(f.name);
  if (!body) return;
  body.appendChild(_tmbSheetButton(t('tumblr_rename'), function () { _tmbRenameFolder(body, f); }));
  body.appendChild(_tmbSheetButton(t('tumblr_delete'), function (ev) {
    if (_tmbDeleteArm !== 'folder:' + id) {
      _tmbDeleteArm = 'folder:' + id;
      ev.target.textContent = t('tumblr_confirm_delete');
      ev.target.classList.add('danger');
      return;
    }
    _tmbDeleteFolder(f);
    tumblrSheetClose();
    renderTumblrList();
  }, 'danger'));
}

function _tmbRenameFolder(body, folder) {
  body.textContent = '';
  var form = document.createElement('form');
  form.className = 'tmb-sheet-form';
  form.onsubmit = function (ev) { if (ev) ev.preventDefault(); return false; };

  var input = document.createElement('input');
  input.type = 'text';
  input.className = 'tmb-folder-input';
  input.maxLength = 40;
  input.value = folder.name;
  input.setAttribute('aria-label', t('tumblr_rename'));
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
    var all = tmbFolders();
    for (var i = 0; i < all.length; i++) if (all[i].id === folder.id) all[i].name = name;
    tmbSaveFolders(all);
    tumblrSheetClose();
    renderTumblrList();
  }
  save.addEventListener('click', commit);
  input.addEventListener('keydown', function (ev) {
    if (ev && (ev.key === 'Enter' || ev.keyCode === 13)) { ev.preventDefault(); commit(); }
  });
  input.focus();
}

// Deleting a folder keeps its blogs: they go back to the recent list so
// nothing the user saved disappears with the folder.
function _tmbDeleteFolder(folder) {
  var all = tmbFolders().filter(function (f) { return f.id !== folder.id; });
  tmbSaveFolders(all);
  var recents = tumblrRecentBlogs();
  for (var i = folder.blogs.length - 1; i >= 0; i--) {
    if (recents.indexOf(folder.blogs[i]) < 0) recents.unshift(folder.blogs[i]);
  }
  try { localStorage.setItem(_tmbRecentKey, JSON.stringify(recents.slice(0, 8))); } catch (e) {}
  if (_tmbFolder === folder.id) _tmbFolder = '';
}

// Posts arrive in one batch from RSS; show the first few and let the reader
// pull in the rest a page at a time.
function appendLoadMore(box, posts, from, make) {
  if (from >= posts.length) return;
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tmb-load-more';
  btn.textContent = t('tumblr_load_more');

  var sentinel = document.createElement('div');
  sentinel.className = 'tmb-sentinel';
  sentinel.setAttribute('aria-hidden', 'true');

  var busy = false;
  function more() {
    if (busy || from >= posts.length) return;
    busy = true;
    var end = Math.min(posts.length, from + 8);
    var frag = document.createDocumentFragment();
    for (var i = from; i < end; i++) frag.appendChild(make(posts[i]));
    from = end;
    box.insertBefore(frag, btn);
    busy = false;
    if (from >= posts.length) {
      if (btn.parentNode) btn.parentNode.removeChild(btn);
      if (sentinel.parentNode) sentinel.parentNode.removeChild(sentinel);
      if (observed && typeof observed.disconnect === 'function') observed.disconnect();
    }
  }

  var observed = null;
  btn.addEventListener('click', more);
  box.appendChild(btn);
  box.appendChild(sentinel);

  // Endless scroll: the next batch loads as the sentinel approaches the view.
  if (typeof IntersectionObserver === 'function') {
    observed = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) if (entries[i].isIntersecting) { more(); break; }
    }, { rootMargin: '200px 0px' });
    observed.observe(sentinel);
  }
}

// ===== PAGED FEED =====
// A blog's RSS stops at its newest ~20 posts; older ones come from the server's
// paged API (start=). This loader keeps the same button + sentinel as
// appendLoadMore but asks the server for the next page each time.
async function _tmbFeedPage(name, start) {
  var r = await fetch('/api/tumblr/blog?name=' + encodeURIComponent(name) + '&start=' + start, { cache: 'no-store' });
  var data = await r.json().catch(function () { return null; });
  if (!r.ok || !data || !Array.isArray(data.posts)) throw new Error((data && data.error) || 'failed');
  return data;
}

function appendFeedMore(box, name, start, more, make, seen) {
  if (!more) return;
  seen = seen || {};
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tmb-load-more';
  btn.textContent = t('tumblr_load_more');

  var sentinel = document.createElement('div');
  sentinel.className = 'tmb-sentinel';
  sentinel.setAttribute('aria-hidden', 'true');

  var busy = false;
  var observed = null;

  function cleanup() {
    if (observed && typeof observed.disconnect === 'function') observed.disconnect();
    observed = null;
    if (btn.parentNode) btn.parentNode.removeChild(btn);
    if (sentinel.parentNode) sentinel.parentNode.removeChild(sentinel);
  }

  function morePosts() {
    if (busy || !more) return;
    busy = true;
    _tmbFeedPage(name, start).then(function (data) {
      var frag = document.createDocumentFragment();
      var added = 0;
      for (var i = 0; i < data.posts.length; i++) {
        var key = String(data.posts[i].id || '');
        if (key && seen[key]) continue;
        if (key) seen[key] = 1;
        frag.appendChild(make(data.posts[i]));
        added++;
      }
      box.insertBefore(frag, btn);
      start += data.posts.length;
      more = !!data.more && added > 0 && !!data.posts.length;
      busy = false;
      if (!more) { cleanup(); return; }
      // Re-observe so a sentinel still on screen loads the page after this one.
      if (observed) { observed.unobserve(sentinel); observed.observe(sentinel); }
    }).catch(function () {
      busy = false;
      btn.disabled = false;
      btn.textContent = t('tumblr_load_failed');
    });
  }

  btn.addEventListener('click', morePosts);
  box.appendChild(btn);
  box.appendChild(sentinel);

  if (typeof IntersectionObserver === 'function') {
    observed = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) if (entries[i].isIntersecting) { morePosts(); break; }
    }, { rootMargin: '200px 0px' });
    observed.observe(sentinel);
  }
}

// ===== PHOTO ZOOM =====
// Tap a photo to open it full screen: pinch, wheel or double tap to zoom, drag
// to pan, swipe or the arrows to move between a post's photos.
// Photos load through the app's own server: it resolves the CDN over
// DNS-over-HTTPS and caches the bytes, so a blocked CDN or poisoned DNS does
// not leave empty cards. The original URL is still what gets favorited.
// width asks the proxy for the CDN variant nearest that many pixels, so a
// thumbnail does not pull a 1280px JPEG; 0 keeps the full-size original.
function browseImg(url, width) {
  if (!url || url.indexOf('/api/browse/img?') === 0) return url;
  return '/api/browse/img?u=' + encodeURIComponent(url) + (width > 0 ? '&w=' + (width | 0) : '');
}

// _tmbImgSize reads the pixel size Tumblr's CDN puts in the path (s640x960) or
// the legacy suffix (_1280.jpg), so the tag can reserve the right box and the
// feed stops jumping while pictures arrive.
function _tmbImgSize(url) {
  var m = /\/s(\d+)x(\d+)(?:_c\d+)?\//.exec(url || '');
  if (m) return { width: parseInt(m[1], 10), height: parseInt(m[2], 10) };
  m = /_(\d{2,4})(?:sq)?\.(?:jpe?g|png|gif|webp)(?:\?|$)/i.exec(url || '');
  if (m) return { width: parseInt(m[1], 10), height: 0 };
  return null;
}

var _pzList = [];
var _pzIdx = 0;
var _pzMeta = {};
var _pzScale = 1;
var _pzX = 0;
var _pzY = 0;
var _pzStart = null;
var _pzPinch = 0;

function _pzNode() {
  var box = document.getElementById('photoZoom');
  if (box) return box;
  box = document.createElement('div');
  box.className = 'pz';
  box.id = 'photoZoom';
  box.hidden = true;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');

  var stage = document.createElement('div');
  stage.className = 'pz-stage';
  var img = document.createElement('img');
  img.id = 'pzImg';
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  img.draggable = false;
  stage.appendChild(img);
  box.appendChild(stage);

  var close = document.createElement('button');
  close.type = 'button';
  close.className = 'pz-close';
  close.textContent = '✕';
  close.setAttribute('aria-label', t('tumblr_cancel'));
  close.addEventListener('click', closePhotoZoom);
  box.appendChild(close);

  var prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'pz-nav pz-prev';
  prev.textContent = '‹';
  prev.setAttribute('aria-label', t('tumblr_prev_photo'));
  prev.addEventListener('click', function (ev) { ev.stopPropagation(); _pzStep(-1); });
  box.appendChild(prev);

  var next = document.createElement('button');
  next.type = 'button';
  next.className = 'pz-nav pz-next';
  next.textContent = '›';
  next.setAttribute('aria-label', t('tumblr_next_photo'));
  next.addEventListener('click', function (ev) { ev.stopPropagation(); _pzStep(1); });
  box.appendChild(next);

  var count = document.createElement('div');
  count.className = 'pz-count';
  count.id = 'pzCount';
  box.appendChild(count);

  var favSlot = document.createElement('div');
  favSlot.className = 'pz-fav';
  favSlot.id = 'pzFav';
  box.appendChild(favSlot);

  stage.addEventListener('click', function (ev) {
    if (_pzMoved) { _pzMoved = false; return; }
    if (_pzScale > 1.01) { _pzReset(); } else { _pzZoomAt(2.5, ev.clientX, ev.clientY); }
  });
  stage.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var step = ev.deltaY < 0 ? 1.15 : 0.87;
    _pzZoomAt(Math.max(1, Math.min(4, _pzScale * step)), ev.clientX, ev.clientY);
  }, { passive: false });
  stage.addEventListener('touchstart', _pzTouchStart, { passive: true });
  stage.addEventListener('touchmove', _pzTouchMove, { passive: false });
  stage.addEventListener('touchend', _pzTouchEnd, { passive: true });

  document.body.appendChild(box);
  return box;
}

var _pzMoved = false;

function _pzApply() {
  var img = document.getElementById('pzImg');
  if (!img) return;
  img.style.transform = 'translate(' + _pzX + 'px,' + _pzY + 'px) scale(' + _pzScale + ')';
}

function _pzReset() {
  _pzScale = 1;
  _pzX = 0;
  _pzY = 0;
  _pzApply();
}

function _pzZoomAt(scale, cx, cy) {
  var stage = document.querySelector('#photoZoom .pz-stage');
  if (!stage) return;
  var r = stage.getBoundingClientRect();
  var ox = cx - r.left - r.width / 2;
  var oy = cy - r.top - r.height / 2;
  var ratio = scale / _pzScale;
  _pzX = ox - (ox - _pzX) * ratio;
  _pzY = oy - (oy - _pzY) * ratio;
  _pzScale = scale;
  if (_pzScale <= 1.01) { _pzX = 0; _pzY = 0; }
  _pzApply();
}

function _pzRender() {
  var box = _pzNode();
  var img = document.getElementById('pzImg');
  var count = document.getElementById('pzCount');
  var src = _pzList[_pzIdx];
  if (img) {
    // Same proxy-then-direct order as the grid, so a blocked proxy still
    // shows the photo the phone can reach itself.
    img.dataset.direct = '';
    img.onerror = function () {
      if (img.dataset.direct || !src) return;
      img.dataset.direct = '1';
      img.src = src;
    };
    img.src = browseImg(src, 1280) || '';
  }
  if (count) count.textContent = (_pzIdx + 1) + ' / ' + _pzList.length;
  var favSlot = document.getElementById('pzFav');
  if (favSlot) {
    favSlot.textContent = '';
    if (src) favSlot.appendChild(favButton(src, _pzMeta, 'fav-in-zoom'));
  }
  var prev = box.querySelector('.pz-prev');
  var next = box.querySelector('.pz-next');
  if (prev) prev.hidden = _pzIdx <= 0;
  if (next) next.hidden = _pzIdx >= _pzList.length - 1;
  _pzReset();
}

function openPhotoZoom(list, idx, meta) {
  _pzList = (list || []).slice();
  if (!_pzList.length) return;
  _pzMeta = meta || {};
  _pzIdx = Math.max(0, Math.min(idx || 0, _pzList.length - 1));
  var box = _pzNode();
  box.hidden = false;
  document.documentElement.classList.add('pz-open');
  _pzRender();
}

function closePhotoZoom() {
  var box = document.getElementById('photoZoom');
  if (box) box.hidden = true;
  document.documentElement.classList.remove('pz-open');
  _pzList = [];
  _pzReset();
}

function _pzStep(dir) {
  var next = _pzIdx + dir;
  if (next < 0 || next >= _pzList.length) return;
  _pzIdx = next;
  _pzRender();
}

function _pzTouchStart(ev) {
  if (ev.touches.length === 2) {
    _pzPinch = _pzDistance(ev.touches);
    _pzStart = null;
    return;
  }
  if (ev.touches.length === 1) {
    _pzStart = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, ox: _pzX, oy: _pzY, moved: false };
    _pzMoved = false;
  }
}

function _pzDistance(touches) {
  var dx = touches[0].clientX - touches[1].clientX;
  var dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

function _pzTouchMove(ev) {
  if (ev.touches.length === 2) {
    ev.preventDefault();
    var d = _pzDistance(ev.touches);
    if (_pzPinch > 0) {
      var mid = {
        x: (ev.touches[0].clientX + ev.touches[1].clientX) / 2,
        y: (ev.touches[0].clientY + ev.touches[1].clientY) / 2
      };
      _pzZoomAt(Math.max(1, Math.min(4, _pzScale * (d / _pzPinch))), mid.x, mid.y);
      _pzPinch = d;
    }
    return;
  }
  if (ev.touches.length !== 1 || !_pzStart) return;
  var dx = ev.touches[0].clientX - _pzStart.x;
  var dy = ev.touches[0].clientY - _pzStart.y;
  if (Math.abs(dx) > 6 || Math.abs(dy) > 6) { _pzMoved = true; _pzStart.moved = true; }
  if (_pzScale > 1.01) {
    ev.preventDefault();
    _pzX = _pzStart.ox + dx;
    _pzY = _pzStart.oy + dy;
    _pzApply();
  }
}

function _pzTouchEnd(ev) {
  var start = _pzStart;
  _pzPinch = 0;
  _pzStart = null;
  if (!start || _pzScale > 1.01) return;
  var t = ev.changedTouches && ev.changedTouches[0];
  if (!t) return;
  var dx = t.clientX - start.x;
  if (Math.abs(dx) > 60) _pzStep(dx < 0 ? 1 : -1);
}

document.addEventListener('keydown', function (ev) {
  var box = document.getElementById('photoZoom');
  if (!box || box.hidden) return;
  if (ev.key === 'Escape') closePhotoZoom();
  else if (ev.key === 'ArrowRight') _pzStep(1);
  else if (ev.key === 'ArrowLeft') _pzStep(-1);
});