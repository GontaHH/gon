// 録音中のお手本再生（Web Audio）。
//
// iPhone（Safari / Chrome とも WebKit）は、タップ直後でない <audio>.play() を止める。
// Web Audio の AudioContext はタップ中に一度 resume() すれば、その後はタップなしで音を出せるため、
// 録音中のお手本はこちらで鳴らす。

let sharedContext = null;
const bufferCache = new Map(); // themeId -> Promise<AudioBuffer>
const stretchCache = new WeakMap(); // AudioBuffer -> Map(rate -> AudioBuffer)

export function getAudioContext() {
  if (sharedContext && sharedContext.state !== "closed") return sharedContext;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  sharedContext = new Ctor();
  return sharedContext;
}

/** タップの処理の中で同期的に呼ぶこと。音声エンジンを起動して、以降の再生を許可させる。 */
export function unlockAudioContext() {
  const ctx = getAudioContext();
  if (!ctx) return null;
  if (ctx.state !== "running") ctx.resume().catch(() => undefined);
  // 無音を 1 サンプル鳴らす（古い iOS はこれで解除される）
  try {
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = silent;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // 何もしない
  }
  return ctx;
}

/** マイク開始などで止まった音声エンジンを動かし直す。 */
export async function ensureRunning(ctx) {
  if (!ctx || ctx.state === "running") return true;
  try {
    await ctx.resume();
  } catch {
    return false;
  }
  return ctx.state === "running";
}

/** お手本音声を読み込んでデコードする（課題ごとにキャッシュ）。 */
export function loadReferenceBuffer(themeId) {
  if (!bufferCache.has(themeId)) {
    const promise = (async () => {
      const ctx = getAudioContext();
      if (!ctx) throw new Error("Web Audio unavailable");
      const res = await fetch(`/api/reference-audio/${themeId}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.arrayBuffer();
      return await new Promise((resolve, reject) => {
        // 古い Safari はコールバック形式のみ
        const result = ctx.decodeAudioData(data, resolve, reject);
        if (result && typeof result.then === "function") result.then(resolve, reject);
      });
    })();
    promise.catch(() => bufferCache.delete(themeId));
    bufferCache.set(themeId, promise);
  }
  return bufferCache.get(themeId);
}

/** 声の高さを変えずに速度を変えたバッファを返す（WSOLA）。 */
export function stretchedBuffer(ctx, buffer, rate) {
  if (!buffer || Math.abs(rate - 1) < 0.01) return buffer;
  let byRate = stretchCache.get(buffer);
  if (!byRate) {
    byRate = new Map();
    stretchCache.set(buffer, byRate);
  }
  const key = rate.toFixed(2);
  if (!byRate.has(key)) {
    const channels = [];
    for (let c = 0; c < buffer.numberOfChannels; c += 1) {
      channels.push(timeStretch(buffer.getChannelData(c), rate, buffer.sampleRate));
    }
    const out = ctx.createBuffer(channels.length, channels[0].length, buffer.sampleRate);
    channels.forEach((data, c) => out.getChannelData(c).set(data));
    byRate.set(key, out);
  }
  return byRate.get(key);
}

/**
 * 再生する。戻り値の stop() で止める。
 * @returns {{stop: () => void, startedAt: number, duration: number}}
 */
export function playBuffer(ctx, buffer, { volume = 0.9, offset = 0, onEnded } = {}) {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  source.connect(gain).connect(ctx.destination);
  let stopped = false;
  source.onended = () => {
    if (!stopped) onEnded?.();
  };
  source.start(0, Math.max(0, Math.min(offset, buffer.duration - 0.01)));
  return {
    startedAt: ctx.currentTime,
    duration: buffer.duration,
    stop() {
      stopped = true;
      try {
        source.stop();
      } catch {
        // すでに止まっている
      }
      source.disconnect();
      gain.disconnect();
    },
  };
}

/**
 * WSOLA による時間伸縮。rate < 1 で遅く（長く）なる。声の高さは変わらない。
 * @param {Float32Array} input
 * @param {number} rate 再生速度（0.75 なら 0.75 倍速）
 * @param {number} sampleRate
 */
export function timeStretch(input, rate, sampleRate) {
  const frame = Math.max(256, Math.round(sampleRate * 0.04)); // 約40ms
  const synthesisHop = Math.floor(frame / 2);
  const analysisHop = synthesisHop * rate;
  const tolerance = Math.round(sampleRate * 0.01); // ±10ms の範囲で波形が合う位置を探す
  const outLength = Math.ceil(input.length / rate);
  const output = new Float32Array(outLength + frame);
  const weight = new Float32Array(outLength + frame);
  const window = new Float32Array(frame);
  for (let i = 0; i < frame; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame);

  const corrStep = 4;
  let previous = 0;
  for (let k = 0; ; k += 1) {
    const outPos = k * synthesisHop;
    if (outPos >= outLength) break;
    const ideal = Math.round(k * analysisHop);
    let best = Math.min(ideal, Math.max(0, input.length - frame));
    if (k > 0) {
      const natural = previous + synthesisHop; // 前のフレームの自然な続き
      let bestScore = -Infinity;
      const from = Math.max(0, ideal - tolerance);
      const to = Math.min(input.length - frame, ideal + tolerance);
      for (let cand = from; cand <= to; cand += 2) {
        let score = 0;
        for (let i = 0; i < synthesisHop; i += corrStep) {
          const a = natural + i < input.length ? input[natural + i] : 0;
          score += a * input[cand + i];
        }
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
    }
    for (let i = 0; i < frame; i += 1) {
      const src = best + i;
      if (src >= input.length) break;
      output[outPos + i] += input[src] * window[i];
      weight[outPos + i] += window[i];
    }
    previous = best;
  }
  const result = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) result[i] = weight[i] > 1e-3 ? output[i] / weight[i] : 0;
  return result;
}
