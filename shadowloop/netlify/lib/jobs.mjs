// 提出（jobId）と段階ごとに、AI の結果を1回だけ作って保存する。
//
// 採点中に画面を閉じる・回線が切り替わるなどで通信が切れても、サーバーの処理は最後まで進む。
// 結果をここに残しておき、画面から同じ jobId で取り直せるようにする。
// 保存するのは文字の結果だけ（録音は保存しない）。1日たったものは、提出のときと、
// 3時間ごとの自動の掃除（functions/clean-up-jobs.mjs）で消す。

import { getStore } from "@netlify/blobs";

const STORE = "analysis-jobs";
const KEEP_MS = 24 * 60 * 60 * 1000;
// 関数の実行時間の上限（60秒）を過ぎても「実行中」のままなら、止まったものとしてやり直す
const STALE_MS = 65 * 1000;
const WAIT_MS = 50 * 1000;
const POLL_MS = 1000;

export const JOB_ID = /^([0-9a-z]{8,9})-[0-9a-z-]{16,40}$/;

/** jobId の先頭（作った時刻）。形が違えば null。 */
function createdAt(jobId) {
  const match = String(jobId ?? "").match(JOB_ID);
  return match ? parseInt(match[1], 36) : null;
}

let openStore = () => getStore({ name: STORE, consistency: "strong" });
/** テスト用：保存先を差し替える。 */
export function useStore(factory) {
  openStore = factory;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 同じ jobId・同じ段階の処理を1回だけ動かす。
 * 済んでいれば保存した結果を、実行中なら終わるのを待って返す。失敗したものは保存しない（再送でやり直せる）。
 * 保存先が使えないときは、保存なしでそのまま動かす。
 */
export async function runOnce(jobId, stage, run, { waitMs = WAIT_MS, pollMs = POLL_MS } = {}) {
  if (createdAt(jobId) === null) return run();
  const key = `${jobId}/${stage}`;
  let store;
  const deadline = Date.now() + waitMs;
  try {
    store = openStore();
    for (;;) {
      const entry = await store.getWithMetadata(key, { type: "json" });
      if (entry?.data?.state === "done") return entry.data.result;
      if (entry && Date.now() - entry.data.startedAt < STALE_MS) {
        if (Date.now() >= deadline)
          return { error: { code: "still_running", message: "採点を続けています。" } };
        await sleep(pollMs);
        continue;
      }
      const claim = await store.setJSON(
        key,
        { state: "running", startedAt: Date.now() },
        entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true },
      );
      if (claim.modified) break; // この呼び出しが担当する
    }
  } catch (err) {
    console.warn(`job store unavailable: ${err.message}`);
    return run();
  }
  const result = await run();
  try {
    if (result?.error) await store.delete(key);
    else await store.setJSON(key, { state: "done", result });
  } catch (err) {
    console.warn(`job result not saved: ${err.message}`);
  }
  return result;
}

/** 1日たった結果を消す。消した件数と、失敗したときはその理由を返す（提出の処理は止めない）。 */
export async function cleanUpJobs(now = Date.now()) {
  try {
    const store = openStore();
    const { blobs } = await store.list();
    const old = blobs.filter(({ key }) => {
      const at = createdAt(key.split("/")[0]);
      return at === null || now - at > KEEP_MS;
    });
    await Promise.all(old.map(({ key }) => store.delete(key)));
    return { removed: old.length };
  } catch (err) {
    console.warn(`job cleanup skipped: ${err.message}`);
    return { removed: 0, failed: err.message };
  }
}
