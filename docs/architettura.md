# Architettura

JanuSync è un solo processo Node senza dipendenze. Riceve una richiesta da un addon o da un plugin, interroga le fonti in parallelo e traduce i risultati nel formato del chiamante. Non scarica né inoltra video.

```mermaid
flowchart LR
  A[Stremio / Nuvio] -->|addon| App
  B[Nuvio] -->|plugin| App
  App --> Search
  Search --> F[Fonti]
  F --> Tmdb
  F --> C[SourceClient] --> T[Transport]
  Tmdb --> T
  App --> R[Formati: addon, nuvio]
```

| Modulo | Compito |
| --- | --- |
| `src/index.js` | Avvio, arresto, comando `links` |
| `src/app.js` | Indirizzi HTTP e controllo della chiave |
| `src/admin.js`, `src/web/` | Pagina di amministrazione: accesso, link, prova di un titolo |
| `src/config.js` | Impostazioni in `config.json` |
| `src/query.js` | Titolo richiesto: tipo, ID, stagione, episodio |
| `src/search.js` | Fonti in parallelo, tempi massimi, risultati condivisi, registro |
| `src/easyproxy.js` | Link cifrati per far passare un video da EasyProxy |
| `src/probe.js` | Apre un video dal server, come farebbero i diversi player |
| `src/web/device.js` | Apre un video dal dispositivo che mostra la pagina |
| `src/tmdb.js` | Dati del titolo, letti una volta per tutte le fonti |
| `src/sources/` | Una classe per fonte |
| `src/net/` | Indirizzi pubblici, connessioni, host ammessi |
| `src/lib/` | Memoria a tempo, playlist HLS, testo |
| `src/formats/` | Risposte per addon e plugin, link, etichette |

## Indirizzi

Quelli per le app iniziano con `/<chiave>`:

| Indirizzo | Risposta |
| --- | --- |
| `/manifest.json`, `/stream/<movie o series>/<id>.json` | Addon |
| `/nuvio/manifest.json`, `/nuvio/<fonte>.js` | Plugin |
| `/nuvio/<fonte>/movie/<id>.json`, `/nuvio/<fonte>/tv/<id>/<s>/<e>.json` | Risultati di una fonte per il plugin |
| `/play/<fonte>/…/<qualità>.m3u8` | Playlist con una sola qualità |

Gli altri sono `/health` e la pagina di amministrazione: `/`, `/web/…` e `/api/…`.

L'addon risponde entro 12 secondi con le fonti pronte; quelle in ritardo finiscono comunque e servono la richiesta successiva. Nel plugin ogni fonte risponde per conto proprio, entro 20 secondi.

Le playlist non vengono conservate: `/play` ripete la ricerca, o usa quella dell'ultimo minuto. Così il link resta valido anche dopo un riavvio.

## Pagina di amministrazione

HTML, CSS e JavaScript senza librerie, letti in memoria all'avvio. Caratteri Red Hat inclusi (licenza in `src/web/fonts/OFL.txt`): la pagina contatta altri siti solo con la prova sul dispositivo. Il codice arriva sempre e solo da JanuSync.

- **Accesso:** password propria, distinta dalle chiavi dei link. Sessione di 12 ore in un cookie `HttpOnly` e `SameSite=Strict`; dopo 10 errori si attende fino a 10 minuti. Le risposte della pagina non sono leggibili da altri siti.
- **Prova titolo:** per ogni video apre playlist, chiave e primo pezzo di video e audio, in tre modi: con le intestazioni della fonte (Nuvio, app di Stremio), senza (VLC, Safari) e da un altro sito (Stremio Web). La prova parte dal server: un link valido solo per il suo IP risulta aperto anche se su un altro dispositivo non lo è.
- **Prova su questo dispositivo:** il browser ripete gli stessi passaggi, poi avvia il video senza audio. Per VixSrc prova due playlist: A, quella con una sola qualità creata da JanuSync, e B, quella originale chiesta dal server. Se parte solo B, il difetto è nella nostra; se non parte nessuna, il link è probabilmente legato all'IP del server. Serve un browser che riproduce HLS da solo, come Safari. Se i video passano da EasyProxy, prova solo quel link.
- **Note della fonte:** VixSrc riporta cosa dichiara il player sul 1080p e le qualità ottenute con e senza `h=1`.

## EasyProxy

I link di VixSrc valgono solo per l'IP che li ha chiesti (provato il 29 dicembre 2026: dal server si aprono, da un altro IP rispondono 403). In casa server e dispositivi escono di solito con lo stesso IP; fuori casa il video deve passare dal server.

Con `JANUSYNC_EASYPROXY_URL` e `JANUSYNC_EASYPROXY_PASSWORD` i video delle fonti con `ipBound = true` passano da EasyProxy, che deve uscire con lo stesso IP di JanuSync. Restano la scelta di una sola qualità e il link permanente `/play/…`: cambiano solo gli indirizzi dentro la playlist, cifrati come `?sx=` e validi 24 ore. Non mostrano né la password né la fonte, e non servono più intestazioni particolari. Le altre fonti non cambiano.

## GanDual Movy

**Stato: misura.** Mostra i video di Movy con il solo audio originale, per sapere quali qualità offre davvero. L'audio italiano unito al video arriva nel passo successivo.

La fonte ha `needsEasyProxy = true`: senza EasyProxy non compare. Il link lo ricava l'estrattore `movy` di EasyProxy (`EasyProxy.extract`), JanuSync legge la playlist e tiene le due qualità migliori. L'indirizzo di EasyProxy è l'unico che JanuSync contatta anche nella rete di casa, perché lo sceglie l'utente; la password viaggia in un'intestazione e non finisce nei messaggi di errore.

## Aggiungere una fonte

Una classe in `src/sources/`, aggiunta all'elenco in `index.js`:

```js
export class Esempio {
  id = 'esempio';                  // usato negli indirizzi e nelle impostazioni
  name = 'Esempio';
  description = 'Film e serie';
  site = 'https://esempio.it';     // modificabile dalle impostazioni
  hosts = [/\.player\.example$/];  // altri host ammessi, facoltativo

  async find(query, { http, title, cookie }) {
    const info = await title();    // dati TMDB, o null
    return [{ container: 'hls', url: '…', quality: '1080p', audio: ['ITA'] }];
  }
}
```

- `find` restituisce un elenco vuoto se il titolo non c'è. Se il sito rifiuta o cambia, lancia `SourceError`: nel registro i due casi restano distinti.
- Campi di un video: `container`, `url` oppure `playlist` (testo), `quality`, `audio`; facoltativi `headers`, `subtitles` (lingue), `subtitleFiles` (sottotitoli in file separati), `codecs`, `bitrate`, `size`, `player`, `note`.
- Facoltativo: `original`, la playlist da cui è ricavata `playlist`, usata solo nelle prove. Il metodo `inspect(query, { http, title })` restituisce righe di testo da mostrare in "Prova titolo".
- `ipBound = true` nella classe, se i link valgono solo per l'IP del server.
- `needsEasyProxy = true`, se la fonte funziona solo con EasyProxy: si riceve come `easyproxy` in `find` e `inspect`.
- `audio` vuoto significa lingua sconosciuta; senza `ITA` il video è segnalato come originale.

## Rete

- Solo HTTPS verso indirizzi pubblici. Il controllo avviene sull'indirizzo a cui ci si collega davvero, quindi un nome non può portare nella rete locale.
- Una fonte legge pagine solo dal proprio sito e dagli host dichiarati, anche dopo un rimando. I link dei video, su host sempre diversi, si aprono solo in lettura e senza cookie.
- Il codice delle fonti è parte del progetto: nessun file scaricato o eseguito al volo, neanche i player compressi.
- Nel registro non finiscono password, chiavi, cookie o link.

## Memoria e prestazioni

| Cosa resta in memoria | Durata | Massimo |
| --- | --- | --- |
| Risultati delle ricerche | 60 secondi | 100 |
| Titoli TMDB | 6 ore | 200 |
| Accessi alla pagina | 12 ore | 20 |
| Connessioni inattive | 10 secondi | 4 per host |

Una risposta non può superare 2 MB. `test/memory.test.js` esegue 3500 ricerche e fallisce se la memoria cresce di oltre 2 MB.

Misure del 28 dicembre 2026, siti simulati con 20 ms di ritardo a richiesta:

| | File di PriSynx in thread separati | Fonti riscritte |
| --- | --- | --- |
| Una ricerca su quattro fonti | 166 ms | 61 ms |
| Dieci ricerche insieme | 924 ms | 63 ms |
| Memoria massima | 431 MB | 46 MB |

L'immagine Docker occupa 75 MB su disco (29 da scaricare); appena avviato il container usa 19 MB di memoria. La verifica automatica fallisce oltre 90 MB su disco.

## Provenienza delle fonti

I moduli riproducono il comportamento dei file di [PriSynx](https://github.com/qwertyuiop8899/PriSynx) di **qwertyuiop8899**. Le novità dell'originale si seguono confrontando il file sul ramo `main` con il commit indicato.

| Fonte | File originale | Commit |
| --- | --- | --- |
| VixSrc | `providers/vixsrc.js` | `4d7cc70` |
| Altadefinizione | `providers/altadefinizione.js` | `07e03ec` |
| Guardoserie | `providers/guardoserie.js` | `3320ffb` |
| RaiPlay | `providers/raiplay.js` | `fe4ba4d` |

Differenze volute:

- Nessuna credenziale di terzi e nessun elenco di domini scaricato da altri.
- VixSrc: 1080p riconosciuto anche nei film panoramici, qualità migliore per prima.
- Altadefinizione: nessun risultato se TMDB non conosce il titolo.
- VixSrc: chiedere il 1080p passando da StreamingCommunity, come fa EasyStreams, è stato provato il 30 dicembre 2026 da un server cloud: la strada si apre ma offre le stesse qualità, quindi non è stata tenuta (commit `d1f0bad`).
- RaiPlay: sottotitoli ufficiali, idea ripresa da EasyStreams.
- Guardoserie: suggerimenti del sito come ricerca di riserva ed episodio per posizione, come in EasyStreams e MammaMia; letti anche i link Uqload `embed-…`; tolta la vecchia decifratura di Loadm, resta il suo servizio pubblico.

## Regole

In `stable` entra solo codice utile, pulito, ben scritto e verificato.

- **Struttura:** compiti separati, parti comuni scritte una volta, classi compatte, commenti brevi dove servono, test e documentazione tecnica aggiornati insieme al codice.
- **Peso:** immagine ridotta all'essenziale, nessuna dipendenza se bastano poche righe, memoria con un limite dichiarato e verificato dai test.
- **Verifica:** test automatici, immagine creata e avviata, prova con Nuvio o Stremio e con i siti veri.
