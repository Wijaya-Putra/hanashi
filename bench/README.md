# Milestone 1 benchmark (issue #2)

Run from this folder with `.venv\Scripts\python.exe`. Use `127.0.0.1`, never `localhost`, for Ollama (IPv6 fallback adds 2 s on this laptop).

1. `python record.py` - record the 20 sentences (wrong forms on purpose) into `audio/`.
2. `python stt_fw.py` - faster-whisper: mistakes kept (need 15/20) and decode time.
3. `python llm_bench.py gemma4:e4b` - first-sentence latency and 20-sentence fact extraction.
4. `python monitor.py 5` in one terminal (Chrome closed), run a 60-minute chat in another, stop with Ctrl+C, then `python summarize_monitor.py`.

## Reply time (issue #43)

`node bench/reply_time.mjs`, from the repo root after `npm install`. It drives the real turn engine with the real Ollama, whisper.cpp and AivisSpeech, and prints the time from the end of speech to the first sound and to the reply, over 12 spoken turns after a cold launch. It also prints the peak graphics memory.

- The app must be closed and no model may be loaded in Ollama. The script starts the services that are down and stops only those. It does not touch your talk data: everything goes to `bench/results/reply-time/`.
- The input is synthetic: AivisSpeech (まお) reads the lines on the first run.
- The end-of-turn wait (768 ms) is added, not measured, because voice detection runs in the app window. Window playback time is not included.
- `--pauses` waits between turns as in a real talk. `--bench <folder>` points to another folder with `bin/` and `models/`, for example from a git worktree.
- Close other heavy programs first and check the free RAM in the output. When it is low, Windows moves memory to the disk and the times go up.
