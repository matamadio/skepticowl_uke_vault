# Skepticowl's song vault

Sito statico (HTML + CSS + JavaScript, niente framework e niente backend) per
leggere da telefono e PC la raccolta di tab e accordi per ukulele in `.txt`.
Gira su GitHub Pages e funziona anche offline.

Le canzoni nel repository adesso sono solo **esempi**
(generati da `tools/esempi/`): vengono sostituiti alla prima esecuzione del
build sulla cartella vera.

## Cosa c'è

| File | A cosa serve |
| --- | --- |
| `tools/build.py` | Legge la cartella dei `.txt`, li converte in UTF-8 e genera `songs/` + `songs.json` |
| `artists.json` | Alias degli artisti → nome giusto (es. `"APC": "A Perfect Circle"`) |
| `song_artists.json` | Artista dei file senza ` - ` nel nome (es. `"Misirlou": "Dick Dale"`) |
| `tags.json` | Tag per i filtri (*Cantautori*, *Demenziale*…): artisti, canzoni, cartelle |
| `videos.json` | Video YouTube da mostrare in fondo alle canzoni (nome del file → link) |
| `config.json` | Sezioni a parte (`cazzate`), cartella dei canzonieri e PDF da escludere |
| `index.html`, `app.js`, `style.css` | L'app: elenco + visualizzatore |
| `compat.js` | Funzioni mancanti nei browser vecchi (Firefox 52 sul tablet Android 4.0); in quelli recenti non fa nulla |
| `sw.js`, `manifest.webmanifest`, `icons/` | App installabile e uso offline |
| `songs/`, `songs.json`, `songs-history.json`, `canzonieri/`, `canzonieri.json` | **Generati** dal build: non modificarli a mano |
| `reflow.js`, `tools/test_reflow.js` | Modalità *A capo* e il suo test su tutte le canzoni (`node tools/test_reflow.js`, gira anche su GitHub a ogni modifica) |
| `sections.js`, `tools/test_sections.js` | Nomi delle sezioni (`[Chorus]`, `Intro:`…) da colorare e il suo test su tutte le canzoni (`node tools/test_sections.js`; `-v` elenca le etichette per frequenza) |
| `tabs.js`, `tools/test_tabs.js` | Trasposizione delle tablature e conversione fra ukulele e chitarra, con il test su tutte le canzoni: trasposizione da -11 a +11, conversione nei due versi (e con il Sol basso) da -5 a +6 (`node tools/test_tabs.js`; `-v` elenca i blocchi non trasposti e non convertiti) |
| `tools/Aggiorna sito.bat`, `tools/aggiorna.bat` | Aggiornamento con un doppio clic dalla cartella Uke |
| `vendor/pdfjs/` | PDF.js (Mozilla, licenza Apache 2.0) per mostrare gli spartiti PDF nella pagina |
| `tools/esempi/` | Txt di prova (tab, accordi allineati, cp1252, UTF-16, righe lunghe) |

## Prima installazione

Serve Python 3.9 o più recente (solo libreria standard) e Git.

1. **Clona il repository fuori da Dropbox** (Dropbox e la cartella `.git` non
   vanno d'accordo), per esempio in `C:\progetti`:

   ```bat
   cd C:\progetti
   git clone https://github.com/matamadio/skepticowl_uke_vault.git
   cd skepticowl_uke_vault
   ```

2. **Genera il sito dai tuoi file**:

   ```bat
   python tools/build.py "X:\Dropbox\Public\Uke"
   ```

   Il build:
   - prende i `.txt` della cartella `Uke` e quelli di `Uke\cazzate` (non
     delle sue sottocartelle), che nel sito compaiono in una sezione a parte
     sotto l'elenco principale. Le altre sottocartelle (`midi/`,
     `JDuetti/`, ...) sono escluse e il riepilogo le elenca. Per includere
     tutto aggiungi `--sottocartelle`;
   - copia i PDF di `Uke\canzonieri` (non delle sue sottocartelle) per la
     pagina *Canzonieri*, tranne quelli esclusi in `config.json`;
   - esclude sempre i file il cui nome inizia con `_` (`.txt` e PDF): è il
     modo più rapido per nascondere una canzone o un canzoniere;
   - mette nell'elenco anche gli **spartiti in PDF** della cartella `Uke` (e
     di `cazzate`): stesso nome `Artista - Titolo.pdf`, stessi artisti, tag e
     video dei `.txt`, con l'etichetta *PDF*. Il PDF si vede direttamente nella
     pagina della canzone, anche sul telefono (con PDF.js, in `vendor/pdfjs`),
     e resta disponibile offline dopo la prima apertura. I PDF oltre 95 MB vengono saltati (GitHub li rifiuta);
   - ignora tutto ciò che non è `.txt` o `.pdf` (pdf, docx, gp5, midi, immagini, `.lnk`);
   - riconosce la codifica (UTF-16 con BOM, UTF-8 con o senza BOM,
     altrimenti cp1252) e salva tutto in UTF-8; spazi e tab restano identici,
     cambia solo il fine riga (CRLF → LF);
   - **cancella e ricrea** `songs/`, `songs.json`, `canzonieri/` e
     `canzonieri.json`;
   - stampa un riepilogo (codifiche, cartelle, file ignorati) e l'elenco
     degli artisti che sembrano scritti in modi diversi.

3. **Controlla in locale** (facoltativo):

   ```bat
   python -m http.server 8000
   ```

   e apri <http://localhost:8000>. (Aprire `index.html` con doppio clic non
   funziona: il browser blocca il caricamento di `songs.json`.)

4. **Commit e push**:

   ```bat
   git add -A
   git commit -m "Canzoni aggiornate"
   git push
   ```

5. **Attiva GitHub Pages**: su GitHub vai in *Settings → Pages*, alla voce
   *Build and deployment* scegli *Source: Deploy from a branch*, branch
   `main`, cartella `/ (root)`, poi *Save*. Dopo un paio di minuti il sito è su
   <https://matamadio.github.io/skepticowl_uke_vault/>.

> Il repository è pubblico: chiunque abbia il link può leggere i testi.

## Aggiornare le canzoni

### Con un doppio clic (consigliato)

Una volta sola: copia `tools\Aggiorna sito.bat` nella cartella delle canzoni
(`X:\Dropbox\Public\Uke`). Se il repository sul PC non è in
`C:\Users\matti\Documents\GitHub\skepticowl_uke_vault`, apri il file con il
Blocco note (tasto destro → Modifica) e correggi la riga `REPO`.

Da quel momento, dopo aver aggiunto o modificato delle canzoni, fai doppio clic
su **Aggiorna sito.bat** nella cartella Uke. Il file fa tutto da solo:

1. scarica gli aggiornamenti da GitHub (`git pull`);
2. rigenera la lista delle canzoni dalla cartella Uke (`tools/build.py`);
3. salva le modifiche (`git add` + `git commit`), oppure dice che non c'è
   niente da aggiornare;
4. pubblica (`git push`).

La finestra resta aperta alla fine, con il riepilogo del build o l'eventuale
errore spiegato. Servono Python e Git installati (gli stessi dei comandi
qui sotto). Il lavoro vero lo fa `tools\aggiorna.bat`, che arriva con
`git pull`: le correzioni future non richiedono di ricopiare niente.

### A mano

Ogni volta che aggiungi, modifichi, rinomini o cancelli dei txt in Dropbox:

```bat
cd C:\progetti\skepticowl_uke_vault
git pull
python tools/build.py "X:\Dropbox\Public\Uke"
git add -A
git commit -m "Canzoni aggiornate"
git push
```

Pages si aggiorna da solo dopo il push. Sul telefono basta riaprire il sito
con la rete attiva: l'elenco si aggiorna e le canzoni nuove o modificate
vengono scaricate per l'offline.

### Nomi dei file

- `Artista - Titolo.txt` → artista e titolo. Si divide sul primo ` - `
  (o ` – `, trattino medio; va bene anche `Artista- Titolo`).
- Per i file **senza separatore** l'artista si prende da `song_artists.json`
  (nome del file senza `.txt` → artista; maiuscole e accenti non contano):

  ```json
  { "Hit the road Jack": "Ray Charles", "Misirlou": "Dick Dale" }
  ```

  Quelli che restano senza artista finiscono in fondo, sotto "Senza artista",
  e il build li elenca: aggiungili lì oppure rinomina il file in
  `Artista - Titolo.txt` (rinominare però azzera preferito e contatori).
- **Lo stesso artista scritto in modi diversi viene unito da solo**: non
  contano maiuscole, accenti, spazi doppi, punteggiatura, `The` davanti
  (o `, The` in fondo) e `&` al posto di `and`. Per esempio `The Beatles`,
  `beatles`, `Beatles, The` e `Beatles` diventano un solo artista, e così
  `Fabrizio De Andrè` / `Fabrizio de Andre` o `Guns N' Roses` / `Guns N Roses`.
  Come nome viene mostrata la grafia più usata, evitando quelle tutte
  minuscole o con `, The` in fondo. Il build stampa l'elenco di cosa ha unito.
- I nomi **quasi** uguali (refusi come `Roling Stones` / `Rolling Stones`)
  invece non vengono uniti da soli, perché potrebbero essere artisti
  diversi (`Blur` / `Blue`): il build li elenca alla fine. Se sono lo stesso
  artista, e per le abbreviazioni come `APC`, aggiungi un alias in
  `artists.json` (anche le chiavi degli alias ignorano maiuscole, accenti,
  spazi e `The`), poi rilancia il build:

  ```json
  {
    "APC": "A Perfect Circle",
    "Elio": "Elio e le storie tese",
    "Elio e le stori tese": "Elio e le storie tese"
  }
  ```

- L'id di una canzone dipende dal suo percorso, quindi rinominare o spostare
  un file gli cambia l'id. Il build però ricorda le canzoni che non ci sono più
  in `songs-history.json`, e l'app **ritrova da sola le canzoni rinominate**
  (contenuto identico, oppure stesso artista e titolo) in playlist, preferiti e
  contatori. Quelle davvero tolte compaiono nelle playlist con il vecchio nome
  ("non più nella raccolta").

### Tag (tags.json)

I filtri a chip sotto la ricerca (*Strumentali*, *Cantautori*, *Demenziale*…)
vengono da `tags.json`, che si modifica a mano come `artists.json`. Per ogni
tag:

```json
"Cantautori": {
  "artisti": ["Fabrizio de Andrè", "Franco Battiato"],
  "canzoni": ["Bob Dylan - Hurricane"],
  "cartelle": ["cazzate"],
  "escludi": ["Franco Battiato - Strumentale X"]
}
```

- `artisti`: tutti i brani di quegli artisti (maiuscole, accenti e "The" non
  contano); `canzoni`: singoli file, senza `.txt`; `cartelle`: tutta una
  cartella; `escludi`: file da togliere dal tag.
- Due tag si calcolano da soli: `"auto": "strumentali"` (brani quasi senza
  testo) e `"auto": "facili"` (al massimo 5 accordi semplici). Anche lì si
  possono aggiungere `canzoni` o `escludi`.
- L'ordine dei tag nel file è l'ordine dei chip nel sito.
- Il build stampa quante canzoni ha ogni tag e **avvisa se un nome in
  `tags.json` non corrisponde a nessun artista o file** (refusi).

Nel sito: un tocco su un chip filtra (un altro tocco lo toglie); più chip insieme
si sommano (es. *Pop* + *Alternative* = canzoni dell'uno o dell'altro), ✕ li
toglie tutti. I chip stanno al massimo su 3 righe: "+N altri" mostra il resto
("meno" li richiude); quelli selezionati restano sempre visibili. Si combina
con ricerca, preferiti e ordinamento; i tag compaiono anche sotto ogni canzone
e scrivendo il nome di un tag nella ricerca si trovano le sue canzoni.

### Accordi

Il build riconosce gli accordi che sono **una parola isolata** (tra spazi,
tipicamente nella riga sopra il testo) oppure **tra parentesi quadre** dentro
il testo (`[Am]`). Funziona anche la notazione italiana (`Do`, `Lam`, `Sib`…),
ma solo nelle righe fatte di accordi, perché "La", "Re", "Do" sono anche
parole. Le righe di tablatura (`A|--3--`) sono ignorate.

Il build scrive un rapporto in `tools/accordi.txt` (non pubblicato): tutti gli
accordi trovati con il numero di canzoni, quelli presi da righe di testo (da
controllare) e le canzoni senza accordi riconosciuti.

### config.json

```json
{
  "sezioni": ["cazzate"],
  "sezioni_nascoste": ["cazzate"],
  "canzonieri": "canzonieri",
  "canzonieri_esclusi": ["Bozza vecchia", "*scansione*"]
}
```

- `sezioni`: sottocartelle di `Uke` mostrate ognuna in una sezione a parte,
  sotto l'elenco principale (solo i loro `.txt`, non le loro sottocartelle).
- `sezioni_nascoste`: sezioni che nell'app restano nascoste (anche dalla
  ricerca) finché non le sblocchi: **tocca 5 volte di fila il titolo**
  "Skepticowl's song vault" in cima all'elenco. Altri 5 tocchi le
  rinascondono. La scelta vale solo per quel dispositivo. È un trucco, non
  una protezione: i file restano comunque pubblici nel repository.
- `canzonieri`: la sottocartella con i PDF della pagina *Canzonieri*.
- `canzonieri_esclusi`: PDF da non pubblicare, con o senza `.pdf`, senza
  badare alle maiuscole; `*` e `?` funzionano come jolly. GitHub rifiuta i
  file oltre 100 MB: il build salta quelli sopra 95 MB e lo segnala.

## Uso dell'app

- **Elenco**: ricerca mentre scrivi (non distingue maiuscole e accenti) su
  artista e titolo; con *cerca nel testo* cerca anche dentro le canzoni.
  Ordine per artista (raggruppato), titolo, ultimo utilizzo o più cliccate.
  Filtro *solo preferiti* (e per cartella, che compare solo se il build ha
  incluso le sottocartelle). La stellina segna i preferiti. Le canzoni di
  `cazzate` stanno in una sezione a parte, in fondo, nascosta finché non la
  sblocchi (vedi `sezioni_nascoste` sopra).
- **Ultimate Guitar**: se la ricerca non trova nulla compare il pulsante *Cerca
  «…» su Ultimate Guitar*, che apre la ricerca di UG in una nuova scheda (in
  fondo ai risultati c'è anche un link più discreto). UG non permette di
  essere incorporato nell'app né offre un'API pubblica, quindi è un link.
- **Canzonieri**: la scheda in alto apre l'elenco dei PDF (con ricerca); un
  tocco li apre nel lettore PDF del browser. Quelli aperti restano
  disponibili offline.
- **Playlist**: scheda *Playlist* in alto. *+ Nuova playlist* chiede un nome;
  nella playlist la casella di ricerca serve per trovare le canzoni da
  aggiungere (+). L'ordine si cambia trascinando la maniglia ⋮⋮ o con ▲/▼;
  ✕ toglie una canzone, ✎ rinomina, il cestino elimina la playlist. Dal
  visualizzatore il pulsante ☰+ aggiunge la canzone aperta a una o più
  playlist. Aprendo una canzone da una playlist compare la barra ◀ n/N ▶
  per passare alla precedente/successiva (su PC anche `P`/`N`). Le playlist
  restano sul dispositivo e viaggiano con *Esporta/Importa JSON*.
  Per mandarne una a un altro dispositivo o a un amico usa il pulsante
  **Condividi** nella playlist: crea un link con nome e canzoni; chi lo apre
  vede la playlist e la salva con *Salva tra le mie playlist*. (Il semplice
  indirizzo `#/playlist/…` funziona solo sul dispositivo dove è stata creata.)
- **Playlist casuale**: nella scheda *Playlist*, *🎲 Playlist casuale* chiede
  quante canzoni (10/20/30/50) e se pescarle da tutte o solo da quelle che
  rispettano i filtri dell'elenco (tag, preferiti, cartella). Il risultato è una
  playlist normale (modificabile, condivisibile). Dentro ogni playlist
  *Mescola* cambia l'ordine a caso.
- **Importa canzone** (menu ⋮, o dal link "Importala qui" quando una ricerca
  non trova nulla): incolla il testo copiato da Ultimate Guitar o da un altro
  sito; la formattazione di UG (`[ch]`, `[tab]`) viene ripulita e artista e
  titolo si compilano dalla prima riga ("Titolo Chords by Artista"). La canzone
  resta **solo sul dispositivo** (con accordi, diagrammi, playlist; viaggia con
  Esporta/Importa JSON). Per aggiungerla alla raccolta per tutti: *Scarica
  .txt*, metti il file nella cartella `Uke`, rilancia il build; da quel momento
  la copia locale sparisce da sola. UG non permette ai siti di leggere le sue
  pagine, quindi l'import passa dal copia e incolla.
- **Scorrimento rapido su telefono**: mentre scorri compare una maniglia sul
  bordo destro; trascinala per saltare velocemente in qualsiasi punto.
- **Visualizzatore**: come Notepad, carattere monospazio, tab a 8 colonne,
  mai a capo automatico; su PC il testo sta al centro dello schermo.
  - *A capo* (predefinita su telefono): il testo va a capo alla larghezza
    dello schermo, ma **ogni accordo resta sopra la stessa lettera**: la riga
    degli accordi e quella del testo vanno a capo insieme, nello stesso punto;
    le tablature vanno a capo tutte le corde insieme (meglio su una battuta);
    una tablatura in coda a un verso, se non ci sta, scende sotto il verso.
    A−/A+ cambiano il carattere e il testo si ridispone. Le poche righe senza
    un punto dove spezzare (link, `*****`, parole lunghissime) sporgono.
  - *Adatta*: riduce il carattere finché la riga più lunga entra nello
    schermo (minimo 3 pt, oltre si scorre di lato).
  - *Originale* (predefinita su PC): dimensione piena, scorrimento orizzontale.
  - *A− / A+*: dimensione del carattere (in *Adatta* è il massimo), ricordata.
  - **Trasponi** (♭ / ♯ nella barra, tasti `[` `]` su PC): sposta tutti gli
    accordi della canzone di un semitono alla volta, sia nel testo sia nei
    diagrammi, mantenendo l'allineamento sopra le parole; il numero (+2, −1…)
    riporta alla tonalità originale. La trasposizione è ricordata per ogni
    canzone.
  - **Tablature trasposte**: ♭ / ♯ cambiano anche i numeri delle tablature (i
    comandi compaiono anche nelle canzoni che hanno solo tablature). Per ogni
    blocco si prova, nell'ordine:
    1. spostare tutti i tasti sulla stessa corda;
    2. suonare le stesse note su altre corde: mano ferma il più possibile,
       corda originale quando si può, tasti entro il 12, niente slide, bend o
       vibrato su una corda a vuoto (se c'è un'altra possibilità); se il blocco
       ha solo alcune corde dell'ukulele, si aggiunge la riga che manca;
    3. spostare tutto il blocco di un'ottava: sopra compare
       `▲ tab un'ottava sopra` o `▼ tab un'ottava sotto`;
    4. altrimenti il blocco resta com'è, nella tonalità originale, con
       l'avviso `⚠ tab non trasposta`.

    Le corde restano allineate, con battute e accordi sopra le stesse note.
    L'accordatura si legge dalle etichette (`A E C G`, `e B G D A E`,
    `G D A E`…); senza etichette 4 righe sono un ukulele e 6 una chitarra. Il
    Sol dell'ukulele è acuto, a meno che nel file ci sia scritto `low G` o che
    nel menu sia scelto *Sol basso* (vedi sotto). Se le
    etichette non corrispondono a un'accordatura nota (es. `E A C G`) i tasti si
    spostano solo sulla stessa corda. Non si traspongono gli armonici e le cifre
    attaccate che si possono leggere in più modi. I tasti arrivano al massimo al
    15 sull'ukulele e al 19 su chitarra e basso (o al più alto già usato nel
    blocco). I file non cambiano: la trasposizione è solo sullo schermo.
  - **Ukulele / Chitarra**: il riquadro all'inizio della striscia dei diagrammi
    (o il tasto `G`) passa dai diagrammi per ukulele (GCEA) a quelli per
    chitarra (EADGBE), e **converte anche le tablature**. La scelta vale per
    tutte le canzoni.
  - **Tablature convertite**: i blocchi scritti per l'altro strumento si
    riscrivono per quello scelto, nella stessa tonalità, con le sue corde; quelli
    già giusti restano identici al file. I file non cambiano.
    - Sopra ogni blocco convertito c'è un avviso, per esempio `▸ convertita da
      chitarra, un'ottava sopra, 4 note alzate di un'altra ottava, accordi
      semplificati`. Un tocco sull'avviso, o *Vedi originale* sopra il testo,
      mostra la tablatura del file; la scelta è ricordata per ogni canzone.
    - *Da chitarra a ukulele*: tutto il blocco sale di una o più ottave, le
      stesse per tutta la canzone se possibile. Le poche note ancora troppo
      basse salgono di un'altra ottava; gli accordi con più di 4 note ne tengono
      al massimo 4: la più alta e quelle che definiscono l'accordo.
    - *Da ukulele a chitarra*: stesse altezze. Le note che cadrebbero sulla
      stessa corda, o fuori portata della mano, si tolgono (*accordi
      semplificati*).
    - Se il file ha già il passaggio per tutti e due gli strumenti (stesse note,
      anche in un'altra ottava o tonalità, o titoli come `UKE:` / `Guitar:`),
      vale quello scritto a mano e il gemello non si converte.
    - Restano come sono il basso e le accordature non riconosciute, senza
      avviso; armonici e passaggi non suonabili, con l'avviso `⚠ tab per
      chitarra, non convertita`.
    - Con ♭ / ♯ si passa sempre dall'originale al risultato in una volta sola.
  - **Sol acuto / Sol basso (low G)**, nel menu: dice com'è accordato il tuo
    ukulele. Vale per le tablature convertite e per quelle riditeggiate dalla
    trasposizione. Predefinito: Sol acuto.
  - Gli accordi dentro il testo sono in grassetto colorato (stesse regole del
    riconoscimento, l'allineamento resta identico).
  - I **nomi delle sezioni** (`[Intro]`, `[Verse 2]`, `Chorus:`, `(Rit.)`,
    `Solo`…) sono in un altro colore. Tra quadre valgono ovunque; senza quadre
    solo a inizio riga, con i due punti, tra tonde o da soli sulla riga (al
    massimo con `x2`, un numero o gli accordi staccati da almeno due spazi).
  - **Accordi**: in cima alla canzone i diagrammi (ukulele GCEA) degli accordi
    usati in quel file, nell'ordine in cui compaiono. Un tocco su un
    diagramma mostra un'altra diteggiatura (fino a 4, indicate con 1/4…).
    Il pulsante *Accordi* (o il tasto `C`) li nasconde/mostra.
    Se nel file scrivi una diteggiatura accanto al nome (`Am7 0000`,
    `G9: 4555`, `A = 2104`, `x` per corda muta), viene usata quella.
  - **In fondo alla canzone**: i link *Cerca su YouTube* e *Versioni per
    ukulele*. Se il video è noto compare anche il lettore (si carica solo al
    tocco): vale per i file che contengono un link YouTube e per quelli
    elencati in `videos.json` (`"Beatles - Help": "https://youtu.be/…"`).
    YouTube non permette di incorporare i risultati di una ricerca, quindi il
    video giusto va indicato una volta.
  - La striscia dei diagrammi resta **sempre in vista** in alto mentre si
    scorre la canzone (più compatta, su una riga).
  - **Canzone precedente / successiva**: pulsanti in fondo alla pagina, oppure
    uno **swipe** a sinistra (successiva) o a destra (precedente); su PC le
    **frecce ← →** (o `P`/`N`) e i **tasti laterali del mouse** (indietro/avanti). L'ordine è quello dell'elenco da cui si è partiti (filtri,
    ordinamento e ricerca compresi), o della playlist. Lo swipe non scatta se il
    testo si sta scorrendo di lato.
  - ▶ scorrimento automatico, con la velocità sul cursore accanto.
  - Lo schermo resta acceso mentre leggi (Wake Lock, dove il browser lo
    supporta).
  - Tastiera su PC: `/` cerca, `Esc` indietro, `+`/`-` carattere,
    `F` cambia modalità, `S` scorrimento automatico.
- **Tema**: il pulsante del tema in alto (mezzo cerchio, sole o luna) passa da *automatico* (segue il
  telefono/PC) a *chiaro* a *scuro*; la stessa scelta c'è nel menu ⋮. Resta
  memorizzata sul dispositivo.
- **Menu ⋮**: informazioni, stato dell'offline ed **Esporta/Importa JSON**.

### Dove stanno preferiti e playlist

Preferiti, playlist, canzoni importate, contatori e impostazioni sono salvati
nel browser del dispositivo. Il browser può perderli (cancellazione dei dati,
app di pulizia, disinstallazione dell'app su alcuni telefoni), quindi ci sono
due protezioni:

- **Sincronizzazione** (menu ⋮ → *Sincronizzazione*, consigliata): salva
  preferiti, playlist, canzoni importate e contatori in un **Gist privato** del
  tuo account GitHub e li tiene uguali su tutti i dispositivi collegati.
  Si attiva una volta per dispositivo:
  1. *Crea un token su GitHub* (il link apre la pagina con il solo permesso
     "gist" già selezionato; scegli una scadenza lunga) e premi
     *Generate token*;
  2. incolla il token e premi *Collega*. Lo stesso token va bene su tutti i
     dispositivi.

  Da lì in poi la sincronizzazione è automatica (a ogni modifica, all'apertura e
  quando torna la rete); le cancellazioni valgono ovunque, una playlist eliminata
  su un dispositivo non ricompare dagli altri. Tema, carattere e altre
  impostazioni restano per dispositivo. Il token resta solo sul dispositivo e non
  finisce nelle copie su file; se perdi un telefono, revoca il token su GitHub
  (Settings → Developer settings → Personal access tokens).
- **Copia su file** (menu ⋮ → *Salva copia* / *Ripristina da copia*): sul
  telefono la copia passa dal menu di condivisione (Drive, WhatsApp, email…).
  Senza sincronizzazione, se preferiti o playlist sono cambiati da più di un
  giorno e non sono stati salvati, compare un promemoria *Salva una copia*.
  Il ripristino unisce i dati a quelli presenti.

In più l'app chiede al browser di non cancellare i suoi dati per fare spazio, e
se i dati salvati risultano illeggibili ne tiene una copia invece di
sovrascriverli.

**Installazione**: su Android (Chrome) compare da solo un invito
*Installa Song vault*; "Non ora" lo rimanda di 14 giorni, e il pulsante resta
comunque nel menu ⋮. Altrimenti, dal telefono, *Aggiungi a schermata Home* (Safari) o
*Installa app* (Chrome). Dopo la prima apertura con rete, l'app e tutte le
canzoni sono disponibili anche offline.

## Provare il build sugli esempi

```bash
python tools/build.py tools/esempi
python -m http.server 8000
```
