import os, sys, time, json
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "upstream")
sys.path.insert(0, ROOT)
import numpy as np, soundfile as sf
from gua_hang_tts import GuaHangTTS
t0 = time.time()
tts = GuaHangTTS(sandhi="learned", threads=4)
print("load", round(time.time() - t0, 1), "s; words", len(tts.lex.words), "single", len(tts.lex.single), "skip", len(tts.lex.g5.skip))
for s in ["歹勢，我毋知影。", "我明仔載早起6點半就愛出門。", "阮阿媽佇厝內煮飯，伊真古錐！"]:
    t0 = time.time(); wav, sr = tts.say(s); dt = time.time() - t0
    print(s, "|", tts.tailo(s), "|", f"{len(wav)/sr:.2f}s audio in {dt:.2f}s")
