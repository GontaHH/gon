// 招待コードを作って表示する（保存も送信もしない）。
//   node scripts/make-invites.mjs 10
// 表示された1行を、Netlify の環境変数 INVITE_CODES に入れる。
// 番号とコードの組なので、1人だけ止めたいときは、その組を消して公開し直す。だれに渡したかは手元で控える。

import { randomInt } from "node:crypto";

// 見間違えやすい文字（0 O 1 I L）は使わない
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const part = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join("");

const count = Math.min(100, Math.max(1, Number(process.argv[2]) || 10));
const codes = Array.from(
  { length: count },
  (_, i) => `${String(i + 1).padStart(2, "0")}:${part()}-${part()}`,
);
console.log(codes.join(", "));
