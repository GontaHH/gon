// /api/analyze-shadowing を 3 段階（audio → feedback と sounds を並行）で呼び出す。

const STAGE_LABELS = {
  audio: "音声の聞き取り",
  feedback: "採点・添削",
  sounds: "音声変化の評価",
};

// サーバー側の上限（60秒）より少し短く待つ
const STAGE_TIMEOUT_MS = 58000;

export async function callAnalyzeStage(stage, form) {
  form.set("stage", stage);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STAGE_TIMEOUT_MS);
  const label = STAGE_LABELS[stage];
  try {
    const res = await fetch("/api/analyze-shadowing", {
      method: "POST",
      body: form,
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.error) {
      const fallback =
        res.status === 404
          ? "解析機能が見つかりません。最新版が公開されているか確認してください。"
          : res.status === 429
            ? "提出回数の上限に達しました。1分ほど待って再提出してください。"
            : [502, 503, 504].includes(res.status)
              ? "サーバーの応答が途切れました。少し待って、同じ録音を再提出してください。"
              : `サーバーが正常に応答しませんでした（HTTP ${res.status}）。`;
      const error = new Error(
        `${label}：${data?.error?.message || fallback}${data?.error?.requestId ? `［問い合わせ番号：${data.error.requestId}］` : ""}`,
      );
      error.code = data?.error?.code;
      throw error;
    }
    if (!data)
      throw new Error(
        `${label}：応答の形式を確認できませんでした。同じ録音を再提出してください。`,
      );
    return data;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        `${label}：待機時間を超えました。同じ録音を再提出すると未完了の処理を再開します。`,
      );
    }
    if (error instanceof TypeError) {
      throw new Error(
        `${label}：通信に失敗しました。接続を確認し、同じ録音を再提出してください。`,
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 3 段階の解析を進める。cache には途中結果が残るので、失敗後に同じ録音を再提出すると続きから再開できる。
 * @param {object} cache 同じ録音のあいだ使い回すオブジェクト
 * @param {(stage:string, ticket?:string) => Promise<any>} call
 * @param {(percent:number, message:string) => void} onProgress
 */
export async function runAnalysisPipeline(cache, call, onProgress) {
  if (!cache.expiresAt || Date.now() >= cache.expiresAt) {
    delete cache.ticket;
    delete cache.assessment;
    delete cache.sounds;
  }
  if (!cache.ticket) {
    onProgress(15, "1/2 録音を聴き取り、単語ごとに文字起こししています");
    const result = await call("audio");
    if (
      !result.ticket ||
      !Number.isFinite(result.expiresAt) ||
      result.expiresAt <= Date.now()
    ) {
      throw new Error(
        "音声の途中結果を確認できませんでした。もう一度提出してください。",
      );
    }
    cache.ticket = result.ticket;
    cache.expiresAt = result.expiresAt;
  }

  onProgress(
    45,
    "2/2 スクリプトへの書き込み・講評と、音声変化を評価しています",
  );
  const jobs = [];
  if (!cache.assessment) {
    jobs.push(
      call("feedback", cache.ticket).then((result) => {
        if (!result.assessment)
          throw new Error(
            "採点・添削の結果を取得できませんでした。もう一度提出してください。",
          );
        cache.assessment = result.assessment;
        onProgress(
          75,
          cache.sounds
            ? "添削結果をまとめています"
            : "添削が完了。音声変化の評価を待っています",
        );
      }),
    );
  }
  if (!cache.sounds) {
    jobs.push(
      call("sounds", cache.ticket).then((result) => {
        if (!result.soundChecks)
          throw new Error(
            "音声変化の評価を取得できませんでした。もう一度提出してください。",
          );
        cache.sounds = {
          soundChecks: result.soundChecks,
          soundMarks: result.soundMarks ?? [],
        };
        onProgress(
          75,
          cache.assessment
            ? "添削結果をまとめています"
            : "音声変化の評価が完了。添削を待っています",
        );
      }),
    );
  }
  const failed = (await Promise.allSettled(jobs)).find(
    (r) => r.status === "rejected",
  );
  if (failed) {
    if (["invalid_ticket", "expired_ticket"].includes(failed.reason?.code)) {
      delete cache.ticket;
      delete cache.expiresAt;
      delete cache.assessment;
      delete cache.sounds;
    }
    throw failed.reason;
  }
  if (!cache.assessment || !cache.sounds)
    throw new Error("評価が完了していません。もう一度提出してください。");
  return { ...cache.assessment, ...cache.sounds };
}
