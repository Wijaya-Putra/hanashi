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
- Close other heavy programs first and check the free RAM in the output. The times below come from a laptop that was short of RAM.

### Results, 2026-12-22

RTX 4060 (8 GB), 12 GB RAM. Medians of 12 turns in seconds, with min to max in brackets. "First sound" is the reaction. Both totals include the added 0.77 s wait.

| | Target | Run 1 | Run 2 | Run 3 | Run 4, `--pauses` | Run 5, `--pauses` |
|---|---|---|---|---|---|---|
| Speech recognition | 0.16 | 0.21 | 0.21 | 0.26 | 0.54 | 0.59 |
| First sentence of the reply | 0.16 | 0.25 | 0.26 | 0.31 | 0.30 | 0.43 |
| Voice for the first sentence (CPU) | 1.0 | 1.65 | 1.92 | 3.10 | 3.41 | 5.63 |
| **End of speech to the first sound** | **1.0** | **0.98** (0.93 to 1.13) | **0.97** (0.95 to 1.13) | **1.02** (0.98 to 1.10) | **1.31** (1.21 to 1.45) | **1.36** (1.23 to 1.41) |
| **End of speech to the reply** | **2.1** | **3.07** (2.16 to 6.11) | **3.34** (2.28 to 5.52) | **4.47** (3.00 to 8.63) | **5.03** (2.68 to 6.78) | **7.42** (5.94 to 8.97) |
| First spoken line: first sound / reply | | 1.53 / 2.77 | 1.53 / 5.05 | 1.99 / 4.98 | 1.38 / 20.14 | 1.86 / 9.14 |
| Launch to the greeting audio | | 48 | 57 | 91 | none, see below | 291 |
| Peak graphics memory, all programs (MiB) | 7168 | 6973 | 6963 | 6975 | 7074 | 7134 |
| Other programs before the launch (MiB) | | 1221 | 1219 | 1216 | 1215 | 1212 |
| Free RAM before the launch / lowest (MiB) | | 3367 / 0 | 3436 / 1 | 2979 / 0 | 4245 / 0 | 837 / 0 |
| Flutter tests beside it | | not logged | most of the run | the whole run | none seen | the whole run |

- The first sound is at about 1.0 s without pauses. With pauses, the runs closest to a real talk, it misses the target (1.31 and 1.36 s): recognition took 0.54 and 0.59 s instead of 0.16 s.
- The reply misses the target in every run. The slowest step is the voice for the first sentence.
- Graphics memory stays under the 7 GB limit in every run, but only by 34 MiB in run 5.
- In run 4 the first model load failed with a CUDA error from Ollama, so there was no greeting. The first spoken line loaded the model, which is why its reply took 20 s.
- Free RAM fell to almost 0 in every run, and most runs had other work beside them. That probably slows the voice, but no run had enough free RAM to prove it. These are not the times of a quiet laptop.
- Runs 1 to 4 used commit ec346e7. Run 5 used the engine with the review fixes of spec 4 (2b4a13f). It also had the least free RAM, so its difference from run 4 does not show the effect of those fixes.

### In the app window, 2026-12-22

The runs above drive the engine only, with other programs open. This run used the real app window with the other programs closed (about 6 GB of RAM free before the services started, 1.4 GB at the end). Chromium played the same synthetic lines as the microphone, so voice detection and playback are measured too: the time runs from the last speech frame to the moment the sound starts in the window. The sound output was muted. 12 spoken turns, in seconds; the first one is the first line after launch. A 13th line came while the partner was busy, and the app ignored it as designed.

| | Target | Median | Min to max |
|---|---|---|---|
| End-of-turn wait | 0.8 | 0.77 | 0.77 to 0.87 |
| Speech recognition | 0.16 | 0.45 | 0.36 to 0.75 |
| First sentence of the reply | 0.16 | 0.18 | 0.10 to 0.33 |
| Voice for the first sentence (CPU) | 1.0 | 1.08 | 0.77 to 1.42 |
| **End of speech to the first sound** | **1.0** | **1.26** | 1.16 to 1.66 |
| **End of speech to the reply** | **2.1** | **2.51** | 2.26 to 2.89 |

- Both totals miss the target, by about 0.3 and 0.4 s. The step furthest from its target is speech recognition (0.45 instead of 0.16 s); the cause is not established. The slowest step is the voice.
- First line after launch: first sound 1.66 s, reply 2.51 s. Greeting audio 31 s after launch.
- Graphics memory was about 6.1 GB at the end of the talk. The peak was not recorded in this run.
- The microphone never picked up the partner. The timing log was a temporary change and is not in the repo.
