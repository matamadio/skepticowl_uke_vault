#!/usr/bin/env node
/* Verifica trasposizione e conversione ukulele <-> chitarra delle tablature
   (tabs.js) su tutte le canzoni.

   Uso: node tools/test_tabs.js [cartella] [-v]      (-v: elenca i blocchi non
   trasposti e quelli non convertiti)

   Per ogni canzone e ogni trasposizione da -11 a +11 controlla che:
   - con 0 il testo sia identico;
   - ogni nota, riletta dal testo prodotto con le accordature scritte qui sotto,
     sia l'originale + n (più l'ottava dichiarata dall'avviso sopra il blocco);
   - rileggendo da capo il testo prodotto si ritrovino le stesse note nello
     stesso ordine (nessun numero ambiguo o attaccato a un altro);
   - le corde restino allineate: stessa crescita per tutte, battute comuni ancora
     comuni, note insieme ancora insieme, accordi sopra la stessa nota;
   - i segni (x h p ~ ...) e il resto del testo non cambino;
   - un blocco non trasposto sia identico all'originale e abbia l'avviso.
   E per ogni conversione (ukulele con Sol acuto, con Sol basso, chitarra), da -5
   a +6 semitoni:
   - blocchi per lo strumento scelto, per basso, ambigui o già scritti in due
     versioni: identici all'originale (con 0) e mai convertiti;
   - blocchi convertiti: ogni nota, riletta dal testo, è l'originale + n + le
     ottave scritte nell'avviso; il numero di note alzate è quello dell'avviso;
     le note tolte sono dichiarate, mai la più alta né una che definisce
     l'accordo; corde giuste, tutte lunghe uguali, segni e battute conservati;
   - blocchi non convertiti: identici, con l'avviso;
   - uno slide, un bend o un vibrato su una corda a vuoto si contano a parte.
   Esce con codice 1 se trova errori. */
'use strict';
var fs = require('fs');
var os = require('os');
var cp = require('child_process');
var path = require('path');
var Tabs = require('../tabs.js').Tabs;
var Reflow = require('../reflow.js').Reflow;

var args = process.argv.slice(2), verbose = args.indexOf('-v') !== -1;
var part = args.filter(function (a) { return /^--parte=/.test(a); })[0]; // usata dai processi figli
var root = args.filter(function (a) { return !/^-/.test(a); })[0] || path.join(__dirname, '..', 'songs');
var errors = [], checks = 0;
function fail(what, where, detail) { errors.push([what, where, detail || '']); }
function eq(a, b, what) { checks++; if (a !== b) fail(what, 'esempio', '\n--- atteso\n' + b + '\n--- ottenuto\n' + a); }

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce(function (acc, e) {
    var p = path.join(dir, e.name);
    if (e.isDirectory()) return acc.concat(walk(p));
    return /\.txt$/i.test(e.name) ? acc.concat([p]) : acc;
  }, []);
}

// ---------- Altezze, indipendenti da tabs.js ----------
var LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function pc(l) { return (LETTER[l.charAt(0).toUpperCase()] + (/#/.test(l) ? 1 : /.b/.test(l) ? 11 : 0)) % 12; }
var UKE = { 9: 69, 4: 64, 0: 60, 7: 67 };
// Corde a vuoto di un blocco dall'alto in basso. Ukulele: note fisse. Le altre
// accordature scendono sempre: ogni corda è la nota più vicina sotto la precedente.
function openStrings(labels, isUke, lowG) {
  if (isUke) return labels.map(function (l) { var p = UKE[pc(l)]; return p === 67 && lowG ? 55 : p; });
  var out = [], last = null;
  labels.forEach(function (l) {
    var p = pc(l) + 60;
    if (last !== null) { while (p >= last) p -= 12; while (p < last - 12) p += 12; }
    out.push(p); last = p;
  });
  return out;
}
function digits(s) { return s.replace(/\D/g, ''); }
function signs(s) { return s.replace(/[-0-9\s]/g, '').split('').sort().join(''); }

// ---------- Conversione ----------
var MODES = [{ id: 'uke', to: 'uke', lowG: false, labels: 'AECG', open: [69, 64, 60, 67] },
  { id: 'uke Sol basso', to: 'uke', lowG: true, labels: 'AECG', open: [69, 64, 60, 55] },
  { id: 'chitarra', to: 'guitar', lowG: false, labels: 'EBGDAE', open: [64, 59, 55, 50, 45, 40] }];
var CONV = /^▸ convertita da (chitarra|guitalele|ukulele)(?:, (un'ottava|due ottave) (sopra|sotto))?(?:, (\d+) not[ae] alzat[ae] di un'(?:altra )?ottava)?(, accordi semplificati)?$/;
function checkConversion(text, name, an, m, n) {
  var res = Tabs.transpose(text, n, null, { to: m.to, lowG: m.lowG }), out = res.text.split('\n'), lowFile = /\blow[ -]?g\b/i.test(text);
  var where = name + ' [' + m.id + (n ? ' ' + (n > 0 ? '+' : '') + n : '') + ']', raw = text.split('\n');
  var c = conv[m.id] = conv[m.id] || {}, z = c[n ? 'trasposte' : 'zero'] = c[n ? 'trasposte' : 'zero'] || {};
  function tally(k) { z[k] = (z[k] || 0) + 1; }
  checks++;
  if (!res.blocks.length) {
    if (res.text !== text || (n && an.blocks.length)) fail('testo cambiato senza conversioni', where);
    if (!n) an.blocks.forEach(function () { tally('dello strumento scelto o non toccati'); });
    return;
  }
  if (res.blocks.length !== an.blocks.length) { fail('blocchi persi', where); return; }
  var again = {}, still = {}; // still: righe rimaste identiche, dove sono le corde
  Tabs.analyze(res.text).blocks.forEach(function (b) { again[b.rows[0].line + '/' + b.rows[0].start] = b; });
  res.blocks.forEach(function (b) {
    var w = where + ' riga ' + (b.line + 1), id = b.tuning && b.tuning.id;
    checks++;
    if (!b.to) {
      if (!b.away) tally(b.twin ? 'gia\' scritti in due versioni' : 'dello strumento scelto o non toccati');
      else {
        tally('lasciati originali');
        if (!n) kept[m.id + ' | ' + w + (b.harmonics ? ' armonici' : b.unclear ? ' cifre ambigue' : '')] = 1;
        if (!out.some(function (l) { return /^⚠ tab per (chitarra|guitalele|ukulele), non convertita$/.test(l); })) fail('manca l\'avviso di non conversione', w);
      }
      if (n) return; // trasposti come sempre: controllati sopra
      b.lines.forEach(function (l, i) { if (!res.spans[l]) (still[l] = still[l] || []).push([b.rows[i].at, b.rows[i].end]); });
      b.rows.forEach(function (r) {
        if (!out.some(function (l) { return l.indexOf(r.label + r.sep + r.body) !== -1 || l === raw[r.line]; })) fail('blocco non convertito ma cambiato', w, r.body);
      });
      return;
    }
    if (id === m.to || !id || id === 'bass' || b.twin || !b.away) fail('blocco da non convertire', w);
    // avviso più vicino sopra il blocco (due blocchi affiancati: due avvisi)
    var k = b.out[0].line - 1, said = [];
    for (var up = 0; k >= 0 && up < 40 && !(said.length && !CONV.test(out[k])); k--, up++) if (CONV.test(out[k])) said.push(CONV.exec(out[k]));
    var raised = b.notes.filter(function (x) { return x.out && b.up[x.unit.id]; }).length, dropped = b.notes.filter(function (x) { return !x.out; }).length;
    if (!said.some(function (q) {
      var oct = q[2] ? (/due/.test(q[2]) ? 2 : 1) * (q[3] === 'sopra' ? 1 : -1) : 0;
      return oct === b.oct && Number(q[4] || 0) === raised && !!q[5] === dropped > 0;
    })) fail('avviso di conversione sbagliato', w, JSON.stringify(said));
    tally(raised && dropped ? 'con note alzate e accordi semplificati' : raised ? 'con note alzate' : dropped ? 'con accordi semplificati' : 'puliti');
    tally('convertiti');
    z.note = (z.note || 0) + b.notes.length; z.alzate = (z.alzate || 0) + raised; z.tolte = (z.tolte || 0) + dropped;
    if (raised > Math.max(0.3 * b.notes.length, Math.min(2, b.notes.length / 3))) fail('troppe note alzate', w);
    var labels = b.out.map(function (o) { return o.label.toUpperCase(); }).join(''), first = m.labels.indexOf(labels);
    if (first < 0 || (labels !== m.labels && b.rows.length > 3)) fail('corde sbagliate', w, labels);
    var open = m.open.map(function (p) { return m.to === 'uke' && p === 67 && lowFile ? 55 : p; }).slice(Math.max(0, first));
    var src = b.rows[0].label ? b.rows.map(function (r) { return r.label; }) : b.rows.length === 4 ? ['A', 'E', 'C', 'G'] : ['E', 'B', 'G', 'D', 'A', 'E'];
    var from = id === 'uke' ? openStrings(src, true, lowFile) : b.tuning.open;
    if (id !== 'uke') { // la prima corda decide l'ottava, poi si scende
      var o0 = openStrings(src, false), diff = o0[0] - from[0];
      if (diff % 12 || o0.some(function (p, i) { return p - diff !== from[i]; })) fail('accordatura letta male', w, src.join(''));
    }
    b.out.forEach(function (o, i) {
      var l = out[o.line] || '';
      if (l.substr(o.start, o.body.length) !== o.body) fail('riga non trovata nel testo', w, o.body);
      if (l.slice(0, o.start).replace(/\s+$/, '').slice(-o.label.length) !== o.label) fail('etichetta persa', w, l);
      if (o.line !== b.out[0].line + i || o.start !== b.out[0].start || o.body.length !== b.out[0].body.length) fail('corde non allineate', w, l);
    });
    var cols = {}, last = null;
    b.notes.forEach(function (x) {
      if (!x.out) return;
      checks++;
      var o = b.out[x.out.s], l = out[o.line], q = /^\d+/.exec(l.slice(x.out.col + b.shift)), fr = String(x.out.fret);
      if (!q || q[0].slice(0, fr.length) !== fr) { fail('tasto non trovato', w, l); return; }
      if (open[x.out.s] + Number(fr) !== from[x.row] + x.fret + n + 12 * (b.oct + (b.up[x.unit.id] ? 1 : 0))) fail('nota convertita sbagliata', w, src[x.row] + x.fret + ' -> ' + o.label + fr);
      if (cols[x.col] !== undefined && cols[x.col] !== x.out.col) fail('note insieme separate', w, l);
      cols[x.col] = x.out.col;
      if (last && x.col > last.col && x.out.col <= last.out.col) fail('ordine delle note cambiato', w, l);
      last = x;
      if (x.hot && !x.out.fret) z['slide, bend o vibrato a vuoto'] = (z['slide, bend o vibrato a vuoto'] || 0) + 1;
      if (x.out.fret > 12) z['note oltre il tasto 12'] = (z['note oltre il tasto 12'] || 0) + 1;
    });
    b.groups.forEach(function (g) {
      var lost = g.notes.filter(function (x) { return !x.out; }), strings = {};
      g.notes.forEach(function (x) { if (x.out) { if (strings[x.out.s]) fail('due note sulla stessa corda', w); strings[x.out.s] = 1; } });
      if (!lost.length) return;
      var pitch = g.notes.map(function (x) { return from[x.row] + x.fret; }), top = Math.max.apply(null, pitch), has = {}, had = {};
      g.notes.forEach(function (x, i) { had[pitch[i] % 12] = 1; if (x.out) has[pitch[i] % 12] = 1; });
      if (!g.notes.some(function (x, i) { return x.out && pitch[i] === top; })) fail('tolta la nota più alta', w);
      lost.forEach(function (x) {
        var p = (from[x.row] + x.fret) % 12;
        // via i raddoppi; altrimenti la quinta, o qualcosa di un accordo con più di 4 note diverse
        if (!has[p] && !(had[(p + 5) % 12] && (had[(p + 8) % 12] || had[(p + 9) % 12])) && Object.keys(had).length < 5) fail('tolta una nota che definisce l\'accordo', w, pitch.join(' ') + ' - ' + (from[x.row] + x.fret));
      });
    });
    // segni: gli stessi, senza quelli delle note tolte e senza le x in più
    var gone = b.units.filter(function (u) { return !u.notes[0].out; }).map(function (u) { return u.syms.map(function (x) { return x.text; }).join(''); }).join('');
    function clean(t) { return signs(t.replace(/[|:+!IxX\u00ad]/g, '')); }
    var a = clean(b.rows.map(function (r) { return r.body; }).join('')), z1 = clean(b.out.map(function (o) { return o.body; }).join('') + gone);
    if (a !== z1) fail('segni persi nella conversione', w, a + ' -> ' + z1);
    var bars = barsInCommon(b.rows.map(function (r) { return pad(r.start, r.body); })), after = barsInCommon(b.out.map(function (o) { return o.body; }));
    if (after < bars) fail('battute perse', w, bars + ' -> ' + after);
    var r = again[b.out[0].line + '/' + b.out[0].start];
    if (!r) { fail('blocco convertito non riconosciuto', w, b.out.map(function (o) { return o.body; }).join('\n')); return; }
    var a1 = b.notes.filter(function (x) { return x.out; }).map(function (x) { return x.out.col + b.shift + ':' + (open[x.out.s] + x.out.fret); }).sort().join(' ');
    var a2 = r.notes.map(function (x) { return x.col + ':' + (open[x.row] + x.fret); }).sort().join(' ');
    if (a1 !== a2) fail('convertito, riletto in modo diverso', w, a1 + '\n' + a2 + '\n' + b.out.map(function (o) { return o.body; }).join('\n'));
    // accordi scritti proprio sopra una nota
    var above = b.line - 1, oa = b.out[0].line - 1;
    if (above >= 0 && Reflow.classify(an.lines[above]) === 'chord' && !res.spans[oa]) {
      while (oa > 0 && Tabs.isNotice(out[oa])) oa--;
      var at = 0, re = /\S+/g, mm, nw = (out[oa] || '').match(/\S+/g) || [], i = 0;
      out[oa] = Reflow.expandTabs(out[oa] || '');
      while ((mm = re.exec(an.lines[above]))) {
        at = out[oa].indexOf(nw[i], at);
        if (cols[mm.index] !== undefined) { checks++; if (Math.abs(at - cols[mm.index] - b.shift) > 1) fail('accordo non più sopra la nota convertita', w, an.lines[above] + '\n' + out[oa]); }
        at += (nw[i++] || '').length;
      }
    }
  });
  Object.keys(still).forEach(function (l) {
    out[l] = Reflow.expandTabs(out[l]);
    res.spans[l] = still[l].sort(function (p, q) { return p[0] - q[0]; });
  });
  res.text = out.join('\n');
  var s1 = stripOld(an).split('\n'), s2 = stripTabs(res).split('\n'), d0 = 0;
  while (d0 < s1.length && s1[d0] === s2[d0]) d0++;
  if (d0 < s1.length || s2.length > s1.length) fail('testo fuori dalle tablature convertite cambiato', where, s1[d0] + ' -> ' + s2[d0]);
}

// ---------- Tutte le canzoni ----------
var allFiles = walk(root).sort(), files = part ? allFiles.filter(function (_, i) { var p = part.slice(8).split('/'); return i % p[1] === +p[0]; }) : [], how = {}, perN = {}, songs = 0, blocksTotal = 0, notesTotal = 0, why = {}, listed = {}, slow = 0, slowFile = '';
var KINDS = ['simple', 'refret', 'octave', 'none'];
KINDS.forEach(function (k) { how[k] = 0; });
var conv = {}, kept = {};
files.forEach(function (f) {
  var text = fs.readFileSync(f, 'utf8'), name = path.relative(root, f);
  var lowG = /\blow[ -]?g\b/i.test(text);
  var zero = Tabs.transpose(text, 0);
  checks++;
  if (zero.text !== text) fail('trasposizione 0 diversa', name);
  var an = Tabs.analyze(text);
  if (!an.blocks.length) {
    if (Tabs.transpose(text, 3).text !== text) fail('canzone senza tablature cambiata', name);
    return;
  }
  songs++; blocksTotal += an.blocks.length;
  an.blocks.forEach(function (b) { notesTotal += b.notes.length; });
  for (var n = -11; n <= 11; n++) {
    if (!n) continue;
    var t0 = Date.now(), res = Tabs.transpose(text, n), dt = Date.now() - t0, out = res.text.split('\n');
    if (dt > slow) { slow = dt; slowFile = name; }
    var where = name + ' ' + (n > 0 ? '+' : '') + n;
    if (res.blocks.length !== an.blocks.length) fail('blocchi persi', where);
    perN[n] = perN[n] || { simple: 0, refret: 0, octave: 0, none: 0 };
    var again = Tabs.analyze(res.text).blocks, order = res.blocks.slice(), again2 = {};
    again.forEach(function (b) { again2[b.rows[0].line + '/' + b.rows[0].start] = b; });
    order.forEach(function (b) {
      var w = where + ' riga ' + (b.line + 1);
      how[b.how]++; perN[n][b.how]++; checks++;
      if (b.how === 'none') {
        var y = b.unclear ? 'cifre attaccate ambigue' : b.harmonics ? 'armonici' : b.tuning ? 'note fuori dallo strumento' : 'accordatura ambigua';
        why[y] = (why[y] || 0) + 1;
        listed[y + ' | ' + name + ':' + (b.line + 1)] = (listed[y + ' | ' + name + ':' + (b.line + 1)] || 0) + 1;
        b.rows.forEach(function (r) {
          if (!out.some(function (l) { return l.indexOf(r.label + r.sep + r.body) !== -1; })) fail('blocco non trasposto ma cambiato', w, r.body);
        });
        if (!out.some(function (l) { return l === '⚠ tab non trasposta'; })) fail('manca l\'avviso', w);
        return;
      }
      if (b.how === 'octave') {
        var msg = b.oct > 0 ? '▲ tab un\'ottava sopra' : '▼ tab un\'ottava sotto', k = b.out[0].line - 1, up = 0, seen = false;
        for (; k >= 0 && up < 40 && !seen; k--, up++) seen = out[k] === msg;
        if (!seen) fail('manca l\'avviso di ottava', w);
      } else if (b.oct) fail('ottava non dichiarata', w);
      var labels = b.rows.map(function (r) { return r.label; }), newLabels = b.out.map(function (o) { return o.label; });
      var plain = !labels[0], isUke = b.tuning && b.tuning.id === 'uke';
      if (plain && b.rows.length === 4) { labels = isUke ? ['A', 'E', 'C', 'G'] : ['G', 'D', 'A', 'E']; newLabels = labels; }
      if (plain && b.rows.length === 6) { labels = ['E', 'B', 'G', 'D', 'A', 'E']; newLabels = labels; }
      var same = !b.tuning; // accordatura ignota: contano solo i tasti, sulla stessa corda
      var before = same ? labels.map(function () { return 0; }) : openStrings(labels, isUke, lowG);
      var after = same ? before : openStrings(newLabels, isUke, lowG);
      var wide = {}; // 12~ -> -9~: il numero può occupare la seconda delle due colonne
      b.notes.forEach(function (x) { if (x.w === 2 && x.out.fret < 10) wide[x.col] = '00'; });
      var grow = null, sg = '', sb = '', dg = 0, cols = {}, last = null;
      var ends = Math.max.apply(null, b.rows.map(function (x) { return x.end; }));
      b.out.forEach(function (o) {
        var l = out[o.line] || '';
        if (l.substr(o.start, o.body.length) !== o.body) fail('riga non trovata nel testo', w, o.body);
        if (o.label && l.slice(0, o.start).replace(/\s+$/, '').slice(-o.label.length) !== o.label) fail('etichetta persa', w, l);
        if (o.row >= 0) {
          var g = o.longer || b.rows[o.row].end !== ends ? grow : o.body.length - b.rows[o.row].body.length;
          if (grow === null) grow = g;
          if (g !== null && g !== grow) fail('corde non allineate', w, o.body);
          sg += o.body; sb += b.rows[o.row].body;
        }
        dg += digits(o.body).length;
      });
      // stesse lunghezze anche per le corde aggiunte, stesse battute in comune
      if (signs(sg.replace(/[|:+!I]/g, '')).length > signs(sb.replace(/[|:+!I]/g, '')).length) fail('segni in più', w);
      var allNew = b.out.map(function (o) { return o.body; }).join(''), allOld = b.rows.map(function (r) { return r.body; }).join('');
      if (signs(allNew.replace(/[|:+!I]/g, '')) !== signs(allOld.replace(/[|:+!I]/g, ''))) fail('segni persi', w, signs(allOld) + ' -> ' + signs(allNew));
      if (barsInCommon(b.rows.map(function (r) { return pad(r.start, r.body); })) !== barsInCommon(b.out.filter(function (o) { return o.row >= 0; }).map(function (o) { return pad(o.start, o.body); }))) fail('battute non allineate', w, b.out.map(function (o) { return o.body; }).join('\n'));
      var want = 0, extraDigits = digits(allOld).length - b.notes.reduce(function (a, x) { return a + x.w; }, 0);
      b.notes.forEach(function (x) {
        checks++;
        var o = b.out[x.out.s], l = out[o.line], c = x.out.col + b.shift, m = /^\d+/.exec(l.slice(c)), fr = String(x.out.fret);
        if (!m || m[0].slice(0, fr.length) !== fr) { fail('tasto non trovato', w, l); return; }
        want += fr.length;
        if (after[x.out.s] + Number(fr) !== before[x.row] + x.fret + n + 12 * b.oct) {
          fail('nota sbagliata', w, b.rows[x.row].label + x.fret + ' -> ' + o.label + fr);
        }
        if (same && x.out.s !== x.row) fail('corda cambiata con accordatura ignota', w);
        if (cols[x.col] !== undefined && cols[x.col] !== x.out.col) fail('note insieme separate', w, l);
        cols[x.col] = x.out.col;
        if (last && x.col > last.col && x.out.col <= last.out.col) fail('ordine delle note cambiato', w, l);
        last = x;
      });
      if (dg !== want + extraDigits) fail('numeri in più o in meno', w, allNew);
      b.units.forEach(function (u) {
        u.notes.forEach(function (x) { if (x.out.s !== u.notes[0].out.s) fail('note legate su corde diverse', w); });
      });
      // rilettura da capo
      var r = again2[b.out[0].line + '/' + b.out[0].start];
      if (!r) { fail('blocco non più riconosciuto', w, b.out.map(function (o) { return o.body; }).join('\n')); return; }
      var a1 = b.notes.map(function (x) { return x.out.col + b.shift + ':' + (after[x.out.s] + x.out.fret); }).sort().join(' ');
      var a2 = r.notes.map(function (x) { return x.col + ':' + (after[x.row] + x.fret); }).sort().join(' ');
      if (a1 !== a2) fail('riletto in modo diverso', w, a1 + '\n' + a2 + '\n' + b.out.map(function (o) { return o.body; }).join('\n'));
      // accordi scritti proprio sopra una nota
      var above = b.line - 1, oa = b.out[0].line - 1;
      if (above >= 0 && Reflow.classify(an.lines[above]) === 'chord' && !b.shift && !res.spans[oa] && !/Riff|\t/.test(out[oa] || '')) {
        while (oa > 0 && Tabs.isNotice(out[oa])) oa--;
        var re = /\S+/g, mm, words = [], nw = (out[oa] || '').match(/\S+/g) || [];
        while ((mm = re.exec(an.lines[above]))) words.push([mm.index, mm[0]]);
        var at = 0;
        words.forEach(function (q, i) {
          at = (out[oa] || '').indexOf(nw[i], at);
          if (cols[q[0]] !== undefined) { checks++; if (at !== cols[q[0]] && !(at === cols[q[0]] - 1 && /^\d\d/.test(wide[q[0]]))) fail('accordo non più sopra la nota', w, an.lines[above] + '\n' + out[oa]); }
          at += (nw[i] || '').length;
        });
      }
    });
    // accordi più lunghi sulla stessa riga di una corda ([C]know A|-2-0-|): le
    // corde del blocco devono comunque cominciare tutte nella stessa colonna
    var longer = Tabs.transpose(text, n, function (line, spans) {
      var s = 0, p = [];
      spans.concat([[line.length, 0]]).forEach(function (x) { p.push(line.slice(s, x[0]).replace(/([A-G])(?=\]|\s)/g, '$1#')); s = x[1]; });
      return p;
    }), lout = longer.text.split('\n');
    longer.blocks.forEach(function (b) {
      checks++;
      b.out.forEach(function (o) {
        var shift = o.row < 0 ? b.rows[0].start : b.rows[o.row].start;
        if (o.start - shift !== b.shift || lout[o.line].substr(o.start, o.body.length) !== o.body) fail('corda spostata dagli accordi della riga', where, lout[o.line]);
      });
    });
    // il testo fuori dalle tablature non cambia (a parte gli spazi)
    var rest = out.filter(function (l) { return !Tabs.isNotice(l); });
    if (stripTabs(res, rest.length ? res.text : '') !== stripOld(an)) fail('testo fuori dalle tablature cambiato', where);
  }
  MODES.forEach(function (m) { for (var n = -5; n <= 6; n++) checkConversion(text, name, an, m, n); });
});
function pad(start, body) { return new Array(start + 1).join('\u0001') + body; }
function barsInCommon(rows) {
  var c = 0, L = Math.min.apply(null, rows.map(function (r) { return r.length; }));
  for (var i = 0; i < L; i++) if (rows.every(function (r) { return r.charAt(i) === '|'; })) c++;
  return c;
}
function cut(line, spans) {
  var s = '', last = 0;
  spans.forEach(function (x) { s += line.slice(last, x[0]); last = x[1]; });
  return s + line.slice(last);
}
function stripTabs(res) {
  return res.text.split('\n').map(function (l, i) {
    return Tabs.isNotice(l) ? '' : (res.spans[i] ? cut(l, res.spans[i]) : l).replace(/\s+/g, '');
  }).filter(Boolean).join('\n');
}
function stripOld(an) {
  var sp = {};
  an.blocks.forEach(function (b) { b.rows.forEach(function (r) { (sp[r.line] = sp[r.line] || []).push([r.at, r.end]); }); });
  return an.lines.map(function (l, i) {
    return (sp[i] ? cut(l, sp[i].sort(function (a, b) { return a[0] - b[0]; })) : l).replace(/\s+/g, '');
  }).filter(Boolean).join('\n');
}

// Il lavoro è diviso tra più processi: ognuno fa una parte dei file e stampa i conteggi
var sums = { how: how, perN: perN, why: why, listed: listed, conv: conv, kept: kept };
if (part) {
  process.stdout.write(JSON.stringify({ sums: sums, songs: songs, blocks: blocksTotal, notes: notesTotal, checks: checks, slow: slow, slowFile: slowFile, errors: errors }));
  return;
}
function add(a, b) {
  Object.keys(b).forEach(function (k) {
    if (typeof b[k] === 'object') add(a[k] = a[k] || {}, b[k]); else a[k] = (a[k] || 0) + b[k];
  });
}

// ---------- Esempi ----------
function T(lines, n) { return Tabs.transpose(lines.join('\n'), n).text; }
eq(T(['A|--7-9--|', 'E|-----9--|'], 1), ['A|--8-10-|', 'E|-----10-|'].join('\n'), '9 -> 10 assorbe il trattino');
eq(T(['C    D', 'A|-9-9-|', 'E|-9-9-|'], 1), ['C     D', 'A|-10-10|', 'E|-10-10|'].join('\n'), '9 -> 10 allarga tutte le righe');
eq(T(['A|-12h10-10-|'], -1), 'A|-11h9--9--|', '10 -> 9 lascia le colonne');
eq(T(['A|-777-|'], 2), 'A|-999-|', 'terzina attaccata');
eq(T(['A|-777-|'], 3), 'A|-10-10-10|', 'terzina a due cifre');
eq(T(['A|-00-|'], 1), 'A|-1-1-|', '00 non diventa 11');
eq(T(['A|-0-2-|', 'E|-----|', 'C|-----|', 'G|-----|'], -1), ['A|---1-|', 'E|-4---|', 'C|-----|', 'G|-----|'].join('\n'), 'riditeggiatura');
eq(T(['A|-0-|'], -3), ['A|---|', 'E|-2-|'].join('\n'), 'corda aggiunta');
eq(T(['C|-0-2-|'], -1).split('\n')[0], '▲ tab un\'ottava sopra', 'ottava dichiarata');
eq(T(['Harmonics', 'A|-12-|'], 2), ['Harmonics', '⚠ tab non trasposta', 'A|-12-|'].join('\n'), 'armonici');
eq(T(['A|-<12>-|'], 2), ['⚠ tab non trasposta', 'A|-<12>-|'].join('\n'), 'armonici <12>');
eq(T(['Gadd9: 2232', '-------------', 'tel 0-1'], 2), ['Gadd9: 2232', '-------------', 'tel 0-1'].join('\n'), 'diteggiature e separatori');

// slide, bend e vibrato: mai su una corda a vuoto, se c'è un altro modo
eq(T(['A|-3-5~-|', 'E|------|', 'C|------|', 'G|------|'], -5), ['A|------|', 'E|-3-5~-|', 'C|------|', 'G|------|'].join('\n').replace(/------\|/g, '------|'), 'il vibrato non finisce a vuoto');
function C(lines, to, n, lowG) { return Tabs.transpose(lines.join('\n'), n || 0, null, { to: to, lowG: lowG }).text.split('\n'); }
var RIFF = ['E|------------------|---------------|-----------------|---------------|',
  'B|------------------|---------------|-----------------|---------------|',
  'G|-------0-2-0------|-0-5-3-----0---|--------1-0------|---2-0-----2---|',
  'D|-0-0-3-------3----|---------------|----0-3-----3----|-2-------------|',
  'A|---------------3--|---------------|1-1-----------0--|---------------|',
  'E|------------------|---------------|-----------------|---------------|'];
eq(C(RIFF, 'uke').join('\n'), ['▸ convertita da chitarra, un\'ottava sopra, 3 note alzate di un\'altra ottava',
  'A|---------0--------|---3-1---------|1-1-----------0--|---0-------0---|',
  'E|-----1-3---3-1----|-3---------3---|------1-4-3-1----|-0---3---------|',
  'C|-2-2-----------0--|---------------|----2------------|---------------|',
  'G|------------------|---------------|-----------------|---------------|'].join('\n'), 'riff da chitarra a ukulele');
eq(C(RIFF, 'guitar').join('\n'), RIFF.join('\n'), 'gia\' per chitarra');
eq(C(['A|-0-3-|', 'E|-----|', 'C|-----|', 'G|-----|'], 'guitar').join('\n'), ['▸ convertita da ukulele', 'e|-5-8-|', 'B|-----|', 'G|-----|', 'D|-----|', 'A|-----|', 'E|-----|'].join('\n'), 'da ukulele a chitarra');
eq(C(['G|-0-2-|', 'D|-----|', 'A|-----|', 'E|-----|'], 'uke').join('\n'), ['G|-0-2-|', 'D|-----|', 'A|-----|', 'E|-----|'].join('\n'), 'il basso resta com\'e\'');
// due versioni scritte a mano, in tonalità diverse: nessuna si converte
var BOTH = ['Riff uke', 'A|-7-4---4------|', 'E|-----7---7-4--|', 'C|--------------|', 'G|--------------|', '', 'Riff guitar',
  'e|-12-9----9------|', 'B|------12---12-9-|', 'G|---------------|', 'D|---------------|'];
['uke', 'guitar'].forEach(function (to) { eq(C(BOTH, to).join('\n'), BOTH.join('\n'), 'due versioni gia\' scritte'); });
// blocchi affiancati: le corde in più stanno accanto a quelle dell'altro blocco
eq(C(['A|-0-|   e|-0-1-3-|', 'E|---|   B|-------|', 'C|---|   G|-------|', 'G|---|   D|-------|', '         A|-------|', '         E|-------|'], 'guitar').join('\n'),
  ['▸ convertita da ukulele', 'e|-5-|   e|-0-1-3-|', 'B|---|   B|-------|', 'G|---|   G|-------|', 'D|---|   D|-------|', 'A|---|   A|-------|', 'E|---|   E|-------|'].join('\n'), 'blocchi affiancati');
// difetti noti della trasposizione
function song(name) { var f = path.join(__dirname, '..', 'songs', name + '.txt'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; }
var straw = song('Beatles - Strawberry fields forever (C)'), monkeys = song('Arctic Monkeys - Do I wanna know');
if (straw) { checks++; if (Tabs.transpose(straw, -2).text.indexOf('\nA---6-5-') < 0) fail('Strawberry fields -2: 7 5 deve restare sulla corda di La', 'esempio'); }
if (monkeys) {
  checks += 2;
  var mk = Tabs.transpose(monkeys, -3).text;
  if (mk.indexOf('\nG|------0--------2/4-2~-----0-2/4--2~---/4-------|') < 0) fail('Do I wanna know -3: lo slide finale va al tasto 4 della corda di Sol', 'esempio');
  if (/[\/\\]0(?!\d)|(?:^|[^\d])0~/m.test(mk.replace(/^(?![A-Ga-g]\|).*$/gm, ''))) fail('Do I wanna know -3: slide o vibrato a vuoto', 'esempio');
}

var workers = Math.min(8, Math.max(1, os.cpus().length)), left = workers;
for (var w0 = 0; w0 < workers; w0++) {
  cp.execFile(process.execPath, [__filename, root, '--parte=' + w0 + '/' + workers], { maxBuffer: 1 << 28 }, function (err, stdout, stderr) {
    if (err) { console.log(stderr || String(err)); process.exit(1); }
    var r = JSON.parse(stdout);
    add(sums, r.sums);
    songs += r.songs; blocksTotal += r.blocks; notesTotal += r.notes; checks += r.checks;
    if (r.slow > slow) { slow = r.slow; slowFile = r.slowFile; }
    errors = errors.concat(r.errors);
    if (!--left) report();
  });
}

// ---------- Riepilogo ----------
function report() {
  var all = KINDS.reduce(function (a, k) { return a + how[k]; }, 0);
  function pct(x) { return all ? (100 * x / all).toFixed(1) + '%' : '-'; }
  console.log(allFiles.length + ' file, ' + songs + ' con tablature, ' + blocksTotal + ' blocchi, ' + notesTotal + ' note; ' + checks + ' controlli');
  console.log('Blocchi x trasposizioni (-11..+11): ' + all);
  console.log('  spostati semplicemente ' + how.simple + ' (' + pct(how.simple) + '), riditeggiati ' + how.refret + ' (' + pct(how.refret) +
    '), spostati di un\'ottava ' + how.octave + ' (' + pct(how.octave) + '), non trasposti ' + how.none + ' (' + pct(how.none) + ')');
  var inApp = KINDS.map(function (k) { var t = 0; for (var i = -5; i <= 6; i++) if (i && perN[i]) t += perN[i][k]; return t; });
  console.log('  solo nell\'app (-5..+6): ' + inApp.join(' / ') + ' su ' + inApp.reduce(function (a, b) { return a + b; }, 0));
  Object.keys(why).sort().forEach(function (k) { console.log('  non trasposti, ' + k + ': ' + why[k]); });
  for (var q = -11; q <= 11; q++) if (q && perN[q]) {
    console.log('  ' + (q > 0 ? '+' : '') + q + ': ' + KINDS.map(function (k) { return perN[q][k]; }).join(' / '));
  }
  MODES.forEach(function (m) {
    var c = conv[m.id] || {};
    console.log('Conversione per ' + m.id + ':');
    ['zero', 'trasposte'].forEach(function (k) {
      if (c[k]) console.log('  ' + (k === 'zero' ? 'tonalità originale' : 'da -5 a +6') + ': ' + Object.keys(c[k]).sort().map(function (q) { return q + ' ' + c[k][q]; }).join(', '));
    });
  });
  if (verbose) Object.keys(kept).sort().forEach(function (k) { console.log('  non convertito: ' + k); });
  console.log('Più lenta: ' + slow + ' ms (' + slowFile + ')');
  if (verbose) Object.keys(listed).sort().forEach(function (k) { console.log('  ' + listed[k] + 'x ' + k); });
  var kinds = {};
  errors.forEach(function (e) { kinds[e[0]] = (kinds[e[0]] || 0) + 1; });
  console.log('errori ' + errors.length + (errors.length ? ' ' + JSON.stringify(kinds) : ''));
  var shown = {};
  errors.forEach(function (e) { shown[e[0]] = (shown[e[0]] || 0) + 1; if (shown[e[0]] <= 4) console.log('  ' + e.join(' | ')); });
  process.exit(errors.length ? 1 : 0);
}
