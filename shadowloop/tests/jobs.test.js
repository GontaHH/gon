import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cleanUpJobs, runOnce, useStore } from "../netlify/lib/jobs.mjs";
import { useStore as useUsageStore } from "../netlify/lib/usage.mjs";
import { memoryStore } from "./memory-store.js";
import { createJobId } from "../src/lib/api.js";
import cleanUp, { config } from "../netlify/functions/clean-up-jobs.mjs";

let store;
beforeEach(() => {
  store = memoryStore();
  useStore(() => store);
  useUsageStore(() => memoryStore());
});
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("同じ提出を2回送っても、採点は1回だけ。2回目は保存した結果を返す", async () => {
  const id = createJobId();
  let runs = 0;
  const run = async () => ({ ok: (runs += 1) });
  assert.deepEqual(await runOnce(id, "feedback", run), { ok: 1 });
  assert.deepEqual(await runOnce(id, "feedback", run), { ok: 1 });
  assert.equal(runs, 1);
  await runOnce(id, "sounds", run);
  assert.equal(runs, 2, "段階が違えば別");
});

test("実行中に取り直すと、二重に走らせずに終わるのを待つ", async () => {
  const id = createJobId();
  let runs = 0;
  const run = async () => {
    runs += 1;
    await sleep(40);
    return { value: "x" };
  };
  const both = await Promise.all([
    runOnce(id, "feedback", run),
    runOnce(id, "feedback", run, { pollMs: 5 }),
  ]);
  assert.deepEqual(both, [{ value: "x" }, { value: "x" }]);
  assert.equal(runs, 1);
});

test("待っても終わらなければ still_running を返し、採点は増やさない", async () => {
  const id = createJobId();
  let runs = 0;
  const slow = runOnce(id, "audio", async () => ((runs += 1), await sleep(60), { v: 1 }));
  await sleep(5);
  const second = await runOnce(id, "audio", async () => ((runs += 1), {}), { waitMs: 15, pollMs: 5 });
  assert.equal(second.error.code, "still_running");
  await slow;
  assert.equal(runs, 1);
});

test("失敗は保存しないので、取り直すとやり直せる。止まったままの印もやり直せる", async () => {
  const id = createJobId();
  assert.ok((await runOnce(id, "audio", async () => ({ error: { code: "ai_failed" } }))).error);
  assert.deepEqual(await runOnce(id, "audio", async () => ({ v: 1 })), { v: 1 });
  await store.setJSON(`${id}/sounds`, { state: "running", startedAt: Date.now() - 120000 });
  assert.deepEqual(await runOnce(id, "sounds", async () => ({ v: 2 })), { v: 2 });
});

test("jobId がない・形が違う・保存先が使えないときも、採点は動く", async () => {
  assert.deepEqual(await runOnce(null, "audio", async () => ({ v: 1 })), { v: 1 });
  assert.deepEqual(await runOnce("../x", "audio", async () => ({ v: 1 })), { v: 1 });
  assert.equal(store.size(), 0);
  useStore(() => {
    throw new Error("no blobs");
  });
  assert.deepEqual(await runOnce(createJobId(), "audio", async () => ({ v: 1 })), { v: 1 });
});

test("1日たった結果だけを消す", async () => {
  const old = createJobId(Date.now() - 2 * 86400000);
  const fresh = createJobId();
  await runOnce(old, "audio", async () => ({ v: 1 }));
  await runOnce(fresh, "audio", async () => ({ v: 1 }));
  await cleanUpJobs();
  assert.deepEqual(store.keys(), [`${fresh}/audio`]);
});

test("次の提出がなくても、自動の掃除だけで1日たった結果が消える", async () => {
  const hour = 3600000;
  const old = createJobId(Date.now() - 25 * hour);
  const recent = createJobId(Date.now() - 23 * hour);
  for (const id of [old, recent])
    for (const stage of ["audio", "feedback", "sounds"])
      await runOnce(id, stage, async () => ({ v: 1 }));
  await cleanUp();
  assert.equal(store.size(), 3);
  assert.ok(store.keys().every((key) => key.startsWith(recent)));
  assert.equal(config.schedule, "0 */3 * * *");
  assert.equal(config.path, undefined, "定期実行の関数は URL を持たない");
});

test("掃除に失敗したら、記録に残るように失敗として終わる", async () => {
  useStore(() => {
    throw new Error("no blobs");
  });
  await assert.rejects(cleanUp(), /no blobs/);
});
