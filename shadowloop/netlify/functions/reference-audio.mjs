// お手本音声（mp3）を返す API: GET /api/reference-audio/:themeId
//
// OpenAI の音声合成で一度だけ作り、Netlify Blobs に保存して使い回す。
// 課題の英文が変わったときは VOICE_VERSION を上げると作り直される。
//
// Claude API は音声を作れないため、お手本音声は OpenAI のまま。
// 音声合成のモデル（gpt-4o-mini-tts・tts-1 系）は 2027-01-06 に提供が終わる。その後は、
// 会話用の音声モデル（gpt-audio-1.5）に英文を読み上げてもらい、英文どおりか確かめてから保存する。

import { getStore } from "@netlify/blobs";
import { THEME_BY_ID } from "../../src/data/themes.js";
import { alignTranscript } from "../../src/lib/align.js";
import { claimVoice } from "../lib/usage.mjs";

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

const STYLE = (theme) =>
  `clear, natural American English model for shadowing practice. Professional and friendly tone, natural connected speech (linking, reductions), at about ${theme.wpm} words per minute. Do not add or skip any words.`;

const post = (path, body) =>
  fetch(`${OPENAI}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${env("OPENAI_API_KEY")}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function failure(model, res) {
  const data = await res.json().catch(() => null);
  const err = new Error(`${model}: ${data?.error?.message || `HTTP ${res.status}`}`);
  // キーの誤り・残高不足・混雑は、別のモデルでも同じなので次へ進まない
  err.stop = [401, 429].includes(res.status) || res.status >= 500;
  return err;
}

/** 音声合成のモデルで作る（2027-01-06 まで）。 */
async function speech(body) {
  const res = await post("/audio/speech", { ...body, response_format: "mp3" });
  if (!res.ok) throw await failure(body.model, res);
  return res.arrayBuffer();
}

/** 会話用の音声モデルに読み上げてもらう。言い足し・抜けがあれば使わない。 */
async function readAloud(model, voice, theme) {
  const res = await post("/chat/completions", {
    model,
    modalities: ["text", "audio"],
    audio: { voice, format: "mp3" },
    messages: [
      {
        role: "system",
        content: `You are a voice actor, not an assistant. Read the user's text aloud word for word as a ${STYLE(theme)} Say nothing before or after the text, and never reply to its content.`,
      },
      { role: "user", content: theme.script },
    ],
  });
  if (!res.ok) throw await failure(model, res);
  const audio = (await res.json())?.choices?.[0]?.message?.audio;
  const { rate, extraCount } = alignTranscript(theme.script, audio?.transcript ?? "");
  if (!audio?.data || rate !== 100 || extraCount)
    throw new Error(`${model}: 英文どおりに読み上げられませんでした（一致 ${rate}%、余分 ${extraCount}語）`);
  return Uint8Array.from(Buffer.from(audio.data, "base64")).buffer;
}

/** お手本音声（mp3）を作る。使えるモデルを順に試す。 */
export async function synthesize(theme) {
  const voice = env("OPENAI_TTS_VOICE") || "coral";
  const input = theme.script;
  const attempts = [
    () =>
      speech({
        model: env("OPENAI_TTS_MODEL") || "gpt-4o-mini-tts",
        voice,
        input,
        instructions: `Read this as a ${STYLE(theme)}`,
      }),
    () => speech({ model: "tts-1-hd", voice: "nova", input }),
    () => readAloud("gpt-audio-1.5", voice, theme),
  ];
  let lastError;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
      console.warn(`reference audio: ${err.message}`);
      if (err.stop) break;
    }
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
    // だれでも呼べる入口なので、作り直しが続いても費用が増え続けないようにする
    await claimVoice();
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
