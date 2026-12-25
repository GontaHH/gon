import { test, before } from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/analyze-shadowing.mjs";
import { useStore } from "../netlify/lib/jobs.mjs";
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
const store = memoryStore();
useStore(() => store);

before(() => {
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ path, model: body?.model, body });
    const reply = (data) => new Response(JSON.stringify(data), { status: 200 });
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
      if (body.model === "gpt-audio")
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
    const schema = body.response_format.json_schema.name;
    const item = (type, targetText, extra) => ({
      type,
      phraseId: idOf(targetText),
      category: "linking",
      label: "連結",
      observation: "o",
      ...extra,
    });
    const content =
      schema === "shadowing_feedback"
        ? {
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
            previousResults: [],
          }
        : {
            soundChecks: [
              { feature: "linking", status: "good", phraseId: idOf("If we agree"), observation: "o" },
              // 一覧にその音声変化がない語句を選んだ場合
              { feature: "reduction", status: "good", phraseId: idOf("We may disagree"), observation: "x" },
            ],
            soundMarks: [
              { phraseId: idOf("on the route"), feature: "reduction", status: "good" },
              { phraseId: idOf("We may disagree"), feature: "flap", status: "good" },
            ],
          };
    return reply({ choices: [{ message: { content: JSON.stringify(content) } }] });
  };
});

const post = async (fields) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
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
    attemptNo: "1",
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(first.body.ticket && first.body.expiresAt > Date.now());
  assert.ok(
    calls.some((c) => c.model === "gpt-4o-audio-preview"),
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

  const sounds = await post({ stage: "sounds", ticket: first.body.ticket });
  assert.equal(sounds.status, 200);
  assert.deepEqual(
    sounds.body.soundChecks.map((c) => c.feature),
    ["flap", "linking", "reduction", "elision", "assimilation"],
  );
  const check = Object.fromEntries(sounds.body.soundChecks.map((c) => [c.feature, c]));
  assert.equal(check.linking.status, "good");
  assert.match(check.linking.explanation, /we は「イ」の口で終わる母音/);
  assert.equal(check.reduction.status, "uncertain", "その音声変化のない語句を選んだ判定は使わない");
  assert.deepEqual(sounds.body.soundMarks, [
    { targetText: "the", start: 4, end: 4, feature: "reduction", status: "good" },
  ]);
});

test("同じ提出を取り直しても、OpenAI の呼び出しは増えない", async () => {
  const jobId = createJobId();
  const audio = new Blob([new Uint8Array(5000)], { type: "audio/wav" });
  const send = () => post({ stage: "audio", audio, themeId: theme.id, attemptNo: "1", jobId });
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
  Object.entries({ stage: "feedback", ticket, jobId }).forEach(([k, v]) => form.set(k, v));
  const res = await handler(new Request("http://x/api/analyze-shadowing", { method: "POST", body: form }));
  await res.body.cancel(); // 通信切れ
  await new Promise((resolve) => setTimeout(resolve, 30));
  const before = calls.length;
  const again = await post({ stage: "feedback", ticket, jobId });
  assert.ok(again.body.assessment);
  assert.equal(calls.length, before, "取り直しでは採点をやり直さない");
});

test("改ざんしたチケットは拒否される", async () => {
  const res = await post({ stage: "feedback", ticket: "abc.def" });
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
  const sent = calls.find((c) => c.body?.response_format?.json_schema?.name === "shadowing_feedback");
  assert.equal(sent.model, "gpt-4.1-mini");
  const { schema, strict } = sent.body.response_format.json_schema;
  assert.equal(strict, true);
  const item = schema.properties.feedback.items;
  assert.deepEqual(item.required, ["type", "phraseId", "category", "label", "observation"]);
  assert.deepEqual(Object.keys(item.properties).sort(), [...item.required].sort());
  assert.doesNotMatch(JSON.stringify(schema), /katakana/i);
  const [rules, material] = sent.body.messages.map((m) => m.content);
  assert.match(rules, /0〜3 件/, "件数を埋めるために作らない");
  assert.match(rules, /カタカナの発音は、どの項目にも書かない/);
  assert.ok(material.includes("0: We may disagree [ウィ メイ ディサグリー]"));
});
