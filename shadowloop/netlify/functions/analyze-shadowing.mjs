// シャドーイング録音の AI 添削 API（/api/analyze-shadowing）
//
// 画面からは 3 段階で呼ばれる（1 回あたりの実行時間を短く保つため）。
//   stage=audio    録音を受け取り、①単語タイムスタンプ付きの文字起こし ②音声を直接聴いた発音メモ を作る（OpenAI）。
//                  結果は署名付きの「チケット」にまとめて返す（サーバーに録音は保存しない）。
//   stage=feedback チケットから、スコア・Good 3件・Development 0〜3件・単語ごとの書き込み・講評を作る（Claude）。
//   stage=sounds   チケットから、5 種類の音声変化（フラップ・連結・弱形・脱落・同化）の評価を作る（Claude）。
//
// Claude API は音声を受け取れないため、録音は OpenAI だけに送り、Claude には文字の材料だけを送る。
//
// 正しい発音のカタカナと、そうなるしくみの解説は AI に書かせない。課題ごとに保存してある
// 固定のデータ（src/data/pronunciation.js）を使い、AI は「どの語句が言えていたか」だけを判定する。
//
// 途中で通信が切れても結果を捨てないように、各段階の結果を jobId ごとに保存する（lib/jobs.mjs）。
// 同じ jobId・同じ段階の再送には、保存済みの結果を返す（実行中なら終わるのを待つ）。
//
// 必要な環境変数: ANTHROPIC_API_KEY（採点） / OPENAI_API_KEY（録音の聞き取り）
// 任意: COACH_MODEL / COACH_EFFORT / COACH_FAST_MODEL / OPENAI_AUDIO_MODEL / OPENAI_TRANSCRIBE_MODEL / TICKET_SECRET

import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { THEME_BY_ID } from "../../src/data/themes.js";
import {
  alignTranscript,
  findPhraseRange,
  normalizeToken,
} from "../../src/lib/align.js";
import { scriptPhrases, soundRange } from "../../src/lib/pronunciation.js";
import { askClaude, claudeKey } from "../lib/claude.mjs";
import { cleanUpJobs, runOnce } from "../lib/jobs.mjs";

const TICKET_TTL_MS = 15 * 60 * 1000;
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const OPENAI = "https://api.openai.com/v1";

const env = (key) =>
  (globalThis.Netlify?.env?.get(key) ?? process.env[key] ?? "").trim();

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

// ---------------------------------------------------------------- チケット（署名付きの途中結果）

function ticketKey() {
  const secret =
    env("TICKET_SECRET") || `shadowloop-ticket:${env("OPENAI_API_KEY")}`;
  return createHash("sha256").update(secret).digest();
}

function signTicket(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", ticketKey())
    .update(body)
    .digest("base64url");
  return `${body}.${sig}`;
}

function readTicket(ticket) {
  const [body, sig] = String(ticket ?? "").split(".");
  if (!body || !sig)
    throw new ApiError(
      400,
      "invalid_ticket",
      "途中結果の形式が正しくありません。もう一度提出してください。",
    );
  const expected = createHmac("sha256", ticketKey()).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new ApiError(
      400,
      "invalid_ticket",
      "途中結果を確認できませんでした。もう一度提出してください。",
    );
  }
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (!payload.exp || Date.now() > payload.exp) {
    throw new ApiError(
      400,
      "expired_ticket",
      "途中結果の有効期限が切れました。もう一度提出してください。",
    );
  }
  return payload;
}

// ---------------------------------------------------------------- OpenAI 呼び出し（音声だけ）

async function openai(path, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${OPENAI}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${env("OPENAI_API_KEY")}`,
        ...(init.headers ?? {}),
      },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(
        data?.error?.message || `OpenAI HTTP ${res.status}`,
      );
      err.status = res.status;
      err.code = data?.error?.code;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** モデルが使えない（提供終了を含む）ための失敗か。 */
const isModelProblem = (err) =>
  err?.status === 404 ||
  err?.status === 410 ||
  err?.code === "unparseable" ||
  err?.code === "model_not_found" ||
  (err?.status === 400 &&
    /model|reasoning|unsupported|not supported|response_format/i.test(
      err.message,
    ));

/** 候補モデルを順に試す（使えないモデルなら次へ）。 */
async function withModels(models, run) {
  let lastError;
  const tried = [];
  for (const model of [...new Set(models.filter(Boolean))]) {
    try {
      return await run(model);
    } catch (err) {
      lastError = err;
      tried.push(`${model}: ${err.message}`);
      if (!isModelProblem(err)) {
        err.message = tried.join(" / ");
        throw err;
      }
      console.warn(`model ${model} unavailable: ${err.message}`);
    }
  }
  if (lastError) lastError.message = tried.join(" / ");
  throw lastError;
}

// 提供終了の予定（OpenAI の廃止表、2026-12-24 確認）:
//   gpt-audio 2027-01-20（後継 gpt-audio-1.5） / whisper-1 2027-02-26（後継 gpt-transcribe）
const audioModels = () => [env("OPENAI_AUDIO_MODEL"), "gpt-audio-1.5", "gpt-audio"];
const transcribeModels = () => [
  env("OPENAI_TRANSCRIBE_MODEL"),
  "whisper-1",
  "gpt-transcribe",
];

// ---------------------------------------------------------------- stage=audio

async function transcribe(audio) {
  return withModels(transcribeModels(), async (model) => {
    const form = new FormData();
    form.set("file", audio, "shadowing.wav");
    form.set("model", model);
    if (model === "whisper-1") {
      // 単語ごとの時刻を返せるのは whisper-1 だけ
      form.set("language", "en");
      form.set("temperature", "0");
      form.set("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "word");
    } else {
      // 時刻がないと、添削画面の「今回の自分」の語句だけの再生は押せなくなる（ほかは動く）
      form.append("languages[]", "en");
      form.set("response_format", "json");
    }
    const data = await openai(
      "/audio/transcriptions",
      { method: "POST", body: form },
      40000,
    );
    const words = (data.words ?? [])
      .filter((w) => w && typeof w.word === "string")
      .map((w) => ({
        word: w.word.trim(),
        start: round2(w.start),
        end: round2(w.end),
      }));
    return { text: String(data.text ?? "").trim(), words };
  });
}

const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

async function listen(audio, theme) {
  const base64 = Buffer.from(await audio.arrayBuffer()).toString("base64");
  const prompt = `あなたは日本人学習者の英語シャドーイングを添削する、経験豊富な発音トレーナーです。
録音は、学習者がお手本音声を聴きながら少し遅れて同じ英文を発話したものです。
お手本の英文:
"""${theme.script}"""

録音を注意深く聴き、実際に聞こえた音を根拠に、次の JSON だけを出力してください（前後に文章を付けない）。
{
  "overall": "全体の印象（日本語・2文以内）",
  "phrases": [
    {"phrase": "英文中の語句をそのまま（2〜6語）", "status": "good|issue|missing",
     "heard": "実際に聞こえた音をカタカナで（聞こえなければ空文字）",
     "note": "日本語で具体的に（どの音がどうなっていたか）"}
  ],
  "prosody": "強勢・リズム・イントネーションの所見（日本語）",
  "fluency": "途切れ・言い直し・遅れの所見（日本語）"
}
phrases は英文の最初から最後まで、意味のまとまりごとに 6〜14 個。良かった所と問題の所の両方を含めてください。
推測で良い評価をしないこと。聞き取れない所は status を missing にしてください。`;
  return withModels(audioModels(), async (model) => {
    const data = await openai(
      "/chat/completions",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          modalities: ["text"],
          messages: [
            {
              role: "system",
              content:
                "You are an English pronunciation trainer. The user message contains the learner's recording as an audio input. Listen to that audio directly and answer only with the requested JSON, in Japanese where text is required. Never ask for the recording again.",
            },
            {
              role: "user",
              content: [
                {
                  type: "input_audio",
                  input_audio: { data: base64, format: "wav" },
                },
                { type: "text", text: `上の音声が学習者の録音です。\n${prompt}` },
              ],
            },
          ],
        }),
      },
      45000,
    );
    const content = String(data?.choices?.[0]?.message?.content ?? "");
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      const err = new Error(
        `発音メモを読み取れませんでした: ${content.slice(0, 160) || JSON.stringify(data?.choices?.[0]?.message ?? {}).slice(0, 160)}`,
      );
      err.code = "unparseable";
      throw err;
    }
    const parsed = JSON.parse(match[0]);
    return {
      overall: String(parsed.overall ?? "").slice(0, 400),
      prosody: String(parsed.prosody ?? "").slice(0, 400),
      fluency: String(parsed.fluency ?? "").slice(0, 400),
      phrases: (Array.isArray(parsed.phrases) ? parsed.phrases : [])
        .slice(0, 16)
        .map((p) => ({
          phrase: String(p.phrase ?? "").slice(0, 120),
          status: ["good", "issue", "missing"].includes(p.status)
            ? p.status
            : "issue",
          heard: String(p.heard ?? "").slice(0, 80),
          note: String(p.note ?? "").slice(0, 200),
        })),
    };
  });
}

function parseJsonField(value, fallback) {
  try {
    return value ? JSON.parse(String(value)) : fallback;
  } catch {
    return fallback;
  }
}

async function stageAudio(form) {
  const theme = THEME_BY_ID[String(form.get("themeId") ?? "")];
  if (!theme)
    throw new ApiError(
      400,
      "unknown_theme",
      "課題が見つかりません。ページを再読み込みしてください。",
    );
  const audio = form.get("audio");
  if (!audio || typeof audio === "string")
    throw new ApiError(400, "no_audio", "録音データが届いていません。");
  if (audio.size > MAX_AUDIO_BYTES)
    throw new ApiError(
      413,
      "audio_too_large",
      "録音が長すぎます。90秒以内で録音してください。",
    );
  if (audio.size < 2000)
    throw new ApiError(
      400,
      "audio_too_small",
      "録音が短すぎます。全文を録音してください。",
    );

  const [heard, listening] = await Promise.allSettled([
    transcribe(audio),
    listen(audio, theme),
  ]);
  if (heard.status === "rejected") throw heard.reason;
  if (listening.status === "rejected")
    console.warn(`listening skipped: ${listening.reason?.message}`);

  const previous = parseJsonField(form.get("previousPoints"), []);
  const payload = {
    v: 2,
    themeId: theme.id,
    attemptNo: Math.max(1, Math.min(99, Number(form.get("attemptNo")) || 1)),
    duration: Number(form.get("duration")) || null,
    acoustic: parseJsonField(form.get("acousticStats"), null),
    transcript: heard.value.text.slice(0, 3000),
    words: heard.value.words.slice(0, 600),
    listening: listening.status === "fulfilled" ? listening.value : null,
    // 失敗時の理由（画面には出さない。原因調査用）
    listeningError:
      listening.status === "rejected"
        ? String(listening.reason?.message ?? listening.reason).slice(0, 300)
        : undefined,
    previous: (Array.isArray(previous) ? previous : [])
      .slice(0, 6)
      .map((p) => ({
        targetText: String(p.targetText ?? "").slice(0, 120),
        label: String(p.label ?? "").slice(0, 60),
        observation: String(p.observation ?? "").slice(0, 200),
      })),
    exp: Date.now() + TICKET_TTL_MS,
  };
  return { ticket: signTicket(payload), expiresAt: payload.exp };
}

// ---------------------------------------------------------------- 共通の材料

function evidence(ticket) {
  const theme = THEME_BY_ID[ticket.themeId];
  const alignment = alignTranscript(
    theme.script,
    ticket.words?.length ? ticket.words : ticket.transcript,
  );
  const missing = alignment.words
    .filter((w) => w.status === "missing")
    .map((w) => w.text);
  const unclear = alignment.words
    .filter((w) => w.status === "unclear")
    .map((w) => `${w.text}→${w.heard || "?"}`);
  const lines = [
    `【お手本の英文】\n${theme.script}`,
    `【和訳】${theme.translation}`,
    `【お手本の速度】約${theme.wpm} wpm、約${theme.duration}秒`,
    `【録音の長さ】${ticket.duration ?? "不明"}秒`,
    `【文字起こし（AIが聞き取った内容）】\n${ticket.transcript || "（聞き取れませんでした）"}`,
    `【英文との突き合わせ】再現率 ${alignment.rate}%（${alignment.words.length}語中 言えた${alignment.counts.ok}・別の音${alignment.counts.unclear}・抜け${alignment.counts.missing}）`,
    `抜けた語: ${missing.join(", ") || "なし"}`,
    `別の音に聞こえた語: ${unclear.join(", ") || "なし"}`,
  ];
  if (ticket.listening) {
    lines.push(
      `【発音トレーナーが録音を直接聴いたメモ】\n全体: ${ticket.listening.overall}\n抑揚: ${ticket.listening.prosody}\n流暢さ: ${ticket.listening.fluency}\n` +
        ticket.listening.phrases
          .map(
            (p) =>
              `- "${p.phrase}" [${p.status}] 聞こえた音: ${p.heard || "-"} / ${p.note}`,
          )
          .join("\n"),
    );
  } else {
    lines.push(
      "【録音を直接聴いたメモ】なし（文字起こしと突き合わせ結果だけで判断してください。発音の細部は断定しすぎないこと）",
    );
  }
  if (ticket.acoustic) {
    lines.push(
      `【音量の統計】平均レベル ${ticket.acoustic.averageLevel}、発話している割合 ${ticket.acoustic.activeSpeechRatio}、抑揚の幅 ${ticket.acoustic.levelVariation}`,
    );
  }
  if (ticket.previous?.length) {
    lines.push(
      `【前回の改善ポイント（今回直せたかを必ず判定）】\n` +
        ticket.previous
          .map((p) => `- "${p.targetText}"（${p.label}）: ${p.observation}`)
          .join("\n"),
    );
  }
  const phrases = scriptPhrases(theme.script);
  lines.push(
    `【語句の一覧（番号: 英語 [正しい発音] 起きる音声変化）】\n` +
      phrases
        .map(
          (p) =>
            `${p.id}: ${p.targetText} [${p.katakana}] ${p.sounds.map((s) => `${s.feature}(${s.targetText})`).join(", ")}`,
        )
        .join("\n"),
  );
  lines.push(
    `【今回は ${ticket.attemptNo} 回目の提出（同じ英文を4回繰り返して仕上げる学習）】`,
  );
  return { theme, alignment, phrases, text: lines.join("\n\n") };
}

const COACH_RULES = `あなたはプロの英語シャドーイング・トレーナーです。日本人の社会人学習者の録音を、毎回ていねいに添削します。
正しい発音のカタカナと、そうなるしくみの解説は、語句ごとに決まったものが画面に表示されます。あなたが書く必要はありません。
あなたの仕事は、【語句の一覧】のどの語句が言えていて、どの語句がまだかを、根拠をもとに選ぶことです。
添削の方針:
- 語句は必ず【語句の一覧】の番号（phraseId）で選ぶ。
- 根拠のある指摘だけをする。文字起こし・突き合わせ結果・録音メモに表れていない問題をでっち上げない。
- 改善ポイント（IMPROVE）は 0〜3 件。根拠がある語句からだけ選ぶ。根拠とは「録音を直接聴いたメモで issue / missing になっている語句」か「突き合わせで抜けた語・別の音に聞こえた語」のこと。根拠がなければ件数を埋めるために作らない（0件でもよい）。
- 改善ポイントは「次の1回で直せること」を優先して選ぶ。
- 前回の改善ポイントを今回直せていたら、その語句を GOOD に選ぶ。
- 日本語は丁寧で前向きに書く。
- カタカナの発音は、どの項目にも書かない（正しい発音は画面が表示するため。聞こえた音のカタカナも書かない）。`;

// ---------------------------------------------------------------- stage=feedback

const CATEGORIES = [
  "stress",
  "linking",
  "reduction",
  "rhythm",
  "segmental",
  "completeness",
];

const phraseId = {
  type: "integer",
  description: "【語句の一覧】の番号",
};

const feedbackItem = {
  type: "object",
  additionalProperties: false,
  required: ["type", "phraseId", "category", "label", "observation"],
  properties: {
    type: { type: "string", enum: ["GOOD", "IMPROVE"] },
    phraseId,
    category: { type: "string", enum: CATEGORIES },
    label: {
      type: "string",
      description: "12字以内の見出し（例: 句内の連結）",
    },
    observation: {
      type: "string",
      description:
        "録音で何が起きていたか（日本語・1文。次回の判定に使う記録で、カタカナの発音は書かない）",
    },
  },
};

const FEEDBACK_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "scores",
    "coachComment",
    "nextFocus",
    "feedback",
    "wordMarks",
    "previousResults",
  ],
  properties: {
    scores: {
      type: "object",
      additionalProperties: false,
      required: ["accuracy", "fluency", "completeness", "prosody"],
      properties: {
        accuracy: { type: "integer", description: "発音精度 0-100" },
        fluency: {
          type: "integer",
          description: "流暢さ（途切れ・遅れの少なさ）0-100",
        },
        completeness: {
          type: "integer",
          description: "完全性（抜けの少なさ）0-100。再現率を基準にする",
        },
        prosody: { type: "integer", description: "抑揚・リズム 0-100" },
      },
    },
    coachComment: {
      type: "string",
      description:
        "トレーナーからの講評。日本語・敬語で温かく3〜4文。「本日も学習お疲れ様でした✨」のようなねぎらいで始め、今回の全体像（前回からの変化があれば必ず触れる）→励まし の順。絵文字は2〜3個まで（✨🎉😊など）。最後の「以下、〜の添削です。」は画面側で付けるので書かない。",
    },
    nextFocus: {
      type: "object",
      additionalProperties: false,
      required: ["phraseId", "label"],
      properties: {
        phraseId: { ...phraseId, description: "次回いちばん意識してほしい語句の番号" },
        label: { type: "string", description: "日本語で12字以内の見出し（例: 句内の連結）" },
      },
    },
    feedback: {
      type: "array",
      description:
        "GOOD を3件、IMPROVE を0〜3件（この順）。IMPROVE は根拠（録音メモの issue/missing、抜け・別の音に聞こえた語）がある語句だけ。重複した語句を選ばない。",
      items: feedbackItem,
    },
    wordMarks: {
      type: "array",
      description:
        "スクリプトへの書き込み。発音が崩れていた・弱すぎた・強勢やリズムがずれていた語句を最大12件。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["targetText", "issue", "note"],
        properties: {
          targetText: {
            type: "string",
            description: "英文の語句をそのまま（1〜4語）",
          },
          issue: {
            type: "string",
            enum: ["unclear", "missing", "stress", "rhythm"],
          },
          note: {
            type: "string",
            description: "その語句への短い書き込み（日本語・40字以内。カタカナの発音は書かない）",
          },
        },
      },
    },
    previousResults: {
      type: "array",
      description: "前回の改善ポイントそれぞれについて、今回直せていたか",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["targetText", "result", "comment"],
        properties: {
          targetText: { type: "string" },
          result: {
            type: "string",
            enum: ["improved", "continued", "uncertain"],
          },
          comment: { type: "string", description: "日本語・40字以内" },
        },
      },
    },
  },
};

const clampScore = (n) =>
  Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

const GOOD_COUNT = 3;

async function stageFeedback(ticket, fast) {
  const { theme, alignment, phrases, text } = evidence(ticket);
  const result = await askClaude({
    system: COACH_RULES,
    user: `${text}\n\n上の材料をもとに、添削結果を JSON で作成してください。completeness は再現率（${alignment.rate}%）から大きく外れないこと。`,
    schema: FEEDBACK_SCHEMA,
    label: "feedback",
    fast,
  });

  const phraseOf = (id) => phrases.find((p) => p.id === id);
  const used = new Set();
  const pick = (type, limit) => {
    const items = [];
    result.feedback.forEach((item) => {
      const phrase = phraseOf(item.phraseId);
      if (item.type !== type || !phrase || used.has(phrase.id) || items.length >= limit) return;
      const evidence = phraseEvidence(theme.script, alignment, ticket.listening, phrase);
      if (type === "IMPROVE" && !evidence.problem) return;
      used.add(phrase.id);
      items.push({
        type,
        targetText: phrase.targetText,
        category: item.category,
        label: item.label,
        observation: item.observation,
        ...(type === "IMPROVE" ? { finding: evidence.finding } : {}),
      });
    });
    return items;
  };
  // 同じ語句が両方に入っていたら、根拠を点検した改善ポイントを優先する
  const improves = pick("IMPROVE", 3);
  const goods = pick("GOOD", GOOD_COUNT);
  // AI の選んだ GOOD が足りないときは、問題なく聞き取れた語句で補う（提出をやり直させない）
  phrases
    .filter((p) => !used.has(p.id) && !phraseEvidence(theme.script, alignment, ticket.listening, p).problem)
    .sort((a, b) => b.sounds.length - a.sounds.length || a.id - b.id)
    .slice(0, GOOD_COUNT - goods.length)
    .forEach((phrase) =>
      goods.push({
        type: "GOOD",
        targetText: phrase.targetText,
        category: phrase.features[0] === "reduction" ? "reduction" : phrase.features[0] === "rhythm" ? "rhythm" : "linking",
        label: "聞き取れた語句",
        observation: "お手本どおりに聞き取れました。",
      }),
    );

  const inScript = (phrase) =>
    theme.script.toLowerCase().includes(String(phrase).toLowerCase().trim());
  const next = phraseOf(result.nextFocus?.phraseId) ?? phrases.find((p) => p.targetText === improves[0]?.targetText);
  return {
    assessment: {
      scores: {
        accuracy: clampScore(result.scores.accuracy),
        fluency: clampScore(result.scores.fluency),
        completeness: clampScore(result.scores.completeness),
        prosody: clampScore(result.scores.prosody),
      },
      feedback: [...goods, ...improves],
      transcript: ticket.transcript,
      words: ticket.words,
      coachComment: result.coachComment,
      nextFocus: next
        ? { targetText: next.targetText, label: result.nextFocus?.label ?? "", tip: next.focus }
        : null,
      wordMarks: result.wordMarks
        .filter((m) => inScript(m.targetText))
        .slice(0, 12),
      previousResults: result.previousResults,
    },
  };
}

// ---------------------------------------------------------------- 改善ポイントの点検

const tokensOf = (text) =>
  String(text ?? "")
    .split(/\s+/)
    .map(normalizeToken)
    .filter(Boolean);

/** 2つの語句が英文の中で重なるか（位置が分からなければ共通の語で判断）。 */
function overlaps(script, a, b) {
  const ra = findPhraseRange(script, a);
  const rb = findPhraseRange(script, b);
  if (ra && rb) return ra.start <= rb.end && rb.start <= ra.end;
  const set = new Set(tokensOf(b));
  return tokensOf(a).some((token) => set.has(token));
}

/**
 * 語句に「発音の問題があった」という根拠があるか。
 * 根拠: 突き合わせで抜け・別の音、または録音を直接聴いたメモで issue / missing。
 * finding は学習者に見せる一言（どの語が課題だったかだけ。聞こえた音は書かない）。
 */
export function phraseEvidence(script, alignment, listening, phrase) {
  const words = alignment.words.slice(phrase.start, phrase.end + 1);
  const named = (status) =>
    words.filter((w) => w.status === status).map((w) => w.text.replace(/[.,?!;:]+$/, ""));
  const missing = named("missing");
  const unclear = named("unclear");
  const issues = (listening?.phrases ?? []).filter(
    (p) => p.status !== "good" && overlaps(script, phrase.targetText, p.phrase),
  );
  const finding = [
    missing.length && `${missing.join("・")} が聞き取れませんでした。`,
    unclear.length && `${unclear.join("・")} が別の語に聞こえました。`,
  ]
    .filter(Boolean)
    .join("");
  return {
    problem: missing.length > 0 || unclear.length > 0 || issues.length > 0,
    finding: finding || "音のつながりか強弱が、お手本と少し違いました。",
  };
}

// ---------------------------------------------------------------- stage=sounds

const SOUND_FEATURES = [
  "flap",
  "linking",
  "reduction",
  "elision",
  "assimilation",
];

const SOUNDS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["soundChecks", "soundMarks"],
  properties: {
    soundChecks: {
      type: "array",
      description:
        "flap, linking, reduction, elision, assimilation の順に必ず5件",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["feature", "status", "phraseId", "observation"],
        properties: {
          feature: { type: "string", enum: SOUND_FEATURES },
          status: {
            type: "string",
            enum: ["good", "improve", "uncertain", "not_applicable"],
          },
          phraseId: {
            ...phraseId,
            description: "代表的な語句の番号（その音声変化が一覧に書かれている語句から選ぶ。なければ -1）",
          },
          observation: {
            type: "string",
            description: "録音でどうだったか（日本語・1文。カタカナの発音は書かない）",
          },
        },
      },
    },
    soundMarks: {
      type: "array",
      description:
        "一覧に書かれている音声変化のうち、できていたか(good)・できていなかったか(improve)を判定できた箇所を最大16件。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["phraseId", "feature", "status"],
        properties: {
          phraseId,
          feature: { type: "string", enum: SOUND_FEATURES },
          status: { type: "string", enum: ["good", "improve", "uncertain"] },
        },
      },
    },
  },
};

async function stageSounds(ticket, fast) {
  const { theme, phrases, text } = evidence(ticket);
  const result = await askClaude({
    system: `${COACH_RULES}\n今回は音声変化（connected speech）の評価だけを担当します。
- flap: t/d が母音に挟まれてラ行のように弾ける
- linking: 子音で終わる語と母音で始まる語がつながる
- reduction: 機能語が弱く短くなる
- elision: 音が脱落する・破裂させない
- assimilation: 隣の音に影響されて変わる
どの語句でどの音声変化が起きるかは【語句の一覧】に書いてあります。一覧に該当がなければ not_applicable、録音から判断できなければ uncertain にしてください。`,
    user: `${text}\n\n5種類の音声変化を評価してください。`,
    schema: SOUNDS_SCHEMA,
    label: "sounds",
    fast,
  });
  const soundsIn = (id, feature) =>
    phrases.find((p) => p.id === id)?.sounds.filter((s) => s.feature === feature) ?? [];
  const byFeature = new Map(result.soundChecks.map((c) => [c.feature, c]));
  const soundChecks = SOUND_FEATURES.map((feature) => {
    const places = phrases.filter((p) => p.features.includes(feature));
    if (!places.length)
      return { feature, status: "not_applicable", targetText: "", observation: "", explanation: "" };
    const check = byFeature.get(feature);
    const place = places.find((p) => p.id === check?.phraseId) ?? places[0];
    const chosen = place.id === check?.phraseId && check.status !== "not_applicable";
    return {
      feature,
      status: chosen ? check.status : "uncertain",
      targetText: place.targetText,
      observation: chosen ? check.observation : "判断できませんでした。",
      // しくみの解説は固定（画面では、保存済みの最新のデータから出す）
      explanation: soundsIn(place.id, feature)
        .map((s) => s.text)
        .join(""),
    };
  });
  return {
    soundChecks,
    soundMarks: result.soundMarks
      .flatMap((m) =>
        soundsIn(m.phraseId, m.feature)
          .slice(0, 1)
          .map((s) => ({
            targetText: s.targetText.split(" / ")[0],
            ...soundRange(theme.script, phrases.find((p) => p.id === m.phraseId), s),
            feature: m.feature,
            status: m.status,
          })),
      )
      .slice(0, 16),
  };
}

// ---------------------------------------------------------------- 入口

export default async (req, context) => {
  const requestId = randomUUID().slice(0, 8);
  if (req.method !== "POST")
    return json(
      {
        error: {
          code: "method_not_allowed",
          message: "POST で送信してください。",
        },
      },
      405,
    );
  // 録音の聞き取りだけ済ませて採点で止まる（費用だけかかる）ことがないよう、最初に両方を確かめる
  const missingKey = !claudeKey()
    ? "ANTHROPIC_API_KEY"
    : !env("OPENAI_API_KEY")
      ? "OPENAI_API_KEY"
      : "";
  if (missingKey) {
    return json(
      {
        error: {
          code: "not_configured",
          message: `AI解析の設定（${missingKey}）がありません。`,
          requestId,
        },
      },
      500,
    );
  }
  let form;
  try {
    form = await req.formData();
  } catch {
    return json(
      { error: { code: "bad_request", message: "送信内容を読み取れませんでした。", requestId } },
      400,
    );
  }
  // 応答の最初の1バイトまで30秒を超えると途中の経路で切られるため、
  // 処理中は空白を少しずつ送り続け、最後に JSON を送る（先頭の空白は JSON として問題ない）。
  const stage = String(form.get("stage") ?? "");
  const work = runOnce(form.get("jobId"), stage, () => runStage(stage, form, requestId));
  // 途中で画面側の通信が切れても、最後まで処理して結果を保存する
  context?.waitUntil?.(work.catch(() => undefined));
  if (stage === "audio") context?.waitUntil?.(cleanUpJobs());
  return streamJson(work);
};

async function runStage(stage, form, requestId) {
  try {
    const fast = form.get("fast") === "1"; // 前回が時間切れだったときの取り直し
    if (stage === "audio") return await stageAudio(form);
    if (stage === "feedback")
      return await stageFeedback(readTicket(form.get("ticket")), fast);
    if (stage === "sounds")
      return await stageSounds(readTicket(form.get("ticket")), fast);
    throw new ApiError(400, "unknown_stage", "解析の段階が正しくありません。");
  } catch (err) {
    if (err instanceof ApiError)
      return { error: { code: err.code, message: err.message, requestId } };
    console.error(`[${requestId}]`, err);
    if (err?.code === "setup")
      return {
        error: {
          code: "not_configured",
          message:
            "採点のAI（Claude）を使えませんでした。APIキーが正しいか、残高があるかを確認してください。",
          requestId,
        },
      };
    const busy = err?.status === 429 || err?.code === "busy";
    const slow = err?.code === "slow";
    return {
      error: {
        code: busy ? "ai_busy" : slow ? "ai_slow" : "ai_failed",
        message: busy
          ? "AIが混み合っています。1分ほど待って、同じ録音を再提出してください。"
          : slow || err?.name === "AbortError"
            ? "AIの応答が時間内に返りませんでした。同じ録音を再提出してください。"
            : "AI解析で問題が発生しました。同じ録音を再提出してください。",
        requestId,
      },
    };
  }
}

function streamJson(promise) {
  const encoder = new TextEncoder();
  let timer;
  let closed = false; // 画面側の通信が切れたあとは書き込まない
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(" "));
      timer = setInterval(() => controller.enqueue(encoder.encode(" ")), 5000);
      promise.then((payload) => {
        clearInterval(timer);
        if (closed) return;
        controller.enqueue(encoder.encode(JSON.stringify(payload)));
        controller.close();
      });
    },
    cancel() {
      closed = true;
      clearInterval(timer);
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export const config = {
  path: "/api/analyze-shadowing",
  method: "POST",
  rateLimit: { windowLimit: 12, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
