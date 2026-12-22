#!/usr/bin/env node
/* Verifica la trasposizione delle tablature (tabs.js) su tutte le canzoni.

   Uso: node tools/test_tabs.js [cartella] [-v]      (-v: elenca i blocchi non trasposti)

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

// ---------- Tutte le canzoni ----------
var allFiles = walk(root).sort(), files = part ? allFiles.filter(function (_, i) { var p = part.slice(8).split('/'); return i % p[1] === +p[0]; }) : [], how = {}, perN = {}, songs = 0, blocksTotal = 0, notesTotal = 0, why = {}, listed = {}, slow = 0, slowFile = '';
var KINDS = ['simple', 'refret', 'octave', 'none'];
KINDS.forEach(function (k) { how[k] = 0; });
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
var sums = { how: how, perN: perN, why: why, listed: listed };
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
eq(T(['A|-0-2-|', 'E|-----|', 'C|-----|', 'G|-----|'], -1), ['A|---1-|', 'E|-----|', 'C|-----|', 'G|-1---|'].join('\n'), 'riditeggiatura');
eq(T(['A|-0-|'], -3), ['A|---|', 'E|-2-|'].join('\n'), 'corda aggiunta');
eq(T(['C|-0-2-|'], -1).split('\n')[0], '▲ tab un\'ottava sopra', 'ottava dichiarata');
eq(T(['Harmonics', 'A|-12-|'], 2), ['Harmonics', '⚠ tab non trasposta', 'A|-12-|'].join('\n'), 'armonici');
eq(T(['A|-<12>-|'], 2), ['⚠ tab non trasposta', 'A|-<12>-|'].join('\n'), 'armonici <12>');
eq(T(['Gadd9: 2232', '-------------', 'tel 0-1'], 2), ['Gadd9: 2232', '-------------', 'tel 0-1'].join('\n'), 'diteggiature e separatori');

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
  console.log('Più lenta: ' + slow + ' ms (' + slowFile + ')');
  if (verbose) Object.keys(listed).sort().forEach(function (k) { console.log('  ' + listed[k] + 'x ' + k); });
  var kinds = {};
  errors.forEach(function (e) { kinds[e[0]] = (kinds[e[0]] || 0) + 1; });
  console.log('errori ' + errors.length + (errors.length ? ' ' + JSON.stringify(kinds) : ''));
  var shown = {};
  errors.forEach(function (e) { shown[e[0]] = (shown[e[0]] || 0) + 1; if (shown[e[0]] <= 4) console.log('  ' + e.join(' | ')); });
  process.exit(errors.length ? 1 : 0);
}
