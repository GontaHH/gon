import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  countStreak,
  dayStatus,
  groupByDay,
  listAttempts,
  monthCells,
  streakMessage,
  weekKeys,
} from "../src/lib/studyCalendar.js";
import { computeStats } from "../src/lib/utils.js";
import { memberFor } from "../netlify/lib/access.mjs";
import { HOWTO_STEPS } from "../src/data/howto.js";

// 端末の時刻での日時を、保存されている形（UTC の文字列）にする
const at = (year, month, day, hour = 12, minute = 0) => ({
  id: `${month}-${day}-${hour}`,
  submittedAt: new Date(year, month - 1, day, hour, minute).toISOString(),
});
const daysOf = (...attempts) =>
  groupByDay(listAttempts({ a: { attempts } }));

test("連続日数は、今日まだでも昨日までの分を数え、1日空くと切れる", () => {
  const days = daysOf(at(2026, 12, 20), at(2026, 12, 22), at(2026, 12, 23), at(2026, 12, 24));
  assert.equal(countStreak(days, "2026-12-24"), 3);
  assert.equal(countStreak(days, "2026-12-25"), 3);
  assert.equal(countStreak(days, "2026-12-26"), 0);
  assert.equal(countStreak(new Map(), "2026-12-25"), 0);
});

test("同じ日の2回の提出は1日。月・年をまたいでも続く", () => {
  const days = daysOf(at(2026, 12, 31, 8), at(2026, 12, 31, 22), at(2027, 1, 1), at(2026, 12, 30));
  assert.equal(days.get("2026-12-31").length, 2);
  assert.equal(countStreak(days, "2027-01-01"), 3);
});

test("日付は端末の時刻の0時で区切る（日本時間・夏時間のある地域でも）", () => {
  const script = `
    import { groupByDay, listAttempts, countStreak, monthCells } from ${JSON.stringify(new URL("../src/lib/studyCalendar.js", import.meta.url).href)};
    const make = (list) => groupByDay(listAttempts({ a: { attempts: list.map((submittedAt) => ({ submittedAt })) } }));
    const days = make(process.argv[1].split(","));
    console.log(JSON.stringify([[...days.keys()], countStreak(days, process.argv[2]), monthCells(2026, 10).filter(Boolean).length]));
  `;
  const run = (TZ, times, today) =>
    JSON.parse(
      execFileSync(process.execPath, ["--input-type=module", "-e", script, times.join(","), today], {
        env: { ...process.env, TZ },
        encoding: "utf8",
      }),
    );
  // 日本時間 12/24 23:59 と 12/25 0:01（UTC ではどちらも 12/24）
  assert.deepEqual(
    run("Asia/Tokyo", ["2026-12-24T14:59:00Z", "2026-12-24T15:01:00Z"], "2026-12-25"),
    [["2026-12-24", "2026-12-25"], 2, 30],
  );
  // ニューヨークの夏時間の終わり（11/1）と始まり（3/8）をまたぐ
  assert.deepEqual(
    run("America/New_York", ["2026-10-31T16:00:00Z", "2026-11-01T17:00:00Z", "2026-11-02T17:00:00Z"], "2026-11-02"),
    [["2026-10-31", "2026-11-01", "2026-11-02"], 3, 30],
  );
  assert.equal(
    run("America/New_York", ["2026-03-07T17:00:00Z", "2026-03-08T16:00:00Z", "2026-03-09T16:00:00Z"], "2026-03-09")[1],
    3,
  );
});

test("印：やった・やっていない・今日・印なしを分ける", () => {
  const days = daysOf(at(2026, 12, 21), at(2026, 12, 23));
  const status = (key) => dayStatus(days, key, "2026-12-25");
  assert.equal(status("2026-12-20"), "none"); // はじめる前
  assert.equal(status("2026-12-21"), "done");
  assert.equal(status("2026-12-22"), "missed");
  assert.equal(status("2026-12-24"), "missed");
  assert.equal(status("2026-12-25"), "today");
  assert.equal(status("2026-12-26"), "none"); // これから
  assert.equal(dayStatus(new Map(), "2026-12-24", "2026-12-25"), "none");
});

test("月のカレンダーは月曜はじまりで、7の倍数にそろう", () => {
  const december = monthCells(2026, 11); // 12/1 は火曜
  assert.equal(december.indexOf("2026-12-01"), 1);
  assert.equal(december.filter(Boolean).length, 31);
  assert.equal(december.length % 7, 0);
  assert.equal(monthCells(2028, 1).filter(Boolean).length, 29);
  assert.deepEqual(
    [weekKeys("2026-12-27")[0], weekKeys("2026-12-27")[6]],
    ["2026-12-21", "2026-12-27"],
  );
});

test("プレビューと壊れた日時は数えない。ホームと学習実績は同じ集計を使う", () => {
  const store = {
    progress: {
      a: { attempts: [at(2026, 12, 24), { ...at(2026, 12, 23), isDemo: true }, { id: "x", submittedAt: "?" }] },
      b: { attempts: [at(2026, 12, 25)] },
    },
  };
  const stats = computeStats(store, "2026-12-25");
  assert.equal(stats.allAttempts.length, 2);
  assert.equal(stats.latestAttempt.themeId, "b");
  assert.equal(stats.streak, 2);
  assert.equal(stats.todayLabel, "FRIDAY, DECEMBER 25");
});

test("連続日数の一言は、次の提出で何日になるかと合う", () => {
  const days = daysOf(at(2026, 12, 23), at(2026, 12, 24));
  assert.match(streakMessage(days, 2, "2026-12-25"), /3日連続/);
  assert.match(streakMessage(days, 2, "2026-12-24"), /終わりました/);
  assert.match(streakMessage(days, 0, "2026-12-28"), /1日目/);
});

test("使い方：配る人の上限（1日1回）と、それに合う進め方を書く", () => {
  process.env.INVITE_CODES = "02:EFGH-6789";
  assert.equal(HOWTO_STEPS.length, 5);
  assert.equal(new Set(HOWTO_STEPS.map((step) => step.id)).size, 5);
  const { dailyLimit } = memberFor({ inviteCode: "EFGH-6789" });
  const text = JSON.stringify(HOWTO_STEPS);
  assert.match(text, new RegExp(`招待された方が採点を受けられるのは、1日${dailyLimit}回まで`));
  assert.doesNotMatch(text, /1日2回|2回目を同じ日/);
});

test("使い方：前回との比較や、なくなった画面の用語を書かない", () => {
  assert.doesNotMatch(
    JSON.stringify(HOWTO_STEPS),
    /前回|継続|改善|添削|気づき|Good Point|Development Point|Improve/,
  );
});
