// 録音をこの端末の IndexedDB に保存する（前回の自分と聴き比べるため）。サーバーには保存しない。

const DB_NAME = "shadow-loop-recordings";
const STORE = "recordings";
const MAX_RECORDINGS = 60;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: "id" });
      store.createIndex("savedAt", "savedAt");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const result = fn(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(result?.result ?? result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      }),
  );
}

export async function saveRecording(id, themeId, blob) {
  try {
    await run("readwrite", (store) =>
      store.put({ id, themeId, blob, savedAt: Date.now() }),
    );
    await pruneRecordings();
    return true;
  } catch {
    return false;
  }
}

export async function loadRecording(id) {
  try {
    const record = await run("readonly", (store) => store.get(id));
    return record?.blob ?? null;
  } catch {
    return null;
  }
}

export async function deleteAllRecordings() {
  try {
    await run("readwrite", (store) => store.clear());
  } catch {
    // 保存先が使えない環境では何もしない
  }
}

/** 保存日数を過ぎたもの・件数の上限を超えた古いものを消す。 */
export async function pruneRecordings(retentionDays = 90) {
  const all = await run("readonly", (store) => store.getAll());
  const limit = Date.now() - retentionDays * 86400000;
  const sorted = (all ?? []).sort((a, b) => b.savedAt - a.savedAt);
  const remove = sorted
    .filter((item, index) => index >= MAX_RECORDINGS || item.savedAt < limit)
    .map((item) => item.id);
  if (!remove.length) return;
  await run("readwrite", (store) => remove.forEach((id) => store.delete(id)));
}
