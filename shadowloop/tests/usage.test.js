import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memberFor } from "../netlify/lib/access.mjs";
import {
  budgetLine,
  claimVoice,
  cleanUpUsage,
  hasConsent,
  meter,
  monthlyBudget,
  recordConsent,
  remainingToday,
  useStore,
} from "../netlify/lib/usage.mjs";
import { execFileSync } from "node:child_process";
import invite from "../netlify/functions/invite.mjs";
import { createJobId } from "../src/lib/api.js";
import { memoryStore } from "./memory-store.js";

const NOON = Date.parse("2027-01-10T12:00:00+09:00");
const member = { id: "invite-01", dailyLimit: 2 };
let store;
let now;
beforeEach(() => {
  store = memoryStore();
  useStore(() => store);
  now = NOON;
  process.env.INVITE_CODES = "01:ABCD-2345, 02:EFGH-6789";
  delete process.env.MONTHLY_BUDGET_YEN;
});

const run = async (jobId, stage, ok = true, who = member) => {
  const usage = meter(who, jobId, stage, () => now);
  await usage.start();
  await usage.finish(ok);
};
const grade = async (jobId = createJobId(now), who = member) => {
  await run(jobId, "audio", true, who);
  await run(jobId, "feedback", true, who);
  return jobId;
};
const refused = (code) => (err) => err.code === code || assert.fail(`${err.code}: ${err.message}`);
const left = (who = member) => remainingToday(who, now);
const spent = async () => (await store.getWithMetadata("budget/2027-01"))?.data.yen ?? 0;

test("招待した人は1日1回まで", async () => {
  const guest = memberFor({ inviteCode: "EFGH-6789" });
  await grade(createJobId(now), guest);
  assert.equal(await left(guest), 0);
  await assert.rejects(run(createJobId(now), "audio", true, guest), (err) => /今日の採点（1回）/.test(err.message));
});

test("本人は1日2回まで。3回目は AI を動かす前に断り、費用も増えない", async () => {
  assert.equal(await left(), 2);
  await grade();
  assert.equal(await left(), 1);
  await grade();
  assert.equal(await left(), 0);
  const before = await spent();
  await assert.rejects(run(createJobId(now), "audio"), refused("daily_limit"));
  assert.equal(await spent(), before);
  assert.equal(await left({ ...member, id: "invite-02" }), 2, "ほかの人の回数には響かない");
});

test("日本時間の0時で回数が戻る", async () => {
  now = Date.parse("2027-01-10T23:50:00+09:00");
  await grade();
  await grade();
  now = Date.parse("2027-01-10T23:59:59+09:00");
  await assert.rejects(run(createJobId(now), "audio"), refused("daily_limit"));
  now += 1000;
  assert.equal(await left(), 2);
  await grade();
});

test("0時をまたいで終わった提出は、始めた日の回数に入れる", async () => {
  now = Date.parse("2027-01-10T23:59:50+09:00");
  const id = createJobId(now);
  await run(id, "audio");
  now += 20 * 1000;
  await run(id, "feedback");
  assert.equal(await left(), 2);
  assert.equal(await remainingToday(member, NOON), 1);
});

test("失敗した提出は回数を戻し、同じ録音の再提出で続きから終えると1回だけ数える", async () => {
  const id = createJobId(now);
  await run(id, "audio");
  assert.equal(await left(), 1, "提出中は枠を押さえる");
  await run(id, "feedback", false);
  assert.equal(await left(), 2);
  await run(id, "feedback");
  assert.equal(await left(), 1);
});

test("失敗している間に枠が埋まったら、続きの採点も2回を超えない", async () => {
  const id = createJobId(now);
  await run(id, "audio");
  await run(id, "feedback", false);
  await grade();
  await grade();
  await assert.rejects(run(id, "feedback"), refused("daily_limit"));
});

test("2台から同時に提出しても、2回を超えない", async () => {
  await grade();
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => meter(member, createJobId(now), "audio", () => now).start()),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  results.filter((r) => r.status === "rejected").forEach((r) => refused("in_progress")(r.reason));
});

test("途中で止まった提出の枠は、3分で空く", async () => {
  await run(createJobId(now), "audio");
  await run(createJobId(now), "audio");
  assert.equal(await left(), 0);
  now += 3 * 60 * 1000;
  assert.equal(await left(), 2);
});

test("失敗の繰り返しは、1日5つの提出・1段階6回で止める", async () => {
  for (let i = 0; i < 5; i += 1) await run(createJobId(now), "audio", false);
  await assert.rejects(run(createJobId(now), "audio"), refused("too_many_tries"));
  const id = createJobId(now);
  const other = { ...member, id: "invite-02" };
  await run(id, "audio", true, other);
  for (let i = 0; i < 6; i += 1) await run(id, "feedback", false, other);
  await assert.rejects(run(id, "feedback", true, other), refused("too_many_tries"));
});

test("録音を送っていない提出では採点できない", async () => {
  await assert.rejects(run(createJobId(now), "feedback"), refused("unknown_job"));
  await assert.rejects(run("", "audio"), refused("outdated"));
});

test("アプリ全体の1か月の費用が上限に届いたら、新しい提出を断る。受け付けた分は最後まで採点する", async () => {
  process.env.MONTHLY_BUDGET_YEN = "24";
  const id = createJobId(now);
  await grade();
  assert.equal(await spent(), 12);
  await run(id, "audio", true, { ...member, id: "invite-02" });
  await assert.rejects(run(createJobId(now), "audio"), refused("budget_reached"));
  assert.equal(await left(), 1, "断られた分は回数に入らない");
  assert.equal(await spent(), 24, "採点の分も、受け付けたときに押さえる");
  await run(id, "feedback", true, { ...member, id: "invite-02" });
  assert.equal(await spent(), 24);
  now = Date.parse("2027-02-01T00:00:00+09:00");
  await grade();
});

test("取り直しを含めても、費用の見積もりは上限を超えない", async () => {
  process.env.MONTHLY_BUDGET_YEN = "30";
  const id = createJobId(now);
  await run(id, "audio", false);
  assert.equal(await spent(), 5, "聞き取りに失敗したら、採点の分は戻す");
  await run(id, "audio");
  assert.equal(await spent(), 17);
  await run(id, "feedback", false);
  assert.equal(await spent(), 17);
  await run(id, "feedback", false);
  assert.equal(await spent(), 24, "採点の取り直しは、その分だけ足す");
  await assert.rejects(run(id, "feedback"), refused("budget_reached"));
  await assert.rejects(run(createJobId(now), "audio"), refused("budget_reached"));
  assert.equal(await spent(), 24);
  assert.equal(await left(), 2);
});

test("同時に提出が重なっても、費用の見積もりは上限を超えない", async () => {
  process.env.MONTHLY_BUDGET_YEN = "40";
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      meter({ id: `invite-1${i}`, dailyLimit: 1 }, createJobId(now), "audio", () => now).start(),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 3);
  results.filter((r) => r.status === "rejected").forEach((r) => refused("budget_reached")(r.reason));
  assert.equal(await spent(), 36);
});

test("既定の月2,000円に、10人の1週間（1日1回）と本人の1か月（1日2回）、失敗2割増しが収まる", async () => {
  const grades = (10 * 7 * 1 + 31 * 2) * 1.2;
  await grade();
  assert.ok(grades * (await spent()) <= monthlyBudget(), `${grades * (await spent())}円`);
  assert.equal(monthlyBudget(), 2000);
});

test("費用の上限を0にする・書き間違えると、新しい提出を断る。空なら既定の2,000円に戻る", async () => {
  for (const value of ["0", " 0 ", "０", "4,000円"]) {
    process.env.MONTHLY_BUDGET_YEN = value;
    await assert.rejects(run(createJobId(now), "audio"), refused("paused"), value);
  }
  for (const value of ["", " "]) {
    process.env.MONTHLY_BUDGET_YEN = value;
    assert.equal(monthlyBudget(), 2000);
  }
});

test("受け付けを止めても、受け付け済みの提出は最後まで採点し、断った分は回数にも失敗にも数えない", async () => {
  const id = createJobId(now);
  await run(id, "audio");
  const before = await spent();
  process.env.MONTHLY_BUDGET_YEN = "0";
  for (let i = 0; i < 6; i += 1) await assert.rejects(run(createJobId(now), "audio"), refused("paused"));
  await run(id, "feedback");
  assert.equal(await spent(), before);
  assert.equal(await left(), 1);
  delete process.env.MONTHLY_BUDGET_YEN;
  await grade();
  assert.equal(await left(), 0);
});

test("記録できないときは採点を始めない", async () => {
  useStore(() => {
    throw new Error("down");
  });
  await assert.rejects(run(createJobId(now), "audio"), refused("usage_unavailable"));
});

test("招待コードは、書き方の違いを許し、設定がなければだれも通さない", () => {
  for (const inviteCode of ["ABCD-2345", "abcd2345", " ＡＢＣＤ－２３４５ "])
    assert.deepEqual(memberFor({ inviteCode }), { id: "invite-01", dailyLimit: 2 });
  assert.throws(() => memberFor({ inviteCode: "ABCD-2346" }), refused("invite_invalid"));
  assert.throws(() => memberFor({ inviteCode: null }), refused("invite_required"));
  process.env.INVITE_CODES = "01:ABC, こわれた設定";
  assert.throws(() => memberFor({ inviteCode: "ABC" }), refused("not_configured"));
  delete process.env.INVITE_CODES;
  assert.throws(() => memberFor({ inviteCode: "ABCD-2345" }), refused("not_configured"));
});

test("招待コードを作る道具の1行は、そのまま INVITE_CODES として使える。01（本人）は1日2回、ほかは1日1回", () => {
  const line = execFileSync(process.execPath, ["scripts/make-invites.mjs", "11"], { encoding: "utf8" });
  process.env.INVITE_CODES = line;
  const pairs = line.trim().split(", ").map((pair) => pair.split(":"));
  assert.equal(new Set(pairs.map(([, code]) => code)).size, 11);
  for (const [slot, inviteCode] of pairs)
    assert.deepEqual(memberFor({ inviteCode }), { id: `invite-${slot}`, dailyLimit: slot === "01" ? 2 : 1 });
});

test("今月の費用が上限の8割に届いたら、記録の1行に「要連絡」が付く", async () => {
  process.env.MONTHLY_BUDGET_YEN = "30";
  await grade();
  assert.equal(await budgetLine(now), "usage-budget 2027-01: 12/30円");
  await grade();
  assert.equal(await budgetLine(now), "usage-budget 2027-01: 24/30円 要連絡（8割に到達）");
});

test("同意は、2つのチェックがそろったときだけ記録する", async () => {
  const ask = async (body) => {
    const res = await invite(new Request("http://x/api/invite", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, ...(await res.json()) };
  };
  const code = "ABCD-2345";
  assert.deepEqual(await ask({ code }), { status: 200, consented: false, remaining: 2, limit: 2, paused: false });
  assert.equal((await ask({ code, consent: true })).consented, false);
  assert.equal((await ask({ code, adult: true })).consented, false);
  assert.equal((await ask({ code, consent: true, adult: true })).consented, true);
  assert.equal((await ask({ code })).consented, true);
  assert.deepEqual(await ask({ code: "EFGH-6789" }), { status: 200, consented: false, remaining: 1, limit: 1, paused: false }, "ほかの人の同意にはならない");
  process.env.MONTHLY_BUDGET_YEN = "0";
  assert.equal((await ask({ code })).paused, true);
  assert.equal((await ask({ code: "EFGH-6789", consent: true, adult: true })).error.code, "paused");
  const wrong = await ask({ code: "ZZZZ-9999", consent: true, adult: true });
  assert.deepEqual([wrong.status, wrong.error.code], [401, "invite_invalid"]);
});

test("60日たった回数の記録だけを消し、同意と費用の合計は残す", async () => {
  await recordConsent(member, now);
  await grade();
  now += 61 * 24 * 3600 * 1000;
  await grade();
  assert.equal(await cleanUpUsage(now), 1);
  assert.equal(await hasConsent(member), true);
  assert.equal(await spent(), 12);
  assert.equal(await left(), 1);
});

test("お手本音声を新しく作るのは、アプリ全体で月120本まで。記録できなければ作らない", async () => {
  for (let i = 0; i < 120; i += 1) await claimVoice(now);
  await assert.rejects(claimVoice(now), refused("voice_limit"));
  assert.equal(await spent(), 0, "採点の費用の上限とは別に数える");
  await claimVoice(Date.parse("2027-02-01T00:00:00+09:00"));
  useStore(() => {
    throw new Error("down");
  });
  await assert.rejects(claimVoice(now), refused("usage_unavailable"));
});
