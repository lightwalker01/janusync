<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/janusync-completo.svg">
    <img src="docs/img/janusync-completo-chiaro.svg" alt="JanuSync" width="320">
  </picture>
</p>

> [!IMPORTANT]
> **JanuSync è un fork personale di [qwertyuiop8899/PriSynx](https://github.com/qwertyuiop8899/PriSynx).**
> Si ispira liberamente a PriSynx e ne personalizza largamente codice e funzionalità: da raccolta di plugin per Nuvio diventa un server proprio, con addon, plugin e pagina di amministrazione. Parte delle fonti resta basata sui file originali.
> È un progetto esclusivamente personale e a scopo didattico: non è affiliato all'autore originale, non offre istanze pubbliche né supporto.
> Il codice originale e i relativi crediti appartengono ai rispettivi autori.
> JanuSync non ospita né distribuisce contenuti. Ognuno è responsabile dell'uso che ne fa, nel rispetto del diritto d'autore e dei termini di servizio delle fonti.

JanuSync è un server personale che cerca film e serie TV su più fonti e restituisce i link migliori, con audio italiano, a **Nuvio** e **Stremio**. Si installa una volta e offre due uscite già configurate:

| Uscita | Dove funziona | Elenco dei risultati |
| --- | --- | --- |
| Addon | Stremio e tutte le versioni di Nuvio | Una risposta sola, entro 12 secondi |
| Plugin | Nuvio completo, non le versioni degli store | Ogni fonte compare appena risponde |

In Nuvio installane **una sola**, altrimenti i risultati si duplicano.

> **Stato: fase 1, in sviluppo.** Provato solo con siti simulati. Mancano ancora la pagina di amministrazione e GanDual, il modulo che unisce video e audio di fonti diverse tramite EasyProxy.

## Avvio

Serve una chiave API gratuita di [TMDB](https://www.themoviedb.org/settings/api) (quella "v3", di 32 caratteri).

```bash
TMDB_API_KEY=la-tua-chiave docker compose up -d --build
docker compose exec janusync node server/links.mjs http://indirizzo-del-server:7979
```

L'ultimo comando stampa i link da incollare in Nuvio o Stremio. **Contengono una chiave personale: non condividerli.** Stremio accetta solo indirizzi HTTPS, tranne `127.0.0.1`.

Senza Docker basta Node 22 o successivo: `TMDB_API_KEY=... npm start`, poi `npm run links`.

| Variabile | Serve a |
| --- | --- |
| `TMDB_API_KEY` | Riconoscere i titoli. Senza, risponde solo VixSrc |
| `JANUSYNC_ADS_COOKIE` | Il cookie del tuo accesso ad Altadefinizione. Senza, la fonte resta inattiva |
| `JANUSYNC_URL` | Indirizzo pubblico, se il server sta dietro un proxy o in HTTPS |
| `JANUSYNC_PORT`, `JANUSYNC_DATA` | Porta (7979) e cartella dei dati |

## Cosa contatta

Ogni fonte può raggiungere solo gli host dichiarati in `server/registry.mjs`; il resto viene fermato e scritto nel registro.

- **Ammessi:** il sito della fonte, i suoi player, TMDB con la tua chiave.
- **Host dei video:** cambiano di continuo. Sono ammessi in sola lettura se una risposta li ha citati; per Guardoserie, dove il link è offuscato, dopo aver contattato un player previsto.
- **Mai ammessi:** rete locale, indirizzi IP diretti, server degli autori di PriSynx e EasyStreams, servizi di decodifica esterni.
- **Sostituiti:** le liste dei domini di terzi, con `config/domains.json`.

Il codice delle fonti gira in un thread separato, senza accesso a file, processi o moduli di Node, e viene fermato se non risponde entro 25 secondi. È una riduzione del rischio, non una barriera assoluta: per questo i file sono inclusi nel repository e mai scaricati al volo.

## Fonti riprese da PriSynx

I quattro file in `providers/` sono di **qwertyuiop8899**, senza le credenziali che contenevano. `providers/origin.json` indica per ciascuno il commit di provenienza, le modifiche e l'impronta: un test segnala qualsiasi cambiamento non dichiarato.

Per riprendere una correzione si parte dal ramo `main`, che segue PriSynx, si riportano le modifiche e si aggiorna `origin.json`.

## Sviluppo

```bash
npm test
```

Nessuna dipendenza esterna. I test usano siti simulati (`server/test/fixtures/sites.mjs`) e non escono in rete.

| Ramo | Contenuto |
| --- | --- |
| `stable` | JanuSync, ramo predefinito |
| `fase-N` | Lavori in corso, uniti a `stable` con una pull request |
| `main` | Copia di PriSynx, per seguirne le novità |
