// 文字だけの処理（採点・講評・音声変化の判定）を Claude API に頼む。
//
// Claude API は音声の入出力に対応していないため、録音の聞き取りとお手本音声は別の AI が受け持つ
// （functions/analyze-shadowing.mjs の stage=audio と functions/reference-audio.mjs）。
//
// 必要な環境変数: ANTHROPIC_API_KEY
// 任意: COACH_MODEL / COACH_EFFORT / COACH_FAST_MODEL

import Anthropic from "@anthropic-ai/sdk";

const API = "https://api.anthropic.com";
// 関数の実行時間の上限（60秒）より前に打ち切り、画面へ「間に合わなかった」と返せるようにする
const TIMEOUT_MS = 50000;
const MAX_TOKENS = 8000;

const env = (key) => (globalThis.Netlify?.env?.get(key) ?? process.env[key] ?? "").trim();

/**
 * 自分で登録した API キー。なければ空文字。
 * キーを登録していないと、Netlify が代わりに AI Gateway（Netlify のクレジットで払う経路）の
 * キーと URL を入れることがある。知らないうちにそちらで課金されないよう、その場合は未登録として扱う。
 */
export function claudeKey() {
  const base = env("ANTHROPIC_BASE_URL").replace(/\/+$/, "");
  return base && base !== API ? "" : env("ANTHROPIC_API_KEY");
}

class ClaudeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // slow / busy / setup / failed
  }
}

/** SDK のエラーを、画面での扱い（やり直すか・何を伝えるか）ごとに分ける。 */
function classify(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "slow";
  if (err instanceof Anthropic.RateLimitError || err?.status === 529) return "busy";
  // 残高不足は 400 で返ることがある
  if (
    err instanceof Anthropic.AuthenticationError ||
    err instanceof Anthropic.PermissionDeniedError ||
    err?.status === 402 ||
    /credit balance/i.test(err?.message ?? "")
  )
    return "setup";
  return "failed";
}

/**
 * JSON スキーマどおりの答えを1つもらう。
 * @param {{system:string, user:string, schema:object, label:string, fast?:boolean}} request
 *   fast: 前回が時間切れだったとき。速いモデルに切り替えて、必ず結果が返るようにする
 */
export async function askClaude({ system, user, schema, label, fast = false }) {
  const model = fast
    ? env("COACH_FAST_MODEL") || "claude-sonnet-5-6"
    : env("COACH_MODEL") || "claude-opus-5-6";
  const effort = env("COACH_EFFORT") || "low";
  // やり直しは画面側がまとめて受け持つ（lib/api.js）。ここで重ねると60秒を超えるため、しない
  const client = new Anthropic({
    apiKey: claudeKey(),
    authToken: null,
    baseURL: API,
    maxRetries: 0,
    timeout: TIMEOUT_MS,
  });
  const startedAt = Date.now();
  let message;
  try {
    message = await client.messages.create({
      model,
      max_tokens: MAX_TOKENS,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { effort, format: { type: "json_schema", schema } },
    });
  } catch (err) {
    throw new ClaudeError(classify(err), `Claude ${label} (${model}): ${err.message}`);
  }
  // 実際の費用と時間を確かめるための記録（英文や録音の内容は残さない）
  console.log(
    `claude ${label}: ${model} effort=${effort} in=${message.usage?.input_tokens} out=${message.usage?.output_tokens} ${((Date.now() - startedAt) / 1000).toFixed(1)}s ${message.stop_reason}`,
  );
  // 途中で終わった答え（拒否・長さの上限・スキーマ不一致）は使わない
  if (message.stop_reason !== "end_turn")
    throw new ClaudeError("failed", `Claude ${label} (${model}): stop_reason=${message.stop_reason}`);
  const text = message.content.findLast((block) => block.type === "text")?.text;
  if (!text) throw new ClaudeError("failed", `Claude ${label} (${model}): 応答が空でした`);
  return JSON.parse(text);
}
