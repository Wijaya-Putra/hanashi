import { createServer, Server } from "node:http";
import { AddressInfo } from "node:net";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterEach, expect, test } from "vitest";
import { TurnEngine } from "./engine";

let server: Server | undefined;
afterEach(() => server?.close());

// Fake Ollama: replies with a canned line per call.
async function fakeOllama(replies: string[]) {
  let n = 0;
  server = createServer((req, res) => {
    req.resume().on("end", () => {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          message: { role: "assistant", content: replies[n++] },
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

test("a down model service gives a clear error and no crash", async () => {
  const e = new TurnEngine({ ollamaUrl: "http://127.0.0.1:1", model: "x" });
  await e.start();
  expect(e.transcript).toHaveLength(1);
  expect(e.transcript[0].role).toBe("error");
  expect(e.transcript[0].text).toMatch(/Ollama/);
});

// Fake AivisSpeech: VOICEVOX-style /speakers, /audio_query, /synthesis.
async function fakeVoice() {
  const calls: string[] = [];
  const v = createServer((req, res) => {
    const u = new URL(req.url!, "http://x");
    calls.push(`${u.pathname}?speaker=${u.searchParams.get("speaker")}`);
    req.resume().on("end", () => {
      if (u.pathname === "/speakers")
        res.end(
          JSON.stringify([
            { name: "まお", styles: [{ name: "ノーマル", id: 7 }] },
            { name: "コハク", styles: [{ name: "ノーマル", id: 9 }] },
          ]),
        );
      else if (u.pathname === "/audio_query") res.end('{"q":1}');
      else res.end("WAVDATA");
    });
  });
  await new Promise<void>((r) => v.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(v.address() as AddressInfo).port}`,
    calls,
    close: () => v.close(),
  };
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
  expect(e.transcript[1].text).toMatch(/NoSuchVoice.*まお.*コハク.*settings\.json/);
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
