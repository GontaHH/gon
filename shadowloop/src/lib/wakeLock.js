// 採点を待つあいだ、画面が自動で消えないようにする（消えると iPhone では通信が切れる）。
// 使えないブラウザでは何もしない。戻り値を呼ぶと解除する。
export function keepScreenOn() {
  if (typeof navigator === "undefined" || !navigator.wakeLock) return () => {};
  let lock = null;
  let released = false;
  const request = async () => {
    if (released || document.visibilityState !== "visible") return;
    try {
      lock = await navigator.wakeLock.request("screen");
      if (released) lock.release().catch(() => undefined);
    } catch {
      // 省電力モードなどで断られることがある
    }
  };
  request();
  document.addEventListener("visibilitychange", request);
  return () => {
    released = true;
    document.removeEventListener("visibilitychange", request);
    lock?.release().catch(() => undefined);
  };
}
