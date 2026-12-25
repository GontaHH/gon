// /api/analyze-shadowing を 3 段階（audio → feedback と sounds を並行）で呼び出す。
//
// iPhone では、採点中に画面が消える・別のアプリに移る・回線が切り替わると通信が切れる。
// サーバーは切れたあとも採点を続けて結果を保存するので、同じ jobId で取り直せば続きを受け取れる
// （採点は二重に走らない）。画面からは自動で取り直し、もう一度提出する操作はいらない。

const STAGE_LABELS = {
  audio: "音声の聞き取り",
  feedback: "採点・添削",
  sounds: "音声変化の評価",
};

// サーバー側の上限（60秒）より少し短く待つ
const STAGE_TIMEOUT_MS = 58000;

/** サーバーのエラーのうち、自動でやり直すもの */
const RETRY_BY_CODE = {
  still_running: "running",
  ai_busy: "busy",
  ai_slow: "slow",
  ai_failed: "failed",
  bad_request: "connection",
  usage_unavailable: "failed",
};
/** 失敗ではなくお知らせ。どの段階かや問い合わせ番号を付けずに、文だけを見せる */
const NOTICES = new Set([
  "invite_required",
  "invite_invalid",
  "consent_required",
  "in_progress",
  "daily_limit",
  "too_many_tries",
  "budget_reached",
  "outdated",
]);
/** やり直しの上限と、1回目からの待ち時間（ミリ秒）。通信切れの取り直しは採点をやり直さない。 */
const RETRY_PLAN = {
  connection: [500, 1500, 3000, 5000, 8000, 12000],
  running: [1000, 1000, 1000, 1000],
  busy: [15000, 30000],
  slow: [500],
  failed: [1500],
};

const retryable = (kind, message) => Object.assign(new Error(message), { retry: kind });

/** 提出1回ぶんの id。先頭は作った時刻（サーバーが古い結果を消す目安に使う）。 */
export function createJobId(now = Date.now()) {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${now.toString(36)}-${random}`;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 画面が表示されていて、ネットにつながっている状態になるまで待つ。 */
function whenReachable() {
  if (typeof document === "undefined") return Promise.resolve();
  const ready = () => document.visibilityState === "visible" && navigator.onLine !== false;
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!ready()) return;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", check);
  });
}

/**
 * 1 段階を、通信が切れたら自動で取り直しながら最後まで進める。
 * @param {string} stage
 * @param {() => FormData} makeForm 送る内容（毎回作り直す。同じ jobId を入れること）
 */
export async function submitStage(
  stage,
  makeForm,
  { call = callAnalyzeStage, sleep = wait, reachable = whenReachable, onRetry } = {},
) {
  const used = {};
  for (;;) {
    try {
      const form = makeForm();
      // 採点が時間内に終わらなかったら、次は速いモデルで採点してもらう
      if (used.slow) form.set("fast", "1");
      return await call(stage, form);
    } catch (error) {
      const kind = error.retry;
      const count = used[kind] ?? 0;
      if (!kind || count >= RETRY_PLAN[kind].length) throw error;
      used[kind] = count + 1;
      if (kind === "connection") onRetry?.();
      await reachable();
      await sleep(RETRY_PLAN[kind][count]);
    }
  }
}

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
            ? "短い時間に通信が集中しました。1分ほど待って再提出してください。"
            : [502, 503, 504].includes(res.status)
              ? "サーバーの応答が途切れました。少し待って、同じ録音を再提出してください。"
              : `サーバーが正常に応答しませんでした（HTTP ${res.status}）。`;
      const code = data?.error?.code;
      const error = new Error(
        NOTICES.has(code)
          ? data.error.message
          : `${label}：${data?.error?.message || fallback}${data?.error?.requestId ? `［問い合わせ番号：${data.error.requestId}］` : ""}`,
      );
      error.code = code;
      error.retry =
        RETRY_BY_CODE[error.code] ??
        ([502, 503, 504].includes(res.status)
          ? "connection"
          : res.status === 429
            ? "busy"
            : undefined);
      throw error;
    }
    // 途中で切れた応答（JSON の終わりまで届いていない）
    if (!data)
      throw retryable(
        "connection",
        `${label}：応答が途中で途切れました。接続を確認し、同じ録音を再提出してください。`,
      );
    return data;
  } catch (error) {
    if (controller.signal.aborted) {
      throw retryable(
        "connection",
        `${label}：待機時間を超えました。同じ録音を再提出すると未完了の処理を再開します。`,
      );
    }
    if (error instanceof TypeError) {
      throw retryable(
        "connection",
        `${label}：通信に失敗しました。接続を確認し、同じ録音を再提出してください。`,
      );
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 途中結果を捨てて、新しい jobId で最初から始められるようにする。 */
function startOver(cache) {
  delete cache.ticket;
  delete cache.expiresAt;
  delete cache.assessment;
  delete cache.sounds;
  cache.jobId = createJobId();
}

/**
 * 3 段階の解析を進める。cache には途中結果が残るので、失敗後に同じ録音を再提出すると続きから再開できる。
 * @param {object} cache 同じ録音のあいだ使い回すオブジェクト
 * @param {(stage:string, ticket?:string) => Promise<any>} call
 * @param {(percent:number, message:string) => void} onProgress
 */
export async function runAnalysisPipeline(cache, call, onProgress, restarted = false) {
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
        if (!Array.isArray(result.soundMarks))
          throw new Error(
            "音声変化の評価を取得できませんでした。もう一度提出してください。",
          );
        cache.sounds = { soundMarks: result.soundMarks };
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
      // 途中結果の有効期限（15分）が切れるほど長く中断したときは、1度だけ最初からやり直す
      startOver(cache);
      if (!restarted) return runAnalysisPipeline(cache, call, onProgress, true);
    }
    throw failed.reason;
  }
  if (!cache.assessment || !cache.sounds)
    throw new Error("評価が完了していません。もう一度提出してください。");
  return { ...cache.assessment, ...cache.sounds };
}
