// 招待コードの確認と、今日の残り回数（/api/invite）。AI は呼ばない。
//
// { code }                               → 同意が済んでいるか、残り回数、受け付けを止めているかを返す
// { code, consent: true, adult: true }   → 本人が画面で入れた2つのチェックを記録してから返す

import { memberFor } from "../lib/access.mjs";
import { ApiError } from "../lib/errors.mjs";
import { hasConsent, isPaused, pausedError, recordConsent, remainingToday } from "../lib/usage.mjs";

const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export default async (req) => {
  const body = (await req.json().catch(() => null)) ?? {};
  try {
    const member = memberFor({ inviteCode: body.code });
    if (body.consent === true && body.adult === true) {
      if (isPaused()) throw pausedError(); // 提出できないあいだは、同意も受け取らない
      await recordConsent(member);
    }
    return reply({
      consented: await hasConsent(member),
      remaining: await remainingToday(member),
      limit: member.dailyLimit,
      paused: isPaused(),
    });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    return reply({ error: { code: err.code, message: err.message } }, err.status);
  }
};

export const config = {
  path: "/api/invite",
  method: "POST",
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] },
};
