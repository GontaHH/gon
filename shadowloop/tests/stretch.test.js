import { test } from "node:test";
import assert from "node:assert/strict";
import { timeStretch } from "../src/lib/referencePlayer.js";

function zeroCrossings(data, from, to) {
  let n = 0;
  for (let i = from + 1; i < to; i += 1) if (data[i - 1] < 0 && data[i] >= 0) n += 1;
  return n;
}

test("timeStretch は長さを変えても音の高さを保つ", () => {
  const sampleRate = 24000;
  const input = new Float32Array(sampleRate * 2);
  for (let i = 0; i < input.length; i += 1) input[i] = Math.sin((2 * Math.PI * 220 * i) / sampleRate);
  for (const rate of [0.75, 0.9]) {
    const out = timeStretch(input, rate, sampleRate);
    assert.equal(out.length, Math.ceil(input.length / rate));
    // 中央の 1 秒間の周波数（上向きのゼロ交差の数）が 220Hz のまま
    const mid = Math.floor(out.length / 2);
    const hz = zeroCrossings(out, mid - sampleRate / 2, mid + sampleRate / 2);
    assert.ok(Math.abs(hz - 220) <= 3, `rate ${rate}: ${hz}Hz`);
    const peak = out.slice(mid - 2000, mid + 2000).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.ok(peak > 0.8, `rate ${rate}: peak ${peak}`);
  }
});
