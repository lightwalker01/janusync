# Changelog

Versioni di JanuSync, dalla più recente: `v0.2.0` per le novità, `v0.1.1` per le sole correzioni.

Ogni PR che cambia il comportamento aggiunge qui la sua voce, sotto il numero indicato in `package.json`. Il workflow "Release" legge da qui titolo e note: la sezione inizia con `## vX.Y.Z: titolo`.

## v0.2.0: Cinejoy in GanDual

### Novità
- **Cinejoy** è il secondo sito video di GanDual: aggiunge le qualità che a Movy mancano, per esempio il 4K, e lo sostituisce quando non risponde. Serve EasyProxy `v2.18.4-h4`.
- In Fonti, GanDual: ordine dei due siti, interruttore per ognuno e scelta se mostrarli entrambi a parità di qualità.
- I risultati dicono da dove arriva il video ("GanDual Movy 1080p") e che accanto all'italiano c'è l'audio originale.
- "Prova titolo" mostra server, tempo, qualità, formato dei pezzi e audio di ogni sito.

### Note
- La fonte ora si chiama "GanDual". I link dei suoi video già aperti nelle app vanno cercati di nuovo, una volta sola.
- Il 4K di Cinejoy è in HEVC: Chrome lo legge solo con una scheda video adatta.

## v0.1.0: prima versione

Un server personale che cerca film e serie TV su più fonti e dà a Stremio e Nuvio i link migliori, con audio italiano.

### Cosa offre
- **Addon** per Stremio e Nuvio, e **plugin** per Nuvio completo, con logo e nome personalizzabile.
- **Quattro fonti:** VixSrc, Altadefinizione (serve il proprio accesso), Guardoserie e RaiPlay. Si accendono, si ordinano e se ne cambia il sito dalla pagina.
- **GanDual:** video di Movy fino al 4K, con l'audio italiano di VixSrc e la lingua originale. Li unisce [EasyProxy](https://github.com/lightwalker01/EasyProxy), dalla `v2.18.4-h3`. Avvisa se l'audio italiano è incompleto.
- **Pagina di amministrazione** in italiano e in inglese, protetta da password: fonti, credenziali, un link personale per dispositivo, prova di un titolo, ultime ricerche e log tecnico.
- **Installazione su CasaOS** con `compose.casaos.yml`. Immagine solo per `linux/amd64`.

### Da sapere
- VixSrc dà link validi solo per l'IP del server: per guardarlo fuori casa serve EasyProxy.
- Alcuni container di Stremio Web includono il server di Stremio, che converte i video HLS e può rendere muto l'italiano di GanDual. Con `tsaridas/stremio-docker` basta `AUTO_SERVER_URL=0`, poi nelle impostazioni di Stremio un indirizzo del server inesistente, come `http://127.0.0.1:9999/`. Così però non funzionano i torrent.
- "address is not public" durante una ricerca indica di solito un filtro DNS, come AdGuard, che blocca il dominio scritto nell'errore.
- GanDual non è ancora stato provato su NuvioTV.
