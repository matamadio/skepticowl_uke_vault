/* Trasposizione delle tablature ASCII: solo testo, niente DOM.

   Tabs.transpose(testo, n) sposta di n semitoni ogni blocco di tablatura:
   1. tutti i tasti + n sulla stessa corda, se restano suonabili;
   2. altrimenti stesse altezze su altre corde (programmazione dinamica: pochi
      salti di mano, poca estensione, note legate sulla stessa corda; per
      l'ukulele, se serve, si aggiunge la riga di una corda che manca);
   3. altrimenti tutto il blocco un'ottava sopra o sotto, con un avviso;
   4. altrimenti il blocco resta com'è, con un avviso.
   Quando un numero prende una cifra in più mangia un trattino; se non c'è
   posto si allarga la stessa colonna in tutte le corde e nelle righe di
   accordi o testo attaccate al blocco. */
(function (root) {
  'use strict';
  var Reflow = root.Reflow || (typeof require === 'function' ? require('./reflow.js').Reflow : null);

  // ---------- Accordature (dalla riga in alto a quella in basso, note MIDI) ----------
  var PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  var TUNINGS = [
    { id: 'uke', open: [69, 64, 60, 67] },                    // A E C G, Sol rientrante
    { id: 'bass', open: [43, 38, 33, 28] },
    { id: 'guitar', open: [64, 59, 55, 50, 45, 40] },
    { id: 'guitar', open: [64, 59, 55, 50, 45, 38] },         // Re basso
    { id: 'guitar', open: [63, 58, 54, 49, 44, 39] },         // mezzo tono sotto
    { id: 'guitar', open: [62, 57, 53, 48, 43, 38] },         // un tono sotto
    { id: 'guitar', open: [59, 54, 50, 45, 40, 35] },         // una quarta sotto
    { id: 'guitar', open: [69, 64, 60, 55, 50, 45] }          // guitalele: A E C G D A
  ];
  var MAXFRET = { uke: 15, guitar: 19, bass: 19 };
  var NOTE_UP = '▲ tab un\'ottava sopra', NOTE_DOWN = '▼ tab un\'ottava sotto', NOTE_NO = '⚠ tab non trasposta';
  var NOTICE = /^(?:▲ tab un'ottava sopra|▼ tab un'ottava sotto|⚠ tab non trasposta)$/;

  function pc(label) {
    return (PC[label.charAt(0).toLowerCase()] + (label.charAt(1) === '#' ? 1 : label.charAt(1) === 'b' ? 11 : 0)) % 12;
  }
  // Posizione delle etichette in un'accordatura: righe vicine, nello stesso ordine
  function matchAt(pcs, open) {
    for (var s = 0; s + pcs.length <= open.length; s++) {
      var ok = true;
      for (var i = 0; i < pcs.length; i++) if (open[s + i] % 12 !== pcs[i]) { ok = false; break; }
      if (ok) return s;
    }
    return -1;
  }
  function findTuning(labels, only) {
    var pcs = labels.map(pc);
    if (pcs.some(isNaN)) return null;
    for (var t = 0; t < TUNINGS.length; t++) {
      if (only && TUNINGS[t].id !== only) continue;
      var s = matchAt(pcs, TUNINGS[t].open);
      if (s >= 0) return { id: TUNINGS[t].id, open: TUNINGS[t].open.slice(s, s + pcs.length), first: s, full: pcs.length === TUNINGS[t].open.length };
    }
    return null;
  }

  // ---------- Riconoscimento ----------
  // Un segmento è il pezzo di riga di una corda: "A|--3-2--|", anche in coda a
  // un verso ("I don't know A|-2-0-|") o accanto a un'altra tablatura.
  var BODY = '[-|:+*!0-9fhpbrstvkxXHPBRSTV~\\/\\\\().^<>=_,½\\u00ad]';
  var SEG = new RegExp('(^|[a-z]\\d(?=---)|[\\s(]|x(?=[A-G]\\|))(?:([A-Ga-g][#b]?)( ?)(?=[-|:+!]))?((?:[-|:+!0-9]|I(?=-))(?:' + BODY + '| (?=[-|]|\\d\\d?(?:-| \\d\\d?-)))*)', 'g');
  function count(s, re) { return (s.match(re) || []).length; }

  function segments(line) {
    var out = [], m;
    if (!/[-]/.test(line)) return out;
    SEG.lastIndex = 0;
    while ((m = SEG.exec(line))) {
      if (!m[0].length) { SEG.lastIndex++; continue; }
      var label = m[2] || '', at = m.index + m[1].length, start = at + label.length + (m[3] || '').length;
      var body = m[4], next = m.index + m[0].length;
      // "|x4", "|(x2)", "--x2" in fondo: ripetizioni, non note
      body = body.replace(/([-|])[ (]*[xX]\d+\)?$/, '$1').replace(/([|])[ (]*\d+[xX]\)?$/, '$1').replace(/\s+$/, '');
      // un segmento si attacca a una parola ("---Kenzie"): non è una corda
      var glued = next < line.length && !/[\s]/.test(line.charAt(next)) && !/\|$/.test(body);
      SEG.lastIndex = Math.max(m.index + 1, next);
      if (glued && !(label && /^\|/.test(body) && body.length > 5)) continue;
      var weak = false, dashes = count(body, /-/g), letters = count(body, /[a-zA-Z]/g);
      if (label) {
        if (!dashes || /^:\d/.test(body)) continue;
        if (/^[-+]/.test(body) && !/^[-+]\|/.test(body) && (body.length < 5 || dashes < 3)) continue; // "G-D", "C-7"
      } else if (/^\|-*$/.test(body) && body.length > 1 && body.length < 5) { weak = true; } else if (body.length < 5 || (dashes < 0.3 * body.length || letters > 0.4 * body.length) && !(/^\|.*\d.*-.*\|$/.test(body) && dashes >= 0.05 * body.length)) continue;
      out.push({ at: at, label: label, sep: m[3] || '', start: start, end: start + body.length, body: body, weak: weak });
    }
    return out;
  }

  // Righe consecutive con segmenti nella stessa colonna -> blocchi
  function detect(lines) {
    var open = [], blocks = [];
    lines.forEach(function (line, i) {
      var segs = segments(line), next = [];
      segs.forEach(function (s) {
        s.line = i;
        var hit = null;
        open.forEach(function (b) {
          var l = b.rows[b.rows.length - 1];
          if (hit || l.line !== i - 1 || !!l.label !== !!s.label) return;
          if (Math.abs(l.at - s.at) <= 1 || l.start === s.start) hit = b;
        });
        // "|-": una corda lasciata a metà, solo sotto altre corde
        if (s.weak && !hit) return;
        if (hit) hit.rows.push(s);
        else { hit = { rows: [s] }; blocks.push(hit); }
        next.push(hit);
      });
      open = next;
    });
    var out = [];
    blocks.forEach(function (b) { splitSystems(b.rows).forEach(function (rows) { out.push({ rows: rows }); }); });
    return out;
  }
  // Più sistemi uno sotto l'altro senza riga vuota (A E C G A E C G) -> uno per volta
  function splitSystems(rows) {
    var out = [];
    if (!rows[0].label) {
      // un separatore (-----) attaccato non è una corda
      var size = rows.length === 8 ? 4 : rows.length === 12 ? 6 : rows.length;
      for (var i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
      return out;
    }
    var labels = rows.map(function (r) { return r.label; });
    if (findTuning(labels) || rows.length <= 4) {
      if (rows.length > 1 && rows.every(function (r) { return r.label === rows[0].label; })) return rows.map(function (r) { return [r]; });
      return [rows];
    }
    var k = 0;
    while (k < rows.length) {
      var best = 0;
      TUNINGS.forEach(function (t) {
        var L = t.open.length;
        if (k + L <= rows.length && L > best && matchAt(labels.slice(k, k + L).map(pc), t.open) === 0) best = L;
      });
      if (!best) return [rows]; // corde in più o etichette strane: un blocco solo, ambiguo
      out.push(rows.slice(k, k + best));
      k += best;
    }
    return out;
  }

  // ---------- Note di un blocco ----------
  function sum(a) { return a.reduce(function (x, y) { return x + y; }, 0); }
  function splits(s) { // tutti i modi di leggere una sequenza di cifre
    if (!s) return [[]];
    var out = splits(s.slice(1)).map(function (r) { return [s.charAt(0)].concat(r); });
    if (s.length > 1 && s.charAt(0) !== '0' && Number(s.slice(0, 2)) >= 10 && Number(s.slice(0, 2)) <= 24) {
      out = out.concat(splits(s.slice(2)).map(function (r) { return [s.slice(0, 2)].concat(r); }));
    }
    return out;
  }

  // Cifre attaccate: "555" sono tre note, "1212" due, "11" di solito un tasto
  // solo. Decide la vicinanza ai tasti sicuri intorno; nel dubbio null.
  // around = tasti vicini: {prev, next} sulla stessa corda (più letture se
  // sono dubbi), oppure le note più vicine del blocco
  function readRun(run, around, packed, high) {
    var v = Number(run), prev = around.prev, next = around.next;
    if (run.length === 1) return [run];
    if (run.length === 2) {
      if (run.charAt(0) === '0' || v > 24) return run.split('');
      var one = Math.min(near(v, prev), near(v, next));
      var two = around.both && prev.indexOf(0) === -1 && next.indexOf(0) === -1 ? near(Number(run.charAt(0)), prev) + near(Number(run.charAt(1)), next) : 9;
      if (v >= 20) return high ? [run] : run.split('');
      return packed && two <= 2 && one >= 6 ? run.split('') : [run];
    }
    // una lunga fila della stessa cifra
    if (run.length > 14) return /^(\d)\1*$/.test(run) && run.charAt(0) !== '1' && run.charAt(0) !== '2' ? run.split('') : null;
    var cand = splits(run).filter(function (r) {
      return high || !r.some(function (x) { return Number(x) >= 20; });
    }).map(function (r) {
      var f = r.map(Number), cost = near(f[0], prev) + near(f[f.length - 1], next);
      for (var i = 1; i < f.length; i++) cost += Math.abs(f[i] - f[i - 1]);
      return { r: r, cost: cost };
    }).sort(function (a, b) { return a.cost - b.cost; });
    if (cand.length > 1 && cand[1].cost - cand[0].cost < 3) return null;
    return cand[0].r;
  }
  function near(f, vals) {
    if (!vals.length) return 0;
    return Math.min.apply(null, vals.map(function (x) { return Math.abs(x - f); }));
  }

  // Ogni riga diventa: note (colonna, tasto), segni attaccati alle note, e
  // cose ferme (battute, x, ripetizioni). Note legate = una sola unità.
  var LINK = /[hpbrstHPBRST\/\\^~]/;
  function parse(block) {
    var rows = block.rows, runs = [], i;
    block.notes = []; block.units = []; block.fixed = rows.map(function () { return []; });
    block.unclear = false; block.harmonics = false;
    rows.forEach(function (row, r) {
      var re = /\d+/g, m;
      if (/<\s*\d+\s*>/.test(row.body)) block.harmonics = true;
      while ((m = re.exec(row.body))) {
        // |x2| o (x4) dentro il rigo
        if (/[|( ][xX]$/.test(row.body.slice(0, m.index))) continue;
        runs.push({ row: r, col: row.start + m.index, s: m[0] });
      }
    });
    var packed = runs.some(function (q) { return q.s.length > 2 || (q.s.length === 2 && (q.s.charAt(0) === '0' || Number(q.s) > 24)); });
    // tasti dal 20 al 24: solo se il blocco è davvero in alto sul manico (altri
    // tasti 13-19, o nessuna cifra singola) o è per chitarra o basso; "22" su un
    // ukulele sono due note
    var t = findTuning(rows.map(function (q) { return q.label || 'x'; }));
    var high = !packed && ((t ? t.id !== 'uke' : !rows[0].label && rows.length === 6) ||
      runs.some(function (q) { return /^1[3-9]$/.test(q.s); }) || !runs.some(function (q) { return q.s.length === 1; }));
    function values(q, last) {
      if (!q) return [];
      var one = Number(last ? q.s.slice(-1) : q.s.charAt(0)), two = Number(last ? q.s.slice(-2) : q.s.slice(0, 2));
      return q.s.length > 1 && two >= 10 && two < (high ? 25 : 20) ? [two].concat(packed ? [one] : []) : [one];
    }
    function around(q) {
      var row = runs.filter(function (x) { return x.row === q.row; }), k = row.indexOf(q);
      var prev = values(row[k - 1], true), next = values(row[k + 1], false), both = prev.length > 0 && next.length > 0;
      if (!prev.length && !next.length) {
        var other = runs.filter(function (x) { return x !== q; }).sort(function (a, b) { return Math.abs(a.col - q.col) - Math.abs(b.col - q.col); })[0];
        prev = values(other, true);
      }
      return { prev: prev.length ? prev : next, next: next.length ? next : prev, both: both };
    }
    runs.forEach(function (q) {
      var toks = readRun(q.s, around(q), packed, high), col = q.col;
      if (!toks) { block.unclear = true; toks = q.s.split(''); }
      toks.forEach(function (t, k) {
        block.notes.push({ row: q.row, col: col, w: t.length, fret: Number(t), run: q });
        col += t.length;
      });
    });
    block.notes.sort(function (a, b) { return a.col - b.col || a.row - b.row; });
    block.notes.forEach(function (n, k) { n.i = k; });

    rows.forEach(function (row, r) {
      var notes = block.notes.filter(function (n) { return n.row === r; }), unit = null;
      function sym(c) { return row.body.charAt(c - row.start); }
      function free(ch) { return ch && /[^-|:+!I\sxX0-9]/.test(ch); }
      var used = {};
      notes.forEach(function (n, k) {
        for (var c = n.col; c < n.col + n.w; c++) used[c] = 1;
        var prev = notes[k - 1], gap = prev ? row.body.slice(prev.col + prev.w - row.start, n.col - row.start) : '';
        var linked = prev && gap && gap.length <= 4 && LINK.test(gap) && !/[|xX\s]/.test(gap) && !/^~+-/.test(gap) && !/^\)?-*\($/.test(gap);
        if (!linked) { unit = { id: block.units.length, row: r, notes: [], syms: [], start: n.col, end: n.col }; block.units.push(unit); }
        unit.notes.push(n);
        n.unit = unit;
        if (linked) {
          for (c = prev.col + prev.w; c < n.col; c++) if (sym(c) !== '-') { unit.syms.push({ col: c, text: sym(c) }); used[c] = 1; }
        } else {
          for (c = n.col - 1; c >= row.start && !used[c] && free(sym(c)); c--) {
            if (sym(c) === '*' && /[|:]/.test(sym(c - 1))) break;
            if (sym(c) === ')') break;
            unit.syms.push({ col: c, text: sym(c) }); used[c] = 1; unit.start = c;
          }
        }
        var stop = notes[k + 1] ? notes[k + 1].col : row.end;
        for (c = n.col + n.w; c < stop && free(sym(c)); c++) {
          if (sym(c) === '*' && /[|:]/.test(sym(c + 1))) break;
          if (/[(<]/.test(sym(c))) break;
          if (sym(c) === '/' || sym(c) === '\\' || !used[c]) { unit.syms.push({ col: c, text: sym(c) }); used[c] = 1; }
        }
        unit.end = Math.max(unit.end, c - 1, n.col + n.w - 1);
      });
      for (i = row.start; i < row.end; i++) if (!used[i] && sym(i) !== '-') block.fixed[r].push({ col: i, text: sym(i), bar: /[|:+!I\s]/.test(sym(i)) });
    });
    // un simbolo preso due volte (coda di una nota, legatura) conta una volta
    block.units.forEach(function (u) {
      var seen = {};
      u.syms = u.syms.filter(function (s) { var k = seen[s.col]; seen[s.col] = 1; return !k; });
    });
    // note suonate insieme: colonne sovrapposte, mai due sulla stessa corda
    var groups = [], g = null;
    block.notes.forEach(function (n) {
      if (g && n.col <= g.col + 1 && n.col < g.end && !g.rows[n.row]) {
        g.notes.push(n); g.rows[n.row] = 1; g.end = Math.min(g.end, n.col + n.w);
      } else {
        g = { col: n.col, end: n.col + n.w, notes: [n], rows: {} };
        g.rows[n.row] = 1;
        groups.push(g);
      }
    });
    block.groups = groups;
    return block;
  }

  // Tutti i blocchi con note di una canzone, con l'accordatura
  function analyze(text) {
    var lines = text.split('\n').map(function (l) { return Reflow.expandTabs(l.replace(/\r$/, '')); });
    var lowG = /\blow[ -]?g\b/i.test(text);
    var blocks = detect(lines).map(parse).filter(function (b) { return b.notes.length; });
    var other = false, uke = false;
    blocks.forEach(function (b) {
      var labels = b.rows.map(function (r) { return r.label; }), n = b.rows.length;
      var head = [1, 2, 3].map(function (k) { return lines[b.rows[0].line - k] || ''; });
      var near = head[0].trim() ? head[0] + (head[1].trim() ? ' ' + head[1] : '') : head[1];
      b.lead = near;
      if (/\bharmonics?\b|\barmonic[io]\b/i.test(near)) b.harmonics = true;
      if (labels[0]) b.tuning = findTuning(labels);
      else if (n === 4) b.tuning = findTuning(/\b(?:bass|basso)\b/i.test(near) ? ['G', 'D', 'A', 'E'] : ['A', 'E', 'C', 'G']);
      else if (n === 6) b.tuning = findTuning(['E', 'B', 'G', 'D', 'A', 'E']);
      if (b.tuning && b.tuning.id === 'uke' && (b.tuning.full || labels.indexOf('C') !== -1)) uke = true;
      if (b.tuning && b.tuning.id !== 'uke') other = true;
    });
    blocks.forEach(function (b) {
      var t = b.tuning;
      if (!t) return;
      if (t.id === 'uke') {
        if (lowG) t.open = t.open.map(function (p) { return p === 67 ? 55 : p; });
        // "A" o "AE" da soli in una canzone per basso o chitarra: non si
        // aggiungono corde, perché non è detto che sia l'ukulele
        t.extend = !t.full && !!b.rows[0].label && !/\b(?:bass|basso|gtr|guitar|chitarra)\b/i.test(b.lead) &&
          (uke || !other || b.rows.some(function (r) { return r.label === 'C'; }));
      }
      t.lowG = lowG;
    });
    return { lines: lines, blocks: blocks };
  }
  function hasTabs(text) { return analyze(text).blocks.length > 0; }

  // ---------- Diteggiatura ----------
  function maxFret(block) {
    var top = Math.max.apply(null, block.notes.map(function (n) { return n.fret; }));
    return Math.max(MAXFRET[block.tuning ? block.tuning.id : 'uke'], top);
  }
  function simple(block, d) {
    var max = maxFret(block);
    if (!block.notes.every(function (n) { return n.fret + d >= 0 && n.fret + d <= max; })) return null;
    return block.units.map(function (u) { return u.row; });
  }

  // Sceglie la corda di ogni unità; strings = righe disponibili {open, row}
  // dove row è la riga originale (o -1 se aggiunta). null se è impossibile.
  var BEAM = 160;
  function refret(block, d, strings) {
    var max = maxFret(block), units = block.units, groups = block.groups, ns = strings.length;
    var own = block.rows.map(function (_, r) { for (var s = 0; s < ns; s++) if (strings[s].row === r) return s; return -1; });
    var choices = units.map(function (u) {
      var out = [];
      strings.forEach(function (st, s) {
        var ok = u.notes.every(function (n) {
          var f = block.tuning.open[u.row] + n.fret + d - st.open;
          return f >= 0 && f <= max;
        });
        if (ok && s !== own[u.row]) {
          ok = u.start >= block.rows[st.row >= 0 ? st.row : 0].start && !block.fixed[st.row >= 0 ? st.row : 0].some(function (x) {
            return x.col >= u.start && x.col <= u.end && (st.row >= 0 || x.bar);
          });
        }
        if (ok) out.push(s);
      });
      return out;
    });
    if (choices.some(function (c) { return !c.length; })) return null;
    var blank = strings.map(function () { return -1; });
    var states = [{ cost: 0, hand: -1, busy: blank, at: {}, prev: null, put: [] }];
    for (var g = 0; g < groups.length; g++) {
      var notes = groups[g].notes, next = {}, G = groups[g + 1], limit = 4;
      var of = notes.map(function (n) { return n.fret; }).filter(Boolean);
      if (of.length) limit = Math.max(limit, Math.max.apply(null, of) - Math.min.apply(null, of));
      var from = G ? Math.min.apply(null, G.notes.map(function (n) { return n.unit.start; })) : 0;
      states.forEach(function (st) {
        (function walk(k, taken, put) {
          if (k < notes.length) {
            var u = notes[k].unit, was = st.at[u.id];
            (was !== undefined ? [was] : choices[u.id]).forEach(function (s) {
              if (taken[s]) return;
              if (was === undefined && st.busy[s] >= u.start) return;
              var t = taken.slice(); t[s] = 1;
              walk(k + 1, t, put.concat([s]));
            });
            return;
          }
          var lo = 99, hi = 0, cost = st.cost;
          notes.forEach(function (n, j) {
            var f = block.tuning.open[n.row] + n.fret + d - strings[put[j]].open;
            if (f > 0) { if (f < lo) lo = f; if (f > hi) hi = f; }
            cost += f * 0.05 + (f > 12 ? 0.6 : 0) + (put[j] === own[n.row] ? 0 : 0.15) + (strings[put[j]].row < 0 ? 0.3 : 0);
          });
          var hand = st.hand;
          if (hi) {
            if (hi - lo > limit) return;
            cost += Math.max(0, hi - lo - 3) * 2;
            if (hand < 0) hand = lo;
            else if (lo < hand) { cost += hand - lo + 0.5; hand = lo; }
            else if (hi > hand + 3) { cost += hi - 3 - hand + 0.5; hand = hi - 3; }
          }
          var busy = st.busy.slice(), at = {}, key = hand + '';
          notes.forEach(function (n, j) { busy[put[j]] = Math.max(busy[put[j]], n.unit.end); at[n.unit.id] = put[j]; });
          Object.keys(st.at).forEach(function (id) { if (at[id] === undefined) at[id] = st.at[id]; });
          Object.keys(at).forEach(function (id) {
            var last = units[id].notes[units[id].notes.length - 1];
            if (last.col <= groups[g].col || (notes.indexOf(last) !== -1)) delete at[id];
            else key += ';' + id + '=' + at[id];
          });
          busy.forEach(function (b, s) { if (b < from) busy[s] = -1; key += ',' + busy[s]; });
          if (!next[key] || next[key].cost > cost) next[key] = { cost: cost, hand: hand, busy: busy, at: at, prev: st, put: put };
        })(0, [], []);
      });
      states = Object.keys(next).map(function (k) { return next[k]; }).sort(function (a, b) { return a.cost - b.cost; }).slice(0, BEAM);
      if (!states.length) return null;
    }
    var res = [], s = states[0], total = s.cost;
    for (g = groups.length - 1; g >= 0; g--, s = s.prev) {
      groups[g].notes.forEach(function (n, j) { res[n.unit.id] = s.put[j]; });
    }
    res.cost = total;
    return res;
  }

  // Le corde del blocco, più (extend) quelle dell'ukulele che mancano
  function stringSet(block, extend) {
    var t = block.tuning, own = t.open.map(function (p, r) { return { open: p, row: r }; });
    if (!extend) return own;
    return [69, 64, 60, t.lowG ? 55 : 67].map(function (p, k) {
      return k >= t.first && k < t.first + own.length ? own[k - t.first] : { open: p, row: -1, label: 'AECG'.charAt(k) };
    });
  }

  // -> { how: 'simple' | 'refret' | 'octave' | 'none', oct, strings, put }
  function solve(block, n, canExtend) {
    var none = { how: 'none', oct: 0 };
    if (block.unclear || block.harmonics) return none;
    var id = block.rows.map(function (_, r) { return { open: block.tuning ? block.tuning.open[r] : 0, row: r }; });
    var put = simple(block, n);
    if (put) return { how: 'simple', oct: 0, strings: id, put: put, d: n };
    var sets = [];
    if (block.tuning) {
      sets.push(stringSet(block, false));
      if (block.tuning.extend) canExtend.forEach(function (ok) { if (ok) sets.push(stringSet(block, true)); });
    }
    function attempt(d) {
      for (var i = 0; i < sets.length; i++) {
        var p = refret(block, d, sets[i]);
        if (p) return { strings: sets[i], put: p, d: d, cost: p.cost };
      }
      return null;
    }
    var r = attempt(n);
    if (r) { r.how = 'refret'; r.oct = 0; return r; }
    // tutta la frase di un'ottava: la direzione che si suona meglio
    var best = null;
    [n < 0 ? 1 : -1, n < 0 ? -1 : 1].forEach(function (o) {
      if (best) return;
      var d = n + 12 * o, p = simple(block, d), q = attempt(d);
      if (p && !(q && block.tuning)) q = { strings: id, put: p, d: d };
      if (q) { q.how = 'octave'; q.oct = o; best = q; }
    });
    return best || none;
  }

  // ---------- Riscrittura ----------
  function rep(ch, n) { return n > 0 ? new Array(n + 1).join(ch) : ''; }

  // Righe nuove del blocco e colonne allargate: ins = [[colonna, quante], ...]
  function draw(block, sol) {
    var S = Infinity, E = 0;
    block.rows.forEach(function (r) { S = Math.min(S, r.start); E = Math.max(E, r.end); });
    var row0 = block.rows[0];
    var out = sol.strings.map(function (st) {
      var src = st.row >= 0 ? block.rows[st.row] : row0;
      var items = block.fixed[st.row >= 0 ? st.row : 0].filter(function (x) { return st.row >= 0 || x.bar; })
        .map(function (x) { return { col: x.col, text: x.text, bar: x.bar }; });
      return { src: src, label: st.row >= 0 ? src.label : (row0.label === row0.label.toLowerCase() ? st.label.toLowerCase() : st.label),
        row: st.row, items: items, end: src.end };
    });
    block.units.forEach(function (u) {
      var s = sol.put[u.id], open = sol.strings[s].open, base = block.tuning ? block.tuning.open[u.row] : 0;
      u.syms.forEach(function (x) { out[s].items.push({ col: x.col, text: x.text, unit: u }); });
      u.notes.forEach(function (n) {
        var f = (block.tuning ? base - open : 0) + n.fret + sol.d;
        out[s].items.push({ col: n.col, text: String(f), note: n, unit: u });
        n.out = { s: s, fret: f };
      });
    });
    // 10 -> 9 per tutte le note di una colonna: il numero resta attaccato al
    // segno che segue (10h12 -> -9h11)
    block.groups.forEach(function (g) {
      var c = g.notes[0].col;
      var all = g.notes.every(function (n) { return n.col === c && n.w === 2 && n.out.fret < 10; });
      if (!all) return;
      var after = false, before = false;
      g.notes.forEach(function (n) {
        out[n.out.s].items.forEach(function (x) { if (x.col === c + 2 && !x.bar) after = true; if (x.col === c - 1 && !x.bar) before = true; });
      });
      if (after && !before) g.notes.forEach(function (n) { out[n.out.s].items.forEach(function (x) { if (x.note === n) x.col++; }); });
    });
    // le corde aggiunte in fondo (o in cima) e rimaste vuote non servono
    function idle(o) { return o.row < 0 && !o.items.some(function (x) { return x.unit; }); }
    while (idle(out[out.length - 1])) out.pop();
    var skip = 0;
    while (idle(out[0])) { out.shift(); skip++; }
    if (skip) block.notes.forEach(function (n) { n.out.s -= skip; });
    // una corda più corta delle altre si allunga se riceve note oltre la fine
    out.forEach(function (o) {
      o.items.forEach(function (x) { if (x.unit && x.unit.end >= o.end) o.end = E; });
      o.items.push({ col: o.end, text: '', bar: true });
    });
    out.forEach(function (o) { o.items.sort(function (a, b) { return a.col - b.col; }); });
    var pos = {}, ins = [], cur = S - 1, ptr = out.map(function () { return 0; });
    for (var c = S; c <= E; c++) {
      var at = cur + 1;
      out.forEach(function (o, k) {
        var x = o.items[ptr[k]];
        if (!x || x.col !== c) return;
        var p = o.items[ptr[k] - 1];
        if (p) at = Math.max(at, pos[p.col] + p.text.length + (needGap(p, x) ? 1 : 0));
        ptr[k]++;
      });
      if (at > cur + 1) ins.push([c, at - cur - 1]);
      pos[c] = cur = at;
    }
    var rows = out.map(function (o) {
      var len = pos[o.end] - pos[o.src.start], a = rep('-', len).split('');
      o.items.forEach(function (x) {
        for (var i = 0; i < x.text.length; i++) a[pos[x.col] - pos[o.src.start] + i] = x.text.charAt(i);
        if (x.note) x.note.out.col = pos[x.col];
      });
      return { row: o.row, label: o.label, src: o.src, body: a.join(''), longer: o.end - o.src.end };
    });
    return { rows: rows, ins: ins, grow: sum(ins.map(function (x) { return x[1]; })) };
  }
  // Due segni vicini di note diverse: serve un trattino in mezzo?
  function needGap(p, x) {
    if (p.bar || x.bar || !p.text || !x.text) return false;
    if (p.note && x.note) {
      if (p.note.run !== x.note.run) return true;
      return !(p.text.length === 1 && x.text.length === 1 && (p.text === '0' || Number(p.text + x.text) > 24));
    }
    if (p.unit === x.unit || !p.unit || !x.unit) return false;
    return p.unit.row !== x.unit.row || p.col + (p.note ? p.note.w : 1) !== x.col;
  }

  // Allarga le righe di accordi/testo attaccate, tutte nello stesso punto e mai
  // dentro una parola: l'accordo resta sulla sua nota e sulla sua lettera.
  function widen(lines, ins) {
    var L = Math.max.apply(null, lines.map(function (l) { return l.length; })), cuts = [];
    function free(c) {
      return lines.every(function (l) { return c >= l.length || c === 0 || /\s/.test(l.charAt(c)) || /\s/.test(l.charAt(c - 1)); });
    }
    ins.forEach(function (x) {
      var c = x[0];
      while (c < L && !free(c)) c++;
      if (c < L) cuts.push([c, x[1]]);
    });
    return lines.map(function (l) {
      var out = '', last = 0;
      cuts.forEach(function (x) {
        if (x[0] >= l.length) return;
        out += l.slice(last, x[0]) + rep(' ', x[1]);
        last = x[0];
      });
      return out + l.slice(last);
    });
  }

  /* Traspone le tablature di un testo.
     pieces(riga, spans) (facoltativa): traspone gli accordi scritti sulla stessa
     riga di una tablatura e restituisce i pezzi di riga fuori dalle corde.
     -> { text, spans: riga -> [[da, a], ...] (corde, da non toccare),
          done: riga -> true (accordi già trasposti), blocks } */
  function transpose(text, n, pieces) {
    if (!n) return { text: text, spans: {}, done: {}, blocks: [] };
    var an = analyze(text), lines = an.lines, raw = text.split('\n'), blocks = an.blocks;
    if (!blocks.length) return { text: text, spans: {}, done: {}, blocks: [] };
    var N = lines.length, segs = lines.map(function () { return []; }), out = raw.slice(), i;
    blocks.forEach(function (b) { b.rows.forEach(function (r, k) { segs[r.line].push({ b: b, k: k, r: r }); }); });
    segs.forEach(function (s) { s.sort(function (a, b) { return a.r.at - b.r.at; }); });
    function outside(l) {
      var s = '', last = 0;
      segs[l].forEach(function (x) { s += lines[l].slice(last, x.r.at) + ' '; last = x.r.end; });
      return s + lines[l].slice(last);
    }
    var kinds = lines.map(function (l, k) { return segs[k].length ? 'tab' : Reflow.classify(l); });

    blocks.forEach(function (b) {
      var first = b.rows[0].line, last = b.rows[b.rows.length - 1].line;
      // una riga nuova in alto (o in mezzo) non deve separare accordi e parole
      var alone = b.rows.every(function (r) { return segs[r.line].length === 1 && !lines[r.line].slice(0, r.at).trim(); });
      var below = b.rows.every(function (r) { return segs[r.line].length === 1; });
      var top = b.tuning && b.tuning.id === 'uke' && b.tuning.first === 0;
      b.sol = solve(b, n, [alone || (below && top)]);
      b.first = first; b.last = last;
      if (b.sol.how !== 'none') b.draw = draw(b, b.sol);
    });

    // righe con le corde: si ricompongono da sinistra a destra
    var acc = {}, pre = {}, used = {}, spans = {}, done = {}, left = {}, extra = {}, insAt = {};
    segs.forEach(function (s, l) {
      if (!s.length) return;
      var sp = s.map(function (x) { return [x.r.at, x.r.end]; });
      var p = pieces && /[A-Za-z]/.test(outside(l)) ? pieces(lines[l], sp) : null;
      if (p) done[l] = true;
      if (!p) {
        p = []; var last = 0;
        sp.forEach(function (x) { p.push(lines[l].slice(last, x[0])); last = x[1]; });
        p.push(lines[l].slice(last));
      }
      pre[l] = p; acc[l] = ''; used[l] = 0; spans[l] = []; left[l] = 0;
    });
    blocks.slice().sort(function (a, b) { return a.rows[0].at - b.rows[0].at || a.first - b.first; }).forEach(function (b) {
      var shift = 0;
      b.rows.forEach(function (r) { shift = Math.max(shift, left[r.line]); });
      b.rows.forEach(function (r) {
        var t = acc[r.line] + pre[r.line][used[r.line]], min = t.replace(/\s+$/, '').length;
        if (min && /\s$/.test(t)) min++;
        shift = Math.max(shift, min - r.at);
      });
      if (shift) (insAt[b.first] = insAt[b.first] || []).push([b.rows[0].at, shift - left[b.first]]);
      var rows = b.draw ? b.draw.rows : b.rows.map(function (r, k) { return { row: k, label: r.label, src: r, body: r.body }; });
      var above = 'top' + b.first; // dopo quale riga originale inserire le corde aggiunte
      rows.forEach(function (o) {
        var at = o.src.at + shift;
        var s = o.label + o.src.sep + o.body;
        if (o.row < 0) {
          (extra[above] = extra[above] || []).push(rep(' ', at) + s);
          o.extra = [above, extra[above].length - 1];
          o.at = at;
          return;
        }
        var l = o.src.line, t = acc[l] + pre[l][used[l]];
        above = l;
        t = (t.length > at ? t.slice(0, at) : t + rep(' ', at - t.length)) + s;
        spans[l].push([at, t.length]);
        acc[l] = t;
        used[l]++;
        o.at = at;
        left[l] = t.length - o.src.end;
      });
      if (b.draw && b.draw.ins.length) insAt[b.first] = (insAt[b.first] || []).concat(b.draw.ins);
      b.shift = shift;
    });
    Object.keys(acc).forEach(function (l) {
      var t = acc[l] + pre[l][used[l]];
      out[l] = t + (/\r$/.test(raw[l]) ? '\r' : '');
      acc[l] = out[l];
    });

    // righe attaccate sopra e sotto
    var moved = {}, notice = {};
    function marks(k) { return kinds[k] === 'chord' || !/[A-Za-z]{2}/.test(lines[k]); }
    blocks.forEach(function (b) {
      var ins = insAt[b.first];
      [-1, 1].forEach(function (dir) {
        if (!ins || moved[b.first + '/' + dir]) return;
        moved[b.first + '/' + dir] = 1;
        var g = [], l = dir < 0 ? b.first - 1 : b.last + 1;
        function here(k) { return k >= 0 && k < N && !segs[k].length && !moved[k] && lines[k].trim(); }
        // righe di accordi, numeri, segni: ognuna per conto suo
        while (here(l) && marks(l)) { g.push([l]); l += dir; }
        if (here(l) && (dir < 0 ? !g.length && !lines[b.first].slice(0, b.rows[0].at).trim() : !(g.length && marks(l - 1)))) {
          // testo: insieme ai suoi accordi, se li ha sopra
          // (un titolo come "Intro del ritornello:" non è allineato a nulla)
          if (dir < 0 && here(l - 1) && marks(l - 1)) g.push([l, l - 1]);
          else if (dir > 0 || /\S\s{2,}\S.*\s{2,}\S/.test(lines[l])) g.push([l]);
        } else if (dir > 0 && g.length && here(l)) g.pop(); // accordi del verso che segue: non sono della tablatura
        // sotto, le righe attaccate al blocco che segue sono sue
        if (dir > 0 && l < N && segs[l].length) g = [];
        if (!g.length) return;
        var cuts = ins.slice().sort(function (p, q) { return p[0] - q[0]; });
        g.forEach(function (set) {
          var w = widen(set.map(function (x) { return lines[x]; }), cuts);
          set.forEach(function (x, k) { moved[x] = 1; if (w[k] !== lines[x]) out[x] = w[k]; });
        });
      });
      var how = b.sol.how;
      if (how === 'none' || how === 'octave') {
        var at = b.first;
        // mai in mezzo a un altro blocco che sta sulle stesse righe
        blocks.forEach(function (o) { if (o.first < at && o.last >= at) at = o.first; });
        while (at > 0 && !segs[at - 1].length && lines[at - 1].trim() && marks(at - 1)) at--;
        var msg = how === 'none' ? NOTE_NO : b.sol.oct > 0 ? NOTE_UP : NOTE_DOWN;
        if (!notice[at]) notice[at] = [];
        if (notice[at].indexOf(msg) === -1) notice[at].push(msg);
      }
    });

    // montaggio: avvisi, corde aggiunte, righe
    var res = [], rs = {}, rd = {}, where = {}, exAt = {};
    function addExtra(l) {
      (extra[l] || []).forEach(function (t, k) { exAt[l + '/' + k] = res.length; rs[res.length] = [[t.search(/\S/), t.length]]; res.push(t); });
    }
    for (i = 0; i < N; i++) {
      (notice[i] || []).forEach(function (t) { res.push(t); });
      addExtra('top' + i);
      where[i] = res.length;
      if (spans[i]) rs[res.length] = spans[i];
      if (done[i]) rd[res.length] = true;
      res.push(out[i]);
      addExtra(i);
    }
    return {
      text: res.join('\n'), spans: rs, done: rd,
      blocks: blocks.map(function (b) {
        return { how: b.sol.how, oct: b.sol.oct, line: b.first, rows: b.rows, tuning: b.tuning, notes: b.notes, unclear: b.unclear, harmonics: b.harmonics,
          units: b.units, shift: b.shift,
          // righe nuove: riga del testo prodotto, etichetta, colonna del corpo
          out: (b.draw ? b.draw.rows : []).map(function (o) {
            return { line: o.extra ? exAt[o.extra[0] + '/' + o.extra[1]] : where[o.src.line], row: o.row, label: o.label, body: o.body, start: o.src.start + b.shift, longer: o.longer };
          }) };
      })
    };
  }

  root.Tabs = { transpose: transpose, analyze: analyze, hasTabs: hasTabs, isNotice: function (l) { return NOTICE.test(l); } };
})(typeof window !== 'undefined' ? window : module.exports);
