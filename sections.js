/* Nomi delle sezioni ([Intro], Chorus:, (Rit.) ...) nel testo delle canzoni:
   solo riconoscimento e colore, il testo non cambia mai.

   Sections.find(riga) -> [[inizio, fine], ...]:
   - tra quadre, ovunque nella riga: [Chorus], [Verse 2], [Verse/main riff];
   - senza quadre solo a inizio riga: (Chorus) ..., Chorus: ... (fino ai due
     punti), oppure Chorus x3 / Verse 1 / Intro (x2) da soli sulla riga, o
     seguiti da un largo spazio e soli accordi ("Riff      C#").
   Dopo il nome si accettano solo numeri, ripetizioni e poche parole di
   servizio: "Solo una macchia sui vestiti" e "Break my fall" restano versi.

   Va usato sulle righe originali, non su quelle già mandate a capo: un verso
   spezzato può lasciare "solo" all'inizio di una riga. */
(function (root) {
  'use strict';

  // Nomi che non si confondono con l'inizio di un verso...
  var CLEAR = 'intro|verses?|vers|(?:pre|post)[- ]?(?:chorus|verse|bridge)|chorus(?:es)?|refrain|bridge|outro|riff|' +
    'interlude|intermezzo|instrumental|strofa|ritornello|rit\\.?|ref\\.|assolo|strumentale|inciso|stacco|' +
    'chrous|brigde|intrumental'; // refusi presenti nella raccolta
  // ...e parole comuni anche nei testi
  var COMMON = 'solo|ending|coda|break|hook|lead[- ]in|lead|lick|middle|verso|coro|ponte|finale';
  // Prima del nome: "2nd verse", "Guitar solo"
  var BEFORE = '(?:(?:1st|2nd|3rd|\\d+th|first|second|third|last|final|main|guitar|gtr|bass|piano|keyboard|synth|sax|' +
    'saxophone|flute|violin|harmonica|trumpet|uke) ){0,2}';
  var END = '(?![a-z\\u00c0-\\u024f\'\u2019])';
  var KEY = new RegExp('^(?:' + CLEAR + '|' + COMMON + ')' + END, 'i');
  var HEAD = new RegExp('^' + BEFORE + '(?:' + CLEAR + '|' + COMMON + ')' + END, 'i');
  var CLEAR_HEAD = new RegExp('^' + BEFORE + '(?:' + CLEAR + ')' + END, 'i');
  // tra quadre il nome può stare più avanti: [Riff intro], [Slow guitar solo]
  var IN_TAG = new RegExp('^[^a-z0-9]*(?:[^\\s\\/]+[\\s\\/]+){0,2}(?:' + CLEAR + '|' + COMMON + '|pre$)' + END, 'i');
  // Dopo il nome: numeri, "x2", "2x", "B.1", "(...)", segni e parole di servizio
  var AFTER = /^(?:x ?\d+|\d+(?: ?x)?|\([^()]*\)|[-\/&+,.](?![-\/&+,.])|(?:one|two|three|four|and|chords?|tab|riff|part|picking|acoustic|clean|guitar|guit|uke|bass|piano|keyboard|jam|melody|fill|fade(?: ?(?:in|out))?|again|repeat|twice|musica)(?![a-z]))/i;
  var LETTER = /^[A-H](?:\.\d+)?(?![\w#])/; // "Riff B", "Lead C.2": solo maiuscole
  var TAB_RE = /^\s*[A-Ga-g][#b]?\s*[|:]?-*[|:]?[-0-9hpbr\/\\~x|]{4,}/; // come in app.js
  var CHORD = /^(?:[A-G]|Do|Re|Mi|Fa|Sol|La|Si|DO|RE|MI|FA|SOL|LA|SI)[#b]?(?:maj|min|m|M|dim|aug|sus|add|[-+#b\d])*(?:\/[A-G][#b]?)?\*?$/;
  var FILLER = /^(?:x\d+|\d+x|[-|\/.,:]+)$/i;
  // filtro veloce: quasi tutte le righe si scartano qui
  var MAYBE = new RegExp('\\[|^\\s*\\(?' + BEFORE + '(?:' + CLEAR + '|' + COMMON + ')', 'i');

  // s è un'etichetta e nient'altro?
  function isLabel(s) {
    var m = HEAD.exec(s);
    if (!m) return false;
    s = s.slice(m[0].length);
    var letter = false; // una sola: "Riff B" sì, "Intro E A B" sono accordi
    while ((s = s.replace(/^\s+/, ''))) {
      m = KEY.exec(s) || AFTER.exec(s);
      if (!m && !letter && (m = LETTER.exec(s))) letter = true;
      if (!m) return false;
      s = s.slice(m[0].length);
    }
    return true;
  }
  function onlyChords(s) {
    var n = 0;
    return s.split(/[\s|()]+/).every(function (t) {
      if (!t || FILLER.test(t)) return true;
      n++;
      return CHORD.test(t);
    }) && n > 0;
  }

  // Etichetta senza quadre a inizio riga -> [inizio, fine] o null
  function atStart(line) {
    var from = line.search(/\S/), s = line.slice(from).replace(/\s+$/, ''), m, i;
    if ((m = /^\(([^()]{1,40})\)/.exec(s))) {
      return CLEAR_HEAD.test(m[1]) || isLabel(m[1].replace(/:\s*$/, '')) ? [from, from + m[0].length] : null;
    }
    // i due punti fuori dalle parentesi: "Intro (x2): C F G"
    m = /^(?:[^:()]|\([^()]*\))*:(?!\d)/.exec(s);
    if (m && isLabel(m[0].slice(0, -1))) return [from, from + m[0].length];
    if (isLabel(s)) return [from, from + s.length];
    i = s.search(/\s{2,}|\t/);
    if (i > 0 && onlyChords(s.slice(i))) {
      i = s.slice(0, i).replace(/ [A-G]$/, '').length; // "Break E  B  C#m": anche E è un accordo
      if (isLabel(s.slice(0, i))) return [from, from + i];
    }
    return null;
  }

  function find(line) {
    if (!MAYBE.test(line) || TAB_RE.test(line)) return [];
    var out = [], re = /\[([^\]]*)\]/g, m, first = atStart(line);
    if (first) out.push(first);
    while ((m = re.exec(line))) {
      if (first && m.index < first[1]) continue;
      if (IN_TAG.test(m[1])) out.push([m.index, m.index + m[0].length]);
    }
    return out;
  }

  // Etichette di un testo mandato a capo: found = find() di ogni riga di
  // partenza, src = [riga, colonna] da cui viene ogni riga prodotta (reflow.js)
  function mapWrapped(found, lines, src) {
    return lines.map(function (line, i) {
      var at = src[i], out = [];
      (at && found[at[0]] || []).forEach(function (r) {
        var a = Math.max(0, r[0] - at[1]), b = Math.min(line.length, r[1] - at[1]);
        if (a < b) out.push([a, b]);
      });
      return out;
    });
  }

  // Riga già in HTML (testo con escape e <b class="ch">): colora i tratti
  // indicati. Dentro un'etichetta gli accordi prendono il suo colore.
  function paint(html, ranges) {
    if (!ranges.length) return html;
    var pos = 0, k = 0, inside = false, bold = false;
    return html.replace(/<b class="ch">|<\/b>|&[^;]+;|[^<&]/g, function (t) {
      var out = '';
      if (t.charAt(0) === '<') {
        bold = t.charAt(1) === 'b';
        return inside ? '' : t;
      }
      if (inside && pos === ranges[k][1]) { out += '</span>' + (bold ? '<b class="ch">' : ''); inside = false; k++; }
      if (!inside && k < ranges.length && pos === ranges[k][0]) { out += (bold ? '</b>' : '') + '<span class="sec">'; inside = true; }
      pos++;
      return out + t;
    }) + (inside ? '</span>' : '');
  }

  root.Sections = { find: find, mapWrapped: mapWrapped, paint: paint };
})(typeof window !== 'undefined' ? window : module.exports);
