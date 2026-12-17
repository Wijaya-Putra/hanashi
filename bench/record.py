"""Record the 20 test sentences. Read each line aloud, mistake included. Press Enter to start and stop."""
import json, sys
sys.stdout.reconfigure(encoding="utf-8")
import sounddevice as sd, soundfile as sf
S = json.load(open("sentences.json", encoding="utf-8"))
SR = 16000
ONLY = {int(a) for a in sys.argv[1:]}
S = [s for s in S if not ONLY or s["id"] in ONLY]
for s in S:
    path = f"audio/{s['id']:02d}.wav"
    while True:
        input(f"\n[{s['id']}/20] Read this aloud:\n\n    {s['reading']}\n\n    ({s['text']})\n\n  Enter = start recording ")
        rec = sd.rec(int(15 * SR), samplerate=SR, channels=1, dtype="float32")
        input("  Recording... Enter = stop ")
        sd.stop()
        # keep only the non-silent head: find last loud sample
        import numpy as np
        loud = np.where(np.abs(rec[:, 0]) > 0.01)[0]
        end = (loud[-1] + SR // 2) if len(loud) else SR
        sf.write(path, rec[:end], SR)
        if input(f"  Saved {path} ({end/SR:.1f}s). Enter = keep, r = redo ").strip().lower() != "r":
            break
