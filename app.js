/* Skepticowl's song vault — elenco + visualizzatore, JS vanilla senza dipendenze. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var STORE_KEY = 'skepticowl-vault.v1';
  var TAB = 8;
  var MIN_PT = 5, MAX_PT = 28, DEFAULT_PT = 11;
  var MIN_FIT_PX = 4; // sotto questa dimensione "Adatta" si arrende e lascia scorrere

  // ---------- Stato per dispositivo (localStorage) ----------
  // favs: {id: istante in cui è diventato preferito}; deleted: cancellazioni
  // (id -> istante), così la sincronizzazione non fa "risorgere" ciò che si è tolto
  function emptyState() {
    return { favs: {}, plays: {}, last: {}, settings: {}, playlists: [], local: [],
      deleted: { favs: {}, playlists: {}, local: {} } };
  }
  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return emptyState(); }
    if (!raw) return emptyState();
    try {
      return normalizeState(JSON.parse(raw));
    } catch (e) {
      // dati illeggibili: se ne tiene una copia invece di sovrascriverli
      try { localStorage.setItem(STORE_KEY + '.illeggibile-' + Date.now(), raw); } catch (e2) { /* pazienza */ }
      return emptyState();
    }
  }
  function normalizeState(s) {
    var out = emptyState();
    if (!s || typeof s !== 'object') return out;
    ['favs', 'plays', 'last', 'settings'].forEach(function (k) {
      if (s[k] && typeof s[k] === 'object' && !Array.isArray(s[k])) out[k] = s[k];
    });
    if (Array.isArray(s.local)) {
      out.local = s.local.filter(function (l) {
        return l && typeof l.id === 'string' && typeof l.text === 'string';
      }).map(function (l) {
        return { id: l.id, artist: String(l.artist || ''), title: String(l.title || 'Senza titolo'), text: l.text,
          updated: Number(l.updated) || 0 };
      });
    }
    if (s.deleted && typeof s.deleted === 'object') {
      ['favs', 'playlists', 'local'].forEach(function (k) {
        var d = s.deleted[k];
        if (d && typeof d === 'object' && !Array.isArray(d)) {
          Object.keys(d).forEach(function (id) { var t = Number(d[id]); if (t) out.deleted[k][id] = t; });
        }
      });
    }
    if (Array.isArray(s.playlists)) {
      out.playlists = s.playlists.filter(function (p) {
        return p && typeof p.id === 'string' && Array.isArray(p.songs);
      }).map(function (p) {
        return { id: p.id, name: String(p.name || 'Playlist'), songs: p.songs.filter(function (x) { return typeof x === 'string'; }),
          updated: Number(p.updated) || 0 };
      });
    }
    return out;
  }
  var state = loadState();
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignora */ }
    afterSave();
  }

  // Unisce inc (stato normalizzato: da un file importato o dal Gist) in dst.
  // Preferiti e cancellazioni: vince l'istante più recente; playlist e canzoni
  // importate: vince la versione modificata per ultima; contatori: il massimo.
  function mergeState(dst, inc) {
    ['favs', 'playlists', 'local'].forEach(function (k) {
      Object.keys(inc.deleted[k]).forEach(function (id) {
        dst.deleted[k][id] = Math.max(dst.deleted[k][id] || 0, inc.deleted[k][id]);
      });
    });
    Object.keys(inc.favs).forEach(function (id) {
      var t = Number(inc.favs[id]) || 1;
      if (t > (Number(dst.favs[id]) || 0)) dst.favs[id] = t;
    });
    Object.keys(dst.favs).forEach(function (id) {
      if ((dst.deleted.favs[id] || 0) >= (Number(dst.favs[id]) || 1)) delete dst.favs[id];
    });
    ['plays', 'last'].forEach(function (k) {
      Object.keys(inc[k]).forEach(function (id) {
        var v = Number(inc[k][id]) || 0;
        if (v > (Number(dst[k][id]) || 0)) dst[k][id] = v;
      });
    });
    ['playlists', 'local'].forEach(function (k) {
      inc[k].forEach(function (x) {
        var i = -1;
        for (var j = 0; j < dst[k].length; j++) if (dst[k][j].id === x.id) { i = j; break; }
        if (i === -1) dst[k].push(x);
        else if (x.updated > dst[k][i].updated) dst[k][i] = x;
      });
      dst[k] = dst[k].filter(function (x) { return (dst.deleted[k][x.id] || 0) < (x.updated || 1); });
    });
    // le cancellazioni vecchie di oltre 6 mesi non servono più
    var old = Date.now() - 180 * 86400000;
    ['favs', 'playlists', 'local'].forEach(function (k) {
      Object.keys(dst.deleted[k]).forEach(function (id) { if (dst.deleted[k][id] < old) delete dst.deleted[k][id]; });
    });
    return dst;
  }
  function setting(k, def) {
    return Object.prototype.hasOwnProperty.call(state.settings, k) ? state.settings[k] : def;
  }
  function setSetting(k, v) { state.settings[k] = v; save(); }

  // ---------- Dati ----------
  var songs = [];
  var byId = {};
  var meta = {};

  function fold(s) {
    return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }
  // Scritta come letterale, \p{...} bloccherebbe tutto lo script nei browser che non la conoscono
  var NOT_WORD;
  try { NOT_WORD = new RegExp("[^\\p{L}\\p{N}_']+", 'gu'); } catch (e) {
    NOT_WORD = /[^\w'\u00aa\u00b5\u00ba\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02ff\u0370-\u1fff\u2c00-\u2dff\u3040-\ud7ff]+/g;
  }
  function foldSearch(s) {
    return fold(s).replace(NOT_WORD, ' ').trim();
  }
  var collator = new Intl.Collator('it', { sensitivity: 'base', numeric: true });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function songUrl(s) {
    return 'songs/' + s.path.split('/').map(encodeURIComponent).join('/') + '?v=' + s.h;
  }
  function folderLabel(f) { return f || 'principale'; }

  // ---------- Elenco ----------
  var els = {
    listView: $('listView'), list: $('list'), q: $('q'), inText: $('inText'),
    favOnly: $('favOnly'), sort: $('sort'), folder: $('folder'), count: $('count'),
    viewer: $('viewer'), text: $('text'), scroller: $('scroller'),
    vTitle: $('vTitle'), vArtist: $('vArtist'), vStar: $('vStar'),
    modeWrap: $('modeWrap'), modeFit: $('modeFit'), modeOrig: $('modeOrig'), fontSize: $('fontSize'),
    scrollBtn: $('scrollBtn'), speed: $('speed'), menu: $('menu')
  };

  function relTime(ts) {
    var d = (Date.now() - ts) / 1000;
    if (d < 60) return 'adesso';
    if (d < 3600) return Math.floor(d / 60) + ' min fa';
    if (d < 86400) return Math.floor(d / 3600) + ' h fa';
    if (d < 86400 * 30) return Math.floor(d / 86400) + ' g fa';
    return new Date(ts).toLocaleDateString('it-IT');
  }

  function filtered() {
    var words = foldSearch(els.q.value).split(' ').filter(Boolean);
    var inText = els.inText.checked;
    var favOnly = els.favOnly.getAttribute('aria-pressed') === 'true';
    var folder = els.folder.value;
    var sel = selectedTags();
    var out = [];
    var list = visibleSongs();
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (favOnly && !state.favs[s.id]) continue;
      if (folder !== '*' && s.folder !== folder) continue;
      if (sel.length && !hasTags(s, sel)) continue;
      var hitText = false, ok = true;
      for (var w = 0; w < words.length; w++) {
        if (s._key.indexOf(words[w]) !== -1) continue;
        if (inText && s._text.indexOf(words[w]) !== -1) { hitText = true; continue; }
        ok = false; break;
      }
      if (ok) out.push({ s: s, hitText: hitText });
    }
    return out;
  }

  function byTitle(a, b) {
    return collator.compare(a.s.title, b.s.title) || collator.compare(a.s.artist, b.s.artist);
  }

  function sectionLabel(f) { return f.charAt(0).toUpperCase() + f.slice(1); }

  function render() {
    if (page === 'books') { renderBooks(); return; }
    if (page === 'playlists') { renderPlaylists(); return; }
    if (page === 'playlist') { renderPlaylist(); return; }
    if (page === 'shared') { renderShared(); return; }
    if (page === 'import') { renderImport(); return; }
    var items = filtered();
    var sort = els.sort.value;
    var html = [];

    // Cartella principale prima, poi ogni sezione (es. cazzate) a parte
    var bySection = {};
    items.forEach(function (it) { (bySection[it.s.folder] = bySection[it.s.folder] || []).push(it); });
    Object.keys(bySection).sort(function (a, b) {
      if (!a) return -1; if (!b) return 1;
      return collator.compare(a, b);
    }).forEach(function (f) {
      if (f) {
        html.push('<h2 class="section">' + escapeHtml(sectionLabel(f)) +
          '<span class="n">' + bySection[f].length + '</span></h2>');
      }
      renderItems(bySection[f], sort, html);
    });

    var q = els.q.value.trim();
    els.list.innerHTML = items.length ? html.join('') + (q ? ugLink(q, false) : '') :
      '<p class="empty">' + (songs.length ? 'Nessuna canzone trovata.' : 'Nessuna canzone: lancia tools/build.py.') + '</p>' +
      (q ? ugLink(q, true) : '');
    // ordine dell'elenco così come lo si vede: serve a ◀ ▶ e allo swipe nella canzone
    navOrder = Array.prototype.map.call(els.list.querySelectorAll('a[data-open]'), function (a) {
      return a.getAttribute('data-open');
    });
    var total = visibleSongs().length;
    els.count.textContent = items.length === total ?
      total + ' canzoni' : items.length + ' di ' + total + ' canzoni';
    renderTagChips();
  }

  // ---------- Ricerca esterna su Ultimate Guitar ----------
  // UG non ha API pubbliche e non si lascia incorporare in un iframe:
  // si apre la sua pagina di ricerca in una nuova scheda.
  function ugLink(q, prominent) {
    var url = 'https://www.ultimate-guitar.com/search.php?search_type=title&value=' + encodeURIComponent(q);
    return '<p class="ug' + (prominent ? ' big' : '') + '"><a href="' + url + '" target="_blank" rel="noopener">' +
      (prominent ? 'Cerca «' + escapeHtml(q) + '» su Ultimate Guitar' : 'Non è quella giusta? Cerca «' + escapeHtml(q) +
      '» su Ultimate Guitar') + ' &#8599;</a>' +
      (prominent ? '<br><small>Trovata? <a href="#/importa">Importala qui</a> copiando e incollando il testo.</small>' : '') + '</p>';
  }

  // ---------- Tag (da tags.json, applicati da build.py) ----------
  // Più tag insieme si sommano (OR): es. Pop + Alternative = canzoni dell'uno o dell'altro.
  var tagNames = [];
  function selectedTags() {
    var v = setting('tags', null);
    if (!Array.isArray(v)) v = setting('tag', '') ? [setting('tag', '')] : []; // vecchia impostazione a tag singolo
    return v;
  }
  function hasTags(s, list) {
    if (!s.tags) return false;
    for (var i = 0; i < list.length; i++) if (s.tags.indexOf(list[i]) !== -1) return true;
    return false;
  }
  function renderTagChips() {
    var box = $('tagChips'), visible = visibleSongs(), all = {}, count = {};
    visible.forEach(function (s) { (s.tags || []).forEach(function (t) { all[t] = 1; }); });
    // tag non più disponibili (es. solo nella sezione nascosta): via dalla selezione
    var sel = selectedTags().filter(function (t) { return all[t]; });
    if (sel.length !== selectedTags().length) setSetting('tags', sel);
    // per ogni tag: quante canzoni ha (tra quelle visibili)
    visible.forEach(function (s) {
      (s.tags || []).forEach(function (t) { count[t] = (count[t] || 0) + 1; });
    });
    var names = tagNames.filter(function (t) { return count[t]; });
    var open = setting('tagsOpen', false);
    // chiusi: i tag selezionati per primi, così restano sempre visibili
    if (!open) names = names.filter(function (t) { return sel.indexOf(t) !== -1; })
      .concat(names.filter(function (t) { return sel.indexOf(t) === -1; }));
    box.hidden = !tagNames.some(function (t) { return all[t]; });
    box.innerHTML = (sel.length ? '<button type="button" class="chip clear" data-tag-clear aria-label="Togli tutti i tag">&#10005;</button>' : '') +
      names.map(function (t) {
        var on = sel.indexOf(t) !== -1;
        return '<button type="button" class="chip" data-tag="' + escapeHtml(t) + '" aria-pressed="' + on + '">' +
          escapeHtml(t) + ' <span class="n">' + count[t] + '</span></button>';
      }).join('');
    fitTagRows(box, open);
  }

  // Al massimo 3 righe di chip; gli altri dietro "+N", che li mostra tutti
  var TAG_ROWS = 3;
  function fitTagRows(box, open) {
    var chips = Array.prototype.slice.call(box.children);
    if (!chips.length || box.offsetParent === null) return; // pagina non visibile: niente misure
    var tops = [];
    chips.forEach(function (c) { if (tops.indexOf(c.offsetTop) === -1) tops.push(c.offsetTop); });
    if (tops.length <= TAG_ROWS) return;
    var more = document.createElement('button');
    more.type = 'button';
    more.className = 'chip more';
    more.setAttribute('data-tag-more', '');
    box.appendChild(more);
    if (open) { more.textContent = 'meno \u25B4'; return; }
    tops.sort(function (a, b) { return a - b; });
    var limit = tops[TAG_ROWS - 1], hiddenN = 0;
    chips.forEach(function (c) { if (c.offsetTop > limit) { c.hidden = true; hiddenN++; } });
    var visibleChips = chips.filter(function (c) { return !c.hidden; });
    more.textContent = '+' + hiddenN + ' altri';
    // il pulsante "+N" deve stare nella terza riga: se va a capo, si nasconde un altro chip
    while (more.offsetTop > limit && visibleChips.length) {
      var last = visibleChips.pop();
      if (last.getAttribute('aria-pressed') === 'true' || last.hasAttribute('data-tag-clear')) break;
      last.hidden = true;
      more.textContent = '+' + (++hiddenN) + ' altri';
    }
  }
  var tagResizeTimer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(tagResizeTimer);
    tagResizeTimer = setTimeout(function () { if (page === 'songs' && !els.listView.hidden) renderTagChips(); }, 120);
  });
  $('tagChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tag],[data-tag-clear],[data-tag-more]');
    if (!b) return;
    if (b.hasAttribute('data-tag-more')) {
      setSetting('tagsOpen', !setting('tagsOpen', false));
      renderTagChips();
      return;
    }
    var sel = selectedTags().slice();
    if (b.hasAttribute('data-tag-clear')) sel = [];
    else {
      var t = b.getAttribute('data-tag'), i = sel.indexOf(t);
      if (i === -1) sel.push(t); else sel.splice(i, 1);
    }
    setSetting('tags', sel);
    render();
    window.scrollTo(0, 0);
  });

  function renderItems(items, sort, html) {
    if (sort === 'artist') {
      items.sort(function (a, b) {
        var ea = !a.s.artist, eb = !b.s.artist;
        if (ea !== eb) return ea ? 1 : -1; // senza artista in fondo
        return collator.compare(a.s.artist, b.s.artist) || byTitle(a, b);
      });
      var cur = null, groups = [];
      items.forEach(function (it) {
        var name = it.s.artist || '';
        if (!cur || collator.compare(cur.name, name) !== 0) {
          cur = { name: name, items: [] };
          groups.push(cur);
        }
        cur.items.push(it);
      });
      groups.forEach(function (g) {
        html.push('<h2 class="group">' + escapeHtml(g.name || 'Senza artista') +
          '<span class="n">' + g.items.length + '</span></h2>');
        g.items.forEach(function (it) { html.push(row(it, false)); });
      });
    } else {
      if (sort === 'title') items.sort(byTitle);
      if (sort === 'recent') items.sort(function (a, b) {
        return (state.last[b.s.id] || 0) - (state.last[a.s.id] || 0) || byTitle(a, b);
      });
      if (sort === 'plays') items.sort(function (a, b) {
        return (state.plays[b.s.id] || 0) - (state.plays[a.s.id] || 0) || byTitle(a, b);
      });
      items.forEach(function (it) { html.push(row(it, true, sort)); });
    }
  }

  // ---------- Canzonieri (PDF) ----------
  var books = [];
  var page = 'songs';

  function bookUrl(b) { return 'canzonieri/' + encodeURIComponent(b.path) + '?v=' + b.h; }
  function formatSize(n) {
    return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  function renderBooks() {
    var words = foldSearch(els.q.value).split(' ').filter(Boolean);
    var items = books.filter(function (b) {
      return words.every(function (w) { return b._key.indexOf(w) !== -1; });
    });
    els.list.innerHTML = items.length ? items.map(function (b) {
      return '<div class="song book"><span class="pdf" aria-hidden="true">PDF</span>' +
        '<a href="' + bookUrl(b) + '" target="_blank" rel="noopener"><span class="t">' + escapeHtml(b.title) + '</span>' +
        '<span class="m">' + formatSize(b.size) + ' · ' + new Date(b.mtime).toLocaleDateString('it-IT') + '</span></a></div>';
    }).join('') : '<p class="empty">' + (books.length ? 'Nessun canzoniere trovato.' : 'Nessun canzoniere.') + '</p>';
    els.count.textContent = items.length === books.length ?
      books.length + ' canzonieri' : items.length + ' di ' + books.length + ' canzonieri';
  }

  function setPage(p, plId) {
    plId = plId || null; // undefined e null sono la stessa cosa: niente salto in cima
    var changed = p !== page || plId !== openPl;
    if (changed && (p === 'playlist' || page === 'playlist')) els.q.value = '';
    page = p;
    openPl = plId || null;
    var tab = p === 'playlist' || p === 'shared' ? 'playlists' : p;
    document.querySelectorAll('.tabs a').forEach(function (a) {
      if (a.getAttribute('data-page') === tab) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    $('songFilters').hidden = p !== 'songs';
    els.q.hidden = p === 'import';
    els.q.placeholder = {
      books: 'Cerca canzoniere…',
      playlists: 'Cerca playlist…',
      playlist: 'Cerca canzoni da aggiungere…',
      shared: 'Cerca…'
    }[p] || 'Cerca artista o titolo…';
    if (changed) { render(); window.scrollTo(0, 0); updateHeadHeight(); }
  }

  // ---------- Playlist ----------
  // Salvate per dispositivo in state.playlists: [{id, name, songs: [id...], updated}]
  var openPl = null;   // playlist aperta nella pagina di dettaglio
  var viewerPl = null; // playlist che si sta "suonando" nel visualizzatore

  function findPl(id) {
    for (var i = 0; i < state.playlists.length; i++) if (state.playlists[i].id === id) return state.playlists[i];
    return null;
  }
  function touchPl(p) { p.updated = Date.now(); save(); }
  function newPl(name) {
    var p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name, songs: [], updated: 0 };
    state.playlists.push(p);
    touchPl(p);
    return p;
  }
  function askName(def) {
    var n = window.prompt('Nome della playlist', def || '');
    return n && n.trim() ? n.trim().slice(0, 80) : null;
  }
  function plCount(n) { return n + (n === 1 ? ' canzone' : ' canzoni'); }

  function renderPlaylists() {
    var words = foldSearch(els.q.value).split(' ').filter(Boolean);
    var items = state.playlists.filter(function (p) {
      var k = foldSearch(p.name);
      return words.every(function (w) { return k.indexOf(w) !== -1; });
    }).sort(function (a, b) { return collator.compare(a.name, b.name); });
    els.list.innerHTML = '<div class="pltools"><button type="button" class="primary" data-pl-new>+ Nuova playlist</button>' +
      '<button type="button" data-pl-random>&#127922; Playlist casuale</button></div>' +
      (items.length ? items.map(function (p) {
        return '<div class="song"><span class="plicon" aria-hidden="true">&#9776;</span>' +
          '<a href="#/playlist/' + p.id + '"><span class="t">' + escapeHtml(p.name) + '</span>' +
          '<span class="m">' + plCount(p.songs.length) + '</span></a></div>';
      }).join('') : '<p class="empty">' + (state.playlists.length ? 'Nessuna playlist trovata.' :
        'Nessuna playlist. Creane una, poi aggiungi canzoni da qui o dal visualizzatore (pulsante &#9776;+).') + '</p>');
    els.count.textContent = state.playlists.length + (state.playlists.length === 1 ? ' playlist' : ' playlist');
  }

  function renderPlaylist() {
    var p = findPl(openPl);
    if (!p) { location.hash = '#/playlist'; return; }
    var html = ['<div class="plhead"><a class="icon" href="#/playlist" aria-label="Tutte le playlist">&#8592;</a>' +
      '<h2>' + escapeHtml(p.name) + '</h2>' +
      '<button type="button" class="icon" data-pl-rename title="Rinomina" aria-label="Rinomina">&#9998;</button>' +
      '<button type="button" class="icon" data-pl-share title="Condividi" aria-label="Condividi">' + SHARE_ICON + '</button>' +
      '<button type="button" class="icon" data-pl-delete title="Elimina playlist" aria-label="Elimina playlist">&#128465;</button></div>'];
    if (p.songs.length > 1) {
      html.push('<div class="pltools"><button type="button" data-pl-shuffle>' + SHUFFLE_ICON + ' Mescola</button></div>');
    }
    if (p.songs.length) {
      html.push('<div class="plsongs" id="plSongs">');
      p.songs.forEach(function (sid, i) {
        var s = byId[sid];
        html.push('<div class="song plrow" data-idx="' + i + '">' +
          '<span class="handle" title="Trascina per spostare" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="8" cy="5" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="8" cy="19" r="2"/><circle cx="16" cy="5" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="16" cy="19" r="2"/></svg></span>' +
          '<span class="num">' + (i + 1) + '</span>' +
          (s ? '<a href="#/song/' + sid + '?pl=' + p.id + '" data-open="' + sid + '"><span class="t">' + escapeHtml(s.title) +
            '</span>' + (s.artist ? '<span class="m">' + escapeHtml(s.artist) + '</span>' : '') + '</a>'
            : missingSong(sid)) +
          '<button type="button" class="mini" data-pl-up="' + i + '" aria-label="Su"' + (i ? '' : ' disabled') + '>&#9650;</button>' +
          '<button type="button" class="mini" data-pl-down="' + i + '" aria-label="Giù"' + (i < p.songs.length - 1 ? '' : ' disabled') + '>&#9660;</button>' +
          '<button type="button" class="mini" data-pl-remove="' + i + '" aria-label="Togli">&#10005;</button></div>');
      });
      html.push('</div>');
    } else {
      html.push('<p class="empty">Playlist vuota: cerca in alto le canzoni da aggiungere.</p>');
    }

    // Risultati della ricerca per aggiungere canzoni
    var words = foldSearch(els.q.value).split(' ').filter(Boolean);
    if (words.length) {
      var found = visibleSongs().filter(function (s) {
        return words.every(function (w) { return s._key.indexOf(w) !== -1; });
      }).sort(function (a, b) { return collator.compare(a.artist + a.title, b.artist + b.title); }).slice(0, 50);
      html.push('<h2 class="section">Aggiungi</h2>');
      html.push(found.length ? found.map(function (s) {
        var n = p.songs.filter(function (x) { return x === s.id; }).length;
        return '<div class="song"><button type="button" class="star addbtn" data-pl-add="' + s.id + '" aria-label="Aggiungi">+</button>' +
          '<a href="#/song/' + s.id + '"><span class="t">' + escapeHtml(s.title) + '</span><span class="m">' +
          escapeHtml(s.artist || 'Senza artista') + (n ? ' · già in playlist' : '') + '</span></a></div>';
      }).join('') : '<p class="empty">Nessuna canzone trovata.</p>');
    }
    els.list.innerHTML = html.join('');
    els.count.textContent = plCount(p.songs.length);
  }

  // ---------- Condivisione ----------
  // Le playlist stanno solo nel dispositivo: per condividerle si crea un link
  // che contiene nome e canzoni (#/condivisa?n=Nome&s=id.id.id). Chi lo apre
  // vede la playlist e può salvarla tra le sue.
  var SHARE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/>' +
    '<circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>';
  var shared = null; // {name, songs} della playlist condivisa aperta

  function shareUrl(p) {
    return location.href.split('#')[0] + '#/condivisa?n=' + encodeURIComponent(p.name) + '&s=' + p.songs.join('.');
  }
  function sharePl(p) {
    var url = shareUrl(p);
    if (navigator.share) {
      navigator.share({ title: p.name + " · Skepticowl's song vault", url: url }).catch(function () {});
    } else if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { toast('Link della playlist copiato'); },
        function () { window.prompt('Copia il link della playlist', url); });
    } else {
      window.prompt('Copia il link della playlist', url);
    }
  }
  function parseShared(hash) {
    var q = hash.split('?')[1] || '', out = { name: 'Playlist condivisa', songs: [] };
    q.split('&').forEach(function (kv) {
      var i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1);
      try { v = decodeURIComponent(v); } catch (e) { /* lascia com'è */ }
      if (k === 'n' && v) out.name = v.slice(0, 80);
      if (k === 's') out.songs = v.split('.').filter(function (x) { return /^[\w-]+$/.test(x); });
    });
    return out;
  }
  function renderShared() {
    if (!shared) return;
    var html = ['<div class="plhead"><a class="icon" href="#/playlist" aria-label="Tutte le playlist">&#8592;</a>' +
      '<h2>' + escapeHtml(shared.name) + '</h2></div>',
      '<div class="pltools"><button type="button" class="primary" data-pl-save>Salva tra le mie playlist</button></div>'];
    shared.songs.forEach(function (sid, i) {
      var s = byId[sid];
      html.push('<div class="song plrow"><span class="num">' + (i + 1) + '</span>' +
        (s ? '<a href="#/song/' + sid + '"><span class="t">' + escapeHtml(s.title) + '</span>' +
          (s.artist ? '<span class="m">' + escapeHtml(s.artist) + '</span>' : '') + '</a>'
          : missingSong(sid)) + '</div>');
    });
    if (!shared.songs.length) html.push('<p class="empty">Il link non contiene canzoni.</p>');
    els.list.innerHTML = html.join('');
    els.count.textContent = 'Playlist condivisa · ' + plCount(shared.songs.length);
  }
  function saveShared() {
    if (!shared) return;
    // già salvata (stesso nome e stesse canzoni)? si apre quella
    var same = state.playlists.filter(function (p) {
      return p.name === shared.name && p.songs.join('.') === shared.songs.join('.');
    })[0];
    var p = same || newPl(shared.name);
    if (!same) { p.songs = shared.songs.slice(); touchPl(p); toast('Playlist salvata'); }
    location.replace('#/playlist/' + p.id);
  }

  function movePl(p, from, to) {
    if (to < 0 || to >= p.songs.length || from === to) return;
    p.songs.splice(to, 0, p.songs.splice(from, 1)[0]);
    touchPl(p);
  }

  els.list.addEventListener('click', function (e) {
    var t = e.target.closest('[data-pl-new],[data-pl-rename],[data-pl-delete],[data-pl-up],[data-pl-down],[data-pl-remove],[data-pl-add],[data-pl-share],[data-pl-save],[data-pl-random],[data-pl-shuffle]');
    if (!t) return;
    var p = findPl(openPl), name;
    if (t.hasAttribute('data-pl-random')) { openRandomDialog(); return; }
    if (t.hasAttribute('data-pl-shuffle')) {
      if (p) { shuffle(p.songs); touchPl(p); toast('Playlist mescolata'); }
      var y0 = window.scrollY; render(); window.scrollTo(0, y0);
      return;
    }
    if (t.hasAttribute('data-pl-save')) { saveShared(); return; }
    if (t.hasAttribute('data-pl-share')) { if (p) sharePl(p); return; }
    if (t.hasAttribute('data-pl-new')) {
      if ((name = askName())) location.hash = '#/playlist/' + newPl(name).id;
      return;
    }
    if (!p) return;
    if (t.hasAttribute('data-pl-rename')) {
      if ((name = askName(p.name))) { p.name = name; touchPl(p); }
    } else if (t.hasAttribute('data-pl-delete')) {
      if (!window.confirm('Eliminare la playlist "' + p.name + '"?')) return;
      state.playlists.splice(state.playlists.indexOf(p), 1);
      state.deleted.playlists[p.id] = Date.now();
      save();
      location.hash = '#/playlist';
      return;
    } else if (t.hasAttribute('data-pl-up')) {
      var i = Number(t.getAttribute('data-pl-up'));
      movePl(p, i, i - 1);
    } else if (t.hasAttribute('data-pl-down')) {
      var j = Number(t.getAttribute('data-pl-down'));
      movePl(p, j, j + 1);
    } else if (t.hasAttribute('data-pl-remove')) {
      p.songs.splice(Number(t.getAttribute('data-pl-remove')), 1);
      touchPl(p);
    } else if (t.hasAttribute('data-pl-add')) {
      p.songs.push(t.getAttribute('data-pl-add'));
      touchPl(p);
      toast('Aggiunta a "' + p.name + '"');
    }
    var y = window.scrollY;
    render();
    window.scrollTo(0, y);
  });

  // Trascinamento dalla maniglia (mouse e dita)
  (function () {
    var drag = null;
    els.list.addEventListener('pointerdown', function (e) {
      var h = e.target.closest('.handle');
      if (!h || page !== 'playlist') return;
      var row = h.closest('.plrow');
      drag = { row: row, from: Number(row.getAttribute('data-idx')), id: e.pointerId };
      h.setPointerCapture(e.pointerId);
      row.classList.add('dragging');
      e.preventDefault();
    });
    els.list.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var box = drag.row.parentNode;
      var rows = Array.prototype.filter.call(box.children, function (r) { return r !== drag.row; });
      var before = null;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i].getBoundingClientRect();
        if (e.clientY < r.top + r.height / 2) { before = rows[i]; break; }
      }
      if (before !== drag.row.nextSibling) box.insertBefore(drag.row, before);
    });
    function end(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var to = Array.prototype.indexOf.call(drag.row.parentNode.children, drag.row);
      var p = findPl(openPl);
      drag.row.classList.remove('dragging');
      if (p) movePl(p, drag.from, to);
      drag = null;
      var y = window.scrollY;
      render();
      window.scrollTo(0, y);
    }
    els.list.addEventListener('pointerup', end);
    els.list.addEventListener('pointercancel', end);
  })();

  // Visualizzatore dentro una playlist: barra ◀ n/N ▶
  function plIndex(p, id) {
    var at = Number(setting('plPos_' + p.id, -1));
    if (p.songs[at] === id) return at; // stessa canzone ripetuta: ricorda la posizione
    return p.songs.indexOf(id);
  }
  function updatePlBar(id) {
    var p = viewerPl && findPl(viewerPl), bar = $('plBar');
    if (!p) { bar.hidden = true; return; }
    var i = plIndex(p, id);
    $('plName').textContent = p.name;
    $('plPos').textContent = (i + 1) + '/' + p.songs.length;
    $('plPrev').disabled = i <= 0;
    $('plNext').disabled = i < 0 || i >= p.songs.length - 1;
    bar.hidden = false;
  }
  function stepPl(d) {
    var p = viewerPl && findPl(viewerPl);
    if (!p || !current) return;
    var i = plIndex(p, current.id) + d;
    if (i < 0 || i >= p.songs.length) return;
    setSetting('plPos_' + p.id, i);
    location.replace('#/song/' + p.songs[i] + '?pl=' + p.id);
  }
  // ---------- Canzone precedente / successiva (pulsanti in fondo e swipe) ----------
  // Dentro una playlist segue la playlist; altrimenti l'elenco così come era
  // mostrato (filtri, ordinamento, ricerca), o in mancanza l'elenco per artista.
  var navOrder = [];
  function defaultOrder() {
    return visibleSongs().slice().sort(function (a, b) {
      var ea = !a.artist, eb = !b.artist;
      if (ea !== eb) return ea ? 1 : -1;
      return collator.compare(a.artist, b.artist) || collator.compare(a.title, b.title);
    }).map(function (s) { return s.id; });
  }
  function neighbours(id) {
    var p = viewerPl && findPl(viewerPl);
    if (p) {
      var i = plIndex(p, id);
      return { prev: i > 0 ? p.songs[i - 1] : null, next: i >= 0 && i < p.songs.length - 1 ? p.songs[i + 1] : null };
    }
    var order = navOrder.indexOf(id) !== -1 ? navOrder : defaultOrder(), j = order.indexOf(id);
    return { prev: j > 0 ? order[j - 1] : null, next: j >= 0 && j < order.length - 1 ? order[j + 1] : null };
  }
  function stepSong(d) {
    if (!current) return;
    if (viewerPl && findPl(viewerPl)) { stepPl(d); return; }
    var n = neighbours(current.id), id = d < 0 ? n.prev : n.next;
    if (id) location.replace('#/song/' + id); // sostituisce: "indietro" torna all'elenco
  }
  function renderSongNav(s) {
    var nav = $('songNav'), n = neighbours(s.id);
    function link(id, d) {
      var t = byId[id];
      if (!t) return '<span></span>';
      return '<button type="button" class="songnavbtn ' + (d < 0 ? 'prev' : 'next') + '" data-step="' + d + '">' +
        '<small>' + (d < 0 ? '&#9664; Precedente' : 'Successiva &#9654;') + '</small>' +
        '<span>' + escapeHtml(t.title) + '</span>' + (t.artist ? '<em>' + escapeHtml(t.artist) + '</em>' : '') + '</button>';
    }
    nav.innerHTML = link(n.prev, -1) + link(n.next, 1);
    nav.hidden = !n.prev && !n.next;
  }
  $('songNav').addEventListener('click', function (e) {
    var b = e.target.closest('[data-step]');
    if (b) stepSong(Number(b.getAttribute('data-step')));
  });

  // Tasti laterali del mouse (di solito "indietro"/"avanti" del browser): dentro
  // una canzone portano alla precedente / successiva invece di cambiare pagina.
  function sideButton(e) { return e.button === 3 ? -1 : e.button === 4 ? 1 : 0; }
  ['mousedown', 'mouseup', 'auxclick'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      var d = sideButton(e);
      if (!d || els.viewer.hidden || !current) return;
      e.preventDefault();
      if (type === 'mouseup') stepSong(d);
    }, true);
  });

  // Swipe orizzontale sul testo: a sinistra la successiva, a destra la precedente.
  // Non scatta se il testo si può ancora scorrere di lato in quella direzione,
  // né sulla striscia degli accordi, né con due dita (zoom).
  (function () {
    var sx = 0, sy = 0, st = 0, ok = false, sl = 0;
    els.viewer.addEventListener('touchstart', function (e) {
      ok = e.touches.length === 1 && !e.target.closest('#chordStrip, .vbar, input, button, a');
      if (!ok) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); sl = els.scroller.scrollLeft;
    }, { passive: true });
    els.viewer.addEventListener('touchend', function (e) {
      if (!ok || !current || e.changedTouches.length !== 1) return;
      ok = false;
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.5 || Date.now() - st > 700) return;
      var sc = els.scroller, maxL = sc.scrollWidth - sc.clientWidth;
      if (sc.scrollLeft !== sl) return; // il gesto ha fatto scorrere il testo di lato
      if (dx < 0 && maxL > 2 && sc.scrollLeft < maxL - 2) return;
      if (dx > 0 && maxL > 2 && sc.scrollLeft > 2) return;
      var n = neighbours(current.id), target = dx < 0 ? n.next : n.prev;
      if (!target) return;
      els.viewer.classList.add(dx < 0 ? 'swipe-next' : 'swipe-prev');
      setTimeout(function () { els.viewer.classList.remove('swipe-next', 'swipe-prev'); }, 250);
      stepSong(dx < 0 ? 1 : -1);
    }, { passive: true });
  })();

  // ---------- Striscia degli accordi sempre in vista ----------
  // Resta attaccata sotto la barra in alto; scorrendo diventa più compatta.
  function updateStickyOffsets() {
    var vb = document.querySelector('.vbar');
    if (vb) document.documentElement.style.setProperty('--vbar-h', vb.offsetHeight + 'px');
  }
  window.addEventListener('resize', updateStickyOffsets);
  window.addEventListener('scroll', function () {
    if (els.viewer.hidden) return;
    $('chordStrip').classList.toggle('stuck', window.scrollY > 40);
  }, { passive: true });

  $('plPrev').addEventListener('click', function () { stepPl(-1); });
  $('plNext').addEventListener('click', function () { stepPl(1); });
  els.list.addEventListener('click', function (e) {
    // posizione esatta della canzone aperta dalla playlist
    var a = e.target.closest('.plrow a[data-open]');
    if (a && openPl) setSetting('plPos_' + openPl, Number(a.closest('.plrow').getAttribute('data-idx')));
  });

  // Dialogo "aggiungi a playlist" dal visualizzatore
  var plDialog = $('plDialog');
  function renderPlDialog() {
    var sid = current && current.id;
    $('plDialogList').innerHTML = state.playlists.length ? state.playlists.slice().sort(function (a, b) {
      return collator.compare(a.name, b.name);
    }).map(function (p) {
      var has = p.songs.indexOf(sid) !== -1;
      return '<button type="button" class="plpick' + (has ? ' on' : '') + '" data-pick="' + p.id + '" aria-pressed="' + has + '">' +
        '<span>' + (has ? '&#10003;' : '+') + '</span>' + escapeHtml(p.name) +
        '<small>' + plCount(p.songs.length) + '</small></button>';
    }).join('') : '<p class="muted">Ancora nessuna playlist.</p>';
  }
  $('plAddBtn').addEventListener('click', function () {
    if (!current) return;
    renderPlDialog();
    if (plDialog.showModal) plDialog.showModal(); else plDialog.setAttribute('open', '');
  });
  $('plDialogList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-pick]');
    if (!b || !current) return;
    var p = findPl(b.getAttribute('data-pick'));
    var i = p.songs.indexOf(current.id);
    if (i === -1) p.songs.push(current.id); else p.songs.splice(i, 1);
    touchPl(p);
    renderPlDialog();
    updatePlBar(current.id);
  });
  $('plDialogNew').addEventListener('click', function () {
    var name = askName();
    if (!name || !current) return;
    newPl(name).songs.push(current.id);
    save();
    renderPlDialog();
  });

  function row(it, showArtist, sort) {
    var s = it.s, fav = !!state.favs[s.id], m = [];
    if (showArtist && s.artist) m.push(escapeHtml(s.artist));
    if (sort === 'recent' && state.last[s.id]) m.push(relTime(state.last[s.id]));
    if (sort === 'plays' && state.plays[s.id]) m.push(state.plays[s.id] + (state.plays[s.id] === 1 ? ' apertura' : ' aperture'));
    if (it.hitText) m.push('<span class="hit">nel testo</span>');
    if (s.local) m.push('<span class="hit">importata</span>');
    if (s.tags) m.push('<span class="tg">' + s.tags.map(escapeHtml).join(' · ') + '</span>');
    return '<div class="song">' +
      '<button class="star' + (fav ? ' on' : '') + '" type="button" data-fav="' + s.id + '" aria-pressed="' + fav +
      '" aria-label="Preferito">' + (fav ? '★' : '☆') + '</button>' +
      '<a href="#/song/' + s.id + '" data-open="' + s.id + '"><span class="t">' +
      (s.pdf ? '<span class="pdftag">PDF</span>' : '') + escapeHtml(s.title) + '</span>' +
      (m.length ? '<span class="m">' + m.join(' · ') + '</span>' : '') + '</a></div>';
  }

  var renderTimer = 0;
  function renderSoon() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 60); }

  function toggleFav(id) {
    if (state.favs[id]) { delete state.favs[id]; state.deleted.favs[id] = Date.now(); }
    else state.favs[id] = Date.now();
    save();
  }

  els.list.addEventListener('click', function (e) {
    var star = e.target.closest('[data-fav]');
    if (star) {
      var id = star.getAttribute('data-fav');
      toggleFav(id);
      var on = !!state.favs[id];
      star.classList.toggle('on', on);
      star.textContent = on ? '★' : '☆';
      star.setAttribute('aria-pressed', String(on));
      if (els.favOnly.getAttribute('aria-pressed') === 'true') renderSoon();
      return;
    }
    var link = e.target.closest('[data-open]');
    if (link) {
      var sid = link.getAttribute('data-open');
      state.plays[sid] = (state.plays[sid] || 0) + 1;
      save();
    }
    // qualsiasi canzone aperta da una pagina dell'app (elenco, playlist,
    // ricerca dentro la playlist, playlist condivisa): "indietro" torna lì
    if (e.target.closest('a[href^="#/song/"]')) cameFromList = true;
  });

  els.q.addEventListener('input', renderSoon);
  els.inText.addEventListener('change', function () { setSetting('inText', els.inText.checked); render(); });
  els.sort.addEventListener('change', function () { setSetting('sort', els.sort.value); render(); window.scrollTo(0, 0); });
  els.folder.addEventListener('change', function () { setSetting('folder', els.folder.value); render(); window.scrollTo(0, 0); });
  els.favOnly.addEventListener('click', function () {
    var on = els.favOnly.getAttribute('aria-pressed') !== 'true';
    els.favOnly.setAttribute('aria-pressed', String(on));
    setSetting('favOnly', on);
    render();
  });

  // Le intestazioni degli artisti si fermano sotto la barra di ricerca
  function updateHeadHeight() {
    var h = document.querySelector('#listView .sticky').offsetHeight;
    document.documentElement.style.setProperty('--head-h', h + 'px');
  }
  window.addEventListener('resize', updateHeadHeight);

  // ---------- Visualizzatore ----------
  var current = null;      // canzone aperta
  var maxCols = 0;         // colonne della riga più lunga (tab espanse a 8)
  var listScroll = 0;
  var cameFromList = false;
  var loadToken = 0;

  function isMobile() {
    return window.matchMedia('(max-width: 759px), (pointer: coarse)').matches;
  }
  // wrap = "A capo" (reflow.js), fit = "Adatta" (carattere ridotto), orig = "Originale"
  function mode() { return setting('mode', isMobile() ? 'wrap' : 'orig'); }
  function basePt() { return setting('fontPt', DEFAULT_PT); }

  function columns(text) {
    var max = 0, col = 0;
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c === 10) { if (col > max) max = col; col = 0; }
      else if (c === 9) col += TAB - (col % TAB);
      else if (c >= 0xdc00 && c <= 0xdfff) { /* seconda metà di una coppia surrogata */ }
      else if (c >= 0x300 && c <= 0x36f) { /* accento combinante */ }
      else col++;
    }
    return Math.max(max, col);
  }

  var charRatio = 0; // larghezza di un carattere / dimensione del font
  function measureRatio() {
    if (charRatio) return charRatio;
    var probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-size:100px;font-family:' +
      getComputedStyle(els.text).fontFamily;
    probe.textContent = '0123456789'.repeat(10);
    document.body.appendChild(probe);
    charRatio = probe.getBoundingClientRect().width / 100 / 100 || 0.55;
    document.body.removeChild(probe);
    return charRatio;
  }

  var renderedW = null; // larghezza (in caratteri) con cui il testo è andato a capo; null = non a capo
  function textWidthPx() {
    var cs = getComputedStyle(els.text);
    return els.scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
  }
  function applyLayout(force) {
    if (!current) return;
    var pt = basePt();
    var px = pt * 4 / 3;
    var m = mode();
    if (m === 'wrap' && window.Reflow) {
      var W = Math.max(12, Math.floor(textWidthPx() / (measureRatio() * px)) - 1);
      if (force || W !== renderedW) renderText(W);
    } else if (force || renderedW !== null) {
      renderText(null);
    }
    if (m === 'fit' && maxCols > 0) {
      var cs = getComputedStyle(els.text);
      var avail = els.scroller.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
      var fit = avail / (maxCols * measureRatio()) * 0.985;
      px = Math.max(MIN_FIT_PX, Math.min(px, Math.floor(fit * 10) / 10));
    }
    els.text.style.fontSize = px + 'px';
    els.modeWrap.setAttribute('aria-pressed', String(m === 'wrap'));
    els.modeFit.setAttribute('aria-pressed', String(m === 'fit'));
    els.modeOrig.setAttribute('aria-pressed', String(m === 'orig'));
    els.fontSize.textContent = m === 'fit' && px < pt * 4 / 3 - 0.05 ?
      (px * 0.75).toFixed(1) + '/' + pt : pt + 'pt';
    els.fontSize.title = m === 'fit' ? 'Dimensione attuale / massima' : 'Dimensione del carattere';
  }

  function setMode(m) { setSetting('mode', m); els.scroller.scrollLeft = 0; applyLayout(); }
  function bumpFont(d) {
    setSetting('fontPt', Math.max(MIN_PT, Math.min(MAX_PT, basePt() + d)));
    applyLayout();
  }
  els.modeWrap.addEventListener('click', function () { setMode('wrap'); });
  els.modeFit.addEventListener('click', function () { setMode('fit'); });
  els.modeOrig.addEventListener('click', function () { setMode('orig'); els.scroller.scrollLeft = 0; });
  $('fontDown').addEventListener('click', function () { bumpFont(-1); });
  $('fontUp').addEventListener('click', function () { bumpFont(1); });
  var resizeTimer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(applyLayout, 80);
  });

  function updateViewerStar() {
    if (!current) return;
    var on = !!state.favs[current.id];
    els.vStar.classList.toggle('on', on);
    els.vStar.textContent = on ? '★' : '☆';
    els.vStar.setAttribute('aria-pressed', String(on));
  }
  els.vStar.addEventListener('click', function () {
    if (!current) return;
    toggleFav(current.id);
    updateViewerStar();
  });

  function showMessage(msg) {
    els.text.className = 'msg';
    els.text.textContent = msg;
  }

  function openSong(id, plId) {
    var s = byId[id];
    viewerPl = plId && findPl(plId) ? plId : null;
    updatePlBar(id);
    if (!els.viewer.hidden && current && current.id === id) return;
    if (els.viewer.hidden) listScroll = window.scrollY;
    els.listView.hidden = true;
    els.viewer.hidden = false;
    document.body.classList.add('reading');
    window.scrollTo(0, 0);
    stopScroll();

    if (!s) {
      current = null;
      els.vTitle.textContent = 'Canzone non trovata';
      els.vArtist.textContent = '';
      $('ytBox').innerHTML = '';
      $('localBar').hidden = true;
      $('pdfBox').hidden = true;
      $('viewer').classList.remove('ispdf');
      showMessage('Questa canzone non esiste più (forse è stata rinominata).');
      return;
    }
    current = s;
    state.last[id] = Date.now();
    save();
    document.title = s.title + (s.artist ? ' – ' + s.artist : '') + " · Skepticowl's song vault";
    els.vTitle.textContent = s.title;
    els.vArtist.textContent = [s.artist, s.folder].filter(Boolean).join(' · ');
    updateViewerStar();
    showMessage('Caricamento…');
    $('chordStrip').hidden = true;
    $('tabBar').hidden = true;
    currentText = '';
    updateTransposeUi();
    renderVideo(s);
    renderSongNav(s);
    $('chordStrip').classList.remove('stuck');
    setTimeout(updateStickyOffsets, 0);
    requestWakeLock();

    var token = ++loadToken;
    renderLocalBar(s);
    $('viewer').classList.toggle('ispdf', !!s.pdf);
    $('pdfBox').hidden = !s.pdf;
    closePdf();
    if (s.pdf) { showPdf(s); return; }
    (s.local ? Promise.resolve(s.raw) : fetch(songUrl(s)).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.text();
    })).then(function (t) {
      if (token !== loadToken) return;
      maxCols = columns(t);
      currentText = t;
      renderedW = null;
      showSongText();
    }).catch(function () {
      if (token !== loadToken) return;
      showMessage(navigator.onLine ? 'Impossibile caricare la canzone.' :
        'Sei offline e questa canzone non è ancora salvata sul dispositivo.');
    });
  }

  function showList() {
    stopScroll();
    closePdf();
    $('ytBox').innerHTML = ''; // ferma un eventuale video in riproduzione
    releaseWakeLock();
    current = null;
    loadToken++;
    document.title = "Skepticowl's song vault";
    var wasViewer = !els.viewer.hidden;
    setTimeout(checkBackupReminder, 0);
    els.viewer.hidden = true;
    els.listView.hidden = false;
    document.body.classList.remove('reading');
    if (wasViewer) {
      render(); // aggiorna stelle, contatori e "ultimo utilizzo"
      updateHeadHeight();
      window.scrollTo(0, listScroll);
    }
  }

  function goBack() {
    if (cameFromList && history.length > 1) history.back();
    else location.hash = viewerPl ? '#/playlist/' + viewerPl : '#/';
  }
  $('backBtn').addEventListener('click', goBack);

  // ---------- Diagrammi degli accordi ----------
  // Gli accordi di ogni canzone li trova build.py (songs.json: chords, shapes);
  // qui si disegnano. Un tocco su un diagramma mostra la diteggiatura successiva.
  var chordAlt = {};
  function renderChords() {
    var strip = $('chordStrip'), list = (current && current.chords) || [];
    var on = setting('showChords', true);
    $('chordsBtn').setAttribute('aria-pressed', String(on));
    $('chordsBtn').hidden = !list.length || !window.UkeChords;
    if (!list.length || !on || !window.UkeChords) { strip.hidden = true; return; }
    var custom = current.shapes || {}, shift = getShift(), inst = setting('instrument', 'uke');
    strip.innerHTML = '<button type="button" class="chordinst" data-inst title="Cambia strumento (G)">' +
      (inst === 'guitar' ? 'Chitarra' : 'Ukulele') + '<small>cambia</small></button>' +
      list.map(function (orig) {
        var name = shift ? UkeChords.transpose(orig, shift) : orig;
        // le diteggiature scritte nel file valgono solo nella tonalità originale
        var all = UkeChords.shapes(name, shift ? null : custom[orig], inst);
        if (!all.length) return '';
        var i = (chordAlt[current.id + '|' + inst + '|' + name] || 0) % all.length;
        return '<button type="button" class="chordbtn" data-chord="' + escapeHtml(name) + '" title="' +
          (all.length > 1 ? 'Tocca per un\'altra diteggiatura' : escapeHtml(name)) + '">' +
          UkeChords.svg(name, all[i], all.length > 1 ? (i + 1) + '/' + all.length : '') + '</button>';
      }).join('');
    strip.hidden = false;
  }
  // Accordi nel testo in grassetto. Stesse regole di build.py: [Am] sempre;
  // parole isolate solo se sono tra gli accordi della canzone, e quelle
  // ambigue (A, E, notazione italiana) solo nelle righe fatte di accordi.
  var TAB_RE = /^\s*[A-Ga-g][#b]?\s*[|:]?-*[|:]?[-0-9hpbr\/\\~x|]{4,}/;
  var NOISE_RE = /^(?:x\d+|\d+x|[-|\/.:%*]+|\(?x?\d+\)?|n\.?c\.?|\d{4})$/i;
  var ITA_RE = /^(Do|Re|Mi|Fa|Sol|La|Si|DO|RE|MI|FA|SOL|LA|SI)/;
  // plain: restituisce testo semplice (trasposto) invece di HTML.
  // tabs (facoltativo, da Tabs.transpose; notice: righe di avvisi andati a capo): tabs.spans[riga] = pezzi di riga che
  // sono corde di una tablatura (l'etichetta "A|" non è un accordo);
  // tabs.done[riga] = accordi già trasposti, vanno solo messi in grassetto.
  function markChords(text, chords, shift, plain, tabs) {
    var esc = plain ? function (s) { return s; } : escapeHtml;
    if (!chords.length && !tabs) return esc(text);
    var set = chordSet(chords), shown = shift && tabs ? chordSet(shiftAll(chords, shift)) : set;
    return text.split('\n').map(function (line, i) {
      if (tabs && (Tabs.isNotice(line) || (tabs.notice && tabs.notice[i]))) return plain ? line : noticeHtml(line, tabs.notice && tabs.notice[i]);
      var spans = tabs && tabs.spans[i], done = tabs && tabs.done[i];
      return markLine(line, done ? shown : set, done ? 0 : shift, plain, spans).join('');
    }).join('\n');
  }
  function noticeHtml(line, whole) {
    var conv = (whole || line).charAt(0) === '\u25b8'; // convertita: un tocco mostra l'originale
    return '<span class="tabnote"' + (conv ? ' data-conv title="Tocca per vedere l\'originale"' : '') + '>' + escapeHtml(line) + '</span>';
  }
  // Nomi delle sezioni ([Intro], Chorus:) in un altro colore (sections.js)
  function findSections(text) { return text.split('\n').map(Sections.find); }
  function paintSections(html, found) {
    return html.split('\n').map(function (line, i) { return Sections.paint(line, found[i] || []); }).join('\n');
  }
  function chordSet(chords) {
    var set = {};
    chords.forEach(function (c) { set[c] = 1; });
    return set;
  }
  function shiftAll(chords, shift) {
    return chords.map(function (c) { return window.UkeChords ? UkeChords.transpose(c, shift) : c; });
  }
  // Una riga -> pezzi: [testo], oppure con spans [testo, corda, testo, ...]
  function markLine(line, set, shift, plain, spans) {
    var esc = plain ? function (s) { return s; } : escapeHtml;
    function bold(s) { return plain ? s : '<b class="ch">' + escapeHtml(s) + '</b>'; }
    function tr(c) { return shift && window.UkeChords ? UkeChords.transpose(c, shift) : c; }
    if (!spans && TAB_RE.test(line)) return [esc(line)];
    var bits = [], last = 0;
    (spans || []).forEach(function (s) { bits.push(line.slice(last, s[0]), line.slice(s[0], s[1])); last = s[1]; });
    bits.push(line.slice(last));
    var words = bits.filter(function (_, k) { return k % 2 === 0; }).join(' ');
    var toks = words.replace(/\[[^\]\s]{1,16}\]/g, ' ').split(/[\s|]+/).filter(function (t) {
      return t && !NOISE_RE.test(t);
    });
    var hits = toks.filter(function (t) { return set[t] || set[t.replace(/^[(\[]+|[)\],;!?.]+$/g, '')]; }).length;
    var chordLine = toks.length && hits >= 0.6 * toks.length && !lalala(toks);
    // pezzi: [Accordo] | spazi | parola. Trasponendo, un accordo può
    // cambiare lunghezza (C -> C#): nelle righe di accordi lo spazio che
    // segue si accorcia o si allunga, così le colonne restano allineate.
    var debt = 0;
    return bits.map(function (bit, k) {
      if (k % 2) return esc(bit); // corda di una tablatura
      return (bit.match(/\[([^\]\s]{1,16})\]|[^\s|\[]+|[\s|]+|\[/g) || []).map(function (m) {
        if (/^[\s|]+$/.test(m)) {
          if (debt && chordLine && /^ +$/.test(m)) {
            if (debt > 0) { var cut = Math.min(debt, m.length - 1); m = m.slice(cut); debt -= cut; }
            else { m += new Array(1 - debt).join(' '); debt = 0; }
          } else if (/\t/.test(m)) debt = 0; // le tabulazioni riallineano da sole
          return esc(m);
        }
        var br = /^\[([^\]\s]{1,16})\]$/.exec(m), out;
        if (br) {
          if (!set[br[1]]) return esc(m);
          out = '[' + tr(br[1]) + ']';
          debt += out.length - m.length;
          return bold(out);
        }
        var core = m.replace(/^[(\[]+|[)\],;!?.]+$/g, '');
        if (!set[m] && !set[core]) return esc(m);
        var ambiguous = m === 'A' || m === 'E' || ITA_RE.test(core);
        if (!chordLine && (ambiguous || core.length < 2)) return esc(m);
        if (set[m]) {
          out = tr(m);
          debt += out.length - m.length;
          return bold(out);
        }
        var i = m.indexOf(core);
        out = tr(core);
        debt += out.length - core.length;
        return esc(m.slice(0, i)) + bold(out) + esc(m.slice(i + core.length));
      }).join('');
    });
  }

  // ---------- Trasposizione e strumento ----------
  var currentText = '';
  function getShift() { return current ? Number((setting('tr', {}) || {})[current.id]) || 0 : 0; }
  function setShift(n) {
    if (!current) return;
    n = ((n % 12) + 12) % 12;
    if (n > 6) n -= 12; // da -5 a +6
    var map = Object.assign({}, setting('tr', {}));
    if (n) map[current.id] = n; else delete map[current.id];
    setSetting('tr', map);
    showSongText();
  }
  function updateTransposeUi() {
    var n = getShift(), has = !!(current && ((current.chords && current.chords.length) || songHasTabs()));
    $('trGroup').hidden = !has;
    $('trLabel').textContent = n ? (n > 0 ? '+' + n : '\u2212' + (-n)) : 'Tono';
    $('trLabel').classList.toggle('on', !!n);
    $('trLabel').title = n ? 'Trasposta di ' + n + ' semitoni: tocca per tornare alla tonalità originale' : 'Tonalità originale';
  }
  // Tablature (tabs.js): si parte sempre dal testo originale; l'ultimo risultato
  // resta pronto perché il testo si ridisegna spesso (rotazione, carattere)
  var tabCache = {};
  function songHasTabs() {
    if (!window.Tabs || !currentText) return false;
    if (tabCache.text !== currentText) tabCache = { text: currentText, has: Tabs.hasTabs(currentText) };
    return tabCache.has;
  }
  // Tablature per l'altro strumento: si convertono, a meno che per questa
  // canzone si sia scelto di vedere l'originale
  function instrument() { return setting('instrument', 'uke') === 'guitar' ? 'guitar' : 'uke'; }
  function showsOriginal() { return !!(current && (setting('tabOrig', {}) || {})[current.id]); }
  function setOriginal(on) {
    if (!current) return;
    var map = Object.assign({}, setting('tabOrig', {}));
    if (on) map[current.id] = 1; else delete map[current.id];
    setSetting('tabOrig', map);
    showSongText();
  }
  // -> risultato di Tabs.transpose, o null se il testo resta quello del file
  function shownTabs(shift) {
    if (!songHasTabs()) return null;
    var to = showsOriginal() ? '' : instrument(), low = !!setting('lowG', false);
    if (!shift && !to) return null;
    var key = [current.id, shift, to, low].join('|');
    if (tabCache.key !== key) {
      var set = chordSet(current.chords || []);
      tabCache.key = key;
      tabCache.result = Tabs.transpose(currentText, shift, function (line, spans) {
        return markLine(line, set, shift, true, spans).filter(function (_, k) { return k % 2 === 0; });
      }, { to: to, lowG: low });
      if (!tabCache.result.blocks.length) tabCache.result = null;
    }
    return tabCache.result;
  }
  // Barra sotto i diagrammi: da che strumento viene la tablatura, e il
  // pulsante per passare dall'originale alla versione convertita
  function renderTabBar() {
    var bar = $('tabBar'), inst = instrument(), from = '', orig = showsOriginal();
    if (songHasTabs()) {
      if (tabCache.inst !== inst) { tabCache.inst = inst; tabCache.from = Tabs.writtenFor(currentText, inst); }
      from = tabCache.from;
    }
    var tabs = !orig && from ? shownTabs(getShift()) : null;
    // nessun blocco convertito (tutti con l'avviso): niente da scegliere
    if (from && !orig && !(tabs && tabs.blocks.some(function (b) { return b.to; }))) from = '';
    var alone = $('chordStrip').hidden && songHasTabs() && (from || !(current.chords || []).length);
    bar.hidden = !from && !alone;
    if (bar.hidden) return;
    var name = inst === 'guitar' ? 'chitarra' : 'ukulele';
    bar.innerHTML = (alone ? '<button type="button" data-inst title="Cambia strumento (G)">' + (inst === 'guitar' ? 'Chitarra' : 'Ukulele') + ' &#8644;</button>' : '') +
      (from ? '<span>' + (orig ? 'Tab originale per ' + from : 'Tab per ' + from + ', convertita per ' + name) + '</span>' +
        '<button type="button" data-orig>' + (orig ? 'Converti per ' + name : 'Vedi originale') + '</button>' : '');
  }
  $('tabBar').addEventListener('click', function (e) {
    if (e.target.closest('[data-inst]')) toggleInstrument();
    else if (e.target.closest('[data-orig]')) setOriginal(!showsOriginal());
  });
  // anche l'avviso sopra un blocco convertito riporta all'originale
  els.text.addEventListener('click', function (e) {
    if (e.target.closest('[data-conv]')) setOriginal(true);
  });
  // (ri)disegna testo e diagrammi della canzone aperta
  function showSongText() {
    if (!current) return;
    updateTransposeUi();
    renderChords();
    renderTabBar();
    applyLayout(true);
  }
  // Testo nel <pre>: trasposizione (tablature, poi accordi) -> (A capo: tab in
  // spazi e a capo alla larghezza W) -> accordi in grassetto. La posizione di
  // lettura si mantiene.
  function renderText(W) {
    if (!current || !currentText) return;
    var chords = current.chords || [], shift = getShift(), html;
    var docH = document.documentElement.scrollHeight, ratio = docH ? window.scrollY / docH : 0;
    var tabs = shownTabs(shift), text = tabs ? tabs.text : currentText;
    if (W) {
      var plain = markChords(Reflow.expandTabs(text), chords, shift, true, tabs);
      var shown = shift ? shiftAll(chords, shift) : chords;
      var from = {}, wrapped = Reflow.reflow(plain, W, from);
      // un avviso lungo va a capo: vale come avviso anche la sua seconda riga
      var orig = plain.split('\n'), notice = {};
      if (tabs) from.src.forEach(function (a, i) { if (a && Tabs.isNotice(orig[a[0]])) notice[i] = orig[a[0]]; });
      html = markChords(wrapped, shown, 0, false, tabs && { spans: {}, done: {}, notice: notice });
      // le etichette si cercano prima di andare a capo: un verso spezzato può cominciare con "solo"
      if (window.Sections) html = paintSections(html, Sections.mapWrapped(findSections(plain), wrapped.split('\n'), from.src));
    } else {
      html = markChords(text, chords, shift, false, tabs);
      if (window.Sections) html = paintSections(html, findSections(markChords(text, chords, shift, true, tabs)));
    }
    // una tablatura trasposta può essere più larga; gli avvisi vanno a capo da soli
    maxCols = columns(tabs ? text.split('\n').filter(function (l) { return !Tabs.isNotice(l); }).join('\n') : text);
    els.text.className = '';
    els.text.innerHTML = html;
    renderedW = W || null;
    if (ratio && !els.viewer.hidden) window.scrollTo(0, ratio * document.documentElement.scrollHeight);
  }
  $('trDown').addEventListener('click', function () { setShift(getShift() - 1); });
  $('trUp').addEventListener('click', function () { setShift(getShift() + 1); });
  $('trLabel').addEventListener('click', function () { setShift(0); });
  function toggleInstrument() {
    var next = setting('instrument', 'uke') === 'guitar' ? 'uke' : 'guitar';
    setSetting('instrument', next);
    var x = $('chordStrip').scrollLeft;
    showSongText();
    $('chordStrip').scrollLeft = x;
    toast((songHasTabs() ? 'Diagrammi e tablature per ' : 'Diagrammi per ') + (next === 'guitar' ? 'chitarra' : 'ukulele'));
  }

  function toggleChords() {
    setSetting('showChords', !setting('showChords', true));
    renderChords();
    renderTabBar();
  }
  $('chordsBtn').addEventListener('click', toggleChords);
  $('chordStrip').addEventListener('click', function (e) {
    if (e.target.closest('[data-inst]')) { toggleInstrument(); return; }
    var b = e.target.closest('[data-chord]');
    if (!b || !current) return;
    var k = current.id + '|' + setting('instrument', 'uke') + '|' + b.getAttribute('data-chord');
    chordAlt[k] = (chordAlt[k] || 0) + 1;
    var x = $('chordStrip').scrollLeft;
    renderChords();
    $('chordStrip').scrollLeft = x;
  });

  // ---------- Video YouTube ----------
  // Se il video è noto (link nel file o videos.json) si mostra l'anteprima;
  // il lettore si carica solo al tocco (niente traffico né cookie prima).
  // Sempre presenti i link per cercare la canzone su YouTube.
  function renderVideo(s) {
    var box = $('ytBox'), q = (s.artist ? s.artist + ' ' : '') + s.title;
    var search = 'https://www.youtube.com/results?search_query=';
    box.innerHTML = (s.yt ? '<button type="button" class="ytframe ytthumb" data-yt="' + escapeHtml(s.yt) + '" aria-label="Guarda il video">' +
        '<img src="https://i.ytimg.com/vi/' + encodeURIComponent(s.yt) + '/hqdefault.jpg" alt="" loading="lazy">' +
        '<span class="play" aria-hidden="true">&#9654;</span></button>' : '') +
      '<div class="ytlinks">' +
      '<a href="' + search + encodeURIComponent(q) + '" target="_blank" rel="noopener">Cerca «' + escapeHtml(q) + '» su YouTube &#8599;</a>' +
      '<a href="' + search + encodeURIComponent(q + ' ukulele') + '" target="_blank" rel="noopener">Versioni per ukulele &#8599;</a>' +
      '</div>';
  }
  $('ytBox').addEventListener('click', function (e) {
    var b = e.target.closest('[data-yt]');
    if (!b) return;
    var f = document.createElement('div');
    f.className = 'ytframe';
    f.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(b.getAttribute('data-yt')) +
      '?autoplay=1&rel=0" title="Video YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>';
    b.replaceWith(f);
  });

  // ---------- Spartiti in PDF ----------
  // Le pagine si disegnano direttamente nella pagina della canzone con PDF.js
  // (vendor/pdfjs, caricato solo al primo PDF), anche sui telefoni che non
  // sanno mostrare un PDF incorporato. Ogni pagina si disegna quando sta per
  // entrare nello schermo. Se qualcosa va storto resta il pulsante per aprirlo.
  var pdfLibPromise = null, pdfDoc = null, pdfObserver = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfLibPromise) {
      pdfLibPromise = new Promise(function (ok, ko) {
        var sc = document.createElement('script');
        sc.src = 'vendor/pdfjs/pdf.min.js';
        sc.onload = function () {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js';
          ok(window.pdfjsLib);
        };
        sc.onerror = function () { pdfLibPromise = null; ko(new Error('PDF.js non caricato')); };
        document.head.appendChild(sc);
      });
    }
    return pdfLibPromise;
  }
  function closePdf() {
    if (pdfObserver) { pdfObserver.disconnect(); pdfObserver = null; }
    if (pdfDoc) { pdfDoc.destroy(); pdfDoc = null; }
  }
  function showPdf(s) {
    var url = songUrl(s), box = $('pdfBox'), token = loadToken;
    closePdf();
    els.text.className = 'msg';
    els.text.textContent = '';
    box.innerHTML = '<p class="pdfinfo"><span class="pdftag">PDF</span> ' + formatSize(s.size || 0) +
      ' · <a href="' + url + '" target="_blank" rel="noopener">apri a parte &#8599;</a></p>' +
      '<div id="pdfPages" class="pdfpages"><p class="muted">Caricamento del PDF…</p></div>';
    loadPdfJs().then(function (lib) {
      return lib.getDocument({ url: url }).promise;
    }).then(function (doc) {
      if (token !== loadToken) { doc.destroy(); return; }
      pdfDoc = doc;
      return doc.getPage(1).then(function (p1) {
        var v = p1.getViewport({ scale: 1 }), wrap = $('pdfPages');
        wrap.innerHTML = '';
        wrap.style.setProperty('--ratio', String(v.height / v.width));
        for (var n = 1; n <= doc.numPages; n++) {
          var div = document.createElement('div');
          div.className = 'pdfpage';
          div.setAttribute('data-page', n);
          div.setAttribute('aria-label', 'Pagina ' + n + ' di ' + doc.numPages);
          wrap.appendChild(div);
        }
        observePdfPages(wrap);
      });
    }).catch(function () {
      if (token !== loadToken) return;
      var wrap = $('pdfPages');
      if (wrap) wrap.innerHTML = '<p class="muted">Non riesco a mostrare il PDF qui.</p>' +
        '<p><a class="primary pdfopen" href="' + url + '" target="_blank" rel="noopener">Apri il PDF &#8599;</a></p>';
    });
  }
  function renderPdfPage(div, wrap) {
    if (!pdfDoc || div.getAttribute('data-done')) return;
    div.setAttribute('data-done', '1');
    var doc = pdfDoc;
    doc.getPage(Number(div.getAttribute('data-page'))).then(function (page) {
      if (doc !== pdfDoc) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var v1 = page.getViewport({ scale: 1 });
      var vp = page.getViewport({ scale: (wrap.clientWidth || v1.width) / v1.width * dpr });
      var c = document.createElement('canvas');
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      div.style.setProperty('--ratio', String(v1.height / v1.width));
      div.appendChild(c);
      return page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    }).catch(function () { /* pagina non disegnabile: resta vuota */ });
  }
  function observePdfPages(wrap) {
    var pages = Array.prototype.slice.call(wrap.querySelectorAll('.pdfpage'));
    if (!('IntersectionObserver' in window)) { pages.forEach(function (d) { renderPdfPage(d, wrap); }); return; }
    pdfObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) renderPdfPage(e.target, wrap); });
    }, { rootMargin: '800px 0px' });
    pages.forEach(function (d) { pdfObserver.observe(d); });
  }

  // ---------- Scorrimento automatico ----------
  var scrolling = false, lastT = 0, carry = 0, rafId = 0;
  // pixel al secondo: da 3 (circa una riga ogni 6 s) a 22 (circa una riga al secondo), a passi di 1
  function speedPx() { return 2 + Math.max(1, Math.min(20, Number(setting('speed', 5)) || 5)); }
  function step(t) {
    if (!scrolling) return;
    if (lastT) {
      carry += speedPx() * (t - lastT) / 1000;
      var whole = Math.floor(carry);
      if (whole >= 1) {
        carry -= whole;
        var before = window.scrollY;
        window.scrollBy(0, whole);
        if (window.scrollY === before && window.innerHeight + before >= document.documentElement.scrollHeight - 2) {
          stopScroll();
          return;
        }
      }
    }
    lastT = t;
    rafId = requestAnimationFrame(step);
  }
  function startScroll() {
    if (scrolling) return;
    scrolling = true; lastT = 0; carry = 0;
    els.scrollBtn.setAttribute('aria-pressed', 'true');
    els.scrollBtn.innerHTML = '&#10074;&#10074;';
    rafId = requestAnimationFrame(step);
  }
  function stopScroll() {
    scrolling = false;
    cancelAnimationFrame(rafId);
    els.scrollBtn.setAttribute('aria-pressed', 'false');
    els.scrollBtn.innerHTML = '&#9654;';
  }
  els.scrollBtn.addEventListener('click', function () { if (scrolling) stopScroll(); else startScroll(); });
  els.speed.value = setting('speed', 5);
  els.speed.addEventListener('input', function () { setSetting('speed', Number(els.speed.value)); });

  // ---------- Wake Lock ----------
  var wakeLock = null;
  function requestWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (l) {
      if (!current) { l.release(); return; }
      wakeLock = l;
      l.addEventListener('release', function () { if (wakeLock === l) wakeLock = null; });
    }).catch(function () { /* non concesso: pazienza */ });
  }
  function releaseWakeLock() {
    if (wakeLock) { var l = wakeLock; wakeLock = null; l.release().catch(function () {}); }
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && current) requestWakeLock();
  });

  // ---------- Routing ----------
  function route() {
    var m = location.hash.match(/^#\/song\/([\w-]+)(?:\?pl=([\w-]+))?/);
    if (m) { openSong(m[1], m[2]); return; }
    showList();
    var im = location.hash.match(/^#\/importa(?:\/([\w-]+))?$/);
    if (im) {
      if (impFor !== (im[1] || '')) startImport(im[1] || '');
      setPage('import', location.hash);
      render();
      return;
    }
    if (/^#\/condivisa\?/.test(location.hash)) {
      shared = parseShared(location.hash);
      setPage('shared', location.hash);
      render();
      return;
    }
    var pm = location.hash.match(/^#\/playlist(?:\/([\w-]+))?$/);
    if (pm && pm[1] && findPl(pm[1])) setPage('playlist', pm[1]);
    else if (pm) {
      setPage('playlists');
      if (pm[1]) toast('Playlist non presente su questo dispositivo: per condividerla usa il pulsante Condividi');
    }
    else setPage(location.hash === '#/canzonieri' && books.length ? 'books' : 'songs');
  }
  window.addEventListener('hashchange', route);
  // La posizione di scorrimento la gestisce l'app (elenco ↔ canzone), non il browser
  try { history.scrollRestoration = 'manual'; } catch (e) { /* vecchi browser */ }

  // ---------- Tastiera (PC) ----------
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (!els.viewer.hidden) {
      if (e.key === 'Escape' && !els.menu.open) goBack();
      else if (typing) return;
      else if (e.key === '+' || e.key === '=') bumpFont(1);
      else if (e.key === '-') bumpFont(-1);
      else if (e.key === 's' || e.key === 'S') { if (scrolling) stopScroll(); else startScroll(); }
      else if (e.key === 'f' || e.key === 'F') setMode({ wrap: 'fit', fit: 'orig', orig: 'wrap' }[mode()] || 'wrap');
      else if (e.key === 'c' || e.key === 'C') toggleChords();
      else if (e.key === 'g' || e.key === 'G') toggleInstrument();
      else if (e.key === '[') setShift(getShift() - 1);
      else if (e.key === ']') setShift(getShift() + 1);
      else if (e.key === 'ArrowRight' || e.key === 'n' || e.key === 'N') { e.preventDefault(); stepSong(1); }
      else if (e.key === 'ArrowLeft' || e.key === 'p' || e.key === 'P') { e.preventDefault(); stepSong(-1); }
    } else if (e.key === '/' && !typing) {
      e.preventDefault();
      els.q.focus();
    }
  });

  // ---------- Menu, export/import ----------
  var menuMsg = $('menuMsg');
  $('menuBtn').addEventListener('click', function () {
    menuMsg.textContent = '';
    $('info').textContent = songs.length + ' canzoni' +
      (meta.generated ? ' · aggiornate il ' + new Date(meta.generated).toLocaleString('it-IT') : '') +
      (storagePersistent ? ' · dati del browser protetti dalla pulizia automatica' : '');
    updateOfflineInfo();
    renderSyncBox();
    if (els.menu.showModal) els.menu.showModal(); else els.menu.setAttribute('open', '');
  });

  $('exportBtn').addEventListener('click', function () {
    exportBackup().then(function (ok) { if (ok) menuMsg.textContent = 'Copia salvata.'; });
  });

  $('importBtn').addEventListener('click', function () { $('importFile').click(); });
  $('importFile').addEventListener('change', function (e) {
    var f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    f.text().then(function (txt) {
      var inc = normalizeState(JSON.parse(txt));
      var n = Object.keys(inc.favs).length;
      Object.keys(inc.settings).forEach(function (k) { state.settings[k] = inc.settings[k]; });
      mergeState(state, inc);
      save();
      refreshAfterMerge();
      applySettings();
      menuMsg.textContent = 'Importato: ' + n + ' preferiti e ' + inc.playlists.length +
        ' playlist uniti a quelli già presenti.';
    }).catch(function () {
      menuMsg.textContent = 'File non valido.';
    });
  });

  // ---------- Offline (service worker) ----------
  var offlineStatus = '';
  function updateOfflineInfo() {
    $('offline').textContent = 'serviceWorker' in navigator && location.protocol !== 'file:' ?
      (offlineStatus || 'Offline: preparazione…') : 'Offline non disponibile in questo browser.';
  }
  function setupServiceWorker() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    navigator.serviceWorker.addEventListener('message', function (e) {
      var d = e.data || {};
      if (d.type === 'precache-progress') {
        offlineStatus = d.done >= d.total ?
          'Offline: tutte le ' + d.total + ' canzoni sono salvate sul dispositivo.' :
          'Offline: salvataggio ' + d.done + '/' + d.total + ' canzoni…' + (d.failed ? ' (' + d.failed + ' errori)' : '');
        if (els.menu.open) updateOfflineInfo();
      }
    });
    // Quando una nuova versione del service worker prende il controllo,
    // ricarica una volta la pagina così app.js e index.html sono della stessa versione
    var hadController = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (hadController && !reloaded && els.viewer.hidden) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js').then(function () {
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      if (reg.active && songs.length) {
        reg.active.postMessage({
          type: 'precache',
          // i PDF si salvano per l'offline solo quando si aprono (possono essere pesanti)
          urls: songs.filter(function (s) { return !s.pdf; }).map(function (s) { return new URL(songUrl(s), location.href).href; })
        });
      }
    }).catch(function () { /* niente offline */ });
  }

  // ---------- Scorrimento rapido (touch) ----------
  // Sul telefono la barra di scorrimento non si può trascinare: compare una
  // maniglia sul bordo destro che, trascinata, scorre tutta la pagina.
  (function () {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    var track = document.createElement('div');
    track.className = 'fastscroll';
    track.innerHTML = '<div class="thumb" aria-hidden="true"></div>';
    document.body.appendChild(track);
    var thumb = track.firstChild, dragging = false, hideTimer = 0, grab = 0;

    function maxScroll() { return document.documentElement.scrollHeight - window.innerHeight; }
    function range() { return track.clientHeight - thumb.offsetHeight; }
    function place() {
      var max = maxScroll();
      thumb.style.transform = 'translateY(' + (max > 0 ? window.scrollY / max * range() : 0) + 'px)';
    }
    function show() {
      if (maxScroll() < window.innerHeight * 2) return; // pagina corta: non serve
      place();
      track.classList.add('on');
      clearTimeout(hideTimer);
      if (!dragging) hideTimer = setTimeout(function () { track.classList.remove('on'); }, 1500);
    }
    window.addEventListener('scroll', function () { if (!dragging) show(); }, { passive: true });
    thumb.addEventListener('pointerdown', function (e) {
      dragging = true;
      grab = e.clientY - thumb.getBoundingClientRect().top;
      thumb.setPointerCapture(e.pointerId);
      track.classList.add('on', 'drag');
      clearTimeout(hideTimer);
      e.preventDefault();
    });
    thumb.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var y = e.clientY - grab - track.getBoundingClientRect().top;
      var ratio = Math.max(0, Math.min(1, y / range()));
      window.scrollTo(0, ratio * maxScroll());
      place();
    });
    function end() {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('drag');
      show();
    }
    thumb.addEventListener('pointerup', end);
    thumb.addEventListener('pointercancel', end);
  })();

  // ---------- Installazione come app (Android/Chrome) ----------
  // Il browser segnala con beforeinstallprompt che il sito è installabile:
  // si mostra un invito; "Non ora" lo rimanda di 14 giorni.
  var installEvent = null;
  var INSTALL_SNOOZE = 14 * 86400000;
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  }
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installEvent = e;
    $('menuInstall').hidden = false;
    if (!isStandalone() && Date.now() - setting('installSnooze', 0) > INSTALL_SNOOZE) {
      setTimeout(function () { if (installEvent) $('installBar').hidden = false; }, 1500);
    }
  });
  function install() {
    if (!installEvent) return;
    var e = installEvent;
    installEvent = null;
    $('installBar').hidden = true;
    $('menuInstall').hidden = true;
    e.prompt();
    e.userChoice.then(function (r) {
      if (r.outcome !== 'accepted') setSetting('installSnooze', Date.now());
    }).catch(function () {});
  }
  $('installYes').addEventListener('click', install);
  $('menuInstall').addEventListener('click', function () { els.menu.close(); install(); });
  $('installNo').addEventListener('click', function () {
    $('installBar').hidden = true;
    setSetting('installSnooze', Date.now());
  });
  window.addEventListener('appinstalled', function () {
    installEvent = null;
    $('installBar').hidden = true;
    $('menuInstall').hidden = true;
    toast('\uD83E\uDD89 App installata');
  });

  // ---------- Tema: Automatico (segue il sistema), Chiaro, Scuro ----------
  var THEME_ICON = {
    auto: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
    light: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    dark: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>'
  };
  var THEME_NAME = { auto: 'automatico', light: 'chiaro', dark: 'scuro' };
  function applyTheme() {
    var t = setting('theme', 'auto');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
    $('themeBtn').innerHTML = THEME_ICON[t] || THEME_ICON.auto;
    $('themeBtn').title = 'Tema: ' + (THEME_NAME[t] || 'automatico') + ' (tocca per cambiare)';
    document.querySelectorAll('[data-theme-set]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-theme-set') === t));
    });
    // colore della barra del browser
    var bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) { m.setAttribute('content', bg); });
  }
  function setTheme(t) { setSetting('theme', t); applyTheme(); }
  $('themeBtn').addEventListener('click', function () {
    var order = ['auto', 'light', 'dark'], t = setting('theme', 'auto');
    var next = order[(order.indexOf(t) + 1) % order.length];
    setTheme(next);
    toast('Tema ' + THEME_NAME[next]);
  });
  // Sol acuto o basso: conta per le tablature convertite e riditeggiate
  function updateLowG() {
    document.querySelectorAll('[data-lowg]').forEach(function (b) {
      b.setAttribute('aria-pressed', String((b.getAttribute('data-lowg') === '1') === !!setting('lowG', false)));
    });
  }
  document.querySelectorAll('[data-lowg]').forEach(function (b) {
    b.addEventListener('click', function () { setSetting('lowG', b.getAttribute('data-lowg') === '1'); updateLowG(); });
  });
  updateLowG();
  document.querySelectorAll('[data-theme-set]').forEach(function (b) {
    b.addEventListener('click', function () { setTheme(b.getAttribute('data-theme-set')); });
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  applyTheme();

  // ---------- Playlist casuale e "Mescola" ----------
  var SHUFFLE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-3px"><path d="M16 3h5v5M4 20 21 3' +
    'M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>';
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = a[i];
      a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  // Canzoni che rispettano i filtri dell'elenco (tag, preferiti, cartella), senza la ricerca
  function filteredPool() {
    var sel = selectedTags(), fav = !!setting('favOnly', false), folder = setting('folder', '*');
    return visibleSongs().filter(function (s) {
      return (!sel.length || hasTags(s, sel)) && (!fav || state.favs[s.id]) && (folder === '*' || s.folder === folder);
    });
  }
  function filtersLabel() {
    var parts = [], sel = selectedTags(), folder = setting('folder', '*');
    if (sel.length) parts.push(sel.join(', '));
    if (setting('favOnly', false)) parts.push('solo preferiti');
    if (folder !== '*') parts.push('cartella ' + folderLabel(folder));
    return parts.join(' · ');
  }
  var rndDialog = $('rndDialog');
  function openRandomDialog() {
    var label = filtersLabel(), pool = filteredPool();
    $('rndAll').textContent = visibleSongs().length;
    $('rndFiltDesc').textContent = label || 'nessun filtro attivo';
    $('rndFilt').textContent = pool.length;
    var filtRadio = rndDialog.querySelector('input[value="filt"]');
    filtRadio.disabled = !label || !pool.length;
    rndDialog.querySelector('input[value="' + (label && pool.length ? 'filt' : 'all') + '"]').checked = true;
    if (rndDialog.showModal) rndDialog.showModal(); else rndDialog.setAttribute('open', '');
  }
  rndDialog.querySelectorAll('[data-n]').forEach(function (b) {
    b.addEventListener('click', function () {
      rndDialog.querySelectorAll('[data-n]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    });
  });
  $('rndGo').addEventListener('click', function () {
    var nb = rndDialog.querySelector('[data-n][aria-pressed="true"]'), n = nb ? Number(nb.getAttribute('data-n')) : 20;
    var useFilt = rndDialog.querySelector('input[value="filt"]').checked;
    var pool = shuffle((useFilt ? filteredPool() : visibleSongs()).map(function (s) { return s.id; }));
    if (!pool.length) { rndDialog.close(); return; }
    var d = new Date();
    var p = newPl('Casuale ' + d.getDate() + '/' + (d.getMonth() + 1) + (useFilt ? ' · ' + filtersLabel() : ''));
    p.songs = pool.slice(0, n);
    touchPl(p);
    rndDialog.close();
    location.hash = '#/playlist/' + p.id;
  });

  // ---------- Canzoni importate (incollate da Ultimate Guitar o altro) ----------
  // Restano nel dispositivo (state.local) finché non si mette il .txt nella
  // cartella Uke e si rilancia il build.
  var SUFFIX_RE = '(?:maj|min|m|M|dim|aug|sus|add|\\+|°|ø|-(?!\\d))?(?:\\d{1,2})?(?:(?:maj|sus|add|aug|dim|b|#|\\+)\\d{0,2}|-\\d{1,2})*(?:\\([^)\\s]{1,8}\\))?';
  var EN_RE = '[A-G](?:#|b)?', IT_RE = '(?:Do|Re|Mi|Fa|Sol|La|Si|DO|RE|MI|FA|SOL|LA|SI)(?:#|b)?';
  var CHORD_EN_RE = new RegExp('^' + EN_RE + SUFFIX_RE + '(?:/' + EN_RE + ')?$');
  var CHORD_IT_RE = new RegExp('^' + IT_RE + SUFFIX_RE + '(?:/' + IT_RE + ')?$');
  var SHAPE_RE = new RegExp('(?:^|[\\s(,;])(' + EN_RE + SUFFIX_RE + '(?:/' + EN_RE + ')?)[ \\t]*[:=]?[ \\t]*\\(?([0-9xX]{4})\\)?(?=$|[\\s),;])', 'g');

  // "LA LA LA LA": testo, non accordi (come lalala() in build.py)
  function lalala(toks) {
    return toks.length >= 3 && toks.every(function (t) { return t === toks[0]; }) && CHORD_IT_RE.test(toks[0]);
  }
  // Stesse regole di build.py (find_chords)
  function findChords(text) {
    var found = [], shapes = {};
    function add(c) { if (found.indexOf(c) === -1) found.push(c); }
    text.split('\n').forEach(function (line) {
      var m;
      SHAPE_RE.lastIndex = 0;
      while ((m = SHAPE_RE.exec(line))) if (!shapes[m[1]]) shapes[m[1]] = m[2].toLowerCase();
      line.replace(/\[([^\]\s]{1,16})\]/g, function (x, c) { if (CHORD_EN_RE.test(c)) add(c); return x; });
      if (TAB_RE.test(line)) return;
      var toks = line.replace(/\[[^\]\s]{1,16}\]/g, ' ').split(/[\s|]+/).map(function (t) {
        return CHORD_EN_RE.test(t) ? t : t.replace(/^[(\[]+|[)\],;!?.]+$/g, '');
      }).filter(function (t) { return t && !NOISE_RE.test(t); });
      if (!toks.length) return;
      var en = toks.filter(function (t) { return CHORD_EN_RE.test(t); });
      var it = toks.filter(function (t) { return CHORD_IT_RE.test(t); });
      var chordLine = en.length + it.length >= 0.6 * toks.length && !lalala(toks);
      (chordLine ? toks.filter(function (t) { return en.indexOf(t) !== -1 || it.indexOf(t) !== -1; }) : en).forEach(function (c) {
        if (chordLine || (c !== 'A' && c !== 'E' && c.length > 1 && c.slice(-1) !== '-')) add(c);
      });
    });
    return { chords: found, shapes: shapes };
  }

  // Ripulisce il testo copiato da UG: [ch]Am[/ch], [tab], spazi non separabili, CRLF
  function cleanPasted(t) {
    var lines = String(t).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
      .replace(/\[\/?(?:ch|tab)\]/gi, '').split('\n').map(function (l) { return l.replace(/[ \t]+$/, ''); });
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.join('\n') + '\n';
  }
  // "Bread Chords by Anya Nami" (prima riga copiata da UG) -> titolo e artista
  function guessFromHeader(t) {
    var first = (String(t).split('\n').filter(function (l) { return l.trim(); })[0] || '').trim();
    var m = /^(.+?)\s+(?:ukulele\s+)?(?:chords|tabs?|bass tabs?|ukulele)\s+by\s+(.+)$/i.exec(first);
    return m ? { title: m[1].trim(), artist: m[2].trim() } : null;
  }

  function localIndex(id) {
    for (var i = 0; i < state.local.length; i++) if (state.local[i].id === id) return i;
    return -1;
  }
  function songKey(artist, title) { return foldSearch(artist) + '|' + foldSearch(title); }
  function builtDuplicate(artist, title, exceptId) {
    var k = songKey(artist, title);
    return songs.filter(function (s) { return !s.local && s.id !== exceptId && songKey(s.artist, s.title) === k; })[0];
  }
  // Aggiunge/aggiorna una canzone importata nell'elenco; se la stessa canzone
  // è ormai nella raccolta (dopo il build) la copia locale non si mostra.
  function addLocalSong(l) {
    var old = byId[l.id];
    if (old) songs.splice(songs.indexOf(old), 1);
    delete byId[l.id];
    if (builtDuplicate(l.artist, l.title)) return;
    var c = findChords(l.text);
    var s = { id: l.id, artist: l.artist, title: l.title, folder: '', local: true, raw: l.text,
      chords: c.chords, text: foldSearch(l.text) };
    if (Object.keys(c.shapes).length) s.shapes = c.shapes;
    s._key = foldSearch(s.artist + ' ' + s.title + ' importata');
    s._text = ' ' + s.text + ' ';
    songs.push(s);
    byId[s.id] = s;
  }
  function removeLocalSong(id) {
    var i = localIndex(id);
    if (i !== -1) state.local.splice(i, 1);
    state.deleted.local[id] = Date.now();
    save();
    if (byId[id]) { songs.splice(songs.indexOf(byId[id]), 1); delete byId[id]; }
  }
  function txtName(artist, title) {
    return ((artist ? artist + ' - ' : '') + title).replace(/[<>:"\/\\|?*\u0000-\u001f]/g, '').trim() + '.txt';
  }
  function downloadTxt(artist, title, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' }));
    a.download = txtName(artist, title);
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // Barra sopra il testo per le canzoni importate
  function renderLocalBar(s) {
    var bar = $('localBar');
    bar.hidden = !s.local;
    if (!s.local) return;
    bar.innerHTML = '<span>Importata: è salvata solo su questo dispositivo. Per aggiungerla alla raccolta scarica il .txt, ' +
      'mettilo nella cartella Uke e rilancia il build.</span>' +
      '<span class="buttons"><button type="button" data-local-dl>Scarica .txt</button>' +
      '<a class="btnlink" href="#/importa/' + s.id + '">Modifica</a>' +
      '<button type="button" data-local-del>Elimina</button></span>';
  }
  $('localBar').addEventListener('click', function (e) {
    if (!current || !current.local) return;
    if (e.target.closest('[data-local-dl]')) downloadTxt(current.artist, current.title, current.raw);
    if (e.target.closest('[data-local-del]') && window.confirm('Eliminare "' + current.title + '" da questo dispositivo?')) {
      removeLocalSong(current.id);
      location.hash = '#/';
    }
  });

  // Pagina "Importa canzone"
  var imp = { artist: '', title: '', text: '' }, impFor = null;
  function startImport(id) {
    impFor = id;
    var i = localIndex(id), l = i === -1 ? null : state.local[i];
    imp = l ? { artist: l.artist, title: l.title, text: l.text } : { artist: '', title: '', text: '' };
  }
  function renderImport() {
    var editing = impFor && localIndex(impFor) !== -1;
    els.list.innerHTML = '<div class="plhead"><a class="icon" href="#/" aria-label="Torna all\'elenco">&#8592;</a>' +
      '<h2>' + (editing ? 'Modifica canzone importata' : 'Importa canzone') + '</h2></div>' +
      '<div class="importform">' +
      '<p class="muted">Apri la canzone su Ultimate Guitar (o su un altro sito), seleziona e copia il testo con gli accordi e ' +
      'incollalo qui. Artista e titolo si compilano da soli se la prima riga è tipo "Titolo Chords by Artista".</p>' +
      '<label>Artista<input id="impArtist" autocomplete="off" value="' + escapeHtml(imp.artist) + '"></label>' +
      '<label>Titolo<input id="impTitle" autocomplete="off" value="' + escapeHtml(imp.title) + '"></label>' +
      '<label>Testo e accordi<textarea id="impText" wrap="off" spellcheck="false" autocapitalize="off" ' +
      'placeholder="Incolla qui…">' + escapeHtml(imp.text) + '</textarea></label>' +
      '<p id="impInfo" class="muted" aria-live="polite"></p>' +
      '<div class="buttons"><button type="button" class="primary" id="impSave">Salva</button>' +
      '<button type="button" id="impDl">Scarica .txt</button></div></div>';
    els.count.textContent = '';
    updateImportInfo();
  }
  function updateImportInfo() {
    var info = $('impInfo');
    if (!info) return;
    var c = imp.text.trim() ? findChords(imp.text).chords : [];
    info.textContent = imp.text.trim() ? (c.length ? 'Accordi riconosciuti: ' + c.join(' ') : 'Nessun accordo riconosciuto.') : '';
  }
  els.list.addEventListener('input', function (e) {
    if (page !== 'import') return;
    if (e.target.id === 'impArtist') imp.artist = e.target.value;
    if (e.target.id === 'impTitle') imp.title = e.target.value;
    if (e.target.id === 'impText') {
      imp.text = e.target.value;
      var g = guessFromHeader(imp.text);
      if (g && !imp.title.trim() && !imp.artist.trim()) {
        imp.title = g.title; imp.artist = g.artist;
        $('impTitle').value = g.title; $('impArtist').value = g.artist;
      }
      updateImportInfo();
    }
  });
  els.list.addEventListener('paste', function (e) {
    if (page !== 'import' || e.target.id !== 'impText') return;
    setTimeout(function () {
      var ta = $('impText');
      if (!ta) return;
      var cleaned = cleanPasted(ta.value);
      if (cleaned !== ta.value) { ta.value = cleaned; }
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }, 0);
  });
  els.list.addEventListener('click', function (e) {
    if (page !== 'import') return;
    var saveBtn = e.target.closest('#impSave'), dl = e.target.closest('#impDl');
    if (!saveBtn && !dl) return;
    var artist = imp.artist.trim(), title = imp.title.trim(), text = cleanPasted(imp.text);
    if (!title || !imp.text.trim()) { $('impInfo').textContent = 'Servono almeno il titolo e il testo.'; return; }
    if (dl) { downloadTxt(artist, title, text); return; }
    var id = impFor && localIndex(impFor) !== -1 ? impFor : 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    var dup = builtDuplicate(artist, title);
    if (dup) {
      if (!window.confirm('"' + title + '" di ' + (artist || 'artista sconosciuto') + ' è già nella raccolta. Salvarla comunque come copia?')) return;
      title += ' (importata)';
    }
    var l = { id: id, artist: artist, title: title, text: text, updated: Date.now() }, i = localIndex(id);
    if (i === -1) state.local.push(l); else state.local[i] = l;
    save();
    addLocalSong(l);
    fillFolders();
    impFor = null;
    toast('Canzone salvata su questo dispositivo');
    location.replace('#/song/' + id);
  });
  $('menuImportSong').addEventListener('click', function () { els.menu.close(); location.hash = '#/importa'; });

  // ---------- Copie di sicurezza ----------
  // Su telefono la copia passa dal menu di condivisione (Drive, WhatsApp, email…),
  // altrimenti si scarica il file. Restituisce una Promise<boolean> (salvata o no).
  function exportBackup() {
    var data = JSON.stringify({ app: 'skepticowl-vault', version: 2, exported: new Date().toISOString(),
      favs: state.favs, plays: state.plays, last: state.last, settings: state.settings,
      playlists: state.playlists, local: state.local, deleted: state.deleted }, null, 1);
    var name = 'skepticowl-vault-stato-' + new Date().toISOString().slice(0, 10) + '.json';
    function done() {
      setSetting('backupAt', Date.now());
      setSetting('dirtySince', 0);
      $('backupBar').hidden = true;
      return true;
    }
    var file = null;
    try { file = new File([data], name, { type: 'application/json' }); } catch (e) { file = null; }
    if (file && isMobile() && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: "Skepticowl's song vault – copia" }).then(done, function () { return false; });
    }
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return Promise.resolve(done());
  }

  // Chiede al browser di non cancellare i dati del sito per fare spazio
  function requestPersistence() {
    if (!navigator.storage || !navigator.storage.persist) return;
    navigator.storage.persisted().then(function (p) { return p || navigator.storage.persist(); })
      .then(function (p) { storagePersistent = !!p; }).catch(function () {});
  }
  var storagePersistent = null;

  function hasPersonalData() {
    return Object.keys(state.favs).length > 0 || state.playlists.length > 0 || state.local.length > 0;
  }
  // Promemoria: dati cambiati da più di un giorno, mai salvati altrove
  function checkBackupReminder() {
    var bar = $('backupBar');
    if (!bar) return;
    var now = Date.now(), dirty = Number(setting('dirtySince', 0));
    if (!dirty && hasPersonalData() && !setting('backupAt', 0)) { setSetting('dirtySince', now); dirty = now; }
    bar.hidden = !(dirty && hasPersonalData() && !syncConnected() && now - dirty > 86400000 &&
      now > Number(setting('backupSnooze', 0)) && els.viewer.hidden);
  }
  $('backupYes').addEventListener('click', function () { exportBackup(); });
  $('backupNo').addEventListener('click', function () {
    setSetting('backupSnooze', Date.now() + 3 * 86400000);
    $('backupBar').hidden = true;
  });

  // ---------- Sincronizzazione con un Gist privato di GitHub ----------
  // Il token (solo permesso "gist") resta su questo dispositivo, in una chiave
  // separata che non finisce nelle copie esportate. Si sincronizzano preferiti,
  // playlist, canzoni importate, contatori e cancellazioni; le impostazioni
  // (tema, carattere…) restano per dispositivo.
  var SYNC_KEY = STORE_KEY + '.sync';
  var GIST_FILE = 'skepticowl-vault.json';
  function syncCfg() {
    try { return JSON.parse(localStorage.getItem(SYNC_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function setSyncCfg(c) { try { localStorage.setItem(SYNC_KEY, JSON.stringify(c)); } catch (e) { /* ignora */ } }
  function syncConnected() { return !!syncCfg().token; }
  function syncPayload() {
    return { app: 'skepticowl-vault', version: 2, favs: state.favs, plays: state.plays, last: state.last,
      playlists: state.playlists, local: state.local, deleted: state.deleted };
  }
  function syncSig() { return JSON.stringify(syncPayload()); }

  function gh(path, opts) {
    var c = syncCfg();
    opts = opts || {};
    return fetch((c.api || 'https://api.github.com') + path, {
      method: opts.method || 'GET',
      headers: { Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: 'no-store'
    }).then(function (r) {
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      return r.json();
    });
  }
  // Trova il Gist dell'app (o lo crea) e ne restituisce l'id
  function ensureGist() {
    var c = syncCfg();
    if (c.gistId) return Promise.resolve(c.gistId);
    return gh('/gists?per_page=100').then(function (list) {
      var g = (list || []).filter(function (x) { return x.files && x.files[GIST_FILE]; })[0];
      if (g) return g.id;
      return gh('/gists', { method: 'POST', body: { description: "Skepticowl's song vault – preferiti e playlist",
        public: false, files: (function () { var f = {}; f[GIST_FILE] = { content: syncSig() }; return f; })() } })
        .then(function (g2) { return g2.id; });
    }).then(function (id) { var c2 = syncCfg(); c2.gistId = id; setSyncCfg(c2); return id; });
  }
  function readGist(id) {
    return gh('/gists/' + id).then(function (g) {
      var f = g.files && g.files[GIST_FILE];
      if (!f) return null;
      if (!f.truncated) return f.content;
      return fetch(f.raw_url, { cache: 'no-store' }).then(function (r) { return r.text(); });
    }).then(function (txt) {
      if (!txt) return null;
      try { return normalizeState(JSON.parse(txt)); } catch (e) { return null; }
    });
  }

  var syncBusy = false, syncAgain = false, syncTimer = 0, syncingNow = false, lastSyncSig = null;
  function syncNow() {
    if (!syncConnected()) return Promise.resolve();
    if (syncBusy) { syncAgain = true; return Promise.resolve(); }
    syncBusy = true;
    renderSyncBox('Sincronizzazione in corso…');
    var gistId;
    return ensureGist().then(function (id) {
      gistId = id;
      return readGist(id);
    }).then(function (remote) {
      var before = syncSig(), remoteSig = remote ? JSON.stringify(normalizeForSig(remote)) : null;
      if (remote) {
        syncingNow = true;
        mergeState(state, remote);
        save();
        syncingNow = false;
        if (syncSig() !== before) refreshAfterMerge();
      }
      var mine = syncSig();
      if (remoteSig === mine) return null;
      var files = {};
      files[GIST_FILE] = { content: mine };
      return gh('/gists/' + gistId, { method: 'PATCH', body: { files: files } });
    }).then(function () {
      var c = syncCfg();
      c.lastSync = Date.now();
      delete c.lastError;
      setSyncCfg(c);
      lastSyncSig = syncSig();
      setSetting('dirtySince', 0);
      $('backupBar').hidden = true;
    }).catch(function (e) {
      syncingNow = false;
      var c = syncCfg();
      if (e.status === 404) delete c.gistId; // Gist cancellato: se ne crea un altro al prossimo giro
      c.lastError = e.status === 401 ? 'Token non valido o scaduto: creane uno nuovo e ricollega.' :
        e.status === 403 ? 'Il token non ha il permesso "gist", o GitHub ha limitato le richieste.' :
        navigator.onLine ? 'Sincronizzazione non riuscita (' + (e.status || e.message) + ').' :
        'Offline: si sincronizza appena torna la rete.';
      setSyncCfg(c);
    }).then(function () {
      syncBusy = false;
      renderSyncBox();
      if (syncAgain) { syncAgain = false; scheduleSync(1000); }
    });
  }
  // lo stesso formato di syncPayload, per confrontare remoto e locale
  function normalizeForSig(s) {
    return { app: 'skepticowl-vault', version: 2, favs: s.favs, plays: s.plays, last: s.last,
      playlists: s.playlists, local: s.local, deleted: s.deleted };
  }
  function scheduleSync(ms) {
    if (!syncConnected()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, ms || 4000);
  }
  // chiamata da save(): segna i dati da salvare e programma la sincronizzazione
  var lastImportantSig = null;
  function afterSave() {
    var imp;
    try { imp = JSON.stringify([state.favs, state.playlists, state.local]); } catch (e) { return; }
    if (lastImportantSig !== null && imp !== lastImportantSig && !syncingNow && !Number((state.settings || {}).dirtySince)) {
      state.settings.dirtySince = Date.now();
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignora */ }
    }
    lastImportantSig = imp;
    if (!syncingNow && typeof syncCfg === 'function' && syncConnected() && syncSig() !== lastSyncSig) scheduleSync();
  }

  // dopo un'unione: canzoni importate, cartelle, elenco e stella aggiornati
  // ---------- Canzoni rinominate ----------
  // songs-songHistory.json (scritto dal build) ricorda le canzoni che non ci sono
  // più: si ritrovano nella raccolta attuale per contenuto identico (hash) o per
  // stesso artista e titolo, e playlist, preferiti e contatori vengono
  // aggiornati. Quelle davvero sparite mostrano almeno il vecchio nome.
  var songHistory = {};
  function findRenamed(oldId) {
    var h = songHistory[oldId];
    if (!h) return null;
    var same = h.h ? songs.filter(function (s) { return !s.local && s.h === h.h; }) : [];
    var key = foldSearch(h.artist) + '|' + foldSearch(h.title);
    var byName = songs.filter(function (s) { return !s.local && foldSearch(s.artist) + '|' + foldSearch(s.title) === key; });
    if (same.length === 1) return same[0].id;
    if (same.length > 1) { // stesso contenuto in più file: meglio quello con lo stesso nome
      var both = same.filter(function (s) { return byName.indexOf(s) !== -1; });
      return (both[0] || same[0]).id;
    }
    return byName.length ? byName[0].id : null;
  }
  function migrateRenamed() {
    var n = 0, map = {};
    function to(id) {
      if (byId[id] || !songHistory[id]) return null;
      if (!(id in map)) map[id] = findRenamed(id);
      return map[id];
    }
    state.playlists.forEach(function (p) {
      var changed = false;
      p.songs = p.songs.map(function (id) { var nid = to(id); if (nid) { n++; changed = true; return nid; } return id; });
      if (changed) p.updated = Date.now();
    });
    ['favs', 'plays', 'last'].forEach(function (k) {
      Object.keys(state[k]).forEach(function (id) {
        var nid = to(id);
        if (!nid) return;
        // il massimo (non la somma), così rifarlo dopo una sincronizzazione non cambia nulla
        state[k][nid] = Math.max(Number(state[k][nid]) || 0, Number(state[k][id]) || 0);
        delete state[k][id];
        if (k === 'favs') { state.deleted.favs[id] = Date.now(); n++; }
      });
    });
    if (n) {
      save();
      toast(n === 1 ? 'Ritrovata una canzone rinominata nelle tue playlist o nei preferiti' :
        'Ritrovate ' + n + ' canzoni rinominate nelle tue playlist e nei preferiti');
    }
    return n;
  }
  function missingSong(id) {
    var h = songHistory[id];
    return '<a class="missing"><span class="t">' + (h ? escapeHtml(h.title) + '</span><span class="m">' +
      (h.artist ? escapeHtml(h.artist) + ' · ' : '') + 'non più nella raccolta (file: ' + escapeHtml(h.path) + ')' :
      'Canzone non trovata</span><span class="m">forse è stata rinominata') + '</span></a>';
  }

  function refreshAfterMerge() {
    if (migrateRenamed()) { /* toast già mostrato */ }
    songs.filter(function (s) { return s.local; }).forEach(function (s) {
      songs.splice(songs.indexOf(s), 1);
      delete byId[s.id];
    });
    state.local.forEach(addLocalSong);
    fillFolders();
    if (els.viewer.hidden) render(); else updateViewerStar();
  }

  function timeAgo(t) { return t ? relTime(t) : 'mai'; }
  function renderSyncBox(busyMsg) {
    var box = $('syncBox'), c = syncCfg();
    if (!box) return;
    if (!c.token) {
      box.innerHTML = (c.connectError ? '<p class="syncstate"><span class="syncerr">' + escapeHtml(c.connectError) + '</span></p>' : '') +
        '<p class="muted">Salva preferiti, playlist e canzoni importate in un <b>Gist privato</b> del tuo ' +
        'account GitHub: restano anche se il browser cancella i dati, e sono uguali su tutti i dispositivi collegati.</p>' +
        '<ol class="muted syncsteps"><li><a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=' +
        'Skepticowl%27s%20song%20vault" target="_blank" rel="noopener">Crea un token su GitHub &#8599;</a>: il permesso ' +
        '"gist" è già selezionato; scegli una scadenza lunga (o "No expiration") e premi <i>Generate token</i>.</li>' +
        '<li>Copia il token e incollalo qui sotto. Ripeti su ogni dispositivo (lo stesso token va bene).</li></ol>' +
        '<div class="synctoken"><input id="syncToken" type="password" autocomplete="off" spellcheck="false" ' +
        'placeholder="ghp_…" aria-label="Token GitHub"><button type="button" class="primary" id="syncConnect">Collega</button></div>';
      return;
    }
    box.innerHTML = '<p class="syncstate">' + (busyMsg ? escapeHtml(busyMsg) :
      (c.lastError ? '<span class="syncerr">' + escapeHtml(c.lastError) + '</span>' :
        '&#10003; Sincronizzazione attiva · ultima: ' + escapeHtml(timeAgo(c.lastSync)))) + '</p>' +
      '<div class="buttons"><button type="button" id="syncGo">Sincronizza ora</button>' +
      '<button type="button" id="syncOff">Scollega questo dispositivo</button></div>';
  }
  document.addEventListener('click', function (e) {
    if (e.target.id === 'syncConnect') {
      var tok = ($('syncToken').value || '').trim();
      if (!tok) { $('syncToken').focus(); return; }
      var c = syncCfg();
      c.token = tok; delete c.gistId; delete c.lastError; delete c.lastSync; delete c.connectError;
      setSyncCfg(c);
      syncNow().then(function () {
        var c3 = syncCfg();
        if (!c3.lastError) { toast('Sincronizzazione attiva'); return; }
        if (!c3.lastSync) { // primo collegamento fallito: si torna al campo del token, con l'errore
          setSyncCfg({ api: c3.api, connectError: c3.lastError });
          renderSyncBox();
        }
      });
    } else if (e.target.id === 'syncGo') {
      syncNow();
    } else if (e.target.id === 'syncOff') {
      if (!window.confirm('Scollegare questo dispositivo? I dati restano qui e nel Gist; il token viene tolto da questo dispositivo.')) return;
      var c2 = syncCfg();
      setSyncCfg({ api: c2.api });
      renderSyncBox();
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && syncConnected() && Date.now() - (syncCfg().lastSync || 0) > 60000) syncNow();
  });
  window.addEventListener('online', function () { if (syncConnected()) syncNow(); });

  // ---------- Avvio ----------
  function applySettings() {
    els.inText.checked = !!setting('inText', false);
    els.sort.value = setting('sort', 'artist');
    if (!els.sort.value) els.sort.value = 'artist';
    var f = setting('folder', '*');
    els.folder.value = f;
    if (els.folder.value !== f) els.folder.value = '*';
    els.favOnly.setAttribute('aria-pressed', String(!!setting('favOnly', false)));
    els.speed.value = setting('speed', 5);
    applyLayout();
    applyTheme();
  }

  // ---------- Sezioni nascoste (es. cazzate) ----------
  // Si sbloccano/ribloccano con 5 tocchi veloci sul titolo; la scelta resta
  // su questo dispositivo. Non è una protezione: i file restano pubblici.
  var hiddenSections = [];
  function isHidden(s) { return !setting('unlocked', false) && hiddenSections.indexOf(s.folder) !== -1; }
  function visibleSongs() { return songs.filter(function (s) { return !isHidden(s); }); }

  var taps = [];
  document.querySelector('#listView h1').addEventListener('click', function () {
    var now = Date.now();
    taps = taps.filter(function (t) { return now - t < 2500; });
    taps.push(now);
    if (taps.length < 5 || !hiddenSections.length) return;
    taps = [];
    var on = !setting('unlocked', false);
    setSetting('unlocked', on);
    fillFolders();
    render();
    toast(on ? '\uD83E\uDD89 Sezione segreta sbloccata' : '\uD83E\uDD89 Sezione segreta nascosta');
  });

  var toastTimer = 0;
  function toast(msg) {
    var t = $('toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'toast';
      t.className = 'toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2200);
  }

  function fillFolders() {
    var cur = els.folder.value;
    while (els.folder.options.length > 1) els.folder.remove(1);
    var seen = {};
    visibleSongs().forEach(function (s) { seen[s.folder] = (seen[s.folder] || 0) + 1; });
    Object.keys(seen).sort(function (a, b) {
      if (!a) return -1; if (!b) return 1;
      return collator.compare(a, b);
    }).forEach(function (f) {
      var o = document.createElement('option');
      o.value = f;
      o.textContent = folderLabel(f) + ' (' + seen[f] + ')';
      els.folder.appendChild(o);
    });
    // Con una sola cartella il filtro non serve
    els.folder.closest('label').hidden = Object.keys(seen).length < 2;
    els.folder.value = cur;
    if (els.folder.value !== cur) els.folder.value = '*';
  }

  fetch('songs.json', { cache: 'no-cache' }).then(function (r) {
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }).then(function (data) {
    meta = data;
    songs = data.songs || [];
    hiddenSections = data.hidden || [];
    tagNames = data.tags || [];
    songs.forEach(function (s) {
      s._key = foldSearch(s.artist + ' ' + s.title + ' ' + s.folder + ' ' + (s.tags || []).join(' '));
      s._text = ' ' + (s.text || '') + ' ';
      byId[s.id] = s;
    });
    state.local.forEach(addLocalSong);
    fillFolders();
    applySettings();
    var hist = fetch('songs-history.json', { cache: 'no-cache' }).then(function (r) {
      return r.ok ? r.json() : {};
    }).catch(function () { return {}; }).then(function (hh) { songHistory = hh || {}; migrateRenamed(); });
    return Promise.all([fetch('canzonieri.json', { cache: 'no-cache' }).then(function (r) {
      return r.ok ? r.json() : { items: [] };
    }).catch(function () { return { items: [] }; }), hist]).then(function (r) { return r[0]; });
  }).then(function (data) {
    books = (data && data.items) || [];
    books.forEach(function (b) { b._key = foldSearch(b.title); });
    document.querySelector('.tabs a[data-page="books"]').hidden = !books.length;
    render();
    updateHeadHeight();
    route();
    setupServiceWorker();
    requestPersistence();
    lastSyncSig = null;
    if (syncConnected()) syncNow();
    checkBackupReminder();
  }).catch(function () {
    els.list.innerHTML = '<p class="empty">Impossibile caricare songs.json.</p>';
    updateHeadHeight();
  });
})();
