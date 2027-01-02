import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { gzip as gzipAsync, brotliCompress as brotliAsync, constants as zlibConstants } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const gzipP = (buf, level = 6) => new Promise((resolve, reject) =>
  gzipAsync(buf, {level}, (e, out) => e ? reject(e) : resolve(out)));
const brotliP = (buf, quality = 4) => new Promise((resolve, reject) =>
  brotliAsync(buf, {params: {[zlibConstants.BROTLI_PARAM_QUALITY]: quality}}, (e, out) => e ? reject(e) : resolve(out)));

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
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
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

// Large JSON (board/ranking) is compressed off the event loop:
// synchronous gzip of a few hundred KB blocked every other request
// on the shared free-tier CPU. Brotli is preferred when accepted.
async function sendJson(res, status, obj, req = null, extraHeaders = null) {
  let body = Buffer.from(JSON.stringify(obj));
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  const accept = req?.headers['accept-encoding'] || '';
  if (req && body.length > 65536 && /\bbr\b/.test(accept)) {
    const compressed = await brotliP(body, 3).catch(() => null);
    if (compressed) { body = compressed; headers['Content-Encoding'] = 'br'; headers['Vary'] = 'Accept-Encoding'; }
  } else if (req && body.length > 4096 && /\bgzip\b/.test(accept)) {
    const compressed = await gzipP(body, 5).catch(() => null);
    if (compressed) { body = compressed; headers['Content-Encoding'] = 'gzip'; headers['Vary'] = 'Accept-Encoding'; }
  }
  headers['Content-Length'] = body.length;
  if (extraHeaders) Object.assign(headers, extraHeaders);
  res.writeHead(status, headers);
  res.end(body);
}

async function handleTranscribe(req, res, url) {
  const asrLang = url?.searchParams.get('lang') === 'ja' ? 'japanese' : 'korean';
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
      const output = await transcriber(audio, { language: asrLang, task: 'transcribe', max_new_tokens: 96 });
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

// ---- Board (mini timeline) + translation proxy ----
// Persistence: Cloudflare D1 (free plan: 100k rows written/day, far above
// Workers KV's 1k writes/day) via its REST API, so posts survive
// redeploys/restarts. Each post/reply/profile is its own row (JSON in
// `data`), so a save only upserts the changed entity. Writes are debounced
// and retried with backoff; a storage failure never fails the post itself.
// Required env (set on Render): CLOUDFLARE_ACCOUNT_ID,
// CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN (token needs only the
// "Account > D1 > Edit" permission). Without them the board falls back to
// the old in-memory behaviour and logs that fact.
const BOARD_GROUPS = ['bts','twice','blackpink','aespa','ive','le-sserafim','newjeans','i-dle','itzy','illit','hearts2hearts','seventeen','stray-kids','enhypen','tomorrow-x-together','ateez','zerobaseone','riize','boynextdoor','tws','izna','exo','monsta-x'];
const BOARD_MAX_POSTS = 500;
const BOARD_MAX_REPLIES = 200;
const boardPosts = [];
let boardSeq = 0;
const boardProfiles = new Map(); // authorId -> profile snapshot
const rankingCache = new Map(); // period -> {at, rows} (15s TTL, cleared on profile save)

const D1_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const D1_DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || '';
const D1_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
// Overridable only for local mock tests; production uses the real API.
const D1_API_BASE = (process.env.BOARD_D1_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');
const boardPersistEnabled = Boolean(D1_ACCOUNT_ID && D1_DATABASE_ID && D1_API_TOKEN);
let boardLoaded = false;
let boardMutatedBeforeLoad = false;
// Ranking completeness (2026-12-22 incident): after a redeploy while
// the D1 daily read quota was exhausted, boardProfiles held only the
// handful of profiles synced since the restart, yet /api/board/ranking
// returned them as the whole ranking (total: 1) — it looked reset.
// boardFullLoaded is set only when the bounded D1 load actually
// succeeded; boardSnapshotLoaded when a snapshot is serving instead.
// Until one of them is true the ranking is reported as unavailable
// rather than as a near-empty list, and profile writes are held (see
// boardPersistProfile) so a sync during the outage cannot overwrite
// the stored profile / weekly baseline before it has been read.
let boardFullLoaded = false;
let boardSnapshotLoaded = false;
const boardPendingProfileIds = new Set(); // synced before full load; merged + saved after it

// D1 free-plan quota guard (2026-12-22 incident): the daily rows-read
// limit was exhausted, then the board loader retried a full-table scan
// every 30s and /api/stats re-ran COUNT(*) over ~76k visitor rows
// every 3 minutes, so the quota could never recover and the board /
// stats fell back to seed posts and memory counts. Once D1 reports a
// quota error we stop issuing that kind of query until the daily
// reset (00:00 UTC); callers may pass {probe:true} for one bounded
// retry after a long backoff. Reads and writes have separate quotas,
// so they are blocked separately.
let d1ReadQuotaUntil = 0;
let d1WriteQuotaUntil = 0;
function d1QuotaResetAt(now = Date.now()){
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + 60_000;
}
function d1IsQuotaError(message){
  return /exceeded[^.]*\b(limit|quota)\b|daily limit|rows?\s+(read|written)|quota/i.test(String(message || ''));
}
async function d1Query(sql, params = [], opts = {}){
  const kind = opts.kind || (/^\s*select\b/i.test(sql) ? 'read' : 'write');
  const blockedUntil = kind === 'read' ? d1ReadQuotaUntil : d1WriteQuotaUntil;
  if(!opts.probe && Date.now() < blockedUntil){
    const err = new Error(`D1 ${kind} quota exhausted; paused until daily reset`);
    err.d1Quota = true;
    throw err;
  }
  const r = await fetch(`${D1_API_BASE}/accounts/${D1_ACCOUNT_ID}/d1/database/${D1_DATABASE_ID}/query`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: { 'Authorization': `Bearer ${D1_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params })
  });
  const data = await r.json().catch(() => null);
  if(!r.ok || !data?.success){
    const msg = data?.errors?.map(e => e.message).join('; ') || `HTTP ${r.status}`;
    const err = new Error(`D1 query failed: ${msg}`);
    if(d1IsQuotaError(msg)){
      err.d1Quota = true;
      if(kind === 'read') d1ReadQuotaUntil = d1QuotaResetAt();
      else d1WriteQuotaUntil = d1QuotaResetAt();
    }
    throw err;
  }
  return data.result?.[0]?.results || [];
}

// Debounced, coalescing write queue: latest state per entity wins, failures
// keep the pending writes and retry with backoff. Each write has a due
// time: posts/replies flush in ~1s so they survive restarts, while
// profile (XP ranking) and like writes coalesce for tens of seconds —
// with 700+ concurrent users they were burning the D1 daily
// rows-written quota (100k/day) on near-identical re-saves.
const boardPendingWrites = new Map(); // key -> {sql, params, due}
let boardFlushTimer = null;
let boardFlushTimerDue = Infinity;
let boardFlushing = false;
let boardRetryDelay = 5_000;
function boardQueueWrite(key, sql, params, delayMs = 1_200){
  if(!boardPersistEnabled) return;
  if(!boardLoaded) boardMutatedBeforeLoad = true;
  const prev = boardPendingWrites.get(key);
  boardPendingWrites.set(key, {
    sql, params,
    // Keep the earliest due time so a steady stream of updates to the
    // same entity still flushes instead of being postponed forever.
    due: Math.min(prev?.due ?? Infinity, Date.now() + delayMs)
  });
  boardScheduleFlush();
}
function boardScheduleFlush(){
  if(boardFlushing || !boardPendingWrites.size) return;
  let earliest = Infinity;
  for(const write of boardPendingWrites.values()) earliest = Math.min(earliest, write.due);
  // A post (due in ~1s) queued after a profile (due in 45s) must pull
  // the timer earlier, not wait behind it.
  if(boardFlushTimer && boardFlushTimerDue <= earliest) return;
  if(boardFlushTimer) clearTimeout(boardFlushTimer);
  boardFlushTimerDue = earliest;
  const delay = Math.max(0, Math.min(earliest - Date.now(), 600_000));
  boardFlushTimer = setTimeout(() => {
    boardFlushTimer = null;
    boardFlushTimerDue = Infinity;
    boardFlushWrites();
  }, delay);
  boardFlushTimer.unref?.();
}
async function boardFlushWrites(){
  if(boardFlushing || !boardPendingWrites.size) return;
  const now = Date.now();
  const entries = [...boardPendingWrites.entries()].filter(([, w]) => w.due <= now);
  if(!entries.length){ boardScheduleFlush(); return; }
  boardFlushing = true;
  for(const [key] of entries) boardPendingWrites.delete(key);
  // Writes are per-entity and independent: run a few in parallel so a
  // burst of posts does not queue behind sequential D1 round-trips.
  const failed = [];
  let quotaHit = false;
  let next = 0;
  await Promise.all(Array.from({length: Math.min(4, entries.length)}, async () => {
    while(next < entries.length){
      const [key, write] = entries[next++];
      try{ await d1Query(write.sql, write.params); }
      catch(e){
        failed.push([key, write]);
        if(e.d1Quota) quotaHit = true;
        console.error('[board] persist failed, will retry:', e.message);
      }
    }
  }));
  boardFlushing = false;
  if(failed.length){
    // Re-queue failed writes unless a newer write for the same entity
    // already superseded them while flushing. They stay queued (posts
    // are not dropped) and are retried after the quota reset instead
    // of hammering D1 every minute.
    const retryAt = quotaHit
      ? Math.max(Date.now() + 30 * 60_000, Math.min(d1WriteQuotaUntil, Date.now() + 6 * 3600_000))
      : Date.now() + boardRetryDelay;
    for(const [key, write] of failed){
      if(!boardPendingWrites.has(key)) boardPendingWrites.set(key, { ...write, due: retryAt });
    }
    if(!quotaHit) boardRetryDelay = Math.min(boardRetryDelay * 2, 15 * 60_000);
  } else {
    boardRetryDelay = 5_000;
  }
  boardScheduleFlush();
}
function boardSerializePost(p, parentId = ''){
  const { replies, likes, ...rest } = p;
  return JSON.stringify({ ...rest, parentId, likes: [...likes] });
}
function boardIsSeedPost(p){
  // Guide ("seed") posts are no longer shown (2026-12-22 request).
  // Existing rows stay in D1 untouched; they are only filtered out.
  return /^seed\d+$/.test(String(p?.id || '')) || p?.authorId === 'mascot';
}
function boardPersistPost(p, parentId = '', delayMs = 1_200){
  boardVersion++;
  boardScheduleSnapshot();
  boardQueueWrite('post:' + p.id,
    'INSERT INTO board_posts (id, parent_id, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, created_at=excluded.created_at, data=excluded.data',
    [p.id, parentId, p.createdAt, boardSerializePost(p, parentId)], delayMs);
  // No board_meta seq write per post/like anymore: it doubled the
  // rows written for every post. The sequence is recovered from the
  // loaded post IDs (and IDs carry a timestamp suffix, so they stay
  // unique even if the sequence restarts).
}
function boardDeletePostRow(id){
  // Stored rows are never deleted. Trimming only drops the oldest
  // posts from memory; every post stays in D1.
}
function boardPersistProfile(profile){
  // Until the stored profiles have been read once, do not write a
  // synced profile over its D1 row: with prev unknown, the weekly
  // baseline would reset to the current XP (and a lower local XP
  // could overwrite a higher stored one) even though reads — not
  // writes — are the quota that ran out. The profile stays in memory
  // and is merged with the stored row, then saved, after the load.
  if(boardPersistEnabled && !boardFullLoaded){
    boardPendingProfileIds.add(profile.authorId);
    boardMutatedBeforeLoad = true;
    return;
  }
  boardScheduleSnapshot();
  boardQueueWrite('profile:' + profile.authorId,
    'INSERT INTO board_profiles (author_id, updated_at, data) VALUES (?, ?, ?) ON CONFLICT(author_id) DO UPDATE SET updated_at=excluded.updated_at, data=excluded.data',
    [profile.authorId, profile.updatedAt, JSON.stringify(profile)], 45_000);
}
function boardDeleteProfileRow(authorId){
  // Stored rows are never deleted (see boardDeletePostRow).
}

// ---- Board snapshot (always-visible board) ----
// 2026-12-22: the D1 daily rows-read quota ran out and, after a
// redeploy, the board could only show guide posts until the quota
// reset the next morning. Everyone's posts must stay visible, so the
// board is also kept as one snapshot row in board_meta: loading it
// costs a single row read instead of thousands, and it is refreshed
// (coalesced) whenever posts/profiles change. When a Cloudflare KV
// namespace is available (env CLOUDFLARE_KV_NAMESPACE_ID, or one this
// token can find/create), the same snapshot is mirrored to KV, whose
// free quota is separate from D1's, so the board still loads even
// while D1 reads are paused. KV writes are coalesced to at most one
// per 150s (free plan: 1k writes/day). All of this is best-effort:
// any failure leaves the normal D1 board untouched, and no stored
// post/profile/login data is ever deleted by snapshot handling.
const BOARD_SNAPSHOT_KEY = 'board_snapshot_v1';
const KV_NAMESPACE_ID = process.env.CLOUDFLARE_KV_NAMESPACE_ID || '';
const KV_API_TOKEN = process.env.CLOUDFLARE_KV_API_TOKEN || D1_API_TOKEN;
let boardSnapshotTimer = null;
let boardKvTimer = null;
let boardSnapshotAt = 0; // savedAt of the snapshot we loaded/wrote
let kvNamespaceCache = '';
let kvUnavailableUntil = 0;
function boardSnapshotJson(){
  const icons = {};
  const stripIcon = (entry) => {
    if(typeof entry.icon === 'string' && entry.icon.startsWith('data:')){
      if(entry.authorId && !icons[entry.authorId]) icons[entry.authorId] = entry.icon;
      entry.icon = '';
    }
    return entry;
  };
  let posts = [...boardPosts].filter(p => !boardIsSeedPost(p))
    .sort((a, b) => a.createdAt - b.createdAt).slice(-BOARD_MAX_POSTS);
  const build = () => {
    const flat = [];
    for(const p of posts){
      flat.push(stripIcon(JSON.parse(boardSerializePost(p))));
      for(const r of p.replies || []) flat.push(stripIcon(JSON.parse(boardSerializePost(r, p.id))));
    }
    // Keep the ranking intact across a quota outage: the snapshot
    // must carry the top-XP and top-weekly-gain profiles, not only
    // the most recently active ones (a high-XP user who has not
    // synced lately used to fall out of the snapshot, so the ranking
    // lost its top rows after a restart).
    const week = jstWeek();
    const weeklyGain = p => p.weekKey === week.key
      ? Math.max(0, (Number(p.xp) || 0) - (Number(p.weekBaseXp) || 0)) : 0;
    const allProfiles = [...boardProfiles.values()]
      .filter(p => p && p.authorId && p.authorId !== 'mascot');
    const picked = new Map();
    const pick = rows => { for(const p of rows) if(picked.size < 1000) picked.set(p.authorId, p); };
    pick([...allProfiles].sort((a, b) => (Number(b.xp) || 0) - (Number(a.xp) || 0)).slice(0, 400));
    pick([...allProfiles].sort((a, b) => weeklyGain(b) - weeklyGain(a)).slice(0, 200));
    pick([...allProfiles].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
    const profiles = [...picked.values()].map(p => stripIcon({ ...p }));
    return JSON.stringify({ v: 1, savedAt: Date.now(), seq: boardSeq, posts: flat, profiles, icons });
  };
  let json = build();
  // Keep the snapshot row bounded; newest posts win.
  while(json.length > 900_000 && posts.length > 100){
    posts = posts.slice(Math.ceil(posts.length / 4));
    json = build();
  }
  return json;
}
function boardApplySnapshot(json){
  try{
    const snap = typeof json === 'string' ? JSON.parse(json) : json;
    if(!snap || !Array.isArray(snap.posts)) return false;
    const icons = snap.icons || {};
    const loadedPosts = [];
    const byId = new Map();
    const replies = [];
    for(const raw of snap.posts){
      if(!raw || boardIsSeedPost(raw)) continue;
      const post = { ...raw, likes: new Set(raw.likes || []), replies: [] };
      const parentId = raw.parentId || '';
      delete post.parentId;
      if(!post.icon && icons[post.authorId]) post.icon = icons[post.authorId];
      byId.set(post.id, post);
      if(parentId) replies.push([parentId, post]); else loadedPosts.push(post);
    }
    for(const [parentId, reply] of replies){
      const parent = byId.get(parentId);
      if(parent) parent.replies.push(reply);
    }
    for(const post of loadedPosts) post.replies.sort((a, b) => a.createdAt - b.createdAt);
    const localIds = new Set(boardPosts.map(p => p.id));
    const loadedIds = new Set(loadedPosts.map(p => p.id));
    for(const post of loadedPosts) if(!localIds.has(post.id)) boardPosts.push(post);
    // Posts that only existed in memory / the snapshot (e.g. posted
    // while D1 writes were paused) are saved to D1 now, so a new
    // post is never lost just because storage was unavailable.
    for(const post of boardPosts){
      if(!loadedIds.has(post.id) && !boardIsSeedPost(post)){
        boardPersistPost(post);
        for(const reply of post.replies || []) boardPersistPost(reply, post.id);
      }
    }
    boardPosts.sort((a, b) => a.createdAt - b.createdAt);
    while(boardPosts.length > BOARD_MAX_POSTS) boardPosts.shift();
    for(const profile of snap.profiles || []){
      if(!profile?.authorId || profile.authorId === 'mascot') continue;
      if(!profile.icon && icons[profile.authorId]) profile.icon = icons[profile.authorId];
      const local = boardProfiles.get(profile.authorId);
      if(!local) boardProfiles.set(profile.authorId, profile);
      else if((Number(profile.xp) || 0) > (Number(local.xp) || 0)){
        // A profile synced before the snapshot arrived must not hide
        // the higher stored XP / weekly baseline from the snapshot.
        boardProfiles.set(profile.authorId, boardMergeProfiles(profile, local));
      }
    }
    boardSeq = Math.max(boardSeq, Number(snap.seq) || 0);
    boardSnapshotAt = Number(snap.savedAt) || Date.now();
    boardLoaded = true;
    boardSnapshotLoaded = true;
    rankingCache.clear();
    boardVersion++;
    return true;
  }catch{ return false; }
}
async function kvNamespaceId(){
  if(KV_NAMESPACE_ID) return KV_NAMESPACE_ID;
  if(kvNamespaceCache) return kvNamespaceCache;
  if(!boardPersistEnabled || Date.now() < kvUnavailableUntil) return '';
  try{
    const headers = { 'Authorization': `Bearer ${KV_API_TOKEN}` };
    const list = await fetch(`${D1_API_BASE}/accounts/${D1_ACCOUNT_ID}/storage/kv/namespaces?per_page=100`,
      { headers, signal: AbortSignal.timeout(10_000) });
    const listData = await list.json().catch(() => null);
    if(!list.ok || !listData?.success) throw new Error('kv list unavailable');
    const found = (listData.result || []).find(ns => ns.title === 'hangul-life-board-snapshot');
    if(found){ kvNamespaceCache = found.id; return kvNamespaceCache; }
    const created = await fetch(`${D1_API_BASE}/accounts/${D1_ACCOUNT_ID}/storage/kv/namespaces`, {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'hangul-life-board-snapshot' })
    });
    const createdData = await created.json().catch(() => null);
    if(!created.ok || !createdData?.success || !createdData.result?.id) throw new Error('kv create unavailable');
    kvNamespaceCache = createdData.result.id;
    return kvNamespaceCache;
  }catch{
    // Token may be D1-only; the D1 snapshot row still applies.
    kvUnavailableUntil = Date.now() + 6 * 3600_000;
    return '';
  }
}
async function kvReadSnapshot(){
  const ns = await kvNamespaceId();
  if(!ns) return '';
  try{
    const r = await fetch(`${D1_API_BASE}/accounts/${D1_ACCOUNT_ID}/storage/kv/namespaces/${ns}/values/${BOARD_SNAPSHOT_KEY}`,
      { headers: { 'Authorization': `Bearer ${KV_API_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    if(!r.ok) return '';
    return await r.text();
  }catch{ return ''; }
}
async function kvWriteSnapshot(json){
  const ns = await kvNamespaceId();
  if(!ns) return;
  try{
    await fetch(`${D1_API_BASE}/accounts/${D1_ACCOUNT_ID}/storage/kv/namespaces/${ns}/values/${BOARD_SNAPSHOT_KEY}`, {
      method: 'PUT', signal: AbortSignal.timeout(15_000),
      headers: { 'Authorization': `Bearer ${KV_API_TOKEN}`, 'Content-Type': 'text/plain' },
      body: json
    });
  }catch{ /* mirror is best-effort */ }
}
function boardScheduleSnapshot(){
  if(!boardPersistEnabled || !boardLoaded) return;
  if(!boardSnapshotTimer){
    boardSnapshotTimer = setTimeout(() => {
      boardSnapshotTimer = null;
      if(!boardLoaded) return;
      const json = boardSnapshotJson();
      boardSnapshotAt = Date.now();
      boardQueueWrite('meta:snapshot',
        'INSERT INTO board_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',
        [BOARD_SNAPSHOT_KEY, json], 0);
    }, 30_000);
    boardSnapshotTimer.unref?.();
  }
  if(!boardKvTimer){
    boardKvTimer = setTimeout(() => {
      boardKvTimer = null;
      if(boardLoaded) kvWriteSnapshot(boardSnapshotJson());
    }, 150_000);
    boardKvTimer.unref?.();
  }
}

// JST week (Monday start) for the weekly XP ranking. The key is the
// Monday's date in Asia/Tokyo; startMs is that Monday 00:00 JST.
function jstWeek(now = Date.now()){
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(now));
  const get = t => Number(parts.find(p => p.type === t)?.value || 0);
  const dayUtc = Date.UTC(get('year'), get('month') - 1, get('day'));
  const dow = new Date(dayUtc).getUTCDay(); // 0=Sun .. 6=Sat (JST date)
  const mondayUtc = dayUtc - ((dow + 6) % 7) * 86400000;
  return {
    key: new Date(mondayUtc).toISOString().slice(0, 10),
    startMs: mondayUtc - 9 * 3600000 // Monday 00:00 JST in epoch ms
  };
}
function boardCleanProfile(body, meta, prev = null){
  const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  let icon = String(body.icon || '');
  if(icon === 'initial') icon = 'initial';
  else if(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(icon) && icon.length <= 60000) icon = icon;
  else if(!/^\/oshi\/[A-Za-z0-9._-]+$/.test(icon)) icon = '/oshi/mini-mascot.png';
  let mini = String(body.mini || '');
  if(!/^\/oshi\/[A-Za-z0-9._-]+$/.test(mini)) mini = '';
  // XP only ever grows; a sync from a device with lower local XP
  // must not overwrite the higher stored XP (ranking reset look).
  const xp = Math.max(num(body.xp, 10000000), num(prev?.xp, 10000000));
  // Weekly ranking baseline: XP at the start of this JST week. Kept
  // across saves within the week; on the first save of a new week it
  // is the XP from the previous sync when that sync was recent (so
  // gains since then count), otherwise the current XP (weekly gain
  // counts from now, never inflated by a long absence).
  const week = jstWeek();
  let weekBaseXp;
  if(prev && prev.weekKey === week.key && Number.isFinite(prev.weekBaseXp)){
    weekBaseXp = prev.weekBaseXp;
  }else if(prev && Number.isFinite(prev.xp) && prev.xp <= xp &&
      prev.updatedAt >= week.startMs - 7 * 86400000){
    weekBaseXp = prev.xp;
  }else{
    weekBaseXp = xp;
  }
  weekBaseXp = Math.max(0, Math.min(xp, Math.floor(weekBaseXp) || 0));
  return {
    authorId: meta.clientId,
    name: meta.name, groupId: meta.groupId, groupName: meta.groupName,
    oshiName: meta.oshiName, icon, mini,
    xp, level: Math.max(1, num(body.level, 999), num(prev?.level, 999)),
    streak: num(body.streak, 10000), updatedAt: Date.now(),
    weekKey: week.key, weekBaseXp
  };
}
// Merge a stored profile with one synced while storage could not be
// read: display fields come from the newer sync, XP/level keep the
// larger value, and the weekly baseline comes from the stored row
// when it belongs to this week (never reset by the outage sync).
function boardMergeProfiles(stored, local){
  const week = jstWeek();
  const xp = Math.max(Number(stored?.xp) || 0, Number(local?.xp) || 0);
  let weekBaseXp;
  if(stored?.weekKey === week.key && Number.isFinite(stored.weekBaseXp)){
    weekBaseXp = stored.weekBaseXp;
  }else if(local?.weekKey === week.key && Number.isFinite(local.weekBaseXp) &&
      (Number(stored?.xp) || 0) <= (Number(local.xp) || 0)){
    weekBaseXp = local.weekBaseXp;
  }else if(Number.isFinite(stored?.xp) && stored.xp <= xp &&
      stored.updatedAt >= week.startMs - 7 * 86400000){
    weekBaseXp = stored.xp;
  }else{
    weekBaseXp = xp;
  }
  return {
    ...stored, ...local,
    xp,
    level: Math.max(1, Number(stored?.level) || 1, Number(local?.level) || 1),
    updatedAt: Math.max(Number(stored?.updatedAt) || 0, Number(local?.updatedAt) || 0),
    weekKey: week.key,
    weekBaseXp: Math.max(0, Math.min(xp, Math.floor(weekBaseXp) || 0))
  };
}
// Memory cap for profiles: evict the lowest-XP / oldest rows, never
// the ranking top (the old first-in eviction could drop a top user
// who simply had not synced since the restart).
function boardTrimProfiles(keepAuthorId = ''){
  const LIMIT = 2500;
  if(boardProfiles.size <= LIMIT) return;
  const week = jstWeek();
  const gain = p => p.weekKey === week.key
    ? Math.max(0, (Number(p.xp) || 0) - (Number(p.weekBaseXp) || 0)) : 0;
  const rows = [...boardProfiles.values()];
  const protect = new Set([keepAuthorId]);
  for(const p of [...rows].sort((a, b) => (Number(b.xp) || 0) - (Number(a.xp) || 0)).slice(0, 100)) protect.add(p.authorId);
  for(const p of [...rows].sort((a, b) => gain(b) - gain(a)).slice(0, 100)) protect.add(p.authorId);
  const victims = rows.filter(p => !protect.has(p.authorId))
    .sort((a, b) => ((Number(a.xp) || 0) - (Number(b.xp) || 0)) ||
      ((a.updatedAt || 0) - (b.updatedAt || 0)));
  for(const p of victims){
    if(boardProfiles.size <= LIMIT) break;
    boardProfiles.delete(p.authorId);
    boardDeleteProfileRow(p.authorId); // memory only; D1 row stays
  }
}
function boardSaveProfile(body, meta){
  if(!meta.clientId) return null;
  const prev = boardProfiles.get(meta.clientId) || null;
  const profile = boardCleanProfile(body, meta, prev);
  // XP gains now sync right away, so identical re-saves are common.
  // Skip the D1 write (and the ranking cache drop) when nothing that
  // is displayed or ranked actually changed.
  const unchanged = prev &&
    prev.name === profile.name && prev.groupId === profile.groupId &&
    prev.groupName === profile.groupName && prev.oshiName === profile.oshiName &&
    prev.icon === profile.icon && prev.mini === profile.mini &&
    prev.xp === profile.xp && prev.level === profile.level &&
    prev.streak === profile.streak &&
    prev.weekKey === profile.weekKey && prev.weekBaseXp === profile.weekBaseXp;
  if(unchanged){
    prev.updatedAt = Date.now();
    if(boardPersistEnabled && !boardFullLoaded) boardPendingProfileIds.add(meta.clientId);
    return prev;
  }
  if(boardPersistEnabled && !boardFullLoaded) boardMutatedBeforeLoad = true;
  boardProfiles.set(meta.clientId, profile);
  rankingCache.clear();
  boardPersistProfile(profile);
  boardTrimProfiles(meta.clientId);
  return profile;
}

const boardRate = new Map(); // ip+client -> [timestamps]
let boardVersion = 0; // bumped on every post/reply/like; keys the GET cache
const boardGetCache = new Map(); // group|clientId -> {version, at, body, gz}
const translateCache = new Map();

let boardTablesReady = false;
async function boardLoadFromD1(probe = false){
  if(!boardTablesReady){
    await d1Query('CREATE TABLE IF NOT EXISTS board_posts (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL, data TEXT NOT NULL)');
    await d1Query('CREATE TABLE IF NOT EXISTS board_profiles (author_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, data TEXT NOT NULL)');
    await d1Query('CREATE TABLE IF NOT EXISTS board_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    // Indexes keep the bounded loads below from scanning whole tables
    // (rows read count against the D1 free-plan daily quota).
    await d1Query('CREATE INDEX IF NOT EXISTS idx_board_posts_created ON board_posts (created_at)');
    await d1Query('CREATE INDEX IF NOT EXISTS idx_board_profiles_updated ON board_profiles (updated_at)');
    // XP lives inside the profile JSON; an expression index lets the
    // load below fetch the all-time top profiles directly instead of
    // only the most recently active ones (a high-XP user who had not
    // synced lately used to vanish from the ranking after a restart).
    // Best-effort: if it cannot be created, the recent-profiles load
    // still runs and the snapshot keeps the top rows.
    try{
      await d1Query('CREATE INDEX IF NOT EXISTS idx_board_profiles_xp ON board_profiles (CAST(json_extract(data, \'$.xp\') AS INTEGER) DESC)');
    }catch(e){ console.error('[board] xp index unavailable:', e.message); }
    boardTablesReady = true;
  }
  // Bounded reads only: the newest posts/replies, the most recently
  // active profiles, and the all-time top-XP profiles. Older rows
  // stay in D1 untouched; they are simply not held in memory (the
  // board UI shows the newest 100 anyway).
  const postRows = await d1Query(
    'SELECT data FROM board_posts ORDER BY created_at DESC LIMIT 2000', [], {probe});
  const profileRows = await d1Query(
    'SELECT data FROM board_profiles ORDER BY updated_at DESC LIMIT 2000', [], {probe});
  let topProfileRows = [];
  try{
    topProfileRows = await d1Query(
      "SELECT data FROM board_profiles ORDER BY CAST(json_extract(data, '$.xp') AS INTEGER) DESC LIMIT 200",
      [], {probe});
  }catch(e){ console.error('[board] top-XP profile load skipped:', e.message); }
  const metaRows = await d1Query("SELECT v FROM board_meta WHERE k = 'seq'", [], {probe});
  postRows.reverse();
  profileRows.reverse();
  const loadedPosts = [];
  const byId = new Map();
  const replies = [];
  for(const row of postRows){
    try{
      const raw = JSON.parse(row.data);
      if(boardIsSeedPost(raw)) continue; // guide posts are not shown
      const post = { ...raw, likes: new Set(raw.likes || []), replies: [] };
      const parentId = raw.parentId || '';
      delete post.parentId;
      byId.set(post.id, post);
      if(parentId) replies.push([parentId, post]); else loadedPosts.push(post);
    }catch{ /* skip a corrupt row rather than losing the whole board */ }
  }
  for(const [parentId, reply] of replies){
    const parent = byId.get(parentId);
    if(parent) parent.replies.push(reply);
  }
  for(const post of loadedPosts) post.replies.sort((a, b) => a.createdAt - b.createdAt);
  const loadedProfileMap = new Map();
  for(const row of [...profileRows, ...topProfileRows]){
    try{
      const profile = JSON.parse(row.data);
      if(profile?.authorId && !loadedProfileMap.has(profile.authorId)){
        loadedProfileMap.set(profile.authorId, profile);
      }
    }catch{ /* skip corrupt row */ }
  }
  const loadedProfiles = [...loadedProfileMap.values()];
  boardSeq = Math.max(boardSeq, Number(metaRows[0]?.v) || 0);
  for(const post of byId.values()){
    const n = Number(String(post.id).match(/^[pr](\d+)-/)?.[1]) || 0;
    if(n > boardSeq) boardSeq = n;
  }
  if(!boardMutatedBeforeLoad && !boardSnapshotLoaded){
    boardPosts.length = 0;
    boardPosts.push(...loadedPosts.slice(-BOARD_MAX_POSTS));
    boardProfiles.clear();
    for(const profile of loadedProfiles) boardProfiles.set(profile.authorId, profile);
  } else {
    // Posts arrived while the first load was failing/pending: merge the
    // stored board in instead of overwriting either side.
    const localIds = new Set(boardPosts.map(p => p.id));
    const loadedIds = new Set(loadedPosts.map(p => p.id));
    for(const post of loadedPosts) if(!localIds.has(post.id)) boardPosts.push(post);
    // Posts that only existed in memory / the snapshot (e.g. posted
    // while D1 writes were paused) are saved to D1 now, so a new
    // post is never lost just because storage was unavailable.
    for(const post of boardPosts){
      if(!loadedIds.has(post.id) && !boardIsSeedPost(post)){
        boardPersistPost(post);
        for(const reply of post.replies || []) boardPersistPost(reply, post.id);
      }
    }
    boardPosts.sort((a, b) => a.createdAt - b.createdAt);
    while(boardPosts.length > BOARD_MAX_POSTS) boardPosts.shift();
    for(const profile of loadedProfiles){
      const local = boardProfiles.get(profile.authorId);
      // Merge instead of keeping whichever side arrived first, so a
      // sync during the outage neither hides the stored XP/weekly
      // baseline nor loses the XP gained meanwhile.
      boardProfiles.set(profile.authorId,
        local ? boardMergeProfiles(profile, local) : profile);
    }
  }
  boardLoaded = true;
  boardFullLoaded = true;
  rankingCache.clear();
  boardTrimProfiles();
  // Profiles synced while storage could not be read were held back
  // from overwriting their stored rows; now that the stored rows are
  // merged in, save the merged result.
  for(const authorId of boardPendingProfileIds){
    const profile = boardProfiles.get(authorId);
    if(profile) boardPersistProfile(profile);
  }
  boardPendingProfileIds.clear();
  boardVersion++;
  boardScheduleSnapshot();
  console.log(`[board] loaded from D1: ${boardPosts.length} posts, ${boardProfiles.size} profiles`);
}

// Board requests wait for the first load attempt so a restart never
// serves an empty board. Load order keeps everyone's posts visible
// even while the D1 daily read quota is exhausted: KV snapshot
// mirror first (separate free quota), then the one-row D1 snapshot,
// then the bounded full load. A stale snapshot is served right away
// and refreshed from D1 in the background with backoff; new posts
// keep queueing for save either way. Guide posts are never shown.
const boardReady = (async () => {
  if(!boardPersistEnabled){
    console.log('[board] D1 env vars not set (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_D1_DATABASE_ID / CLOUDFLARE_API_TOKEN): board is in-memory only and posts will disappear on restart.');
    boardLoaded = true;
    boardFullLoaded = true; // memory is the whole store here
    return;
  }
  let haveSnapshot = false;
  try{
    const kvJson = await kvReadSnapshot();
    if(kvJson && boardApplySnapshot(kvJson)){
      haveSnapshot = true;
      console.log(`[board] loaded snapshot from KV: ${boardPosts.length} posts`);
    }
  }catch{ /* fall through to D1 */ }
  if(!haveSnapshot){
    try{
      const rows = await d1Query('SELECT v FROM board_meta WHERE k = ?', [BOARD_SNAPSHOT_KEY]);
      if(rows[0]?.v && boardApplySnapshot(rows[0].v)){
        haveSnapshot = true;
        console.log(`[board] loaded snapshot from D1: ${boardPosts.length} posts`);
      }
    }catch{ /* table may not exist yet, or read quota is paused */ }
  }
  const snapshotFresh = haveSnapshot && Date.now() - boardSnapshotAt < 15 * 60_000;
  const refresh = async () => {
    // Merge instead of replace when a snapshot is already serving, so
    // posts that only exist in the snapshot are kept and re-saved.
    if(haveSnapshot) boardMutatedBeforeLoad = true;
    await boardLoadFromD1(haveSnapshot);
  };
  if(haveSnapshot){
    // Serve the snapshot now; refresh behind the scenes (a fresh
    // snapshot waits a little so deploys do not burst D1 reads, but
    // posts saved after the snapshot still appear without a restart).
    (async () => {
      if(snapshotFresh) await new Promise(r => setTimeout(r, 30_000).unref?.());
      let delay = 60_000;
      for(;;){
        try{ await refresh(); return; }
        catch(err){
          console.error('[board] D1 refresh failed, serving snapshot:', err.message);
          await new Promise(r => setTimeout(r, delay).unref?.());
          delay = Math.min(delay * 2, 30 * 60_000);
        }
      }
    })();
    return;
  }
  try{
    await refresh();
  }catch(e){
    console.error('[board] initial D1 load failed, serving from memory and retrying:', e.message);
    // Exponential backoff (1min -> 30min). The old fixed 30s retry
    // re-scanned the tables ~2,880 times a day and kept the D1
    // rows-read quota exhausted, so the board never recovered.
    // Stored posts are not deleted; new posts keep queueing for save.
    let delay = 60_000;
    const retry = async () => {
      try{ await boardLoadFromD1(true); }
      catch(err){
        console.error('[board] D1 load retry failed:', err.message);
        delay = Math.min(delay * 2, 30 * 60_000);
        setTimeout(retry, delay).unref?.();
      }
    };
    setTimeout(retry, delay).unref?.();
  }
})();

// ---- Accounts (ID + password) ----
// Optional login so learning data (oshi, level/XP, settings, board
// profile) follows the user across browsers. Passwords are stored
// only as scrypt hashes with a per-user salt; sessions are random
// tokens whose SHA-256 hash is stored server-side, delivered in an
// HttpOnly SameSite=Lax cookie with an expiry. Data lives in the
// existing Cloudflare D1 database in its own tables (board tables are
// untouched). Without D1 env vars (local dev / smoke) accounts fall
// back to memory so the flow can be tested; production has D1 set.
// Login is never required: without an account the site works exactly
// as before with localStorage only.
const AUTH_SESSION_COOKIE = 'hl_session';
const AUTH_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const AUTH_MAX_DATA_BYTES = 600 * 1024;
const authMemUsers = new Map(); // id(lower) -> user row
const authMemSessions = new Map(); // tokenHash -> {userId, expiresAt}
const authRate = new Map(); // ip|id -> [failure timestamps]
let authTablesReady = null;
const authSessionCache = new Map(); // tokenHash -> {userId, expiresAt, cachedAt}
let authLastCleanupAt = 0;

// scrypt is deliberately expensive (CPU + ~16MB each) and runs on the
// libuv threadpool shared with zlib/fs. Unbounded, a burst of sign-ups
// (743 concurrent users measured) saturated every thread and stalled
// the whole site (502 / 16.8s home). Cap concurrency at 2 with a
// bounded FIFO queue; beyond that, ask the user to retry shortly
// instead of letting everyone else wait.
const SCRYPT_MAX_CONCURRENT = 2;
const SCRYPT_MAX_QUEUE = 24;
const SCRYPT_QUEUE_TIMEOUT_MS = 15_000;
let scryptRunning = 0;
const scryptQueue = [];
function scryptP(password, salt){
  return new Promise((resolve, reject) => {
    const job = {password, salt, resolve, reject, timer: null};
    if(scryptRunning < SCRYPT_MAX_CONCURRENT) runScrypt(job);
    else if(scryptQueue.length < SCRYPT_MAX_QUEUE){
      job.timer = setTimeout(() => {
        const i = scryptQueue.indexOf(job);
        if(i >= 0) scryptQueue.splice(i, 1);
        reject(new Error('auth_busy'));
      }, SCRYPT_QUEUE_TIMEOUT_MS);
      job.timer.unref?.();
      scryptQueue.push(job);
    } else reject(new Error('auth_busy'));
  });
}
function runScrypt(job){
  scryptRunning++;
  scrypt(job.password, job.salt, 64, {N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024},
    (e, key) => {
      scryptRunning--;
      const next = scryptQueue.shift();
      if(next){ clearTimeout(next.timer); runScrypt(next); }
      if(e) job.reject(e); else job.resolve(key);
    });
}

let authTablesRetryAt = 0;
async function authEnsureTables(){
  if(!boardPersistEnabled) return;
  if(!authTablesReady){
    // Best-effort only (2026-12-24 login report): CREATE TABLE is a
    // D1 *write*, so when the daily write quota was exhausted this
    // threw before the login SELECT ever ran and nobody could log
    // in, even though the tables already existed. Never let table
    // setup block auth: on failure, cool down and let the caller's
    // own query decide (it errors only if the table is truly gone).
    if(Date.now() < authTablesRetryAt) return;
    authTablesReady = (async () => {
      await d1Query('CREATE TABLE IF NOT EXISTS auth_users (user_id TEXT PRIMARY KEY, display_id TEXT NOT NULL, pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL, data TEXT NOT NULL DEFAULT \'{}\', data_updated_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)');
      await d1Query('CREATE TABLE IF NOT EXISTS auth_sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)');
      await d1Query('CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id)');
    })().catch(e => {
      authTablesReady = null;
      authTablesRetryAt = Date.now() + 60_000;
      console.error('[auth] table setup deferred:', e.message);
    });
  }
  return authTablesReady;
}
async function authGetUser(idLower){
  if(!boardPersistEnabled) return authMemUsers.get(idLower) || null;
  await authEnsureTables();
  const rows = await d1Query(
    'SELECT user_id AS userId, display_id AS displayId, pw_salt AS pwSalt, pw_hash AS pwHash, data, data_updated_at AS dataUpdatedAt FROM auth_users WHERE user_id = ?',
    [idLower]);
  return rows[0] || null;
}
async function authCreateUser(user){
  if(!boardPersistEnabled){
    if(authMemUsers.has(user.userId)) throw new Error('id_taken');
    authMemUsers.set(user.userId, user);
    return;
  }
  await authEnsureTables();
  try{
    await d1Query(
      'INSERT INTO auth_users (user_id, display_id, pw_salt, pw_hash, data, data_updated_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [user.userId, user.displayId, user.pwSalt, user.pwHash, user.data, user.dataUpdatedAt, Date.now()]);
  }catch(e){
    if(/unique|constraint/i.test(e.message)) throw new Error('id_taken');
    throw e;
  }
}
async function authSaveUserData(idLower, dataJson){
  const now = Date.now();
  if(!boardPersistEnabled){
    const user = authMemUsers.get(idLower);
    if(!user) throw new Error('no_user');
    user.data = dataJson; user.dataUpdatedAt = now;
    return now;
  }
  await authEnsureTables();
  await d1Query('UPDATE auth_users SET data = ?, data_updated_at = ? WHERE user_id = ?',
    [dataJson, now, idLower]);
  return now;
}
const authTokenHash = token => createHash('sha256').update(token).digest('hex');
async function authCreateSession(idLower){
  const token = randomBytes(32).toString('base64url');
  const tokenHash = authTokenHash(token);
  const expiresAt = Date.now() + AUTH_SESSION_TTL_MS;
  if(!boardPersistEnabled){
    authMemSessions.set(tokenHash, {userId: idLower, expiresAt});
  }else{
    await authEnsureTables();
    // Expired-session cleanup at most hourly, in the background:
    // doing a D1 DELETE on every login doubled its round-trips.
    if(Date.now() - authLastCleanupAt > 3600_000){
      authLastCleanupAt = Date.now();
      d1Query('DELETE FROM auth_sessions WHERE expires_at < ?', [Date.now()]).catch(() => {});
    }
    await d1Query('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
      [tokenHash, idLower, expiresAt, Date.now()]);
  }
  if(authSessionCache.size > 5000) authSessionCache.clear();
  authSessionCache.set(tokenHash, {userId: idLower, expiresAt, cachedAt: Date.now()});
  return token;
}
function authCookieToken(req){
  const raw = req.headers.cookie || '';
  for(const part of raw.split(';')){
    const [name, ...rest] = part.trim().split('=');
    if(name === AUTH_SESSION_COOKIE) return rest.join('=');
  }
  return '';
}
// Resolve only the user id (10min in-memory cache; logout clears it). Data saves happen on
// every learning action; they used to cost two D1 round-trips and a
// full user-row (up to 600KB) fetch each time.
async function authSessionUserId(req){
  const token = authCookieToken(req);
  if(!token || token.length > 200) return null;
  const tokenHash = authTokenHash(token);
  const hit = authSessionCache.get(tokenHash);
  if(hit && Date.now() - hit.cachedAt < 600_000 && hit.expiresAt > Date.now()) return hit.userId;
  let session = null;
  if(!boardPersistEnabled){
    session = authMemSessions.get(tokenHash) || null;
  }else{
    await authEnsureTables();
    const rows = await d1Query(
      'SELECT user_id AS userId, expires_at AS expiresAt FROM auth_sessions WHERE token_hash = ?',
      [tokenHash]);
    session = rows[0] || null;
  }
  if(!session || session.expiresAt < Date.now()){
    authSessionCache.delete(tokenHash);
    if(session) await authDeleteSession(token).catch(() => {});
    return null;
  }
  if(authSessionCache.size > 5000) authSessionCache.clear();
  authSessionCache.set(tokenHash, {userId: session.userId, expiresAt: session.expiresAt, cachedAt: Date.now()});
  return session.userId;
}
async function authSessionUser(req){
  const userId = await authSessionUserId(req);
  return userId ? authGetUser(userId) : null;
}
async function authDeleteSession(token){
  if(!token) return;
  const tokenHash = authTokenHash(token);
  authSessionCache.delete(tokenHash);
  if(!boardPersistEnabled){ authMemSessions.delete(tokenHash); return; }
  await authEnsureTables();
  await d1Query('DELETE FROM auth_sessions WHERE token_hash = ?', [tokenHash]);
}
function authSessionCookie(req, token){
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const secure = (proto === 'https' || origin.startsWith('https://') || !isLocal)
    ? '; Secure' : '';
  const maxAge = token ? Math.floor(AUTH_SESSION_TTL_MS / 1000) : 0;
  return `${AUTH_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
// Simple brute-force brake: failures per IP+ID in a 10-minute window.
function authRateCheck(key){
  const now = Date.now();
  const arr = (authRate.get(key) || []).filter(t => now - t < 10 * 60_000);
  authRate.set(key, arr);
  if(authRate.size > 5000){ let n = 1000; for(const k of authRate.keys()){ authRate.delete(k); if(--n <= 0) break; } }
  return arr.length >= 10;
}
function authRateFail(key){
  const arr = authRate.get(key) || [];
  arr.push(Date.now());
  authRate.set(key, arr);
}
function authCleanData(data){
  if(!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const json = JSON.stringify(data);
  if(json.length > AUTH_MAX_DATA_BYTES) return null;
  return json;
}
function authPublicUser(user){
  let data = {};
  try{ data = JSON.parse(user.data || '{}'); }catch{ data = {}; }
  return {user: {id: user.displayId}, data, dataUpdatedAt: user.dataUpdatedAt || 0};
}
async function handleAuth(req, res, url){
  // CSRF brake for cookie-authenticated writes: a cross-site form
  // cannot set these headers, and SameSite=Lax already withholds the
  // cookie on cross-site POSTs in modern browsers.
  if(req.method !== 'GET'){
    const origin = req.headers.origin || '';
    if(origin){
      try{
        if(new URL(origin).host !== req.headers.host){
          return sendJson(res, 403, {error:'forbidden', message:'この操作はできませんでした。'});
        }
      }catch{ return sendJson(res, 403, {error:'forbidden', message:'この操作はできませんでした。'}); }
    }
  }
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '';

  if(req.method === 'GET' && url.pathname === '/api/auth/me'){
    const user = await authSessionUser(req).catch(() => null);
    if(!user) return sendJson(res, 200, {user: null});
    return sendJson(res, 200, authPublicUser(user));
  }
  if(req.method === 'POST' && url.pathname === '/api/auth/logout'){
    await authDeleteSession(authCookieToken(req)).catch(() => {});
    return sendJson(res, 200, {ok: true}, req, {'Set-Cookie': authSessionCookie(req, '')});
  }
  if((req.method === 'PUT' || req.method === 'POST') && url.pathname === '/api/auth/data'){
    const userId = await authSessionUserId(req).catch(() => null);
    if(!userId) return sendJson(res, 401, {error:'not_logged_in', message:'ログインしていません。'});
    let body; try{ body = await readJsonBody(req, 1024 * 1024); }
    catch{ return sendJson(res, 400, {error:'bad_body', message:'保存できませんでした。'}); }
    const json = authCleanData(body.data);
    if(json === null) return sendJson(res, 400, {error:'bad_data', message:'保存できませんでした。'});
    let updatedAt;
    try{ updatedAt = await authSaveUserData(userId, json); }
    catch(e){
      console.error('[auth] data save failed:', e.message);
      return sendJson(res, 503, {error:'server', message:'今保存できませんでした。少し待ってからもう一度試してください。'});
    }
    return sendJson(res, 200, {ok: true, dataUpdatedAt: updatedAt});
  }
  if(req.method === 'POST' && (url.pathname === '/api/auth/register' || url.pathname === '/api/auth/login')){
    let body; try{ body = await readJsonBody(req, 1024 * 1024); }
    catch{ return sendJson(res, 400, {error:'bad_body', message:'受け取れませんでした。'}); }
    // Phone keyboards happily produce full-width IDs/passwords
    // (ｒｉｋｏ / ｐａｓｓ１２３). NFKC folds those to the half-width
    // forms accounts were registered with, instead of rejecting the
    // ID or reporting a wrong password (2026-12-24 login report).
    const displayId = String(body.id || '').normalize('NFKC').trim();
    const idLower = displayId.toLowerCase();
    const passwordRaw = String(body.password || '');
    const password = passwordRaw.normalize('NFKC');
    if(!/^[A-Za-z0-9_-]{3,20}$/.test(displayId)){
      return sendJson(res, 400, {error:'bad_id', message:'IDは半角英数字・-・_で3〜20文字にしてください。'});
    }
    if(password.length < 6 || password.length > 100){
      return sendJson(res, 400, {error:'bad_password', message:'パスワードは6文字以上にしてください。'});
    }
    const rateKey = ip + '|' + idLower;
    if(authRateCheck(rateKey)){
      return sendJson(res, 429, {error:'rate', message:'試行が多すぎます。10分ほど待ってからもう一度試してください。'});
    }
    if(url.pathname === '/api/auth/register'){
      // Brake account-creation spam per IP (each attempt counts).
      const regKey = ip + '|register';
      if((authRate.get(regKey) || []).filter(t => Date.now() - t < 10 * 60_000).length >= 20){
        return sendJson(res, 429, {error:'rate', message:'試行が多すぎます。10分ほど待ってからもう一度試してください。'});
      }
      authRateFail(regKey);
      const json = authCleanData(body.data ?? {});
      if(json === null) return sendJson(res, 400, {error:'bad_data', message:'保存できませんでした。'});
      // A storage failure must not look like "no such user" (that
      // used to fall through to a confusing 500 / wrong-password
      // message). Say so plainly and let them retry.
      let existing;
      try{ existing = await authGetUser(idLower); }
      catch(e){
        console.error('[auth] register lookup failed:', e.message);
        return sendJson(res, 503, {error:'server', message:'今ログインできませんでした。少し待ってからもう一度試してください。'});
      }
      if(existing){
        authRateFail(rateKey);
        return sendJson(res, 409, {error:'id_taken', message:'そのIDはもう使われています。別のIDにしてください。'});
      }
      const salt = randomBytes(16).toString('hex');
      let hash;
      try{ hash = (await scryptP(password, salt)).toString('hex'); }
      catch(e){
        if(e.message === 'auth_busy') return sendJson(res, 503, {error:'busy', message:'今混み合っています。少し待ってからもう一度試してください。'});
        throw e;
      }
      const user = {userId: idLower, displayId, pwSalt: salt, pwHash: hash,
        data: json, dataUpdatedAt: Date.now()};
      try{ await authCreateUser(user); }
      catch(e){
        if(e.message === 'id_taken'){
          authRateFail(rateKey);
          return sendJson(res, 409, {error:'id_taken', message:'そのIDはもう使われています。別のIDにしてください。'});
        }
        console.error('[auth] register create failed:', e.message);
        return sendJson(res, 503, {error:'server', message:'今登録できませんでした。少し待ってからもう一度試してください。'});
      }
      let token;
      try{ token = await authCreateSession(idLower); }
      catch(e){
        console.error('[auth] register session failed:', e.message);
        return sendJson(res, 503, {error:'server', message:'登録はできましたがログインできませんでした。少し待ってからログインしてください。'});
      }
      return sendJson(res, 201, authPublicUser(user), req,
        {'Set-Cookie': authSessionCookie(req, token)});
    }
    // login
    let user;
    try{ user = await authGetUser(idLower); }
    catch(e){
      // Storage failure (e.g. D1 daily quota) is not a wrong
      // password: do not count it toward the rate brake and do not
      // tell the user their credentials are wrong.
      console.error('[auth] login lookup failed:', e.message);
      return sendJson(res, 503, {error:'server', message:'今ログインできませんでした。少し待ってからもう一度試してください。'});
    }
    // Hash even for unknown IDs so timing does not reveal which IDs exist.
    const salt = user ? user.pwSalt : 'hangul-life-dummy-salt';
    const expected = user ? Buffer.from(user.pwHash, 'hex') : Buffer.alloc(64);
    // Try the password as typed first (accounts registered before
    // NFKC folding may hold a full-width password), then the folded
    // form, so either keyboard mode logs in.
    let ok = false;
    for(const attempt of [...new Set([passwordRaw, password])]){
      let candidate;
      try{ candidate = await scryptP(attempt, salt); }
      catch(e){
        if(e.message === 'auth_busy') return sendJson(res, 503, {error:'busy', message:'今混み合っています。少し待ってからもう一度試してください。'});
        throw e;
      }
      if(user && expected.length === candidate.length &&
          timingSafeEqual(candidate, expected)){ ok = true; break; }
    }
    if(!ok){
      authRateFail(rateKey);
      return sendJson(res, 401, {error:'bad_credentials', message:'IDかパスワードが違います。'});
    }
    authRate.delete(rateKey);
    let token;
    try{ token = await authCreateSession(idLower); }
    catch(e){
      console.error('[auth] login session failed:', e.message);
      return sendJson(res, 503, {error:'server', message:'今ログインできませんでした。少し待ってからもう一度試してください。'});
    }
    return sendJson(res, 200, authPublicUser(user), req,
      {'Set-Cookie': authSessionCookie(req, token)});
  }
  return sendJson(res, 405, {error:'method_not_allowed'});
}

// ---- Site visitor stats (anonymous unique users) ----
// The client keeps a random anonymous ID in localStorage. It pings once
// per day for the daily/total counts, and every ~90s while the site is
// open for the realtime "online now" count. Only a SHA-256 hash of that
// ID is stored (no IP, no name, no personal data). Without D1 env vars
// this falls back to in-memory counts. The online count is memory-only.
//
// Quota design (2026-12-22 incident): the old code wrote 2 D1 rows per
// daily visitor (67,700 visitors = ~135k rows written, over the 100k/day
// free limit) and /api/stats ran COUNT(*) + GROUP BY over ~76k visitor
// rows every 3 minutes (tens of millions of rows read, over the 5M/day
// limit), which also starved the board loader. Now:
//  - daily/total counts live in small counter tables, loaded ONCE per
//    process and kept in memory; /api/stats never scans visitor rows.
//  - a daily visit only increments in-memory pending counters, flushed
//    as 2 upserts every 15s no matter how many visitors arrived.
//  - the visitor registry (site_visitors) is only consulted in batches
//    to tell new visitors (total +1) from returning ones, and only new
//    hashes are inserted. site_daily_visitors is kept as historical
//    data for the one-time counter backfill; nothing is deleted.
const statsMemoryVisitors = new Set();       // hashed visitor ids (memory fallback)
const statsMemoryDaily = new Map();          // day (JST) -> Set of hashes (memory fallback)
const statsPingedToday = new Set();          // day|hash already counted (dedupe)
const onlineVisitors = new Map();            // hash -> last ping (ms), realtime only
const ONLINE_WINDOW_MS = 300_000;            // pinged within the last 5 minutes = online (client pings every 4 min)
let statsTablesReady = false;
let statsLoaded = false;                     // counters loaded from D1
let statsLoadInFlight = null;
let statsLoadRetryAt = 0;
let statsLoadDelay = 60_000;
const statsCounters = new Map();             // day -> users (from D1 + pending)
let statsTotal = 0;                          // total unique (from D1 + pending new)
const statsPendingDaily = new Map();         // day -> increments not yet flushed
let statsPendingTotal = 0;                   // new-visitor increments not yet flushed
const statsRegistryQueue = new Map();        // hash -> first-seen ms, awaiting new/returning check
let statsFlushTimer = null;
let statsFlushing = false;

let onlinePrunedAt = 0;
function onlineCount(now = Date.now()){
  // Prune at most every 5s: every visit ping used to scan the whole
  // map (743+ entries) just to report the count.
  if(now - onlinePrunedAt > 5_000){
    onlinePrunedAt = now;
    for(const [hash, seen] of onlineVisitors){
      if(now - seen > ONLINE_WINDOW_MS) onlineVisitors.delete(hash);
    }
  }
  return onlineVisitors.size;
}

const jstDayFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit', day:'2-digit'});
function jstDay(date = new Date()){
  return jstDayFormat.format(date);
}
async function statsEnsureTables(){
  if(statsTablesReady || !boardPersistEnabled) return;
  await d1Query('CREATE TABLE IF NOT EXISTS site_visitors (visitor_hash TEXT PRIMARY KEY, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL)');
  await d1Query('CREATE TABLE IF NOT EXISTS site_daily_visitors (day TEXT NOT NULL, visitor_hash TEXT NOT NULL, PRIMARY KEY (day, visitor_hash))');
  await d1Query('CREATE TABLE IF NOT EXISTS site_stats_counters (day TEXT PRIMARY KEY, users INTEGER NOT NULL)');
  await d1Query('CREATE TABLE IF NOT EXISTS site_stats_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  statsTablesReady = true;
}
// Load the small counter tables once. If they are empty (first run of
// this code), backfill them from the historical visitor tables with a
// single scan; after that the scan never runs again. Pending
// increments collected while loading are added on top, so visitors
// who arrived during the load are not lost or double-counted (their
// hashes are not in the historical tables yet).
async function statsLoadCounters(){
  if(statsLoaded || !boardPersistEnabled) return;
  if(statsLoadInFlight) return statsLoadInFlight;
  if(Date.now() < statsLoadRetryAt) return;
  statsLoadInFlight = (async () => {
    try{
      await statsEnsureTables();
      let counterRows = await d1Query('SELECT day, users FROM site_stats_counters ORDER BY day DESC LIMIT 60');
      let metaRows = await d1Query("SELECT v FROM site_stats_meta WHERE k = 'total'");
      if(!counterRows.length && !metaRows.length){
        const [totalRows, dailyRows] = await Promise.all([
          d1Query('SELECT COUNT(*) AS n FROM site_visitors'),
          d1Query('SELECT day, COUNT(*) AS n FROM site_daily_visitors GROUP BY day')
        ]);
        const daily = dailyRows.map(r => [r.day, Number(r.n) || 0]);
        for(let i = 0; i < daily.length; i += 50){
          const chunk = daily.slice(i, i + 50);
          await d1Query(
            `INSERT OR IGNORE INTO site_stats_counters (day, users) VALUES ${chunk.map(() => '(?, ?)').join(', ')}`,
            chunk.flat());
        }
        await d1Query("INSERT OR IGNORE INTO site_stats_meta (k, v) VALUES ('total', ?)",
          [Number(totalRows[0]?.n) || 0]);
        counterRows = daily.map(([day, users]) => ({day, users}));
        metaRows = [{v: Number(totalRows[0]?.n) || 0}];
        console.log('[stats] counters backfilled from visitor tables');
      }
      statsCounters.clear();
      for(const r of counterRows) statsCounters.set(r.day, Number(r.users) || 0);
      statsTotal = Number(metaRows[0]?.v) || 0;
      statsLoaded = true;
      statsLoadDelay = 60_000;
      console.log(`[stats] counters loaded: total=${statsTotal}, today=${statsCounters.get(jstDay()) || 0}`);
      statsScheduleFlush(1_000);
    }catch(e){
      // Back off instead of re-scanning: a failed backfill is the most
      // expensive query we have, and retrying it kept the quota dead.
      statsLoadRetryAt = Date.now() + statsLoadDelay;
      statsLoadDelay = Math.min(statsLoadDelay * 2, 2 * 3600_000);
      console.error('[stats] counter load failed, serving memory counts and retrying later:', e.message);
    }finally{
      statsLoadInFlight = null;
    }
  })();
  return statsLoadInFlight;
}
function statsScheduleFlush(delay = 15_000){
  if(statsFlushTimer || statsFlushing || !boardPersistEnabled) return;
  statsFlushTimer = setTimeout(() => { statsFlushTimer = null; statsFlush(); }, delay);
  statsFlushTimer.unref?.();
}
async function statsFlush(){
  if(statsFlushing || !boardPersistEnabled) return;
  if(!statsLoaded){
    // Hold pending increments until counters are loaded so the
    // backfill cannot double-count them.
    await statsLoadCounters();
    if(!statsLoaded){ statsScheduleFlush(60_000); return; }
  }
  const dailyEntries = [...statsPendingDaily.entries()].filter(([, n]) => n > 0);
  const totalInc = statsPendingTotal;
  const registry = [...statsRegistryQueue.entries()];
  if(!dailyEntries.length && !totalInc && !registry.length) return;
  statsFlushing = true;
  try{
    // New vs returning, in batches of 100 index lookups.
    let newHashes = [];
    for(let i = 0; i < registry.length; i += 100){
      const chunk = registry.slice(i, i + 100);
      const rows = await d1Query(
        `SELECT visitor_hash FROM site_visitors WHERE visitor_hash IN (${chunk.map(() => '?').join(', ')})`,
        chunk.map(([hash]) => hash));
      const known = new Set(rows.map(r => r.visitor_hash));
      newHashes.push(...chunk.filter(([hash]) => !known.has(hash)));
    }
    for(let i = 0; i < newHashes.length; i += 50){
      const chunk = newHashes.slice(i, i + 50);
      await d1Query(
        `INSERT OR IGNORE INTO site_visitors (visitor_hash, first_seen, last_seen) VALUES ${chunk.map(() => '(?, ?, ?)').join(', ')}`,
        chunk.flatMap(([hash, seen]) => [hash, seen, seen]));
    }
    const newCount = newHashes.length;
    for(const [day, n] of dailyEntries){
      await d1Query(
        'INSERT INTO site_stats_counters (day, users) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET users = users + excluded.users',
        [day, n]);
    }
    const totalDelta = totalInc + newCount;
    if(totalDelta > 0){
      await d1Query(
        "INSERT INTO site_stats_meta (k, v) VALUES ('total', ?) ON CONFLICT(k) DO UPDATE SET v = v + excluded.v",
        [totalDelta]);
    }
    // Committed: move pending into the loaded counters.
    for(const [day, n] of dailyEntries){
      statsCounters.set(day, (statsCounters.get(day) || 0) + n);
      statsPendingDaily.set(day, (statsPendingDaily.get(day) || 0) - n);
      if(statsPendingDaily.get(day) <= 0) statsPendingDaily.delete(day);
    }
    statsTotal += totalDelta;
    statsPendingTotal -= totalInc;
    for(const [hash] of registry) statsRegistryQueue.delete(hash);
  }catch(e){
    // Keep everything pending and retry with a long backoff; counts
    // are delayed, never dropped, and D1 is not hammered.
    console.error('[stats] flush failed, will retry:', e.message);
    statsFlushing = false;
    statsScheduleFlush(e.d1Quota ? 30 * 60_000 : 5 * 60_000);
    return;
  }
  statsFlushing = false;
  if(statsPendingDaily.size || statsPendingTotal || statsRegistryQueue.size) statsScheduleFlush(15_000);
}
async function handleVisit(req, res){
  let body; try{ body = await readJsonBody(req, 4 * 1024); }catch{ return sendJson(res, 400, {error:'bad_body'}); }
  const visitorId = String(body.visitorId || '');
  if(!/^[A-Za-z0-9-]{16,64}$/.test(visitorId)) return sendJson(res, 400, {error:'bad_visitor'});
  const hash = createHash('sha256').update(visitorId).digest('hex');
  const day = jstDay();
  const now = Date.now();
  // Realtime presence: memory only, no D1 write for periodic pings.
  onlineVisitors.set(hash, now);
  statsMemoryVisitors.add(hash);
  if(!statsMemoryDaily.has(day)) statsMemoryDaily.set(day, new Set());
  statsMemoryDaily.get(day).add(hash);
  // Periodic online pings send countDaily:false once the day's visit
  // is recorded, so they never touch D1 at all. Old clients that do
  // not send the field keep the previous count-once behaviour.
  const countDaily = body.countDaily !== false;
  if(countDaily && !statsPingedToday.has(day + '|' + hash)){
    if(statsPingedToday.size > 200000){
      for(const k of statsPingedToday) if(!k.startsWith(day + '|')) statsPingedToday.delete(k);
    }
    if(statsMemoryDaily.size > 2){
      for(const d of statsMemoryDaily.keys()) if(d < day) statsMemoryDaily.delete(d);
    }
    statsPingedToday.add(day + '|' + hash);
    if(boardPersistEnabled){
      statsPendingDaily.set(day, (statsPendingDaily.get(day) || 0) + 1);
      if(!statsRegistryQueue.has(hash)) statsRegistryQueue.set(hash, now);
      statsLoadCounters();
      statsScheduleFlush(15_000);
    }
  }
  return sendJson(res, 200, {ok:true, online: onlineCount(now)});
}
let statsCache = null; // kept for the startup pre-warm shape
let statsInFlight = null;
async function computeStats(){
  const today = jstDay();
  if(boardPersistEnabled && !statsLoaded) await statsLoadCounters();
  let total;
  let daily;
  let source;
  if(statsLoaded){
    const byDay = new Map(statsCounters);
    for(const [day, n] of statsPendingDaily) byDay.set(day, (byDay.get(day) || 0) + n);
    daily = [...byDay.entries()].map(([day, users]) => ({day, users}));
    // Pending new visitors are not known until the registry check
    // runs; count queued hashes as an upper-bound-free estimate only
    // after flush, so total never overshoots.
    total = statsTotal + statsPendingTotal;
    source = 'd1';
  }else{
    total = statsMemoryVisitors.size;
    daily = [...statsMemoryDaily.entries()].map(([day, set]) => ({day, users:set.size}));
    source = 'memory';
  }
  daily.sort((a, b) => b.day.localeCompare(a.day));
  const todayUsers = daily.find(d => d.day === today)?.users || 0;
  return {today, todayUsers, totalUsers: total, online: onlineCount(), daily: daily.slice(0, 30), source};
}
async function handleStats(req, res){
  // Served from in-memory counters: no D1 query per request at all.
  const payload = await computeStats();
  return sendJson(res, 200, payload, req);
}

// ---- Web Push: notifications from your oshi ----
// Subscriptions live in D1 (push_subscriptions); without D1 env vars
// they fall back to memory. VAPID keys come from env only:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https:)
//   PUSH_SEND_SECRET protects POST /api/push/send-due (called by the
//   daily periodic check). Secrets are never logged or returned; only
//   the public key is exposed via /api/push/config.
// The client sends a small pool of member-flavoured messages at
// subscribe time; the server rotates through them so notifications do
// not repeat the same template.
const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'https://hangul-life.onrender.com';
const PUSH_SEND_SECRET = process.env.PUSH_SEND_SECRET || '';
const pushEnabled = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
const pushMemorySubs = new Map(); // endpointHash -> sub record
let pushTablesReady = false;
let webPushPromise = null;
function loadWebPush(){
  if(!webPushPromise){
    webPushPromise = import('web-push').then(m => {
      const webPush = m.default || m;
      webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
      return webPush;
    }).catch(err => { webPushPromise = null; throw err; });
  }
  return webPushPromise;
}
async function pushEnsureTables(){
  if(pushTablesReady || !boardPersistEnabled) return;
  await d1Query(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint_hash TEXT PRIMARY KEY, endpoint TEXT NOT NULL, keys_json TEXT NOT NULL,
    visitor_hash TEXT NOT NULL DEFAULT '', oshi_name TEXT NOT NULL DEFAULT '',
    preset_id TEXT NOT NULL DEFAULT '', group_name TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '', messages_json TEXT NOT NULL DEFAULT '[]',
    notify_time TEXT NOT NULL DEFAULT 'night', notify_freq TEXT NOT NULL DEFAULT 'daily',
    last_sent_day TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)`);
  pushTablesReady = true;
}
function pushCleanSettings(body){
  const time = ['morning','noon','night'].includes(body?.time) ? body.time : 'night';
  const freq = ['daily','weekdays','every3'].includes(body?.freq) ? body.freq : 'daily';
  return {time, freq};
}
async function handlePushSubscribe(req, res){
  let body; try{ body = await readJsonBody(req, 32 * 1024); }catch{ return sendJson(res, 400, {error:'bad_body'}); }
  const sub = body.subscription || {};
  const endpoint = String(sub.endpoint || '');
  const p256dh = String(sub.keys?.p256dh || '');
  const auth = String(sub.keys?.auth || '');
  if(!/^https:\/\//.test(endpoint) || endpoint.length > 1024 || !p256dh || !auth){
    return sendJson(res, 400, {error:'bad_subscription'});
  }
  const settings = pushCleanSettings(body.settings);
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .map(m => String(m || '').trim().slice(0, 160)).filter(Boolean).slice(0, 24);
  const record = {
    endpointHash: createHash('sha256').update(endpoint).digest('hex'),
    endpoint, keys: {p256dh, auth},
    visitorHash: /^[A-Za-z0-9-]{16,64}$/.test(String(body.visitorId || ''))
      ? createHash('sha256').update(String(body.visitorId)).digest('hex') : '',
    oshiName: String(body.oshi?.name || '').trim().slice(0, 30),
    presetId: String(body.oshi?.presetId || '').trim().slice(0, 60),
    groupName: String(body.oshi?.group || '').trim().slice(0, 30),
    icon: /^\/oshi\/[A-Za-z0-9._-]+$/.test(String(body.icon || '')) ? String(body.icon) : '/oshi/mini-mascot.png',
    messages, time: settings.time, freq: settings.freq,
    lastSentDay: pushMemorySubs.get(createHash('sha256').update(endpoint).digest('hex'))?.lastSentDay || '',
    updatedAt: Date.now()
  };
  pushMemorySubs.set(record.endpointHash, record);
  if(boardPersistEnabled){
    try{
      await pushEnsureTables();
      await d1Query(`INSERT INTO push_subscriptions (endpoint_hash, endpoint, keys_json, visitor_hash, oshi_name, preset_id, group_name, icon, messages_json, notify_time, notify_freq, last_sent_day, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(endpoint_hash) DO UPDATE SET endpoint=excluded.endpoint, keys_json=excluded.keys_json, visitor_hash=excluded.visitor_hash,
        oshi_name=excluded.oshi_name, preset_id=excluded.preset_id, group_name=excluded.group_name, icon=excluded.icon,
        messages_json=excluded.messages_json, notify_time=excluded.notify_time, notify_freq=excluded.notify_freq, updated_at=excluded.updated_at`,
        [record.endpointHash, record.endpoint, JSON.stringify(record.keys), record.visitorHash, record.oshiName,
         record.presetId, record.groupName, record.icon, JSON.stringify(record.messages), record.time, record.freq,
         record.lastSentDay, record.updatedAt]);
    }catch(e){ console.error('[push] subscribe persist failed:', e.message); }
  }
  return sendJson(res, 200, {ok:true, pushEnabled});
}
async function handlePushUnsubscribe(req, res){
  let body; try{ body = await readJsonBody(req, 4 * 1024); }catch{ return sendJson(res, 400, {error:'bad_body'}); }
  const endpoint = String(body.endpoint || '');
  if(!endpoint) return sendJson(res, 400, {error:'bad_endpoint'});
  const hash = createHash('sha256').update(endpoint).digest('hex');
  pushMemorySubs.delete(hash);
  if(boardPersistEnabled){
    try{ await pushEnsureTables(); await d1Query('DELETE FROM push_subscriptions WHERE endpoint_hash = ?', [hash]); }
    catch(e){ console.error('[push] unsubscribe persist failed:', e.message); }
  }
  return sendJson(res, 200, {ok:true});
}
async function pushLoadSubs(slot){
  if(!boardPersistEnabled) return [...pushMemorySubs.values()];
  await pushEnsureTables();
  const rows = await d1Query('SELECT * FROM push_subscriptions WHERE notify_time = ?', [slot]);
  return rows.map(r => ({
    endpointHash: r.endpoint_hash, endpoint: r.endpoint,
    keys: JSON.parse(r.keys_json || '{}'), visitorHash: r.visitor_hash,
    oshiName: r.oshi_name, presetId: r.preset_id, groupName: r.group_name,
    icon: r.icon, messages: JSON.parse(r.messages_json || '[]'),
    time: r.notify_time, freq: r.notify_freq, lastSentDay: r.last_sent_day,
    updatedAt: r.updated_at
  }));
}
function pushSlotNow(){
  const hour = Number(new Intl.DateTimeFormat('en-GB', {timeZone:'Asia/Tokyo', hour:'2-digit', hour12:false}).format(new Date()));
  if(hour >= 6 && hour < 11) return 'morning';
  if(hour >= 11 && hour < 16) return 'noon';
  if(hour >= 16 && hour < 24) return 'night';
  return '';
}
async function handlePushSendDue(req, res){
  if(!PUSH_SEND_SECRET || req.headers['x-push-secret'] !== PUSH_SEND_SECRET){
    return sendJson(res, 403, {error:'forbidden'});
  }
  if(!pushEnabled) return sendJson(res, 200, {ok:false, reason:'vapid_not_configured', sent:0});
  const slot = pushSlotNow();
  const today = jstDay();
  const dow = new Date(new Date().toLocaleString('en-US', {timeZone:'Asia/Tokyo'})).getDay();
  let subs = [];
  try{ subs = await pushLoadSubs(slot); }
  catch(e){ console.error('[push] load failed:', e.message); subs = [...pushMemorySubs.values()]; }
  const due = subs.filter(s => {
    if(s.time !== slot || s.lastSentDay === today) return false;
    if(s.freq === 'weekdays' && (dow === 0 || dow === 6)) return false;
    if(s.freq === 'every3' && s.lastSentDay){
      const diff = (Date.parse(today) - Date.parse(s.lastSentDay)) / 86400000;
      if(diff < 3) return false;
    }
    return true;
  });
  const webPush = await loadWebPush();
  let sent = 0, removed = 0;
  for(const s of due){
    const pool = s.messages.length ? s.messages : ['今日のレッスン、少しだけやってみない？'];
    const dayNum = Math.floor(Date.parse(today) / 86400000);
    const body = pool[dayNum % pool.length];
    const payload = JSON.stringify({
      title: s.oshiName ? `${s.oshiName}からメッセージ` : 'HANGUL LIFE',
      body, icon: s.icon || '/oshi/mini-mascot.png', url: '/'
    });
    try{
      await webPush.sendNotification({endpoint: s.endpoint, keys: s.keys}, payload, {TTL: 6 * 3600});
      sent++;
      s.lastSentDay = today;
      pushMemorySubs.set(s.endpointHash, s);
      if(boardPersistEnabled){
        try{ await d1Query('UPDATE push_subscriptions SET last_sent_day = ? WHERE endpoint_hash = ?', [today, s.endpointHash]); }catch{}
      }
    }catch(e){
      if(e?.statusCode === 404 || e?.statusCode === 410){
        removed++;
        pushMemorySubs.delete(s.endpointHash);
        if(boardPersistEnabled){
          try{ await d1Query('DELETE FROM push_subscriptions WHERE endpoint_hash = ?', [s.endpointHash]); }catch{}
        }
      } else {
        console.error('[push] send failed:', e?.statusCode || e?.message || e);
      }
    }
  }
  return sendJson(res, 200, {ok:true, slot, today, due: due.length, sent, removed});
}

const NG_WORDS = ['死ね','殺す','きもい','キモい','うざい','バカ','アホ','クズ','ゴミ','消えろ','씨발','병신','죽어','꺼져','fuck','shit','bitch'];
const PERSONAL_PATTERNS = [
  /\b0\d{1,4}[- ]?\d{1,4}[- ]?\d{3,4}\b/,           // phone-like
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, // email
  /(line|ライン)\s*(id|ID|アイディー)?\s*[:：]?\s*[A-Za-z0-9._-]{3,}/i,
  /(https?:\/\/|www\.)/i,
  /@[A-Za-z0-9_]{3,}/                                 // SNS handle
];
function boardValidateText(text){
  const t = String(text || '').trim();
  if(!t) return {error:'empty', message:'投稿内容を入力してください。'};
  if([...t].length > 280) return {error:'too_long', message:'280文字までです。'};
  const lower = t.toLowerCase();
  if(NG_WORDS.some(w => lower.includes(w.toLowerCase()))) return {error:'ng', message:'その言葉は使えません。みんなが気持ちよく話せる言葉で投稿してください。'};
  if(PERSONAL_PATTERNS.some(p => p.test(t))) return {error:'personal', message:'電話番号・メール・SNSのID・URLなどの個人情報は投稿できません。'};
  return {text:t};
}
function boardRateLimited(key, gapMs = 8_000, maxPerMin = 6){
  const now = Date.now();
  const arr = (boardRate.get(key) || []).filter(t => now - t < 60_000);
  if(arr.length && now - arr[arr.length-1] < gapMs) return '少し待ってから投稿してください。';
  if(arr.length >= maxPerMin) return '投稿が多すぎます。1分ほど待ってください。';
  arr.push(now);
  boardRate.set(key, arr);
  if(boardRate.size > 2000){ let n = 500; for(const k of boardRate.keys()){ boardRate.delete(k); if(--n <= 0) break; } }
  return '';
}
// 2026-12-26 flood: ~50 near-identical posts (same text + a changing
// number, each with a fresh clientId) filled the board's first page.
// Per-client rate limits cannot see that, so also cap per-IP posting
// and reject a normalized text that already flooded the last 10
// minutes. Short greetings are exempt (many people legitimately post
// the same short phrase).
function boardDuplicateFlood(text){
  const norm = t => String(t || '').replace(/[\d\s]+/g, '');
  const target = norm(text);
  if([...target].length < 8) return false;
  const since = Date.now() - 600_000;
  let count = 0;
  for(const p of boardPosts){
    if(p.createdAt >= since && norm(p.text) === target && ++count >= 5) return true;
  }
  return false;
}
async function readJsonBody(req, limit = 96 * 1024){
  const chunks = []; let total = 0;
  for await (const chunk of req){
    total += chunk.length;
    if(total > limit) throw new Error('too_large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
function boardPublicPost(p, clientId){
  return {
    id:p.id, name:p.name, groupId:p.groupId, groupName:p.groupName,
    oshiName:p.oshiName, icon:p.icon, mini:p.mini || '', authorId:p.authorId || '',
    xp:p.xp || 0, level:p.level || 1, streak:p.streak || 0,
    text:p.text, createdAt:p.createdAt,
    likes:p.likes.size, liked: clientId ? p.likes.has(clientId) : false,
    replies:p.replies.map(r => boardPublicPost(r, clientId))
  };
}
function boardCleanMeta(body){
  const name = String(body.name || '').trim().slice(0, 20) || 'ハングルうさぎ';
  const groupId = BOARD_GROUPS.includes(body.groupId) ? body.groupId : '';
  const groupName = groupId ? String(body.groupName || '').trim().slice(0, 30) : '';
  const oshiName = String(body.oshiName || '').trim().slice(0, 30);
  let icon = String(body.icon || '');
  if(icon !== 'initial' && !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(icon) && !/^\/oshi\/[A-Za-z0-9._-]+$/.test(icon)) icon = '/oshi/mini-mascot.png';
  if(icon.startsWith('data:') && icon.length > 60000) icon = '/oshi/mini-mascot.png';
  const clientId = String(body.clientId || '').slice(0, 64);
  return {name, groupId, groupName, oshiName, icon, clientId};
}
// XP ranking from board profiles (the name/icon/oshi already public
// on the board; no authorId/clientId is exposed — the caller's own
// row is flagged server-side via the clientId query param). Sorted
// rows are cached for 15s and dropped whenever a profile actually
// changes, so a synced XP gain shows on the very next fetch while
// thousands of viewers still share one sort of the in-memory profiles.
function rankingRows(period){
  const hit = rankingCache.get(period);
  if(hit && Date.now() - hit.at < 15_000) return hit.rows;
  const week = jstWeek();
  const rows = [...boardProfiles.values()]
    .filter(p => p && p.authorId && p.authorId !== 'mascot')
    .map(p => {
      const xp = Math.max(0, Math.floor(Number(p.xp) || 0));
      const score = period === 'week'
        ? (p.weekKey === week.key ? Math.max(0, xp - (Math.floor(Number(p.weekBaseXp)) || 0)) : 0)
        : xp;
      // A photo icon can be tens of KB of base64; cap what the
      // ranking payload carries (the board itself is unchanged).
      const icon = typeof p.icon === 'string' && p.icon.length <= 24000 ? p.icon : 'initial';
      return {
        authorId: p.authorId, name: p.name || '名無し', icon,
        groupName: p.groupName || '', oshiName: p.oshiName || '',
        level: Math.max(1, Math.floor(Number(p.level) || 1)),
        xp, streak: Math.max(0, Math.floor(Number(p.streak) || 0)),
        score, updatedAt: p.updatedAt || 0
      };
    })
    .filter(r => r.score > 0)
    .sort((a, b) => b.score - a.score || b.xp - a.xp || a.updatedAt - b.updatedAt);
  rankingCache.set(period, {at: Date.now(), rows});
  return rows;
}
async function handleBoard(req, res, url){
  await boardReady;
  const clientId = String(url.searchParams.get('clientId') || '').slice(0, 64);
  if(req.method === 'GET' && url.pathname === '/api/board/ranking'){
    const period = url.searchParams.get('period') === 'week' ? 'week' : 'all';
    // Stored profiles have not been read yet (e.g. D1 daily read
    // quota exhausted after a redeploy) and no snapshot is serving:
    // memory holds only profiles synced since the restart. Serving
    // that as the ranking looks exactly like a reset, so report it
    // as temporarily unavailable instead. Nothing is deleted; the
    // stored ranking returns once the load succeeds. The client
    // already shows its "could not load" state (all UI languages)
    // for a non-200 ranking response.
    if(boardPersistEnabled && !boardFullLoaded && !boardSnapshotLoaded){
      return sendJson(res, 503, {
        error: 'ranking_loading', complete: false,
        message: 'ランキングを読み込み中です。少し待ってからもう一度試してください。'
      }, req);
    }
    const rows = rankingRows(period);
    const pub = (r, i) => ({
      rank: i + 1, name: r.name, icon: r.icon, groupName: r.groupName,
      oshiName: r.oshiName, level: r.level, xp: r.xp, streak: r.streak,
      score: r.score, me: !!clientId && r.authorId === clientId
    });
    const myIndex = clientId ? rows.findIndex(r => r.authorId === clientId) : -1;
    return sendJson(res, 200, {
      period, total: rows.length, updatedAt: Date.now(),
      // complete=false while a snapshot is serving and the full
      // stored load is still pending (rows are the snapshot's).
      complete: boardFullLoaded,
      top: rows.slice(0, 50).map(pub),
      me: myIndex >= 0 ? pub(rows[myIndex], myIndex) : null
    }, req);
  }
  if(req.method === 'GET' && url.pathname === '/api/board'){
    const group = url.searchParams.get('group') || '';
    const preview = url.searchParams.get('preview') === '1';
    const limit = Math.max(1, Math.min(50, Math.floor(Number(url.searchParams.get('limit'))) || (preview ? 2 : 50)));
    // Shared cache per group+shape (not per client): with thousands of
    // users a per-client cache meant re-serializing for everyone.
    // "liked" is tracked client-side in localStorage instead.
    // The home banner only needs 2 short previews; it used to download
    // the full 100-post payload (hundreds of KB with photo icons) on
    // every home view. Photo icons are de-duplicated into an `icons`
    // map keyed by authorId instead of repeating the same base64 data
    // URI on every post/reply by that author.
    const cacheKey = group + '|' + limit + '|' + (preview ? 'p' : 'f');
    let entry = boardGetCache.get(cacheKey);
    if(!entry || entry.version !== boardVersion){
      let posts = boardPosts.filter(p => !boardIsSeedPost(p)).sort((a,b) => b.createdAt - a.createdAt);
      if(group) posts = posts.filter(p => p.groupId === group);
      posts = posts.slice(0, limit);
      let payload;
      if(preview){
        payload = {posts: posts.map(p => ({
          name: p.name, groupName: p.groupName || '',
          text: String(p.text || '').slice(0, 80)
        }))};
      } else {
        const icons = {};
        const slim = (p, isReply) => {
          let icon = p.icon || '';
          if(icon.startsWith('data:')){
            if(p.authorId && !icons[p.authorId]) icons[p.authorId] = icon;
            icon = '';
          }
          return {
            id: p.id, name: p.name, groupName: p.groupName || '',
            oshiName: p.oshiName || '', icon, authorId: p.authorId || '',
            level: p.level || 1, text: p.text, createdAt: p.createdAt,
            likes: p.likes.size, liked: false,
            replies: isReply ? [] : (p.replies || []).map(r => slim(r, true))
          };
        };
        payload = {posts: posts.map(p => slim(p, false)), icons};
      }
      const body = Buffer.from(JSON.stringify(payload));
      entry = {version: boardVersion, body, gz: null, br: null, gzP: null, brP: null};
      if(boardGetCache.size > 64) boardGetCache.clear();
      boardGetCache.set(cacheKey, entry);
    }
    const etag = `W/"board-${entry.version}-${cacheKey}"`;
    if((req.headers['if-none-match'] || '').includes(etag)){
      res.writeHead(304, {'ETag': etag, 'Cache-Control': 'no-cache'});
      return res.end();
    }
    // Compress off the event loop and cache both encodings; a like or
    // post bumps the version, and synchronous gzip of the whole list
    // used to stall every other request on the shared CPU.
    const accept = req.headers['accept-encoding'] || '';
    let payload = entry.body;
    let encoding = '';
    if(entry.body.length > 1024 && /\bbr\b/.test(accept)){
      if(!entry.br){
        entry.brP = entry.brP || brotliP(entry.body, 4).then(b => { entry.br = b; return b; }).catch(() => null);
        payload = (await entry.brP) || entry.body;
      } else payload = entry.br;
      if(payload !== entry.body) encoding = 'br';
    } else if(entry.body.length > 1024 && /\bgzip\b/.test(accept)){
      if(!entry.gz){
        entry.gzP = entry.gzP || gzipP(entry.body, 6).then(b => { entry.gz = b; return b; }).catch(() => null);
        payload = (await entry.gzP) || entry.body;
      } else payload = entry.gz;
      if(payload !== entry.body) encoding = 'gzip';
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      'ETag': etag,
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': payload.length,
      ...(encoding ? {'Content-Encoding': encoding, 'Vary': 'Accept-Encoding'} : {})
    });
    return res.end(payload);
  }
  if(req.method === 'GET' && url.pathname === '/api/board/profile'){
    const authorId = String(url.searchParams.get('authorId') || '').slice(0, 64);
    const profile = boardProfiles.get(authorId);
    const mine = boardPosts.filter(p => p.authorId === authorId && !boardIsSeedPost(p)).sort((a,b) => b.createdAt - a.createdAt);
    if(!profile && !mine.length) return sendJson(res, 404, {error:'not_found', message:'プロフィールが見つかりませんでした。'});
    const base = profile || {authorId, name:mine[0].name, groupId:mine[0].groupId, groupName:mine[0].groupName, oshiName:mine[0].oshiName, icon:mine[0].icon, mini:mine[0].mini || '', xp:mine[0].xp || 0, level:mine[0].level || 1, streak:mine[0].streak || 0};
    return sendJson(res, 200, {profile:{...base, postCount:mine.length, recentPosts:mine.slice(0,10).map(p => boardPublicPost(p, clientId))}});
  }
  if(req.method === 'POST' && url.pathname === '/api/board/profile'){
    let body; try{ body = await readJsonBody(req); }catch{ return sendJson(res, 400, {error:'bad_body', message:'保存できませんでした。'}); }
    const meta = boardCleanMeta(body);
    const profile = boardSaveProfile(body, meta);
    if(!profile) return sendJson(res, 400, {error:'no_client', message:'保存できませんでした。'});
    return sendJson(res, 200, {profile});
  }
  if(req.method === 'POST' && url.pathname === '/api/board'){
    let body; try{ body = await readJsonBody(req); }catch{ return sendJson(res, 400, {error:'bad_body', message:'投稿を受け取れませんでした。'}); }
    const v = boardValidateText(body.text);
    if(v.error) return sendJson(res, 400, v);
    const meta = boardCleanMeta(body);
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
    const limited = boardRateLimited(ip + '|' + meta.clientId)
      || boardRateLimited('ip:' + ip, 1_500, 15);
    if(limited) return sendJson(res, 429, {error:'rate', message:limited});
    if(boardDuplicateFlood(v.text)) return sendJson(res, 429, {error:'rate', message:'同じ内容の投稿が続いています。少し待ってください。'});
    const profile = boardSaveProfile(body, meta);
    const post = {id:'p'+(++boardSeq)+'-'+Date.now().toString(36), ...meta, authorId:meta.clientId,
      mini:profile ? profile.mini : '', xp:profile ? profile.xp : 0, level:profile ? profile.level : 1, streak:profile ? profile.streak : 0,
      text:v.text, createdAt:Date.now(), likes:new Set(), replies:[]};
    delete post.clientId;
    boardPosts.push(post);
    boardPersistPost(post);
    while(boardPosts.length > BOARD_MAX_POSTS){
      const removed = boardPosts.shift();
      boardDeletePostRow(removed.id);
      for(const r of removed.replies) boardDeletePostRow(r.id);
    }
    return sendJson(res, 201, {post: boardPublicPost(post, meta.clientId)});
  }
  const m = url.pathname.match(/^\/api\/board\/([A-Za-z0-9-]+)\/(reply|like)$/);
  if(req.method === 'POST' && m){
    const post = boardPosts.find(p => p.id === m[1]);
    if(!post) return sendJson(res, 404, {error:'not_found', message:'投稿が見つかりませんでした。更新してみてください。'});
    let body; try{ body = await readJsonBody(req); }catch{ return sendJson(res, 400, {error:'bad_body', message:'受け取れませんでした。'}); }
    const meta = boardCleanMeta(body);
    if(m[2] === 'like'){
      if(!meta.clientId) return sendJson(res, 400, {error:'no_client', message:'いいねできませんでした。'});
      if(post.likes.has(meta.clientId)) post.likes.delete(meta.clientId); else post.likes.add(meta.clientId);
      boardPersistPost(post, '', 20_000); // likes coalesce; see write queue
      return sendJson(res, 200, {likes:post.likes.size, liked:post.likes.has(meta.clientId)});
    }
    const v = boardValidateText(body.text);
    if(v.error) return sendJson(res, 400, v);
    if(post.replies.length >= BOARD_MAX_REPLIES) return sendJson(res, 400, {error:'full', message:'返信が多すぎます。新しい投稿をしてみてください。'});
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
    const limited = boardRateLimited(ip + '|' + meta.clientId)
      || boardRateLimited('ip:' + ip, 1_500, 15);
    if(limited) return sendJson(res, 429, {error:'rate', message:limited});
    const profile = boardSaveProfile(body, meta);
    const reply = {id:'r'+(++boardSeq)+'-'+Date.now().toString(36), ...meta, authorId:meta.clientId,
      mini:profile ? profile.mini : '', xp:profile ? profile.xp : 0, level:profile ? profile.level : 1, streak:profile ? profile.streak : 0,
      text:v.text, createdAt:Date.now(), likes:new Set(), replies:[]};
    delete reply.clientId;
    post.replies.push(reply);
    boardPersistPost(reply, post.id);
    return sendJson(res, 201, {post: boardPublicPost(post, meta.clientId)});
  }
  return sendJson(res, 405, {error:'method_not_allowed'});
}

async function handleTranslate(req, res){
  let body; try{ body = await readJsonBody(req); }catch{ return sendJson(res, 400, {error:'bad_body', message:'翻訳できませんでした。'}); }
  const text = String(body.text || '').trim().slice(0, 500);
  const from = ['ko','ja'].includes(body.from) ? body.from : 'ko';
  // News headlines translate into the selected UI language (ja/en/zh);
  // board posts keep the ko<->ja default.
  const to = ['ja','en','zh','ko'].includes(body.to) && body.to !== from
    ? body.to : (from === 'ko' ? 'ja' : 'ko');
  if(!text) return sendJson(res, 400, {error:'empty', message:'翻訳する文がありません。'});
  const key = from + '>' + to + '|' + text;
  if(translateCache.has(key)) return sendJson(res, 200, {translated: translateCache.get(key), cached:true});
  const attempts = [
    async () => {
      const api = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from + '&tl=' + to + '&dt=t&q=' + encodeURIComponent(text);
      const r = await fetch(api, {signal: AbortSignal.timeout(5000), headers:{'User-Agent':'Mozilla/5.0'}});
      const data = await r.json();
      const translated = Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || '').join('').trim() : '';
      if(!translated) throw new Error('empty');
      return translated;
    },
    async () => {
      const api = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=' + from + '&tl=' + to + '&q=' + encodeURIComponent(text);
      const r = await fetch(api, {signal: AbortSignal.timeout(5000), headers:{'User-Agent':'Mozilla/5.0'}});
      const data = await r.json();
      const translated = Array.isArray(data) ? String(data[0] || '').trim() : '';
      if(!translated) throw new Error('empty');
      return translated;
    },
    async () => {
      const api = 'https://lingva.ml/api/v1/' + from + '/' + to + '/' + encodeURIComponent(text);
      const r = await fetch(api, {signal: AbortSignal.timeout(5000), headers:{'User-Agent':'Mozilla/5.0'}});
      const data = await r.json();
      const translated = String(data?.translation || '').trim();
      if(!translated) throw new Error('empty');
      return translated;
    },
    async () => {
      const api = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=' + from + '|' + to;
      const r = await fetch(api, {signal: AbortSignal.timeout(5000)});
      const data = await r.json();
      const translated = String(data?.responseData?.translatedText || '').trim();
      if(!translated || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(translated)) throw new Error('quota');
      return translated;
    }
  ];
  // Race all providers in parallel: sequential 8s timeouts could stack
  // past 40s in production. Each provider now times out at 5s, so the
  // first success wins and total failure returns 502 within ~5-6s.
  try{
    const translated = await Promise.any(attempts.map(attempt => attempt()));
    if(translateCache.size > 500) translateCache.clear();
    translateCache.set(key, translated);
    return sendJson(res, 200, {translated});
  }catch{ /* every provider failed */ }
  return sendJson(res, 502, {error:'translate_failed', message:'翻訳に失敗しました。少し待って再試行してください。'});
}


// ---- Oshi group news (推しグループのニュース) ----
// Korean headlines for the registered oshi's group, fetched server-side
// from Google News RSS (Bing News RSS as fallback) so thousands of
// visitors share one upstream fetch per group. Only the headline,
// source name, date and link are served — article bodies are never
// copied. Results are cached per group for 30 minutes, identical
// concurrent requests share one fetch, and a stale cache is served
// (marked stale) when the upstream fails instead of erroring.
const NEWS_GROUPS = {
  'bts': ['BTS', '방탄소년단'],
  'twice': ['TWICE', '트와이스 TWICE'],
  'blackpink': ['BLACKPINK', '블랙핑크'],
  'aespa': ['aespa', '에스파 aespa'],
  'ive': ['IVE', '아이브 IVE'],
  'le-sserafim': ['LE SSERAFIM', '르세라핌'],
  'newjeans': ['NewJeans', '뉴진스'],
  'i-dle': ['i-dle', '여자아이들'],
  'itzy': ['ITZY', '있지 ITZY'],
  'illit': ['ILLIT', '아일릿 ILLIT'],
  'hearts2hearts': ['Hearts2Hearts', '하츠투하츠'],
  'seventeen': ['SEVENTEEN', '세븐틴 SEVENTEEN'],
  'stray-kids': ['Stray Kids', '스트레이키즈'],
  'enhypen': ['ENHYPEN', '엔하이픈'],
  'tomorrow-x-together': ['TOMORROW X TOGETHER', '투모로우바이투게더'],
  'ateez': ['ATEEZ', '에이티즈'],
  'zerobaseone': ['ZEROBASEONE', '제로베이스원'],
  'riize': ['RIIZE', '라이즈 RIIZE'],
  'boynextdoor': ['BOYNEXTDOOR', '보이넥스트도어'],
  'tws': ['TWS', '투어스 TWS'],
  'izna': ['izna', '이즈나 izna'],
  'exo': ['EXO', '엑소 EXO'],
  'monsta-x': ['MONSTA X', '몬스타엑스 MONSTA X']
};
const NEWS_CACHE_MS = 30 * 60 * 1000;
const NEWS_MAX_ITEMS = 20;
const newsCache = new Map(); // groupId -> {at, items}
const newsInFlight = new Map(); // groupId -> Promise<items>
let newsActive = 0;
const newsWaiters = [];
function newsAcquire(){
  if(newsActive < 3){ newsActive++; return Promise.resolve(); }
  return new Promise(resolve => newsWaiters.push(resolve));
}
function newsRelease(){
  const next = newsWaiters.shift();
  if(next) next(); else newsActive--;
}
function xmlText(raw){
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function parseNewsRss(xml){
  const items = [];
  const seen = new Set();
  for(const m of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)){
    const block = m[1];
    const pick = tag => {
      const hit = block.match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>'));
      return hit ? xmlText(hit[1]) : '';
    };
    let title = pick('title');
    const source = pick('source') || pick('News:Source');
    const link = pick('link');
    const publishedAt = Date.parse(pick('pubDate')) || 0;
    if(!title || !/^https?:\/\//.test(link)) continue;
    // Fan-community posts (Weverse etc.) are not news articles.
    if(/weverse/i.test(source)) continue;
    // Google News appends " - <source>" to every headline.
    if(source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3)).trim();
    if(!title || seen.has(title)) continue;
    seen.add(title);
    items.push({title: title.slice(0, 200), source: source.slice(0, 60), link, publishedAt});
    if(items.length >= NEWS_MAX_ITEMS * 2) break;
  }
  items.sort((a, b) => b.publishedAt - a.publishedAt);
  return items.slice(0, NEWS_MAX_ITEMS);
}
async function fetchNewsUpstream(query){
  await newsAcquire();
  try{
    const attempts = [
      'https://news.google.com/rss/search?q=' + encodeURIComponent(query) + '&hl=ko&gl=KR&ceid=KR:ko',
      'https://www.bing.com/news/search?q=' + encodeURIComponent(query) + '&format=rss&setlang=ko&cc=kr'
    ];
    let lastError = null;
    for(const api of attempts){
      try{
        const r = await fetch(api, {signal: AbortSignal.timeout(8000), headers:{'User-Agent':'Mozilla/5.0'}});
        if(!r.ok) throw new Error('news_upstream_' + r.status);
        const items = parseNewsRss(await r.text());
        if(items.length) return items;
        throw new Error('news_empty');
      }catch(e){ lastError = e; }
    }
    throw lastError || new Error('news_failed');
  } finally {
    newsRelease();
  }
}
async function handleNews(req, res, url){
  const groupId = String(url.searchParams.get('group') || '').trim();
  const group = NEWS_GROUPS[groupId];
  if(!group) return sendJson(res, 400, {error:'unknown_group', message:'グループが見つかりません。'});
  const [name, query] = group;
  const hit = newsCache.get(groupId);
  if(hit && Date.now() - hit.at < NEWS_CACHE_MS){
    return sendJson(res, 200, {group: groupId, name, items: hit.items, fetchedAt: hit.at, cached: true});
  }
  if(!newsInFlight.has(groupId)){
    newsInFlight.set(groupId, fetchNewsUpstream(query)
      .then(items => {
        newsCache.set(groupId, {at: Date.now(), items});
        return items;
      })
      .finally(() => newsInFlight.delete(groupId)));
  }
  try{
    const items = await newsInFlight.get(groupId);
    return sendJson(res, 200, {group: groupId, name, items, fetchedAt: newsCache.get(groupId)?.at || Date.now(), cached: false});
  }catch(e){
    console.error('[news] failed:', groupId, e?.message || e);
    if(hit){
      // Honest stale fallback: old headlines, clearly marked.
      return sendJson(res, 200, {group: groupId, name, items: hit.items, fetchedAt: hit.at, cached: true, stale: true});
    }
    return sendJson(res, 502, {error:'news_failed', message:'ニュースを取得できませんでした。少し待ってからもう一度試してください。'});
  }
}

// ---- TTS proxy (マナーモードでも鳴る読み上げ) ----
// Google translate_tts returns 404 when the request carries a
// third-party Referer (verified: no Referer -> 200 audio/mpeg,
// Referer https://hangul-life.onrender.com/ -> 404), so the browser
// cannot stream it directly. The server fetches it without a Referer
// and serves the raw MP3 same-origin; the client plays it through an
// <audio> element, which the iOS silent switch does not mute.
// (Server-side pitch shifting for selectable voices was removed on
// 2026-12-21: the synchronous WSOLA work blocked the event loop for
// seconds per sentence and made the whole site slow at 700+ users.)
const TTS_CACHE_MAX_ENTRIES = 600;
const TTS_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const TTS_MAX_CONCURRENT = 4; // upstream fetches; extra requests queue briefly
// Selectable voices: four DIFFERENT people (never one voice pitch-shifted
// into several). Edge TTS read-aloud offers only three ko-KR voices, so
// 女性2 uses a multilingual voice that reads Korean at a higher, cuter
// pitch. pitch/rate here are small per-voice trims only.
const TTS_VOICES = {
  male1:   { name: 'ko-KR-InJoonNeural',            pitch: '+4Hz',  rate: '+2%' },  // 明るく若い爽やかな男性
  male2:   { name: 'ko-KR-HyunsuMultilingualNeural', pitch: '-10Hz', rate: '-4%' },  // 低くて少しハスキーな男性
  female1: { name: 'ko-KR-SunHiNeural',             pitch: '+2Hz',  rate: '+0%' },  // 軽くてふわっとした女性
  female2: { name: 'en-US-AvaMultilingualNeural',   pitch: '+15Hz', rate: '+2%', locale: 'ko-KR' } // 高くて可愛い女性
};
// Japanese mode uses four DIFFERENT Japanese voices for the same
// male1/male2/female1/female2 choices (never pitch-shifted copies).
const TTS_VOICES_JA = {
  male1:   { name: 'ja-JP-KeitaNeural',  pitch: '+2Hz', rate: '+0%' },
  male2:   { name: 'ja-JP-DaichiNeural', pitch: '-4Hz', rate: '-2%' },
  female1: { name: 'ja-JP-NanamiNeural', pitch: '+0Hz', rate: '+0%' },
  female2: { name: 'ja-JP-AoiNeural',    pitch: '+6Hz', rate: '+2%' }
};
const ttsCache = new Map(); // voice|q -> {buf, etag}; Map order = LRU order
let ttsCacheBytes = 0;
const ttsInFlight = new Map(); // q -> Promise<entry> (dedupe same sentence)
let ttsActive = 0;
const ttsWaiters = [];
function ttsAcquire(){
  if(ttsActive < TTS_MAX_CONCURRENT){ ttsActive++; return Promise.resolve(); }
  return new Promise(resolve => ttsWaiters.push(resolve));
}
function ttsRelease(){
  const next = ttsWaiters.shift();
  if(next) next(); else ttsActive--;
}
function ttsCachePut(q, entry){
  const old = ttsCache.get(q);
  if(old){ ttsCacheBytes -= old.buf.length; ttsCache.delete(q); }
  ttsCache.set(q, entry);
  ttsCacheBytes += entry.buf.length;
  while(ttsCache.size > TTS_CACHE_MAX_ENTRIES || ttsCacheBytes > TTS_CACHE_MAX_BYTES){
    const [oldestKey, oldest] = ttsCache.entries().next().value;
    ttsCache.delete(oldestKey);
    ttsCacheBytes -= oldest.buf.length;
  }
}
async function ttsFetchGoogle(q, lang = 'ko'){
  const api = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=' + (lang === 'ja' ? 'ja' : 'ko') + '&q=' + encodeURIComponent(q);
  const r = await fetch(api, {signal: AbortSignal.timeout(8000), headers:{'User-Agent':'Mozilla/5.0'}});
  const type = r.headers.get('content-type') || '';
  if(!r.ok || !type.includes('audio')) throw new Error('tts_upstream_' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if(!buf.length) throw new Error('tts_empty');
  return buf;
}
let edgeTtsModule = null;
async function ttsFetchEdge(q, voice){
  // Lazy import: the default voice never pays for this, and a broken
  // optional dependency can only degrade selectable voices to the
  // Google fallback below, never the whole server.
  if(!edgeTtsModule) edgeTtsModule = await import('msedge-tts');
  const { MsEdgeTTS, OUTPUT_FORMAT } = edgeTtsModule;
  const opts = { connectionTimeoutMs: 8000, synthesisTimeoutMs: 12000 };
  const proxy = process.env.https_proxy || process.env.HTTPS_PROXY;
  if(proxy){
    const { HttpsProxyAgent } = await import('https-proxy-agent');
    const caPath = process.env.NODE_EXTRA_CA_CERTS;
    const ca = caPath ? await readFile(caPath).catch(() => undefined) : undefined;
    opts.agent = new HttpsProxyAgent(proxy, { ca });
  }
  const tts = new MsEdgeTTS(opts);
  try{
    await tts.setMetadata(voice.name, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      voice.locale ? { voiceLocale: voice.locale } : {});
    const { audioStream } = tts.toStream(q, { pitch: voice.pitch, rate: voice.rate });
    const chunks = [];
    let total = 0;
    for await (const chunk of audioStream){
      chunks.push(chunk); total += chunk.length;
      if(total > 2 * 1024 * 1024) throw new Error('tts_edge_too_big');
    }
    const buf = Buffer.concat(chunks);
    if(buf.length < 500) throw new Error('tts_edge_empty');
    return buf;
  } finally {
    try{ tts.close(); }catch{ /* already closed */ }
  }
}
async function ttsFetch(q, voiceId, lang = 'ko'){
  await ttsAcquire();
  try{
    let buf;
    const voice = (lang === 'ja' ? TTS_VOICES_JA : TTS_VOICES)[voiceId];
    if(voice){
      try{ buf = await ttsFetchEdge(q, voice); }
      catch(e){
        // Always audible: fall back to the default Google voice.
        console.error('[tts] edge failed, google fallback:', voiceId, e?.message || e);
        buf = await ttsFetchGoogle(q, lang);
      }
    } else {
      buf = await ttsFetchGoogle(q, lang);
    }
    const entry = { buf, etag: '"' + createHash('sha1').update(buf).digest('hex') + '"' };
    ttsCachePut(lang + '|' + voiceId + '|' + q, entry);
    return entry;
  } finally {
    ttsRelease();
  }
}
async function handleTts(req, res, url){
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 200);
  if(!q){ res.writeHead(400, {'Content-Type':'text/plain; charset=utf-8'}); return res.end('missing q'); }
  const lang = url.searchParams.get('lang') === 'ja' ? 'ja' : 'ko';
  const voiceTable = lang === 'ja' ? TTS_VOICES_JA : TTS_VOICES;
  const voiceId = voiceTable[url.searchParams.get('voice')] ? url.searchParams.get('voice') : 'default';
  const key = lang + '|' + voiceId + '|' + q;
  let entry = ttsCache.get(key);
  if(entry){
    ttsCache.delete(key); ttsCache.set(key, entry); // refresh LRU position
  } else {
    // Identical sentences requested at the same time share one fetch.
    if(!ttsInFlight.has(key)){
      ttsInFlight.set(key, ttsFetch(q, voiceId, lang).finally(() => ttsInFlight.delete(key)));
    }
    try{ entry = await ttsInFlight.get(key); }
    catch(e){
      console.error('[tts] failed:', e?.message || e);
      res.writeHead(502, {'Content-Type':'text/plain; charset=utf-8'});
      return res.end('tts_failed');
    }
  }
  // The audio for a given sentence never changes: let browsers and
  // intermediaries keep it for a week, and answer 304 on revalidation.
  const headers = {
    'Content-Type': 'audio/mpeg',
    'Cache-Control': 'public, max-age=604800, immutable',
    'ETag': entry.etag
  };
  if((req.headers['if-none-match'] || '').split(',').map(v => v.trim()).includes(entry.etag)){
    res.writeHead(304, headers);
    return res.end();
  }
  headers['Content-Length'] = entry.buf.length;
  res.writeHead(200, headers);
  return res.end(req.method === 'HEAD' ? undefined : entry.buf);
}

// ---- Static files ----
// Text assets (app.js ~580KB, i18n-data.js ~598KB, ...) are read once,
// brotli+gzip compressed once, and kept in memory; versioned URLs
// (?v=...) get a one-year immutable cache so repeat visits download
// nothing at all. Images and other binaries are streamed from disk
// (never fully buffered) with a day of cache + ETag revalidation.
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg', '.webmanifest']);
const staticCache = new Map(); // file -> {size, mtimeMs, raw, gz, br}
const staticByPath = new Map(); // url path -> entry (versioned hits skip stat())
async function staticEntry(file, info){
  const hit = staticCache.get(file);
  if(hit && hit.size === info.size && hit.mtimeMs === Math.floor(info.mtimeMs)) return hit;
  const raw = await readFile(file);
  // Compression is lazy per encoding: computing brotli-9 AND gzip-9
  // synchronously on the first hit (app.js 760KB, i18n-data.js 960KB)
  // blocked the event loop for every concurrent visitor right after
  // each deploy. Warm-up below pre-computes brotli for the main assets.
  const entry = { size: info.size, mtimeMs: Math.floor(info.mtimeMs), raw, gz: null, br: null, gzP: null, brP: null };
  if(staticCache.size > 64) staticCache.clear();
  staticCache.set(file, entry);
  return entry;
}
// Async + coalesced compression at moderate quality. The old
// synchronous brotli-9/gzip-9 on first hit (app.js 859KB) blocked the
// event loop for every concurrent visitor after each deploy.
async function staticBody(entry, encoding){
  if(encoding === 'br'){
    if(!entry.br){
      entry.brP = entry.brP || brotliP(entry.raw, 5)
        .then(b => { entry.br = b; return b; }).catch(() => entry.raw);
      return entry.brP;
    }
    return entry.br;
  }
  if(encoding === 'gzip'){
    if(!entry.gz){
      entry.gzP = entry.gzP || gzipP(entry.raw, 6)
        .then(b => { entry.gz = b; return b; }).catch(() => entry.raw);
      return entry.gzP;
    }
    return entry.gz;
  }
  return entry.raw;
}
// Warm the main assets after listen so the first visitor does not pay
// the read/compression cost; sequential with yields to stay responsive.
async function warmStaticCache(){
  // Only what the default (Japanese) first paint needs; i18n-data.js
  // loads lazily for en/zh and warming it just burned CPU.
  // oshi-chat-data.js (lazy, opened with oshi talk) is warmed last so
  // its first open does not pay the compression cost either.
  for(const name of ['index.html','styles.css','data.js','app.js','sw.js','manifest.webmanifest','oshi-chat-data.js','oshi-music-data.js','oshi-lyrics-data.js']){
    try{
      const file = join(root, name);
      const entry = await staticEntry(file, await stat(file));
      staticByPath.set('/' + name, entry);
      await staticBody(entry, 'br');
    }catch{ /* missing file: served (or 404s) on demand as before */ }
    await new Promise(r => setImmediate(r));
  }
}
function cacheControlFor(path, url){
  if(url.searchParams.has('v')) return 'public, max-age=31536000, immutable';
  if(path === '/index.html' || path === '/sw.js' || path === '/manifest.webmanifest') return 'no-cache';
  return 'public, max-age=604800, stale-while-revalidate=2592000';
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/transcribe/status' && req.method === 'GET') {
      return sendJson(res, 200, { ready: modelReady, loading: modelLoading, busy: transcribeBusy, mode: 'server-fallback' });
    }
    if (url.pathname === '/api/visit') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleVisit(req, res);
    }
    if (url.pathname === '/api/stats') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleStats(req, res);
    }
    if (url.pathname === '/api/push/config') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
      return sendJson(res, 200, { enabled: pushEnabled, publicKey: pushEnabled ? VAPID_PUBLIC_KEY : '' });
    }
    if (url.pathname === '/api/push/subscribe') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handlePushSubscribe(req, res);
    }
    if (url.pathname === '/api/push/unsubscribe') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handlePushUnsubscribe(req, res);
    }
    if (url.pathname === '/api/push/send-due') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handlePushSendDue(req, res);
    }
    if (url.pathname.startsWith('/api/auth/')) {
      return await handleAuth(req, res, url);
    }
    if (url.pathname === '/api/board' || url.pathname.startsWith('/api/board/')) {
      return await handleBoard(req, res, url);
    }
    if (url.pathname === '/api/tts') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTts(req, res, url);
    }
    if (url.pathname === '/api/news') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleNews(req, res, url);
    }
    if (url.pathname === '/api/translate') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTranslate(req, res);
    }
    if (url.pathname === '/api/transcribe') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTranscribe(req, res, url);
    }
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) throw new Error('forbidden');
    // Versioned asset URLs are immutable: once warmed/cached, serve
    // from memory without a stat() syscall per request.
    const cachedEntry = url.searchParams.has('v') ? staticByPath.get(path) : null;
    const info = cachedEntry
      ? {isFile: () => true, size: cachedEntry.size, mtimeMs: cachedEntry.mtimeMs, mtime: new Date(cachedEntry.mtimeMs)}
      : await stat(file);
    if (!info.isFile()) throw new Error('not_a_file');
    const ext = extname(file);
    const compressible = COMPRESSIBLE.has(ext);
    const accept = req.headers['accept-encoding'] || '';
    const encoding = compressible && /\bbr\b/.test(accept) ? 'br'
      : compressible && /\bgzip\b/.test(accept) ? 'gzip' : '';
    const etag = `W/"${info.size}-${Math.floor(info.mtimeMs)}${encoding ? '-' + encoding : ''}"`;
    const headers = {
      'Content-Type': types[ext] || 'application/octet-stream',
      'Cache-Control': cacheControlFor(path, url),
      'ETag': etag,
      'Last-Modified': info.mtime.toUTCString(),
      'X-Content-Type-Options': 'nosniff'
    };
    if (compressible) headers['Vary'] = 'Accept-Encoding';
    const ifNoneMatch = req.headers['if-none-match'];
    const ifModifiedSince = req.headers['if-modified-since'];
    if ((ifNoneMatch && ifNoneMatch.split(',').map((v) => v.trim()).includes(etag)) ||
        (!ifNoneMatch && ifModifiedSince && Date.parse(ifModifiedSince) >= Math.floor(info.mtimeMs / 1000) * 1000)) {
      res.writeHead(304, headers);
      return res.end();
    }
    if (compressible) {
      const entry = cachedEntry || await staticEntry(file, info);
      if (url.searchParams.has('v')) staticByPath.set(path, entry);
      const body = await staticBody(entry, encoding);
      if (body !== entry.raw && encoding) headers['Content-Encoding'] = encoding;
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    headers['Content-Length'] = info.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    return createReadStream(file).pipe(res);
  } catch {
    try {
      const file = join(root, 'index.html');
      const entry = staticByPath.get('/index.html') || await staticEntry(file, await stat(file));
      const accept = req.headers['accept-encoding'] || '';
      const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '';
      const body = await staticBody(entry, encoding);
      res.writeHead(200, {
        'Content-Type': types['.html'],
        'Cache-Control': 'no-cache',
        'Content-Length': body.length,
        ...(body !== entry.raw && encoding ? {'Content-Encoding': encoding, 'Vary': 'Accept-Encoding'} : {})
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  }
}).listen(port, () => {
  console.log(`HANGUL LIFE listening on ${port}`);
  warmStaticCache();
  // Load the visitor counters once at startup (small tables only;
  // /api/stats itself never scans the visitor registry).
  if (boardPersistEnabled) {
    setTimeout(() => {
      if (!statsInFlight && !statsCache) {
        statsInFlight = computeStats()
          .then(payload => { statsCache = {at: Date.now(), payload}; return payload; })
          .catch(() => {})
          .finally(() => { statsInFlight = null; });
      }
    }, 3000).unref?.();
  }
  // No model pre-warm: on-device transcription is the normal flow, and
  // keeping Whisper resident destabilized the 512MB free-tier instance.
});
