// The text side of the SDK: text -> sentences -> Tâi-lô line -> tokens. Mirrors GuaHangTTS.sentences/reading.
import { Lexicon } from "./frontend.js";
import { Reader } from "./ctx.js";
import { Grouper, fedLine } from "./segmenter.js";
import { encode } from "./tokens.js";
import { NFC, pyStrip } from "./util.js";
import { checkText } from "./check.js";

const SENT_END = /(?<=[。！？!?])|\n+/u;

export class TextFrontEnd {
  /** lexicon, ctx, seg: the parsed JSON files from dist/frontend/ */
  constructor({ lexicon, ctx, seg }) {
    this.lex = new Lexicon(lexicon);
    this.reader = new Reader(ctx);
    this.grouper = new Grouper(seg);
  }
  sentences(text) {
    return NFC(text).split(SENT_END).filter((s) => s && pyStrip(s)).map(pyStrip);
  }
  /** one sentence -> {line, t2} */
  reading(sentence, accent = "moe") {
    const { line, t2 } = fedLine(this.lex, this.grouper, this.reader, sentence, accent);
    return { line, t2 };
  }
  tailo(text, accent = "moe") {
    return this.sentences(text).map((s) => this.reading(s, accent).line).join(" ");
  }
  /** input check: {ok, text, sentences, issues, counts}; see check.js for the issue types */
  check(text, accent = "moe") {
    return checkText(this, text, accent);
  }
  tokens(line) {
    return encode(line);
  }
}
