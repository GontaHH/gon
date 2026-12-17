// シャドーイング録音の AI 添削 API（/api/analyze-shadowing）
//
// 画面からは 3 段階で呼ばれる（1 回あたりの実行時間を短く保つため）。
//   stage=audio    録音を受け取り、①単語タイムスタンプ付きの文字起こし ②音声を直接聴いた発音メモ を作る。
//                  結果は署名付きの「チケット」にまとめて返す（サーバーに録音は保存しない）。
//   stage=feedback チケットから、スコア・Good 3件・Development 3件・単語ごとの書き込み・講評を作る。
//   stage=sounds   チケットから、5 種類の音声変化（フラップ・連結・弱形・脱落・同化）の評価と書き込みを作る。
//
// 必要な環境変数: OPENAI_API_KEY
// 任意: OPENAI_TEXT_MODEL / OPENAI_AUDIO_MODEL / OPENAI_TRANSCRIBE_MODEL / TICKET_SECRET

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
import {
  dropSameSoundLead,
  goodComment,
  isSameSound,
} from "../../src/lib/comment.js";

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

// ---------------------------------------------------------------- OpenAI 呼び出し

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

const isModelProblem = (err) =>
  err?.status === 404 ||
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

const textModels = () => [
  env("OPENAI_TEXT_MODEL"),
  "gpt-5-mini",
  "gpt-4.1-mini",
  "gpt-4o-mini",
];
const audioModels = () => [
  env("OPENAI_AUDIO_MODEL"),
  "gpt-audio",
  "gpt-4o-audio-preview",
];

async function structured({
  system,
  user,
  schemaName,
  schema,
  timeoutMs = 50000,
}) {
  return withModels(textModels(), async (model) => {
    const body = {
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name: schemaName, strict: true, schema },
      },
    };
    if (/^(gpt-5|o\d)/.test(model)) body.reasoning_effort = "low";
    else body.temperature = 0.3;
    const data = await openai(
      "/chat/completions",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      timeoutMs,
    );
    const content = data?.choices?.[0]?.message?.content;
    if (!content) throw new Error("AI の応答が空でした。");
    return JSON.parse(content);
  });
}

// ---------------------------------------------------------------- stage=audio

async function transcribe(audio) {
  const form = new FormData();
  form.set("file", audio, "shadowing.wav");
  form.set("model", env("OPENAI_TRANSCRIBE_MODEL") || "whisper-1");
  form.set("language", "en");
  form.set("temperature", "0");
  form.set("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");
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
  lines.push(
    `【今回は ${ticket.attemptNo} 回目の提出（同じ英文を4回繰り返して仕上げる学習）】`,
  );
  return { theme, alignment, text: lines.join("\n\n") };
}

const COACH_RULES = `あなたはプロの英語シャドーイング・トレーナーです。日本人の社会人学習者の録音を、毎回ていねいに添削します。
添削の方針:
- 根拠のある指摘だけをする。文字起こし・突き合わせ結果・録音メモに表れていない問題をでっち上げない。
- targetText は必ずお手本の英文に含まれる語句を、大文字小文字以外そのまま書き写す（指摘の中心になる1〜3語に絞る）。
- 日本語は丁寧で前向きに。抽象的な言葉（「もっと自然に」等）で終わらせず、口・舌・息・強弱・つなぎ方まで具体的に書く。
- カタカナは「目安」として、英語らしい音の崩れ（連結・脱落など）を反映して書く（例: get it out → ゲリラウ）。
- pronunciationGuide.katakana と wordMarks の katakana は、targetText の一部ではなく全体の読みを、連結・弱形・フラップを反映したカタカナだけで書く（例: That he → ダリ）。
- 改善ポイント（IMPROVE）は 0〜3 件。根拠がある語句からだけ選ぶ。根拠とは「録音を直接聴いたメモで issue / missing になっている語句」か「突き合わせで抜けた語・別の音に聞こえた語」のこと。根拠がなければ件数を埋めるために作らない（0件でもよい）。
- 録音で聞こえた音が正しい発音と同じ（または、ほぼ同じ）なら、それは改善ポイントではない。IMPROVE にしない。
- 改善ポイントは「次の1回で直せること」を優先して選ぶ。
- 前回の改善ポイントを今回直せていたら、それを GOOD に選び、comment の最後を「改善ポイントクリアです。」で結ぶ。

comment（学習者に見せる添削文）の書き方:
- 敬語でやわらかく書く。音の変化の名前（フラップT・連結・弱形・脱落・同化など）と、カタカナの目安を [ ] で示す。
- [ ] の中はカタカナだけで書く（英語のつづりや発音記号は入れない。母音のない子音だけは小文字の英字で示してよい 例: [ウdステッ]）。
- 正しい発音（pronunciationGuide.katakana）は画面で該当の英語の直下に [ ] で表示されるので、comment の [正しい発音] と同じ表記にそろえる。
- IMPROVE は必ず次の3文の順で書く（2〜3文）:
  1. あなたの発音: 「あなたは[録音で聞こえた音のカタカナ]のように発音しています。」（pronunciationGuide.heardKatakana と同じ表記）
  2. 正しい発音: 「そうではなく、正しくは[目指す音のカタカナ]です。」（pronunciationGuide.katakana と同じ表記）
  3. 理由: 「〜ためです。」の形で、なぜその音になるのかを、起きている音声変化の名前としくみで説明する。
     例: フラップT（t が母音にはさまれ、舌で軽くはじくラ行のような音になる）、連結（子音で終わる語と母音で始まる語がつながる）、脱落（同じ・似た子音が続くと前の音が消える）、弱形（機能語が弱く短くなる）、同化（隣の音に引っぱられて別の音になる）。
     音声変化ではなく母音・子音の音そのもの、強勢やリズムの問題なら、口・舌・息・強弱で何が違うかを理由として書く。
- 1 の [聞こえた音] は、録音メモの「聞こえた音」か、文字起こしで聞こえた語から書く。材料がなければ 1 を省き、「正しくは[〜]です。」→ 理由 の順で書く（聞こえた音をでっち上げない。正しい発音を書き写さない）。
- 3 の理由は「聞こえた音」と「正しい音」の違いそのものを説明する。英文にその条件がない音声変化を挙げない（例: t/d が母音にはさまれていない語句をフラップTと言わない、1語だけの語句を連結と言わない）。
- IMPROVE の例:
  「あなたは[ゲットイット]のように発音しています。そうではなく、正しくは[ゲリッ]です。get の t が母音にはさまれてラ行のように軽くはじくフラップTになり、さらに it とつながる連結が起きるためです。」
  「あなたは[サウンディング]のように発音しています。そうではなく、正しくは[サウンディン]です。語末の g は息を止めるだけでほとんど聞こえなくなる脱落が起きるためです。」
- GOOD も正しい発音を示す（2回目以降、うまく言えた音を確認してから話せるようにするため）。必ず次の順で2〜3文:
  1. 正しい発音: 「正しい発音は[目指す音のカタカナ]です。」（pronunciationGuide.katakana と同じ表記）
  2. 理由: 「〜ためです。」の形で、その音になるしくみ（音声変化の名前としくみ、または口・舌・息・強弱）
  3. できていたこと: 「今回はそのように発音できていらっしゃいました。」（前回の改善ポイントをクリアしたときは、その後に「改善ポイントクリアです。」）
  例: 「正しい発音は[ダリ]です。he の h が弱く消え、that の t が母音にはさまれてフラップTになるためです。今回はそのように発音できていらっしゃいました。」
- pronunciationGuide.explanation には、comment の理由（3）と同じ内容を、しくみが分かるように1〜2文で書く。`;

// ---------------------------------------------------------------- stage=feedback

const FEATURES = [
  "flap",
  "linking",
  "reduction",
  "elision",
  "assimilation",
  "stress",
  "vowel",
  "consonant",
  "rhythm",
  "intonation",
];
const CATEGORIES = [
  "stress",
  "linking",
  "reduction",
  "rhythm",
  "segmental",
  "completeness",
];

const feedbackItem = {
  type: "object",
  additionalProperties: false,
  required: [
    "type",
    "targetText",
    "category",
    "label",
    "comment",
    "observation",
    "action",
    "drill",
    "pronunciationGuide",
  ],
  properties: {
    type: { type: "string", enum: ["GOOD", "IMPROVE"] },
    targetText: { type: "string" },
    category: { type: "string", enum: CATEGORIES },
    label: {
      type: "string",
      description: "12字以内の見出し（例: 句内の連結）",
    },
    comment: {
      type: "string",
      description:
        "学習者に見せる添削文（日本語・敬語・カタカナ目安を [ ] で示す）。IMPROVE は「あなたは[聞こえた音]のように発音しています。→ そうではなく、正しくは[目指す音]です。→ 〜ためです（フラップT・連結・脱落・弱形・同化などの理由）」の順。GOOD は「正しい発音は[目指す音]です。→ 〜ためです。→ 今回はそのように発音できていらっしゃいました。」の順",
    },
    observation: {
      type: "string",
      description: "録音で何が起きていたか（日本語・2文以内）",
    },
    action: {
      type: "string",
      description: "次にどう発音するか（日本語・具体的に）",
    },
    drill: {
      type: "string",
      description:
        "5〜10秒でできる練習（例: sharing risk をゆっくり2回 → 通常速度で3回）",
    },
    pronunciationGuide: {
      type: "object",
      additionalProperties: false,
      required: ["katakana", "heardKatakana", "features", "explanation"],
      properties: {
        katakana: {
          type: "string",
          description:
            "targetText 全体の読み。目指す音を、連結・弱形・フラップを反映したカタカナで（例: That he → ダリ）",
        },
        heardKatakana: {
          type: "string",
          description: "録音で聞こえた学習者の発音のカタカナ（comment の「あなたは[〜]」と同じ）。録音メモの「聞こえた音」か文字起こしをもとに書き、材料がなければ空文字。正しい発音（katakana）を書き写さない",
        },
        features: { type: "array", items: { type: "string", enum: FEATURES } },
        explanation: {
          type: "string",
          description: "なぜその発音になるのかの理由。起きている音声変化の名前（フラップT・連結・脱落・弱形・同化など）としくみ（日本語・1〜2文）",
        },
      },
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
      required: ["targetText", "label", "tip"],
      properties: {
        targetText: {
          type: "string",
          description: "次回いちばん意識してほしい語句（英文からそのまま）",
        },
        label: { type: "string", description: "日本語で12字以内の見出し（例: 句内の連結）" },
        tip: {
          type: "string",
          description: "練習中に思い出す一言（日本語・40字以内）",
        },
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
        required: ["targetText", "issue", "note", "katakana"],
        properties: {
          targetText: {
            type: "string",
            description: "英文の語句をそのまま（1〜4語）",
          },
          katakana: {
            type: "string",
            description:
              "targetText 全体の読み。連結・弱形・フラップを反映したカタカナだけで（例: That he → ダリ）",
          },
          issue: {
            type: "string",
            enum: ["unclear", "missing", "stress", "rhythm"],
          },
          note: {
            type: "string",
            description: "その語句への短い書き込み（日本語・40字以内）",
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

async function stageFeedback(ticket) {
  const { theme, alignment, text } = evidence(ticket);
  const result = await structured({
    system: COACH_RULES,
    user: `${text}\n\n上の材料をもとに、添削結果を JSON で作成してください。completeness は再現率（${alignment.rate}%）から大きく外れないこと。`,
    schemaName: "shadowing_feedback",
    schema: FEEDBACK_SCHEMA,
  });

  const goods = result.feedback
    .filter((f) => f.type === "GOOD")
    .slice(0, 3)
    .map((f) => ({
      ...f,
      comment: goodComment(f.comment, f.pronunciationGuide?.katakana),
    }));
  const improves = result.feedback
    .filter((f) => f.type === "IMPROVE")
    .map((item) => vetImprove(item, theme.script, alignment, ticket.listening))
    .filter(Boolean)
    .slice(0, 3);
  if (goods.length < 3) {
    throw new ApiError(
      502,
      "incomplete_feedback",
      "添削結果が揃いませんでした。同じ録音を再提出してください。",
    );
  }
  const inScript = (phrase) =>
    theme.script.toLowerCase().includes(String(phrase).toLowerCase().trim());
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
      nextFocus: result.nextFocus,
      wordMarks: result.wordMarks
        .filter((m) => inScript(m.targetText))
        .slice(0, 12)
        .map((m) => ({
          ...m,
          katakana: typeof m.katakana === "string" ? m.katakana.trim() : "",
        })),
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
 * 語句に「発音の問題があった」という根拠と、「聞こえた音」の材料があるか。
 * 根拠: 突き合わせで抜け・別の音、または録音を直接聴いたメモで issue / missing。
 */
export function phraseEvidence(script, alignment, listening, targetText) {
  const range = findPhraseRange(script, targetText);
  const words = range ? alignment.words.slice(range.start, range.end + 1) : [];
  const flagged = words.filter((w) => w.status !== "ok");
  const notes = (listening?.phrases ?? []).filter((p) =>
    overlaps(script, targetText, p.phrase),
  );
  const issues = notes.filter((p) => p.status !== "good");
  return {
    problem: flagged.length > 0 || issues.length > 0,
    heardSource:
      notes.some((p) => p.heard) || words.some((w) => w.status === "unclear"),
  };
}

const FLAP = /フラップ/;
const LINKING = /連結/;

/** 理由に挙げた音声変化が、その語句で起こりうるか（起こりえないなら根拠のない説明）。 */
export function reasonFits(targetText, text) {
  const words = tokensOf(targetText);
  // フラップT: t / d の前後に母音（つづり上）があること
  if (FLAP.test(text) && !/[aeiouy][rl]?['\s]*[td]+['\s]*(?:h?[aeiouy]|le?\b)/i.test(String(targetText)))
    return false;
  // 連結: 2語以上であること
  if (LINKING.test(text) && words.length < 2) return false;
  return true;
}

/**
 * IMPROVE を点検する。根拠のない指摘・根拠のない理由は外し（null）、
 * 「あなたの発音」が正しい発音と同じ・材料がないときは、その比較を消す。
 */
export function vetImprove(item, script, alignment, listening) {
  const guide = item.pronunciationGuide ?? {};
  const evidence = phraseEvidence(script, alignment, listening, item.targetText);
  if (!evidence.problem) return null;
  const reason = `${guide.explanation ?? ""} ${item.comment ?? ""}`;
  if (!reasonFits(item.targetText, reason)) return null;
  const same = isSameSound(guide.heardKatakana, guide.katakana);
  if (!same && evidence.heardSource) return item;
  const comment = String(item.comment ?? "");
  const lead = comment.match(/あなたは\s*\[[^\]]*\]\s*のように発音しています。\s*そうではなく、?\s*/);
  return {
    ...item,
    comment: same ? dropSameSoundLead(comment) : lead ? comment.replace(lead[0], "") : comment,
    pronunciationGuide: { ...guide, heardKatakana: "" },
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
        required: [
          "feature",
          "status",
          "targetText",
          "observation",
          "heardKatakana",
          "katakana",
          "explanation",
          "drill",
        ],
        properties: {
          feature: { type: "string", enum: SOUND_FEATURES },
          status: {
            type: "string",
            enum: ["good", "improve", "uncertain", "not_applicable"],
          },
          targetText: {
            type: "string",
            description: "代表的な箇所（英文からそのまま。該当なしは空文字）",
          },
          observation: {
            type: "string",
            description: "録音でどうだったか（日本語）",
          },
          heardKatakana: { type: "string" },
          katakana: { type: "string", description: "目指す音のカタカナ目安" },
          explanation: {
            type: "string",
            description: "この音声変化のしくみ（日本語・2文以内）",
          },
          drill: { type: "string" },
        },
      },
    },
    soundMarks: {
      type: "array",
      description:
        "英文全体から、音声変化が起きる箇所を最大16件。できていたか(good)・できていなかったか(improve)も付ける。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["targetText", "feature", "status", "katakana"],
        properties: {
          targetText: {
            type: "string",
            description: "変化が起きる2〜3語（英文からそのまま）",
          },
          feature: { type: "string", enum: SOUND_FEATURES },
          status: { type: "string", enum: ["good", "improve", "uncertain"] },
          katakana: {
            type: "string",
            description: "その箇所の音のカタカナ目安（短く）",
          },
        },
      },
    },
  },
};

async function stageSounds(ticket) {
  const { theme, text } = evidence(ticket);
  const result = await structured({
    system: `${COACH_RULES}\n今回は音声変化（connected speech）の評価だけを担当します。
- flap: t/d が母音に挟まれてラ行のように弾ける（get it → ゲリッ）
- linking: 子音で終わる語と母音で始まる語がつながる（take it → テイキッ）
- reduction: 機能語が弱く短くなる（and → ン、to → タ）
- elision: 音が脱落する（next day → ネクスデイ）
- assimilation: 隣の音に影響されて変わる（would you → ウッヂュ）
英文に該当箇所がなければ not_applicable、録音から判断できなければ uncertain にしてください。`,
    user: `${text}\n\n5種類の音声変化を評価し、英文中の音声変化の箇所に書き込みを付けてください。`,
    schemaName: "shadowing_sounds",
    schema: SOUNDS_SCHEMA,
  });
  const byFeature = new Map(result.soundChecks.map((c) => [c.feature, c]));
  const soundChecks = SOUND_FEATURES.map(
    (feature) =>
      byFeature.get(feature) ?? {
        feature,
        status: "uncertain",
        targetText: "",
        observation: "今回の録音からは判断できませんでした。",
        heardKatakana: "",
        katakana: "",
        explanation: "",
        drill: "",
      },
  );
  const inScript = (phrase) =>
    theme.script.toLowerCase().includes(String(phrase).toLowerCase().trim());
  // 英文にない語句が代表例に入っていたら消す
  soundChecks.forEach((check) => {
    if (check.targetText && !inScript(check.targetText)) check.targetText = "";
  });
  return {
    soundChecks,
    soundMarks: result.soundMarks
      .filter((m) => inScript(m.targetText))
      .slice(0, 16),
  };
}

// ---------------------------------------------------------------- 入口

export default async (req) => {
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
  if (!env("OPENAI_API_KEY")) {
    return json(
      {
        error: {
          code: "not_configured",
          message: "AI解析の設定（OPENAI_API_KEY）がありません。",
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
  return streamJson(runStage(form, requestId));
};

async function runStage(form, requestId) {
  try {
    const stage = String(form.get("stage") ?? "");
    if (stage === "audio") return await stageAudio(form);
    if (stage === "feedback")
      return await stageFeedback(readTicket(form.get("ticket")));
    if (stage === "sounds")
      return await stageSounds(readTicket(form.get("ticket")));
    throw new ApiError(400, "unknown_stage", "解析の段階が正しくありません。");
  } catch (err) {
    if (err instanceof ApiError)
      return { error: { code: err.code, message: err.message, requestId } };
    console.error(`[${requestId}]`, err);
    const busy = err?.status === 429;
    return {
      error: {
        code: busy ? "ai_busy" : "ai_failed",
        message: busy
          ? "AIが混み合っています。1分ほど待って、同じ録音を再提出してください。"
          : err?.name === "AbortError"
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
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(" "));
      timer = setInterval(() => controller.enqueue(encoder.encode(" ")), 5000);
      promise.then((payload) => {
        clearInterval(timer);
        controller.enqueue(encoder.encode(JSON.stringify(payload)));
        controller.close();
      });
    },
    cancel() {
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
