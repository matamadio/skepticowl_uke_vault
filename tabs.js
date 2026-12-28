/* Trasposizione e conversione (ukulele <-> chitarra) delle tablature ASCII:
   solo testo, niente DOM.

   Tabs.transpose(testo, n, pezzi, { to, lowG }) sposta di n semitoni ogni
   blocco di tablatura:
   1. tutti i tasti + n sulla stessa corda, se restano suonabili;
   2. altrimenti stesse altezze su altre corde (programmazione dinamica: pochi
      salti di mano, poca estensione, note legate sulla stessa corda; per
      l'ukulele, se serve, si aggiunge la riga di una corda che manca);
   3. altrimenti tutto il blocco un'ottava sopra o sotto, con un avviso;
   4. altrimenti il blocco resta com'è, con un avviso.
   Uno slide, un bend o un vibrato non finiscono su una corda a vuoto, se c'è
   un altro modo.
   Con to = 'uke' o 'guitar' i blocchi per l'altro strumento si riscrivono per
   quello scelto, in un solo passaggio con la trasposizione (vedi convert), a
   meno che nel file ci sia già lo stesso passaggio per lo strumento scelto.
   lowG: l'ukulele di chi legge ha il Sol basso.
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
  var NOTICE = /^(?:▲ tab un'ottava sopra|▼ tab un'ottava sotto|⚠ tab non trasposta|⚠ tab per (?:chitarra|guitalele|ukulele), non convertita|▸ convertita da (?:chitarra|guitalele|ukulele)(?:, .*)?)$/;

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
  var SEG = new RegExp('(^|[a-z]\\d(?=---)|[\\s(]|x(?=[A-Ga-g]\\|))(?:([A-Ga-g][#b]?)( ?)(?=[-|:+!]))?((?:[-|:+!0-9]|I(?=-))(?:' + BODY + '| (?=[-|]|\\d\\d?(?:-| \\d\\d?-)))*)', 'g');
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
    // slide, bend, vibrato...: queste note non possono stare su una corda a vuoto
    block.units.forEach(function (u) {
      function syms(a, b) { return u.syms.filter(function (s) { return s.col >= a && s.col < b; }).map(function (s) { return s.text; }).join(''); }
      u.notes.forEach(function (n, k) {
        var p = u.notes[k - 1], q = u.notes[k + 1];
        n.hot = n.fret > 0 && (/[\/\\^sSrRbBhHtT]/.test(syms(p ? p.col + p.w : 0, n.col)) || /[\/\\^~sSbBvV]/.test(syms(n.col + n.w, q ? q.col : Infinity)));
      });
    });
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
  // Tutti i tasti + d sulla stessa corda; soft: accetta uno slide o un vibrato a vuoto
  function simple(block, d, soft) {
    var max = maxFret(block), top = 0;
    if (!block.notes.every(function (n) {
      var f = n.fret + d;
      if (f > top) top = f;
      return f >= 0 && f <= max && (f || soft || !n.hot);
    })) return null;
    var put = block.units.map(function (u) { return u.row; });
    put.top = top;
    put.high = top > 12 && top > maxFretUsed(block); // più in alto del tasto 12: meglio altre corde
    return put;
  }
  function maxFretUsed(block) { return Math.max.apply(null, block.notes.map(function (n) { return n.fret; })); }

  /* Quali note si possono togliere da un accordo: mai la più alta, mai una nota
     che lo definisce. notes = [{ p: altezza, top: altezza originale }], put =
     corda o -1 (tolta). Restituisce il costo, o -1 se la scelta non va bene. */
  function dropCost(notes, put) {
    var kept = {}, count = 0, all = {}, bass = 999, hi = -1, hiAt = 0, i, cost = 0;
    notes.forEach(function (n, k) {
      all[n.p % 12] = 1;
      if (n.src < bass) bass = n.src;
      if (n.src > hi) { hi = n.src; hiAt = k; }
      if (put[k] >= 0) { kept[n.p % 12] = 1; count++; }
    });
    if (put[hiAt] < 0) return -1;
    var pcs = Object.keys(all).map(Number), kinds = pcs.length, root = 0, best = -1;
    if (Object.keys(kept).length < kinds) {
      pcs.forEach(function (r) {
        function has(x) { return all[(r + x) % 12] ? 1 : 0; }
        var v = 3 * (has(4) || has(3)) + 2 * has(7) + (has(10) || has(11)) + ((bass - r) % 12 ? 0 : 1);
        if (v > best) { best = v; root = r; }
      });
      for (i = 0; i < kinds; i++) if (!kept[pcs[i]]) {
        var deg = (pcs[i] - root + 12) % 12;
        // la quinta si può togliere; fondamentale e tensioni solo se le note sono più di 4
        if (kinds < 3 || deg === 3 || deg === 4 || deg === 10 || deg === 11) return -1;
        if (kinds <= 4 && (deg !== 7 || !(all[(root + 3) % 12] || all[(root + 4) % 12]))) return -1;
        cost += deg === 7 ? 3 : 5;
      }
    }
    // tolte oltre il necessario: due note uguali su due corde contano poco
    var extra = Math.max(0, Math.min(4, notes.length) - count), twins = 0;
    notes.forEach(function (n, k) {
      if (put[k] < 0 && notes.some(function (x, i) { return put[i] >= 0 && x.p === n.p; })) twins++;
    });
    return cost + Math.min(extra, twins) * 1.5 + Math.max(0, extra - twins) * 4;
  }

  // Unità suonate sempre insieme ad altre note: le sole che si possono togliere
  function inChords(block) {
    var chord = block.units.map(function () { return true; });
    block.groups.forEach(function (g) { if (g.notes.length < 2) chord[g.notes[0].unit.id] = false; });
    return chord;
  }
  /* Sceglie la corda di ogni unità; strings = corde disponibili {open, row},
     dove row è la riga originale (o -1 se aggiunta). o: { d: semitoni, max:
     tasto più alto, soft, convert, up: unità alzate di un'altra
     ottava (qui si aggiungono le note interne alzate con revoice), chord: unità
     che si possono togliere }.
     -> corda di ogni unità (-1: tolta da un accordo) o null se è impossibile.

     La mano copre quattro tasti: lo stato tiene l'intervallo [a, b] di
     posizioni ancora possibili e uno spostamento si paga solo quando serve. */
  var BEAM = 100, UP = 10;
  function refret(block, strings, o) {
    var units = block.units, groups = block.groups, ns = strings.length, up = o.up || {};
    var own = block.rows.map(function (_, r) { for (var s = 0; s < ns; s++) if (strings[s].row === r) return s; return -1; });
    var barAt = o.convert ? commonBars(block) : null;
    function pitch(n) { return block.tuning.open[n.row] + n.fret + o.d + (up[n.unit.id] ? 12 : 0); }
    function fits(u, more) { // corde possibili per un'unità (more: semitoni in più)
      var out = [];
      strings.forEach(function (st, s) {
        var ok = u.notes.every(function (n) {
          var f = pitch(n) + more - st.open;
          return f >= 0 && f <= o.max && (f || o.soft || !n.hot);
        });
        if (ok && o.convert) {
          for (var c = u.start; c <= u.end; c++) if (barAt[c]) ok = false;
        } else if (ok && s !== own[u.row]) {
          ok = u.start >= block.rows[st.row >= 0 ? st.row : 0].start && !block.fixed[st.row >= 0 ? st.row : 0].some(function (x) {
            return x.col >= u.start && x.col <= u.end && (st.row >= 0 || x.bar);
          });
        }
        if (ok) out.push(s);
      });
      return out;
    }
    var choices = units.map(function (u) { return fits(u, 0); }), chord = o.chord;
    if (choices.some(function (c, i) { return !c.length && !(o.convert && chord[i]); })) return null;

    // sull'ukulele i tasti dall'ottavo in su sono stretti e lontani
    function reach(f) { return f * 0.05 + (o.max < 19 && f > 7 ? (f - 7) * 0.1 : 0) + (f > 12 ? 1.5 : 0); }
    // Tutti i modi di suonare le note di un gruppo: [{ put, a, b, cost }]
    function placements(notes) {
      var out = [], single = notes.every(function (n) { return n.unit.notes.length === 1; }), limit = 4;
      if (!o.convert) {
        var of = notes.map(function (n) { return n.fret; }).filter(Boolean);
        if (of.length) limit = Math.max(limit, Math.max.apply(null, of) - Math.min.apply(null, of));
      }
      var ps = notes.map(function (n) { return { p: pitch(n), src: block.tuning.open[n.row] + n.fret + o.d, up: up[n.unit.id] }; });
      var top = Math.max.apply(null, ps.map(function (x) { return x.up ? 0 : x.p; }));
      (function walk(k, taken, put, lo, hi, cost) {
        if (hi && hi - lo > limit) return;
        if (k === notes.length) {
          if (put.indexOf(-1) !== -1) {
            var c = dropCost(ps, put);
            if (c < 0) return;
            cost += c;
          }
          cost += Math.max(0, hi - lo - 3) * 2;
          out.push({ put: put, a: hi ? Math.min(lo, Math.max(1, hi - 3)) : 0, b: hi ? lo : 0, cost: cost });
          return;
        }
        choices[notes[k].unit.id].forEach(function (s) {
          if (taken[s]) return;
          var f = ps[k].p - strings[s].open, t = taken.slice();
          t[s] = 1;
          walk(k + 1, t, put.concat([s]), f ? Math.min(lo, f) : lo, Math.max(hi, f), cost + reach(f) +
            (s === own[notes[k].row] ? 0 : (o.convert ? 0 : 0.7 + (strings[s].row < 0 ? 0.3 : 0)) +
              // il Sol acuto è lontano dalle altre corde: per una nota sola solo se conviene
              (notes.length === 1 && s > 0 && strings[s].open > strings[s - 1].open ? 0.35 : 0)) +
            (ps[k].up && top && ps[k].p > top ? 2 : 0));
        });
        // nota interna di un accordo un'ottava più su: scritta come corda + UP
        if (o.revoice && chord[notes[k].unit.id] && notes[k].unit.notes.length === 1 && !ps[k].up && ps[k].p + 12 < top) {
          fits(notes[k].unit, 12).forEach(function (s) {
            if (taken[s]) return;
            var f = ps[k].p + 12 - strings[s].open, t = taken.slice();
            t[s] = 1;
            walk(k + 1, t, put.concat([s + UP]), f ? Math.min(lo, f) : lo, Math.max(hi, f), cost + reach(f) + 2);
          });
        }
        if (o.convert && chord[notes[k].unit.id]) walk(k + 1, taken, put.concat([-1]), lo, hi, cost);
      })(0, [], [], 99, 0, 0);
      out.sort(function (x, y) { return x.cost - y.cost; });
      return single ? out.slice(0, 60) : out;
    }

    var states = [{ cost: 0, a: 1, b: 24, busy: strings.map(function () { return -1; }), at: {}, prev: null, put: [] }];
    for (var g = 0; g < groups.length; g++) {
      var notes = groups[g].notes, next = {}, G = groups[g + 1], list = placements(notes);
      var from = G ? Math.min.apply(null, G.notes.map(function (n) { return n.unit.start; })) : 0;
      // dentro uno slide o una legatura la mano si sposta da sola
      var glide = notes.every(function (n) { return n !== n.unit.notes[0]; }) ? 0.3 : 1;
      var carry = {}; // unità che continuano dopo questo gruppo
      units.forEach(function (u) {
        var last = u.notes[u.notes.length - 1];
        if (last.col > groups[g].col && notes.indexOf(last) === -1) carry[u.id] = 1;
      });
      for (var i = 0; i < states.length; i++) for (var j = 0; j < list.length; j++) {
        var st = states[i], pl = list[j], ok = true, k, u;
        for (k = 0; ok && k < notes.length; k++) {
          u = notes[k].unit;
          if (st.at[u.id] !== undefined) ok = st.at[u.id] === pl.put[k];
          else if (pl.put[k] >= 0 && st.busy[pl.put[k] % UP] >= u.start) ok = false;
        }
        if (!ok) continue;
        var a = st.a, b = st.b, cost = st.cost + pl.cost;
        if (pl.b) {
          if (pl.b < a) { cost += (a - pl.b + 0.5) * glide; a = pl.a; b = pl.b; }
          else if (pl.a > b) { cost += (pl.a - b + 0.5) * glide; a = pl.a; b = pl.b; }
          else { a = Math.max(a, pl.a); b = Math.min(b, pl.b); }
        }
        var busy = st.busy.slice(), at = {}, key = a + '-' + b, id;
        for (k = 0; k < notes.length; k++) {
          u = notes[k].unit;
          if (pl.put[k] >= 0) busy[pl.put[k] % UP] = Math.max(busy[pl.put[k] % UP], u.end);
          if (carry[u.id]) at[u.id] = pl.put[k];
        }
        for (id in st.at) if (carry[id] && at[id] === undefined) at[id] = st.at[id];
        for (id in at) key += ';' + id + '=' + at[id];
        for (k = 0; k < ns; k++) { if (busy[k] < from) busy[k] = -1; key += ',' + busy[k]; }
        if (!next[key] || next[key].cost > cost) next[key] = { cost: cost, a: a, b: b, busy: busy, at: at, prev: st, put: pl.put };
      }
      states = Object.keys(next).map(function (k) { return next[k]; }).sort(function (x, y) { return x.cost - y.cost; }).slice(0, BEAM);
      if (!states.length) return null;
    }
    var res = [], s = states[0], total = s.cost, high = 0;
    for (g = groups.length - 1; g >= 0; g--, s = s.prev) {
      groups[g].notes.forEach(function (n, j) {
        res[n.unit.id] = s.put[j] % UP;
        if (s.put[j] >= UP) up[n.unit.id] = 1;
        if (s.put[j] >= 0) high = Math.max(high, pitch(n) - strings[s.put[j] % UP].open);
      });
    }
    res.cost = total;
    res.top = high;
    res.high = high > (o.easy || 12);
    return res;
  }

  // Le corde del blocco, più (extend) quelle dell'ukulele che mancano
  function stringSet(block, extend, lowG) {
    var t = block.tuning, low = t.id === 'uke' && (t.lowG || lowG);
    var own = t.open.map(function (p, r) { return { open: low && p === 67 ? 55 : p, row: r }; });
    if (!extend) return own;
    return [69, 64, 60, low ? 55 : 67].map(function (p, k) {
      return k >= t.first && k < t.first + own.length ? own[k - t.first] : { open: p, row: -1, label: 'AECG'.charAt(k) };
    });
  }

  // -> { how: 'simple' | 'refret' | 'octave' | 'none', oct, strings, put }
  function solve(block, n, canExtend, lowG) {
    var none = { how: 'none', oct: 0 };
    if (block.unclear || block.harmonics) return none;
    var id = block.rows.map(function (_, r) { return { open: block.tuning ? block.tuning.open[r] : 0, row: r }; });
    var sets = [], max = maxFret(block);
    if (block.tuning) {
      sets.push(stringSet(block, false, lowG));
      if (block.tuning.extend && canExtend) sets.push(stringSet(block, true, lowG));
    }
    function attempt(d, soft) {
      var p = simple(block, d, soft), first = p && { strings: id, put: p, d: d, how: 'simple' };
      // un'ottava più su, sulle stesse corde, può finire lontano: meglio altre
      // corde se la mano resta molto più in basso
      var top = first ? p.top : 0, far = d > 6 && top > 9 && top > maxFretUsed(block);
      if (first && !p.high && !far) return first;
      for (var i = 0; i < sets.length; i++) {
        var q = refret(block, sets[i], { d: d, soft: soft, max: max });
        if (q && !(first && q.high) && !(far && !p.high && q.top > top - 5)) return { strings: sets[i], put: q, d: d, how: 'refret' };
      }
      return first;
    }
    for (var soft = 0; soft < 2; soft++) {
      var r = attempt(n, !!soft);
      if (r) { r.oct = 0; return r; }
      // tutta la frase di un'ottava: la direzione che si suona meglio
      var o = n < 0 ? 1 : -1, x = attempt(n + 12 * o, !!soft), y = !x || x.put.high ? attempt(n - 12 * o, !!soft) : null;
      r = x && !(y && !y.put.high) ? x : y;
      if (r) { r.oct = r === x ? o : -o; r.how = 'octave'; return r; }
    }
    return none;
  }

  // ---------- Conversione da uno strumento all'altro ----------
  var TARGET = { uke: { open: [69, 64, 60, 67], labels: 'AECG' }, guitar: { open: [64, 59, 55, 50, 45, 40], labels: 'eBGDAE' } };
  var FEW = 0.3; // note alzate di un'altra ottava: al massimo tre su dieci
  function targetStrings(to, lowG) {
    return TARGET[to].open.map(function (p, k) {
      return { open: to === 'uke' && k === 3 && lowG ? 55 : p, row: -1, label: TARGET[to].labels.charAt(k) };
    });
  }
  function sourceName(t) { return t.id === 'uke' ? 'ukulele' : t.open[0] % 12 === 9 && t.open.length > 3 ? 'guitalele' : 'chitarra'; }
  // Un blocco dell'altro strumento, di cui si è sicuri
  function foreign(b, to) {
    var t = b.tuning;
    return !!t && t.id !== 'bass' && t.id !== to && (t.id !== 'uke' || t.full || t.extend);
  }
  // Colonne con una battuta in almeno metà delle righe: colonna -> segno
  function commonBars(block) {
    var seen = {}, out = {};
    block.fixed.forEach(function (row) {
      row.forEach(function (x) { if (x.bar) { seen[x.col] = seen[x.col] || {}; seen[x.col][x.text] = (seen[x.col][x.text] || 0) + 1; } });
    });
    Object.keys(seen).forEach(function (c) {
      var rows = block.rows.filter(function (r) { return r.start <= c && r.end > c; }).length, all = 0, best = '';
      Object.keys(seen[c]).forEach(function (t) { all += seen[c][t]; if (!best || seen[c][t] > seen[c][best]) best = t; });
      if (all * 2 >= rows && !(best === ' ' && all < rows)) out[c] = best;
    });
    return out;
  }
  // Quanto costa portare il blocco in un'altra ottava, senza diteggiarlo
  function octaveCost(block, d, low) {
    var bad = 0, raised = 0;
    block.groups.forEach(function (g) {
      var ps = g.notes.map(function (n) { return block.tuning.open[n.row] + n.fret + d; }), top = Math.max.apply(null, ps);
      ps.forEach(function (p) {
        if (p < low) raised += top >= low ? 0.3 : 1; // sotto un accordo: spesso è un raddoppio
        if (p < low - 12 && top < low || p > 84) bad++; else if (p > 81) bad += 0.5;
      });
    });
    return (bad * 3 + raised * (raised > FEW * block.notes.length ? 3 : 1.5)) / block.notes.length;
  }
  // L'ottava che va bene per più blocchi possibile della canzone
  function songOctave(blocks, n, low) {
    var best = 1, min = Infinity;
    [0, 1, 2, -1].forEach(function (o) {
      var c = sum(blocks.map(function (b) { return Math.min(3, octaveCost(b, n + 12 * o, low)); })) + 0.3 * Math.abs(o) * blocks.length;
      if (c < min) { min = c; best = o; }
    });
    return best;
  }

  /* Stesse altezze (+ n) sull'altro strumento, tutto il blocco nella stessa
     ottava. Verso l'ukulele le poche note che restano sotto la corda più bassa
     salgono di un'altra ottava; dagli accordi si toglie ciò che non ci sta.
     inline: tablatura in coda a un verso, con meno corde possibile.
     -> soluzione come solve, con raised (note alzate) e dropped (note tolte) */
  function convert(block, n, to, lowG, prefer, inline) {
    var none = { how: 'none', oct: 0 };
    if (block.unclear || block.harmonics) return none;
    var all = targetStrings(to, lowG || block.tuning.lowG), sets = [all], octs = [0, -1, 1], ns = block.rows.length;
    var low = Math.min.apply(null, all.map(function (s) { return s.open; }));
    if (inline) for (var k = ns; k < all.length; k++) {
      for (var s = 0; s + k <= all.length; s++) sets.splice(sets.length - 1, 0, all.slice(s, s + k));
    }
    if (to === 'uke') {
      octs = [0, 1, 2, -1].sort(function (a, b) {
        return octaveCost(block, n + 12 * a, low) + 0.3 * Math.abs(a) - octaveCost(block, n + 12 * b, low) - 0.3 * Math.abs(b);
      });
      octs = [prefer].concat(octs.filter(function (o) { return o !== prefer; }));
    }
    var many = block.notes.length, few = Math.max(FEW * many, Math.min(2, many / 3));
    function attempt(oct, soft, revoice) {
      var d = n + 12 * oct, up = {}, raised = 0;
      block.units.forEach(function (u) {
        if (!u.notes.some(function (x) { return block.tuning.open[u.row] + x.fret + d < low; })) return;
        up[u.id] = 1;
        if (!chord[u.id]) raised += u.notes.length;
      });
      if (raised > (to === 'uke' ? few : 0)) return null;
      var best = null;
      for (var q = 0; q < sets.length; q++) {
        if (best && sets[q].length !== best.strings.length) break;
        var more = {}, put;
        for (var id in up) more[id] = 1;
        put = refret(block, sets[q], { d: d, max: MAXFRET[to], soft: soft, revoice: revoice, convert: true, up: more, chord: chord, easy: to === 'uke' ? 12 : 15 });
        if (put && !(put.high && sets[q].length < all.length) && (!best || put.cost < best.put.cost)) best = { strings: sets[q], put: put, up: more };
      }
      if (!best) return null;
      best.how = 'convert'; best.oct = oct; best.d = d; best.to = to;
      best.dropped = block.notes.filter(function (x) { return best.put[x.unit.id] < 0; }).length;
      best.raised = block.notes.filter(function (x) { return best.up[x.unit.id] && best.put[x.unit.id] >= 0; }).length;
      return best.raised > few ? null : best;
    }
    var chord = inChords(block);
    var high = null; // oltre il tasto 12 solo se non c'è altro modo
    for (var pass = 0; pass < 3; pass++) for (var i = 0; i < octs.length; i++) {
      var sol = attempt(octs[i], pass > 1, pass > 0);
      if (sol && !sol.put.high) return sol;
      high = high || sol;
    }
    if (high) return high;
    return none;
  }
  function convertNotice(block, sol) {
    var o = sol.oct, r = sol.raised;
    return '▸ convertita da ' + sourceName(block.tuning) +
      (o ? ', ' + (Math.abs(o) > 1 ? 'due ottave' : 'un\'ottava') + (o > 0 ? ' sopra' : ' sotto') : '') +
      (r ? ', ' + (r > 1 ? r + ' note alzate' : '1 nota alzata') + ' di un\'' + (o > 0 ? 'altra ottava' : 'ottava') : '') +
      (sol.dropped ? ', accordi semplificati' : '');
  }

  // ---------- Stesso passaggio scritto per tutti e due gli strumenti ----------
  // Titolo sopra il blocco: "UKE:", "(gtr)", "Uke intro:" -> 'uke' | 'guitar' | ''
  var IS_UKE = /\b(?:uke|uku|ukulele)\b/i, IS_GUITAR = /\b(?:guitar|gtr|guit|chitarra)\b/i;
  function titles(lines, blocks) {
    var tab = {}, now = '', used = false, at = {};
    blocks.forEach(function (b) { b.rows.forEach(function (r) { tab[r.line] = 1; }); });
    lines.forEach(function (l, i) {
      if (tab[i]) { at[i] = now; used = true; return; }
      if (!l.trim()) return;
      // il titolo vale per le tablature che seguono, fino al prossimo testo
      if (used) { now = ''; used = false; }
      var u = IS_UKE.test(l), g = IS_GUITAR.test(l);
      if (i > 0 && u !== g && l.trim().split(/\s+/).length <= 4) now = u ? 'uke' : 'guitar';
    });
    return at;
  }
  // Passaggio -> [{ m: note del gruppo (12 bit), top }]
  function passage(b) {
    return b.groups.map(function (g) {
      var m = 0, hi = -1;
      g.notes.forEach(function (n) { var p = b.tuning.open[n.row] + n.fret; m |= 1 << (p % 12); if (p > hi) hi = p; });
      return { m: m, top: hi % 12 };
    });
  }
  function noRepeats(p) { return p.filter(function (x, i) { return !i || p[i - 1].m !== x.m; }); }
  function bits(m) { var c = 0; for (; m; m &= m - 1) c++; return c; }
  // Quanta parte di a si ritrova in un tratto di b, in una tonalità qualsiasi
  // (0..1); strict: conta solo la nota più alta di ogni gruppo
  function likeness(a, b, strict) {
    var best = 0;
    for (var k = 0; k < 12; k++) {
      var row = [], i, j;
      for (j = 0; j <= b.length; j++) row[j] = 0;
      for (i = 1; i <= a.length; i++) {
        var m = ((a[i - 1].m << k) | (a[i - 1].m >> (12 - k))) & 4095, top = (a[i - 1].top + k) % 12, now = [i];
        for (j = 1; j <= b.length; j++) {
          var x = b[j - 1], same = x.top === top || (!strict && 2 * bits(m & x.m) >= bits(m | x.m));
          now[j] = Math.min(row[j - 1] + (same ? 0 : 1), row[j] + 1, now[j - 1] + 1);
        }
        row = now;
      }
      best = Math.max(best, 1 - Math.min.apply(null, row) / a.length);
    }
    return best;
  }
  // Segna b.twin sui blocchi da non convertire: lo stesso passaggio c'è già per
  // lo strumento scelto. Con i titoli ("GUITAR:" ... "UKE:") basta meno.
  function markTwins(an, to) {
    var at = titles(an.lines, an.blocks), all = [], titled = [];
    function title(b) { return at[b.rows[0].line] || ''; }
    an.blocks.forEach(function (b) {
      if (!b.tuning || b.tuning.id !== to) return;
      var p = passage(b);
      all = all.concat(p);
      if (title(b) === to) titled = titled.concat(p);
    });
    if (!all.length) return;
    var other = to === 'uke' ? 'guitar' : 'uke';
    an.blocks.forEach(function (b) {
      if (!foreign(b, to)) return;
      var p = passage(b), q = noRepeats(p);
      b.like = q.length > 1 ? likeness(q, noRepeats(all)) : 0;
      // le frasi corte si assomigliano per caso: devono coincidere nota per nota
      b.twin = b.like >= 0.65 && (q.length >= 8 || (p.length > 2 && likeness(p, all, true) >= 0.85));
      if (!b.twin && title(b) === other && titled.length) b.twin = likeness(q, noRepeats(titled)) >= 0.5;
    });
    // righe di uno stesso passaggio: se una c'è già, anche quelle attaccate
    function follow(b, a) {
      if (!a || !a.twin || b.twin || !(b.like >= 0.5)) return;
      var from = Math.min(a.rows[0].line, b.rows[0].line) + a.rows.length, to = Math.max(a.rows[0].line, b.rows[0].line);
      if (a.tuning.id === b.tuning.id && !/[a-z]{2}/i.test(an.lines.slice(from, to).join(''))) b.twin = true;
    }
    an.blocks.forEach(function (b, i) { follow(b, an.blocks[i - 1]); });
    for (var i = an.blocks.length - 2; i >= 0; i--) follow(an.blocks[i], an.blocks[i + 1]);
  }

  // ---------- Riscrittura ----------
  function rep(ch, n) { return n > 0 ? new Array(n + 1).join(ch) : ''; }

  // Corde del blocco riscritto, con i segni al loro posto:
  // [{ src: riga da cui prende etichetta e posizione, label, row, items, end }]
  function sameRows(block, sol) {
    var row0 = block.rows[0];
    return sol.strings.map(function (st) {
      var src = st.row >= 0 ? block.rows[st.row] : row0;
      var items = block.fixed[st.row >= 0 ? st.row : 0].filter(function (x) { return st.row >= 0 || x.bar; })
        .map(function (x) { return { col: x.col, text: x.text, bar: x.bar }; });
      return { src: src, label: st.row >= 0 ? src.label : (row0.label === row0.label.toLowerCase() ? st.label.toLowerCase() : st.label),
        row: st.row, items: items, end: src.end };
    });
  }
  /* Conversione: le corde nuove prendono il posto di quelle vecchie (hosts =
     righe originali usate, in ordine; le altre si aggiungono sotto). Battute e
     ripetizioni passano su tutte le corde, x e altri segni sulla corda libera
     più vicina. null se una scritta dentro il rigo non trova posto. */
  function convertedRows(block, sol, hosts) {
    var S = Infinity, E = 0, ns = block.rows.length, nt = sol.strings.length;
    block.rows.forEach(function (r) { S = Math.min(S, r.start); E = Math.max(E, r.end); });
    var labels = block.rows.map(function (r) { return r.label; }).join(''), lower = !!labels && labels === labels.toLowerCase();
    var sep = block.rows[0].sep, lab = labels ? 0 : 1; // senza etichette: una colonna in più
    var out = sol.strings.map(function (st, k) {
      return { src: { at: lab ? S : S - sep.length - 1, start: S, end: E, sep: sep }, row: k < hosts.length ? hosts[k] : -1,
        label: lower ? st.label.toLowerCase() : st.label, items: [], end: E };
    });
    var taken = out.map(function () { return {}; }), bars = commonBars(block), c;
    block.units.forEach(function (u) {
      var s = sol.put[u.id];
      if (s >= 0) for (var i = u.start; i <= u.end; i++) taken[s][i] = 1;
    });
    function add(s, col, text, bar) {
      out[s].items.push({ col: col, text: text, bar: bar });
      taken[s][col] = 1;
    }
    // "A+--", "I--": nella riga nuova l'inizio è sempre |, così va anche a capo
    if (/[+!I]/.test(bars[S])) bars[S] = '|';
    for (c in bars) if (bars[c] === 'I') bars[c] = '|';
    for (c in bars) for (var s = 0; s < nt; s++) add(s, Number(c), bars[c], true);
    // corda preferita per un segno della riga r: quella della nota più vicina della stessa riga
    function wish(r, col, word) {
      var near = null;
      if (word && hosts.indexOf(r) !== -1) return hosts.indexOf(r);
      block.units.forEach(function (u) {
        if (u.row === r && sol.put[u.id] >= 0 && (!near || Math.abs(u.start - col) < Math.abs(near.start - col))) near = u;
      });
      return near ? sol.put[near.id] : Math.max(0, Math.min(nt - 1, r - Math.round((ns - nt) / 2)));
    }
    function place(r, col, text, bar, word) {
      var w = wish(r, col, word), order = out.map(function (_, k) { return k; }).sort(function (a, b) { return Math.abs(a - w) - Math.abs(b - w) || a - b; });
      for (var i = 0; i < order.length; i++) {
        var free = true;
        for (var j = 0; j < text.length; j++) if (taken[order[i]][col + j]) free = false;
        if (!free) continue;
        for (j = 0; j < text.length; j++) add(order[i], col + j, text.charAt(j), bar);
        return true;
      }
      return false;
    }
    var mute = {}, lost = false;
    block.fixed.forEach(function (row, r) {
      var run = null;
      function flush() { if (run && !place(r, run.col, run.text, false, run.text.length > 1)) lost = true; run = null; }
      row.forEach(function (x) {
        if (run && x.col !== run.col + run.text.length) flush();
        if (x.text === '\u00ad') return; // trattino "invisibile": torna un trattino
        if (x.bar) {
          flush();
          if (!bars[x.col] && /\S/.test(x.text)) place(r, x.col, x.text, true);
        } else if (/x/i.test(x.text) && !run && !row.some(function (y) { return y.col === x.col + 1 && !y.bar && !/x/i.test(y.text); })) {
          (mute[x.col] = mute[x.col] || []).push([r, x.text]);
        } else if (run) run.text += x.text;
        else run = { col: x.col, text: x.text };
      });
      flush();
    });
    if (lost) return null;
    // corde mute: tante quante prima, finché ci stanno
    Object.keys(mute).forEach(function (c) {
      var m = mute[c], many = m.length === ns ? nt : Math.min(nt, m.length);
      for (var i = 0; i < many; i++) place(m[Math.min(i, m.length - 1)][0], Number(c), m[0][1], false);
    });
    out.lab = lab;
    return out;
  }

  // Righe nuove del blocco e colonne allargate: ins = [[colonna, quante], ...]
  function draw(block, sol, hosts) {
    var S = Infinity, E = 0;
    block.rows.forEach(function (r) { S = Math.min(S, r.start); E = Math.max(E, r.end); });
    var out = sol.to ? convertedRows(block, sol, hosts) : sameRows(block, sol);
    if (!out) return null;
    var lab = out.lab || 0;
    block.units.forEach(function (u) {
      var s = sol.put[u.id];
      if (s < 0) return; // tolta da un accordo
      var open = sol.strings[s].open, base = block.tuning ? block.tuning.open[u.row] : 0;
      u.syms.forEach(function (x) { out[s].items.push({ col: x.col, text: x.text, unit: u }); });
      u.notes.forEach(function (n) {
        var f = (block.tuning ? base - open : 0) + n.fret + sol.d + (sol.up && sol.up[u.id] ? 12 : 0);
        out[s].items.push({ col: n.col, text: String(f), note: n, unit: u });
        n.out = { s: s, fret: f };
      });
    });
    // 10 -> 9 per tutte le note di una colonna: il numero resta attaccato al
    // segno che segue (10h12 -> -9h11)
    block.groups.forEach(function (g) {
      var c = g.notes[0].col;
      var kept = g.notes.filter(function (n) { return n.out; });
      var all = kept.length && g.notes.every(function (n) { return n.col === c && n.w === 2 && (!n.out || n.out.fret < 10); });
      if (!all) return;
      var after = false, before = false;
      kept.forEach(function (n) {
        out[n.out.s].items.forEach(function (x) { if (x.col === c + 2 && !x.bar) after = true; if (x.col === c - 1 && !x.bar) before = true; });
      });
      if (after && !before) kept.forEach(function (n) { out[n.out.s].items.forEach(function (x) { if (x.note === n) x.col++; }); });
    });
    // le corde aggiunte in fondo (o in cima) e rimaste vuote non servono
    function idle(o) { return o.row < 0 && !o.items.some(function (x) { return x.unit; }); }
    var skip = 0;
    if (!sol.to) {
      while (idle(out[out.length - 1])) out.pop();
      while (idle(out[0])) { out.shift(); skip++; }
    }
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
    return { rows: rows, ins: ins, lab: lab, grow: sum(ins.map(function (x) { return x[1]; })) };
  }
  function pad(s, n) { return s.length > n ? s.slice(0, n) : s + rep(' ', n - s.length); }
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

  /* Traspone le tablature di un testo e, con opts.to, le converte.
     pieces(riga, spans) (facoltativa): traspone gli accordi scritti sulla stessa
     riga di una tablatura e restituisce i pezzi di riga fuori dalle corde.
     opts: { to: 'uke' | 'guitar' (facoltativo), lowG: ukulele con il Sol basso }
     -> { text, spans: riga -> [[da, a], ...] (corde, da non toccare),
          done: riga -> true (accordi già trasposti), blocks } */
  function transpose(text, n, pieces, opts) {
    var to = opts && opts.to, lowG = !!(opts && opts.lowG), same = { text: text, spans: {}, done: {}, blocks: [] };
    if (!n && !to) return same;
    var an = analyze(text), lines = an.lines, raw = text.split('\n'), blocks = an.blocks;
    var away = to ? convertible(an, to) : [];
    if (!blocks.length || (!n && !away.length)) return same;
    away.forEach(function (b) { b.away = true; });
    var N = lines.length, segs = lines.map(function () { return []; }), out = raw.slice(), i;
    blocks.forEach(function (b) { b.rows.forEach(function (r, k) { segs[r.line].push({ b: b, k: k, r: r }); }); });
    segs.forEach(function (s) { s.sort(function (a, b) { return a.r.at - b.r.at; }); });
    function outside(l) {
      var s = '', last = 0;
      segs[l].forEach(function (x) { s += lines[l].slice(last, x.r.at) + ' '; last = x.r.end; });
      return s + lines[l].slice(last);
    }
    var kinds = lines.map(function (l, k) { return segs[k].length ? 'tab' : Reflow.classify(l); });

    var low = to === 'uke' ? Math.min.apply(null, targetStrings(to, lowG).map(function (x) { return x.open; })) : 0;
    var octave = to === 'uke' && away.length ? songOctave(away, n, low) : 0, known = {};
    // blocchi uguali (un riff ripetuto) si diteggiano una volta sola
    function once(b, kind, make) {
      var key = kind + JSON.stringify([b.tuning, b.harmonics, b.rows.map(function (r) { return [r.label, r.sep, r.start - b.rows[0].start, r.body]; })]);
      return known[key] || (known[key] = make());
    }
    // righe originali che ospitano le nt corde nuove: prima quelle con altro scritto accanto
    function hostRows(b, nt) {
      var busy = [], free = [];
      b.rows.forEach(function (r, k) { (outside(r.line).trim() || segs[r.line].length > 1 ? busy : free).push(k); });
      return busy.concat(free).slice(0, nt).sort(function (x, y) { return x - y; });
    }
    blocks.forEach(function (b) {
      b.first = b.rows[0].line; b.last = b.rows[b.rows.length - 1].line;
      b.gone = [];
      if (b.away) {
        var inline = b.rows.length < 4 && b.rows.some(function (r) { return /[^\W\dx_]/i.test(outside(r.line)); });
        b.conv = once(b, to + inline, function () { return convert(b, n, to, lowG, octave, inline); });
        if (b.conv.how !== 'none') {
          var hosts = hostRows(b, b.conv.strings.length);
          b.sol = b.conv;
          b.draw = draw(b, b.sol, hosts);
          if (b.draw) { b.gone = b.rows.filter(function (_, k) { return hosts.indexOf(k) === -1; }); return; }
        }
        b.conv = { how: 'none' };
      }
      if (!n) { b.sol = { how: 'same', oct: 0 }; return; }
      // una riga nuova in alto (o in mezzo) non deve separare accordi e parole
      var alone = b.rows.every(function (r) { return segs[r.line].length === 1 && !lines[r.line].slice(0, r.at).trim(); });
      var below = b.rows.every(function (r) { return segs[r.line].length === 1; });
      var top = b.tuning && b.tuning.id === 'uke' && b.tuning.first === 0, extend = alone || (below && top);
      b.sol = once(b, 'n' + extend, function () { return solve(b, n, extend, lowG); });
      if (b.sol.how !== 'none') b.draw = draw(b, b.sol);
    });

    // più corde di prima, e sotto continua il blocco accanto: le corde in più
    // vanno su quelle righe, se lì c'è posto
    function guestLines(b) {
      var out = [], need = b.sol.strings.length - b.rows.length;
      for (var l = b.last + 1; out.length < need && l < N && segs[l].length; l++) {
        if (lines[l].slice(Math.max(0, b.rows[0].at - 1), b.rows[0].end + 1).trim()) return [];
        // tutto ciò che viene prima sulla riga deve essere già composto
        if (segs[l].some(function (x, k) { return x.r.at < b.rows[0].at && k >= used[l]; })) return [];
        out.push(l);
      }
      return out;
    }
    // righe con le corde: si ricompongono da sinistra a destra
    var acc = {}, pre = {}, used = {}, spans = {}, done = {}, left = {}, extra = {}, insAt = {};
    segs.forEach(function (s, l) {
      if (!s.length) return;
      var sp = s.map(function (x) { return [x.r.at, x.r.end]; });
      var p = n && pieces && /[A-Za-z]/.test(outside(l)) ? pieces(lines[l], sp) : null;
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
        if (min && b.draw && b.draw.lab && !/\s$/.test(t)) min++; // l'etichetta nuova non si attacca alla parola prima
        shift = Math.max(shift, min - r.at);
      });
      var guests = b.sol.to ? guestLines(b) : [];
      guests.forEach(function (l) {
        var full = (acc[l] + pre[l][used[l]]).replace(/\s+$/, '').length;
        shift = Math.max(shift, full ? full + 1 - b.rows[0].at : 0);
      });
      if (shift) (insAt[b.first] = insAt[b.first] || []).push([b.rows[0].at, shift - left[b.first]]);
      if (b.draw && b.draw.lab) (insAt[b.first] = insAt[b.first] || []).push([b.rows[0].at, 1]);
      var rows = b.draw ? b.draw.rows : b.rows.map(function (r, k) { return { row: k, label: r.label, src: r, body: r.body }; });
      var above = 'top' + b.first; // dopo quale riga originale inserire le corde aggiunte
      rows.forEach(function (o) {
        var at = o.src.at + shift;
        var s = o.label + o.src.sep + o.body;
        o.at = at;
        if (o.row < 0 && guests.length) { // accanto alle corde di un altro blocco
          o.line = guests.shift();
          acc[o.line] = pad((acc[o.line] + pre[o.line][used[o.line]]).replace(/\s+$/, ''), at) + s;
          pre[o.line][used[o.line]] = '';
          spans[o.line].push([at, acc[o.line].length]);
          left[o.line] = Math.max(left[o.line], acc[o.line].length - o.src.end);
          return;
        }
        if (o.row < 0) {
          var list = extra[above] = extra[above] || [], k = 0;
          // due blocchi affiancati: le corde aggiunte stanno sulle stesse righe
          while (k < list.length && (!b.sol.to || list[k].text.length >= at)) k++;
          if (k === list.length) list.push({ text: '', spans: [] });
          list[k].text = pad(list[k].text, at) + s;
          list[k].spans.push([at, list[k].text.length]);
          o.extra = [above, k];
          return;
        }
        var l = b.rows[o.row].line, t = acc[l] + pre[l][used[l]];
        above = l;
        t = pad(t, at) + s;
        spans[l].push([at, t.length]);
        acc[l] = t;
        used[l]++;
        left[l] = t.length - b.rows[o.row].end;
      });
      // corde di troppo: al loro posto spazi, se sulla riga c'è altro
      b.gone.forEach(function (r) {
        var grow = shift + b.draw.lab + b.draw.grow;
        acc[r.line] = pad(acc[r.line] + pre[r.line][used[r.line]], r.end + grow);
        used[r.line]++;
        left[r.line] = grow;
      });
      if (b.draw && b.draw.ins.length) insAt[b.first] = (insAt[b.first] || []).concat(b.draw.ins);
      b.shift = shift + (b.draw ? b.draw.lab : 0);
    });
    var removed = {};
    segs.forEach(function (s, l) {
      removed[l] = s.length > 0 && !(acc[l] + pre[l][used[l]]).trim();
    });
    Object.keys(acc).forEach(function (l) {
      var t = acc[l] + pre[l][used[l]];
      // riga rimasta com'era: anche le sue tabulazioni restano
      if (!n && segs[l].every(function (x) { return !x.b.sol.to && !x.b.shift; }) && !segs[l].some(function (x) { return x.b.gone.length; }) && t === lines[l]) { delete spans[l]; return; }
      out[l] = (removed[l] || segs[l].some(function (x) { return x.b.gone.length; }) ? t.replace(/\s+$/, '') : t) + (/\r$/.test(raw[l]) ? '\r' : '');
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
      var how = b.sol.how, msgs = [];
      if (how === 'convert') msgs.push(convertNotice(b, b.sol));
      else if (b.away) msgs.push('⚠ tab per ' + sourceName(b.tuning) + ', non convertita');
      if (how === 'none') msgs.push(NOTE_NO);
      if (how === 'octave') msgs.push(b.sol.oct > 0 ? NOTE_UP : NOTE_DOWN);
      if (!msgs.length) return;
      var at = b.first;
      // mai in mezzo a un altro blocco che sta sulle stesse righe
      blocks.forEach(function (o) { if (o.first < at && o.last >= at) at = o.first; });
      while (at > 0 && !segs[at - 1].length && lines[at - 1].trim() && marks(at - 1)) at--;
      if (!notice[at]) notice[at] = [];
      msgs.forEach(function (msg) { if (notice[at].indexOf(msg) === -1) notice[at].push(msg); });
    });

    // montaggio: avvisi, corde aggiunte, righe
    var res = [], rs = {}, rd = {}, where = {}, exAt = {};
    function addExtra(l) {
      (extra[l] || []).forEach(function (t, k) { exAt[l + '/' + k] = res.length; rs[res.length] = t.spans; res.push(t.text); });
    }
    for (i = 0; i < N; i++) {
      (notice[i] || []).forEach(function (t) { res.push(t); });
      addExtra('top' + i);
      where[i] = res.length;
      if (removed[i]) { addExtra(i); continue; }
      if (spans[i]) rs[res.length] = spans[i];
      if (done[i]) rd[res.length] = true;
      res.push(out[i]);
      addExtra(i);
    }
    return {
      text: res.join('\n'), spans: rs, done: rd,
      blocks: blocks.map(function (b) {
        return { how: b.sol.how, oct: b.sol.oct, line: b.first, rows: b.rows, tuning: b.tuning, notes: b.notes, unclear: b.unclear, harmonics: b.harmonics,
          units: b.units, groups: b.groups, shift: b.shift, twin: !!b.twin, away: !!b.away, to: b.sol.to,
          raised: b.sol.raised || 0, dropped: b.sol.dropped || 0, up: b.sol.up || {},
          lines: b.rows.map(function (r) { return where[r.line]; }),
          // righe nuove: riga del testo prodotto, etichetta, colonna del corpo
          out: (b.draw ? b.draw.rows : []).map(function (o) {
            return { line: o.extra ? exAt[o.extra[0] + '/' + o.extra[1]] : where[o.line !== undefined ? o.line : b.rows[o.row].line], row: o.row, label: o.label, body: o.body, start: o.src.start + b.shift, longer: o.longer };
          }) };
      })
    };
  }

  // Blocchi da convertire per lo strumento scelto (senza quelli già scritti)
  function convertible(an, to) {
    if (!an.blocks.some(function (b) { return foreign(b, to); })) return [];
    markTwins(an, to);
    return an.blocks.filter(function (b) { return foreign(b, to) && !b.twin; });
  }
  // Strumento per cui è scritta la parte da convertire ('' se non ce n'è)
  function writtenFor(text, to) {
    var list = convertible(analyze(text), to);
    return list.length ? sourceName(list[0].tuning) : '';
  }

  root.Tabs = { transpose: transpose, analyze: analyze, hasTabs: hasTabs, writtenFor: writtenFor, isNotice: function (l) { return NOTICE.test(l); } };
})(typeof window !== 'undefined' ? window : module.exports);
