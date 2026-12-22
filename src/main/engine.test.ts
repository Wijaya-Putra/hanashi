import { createServer, Server, ServerResponse } from "node:http";
import { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { Card, Line, Message, TurnEngine } from "./engine";

let server: Server | undefined;
let requests: Body[] = [];
afterEach(() => {
  server?.close();
  requests = [];
});

const OK: Card = { fixed: "", note: "No mistake.", tag: "OK" };

type Body = { model?: string; stream: boolean; keep_alive?: string | number; format?: { properties: object }; messages: Message[] };
const streamed = (content: string) => JSON.stringify({ message: { role: "assistant", content }, done: false }) + "\n";
const DONE = JSON.stringify({ message: { role: "assistant", content: "" }, done: true }) + "\n";
// Fake Ollama: a canned line per reply call. A card call (it asks for a JSON format) gets card(sentence).
// A streamed call gets the line in small parts, one JSON object per line. A reply that is a function writes the stream itself.
// The answer comes after ms: a number delays the card calls only, a function gives the delay of each call.
// Like Ollama with one parallel request, it serves one request at a time; a request the client drops frees the slot.
async function fakeOllama(
  replies: (string | ((res: ServerResponse) => void))[],
  card: (sentence: string, body: { format: { properties: object } }) => object = (s) => ({ ...OK, fixed: s }),
  ms: number | ((body: Body) => number) = 0,
) {
  let n = 0;
  let slot = Promise.resolve();
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests.push(body);
      res.setHeader("content-type", "application/json");
      const answer = (reply: (typeof replies)[number]) => {
        if (typeof reply === "function") return reply(res);
        if (!body.stream) return res.end(JSON.stringify({ message: { role: "assistant", content: reply } }));
        for (const part of reply.match(/.{1,3}/gsu) ?? []) res.write(streamed(part));
        res.end(DONE);
      };
      slot = slot.then(
        () =>
          new Promise<void>((done) => {
            if (res.closed) return done(); // dropped while it waited
            let closed = false;
            res.on("close", () => ((closed = true), done()));
            const delay = typeof ms === "function" ? ms(body) : body.format ? ms : 0;
            setTimeout(() => {
              if (closed) return; // a dropped request uses no reply
              if (!body.messages.length) answer(""); // a load or unload request, no reply used
              else answer(body.format ? JSON.stringify(card(body.messages.at(-1).content, body)) : replies[n++]);
            }, delay);
          }),
      );
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("partner greets first with a question", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！お名前は？"]),
    model: "x",
  });
  await e.start();
  expect(e.transcript).toEqual([
    { role: "partner", text: "こんにちは！お名前は？" },
  ]);
});

test("a typed line gets a reply in the transcript", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいですね。どこですか？"]),
    model: "x",
  });
  await e.start();
  await e.say("東京に住んでいます。");
  expect(e.transcript.map((l) => [l.role, l.text])).toEqual([
    ["partner", "こんにちは！"],
    ["user", "東京に住んでいます。"],
    ["partner", "いいですね。どこですか？"],
  ]);
});

test("each user line gets a draft card: the sentence, the fixed sentence, one English note, a grammar tag", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そうですか。"], () => ({
      fixed: "昨日は学校に行きました。",
      note: "Use the past form for yesterday.",
      tag: "past tense",
    })),
    model: "x",
  });
  await e.start();
  await e.say("昨日は学校に行きます。");
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
  expect(e.transcript[1]).toEqual({
    role: "user",
    text: "昨日は学校に行きます。",
    card: { fixed: "昨日は学校に行きました。", note: "Use the past form for yesterday.", tag: "past tense" },
  });
  expect(e.transcript.map((l) => l.role)).toEqual(["partner", "user", "partner"]);
});

test("a card never delays the partner reply: the next line goes first, the card comes after", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "いいね。"], (s) => ({ ...OK, fixed: s }), 500),
    model: "x",
  });
  await e.start();
  await e.say("うん、元気。");
  expect(e.transcript[1].card).toBeUndefined(); // say() returned before the card
  const t = Date.now();
  await e.say("今日は暑いね。");
  expect(Date.now() - t).toBeLessThan(250);
  expect(e.transcript[4].text).toBe("いいね。");
  await vi.waitFor(() => expect(e.transcript[3].card).toBeDefined(), { timeout: 2000 });
  expect(e.transcript[1].card?.fixed).toBe("うん、元気。");
});

test("an incomplete card from the model shows no card and does not stop later cards", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "いいね。"], (s) =>
      s === "あ" ? ({ fixed: "あ" } as Card) : { ...OK, fixed: s },
    ),
    model: "x",
  });
  await e.start();
  await e.say("あ");
  await e.say("はい。");
  await vi.waitFor(() => expect(e.transcript[3].card).toBeDefined());
  expect(e.transcript[1].card).toBeUndefined();
});

test("a down model service gives a clear error and no crash", async () => {
  const e = new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x" });
  await e.start();
  expect(e.transcript).toHaveLength(1);
  expect(e.transcript[0].role).toBe("error");
  expect(e.transcript[0].text).toMatch(/Ollama/);
});

test("a model service that answers with an error shows Ollama's own reason, not 'not reachable'", async () => {
  server = createServer((req, res) => {
    req.resume().on("end", () => {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: "model failed to load" }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const e = new TurnEngine({ ollamaUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, model: "x" });
  await e.start();
  expect(e.transcript[0].role).toBe("error");
  expect(e.transcript[0].text).toMatch(/model failed to load/);
  expect(e.transcript[0].text).not.toMatch(/not reachable/);
});

// Fake AivisSpeech: VOICEVOX-style /speakers, /audio_query, /synthesis. A function gives the audio of each text; undefined is an error.
async function fakeVoice(audio: string | Buffer | ((text: string) => string | Buffer | undefined) = "WAVDATA") {
  const calls: string[] = [];
  const spoken: string[] = [];
  const v = createServer((req, res) => {
    const u = new URL(req.url!, "http://x");
    calls.push(`${u.pathname}?speaker=${u.searchParams.get("speaker")}`);
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => {
      if (u.pathname === "/speakers")
        res.end(
          JSON.stringify([
            {
              name: "まお",
              styles: [
                { name: "ノーマル", id: 7 },
                { name: "ふつー", id: 70 },
                { name: "あまあま", id: 71 },
                { name: "おちつき", id: 72 },
                { name: "からかい", id: 73 },
                { name: "せつなめ", id: 74 },
              ],
            },
            {
              name: "コハク",
              styles: [
                { name: "ノーマル", id: 9 },
                { name: "あまあま", id: 91 },
                { name: "せつなめ", id: 92 },
                { name: "ねむたい", id: 93 },
              ],
            },
          ]),
        );
      else if (u.pathname === "/audio_query") {
        spoken.push(u.searchParams.get("text")!);
        res.end(JSON.stringify({ text: u.searchParams.get("text") }));
      } else {
        const out = typeof audio === "function" ? audio(JSON.parse(Buffer.concat(chunks).toString()).text) : audio;
        if (out === undefined) res.statusCode = 500;
        res.end(out);
      }
    });
  });
  await new Promise<void>((r) => v.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(v.address() as AddressInfo).port}`,
    calls,
    spoken,
    close: () => v.close(),
  };
}

// A WAV with a header that says 1000 bytes per second, so one byte is 1 ms.
function silentWav(ms: number) {
  const wav = Buffer.alloc(44 + ms);
  wav.writeUInt32LE(1000, 28);
  return wav;
}

test("each sentence is spoken in order, after the text is shown", async () => {
  const voice = await fakeVoice();
  const events: string[] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！\n\nお名前は？"]),
    model: "x",
    voice: { url: voice.url, name: "コハク" },
    onChange: (t) => events.push(`text:${t.length}`),
    onAudio: (w) => events.push(`audio:${Buffer.from(w).toString()}`),
  });
  await e.start();
  voice.close();
  expect(events).toEqual(["text:1", "audio:WAVDATA", "audio:WAVDATA"]);
  expect(voice.calls.filter((c) => c === "/synthesis?speaker=9")).toHaveLength(
    2,
  );
});

test("the first sentence is spoken while the model still writes the rest, and the transcript gets one line at the end", async () => {
  const voice = await fakeVoice();
  let model!: ServerResponse;
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([(res) => (model = res).write(streamed("いいですね。どこ"))]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  const reply = e.start();
  await vi.waitFor(() => expect(voice.spoken).toEqual(["いいですね。"]));
  expect(e.transcript).toEqual([]);
  model.write(streamed("ですか？楽しい"));
  model.end(streamed("ね") + DONE);
  await reply;
  voice.close();
  expect(voice.spoken).toEqual(["いいですね。", "どこですか？", "楽しいね"]);
  expect(e.transcript).toEqual([{ role: "partner", text: "いいですね。どこですか？楽しいね" }]);
});

test("a model error inside the stream keeps the text so far as a partner line, then shows Ollama's reason", async () => {
  const voice = await fakeVoice();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([(res) => res.end(streamed("いいですね。どこ") + JSON.stringify({ error: "out of memory" }))]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  await e.start();
  voice.close();
  expect(voice.spoken).toEqual(["いいですね。"]); // not the cut sentence
  expect(e.transcript).toEqual([
    { role: "partner", text: "いいですね。どこ" },
    { role: "error", text: expect.stringMatching(/out of memory/) },
  ]);
});

test("a connection that breaks in the middle of a reply keeps the text so far as a partner line", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([(res) => res.write(streamed("いいですね。どこ"), () => setTimeout(() => res.destroy(), 50))]),
    model: "x",
  });
  await e.start();
  expect(e.transcript).toEqual([
    { role: "partner", text: "いいですね。どこ" },
    { role: "error", text: expect.stringMatching(/Ollama/) },
  ]);
});

test("a stream that ends without Ollama's done mark is a failure in the middle of the reply", async () => {
  const voice = await fakeVoice();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([(res) => res.end(streamed("いいですね。どこ"))]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  await e.start();
  voice.close();
  expect(voice.spoken).toEqual(["いいですね。"]); // not the cut sentence
  expect(e.transcript).toEqual([
    { role: "partner", text: "いいですね。どこ" },
    { role: "error", text: expect.stringMatching(/Ollama/) },
  ]);
});

test("an empty stream without the done mark shows only the error line", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([(res) => res.end()]), model: "x" });
  await e.start();
  expect(e.transcript).toEqual([{ role: "error", text: expect.stringMatching(/Ollama/) }]);
});

test("network chunks that split a JSON line or a Japanese character lose no text", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([
      async (res) => {
        const bytes = Buffer.from(streamed("東京はどう？") + DONE);
        const cut = bytes.indexOf(Buffer.from("京")) + 1; // inside the character
        for (const piece of [bytes.subarray(0, cut), bytes.subarray(cut, -20), bytes.subarray(-20)]) {
          res.write(piece);
          await new Promise((r) => setTimeout(r, 20));
        }
        res.end();
      },
    ]),
    model: "x",
  });
  await e.start();
  expect(e.transcript).toEqual([{ role: "partner", text: "東京はどう？" }]);
});

test("emoji and markdown never reach the voice, and a part with only marks is not spoken", async () => {
  const voice = await fakeVoice();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["**本当？！**\n# すごい👍🏽ですね！🇯🇵👩‍💻"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  await e.start();
  voice.close();
  expect(voice.spoken).toEqual(["本当？", "すごいですね！"]);
  expect(e.transcript[0].text).toBe("本当？！\n すごいですね！");
});

// The fake model sends 1 to 3 characters at a time, so every mark also arrives cut in parts.
test.each([
  ["list markers", "- りんごです。\n* みかんです。\n+ ももです。\n1. なしです。\n  2) かきです。", "りんごです。\nみかんです。\nももです。\nなしです。\nかきです。", ["りんごです。", "みかんです。", "ももです。", "なしです。", "かきです。"]],
  ["quote marks", "> そうです。\n>はい。", "そうです。\nはい。", ["そうです。", "はい。"]],
  ["a list inside a quote", "> - はい。", "はい。", ["はい。"]],
  ["a link with end marks inside", "見て。[これ！どう？](https://a.jp/?q=1!b_c_d)です。", "見て。これ！どう？です。", ["見て。", "これ！", "どう？", "です。"]],
  ["emphasis over two sentences", "ね。_すごい！本当？_はい。__とても__いい。", "ね。すごい！本当？はい。とてもいい。", ["ね。", "すごい！", "本当？", "はい。", "とてもいい。"]],
  ["strikethrough over two sentences", "~~いや。だめ。~~いいよ。", "いや。だめ。いいよ。", ["いや。", "だめ。", "いいよ。"]],
])("markdown never reaches the voice or the transcript: %s", async (_name, reply, text, spoken) => {
  const voice = await fakeVoice();
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([reply]), model: "x", voice: { url: voice.url, name: "まお" } });
  await e.start();
  voice.close();
  expect(e.transcript).toEqual([{ role: "partner", text }]);
  expect(voice.spoken).toEqual(spoken);
});

test.each([
  ["numbers", "3.5キロです。-5度？1-2回。5 > 3です。", ["3.5キロです。", "-5度？", "1-2回。", "5 > 3です。"]],
  ["a number or a dash after a sentence on the same line", "何番？1. です。- はい。", ["何番？", "1. です。", "- はい。"]],
  ["brackets, waves and single marks", "[笑]そう。ええ〜〜。10~20分。(T_T)だめ。a_b_cです。", ["[笑]そう。", "ええ〜〜。", "10~20分。", "(T_T)だめ。", "a_b_cです。"]],
  ["marks that never close", "ね。_はい。[そう。", ["ね。", "_はい。", "[そう。"]],
])("normal text stays as it is: %s", async (_name, reply, spoken) => {
  const voice = await fakeVoice();
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([reply]), model: "x", voice: { url: voice.url, name: "まお" } });
  await e.start();
  voice.close();
  expect(e.transcript).toEqual([{ role: "partner", text: reply }]);
  expect(voice.spoken).toEqual(spoken);
});

test("the silence timer counts from the end of the partner voice, also when the second sentence comes late", async () => {
  const voice = await fakeVoice(silentWav(200));
  let last = 0;
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([
      (res) => {
        res.write(streamed("いいですね。"));
        setTimeout(() => res.end(streamed("どこですか？") + DONE), 400); // the first sentence has stopped playing
      },
      "まだいる？",
      "ねこは元気？",
    ]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
    silenceMs: 100,
    onAudio: () => (last = Date.now()),
  });
  await e.start();
  const heard = last;
  await vi.waitFor(() => expect(requests).toHaveLength(2), { timeout: 2000, interval: 5 });
  expect(Date.now() - heard).toBeGreaterThanOrEqual(290); // 200 ms of voice + 100 ms of silence
  await vi.waitFor(() => expect(e.transcript).toHaveLength(2));
  e.cancelSilence();
  voice.close();
});

test("a down voice service shows a clear error and keeps the text reply", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！"]),
    model: "x",
    voice: { url: "http://127.0.0.1:1", name: "まお" },
  });
  await e.start();
  expect(e.transcript.map((l) => l.role)).toEqual(["partner", "error"]);
  expect(e.transcript[1].text).toMatch(/AivisSpeech/);
});

test("an unknown voice name lists the available voices", async () => {
  const voice = await fakeVoice();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ"]),
    model: "x",
    voice: { url: voice.url, name: "NoSuchVoice" },
  });
  await e.start();
  voice.close();
  expect(e.transcript[1].text).toMatch(/NoSuchVoice.*まお.*コハク.*in Settings/);
});

test("emoji and markdown marks are removed from the reply", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！😊 **元気**ですか？"]),
    model: "x",
  });
  await e.start();
  expect(e.transcript[0].text).toBe("こんにちは！ 元気ですか？");
});

// Fake whisper.cpp server: /inference answers with a fixed text and keeps the uploaded body.
async function fakeWhisper(text: string) {
  const bodies: Buffer[] = [];
  const w = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c)).on("end", () => {
      bodies.push(Buffer.concat(chunks));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ text }));
    });
  });
  await new Promise<void>((r) => w.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(w.address() as AddressInfo).port}`,
    bodies,
    close: () => w.close(),
  };
}

test("a spoken line shows in the transcript as heard, mistakes kept, then gets a reply", async () => {
  const whisper = await fakeWhisper(" 昨日は学校に行きます。\n");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そうですか。"]),
    model: "x",
    whisperUrl: whisper.url,
  });
  await e.start();
  await e.hear(new Float32Array(1600));
  whisper.close();
  expect(e.transcript.map((l) => [l.role, l.text])).toEqual([
    ["partner", "こんにちは！"],
    ["user", "昨日は学校に行きます。"],
    ["partner", "そうですか。"],
  ]);
  const body = whisper.bodies[0].toString("latin1");
  expect(body).toContain("RIFF");
  expect(body).toContain("WAVE");
});

test("an empty transcription starts no turn", async () => {
  const whisper = await fakeWhisper("  ");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "never"]),
    model: "x",
    whisperUrl: whisper.url,
  });
  await e.start();
  await e.hear(new Float32Array(1600));
  whisper.close();
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！"]);
});

test("a down speech service shows a clear error and no crash", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！"]),
    model: "x",
    whisperUrl: "http://127.0.0.1:1",
  });
  await e.start();
  await e.hear(new Float32Array(1600));
  expect(e.transcript.map((l) => l.role)).toEqual(["partner", "error"]);
  expect(e.transcript[1].text).toMatch(/whisper/i);
});

const sessionFile = (dir: string) => {
  const files = readdirSync(dir);
  expect(files).toHaveLength(1);
  return JSON.parse(readFileSync(join(dir, files[0]), "utf-8"));
};

test("the session file is saved after every turn, as text only", async () => {
  const sessionDir = mkdtempSync(join(tmpdir(), "hanashi-"));
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "いいね。"]), model: "x", sessionDir });
  await e.start();
  expect(sessionFile(sessionDir).transcript.map((l: Line) => l.text)).toEqual(["こんにちは！"]);
  await e.say("うん。");
  expect(sessionFile(sessionDir).transcript.map((l: Line) => l.text)).toEqual(["こんにちは！", "うん。", "そう。"]);
  await e.say("はい。");
  expect(sessionFile(sessionDir).transcript).toHaveLength(5);
  expect(readdirSync(sessionDir).every((f) => f.endsWith(".json"))).toBe(true);
});

test("a rolling summary appears in the session file at turn 20", async () => {
  const sessionDir = mkdtempSync(join(tmpdir(), "hanashi-"));
  const replies = ["こんにちは！", ...Array.from({ length: 20 }, (_, i) => `答え${i + 1}`), "SUMMARY"];
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(replies), model: "x", sessionDir });
  await e.start();
  for (let i = 1; i < 20; i++) await e.say(`文${i}`);
  expect(sessionFile(sessionDir).summary).toBe("");
  await e.say("文20");
  await vi.waitFor(() => expect(sessionFile(sessionDir).summary).toBe("SUMMARY"));
});

test("no audio file is written", async () => {
  const files = () => [...readdirSync(process.cwd()), ...readdirSync(tmpdir())].filter((f) => /\.(wav|pcm|raw|webm|ogg|mp3)$/i.test(f));
  const before = files();
  const whisper = await fakeWhisper("はい。");
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "うん。"]), model: "x", whisperUrl: whisper.url });
  await e.start();
  await e.hear(new Float32Array(1600));
  whisper.close();
  expect(files()).toEqual(before);
});

// The last message of each reply call: what the partner was asked to do or to answer.
const asked = () => requests.filter((r) => r.stream).map((r) => r.messages.at(-1)!.content);

test("the first silence brings a check-in, the second a new topic, then the partner waits", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！しゅみは何ですか？", "まだいる？難しかった？別の話にする？", "ねこは元気？", "never"]),
    model: "x",
    silenceMs: 50,
  });
  await e.start();
  expect(e.transcript).toHaveLength(1);
  await vi.waitFor(() => expect(e.transcript).toHaveLength(3));
  await new Promise((r) => setTimeout(r, 200));
  expect(e.transcript.map((l) => [l.role, l.text])).toEqual([
    ["partner", "こんにちは！しゅみは何ですか？"],
    ["partner", "まだいる？難しかった？別の話にする？"],
    ["partner", "ねこは元気？"],
  ]);
  expect(asked()[1]).toMatch(/まだいる.*言い換えない/);
  expect(asked()[2]).toMatch(/新しい話題/);
});

test("the new topic after a silence can use the facts and the earlier sessions", async () => {
  const sessionDir = tmp();
  const profileFile = join(tmp(), "profile.json");
  writeFileSync(join(sessionDir, "2026-01-01.json"), JSON.stringify({ summary: "They talked about a trip to Kyoto." }));
  writeFileSync(profileFile, JSON.stringify({ facts: [{ id: "1", text: "Has a cat.", quote: "ねこがいます", sessions: 5 }] }));
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "ねこは元気？"]), model: "x", silenceMs: 50, sessionDir, profileFile });
  await e.start();
  await vi.waitFor(() => expect(e.transcript).toHaveLength(3));
  expect(asked()[2]).toMatch(/覚えていること/);
  expect(requests[2].messages[0].content).toMatch(/Has a cat\.[^]*trip to Kyoto/);
});

test("a line from the learner starts the silence sequence again", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "ねこは元気？", "いいね。", "おーい？", "旅行は？", "never"]),
    model: "x",
    silenceMs: 50,
  });
  await e.start();
  await vi.waitFor(() => expect(e.transcript).toHaveLength(3));
  await e.say("元気です。");
  await vi.waitFor(() => expect(e.transcript).toHaveLength(7));
  await new Promise((r) => setTimeout(r, 200));
  expect(e.transcript.slice(3).map((l) => l.text)).toEqual(["元気です。", "いいね。", "おーい？", "旅行は？"]);
  expect(asked()[4]).toBe(asked()[1]);
  expect(asked()[5]).toBe(asked()[2]);
});

test("speech after the check-in stops the new topic", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "never"]), model: "x", silenceMs: 200 });
  await e.start();
  await vi.waitFor(() => expect(e.transcript).toHaveLength(2), { interval: 5 });
  e.cancelSilence();
  await new Promise((r) => setTimeout(r, 350));
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！", "まだいる？"]);
});

test("speech that starts before the silence limit stops the check-in", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "never"]),
    model: "x",
    silenceMs: 50,
  });
  await e.start();
  e.cancelSilence();
  await new Promise((r) => setTimeout(r, 150));
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！"]);
});

test("mute stops the silence timer; unmute counts the whole silence again before the check-in", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "never"]), model: "x", silenceMs: 200 });
  await e.start();
  e.mute(true);
  await new Promise((r) => setTimeout(r, 350));
  expect(e.transcript).toHaveLength(1);
  e.mute(false);
  await new Promise((r) => setTimeout(r, 120));
  expect(requests).toHaveLength(1); // no check-in at once
  await vi.waitFor(() => expect(e.transcript.at(-1)!.text).toBe("まだいる？"), { interval: 5 });
  e.cancelSilence();
});

test("a reply that ends while the learner is muted starts no silence timer; typing still works", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "never"]), model: "x", silenceMs: 50 });
  await e.start();
  e.mute(true);
  await e.say("元気。");
  await new Promise((r) => setTimeout(r, 200));
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！", "元気。", "いいね。"]);
});

test("unmute goes on with the silence sequence: no second check-in, and nothing after the new topic", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "ねこは元気？", "never"]), model: "x", silenceMs: 100 });
  await e.start();
  await vi.waitFor(() => expect(e.transcript).toHaveLength(2), { interval: 5 });
  e.mute(true);
  e.mute(false);
  await vi.waitFor(() => expect(e.transcript).toHaveLength(3), { interval: 5 });
  expect(asked()[2]).toMatch(/新しい話題/);
  e.mute(true);
  e.mute(false);
  await new Promise((r) => setTimeout(r, 250));
  expect(e.transcript).toHaveLength(3);
});

test("unmute while the partner makes a reply brings no check-in on top of it", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "never"], undefined, (b) => (b.messages.length > 2 ? 200 : 0)), model: "x", silenceMs: 100 });
  await e.start();
  const said = e.say("元気。");
  await vi.waitFor(() => expect(requests).toHaveLength(2), { interval: 5 });
  e.mute(true);
  e.mute(false);
  await said;
  e.cancelSilence();
  await new Promise((r) => setTimeout(r, 150));
  expect(asked()).toHaveLength(2);
});

test("noise or a deleted draft starts the silence timer again at the same step", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "ねこは元気？", "never"]), model: "x", silenceMs: 100 });
  await e.start();
  e.cancelSilence();
  await new Promise((r) => setTimeout(r, 200));
  expect(asked()).toHaveLength(1);
  e.resumeSilence(); // no line came of it
  await vi.waitFor(() => expect(e.transcript).toHaveLength(2), { interval: 5 });
  expect(asked()[1]).toMatch(/まだいる/);
  e.cancelSilence();
  e.resumeSilence();
  await vi.waitFor(() => expect(e.transcript).toHaveLength(3), { interval: 5 });
  expect(asked()[2]).toMatch(/新しい話題/);
  e.cancelSilence();
  e.resumeSilence();
  await new Promise((r) => setTimeout(r, 200));
  expect(e.transcript).toHaveLength(3); // after the new topic the partner still waits
});

test("speech without words, or speech that cannot be recognized, starts the silence timer again", async () => {
  const whisper = await fakeWhisper("  ");
  const opts = { model: "x", silenceMs: 100 };
  const e = new TurnEngine({ ...opts, ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？"]), whisperUrl: whisper.url });
  await e.start();
  e.cancelSilence();
  await e.hear(new Float32Array(1600));
  await vi.waitFor(() => expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！", "まだいる？"]));
  e.cancelSilence();
  whisper.close();
  server!.close();
  const down = new TurnEngine({ ...opts, ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？"]), whisperUrl: "http://127.0.0.1:1" });
  await down.start();
  down.cancelSilence();
  await down.hear(new Float32Array(1600));
  await vi.waitFor(() => expect(down.transcript.map((l) => l.role)).toEqual(["partner", "error", "partner"]));
  down.cancelSilence();
});

test("a draft that the learner starts during a reply holds the check-in back until it is deleted", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "まだいる？"], undefined, (b) => (b.messages.at(-1)!.content === "元気。" ? 100 : 0)), model: "x", silenceMs: 50 });
  await e.start();
  const said = e.say("元気。");
  e.cancelSilence();
  await said;
  await new Promise((r) => setTimeout(r, 150));
  expect(e.transcript).toHaveLength(3);
  e.resumeSilence();
  await vi.waitFor(() => expect(e.transcript.at(-1)!.text).toBe("まだいる？"));
  e.cancelSilence();
});

test.each([
  ["mute", (e: TurnEngine) => e.mute(true), (e: TurnEngine) => e.mute(false)],
  ["speech or typing", (e: TurnEngine) => e.cancelSilence(), (e: TurnEngine) => e.resumeSilence()],
])("%s stops a check-in that the model still writes; the same check-in comes after a new silence", async (_, stop, go) => {
  const voice = await fakeVoice((text) => text);
  const heard: string[] = [];
  let model: ServerResponse | undefined;
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", (res) => (model = res).write(streamed("まだ")), "いる？"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
    silenceMs: 100,
    onAudio: (w) => heard.push(Buffer.from(w).toString()),
  });
  await e.start();
  await vi.waitFor(() => expect(model).toBeDefined(), { interval: 5 });
  stop(e);
  await vi.waitFor(() => expect(model!.closed).toBe(true));
  await new Promise((r) => setTimeout(r, 200));
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！"]);
  expect(asked()).toHaveLength(2);
  go(e);
  await vi.waitFor(() => expect(heard).toEqual(["こんにちは！", "いる？"]), { interval: 5 }); // never "まだ"
  e.cancelSilence();
  voice.close();
  expect(asked()[2]).toBe(asked()[1]);
});

test("a check-in that the learner already hears goes on to its end", async () => {
  let model: ServerResponse | undefined;
  const { e, heard, close } = await reactingTalk([(res) => (model = res).write(streamed("まだいる？"))], { silenceMs: 50 });
  await vi.waitFor(() => expect(heard).toEqual(["まだいる？"]));
  e.mute(true);
  model!.end(streamed("難しかった？") + DONE);
  await vi.waitFor(() => expect(heard).toEqual(["まだいる？", "難しかった？"]));
  close();
  expect(e.transcript.at(-1)!.text).toBe("まだいる？難しかった？");
});

test("mute and new speech never stop a reply to the learner", async () => {
  let model: ServerResponse | undefined;
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", (res) => (model = res)]), model: "x", silenceMs: 1000 });
  await e.start();
  const said = e.say("元気。");
  await vi.waitFor(() => expect(model).toBeDefined());
  e.cancelSilence();
  e.mute(true);
  model!.end(streamed("いいね。") + DONE);
  await said;
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！", "元気。", "いいね。"]);
});

test("the window hears when the partner writes: each reply, the check-in and the goodbye, but not the save after it", async () => {
  const events: string[] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "またね！", "SUMMARY"]),
    model: "x",
    sessionDir: tmp(),
    silenceMs: 50,
    onWriting: (on) => events.push(on ? "writing" : "done"),
    onChange: (t) => events.push(t.at(-1)!.text),
    onSession: (s) => events.push(s),
  });
  await e.start();
  await vi.waitFor(() => expect(events.filter((x) => x === "done")).toHaveLength(2), { interval: 5 });
  await e.end();
  expect(events).toEqual(["on", "writing", "こんにちは！", "done", "writing", "まだいる？", "done", "ending", "writing", "またね！", "done", "off"]);
});

test("speech that arrives while the learner is muted is not part of the talk", async () => {
  const whisper = await fakeWhisper("ひみつ。");
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "never"]), model: "x", whisperUrl: whisper.url });
  await e.start();
  e.mute(true);
  await e.hear(new Float32Array(1600));
  whisper.close();
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！"]);
});

test("each card adds its grammar tag to the mistake bank file; OK cards add nothing", async () => {
  const mistakeBank = join(mkdtempSync(join(tmpdir(), "hanashi-")), "mistakes.json");
  const tags: Record<string, string> = { a: "past tense", b: "particle は/が", c: "past tense", d: "OK" };
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "1", "2", "3", "4"], (s) => ({ fixed: s, note: "n", tag: tags[s] })),
    model: "x",
    mistakeBank,
  });
  await e.start();
  for (const s of "abcd") await e.say(s);
  await vi.waitFor(() => expect(e.transcript[7].card).toBeDefined());
  expect(JSON.parse(readFileSync(mistakeBank, "utf-8"))).toEqual({ "past tense": 2, "particle は/が": 1 });
});

test("the partner prompt includes the top 3 error tags from the mistake bank", async () => {
  const mistakeBank = join(mkdtempSync(join(tmpdir(), "hanashi-")), "mistakes.json");
  writeFileSync(mistakeBank, JSON.stringify({ "past tense": 5, "particle に": 1, "counters": 3, "て-form": 4 }));
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！"]), model: "x", mistakeBank });
  await e.start();
  const system = requests[0].messages[0].content;
  for (const t of ["past tense", "て-form", "counters"]) expect(system).toContain(t);
  expect(system).not.toContain("particle に");
});

test("the partner prompt asks for the tone of a friend", async () => {
  const { e, close, hear } = await reactingTalk(["いいね！"]);
  await hear();
  close();
  const prompt = replyPrompt();
  expect(prompt).toContain("いつもタメ口"); // casual speech, also after a polite line
  expect(prompt).not.toMatch(/丁寧さ.*合わせて/);
  for (const word of ["いいね", "まじで"]) expect(prompt).toContain(word);
  expect(prompt).toContain("本当に知りたい時だけ"); // a question only when curious
  expect(prompt).not.toContain("もっと詳しく聞いて");
  expect(prompt).toMatch(/短い答えが二回続いたら.*覚えていること.*新しい話題/);
  expect(prompt).toMatch(/生活や気分.*日本語の勉強.*聞かないで/);
});

test("two short answers in a row bring a new topic for one turn; a long line or one short answer does not", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", ...Array(8).fill("そう。")]), model: "x" });
  await e.start();
  const says = ["はい。", "昨日は友だちとラーメンを食べたよ。", "うん。", "そうです。", "はい。", "元気？", "うん。", "うーん…"];
  for (const text of says) await e.say(text);
  const changes = asked().slice(1).map((m) => /短い答えが二回.*新しい話題/s.test(m));
  expect(changes).toEqual([false, false, false, true, false, false, false, true]); // a short question is not a short answer
  const { messages } = requests.filter((r) => r.stream)[4];
  expect(messages.at(-2)).toEqual({ role: "user", content: "そうです。" });
  expect(e.transcript.map((l) => l.text).join("")).not.toMatch(/話題/);
});

test("the draft card prompt says that casual forms are not mistakes", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やっほー！", "いいね！"]), model: "x" });
  await e.start();
  await e.say("元気です。");
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
  const prompt = requests.find((r) => r.format)!.messages[0].content;
  expect(prompt).toMatch(/Casual forms .*are correct: never change them to polite forms/);
});

test("a tap on a partner line shows an English translation, without a new turn", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！お名前は？", "Hello! What is your name?"]),
    model: "x",
  });
  await e.start();
  await e.translate(0);
  expect(e.transcript).toEqual([
    { role: "partner", text: "こんにちは！お名前は？", translation: "Hello! What is your name?" },
  ]);
});

test("furigana shows readings over the kanji of a line", async () => {
  const parts = [
    { text: "東京", reading: "とうきょう" },
    { text: "はどう？", reading: "" },
  ];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["東京はどう？"], () => ({ parts })),
    model: "x",
  });
  await e.start();
  await e.furigana(0);
  expect(e.transcript[0].ruby).toEqual(parts);
});

test("furigana that does not match the line text shows no readings", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["東京はどう？"], () => ({ parts: [{ text: "京都", reading: "きょうと" }] })),
    model: "x",
  });
  await e.start();
  await e.furigana(0);
  expect(e.transcript[0].ruby).toBeUndefined();
});

// Memory: the fake answers an extraction call (format with "facts") with facts(lines) and a merge call (format with "quote" only) with merged.
const memoryCard = (facts: (lines: string) => object[], merged = { text: "MERGED", quote: "q" }) =>
  (s: string, body: { format: { properties: object } }) =>
    "facts" in body.format.properties ? { facts: facts(s) } : "quote" in body.format.properties ? merged : { ...OK, fixed: s };
const tmp = () => mkdtempSync(join(tmpdir(), "hanashi-"));
const profile = (file: string) => JSON.parse(readFileSync(file, "utf-8"));
const replyPrompt = () => requests.filter((r) => !r.format && r.messages.length).at(-1)!.messages[0].content;

test("facts are extracted with source quotes at turn 10, after the reply", async () => {
  const profileFile = join(tmp(), "profile.json");
  const replies = ["こんにちは！", ...Array.from({ length: 10 }, (_, i) => `答え${i + 1}`)];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(replies, memoryCard((lines) => (lines.includes("猫") ? [{ text: "Has a cat.", quote: "猫がいます。" }] : []))),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("猫がいます。");
  for (let i = 2; i < 10; i++) await e.say(`文${i}`);
  await new Promise((r) => setTimeout(r, 100));
  expect(existsSync(profileFile)).toBe(false);
  await e.say("文10");
  await vi.waitFor(() => expect(profile(profileFile).facts).toMatchObject([{ text: "Has a cat.", quote: "猫がいます。" }]));
  const extraction = requests.findIndex((r) => r.format && "facts" in r.format.properties);
  const lastReply = requests.map((r) => !r.format).lastIndexOf(true);
  expect(extraction).toBeGreaterThan(lastReply);
});

test("app close extracts the facts of a short session", async () => {
  const profileFile = join(tmp(), "profile.json");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。"], memoryCard(() => [{ text: "Lives in Osaka.", quote: "大阪に住んでいます。" }])),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("大阪に住んでいます。");
  await e.close();
  expect(profile(profileFile).facts).toMatchObject([{ text: "Lives in Osaka.", quote: "大阪に住んでいます。" }]);
});

test("a new fact is unconfirmed, and the partner asks before it relies on it; after 3 sessions with talk it is confirmed", async () => {
  const profileFile = join(tmp(), "profile.json");
  writeFileSync(profileFile, JSON.stringify({ facts: [] }));
  const session = async (say?: string) => {
    const e = new TurnEngine({
      ollamaUrl: await fakeOllama(["こんにちは！", "そう。"], memoryCard((l) => (l.includes("猫") ? [{ text: "Has a cat.", quote: "猫がいます。" }] : []))),
      model: "x",
      profileFile,
    });
    await e.start();
    if (say) await e.say(say);
    await e.close();
    server!.close();
    return replyPrompt();
  };
  await session("猫がいます。");
  // Launches without a user turn are not sessions.
  for (let i = 0; i < 3; i++) expect(await session()).toMatch(/Has a cat\..*unconfirmed/);
  expect(await session("はい。")).toMatch(/Has a cat\..*unconfirmed/);
  expect(await session("はい。")).toMatch(/Has a cat\..*unconfirmed/);
  const prompt = await session("はい。");
  expect(prompt).toContain("Has a cat.");
  expect(prompt).not.toMatch(/unconfirmed/);
});

test("the partner prompt includes the last 3 session summaries", async () => {
  const sessionDir = tmp();
  ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"].forEach((d, i) =>
    writeFileSync(join(sessionDir, `${d}T00-00-00-000Z.json`), JSON.stringify({ transcript: [], summary: `SUMMARY${i + 1}` })),
  );
  writeFileSync(join(sessionDir, "2026-01-05T00-00-00-000Z.json"), JSON.stringify({ transcript: [], summary: "" }));
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！"]), model: "x", sessionDir });
  await e.start();
  const prompt = replyPrompt();
  expect(prompt).toMatch(/SUMMARY2.*SUMMARY3.*SUMMARY4/s);
  expect(prompt).not.toContain("SUMMARY1");
});

test("the oldest facts merge into one when the profile goes over 30 facts", async () => {
  const profileFile = join(tmp(), "profile.json");
  const old = Array.from({ length: 30 }, (_, i) => ({ text: `fact${i}`, quote: `q${i}`, sessions: 5 }));
  writeFileSync(profileFile, JSON.stringify({ facts: old }));
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(
      ["こんにちは！", "いいね。"],
      memoryCard(() => [{ text: "new1", quote: "n1" }, { text: "new2", quote: "n2" }], { text: "fact0 and fact1 and fact2", quote: "q0" }),
    ),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("いろいろ。");
  await e.close();
  const facts = profile(profileFile).facts.map((f: { text: string }) => f.text);
  expect(facts).toHaveLength(30);
  expect(facts[0]).toBe("fact0 and fact1 and fact2");
  expect(facts.slice(1, 3)).toEqual(["fact3", "fact4"]);
  expect(facts.slice(-2)).toEqual(["new1", "new2"]);
});

test("a broken profile file shows a clear error and is never overwritten", async () => {
  const profileFile = join(tmp(), "profile.json");
  writeFileSync(profileFile, "{broken");
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "そう。"], memoryCard(() => [{ text: "x", quote: "y" }])), model: "x", profileFile });
  await e.start();
  await e.say("はい。");
  await e.close();
  expect(e.transcript[0].text).toMatch(/profile\.json/);
  expect(readFileSync(profileFile, "utf-8")).toBe("{broken");
});

test("each new fact comes as a notice; Undo removes it from the profile file", async () => {
  const profileFile = join(tmp(), "profile.json");
  const notices: string[] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。"], memoryCard(() => [{ text: "Lives in Osaka.", quote: "大阪に住んでいます。" }, { text: "Has a cat.", quote: "猫がいます。" }])),
    model: "x",
    profileFile,
    onFacts: (_facts, added) => notices.push(...added.map((f) => f.text)),
  });
  await e.start();
  await e.say("大阪に住んでいます。猫がいます。");
  await e.close();
  expect(notices).toEqual(["Lives in Osaka.", "Has a cat."]);
  e.deleteFact(e.facts[1].id);
  expect(profile(profileFile).facts.map((f: { text: string }) => f.text)).toEqual(["Lives in Osaka."]);
});

test("edit and delete on the memory screen change the profile file", async () => {
  const profileFile = join(tmp(), "profile.json");
  writeFileSync(profileFile, JSON.stringify({ facts: [{ text: "Lives in Osaka.", quote: "大阪", sessions: 5 }, { text: "Has a dog.", quote: "犬", sessions: 1 }] }));
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([]), model: "x", profileFile });
  e.editFact(e.facts[0].id, "Lives in Kyoto.");
  e.deleteFact(e.facts[1].id);
  expect(profile(profileFile).facts).toMatchObject([{ text: "Lives in Kyoto.", quote: "大阪", sessions: 5 }]);
});

test("edit and delete change only the chosen fact when two facts have the same text", async () => {
  const profileFile = join(tmp(), "profile.json");
  const tea = { text: "Likes tea.", quote: "お茶が好き", sessions: 5 };
  writeFileSync(profileFile, JSON.stringify({ facts: [tea, tea, tea] }));
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([]), model: "x", profileFile });
  e.editFact(e.facts[0].id, "Likes green tea.");
  e.deleteFact(e.facts[2].id);
  expect(profile(profileFile).facts.map((f: { text: string }) => f.text)).toEqual(["Likes green tea.", "Likes tea."]);
});

test("a broken mistake bank file shows a clear error, replies still work, and the file is never overwritten", async () => {
  const mistakeBank = join(tmp(), "mistakes.json");
  writeFileSync(mistakeBank, "{broken");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そう。"], (s) => ({ fixed: s, note: "n", tag: "past tense" })),
    model: "x",
    mistakeBank,
  });
  await e.start();
  await e.say("はい。");
  await vi.waitFor(() => expect(e.transcript.find((l) => l.role === "user")?.card).toBeDefined());
  expect(e.transcript.filter((l) => l.role === "error").map((l) => l.text)).toEqual([expect.stringMatching(/mistakes\.json/)]);
  expect(e.transcript.filter((l) => l.role === "partner").map((l) => l.text)).toEqual(["こんにちは！", "そう。"]);
  expect(readFileSync(mistakeBank, "utf-8")).toBe("{broken");
});

test("a fact deleted while the merge call runs stays deleted", async () => {
  const profileFile = join(tmp(), "profile.json");
  const old = Array.from({ length: 30 }, (_, i) => ({ text: `fact${i}`, quote: `q${i}`, sessions: 5 }));
  writeFileSync(profileFile, JSON.stringify({ facts: old }));
  const card = memoryCard(() => [{ text: "new1", quote: "n1" }, { text: "new2", quote: "n2" }]);
  const e: TurnEngine = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。"], (s, body) => {
      const merge = !("facts" in body.format.properties) && "quote" in body.format.properties;
      if (merge) e.deleteFact(e.facts.find((f) => f.text === "fact29")!.id); // during the merge call
      return card(s, body);
    }),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("いろいろ。");
  await e.close();
  const facts = profile(profileFile).facts.map((f: { text: string }) => f.text);
  expect(facts).not.toContain("fact29");
  expect(facts.slice(-2)).toEqual(["new1", "new2"]);
});

test("the check-in stops a running card call and goes first", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "まだいる？", "ねこは元気？"], undefined, 2000),
    model: "x",
    silenceMs: 50,
  });
  await e.start();
  e.cancelSilence();
  await e.say("うん。");
  await vi.waitFor(() => expect(e.transcript.map((l) => l.text)).toContain("まだいる？"), { timeout: 1000 });
  e.cancelSilence();
});

test("a line said during the check-in waits for it, so its reply sees the check-in", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "まだいる？", "いいね。"], undefined, (b) => (b.messages.at(-1)!.content.includes("まだいる") ? 300 : 0)),
    model: "x",
    silenceMs: 50,
  });
  await e.start();
  await vi.waitFor(() => expect(requests).toHaveLength(2)); // the check-in is on its way
  await e.say("はい。");
  e.cancelSilence();
  expect(e.transcript.filter((l) => l.role === "partner").map((l) => l.text)).toEqual(["こんにちは！", "まだいる？", "いいね。"]);
  expect(requests.at(-1)!.messages.map((m) => m.content)).toContain("まだいる？");
});

test("a short session gets a summary on app close", async () => {
  const sessionDir = tmp();
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "SUMMARY"]), model: "x", sessionDir });
  await e.start();
  await e.say("うん。");
  await e.close();
  expect(sessionFile(sessionDir).summary).toBe("SUMMARY");
});

test("a reply stops a running translation; the translation comes after the reply", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "Hello!"], undefined, (b) => (b.messages[0].content.startsWith("Translate") ? 1000 : 0)),
    model: "x",
  });
  await e.start();
  const translated = e.translate(0);
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  const t = Date.now();
  await e.say("うん。");
  expect(Date.now() - t).toBeLessThan(500);
  await translated;
  expect(e.transcript[0].translation).toBe("Hello!");
  expect(e.transcript.map((l) => l.role)).toEqual(["partner", "user", "partner"]);
  e.cancelSilence();
});

test("app close stops a running card call, so the fact extraction goes first", async () => {
  const profileFile = join(tmp(), "profile.json");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。"], memoryCard(() => [{ text: "Lives in Osaka.", quote: "大阪" }]), (b) =>
      b.format && "fixed" in b.format.properties ? 5000 : 0,
    ),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("大阪に住んでいます。");
  await vi.waitFor(() => expect(requests).toHaveLength(3)); // the card call runs
  const t = Date.now();
  await e.close();
  expect(Date.now() - t).toBeLessThan(1000);
  expect(profile(profileFile).facts).toMatchObject([{ text: "Lives in Osaka." }]);
});

test("warm-up loads the chosen voice, without a sound or a transcript line", async () => {
  const voice = await fakeVoice();
  const audio: Uint8Array[] = [];
  const e = new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x", voice: { url: voice.url, name: "コハク" }, onAudio: (w) => audio.push(w) });
  await e.warmUp();
  voice.close();
  expect(voice.calls).toContain("/synthesis?speaker=9");
  expect(audio).toEqual([]);
  expect(e.transcript).toEqual([]);
});

test("noise, a typed line, the greeting and the check-in bring no reaction", async () => {
  const { e, greeting, heard, close, hear } = await reactingTalk(["まだいる？", "いいね。"], { recognized: "  ", silenceMs: 200 });
  await vi.waitFor(() => expect(heard).toHaveLength(1)); // the check-in
  e.cancelSilence();
  await hear();
  await e.say("はい。");
  close();
  expect([...greeting, ...heard]).toEqual(["こんにちは！", "まだいる？", "いいね。"]);
});

test("reactions stay out of the transcript, the session file and the messages to the model", async () => {
  const sessionDir = tmp();
  const { e, heard, close, hear } = await reactingTalk(["そう。", "いいね。"], { sessionDir, recognized: "今日は元気です。" });
  await hear();
  await hear();
  close();
  expect(heard).toHaveLength(4);
  const talk = ["こんにちは！", "今日は元気です。", "そう。", "今日は元気です。", "いいね。"];
  expect(e.transcript.map((l) => l.text)).toEqual(talk);
  expect(sessionFile(sessionDir).transcript.map((l: Line) => l.text)).toEqual(talk);
  const lastReply = requests.filter((r) => r.stream).at(-1)!;
  expect(lastReply.messages.slice(1).map((m) => m.content)).toEqual(talk.slice(0, 4));
  expect(JSON.stringify(requests)).not.toMatch(/うん|へえ/);
});

test("the silence timer includes the length of the reaction", async () => {
  const voice = await fakeVoice((text) => (text === "そう。" ? "no length" : silentWav(300)));
  const whisper = await fakeWhisper("元気です。");
  let reaction = 0;
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["そう。", "そう。", "まだいる？", "ねこは元気？"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
    whisperUrl: whisper.url,
    silenceMs: 100,
    onAudio: () => (reaction ||= Date.now()),
  });
  await e.warmUp();
  await e.start();
  reaction = 0;
  await e.hear(new Float32Array(1600));
  await vi.waitFor(() => expect(requests.filter((r) => r.stream)).toHaveLength(3), { timeout: 2000, interval: 5 });
  expect(Date.now() - reaction).toBeGreaterThanOrEqual(390); // 300 ms of reaction + 100 ms of silence
  await vi.waitFor(() => expect(e.transcript).toHaveLength(4));
  e.cancelSilence();
  voice.close();
  whisper.close();
});

test("a failed warm-up shows nothing and the talk goes on", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！"]), model: "x", voice: { url: "http://127.0.0.1:1", name: "まお" } });
  await e.warmUp();
  expect(e.transcript).toEqual([]);
  await e.start();
  expect(e.transcript[0]).toEqual({ role: "partner", text: "こんにちは！" });
});

test("every model call asks Ollama to keep the model loaded for 1 hour", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "そう。", "Yes."], (s) => ({ ...OK, fixed: s, parts: [], facts: [] })),
    model: "x",
    profileFile: join(tmp(), "profile.json"),
  });
  await e.start();
  await e.say("元気です。");
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
  await e.translate(1);
  await e.furigana(1);
  expect(requests).toHaveLength(5); // greeting, reply, card, translation, furigana
  expect(requests.map((r) => r.keep_alive)).toEqual(Array(5).fill("1h"));
  e.cancelSilence();
});

test("app close unloads the model after the summary and the fact extraction", async () => {
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "SUMMARY"], memoryCard(() => [{ text: "Lives in Osaka.", quote: "大阪" }])),
    model: "x",
    sessionDir: tmp(),
    profileFile: join(tmp(), "profile.json"),
  });
  await e.start();
  await e.say("大阪に住んでいます。");
  await e.close();
  expect(e.summary).toBe("SUMMARY");
  expect(e.facts).toHaveLength(1);
  expect(requests.at(-1)).toMatchObject({ model: "x", messages: [], keep_alive: 0 });
  expect(requests.filter((r) => r.keep_alive === 0)).toHaveLength(1);
});

test("close work over the time limit stops, and the model still unloads and stays unloaded", async () => {
  const profileFile = join(tmp(), "profile.json");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "Hello!"], undefined, (b) =>
      (b.format && "facts" in b.format.properties) || b.messages[0]?.content.startsWith("Translate") ? 5000 : 0,
    ),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("うん。");
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
  void e.translate(0);
  const t = Date.now();
  await e.close(200);
  expect(Date.now() - t).toBeLessThan(1000);
  await e.say("まだ？"); // too late: no model call may load the model again
  expect(requests.at(-1)).toMatchObject({ messages: [], keep_alive: 0 });
  expect(e.transcript.filter((l) => l.role === "error")).toEqual([]);
});

test("app close over the time limit stops a reply that the model still writes", async () => {
  let dropped = false;
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([(res) => (res.on("close", () => (dropped = true)), res.write(streamed("いいですね。どこ")))]),
    model: "x",
  });
  const reply = e.start();
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  await e.close(100);
  await reply;
  expect(dropped).toBe(true);
  expect(requests.at(-1)).toMatchObject({ messages: [], keep_alive: 0 });
});

test("a down model service does not stop the app close", async () => {
  const e = new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x" });
  await expect(e.close()).resolves.toBeUndefined();
});

// A started talk with a warmed-up voice. `heard` is the text of each audio the window gets after the greeting, in order.
async function reactingTalk(
  replies: Parameters<typeof fakeOllama>[0],
  { recognized = "元気です。", broken = [] as string[], ...opts }: { recognized?: string; broken?: string[]; sessionDir?: string; silenceMs?: number } = {},
) {
  const voice = await fakeVoice((text) => (broken.includes(text) ? undefined : text));
  const whisper = await fakeWhisper(recognized);
  const heard: string[] = [];
  const sounds: [string, string | undefined][] = []; // every sound of the talk with its mood
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", ...replies]),
    model: "x",
    voice: { url: voice.url, name: "コハク" },
    whisperUrl: whisper.url,
    onAudio: (w, mood) => {
      heard.push(Buffer.from(w).toString());
      sounds.push([Buffer.from(w).toString(), mood]);
    },
    ...opts,
  });
  await e.warmUp();
  await e.start();
  const greeting = heard.splice(0);
  const close = () => (e.cancelSilence(), voice.close(), whisper.close());
  return { e, greeting, heard, sounds, close, hear: () => e.hear(new Float32Array(1600)) };
}

test("a spoken line brings one reaction at once, before the reply audio", async () => {
  let model: ServerResponse | undefined;
  const { heard, close, hear } = await reactingTalk([(res) => (model = res)]);
  const turn = hear();
  await vi.waitFor(() => expect(model).toBeDefined());
  const first = [...heard]; // the model has not written anything yet
  model!.end(streamed("いいですね。どこですか？") + DONE);
  await turn;
  close();
  expect(first).toEqual([expect.stringMatching(/^(うん|うんうん|へえ)$/)]);
  expect(heard.slice(1)).toEqual(["いいですね。", "どこですか？"]);
});

test("a reply does not repeat the reaction that just played", async () => {
  const after = async (reaction: string, reply: string) => {
    const { e, heard, close, hear } = await reactingTalk([reply], { broken: ["うん", "うんうん", "へえ"].filter((r) => r !== reaction) });
    await hear();
    close();
    server!.close();
    expect(heard[0]).toBe(reaction);
    expect(heard.slice(1).join("")).toBe(e.transcript[2].text);
    return e.transcript[2].text;
  };
  expect(await after("へえ", "へえ、ラーメン！いいね。")).toBe("ラーメン！いいね。");
  expect(await after("へえ", "へぇー！まじで？")).toBe("まじで？");
  expect(await after("うんうん", "うん、いいね。")).toBe("いいね。");
  expect(await after("へえ", "[happy] へえ、ラーメン！")).toBe("ラーメン！"); // the mood mark comes first
  // Another word, a word that only starts the same, and a reply with nothing else stay.
  expect(await after("うん", "へえ、ラーメン！")).toBe("へえ、ラーメン！");
  expect(await after("うん", "うんどうが好き！")).toBe("うんどうが好き！");
  expect(await after("うん", "うん。")).toBe("うん。");
});

test("a typed line has no reaction, so its reply keeps its first word", async () => {
  const { e, heard, close } = await reactingTalk(["へえ、ラーメン！"]);
  await e.say("ラーメンを食べた。");
  close();
  expect(heard).toEqual(["へえ、ラーメン！"]);
});

test("the same reaction never plays twice in a row", async () => {
  const { heard, close, hear } = await reactingTalk(Array(19).fill("そう。"));
  for (let i = 0; i < 19; i++) await hear();
  close();
  const reactions = heard.filter((t) => t !== "そう。");
  expect(reactions).toHaveLength(19);
  expect(new Set(reactions).size).toBe(3);
  reactions.slice(1).forEach((t, i) => expect(t).not.toBe(reactions[i]));
});

test("a reaction that cannot be prepared is left out, and the talk goes on without a repeat", async () => {
  const { e, heard, close, hear } = await reactingTalk(["そう。", "いいね。", "はい。"], { broken: ["うんうん", "へえ"] });
  await hear();
  await hear();
  await hear();
  close();
  expect(heard).toEqual(["うん", "そう。", "いいね。", "はい。"]);
  expect(e.transcript.map((l) => l.role)).toEqual(["partner", "user", "partner", "user", "partner", "user", "partner"]);
});

test("one reaction that fails does not stop the others from being prepared", async () => {
  const { heard, close, hear } = await reactingTalk(["そう。", "いいね。"], { broken: ["うん"] });
  await hear();
  await hear();
  close();
  expect([heard[0], heard[2]].sort()).toEqual(["うんうん", "へえ"]);
});

test("a line spoken during the check-in gets its reaction after the check-in, right before its own reply", async () => {
  let model: ServerResponse | undefined;
  const { e, heard, close, hear } = await reactingTalk([(res) => (model = res).write(streamed("まだいる？")), "いいね。"], { silenceMs: 50 });
  await vi.waitFor(() => expect(heard).toEqual(["まだいる？"]));
  const turn = hear();
  await vi.waitFor(() => expect(e.transcript.at(-1)).toMatchObject({ role: "user" })); // recognized
  model!.end(streamed("難しかった？") + DONE);
  await turn;
  close();
  expect(heard).toEqual(["まだいる？", "難しかった？", expect.stringMatching(/^(うん|うんうん|へえ)$/), "いいね。"]);
});

test("nothing happens before Start: no model call, no voice, no session file, and a line is ignored", async () => {
  const voice = await fakeVoice();
  const sessionDir = tmp();
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([]), model: "x", voice: { url: voice.url, name: "まお" }, sessionDir, silenceMs: 10 });
  await e.say("まだ？");
  await new Promise((r) => setTimeout(r, 50));
  voice.close();
  expect(requests).toEqual([]);
  expect(voice.calls).toEqual([]);
  expect(e.transcript).toEqual([]);
  expect(readdirSync(sessionDir)).toEqual([]);
});

test("End says one goodbye in voice, then saves the summary and the facts, and then the session is off", async () => {
  const voice = await fakeVoice((text) => text);
  const sessionDir = tmp();
  const profileFile = join(tmp(), "profile.json");
  const events: string[] = [];
  const e: TurnEngine = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！", "SUMMARY"], memoryCard(() => [{ text: "Lives in Osaka.", quote: "大阪" }])),
    model: "x",
    voice: { url: voice.url, name: "まお" },
    sessionDir,
    profileFile,
    silenceMs: 100,
    onAudio: (w) => events.push(Buffer.from(w).toString()),
    onSession: (s) => events.push(s === "off" ? `off ${sessionFile(sessionDir).summary} ${profile(profileFile).facts.length}` : s),
  });
  await e.start();
  await e.say("大阪に住んでいます。");
  await e.end();
  await new Promise((r) => setTimeout(r, 200)); // no check-in after the goodbye
  voice.close();
  expect(events).toEqual(["on", "こんにちは！", "いいね。", "ending", "またね！", "off SUMMARY 1"]);
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！", "大阪に住んでいます。", "いいね。", "またね！"]);
  expect(requests.some((r) => r.keep_alive === 0)).toBe(false); // the model stays loaded for the next session
});

test("End during a reply stops its text and its voice, then says the goodbye", async () => {
  const voice = await fakeVoice((text) => text);
  let dropped = false;
  const events: string[] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", (res) => (res.on("close", () => (dropped = true)), res.write(streamed("いいですね。どこ"))), "またね！"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
    onAudio: (w) => events.push(Buffer.from(w).toString()),
    onStopAudio: () => events.push("stop"),
  });
  await e.start();
  const reply = e.say("うん。");
  await vi.waitFor(() => expect(events).toContain("いいですね。"));
  await e.end();
  await reply;
  voice.close();
  expect(dropped).toBe(true);
  expect(events).toEqual(["こんにちは！", "いいですね。", "stop", "またね！"]);
  expect(e.transcript.map((l) => [l.role, l.text])).toEqual([
    ["partner", "こんにちは！"],
    ["user", "うん。"],
    ["partner", "いいですね。どこ"], // what the partner wrote before End stays, without an error line
    ["partner", "またね！"],
  ]);
});

test("End while the voice still makes a sentence: that sentence never plays", async () => {
  const voice = await fakeVoice((text) => text);
  const heard: string[] = [];
  const e: TurnEngine = new TurnEngine({
    ollamaUrl: await fakeOllama(["一。二。三。", "またね！"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
    onAudio: (w) => {
      heard.push(Buffer.from(w).toString());
      if (heard.length === 1) ended = e.end();
    },
  });
  let ended: Promise<void> | undefined;
  await e.start();
  await ended;
  voice.close();
  expect(heard).toEqual(["一。", "またね！"]);
  expect(e.transcript.filter((l) => l.role === "error")).toEqual([]);
});

test("a second session starts without a restart: a new file, a fresh transcript, and the first summary in the prompt", async () => {
  const sessionDir = tmp();
  let now = new Date("2026-03-01T09:00:00Z");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！", "SUMMARY1", "また来たね！", "そう。", "じゃあね！", "SUMMARY2"]),
    model: "x",
    sessionDir,
    now: () => now,
  });
  await e.start();
  await e.say("一回目。");
  await e.end();
  now = new Date("2026-03-01T18:30:00Z");
  await e.start();
  expect(e.transcript.map((l) => l.text)).toEqual(["また来たね！"]);
  expect(replyPrompt()).toContain("SUMMARY1");
  expect(requests.at(-1)!.messages.map((m) => m.content)).not.toContain("一回目。");
  await e.say("二回目。");
  await e.end();
  expect(readdirSync(sessionDir).sort()).toEqual(["2026-03-01T09-00-00-000Z.json", "2026-03-01T18-30-00-000Z.json"]);
  const [one, two] = readdirSync(sessionDir).sort().map((f) => JSON.parse(readFileSync(join(sessionDir, f), "utf-8")));
  expect([one.summary, two.summary]).toEqual(["SUMMARY1", "SUMMARY2"]);
  expect(one.transcript.map((l: Line) => l.text)).toEqual(["こんにちは！", "一回目。", "いいね。", "またね！"]);
  expect(two.transcript.map((l: Line) => l.text)).toEqual(["また来たね！", "二回目。", "そう。", "じゃあね！"]);
});

test("speech recognized after End is not part of the talk", async () => {
  const { e, heard, close, hear } = await reactingTalk(["またね！"]);
  const turn = hear();
  await e.end();
  await turn;
  close();
  expect(heard).toEqual(["またね！"]);
  expect(e.transcript.map((l) => l.text)).toEqual(["こんにちは！", "またね！"]);
});

test("a line that has no card yet at End gets it after the session is off", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！"], undefined, 100), model: "x" });
  await e.start();
  await e.say("うん。");
  await e.end();
  expect(e.transcript[1].card).toBeUndefined();
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
});

test("End does not wait forever for the summary, and a new session can start", async () => {
  const sessionDir = tmp();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！", "また来たね！"], undefined, (b) => (b.messages[0]?.content.startsWith("Summarize") ? 5000 : 0)),
    model: "x",
    sessionDir,
  });
  await e.start();
  await e.say("うん。");
  const t = Date.now();
  await e.end(200);
  await e.start();
  expect(Date.now() - t).toBeLessThan(1000);
  expect(e.transcript.map((l) => l.text)).toEqual(["また来たね！"]);
});

test("app close during a reply stops it and still saves the summary and the facts, without a goodbye", async () => {
  const sessionDir = tmp();
  const profileFile = join(tmp(), "profile.json");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", (res) => res.write(streamed("いいですね。どこ")), "SUMMARY"], memoryCard(() => [{ text: "Lives in Osaka.", quote: "大阪" }])),
    model: "x",
    sessionDir,
    profileFile,
  });
  await e.start();
  const reply = e.say("大阪に住んでいます。");
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  await e.close();
  await reply;
  expect(sessionFile(sessionDir).summary).toBe("SUMMARY");
  expect(profile(profileFile).facts).toHaveLength(1);
  expect(requests.at(-1)).toMatchObject({ messages: [], keep_alive: 0 });
  await e.start(); // too late
  expect(requests.at(-1)).toMatchObject({ messages: [], keep_alive: 0 });
});

test("app close while End still runs waits for its work, does it once, and unloads the model", async () => {
  const sessionDir = tmp();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！", "SUMMARY"], undefined, (b) => (b.messages[0]?.content.startsWith("Summarize") ? 200 : 0)),
    model: "x",
    sessionDir,
  });
  await e.start();
  await e.say("うん。");
  void e.end();
  await vi.waitFor(() => expect(requests.at(-1)!.messages[0].content).toMatch(/^Summarize/));
  await e.close();
  expect(sessionFile(sessionDir).summary).toBe("SUMMARY");
  expect(requests.filter((r) => r.messages[0]?.content.startsWith("Summarize"))).toHaveLength(1);
  expect(requests.at(-1)).toMatchObject({ messages: [], keep_alive: 0 });
});

test("an error before Start stays visible when the session starts, and is gone in the next one", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "またね！", "また来たね！"]), model: "x" });
  e.note("AivisSpeech did not start.");
  await e.start();
  expect(e.transcript.map((l) => l.text)).toEqual(["AivisSpeech did not start.", "こんにちは！"]);
  await e.end();
  await e.start();
  expect(e.transcript.map((l) => l.text)).toEqual(["また来たね！"]);
});


test("the partner prompt includes the personality; a change applies at the next session start, not during a session", async () => {
  let personality = "Name: ユキ\nLikes: cats";
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "いいね。", "またね！", "また来たね！"]),
    model: "x",
    personality: () => personality,
  });
  await e.start();
  personality = "Name: ケン\nLikes: trains";
  await e.say("うん。");
  await e.end();
  await e.start();
  const prompts = requests.filter((r) => r.stream).map((r) => r.messages[0].content);
  expect(prompts).toHaveLength(4);
  for (const p of prompts.slice(0, 3)) {
    expect(p).toContain("Name: ユキ\nLikes: cats");
    expect(p).not.toContain("ケン");
  }
  expect(prompts[3]).toContain("Name: ケン\nLikes: trains");
  expect(prompts[3]).not.toContain("ユキ");
});

test("the window gets the partner name from the personality before the first line, and a new name at the next session start", async () => {
  let personality = "Name: ユキ\nLikes: cats";
  const events: string[] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "またね！", "また来たね！"]),
    model: "x",
    personality: () => personality,
    onPartnerName: (name) => events.push(name),
    onChange: (t) => t.length && events.push(t.at(-1)!.text),
  });
  expect(e.partnerName).toBe("ユキ"); // known before the first session
  await e.start();
  personality = "Name: ケン";
  await e.end();
  expect(e.partnerName).toBe("ユキ");
  await e.start();
  expect(events).toEqual(["ユキ", "やあ！", "またね！", "ケン", "また来たね！"]);
  expect(e.partnerName).toBe("ケン");
});

test.each([
  ["Likes: cats\n  name :  Yuki Tanaka  \nAge: 25", "Yuki Tanaka"],
  ["名前：ユキ\n年齢：25歳", "ユキ"],
  ["Name: ユキ, 25, lives in Osaka", "ユキ"],
  ["名前はユキです。大阪に住んでいます。", "ユキ"],
  ["Her name is Yuki. She likes cats.", "Yuki"],
  ["Likes cats and trains", "Partner"],
  ["Name:\nAge: 25", "Partner"],
])("the partner name of the personality %j is %s", (personality, name) => {
  expect(new TurnEngine({ ollamaUrl: "", model: "x", personality: () => personality }).partnerName).toBe(name);
});

// Partner facts: like memoryCard, but the extraction from partner lines (format with "partnerFacts") gets partner(lines).
const partnerCard = (partner: (lines: string) => object[], learner: (lines: string) => object[] = () => [], merged?: { text: string; quote: string }) =>
  (s: string, body: { format: { properties: object } }) =>
    "partnerFacts" in body.format.properties ? { partnerFacts: partner(s) } : memoryCard(learner, merged)(s, body);
const texts = (facts: { text: string }[]) => facts.map((f) => f.text);

test("partner facts come from partner lines only, the learner's facts from learner lines only, in two lists", async () => {
  const profileFile = join(tmp(), "profile.json");
  const read = { partner: "", learner: "" };
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(
      ["こんにちは！", "私は犬がいるよ。"],
      partnerCard(
        (lines) => ((read.partner = lines), [{ text: "Has a dog.", quote: "私は犬がいるよ。" }]),
        (lines) => ((read.learner = lines), [{ text: "Has a cat.", quote: "猫がいます。" }]),
      ),
    ),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("猫がいます。");
  await e.close();
  expect(read).toEqual({ partner: "こんにちは！\n私は犬がいるよ。", learner: "猫がいます。" });
  expect(profile(profileFile).facts).toMatchObject([{ text: "Has a cat.", quote: "猫がいます。" }]);
  expect(profile(profileFile).partnerFacts).toMatchObject([{ text: "Has a dog.", quote: "私は犬がいるよ。" }]);
});

test("the oldest partner facts merge into one when the list goes over 15; the learner's facts stay as they are", async () => {
  const profileFile = join(tmp(), "profile.json");
  const partnerFacts = Array.from({ length: 15 }, (_, i) => ({ id: `p${i}`, text: `partner${i}`, quote: `q${i}` }));
  writeFileSync(profileFile, JSON.stringify({ facts: [{ id: "f", text: "Has a cat.", quote: "猫", sessions: 5 }], partnerFacts }));
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(
      ["こんにちは！", "いいね。"],
      partnerCard(() => [{ text: "new1", quote: "n1" }, { text: "new2", quote: "n2" }], undefined, { text: "partner0 and partner1 and partner2", quote: "q0" }),
    ),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("うん。");
  await e.close();
  const saved = profile(profileFile);
  expect(texts(saved.partnerFacts)).toEqual(["partner0 and partner1 and partner2", ...texts(partnerFacts.slice(3)), "new1", "new2"]);
  expect(saved.partnerFacts).toHaveLength(15);
  expect(texts(saved.facts)).toEqual(["Has a cat."]);
});

test("the partner prompt lists the partner facts after the personality and says that the personality wins", async () => {
  const profileFile = join(tmp(), "profile.json");
  writeFileSync(
    profileFile,
    JSON.stringify({ facts: [{ id: "f", text: "Has a cat.", quote: "猫", sessions: 5 }], partnerFacts: [{ id: "p", text: "Has a dog.", quote: "犬がいるよ。" }] }),
  );
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やあ！"]), model: "x", profileFile, personality: () => "Name: ユキ" });
  await e.start();
  expect(replyPrompt()).toMatch(/Name: ユキ\n[^\n]*personality wins[^\n]*\n- Has a dog\.\n[^\n]*about the user[^\n]*\n- Has a cat\./);
});

test("edit and delete of a partner fact change the profile file and the window's list, not the learner's facts", async () => {
  const profileFile = join(tmp(), "profile.json");
  const facts = [{ id: "same", text: "Has a cat.", quote: "猫", sessions: 5 }];
  writeFileSync(profileFile, JSON.stringify({ facts, partnerFacts: [{ id: "same", text: "Has a dog.", quote: "犬" }, { id: "p2", text: "Likes ramen.", quote: "ラーメン" }] }));
  const shown: string[][] = [];
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([]), model: "x", profileFile, onPartnerFacts: (f) => shown.push(texts(f)) });
  e.editPartnerFact("same", " Has two dogs. ");
  e.editPartnerFact("same", " ");
  e.deletePartnerFact("p2");
  expect(profile(profileFile)).toEqual({ facts, partnerFacts: [{ id: "same", text: "Has two dogs.", quote: "犬" }] });
  expect(shown).toEqual([["Has two dogs.", "Likes ramen."], ["Has two dogs."]]);
});

test("a profile file without partner facts loads, and its facts stay when the first partner fact comes", async () => {
  const profileFile = join(tmp(), "profile.json");
  const facts = [{ text: "Lives in Osaka.", quote: "大阪", sessions: 5 }, { id: "b", text: "Has a cat.", quote: "猫", sessions: 1 }];
  writeFileSync(profileFile, JSON.stringify({ facts }));
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "犬がいるよ。"], partnerCard(() => [{ text: "Has a dog.", quote: "犬がいるよ。" }])),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("うん。");
  await e.close();
  expect(e.transcript.filter((l) => l.role === "error")).toEqual([]);
  expect(profile(profileFile).facts).toMatchObject([{ ...facts[0], sessions: 6 }, { ...facts[1], sessions: 2 }]);
  expect(texts(profile(profileFile).partnerFacts)).toEqual(["Has a dog."]);
});

test("partner facts of a second session come from its first line on", async () => {
  const profileFile = join(tmp(), "profile.json");
  const read: string[] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "犬がいるよ。", "またね！", "また来たね！", "猫もいるよ。", "じゃあね！"], partnerCard((lines) => (read.push(lines), []))),
    model: "x",
    profileFile,
  });
  for (let i = 0; i < 2; i++) {
    await e.start();
    await e.say("うん。");
    await e.end();
  }
  expect(read).toEqual(["やあ！\n犬がいるよ。\nまたね！", "また来たね！\n猫もいるよ。\nじゃあね！"]);
});

test.each([
  ["the next session", false],
  ["the next session after a restart", true],
])("lines whose extraction did not finish at End are tried again in %s, once", async (_, restart) => {
  const profileFile = join(tmp(), "profile.json");
  let fail = true;
  const read: string[] = [];
  const card = (s: string, body: { format: { properties: object } }) => {
    if ("fixed" in body.format.properties) return { ...OK, fixed: s };
    if (fail) return {}; // a bad answer
    read.push(s);
    return "facts" in body.format.properties ? { facts: [{ text: "Lives in Osaka.", quote: "大阪" }] } : { partnerFacts: [{ text: "Has a dog.", quote: "犬" }] };
  };
  const opts = {
    ollamaUrl: await fakeOllama(["やあ！", "犬がいるよ。", "またね！", "SUMMARY", "また来たね！", "そう。", "じゃあね！", "SUMMARY", "やあ！"], card),
    model: "x",
    sessionDir: tmp(),
    profileFile,
  };
  let now = new Date(2026, 2, 1, 9);
  const first = new TurnEngine({ ...opts, now: () => now });
  await first.start();
  await first.say("大阪に住んでいます。");
  await first.end();
  expect(existsSync(profileFile)).toBe(false);
  fail = false;
  now = new Date(2026, 2, 1, 18);
  const e = restart ? new TurnEngine({ ...opts, now: () => now }) : first;
  await e.start();
  await vi.waitFor(() => expect(read).toEqual(["大阪に住んでいます。", "やあ！\n犬がいるよ。\nまたね！"])); // in idle time, without a new line
  expect(texts(profile(profileFile).facts)).toEqual(["Lives in Osaka."]);
  await e.say("うん。");
  await e.end();
  expect(read.slice(2)).toEqual(["うん。", "また来たね！\nそう。\nじゃあね！"]);
  now = new Date(2026, 2, 1, 20);
  await e.start();
  await new Promise((r) => setTimeout(r, 100));
  expect(read).toHaveLength(4);
});

test("a quick Start after End keeps the waiting draft cards for the file of the first session and the mistake bank", async () => {
  const sessionDir = tmp();
  const mistakeBank = join(tmp(), "mistakes.json");
  let ms = 5000;
  let now = new Date(2026, 2, 1, 9);
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "いいね。", "そう。", "またね！", "SUMMARY", "また来たね！"], (s) => ({ fixed: s, note: "Fix.", tag: "particle" }), (b) => (b.format ? ms : 0)),
    model: "x",
    sessionDir,
    mistakeBank,
    now: () => now,
  });
  await e.start();
  await e.say("一つ目。");
  await e.say("二つ目。");
  await e.end();
  ms = 0;
  now = new Date(2026, 2, 1, 9, 30);
  await e.start();
  await vi.waitFor(() => expect(existsSync(mistakeBank) && profile(mistakeBank)).toEqual({ particle: 2 }));
  const [one, two] = readdirSync(sessionDir).sort().map((f) => profile(join(sessionDir, f)));
  expect(one.transcript.map((l: Line) => [l.text, l.card?.tag])).toEqual([["やあ！", undefined], ["一つ目。", "particle"], ["いいね。", undefined], ["二つ目。", "particle"], ["そう。", undefined], ["またね！", undefined]]);
  expect(one.summary).toBe("SUMMARY");
  expect(new Date(one.end)).toEqual(new Date(2026, 2, 1, 9));
  expect(two.transcript.map((l: Line) => l.text)).toEqual(["また来たね！"]);
  expect(e.transcript.map((l) => l.text)).toEqual(["また来たね！"]);
});

test("a bad answer for the learner's facts does not stop the partner facts", async () => {
  const profileFile = join(tmp(), "profile.json");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "犬がいるよ。"], (s, body) =>
      "facts" in body.format.properties ? {} : partnerCard(() => [{ text: "Has a dog.", quote: "犬がいるよ。" }])(s, body),
    ),
    model: "x",
    profileFile,
  });
  await e.start();
  await e.say("うん。");
  await e.close();
  expect(texts(profile(profileFile).partnerFacts)).toEqual(["Has a dog."]);
});

test.each([
  ["まお", "normal", 7],
  ["まお", "happy", 71],
  ["まお", "calm", 72],
  ["まお", "sad", 74],
  ["まお", "teasing", 73],
  ["まお", "sleepy", 7], // no such style: the first one
  ["コハク", "happy", 91],
  ["コハク", "calm", 9],
  ["コハク", "sad", 92],
  ["コハク", "teasing", 9],
  ["コハク", "sleepy", 93],
])("%s speaks every sentence of a %s reply with style %i, and the window gets the mood", async (name, mood, id) => {
  const voice = await fakeVoice();
  const shown: Line[][] = [];
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([`[${mood}] そうだね。どうして？`]),
    model: "x",
    voice: { url: voice.url, name },
    onChange: (t) => shown.push(t),
  });
  await e.start();
  voice.close();
  expect(shown.at(-1)).toEqual([{ role: "partner", text: "そうだね。どうして？", mood }]);
  expect(voice.spoken).toEqual(["そうだね。", "どうして？"]);
  expect(voice.calls.filter((c) => c.startsWith("/synthesis"))).toEqual([`/synthesis?speaker=${id}`, `/synthesis?speaker=${id}`]);
});

test("each reply has its own mood, and the model sees its earlier marks, so it keeps writing them", async () => {
  const voice = await fakeVoice();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["[happy] やあ。", "[sad] そうか。", "うん。", "ね。"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  await e.start();
  for (const line of ["あ", "い", "う"]) await e.say(line);
  voice.close();
  expect(voice.calls.filter((c) => c.startsWith("/synthesis"))).toEqual([71, 74, 7, 7].map((id) => `/synthesis?speaker=${id}`));
  const last = requests.filter((r) => r.stream).at(-1)!;
  expect(last.messages.filter((m) => m.role === "assistant").map((m) => m.content)).toEqual(["[happy] やあ。", "[sad] そうか。", "うん。"]);
  expect(last.messages[0].content).toContain("[teasing]");
});

test("each reply sound comes with the mood of its own reply, the first one while the model still writes; a reaction has no mood", async () => {
  let model: ServerResponse | undefined;
  const { e, close, hear, sounds } = await reactingTalk(["[sad] そうか。", (res) => (model = res)]);
  await e.say("あ");
  const turn = hear();
  await vi.waitFor(() => expect(model).toBeDefined());
  model!.write(streamed("[happy] いいね。"));
  await vi.waitFor(() => expect(sounds).toHaveLength(4));
  expect(e.transcript.at(-1)!.role).toBe("user"); // the partner line with its mood is not there yet
  model!.end(streamed("どこ？") + DONE);
  await turn;
  close();
  expect(sounds).toEqual([
    ["こんにちは！", undefined],
    ["そうか。", "sad"],
    [expect.stringMatching(/^(うん|うんうん|へえ)$/), undefined],
    ["いいね。", "happy"],
    ["どこ？", "happy"],
  ]);
});

test("the session summary call gets no mood marks", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["[happy] やあ。", "[sad] そうか。", "Summary."]), model: "x", sessionDir: mkdtempSync(join(tmpdir(), "hanashi-")) });
  await e.start();
  await e.say("あ");
  await e.close();
  const call = requests.find((r) => !r.stream && !r.format && r.messages.length)!;
  expect(call.messages.slice(1).map((m) => m.content)).toEqual(["やあ。", "あ", "そうか。"]);
});

test("the first sentence is spoken as soon as it is complete, also when the mood mark comes in parts", async () => {
  const voice = await fakeVoice();
  let model: ServerResponse | undefined;
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama([(res) => (model = res).write(streamed("[hap"))]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  const reply = e.start();
  await vi.waitFor(() => expect(model).toBeDefined());
  model!.write(streamed("py"));
  model!.write(streamed("] いいね。"));
  await vi.waitFor(() => expect(voice.calls).toContain("/synthesis?speaker=71"));
  expect(voice.spoken).toEqual(["いいね。"]);
  model!.end(streamed("どこ？") + DONE);
  await reply;
  voice.close();
  expect(e.transcript).toEqual([{ role: "partner", text: "いいね。どこ？", mood: "happy" }]);
});

// Each reply comes in parts of 1 to 6 characters, and in one piece.
test.each([
  ["no mark", "いいね。", undefined],
  ["an unknown mood", "[excited] いいね。", undefined],
  ["an empty mark", "[] いいね。", undefined],
  ["a Japanese mood", "[嬉しい] いいね。", undefined],
  ["a Japanese mood in other brackets", "【楽しい】いいね。", undefined],
  ["other letter case and spaces", " [ Happy ]\nいいね。", "happy"],
  ["full-width brackets", "［happy］いいね。", "happy"],
  ["round brackets", "（happy）いいね。", "happy"],
  ["bold", "**[happy]** いいね。", "happy"],
  ["emphasis", "_[happy]_ いいね。", "happy"],
  ["a label", "[mood: happy] いいね。", "happy"],
  ["a label without brackets", "mood: happy\nいいね。", "happy"],
  ["an unknown mood with a label", "Mood: excited\nいいね。", undefined],
  ["JSON", '{"mood": "happy"} いいね。', "happy"],
  ["no brackets", "happy いいね。", "happy"],
  ["no brackets and no space", "happyいいね。", "happy"],
  ["an unknown mood without brackets", "excited いいね。", undefined],
  ["no closing bracket", "[happy いいね。", "happy"],
  ["no opening bracket", "happy] いいね。", "happy"],
  ["no closing bracket, unknown mood", "[excited いいね。", undefined],
  ["no opening bracket, unknown mood", "excited] いいね。", undefined],
  ["double brackets", "[[happy]] いいね。", "happy"],
  ["a tag", "<happy>いいね。", "happy"],
  ["an end mark inside", "[happy!] いいね。", "happy"],
  ["a full-width end mark inside", "[happy！] いいね。", "happy"],
  ["two marks", "[happy][sad] いいね。", "happy"],
  ["two moods in one mark", "[happy/teasing] いいね。", "happy"],
  ["a mark that looks like a link", "[happy](sad) いいね。", "happy"],
  ["the mark again at the end", "[happy] いいね。[happy]", "happy"],
  ["a closing tag", "[happy] いいね。[/happy]", "happy"],
])("a mood mark never reaches the voice or the transcript: %s", async (_name, reply, mood) => {
  for (const size of [1, 2, 3, 4, 5, 6, 99]) {
    const voice = await fakeVoice();
    const e = new TurnEngine({
      ollamaUrl: await fakeOllama([
        (res) => {
          for (let i = 0; i < reply.length; i += size) res.write(streamed(reply.slice(i, i + size)));
          res.end(DONE);
        },
      ]),
      model: "x",
      voice: { url: voice.url, name: "まお" },
    });
    await e.start();
    voice.close();
    server!.close();
    expect(e.transcript, `parts of ${size}`).toEqual([{ role: "partner", text: "いいね。", mood }]);
    expect(voice.spoken, `parts of ${size}`).toEqual(["いいね。"]);
    expect(voice.calls.at(-1)).toBe(`/synthesis?speaker=${mood ? 71 : 7}`);
  }
});

test("a mood mark before a later sentence is removed too, and the first mood counts", async () => {
  const voice = await fakeVoice();
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["[sad] そうか。[calm] 大丈夫？(happy)よし。[excited]ね。"]),
    model: "x",
    voice: { url: voice.url, name: "まお" },
  });
  await e.start();
  voice.close();
  expect(voice.spoken).toEqual(["そうか。", "大丈夫？", "よし。", "ね。"]);
  expect(e.transcript).toEqual([{ role: "partner", text: "そうか。 大丈夫？よし。ね。", mood: "sad" }]);
});

test.each(["[", "[hap", "hap", "[happy", "[happy]"])("a reply that stops inside or right after the mood mark shows only the error: %s", async (reply) => {
  const voice = await fakeVoice();
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([(res) => res.end(streamed(reply))]), model: "x", voice: { url: voice.url, name: "まお" } });
  await e.start();
  voice.close();
  expect(voice.spoken).toEqual([]);
  expect(e.transcript).toEqual([{ role: "error", text: expect.stringMatching(/Ollama/) }]);
});

test.each([
  ["OK、行こう。", "OK、行こう。"],
  ["OK", "OK"],
  ["Tシャツ？", "Tシャツ？"],
  ["iPhone いいね。", "iPhone いいね。"],
  ["Happy birthday！", "Happy birthday！"],
  ["[これ](https://a.jp)いいね。", "これいいね。"],
  ["[OK](https://a.jp)", "OK"],
  ["「いいね」って？", "「いいね」って？"],
  ["[笑]いいね。", "[笑]いいね。"],
])("a reply without a mood mark keeps its first words: %s", async (reply, text) => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama([reply]), model: "x" });
  await e.start();
  expect(e.transcript).toEqual([{ role: "partner", text }]);
});

test("a new voice applies at the next session start, not during a session, also for the reactions", async () => {
  let name = "コハク";
  const voice = await fakeVoice();
  const whisper = await fakeWhisper("元気です。");
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["やあ！", "いいね。", "またね！", "また来たね！"]),
    model: "x",
    voice: () => ({ url: voice.url, name }),
    whisperUrl: whisper.url,
  });
  const used = () => new Set(voice.calls.splice(0).filter((c) => c.startsWith("/synthesis")));
  await e.warmUp();
  await e.start();
  name = "まお";
  await e.hear(new Float32Array(1600));
  await e.end();
  expect(used()).toEqual(new Set(["/synthesis?speaker=9"]));
  voice.spoken.length = 0;
  await e.start();
  await vi.waitFor(() => expect([...voice.spoken].sort()).toEqual(["うん", "うんうん", "へえ", "また来たね！"].sort()));
  await vi.waitFor(() => expect(voice.calls.filter((c) => c.startsWith("/synthesis"))).toHaveLength(4));
  e.cancelSilence();
  voice.close();
  whisper.close();
  expect(used()).toEqual(new Set(["/synthesis?speaker=7"]));
});

test("the voice list has every installed voice, and a preview speaks with the asked voice outside the talk", async () => {
  const voice = await fakeVoice((text) => text);
  const heard: unknown[] = [];
  const e = new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x", voice: { url: voice.url, name: "コハク" }, onAudio: (w) => heard.push(w) });
  expect(await e.voices()).toEqual(["まお", "コハク"]);
  const wav = await e.previewVoice("まお");
  voice.close();
  expect(Buffer.from(wav).toString()).toBe(voice.spoken[0]);
  expect(voice.calls.at(-1)).toBe("/synthesis?speaker=7");
  expect(heard).toEqual([]);
  expect(e.transcript).toEqual([]);
});

test("the voice list fails when AivisSpeech is down", async () => {
  const e = new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x", voice: { url: "http://127.0.0.1:1", name: "コハク" } });
  await expect(e.voices()).rejects.toThrow();
});

// The last message of the last streamed call: after start(), the greeting prompt.
const greetPrompt = () => requests.filter((r) => r.stream).at(-1)!.messages.at(-1)!.content;
const GAP_WORDS = /久しぶり|また来たね|最後に話した/;

test.each([
  [5, "おはよう"],
  [10, "おはよう"],
  [11, "こんにちは"],
  [17, "こんにちは"],
  [18, "こんばんは"],
  [2, "こんばんは"],
])("the first session ever at %i:05 greets with %s, without gap words", async (hour, word) => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やあ！"]), model: "x", sessionDir: tmp(), now: () => new Date(2026, 2, 1, hour, 5) });
  await e.start();
  expect(greetPrompt()).toContain(`${hour}:05`);
  expect(greetPrompt().match(/おはよう|こんにちは|こんばんは/g)).toEqual([word]);
  expect(greetPrompt()).not.toMatch(GAP_WORDS);
});

test("the first question follows up on the last session, else on a fact, else it is general; only what exists is offered", async () => {
  const sessionDir = tmp();
  const profileFile = join(tmp(), "profile.json");
  const greeting = async () => {
    const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やあ！"]), model: "x", sessionDir, profileFile, now: () => new Date(2026, 2, 6, 9) });
    await e.start();
    server!.close();
    return greetPrompt();
  };
  const nothing = await greeting();
  expect(nothing).toMatch(/だれにでも/);
  expect(nothing).not.toMatch(/前回の会話|覚えていること/); // the model would invent a memory
  writeFileSync(profileFile, JSON.stringify({ facts: [{ text: "Has a cat.", quote: "ねこ", sessions: 3 }] }));
  const facts = await greeting();
  expect(facts).toMatch(/覚えていること.*だれにでも/s);
  expect(facts).not.toMatch(/前回の会話/);
  writeFileSync(join(sessionDir, "2026-03-01T00-00-00-000Z.json"), JSON.stringify({ transcript: [], summary: "Exam on 2026-03-03." }));
  const all = await greeting();
  expect(all).toMatch(/前回の会話.*どうだった？.*覚えていること.*だれにでも/s);
  expect(all).toContain("2026-03-06"); // so that the partner knows if a planned day is over
});

// A talk that starts at one time and ends at another, then the greeting of the next session: without a restart, and after one.
async function nextGreetings(start: Date, end: Date, next: Date) {
  const opts = { ollamaUrl: await fakeOllama(["やあ！", "いいね。", "またね！", "SUMMARY", "やあ！", "やあ！"]), model: "x", sessionDir: tmp() };
  let now = start;
  const e = new TurnEngine({ ...opts, now: () => now });
  await e.start();
  await e.say("うん。");
  now = end;
  await e.end();
  now = new Date(next.getTime() - 1000); // a late change of the old session does not move its end
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
  e.note("late error");
  const restarted = new TurnEngine({ ...opts, now: () => next });
  await restarted.start();
  const afterRestart = greetPrompt();
  now = next;
  // The restarted engine made a newer session file. Remove it, so that both greetings follow the same session.
  rmSync(join(opts.sessionDir, `${next.toISOString().replace(/[:.]/g, "-")}.json`));
  await e.start();
  return [greetPrompt(), afterRestart];
}

test("on the same day, the partner says また来たね, also without a restart", async () => {
  for (const p of await nextGreetings(new Date(2026, 2, 1, 9), new Date(2026, 2, 1, 10), new Date(2026, 2, 1, 19))) {
    expect(p).toContain("また来たね");
    expect(p).toContain("「昨日」ではなく「さっき」");
    expect(p).toContain("こんばんは");
    expect(p).not.toContain("久しぶり");
  }
});

test("after 3 days, the partner says 久しぶり, also without a restart", async () => {
  for (const p of await nextGreetings(new Date(2026, 2, 1, 21), new Date(2026, 2, 1, 22), new Date(2026, 2, 4, 9))) {
    expect(p).toContain("久しぶり");
    expect(p).toContain("3日前");
    expect(p).not.toContain("また来たね");
  }
});

test("the gap counts from the end of the last session, not from its start", async () => {
  // Start on day 1, end after midnight on day 2, next session on day 4: 2 days.
  for (const p of await nextGreetings(new Date(2026, 2, 1, 23), new Date(2026, 2, 2, 0, 30), new Date(2026, 2, 4, 9))) {
    expect(p).toContain("2日前");
    expect(p).not.toMatch(/久しぶり|また来たね/);
  }
});

const START = new Date(2026, 2, 1, 23);
const oldFile = (dir: string, session: object | string, savedAt?: Date) => {
  const file = join(dir, `${START.toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, typeof session === "string" ? session : JSON.stringify(session));
  if (savedAt) utimesSync(file, savedAt, savedAt);
};
const TALK = { transcript: [{ role: "partner", text: "やあ！" }], summary: "" };

test.each([
  ["its last save", new Date(2026, 2, 2, 0, 30), "2日前"],
  ["its start, when the file was copied later", undefined, "3日前"],
])("a session file without an end time gives a gap from %s", async (_, savedAt, gap) => {
  const sessionDir = tmp();
  oldFile(sessionDir, TALK, savedAt);
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やあ！"]), model: "x", sessionDir, now: () => new Date(2026, 2, 4, 9) });
  await e.start();
  expect(greetPrompt()).toContain(gap);
});

test.each([
  ["a broken session file", "{"],
  ["a session where the partner never spoke", { transcript: [{ role: "error", text: "Ollama is not reachable" }], summary: "" }],
])("%s gives no gap words", async (_, session) => {
  const sessionDir = tmp();
  oldFile(sessionDir, session);
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やあ！"]), model: "x", sessionDir, now: () => new Date(2026, 2, 4, 9) });
  await e.start();
  expect(greetPrompt()).not.toMatch(GAP_WORDS);
});

test("a session that a crash stopped ends at its last line", async () => {
  const opts = { ollamaUrl: await fakeOllama(["やあ！", "いいね。", "やあ！"]), model: "x", sessionDir: tmp() };
  let now = new Date(2026, 2, 1, 23);
  const e = new TurnEngine({ ...opts, now: () => now });
  await e.start();
  now = new Date(2026, 2, 2, 0, 30);
  await e.say("うん。");
  await new TurnEngine({ ...opts, now: () => new Date(2026, 2, 4, 9) }).start();
  expect(greetPrompt()).toContain("2日前");
});

test("the summary keeps the learner's mood and plans, and knows today's date for them", async () => {
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["やあ！", "がんばって！", "またね！", "SUMMARY"]), model: "x", sessionDir: tmp(), now: () => new Date(2026, 2, 1, 21) });
  await e.start();
  await e.say("明日、試験がある。");
  await e.end();
  const prompt = requests.find((r) => r.messages[0]?.content.startsWith("Summarize"))!.messages[0].content;
  expect(prompt).toMatch(/mood/);
  expect(prompt).toMatch(/plans.*date/);
  expect(prompt).toContain("Today is 2026-03-01");
});

test("a new model applies at the next session start; the old one unloads before the new one loads", async () => {
  let model = "old";
  const e = new TurnEngine({
    ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！", "やあ！", "Hello!"]),
    model: () => model,
  });
  await e.start();
  model = "new";
  await e.say("元気です。");
  await vi.waitFor(() => expect(e.transcript[1].card).toBeDefined());
  await e.end();
  expect(new Set(requests.splice(0).map((r) => r.model))).toEqual(new Set(["old"]));
  await e.start();
  await e.translate(0);
  await e.close();
  expect(requests.map((r) => [r.model, r.keep_alive])).toEqual([["old", 0], ["new", "1h"], ["new", "1h"], ["new", 0]]);
});

test("a new check-in time applies at the next session start, not during a session", async () => {
  let ms = 60_000;
  const e = new TurnEngine({ ollamaUrl: await fakeOllama(["こんにちは！", "いいね。", "またね！", "やあ！", "まだいる？", "ねこは元気？"]), model: "x", silenceMs: () => ms });
  await e.start();
  ms = 50;
  await e.say("元気です。");
  await new Promise((r) => setTimeout(r, 200));
  expect(e.transcript).toHaveLength(3);
  await e.end();
  await e.start();
  await vi.waitFor(() => expect(e.transcript.map((l) => l.text)).toEqual(["やあ！", "まだいる？", "ねこは元気？"]));
});

test("a model that is gone shows at session start which model is missing and what to do", async () => {
  server = createServer((req, res) => {
    req.resume().on("end", () => {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "model 'qwen3.5:4b' not found" }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const e = new TurnEngine({ ollamaUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, model: "qwen3.5:4b" });
  await e.start();
  expect(e.transcript).toEqual([
    { role: "error", text: 'Ollama: the model "qwen3.5:4b" is not installed. Choose another model in Settings, then start a new session.' },
  ]);
});

test("the model list has every model installed in Ollama, and fails when Ollama is down", async () => {
  const paths: string[] = [];
  server = createServer((req, res) => {
    paths.push(`${req.method} ${req.url}`);
    res.end(JSON.stringify({ models: [{ name: "gemma4:e4b", size: 1 }, { name: "qwen3.5:4b", size: 2 }] }));
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const e = new TurnEngine({ ollamaUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, model: "x" });
  expect(await e.models()).toEqual(["gemma4:e4b", "qwen3.5:4b"]);
  expect(paths).toEqual(["GET /api/tags"]);
  await expect(new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x" }).models()).rejects.toThrow();
});
