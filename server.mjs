import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = join(fileURLToPath(new URL('.', import.meta.url)), 'public');
const port = Number(process.env.PORT || 3000);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon'
};

// ---- Server-side speech recognition (Whisper tiny) ----
// FALLBACK ONLY. The normal flow transcribes on-device in the browser;
// server inference on the 512MB free tier proved unstable (process crash
// took the whole site down with 502), so the model is never pre-warmed,
// loads only on an explicit fallback request, and is disposed afterwards.
// Audio is processed in memory only and discarded after transcription.
const MAX_BODY_BYTES = 1024 * 1024; // 15s of 16kHz PCM16 WAV is ~480KB
const MAX_SECONDS = 15.5;
const MODEL_LOAD_TIMEOUT_MS = 180_000;
const INFERENCE_TIMEOUT_MS = 120_000;

let transcriberPromise = null;
let modelReady = false;
let modelLoading = false;
let transcribeBusy = false;

function loadTranscriber() {
  if (!transcriberPromise) {
    modelLoading = true;
    transcriberPromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = process.env.TRANSFORMERS_CACHE || join(tmpdir(), 'hangul-life-models');
      env.allowLocalModels = false;
      const transcriber = await pipeline(
        'automatic-speech-recognition',
        'Xenova/whisper-tiny',
        {
          dtype: 'q8',
          // Lean session options keep RSS under Render free tier's 512MB
          // (measured ~380MB vs ~990MB with defaults).
          session_options: {
            intraOpNumThreads: 1,
            interOpNumThreads: 1,
            enableCpuMemArena: false,
            enableMemPattern: false,
            executionMode: 'sequential'
          }
        }
      );
      modelReady = true;
      return transcriber;
    })().catch(err => {
      // Allow a later request to retry loading (e.g. transient network failure).
      transcriberPromise = null;
      throw err;
    }).finally(() => { modelLoading = false; });
  }
  return transcriberPromise;
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(label)), ms))
  ]);
}

// Parse a WAV buffer into mono Float32 samples at 16kHz.
function parseWavTo16kMono(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('invalid_wav');
  }
  let offset = 12;
  let fmt = null;
  let dataStart = -1;
  let dataLength = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(start),
        channels: buf.readUInt16LE(start + 2),
        sampleRate: buf.readUInt32LE(start + 4),
        bitsPerSample: buf.readUInt16LE(start + 14)
      };
    } else if (id === 'data') {
      dataStart = start;
      dataLength = Math.min(size, buf.length - start);
      break;
    }
    offset = start + size + (size % 2);
  }
  if (!fmt || dataStart < 0 || !fmt.channels || !fmt.sampleRate) throw new Error('invalid_wav');

  const bytesPerSample = fmt.bitsPerSample / 8;
  const frameSize = bytesPerSample * fmt.channels;
  const frames = Math.floor(dataLength / frameSize);
  const seconds = frames / fmt.sampleRate;
  if (seconds > MAX_SECONDS) throw new Error('too_long');
  if (seconds < 0.2) throw new Error('too_short');

  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let ch = 0; ch < fmt.channels; ch++) {
      const p = dataStart + i * frameSize + ch * bytesPerSample;
      if (fmt.format === 3 && fmt.bitsPerSample === 32) sum += buf.readFloatLE(p);
      else if (fmt.bitsPerSample === 16) sum += buf.readInt16LE(p) / 32768;
      else if (fmt.bitsPerSample === 8) sum += (buf[p] - 128) / 128;
      else if (fmt.bitsPerSample === 32) sum += buf.readInt32LE(p) / 2147483648;
      else throw new Error('unsupported_wav');
    }
    mono[i] = sum / fmt.channels;
  }

  if (fmt.sampleRate === 16000) return mono;
  const ratio = fmt.sampleRate / 16000;
  const outLength = Math.floor(frames / ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = mono[idx] || 0;
    const b = mono[Math.min(idx + 1, frames - 1)] || 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(body);
}

async function handleTranscribe(req, res) {
  if (transcribeBusy) {
    return sendJson(res, 503, { error: 'busy', message: 'ほかの人のAI採点中です。少し待ってからもう一度試してください。' });
  }
  // Claim the single inference slot before reading the body so concurrent
  // requests cannot both slip through.
  transcribeBusy = true;
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        transcribeBusy = false;
        return sendJson(res, 413, { error: 'too_large', message: '録音が長すぎます。15秒以内で録音してください。' });
      }
      chunks.push(chunk);
    }
  } catch {
    transcribeBusy = false;
    return sendJson(res, 400, { error: 'read_failed', message: '音声データを受け取れませんでした。もう一度録音してください。' });
  }
  let audio;
  try {
    audio = parseWavTo16kMono(Buffer.concat(chunks));
  } catch (e) {
    const messages = {
      too_long: '録音が長すぎます。15秒以内で録音してください。',
      too_short: '録音が短すぎます。もう少し長く読んでください。'
    };
    transcribeBusy = false;
    return sendJson(res, 400, { error: e.message, message: messages[e.message] || '音声データを読み取れませんでした。もう一度録音してください。' });
  }
  // Silence check: only reject a truly empty recording. Use the loudest
  // frames (active RMS) so pauses do not dilute a quiet voice, with a low
  // threshold matching the client. Quiet audio is normalized up instead.
  let peak = 0;
  for (let i = 0; i < audio.length; i++) peak = Math.max(peak, Math.abs(audio[i]));
  const frame = 320;
  const frameRms = [];
  for (let start = 0; start < audio.length; start += frame) {
    const end = Math.min(audio.length, start + frame);
    let s = 0;
    for (let i = start; i < end; i++) s += audio[i] * audio[i];
    frameRms.push(Math.sqrt(s / (end - start)));
  }
  frameRms.sort((a, b) => b - a);
  const topCount = Math.max(1, Math.ceil(frameRms.length * 0.1));
  let activeSum = 0;
  for (let i = 0; i < topCount; i++) activeSum += frameRms[i];
  const activeRms = activeSum / topCount;
  if (activeRms < 0.0005 && peak < 0.005) {
    transcribeBusy = false;
    return sendJson(res, 200, { text: '', silent: true, message: '録音に声がほとんど入っていないようです。マイクに近づいて、もう少し大きな声で読んでください。' });
  }
  // Volume normalization: amplify a quiet voice toward peak 0.9, capped so
  // pure noise is not blown up.
  if (peak > 0 && peak < 0.9) {
    const gain = Math.min(0.9 / peak, 30);
    if (gain > 1.05) {
      for (let i = 0; i < audio.length; i++) {
        audio[i] = Math.max(-1, Math.min(1, audio[i] * gain));
      }
    }
  }

  const startedAt = Date.now();
  const work = (async () => {
    const transcriber = await withTimeout(loadTranscriber(), MODEL_LOAD_TIMEOUT_MS, 'model_load_timeout');
    try {
      const output = await transcriber(audio, { language: 'korean', task: 'transcribe', max_new_tokens: 96 });
      return String(output?.text || '').trim();
    } finally {
      // Free the model right away so it cannot keep the small instance
      // under memory pressure after a fallback request.
      try { await transcriber.dispose?.(); } catch {}
      transcriberPromise = null;
      modelReady = false;
      globalThis.gc?.();
    }
  })();
  // Keep the busy flag until the underlying work really settles, even on timeout,
  // so two inferences never run at once on the small free-tier instance.
  work.then(
    () => { transcribeBusy = false; globalThis.gc?.(); },
    () => { transcribeBusy = false; globalThis.gc?.(); }
  );

  try {
    const text = await withTimeout(work, MODEL_LOAD_TIMEOUT_MS + INFERENCE_TIMEOUT_MS, 'timeout');
    console.log(`transcribe ok ${Date.now() - startedAt}ms rss=${Math.round(process.memoryUsage().rss / 1048576)}MB`);
    return sendJson(res, 200, { text, modelReady, serverMs: Date.now() - startedAt });
  } catch (e) {
    console.error('transcribe failed:', e?.message || e);
    const isTimeout = /timeout/.test(e?.message || '');
    return sendJson(res, isTimeout ? 504 : 503, {
      error: isTimeout ? 'timeout' : 'model_unavailable',
      message: isTimeout
        ? 'AI採点に時間がかかりすぎました。少し待ってからもう一度試してください。'
        : 'AI採点を準備できませんでした。少し待ってからもう一度試してください。'
    });
  }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/transcribe/status' && req.method === 'GET') {
      return sendJson(res, 200, { ready: modelReady, loading: modelLoading, busy: transcribeBusy, mode: 'server-fallback' });
    }
    if (url.pathname === '/api/transcribe') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTranscribe(req, res);
    }
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) throw new Error('forbidden');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      // 小さいサイトなので、速度より新版が確実に届くことを優先して常に再検証させる
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(body);
  } catch {
    try {
      const body = await readFile(join(root, 'index.html'));
      res.writeHead(200, { 'Content-Type': types['.html'], 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  }
}).listen(port, () => {
  console.log(`HANGUL LIFE listening on ${port}`);
  // No model pre-warm: on-device transcription is the normal flow, and
  // keeping Whisper resident destabilized the 512MB free-tier instance.
});
