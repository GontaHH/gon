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
                  .concat([0, 1, 2].map((i) => item("IMPROVE", i)))
                  .map((f) =>
                    // 「あなたの発音」と「正しい発音」が同じ形で返ってきた想定
                    f.type === "IMPROVE" && f.targetText === "the decision we need today"
                      ? {
                          ...f,
                          comment:
                            "あなたは[ザディシジョンウィニートゥデイ]のように発音しています。そうではなく、正しくは[ザ ディシジョン ウィ ニー トゥデイ]です。need の d が脱落するためです。",
                          pronunciationGuide: {
                            ...f.pronunciationGuide,
                            katakana: "ザ ディシジョン ウィ ニー トゥデイ",
                            heardKatakana: "ザディシジョンウィニートゥデイ",
                            explanation: "need の d が脱落するためです。",
                          },
                        }
                      : f,
                  ),
                wordMarks: [
                  {
                    targetText: "same destination",
                    issue: "stress",
                    note: "n",
                    katakana: " セイムデスティネイション ",
                  },
                  { targetText: "not in script", issue: "unclear", note: "x", katakana: "ノット" },
                  // 読みが欠けた応答でも壊れない
                  { targetText: "the decision", issue: "unclear", note: "y" },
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
  // 根拠（抜け・別の音・録音メモの issue）のない改善ポイントは出さない
  assert.deepEqual(
    a.feedback.map((f) => `${f.type}:${f.targetText}`),
    [
      "GOOD:share the same destination",
      "GOOD:the decision we need today",
      "GOOD:move forward together",
      "IMPROVE:the decision we need today",
    ],
  );
  // Good Point にも正しい発音と「そのように発音できていた」ことを書く
  assert.equal(a.feedback[0].comment, "正しい発音は[カ]です。今回はそのように発音できていらっしゃいました。");
  const improve = a.feedback[3];
  assert.equal(improve.pronunciationGuide.heardKatakana, "", "同じ音なら「あなたの発音」は消す");
  assert.equal(
    improve.comment,
    "正しくは[ザ ディシジョン ウィ ニー トゥデイ]です。need の d が脱落するためです。",
  );
  assert.deepEqual(a.scores, {
    accuracy: 81,
    fluency: 70,
    completeness: 100,
    prosody: 66,
  });
  assert.equal(a.wordMarks.length, 2, "英文にない書き込みは除く");
  assert.equal(a.wordMarks[0].katakana, "セイムデスティネイション");
  assert.equal(a.wordMarks[1].katakana, "", "読みがなければ空文字");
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

test("添削のスキーマ：書き込みに読み（katakana）が必須で、件数の上限とモデルは変わらない", () => {
  const sent = calls.filter(
    (c) => c.body?.response_format?.json_schema?.name === "shadowing_feedback",
  );
  assert.equal(sent.length, 1, "添削の呼び出しは1回");
  const { model, body } = sent[0];
  assert.equal(model, "gpt-5-mini");
  const { schema, strict } = body.response_format.json_schema;
  assert.equal(strict, true);
  const mark = schema.properties.wordMarks.items;
  assert.equal(mark.additionalProperties, false);
  assert.deepEqual(mark.required, ["targetText", "issue", "note", "katakana"]);
  assert.deepEqual(Object.keys(mark.properties).sort(), [...mark.required].sort());
  assert.equal(mark.properties.katakana.type, "string");
  assert.match(mark.properties.katakana.description, /全体/);
  assert.match(schema.properties.wordMarks.description, /最大12件/);
  const guide = schema.properties.feedback.items.properties.pronunciationGuide;
  assert.match(guide.properties.katakana.description, /全体/);
  assert.match(body.messages[0].content, /全体の読み/);
});

test("添削の指示：Development は「あなたの発音 → 正しい発音 → 理由」の順で書かせる", () => {
  const sent = calls.find(
    (c) => c.body?.response_format?.json_schema?.name === "shadowing_feedback",
  );
  const rules = sent.body.messages[0].content;
  const order = ["あなたは[", "正しくは[", "ためです"].map((key) => rules.indexOf(key));
  assert.match(rules, /0〜3 件/, "件数を埋めるために作らない");
  assert.match(rules, /IMPROVE にしない/, "同じ音なら指摘しない");
  const good = ["正しい発音は[", "ためです", "今回はそのように発音できていらっしゃいました"].map((key) =>
    rules.indexOf(key, rules.indexOf("GOOD も正しい発音を示す")),
  );
  good.forEach((i) => assert.ok(i >= 0));
  assert.deepEqual([...good].sort((x, y) => x - y), good, "GOOD も正しい発音 → 理由 → できていた の順");
  order.forEach((i) => assert.ok(i >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "順番どおり");
  assert.match(rules, /フラップT/);
  assert.match(rules, /連結/);
  const comment = sent.body.response_format.json_schema.schema.properties.feedback.items.properties.comment;
  assert.match(comment.description, /あなたは\[/);
});
