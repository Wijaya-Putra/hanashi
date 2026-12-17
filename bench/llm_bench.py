"""Ollama checks: time to first sentence, then fact extraction on 20 sentences. Usage: llm_bench.py [model]"""
import json, sys, time, requests
MODEL = sys.argv[1] if len(sys.argv) > 1 else "gemma4:e4b"
URL = "http://127.0.0.1:11434/api/chat"
OPTS = {"num_ctx": 4096}
SYS = "あなたは日本語の会話パートナーです。N5からN4の簡単な日本語で、短く答えて、もっと詳しく聞いてください。"

def first_sentence_latency(user):
    t = time.time(); buf = ""
    r = requests.post(URL, json={"model": MODEL, "stream": True, "options": OPTS, "think": False,
        "messages": [{"role": "system", "content": SYS}, {"role": "user", "content": user}]}, stream=True)
    for line in r.iter_lines():
        if not line: continue
        buf += json.loads(line).get("message", {}).get("content", "")
        if any(p in buf for p in "。？！?!"): return time.time() - t, buf
    return time.time() - t, buf

first_sentence_latency("こんにちは")  # warm-up: load model
lat = [first_sentence_latency(u)[0] for u in ["昨日、友達と映画を見ました。", "私は東京に住んでいます。", "今日は疲れました。"]]
print("time to first sentence (s):", [round(x, 2) for x in lat], "(budget: 3 s minus speech-to-text minus voice start)")

FACTS = json.load(open("facts.json", encoding="utf-8"))
ok = 0
for f in FACTS:
    r = requests.post(URL, json={"model": MODEL, "stream": False, "think": False, "options": OPTS, "format": "json",
        "messages": [{"role": "system", "content": 'Extract facts about the speaker as JSON: {"facts":["one short line each"]}. Return {"facts":[]} if there are none.'},
                     {"role": "user", "content": f["text"]}]}).json()
    try: got = json.loads(r["message"]["content"]).get("facts", [])
    except Exception: got = []
    hit = bool(got) == bool(f["expect"]) and (not f["expect"] or any(f["expect"] in g or any(a.lower() in g.lower() for a in f["alt"].split("|") if a) for g in got))
    ok += hit; print("OK  " if hit else "MISS", f["text"], "->", got)
print(f"fact extraction: {ok}/{len(FACTS)}")
