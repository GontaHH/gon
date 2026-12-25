// 招待コード（試用の10人に配る）。この端末に残し、提出のたびにサーバーへ送る。
// 学習データのリセットでは消さない（消すと、もう一度入力が必要になるため）。

const KEY = "shadow-loop-invite";

export const savedInvite = () => window.localStorage.getItem(KEY) ?? "";
export const saveInvite = (code) => window.localStorage.setItem(KEY, code);

/** 提出を止めて、招待コードの画面を開くべきエラー */
export const NEEDS_INVITE = new Set(["invite_required", "invite_invalid", "consent_required"]);

/**
 * コードを確かめ、今日の残り回数を受け取る。
 * @param {string} code
 * @param {{consent?: boolean, adult?: boolean}} [agreed] 本人が画面で入れたチェック
 * @returns {Promise<{consented: boolean, remaining: number, limit: number, paused: boolean}>}
 */
export async function checkInvite(code, agreed = {}) {
  let res;
  try {
    res = await fetch("/api/invite", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, ...agreed }),
    });
  } catch {
    throw new Error("通信に失敗しました。接続を確認して、もう一度お試しください。");
  }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  throw new Error(
    data?.error?.message ??
      (res.status === 429
        ? "確認が続いています。1分ほど待って、もう一度お試しください。"
        : "招待コードを確認できませんでした。少し待って、もう一度お試しください。"),
  );
}
