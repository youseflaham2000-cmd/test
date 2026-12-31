// Lädt Stockfish (GPLv3) im Hintergrund und meldet den Ladefortschritt.
const base = self.location.href.split('#')[0].replace(/[^/]*$/, '');
const realFetch = self.fetch.bind(self);
self.fetch = async (url, opt) => {
  // Die Adresse hier selbst bilden: aus dem Offline-Speicher geladen verliert der Worker sein #...
  if (/\.wasm/.test(url)) url = base + 'stockfish.wasm';
  const r = await realFetch(url, opt);
  if (!r.ok || !r.body) return r;
  let got = 0, last = 0;
  const count = new TransformStream({
    transform(chunk, c) {
      got += chunk.length;
      if (got - last > 2e5) { last = got; postMessage({ bytes: got }); }
      c.enqueue(chunk);
    }
  });
  return new Response(r.body.pipeThrough(count), { headers: { 'content-type': 'application/wasm' } });
};
importScripts(base + 'stockfish.js');
