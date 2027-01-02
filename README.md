<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/web/logo-large.svg">
    <img src="docs/img/janusync-completo-chiaro.svg" alt="JanuSync" width="320">
  </picture>
</p>

> [!IMPORTANT]
> **JanuSync è un fork personale di [qwertyuiop8899/PriSynx](https://github.com/qwertyuiop8899/PriSynx).**
> Si ispira liberamente a PriSynx e ne personalizza largamente codice e funzionalità: da raccolta di plugin per Nuvio diventa un server proprio, con addon, plugin e pagina di amministrazione. Le fonti sono riscritte da zero a partire dal comportamento di quelle originali.
> È un progetto esclusivamente personale e a scopo didattico: non è affiliato all'autore originale, non offre istanze pubbliche né supporto.
> Il codice originale e i relativi crediti appartengono ai rispettivi autori.
> JanuSync non ospita né distribuisce contenuti. Ognuno è responsabile dell'uso che ne fa, nel rispetto del diritto d'autore e dei termini di servizio delle fonti.

JanuSync è un server personale che cerca film e serie TV su più fonti e restituisce i link migliori, con audio italiano, a **Nuvio** e **Stremio**. Si installa una volta e offre due uscite già configurate:

| Uscita | Dove funziona | Elenco dei risultati |
| --- | --- | --- |
| Addon | Stremio e tutte le versioni di Nuvio | Una risposta sola, entro 12 secondi |
| Plugin | Nuvio completo, non le versioni degli store | Ogni fonte compare appena risponde |

In Nuvio installane **una sola**, altrimenti i risultati si duplicano.

> **Stato: in sviluppo.** Dalla pagina si gestiscono lingua, fonti, link e credenziali. GanDual unisce video e audio di fonti diverse tramite EasyProxy, e offre anche la lingua originale.

## Installazione su CasaOS

Immagine già pronta, solo per processori `amd64`. Per ora esistono solo versioni **beta**.

1. In CasaOS: **+ → Install a customized app → Import**, e incolla [`compose.casaos.yml`](compose.casaos.yml).
2. Scegli una password lunga in `JANUSYNC_PASSWORD`, solo lettere e numeri: CasaOS può alterare gli altri caratteri. Se resta vuota la crea JanuSync, e si legge con `docker exec janusync node src/index.js links`.
3. Apri JanuSync, entra in **Administration** e aggiungi in **Credentials** la chiave [TMDB](https://www.themoviedb.org/settings/api) e, se lo usi, l'indirizzo di EasyProxy.

Impostazioni e credenziali restano in `/DATA/AppData/janusync` anche dopo un aggiornamento. Il tag `beta` è sempre l'ultima versione pubblicata; per restare su una precisa, o tornare indietro, usa il suo numero, nella forma `v0.1.0-beta.N`. L'elenco è nella pagina del [pacchetto](https://github.com/lightwalker01/janusync/pkgs/container/janusync).

## Avvio dal codice

Serve una chiave API gratuita di [TMDB](https://www.themoviedb.org/settings/api) (quella "v3", di 32 caratteri), da inserire poi nella pagina, in **Credentials**.

```bash
docker compose up -d --build
docker compose exec janusync node src/index.js links http://indirizzo-del-server:7979
```

L'ultimo comando stampa indirizzo e password della pagina. All'apertura mostra a tutti solo lo stato del server; con la password, in **Administration**, si copiano i link per Nuvio e Stremio, si scelgono le fonti e si prova un titolo. La lingua iniziale è l'inglese: l'italiano si sceglie in fondo al menu e vale anche per i risultati nelle app. **I link contengono una chiave personale: non condividerli.** Stremio accetta solo indirizzi HTTPS, tranne `127.0.0.1`.

Senza Docker basta Node 22 o successivo: `npm start`, poi `npm run links`.

Le variabili sono tutte facoltative. Chiave TMDB, cookie ed EasyProxy si possono inserire dalla pagina: restano in chiaro in `config.json`, nella cartella dei dati, che quindi non va condiviso. Una variabile vale sempre più di ciò che è salvato, e la pagina la mostra come impostata dall'esterno.

| Variabile | Serve a |
| --- | --- |
| `TMDB_API_KEY` | Riconoscere i titoli. Senza, risponde solo VixSrc |
| `JANUSYNC_ADS_COOKIE` | Il cookie del proprio accesso ad Altadefinizione. Senza, la fonte resta spenta |
| `JANUSYNC_PASSWORD` | Password della pagina di amministrazione. Senza, la crea JanuSync |
| `JANUSYNC_URL` | Indirizzo pubblico, se il server sta dietro un proxy o in HTTPS |
| `JANUSYNC_EASYPROXY_URL`, `JANUSYNC_EASYPROXY_PASSWORD` | Facoltativi: indirizzo di [EasyProxy](https://github.com/lightwalker01/EasyProxy) raggiungibile dai player, e la sua `API_PASSWORD`. Servono a GanDual e a guardare fuori casa i video di VixSrc, che valgono solo per l'IP del server |
| `JANUSYNC_EASYPROXY_INTERNAL_URL` | Facoltativo: indirizzo di EasyProxy per le richieste di JanuSync, se diverso da quello dei player, per esempio `http://easyproxy:7860` |
| `JANUSYNC_PORT`, `JANUSYNC_DATA` | Porta (7979) e cartella dei dati |

### Cookie di Altadefinizione

Facoltativo: senza, la fonte resta spenta. Serve un browser da computer, per esempio Chrome.

1. Entra nel sito con il tuo accesso. L'indirizzo in uso è in **Sources → Altadefinizione**.
2. Premi F12 e apri **Applicazione → Cookie** (in Firefox **Archiviazione**), poi copia il valore di `sid`.
3. In **Credentials** scrivi `sid=` seguito dal valore, e salva.

Il cookie vale come una password: non condividerlo. Se la prova di un titolo risponde `HTTP 401`, è sbagliato o scaduto.

## Prova in Codespaces

1. Dalla pagina del repository: **Code → Codespaces → New with options**, scegli il ramo e inserisci `TMDB_API_KEY` quando viene chiesta.
2. Nel terminale: `bash .devcontainer/avvia.sh`. Esegue i test, stampa la password e avvia JanuSync insieme a un EasyProxy temporaneo, con password casuali. Qui gira tutto senza Docker: l'immagine la prova già la verifica automatica.
3. Nella scheda **Porte** rendi pubbliche la 7979 e la 7860, poi apri l'indirizzo della 7979: è la pagina di stato, da cui si entra nell'amministrazione.
4. Alla fine rimetti private le porte o elimina il codespace: contiene la tua chiave e consuma ore gratuite.

## Sviluppo

`npm test` esegue tutto su siti simulati, senza uscire in rete. Nessuna dipendenza esterna.

Struttura, regole e provenienza delle fonti sono in [docs/architettura.md](docs/architettura.md).

| Ramo | Contenuto |
| --- | --- |
| `stable` | JanuSync, ramo predefinito: solo codice utile, pulito e verificato |
| `fase-N` | Lavori in corso, uniti a `stable` con una pull request |
| `main` | Copia di PriSynx, per seguirne le novità |
