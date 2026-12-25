import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { synthesize } from "../netlify/functions/reference-audio.mjs";
import { THEME_BY_ID } from "../src/data/themes.js";

const theme = THEME_BY_ID["meeting-alignment"];
let sent;
/** 音声合成のモデルは提供終了、会話用の音声モデルは transcript どおりに読んだ、という想定 */
const afterShutdown = (transcript) => async (url, init) => {
  const body = JSON.parse(init.body);
  sent.push(body);
  if (url.endsWith("/audio/speech"))
    return Response.json({ error: { message: "model not found" } }, { status: 404 });
  return Response.json({
    choices: [{ message: { audio: { data: Buffer.from("mp3!").toString("base64"), transcript } } }],
  });
};

beforeEach(() => {
  sent = [];
  process.env.OPENAI_API_KEY = "test-key";
});

test("音声合成が使えるあいだは、今までのモデルで作る", async () => {
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return new Response("mp3");
  };
  assert.equal((await synthesize(theme)).byteLength, 3);
  assert.deepEqual(sent.map((b) => b.model), ["gpt-4o-mini-tts"]);
});

test("音声合成の提供が終わったら、会話用の音声モデルで作る", async () => {
  globalThis.fetch = afterShutdown(theme.script);
  assert.equal(Buffer.from(await synthesize(theme)).toString(), "mp3!");
  assert.equal(sent.at(-1).model, "gpt-audio-1.5");
  assert.deepEqual(sent.at(-1).audio, { voice: "coral", format: "mp3" });
});

test("英文どおりに読まれていない音声は使わない", async () => {
  for (const wrong of [`Sure! ${theme.script}`, theme.script.replace("the route", "route"), ""]) {
    globalThis.fetch = afterShutdown(wrong);
    await assert.rejects(synthesize(theme), /英文どおり/);
  }
});

test("キーの誤りや混雑のときは、ほかのモデルを試さない", async () => {
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body));
    return Response.json({ error: { message: "quota" } }, { status: 429 });
  };
  await assert.rejects(synthesize(theme), /quota/);
  assert.equal(sent.length, 1);
});
