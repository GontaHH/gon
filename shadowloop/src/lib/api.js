

export async function callAnalyzeStage(e, t) {
  t.set(`stage`, e);
  let n = new AbortController(),
    r = setTimeout(() => n.abort(), 29e3),
    i = {
      audio: `音声の聞き取り`,
      feedback: `採点・添削`,
      sounds: `音声変化の評価`
    }[e];
  try {
    let e = await fetch(`/api/analyze-shadowing`, {
        method: `POST`,
        body: t,
        signal: n.signal,
        headers: {
          accept: `application/json`
        }
      }),
      r = await e.json().catch(() => null);
    if (!e.ok || r?.error) {
      let t = e.status === 404 ? `解析機能が見つかりません。最新版が公開されているか確認してください。` : e.status === 429 ? `提出回数の上限に達しました。1分ほど待って再提出してください。` : [502, 503, 504].includes(e.status) ? `サーバーの応答が途切れました。少し待って、同じ録音を再提出してください。` : `サーバーが正常に応答しませんでした（HTTP ${e.status}）。`,
        n = Error(`${i}：${r?.error?.message || t}${r?.error?.requestId ? `［問い合わせ番号：${r.error.requestId}］` : ``}`);
      throw n.code = r?.error?.code, n;
    }
    if (!r) throw Error(`${i}：応答の形式を確認できませんでした。同じ録音を再提出してください。`);
    return r;
  } catch (e) {
    throw n.signal.aborted ? Error(`${i}：待機時間を超えました。同じ録音を再提出すると未完了の処理を再開します。`) : e instanceof TypeError ? Error(`${i}：通信に失敗しました。接続を確認し、同じ録音を再提出してください。`) : e;
  } finally {
    clearTimeout(r);
  }
}

export async function runAnalysisPipeline(e, t, n) {
  if ((!e.expiresAt || Date.now() >= e.expiresAt) && (delete e.ticket, delete e.assessment, delete e.soundChecks), !e.ticket) {
    n(15, `1/2 音声の発音と音のつながりを聴き取っています`);
    let r = await t(`audio`);
    if (!r.ticket || !Number.isFinite(r.expiresAt) || r.expiresAt <= Date.now()) throw Error(`音声の途中結果を確認できませんでした。もう一度提出してください。`);
    e.ticket = r.ticket, e.expiresAt = r.expiresAt;
  }
  n(45, `2/2 採点・添削と、5種類の音声変化を評価しています`);
  let r = [];
  e.assessment || r.push(t(`feedback`, e.ticket).then(t => {
    if (!t.assessment) throw Error(`採点・添削の結果を取得できませんでした。もう一度提出してください。`);
    e.assessment = t.assessment, n(75, e.soundChecks ? `評価結果をまとめています` : `採点・添削が完了。音声変化の評価を待っています`);
  })), e.soundChecks || r.push(t(`sounds`, e.ticket).then(t => {
    if (!t.soundChecks) throw Error(`音声変化の評価を取得できませんでした。もう一度提出してください。`);
    e.soundChecks = t.soundChecks, n(75, e.assessment ? `評価結果をまとめています` : `音声変化の評価が完了。採点・添削を待っています`);
  }));
  let i = (await Promise.allSettled(r)).find(e => e.status === `rejected`);
  if (i?.status === `rejected`) throw [`invalid_ticket`, `expired_ticket`].includes(i.reason?.code) && (delete e.ticket, delete e.expiresAt, delete e.assessment, delete e.soundChecks), i.reason;
  if (!e.assessment || !e.soundChecks) throw Error(`評価が完了していません。もう一度提出してください。`);
  return {
    ...e.assessment,
    soundChecks: e.soundChecks
  };
}
