// だれが提出しているかを確かめる。
//
// いまは10人の試用のために、配った招待コードで見分ける。ログインや会員の判定に替えるときは、
// この memberFor を差し替える。回数や費用の記録（usage.mjs）は、返す id と dailyLimit しか見ない。
//
// 必要な環境変数: INVITE_CODES（例 "01:ABCD-2345, 02:EFGH-6789"。scripts/make-invites.mjs で作る）
// 番号 01 はアプリを作っている本人のコード。1日の回数だけがほかの人と違う。

import { ApiError } from "./errors.mjs";

/** 1日に採点できる回数 */
const DAILY_LIMIT = 1;
const OWNER_SLOT = "01";
const OWNER_DAILY_LIMIT = 2;

const env = (key) => (globalThis.Netlify?.env?.get(key) ?? process.env[key] ?? "").trim();

/** 全角・小文字・区切りの違いは同じコードとして扱う。 */
const normalize = (code) =>
  String(code ?? "")
    .slice(0, 100)
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/** INVITE_CODES を { コード → 番号 } にする。短すぎるコード（当てられやすい）は使わない。 */
function inviteCodes() {
  const codes = new Map();
  for (const entry of env("INVITE_CODES").split(/[\s,]+/)) {
    const [, slot, code] = entry.match(/^([0-9A-Za-z]{1,12}):(.+)$/) ?? [];
    if (slot && normalize(code).length >= 8) codes.set(normalize(code), slot);
  }
  return codes;
}

/** 提出した人。確かめられなければ ApiError。 */
export function memberFor({ inviteCode }) {
  const codes = inviteCodes();
  // 設定を忘れたまま公開しても、だれでも使える状態にはしない
  if (!codes.size)
    throw new ApiError(500, "not_configured", "招待コードの設定（INVITE_CODES）がありません。");
  if (!normalize(inviteCode))
    throw new ApiError(401, "invite_required", "採点には招待コードが必要です。");
  const slot = codes.get(normalize(inviteCode));
  if (!slot)
    throw new ApiError(401, "invite_invalid", "この招待コードは使えません。もう一度確かめてください。");
  return { id: `invite-${slot}`, dailyLimit: slot === OWNER_SLOT ? OWNER_DAILY_LIMIT : DAILY_LIMIT };
}
