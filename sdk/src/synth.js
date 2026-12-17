// The neural side: tokens -> mel (encoder + length regulation + Euler flow matching) -> Vocos -> iSTFT -> audio.
// Mirrors MatchaTaigi.synthesise + Vocos.decode in taigi_tts_lib. `ort` is onnxruntime-web or onnxruntime-node.

export const SAMPLE_RATE = 24000;
export const N_MELS = 100;
const N_FFT = 1024, HOP = 256, N_BINS = N_FFT / 2 + 1;
const f32 = Math.fround;

// ---------------------------------------------------------------- seeded Gaussian noise
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(n, seed) {
  const rnd = mulberry32(seed), out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const u = 1 - rnd(), v = rnd();
    const r = Math.sqrt(-2 * Math.log(u)), th = 2 * Math.PI * v;
    out[i] = r * Math.cos(th);
    if (i + 1 < n) out[i + 1] = r * Math.sin(th);
  }
  return out;
}

// ---------------------------------------------------------------- iSTFT (torch.istft, hann, center=True)
class FFT {
  constructor(n) {
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
  }
  /** in-place inverse DFT (no 1/n scaling): x[n] = sum X[k] e^{+2 pi i k n / N} */
  inverse(re, im) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let s = 0; s < n; s += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step], si = this.sin[k * step];
          const a = s + k, b = a + half;
          const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
        }
      }
    }
  }
}

const fft = new FFT(N_FFT);
const WINDOW = (() => {
  const w = new Float64Array(N_FFT);
  for (let n = 0; n < N_FFT; n++) w[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT);
  return w;
})();

/** re, im: [513, F] row-major -> audio of hop*(F-1) samples */
export function istft(re, im, F) {
  const total = N_FFT + HOP * (F - 1);
  const y = new Float64Array(total), env = new Float64Array(total);
  const bufR = new Float64Array(N_FFT), bufI = new Float64Array(N_FFT);
  for (let f = 0; f < F; f++) {
    // Hermitian spectrum; irfft ignores the imaginary parts of DC and Nyquist
    for (let k = 0; k < N_BINS; k++) { bufR[k] = re[k * F + f]; bufI[k] = im[k * F + f]; }
    bufI[0] = 0; bufI[N_BINS - 1] = 0;
    for (let k = N_BINS; k < N_FFT; k++) { bufR[k] = bufR[N_FFT - k]; bufI[k] = -bufI[N_FFT - k]; }
    fft.inverse(bufR, bufI);
    const off = f * HOP;
    for (let n = 0; n < N_FFT; n++) {
      y[off + n] += (bufR[n] / N_FFT) * WINDOW[n];
      env[off + n] += WINDOW[n] * WINDOW[n];
    }
  }
  const start = N_FFT / 2, len = HOP * (F - 1);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) { const e = env[start + i]; out[i] = e > 1e-11 ? y[start + i] / e : 0; }
  return out;
}

// ---------------------------------------------------------------- the acoustic model
export class Synthesizer {
  /**
   * ort: the onnxruntime module; sessions: {encoder, flow, vocos} InferenceSessions; meta: {mel_mean, mel_std}
   */
  constructor(ort, sessions, meta) {
    this.ort = ort;
    this.s = sessions;
    this.melMean = meta.mel_mean;
    this.melStd = meta.mel_std;
  }

  /** tokens [[8 ints], ...] -> {mel Float32Array [100, frames], frames} */
  async mel(tokens, { seed = 1, steps = 10, temperature = 0.667, lengthScale = 1.0, noise = null } = {}) {
    const { ort } = this;
    const L = tokens.length;
    const tok = new BigInt64Array(L * 8);
    for (let l = 0; l < L; l++) for (let f = 0; f < 8; f++) tok[l * 8 + f] = BigInt(tokens[l][f]);
    const enc = await this.s.encoder.run({ tok: new ort.Tensor("int64", tok, [1, L, 8]) });
    const mu = enc.mu.data, logw = enc.logw.data;
    // durations (float32 as torch): w_ceil = ceil(exp(logw)) * length_scale
    const cum = new Float32Array(L);
    let acc = 0;
    for (let l = 0; l < L; l++) {
      const w = f32(Math.ceil(f32(Math.exp(logw[l]))) * lengthScale);
      acc = f32(acc + w);
      cum[l] = acc;
    }
    const yLen = Math.max(1, Math.trunc(acc));
    const T = Math.ceil(yLen / 4) * 4;
    const muY = new Float32Array(N_MELS * T), mask = new Float32Array(T);
    let l = 0;
    for (let y = 0; y < T; y++) {
      if (y < yLen) mask[y] = 1;
      while (l < L && !(y < cum[l])) l++;
      if (l >= L || y >= yLen) continue;
      for (let c = 0; c < N_MELS; c++) muY[c * T + y] = mu[c * L + l];
    }
    // Euler steps of the flow from noise
    let x;
    if (noise) {
      if (noise.length !== N_MELS * T) throw new Error(`noise must have ${N_MELS * T} values`);
      x = Float32Array.from(noise, (v) => v * temperature);
    } else {
      x = gaussian(N_MELS * T, seed);
      for (let i = 0; i < x.length; i++) x[i] *= temperature;
    }
    const dims = [1, N_MELS, T];
    const muT = new ort.Tensor("float32", muY, dims), maskT = new ort.Tensor("float32", mask, [1, 1, T]);
    const span = Array.from({ length: steps + 1 }, (_, i) => f32(i / steps));
    let t = span[0], dt = f32(span[1] - span[0]);
    for (let step = 1; step <= steps; step++) {
      const out = await this.s.flow.run({
        x: new ort.Tensor("float32", x, dims), mu: muT, mask: maskT, t: new ort.Tensor("float32", new Float32Array([t]), [1]),
      });
      const v = out.v.data;
      const nx = new Float32Array(x.length);
      for (let i = 0; i < x.length; i++) nx[i] = x[i] + dt * v[i];
      x = nx;
      t = f32(t + dt);
      if (step < steps) dt = f32(span[step + 1] - t);
    }
    const mel = new Float32Array(N_MELS * yLen);
    for (let c = 0; c < N_MELS; c++) for (let y = 0; y < yLen; y++) mel[c * yLen + y] = x[c * T + y] * this.melStd + this.melMean;
    return { mel, frames: yLen, T };
  }

  /** mel [100, frames] -> audio Float32Array at 24 kHz, peak-limited to 0.99 */
  async vocode(mel, frames) {
    const out = await this.s.vocos.run({ mel: new this.ort.Tensor("float32", mel, [1, N_MELS, frames]) });
    const wav = istft(out.re.data, out.im.data, frames);
    let peak = 0;
    for (const v of wav) peak = Math.max(peak, Math.abs(v));
    if (peak > 0.99) { const g = 0.99 / peak; for (let i = 0; i < wav.length; i++) wav[i] *= g; }
    return wav;
  }

  async synthesize(tokens, opts = {}) {
    const { mel, frames } = await this.mel(tokens, opts);
    return this.vocode(mel, frames);
  }
}

/** Float32 mono -> WAV (16-bit PCM) bytes */
export function toWav(audio, sampleRate = SAMPLE_RATE) {
  const buf = new ArrayBuffer(44 + audio.length * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + audio.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data");
  v.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) {
    const s = Math.max(-1, Math.min(1, audio[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}
