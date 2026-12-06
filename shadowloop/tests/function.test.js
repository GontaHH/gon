import { test, before } from "node:test";
import assert from "node:assert/strict";
import handler from "../netlify/functions/analyze-shadowing.mjs";
import { THEME_BY_ID } from "../src/data/themes.js";

const theme = THEME_BY_ID["meeting-alignment"];
const calls = [];

before(() => {
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ path, model: body?.model });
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
                'メモ: {"overall":"良い","phrases":[{"phrase":"share the same destination","status":"good","heard":"シェア","note":"良い"}],"prosody":"","fluency":""}',
            },
          },
        ],
      });
    }
    const schema = body.response_format.json_schema.name;
    const item = (type, i) => ({
      type,
      targetText: [
        "share the same destination",
        "the decision we need today",
        "move forward together",
      ][i],
      category: "linking",
      label: "連結",
      observation: "o",
      action: "a",
      drill: "d",
      pronunciationGuide: {
        katakana: "カ",
        heardKatakana: "",
        features: ["linking"],
        explanation: "e",
      },
    });
    if (schema === "shadowing_feedback") {
      return reply({
        choices: [
          {
            message: {
              content: JSON.stringify({
                scores: {
                  accuracy: 81.4,
                  fluency: 70,
                  completeness: 140,
                  prosody: 66,
                },
                coachComment: "講評",
                nextFocus: {
                  targetText: "move forward together",
                  label: "連結",
                  tip: "t",
                },
                feedback: [0, 1, 2]
                  .map((i) => item("GOOD", i))
                  .concat([0, 1, 2].map((i) => item("IMPROVE", i))),
                wordMarks: [
                  {
                    targetText: "same destination",
                    issue: "stress",
                    note: "n",
                  },
                  { targetText: "not in script", issue: "unclear", note: "x" },
                ],
                previousResults: [],
              }),
            },
          },
        ],
      });
    }
    return reply({
      choices: [
        {
          message: {
            content: JSON.stringify({
              soundChecks: [
                {
                  feature: "linking",
                  status: "good",
                  targetText: "agree on",
                  observation: "o",
                  heardKatakana: "",
                  katakana: "",
                  explanation: "",
                  drill: "",
                },
              ],
              soundMarks: [
                {
                  targetText: "agree on",
                  feature: "linking",
                  status: "good",
                  katakana: "アグリーオン",
                },
              ],
            }),
          },
        },
      ],
    });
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
  assert.equal(a.feedback.length, 6);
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
  assert.equal(sounds.body.soundMarks.length, 1);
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
