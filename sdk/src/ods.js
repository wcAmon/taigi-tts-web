// The MOE dictionary spreadsheet (kautian.ods, CC BY-ND 3.0 TW), read as it is published: a port of upstream
// taigi_tts_lib/ods2tsv.py, which turns each sheet into rows. Nothing derived from the file is shipped: the browser
// reads the unmodified file and builds the lexicon itself (build-lexicon.js).
//
// readOds(bytes, wanted) -> {sheet name: [[cell text, ...], ...]} for the sheets in `wanted`, header row included,
// the rows ods2tsv.py writes (repeated columns capped at 200, repeated rows at 5, trailing empty cells dropped,
// tab/newline in a cell -> space, paragraphs joined by " / ").
// Runs in browsers (DecompressionStream, TextDecoderStream) and in Node 18+.

/** the bytes of one stored file of a zip archive */
async function zipEntryStream(bytes, name) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file (an .ods is one)");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("bad zip central directory");
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const usize = dv.getUint32(p + 24, true), local = dv.getUint32(p + 42, true);
    const fname = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (fname !== name) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = new Blob([bytes.subarray(start, start + csize)]).stream();
    if (method === 0) return { stream: raw, size: usize };
    if (method === 8) return { stream: raw.pipeThrough(new DecompressionStream("deflate-raw")), size: usize };
    throw new Error(`zip method ${method} not supported`);
  }
  throw new Error(name + " not in the archive");
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (s) => (s.indexOf("&") < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m));
const attr = (tag, name) => {
  const i = tag.indexOf(" " + name + "=");
  if (i < 0) return null;
  const q = tag[i + name.length + 2], j = tag.indexOf(q, i + name.length + 3);
  return unescape(tag.slice(i + name.length + 3, j));
};
const tagName = (tag) => { const m = /^<\/?([^\s/>]+)/.exec(tag); return m[1]; };

/**
 * @param {Uint8Array} bytes the .ods file
 * @param {Iterable<string>} wanted sheet names
 * @param {(fraction: number) => void} [onProgress]
 */
export async function readOds(bytes, wanted, onProgress) {
  const want = new Set(wanted), out = {};
  const { stream, size } = await zipEntryStream(bytes, "content.xml");
  let seen = 0;
  const count = new TransformStream({ transform(chunk, c) { seen += chunk.length; c.enqueue(chunk); } });
  const reader = stream.pipeThrough(count).pipeThrough(new TextDecoderStream()).getReader();
  let buf = "", done = false;
  // parse state
  let sheet = null, rows = null, skipping = false;
  let depth = 0, rowDepth = -1, cellDepth = -1, pDepth = -1;
  let rowRep = 1, vals = null, cell = null, para = null;

  const text = (s) => { if (para) para.push(unescape(s)); };
  const open = (tag, selfClose) => {
    const name = tagName(tag);
    depth++;
    if (name === "table:table") {
      sheet = attr(tag, "table:name");
      skipping = !want.has(sheet);
      rows = skipping ? null : (out[sheet] = []);
    } else if (rows) {
      if (name === "table:table-row") {
        rowDepth = depth; vals = []; rowRep = Math.min(parseInt(attr(tag, "table:number-rows-repeated") || "1", 10), 5);
      } else if (vals && depth === rowDepth + 1 && (name === "table:table-cell" || name === "table:covered-table-cell")) {
        cellDepth = depth;
        cell = { rep: Math.min(parseInt(attr(tag, "table:number-columns-repeated") || "1", 10), 200), paras: [],
          value: attr(tag, "office:value") || attr(tag, "office:string-value") || "" };
      } else if (cell && depth === cellDepth + 1 && name === "text:p") {
        pDepth = depth; para = [];
      } else if (para) {
        if (name === "text:s") para.push(" ".repeat(parseInt(attr(tag, "text:c") || "1", 10)));
        else if (name === "text:line-break" || name === "text:tab") para.push(" ");
      }
    }
    if (selfClose) close(name);
  };
  const close = (name) => {
    if (rows) {
      if (para && depth === pDepth && name === "text:p") {
        cell.paras.push(para.join("")); para = null; pDepth = -1;
      } else if (cell && depth === cellDepth) {
        let v = cell.paras.length ? cell.paras.join(" / ") : cell.value.endsWith(".0") ? cell.value.slice(0, -2) : cell.value;
        v = v.replaceAll("\t", " ").replaceAll("\n", " ");
        for (let i = 0; i < cell.rep; i++) vals.push(v);
        cell = null; cellDepth = -1;
      } else if (vals && depth === rowDepth && name === "table:table-row") {
        while (vals.length && vals[vals.length - 1] === "") vals.pop();
        if (vals.length) for (let i = 0; i < rowRep; i++) rows.push(vals);
        vals = null; rowDepth = -1;
      }
    }
    if (name === "table:table") { sheet = null; rows = null; skipping = false; }
    depth--;
  };

  for (;;) {
    if (!done) {
      const r = await reader.read();
      if (r.done) done = true;
      else buf += r.value;
    }
    let i = 0;
    for (;;) {
      if (skipping) {                                       // a sheet we do not read: jump to its end
        const e = buf.indexOf("</table:table>", i);
        if (e < 0) { i = Math.max(i, buf.length - 16); break; }
        i = e;
      }
      const lt = buf.indexOf("<", i);
      if (lt < 0) {                                         // keep text until its end is seen (an entity may be split)
        if (done) { if (para) text(buf.slice(i)); i = buf.length; }
        break;
      }
      if (lt > i && para) text(buf.slice(i, lt));
      if (buf.startsWith("<!--", lt)) {
        const e = buf.indexOf("-->", lt);
        if (e < 0) { i = lt; break; }
        i = e + 3; continue;
      }
      const gt = buf.indexOf(">", lt);
      if (gt < 0) { i = lt; break; }
      const tag = buf.slice(lt, gt + 1);
      i = gt + 1;
      if (tag[1] === "?" || tag[1] === "!") continue;
      if (tag[1] === "/") close(tagName(tag));
      else open(tag, tag[tag.length - 2] === "/");
    }
    buf = buf.slice(i);
    if (onProgress) onProgress(size ? Math.min(1, seen / size) : 0);
    if (done) break;
  }
  return out;
}
