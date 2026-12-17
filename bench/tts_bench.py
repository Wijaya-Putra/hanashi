"""AivisSpeech: time to synthesize the partner's first sentence (CPU). Also full pipeline estimate."""
import sys, time, requests, statistics
sys.stdout.reconfigure(encoding="utf-8")
B = "http://127.0.0.1:10101"
sp = requests.get(f"{B}/speakers").json()
for s in sp: print("voice:", s["name"], [(x["name"], x["id"]) for x in s["styles"]])
sid = int(sys.argv[1]) if len(sys.argv) > 1 else sp[0]["styles"][0]["id"]
LINES = ["へえ、いいですね！", "そうなんですね。どんな映画を見ましたか？", "東京は大きくて面白い街ですね。東京で、一番好きな場所はどこですか？"]
def synth(t):
    t0 = time.time()
    q = requests.post(f"{B}/audio_query", params={"text": t, "speaker": sid}).json()
    wav = requests.post(f"{B}/synthesis", params={"speaker": sid}, json=q).content
    return time.time() - t0, len(wav)
synth("こんにちは。")  # warm-up
for t in LINES:
    ts = [synth(t)[0] for _ in range(3)]
    print(f"{statistics.median(ts):.2f}s  {t}")
