// bluesky.js — public Bluesky timelines, read the way the Tumblr section is:
// type a handle (or paste a profile link) and the account's posts load page by
// page, with pictures through the same face-saving proxy.

var _bskyActor = '';
var _bskyCursor = '';
var _bskyLoading = false;
var _bskyDone = false;

function bskyNorm(raw) {
  var s = String(raw || '').trim().replace(/^@/, '');
  s = s.replace(/^https?:\/\/(www\.)?bsky\.app\/profile\//i, '');
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '');
  if (s.indexOf('/') >= 0) s = s.split('/')[0];
  return s;
}

function openBluesky(adopt) {
  var sec = document.getElementById('bskySection');
  if (!sec) return;
  document.documentElement.classList.add('bsky-open');
  sec.setAttribute('aria-hidden', 'false');
  var inp = document.getElementById('bskyOpenInput');
  if (inp && !_bskyActor && !adopt) inp.focus();
}

function bskyCloseForNav() {
  var open = document.documentElement.classList.contains('bsky-open');
  document.documentElement.classList.remove('bsky-open');
  var sec = document.getElementById('bskySection');
  if (sec) sec.setAttribute('aria-hidden', 'true');
  return open;
}

function bskyOpenKey(ev) {
  if (ev && ev.key === 'Enter') {
    ev.preventDefault();
    bskyOpenAccount();
    return false;
  }
  return true;
}

function bskyOpenAccount(raw) {
  var el = document.getElementById('bskyOpenInput');
  var actor = bskyNorm(raw !== undefined && raw !== null ? raw : (el ? el.value : ''));
  if (!actor) return false;
  if (el) el.value = actor;
  _bskyActor = actor;
  _bskyReset();
  _bskyEmpty(false);
  _bskyLoad('');
  return false;
}

function bskyReload() {
  if (!_bskyActor) return;
  _bskyReset();
  _bskyLoad('');
}

function _bskyReset() {
  _bskyCursor = '';
  _bskyLoading = false;
  _bskyDone = false;
  var list = document.getElementById('bskyPosts');
  if (list) list.innerHTML = '';
}

function _bskyEmpty(show) {
  var empty = document.getElementById('bskyEmpty');
  if (empty) empty.hidden = !show;
}

function _bskyError(msg) {
  var list = document.getElementById('bskyPosts');
  if (!list) return;
  var p = document.createElement('p');
  p.className = 'tmb-error';
  p.textContent = msg;
  list.appendChild(p);
}

function _bskyCard(post) {
  var card = document.createElement('article');
  card.className = 'tmb-card';

  if (post.text) {
    var body = document.createElement('p');
    body.className = 'tmb-card-text';
    body.textContent = post.text;
    card.appendChild(body);
  }

  var images = post.images || [];
  for (var i = 0; i < images.length; i++) {
    var img = document.createElement('img');
    img.className = 'tmb-card-img';
    img.loading = i === 0 ? 'eager' : 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = typeof browseImg === 'function' ? browseImg(images[i], 640) : images[i];
    card.appendChild(img);
  }

  if (post.link) {
    var row = document.createElement('p');
    row.className = 'tmb-card-foot';
    var a = document.createElement('a');
    a.className = 'tmb-open-post';
    a.href = post.link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = t('bsky_open_post') || 'Open post';
    row.appendChild(a);
    card.appendChild(row);
  }
  return card;
}

function _bskyLoad(cursor) {
  if (!_bskyActor || _bskyLoading || _bskyDone) return;
  _bskyLoading = true;
  var url = '/api/bluesky/user?name=' + encodeURIComponent(_bskyActor);
  if (cursor) url += '&cursor=' + encodeURIComponent(cursor);

  fetch(url).then(function (r) {
    return r.json().then(function (data) { return { ok: r.ok, data: data }; });
  }).then(function (res) {
    _bskyLoading = false;
    var data = res.data || {};
    if (!res.ok || !data.posts) {
      _bskyError((t('bsky_open_failed') || 'Could not open') + ' @' + _bskyActor);
      return;
    }
    var list = document.getElementById('bskyPosts');
    if (!list) return;
    _bskyCursor = data.next || '';
    _bskyDone = !_bskyCursor;
    if (!data.posts.length && !list.children.length) {
      _bskyEmpty(true);
      return;
    }
    var frag = document.createDocumentFragment();
    for (var i = 0; i < data.posts.length; i++) frag.appendChild(_bskyCard(data.posts[i]));
    list.appendChild(frag);
  }).catch(function () {
    _bskyLoading = false;
    _bskyError((t('bsky_open_failed') || 'Could not open') + ' @' + _bskyActor);
  });
}

(function () {
  var list = document.getElementById('bskyPosts');
  if (!list) return;
  list.addEventListener('scroll', function () {
    if (!_bskyCursor || _bskyLoading) return;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 240) _bskyLoad(_bskyCursor);
  });
})();
