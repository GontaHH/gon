import { test, before } from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/analyze-shadowing.mjs";
import { useStore } from "../netlify/lib/jobs.mjs";
import { budgetLine, recordConsent, remainingToday, useStore as useUsageStore } from "../netlify/lib/usage.mjs";
import { THEME_BY_ID } from "../src/data/themes.js";
import { createJobId } from "../src/lib/api.js";
import { scriptPhrases } from "../src/lib/pronunciation.js";
import { memoryStore } from "./memory-store.js";

const theme = THEME_BY_ID["meeting-alignment"];
const calls = [];
const phrases = scriptPhrases(theme.script);
const idOf = (text) => {
  const phrase = phrases.find((p) => p.targetText === text);
  assert.ok(phrase, text);
  return phrase.id;
};
// Claude の応答を差し替えるとき用（null なら、いつもの採点結果を返す）
let claudeReply = null;
const claudeMessage = (text, stop_reason = "end_turn") => ({
  id: "msg_test",
  type: "message",
  role: "assistant",
  // 考えた部分（中身は空で届く）が先に来ても、答えの文字だけを読むこと
  content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }],
  stop_reason,
  usage: { input_tokens: 10, output_tokens: 20 },
});
const store = memoryStore();
useStore(() => store);
const usageStore = memoryStore();
useUsageStore(() => usageStore);
// 1日の上限に当たらないよう、提出ごとに別の招待コードを使う
const slots = Array.from({ length: 60 }, (_, i) => `t${i}`);
const codeOf = (slot) => `TESTCODE${slot}`;

before(async () => {
  process.env.INVITE_CODES = slots.map((slot) => `${slot}:${codeOf(slot)}`).join(",");
  await Promise.all(slots.map((slot) => recordConsent({ id: `invite-${slot}` })));
  process.env.OPENAI_API_KEY = "test-key";
  process.env.ANTHROPIC_API_KEY = "test-claude-key";
  delete process.env.ANTHROPIC_BASE_URL;
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ host: new URL(url).host, path, model: body?.model ?? init.body?.get?.("model"), body });
    const reply = (data) => Response.json(data);
    if (path.endsWith("/audio/transcriptions")) {
      const words = theme.script.split(/\s+/).filter((_, i) => i !== 3);
      return reply({
        text: words.join(" "),
        words: words.map((w, i) => ({
          word: w,
          start: i * 0.4,
          end: i * 0.4 + 0.3,
        })),
      });
    }
    if (body?.messages?.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === "input_audio"))) {
      // 最初の音声モデルは使えない想定 → 次の候補に切り替わること
      if (body.model === "gpt-audio-1.5")
        return new Response(
          JSON.stringify({ error: { code: "model_not_found", message: "no" } }),
          { status: 404 },
        );
      return reply({
        choices: [
          {
            message: {
              content:
                'メモ: {"overall":"良い","phrases":[{"phrase":"share the same destination","status":"good","heard":"シェア","note":"良い"},{"phrase":"the decision we need today","status":"issue","heard":"ザ ディシジョン ウィー ニード トゥデイ","note":"区切れている"}],"prosody":"","fluency":""}',
            },
          },
        ],
      });
    }
    assert.equal(new URL(url).host, "api.anthropic.com");
    assert.equal(path, "/v1/messages");
    const item = (type, targetText, extra) => ({
      type,
      phraseId: idOf(targetText),
      category: "linking",
      label: "連結",
      observation: "o",
      ...extra,
    });
    const content = {
      scores: { accuracy: 81.4, fluency: 70, completeness: 140, prosody: 66 },
      coachComment: "講評",
      nextFocus: { phraseId: idOf("and move forward together"), label: "連結" },
      feedback: [
        item("GOOD", "the same destination"),
        item("GOOD", "we need today"), // IMPROVE と同じ語句 → 改善ポイントを優先
        { ...item("GOOD", "the same destination"), phraseId: 999 }, // 一覧にない番号
        item("IMPROVE", "we need today"),
        item("IMPROVE", "and move forward together"), // 根拠なし
      ],
      wordMarks: [
        { targetText: "same destination", issue: "stress", note: "n" },
        { targetText: "not in script", issue: "unclear", note: "x" },
      ],
    };
    if (claudeReply) return claudeReply(body, init);
    return reply(claudeMessage(JSON.stringify(content)));
  };
});

// 直前の録音の提出（採点の段階は、同じ提出の続きとして送る）
let current = {};
const post = async (fields) => {
  if (fields.stage === "audio" && (!fields.jobId || fields.jobId !== current.jobId))
    current = { jobId: createJobId(), inviteCode: codeOf(slots.pop()) };
  current = { ...current, jobId: fields.jobId ?? current.jobId };
  const form = new FormData();
  for (const [k, v] of Object.entries({ ...current, ...fields })) form.set(k, v);
  const res = await handler(
    new Request("http://x/api/analyze-shadowing", {
      method: "POST",
      body: form,
    }),
  );
  return { status: res.status, body: await res.json() };
};

test("3段階の解析が通り、結果が整えられる", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const first = await post({
    stage: "audio",
    audio,
    themeId: theme.id,
    duration: "20",
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(first.body.ticket && first.body.expiresAt > Date.now());
  assert.ok(
    calls.some((c) => c.model === "gpt-audio"),
    "音声モデルが次の候補に切り替わる",
  );

  const feedback = await post({ stage: "feedback", ticket: first.body.ticket });
  assert.equal(feedback.status, 200, JSON.stringify(feedback.body));
  const a = feedback.body.assessment;
  assert.deepEqual(
    a.feedback.map((f) => `${f.type}:${f.targetText}`).slice(0, 1),
    ["GOOD:the same destination"],
  );
  assert.equal(a.feedback.filter((f) => f.type === "GOOD").length, 3, "足りない GOOD は聞き取れた語句で補う");
  assert.deepEqual(
    a.feedback.filter((f) => f.type === "IMPROVE").map((f) => f.targetText),
    ["we need today"],
    "根拠のない改善ポイントは出さない",
  );
  assert.equal(new Set(a.feedback.map((f) => f.targetText)).size, a.feedback.length, "同じ語句は1回だけ");
  assert.ok(a.feedback.at(-1).finding);
  // 読みと解説は AI の応答に含めない（画面が固定のデータから出す）
  assert.doesNotMatch(JSON.stringify(a.feedback), /katakana|pronunciationGuide|comment/);
  assert.equal(a.nextFocus.targetText, "and move forward together");
  assert.match(a.nextFocus.tip, /いちばん強く言うのは together/);
  assert.deepEqual(a.scores, {
    accuracy: 81,
    fluency: 70,
    completeness: 100,
    prosody: 66,
  });
  assert.equal(a.wordMarks.length, 1, "英文にない書き込みは除く");
  assert.ok(a.words.length > 10);

});

test("過去の提出の内容を送られても、使わず、比較の結果も返さない", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const { ticket } = (
    await post({
      stage: "audio",
      audio,
      themeId: theme.id,
      attemptNo: "3",
      previousPoints: JSON.stringify([
        { targetText: "we need today", label: "前の指摘", observation: "PAST-NOTE" },
      ]),
    })
  ).body;
  assert.doesNotMatch(Buffer.from(ticket.split(".")[0], "base64url").toString(), /PAST-NOTE|previous|attemptNo/);
  const { assessment } = (await post({ stage: "feedback", ticket })).body;
  const { system, messages, output_config } = calls.at(-1).body;
  assert.doesNotMatch(JSON.stringify([messages, output_config]), /PAST-NOTE|前回|回目|previous/);
  assert.match(JSON.stringify(system), /過去の提出との比較.*書かない/);
  assert.equal("previousResults" in assessment, false);
  assert.ok(assessment.feedback.every((item) => !("status" in item)));
});

test("更新の前から開いたままの画面でも、AI を呼ばずに提出を完了できる", async () => {
  const ticket = await newTicket();
  const from = calls.length;
  const { body } = await post({ stage: "sounds", ticket });
  // 前の画面は、soundMarks の配列と、5種類の判定がそろっていないと提出を失敗にする
  assert.deepEqual(body.soundMarks, []);
  assert.deepEqual(
    body.soundChecks.map((c) => `${c.feature}:${c.status}`),
    ["flap:uncertain", "linking:uncertain", "reduction:uncertain", "elision:uncertain", "assimilation:uncertain"],
  );
  assert.equal(calls.length, from);
});

test("同じ提出を取り直しても、AI の呼び出しは増えない", async () => {
  const jobId = createJobId();
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const send = () => post({ stage: "audio", audio, themeId: theme.id, jobId });
  const first = await send();
  const { ticket } = first.body;
  await post({ stage: "feedback", ticket, jobId });
  const before = calls.length;
  assert.deepEqual((await send()).body, first.body);
  const [a, b] = await Promise.all([
    post({ stage: "feedback", ticket, jobId }),
    post({ stage: "feedback", ticket, jobId }),
  ]);
  assert.deepEqual(a.body, b.body);
  assert.equal(calls.length, before);
});

test("採点中に画面側の通信が切れても、最後まで処理して結果を残す", async () => {
  const jobId = createJobId();
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const { ticket } = (await post({ stage: "audio", audio, themeId: theme.id, jobId })).body;
  const form = new FormData();
  Object.entries({ ...current, stage: "feedback", ticket }).forEach(([k, v]) => form.set(k, v));
  const res = await handler(new Request("http://x/api/analyze-shadowing", { method: "POST", body: form }));
  await res.body.cancel(); // 通信切れ
  await new Promise((resolve) => setTimeout(resolve, 30));
  const before = calls.length;
  const again = await post({ stage: "feedback", ticket, jobId });
  assert.ok(again.body.assessment);
  assert.equal(calls.length, before, "取り直しでは採点をやり直さない");
});

test("改ざんしたチケットは拒否される", async () => {
  const res = await post({ stage: "feedback", ticket: "abc.def", jobId: createJobId() });
  // 応答は処理中に空白を送り続けるため常に 200。エラーは本文で返す
  assert.equal(res.status, 200);
  assert.equal(res.body.error.code, "invalid_ticket");
});

test("存在しない課題は拒否される", async () => {
  const res = await post({
    stage: "audio",
    themeId: "nope",
    audio: new Blob([new Uint8Array(5000)]),
  });
  assert.ok(res.body.error, JSON.stringify(res.body));
});

test("添削の指示：AI には語句の番号だけを選ばせ、発音のカタカナは書かせない", () => {
  const sent = calls.find((c) => c.body?.output_config?.format.schema.properties.scores);
  assert.equal(sent.model, "claude-sonnet-5-6");
  const { schema, type } = sent.body.output_config.format;
  assert.equal(type, "json_schema");
  assert.equal(sent.body.output_config.effort, "low");
  for (const removed of ["temperature", "top_p", "thinking"]) assert.ok(!(removed in sent.body), removed);
  const item = schema.properties.feedback.items;
  assert.deepEqual(item.required, ["type", "phraseId", "category", "label", "observation"]);
  assert.deepEqual(Object.keys(item.properties).sort(), [...item.required].sort());
  assert.doesNotMatch(JSON.stringify(schema), /katakana/i);
  const rules = sent.body.system;
  const material = sent.body.messages[0].content;
  assert.match(rules, /0〜3 件/, "件数を埋めるために作らない");
  assert.match(rules, /カタカナの発音は、どの項目にも書かない/);
  assert.ok(material.includes("0: We may disagree [ウィ メイ ディサグリー]"));
});

// ---------------------------------------------------------------- 招待コードと回数

test("招待コードか同意がない提出は、AI に何も送らずに断る", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const before = calls.length;
  const code = async (inviteCode) => {
    const { status, body } = await post({ stage: "audio", audio, themeId: theme.id, inviteCode });
    return [status, body.error.code];
  };
  assert.deepEqual(await code(""), [401, "invite_required"]);
  assert.deepEqual(await code("WRONGCODE1"), [401, "invite_invalid"]);
  process.env.INVITE_CODES += ",new:NOTAGREED1";
  assert.deepEqual(await code("NOTAGREED1"), [403, "consent_required"]);
  assert.equal(calls.length, before);
});

test("招待した人の1日1回を超えた提出と、録音のない採点の依頼は、AI に何も送らずに断る", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const slot = slots.pop();
  const inviteCode = codeOf(slot);
  const submit = async () => {
    const jobId = createJobId();
    const { body } = await post({ stage: "audio", audio, themeId: theme.id, jobId, inviteCode });
    if (body.error) return body.error.code;
    const graded = await post({ stage: "feedback", ticket: body.ticket, jobId, inviteCode });
    assert.ok(graded.body.assessment, JSON.stringify(graded.body));
    return body.ticket;
  };
  const ticket = await submit();
  assert.equal(await remainingToday({ id: `invite-${slot}`, dailyLimit: 1 }), 0);
  const before = calls.length;
  assert.equal(await submit(), "daily_limit");
  // 使い終わったチケットを、別の提出として送り直しても採点しない
  const again = await post({ stage: "feedback", ticket, jobId: createJobId(), inviteCode });
  assert.equal(again.body.error.code, "unknown_job");
  assert.equal(calls.length, before);
});

test("採点に失敗した提出も1日5回までで止め、失敗の分も費用の上限に数える", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const slot = slots.pop();
  const inviteCode = codeOf(slot);
  const spent = async () => Number((await budgetLine()).match(/: (\d+)\//)[1]);
  const submit = async () => {
    const jobId = createJobId();
    const { body } = await post({ stage: "audio", audio, themeId: theme.id, jobId, inviteCode });
    if (body.error) return body.error.code;
    const graded = await withClaude(apiError(500, "api_error", "x"), () =>
      post({ stage: "feedback", ticket: body.ticket, jobId, inviteCode }),
    );
    return graded.body.error.code;
  };
  const before = await spent();
  for (let i = 0; i < 5; i += 1) assert.equal(await submit(), "ai_failed");
  assert.equal(await spent(), before + 5 * 12);
  assert.equal(await remainingToday({ id: `invite-${slot}`, dailyLimit: 1 }), 1, "回数には入れない");
  const from = calls.length;
  assert.equal(await submit(), "too_many_tries");
  assert.equal(calls.length, from, "6回目は AI に送らない");
  assert.equal(await spent(), before + 5 * 12);
});

test("受け付けを止めているあいだ、新しい提出は AI に送らず、途中だった提出は結果まで返す", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const slot = slots.pop();
  const first = { jobId: createJobId(), inviteCode: codeOf(slot) };
  const started = await post({ stage: "audio", audio, themeId: theme.id, ...first });
  process.env.MONTHLY_BUDGET_YEN = "0";
  try {
    const from = calls.length;
    const { body } = await post({ stage: "audio", audio, themeId: theme.id });
    assert.equal(body.error.code, "paused");
    assert.match(body.error.message, /受け付けを止めています.*過去の記録/);
    assert.equal(calls.length, from);
    // 通信が切れて、聞き取りの結果を受け取り直す
    const again = await post({ stage: "audio", audio, themeId: theme.id, ...first });
    assert.equal(again.body.ticket, started.body.ticket);
    assert.equal(calls.length, from);
    assert.ok((await post({ stage: "feedback", ticket: started.body.ticket, ...first })).body.assessment);
  } finally {
    delete process.env.MONTHLY_BUDGET_YEN;
  }
});

// ---------------------------------------------------------------- Claude への切り替え

const newTicket = async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  return (await post({ stage: "audio", audio, themeId: theme.id })).body.ticket;
};
const withClaude = async (reply, run) => {
  claudeReply = reply;
  try {
    return await run();
  } finally {
    claudeReply = null;
  }
};
const apiError = (status, type, message) => () =>
  Response.json({ type: "error", error: { type, message } }, { status });

test("録音は OpenAI だけに送り、Claude には文字だけを送る", async () => {
  const from = calls.length;
  const ticket = await newTicket();
  await post({ stage: "feedback", ticket });
  const sent = calls.slice(from);
  const claude = sent.filter((c) => c.host === "api.anthropic.com");
  assert.equal(claude.length, 1, "採点の呼び出しは1回だけ");
  claude.forEach((c) => {
    assert.equal(typeof c.body.messages[0].content, "string");
    assert.doesNotMatch(JSON.stringify(c.body), /input_audio|base64/);
  });
  assert.ok(sent.filter((c) => c.host === "api.openai.com").every((c) => c.path.includes("audio") || c.model.includes("audio")));
});

test("Claude のキーがなければ、録音を送る前に止める", async () => {
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const before = calls.length;
  const key = process.env.ANTHROPIC_API_KEY;
  try {
    delete process.env.ANTHROPIC_API_KEY;
    const none = await post({ stage: "audio", audio, themeId: theme.id });
    assert.equal(none.body.error.code, "not_configured");
    assert.match(none.body.error.message, /ANTHROPIC_API_KEY/);
    // Netlify が自動で入れるキー（クレジット払い）は使わない
    process.env.ANTHROPIC_API_KEY = "injected";
    process.env.ANTHROPIC_BASE_URL = "https://example.netlify.app/.netlify/ai";
    const gateway = await post({ stage: "audio", audio, themeId: theme.id });
    assert.equal(gateway.body.error.code, "not_configured");
  } finally {
    process.env.ANTHROPIC_API_KEY = key;
    delete process.env.ANTHROPIC_BASE_URL;
  }
  assert.equal(calls.length, before);
});

test("採点が時間内に終わらなければ ai_slow を返し、取り直しも同じ Sonnet で、費用の余りがあるときだけ動かす", async () => {
  const ticket = await newTicket();
  const slow = await withClaude(
    () => {
      throw Object.assign(new Error("timed out"), { name: "AbortError" });
    },
    () => post({ stage: "feedback", ticket }),
  );
  assert.equal(slow.body.error.code, "ai_slow");
  const from = calls.length;
  const spent = Number((await budgetLine()).match(/: (\d+)\//)[1]);
  try {
    process.env.MONTHLY_BUDGET_YEN = String(spent + 6);
    assert.equal((await post({ stage: "feedback", ticket })).body.error.code, "budget_reached");
    assert.equal(calls.length, from, "余りがなければ AI に送らない");
    process.env.MONTHLY_BUDGET_YEN = String(spent + 7);
    assert.ok((await post({ stage: "feedback", ticket })).body.assessment);
  } finally {
    delete process.env.MONTHLY_BUDGET_YEN;
  }
  assert.equal(calls.at(-1).model, "claude-sonnet-5-6");
});

test("Claude のエラーを、やり直せるものとキー・残高の問題に分ける", async () => {
  const ticket = await newTicket();
  const code = async (reply) => {
    const from = calls.length;
    const { body } = await withClaude(reply, () => post({ stage: "feedback", ticket }));
    assert.equal(calls.length - from, 1, "サーバー側では重ねてやり直さない");
    return body.error.code;
  };
  assert.equal(await code(apiError(429, "rate_limit_error", "slow down")), "ai_busy");
  assert.equal(await code(apiError(529, "overloaded_error", "Overloaded")), "ai_busy");
  assert.equal(await code(apiError(500, "api_error", "oops")), "ai_failed");
  assert.equal(await code(apiError(401, "authentication_error", "invalid x-api-key")), "not_configured");
  assert.equal(
    await code(apiError(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API.")),
    "not_configured",
  );
});

test("途中で終わった Claude の答えは、JSON として読めても使わない", async () => {
  const ticket = await newTicket();
  for (const reason of ["refusal", "max_tokens", "schema_enforcement_failed"]) {
    const { body } = await withClaude(
      () => Response.json(claudeMessage('{"feedback":[]}', reason)),
      () => post({ stage: "feedback", ticket }),
    );
    assert.equal(body.error.code, "ai_failed", reason);
  }
});

test("whisper-1 の提供が終わっても、後継の文字起こしで採点まで進む", async () => {
  const usual = globalThis.fetch;
  const forms = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith("/audio/transcriptions")) return usual(url, init);
    forms.push(init.body);
    return init.body.get("model") === "whisper-1"
      ? Response.json({ error: { code: "model_not_found", message: "The model `whisper-1` has been deprecated" } }, { status: 404 })
      : Response.json({ text: theme.script });
  };
  try {
    const { body } = await post({ stage: "feedback", ticket: await newTicket() });
    assert.equal(body.assessment.transcript, theme.script);
    assert.deepEqual(body.assessment.words, [], "単語ごとの時刻はない");
  } finally {
    globalThis.fetch = usual;
  }
  assert.deepEqual(forms.map((f) => f.get("model")), ["whisper-1", "gpt-transcribe"]);
  assert.equal(forms[1].get("response_format"), "json");
  assert.equal(forms[1].get("languages[]"), "en");
  assert.equal(forms[1].get("language"), null);
});
