"""faster-whisper large-v3-turbo: do deliberate mistakes survive? Also reports decode time."""
import cuda_path
import json, time, unicodedata
import soundfile as sf
from faster_whisper import WhisperModel
S = json.load(open("sentences.json", encoding="utf-8"))
import os
BEAM = int(os.environ.get("BEAM", 1))
norm = lambda t: "".join(c for c in unicodedata.normalize("NFKC", t).translate(str.maketrans("一二三四五六七八九", "123456789")) if c.isalnum())
m = WhisperModel("large-v3-turbo", device="cuda", compute_type="int8_float16")
kept, out = 0, []
for s in S:
    t = time.time()
    # no initial_prompt on purpose: it would hint the correct form
    segs, _ = m.transcribe(sf.read(f"audio/{s['id']:02d}.wav", dtype="float32")[0], language="ja", beam_size=BEAM, condition_on_previous_text=False)
    text = "".join(x.text for x in segs); dt = time.time() - t
    ok = norm(s["wrong"]) in norm(text); kept += ok
    out.append({"id": s["id"], "said": s["text"], "heard": text, "kept": ok, "sec": round(dt, 2)})
    print(s["id"], "KEPT" if ok else "LOST", text, f"{dt:.2f}s")
print(f"\nmistakes kept: {kept}/20 (need 15)  median decode: {sorted(o['sec'] for o in out)[10]}s")
json.dump(out, open("results/stt_fw.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
