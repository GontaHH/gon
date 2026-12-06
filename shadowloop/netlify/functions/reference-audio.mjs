// お手本音声（mp3）を返す API: GET /api/reference-audio/:themeId
//
// OpenAI の音声合成で一度だけ作り、Netlify Blobs に保存して使い回す。
// 課題の英文が変わったときは VOICE_VERSION を上げると作り直される。

import { getStore } from "@netlify/blobs";
import { THEME_BY_ID } from "../../src/data/themes.js";

const VOICE_VERSION = "v1";
const OPENAI = "https://api.openai.com/v1";

const env = (key) => (globalThis.Netlify?.env?.get(key) ?? process.env[key] ?? "").trim();

const audioResponse = (body) =>
  new Response(body, {
    headers: {
      "content-type": "audio/mpeg",
      "cache-control": "public, max-age=604800",
      "netlify-cdn-cache-control": "public, durable, max-age=31536000, immutable",
    },
  });

async function synthesize(theme) {
  const voice = env("OPENAI_TTS_VOICE") || "coral";
  const attempts = [
    {
      model: env("OPENAI_TTS_MODEL") || "gpt-4o-mini-tts",
      voice,
      input: theme.script,
      instructions: `Read this as a clear, natural American English model for shadowing practice. Professional and friendly tone, natural connected speech (linking, reductions), at about ${theme.wpm} words per minute. Do not add or skip any words.`,
      response_format: "mp3",
    },
    { model: "tts-1-hd", voice: "nova", input: theme.script, response_format: "mp3" },
    { model: "tts-1", voice: "nova", input: theme.script, response_format: "mp3" },
  ];
  let lastError;
  for (const body of attempts) {
    const res = await fetch(`${OPENAI}/audio/speech`, {
      method: "POST",
      headers: { authorization: `Bearer ${env("OPENAI_API_KEY")}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return res.arrayBuffer();
    const data = await res.json().catch(() => null);
    lastError = new Error(`${body.model}: ${data?.error?.message || `HTTP ${res.status}`}`);
    if (![400, 404].includes(res.status)) break;
  }
  throw lastError;
}

export default async (req, context) => {
  const theme = THEME_BY_ID[context.params?.themeId ?? ""];
  if (!theme) return new Response("Not found", { status: 404 });
  const store = getStore("reference-audio");
  const key = `${VOICE_VERSION}/${theme.id}.mp3`;
  try {
    const cached = await store.get(key, { type: "arrayBuffer" });
    if (cached) return audioResponse(cached);
  } catch (err) {
    console.warn(`blobs read failed: ${err.message}`);
  }
  if (!env("OPENAI_API_KEY")) return new Response("Not configured", { status: 500 });
  try {
    const audio = await synthesize(theme);
    await store.set(key, audio).catch((err) => console.warn(`blobs write failed: ${err.message}`));
    return audioResponse(audio);
  } catch (err) {
    console.error(err);
    return new Response("お手本音声を作成できませんでした。", {
      status: 502,
      headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
    });
  }
};

export const config = {
  path: "/api/reference-audio/:themeId",
  method: "GET",
};
