// 保存してある採点結果の文字のうち、1日たったものを消す（3時間ごとに自動で動く）。
//
// 提出のときにも消しているが、それだけだと、次の提出がない限り残り続けるため。
// 長くても、作ってから約27時間で消える。AI は呼ばない。
// 1日の回数の記録も、60日たったものを消す。
// あわせて、今月の費用の見積もりを1行残す（上限の8割に届いたら「要連絡」）。

import { cleanUpJobs } from "../lib/jobs.mjs";
import { budgetLine, cleanUpUsage } from "../lib/usage.mjs";

export default async () => {
  const { removed, failed } = await cleanUpJobs();
  console.log(`analysis-jobs: ${removed} 件を削除`);
  console.log(await budgetLine());
  if (failed) throw new Error(`analysis-jobs の削除に失敗しました: ${failed}`);
  console.log(`usage: ${await cleanUpUsage()} 件を削除`);
};

export const config = { schedule: "0 */3 * * *" };
