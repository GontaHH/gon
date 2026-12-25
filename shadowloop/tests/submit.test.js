import { test } from "node:test";
import assert from "node:assert/strict";
import { callAnalyzeStage, createJobId, runAnalysisPipeline, submitStage } from "../src/lib/api.js";

const quick = { sleep: async () => {}, reachable: async () => {} };
const form = (id) => () => {
  const f = new FormData();
  f.set("jobId", id);
  return f;
};

test("通信が切れても自動で取り直し、同じ jobId で結果を受け取る", async () => {
  const id = createJobId();
  const sent = [];
  let retries = 0;
  globalThis.fetch = async (_url, init) => {
    sent.push(init.body.get("jobId"));
    if (sent.length === 1) throw new TypeError("Load failed"); // iPhone で画面が消えたとき
    if (sent.length === 2) return new Response("     "); // 空白だけ届いて切れたとき（12/25 のログの形）
    if (sent.length === 3) return Response.json({ error: { code: "still_running", message: "" } });
    return Response.json({ assessment: { ok: true } });
  };
  const result = await submitStage("feedback", form(id), { ...quick, onRetry: () => (retries += 1) });
  assert.deepEqual(result, { assessment: { ok: true } });
  assert.deepEqual(sent, [id, id, id, id]);
  assert.equal(retries, 2, "通信切れのときだけ知らせる");
});

test("つながらないままなら、決まった回数でやめてエラーを出す", async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n += 1;
    throw new TypeError("Load failed");
  };
  await assert.rejects(submitStage("audio", form("x"), quick), /通信に失敗しました/);
  assert.equal(n, 7);
});

test("直らないエラー（録音が短いなど）は、すぐに伝える", async () => {
  let n = 0;
  globalThis.fetch = async () => ((n += 1), Response.json({ error: { code: "audio_too_small", message: "短い" } }));
  await assert.rejects(submitStage("audio", form("x"), quick), /短い/);
  assert.equal(n, 1);
});

test("AI 側の失敗は1回だけやり直す", async () => {
  let n = 0;
  globalThis.fetch = async () => ((n += 1), Response.json({ error: { code: "ai_failed", message: "失敗" } }));
  await assert.rejects(submitStage("audio", form("x"), quick), /失敗/);
  assert.equal(n, 2);
});

test("途中結果の期限が切れたら、新しい jobId で1度だけ最初から進める", async () => {
  const cache = { jobId: "old", ticket: "t0", expiresAt: 1 };
  const seen = [];
  const result = await runAnalysisPipeline(
    cache,
    async (stage, ticket) => {
      seen.push(`${stage}:${ticket ?? ""}`);
      if (ticket === "t0") throw Object.assign(new Error("期限切れ"), { code: "expired_ticket" });
      if (stage === "audio") return { ticket: "t1", expiresAt: Date.now() + 60000 };
      return { assessment: { a: 1 } };
    },
    () => {},
  );
  assert.equal(result.a, 1);
  assert.notEqual(cache.jobId, "old");
  assert.deepEqual(seen, ["feedback:t0", "audio:", "feedback:t1"]);
});

test("callAnalyzeStage は、途中で切れた応答を通信切れとして扱う", async () => {
  globalThis.fetch = async () => new Response('   {"assess');
  await assert.rejects(callAnalyzeStage("feedback", new FormData()), (e) => e.retry === "connection");
});

test("採点が時間切れなら、1回だけ取り直す。続けて時間切れなら止める", async () => {
  let sent = 0;
  let slow = 1;
  globalThis.fetch = async () => {
    sent += 1;
    return Response.json(
      sent <= slow ? { error: { code: "ai_slow", message: "時間切れ" } } : { assessment: { ok: true } },
    );
  };
  assert.deepEqual(await submitStage("feedback", form("x"), quick), { assessment: { ok: true } });
  assert.equal(sent, 2);
  sent = 0;
  slow = 9;
  await assert.rejects(submitStage("feedback", form("x"), quick), { code: "ai_slow" });
  assert.equal(sent, 2);
});

test("今日の回数が終わったときは、やり直さずに、お知らせの文だけを見せる", async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n += 1;
    return Response.json({ error: { code: "daily_limit", message: "今日の採点（2回）は終わりました。", requestId: "x" } });
  };
  await assert.rejects(submitStage("audio", form(createJobId()), quick), (err) => {
    assert.equal(err.message, "今日の採点（2回）は終わりました。");
    return err.code === "daily_limit";
  });
  assert.equal(n, 1);
});
