# Hanashi

Hanashi (話し) is a local desktop app for spoken Japanese practice at level N5 to N4. An AI partner talks with you by voice, shows a live transcript, puts a draft correction card under each of your lines, and remembers facts about you between sessions.

Everything runs on your own computer. There is no account and no cloud. The app saves text only, never audio.

The full spec is issue #1. Personal, non-commercial use only.

## Features

- **Start session** and **End session** buttons. Nothing listens and nothing speaks before you press Start. At End, the partner says a short goodbye, then the app saves the summary and learns new facts. You can start a new session without a restart. If you close the app during a session, it saves the same things.
- The partner greets you by the time of day and by the days since your last session (久しぶり after 3 or more days). Its first question follows up on your last session, for example on an exam you planned.
- The partner speaks first and talks like a friend: always in casual speech, with a question only when it is curious. After two short answers from you, it moves to a new topic. You can speak politely or casually.
- Voice detection ends your turn when you stop speaking. A push-to-talk key is optional. You can also type.
- The partner makes a short sound such as うん right after you speak, then replies. Measured on the test laptop with other programs closed (medians): the sound comes 1.3 seconds after you stop, and the reply after 2.5 seconds. With other programs open and little free RAM, the reply took 3.1 to 7.4 seconds. See [bench/README.md](bench/README.md#reply-time-issue-43).
- Each reply has a mood (normal, happy, calm, sad, teasing or sleepy). The voice uses its style nearest to the mood, or its first style when it has no such style.
- A draft correction card under each of your lines: the fixed sentence, one English note, and a grammar tag. Polite and casual forms are both correct.
- After 20 seconds of silence, the partner checks in once: it asks if you are still there and offers help or a new topic. After 20 more seconds it opens one new topic from its memory of you. Then it waits for you. Noise and a deleted draft do not count as an answer: the silence time starts again.
- A partner panel on the Talk screen: the avatar, the partner name, and the state (Listening, Thinking, Speaking, Mic muted or Getting ready).
- Your own avatar images: one for each state, and optional ones for the mood while the partner speaks. A missing state uses the Listening image, and a missing mood uses the Speaking image. Drop or choose PNG, WebP or GIF files (at most 20 MB each) on the Settings screen. The app copies them, so you can move or delete the originals.
- A microphone button mutes and unmutes the microphone. What you were saying when you mute is not sent. While you are muted, the partner does not check in, and you can still type. After you unmute, the whole silence time counts again. Mute stays on in the next session.
- A furigana switch, and a translate button on each partner line.
- Memory: about 30 facts about you, each with your source quote. A notice shows each new fact with Undo and Edit. The Memory screen lets you read, edit, and delete every fact.
- Partner facts: about 15 things the partner said about itself, so that it does not contradict itself later. Your personality text wins when the two conflict. The Memory screen shows them under "About the partner", with edit and delete.
- A mistake bank. The partner steers the talk to your top 3 error tags.
- One session file per session, saved after every turn, with a rolling summary every 20 turns.

## Requirements

Built and tested on Windows 11 with an RTX 4060 (8 GB VRAM) and 12 GB RAM. Use headphones: the app has no echo cancellation. The microphone is off while the partner speaks, so the partner does not answer itself.

| Part | What | Install |
|---|---|---|
| Node.js | Runs the Electron app | [nodejs.org](https://nodejs.org) |
| Ollama | Runs the language model (`gemma4:e4b`) | [ollama.com](https://ollama.com), then `ollama pull gemma4:e4b` |
| AivisSpeech | Partner voice (CPU) | [aivis-project.com](https://aivis-project.com). Install the まお or コハク voice from AivisHub. |
| whisper.cpp | Speech to text | See below |

### whisper.cpp

The app runs whisper.cpp from the benchmark folder (dev setup only).

1. Download `whisper-bin-win-cuda-12.4.0-x64.zip` from the [whisper.cpp releases](https://github.com/ggml-org/whisper.cpp/releases).
2. Unzip it so that `bench/bin/whispercpp/Release/whisper-server.exe` exists.
3. Download `ggml-large-v3-turbo-q8_0.bin` from [huggingface.co/ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp) into `bench/models/`.

## Run

```sh
npm install
npm run dev
```

Press **Start session** to talk. You can press it at once: the session starts when the services are ready.

The app starts Ollama, AivisSpeech, and whisper-server at launch when they are down. It stops them again when you close the window, and it unloads the model to free the graphics memory. If a service does not start, the transcript shows an error line. The partner's greeting is slow, because the services start and Ollama loads the model first: in the measured runs it came 31 to 91 seconds after launch, and once after almost 5 minutes when the laptop had very little free RAM.

If Ollama gives an error, close Chrome and other programs that use the graphics card, then try again.

## Settings

The app writes `settings.json` in the Electron user-data folder (`%APPDATA%\hanashi`) on the first launch. You can change every field except `endOfTurnMs` on the **Settings** screen, which saves each change to this file at once. For `endOfTurnMs`, edit the file. Changes apply from the next session; `furiganaOnStart` applies the next time you open the app. The screen keeps every field that it does not show. If the file is not valid JSON, the app uses the defaults, and the next save keeps the old text in `settings.json.broken`.

```json
{ "voice": "コハク", "pushToTalk": "", "endOfTurnMs": 800, "checkInMs": 20000, "model": "gemma4:e4b", "furiganaOnStart": false, "personality": "Name: ハル\nLikes: good food, video games" }
```

- `voice`: the name of a voice installed in AivisSpeech, for example `まお` or `コハク`. The Settings screen lists them all, with a preview.
- `pushToTalk`: a key code such as `"F2"` or `"Space"`. Hold the key to talk; it does not work while the text box is active. Empty means voice detection alone ends a turn.
- `endOfTurnMs`: how long the app waits after you stop speaking before it ends your turn, in milliseconds. The default is `800` (0.8 seconds). Raise it, for example to `1400`, if the app cuts you off while you think of a word. A higher value makes every reply start later. It must be a number from `400` to `5000`; any other value gives the default. Push-to-talk ignores it. If your `settings.json` does not have this field, add it.
- `checkInMs`: how long the partner waits in silence before it checks in, in milliseconds, counted from the end of its voice. The same time passes again before it opens a new topic. The default is `20000` (20 seconds). It must be a number from `5000` to `300000`; any other value gives the default.
- `model`: the name of a model installed in Ollama. The default is `gemma4:e4b`. Other models are not tested against the 3-second limit. After a change, the next session unloads the old model first, so its greeting is slower.
- `furiganaOnStart`: `true` turns the ふりがな switch on when the app opens. The default is `false`.
- `personality`: who the partner is (name, age, likes, daily life), at most 500 characters. The app cuts a longer text. It is the same for every voice. Write `\n` for a new line. Put the name in a line such as `Name: ハル` or `名前：ハル`: the Talk screen shows it on the partner lines. Without a name, the screen shows "Partner". Empty or missing gives the built-in partner, ハル. A change applies at the next session start.
- `avatar`: `"placeholder"` or `"images"`.
- `avatarImages`: the file name of each image in `avatar/images`, by state (`listening`, `thinking`, `speaking`, `muted`, `waking`) and by mood (`happy`, `calm`, `sad`, `teasing`, `sleepy`). Use the Settings screen to change it. A change applies at the next session start.

## Your data

All files are in `%APPDATA%\hanashi`:

- `sessions/`: one JSON file per session (transcript, summary with your mood and plans, the end time, and `toLearn`: lines that still wait for the fact extraction. The next session tries them again).
- `profile.json`: the facts the partner remembers about you, and the partner facts.
- `mistakes.json`: the count of each error tag.
- `avatar/images/`: copies of your avatar images. The app deletes a copy after you replace or remove it.

Delete a file to reset that part.

## Development

```sh
npm test          # turn-engine tests with fake local services
npm run typecheck
npm run build
```

- `src/main/`: the Electron main process. `engine.ts` is the turn engine: one seam that tests drive with fake Ollama, whisper.cpp, and AivisSpeech servers.
- `src/main/avatarFiles.ts`: the avatar folder. The window reads it only through the read-only `avatar://` protocol.
- `src/renderer/`: the React window (transcript, cards, Memory screen). `settings/` has the Settings screen, with one file for each section.
- `src/renderer/components/ui/`: [shadcn/ui](https://ui.shadcn.com) components. Use one of these for each control. Add a new one with `npx shadcn@latest add <name>`. Then check that it imports `cn` from `@/lib/utils`: the tool can install an npm package called `cn` by mistake. The design colors are in `src/renderer/style.css` under the shadcn/ui names (`primary`, `muted-foreground`, `border`).
- `bench/`: the milestone 1 go/no-go benchmark and the reply time measurement. See [bench/README.md](bench/README.md).

## License notes

The voices まお and コハク use the ACML 1.0 license. See [docs/voice-licenses.md](docs/voice-licenses.md).
