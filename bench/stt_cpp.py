"""whisper.cpp server: same 20 recordings, same scoring as stt_fw.py. Start whisper-server first (see README)."""
import json, time, unicodedata, requests
S = json.load(open("sentences.json", encoding="utf-8"))
norm = lambda t: "".join(c for c in unicodedata.normalize("NFKC", t).translate(str.maketrans("一二三四五六七八九", "123456789")) if c.isalnum())
kept, out = 0, []
for s in S:
    t = time.time()
    r = requests.post("http://127.0.0.1:8080/inference", files={"file": open(f"audio/{s['id']:02d}.wav", "rb")},
                      data={"language": "ja", "response_format": "json", "temperature": "0.0"}).json()
    text = r["text"].strip(); dt = time.time() - t
    ok = norm(s["wrong"]) in norm(text); kept += ok
    out.append({"id": s["id"], "said": s["text"], "heard": text, "kept": ok, "sec": round(dt, 2)})
    print(s["id"], "KEPT" if ok else "LOST", text, f"{dt:.2f}s")
print(f"\nmistakes kept: {kept}/20 (need 15)  median decode: {sorted(o['sec'] for o in out)[10]}s")
json.dump(out, open("results/stt_cpp.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
