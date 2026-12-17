# Hanashi: grilling notes

Date: 2026-12-17. Status: shared understanding reached. Not yet a spec and not yet tickets.
Next steps: run `/to-spec`, then `/to-tickets`. Do not hand-write them.

Source outline (older, partly wrong): https://claude.ai/artifact/VJ6gqn7Nj7D7CTw8BtZou1
Do not copy these outdated parts of the outline: 14 GB RAM, scenario cards, the after-session review, the Electron-plus-Python stack.

## Goal

A personal, local, free desktop app. The user speaks Japanese. An AI partner leads the talk by voice. The screen shows a live transcript and a correction under each user sentence. The AI remembers the user over time.

## Hardware (measured on the user's laptop)

- Lenovo LOQ 83JC. Ryzen 7 7435HS (16 threads). RTX 4060 Laptop, 8 GB VRAM.
- RAM is **12 GB** (one 12 GB stick, one empty slot), not 14 GB. About 11.7 GB usable. Free RAM was 3.2 GB at the time of the check.
- Installed: Python 3.13, Node, Git. Not installed: Ollama, ffmpeg. Free disk: 50 GB.

## Limits and go/no-go (milestone 1 benchmark)

- Peak RAM under 9 GB with Chrome closed. Peak VRAM 7 GB or less.
- End of user speech to first sound: 3 seconds or less.
- Whisper must keep deliberate mistakes in at least 15 of 20 test sentences.
- Also test: a 60-minute session (memory growth) and a 20-sentence fact-extraction test.
- If a limit fails, change the model before writing more code.

## Stack

- Desktop shell: Electron from day one (electron-vite, React, TypeScript, Tailwind). No browser-only mockup.
- Electron hardware acceleration off (`app.disableHardwareAcceleration()`).
- Speech to text: Whisper large-v3-turbo. Milestone 1 compares faster-whisper (Python 3.12 venv) against whisper.cpp server (no Python). Voice detection: Silero.
  - If whisper.cpp passes, drop the Python service. Silero then runs in the app window (`@ricky0123/vad-web`) and the Electron main process calls everything over local HTTP.
  - If it fails, keep the Python service (FastAPI over WebSocket).
- Talk and live corrections: Gemma 4 E4B in Ollama. Flash attention on, 8-bit KV cache, one parallel request. Fallback: Qwen3.5-4B.
- Voice: AivisSpeech Engine on the CPU. Voice is Mao or コハク (Kohaku), one per launch (setting file). Check each voice's license on AivisHub before use. Personal non-commercial use only for now.
- Headphones only in version 1. Push-to-talk key is a small extra.
- A second RAM stick is a later purchase (also gives dual channel).

## Conversation behavior

- The AI leads. No scenes, no script.
- The AI mirrors the user's register (polite or casual). Casual forms are never marked as mistakes. No register picker in version 1.
- First line: greeting plus one easy question. Then a short answer plus a request for more detail. After 8 seconds of silence it asks an easier question.
- The talk never ends by itself.
- Rolling summary every 20 turns. Session file saved after every turn.
- Fixed level N5 to N4 in version 1.

## Screen

- Live transcript. Furigana switch. Translate-on-tap button on each partner line (one extra Gemma call).
- Under each user line: a draft correction card (user sentence, fixed sentence, one English note, grammar tag). Cards are labeled "draft".
- Memory screen: read, edit, delete every fact.

## Memory

- Profile: about 30 facts, each one line plus the user's source quote. About 400 tokens. Gemma merges the oldest facts when the limit is hit.
- The prompt gets: the profile, the last 3 session summaries, and the top 3 error tags.
- No vector database.
- Extraction runs in idle time, every 10 turns and on app close. Replies and corrections always go first.
- New facts are "unconfirmed" for 3 sessions. The AI asks "right?" before it relies on them. A notice shows each new fact with Undo and Edit.
- Text only. No audio saved. One JSON file per session plus a mistake-bank file. All local, no cloud, no accounts.
- No restriction on sensitive topics for this personal test.

## Not in version 1

Review after a session (a "review now" button is version 2), register picker, scenes, accounts, sync, mobile, vocabulary lists, spaced repetition, adaptive difficulty, vector search, Japanese-language correction notes.

## Open items

- Check the Mao and コハク license pages on AivisHub. (Done: both ACML 1.0, see docs/voice-licenses.md.)
- Install Ollama and ffmpeg.
- Fix or retire the old outline document.
- Pick the project name.
