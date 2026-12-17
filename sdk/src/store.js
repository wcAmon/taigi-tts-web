// Downloads, the browser cache (Cache Storage "taigi-tts-<version>"), and the lexicon built from the MOE spreadsheet.
import { buildLexicon } from "./build-lexicon.js";

export const cacheName = (version) => "taigi-tts-" + version;

export async function openCache(version) {
  try { return await caches.open(cacheName(version)); } catch { return null; }   // no Cache API (http, Node, private mode)
}

export async function dropOldCaches(version) {
  try {
    for (const k of await caches.keys()) if (k.startsWith("taigi-tts-") && k !== cacheName(version)) await caches.delete(k);
  } catch { /* no Cache API */ }
}

/** bytes of url, from the cache if there (and put there if not, when cache is given); onBytes(got) as they come */
export async function fetchBytes(url, cache, onBytes = () => {}) {
  let res = cache ? await cache.match(url) : null;
  if (!res) {
    res = await fetch(url, { mode: "cors" });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    if (cache) {
      try { await cache.put(url, res.clone()); } catch { /* quota */ }
    }
  }
  if (!res.body) { const b = new Uint8Array(await res.arrayBuffer()); onBytes(b.length); return b; }
  const reader = res.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    onBytes(got);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export const LEXICON_SOURCES = ["frontend/kautian.ods", "frontend/base.json"];

export const builtLexiconKey = (base, q) => base + "frontend/lexicon.built.json" + q;

/**
 * The lexicon: from the cache when this browser built it before; otherwise download the unmodified MOE spreadsheet
 * and base.json and build it here (about 1-3 s), then keep the result in this browser's cache.
 * @param {{base: string, q: string, cache: Cache|null, onBytes?: (file: string, got: number) => void,
 *          onBuild?: (fraction: number) => void}} o
 * @returns {Promise<{lexicon: object, built: boolean}>}
 */
export async function loadLexicon({ base, q, cache, onBytes = () => {}, onBuild = () => {} }) {
  const key = builtLexiconKey(base, q);
  const hit = cache ? await cache.match(key) : null;
  if (hit) return { lexicon: await hit.json(), built: false };
  const [ods, baseJson] = await Promise.all(LEXICON_SOURCES.map((f) => fetchBytes(base + f + q, null, (g) => onBytes(f, g))));
  const lexicon = await buildLexicon(ods, JSON.parse(new TextDecoder().decode(baseJson)),
    (stage, f) => onBuild(stage === "ods" ? f * 0.6 : 0.6 + f * 0.4));
  if (cache) {
    try {
      await cache.put(key, new Response(JSON.stringify(lexicon), { headers: { "content-type": "application/json" } }));
    } catch { /* quota */ }
  }
  return { lexicon, built: true };
}
