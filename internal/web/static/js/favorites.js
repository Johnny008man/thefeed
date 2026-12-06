// favorites.js — photos bookmarked from the Tumblr and X sections.
//
// The list lives on the device (localStorage) so a favorite survives restarts
// without a server round-trip, and Settings → Favorites lists the same array.
// Only the URL and where it came from are stored, never the image itself.

var FAV_KEY = 'thefeed.favorites.v1';
var FAV_MAX = 500;

function _favList() {
  try {
    var raw = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(function (f) { return f && typeof f.url === 'string' && f.url; }) : [];
  } catch (e) {
    return [];
  }
}

function _favSave(list) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(list.slice(0, FAV_MAX)));
  } catch (e) { }
}

function favHas(url) {
  return _favList().some(function (f) { return f.url === url; });
}

// favToggle adds an entry, or removes it when the photo is already saved.
// Returns true when the photo is now a favorite.
function favToggle(entry) {
  if (!entry || !entry.url) return false;
  var list = _favList();
  for (var i = 0; i < list.length; i++) {
    if (list[i].url === entry.url) {
      list.splice(i, 1);
      _favSave(list);
      favSync();
      return false;
    }
  }
  list.unshift({
    url: entry.url,
    link: entry.link || '',
    handle: entry.handle || '',
    kind: entry.kind || '',
    ts: Math.floor(Date.now() / 1000)
  });
  _favSave(list);
  favSync();
  return true;
}

function favRemove(url) {
  var list = _favList();
  var next = list.filter(function (f) { return f.url !== url; });
  _favSave(next);
  favSync();
}

// favButton returns the heart that sits on a photo or in the zoom overlay.
// It flips in place, so saving never opens a dialog or leaves the view.
function favButton(url, meta, extraClass) {
  var btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fav-btn' + (extraClass ? ' ' + extraClass : '');
  btn.setAttribute('data-fav-url', url);
  function paint(on) {
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', t(on ? 'favorite_remove' : 'favorite_add'));
    btn.innerHTML = icon(on ? 'favOn' : 'fav');
  }
  paint(favHas(url));
  btn.addEventListener('click', function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    paint(favToggle({
      url: url,
      link: meta && meta.link,
      handle: meta && meta.handle,
      kind: meta && meta.kind
    }));
    renderFavorites();
  });
  return btn;
}

// favSync updates hearts already on screen (post cards, the zoom overlay).
function favSync() {
  var nodes = document.querySelectorAll('.fav-btn[data-fav-url]');
  for (var i = 0; i < nodes.length; i++) {
    var on = favHas(nodes[i].getAttribute('data-fav-url'));
    nodes[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    nodes[i].setAttribute('aria-label', t(on ? 'favorite_remove' : 'favorite_add'));
    nodes[i].innerHTML = icon(on ? 'favOn' : 'fav');
  }
  var side = document.getElementById('favSideCount');
  var n = _favList().length;
  if (side) {
    side.textContent = n ? String(n) : '';
    side.hidden = !n;
  }
  var count = document.getElementById('favCountLabel');
  if (count) {
    count.textContent = n ? String(n) : '';
    count.hidden = !n;
  }
}

// renderFavorites fills the Settings → Favorites grid. Tapping a tile opens
// the photo in the same zoom overlay used by the Tumblr section.
function renderFavorites() {
  var grid = document.getElementById('favoritesGrid');
  if (!grid) return;
  var list = _favList();
  var empty = document.getElementById('favoritesEmpty');
  if (empty) empty.hidden = !!list.length;
  grid.textContent = '';
  var urls = list.map(function (f) { return f.url; });
  list.forEach(function (f, i) {
    var tile = document.createElement('div');
    tile.className = 'fav-tile';

    var img = document.createElement('img');
    img.src = browseImg(f.url);
    img.alt = f.handle ? f.handle + ' photo' : '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('click', function () {
      openPhotoZoom(urls, i, { link: f.link, handle: f.handle, kind: f.kind });
    });
    tile.appendChild(img);

    var del = document.createElement('button');
    del.type = 'button';
    del.className = 'fav-remove';
    del.setAttribute('aria-label', t('favorite_remove'));
    del.innerHTML = icon('favOn');
    del.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      favRemove(f.url);
      renderFavorites();
    });
    tile.appendChild(del);

    grid.appendChild(tile);
  });
  favSync();
}

document.addEventListener('DOMContentLoaded', function () {
  favSync();
  renderFavorites();
});