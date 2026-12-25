// 保存してある採点結果の文字のうち、1日たったものを消す（3時間ごとに自動で動く）。
//
// 提出のときにも消しているが、それだけだと、次の提出がない限り残り続けるため。
// 長くても、作ってから約27時間で消える。AI は呼ばない。

import { cleanUpJobs } from "../lib/jobs.mjs";

export default async () => {
  const { removed, failed } = await cleanUpJobs();
  console.log(`analysis-jobs: ${removed} 件を削除`);
  if (failed) throw new Error(`analysis-jobs の削除に失敗しました: ${failed}`);
};

export const config = { schedule: "0 */3 * * *" };
