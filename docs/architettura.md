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
| `src/config.js` | Impostazioni in `config.json` |
| `src/query.js` | Titolo richiesto: tipo, ID, stagione, episodio |
| `src/search.js` | Fonti in parallelo, tempi massimi, risultati condivisi, registro |
| `src/tmdb.js` | Dati del titolo, letti una volta per tutte le fonti |
| `src/sources/` | Una classe per fonte |
| `src/net/` | Indirizzi pubblici, connessioni, host ammessi |
| `src/lib/` | Memoria a tempo, playlist HLS, testo |
| `src/formats/` | Risposte per addon e plugin, etichette |

## Indirizzi

Tutti iniziano con `/<chiave>`, tranne `/health`.

| Indirizzo | Risposta |
| --- | --- |
| `/manifest.json`, `/stream/<movie o series>/<id>.json` | Addon |
| `/nuvio/manifest.json`, `/nuvio/<fonte>.js` | Plugin |
| `/nuvio/<fonte>/movie/<id>.json`, `/nuvio/<fonte>/tv/<id>/<s>/<e>.json` | Risultati di una fonte per il plugin |
| `/play/<fonte>/…/<qualità>.m3u8` | Playlist con una sola qualità |

L'addon risponde entro 12 secondi con le fonti pronte; quelle in ritardo finiscono comunque e servono la richiesta successiva. Nel plugin ogni fonte risponde per conto proprio, entro 20 secondi.

Le playlist non vengono conservate: `/play` ripete la ricerca, o usa quella dell'ultimo minuto. Così il link resta valido anche dopo un riavvio.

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
- Campi di un video: `container`, `url` oppure `playlist` (testo), `quality`, `audio`; facoltativi `headers`, `subtitles`, `codecs`, `bitrate`, `size`, `player`, `note`.
- `audio` vuoto significa lingua sconosciuta; senza `ITA` il video è segnalato come originale.

## Rete

- Solo HTTPS verso indirizzi pubblici. Il controllo avviene sull'indirizzo a cui ci si collega davvero, quindi un nome non può portare nella rete locale.
- Una fonte legge pagine solo dal proprio sito e dagli host dichiarati, anche dopo un rimando. I link dei video, su host sempre diversi, si aprono solo in lettura e senza cookie.
- Il codice delle fonti è parte del progetto: nessun file scaricato o eseguito al volo, neanche i player compressi.
- Nel registro non finiscono chiavi, cookie o link.

## Memoria e prestazioni

| Cosa resta in memoria | Durata | Massimo |
| --- | --- | --- |
| Risultati delle ricerche | 60 secondi | 100 |
| Titoli TMDB | 6 ore | 200 |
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
- Guardoserie: letti anche i link Uqload `embed-…`; tolta la vecchia decifratura di Loadm, resta il suo servizio pubblico.

## Regole

In `stable` entra solo codice utile, pulito, ben scritto e verificato.

- **Struttura:** compiti separati, parti comuni scritte una volta, classi compatte, commenti brevi dove servono, test e documentazione tecnica aggiornati insieme al codice.
- **Peso:** immagine ridotta all'essenziale, nessuna dipendenza se bastano poche righe, memoria con un limite dichiarato e verificato dai test.
- **Verifica:** test automatici, immagine creata e avviata, prova con Nuvio o Stremio e con i siti veri.
