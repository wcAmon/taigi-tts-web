"""Dump the front end's run-time data for the JS SDK, and a parity corpus (Python's answers).

assets/frontend/base.json   the lexicon's non-MOE inputs (台華線頂 CC BY-SA 4.0, iTaigi CC0, CV CC0, G3b rows CC BY-SA),
                             already aligned: the browser adds the MOE part from the unmodified kautian.ods (build-lexicon.js)
export/ref/lexicon.json     the whole lexicon as Python builds it (MOE-derived: local reference for the parity test only)
                            {"words": {han: [prio, skip, [readings ranked best first], [moe 又/俗 variant idx]]},
                             "single": {char: [[reading, n], ...] in insertion order}}
assets/frontend/ctx.json, seg.json the author's context reader and boundary model (minified copies)
export/parity/corpus.jsonl  {"text", "line", "t2", "tok"} per sentence (tok: C2 view) or {"text", "err"}
"""
import json, os, random, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "upstream")
sys.path.insert(0, ROOT)
from gua_hang_tts import GuaHangTTS

OUT = os.path.join(HERE, "..", "assets", "frontend")
os.makedirs(OUT, exist_ok=True)
# the rest of the build inputs that come straight from upstream: acoustic.json, the unmodified MOE spreadsheet, licences
import shutil
A = os.path.join(HERE, "..", "assets")
os.makedirs(os.path.join(A, "models"), exist_ok=True); os.makedirs(os.path.join(A, "licences"), exist_ok=True)
shutil.copyfile(os.path.join(ROOT, "models", "acoustic.json"), os.path.join(A, "models", "acoustic.json"))
shutil.copyfile(os.path.join(ROOT, "data", "moe_kautian", "kautian.ods"), os.path.join(OUT, "kautian.ods"))
for f in ("LICENCES.md", "LICENSE"):
    shutil.copyfile(os.path.join(ROOT, f), os.path.join(A, "licences", "gua-hang-" + f))
for f in os.listdir(os.path.join(ROOT, "third_party_licences")):
    shutil.copyfile(os.path.join(ROOT, "third_party_licences", f), os.path.join(A, "licences", f))
tts = GuaHangTTS(sandhi="learned", threads=4)
lex, fe = tts.lex, tts.fe
assert lex.g5 is not None and not lex.g5.seg_on

words = {}
for w, cands in lex.words.items():
    ranked = fe.rank_readings(cands)
    prio = min(fe.PRIORITY[s] for d in cands.values() for s in d["src"])
    variants = [k for k, (rd, d) in enumerate(ranked) if "moe" in d["src"] and (d["tag"] & {"又", "俗"})]
    words[w] = [prio, 1 if w in lex.g5.skip else 0, [" ".join(rd) for rd, _ in ranked], variants]
single = {c: [[r, n] for r, n in st.items()] for c, st in lex.single.items()}
REF = os.path.join(HERE, "ref")
os.makedirs(REF, exist_ok=True)
json.dump({"version": "gua-hang c436620d", "words": words, "single": single},
          open(os.path.join(REF, "lexicon.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

# ---- base.json: what fe.build("clean") adds after load_moe, recorded in order (alignment does not depend on the MOE)
import frontend as FE, re as _re
rec = FE.Lexicon()
adds, sents = [], []
SRC = ["taihoa", "itaigi", "cv"]
_add = rec.add
def add(han, readings, src, tag="", n=1):
    assert n == 1
    adds.append([han, " ".join(readings), SRC.index(src), tag])
rec.add = add
class _S(list):
    def append(self, x):
        chars, refs, src = x
        sents.append(["".join(chars), " ".join(refs), SRC.index(src)])
rec.sentences = _S()
DL = os.path.join(ROOT, "data", "chhoetaigi_clean")
FE.load_chhoe(rec, os.path.join(DL, "ChhoeTaigi_TaihoaSoanntengTuichiautian.csv"), "taihoa")
FE.load_chhoe(rec, os.path.join(DL, "ChhoeTaigi_iTaigiHoataiTuichiautian.csv"), "itaigi", others=False)
FE.load_cv(rec, FE.cv_lines())
# segmenter.sentence_entries' CV side: the han keys of CV lines whose first romanization has two or more words
from frontend_seg import segmenter as SEGM
P = "".join(SEGM.PUNCT)
cv_multi = []
for line, han, alts in FE.cv_lines():
    k = FE.han_key(han)
    if len(k) >= 2 and alts and len([t for t in _re.split(r"\s+", alts[0].strip()) if t.strip(P)]) >= 2:
        cv_multi.append(k)
g3b = [l.rstrip("\n").split("\t") for l in open(os.path.join(ROOT, "taigi_tts_lib", "frontend_norm", "g3b_words.tsv"),
       encoding="utf-8") if l.strip() and not l.startswith("#")]
json.dump({"version": "gua-hang c436620d", "licence": "CC BY-SA 4.0 (台華線頂對照典 CC BY-SA 4.0 and G3b rows; iTaigi and "
           "Common Voice nan-tw CC0); no MOE-derived data", "src": SRC, "adds": adds, "sentences": sents,
           "cvMulti": cv_multi, "g3b": g3b},
          open(os.path.join(OUT, "base.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
for src, dst in (("ctx_v1_lc.json", "ctx.json"), ("seg_v1.json", "seg.json")):
    d = json.load(open(os.path.join(ROOT, "models", src), encoding="utf-8"))
    json.dump(d, open(os.path.join(OUT, dst), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
for f in os.listdir(OUT):
    print(f, round(os.path.getsize(os.path.join(OUT, f)) / 1e6, 2), "MB")

# ---- parity corpus
rng = random.Random(7)
cv = [h for _, h, _ in fe.cv_lines()]
moe = []
import csv
with open(os.path.join(ROOT, "cache", "moe_tsv", "例句.tsv"), encoding="utf-8") as f:
    r = csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE); next(r)
    moe = [row[3] for row in r if len(row) >= 5]
hand = ["我明仔載早起6點半就愛出門。", "電話0912-345-678，請佇3/15以前打予我。", "這台車NT$1,250,000，US$300嘛會使。",
        "2024年10月3號下晡2:30佇第3樓開會。", "伊考98.5分，比上次加12%。", "我買3C產品，4G手機。", "FM 98.1的節目真好聽。",
        "三五千萬的生理。", "Line Pay 會使用無？", "phainn-sè, guá m̄ tsai-iánn.", "伊講：「你好！」我應講「好」。",
        "一千兩百三十四箍", "9點10分", "5月中", "6月18", "10月", "第1名", "1樓", "SRZ5349", "007", "0800", "內底", "内底",
        "hello world", "", "。。。", "阿明仔，你來矣喔？", "這馬幾點？", "學", "行", "便當店", "我欲去學校讀冊。"]
FULL = "--full" in sys.argv
lines = hand + (cv + moe if FULL else rng.sample(cv, 3000) + rng.sample(moe, 3000))
T = tts.T
n_err = 0
with open(os.path.join(HERE, "parity", "corpus_full.jsonl" if FULL else "corpus.jsonl"), "w", encoding="utf-8") as out:
    for text in lines:
        for s in tts.sentences(text):
            rec = {"text": s}
            try:
                line, t2 = tts.reading(s)
                rec["line"], rec["t2"] = line, t2
                if line.strip():
                    tok, _ = T.encode(line, t2)
                    rec["tok"] = T.arm_view(tok, "C2").astype(int).tolist()
            except Exception as e:
                rec["err"] = type(e).__name__
                n_err += 1
            out.write(json.dumps(rec, ensure_ascii=False) + "\n")
print("corpus written; errors", n_err)
