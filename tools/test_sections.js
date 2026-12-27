#!/usr/bin/env node
/* Verifica il riconoscimento dei nomi delle sezioni (sections.js).

   Uso: node tools/test_sections.js [cartella] [-v]     (-v: etichette per frequenza)

   - esempi: cosa si colora (tra « e ») e cosa no;
   - su tutte le canzoni, anche mandate a capo: togliendo i tag HTML il testo è
     identico, e nella modalità A capo si colorano le stesse lettere.
   Esce con codice 1 se trova errori. */
'use strict';
var fs = require('fs');
var path = require('path');
var Sections = require('../sections.js').Sections;
var Reflow = require('../reflow.js').Reflow;

var args = process.argv.slice(2), verbose = args.indexOf('-v') !== -1;
var root = args.filter(function (a) { return a !== '-v'; })[0] || path.join(__dirname, '..', 'songs');
var errors = [];

function mark(line) {
  var out = '', last = 0;
  Sections.find(line).forEach(function (r) { out += line.slice(last, r[0]) + '«' + line.slice(r[0], r[1]) + '»'; last = r[1]; });
  return out + line.slice(last);
}
[
  '«[Chorus]»', '«[Verse 2]»', '«[Pre-Chorus]»', '«[Chorus x2]»', '«[Verse/main riff]»', '«[Instrumental outro]»',
  '  «[Intro]» [Am] [Sol]', '[F][C]«[Riff]» x4', '«[2nd chorus]»', '«[Guitar solo]»',
  '«(Chorus)»', '«(Rit. Solo Strumentale)»', '«(coro)» RE SOL', '«(INTERLUDE:)» C F G (x4)',
  '«Chorus:»', '«Chorus :»', '«INTRO:» C F G (x2)', '«Verse2:»', '«Intro (x2):» C', '«Stacco:»  Am  F', '«1st verse :»',
  '«Chorus»', '«Verse 1»', '«Chorus x3»', '«Intro (x2)»', '«CHORUS (x2)»', '«Bridge 1 x1»', '«Solo»', '«Ritornello»',
  '«Assolo finale (ad lib)»', '«Riff»        C#', '«VERSE»    D    C', '«Break»  E  B  C#m  B', '«Break» E  B  C#m',
  // versi, accordi, tablature
  'Solo una macchia sui vestiti di Chanel', 'Break my fall', 'Break the silence', 'solo per cantarti così',
  'verso un mondo di sogni,', 'verso la fine lento arranco', 'Hook me up a new revolution, cause this one is a lie',
  'solo nella mia casetta', "Gianluigi. Solo un cognome:", 'Solo una cosa: te', '(solo per te amore)',
  'è il mio solo svago', 'Coros', "Rit's", 'Versò', 'Lick the dust from your eye.',
  '[Am] [Sol] [Do]', '[Sol]', '[Numb]', '[x2]', 'A|-1-2-3-[riff]-|', 'E|-----------|', 'Riff1 ---2--2-----  Riff2 ---2---',
  'First break - 0:33 on the video', ''
].forEach(function (want) {
  var got = mark(want.replace(/[«»]/g, ''));
  if (got !== want) errors.push(['esempio', want, got]);
});

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce(function (acc, e) {
    var p = path.join(dir, e.name);
    if (e.isDirectory()) return acc.concat(walk(p));
    return /\.txt$/i.test(e.name) ? acc.concat([p]) : acc;
  }, []);
}
var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
var RAW = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
function esc(s) { return s.replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
function text(html) { return html.replace(/<[^>]*>/g, '').replace(/&[^;]+;/g, function (e) { return RAW[e]; }); }
function colored(html) { return text((html.match(/<span class="sec">[^]*?<\/span>/g) || []).join('')).replace(/\s/g, ''); }

// gli accordi dentro e accanto alle etichette restano ben annidati
[
  ['<b class="ch">Am</b> [Riff <b class="ch">Em</b>] <b class="ch">C</b>', [[3, 12]], '<b class="ch">Am</b> <span class="sec">[Riff Em]</span> <b class="ch">C</b>'],
  ['Solo &amp; riff: <b class="ch">C</b>', [[0, 12]], '<span class="sec">Solo &amp; riff:</span> <b class="ch">C</b>'],
  ['<b class="ch">[C]</b>[Riff]<b class="ch">[G]</b>', [[3, 9]], '<b class="ch">[C]</b><span class="sec">[Riff]</span><b class="ch">[G]</b>']
].forEach(function (c) {
  var got = Sections.paint(c[0], c[1]);
  if (got !== c[2]) errors.push(['colore', c[2], got]);
});

var files = walk(root).sort(), count = {}, total = 0, songs = 0;
files.forEach(function (f) {
  var plain = Reflow.expandTabs(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')), lines = plain.split('\n');
  var found = lines.map(Sections.find), n = 0;
  var html = lines.map(function (l, i) {
    found[i].forEach(function (r) { var k = l.slice(r[0], r[1]).toLowerCase(); count[k] = (count[k] || 0) + 1; n++; });
    return Sections.paint(esc(l), found[i]);
  }).join('\n');
  if (text(html) !== plain) errors.push(['testo cambiato', f]);
  total += n;
  if (n) songs++;
  [24, 30, 45].forEach(function (W) {
    var d = {}, out = Reflow.reflow(plain, W, d), rows = out.split('\n');
    if (d.src.length !== rows.length) errors.push(['righe senza provenienza', f, W]);
    var map = Sections.mapWrapped(found, rows, d.src);
    var wrapped = rows.map(function (l, i) { return Sections.paint(esc(l), map[i]); }).join('\n');
    if (text(wrapped) !== out) errors.push(['testo a capo cambiato', f, W]);
    if (colored(wrapped) !== colored(html)) errors.push(['etichette a capo diverse', f, W]);
  });
});
console.log(files.length + ' canzoni, ' + total + ' etichette in ' + songs + ' canzoni, errori ' + errors.length);
if (verbose) {
  Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).forEach(function (k) { console.log(count[k] + '\t' + k); });
}
errors.slice(0, 20).forEach(function (e) { console.log('   ' + e.join(' | ')); });
process.exit(errors.length ? 1 : 0);
