// Esegue un provider in un thread a parte, che si può fermare se si blocca.
// Il codice del provider vede solo fetch, console e la configurazione: niente file, processi o moduli di Node.
// vm non è una barriera assoluta: i file sono quelli del repository, letti prima di essere inclusi, mai scaricati al volo.
import { parentPort, workerData } from 'node:worker_threads';
import vm from 'node:vm';

const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });

// Tra i due mondi passano solo stringhe: nessun oggetto di Node arriva al provider.
const boot = vm.runInContext(`(function (post, key, cookie) {
  var pending = Object.create(null), seq = 0;
  globalThis.globalThis = globalThis;
  if (key) globalThis.TMDB_API_KEY = key;
  globalThis.SCRAPER_SETTINGS = cookie ? { altadefinizioneCookie: cookie } : {};
  var line = function (level) {
    return function () { post('log', level, Array.prototype.map.call(arguments, String).join(' ').slice(0, 500)); };
  };
  globalThis.console = { log: line('info'), info: line('info'), debug: line('info'), warn: line('warn'), error: line('error') };
  globalThis.fetch = function (url, options) {
    return new Promise(function (resolve, reject) {
      var id = ++seq;
      pending[id] = { resolve: resolve, reject: reject };
      var o = options || {};
      post('fetch', id, JSON.stringify({ url: String(url), method: o.method, headers: o.headers, body: o.body }));
    });
  };
  return {
    deliver: function (id, json) {
      var p = pending[id];
      delete pending[id];
      var r = JSON.parse(json);
      if (r.error) return p.reject(new Error(r.error));
      p.resolve({
        ok: r.status >= 200 && r.status < 300, status: r.status, url: r.url,
        headers: { get: function (k) { var v = r.headers[String(k).toLowerCase()]; return v === undefined ? null : v; } },
        text: function () { return Promise.resolve(r.text); },
        json: function () { return new Promise(function (ok) { ok(JSON.parse(r.text)); }); }
      });
    },
    start: function (args) {
      var a = JSON.parse(args);
      new Promise(function (ok) { ok(globalThis.getStreams(a.id, a.type, a.season, a.episode)); }).then(
        function (list) { post('done', JSON.stringify(Array.isArray(list) ? list : [])); },
        function (e) { post('fail', String(e && e.message || e)); });
    }
  };
})`, context)((...m) => { parentPort.postMessage(m); }, workerData.tmdbKey, workerData.cookie);

parentPort.on('message', ([id, json]) => boot.deliver(id, json));
vm.runInContext(workerData.source, context, { filename: workerData.file, timeout: 5000 });
boot.start(JSON.stringify(workerData.query));
