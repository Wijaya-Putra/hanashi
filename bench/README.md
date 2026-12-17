# Milestone 1 benchmark (issue #2)

Run from this folder with `.venv\Scripts\python.exe`. Use `127.0.0.1`, never `localhost`, for Ollama (IPv6 fallback adds 2 s on this laptop).

1. `python record.py` - record the 20 sentences (wrong forms on purpose) into `audio/`.
2. `python stt_fw.py` - faster-whisper: mistakes kept (need 15/20) and decode time.
3. `python llm_bench.py gemma4:e4b` - first-sentence latency and 20-sentence fact extraction.
4. `python monitor.py 5` in one terminal (Chrome closed), run a 60-minute chat in another, stop with Ctrl+C, then `python summarize_monitor.py`.
