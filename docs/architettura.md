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
| `src/owner.js` | Nel container avviato da root: cartella dei dati all'utente normale, poi via i privilegi |
| `src/app.js` | Indirizzi HTTP e controllo della chiave |
| `src/admin.js` | Indirizzi della pagina: accesso, impostazioni, prova di un titolo |
| `src/status.js` | Stato del server per chiunque apra la pagina |
| `src/config.js` | Impostazioni in `config.json`: lettura, controllo e modifica |
| `src/credentials.js` | EasyProxy, chiave TMDB e cookie: dalle variabili o dalla pagina, con i controlli |
| `src/history.js` | Ultime ricerche, con l'esito di ogni fonte |
| `src/journal.js` | Log tecnico: terminale e pagina, senza valori riservati |
| `src/query.js` | Titolo richiesto: tipo, ID, stagione, episodio |
| `src/search.js` | Fonti in parallelo, tempi massimi, risultati condivisi |
| `src/easyproxy.js` | Tutto ciò che si chiede a EasyProxy: link cifrati, estrattori, misura della sincronia |
| `src/preparation.js` | Lavori lunghi avviati dalla pagina e loro avanzamento |
| `src/probe.js` | Apre un video dal server, come farebbero i diversi player |
| `src/web/page.js` | Sezioni, accesso e salvataggi; `status.js`, `title.js`, `settings.js`, `links.js`, `credentials.js`, `searches.js` e `log.js` disegnano ciascuno la propria |
| `src/web/device.js` | Apre un video dal dispositivo che mostra la pagina |
| `src/tmdb.js` | Dati del titolo, letti una volta per tutte le fonti |
| `src/sources/` | Una classe per fonte |
| `src/net/` | Indirizzi pubblici, connessioni, host ammessi |
| `src/lib/` | Memoria a tempo, playlist HLS, testo, lingue |
| `src/formats/` | Risposte per addon e plugin, link, etichette |

## Indirizzi

Quelli per le app iniziano con `/<chiave>`:

| Indirizzo | Risposta |
| --- | --- |
| `/manifest.json`, `/stream/<movie o series>/<id>.json` | Addon |
| `/nuvio/manifest.json`, `/nuvio/<fonte>.js` | Plugin |
| `/nuvio/<fonte>/movie/<id>.json`, `/nuvio/<fonte>/tv/<id>/<s>/<e>.json` | Risultati di una fonte per il plugin |
| `/play/<fonte>/…/<qualità>.m3u8` | Playlist con una sola qualità; con `-ita` rimanda a EasyProxy, che unisce due fonti |

Gli altri sono `/health` e la pagina: `/`, `/web/…` e `/api/…`. Senza accesso rispondono solo `/api/status`, `/api/language` (in lettura) e `/api/login`.

L'addon risponde entro 12 secondi con le fonti pronte; quelle in ritardo finiscono comunque e servono la richiesta successiva. Nel plugin ogni fonte risponde per conto proprio, entro 20 secondi.

Le playlist non vengono conservate: `/play` ripete la ricerca, o usa quella dell'ultimo minuto. Così il link resta valido anche dopo un riavvio.

## Pagina

HTML, CSS e JavaScript senza librerie, letti in memoria all'avvio. Caratteri Red Hat inclusi (licenza in `src/web/fonts/OFL.txt`): la pagina contatta altri siti solo con la prova sul dispositivo. Il codice arriva sempre e solo da JanuSync.

- **Stato:** la vede chiunque, quindi contiene solo versione, tempo di attività, numero di fonti attive ed esito di EasyProxy e TMDB. Nomi delle fonti, indirizzi ed errori restano dietro la password. Gli altri servizi si interrogano al massimo una volta al minuto, e solo se qualcuno apre la pagina.
- **Amministrazione:** ogni voce del menu è un indirizzo (`#titles`, `#sources`, `#links`, `#credentials`, `#searches`, `#log`), quindi si può ricaricare o salvare fra i preferiti. Se l'accesso manca o scade, la password si chiede nella pagina di stato e poi si arriva dove si voleva andare.
- **Accesso:** password propria, distinta dalle chiavi dei link. Sessione di 12 ore in un cookie `HttpOnly` e `SameSite=Strict`; dopo 10 errori si attende fino a 10 minuti. Le risposte della pagina non sono leggibili da altri siti.
- **Fonti:** accese o spente, ordine, sito e, per quelle legate all'IP, passaggio da EasyProxy. Ogni modifica si salva da sola con `PUT /api/settings`, che riceve l'elenco completo. Un sito deve essere un nome pubblico in HTTPS; se è quello predefinito non si salva, così segue gli aggiornamenti. Con `siteFixed = true` nella classe non si può cambiare.
- **Link personali:** `POST /api/keys` ne crea uno, `DELETE /api/keys/<id>` lo revoca subito. Uno per dispositivo permette di revocarne uno solo; l'ultimo non si può togliere.
- **Nome nelle app:** `PUT /api/name` cambia quello di addon e plugin; vuoto torna "JanuSync". Il logo è `/web/icon.png`, aperto a tutti.
- **Credenziali:** `PUT /api/credentials/<id>` salva o sostituisce, `DELETE` toglie; `<id>` è `easyproxy`, `tmdb` o `altadefinizione`. Valgono subito. Una variabile d'ambiente ha la precedenza: non si salva e dalla pagina non si cambia. I valori non tornano mai alla pagina, tranne gli indirizzi di EasyProxy; se un indirizzo cambia, la password va riscritta, altrimenti basterebbe indicare un altro server per leggerla. Il cookie invece segue l'indirizzo della sua fonte. `GET /api/checks` dice se EasyProxy e TMDB le accettano, e perché no.
- **Ultime ricerche:** `GET /api/searches` dà le ultime 100, con chi le ha chieste (addon, plugin o Prova titolo), il link personale e, per ogni fonte, tempo, errore e video. Plugin e pagina chiedono una fonte alla volta: le richieste per lo stesso titolo entro 15 secondi stanno nella stessa ricerca.
- **Log tecnico:** `GET /api/log?after=<id>` dà le righe nuove, fra le ultime 1000: richieste ai siti, a TMDB e a EasyProxy, riproduzioni, accessi, modifiche ed errori. Sono le stesse del terminale. Di un indirizzo resta solo il server, più il percorso per il sito della fonte e TMDB. I valori riservati in uso si coprono comunque. Un video con link diretto non passa da JanuSync, quindi la sua riproduzione non compare.
- **Salvataggio:** una modifica alla volta, prima sul file e poi in memoria. Se il file non si può scrivere non cambia nulla. Le richieste che modificano accettano solo JSON: un'altra pagina della stessa rete non può inviarlo.
- **Prova titolo:** per ogni video apre playlist, chiave e primo pezzo di video e audio, in tre modi: con le intestazioni della fonte (Nuvio, app di Stremio), senza (VLC, Safari) e da un altro sito (Stremio Web). La prova parte dal server: un link valido solo per il suo IP risulta aperto anche se su un altro dispositivo non lo è. Se il video passa da EasyProxy, dal server si controlla solo che la fonte risponda; se unisce due fonti, si prova solo dal dispositivo.
- **Prova su questo dispositivo:** il browser ripete gli stessi passaggi, poi avvia il video senza audio. Per VixSrc prova due playlist: A, quella con una sola qualità creata da JanuSync, e B, quella originale chiesta dal server. Se parte solo B, il difetto è nella nostra; se non parte nessuna, il link è probabilmente legato all'IP del server. Serve un browser che riproduce HLS da solo, come Safari. Se i video passano da EasyProxy, prova solo quel link; se un video unito non parte, prova anche il solo video e il solo audio italiano.
- **Note della fonte:** VixSrc riporta cosa dichiara il player sul 1080p e le qualità ottenute con e senza `h=1`.

## Lingue

Inglese, predefinito, e italiano. La lingua è una sola per server: vale per la pagina, i risultati nelle app e i messaggi. Il log tecnico è sempre in inglese. Si sceglie dal menu (`PUT /api/language`) e si salva in `config.json`.

- La frase inglese scritta nel codice è anche la chiave: `` say`EasyProxy is not responding: ${reason}` ``. Le traduzioni sono in `src/lib/it.js`, usato dal server e dal browser; se ne manca una, compare l'inglese.
- `say` non traduce: conserva frase e valori. La traduzione avviene quando si mostra, in `localize` per le risposte JSON e in `element` per la pagina. Così un risultato in memoria cambia lingua con il resto.
- I testi di `index.html` si traducono all'apertura della pagina, con lo stesso dizionario.
- Gli errori da mostrare estendono `TextError`: `text` è la frase da tradurre, `message` quella inglese.
- `test/i18n.test.js` fallisce se una frase non ha traduzione, o se una traduzione non serve più.
- Per aggiungere una lingua: un file come `it.js`, il suo nome in `LANGUAGES` e `TEXTS` (`src/lib/i18n.js`) e fra i file serviti in `src/admin.js`.

## EasyProxy

I link di VixSrc valgono solo per l'IP che li ha chiesti (provato il 29 dicembre 2026: dal server si aprono, da un altro IP rispondono 403). In casa server e dispositivi escono di solito con lo stesso IP; fuori casa il video deve passare dal server.

Con indirizzo e password di EasyProxy, dalla pagina o con `JANUSYNC_EASYPROXY_URL` e `JANUSYNC_EASYPROXY_PASSWORD`, i video delle fonti con `ipBound = true` passano da EasyProxy, che deve uscire con lo stesso IP di JanuSync. Restano la scelta di una sola qualità e il link permanente `/play/…`: cambiano solo gli indirizzi dentro la playlist, cifrati come `?sx=` e validi 24 ore. Non mostrano né la password né la fonte, e non servono più intestazioni particolari. Le altre fonti non cambiano.

L'indirizzo usato da JanuSync (`JANUSYNC_EASYPROXY_INTERNAL_URL`), facoltativo, è quello usato dalle richieste di JanuSync quando è diverso da quello dei player: evita di passare da un proxy pubblico, che potrebbe chiudere le misure più lunghe. Gli indirizzi di EasyProxy sono gli unici che JanuSync contatta anche nella rete di casa, perché li sceglie l'utente. La password viaggia in un'intestazione e non finisce nei messaggi di errore.

## GanDual

Unisce il video di Movy o di Cinejoy, fino al 4K, e l'audio italiano di VixSrc. Il lavoro lo fa la funzione DUAL di EasyProxy: misura lo sfasamento fra le due fonti e serve un solo video. Ha `needsEasyProxy = true`: senza EasyProxy non compare. EasyProxy deve avere `ffmpeg`.

1. Gli estrattori `movy` e `cinejoy` di EasyProxy danno la playlist (`EasyProxy.extract`), JanuSync tiene le due qualità migliori, da 720p in su. Se il server principale di Movy, `miami`, non ha almeno il 1080p, EasyProxy interroga insieme gli altri, usa il migliore e dice quale ha risposto (`source_page`): il link per la riproduzione fissa quel server, perché un altro file può avere tempi diversi. Titolo, anno e ID IMDb viaggiano nell'indirizzo della pagina e servono solo ai server secondari. Con un EasyProxy che non indica il server si usa solo `miami`.
2. L'audio italiano si cerca con la fonte VixSrc, anche se spenta nell'elenco, riusando la sua ricerca.
3. Se VixSrc ha l'italiano, restano solo le qualità superiori alla sua: a parità basta VixSrc, senza sincronia da misurare. "Prova titolo" spiega quando non resta nulla.
4. Con l'italiano, `/play/…` manda a un link `/dual/manifest.m3u8?sx=` appena creato, con la pagina del video e il link audio firmato. L'audio lo trova JanuSync e non l'estrattore `vixsrc` di EasyProxy: da Codespaces quello è fermato da Cloudflare (30 dicembre 2026). Senza, resta il video con l'audio originale. Il link porta anche la lingua originale del titolo, letta da TMDB: EasyProxy offre quella accanto all'italiano e tralascia le altre.

Movy e **Cinejoy** si chiedono insieme (`VIDEOS` in `src/sources/gandual.js`). In Fonti si scelgono ordine e siti accesi (`videos` nelle impostazioni):

- Ogni qualità arriva dal primo sito che ce l'ha; con "Mostra entrambi a parità di qualità" (`both`) da tutti. Le qualità proposte restano le due migliori in assoluto.
- Se intanto c'è già un video, il primo sito si aspetta 14 secondi e gli altri 8. Un sito lento o guasto non toglie i video dell'altro.
- "Prendi il primo che risponde" non c'è di proposito: ogni sito ha file e misure propri, e lo stesso film sarebbe ora pronto, ora da misurare.
- Cinejoy non ha un server principale: il link fissa sempre quello che ha risposto. Il suo 4K è in HEVC, che Chrome legge solo con una scheda video adatta; quello di Movy in H.264. Il bitrate che dichiara è uguale per film diversi, quindi non serve a scegliere.

"Prova titolo" dice server, tempo, qualità e audio di ogni sito acceso. Per queste note c'è un minuto di tempo (`NOTES_TIME` in `src/search.js`).

EasyProxy archivia ogni misura nella propria cartella dei dati, dalla `v2.18.4-h4`. Prima usava un servizio esterno, `dualdb.realbestia.com`. La chiave comprende titolo, **qualità** e audio, quindi 4K e 1080p si misurano separatamente. `media_key`, `video_fingerprint` e `resolution` sono calcolati come in `services/proxy_dual.py`: se cambiano, le misure già fatte non si ritrovano. Per un server di Movy diverso da `miami`, e per ogni server di Cinejoy, l'impronta del video comprende il suo nome.

Lo stato della misura appare accanto a ogni video:

| Stato | Significato |
| --- | --- |
| Sincronia pronta | Avvio rapido |
| Da misurare | Il primo avvio può richiedere da 24 secondi a due minuti; alcuni player rinunciano prima |
| Non riuscita | Si può riprovare. Accanto compare la versione originale |
| Non verificata | EasyProxy non ha risposto entro 4 secondi |

A volte un server di VixSrc si guasta e per ore risponde HTTP 500 agli stessi pezzi dell'audio. Insieme allo stato della misura JanuSync ne prova 10, sparsi in tutto il film (`lostAudio` in `src/probe.js`): se ne mancano almeno due, accanto al video compare "Audio italiano incompleto: a tratti manca". Il video resta in elenco, perché nel player si può scegliere l'audio originale. Dopo 3 secondi si rinuncia, senza avviso. Si spegne in Fonti con "Controlla l'audio italiano"; "Prova titolo" dice quanti pezzi mancano e quanto è durato il controllo.

**Prepara questo titolo**, in "Prova titolo", fa la misura in anticipo con `POST /api/prepare/<fonte>/<titolo>`; la pagina chiede l'avanzamento con `GET` ogni 3 secondi (`src/preparation.js`). Una preparazione alla volta, che prosegue anche a pagina chiusa. Se una fonte non risponde (errori 502-504) riprova una volta, poi controlla l'archivio: la misura può essere riuscita anche se fallisce un passaggio successivo. Lo stato resta in memoria un'ora.

## Aggiungere una fonte

Una classe in `src/sources/`, aggiunta all'elenco in `index.js`:

```js
export class Esempio {
  id = 'esempio';                  // usato negli indirizzi e nelle impostazioni
  name = 'Esempio';
  description = say`Movies and series`;
  site = 'https://esempio.it';     // modificabile dalle impostazioni
  hosts = [/\.player\.example$/];  // altri host ammessi, facoltativo

  async find(query, { http, title, cookie }) {
    const info = await title();    // dati TMDB, o null
    return [{ container: 'hls', url: '…', quality: '1080p', audio: ['ITA'] }];
  }
}
```

- `find` restituisce un elenco vuoto se il titolo non c'è. Se il sito rifiuta o cambia, lancia `SourceError` con una frase `say`: nel log i due casi restano distinti.
- Campi di un video: `container`, `url` oppure `playlist` (testo), `quality`, `audio`; facoltativi `pair` (due fonti unite da EasyProxy, con `target`, il link a cui mandare il player), `headers`, `subtitles` (lingue), `subtitleFiles` (sottotitoli in file separati), `codecs`, `bitrate`, `size`, `player`, `note`.
- Facoltativo: `original`, la playlist da cui è ricavata `playlist`, usata solo nelle prove. Il metodo `inspect(query, { http, title })` restituisce righe di testo da mostrare in "Prova titolo".
- `ipBound = true` nella classe, se i link valgono solo per l'IP del server.
- `siteFixed = true`, se il sito non va cambiato dalle impostazioni.
- `needsEasyProxy = true`, se la fonte funziona solo con EasyProxy: si riceve come `easyproxy` in `find` e `inspect`.
- `other('<fonte>')`, sempre in `find` e `inspect`, dà i video di un'altra fonte per lo stesso titolo.
- L'ordine in `index.js` è quello predefinito. Con impostazioni già salvate, una fonte nuova entra in quella posizione. L'ordine salvato dalla versione 1 di `config.json` si ignora: era quello predefinito di allora.
- `audio` vuoto significa lingua sconosciuta; senza `ITA` il video è segnalato come originale.

## Rete

- Solo HTTPS verso indirizzi pubblici. Il controllo avviene sull'indirizzo a cui ci si collega davvero, quindi un nome non può portare nella rete locale.
- Una fonte legge pagine solo dal proprio sito e dagli host dichiarati, anche dopo un rimando. I link dei video, su host sempre diversi, si aprono solo in lettura e senza cookie.
- Il codice delle fonti è parte del progetto: nessun file scaricato o eseguito al volo, neanche i player compressi.
- Nel log tecnico non finiscono password, chiavi, cookie o indirizzi completi. Un messaggio nuovo passa da `Journal`, mai da `console`.

## Memoria e prestazioni

| Cosa resta in memoria | Durata | Massimo |
| --- | --- | --- |
| Risultati delle ricerche | 60 secondi | 100 |
| Titoli TMDB | 6 ore | 200 |
| Ultime ricerche | Fino al riavvio | 100 |
| Righe del log tecnico | Fino al riavvio | 1000 |
| Accessi alla pagina | 12 ore | 20 |
| Esito di EasyProxy e TMDB | 60 secondi | 1 |
| Connessioni inattive | 10 secondi | 4 per host |

Una risposta non può superare 2 MB. `test/memory.test.js` esegue 3500 ricerche e fallisce se la memoria cresce di oltre 2 MB.

Misure del 28 dicembre 2026, siti simulati con 20 ms di ritardo a richiesta:

| | File di PriSynx in thread separati | Fonti riscritte |
| --- | --- | --- |
| Una ricerca su quattro fonti | 166 ms | 61 ms |
| Dieci ricerche insieme | 924 ms | 63 ms |
| Memoria massima | 431 MB | 46 MB |

L'immagine Docker occupa 75 MB su disco (29 da scaricare); appena avviato il container usa 19 MB di memoria. La verifica automatica fallisce oltre 90 MB su disco.

## Immagini e versioni

`verifica.yml` prova ogni modifica. Dai rami `fase-*`, se tutto riesce, pubblica su GHCR la stessa immagine provata, come `vX.Y.Z-beta.N` e `beta`. `X.Y.Z` è in `package.json`.

Una versione stabile esce a mano, da `stable`: **Actions → Release → Run workflow**. Il numero è in `package.json`, titolo e note in `CHANGELOG.md`. Il workflow rifà tutte le prove, pubblica l'immagine come `vX.Y.Z` e `latest`, poi crea tag e release. La prima modifica successiva porta il numero nuovo in `package.json` e nel changelog: con un numero già uscito la beta non si pubblica.

L'immagine gira come utente 1000. Con `compose.casaos.yml` parte invece da root, perché CasaOS crea la cartella dei dati come root: `src/owner.js` la assegna all'utente 1000 e lascia i privilegi prima di leggere le impostazioni o aprire la porta. Servono solo `CHOWN`, `SETGID` e `SETUID`; il processo resta senza.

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
