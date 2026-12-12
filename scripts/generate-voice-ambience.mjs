#!/usr/bin/env node
/**
 * Детерминированный генератор локальных аудиосэмплов атмосферы и присутствия (Ambience & Foley)
 * для голосового агента STRIKE. Генерирует 5 бесшовных 16-сек лупов и 8 коротких Foley-сэмплов
 * в public/assets/voice-ambience/*.mp3 через WAV-буфер + ffmpeg.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SAMPLE_RATE = 44100;
const OUT_DIR = path.resolve(process.cwd(), "public/assets/voice-ambience");

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeBiquad(coeffs) {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return (x) => {
    const y = coeffs.b0 * x + coeffs.b1 * x1 + coeffs.b2 * x2 - coeffs.a1 * y1 - coeffs.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function lowpassCoeffs(cutoffHz, q = Math.SQRT1_2) {
  const w0 = (2 * Math.PI * cutoffHz) / SAMPLE_RATE;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cos) / 2) / a0,
    b1: (1 - cos) / a0,
    b2: ((1 - cos) / 2) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function highpassCoeffs(cutoffHz, q = Math.SQRT1_2) {
  const w0 = (2 * Math.PI * cutoffHz) / SAMPLE_RATE;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: ((1 + cos) / 2) / a0,
    b1: -(1 + cos) / a0,
    b2: ((1 + cos) / 2) / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function bandpassCoeffs(centerHz, q) {
  const w0 = (2 * Math.PI * centerHz) / SAMPLE_RATE;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: alpha / a0,
    b1: 0,
    b2: -alpha / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

/** Простой 3-полосный генератор розового шума (Paul Kellet) */
function makePinkNoise(rng) {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  return () => {
    const white = rng() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    return pink * 0.11;
  };
}

function makeLoopSeamless(rawSamples, loopSec, crossfadeSec) {
  const loopLen = Math.round(loopSec * SAMPLE_RATE);
  const fadeLen = Math.round(crossfadeSec * SAMPLE_RATE);
  const out = new Float32Array(loopLen);
  for (let i = 0; i < loopLen; i += 1) {
    out[i] = rawSamples[i] ?? 0;
  }
  for (let i = 0; i < fadeLen; i += 1) {
    const u = i / fadeLen;
    const fadeIn = Math.sin((u * Math.PI) / 2);
    const fadeOut = Math.cos((u * Math.PI) / 2);
    out[i] = (out[i] ?? 0) * fadeIn + (rawSamples[loopLen + i] ?? 0) * fadeOut;
  }
  return out;
}

function normalizeRms(samples, targetRmsDb, maxPeak = 0.85) {
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] ?? 0;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length)) || 1e-6;
  const targetRms = Math.pow(10, targetRmsDb / 20);
  let gain = targetRms / rms;

  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.abs((samples[i] ?? 0) * gain);
    if (v > peak) peak = v;
  }
  if (peak > maxPeak) {
    gain *= maxPeak / peak;
  }

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    out[i] = Math.max(-1, Math.min(1, (samples[i] ?? 0) * gain));
  }
  return out;
}

function normalizePeak(samples, targetPeak) {
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = Math.abs(samples[i] ?? 0);
    if (v > peak) peak = v;
  }
  const gain = peak > 1e-6 ? targetPeak / peak : 1;
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    out[i] = Math.max(-1, Math.min(1, (samples[i] ?? 0) * gain));
  }
  return out;
}

function writeMp3(filename, samples, bitrate = "64k") {
  const wavPath = path.join(OUT_DIR, `${filename}.tmp.wav`);
  const mp3Path = path.join(OUT_DIR, filename);

  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.writeFileSync(wavPath, buf);
  try {
    execFileSync(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-i", wavPath, "-c:a", "libmp3lame", "-b:a", bitrate, "-ac", "1", "-ar", String(SAMPLE_RATE), mp3Path],
      { stdio: "inherit" },
    );
  } finally {
    if (fs.existsSync(wavPath)) fs.unlinkSync(wavPath);
  }
  const sizeKb = (fs.statSync(mp3Path).size / 1024).toFixed(1);
  console.log(`Generated ${filename} (${sizeKb} KB)`);
}

function synthesizeAmbienceLoop(kind, seed) {
  const loopSec = 16;
  const crossfadeSec = 2.5;
  const totalSamples = Math.round((loopSec + crossfadeSec) * SAMPLE_RATE);
  const rng = createRng(seed);
  const pink = makePinkNoise(rng);

  const hpf = makeBiquad(highpassCoeffs(kind === "reception" ? 110 : 88));
  const lpf = makeBiquad(
    lowpassCoeffs(
      kind === "cozy_studio" ? 3100 : kind === "room_tone" ? 3400 : kind === "reception" ? 4100 : 3800,
    ),
  );
  const hvacBand = makeBiquad(bandpassCoeffs(165, 2.2));
  const formantA = makeBiquad(bandpassCoeffs(460, 3.0));
  const formantB = makeBiquad(bandpassCoeffs(980, 3.4));
  const formantC = makeBiquad(bandpassCoeffs(1750, 4.0));
  const officeEventFilter = makeBiquad(bandpassCoeffs(680, 2.0));

  const pinkA = makePinkNoise(createRng(seed + 101));
  const pinkB = makePinkNoise(createRng(seed + 202));
  const pinkC = makePinkNoise(createRng(seed + 303));
  const pinkEv = makePinkNoise(createRng(seed + 404));

  const buf = new Float32Array(totalSamples);
  const delay1 = Math.round(0.039 * SAMPLE_RATE);
  const delay2 = Math.round(0.073 * SAMPLE_RATE);

  // Редкие приглушённые микро-события для офиса / ресепшна / отдела продаж
  const eventMarks = [];
  if (kind === "quiet_office" || kind === "sales_floor" || kind === "reception") {
    const count = kind === "sales_floor" ? 18 : 7;
    for (let i = 0; i < count; i += 1) {
      eventMarks.push({
        start: Math.round((0.8 + (loopSec - 1.2) * rng()) * SAMPLE_RATE),
        len: Math.round((0.18 + 0.35 * rng()) * SAMPLE_RATE),
        amp: kind === "sales_floor" ? 0.22 + 0.14 * rng() : 0.09 + 0.07 * rng(),
      });
    }
  }

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    const basePink = pink();
    let sample = basePink;

    if (kind === "room_tone") {
      // Почти незаметное тёплое дыхание линии
      const gentle = 0.92 + 0.08 * Math.sin(2 * Math.PI * 0.14 * t);
      sample = basePink * gentle;
    } else if (kind === "quiet_office") {
      const air = hvacBand(pinkA()) * 0.32;
      let micro = 0;
      for (const ev of eventMarks) {
        if (i >= ev.start && i < ev.start + ev.len) {
          const u = (i - ev.start) / ev.len;
          const env = Math.sin(Math.PI * u);
          micro += officeEventFilter(pinkEv()) * env * ev.amp;
        }
      }
      sample = basePink * 0.72 + air + micro;
    } else if (kind === "sales_floor") {
      // Далёкий мягкий неразборчивый гул с модулированными слоями формант
      const modA = 0.55 + 0.45 * Math.sin(2 * Math.PI * 0.37 * t + 0.4) * Math.cos(2 * Math.PI * 0.11 * t);
      const modB = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.53 * t + 1.8) * Math.cos(2 * Math.PI * 0.17 * t);
      const modC = 0.45 + 0.45 * Math.sin(2 * Math.PI * 0.69 * t + 2.9);
      const murmur =
        formantA(pinkA()) * modA * 0.55 +
        formantB(pinkB()) * modB * 0.36 +
        formantC(pinkC()) * modC * 0.2;
      let micro = 0;
      for (const ev of eventMarks) {
        if (i >= ev.start && i < ev.start + ev.len) {
          const u = (i - ev.start) / ev.len;
          micro += officeEventFilter(pinkEv()) * Math.sin(Math.PI * u) * ev.amp * 0.5;
        }
      }
      sample = basePink * 0.65 + murmur + micro;
    } else if (kind === "reception") {
      const air = hvacBand(pinkA()) * 0.22;
      const hallVoice = formantB(pinkB()) * (0.3 + 0.3 * Math.sin(2 * Math.PI * 0.21 * t)) * 0.22;
      let micro = 0;
      for (const ev of eventMarks) {
        if (i >= ev.start && i < ev.start + ev.len) {
          const u = (i - ev.start) / ev.len;
          micro += officeEventFilter(pinkEv()) * Math.sin(Math.PI * u) * ev.amp * 0.65;
        }
      }
      sample = basePink * 0.78 + air + hallVoice + micro;
    } else if (kind === "cozy_studio") {
      const warmAir = hvacBand(pinkA()) * 0.42;
      const pulse = 0.94 + 0.06 * Math.sin(2 * Math.PI * 0.19 * t);
      sample = (basePink * 0.8 + warmAir) * pulse;
    }

    // Приглушённая фильтрация, чтобы не утомлять слух
    let shaped = lpf(hpf(sample));
    if (kind === "reception" && i > delay2) {
      shaped = shaped * 0.76 + (buf[i - delay1] ?? 0) * 0.16 + (buf[i - delay2] ?? 0) * 0.08;
    }
    buf[i] = shaped;
  }

  const looped = makeLoopSeamless(buf, loopSec, crossfadeSec);
  // Консервативный единый RMS-уровень (-26 dBFS, мягкий воздух ещё тише -30 dBFS)
  const targetDb = kind === "room_tone" ? -30 : kind === "sales_floor" ? -25 : -27;
  return normalizeRms(looped, targetDb, 0.4);
}

function synthesizeKeypress(variantIndex) {
  const rng = createRng(9100 + variantIndex * 137);
  const durationSec = 0.088;
  const len = Math.round(durationSec * SAMPLE_RATE);
  const out = new Float32Array(len);

  const bodyFreq = 195 + variantIndex * 26 + (rng() - 0.5) * 14;
  const clickBand = makeBiquad(bandpassCoeffs(740 + variantIndex * 75, 1.9));
  const finalLpf = makeBiquad(lowpassCoeffs(1450));

  for (let i = 0; i < len; i += 1) {
    const t = i / SAMPLE_RATE;
    // Мягкий пластиково-деревянный thock ноутбучной клавиши (attack 2ms, быстрый распад)
    const attack = Math.min(1, t / 0.0022);
    const thockEnv = Math.exp(-t * 58) * attack;
    const thock = Math.sin(2 * Math.PI * (bodyFreq * Math.exp(-t * 14)) * t) * thockEnv * 0.75;

    // Приглушённый верхний микрощелчок без металлического звона
    const noiseBurst = (rng() * 2 - 1) * Math.exp(-t * 120) * attack;
    const tap = clickBand(noiseBurst) * 0.5;

    // Едва заметное отпускание клавиши через ~42мс
    const releaseT = t - (0.041 + variantIndex * 0.002);
    let rel = 0;
    if (releaseT > 0) {
      const relEnv = Math.exp(-releaseT * 110) * Math.min(1, releaseT / 0.002);
      rel = Math.sin(2 * Math.PI * (bodyFreq * 1.35) * releaseT) * relEnv * 0.18;
    }

    out[i] = finalLpf(thock + tap + rel);
  }

  return normalizePeak(out, 0.55);
}

function synthesizeMouseClick() {
  const rng = createRng(4411);
  const durationSec = 0.06;
  const len = Math.round(durationSec * SAMPLE_RATE);
  const out = new Float32Array(len);

  const bp = makeBiquad(bandpassCoeffs(1250, 2.2));
  const lp = makeBiquad(lowpassCoeffs(2200));

  for (let i = 0; i < len; i += 1) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.0012) * Math.exp(-t * 135);
    const body = Math.sin(2 * Math.PI * 520 * t) * Math.exp(-t * 95) * 0.45;
    const crisp = bp(rng() * 2 - 1) * env * 0.85;
    out[i] = lp(body + crisp);
  }

  return normalizePeak(out, 0.48);
}

function synthesizeCallConnect() {
  const rng = createRng(7722);
  const durationSec = 0.28;
  const len = Math.round(durationSec * SAMPLE_RATE);
  const out = new Float32Array(len);

  const pickupBand = makeBiquad(bandpassCoeffs(360, 1.8));
  const lp = makeBiquad(lowpassCoeffs(2400));

  for (let i = 0; i < len; i += 1) {
    const t = i / SAMPLE_RATE;
    // Короткий мягкий тактильный «щелчок» линии
    const pickup = pickupBand((rng() * 2 - 1) * Math.min(1, t / 0.002) * Math.exp(-t * 95)) * 0.42;

    // Тёплый мягкий двухтоновый аккорд подключения после ~25мс
    const toneT = t - 0.022;
    let tone = 0;
    if (toneT > 0) {
      const attack = Math.min(1, toneT / 0.014);
      const decay = Math.exp(-toneT * 13);
      tone =
        (Math.sin(2 * Math.PI * 440 * toneT) * 0.6 + Math.sin(2 * Math.PI * 660 * toneT) * 0.4) *
        attack *
        decay *
        0.55;
    }
    out[i] = lp(pickup + tone);
  }

  return normalizePeak(out, 0.46);
}

fs.mkdirSync(OUT_DIR, { recursive: true });

writeMp3("room-tone.mp3", synthesizeAmbienceLoop("room_tone", 1001), "48k");
writeMp3("quiet-office.mp3", synthesizeAmbienceLoop("quiet_office", 2002), "56k");
writeMp3("sales-floor.mp3", synthesizeAmbienceLoop("sales_floor", 3003), "56k");
writeMp3("reception.mp3", synthesizeAmbienceLoop("reception", 4004), "56k");
writeMp3("cozy-studio.mp3", synthesizeAmbienceLoop("cozy_studio", 5005), "48k");

for (let k = 1; k <= 6; k += 1) {
  writeMp3(`key-${k}.mp3`, synthesizeKeypress(k - 1), "48k");
}
writeMp3("click.mp3", synthesizeMouseClick(), "48k");
writeMp3("connect.mp3", synthesizeCallConnect(), "48k");
