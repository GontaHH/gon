// 採点の回数・費用・同意を記録し、上限を超える提出を AI に送る前に止める。
//
// - 1人1日の回数（日本時間の0時で切り替え）。数えるのは、採点の結果が出た提出だけ。
//   提出中は枠を1つ押さえておき、失敗したら戻す。同じ提出（jobId）の取り直しは二重に数えない。
// - アプリ全体の1か月の費用。AI を動かすたびに、失敗した分も含めて多めの見積もりを足す。
//   録音を受け付けるときに採点の分まで先に押さえるので、受け付けた提出は最後まで採点でき、
//   取り直しを含めても見積もりの合計は上限を超えない。
// - お手本音声は招待コードなしで作れるため、アプリ全体で1か月に新しく作る本数。
// - 記録できないときは採点しない（上限なしで費用が出るのを防ぐ）。
//
// 保存するのは、人の番号・提出の id・時刻・同意した時刻だけ。英文・録音・メールアドレスは保存しない。
// 任意の環境変数: MONTHLY_BUDGET_YEN（既定 2000）

import { getStore } from "@netlify/blobs";
import { ApiError } from "./errors.mjs";
import { JOB_ID } from "./jobs.mjs";

const STORE = "usage";
/**
 * 新しい提出だけを止めるスイッチ。問題が出たら true にして公開する（戻すときは false）。
 * 受け付け済みの提出は最後まで採点し、練習と過去の記録は使える。
 * Netlify で MONTHLY_BUDGET_YEN を 0 にして公開し直しても、同じように止まる（空にすると既定に戻り、止まらない）。
 */
const STOP_SUBMISSIONS = false;
/** 1日に受け付ける提出の数。失敗は回数に入れないが、際限なく繰り返せないようにする */
const DAILY_JOBS = 5;
/** 1つの提出で、同じ段階の AI を動かす回数（画面の自動のやり直しは、多くて4回） */
const RUNS_PER_STAGE = 6;
/** 最後に動いてからこの時間は「提出中」として枠を押さえる（関数の実行時間の上限は60秒） */
const ACTIVE_MS = 3 * 60 * 1000;
const KEEP_DAYS = 60;
/**
 * 1回動かすごとに足す費用の見積もり（円）。12/25 の提出1回の実費から見込んだ額
 * （聞き取り約5.9円、Sonnet の採点約4.9円）を切り上げたもの。実費の記録が増えたら見直す
 */
const STAGE_YEN = { audio: 6, feedback: 6 };
/** 1か月に新しく作るお手本音声の本数。課題は100本で、作った音声は保存して使い回す */
const MONTHLY_VOICES = 120;
/** 同意の文面を変えたら日付を変える（変える前の同意は無効になり、もう一度たずねる） */
export const CONSENT_VERSION = "2026-12-25";

const env = (key) => (globalThis.Netlify?.env?.get(key) ?? process.env[key] ?? "").trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let openStore = () => getStore({ name: STORE, consistency: "strong" });
/** テスト用：保存先を差し替える。 */
export function useStore(factory) {
  openStore = factory;
}

/** 日本時間の日付（YYYY-MM-DD） */
const dayOf = (now) => new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
const dayKey = (member, now) => `day/${dayOf(now)}/${member.id}`;
const budgetKey = (now) => `budget/${dayOf(now).slice(0, 7)}`;
const consentKey = (member) => `consent/${member.id}`;

export function monthlyBudget() {
  const yen = Number(env("MONTHLY_BUDGET_YEN") || 2000);
  return Number.isFinite(yen) && yen >= 0 ? yen : 0; // 書き間違いのときは止める側に倒す
}

export const isPaused = () => STOP_SUBMISSIONS || monthlyBudget() === 0;
export const pausedError = () =>
  new ApiError(
    503,
    "paused",
    "いまは新しい提出の受け付けを止めています。回数は減っていません。お手本での練習と、過去の記録は、そのまま使えます。",
  );

const read = async (store, key) =>
  (await store.getWithMetadata(key, { type: "json" }))?.data ?? null;

/** 読んでから書くまでに別の提出が書き換えていたら、読み直してやり直す。 */
async function update(store, key, change) {
  for (let i = 0; i < 20; i += 1) {
    const entry = await store.getWithMetadata(key, { type: "json" });
    const next = change(entry?.data ?? null);
    const { modified } = await store.setJSON(
      key,
      next,
      entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true },
    );
    if (modified) return next;
    await sleep(Math.random() * 40 * (i + 1));
  }
  throw new Error(`${key}: 書き込みが重なり続けました`);
}

/** 保存先の不調は「採点を始めない」に変える。 */
async function guarded(run) {
  try {
    return await run(openStore());
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(`usage store: ${err.message}`);
    throw new ApiError(
      503,
      "usage_unavailable",
      "回数の記録を確認できないため、採点を始めませんでした。少し待って、同じ録音を再提出してください。",
    );
  }
}

const isActive = (job, now) => !job.failed && now - job.last < ACTIVE_MS;
const isCounted = (job, now) => job.done || isActive(job, now);

/** 枠を1つ押さえて、この段階を動かしてよいかを決める。だめなら ApiError。 */
function reserve(record, { member, jobId, stage, now }) {
  const jobs = { ...record?.jobs };
  const job = jobs[jobId];
  if (!job && stage !== "audio")
    throw new ApiError(409, "unknown_job", "提出の記録が見つかりません。もう一度提出してください。");
  const others = Object.entries(jobs).filter(([id]) => id !== jobId).map(([, j]) => j);
  if (!job?.done && others.filter((j) => isCounted(j, now)).length >= member.dailyLimit) {
    if (others.filter((j) => j.done).length < member.dailyLimit)
      throw new ApiError(
        429,
        "in_progress",
        "ほかの提出を採点しています。3分ほど待ってから、もう一度提出してください。",
      );
    throw new ApiError(
      429,
      "daily_limit",
      `今日の採点（${member.dailyLimit}回）は終わりました。日本時間の0時を過ぎると、また提出できます。お手本を聴く練習は、今日も続けられます。`,
    );
  }
  if (!job && others.length >= DAILY_JOBS)
    throw new ApiError(
      429,
      "too_many_tries",
      "うまくいかない提出が続いたため、今日の受け付けを止めました。日本時間の0時を過ぎると、また提出できます。",
    );
  const runs = { ...job?.runs, [stage]: (job?.runs[stage] ?? 0) + 1 };
  if (runs[stage] > RUNS_PER_STAGE)
    throw new ApiError(429, "too_many_tries", "この録音の採点を終えられませんでした。もう一度録音してください。");
  jobs[jobId] = {
    at: job?.at ?? now,
    last: now,
    failed: false,
    done: job?.done ?? false,
    held: stage === "audio", // このあとの採点1回分の費用を押さえてあるか
    runs,
  };
  return { jobs };
}

/** 費用を足す。上限を超えるなら断る。 */
const charge = (yen) => (record) => {
  const total = (record?.yen ?? 0) + yen;
  if (total > monthlyBudget())
    throw new ApiError(
      429,
      "budget_reached",
      "アプリ全体の今月の採点が上限に達したため、受け付けを止めています。回数は減っていません。",
    );
  return { yen: total, runs: (record?.runs ?? 0) + 1 };
};
const refund = (yen) => (record) => ({ ...record, yen: record.yen - yen });

/**
 * 提出の1段階ぶんの記録係。AI を動かす直前に start、終わったら finish を呼ぶ。
 * 送られた内容の間違い（AI を動かす前に分かるもの）では start しないので、何も減らない。
 */
export function meter(member, jobId, stage, clock = Date.now) {
  let key = null;
  let budget = null;
  const settle = (ok) =>
    update(openStore(), key, (record) => {
      const job = record.jobs[jobId];
      const next = ok
        ? { ...job, done: job.done || stage === "feedback" }
        : { ...job, failed: true, held: false };
      return { jobs: { ...record.jobs, [jobId]: next } };
    });
  return {
    async start() {
      if (!JOB_ID.test(jobId))
        throw new ApiError(400, "outdated", "画面が古くなっています。ページを再読み込みしてから提出してください。");
      if (stage === "audio" && isPaused()) throw pausedError();
      const now = clock();
      await guarded(async (store) => {
        // 0時をまたいだ提出は、始めた日の回数に入れる
        const yesterday = dayKey(member, now - 24 * 3600 * 1000);
        const target = (await read(store, yesterday))?.jobs[jobId] ? yesterday : dayKey(member, now);
        let held = false;
        await update(store, target, (record) => {
          held = record?.jobs[jobId]?.held ?? false;
          return reserve(record, { member, jobId, stage, now });
        });
        key = target;
        budget = budgetKey(now);
        // 録音の聞き取りは採点の分も一緒に、採点は押さえた分がなければ（取り直し）その分だけ足す
        const wanted = stage === "audio" ? STAGE_YEN.audio + STAGE_YEN.feedback : STAGE_YEN.feedback;
        const yen = wanted - (held ? STAGE_YEN.feedback : 0);
        try {
          if (yen) await update(store, budget, charge(yen));
        } catch (err) {
          await settle(false);
          key = null;
          throw err;
        }
      });
    },
    async finish(ok) {
      if (!key) return;
      try {
        await settle(ok);
        // 聞き取りに失敗したら、採点の分は使わないので戻す
        if (!ok && stage === "audio") await update(openStore(), budget, refund(STAGE_YEN.feedback));
      } catch (err) {
        // 採点は終わっているので結果は返す。枠は ACTIVE_MS で自然に空く
        console.error(`usage not recorded: ${err.message}`);
      }
    },
  };
}

/**
 * 今月の費用の見積もりを1行にする。3時間ごとの掃除のときに記録へ残し、1日1回の確認で読む。
 * 8割に届いたら「要連絡」と付ける。
 */
export async function budgetLine(now = Date.now()) {
  const yen = (await read(openStore(), budgetKey(now)))?.yen ?? 0;
  const limit = monthlyBudget();
  return `usage-budget ${dayOf(now).slice(0, 7)}: ${yen}/${limit}円${yen >= limit * 0.8 ? " 要連絡（8割に到達）" : ""}`;
}

/** お手本音声を新しく1本作る前に呼ぶ。今月の本数を超えるか、記録できなければ ApiError。 */
export const claimVoice = (now = Date.now()) =>
  guarded((store) =>
    update(store, `voice/${dayOf(now).slice(0, 7)}`, (record) => {
      const made = record?.made ?? 0;
      if (made >= MONTHLY_VOICES)
        throw new ApiError(429, "voice_limit", "お手本音声を新しく作れる今月の本数に達しました。");
      return { made: made + 1 };
    }),
  );

/** 今日の残り回数 */
export const remainingToday = (member, now = Date.now()) =>
  guarded(async (store) => {
    const jobs = Object.values((await read(store, dayKey(member, now)))?.jobs ?? {});
    return Math.max(0, member.dailyLimit - jobs.filter((job) => isCounted(job, now)).length);
  });

/** 本人が画面でチェックを入れた同意を記録する。 */
export const recordConsent = (member, now = Date.now()) =>
  guarded((store) =>
    update(store, consentKey(member), () => ({ version: CONSENT_VERSION, at: now })),
  );

export const hasConsent = (member) =>
  guarded(async (store) => (await read(store, consentKey(member)))?.version === CONSENT_VERSION);

/** 古い回数の記録を消す（費用の合計と同意は残す）。消した件数を返す。 */
export async function cleanUpUsage(now = Date.now()) {
  const store = openStore();
  const oldest = dayOf(now - KEEP_DAYS * 24 * 3600 * 1000);
  const { blobs } = await store.list({ prefix: "day/" });
  const old = blobs.filter(({ key }) => key.split("/")[1] < oldest);
  await Promise.all(old.map(({ key }) => store.delete(key)));
  return old.length;
}
