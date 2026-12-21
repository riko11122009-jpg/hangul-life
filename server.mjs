import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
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
const BOARD_GROUPS = ['bts','twice','blackpink','aespa','ive','le-sserafim','newjeans','i-dle','itzy','illit','hearts2hearts','seventeen','stray-kids','enhypen','tomorrow-x-together','ateez','zerobaseone','riize','boynextdoor','tws'];
const BOARD_MAX_POSTS = 500;
const BOARD_MAX_REPLIES = 200;
const boardPosts = [];
let boardSeq = 0;
const boardProfiles = new Map(); // authorId -> profile snapshot

const D1_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const D1_DATABASE_ID = process.env.CLOUDFLARE_D1_DATABASE_ID || '';
const D1_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || '';
// Overridable only for local mock tests; production uses the real API.
const D1_API_BASE = (process.env.BOARD_D1_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/$/, '');
const boardPersistEnabled = Boolean(D1_ACCOUNT_ID && D1_DATABASE_ID && D1_API_TOKEN);
let boardLoaded = false;
let boardMutatedBeforeLoad = false;

async function d1Query(sql, params = []){
  const r = await fetch(`${D1_API_BASE}/accounts/${D1_ACCOUNT_ID}/d1/database/${D1_DATABASE_ID}/query`, {
    method: 'POST',
    signal: AbortSignal.timeout(10_000),
    headers: { 'Authorization': `Bearer ${D1_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sql, params })
  });
  const data = await r.json().catch(() => null);
  if(!r.ok || !data?.success){
    const msg = data?.errors?.map(e => e.message).join('; ') || `HTTP ${r.status}`;
    throw new Error(`D1 query failed: ${msg}`);
  }
  return data.result?.[0]?.results || [];
}

// Debounced, coalescing write queue: latest state per entity wins, failures
// keep the pending writes and retry with backoff (5s -> 60s).
const boardPendingWrites = new Map(); // key -> {sql, params}
let boardFlushTimer = null;
let boardFlushing = false;
let boardRetryDelay = 5_000;
function boardQueueWrite(key, sql, params){
  if(!boardPersistEnabled) return;
  if(!boardLoaded) boardMutatedBeforeLoad = true;
  boardPendingWrites.set(key, { sql, params });
  boardScheduleFlush(1_200);
}
function boardScheduleFlush(delay){
  if(boardFlushTimer || boardFlushing) return;
  boardFlushTimer = setTimeout(() => { boardFlushTimer = null; boardFlushWrites(); }, delay);
  boardFlushTimer.unref?.();
}
async function boardFlushWrites(){
  if(boardFlushing || !boardPendingWrites.size) return;
  boardFlushing = true;
  const entries = [...boardPendingWrites.entries()];
  boardPendingWrites.clear();
  let failedAt = -1;
  for(let i = 0; i < entries.length; i++){
    try{ await d1Query(entries[i][1].sql, entries[i][1].params); }
    catch(e){
      failedAt = i;
      console.error('[board] persist failed, will retry:', e.message);
      break;
    }
  }
  boardFlushing = false;
  if(failedAt >= 0){
    // Re-queue the failed and remaining writes unless a newer write for the
    // same entity already superseded them while flushing.
    for(const [key, write] of entries.slice(failedAt)){
      if(!boardPendingWrites.has(key)) boardPendingWrites.set(key, write);
    }
    boardScheduleFlush(boardRetryDelay);
    boardRetryDelay = Math.min(boardRetryDelay * 2, 60_000);
  } else {
    boardRetryDelay = 5_000;
    if(boardPendingWrites.size) boardScheduleFlush(300);
  }
}
function boardSerializePost(p, parentId = ''){
  const { replies, likes, ...rest } = p;
  return JSON.stringify({ ...rest, parentId, likes: [...likes] });
}
function boardPersistPost(p, parentId = ''){
  boardQueueWrite('post:' + p.id,
    'INSERT INTO board_posts (id, parent_id, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, created_at=excluded.created_at, data=excluded.data',
    [p.id, parentId, p.createdAt, boardSerializePost(p, parentId)]);
  boardQueueWrite('meta:seq',
    "INSERT INTO board_meta (k, v) VALUES ('seq', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v",
    [String(boardSeq)]);
}
function boardDeletePostRow(id){
  boardQueueWrite('post:' + id, 'DELETE FROM board_posts WHERE id = ?', [id]);
}
function boardPersistProfile(profile){
  boardQueueWrite('profile:' + profile.authorId,
    'INSERT INTO board_profiles (author_id, updated_at, data) VALUES (?, ?, ?) ON CONFLICT(author_id) DO UPDATE SET updated_at=excluded.updated_at, data=excluded.data',
    [profile.authorId, profile.updatedAt, JSON.stringify(profile)]);
}
function boardDeleteProfileRow(authorId){
  boardQueueWrite('profile:' + authorId, 'DELETE FROM board_profiles WHERE author_id = ?', [authorId]);
}

function boardCleanProfile(body, meta){
  const num = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  let icon = String(body.icon || '');
  if(icon === 'initial') icon = 'initial';
  else if(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(icon) && icon.length <= 60000) icon = icon;
  else if(!/^\/oshi\/[A-Za-z0-9._-]+$/.test(icon)) icon = '/oshi/mini-mascot.png';
  let mini = String(body.mini || '');
  if(!/^\/oshi\/[A-Za-z0-9._-]+$/.test(mini)) mini = '';
  return {
    authorId: meta.clientId,
    name: meta.name, groupId: meta.groupId, groupName: meta.groupName,
    oshiName: meta.oshiName, icon, mini,
    xp: num(body.xp, 10000000), level: Math.max(1, num(body.level, 999)),
    streak: num(body.streak, 10000), updatedAt: Date.now()
  };
}
function boardSaveProfile(body, meta){
  if(!meta.clientId) return null;
  const profile = boardCleanProfile(body, meta);
  boardProfiles.set(meta.clientId, profile);
  boardPersistProfile(profile);
  if(boardProfiles.size > 2000){
    const evicted = boardProfiles.keys().next().value;
    boardProfiles.delete(evicted);
    boardDeleteProfileRow(evicted);
  }
  return profile;
}

const boardRate = new Map(); // ip+client -> [timestamps]
const translateCache = new Map();

function boardSeed(persist = false){
  const now = Date.now();
  const seeds = [
    {name:'ハングルうさぎ', groupId:'', groupName:'', oshiName:'', icon:'/oshi/mini-mascot.png',
     text:'안녕하세요! 여기는 같은 그룹을 좋아하는 친구들과 한국어로 이야기하는 게시판이에요. 틀려도 괜찮으니까 편하게 써 보세요!',
     createdAt: now - 1000*60*60*5},
    {name:'ハングルうさぎ', groupId:'', groupName:'', oshiName:'', icon:'/oshi/mini-mascot.png',
     text:'韓国語で投稿すると日本語訳が、日本語で投稿すると韓国語訳が自動で付きます。韓国語の単語をタップすると意味も見られます。推しを登録すると、同じグループ推しの投稿だけに絞り込むこともできます。',
     createdAt: now - 1000*60*60*4},
    {name:'ハングルうさぎ', groupId:'', groupName:'', oshiName:'', icon:'/oshi/mini-mascot.png',
     text:'오늘 배운 단어를 써 보세요. 예를 들면 최애, 응원, 무대 같은 단어예요. 짧은 문장부터 시작하면 돼요!',
     createdAt: now - 1000*60*60*3}
  ];
  for(const s of seeds){
    const post = {id:'seed'+(++boardSeq), ...s, authorId:'mascot', mini:'/oshi/mini-mascot.png', xp:0, level:1, streak:0, likes:new Set(), replies:[]};
    boardPosts.push(post);
    if(persist) boardPersistPost(post);
  }
}

async function boardLoadFromD1(){
  await d1Query('CREATE TABLE IF NOT EXISTS board_posts (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL, data TEXT NOT NULL)');
  await d1Query('CREATE TABLE IF NOT EXISTS board_profiles (author_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL, data TEXT NOT NULL)');
  await d1Query('CREATE TABLE IF NOT EXISTS board_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  const postRows = await d1Query('SELECT data FROM board_posts ORDER BY created_at ASC');
  const profileRows = await d1Query('SELECT data FROM board_profiles ORDER BY updated_at ASC');
  const metaRows = await d1Query("SELECT v FROM board_meta WHERE k = 'seq'");
  const loadedPosts = [];
  const byId = new Map();
  const replies = [];
  for(const row of postRows){
    try{
      const raw = JSON.parse(row.data);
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
  const loadedProfiles = [];
  for(const row of profileRows){
    try{ loadedProfiles.push(JSON.parse(row.data)); }catch{ /* skip corrupt row */ }
  }
  boardSeq = Math.max(boardSeq, Number(metaRows[0]?.v) || 0);
  if(!boardMutatedBeforeLoad){
    boardPosts.length = 0;
    boardPosts.push(...loadedPosts.slice(-BOARD_MAX_POSTS));
    boardProfiles.clear();
    for(const profile of loadedProfiles.slice(-2000)) boardProfiles.set(profile.authorId, profile);
  } else {
    // Posts arrived while the first load was failing/pending: merge the
    // stored board in instead of overwriting either side.
    const localIds = new Set(boardPosts.map(p => p.id));
    for(const post of loadedPosts) if(!localIds.has(post.id)) boardPosts.push(post);
    boardPosts.sort((a, b) => a.createdAt - b.createdAt);
    while(boardPosts.length > BOARD_MAX_POSTS) boardPosts.shift();
    for(const profile of loadedProfiles){
      if(!boardProfiles.has(profile.authorId)) boardProfiles.set(profile.authorId, profile);
    }
  }
  boardLoaded = true;
  if(!boardPosts.length){
    boardSeed(true);
  }
  console.log(`[board] loaded from D1: ${boardPosts.length} posts, ${boardProfiles.size} profiles`);
}

// Board requests wait for the first load attempt so a restart never serves
// an empty board that then gets overwritten. A failed load falls back to
// memory (seeded) and retries in the background; saves keep queueing.
const boardReady = (async () => {
  if(!boardPersistEnabled){
    console.log('[board] D1 env vars not set (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_D1_DATABASE_ID / CLOUDFLARE_API_TOKEN): board is in-memory only and posts will disappear on restart.');
    boardSeed();
    boardLoaded = true;
    return;
  }
  try{
    await boardLoadFromD1();
  }catch(e){
    console.error('[board] initial D1 load failed, serving from memory and retrying:', e.message);
    if(!boardPosts.length) boardSeed();
    const retry = async () => {
      try{ await boardLoadFromD1(); }
      catch(err){
        console.error('[board] D1 load retry failed:', err.message);
        setTimeout(retry, 30_000).unref?.();
      }
    };
    setTimeout(retry, 30_000).unref?.();
  }
})();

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
function boardRateLimited(key){
  const now = Date.now();
  const arr = (boardRate.get(key) || []).filter(t => now - t < 60_000);
  if(arr.length && now - arr[arr.length-1] < 8_000) return '少し待ってから投稿してください。';
  if(arr.length >= 6) return '投稿が多すぎます。1分ほど待ってください。';
  arr.push(now);
  boardRate.set(key, arr);
  if(boardRate.size > 2000) boardRate.clear();
  return '';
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
async function handleBoard(req, res, url){
  await boardReady;
  const clientId = String(url.searchParams.get('clientId') || '').slice(0, 64);
  if(req.method === 'GET' && url.pathname === '/api/board'){
    const group = url.searchParams.get('group') || '';
    let posts = [...boardPosts].sort((a,b) => b.createdAt - a.createdAt);
    if(group) posts = posts.filter(p => p.groupId === group);
    return sendJson(res, 200, {posts: posts.slice(0, 100).map(p => boardPublicPost(p, clientId))});
  }
  if(req.method === 'GET' && url.pathname === '/api/board/profile'){
    const authorId = String(url.searchParams.get('authorId') || '').slice(0, 64);
    const profile = boardProfiles.get(authorId);
    const mine = boardPosts.filter(p => p.authorId === authorId).sort((a,b) => b.createdAt - a.createdAt);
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
    const limited = boardRateLimited(ip + '|' + meta.clientId);
    if(limited) return sendJson(res, 429, {error:'rate', message:limited});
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
      boardPersistPost(post);
      return sendJson(res, 200, {likes:post.likes.size, liked:post.likes.has(meta.clientId)});
    }
    const v = boardValidateText(body.text);
    if(v.error) return sendJson(res, 400, v);
    if(post.replies.length >= BOARD_MAX_REPLIES) return sendJson(res, 400, {error:'full', message:'返信が多すぎます。新しい投稿をしてみてください。'});
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '';
    const limited = boardRateLimited(ip + '|' + meta.clientId);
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
  const from = body.from === 'ja' ? 'ja' : 'ko';
  const to = from === 'ko' ? 'ja' : 'ko';
  if(!text) return sendJson(res, 400, {error:'empty', message:'翻訳する文がありません。'});
  const key = from + '|' + text;
  if(translateCache.has(key)) return sendJson(res, 200, {translated: translateCache.get(key), cached:true});
  const attempts = [
    async () => {
      const api = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from + '&tl=' + to + '&dt=t&q=' + encodeURIComponent(text);
      const r = await fetch(api, {signal: AbortSignal.timeout(8000), headers:{'User-Agent':'Mozilla/5.0'}});
      const data = await r.json();
      const translated = Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || '').join('').trim() : '';
      if(!translated) throw new Error('empty');
      return translated;
    },
    async () => {
      const api = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=' + from + '&tl=' + to + '&q=' + encodeURIComponent(text);
      const r = await fetch(api, {signal: AbortSignal.timeout(8000), headers:{'User-Agent':'Mozilla/5.0'}});
      const data = await r.json();
      const translated = Array.isArray(data) ? String(data[0] || '').trim() : '';
      if(!translated) throw new Error('empty');
      return translated;
    },
    async () => {
      const api = 'https://lingva.ml/api/v1/' + from + '/' + to + '/' + encodeURIComponent(text);
      const r = await fetch(api, {signal: AbortSignal.timeout(8000), headers:{'User-Agent':'Mozilla/5.0'}});
      const data = await r.json();
      const translated = String(data?.translation || '').trim();
      if(!translated) throw new Error('empty');
      return translated;
    },
    async () => {
      const api = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=' + from + '|' + to;
      const r = await fetch(api, {signal: AbortSignal.timeout(8000)});
      const data = await r.json();
      const translated = String(data?.responseData?.translatedText || '').trim();
      if(!translated || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(translated)) throw new Error('quota');
      return translated;
    }
  ];
  for(const attempt of attempts){
    try{
      const translated = await attempt();
      if(translateCache.size > 500) translateCache.clear();
      translateCache.set(key, translated);
      return sendJson(res, 200, {translated});
    }catch{ /* try next provider */ }
  }
  return sendJson(res, 502, {error:'translate_failed', message:'翻訳に失敗しました。少し待って再試行してください。'});
}


// ---- TTS proxy (マナーモードでも鳴る読み上げ) ----
// Google translate_tts returns 404 when the request carries a
// third-party Referer (verified: no Referer -> 200 audio/mpeg,
// Referer https://hangul-life.onrender.com/ -> 404), so the browser
// cannot stream it directly. The server fetches it without a Referer
// and serves it same-origin; the client plays it through an <audio>
// element, which the iOS silent switch does not mute.
const ttsCache = new Map();
const TTS_CACHE_MAX = 300;
async function handleTts(req, res, url){
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 200);
  if(!q){ res.writeHead(400, {'Content-Type':'text/plain; charset=utf-8'}); return res.end('missing q'); }
  const cached = ttsCache.get(q);
  if(cached){
    res.writeHead(200, {'Content-Type':'audio/mpeg', 'Content-Length':cached.length, 'Cache-Control':'public, max-age=86400'});
    return res.end(req.method === 'HEAD' ? undefined : cached);
  }
  try{
    const api = 'https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ko&q=' + encodeURIComponent(q);
    const r = await fetch(api, {signal: AbortSignal.timeout(10000), headers:{'User-Agent':'Mozilla/5.0'}});
    const type = r.headers.get('content-type') || '';
    if(!r.ok || !type.includes('audio')) throw new Error('tts_upstream_' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if(!buf.length) throw new Error('tts_empty');
    if(ttsCache.size >= TTS_CACHE_MAX) ttsCache.clear();
    ttsCache.set(q, buf);
    res.writeHead(200, {'Content-Type':'audio/mpeg', 'Content-Length':buf.length, 'Cache-Control':'public, max-age=86400'});
    return res.end(req.method === 'HEAD' ? undefined : buf);
  }catch(e){
    console.error('[tts] failed:', e?.message || e);
    res.writeHead(502, {'Content-Type':'text/plain; charset=utf-8'});
    return res.end('tts_failed');
  }
}

const gzipCache = new Map();

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/transcribe/status' && req.method === 'GET') {
      return sendJson(res, 200, { ready: modelReady, loading: modelLoading, busy: transcribeBusy, mode: 'server-fallback' });
    }
    if (url.pathname === '/api/board' || url.pathname.startsWith('/api/board/')) {
      return await handleBoard(req, res, url);
    }
    if (url.pathname === '/api/tts') {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTts(req, res, url);
    }
    if (url.pathname === '/api/translate') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTranslate(req, res);
    }
    if (url.pathname === '/api/transcribe') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
      return await handleTranscribe(req, res);
    }
    let path = decodeURIComponent(url.pathname);
    if (path === '/') path = '/index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) throw new Error('forbidden');
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not_a_file');
    const ext = extname(file);
    const compressible = ['.html', '.css', '.js', '.json', '.svg'].includes(ext);
    const useGzip = compressible && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    // Revalidate every visit so replaced photos/code arrive immediately,
    // but answer 304 when unchanged so repeat visits do not re-download
    // the full image/script again (keeps the free tier light at scale).
    const etag = `W/"${info.size}-${Math.floor(info.mtimeMs)}${useGzip ? '-gz' : ''}"`;
    const headers = {
      'Content-Type': types[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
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
    let body = await readFile(file);
    if (useGzip) {
      const key = `${file}:${info.size}:${Math.floor(info.mtimeMs)}`;
      if (!gzipCache.has(key)) {
        if (gzipCache.size > 32) gzipCache.clear();
        gzipCache.set(key, gzipSync(body, { level: 9 }));
      }
      body = gzipCache.get(key);
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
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
