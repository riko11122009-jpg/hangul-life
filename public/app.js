const D = window.HL_DATA;
const $ = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const todayKey = () => new Date().toLocaleDateString('sv-SE');
const shuffle = a => { const r=[...a]; for(let i=r.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [r[i],r[j]]=[r[j],r[i]]; } return r; };
const sample = (a,n) => shuffle(a).slice(0,n);

let state = loadState();
function loadState(){
  try{
    const s = JSON.parse(localStorage.getItem('hangul-life-v1') || '{}');
    return {xp:s.xp||0, streak:s.streak||0, lastDay:s.lastDay||'', missionDay:s.missionDay||'', missionDone:!!s.missionDone, learned:s.learned||{}, boxes:s.boxes||{}, due:s.due||{}, testLevel:s.testLevel||'', testDetail:s.testDetail||null, lessonsDone:s.lessonsDone||0, lastLessonLevel:s.lastLessonLevel||'', seenItems:s.seenItems||{}, oshi:s.oshi||null, writing:s.writing||{}, typing:s.typing||{}, boardName:s.boardName||'', boardClientId:s.boardClientId||'', boardTranslate:s.boardTranslate!==false, boardSetupDone:!!s.boardSetupDone, boardIconType:s.boardIconType||'', boardIconPhoto:s.boardIconPhoto||'', boardPromoSeen:!!s.boardPromoSeen};
  }catch{ return {xp:0,streak:0,lastDay:'',missionDay:'',missionDone:false,learned:{},boxes:{},due:{},testLevel:'',testDetail:null,lessonsDone:0,lastLessonLevel:'',seenItems:{},oshi:null,writing:{},typing:{},boardName:'',boardClientId:'',boardTranslate:true,boardSetupDone:false,boardIconType:'',boardIconPhoto:'',boardPromoSeen:false}; }
}
function save(){ localStorage.setItem('hangul-life-v1', JSON.stringify(state)); renderTop(); }
function renderTop(){ $('#xpTop').textContent = state.xp; $('#streakTop').textContent = state.streak; const nb=$('#boardTabNew'); if(nb) nb.style.display = state.boardSetupDone ? 'none' : ''; }
function touchStreak(){
  const t = todayKey();
  if(state.lastDay === t) return;
  const y = new Date(); y.setDate(y.getDate()-1);
  state.streak = state.lastDay === y.toLocaleDateString('sv-SE') ? state.streak + 1 : 1;
  state.lastDay = t;
}
function addXp(n, msg){
  touchStreak(); state.xp += n; save();
  if(msg) toast(`${msg} +${n} XP`);
}
let toastTimer;
function toast(msg){
  const el = $('#toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(()=>el.classList.remove('show'), 2400);
}
// ---- iOS silent-switch (マナーモード)対策 ----
// iOS Safari routes WebAudio / speechSynthesis through the "ambient"
// audio session by default, which the Ring/Silent switch mutes.
// Setting navigator.audioSession.type='playback' (Safari 16.4+) moves
// the page to the media-playback session that ignores the switch.
// For older iOS, a looping silent <audio> element (media elements are
// never muted by the switch) lifts the page session while TTS plays.
// 'playback' is output-only and makes getUserMedia / speech
// recognition fail, so microphone use switches the session to
// 'play-and-record' first and restores 'playback' afterwards.
let micActive = false;
let sharedAudioCtx = null;
let silentLoopEl = null;
let silentLoopStopTimer = null;
let speakToken = 0;
let ttsAudioEl = null;
function setAudioSessionType(type){
  try{
    if(navigator.audioSession && navigator.audioSession.type !== type){
      navigator.audioSession.type = type;
    }
  }catch{ /* unsupported environment: no-op */ }
}
function silentWavUrl(){
  // 1 second of 8kHz mono silence as a WAV blob (no external file).
  const sampleRate = 8000, samples = sampleRate;
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for(let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true);
  writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  writeStr(36, 'data'); view.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([buffer], {type: 'audio/wav'}));
}
function startSilentLoop(){
  if(micActive) return;
  setAudioSessionType('playback');
  try{
    if(!silentLoopEl){
      silentLoopEl = new Audio(silentWavUrl());
      silentLoopEl.loop = true;
      silentLoopEl.preload = 'auto';
      silentLoopEl.setAttribute('playsinline', '');
    }
    clearTimeout(silentLoopStopTimer);
    if(silentLoopEl.paused) silentLoopEl.play().catch(() => {});
  }catch{ /* loop is a fallback; audioSession type is the main fix */ }
}
function stopSilentLoopSoon(delay = 300){
  clearTimeout(silentLoopStopTimer);
  silentLoopStopTimer = setTimeout(() => {
    try{ silentLoopEl?.pause(); if(silentLoopEl) silentLoopEl.currentTime = 0; }catch{}
  }, delay);
}
function unlockAudioForPlayback(){
  if(micActive) return;
  setAudioSessionType('playback');
  try{
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if(AudioCtx){
      if(!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
      if(sharedAudioCtx.state !== 'running') sharedAudioCtx.resume().catch(() => {});
      // One silent buffer inside the gesture fully unlocks WebAudio.
      const src = sharedAudioCtx.createBufferSource();
      src.buffer = sharedAudioCtx.createBuffer(1, 1, sharedAudioCtx.sampleRate);
      src.connect(sharedAudioCtx.destination);
      src.start(0);
    }
  }catch{ /* ignore: TTS path still attempts playback session */ }
}
function prepareForMicrophone(){
  micActive = true;
  clearTimeout(silentLoopStopTimer);
  try{ silentLoopEl?.pause(); }catch{}
  speakToken++;
  try{ ttsAudioEl?.pause(); }catch{}
  if('speechSynthesis' in window) speechSynthesis.cancel();
  setAudioSessionType('play-and-record');
}
function restorePlaybackAfterMicrophone(){
  micActive = false;
  setAudioSessionType('playback');
}
// Every tap re-asserts the playback session (iOS can drop it after
// backgrounding / interruptions). Skipped while the mic is live so a
// tap on "stop" never kills the recording track.
document.addEventListener('pointerdown', unlockAudioForPlayback, {capture: true, passive: true});
// ---- TTS via <audio> element (マナーモードでも鳴る) ----
// speechSynthesis is muted by the iOS Ring/Silent switch on real
// devices even with audioSession='playback' + silent loop, so the
// main path streams Korean TTS audio and plays it through a media
// element, which the silent switch never mutes. Long text is split
// into <=180-char chunks played back to back. Any failure falls
// back to speechSynthesis.
function ttsChunks(text){
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if(!clean) return [];
  const parts = clean.match(/[^.!?。！？…]+[.!?。！？…]*/g) || [clean];
  const chunks = [];
  let cur = '';
  const push = () => { if(cur.trim()) chunks.push(cur.trim()); cur = ''; };
  for(const part of parts){
    let rest = part.trim();
    while(rest.length > 180){
      let cut = rest.lastIndexOf(' ', 180);
      if(cut < 60) cut = 180;
      if(cur) push();
      chunks.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if((cur + ' ' + rest).trim().length > 180) push();
    cur = (cur + ' ' + rest).trim();
  }
  push();
  return chunks;
}
function speakFallbackSynth(text, rate, token){
  if(!('speechSynthesis' in window)){
    if(token === speakToken) toast('このブラウザでは音声読み上げが使えません');
    return;
  }
  startSilentLoop();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR'; u.rate = rate;
  const voice = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('ko'));
  if(voice) u.voice = voice;
  const done = () => { if(token === speakToken) stopSilentLoopSoon(); };
  u.onend = done;
  u.onerror = done;
  speechSynthesis.speak(u);
  const estMs = Math.min(30000, Math.max(2500, 1200 + String(text).length * 240 / Math.max(rate, 0.3)));
  setTimeout(done, estMs);
}
function stopTtsAudio(){
  try{ ttsAudioEl?.pause(); if(ttsAudioEl) ttsAudioEl.removeAttribute('src'); }catch{}
}
function ensureTtsElement(){
  if(!ttsAudioEl){
    ttsAudioEl = document.createElement('audio');
    ttsAudioEl.preload = 'auto';
    ttsAudioEl.setAttribute('playsinline', '');
    ttsAudioEl.setAttribute('webkit-playsinline', '');
    ttsAudioEl.style.display = 'none';
    document.body.appendChild(ttsAudioEl);
  }
  ttsAudioEl.muted = false;
  ttsAudioEl.volume = 1;
  return ttsAudioEl;
}
function speak(text, rate=0.92){
  // Everything up to el.play() runs synchronously inside the tap
  // handler: iOS blocks media playback whose user-gesture chain was
  // broken by an await / setTimeout.
  setAudioSessionType('playback');
  unlockAudioForPlayback();
  const token = ++speakToken;
  if('speechSynthesis' in window) speechSynthesis.cancel();
  const chunks = ttsChunks(text);
  if(!chunks.length) return;
  const el = ensureTtsElement();
  try{ el.pause(); }catch{}
  // Existing callers pass speechSynthesis rates (0.68 slow / 0.92
  // normal); map them onto playbackRate so slow stays slow.
  el.playbackRate = Math.min(1.5, Math.max(0.5, rate / 0.92));
  try{ el.preservesPitch = true; }catch{}
  let idx = 0;
  let started = false;
  const playNext = () => {
    if(token !== speakToken) return;
    if(idx >= chunks.length){ stopSilentLoopSoon(); return; }
    const q = encodeURIComponent(chunks[idx++]);
    // Same-origin proxy: Google returns 404 to requests carrying this
    // site's Referer, so direct streaming never produced audio.
    el.src = `/api/tts?q=${q}`;
    const p = el.play();
    if(p && p.catch) p.then(() => { started = true; }).catch(err => {
      if(token !== speakToken) return;
      if(!started){ toast('音声を再生できませんでした（' + (err?.name || 'error') + '）'); speakFallbackSynth(text, rate, token); }
    });
  };
  el.onended = playNext;
  el.onerror = () => {
    if(token !== speakToken) return;
    if(!started){ toast('音声を取得できませんでした'); speakFallbackSynth(text, rate, token); }
    else playNext();
  };
  playNext();
}
if('speechSynthesis' in window) speechSynthesis.getVoices();

let currentView = 'home';
function nav(view){
  currentView = view;
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.nav === view));
  const views = {home:viewHome,lesson:viewLesson,oshi:viewOshi,hangul:viewHangul,speak:viewSpeak,words:viewWords,grammar:viewGrammar,talk:viewTalk,native:viewNative,listen:viewListen,write:viewWrite,typing:viewTyping,board:viewBoard,test:viewTest,letter:viewLetter,search:viewSearch};
  (views[view] || viewHome)();
  window.scrollTo({top:0,behavior:'smooth'});
  $('#app').focus({preventScroll:true});
}
let pendingOshiGroup = '';
document.addEventListener('click', e => {
  const navBtn = e.target.closest('[data-nav]');
  if(navBtn){ if(navBtn.dataset.oshiGroup) pendingOshiGroup = navBtn.dataset.oshiGroup; nav(navBtn.dataset.nav); return; }
  const sp = e.target.closest('[data-speak]');
  if(sp){ speak(sp.dataset.speak, Number(sp.dataset.rate || 0.92)); }
});
$('#searchBtn').addEventListener('click', () => nav('search'));
$('#globalSearch').addEventListener('keydown', e => { if(e.key === 'Enter') nav('search'); });

function missionForToday(){
  const missions = [
    ['レッスンを1回終わらせる','lesson'],['推しと模擬会話を1回する','oshi'],['単語カードを10枚めくる','words'],['発音チェックを3文やる','speak'],['文法クイズを5問解く','grammar'],
    ['ハングル読みクイズを5問解く','hangul'],['会話シーンを1つロールプレイする','talk'],['書き取りを3文やる','listen']
  ];
  const seed = [...todayKey()].reduce((a,c)=>a+c.charCodeAt(0),0);
  return missions[seed % missions.length];
}
function viewHome(){
  const learnedCount = Object.keys(state.learned).length;
  const pct = Math.min(100, Math.round(learnedCount / D.words.length * 100));
  const [mission, missionView] = missionForToday();
  const done = state.missionDay === todayKey() && state.missionDone;
  $('#app').innerHTML = `
  <section class="hero">
    <div class="big-hangul">한글</div>
    <div class="eyebrow">Hangul Life</div>
    <h1>推しの言葉を、<br>自分の言葉に。</h1>
    <p class="lead">ハングル0から、日常会話、TOPIK、ネイティブ級を目指す段階まで。単語${D.words.length}語・文法${D.grammar.length}項目・会話・発音・書き取りを、このサイト一つで練習できます。</p>
    <div class="hero-actions">
      <button class="btn pink" data-nav="lesson">レッスンを始める</button>
      <button class="btn secondary" data-nav="hangul">ハングルから始める</button>
      <button class="btn secondary" data-nav="test">今のレベルを判定</button>
      <button class="speak-btn" data-speak="안녕하세요. 한글 라이프에 오신 것을 환영합니다.">韓国語で聞く</button>
    </div>
  </section>

  ${!state.boardPromoSeen && !state.boardSetupDone ? `<section class="board-intro" id="boardIntro">
    <img src="/oshi/mini-mascot.png" alt="" class="board-intro-mascot">
    <div class="board-intro-text"><strong>新機能：掲示板ができました</strong><span>同じ推しの人と、韓国語・日本語でおしゃべりできます。自動翻訳付きです。</span></div>
    <button class="btn pink" data-nav="board">見に行く</button>
    <button class="board-intro-close" id="boardIntroClose" aria-label="案内を閉じる">×</button>
  </section>` : ''}

  <section class="board-banner">
    <div class="board-banner-main">
      <div class="eyebrow">Board ・ 게시판</div>
      <h2 class="board-banner-title">掲示板で、同じ推しの人と話そう</h2>
      <p class="muted" style="margin:0">韓国語で書いても日本語で書いても、自動翻訳が付きます。推しグループで絞り込んで、会話しながら学べます。</p>
      <div class="row" style="margin-top:14px">
        <button class="btn pink" data-nav="board">掲示板を開く</button>
        <span class="board-banner-note">投稿で +5 XP</span>
      </div>
    </div>
    <img src="/oshi/mini-mascot.png" alt="ハングルうさぎ" class="board-banner-mascot">
    <div class="board-banner-preview" id="boardBannerPreview"><p class="muted small" style="margin:0">最新の投稿を読み込み中…</p></div>
  </section>

  ${oshiHomeCardHtml()}

  <h2>今日の学習</h2>
  <div class="grid">
    <article class="card pink">
      <h3>今日のミッション</h3>
      <p class="ko">${esc(mission)}</p>
      <div class="row">
        <button class="btn" data-nav="${missionView}">始める</button>
        <button class="btn secondary" id="missionDone" ${done?'disabled':''}>${done?'完了済み':'完了にする'}</button>
      </div>
    </article>
    <article class="card">
      <h3>XPと連続日数</h3>
      <div class="stat">${state.xp} XP</div>
      <p class="muted">${state.streak}日連続学習中。少しでも触れた日を積み重ねましょう。</p>
    </article>
    <article class="card lav">
      <h3>単語の進捗</h3>
      <div class="stat">${learnedCount}<span class="small muted"> / ${D.words.length}語</span></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <p class="muted small">${pct}% 覚えたとして記録済み</p>
    </article>
  </div>
  ${state.testLevel ? `<div class="feedback">前回のレベル判定：<strong>${esc(state.testLevel)}</strong>。おすすめ順は「ハングル → 単語 → 文法 → 発音 → 会話 → ネイティブ表現」です。</div>` : ''}

  <h2>レベルロードマップ</h2>
  <p class="muted">学習目安は毎日30分前後を想定した目安です。速さより、聞く・話す・読む・書くを回すことが大切です。</p>
  <div class="roadmap">
    ${D.roadmap.map(r=>`<article class="road"><div class="step">${esc(r.step)}</div><div><h3>${esc(r.title)}</h3><p class="muted" style="margin:0">${esc(r.desc)}</p></div><div class="time">${esc(r.time)}</div></article>`).join('')}
  </div>

  <h2>練習メニュー</h2>
  <div class="grid">
    ${[['lesson','수업','レッスン','新しい言葉は解説してから出題、合間に発音チェック'],['oshi','최애','推しと模擬会話','推しを登録して、習得した単語で会話練習'], ['hangul','한','ハングル特訓','母音・子音・パッチム、文字組み立て、発音変化'],['speak','말','発音チェック','お手本を聞いて声に出し、認識結果と照合'],['words','단어','単語','300語のカード・検索・4択クイズ'],['grammar','문법','文法','60項目を例文と穴埋めクイズで'],['talk','대화','会話表現','コンサートからヨントン、旅行まで8シーン'],['native','찐','ネイティブ表現','スラングと推し活用語60表現'],['write','쓰기','書きレッスン','指でなぞってハングルを書く練習・書き順ガイド付き'],['typing','타자','キーボード打ち込み','韓国語2ボル式キーボードで単語・文を打つ練習'],['board','게시판','掲示板','同じグループ推しと韓国語・日本語でトーク、自動翻訳付き']].map(x=>`
      <article class="card"><div class="scene-head"><div class="scene-icon">${x[1]}</div><div><h3>${x[2]}</h3><p class="muted small" style="margin:0">${x[3]}</p></div></div><p><button class="btn secondary" data-nav="${x[0]}">開く</button></p></article>`).join('')}
  </div>`;
  $('#boardIntroClose')?.addEventListener('click', () => {
    state.boardPromoSeen = true; save();
    $('#boardIntro')?.remove();
  });
  fetch('/api/board').then(r => r.json()).then(data => {
    const el = $('#boardBannerPreview');
    if(!el || currentView !== 'home') return;
    const posts = (data.posts || []).slice(0, 2);
    el.innerHTML = posts.length ? posts.map(post => `
      <button type="button" class="board-preview-post" data-nav="board">
        <span class="board-preview-head"><strong>${esc(post.name || '名無し')}</strong>${post.groupName ? `<span class="board-badge">${esc(post.groupName)}推し</span>` : ''}</span>
        <span class="board-preview-text">${esc(String(post.text || '').slice(0, 60))}${String(post.text || '').length > 60 ? '…' : ''}</span>
      </button>`).join('')
      : '<p class="muted small" style="margin:0">まだ投稿がありません。最初の投稿をしてみましょう。</p>';
  }).catch(() => {
    const el = $('#boardBannerPreview');
    if(el) el.innerHTML = '<p class="muted small" style="margin:0">掲示板で同じ推しの人と話せます。</p>';
  });
  $('#missionDone')?.addEventListener('click', () => {
    state.missionDay = todayKey(); state.missionDone = true; addXp(20,'ミッション完了'); viewHome();
  });
}

const INITIALS=['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const MEDIALS=['ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅘ','ㅙ','ㅚ','ㅛ','ㅜ','ㅝ','ㅞ','ㅟ','ㅠ','ㅡ','ㅢ','ㅣ'];
const FINALS=['없음','ㄱ','ㄲ','ㄳ','ㄴ','ㄵ','ㄶ','ㄷ','ㄹ','ㄺ','ㄻ','ㄼ','ㄽ','ㄾ','ㄿ','ㅀ','ㅁ','ㅂ','ㅄ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
function composeHangul(i,m,f){ return String.fromCharCode(0xAC00 + (i*21 + m)*28 + f); }
function viewHangul(){
  $('#app').innerHTML = `
  <div class="eyebrow">Hangul Training</div><h1>ハングル特訓</h1>
  <p class="lead">文字をタップすると韓国語TTSで発音します。カタカナは目安なので、音そのものを聞いて真似してください。</p>
  <h2>母音</h2><div class="letter-grid">${D.vowels.map(v=>`<button class="letter" data-speak="${esc(v[0])}"><b>${esc(v[0])}</b><span>${esc(v[1])}</span></button>`).join('')}</div>
  <h2>子音</h2><div class="letter-grid">${D.consonants.map(v=>`<button class="letter" data-speak="${esc(v[0])}"><b>${esc(v[0])}</b><span>${esc(v[1])}</span></button>`).join('')}</div>
  <h2>パッチム（終声）</h2>
  <div class="grid">${D.batchim.map(b=>`<article class="card"><div class="ko">${esc(b[0])} <span class="kana">${esc(b[1])}</span></div><p class="muted">${esc(b[2])}</p><button class="speak-btn" data-speak="${esc(b[2].split(' ')[0])}">例を聞く</button></article>`).join('')}</div>

  <h2>文字組み立て</h2>
  <section class="card">
    <div class="grid">
      <label class="field">初声（最初の子音）<select id="initial">${INITIALS.map((x,i)=>`<option value="${i}">${x}</option>`).join('')}</select></label>
      <label class="field">中声（母音）<select id="medial">${MEDIALS.map((x,i)=>`<option value="${i}">${x}</option>`).join('')}</select></label>
      <label class="field">終声（パッチム）<select id="final">${FINALS.map((x,i)=>`<option value="${i}">${x}</option>`).join('')}</select></label>
    </div>
    <div style="text-align:center;padding:18px 0"><div id="composed" style="font-size:96px;font-weight:900;line-height:1">가</div>
    <p class="muted" id="composedParts">ㄱ + ㅏ</p>
    <button class="btn pink" id="speakComposed">発音を聞く</button></div>
  </section>

  <h2>読みクイズ</h2>
  <section class="card" id="hangulQuiz"></section>

  <h2>発音変化ルール</h2>
  <div class="grid2">${D.soundRules.map(r=>`<article class="card"><h3>${esc(r.title)}</h3><p>${esc(r.desc)}</p><p class="ko" style="font-size:17px">${esc(r.ex)}</p><button class="speak-btn" data-speak="${esc(r.ex.split('、')[0].split(' ')[0])}">例を聞く</button></article>`).join('')}</div>`;
  const update = () => {
    const i=+$('#initial').value,m=+$('#medial').value,f=+$('#final').value;
    $('#composed').textContent = composeHangul(i,m,f);
    $('#composedParts').textContent = `${INITIALS[i]} + ${MEDIALS[m]}${f?` + ${FINALS[f]}`:''}`;
  };
  ['initial','medial','final'].forEach(id=>$('#'+id).addEventListener('change',update));
  $('#speakComposed').addEventListener('click',()=>speak($('#composed').textContent,0.8));
  renderHangulQuiz();
}
function renderHangulQuiz(){
  const pool = D.words.filter(w=>w.ko.length<=4);
  const answer = sample(pool,1)[0];
  const options = shuffle([answer, ...sample(pool.filter(w=>w.ko!==answer.ko),3)]);
  const listenMode = Math.random() < .5;
  const box = $('#hangulQuiz'); if(!box) return;
  box.innerHTML = `<h3>${listenMode?'聞いて選ぶ':'見て読む'}</h3>
    ${listenMode?`<p class="muted">音声を聞いて、正しい単語を選んでください。</p><button class="btn blue" id="hqListen">音声を再生</button>`:`<p class="ko" style="font-size:42px">${esc(answer.ko)}</p><p class="muted">読み方として一番近いものを選んでください。</p>`}
    <div class="options">${options.map(o=>`<button class="option" data-ko="${esc(o.ko)}">${listenMode?esc(o.ko):esc(o.kana)}</button>`).join('')}</div>
    <div id="hqFeedback"></div>`;
  $('#hqListen')?.addEventListener('click',()=>speak(answer.ko,0.85));
  $$('.option',box).forEach(btn=>btn.addEventListener('click',()=>{
    const ok = btn.dataset.ko === answer.ko;
    btn.classList.add(ok?'correct':'wrong');
    $('#hqFeedback').innerHTML = `<div class="feedback ${ok?'good':'bad'}">${ok?'正解です。':'おしいです。'} <strong>${esc(answer.ko)}</strong>（${esc(answer.kana)}）＝ ${esc(answer.ja)}<br><button class="btn secondary" id="hqNext">次の問題</button></div>`;
    if(ok) addXp(5,'読みクイズ正解');
    $('#hqNext').addEventListener('click',renderHangulQuiz);
  }));
}

function normalizeKo(s){ return String(s||'').replace(/[.,!?~…·'"“”‘’()]/g,'').replace(/\s+/g,' ').trim(); }
// ---- Pronunciation feedback (pure logic) ----
// Compares the target sentence with what was heard, syllable by syllable,
// decomposes Hangul into initial/medial/final jamo, and turns the diffs
// into gentle, specific advice in Japanese.
const CHO_JAMO = ['ㄱ','ㄲ','ㄴ','ㄷ','ㄸ','ㄹ','ㅁ','ㅂ','ㅃ','ㅅ','ㅆ','ㅇ','ㅈ','ㅉ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
const JUNG_JAMO = ['ㅏ','ㅐ','ㅑ','ㅒ','ㅓ','ㅔ','ㅕ','ㅖ','ㅗ','ㅘ','ㅙ','ㅚ','ㅛ','ㅜ','ㅝ','ㅞ','ㅟ','ㅠ','ㅡ','ㅢ','ㅣ'];
const JONG_JAMO = ['','ㄱ','ㄲ','ㄳ','ㄴ','ㄵ','ㄶ','ㄷ','ㄹ','ㄺ','ㄻ','ㄼ','ㄽ','ㄾ','ㄿ','ㅀ','ㅁ','ㅂ','ㅄ','ㅅ','ㅆ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'];
function decomposeHangul(ch){
  const code = String(ch || '').codePointAt(0);
  if(!code || code < 0xAC00 || code > 0xD7A3) return null;
  const idx = code - 0xAC00;
  return {
    cho: CHO_JAMO[Math.floor(idx / 588)],
    jung: JUNG_JAMO[Math.floor((idx % 588) / 28)],
    jong: JONG_JAMO[idx % 28]
  };
}
const VOWEL_TIPS = {
  'ㅏ':'口を大きく開けて明るい「ア」です',
  'ㅐ':'口を横に開けて「エ」に近い音です（ㅔとほぼ同じに聞こえます）',
  'ㅑ':'「ヤ」のように、最初に小さくイを入れてから大きく開けます',
  'ㅒ':'「イェ」に近い音です',
  'ㅓ':'口をあまり開けず、「オ」と「ア」の間くらいの音です。唇は丸めません',
  'ㅔ':'口を横に開けて「エ」です（ㅐとほぼ同じに聞こえます）',
  'ㅕ':'「ヨ」のように、イを入れてからㅓの口の形にします',
  'ㅖ':'「イェ」に近い音です',
  'ㅗ':'唇を丸めて前に出し、はっきりした「オ」です',
  'ㅘ':'「ワ」のように、唇を丸めたところから大きく開けます',
  'ㅙ':'「ウェ」に近い音です',
  'ㅚ':'「ウェ」に近い音です（ㅙ・ㅞとほぼ同じに聞こえます）',
  'ㅛ':'「ヨ」のように、イを入れてから唇を丸めます',
  'ㅜ':'唇を丸めて前に突き出し、「ウ」と言います',
  'ㅝ':'「ウォ」のように、唇を丸めたところからㅓの形にします',
  'ㅞ':'「ウェ」に近い音です',
  'ㅟ':'「ウィ」に近い音です',
  'ㅠ':'「ユ」のように、イを入れてから唇を丸めます',
  'ㅡ':'唇を横に引いて平らにし、喉の奥で「ウ」と言います。唇は丸めません',
  'ㅢ':'「ウィ」のように、ㅡからㅣへすばやく移ります',
  'ㅣ':'口を横に引いて明るい「イ」です'
};
function batchimTip(jong){
  if(['ㄱ','ㄲ','ㅋ','ㄳ'].includes(jong)) return '舌の奥を上あごにつけて、音を止める感じで終わらせてみてください';
  if(['ㅂ','ㅍ','ㄼ','ㄿ','ㅄ'].includes(jong)) return '唇を閉じて音を止める感じで終わらせてみてください（鼻に抜かないのがコツです）';
  if(['ㄷ','ㅅ','ㅆ','ㅈ','ㅊ','ㅌ','ㅎ'].includes(jong)) return '舌先を上の歯茎につけて、音を止める感じで終わらせてみてください';
  if(['ㄴ','ㄵ','ㄶ'].includes(jong)) return '舌先を上の歯茎につけたまま、鼻に音を抜いてみてください';
  if(jong === 'ㅁ') return '唇を閉じたまま、鼻に音を抜いてみてください';
  if(jong === 'ㅇ') return '舌の奥を持ち上げて、鼻の奥に響かせる感じです';
  if(['ㄹ','ㄺ','ㄻ','ㄽ','ㄾ','ㅀ'].includes(jong)) return '舌先を上の歯茎に軽くつけて終わらせてみてください';
  return '最後の音を短く止める感じで終わらせてみてください';
}
const TENSE_GROUPS = [['ㄱ','ㅋ','ㄲ'],['ㄷ','ㅌ','ㄸ'],['ㅂ','ㅍ','ㅃ'],['ㅅ','ㅆ'],['ㅈ','ㅊ','ㅉ']];
function choAdvice(tSyl, tCho, hCho){
  const group = TENSE_GROUPS.find(g => g.includes(tCho) && g.includes(hCho));
  if(group){
    const aspirated = ['ㅋ','ㅌ','ㅍ','ㅊ'];
    const tense = ['ㄲ','ㄸ','ㅃ','ㅆ','ㅉ'];
    if(aspirated.includes(tCho)) return `「${tSyl}」の${tCho}は息を強く出す音です。${hCho}のように柔らかく聞こえているので、息を多めに出してみてください`;
    if(tense.includes(tCho)) return `「${tSyl}」の${tCho}は喉に力を入れて詰まったように強く出す音です。${hCho}のように聞こえているので、少し力を入れてみてください`;
    return `「${tSyl}」の${tCho}は息や力をあまり入れない柔らかい音です。${hCho}のように強く聞こえているので、少し力を抜いてみてください`;
  }
  if(tCho === 'ㅎ') return `「${tSyl}」のㅎは弱くなりやすい音です。軽く息を出す感じで読んでみてください`;
  if(hCho === 'ㅎ') return `「${tSyl}」にㅎの息の音が入って聞こえています。息を少し弱めてみてください`;
  if(tCho === 'ㄹ') return `「${tSyl}」のㄹは舌先を上の歯茎に軽く弾く音です。「ラ」行より軽く触れる感じで`;
  if(tCho === 'ㅇ') return `「${tSyl}」は母音から始まる音です。子音を付けずにそのまま言い始めてみてください`;
  return `「${tSyl}」の最初の${tCho}が${hCho}のように聞こえています。お手本をゆっくり聞いて、口の形をまねしてみてください`;
}
function syllableSubCost(tCh, hCh){
  if(tCh === hCh) return 0;
  const t = decomposeHangul(tCh), h = decomposeHangul(hCh);
  if(!t || !h) return 1;
  return (t.cho !== h.cho ? .35 : 0) + (t.jung !== h.jung ? .35 : 0) + (t.jong !== h.jong ? .3 : 0);
}
function buildPronunciationFeedback(target, heard){
  const targetWords = normalizeKo(target).split(' ').filter(Boolean);
  const heardWords = normalizeKo(heard).split(' ').filter(Boolean);
  const tFlat = [];
  targetWords.forEach((w, wi) => { for(const ch of w) tFlat.push({ch, wordIndex: wi}); });
  const hFlat = [];
  heardWords.forEach(w => { for(const ch of w) hFlat.push({ch}); });
  // Align syllable streams (handles spacing differences, missing words).
  const n = tFlat.length, m = hFlat.length;
  const dp = Array.from({length: n + 1}, () => new Array(m + 1).fill(0));
  for(let i = 1; i <= n; i++) dp[i][0] = i;
  for(let j = 1; j <= m; j++) dp[0][j] = j;
  for(let i = 1; i <= n; i++){
    for(let j = 1; j <= m; j++){
      dp[i][j] = Math.min(
        dp[i-1][j-1] + syllableSubCost(tFlat[i-1].ch, hFlat[j-1].ch),
        dp[i-1][j] + 1,
        dp[i][j-1] + 1
      );
    }
  }
  const ops = [];
  let i = n, j = m;
  while(i > 0 || j > 0){
    if(i > 0 && j > 0 && Math.abs(dp[i][j] - (dp[i-1][j-1] + syllableSubCost(tFlat[i-1].ch, hFlat[j-1].ch))) < 1e-9){
      ops.push({type: tFlat[i-1].ch === hFlat[j-1].ch ? 'ok' : 'diff', t: tFlat[i-1], h: hFlat[j-1]});
      i--; j--;
    } else if(i > 0 && Math.abs(dp[i][j] - (dp[i-1][j] + 1)) < 1e-9){
      ops.push({type: 'missing', t: tFlat[i-1], h: null});
      i--;
    } else {
      ops.push({type: 'extra', t: null, h: hFlat[j-1]});
      j--;
    }
  }
  ops.reverse();
  const wordRows = targetWords.map((w, wi) => ({target: w, wordIndex: wi, syllables: [], extra: [], status: 'ok'}));
  const extraRows = [];
  let lastWordIndex = 0;
  for(const op of ops){
    if(op.type === 'extra'){
      const row = wordRows[lastWordIndex];
      if(row) row.extra.push(op.h.ch);
      else extraRows.push(op.h.ch);
      continue;
    }
    lastWordIndex = op.t.wordIndex;
    wordRows[op.t.wordIndex].syllables.push({
      target: op.t.ch,
      heard: op.h ? op.h.ch : '',
      status: op.type
    });
  }
  for(const row of wordRows){
    const statuses = row.syllables.map(s => s.status);
    if(statuses.length && statuses.every(s => s === 'missing') && !row.extra.length) row.status = 'missing';
    else if(statuses.every(s => s === 'ok') && !row.extra.length) row.status = 'ok';
    else row.status = 'diff';
    row.heard = row.syllables.map(s => s.heard).join('') + row.extra.join('');
  }
  const exactSyllables = ops.filter(o => o.type === 'ok').length;
  const score = n ? Math.round(exactSyllables / Math.max(n, m) * 100) : 0;
  const okWords = wordRows.filter(r => r.status === 'ok').map(r => r.target);
  // Advice from diffs, deduped by pattern, gentle wording.
  const advice = [];
  const seenAdvice = new Set();
  const addAdvice = (key, text) => {
    if(seenAdvice.has(key) || advice.length >= 5) return;
    seenAdvice.add(key);
    advice.push(text);
  };
  if(!m){
    addAdvice('empty', 'AIが言葉として聞き取れませんでした。録音を再生して、自分の声が入っているか確認してみてください');
    addAdvice('empty2', '単語ごとに少し区切って、ゆっくり・口を大きく開けて読むと聞き取られやすくなります');
    addAdvice('empty3', 'マイクに近づいて、お手本をもう一度聞いてから再挑戦してみてください');
  } else {
    // Liaison (연음): batchim moves to a following ㅇ-initial syllable.
    // If it was heard that way, the reading itself is actually correct,
    // so do not also scold the batchim/initial diffs for those syllables.
    const liaisonOps = new Set();
    for(let k = 0; k + 1 < ops.length; k++){
      const a = ops[k], b = ops[k + 1];
      if(a.type !== 'diff' || b.type !== 'diff' || !a.h || !b.h) continue;
      const tA = decomposeHangul(a.t.ch), tB = decomposeHangul(b.t.ch);
      const hA = decomposeHangul(a.h.ch), hB = decomposeHangul(b.h.ch);
      if(tA && tB && hA && hB && tA.jong && tB.cho === 'ㅇ' && !hA.jong && hB.cho === tA.jong){
        liaisonOps.add(k); liaisonOps.add(k + 1);
        addAdvice('liaison', `「${a.t.ch}${b.t.ch}」は連音化して「${a.h.ch}${b.h.ch}」のように聞こえる場所です。その読み方で合っているので安心してください`);
      }
    }
    for(const row of wordRows){
      if(row.status === 'missing'){
        addAdvice(`missing-word-${row.target}`, `「${row.target}」が抜けて聞こえています。単語ごとに区切って、ゆっくり読んでみてください`);
      }
    }
    ops.forEach((op, opIndex) => {
      if(op.type === 'missing'){
        if(wordRows[op.t.wordIndex].status !== 'missing'){
          addAdvice(`missing-syl-${op.t.ch}`, `「${op.t.ch}」の音が抜けて聞こえています。一音節ずつはっきり読んでみてください`);
        }
        return;
      }
      if(op.type === 'extra'){
        addAdvice(`extra-${op.h.ch}`, `「${op.h.ch}」という音が余分に入って聞こえています。お手本のリズムに合わせてみてください`);
        return;
      }
      if(op.type !== 'diff') return;
      const t = decomposeHangul(op.t.ch), h = decomposeHangul(op.h.ch);
      if(!t || !h){
        addAdvice(`diff-${op.t.ch}-${op.h.ch}`, `「${op.t.ch}」が「${op.h.ch}」のように聞こえています`);
        return;
      }
      if(t.jong !== h.jong && !liaisonOps.has(opIndex)){
        if(t.jong && !h.jong){
          addAdvice(`jong-drop-${t.jong}`, `「${op.t.ch}」の最後の${t.jong}（パッチム）が聞こえにくくなっています。${batchimTip(t.jong)}`);
        } else if(!t.jong && h.jong){
          addAdvice(`jong-add-${h.jong}`, `「${op.t.ch}」に${h.jong}のパッチムが付いたように聞こえています。最後を軽く開いて、次の音へつなげてみてください`);
        } else {
          addAdvice(`jong-${t.jong}-${h.jong}`, `「${op.t.ch}」の最後の${t.jong}が${h.jong}のように聞こえています。${batchimTip(t.jong)}`);
        }
      }
      if(t.jung !== h.jung){
        if((t.jung === 'ㅐ' && h.jung === 'ㅔ') || (t.jung === 'ㅔ' && h.jung === 'ㅐ')){
          addAdvice('vowel-ae-e', `「${op.t.ch}」の${t.jung}が${h.jung}のように聞こえていますが、今の韓国語ではこの2つはほぼ同じ音なので、あまり気にしなくて大丈夫です`);
        } else {
          addAdvice(`vowel-${t.jung}-${h.jung}`, `「${op.t.ch}」の母音${t.jung}が${h.jung}のように聞こえています。${t.jung}は${VOWEL_TIPS[t.jung] || ''}`);
        }
      }
      if(t.cho !== h.cho && !liaisonOps.has(opIndex)){
        addAdvice(`cho-${t.cho}-${h.cho}`, choAdvice(op.t.ch, t.cho, h.cho));
      }
    });
  }
  let praise;
  if(score === 100 && n) praise = '全部そのまま聞き取れました。すごいです。';
  else if(okWords.length) praise = `「${okWords.join('」「')}」はばっちり聞き取れています（${wordRows.length}単語中${okWords.length}単語）。`;
  else if(exactSyllables) praise = `${n}音節中${exactSyllables}音節は合っています。その調子です。`;
  else praise = '声に出して挑戦できたのが大事です。お手本を聞いて、もう一度ゆっくり読んでみましょう。';
  return {
    score,
    marks: wordRows.map(r => ({word: r.target, ok: r.status === 'ok'})),
    wordRows,
    extraSyllables: extraRows,
    advice,
    praise,
    exactSyllables,
    totalSyllables: n,
    heardText: normalizeKo(heard)
  };
}
function scoreSpeech(target, heard){
  const fb = buildPronunciationFeedback(target, heard);
  return {score: fb.score, marks: fb.marks};
}
function renderPronunciationFeedback(target, heard, opts = {}){
  const fb = buildPronunciationFeedback(target, heard);
  const passScore = opts.passScore ?? 70;
  const statusLabel = {ok: '合ってる', diff: '違う', missing: '抜けてる'};
  const rows = fb.wordRows.map(row => `
    <div class="pron-word ${row.status}">
      <div class="pron-syls">
        ${row.syllables.map(s => `<span class="pron-syl ${s.status}"><b>${esc(s.target)}</b><small>${s.status === 'ok' ? '○' : s.heard ? `→${esc(s.heard)}` : '→（なし）'}</small></span>`).join('')}
        ${row.extra.map(ch => `<span class="pron-syl extra"><b>＋</b><small>${esc(ch)}</small></span>`).join('')}
      </div>
      <div class="pron-word-label">${esc(row.target)}：${statusLabel[row.status]}${row.status !== 'ok' && row.heard ? `（聞き取り「${esc(row.heard)}」）` : ''}</div>
    </div>`).join('');
  return `<div class="feedback ${fb.score >= passScore ? 'good' : ''}">
    <div class="score">${fb.score}<span class="small">点</span></div>
    <p><strong>${esc(opts.sourceLabel || '聞き取り結果')}：</strong>${esc(fb.heardText || '（言葉として聞き取れませんでした）')}</p>
    <p class="small muted" style="margin-bottom:4px">お手本と聞き取りを音節ごとに比べています（→の右が聞こえた音です）。</p>
    <div class="pron-words">${rows}</div>
    <p>${esc(fb.praise)}</p>
    ${fb.advice.length ? `<p style="margin-bottom:4px"><strong>ここを意識すると伝わりやすくなります</strong></p><ul class="pron-advice">${fb.advice.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
    ${opts.volumeNote ? `<p class="small muted">${esc(opts.volumeNote)}</p>` : ''}
    <p class="small muted">${fb.score >= passScore ? `${passScore}点以上で合格です。` : `合格ラインは${passScore}点です。お手本をもう一度聞いて再挑戦できます。`}AIの聞き取りをもとにした目安で、発音の絶対評価ではありません。</p>
  </div>`;
}
// ---- end pronunciation feedback ----
// ---- Audio level helpers (pure logic) ----
const SILENCE_RMS = 0.0005;
function analyzeSamples(samples){
  const len = samples ? samples.length : 0;
  if(!len) return {rms: 0, peak: 0, activeRms: 0, silent: true};
  let sumSq = 0, peak = 0;
  for(let i = 0; i < len; i++){
    const v = samples[i];
    sumSq += v * v;
    const a = Math.abs(v);
    if(a > peak) peak = a;
  }
  const rms = Math.sqrt(sumSq / len);
  // Active RMS: mean of the loudest 10% of 20ms frames, so pauses before
  // and after speaking do not dilute the level of the voice itself.
  const frame = 320;
  const frameRms = [];
  for(let start = 0; start < len; start += frame){
    const end = Math.min(len, start + frame);
    let s = 0;
    for(let i = start; i < end; i++) s += samples[i] * samples[i];
    frameRms.push(Math.sqrt(s / (end - start)));
  }
  frameRms.sort((a, b) => b - a);
  const topCount = Math.max(1, Math.ceil(frameRms.length * 0.1));
  let activeSum = 0;
  for(let i = 0; i < topCount; i++) activeSum += frameRms[i];
  const activeRms = activeSum / topCount;
  return {rms, peak, activeRms, silent: activeRms < SILENCE_RMS && peak < 0.005};
}
function volumeLevelLabel(analysis){
  if(!analysis || analysis.silent) return 'ほとんど聞こえません';
  if(analysis.peak > 0.98 && analysis.activeRms > 0.25) return '大きめ（音が割れるかも）';
  if(analysis.activeRms < 0.01) return '小さめ';
  if(analysis.activeRms < 0.12) return 'ちょうどいい';
  return '大きめ';
}
function trimSilenceSamples(samples, sampleRate = 16000){
  const len = samples ? samples.length : 0;
  if(!len) return samples;
  const frame = Math.floor(sampleRate * 0.02);
  const threshold = 0.0015;
  let first = -1, last = -1;
  for(let start = 0; start < len; start += frame){
    const end = Math.min(len, start + frame);
    let s = 0;
    for(let i = start; i < end; i++) s += samples[i] * samples[i];
    if(Math.sqrt(s / (end - start)) >= threshold){
      if(first < 0) first = start;
      last = end;
    }
  }
  if(first < 0) return samples;
  const pad = Math.floor(sampleRate * 0.3);
  return samples.slice(Math.max(0, first - pad), Math.min(len, last + pad));
}
function normalizeSamples(samples, opts = {}){
  const targetPeak = opts.targetPeak ?? 0.9;
  const maxGain = opts.maxGain ?? 30;
  const analysis = analyzeSamples(samples);
  if(!samples || !samples.length || analysis.peak <= 0){
    return {samples, gain: 1, analysis};
  }
  // Use a high percentile instead of the raw peak so one click does not
  // stop the whole voice from being amplified.
  const abs = Float32Array.from(samples, v => Math.abs(v)).sort();
  const effectivePeak = abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.999))] || analysis.peak;
  let gain = targetPeak / Math.max(effectivePeak, 1e-6);
  if(gain > 1) gain = Math.min(gain, maxGain);
  if(Math.abs(gain - 1) < 0.05) return {samples, gain: 1, analysis};
  const out = new Float32Array(samples.length);
  for(let i = 0; i < samples.length; i++){
    out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return {samples: out, gain, analysis};
}
// ---- end audio level helpers ----
function encodeWav16k(samples){
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off,s)=>{ for(let i=0;i<s.length;i++) view.setUint8(off+i, s.charCodeAt(i)); };
  writeStr(0,'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); writeStr(8,'WAVE');
  writeStr(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true);
  view.setUint32(24,16000,true); view.setUint32(28,32000,true); view.setUint16(32,2,true); view.setUint16(34,16,true);
  writeStr(36,'data'); view.setUint32(40, samples.length * 2, true);
  for(let i=0;i<samples.length;i++){
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], {type:'audio/wav'});
}
async function blobToSamples16k(blob){
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if(!AudioCtx) throw new Error('no_audio_context');
  const ctx = new AudioCtx();
  try{
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.max(1, Math.min(Math.ceil(decoded.duration * 16000), 16000 * 15));
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if(!OfflineCtx) throw new Error('no_offline_audio_context');
    const offline = new OfflineCtx(1, frames, 16000);
    const src = offline.createBufferSource();
    src.buffer = decoded; src.connect(offline.destination); src.start();
    const rendered = await offline.startRendering();
    // Copy: the rendered buffer's channel data may be detached/reused later.
    return new Float32Array(rendered.getChannelData(0));
  } finally { ctx.close?.(); }
}
async function blobToWav16k(blob){
  return encodeWav16k(await blobToSamples16k(blob));
}
// ---- On-device Whisper (Transformers.js) ----
// The recording never leaves the device in the normal flow. The model
// (~44MB quantized) downloads on first use and is reused from browser cache.
const WHISPER_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js';
let localTranscriberPromise = null;
let localTranscriberReady = false;
let localTranscribeBusy = false;
function loadLocalTranscriber(onProgress){
  if(!localTranscriberPromise){
    localTranscriberPromise = (async () => {
      const { pipeline, env } = await import(WHISPER_CDN);
      env.allowLocalModels = false;
      // Single-threaded WASM avoids SharedArrayBuffer/COOP-COEP requirements
      // and keeps memory use predictable on mobile Safari/Chrome.
      try{
        if(env.backends?.onnx?.wasm){
          env.backends.onnx.wasm.numThreads = 1;
          env.backends.onnx.wasm.proxy = false;
        }
      }catch{}
      const files = new Map();
      const transcriber = await pipeline(
        'automatic-speech-recognition',
        'Xenova/whisper-tiny',
        {
          dtype: 'q8',
          progress_callback: p => {
            if(!p || !onProgress) return;
            if(p.file && typeof p.loaded === 'number' && typeof p.total === 'number' && p.total > 0){
              files.set(p.file, {loaded: p.loaded, total: p.total});
              let loaded = 0, total = 0;
              for(const f of files.values()){ loaded += f.loaded; total += f.total; }
              onProgress({percent: total ? Math.min(100, Math.round(loaded / total * 100)) : null, loaded, total, file: p.file, status: p.status});
            } else {
              onProgress({percent: null, file: p.file || '', status: p.status});
            }
          }
        }
      );
      localTranscriberReady = true;
      return transcriber;
    })().catch(err => {
      // Allow a retry (e.g. transient network failure during download).
      localTranscriberPromise = null;
      localTranscriberReady = false;
      throw err;
    });
  }
  return localTranscriberPromise;
}
async function transcribeOnDevice(samples, onProgress){
  if(localTranscribeBusy) throw new Error('busy');
  localTranscribeBusy = true;
  try{
    const transcriber = await loadLocalTranscriber(onProgress);
    const output = await transcriber(samples, {
      language: 'korean',
      task: 'transcribe',
      max_new_tokens: 96
    });
    return String(output?.text || '').trim();
  } finally {
    localTranscribeBusy = false;
  }
}
function viewSpeak(){
  const levels = ['すべて',...new Set(D.practice.map(p=>p.level))];
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  $('#app').innerHTML = `
  <div class="eyebrow">Pronunciation</div><h1>発音チェック</h1>
  <p class="lead">お手本を聞いて、シャドーイングしてから声に出してください。ブラウザの音声認識か、録音して端末内のAIが聞き取る方法で、スマホでもPCでも採点できます。</p>
  <div class="chips" id="speakLevels">${levels.map((l,i)=>`<button class="chip ${i===0?'active':''}" data-level="${esc(l)}">${esc(l)}</button>`).join('')}</div>
  <section class="card">
    <label class="field">練習文<select id="practiceSelect"></select></label>
    <p class="ko" id="practiceKo" style="font-size:28px"></p>
    <p class="muted" id="practiceJa"></p>
    <div class="row">
      <button class="btn blue" id="playSlow">ゆっくり聞く</button>
      <button class="btn" id="playNormal">普通に聞く</button>
    </div>
    <hr style="border:0;border-top:1px solid var(--line);margin:22px 0">
    <h3>録音してAI採点（スマホでもPCでもOK）</h3>
    <p class="muted small">録音ボタンを押して韓国語で読み、停止すると端末内のAIが聞き取って採点します。録音は端末の外に出ません。初回だけAIモデル（数十MB）のダウンロードがあるのでWi-Fi推奨です。次回から速くなります。古い端末で重い場合は、下のブラウザ音声認識や、失敗時に出るサーバー採点（最終手段）も使えます。</p>
    <div id="recordArea"></div>
    <hr style="border:0;border-top:1px solid var(--line);margin:22px 0">
    <h3>ブラウザの音声認識でチェック</h3>
    ${Recognition
      ? '<p class="muted small">対応ブラウザではその場で文字起こしして採点します。うまくいかないときは上のAI採点を使ってください。</p>'
      : '<div class="feedback">このブラウザでは音声認識が使えない可能性があります。上の「録音してAI採点」なら、スマホでもPCでもこの端末で採点できます。</div>'}
    <div class="row"><button class="btn secondary" id="startRecog" ${Recognition?'':'disabled'}>音声認識でチェック</button></div>
    <div id="speakResult"></div>
  </section>`;
  let rate = .92;
  const fill = level => {
    const list = level==='すべて' ? D.practice : D.practice.filter(p=>p.level===level);
    $('#practiceSelect').innerHTML = list.map(p=>`<option value="${D.practice.indexOf(p)}">[${esc(p.level)}] ${esc(p.ko)}</option>`).join('');
    updatePractice();
  };
  const updatePractice = () => {
    const p = D.practice[+$('#practiceSelect').value || 0];
    $('#practiceKo').textContent = p.ko; $('#practiceJa').textContent = p.ja;
    $('#speakResult').innerHTML = '';
  };
  const showScore = (heard, area, sourceLabel) => {
    const target = $('#practiceKo').textContent;
    const {score} = scoreSpeech(target,heard);
    area.innerHTML = renderPronunciationFeedback(target, heard, {passScore: 70, sourceLabel});
    addXp(score>=70?15:5,'発音チェック完了');
    return score;
  };
  const aiGuideButton = `<p style="margin-top:10px"><button class="btn pink" id="gotoAi">録音してAI採点を使う</button></p>`;
  const bindAiGuide = area => area.querySelector('#gotoAi')?.addEventListener('click',()=>{
    $('#recordArea').scrollIntoView({behavior:'smooth',block:'center'});
    $('#recordArea .ai-record-btn')?.focus();
  });
  $('#practiceSelect').addEventListener('change',updatePractice);
  $$('#speakLevels .chip').forEach(ch=>ch.addEventListener('click',()=>{
    $$('#speakLevels .chip').forEach(x=>x.classList.remove('active')); ch.classList.add('active'); fill(ch.dataset.level);
  }));
  fill('すべて');
  $('#playSlow').addEventListener('click',()=>{rate=.68;speak($('#practiceKo').textContent,rate);});
  $('#playNormal').addEventListener('click',()=>{rate=.95;speak($('#practiceKo').textContent,rate);});
  $('#startRecog')?.addEventListener('click',()=>{
    const target = $('#practiceKo').textContent;
    const rec = new Recognition();
    rec.lang='ko-KR'; rec.interimResults=true; rec.continuous=false; rec.maxAlternatives=3;
    const btn = $('#startRecog'); btn.disabled = true;
    $('#speakResult').innerHTML='<div class="feedback">聞き取っています… 韓国語で読んでください。</div>';
    let bestHeard = '', bestScore = -1, interimHeard = '', finished = false, errored = false;
    const timer = setTimeout(()=>{ try{ rec.stop(); }catch{} }, 12000);
    const finish = () => {
      if(finished) return; finished = true;
      restorePlaybackAfterMicrophone();
      clearTimeout(timer); btn.disabled = false;
      const heard = bestHeard || interimHeard;
      if(heard){ showScore(heard, $('#speakResult'), '聞き取り結果'); return; }
      if(!errored){
        $('#speakResult').innerHTML=`<div class="feedback bad">声を聞き取れませんでした。マイクに近づいてもう一度読むか、AI採点を使ってください。${aiGuideButton}</div>`;
        bindAiGuide($('#speakResult'));
      }
    };
    rec.onresult = e => {
      for(let i=e.resultIndex;i<e.results.length;i++){
        const result = e.results[i];
        for(let a=0;a<result.length;a++){
          const text = result[a].transcript.trim();
          if(!text) continue;
          if(result.isFinal){
            const s = scoreSpeech(target,text).score;
            if(s > bestScore){ bestScore = s; bestHeard = text; }
          } else if(scoreSpeech(target,text).score >= scoreSpeech(target,interimHeard).score){
            interimHeard = text;
          }
        }
      }
      const live = bestHeard || interimHeard;
      if(live) $('#speakResult').innerHTML=`<div class="feedback">聞き取り中…「${esc(live)}」</div>`;
    };
    rec.onerror = e => {
      errored = true;
      const messages = {
        'not-allowed':'マイクの使用が許可されていません。ブラウザの設定でマイクを許可してください。',
        'service-not-allowed':'このブラウザでは音声認識サービスが使えません。AI採点を使ってください。',
        'no-speech':'声が聞こえませんでした。マイクに近づいて、もう少し大きな声で読んでください。',
        'audio-capture':'マイクを使えませんでした。ほかのアプリがマイクを使っていないか確認してください。',
        'language-not-supported':'このブラウザは韓国語の音声認識に対応していません。AI採点を使ってください。',
        'network':'音声認識サービスに接続できませんでした。通信環境を確認するか、AI採点を使ってください。',
        'aborted':'音声認識が中断されました。もう一度試すか、AI採点を使ってください。'
      };
      $('#speakResult').innerHTML=`<div class="feedback bad">${esc(messages[e.error] || '音声認識でエラーが起きました。AI採点を使ってください。')}${aiGuideButton}</div>`;
      bindAiGuide($('#speakResult'));
    };
    rec.onend = finish;
    prepareForMicrophone();
    try{ rec.start(); }catch{
      errored = true;
      $('#speakResult').innerHTML=`<div class="feedback bad">音声認識を開始できませんでした。AI採点を使ってください。${aiGuideButton}</div>`;
      bindAiGuide($('#speakResult'));
      finish();
    }
  });
  mountAiPronunciation($('#recordArea'), {
    target: () => $('#practiceKo').textContent,
    passScore: 70,
    onScore: score => addXp(score>=70?15:5,'発音チェック完了')
  });
}
function mountAiPronunciation(area, opts = {}){
  const passScore = opts.passScore ?? 70;
  area.innerHTML = `
    <div class="row">
      <button type="button" class="btn pink ai-record-btn">${esc(opts.recordLabel || '録音してAI採点')}</button>
      <button type="button" class="btn secondary ai-stop-btn" disabled>停止して採点</button>
    </div>
    <div class="ai-result" style="margin-top:12px"></div>`;
  const recordBtn = area.querySelector('.ai-record-btn');
  const stopBtn = area.querySelector('.ai-stop-btn');
  const result = area.querySelector('.ai-result');
  const targetText = () => typeof opts.target === 'function' ? opts.target() : (opts.target || '');
  let recorder = null, chunks = [], recordTimer = null, recordStartedAt = 0;
  let meterTimer = null, meterCtx = null, levelPeakHold = 0;
  const setButtons = recording => { recordBtn.disabled = recording; stopBtn.disabled = !recording; };
  const volumeNote = (analysis, gain) => {
    if(!analysis) return '';
    const label = volumeLevelLabel(analysis);
    const boosted = gain > 1.5 ? '小さめだったので、音量を自動で上げて採点しました。' : '';
    return `録音の音量：${label}。${boosted}`;
  };
  const showAiResult = (text, player, sourceLabel, meta = {}) => {
    const target = targetText();
    const {score} = scoreSpeech(target, text);
    result.innerHTML = renderPronunciationFeedback(target, text, {
      passScore,
      sourceLabel,
      volumeNote: volumeNote(meta.analysis, meta.gain || 1)
    }) + player;
    opts.onScore?.(score, text);
  };
  const bindServerButton = (blob, player, meta) => {
    result.querySelector('.ai-server-btn')?.addEventListener('click', () => serverScore(blob, player, meta));
  };
  // Final fallback only: send the recording to the server. Not used in the
  // normal flow because server-side inference is unstable on the free tier.
  const serverScore = async (blob, player, meta = {}) => {
    result.innerHTML = `<div class="feedback ai-status">サーバー採点に送信しています…（録音は保存されず、採点後に破棄されます）</div>${player}`;
    let wav;
    try{
      // Send the same trimmed, volume-normalized audio the device AI gets.
      const samples = await blobToSamples16k(blob);
      const normalized = normalizeSamples(trimSilenceSamples(samples));
      wav = encodeWav16k(normalized.samples);
      meta = {analysis: meta.analysis || normalized.analysis, gain: normalized.gain};
    }catch{
      result.innerHTML = `<div class="feedback bad">録音データを変換できませんでした。もう一度録音してください。</div>${player}`;
      opts.onError?.();
      return;
    }
    const startedAt = Date.now();
    const tick = () => {
      const el = result.querySelector('.ai-status'); if(!el) return;
      el.textContent = `サーバーが聞き取って採点しています…（${Math.round((Date.now()-startedAt)/1000)}秒）`;
    };
    tick();
    const ticker = setInterval(tick, 1000);
    try{
      const controller = new AbortController();
      const abortTimer = setTimeout(()=>controller.abort(), 240000);
      const res = await fetch('/api/transcribe', {method:'POST', headers:{'Content-Type':'audio/wav'}, body:wav, signal:controller.signal});
      clearTimeout(abortTimer);
      const data = await res.json().catch(()=>({}));
      clearInterval(ticker);
      if(res.ok && (data.silent || !data.text)){
        // Empty transcription: still show the comparison and retry tips.
        showAiResult('', player, 'サーバーの聞き取り結果', meta);
        return;
      }
      if(!res.ok || !data.text){
        result.innerHTML = `<div class="feedback bad">${esc(data.message || 'サーバー採点に失敗しました。少し待ってからもう一度録音するか、ブラウザの音声認識を試してください。')}</div>${player}`;
        opts.onError?.();
        return;
      }
      showAiResult(data.text, player, 'サーバーの聞き取り結果', meta);
    }catch{
      clearInterval(ticker);
      result.innerHTML = `<div class="feedback bad">サーバー採点に接続できませんでした。通信環境を確認して、もう一度録音してください。</div>${player}`;
      opts.onError?.();
    }
  };
  const aiScore = async (blob, scoreOpts = {}) => {
    const url = URL.createObjectURL(blob);
    const player = `<audio controls src="${url}" style="width:100%;margin-top:10px"></audio><p class="small muted">自分の録音です。お手本と交互に再生して聞き比べもできます。</p>`;
    result.innerHTML = `<div class="feedback ai-status">音声を準備しています…</div>${player}`;
    let samples;
    try{ samples = await blobToSamples16k(blob); }
    catch{
      result.innerHTML = `<div class="feedback bad">録音データを変換できませんでした。もう一度録音してください。</div>${player}`;
      opts.onError?.();
      return;
    }
    const analysis = analyzeSamples(samples);
    if(analysis.silent && !scoreOpts.force){
      result.innerHTML = `<div class="feedback bad">
        <p style="margin-top:0">録音に声がほとんど入っていないようです（音量：${esc(volumeLevelLabel(analysis))}）。</p>
        <p>録音を再生して自分の声が聞こえるか確認してみてください。マイクに近づいて、もう少し大きな声で読むと入りやすくなります。</p>
        <p style="margin-top:10px"><button type="button" class="btn secondary ai-force-btn">それでもAI採点する</button></p>
      </div>${player}`;
      result.querySelector('.ai-force-btn')?.addEventListener('click', () => aiScore(blob, {force: true}));
      opts.onError?.();
      return;
    }
    // Trim long pauses and normalize volume so a quiet voice is heard.
    const normalized = normalizeSamples(trimSilenceSamples(samples));
    const meta = {analysis, gain: normalized.gain};
    const startedAt = Date.now();
    let phase = localTranscriberReady
      ? '端末内のAIが聞き取って採点しています…'
      : 'AIモデルをダウンロードしています（初回のみ数十MB。Wi-Fi推奨です。次回から速くなります）…';
    const tick = () => {
      const el = result.querySelector('.ai-status'); if(!el) return;
      el.textContent = `${phase}（${Math.round((Date.now()-startedAt)/1000)}秒）録音の音量：${volumeLevelLabel(analysis)}${normalized.gain > 1.5 ? '（自動で音量を上げました）' : ''}`;
    };
    tick();
    const ticker = setInterval(tick, 1000);
    try{
      const text = await transcribeOnDevice(normalized.samples, p => {
        if(p.percent !== null && p.percent !== undefined){
          const mb = p.total ? ` ${(p.loaded/1048576).toFixed(1)} / ${(p.total/1048576).toFixed(1)}MB` : '';
          phase = `AIモデルをダウンロードしています ${p.percent}%${mb}（初回のみ。Wi-Fi推奨、次回から速くなります）…`;
        } else if(p.status === 'ready' || p.status === 'done'){
          phase = '端末内のAIが聞き取って採点しています…';
        }
        tick();
      });
      clearInterval(ticker);
      if(!text){
        // Empty transcription: show the diff view (all missing) plus
        // concrete retry tips, and offer the server as a second opinion.
        showAiResult('', player, '端末内AIの聞き取り結果', meta);
        const fb = result.querySelector('.feedback');
        if(fb){
          fb.insertAdjacentHTML('beforeend', '<p style="margin-top:10px"><button type="button" class="btn secondary ai-server-btn">サーバー採点でも試す（最終手段）</button></p>');
          bindServerButton(blob, player, meta);
        }
        return;
      }
      showAiResult(text, player, '端末内AIの聞き取り結果', meta);
    }catch(err){
      clearInterval(ticker);
      const busy = err?.message === 'busy';
      result.innerHTML = `<div class="feedback bad">${busy
        ? 'ほかの発音採点が終わるのを待ってから、もう一度録音してください。'
        : '端末内AI採点に失敗しました。通信環境を確認してもう一度録音するか、ブラウザの音声認識を試してください。最終手段としてサーバー採点も選べます。'}
      ${busy ? '' : '<p style="margin-top:10px"><button type="button" class="btn secondary ai-server-btn">サーバー採点で試す（最終手段）</button></p>'}</div>${player}`;
      bindServerButton(blob, player, meta);
      opts.onError?.();
    }
  };
  const stopMeter = () => {
    if(meterTimer){ clearInterval(meterTimer); meterTimer = null; }
    if(meterCtx){ meterCtx.close?.().catch?.(()=>{}); meterCtx = null; }
  };
  const startMeter = stream => {
    levelPeakHold = 0;
    try{
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if(!AudioCtx) return;
      meterCtx = new AudioCtx();
      meterCtx.resume?.();
      const source = meterCtx.createMediaStreamSource(stream);
      const analyser = meterCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      meterTimer = setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for(let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
        const rms = Math.sqrt(sumSq / buf.length);
        levelPeakHold = Math.max(rms, levelPeakHold * 0.92);
        const fill = result.querySelector('.ai-level-fill');
        const label = result.querySelector('.ai-level-label');
        if(!fill || !label) return;
        const pct = Math.max(0, Math.min(100, (Math.log10(Math.max(levelPeakHold, 1e-5)) + 3.5) / 2.8 * 100));
        fill.style.width = `${pct}%`;
        label.textContent = levelPeakHold < 0.001
          ? '声が入っていません'
          : levelPeakHold < 0.01 ? '音量：小さめ'
          : levelPeakHold < 0.12 ? '音量：ちょうどいい'
          : '音量：大きめ';
      }, 100);
    }catch{
      // Meter is a nicety; recording still works without it.
      stopMeter();
    }
  };
  recordBtn.addEventListener('click', async () => {
    if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined'){
      result.innerHTML = '<div class="feedback bad">このブラウザでは録音が使えません。SafariやChromeで開いて試してください。</div>';
      opts.onError?.();
      return;
    }
    // 'playback' session rejects mic capture on iOS: switch first.
    prepareForMicrophone();
    try{
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      chunks = [];
      const mime = ['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg'].find(m=>MediaRecorder.isTypeSupported?.(m));
      recorder = new MediaRecorder(stream, mime ? {mimeType:mime} : undefined);
      recorder.ondataavailable = e=>{ if(e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        clearInterval(recordTimer);
        stopMeter();
        stream.getTracks().forEach(t=>t.stop());
        restorePlaybackAfterMicrophone();
        setButtons(false);
        const blob = new Blob(chunks, {type:recorder.mimeType || mime || 'audio/webm'});
        if(!blob.size){
          result.innerHTML = '<div class="feedback bad">録音できませんでした。もう一度試してください。</div>';
          opts.onError?.();
          return;
        }
        aiScore(blob);
      };
      recorder.start(250);
      recordStartedAt = Date.now();
      setButtons(true);
      result.innerHTML = `<div class="feedback">
        <div>録音中です… <span class="ai-rec-sec">0</span>秒 / 15秒。読み終わったら「停止して採点」を押してください。</div>
        <div class="ai-level" aria-hidden="true"><i class="ai-level-fill"></i></div>
        <div class="small muted ai-level-label">声が入っていません</div>
      </div>`;
      startMeter(stream);
      recordTimer = setInterval(()=>{
        const secEl = result.querySelector('.ai-rec-sec');
        if(secEl) secEl.textContent = String(Math.min(15, Math.round((Date.now()-recordStartedAt)/1000)));
        if(Date.now()-recordStartedAt >= 15000 && recorder?.state === 'recording') recorder.stop();
      }, 500);
    }catch{
      stopMeter();
      restorePlaybackAfterMicrophone();
      result.innerHTML = '<div class="feedback bad">マイクを使えませんでした。ブラウザのマイク許可を確認してください。X内ブラウザで許可できない場合は、Safariで開いて試してください。</div>';
      opts.onError?.();
    }
  });
  stopBtn.addEventListener('click', ()=>{ if(recorder?.state==='recording') recorder.stop(); });
}

// ---- Lesson speak gate (pure logic) ----
// In a lesson, a pronunciation question must reach the pass score before
// the learner can move on. Retries are unlimited; the best score is kept,
// and once passed the step stays passed even if they practise again.
const LESSON_SPEAK_PASS_SCORE = 60;
const LESSON_SPEAK_HINT_AFTER = 3;
function evaluateLessonSpeakAttempt(prev, score){
  const attempts = (prev?.attempts || 0) + 1;
  const best = Math.max(prev?.best || 0, score || 0);
  const isPass = (score || 0) >= LESSON_SPEAK_PASS_SCORE;
  const passed = !!(prev?.passed || isPass);
  return {
    attempts,
    best,
    isPass,
    passed,
    canAdvance: passed,
    remaining: Math.max(0, LESSON_SPEAK_PASS_SCORE - (score || 0)),
    showHint: !passed && attempts >= LESSON_SPEAK_HINT_AFTER
  };
}
// Approximate katakana reading for a Hangul sentence (hint use only;
// liaison and other sound changes can make the real reading differ).
const KANA_JUNG = {
  'ㅏ':'ア','ㅐ':'エ','ㅑ':'ヤ','ㅒ':'イェ','ㅓ':'オ','ㅔ':'エ','ㅕ':'ヨ','ㅖ':'イェ',
  'ㅗ':'オ','ㅘ':'ワ','ㅙ':'ウェ','ㅚ':'ウェ','ㅛ':'ヨ','ㅜ':'ウ','ㅝ':'ウォ','ㅞ':'ウェ',
  'ㅟ':'ウィ','ㅠ':'ユ','ㅡ':'ウ','ㅢ':'ウィ','ㅣ':'イ'
};
const KANA_CHO = {
  'ㄱ':{'ア':'カ','エ':'ケ','ヤ':'キャ','イェ':'キェ','オ':'コ','ヨ':'キョ','ワ':'クァ','ウェ':'クェ','ウ':'ク','ウォ':'クォ','ウィ':'クィ','ユ':'キュ','イ':'キ'},
  'ㄲ':{'ア':'ッカ','エ':'ッケ','ヤ':'ッキャ','イェ':'ッキェ','オ':'ッコ','ヨ':'ッキョ','ワ':'ックァ','ウェ':'ックェ','ウ':'ック','ウォ':'ックォ','ウィ':'ックィ','ユ':'ッキュ','イ':'ッキ'},
  'ㄴ':{'ア':'ナ','エ':'ネ','ヤ':'ニャ','イェ':'ニェ','オ':'ノ','ヨ':'ニョ','ワ':'ヌァ','ウェ':'ヌェ','ウ':'ヌ','ウォ':'ヌォ','ウィ':'ヌィ','ユ':'ニュ','イ':'ニ'},
  'ㄷ':{'ア':'タ','エ':'テ','ヤ':'チャ','イェ':'チェ','オ':'ト','ヨ':'チョ','ワ':'トゥァ','ウェ':'トゥェ','ウ':'トゥ','ウォ':'トゥォ','ウィ':'トゥィ','ユ':'チュ','イ':'チ'},
  'ㄸ':{'ア':'ッタ','エ':'ッテ','ヤ':'ッチャ','イェ':'ッチェ','オ':'ット','ヨ':'ッチョ','ワ':'ットゥァ','ウェ':'ットゥェ','ウ':'ットゥ','ウォ':'ットゥォ','ウィ':'ットゥィ','ユ':'ッチュ','イ':'ッチ'},
  'ㄹ':{'ア':'ラ','エ':'レ','ヤ':'リャ','イェ':'リェ','オ':'ロ','ヨ':'リョ','ワ':'ルァ','ウェ':'ルェ','ウ':'ル','ウォ':'ルォ','ウィ':'ルィ','ユ':'リュ','イ':'リ'},
  'ㅁ':{'ア':'マ','エ':'メ','ヤ':'ミャ','イェ':'ミェ','オ':'モ','ヨ':'ミョ','ワ':'ムァ','ウェ':'ムェ','ウ':'ム','ウォ':'ムォ','ウィ':'ムィ','ユ':'ミュ','イ':'ミ'},
  'ㅂ':{'ア':'パ','エ':'ペ','ヤ':'ピャ','イェ':'ピェ','オ':'ポ','ヨ':'ピョ','ワ':'プァ','ウェ':'プェ','ウ':'プ','ウォ':'プォ','ウィ':'プィ','ユ':'ピュ','イ':'ピ'},
  'ㅃ':{'ア':'ッパ','エ':'ッペ','ヤ':'ッピャ','イェ':'ッピェ','オ':'ッポ','ヨ':'ッピョ','ワ':'ップァ','ウェ':'ップェ','ウ':'ップ','ウォ':'ップォ','ウィ':'ップィ','ユ':'ッピュ','イ':'ッピ'},
  'ㅅ':{'ア':'サ','エ':'セ','ヤ':'シャ','イェ':'シェ','オ':'ソ','ヨ':'ショ','ワ':'スァ','ウェ':'スェ','ウ':'ス','ウォ':'スォ','ウィ':'スィ','ユ':'シュ','イ':'シ'},
  'ㅆ':{'ア':'ッサ','エ':'ッセ','ヤ':'ッシャ','イェ':'ッシェ','オ':'ッソ','ヨ':'ッショ','ワ':'ッスァ','ウェ':'ッスェ','ウ':'ッス','ウォ':'ッスォ','ウィ':'ッスィ','ユ':'ッシュ','イ':'ッシ'},
  'ㅈ':{'ア':'チャ','エ':'チェ','ヤ':'チャ','イェ':'チェ','オ':'チョ','ヨ':'チョ','ワ':'チュァ','ウェ':'チュェ','ウ':'チュ','ウォ':'チュォ','ウィ':'チュィ','ユ':'チュ','イ':'チ'},
  'ㅊ':{'ア':'チャ','エ':'チェ','ヤ':'チャ','イェ':'チェ','オ':'チョ','ヨ':'チョ','ワ':'チュァ','ウェ':'チュェ','ウ':'チュ','ウォ':'チュォ','ウィ':'チュィ','ユ':'チュ','イ':'チ'},
  'ㅉ':{'ア':'ッチャ','エ':'ッチェ','ヤ':'ッチャ','イェ':'ッチェ','オ':'ッチョ','ヨ':'ッチョ','ワ':'ッチュァ','ウェ':'ッチュェ','ウ':'ッチュ','ウォ':'ッチュォ','ウィ':'ッチュィ','ユ':'ッチュ','イ':'ッチ'},
  'ㅋ':{'ア':'カ','エ':'ケ','ヤ':'キャ','イェ':'キェ','オ':'コ','ヨ':'キョ','ワ':'クァ','ウェ':'クェ','ウ':'ク','ウォ':'クォ','ウィ':'クィ','ユ':'キュ','イ':'キ'},
  'ㅌ':{'ア':'タ','エ':'テ','ヤ':'チャ','イェ':'チェ','オ':'ト','ヨ':'チョ','ワ':'トゥァ','ウェ':'トゥェ','ウ':'トゥ','ウォ':'トゥォ','ウィ':'トゥィ','ユ':'チュ','イ':'チ'},
  'ㅍ':{'ア':'パ','エ':'ペ','ヤ':'ピャ','イェ':'ピェ','オ':'ポ','ヨ':'ピョ','ワ':'プァ','ウェ':'プェ','ウ':'プ','ウォ':'プォ','ウィ':'プィ','ユ':'ピュ','イ':'ピ'},
  'ㅎ':{'ア':'ハ','エ':'ヘ','ヤ':'ヒャ','イェ':'ヒェ','オ':'ホ','ヨ':'ヒョ','ワ':'ファ','ウェ':'フェ','ウ':'フ','ウォ':'フォ','ウィ':'フィ','ユ':'ヒュ','イ':'ヒ'}
};
const KANA_JONG = {'':'','ㄱ':'ク','ㄲ':'ク','ㄳ':'ク','ㄴ':'ン','ㄵ':'ン','ㄶ':'ン','ㄷ':'ッ','ㄹ':'ル','ㄺ':'ク','ㄻ':'ム','ㄼ':'ル','ㄽ':'ル','ㄾ':'ル','ㄿ':'プ','ㅀ':'ル','ㅁ':'ム','ㅂ':'プ','ㅄ':'プ','ㅅ':'ッ','ㅆ':'ッ','ㅇ':'ン','ㅈ':'ッ','ㅊ':'ッ','ㅋ':'ク','ㅌ':'ッ','ㅍ':'プ','ㅎ':''};
const KANA_VOICED = {
  'カ':'ガ','ケ':'ゲ','キャ':'ギャ','キェ':'ギェ','コ':'ゴ','キョ':'ギョ','クァ':'グァ','クェ':'グェ','ク':'グ','クォ':'グォ','クィ':'グィ','キュ':'ギュ','キ':'ギ',
  'タ':'ダ','テ':'デ','チャ':'ジャ','チェ':'ジェ','ト':'ド','チョ':'ジョ','トゥァ':'ドゥァ','トゥェ':'ドゥェ','トゥ':'ドゥ','トゥォ':'ドゥォ','トゥィ':'ドゥィ','チュ':'ジュ','チ':'ジ',
  'パ':'バ','ペ':'ベ','ピャ':'ビャ','ピェ':'ビェ','ポ':'ボ','ピョ':'ビョ','プァ':'ブァ','プェ':'ブェ','プ':'ブ','プォ':'ブォ','プィ':'ブィ','ピュ':'ビュ','ピ':'ビ'
};
function hangulSyllableToKana(ch, opts = {}){
  const d = decomposeHangul(ch);
  if(!d) return ch;
  const cho = opts.cho || d.cho;
  const jong = opts.jong !== undefined ? opts.jong : d.jong;
  const vowel = KANA_JUNG[d.jung] || '';
  let base = cho === 'ㅇ' ? vowel : ((KANA_CHO[cho] || {})[vowel] || vowel);
  if(opts.voiced && KANA_VOICED[base]) base = KANA_VOICED[base];
  const jongKana = opts.jongKana !== undefined ? opts.jongKana : (KANA_JONG[jong] ?? '');
  return base + jongKana;
}
function hangulToKana(text){
  const chars = [...String(text || '')];
  let out = '';
  for(let i = 0; i < chars.length; i++){
    const ch = chars[i];
    const d = decomposeHangul(ch);
    if(!d){ out += ch; continue; }
    const prev = i > 0 ? decomposeHangul(chars[i-1]) : null;
    const next = i + 1 < chars.length ? decomposeHangul(chars[i+1]) : null;
    const opts = {};
    // Voicing: plain ㄱ/ㄷ/ㅂ/ㅈ sounds voiced between voiced sounds
    // (e.g. 감사합니다 -> カムサハムニダ, 공부 -> コンブ).
    if(prev && ['ㄱ','ㄷ','ㅂ','ㅈ'].includes(d.cho) && (!prev.jong || ['ㄴ','ㄹ','ㅁ','ㅇ'].includes(prev.jong))){
      opts.voiced = true;
    }
    // Liaison: a simple batchim moves onto a following ㅇ-initial
    // syllable (한국어 -> ハングゴ, 먹어요 -> モゴヨ).
    if(prev && prev.jong && d.cho === 'ㅇ' && KANA_CHO[prev.jong]){
      opts.cho = prev.jong;
      if(['ㄱ','ㄷ','ㅂ','ㅈ'].includes(prev.jong)) opts.voiced = true;
    }
    if(next && next.cho === 'ㅇ' && d.jong && KANA_CHO[d.jong]){
      opts.jongKana = '';
    }
    // Nasalization: ㄱ/ㄷ/ㅂ batchim before ㄴ/ㅁ becomes a nasal
    // (감사합니다 합니 -> ハムニ).
    if(next && ['ㄴ','ㅁ'].includes(next.cho) && ['ㄱ','ㄷ','ㅂ'].includes(d.jong)){
      opts.jongKana = d.jong === 'ㅂ' ? 'ム' : 'ン';
    }
    out += hangulSyllableToKana(ch, opts);
  }
  return out;
}
function segmentedReading(text){
  const words = normalizeKo(text).split(' ').filter(Boolean);
  return {
    words,
    hangul: words.map(w => [...w].join('・')).join('　'),
    kana: words.map(w => hangulToKana(w)).join('　')
  };
}
// ---- end lesson speak gate ----


// ---- Oshi bond + mock conversation (pure logic) ----
// Fan-made practice only: messages are templates for learning, never
// presented as the real person's actual words.
function bondLevel(xp, streak){
  const points = (xp || 0) + (streak || 0) * 20;
  const tiers = [
    [0, 'はじめまして'], [100, '応援スタート'], [300, 'だんだん大好き'],
    [600, '最推し候補'], [1000, '最推し'], [1600, '絆が深まってる'], [2500, '絆レベルMAX級']
  ];
  let idx = 0;
  tiers.forEach((tier, i) => { if(points >= tier[0]) idx = i; });
  const nextAt = idx + 1 < tiers.length ? tiers[idx + 1][0] : null;
  const progress = nextAt === null ? 100
    : Math.round((points - tiers[idx][0]) / (nextAt - tiers[idx][0]) * 100);
  return {level: idx + 1, title: tiers[idx][1], points, nextAt, progress};
}
const OSHI_CHEER_MESSAGES = [
  ['오늘도 수고했어요!', '今日もお疲れさま。レッスン完了、えらいです。'],
  ['열심히 하는 모습, 정말 멋져요.', '頑張る姿、本当に素敵です。その調子です。'],
  ['한국어 실력이 늘고 있어요!', '韓国語の実力が伸びています。声に出した分だけ身につきます。'],
  ['조금씩, 하지만 꾸준히!', '少しずつ、でもコツコツと。今日の分はばっちりです。'],
  ['다음 레슨도 같이 해요.', '次のレッスンも私と一緒にやりましょう。待っています。']
];
function oshiCheerMessage(lessonsDone, presetId){
  const profile = oshiToneProfile(presetId);
  if(profile && profile.cheer){
    const [ko, ja] = profile.cheer[Math.abs(lessonsDone || 0) % profile.cheer.length];
    return [ko, applyJapanesePronoun(ja, profile.pronoun)];
  }
  return applyOshiTone(OSHI_CHEER_MESSAGES[Math.abs(lessonsDone || 0) % OSHI_CHEER_MESSAGES.length], profile, lessonsDone, 'complete');
}

// Oshi presets: popular groups with prepared member photos.
// Every preset member has a mini-character companion (5th tuple slot).
// Every preset member has a verified photo.
// Member tuple: [id, name, nameKo, image, mini?, color?]
const OSHI_GROUPS = [
  {id:'bts', name:'BTS', alias:'방탄소년단', color:'#ff7eb6', members:[
      ["rm", "RM", "RM", "/oshi/member-rm.jpg", "/oshi/mini-rm.png", "#ff8fab"],
      ["jin", "JIN", "진", "/oshi/member-jin.jpg", "/oshi/mini-jin.png", "#7fb2f0"],
      ["suga", "SUGA", "슈가", "/oshi/member-suga.jpg", "/oshi/mini-suga.png", "#b9a7ff"],
      ["j-hope", "J-HOPE", "제이홉", "/oshi/member-j-hope.jpg", "/oshi/mini-j-hope.png", "#ffb35c"],
      ["jimin", "JIMIN", "지민", "/oshi/member-jimin.jpg", "/oshi/mini-jimin.png", "#ffd166"],
      ["v", "V", "뷔", "/oshi/member-v.jpg", "/oshi/mini-v.png", "#8fd0b2"],
      ["jungkook", "JUNGKOOK", "정국", "/oshi/member-jungkook.jpg", "/oshi/mini-jungkook.png", "#ff7eb6"]
  ]},
  {id:"twice", name:"TWICE", alias:"트와이스", color:"#ff5fa2", members:[
      ["twice-nayeon", "NAYEON", "나연", "/oshi/twice-nayeon.jpg", "/oshi/mini-twice-nayeon.png"],
      ["twice-jeongyeon", "JEONGYEON", "정연", "/oshi/twice-jeongyeon.jpg", "/oshi/mini-twice-jeongyeon.png"],
      ["twice-momo", "MOMO", "모모", "/oshi/twice-momo.jpg", "/oshi/mini-twice-momo.png"],
      ["twice-sana", "SANA", "사나", "/oshi/twice-sana.jpg", "/oshi/mini-twice-sana.png"],
      ["twice-jihyo", "JIHYO", "지효", "/oshi/twice-jihyo.jpg", "/oshi/mini-twice-jihyo.png"],
      ["twice-mina", "MINA", "미나", "/oshi/twice-mina.jpg", "/oshi/mini-twice-mina.png"],
      ["twice-dahyun", "DAHYUN", "다현", "/oshi/twice-dahyun.jpg", "/oshi/mini-twice-dahyun.png"],
      ["twice-chaeyoung", "CHAEYOUNG", "채영", "/oshi/twice-chaeyoung.jpg", "/oshi/mini-twice-chaeyoung.png"],
      ["twice-tzuyu", "TZUYU", "쯔위", "/oshi/twice-tzuyu.jpg", "/oshi/mini-twice-tzuyu.png"]
  ]},
  {id:"blackpink", name:"BLACKPINK", alias:"블랙핑크", color:"#f4a7c3", members:[
      ["blackpink-jisoo", "JISOO", "지수", "/oshi/blackpink-jisoo.jpg", "/oshi/mini-blackpink-jisoo.png"],
      ["blackpink-jennie", "JENNIE", "제니", "/oshi/blackpink-jennie.jpg", "/oshi/mini-blackpink-jennie.png"],
      ["blackpink-rose", "ROSÉ", "로제", "/oshi/blackpink-rose.jpg", "/oshi/mini-blackpink-rose.png"],
      ["blackpink-lisa", "LISA", "리사", "/oshi/blackpink-lisa.jpg", "/oshi/mini-blackpink-lisa.png"]
  ]},
  {id:"aespa", name:"aespa", alias:"에스파", color:"#8a7dff", members:[
      ["aespa-karina", "KARINA", "카리나", "/oshi/aespa-karina.jpg", "/oshi/mini-aespa-karina.png"],
      ["aespa-giselle", "GISELLE", "지젤", "/oshi/aespa-giselle.jpg", "/oshi/mini-aespa-giselle.png"],
      ["aespa-winter", "WINTER", "윈터", "/oshi/aespa-winter.jpg", "/oshi/mini-aespa-winter.png"],
      ["aespa-ningning", "NINGNING", "닝닝", "/oshi/aespa-ningning.jpg", "/oshi/mini-aespa-ningning.png"]
  ]},
  {id:"ive", name:"IVE", alias:"아이브", color:"#e75480", members:[
      ["ive-yujin", "YUJIN", "유진", "/oshi/ive-yujin.jpg", "/oshi/mini-ive-yujin.png"],
      ["ive-gaeul", "GAEUL", "가을", "/oshi/ive-gaeul.jpg", "/oshi/mini-ive-gaeul.png"],
      ["ive-rei", "REI", "레이", "/oshi/ive-rei.jpg", "/oshi/mini-ive-rei.png"],
      ["ive-wonyoung", "WONYOUNG", "원영", "/oshi/ive-wonyoung.jpg", "/oshi/mini-ive-wonyoung.png"],
      ["ive-liz", "LIZ", "리즈", "/oshi/ive-liz.jpg", "/oshi/mini-ive-liz.png"],
      ["ive-leeseo", "LEESEO", "이서", "/oshi/ive-leeseo.jpg", "/oshi/mini-ive-leeseo.png"]
  ]},
  {id:"le-sserafim", name:"LE SSERAFIM", alias:"르세라핌", color:"#7fb2f0", members:[
      ["le-sserafim-sakura", "SAKURA", "사쿠라", "/oshi/le-sserafim-sakura.jpg", "/oshi/mini-le-sserafim-sakura.png"],
      ["le-sserafim-chaewon", "CHAEWON", "채원", "/oshi/le-sserafim-chaewon.jpg", "/oshi/mini-le-sserafim-chaewon.png"],
      ["le-sserafim-yunjin", "YUNJIN", "윤진", "/oshi/le-sserafim-yunjin.jpg", "/oshi/mini-le-sserafim-yunjin.png"],
      ["le-sserafim-kazuha", "KAZUHA", "카즈하", "/oshi/le-sserafim-kazuha.jpg", "/oshi/mini-le-sserafim-kazuha.png"],
      ["le-sserafim-eunchae", "EUNCHAE", "은채", "/oshi/le-sserafim-eunchae.jpg", "/oshi/mini-le-sserafim-eunchae.png"]
  ]},
  {id:"newjeans", name:"NewJeans", alias:"뉴진스", color:"#5b8def", members:[
      ["newjeans-minji", "MINJI", "민지", "/oshi/newjeans-minji.jpg", "/oshi/mini-newjeans-minji.png"],
      ["newjeans-hanni", "HANNI", "하니", "/oshi/newjeans-hanni.jpg", "/oshi/mini-newjeans-hanni.png"],
      ["newjeans-haerin", "HAERIN", "해린", "/oshi/newjeans-haerin.jpg", "/oshi/mini-newjeans-haerin.png"],
      ["newjeans-hyein", "HYEIN", "혜인", "/oshi/newjeans-hyein.jpg", "/oshi/mini-newjeans-hyein.png"]
  ]},
  {id:"i-dle", name:"i-dle", alias:"gidle (g)i-dle 여자아이들", color:"#b565d8", members:[
      ["i-dle-miyeon", "MIYEON", "미연", "/oshi/i-dle-miyeon.jpg", "/oshi/mini-i-dle-miyeon.png"],
      ["i-dle-minnie", "MINNIE", "민니", "/oshi/i-dle-minnie.jpg", "/oshi/mini-i-dle-minnie.png"],
      ["i-dle-soyeon", "SOYEON", "소연", "/oshi/i-dle-soyeon.jpg", "/oshi/mini-i-dle-soyeon.png"],
      ["i-dle-yuqi", "YUQI", "우기", "/oshi/i-dle-yuqi.jpg", "/oshi/mini-i-dle-yuqi.png"],
      ["i-dle-shuhua", "SHUHUA", "슈화", "/oshi/i-dle-shuhua.jpg", "/oshi/mini-i-dle-shuhua.png"]
  ]},
  {id:"itzy", name:"ITZY", alias:"있지", color:"#ff8c42", members:[
      ["itzy-yeji", "YEJI", "예지", "/oshi/itzy-yeji.jpg", "/oshi/mini-itzy-yeji.png"],
      ["itzy-lia", "LIA", "리아", "/oshi/itzy-lia.jpg", "/oshi/mini-itzy-lia.png"],
      ["itzy-ryujin", "RYUJIN", "류진", "/oshi/itzy-ryujin.jpg", "/oshi/mini-itzy-ryujin.png"],
      ["itzy-chaeryeong", "CHAERYEONG", "채령", "/oshi/itzy-chaeryeong.jpg", "/oshi/mini-itzy-chaeryeong.png"],
      ["itzy-yuna", "YUNA", "유나", "/oshi/itzy-yuna.jpg", "/oshi/mini-itzy-yuna.png"]
  ]},
  {id:"illit", name:"ILLIT", alias:"아일릿", color:"#ffb7d5", members:[
      ["illit-yunah", "YUNAH", "윤아", "/oshi/illit-yunah.jpg", "/oshi/mini-illit-yunah.png"],
      ["illit-minju", "MINJU", "민주", "/oshi/illit-minju.jpg", "/oshi/mini-illit-minju.png"],
      ["illit-moka", "MOKA", "모카", "/oshi/illit-moka.jpg", "/oshi/mini-illit-moka.png"],
      ["illit-wonhee", "WONHEE", "원희", "/oshi/illit-wonhee.jpg", "/oshi/mini-illit-wonhee.png"],
      ["illit-iroha", "IROHA", "이로하", "/oshi/illit-iroha.jpg", "/oshi/mini-illit-iroha.png"]
  ]},
  {id:"seventeen", name:"SEVENTEEN", alias:"svt 세븐틴", color:"#f7cac9", members:[
      ["seventeen-s-coups", "S.COUPS", "에스쿱스", "/oshi/seventeen-s-coups.jpg", "/oshi/mini-seventeen-s-coups.png"],
      ["seventeen-jeonghan", "JEONGHAN", "정한", "/oshi/seventeen-jeonghan.jpg", "/oshi/mini-seventeen-jeonghan.png"],
      ["seventeen-joshua", "JOSHUA", "조슈아", "/oshi/seventeen-joshua.jpg", "/oshi/mini-seventeen-joshua.png"],
      ["seventeen-jun", "JUN", "준", "/oshi/seventeen-jun.jpg", "/oshi/mini-seventeen-jun.png"],
      ["seventeen-hoshi", "HOSHI", "호시", "/oshi/seventeen-hoshi.jpg", "/oshi/mini-seventeen-hoshi.png"],
      ["seventeen-wonwoo", "WONWOO", "원우", "/oshi/seventeen-wonwoo.jpg", "/oshi/mini-seventeen-wonwoo.png"],
      ["seventeen-woozi", "WOOZI", "우지", "/oshi/seventeen-woozi.jpg", "/oshi/mini-seventeen-woozi.png"],
      ["seventeen-the8", "THE 8", "디에잇", "/oshi/seventeen-the8.jpg", "/oshi/mini-seventeen-the8.png"],
      ["seventeen-mingyu", "MINGYU", "민규", "/oshi/seventeen-mingyu.jpg", "/oshi/mini-seventeen-mingyu.png"],
      ["seventeen-dk", "DK", "도겸", "/oshi/seventeen-dk.jpg", "/oshi/mini-seventeen-dk.png"],
      ["seventeen-seungkwan", "SEUNGKWAN", "승관", "/oshi/seventeen-seungkwan.jpg", "/oshi/mini-seventeen-seungkwan.png"],
      ["seventeen-vernon", "VERNON", "버논", "/oshi/seventeen-vernon.jpg", "/oshi/mini-seventeen-vernon.png"],
      ["seventeen-dino", "DINO", "디노", "/oshi/seventeen-dino.jpg", "/oshi/mini-seventeen-dino.png"]
  ]},
  {id:"stray-kids", name:"Stray Kids", alias:"skz 스트레이키즈", color:"#e03e3e", members:[
      ["stray-kids-bang-chan", "BANG CHAN", "방찬", "/oshi/stray-kids-bang-chan.jpg", "/oshi/mini-stray-kids-bang-chan.png"],
      ["stray-kids-lee-know", "LEE KNOW", "리노", "/oshi/stray-kids-lee-know.jpg", "/oshi/mini-stray-kids-lee-know.png"],
      ["stray-kids-changbin", "CHANGBIN", "창빈", "/oshi/stray-kids-changbin.jpg", "/oshi/mini-stray-kids-changbin.png"],
      ["stray-kids-hyunjin", "HYUNJIN", "현진", "/oshi/stray-kids-hyunjin.jpg", "/oshi/mini-stray-kids-hyunjin.png"],
      ["stray-kids-han", "HAN", "한", "/oshi/stray-kids-han.jpg", "/oshi/mini-stray-kids-han.png"],
      ["stray-kids-felix", "FELIX", "필릭스", "/oshi/stray-kids-felix.jpg", "/oshi/mini-stray-kids-felix.png"],
      ["stray-kids-seungmin", "SEUNGMIN", "승민", "/oshi/stray-kids-seungmin.jpg", "/oshi/mini-stray-kids-seungmin.png"],
      ["stray-kids-i-n", "I.N", "아이엔", "/oshi/stray-kids-i-n.jpg", "/oshi/mini-stray-kids-i-n.png"]
  ]},
  {id:"enhypen", name:"ENHYPEN", alias:"엔하이픈", color:"#6c7ce0", members:[
      ["enhypen-jungwon", "JUNGWON", "정원", "/oshi/enhypen-jungwon.jpg", "/oshi/mini-enhypen-jungwon.png"],
      ["enhypen-jay", "JAY", "제이", "/oshi/enhypen-jay.jpg", "/oshi/mini-enhypen-jay.png"],
      ["enhypen-jake", "JAKE", "제이크", "/oshi/enhypen-jake.jpg", "/oshi/mini-enhypen-jake.png"],
      ["enhypen-sunghoon", "SUNGHOON", "성훈", "/oshi/enhypen-sunghoon.jpg", "/oshi/mini-enhypen-sunghoon.png"],
      ["enhypen-sunoo", "SUNOO", "선우", "/oshi/enhypen-sunoo.jpg", "/oshi/mini-enhypen-sunoo.png"],
      ["enhypen-ni-ki", "NI-KI", "니키", "/oshi/enhypen-ni-ki.jpg", "/oshi/mini-enhypen-ni-ki.png"]
  ]},
  {id:"tomorrow-x-together", name:"TOMORROW X TOGETHER", alias:"txt 투모로우바이투게더", color:"#4db6ac", members:[
      ["tomorrow-x-together-yeonjun", "YEONJUN", "연준", "/oshi/tomorrow-x-together-yeonjun.jpg", "/oshi/mini-tomorrow-x-together-yeonjun.png"],
      ["tomorrow-x-together-soobin", "SOOBIN", "수빈", "/oshi/tomorrow-x-together-soobin.jpg", "/oshi/mini-tomorrow-x-together-soobin.png"],
      ["tomorrow-x-together-beomgyu", "BEOMGYU", "범규", "/oshi/tomorrow-x-together-beomgyu.jpg", "/oshi/mini-tomorrow-x-together-beomgyu.png"],
      ["tomorrow-x-together-taehyun", "TAEHYUN", "태현", "/oshi/tomorrow-x-together-taehyun.jpg", "/oshi/mini-tomorrow-x-together-taehyun.png"],
      ["tomorrow-x-together-huening-kai", "HUENING KAI", "휴닝카이", "/oshi/tomorrow-x-together-huening-kai.jpg", "/oshi/mini-tomorrow-x-together-huening-kai.png"]
  ]},
  {id:"ateez", name:"ATEEZ", alias:"에이티즈", color:"#ffa726", members:[
      ["ateez-hongjoong", "HONGJOONG", "홍중", "/oshi/ateez-hongjoong.jpg", "/oshi/mini-ateez-hongjoong.png"],
      ["ateez-seonghwa", "SEONGHWA", "성화", "/oshi/ateez-seonghwa.jpg", "/oshi/mini-ateez-seonghwa.png"],
      ["ateez-yunho", "YUNHO", "윤호", "/oshi/ateez-yunho.jpg", "/oshi/mini-ateez-yunho.png"],
      ["ateez-yeosang", "YEOSANG", "여상", "/oshi/ateez-yeosang.jpg", "/oshi/mini-ateez-yeosang.png"],
      ["ateez-san", "SAN", "산", "/oshi/ateez-san.jpg", "/oshi/mini-ateez-san.png"],
      ["ateez-mingi", "MINGI", "민기", "/oshi/ateez-mingi.jpg", "/oshi/mini-ateez-mingi.png"],
      ["ateez-wooyoung", "WOOYOUNG", "우영", "/oshi/ateez-wooyoung.jpg", "/oshi/mini-ateez-wooyoung.png"],
      ["ateez-jongho", "JONGHO", "종호", "/oshi/ateez-jongho.jpg", "/oshi/mini-ateez-jongho.png"]
  ]},
  {id:"zerobaseone", name:"ZEROBASEONE", alias:"zb1 제로베이스원", color:"#42a5f5", members:[
      ["zerobaseone-jiwoong", "KIM JI-WOONG", "김지웅", "/oshi/zerobaseone-jiwoong.jpg", "/oshi/mini-zerobaseone-jiwoong.png"],
      ["zerobaseone-hanbin", "SUNG HAN-BIN", "성한빈", "/oshi/zerobaseone-hanbin.jpg", "/oshi/mini-zerobaseone-hanbin.png"],
      ["zerobaseone-matthew", "SEOK MATTHEW", "석매튜", "/oshi/zerobaseone-matthew.jpg", "/oshi/mini-zerobaseone-matthew.png"],
      ["zerobaseone-taerae", "KIM TAE-RAE", "김태래", "/oshi/zerobaseone-taerae.jpg", "/oshi/mini-zerobaseone-taerae.png"],
      ["zerobaseone-gunwook", "PARK GUN-WOOK", "박건욱", "/oshi/zerobaseone-gunwook.jpg", "/oshi/mini-zerobaseone-gunwook.png"]
  ]},
  {id:"riize", name:"RIIZE", alias:"라이즈", color:"#ff7043", members:[
      ["riize-shotaro", "SHOTARO", "쇼타로", "/oshi/riize-shotaro.jpg", "/oshi/mini-riize-shotaro.png"],
      ["riize-eunseok", "EUNSEOK", "은석", "/oshi/riize-eunseok.jpg", "/oshi/mini-riize-eunseok.png"],
      ["riize-sungchan", "SUNGCHAN", "성찬", "/oshi/riize-sungchan.jpg", "/oshi/mini-riize-sungchan.png"],
      ["riize-wonbin", "WONBIN", "원빈", "/oshi/riize-wonbin.jpg", "/oshi/mini-riize-wonbin.png"],
      ["riize-sohee", "SOHEE", "소희", "/oshi/riize-sohee.jpg", "/oshi/mini-riize-sohee.png"],
      ["riize-anton", "ANTON", "앤톤", "/oshi/riize-anton.jpg", "/oshi/mini-riize-anton.png"]
  ]},
];
const OSHI_PRESETS = OSHI_GROUPS.flatMap(g => g.members.map(m => ({
  id:m[0], name:m[1], nameKo:m[2], group:g.name, groupId:g.id,
  image:m[3] || '', mini:m[4] || '', color:m[5] || g.color
})));
function oshiPresetSearch(query){
  const q = String(query || '').trim().toLowerCase();
  if(!q) return [];
  return OSHI_PRESETS.filter(p => {
    const g = OSHI_GROUPS.find(x => x.id === p.groupId);
    const hay = [p.name, p.nameKo, p.group, g ? g.alias : ''].join(' ').toLowerCase();
    return hay.includes(q);
  });
}
function oshiPresetById(id){ return OSHI_PRESETS.find(p => p.id === id) || null; }
// Resolve what to show for the registered oshi: preset photo/mini when a
// preset is selected, otherwise the user's own uploaded photo (no mini).
function resolveOshiVisual(oshi){
  if(!oshi) return {preset:null, image:'/oshi/mini-mascot.png', mini:'/oshi/mini-mascot.png', color:'#ff9ec4', mascot:true};
  const preset = oshiPresetById(oshi.presetId);
  return {
    preset,
    image: (oshi && oshi.image) || (preset ? preset.image : ''),
    mini: (oshi && oshi.mini) || (preset ? preset.mini : ''),
    color: preset ? preset.color : '#ff7eb6'
  };
}
// Companion speech-bubble lines by scene (fan-made practice templates,
// Korean + Japanese). Rotated by a seed so they do not repeat every time.
const COMPANION_MESSAGES = {
  home: [
    ['오늘도 같이 공부해요!', '今日も一緒に勉強しましょう！'],
    ['조금만 해도 괜찮아요.', '少しだけでも大丈夫ですよ。'],
    ['한국어, 할 수 있어요!', '韓国語、できますよ！']
  ],
  streak: [
    ['매일 꾸준히, 정말 대단해요!', '毎日コツコツ、本当にすごいです！'],
    ['연속 학습 중이에요. 이 기세로 가요!', '連続学習中です。この勢いでいきましょう！'],
    ['어제도 오늘도, 수고했어요.', '昨日も今日も、お疲れさまです。']
  ],
  start: [
    ['자, 시작해 볼까요?', 'さあ、始めましょうか？'],
    ['오늘도 화이팅!', '今日もファイト！'],
    ['천천히 해도 괜찮아요.', 'ゆっくりでも大丈夫ですよ。']
  ],
  intro: [
    ['새로운 단어예요. 같이 외워요!', '新しい単語です。一緒に覚えましょう！'],
    ['소리 내서 읽어 보세요.', '声に出して読んでみてください。'],
    ['이 단어는 자주 써요.', 'この単語はよく使いますよ。']
  ],
  correct: [
    ['정답! 정말 잘했어요!', '正解！本当によくできました！'],
    ['맞아요! 그 기세예요.', '合ってます！その調子です。'],
    ['대박! 완벽해요.', 'すごい！完璧です。']
  ],
  wrong: [
    ['괜찮아요. 다음에 맞히면 돼요.', '大丈夫です。次に当てればいいんです。'],
    ['아쉬워요. 해설을 같이 봐요.', 'おしいです。解説を一緒に見ましょう。'],
    ['틀려도 괜찮아요. 그게 공부예요.', '間違えても大丈夫。それが勉強です。']
  ],
  speakPass: [
    ['발음 합격! 정말 잘 들렸어요!', '発音合格！本当によく聞こえました！'],
    ['목소리가 정말 좋아요!', '声が本当に素敵です！'],
    ['그 발음, 완벽해요!', 'その発音、完璧です！']
  ],
  speakFail: [
    ['조금만 더! 한 번 더 해 봐요.', 'あと少し！もう一回やってみましょう。'],
    ['천천히 읽으면 더 잘 들려요.', 'ゆっくり読むと、もっとよく聞こえますよ。'],
    ['괜찮아요. 저도 응원하고 있어요.', '大丈夫です。私も応援しています。']
  ],
  hint: [
    ['힌트를 볼까요? 천천히 따라 해요.', 'ヒントを見ましょうか？ゆっくり真似してみて。'],
    ['한 단어씩 나눠서 읽어 보세요.', '一単語ずつ区切って読んでみてください。']
  ],
  complete: [
    ['레슨 완료! 오늘도 수고했어요!', 'レッスン完了！今日もお疲れさまでした！'],
    ['정말 열심히 했어요. 자랑스러워요!', '本当によく頑張りました。誇らしいです！'],
    ['다음 레슨도 같이 해요.', '次のレッスンも一緒にやりましょう。']
  ]
};
const MASCOT_MESSAGES = {
  home:[['안녕! 나는 한글이야. 같이 공부하자!','こんにちは！私はマスコットのハングルうさぎだよ。一緒に勉強しよう！'],['최애를 등록하면 최애가 응원해 줄 거야!','推しを登録すると、推しキャラが応援してくれるよ！'],['조금씩 해도 괜찮아. 내가 옆에 있을게!','少しずつで大丈夫。私がそばにいるよ！']],
  streak:[['매일 와 줘서 고마워!','毎日来てくれてありがとう！']],
  start:[['자, 시작하자! 화이팅!','さあ、始めよう！ファイト！']],
  intro:[['새로운 말이야. 같이 외우자!','新しい言葉だよ。一緒に覚えよう！']],
  correct:[['정답! 정말 잘했어!','正解！本当によくできたね！']],
  wrong:[['괜찮아, 다음에 맞히면 돼!','大丈夫、次に当てればいいよ！']],
  speakPass:[['발음 합격! 멋져!','発音合格！すごい！']],
  speakFail:[['조금만 더! 한 번 더 해 보자.','あと少し！もう一回やってみよう。']],
  hint:[['힌트를 보고 천천히 따라 해 봐.','ヒントを見てゆっくり真似してみて。']],
  complete:[['레슨 완료! 수고했어!','レッスン完了！お疲れさま！']]
};
function companionMessage(scene, seed, presetId){
  if(!state.oshi){ const list = MASCOT_MESSAGES[scene] || MASCOT_MESSAGES.home; return list[Math.abs(seed||0) % list.length]; }
  const profile = oshiToneProfile(presetId);
  if(profile && profile.lines && profile.lines[scene]){
    const [ko, ja] = profile.lines[scene];
    return [ko, applyJapanesePronoun(ja, profile.pronoun)];
  }
  const list = COMPANION_MESSAGES[scene] || COMPANION_MESSAGES.home;
  return applyOshiTone(list[Math.abs(seed || 0) % list.length], profile, seed, scene);
}
// ---- Member tone profiles (fan-made practice lines, not real quotes) ----
// BTS members get individual companion/cheer lines in their well-known
// speaking style. Other groups use a group tone plus individual style
// parameters (openers, laughter, exclamation) for well-known members;
// everyone else falls back to a gentle default tone.
const OSHI_TONE_BTS = {
  rm: {label:'落ち着いて論理的で優しい', openers:[['음, ','うん、']], laugh:'', bang:0, lines:{
    home:['오늘의 공부는 어제의 나보다 한 걸음 앞이에요. 천천히 가요.','今日の勉強は昨日の自分より一歩前です。僕とゆっくり行きましょう。'],
    streak:['꾸준함이 제일 어려운 건데, 그걸 해내고 있어요. 대단해요.','続けることが一番難しいのに、それをやっています。すごいです。'],
    start:['자, 오늘은 어떤 단어를 만나 볼까요?','さあ、今日はどんな単語に出会いましょうか？'],
    intro:['새로운 단어예요. 뜻을 먼저 이해하면 오래 기억에 남아요.','新しい単語です。意味を先に理解すると長く記憶に残ります。'],
    correct:['정답이에요. 이해하고 맞힌 거라 더 의미 있어요.','正解です。理解して当てたので、もっと意味があります。'],
    wrong:['괜찮아요. 틀린 지점이 바로 배울 지점이에요.','大丈夫です。間違えたところが、まさに学ぶところです。'],
    speakPass:['발음이 또렷하게 들렸어요. 정말 잘했어요.','発音がはっきり聞こえました。本当によくできました。'],
    speakFail:['조금만 다듬으면 돼요. 한 번 더, 천천히요.','少し整えれば大丈夫です。もう一度、ゆっくり。'],
    hint:['힌트를 보고, 소리의 모양을 떠올려 보세요.','ヒントを見て、音の形を思い浮かべてみてください。'],
    complete:['오늘 레슨 완료예요. 스스로에게 박수 쳐 주세요.','今日のレッスン完了です。自分に拍手を送ってください。']},
    cheer:[['오늘도 한 걸음 나아갔어요. 그 걸음이 쌓이면 길이 돼요.','今日も一歩進みました。その一歩が積もれば道になります。'],
           ['한국어로 마음을 전하려는 그 마음이 제일 멋져요.','韓国語で気持ちを伝えようとするその心が一番素敵です。']]},
  jin: {label:'明るく冗談多めで自信家', openers:[['자자, ','はいはい、']], laugh:' ㅋㅋㅋ', bang:1, lines:{
    home:['오늘도 왔네요! 역시 성실한 사람은 다르죠?','今日も来ましたね！やっぱり真面目な人は違いますね？'],
    streak:['연속 학습이라니, 저만큼 멋진데요?','連続学習だなんて、私くらい素敵ですね？'],
    start:['자, 시작해 볼까요? 어렵지 않아요, 제가 있잖아요!','さあ、始めましょうか？難しくないですよ、私がいますから！'],
    intro:['새 단어 등장! 외우면 제가 칭찬해 줄게요.','新しい単語登場！覚えたら褒めてあげます。'],
    correct:['정답! 역시 제 팬은 똑똑하네요 ㅋㅋㅋ','正解！やっぱり私のファンは賢いですね ㅋㅋㅋ'],
    wrong:['에이, 괜찮아요. 저도 가끔 틀려요. 아주 가끔요 ㅋㅋㅋ','えー、大丈夫です。私もたまに間違えます。ほんのたまに ㅋㅋㅋ'],
    speakPass:['오, 발음 합격! 이 정도면 한국 사람인데요?','お、発音合格！これくらいなら韓国人ですね？'],
    speakFail:['조금만 더! 입을 크게 열고 다시 해 봐요.','あと少し！口を大きく開けて、もう一度やってみて。'],
    hint:['힌트 나갑니다~ 잘 보고 따라 해요!','ヒントいきますよ〜 よく見て真似してね！'],
    complete:['레슨 완료! 오늘도 수고했어요, 진짜로요.','レッスン完了！今日もお疲れさま、本当に。']},
    cheer:[['오늘도 해냈네요! 맛있는 거 먹고 쉬어요.','今日もやり遂げましたね！美味しいもの食べて休んでね。'],
           ['자신감 가져요. 당신은 생각보다 훨씬 잘하고 있어요.','自信を持って。あなたは思ったよりずっと上手くやっています。']]},
  suga: {label:'淡々と短く本音', openers:[['음. ','うん。']], laugh:'', bang:0, lines:{
    home:['왔네요. 조금만 해도 돼요.','来ましたね。少しだけでもいいですよ。'],
    streak:['매일 하는 거, 쉽지 않은데. 잘하고 있어요.','毎日やるの、簡単じゃないのに。俺はよくやってると思います。'],
    start:['시작해요. 천천히.','始めましょう。ゆっくり。'],
    intro:['새 단어. 뜻만 알면 돼요.','新しい単語。意味だけ分かればいいです。'],
    correct:['정답. 잘했어요.','正解。よくできました。'],
    wrong:['괜찮아요. 다음 거 맞히면 돼요.','大丈夫。次を当てればいいんです。'],
    speakPass:['합격. 발음 좋네요.','合格。発音いいですね。'],
    speakFail:['한 번 더. 천천히 읽어 봐요.','もう一度。ゆっくり読んでみて。'],
    hint:['힌트 봐요. 그다음에 다시요.','ヒント見て。そのあと、もう一度。'],
    complete:['끝났네요. 수고했어요.','終わりましたね。お疲れさま。']},
    cheer:[['오늘 한 만큼이면 충분해요. 쉬어요.','今日やった分で十分です。休んでね。'],
           ['꾸준히 하는 사람, 결국 늘어요.','コツコツやる人は、結局伸びます。']]},
  'j-hope': {label:'テンション高く元気', openers:[['와아~ ','わあ〜 ']], laugh:' ㅎㅎ', bang:2, lines:{
    home:['와아~ 오늘도 공부하러 왔어요!! 최고예요!!','わあ〜 今日も勉強しに来ましたね！！最高です！！'],
    streak:['연속 학습!! 이 에너지, 정말 대단해요!!','連続学習！！このエネルギー、本当にすごいです！！'],
    start:['자자자, 시작해요!! 화이팅!!','さあさあ、始めましょう！！ファイト！！'],
    intro:['새로운 단어예요!! 소리 내서 읽어 봐요!!','新しい単語です！！声に出して読んでみて！！'],
    correct:['정답!!! 와아, 완벽해요!!','正解！！！わあ、完璧です！！'],
    wrong:['괜찮아요괜찮아요!! 다음에 맞히면 돼요!!','大丈夫大丈夫！！次に当てればいいんです！！'],
    speakPass:['발음 합격!!! 목소리 정말 좋아요!!','発音合格！！！声が本当に素敵です！！'],
    speakFail:['조금만 더!! 할 수 있어요, 한 번 더!!','あと少し！！できます、もう一度！！'],
    hint:['힌트예요!! 천천히 따라 해 봐요!!','ヒントです！！ゆっくり真似してみて！！'],
    complete:['레슨 완료!!! 오늘도 정말 수고했어요!!','レッスン完了！！！今日も本当にお疲れさま！！']},
    cheer:[['오늘도 에너지 넘쳤어요!! 푹 쉬어요!!','今日もエネルギーいっぱいでした！！ゆっくり休んでね！！'],
           ['당신의 열정, 저한테도 전해져요!!','あなたの情熱、私にも伝わってきます！！']]},
  jimin: {label:'柔らかく甘い敬語', openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0, lines:{
    home:['오늘도 와 줘서 고마워요~ 같이 공부해요.','今日も来てくれてありがとう〜 一緒に勉強しましょう。'],
    streak:['매일 꾸준히 하는 모습, 정말 예뻐요~','毎日コツコツやる姿、本当に素敵です〜'],
    start:['자, 시작해 볼까요~? 천천히 해도 괜찮아요.','さあ、始めましょうか〜？ゆっくりでも大丈夫ですよ。'],
    intro:['새로운 단어예요~ 예쁜 단어니까 같이 외워요.','新しい単語です〜 素敵な単語だから僕と一緒に覚えましょう。'],
    correct:['정답이에요~ 정말 잘했어요!','正解です〜 本当によくできました！'],
    wrong:['괜찮아요~ 틀려도 괜찮으니까 천천히 봐요.','大丈夫です〜 間違えても大丈夫だから、ゆっくり見ましょう。'],
    speakPass:['발음 합격이에요~ 목소리가 너무 좋아요.','発音合格です〜 声がとても素敵です。'],
    speakFail:['조금만 더 하면 돼요~ 한 번 더 해 볼까요?','あと少しで大丈夫です〜 もう一度やってみましょうか？'],
    hint:['힌트예요~ 천천히 따라 해 보세요.','ヒントです〜 ゆっくり真似してみてください。'],
    complete:['레슨 완료예요~ 오늘도 수고 많았어요.','レッスン完了です〜 今日もお疲れさまでした。']},
    cheer:[['오늘도 열심히 해 줘서 고마워요~ 푹 쉬어요.','今日も頑張ってくれてありがとう〜 ゆっくり休んでね。'],
           ['조금씩 느는 모습이 보여요. 정말 자랑스러워요~','少しずつ伸びる姿が見えます。本当に誇らしいです〜']]},
  v: {label:'マイペースで独特な言い回し', openers:[['음~ ','うーん〜 ']], laugh:'', bang:0, lines:{
    home:['오늘은 어떤 단어가 기다리고 있을까요. 궁금하네요.','今日はどんな単語が待っているでしょう。気になりますね。'],
    streak:['매일 오는 거, 달이 매일 뜨는 거랑 비슷해요.','毎日来るの、月が毎日昇るのに似ています。'],
    start:['시작해요. 제 속도로, 당신의 속도로.','始めましょう。私の速度で、あなたの速度で。'],
    intro:['새 단어예요. 소리가 예쁘네요.','新しい単語です。音がきれいですね。'],
    correct:['정답. 마음이 통했네요.','正解。心が通じましたね。'],
    wrong:['괜찮아요. 길은 원래 구불구불하니까요.','大丈夫です。道はもともと曲がりくねっていますから。'],
    speakPass:['합격. 목소리가 그림 같았어요.','合格。声が絵のようでした。'],
    speakFail:['한 번 더요. 천천히, 바람처럼.','もう一度。ゆっくり、風のように。'],
    hint:['힌트예요. 보고, 느끼고, 읽어 봐요.','ヒントです。見て、感じて、読んでみて。'],
    complete:['끝났어요. 오늘의 공부는 여기까지, 예쁘게요.','終わりました。今日の勉強はここまで、きれいに。']},
    cheer:[['오늘도 수고했어요. 보라해요, 라고 말하고 싶네요.','今日もお疲れさま。ボラへ、と言いたくなりますね。'],
           ['당신의 한국어가 조금씩 색을 입고 있어요.','あなたの韓国語が少しずつ色をまとっています。']]},
  jungkook: {label:'素直で少し照れ屋', openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:1, lines:{
    home:['오늘도 공부하러 왔네요. 저도 응원할게요!','今日も勉強しに来ましたね。俺も応援します！'],
    streak:['연속으로 하는 거 진짜 대단해요. 저도 본받을게요.','連続でやるの本当にすごいです。俺も見習います。'],
    start:['자, 시작해요! 같이 해요.','さあ、始めましょう！一緒にやりましょう。'],
    intro:['새 단어예요. 저랑 같이 읽어 봐요.','新しい単語です。俺と一緒に読んでみて。'],
    correct:['정답! 와, 진짜 잘했어요!','正解！わ、本当によくできました！'],
    wrong:['괜찮아요. 저도 연습할 때 많이 틀려요 ㅎㅎ','大丈夫です。俺も練習のときたくさん間違えます ㅎㅎ'],
    speakPass:['발음 합격! 목소리 듣기 좋았어요.','発音合格！声が聞き心地よかったです。'],
    speakFail:['조금만 더요. 한 번 더 하면 될 것 같아요!','あと少しです。もう一度やればできそうです！'],
    hint:['힌트예요. 천천히 따라 해 봐요.','ヒントです。ゆっくり真似してみて。'],
    complete:['레슨 완료! 오늘도 수고했어요.','レッスン完了！今日もお疲れさま。']},
    cheer:[['오늘도 열심히 했네요. 푹 쉬고 맛있는 거 먹어요.','今日も頑張りましたね。ゆっくり休んで美味しいもの食べてね。'],
           ['한국어로 말하려는 모습, 진짜 멋져요.','韓国語で話そうとする姿、本当に素敵です。']]}
};
const OSHI_TONE_GROUPS = {
  twice:{openers:[['와아~ ','わあ〜 ']], laugh:' ㅎㅎ', bang:1},
  blackpink:{openers:[['음, ','うん、']], laugh:'', bang:0},
  aespa:{openers:[['좋아, ','いいね、']], laugh:'', bang:0},
  ive:{openers:[['자, ','さあ、']], laugh:'', bang:0},
  'le-sserafim':{openers:[['자! ','さあ！']], laugh:'', bang:1},
  newjeans:{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0},
  'i-dle':{openers:[['자, ','さて、']], laugh:'', bang:1},
  itzy:{openers:[['와! ','わあ！']], laugh:'', bang:1},
  illit:{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0},
  seventeen:{openers:[['자자, ','はいはい、']], laugh:' ㅋㅋㅋ', bang:1},
  'stray-kids':{openers:[['오! ','おっ！']], laugh:' ㅋㅋㅋ', bang:1},
  enhypen:{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0},
  'tomorrow-x-together':{openers:[['음~ ','うーん〜 ']], laugh:' ㅎㅎ', bang:0},
  ateez:{openers:[['자! ','さあ！']], laugh:'', bang:1},
  zerobaseone:{openers:[['와아, ','わあ、']], laugh:' ㅎㅎ', bang:1},
  riize:{openers:[['오, ','お、']], laugh:'', bang:0}
};
// Individual style overrides for members with a well-known speaking image.
const OSHI_TONE_MEMBERS = {
  'blackpink-jisoo':{openers:[['헤헤, ','へへ、']], laugh:' ㅋㅋㅋ', bang:1},
  'blackpink-jennie':{openers:[['음, ','うん、']], laugh:'', bang:0},
  'blackpink-rose':{openers:[['음~ ','うーん〜 ']], laugh:' ㅎㅎ', bang:0},
  'blackpink-lisa':{openers:[['와! ','わあ！']], laugh:' ㅋㅋㅋ', bang:1},
  'aespa-karina':{openers:[['좋아, ','いいね、']], laugh:'', bang:0},
  'aespa-winter':{openers:[['음. ','うん。']], laugh:'', bang:0},
  'aespa-ningning':{openers:[['와아~ ','わあ〜 ']], laugh:' ㅎㅎ', bang:1},
  'ive-wonyoung':{openers:[['자, ','さあ、']], laugh:'', bang:0},
  'ive-yujin':{openers:[['자자! ','はいはい！']], laugh:' ㅋㅋㅋ', bang:1},
  'le-sserafim-sakura':{openers:[['음, ','うん、']], laugh:'', bang:0},
  'le-sserafim-chaewon':{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:1},
  'i-dle-soyeon':{openers:[['자, ','さて、']], laugh:'', bang:1},
  'itzy-yeji':{openers:[['자, ','さあ、']], laugh:' ㅎㅎ', bang:1},
  'itzy-ryujin':{openers:[['음, ','うん、']], laugh:'', bang:0},
  'itzy-yuna':{openers:[['와아~ ','わあ〜 ']], laugh:' ㅎㅎ', bang:1},
  'illit-yunah':{openers:[['자자! ','はいはい！']], laugh:' ㅋㅋㅋ', bang:1},
  'illit-minju':{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0},
  'illit-moka':{openers:[['음~ ','うーん〜 ']], laugh:' ㅎㅎ', bang:0},
  'illit-wonhee':{openers:[['와아~ ','わあ〜 ']], laugh:' ㅎㅎ', bang:1},
  'illit-iroha':{openers:[['음, ','うん、']], laugh:'', bang:0},
  'twice-nayeon':{openers:[['와아~ ','わあ〜 ']], laugh:' ㅋㅋㅋ', bang:1},
  'twice-jihyo':{openers:[['자자! ','はいはい！']], laugh:'', bang:1},
  'twice-sana':{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0},
  'twice-dahyun':{openers:[['오! ','おっ！']], laugh:' ㅋㅋㅋ', bang:1},
  'seventeen-s-coups':{openers:[['자, ','さあ、']], laugh:' ㅎㅎ', bang:0},
  'seventeen-hoshi':{openers:[['자자자! ','さあさあ！']], laugh:'', bang:2},
  'seventeen-seungkwan':{openers:[['자자, ','はいはい、']], laugh:' ㅋㅋㅋ', bang:1},
  'seventeen-woozi':{openers:[['음. ','うん。']], laugh:'', bang:0},
  'seventeen-mingyu':{openers:[['와! ','わあ！']], laugh:' ㅎㅎ', bang:1},
  'stray-kids-bang-chan':{openers:[['자, ','さあ、']], laugh:' ㅎㅎ', bang:0},
  'stray-kids-felix':{openers:[['음~ ','うーん〜 ']], laugh:' ㅎㅎ', bang:0},
  'stray-kids-han':{openers:[['오! ','おっ！']], laugh:' ㅋㅋㅋ', bang:1},
  'stray-kids-changbin':{openers:[['자! ','さあ！']], laugh:'', bang:1},
  'enhypen-jungwon':{openers:[['자, ','さあ、']], laugh:' ㅎㅎ', bang:0},
  'enhypen-ni-ki':{openers:[['헤헤, ','へへ、']], laugh:' ㅎㅎ', bang:0},
  'tomorrow-x-together-yeonjun':{openers:[['자, ','さあ、']], laugh:' ㅋㅋㅋ', bang:1},
  'tomorrow-x-together-soobin':{openers:[['음~ ','うーん〜 ']], laugh:' ㅎㅎ', bang:0},
  'tomorrow-x-together-beomgyu':{openers:[['와! ','わあ！']], laugh:' ㅋㅋㅋ', bang:1},
  'ateez-hongjoong':{openers:[['자, ','さあ、']], laugh:'', bang:1},
  'ateez-san':{openers:[['와아~ ','わあ〜 ']], laugh:' ㅎㅎ', bang:1},
  'ateez-wooyoung':{openers:[['오! ','おっ！']], laugh:' ㅋㅋㅋ', bang:1},
  'zerobaseone-hanbin':{openers:[['자자! ','はいはい！']], laugh:' ㅎㅎ', bang:1},
  'riize-shotaro':{openers:[['음~ ','うーん〜 ']], laugh:' ㅎㅎ', bang:0},
  'riize-sungchan':{openers:[['와! ','わあ！']], laugh:' ㅎㅎ', bang:1}
};

// Japanese first-person pronoun by member, so translations sound like
// the member (e.g. JUNGKOOK = 俺, JIMIN = 僕, many female members = 私/あたし).
const OSHI_PRONOUNS = {
  // BTS (specified)
  rm:'僕', jin:'俺', suga:'俺', 'j-hope':'僕', jimin:'僕', v:'僕', jungkook:'俺',
  // Female members with a brighter / more casual あたし image
  'twice-nayeon':'あたし', 'twice-momo':'あたし', 'twice-sana':'あたし',
  'twice-dahyun':'あたし', 'twice-chaeyoung':'あたし',
  'blackpink-jennie':'あたし', 'blackpink-lisa':'あたし',
  'aespa-karina':'あたし', 'aespa-ningning':'あたし',
  'ive-rei':'あたし', 'ive-wonyoung':'あたし', 'ive-liz':'あたし',
  'le-sserafim-chaewon':'あたし', 'le-sserafim-yunjin':'あたし',
  'newjeans-hanni':'あたし',
  'i-dle-soyeon':'あたし', 'i-dle-yuqi':'あたし',
  'itzy-yeji':'あたし', 'itzy-ryujin':'あたし', 'itzy-yuna':'あたし',
  'illit-yunah':'あたし', 'illit-minju':'私', 'illit-moka':'私',
  'illit-wonhee':'あたし', 'illit-iroha':'私',
  // Male members: 俺 for a rougher / confident image, 僕 otherwise
  'seventeen-s-coups':'俺', 'seventeen-jeonghan':'僕', 'seventeen-joshua':'僕',
  'seventeen-jun':'僕', 'seventeen-hoshi':'俺', 'seventeen-wonwoo':'俺',
  'seventeen-woozi':'俺', 'seventeen-the8':'僕', 'seventeen-mingyu':'俺',
  'seventeen-dk':'俺', 'seventeen-seungkwan':'俺', 'seventeen-vernon':'俺',
  'seventeen-dino':'俺',
  'stray-kids-bang-chan':'俺', 'stray-kids-lee-know':'俺',
  'stray-kids-changbin':'俺', 'stray-kids-hyunjin':'俺', 'stray-kids-han':'俺',
  'stray-kids-felix':'僕', 'stray-kids-seungmin':'僕', 'stray-kids-i-n':'僕',
  'enhypen-jungwon':'僕', 'enhypen-jay':'俺', 'enhypen-jake':'僕',
  'enhypen-sunghoon':'俺', 'enhypen-sunoo':'僕', 'enhypen-ni-ki':'俺',
  'tomorrow-x-together-yeonjun':'俺', 'tomorrow-x-together-soobin':'僕',
  'tomorrow-x-together-beomgyu':'俺', 'tomorrow-x-together-taehyun':'僕',
  'tomorrow-x-together-huening-kai':'僕',
  'ateez-hongjoong':'俺', 'ateez-seonghwa':'僕', 'ateez-yunho':'俺',
  'ateez-yeosang':'僕', 'ateez-san':'俺', 'ateez-mingi':'俺',
  'ateez-wooyoung':'俺', 'ateez-jongho':'俺',
  'zerobaseone-jiwoong':'俺', 'zerobaseone-hanbin':'僕',
  'zerobaseone-matthew':'僕', 'zerobaseone-taerae':'僕',
  'zerobaseone-gunwook':'俺',
  'riize-shotaro':'僕', 'riize-eunseok':'俺', 'riize-sungchan':'俺',
  'riize-wonbin':'俺', 'riize-sohee':'僕', 'riize-anton':'僕'
};
const OSHI_FEMALE_GROUPS = new Set(['twice','blackpink','aespa','ive','le-sserafim','newjeans','i-dle','itzy','illit']);
function oshiPronoun(presetId){
  if(!presetId) return '';
  if(OSHI_PRONOUNS[presetId]) return OSHI_PRONOUNS[presetId];
  const preset = oshiPresetById(presetId);
  if(!preset) return '';
  return OSHI_FEMALE_GROUPS.has(preset.groupId) ? '私' : '僕';
}
function applyJapanesePronoun(ja, pronoun){
  if(!ja || !pronoun || pronoun === '私') return ja;
  return String(ja)
    .replace(/私たち/g, `${pronoun}たち`)
    .replace(/私/g, pronoun);
}
function oshiToneProfile(presetId){
  if(!presetId) return null;
  const pronoun = oshiPronoun(presetId);
  if(OSHI_TONE_BTS[presetId]) return {...OSHI_TONE_BTS[presetId], pronoun};
  if(OSHI_TONE_MEMBERS[presetId]) return {...OSHI_TONE_MEMBERS[presetId], pronoun};
  const preset = oshiPresetById(presetId);
  const groupProfile = preset ? (OSHI_TONE_GROUPS[preset.groupId] || null) : null;
  return groupProfile ? {...groupProfile, pronoun} : (pronoun ? {pronoun} : null);
}
// Apply a tone profile to a generic [ko, ja] line: opener, laughter on
// happy scenes, extra exclamation. Keeps the sentence itself intact so
// the Korean stays correct as study material.
function applyOshiTone(line, profile, seed, scene){
  if(!profile || !line) return line;
  let [ko, ja] = line;
  ja = applyJapanesePronoun(ja, profile.pronoun);
  const openers = profile.openers || [];
  if(openers.length && ['home','start','correct','complete','greeting'].includes(scene)){
    const [oko, oja] = openers[Math.abs(seed || 0) % openers.length];
    if(!ko.startsWith(oko.trim())){ ko = oko + ko; ja = oja + ja; }
  }
  if(profile.laugh && ['correct','complete','home','closing'].includes(scene) && !ko.includes('ㅋ') && !ko.includes('ㅎ')){
    ko = ko.replace(/[.。!！~]*$/, '') + profile.laugh;
  }
  if(profile.bang && ['correct','complete','start','speakPass'].includes(scene)){
    ko = ko.replace(/[.。]+$/, '') + '!'.repeat(profile.bang);
    ja = ja.replace(/。$/, '') + '！'.repeat(profile.bang);
  }
  return [ko, ja];
}
const MOCK_SCENARIOS = [
  {id:'yonton', title:'ヨントン／サイン会', desc:'短い時間で気持ちを伝える練習',
   greeting:['안녕하세요! 만나서 정말 반가워요.', 'こんにちは！会えて本当にうれしいです。'],
   greetingOptions:[['안녕하세요! 저도 만나서 반가워요.', 'こんにちは！私も会えてうれしいです。', true], ['밥 먹었어요?', 'ご飯食べましたか？（いきなりタメ口）', false], ['이거 얼마예요?', 'これはいくらですか？', false]],
   question:['오늘은 어떻게 지냈어요?', '今日はどう過ごしましたか？'],
   questionOptions:[['학교에 다녀왔어요. 응원하러 왔어요.', '学校に行ってきました。応援しに来ました。', true], ['화장실이 어디예요?', 'トイレはどこですか？', false], ['계산해 주세요.', 'お会計してください。', false]],
   speakTarget:['항상 응원할게요. 건강 조심하세요.', 'いつも応援します。健康に気をつけてください。'],
   closing:['오늘 와 줘서 고마워요. 또 만나요!', '今日来てくれてありがとう。また会いましょう！'],
   closingOptions:[['네, 또 만나요! 감사합니다.', 'はい、また会いましょう！ありがとうございます。', true], ['아니요, 싫어요.', 'いいえ、嫌です。', false], ['모르겠어요.', 'わかりません。', false]]},
  {id:'weverse', title:'Weverseコメントの返信風', desc:'コメントに返事が来た想定で練習',
   greeting:['댓글 남겨 줘서 고마워요! 오늘 하루 어땠어요?', 'コメント残してくれてありがとう！今日一日どうでしたか？'],
   greetingOptions:[['오늘도 고생 많았어요!', '今日もお疲れさまでした！', true], ['할인해 주세요.', '割引してください。', false], ['여기서 내려 주세요.', 'ここで降ろしてください。', false]],
   question:['요즘 무슨 노래를 자주 들어요?', '最近どんな歌をよく聞きますか？'],
   questionOptions:[['새 앨범 노래를 매일 들어요.', '新しいアルバムの歌を毎日聞いています。', true], ['지하철을 타고 가요.', '地下鉄に乗って行きます。', false], ['매운 음식은 싫어요.', '辛い食べ物は嫌いです。', false]],
   speakTarget:['목소리가 정말 좋아요. 라이브 해 줘서 고마워요.', '声が本当に素敵です。ライブしてくれてありがとう。'],
   closing:['푹 쉬고 좋은 밤 보내세요.', 'ゆっくり休んで、よい夜を過ごしてください。'],
   closingOptions:[['네, 좋은 밤 보내세요!', 'はい、よい夜を過ごしてください！', true], ['이거 얼마예요?', 'これはいくらですか？', false], ['입어 봐도 돼요?', '着てみてもいいですか？', false]]},
  {id:'live', title:'ライブ後の挨拶', desc:'公演のあとに感想を伝える練習',
   greeting:['오늘 무대 어땠어요?', '今日のステージ、どうでしたか？'],
   greetingOptions:[['정말 최고였어요! 감동했어요.', '本当に最高でした！感動しました。', true], ['카드로 결제할게요.', 'カードで支払います。', false], ['길을 잃어버렸어요.', '道に迷いました。', false]],
   question:['응원법, 열심히 외웠어요?', '掛け声、一生懸命覚えましたか？'],
   questionOptions:[['네, 열심히 외웠어요!', 'はい、一生懸命覚えました！', true], ['아니요, 화장실에 가요.', 'いいえ、トイレに行きます。', false], ['다른 색상도 있어요?', '他の色もありますか？', false]],
   speakTarget:['다음 무대도 기대돼요. 항상 응원할게요.', '次のステージも楽しみです。いつも応援します。'],
   closing:['응원해 줘서 고마워요. 조심히 들어가세요.', '私を応援してくれてありがとう。気をつけて帰ってください。'],
   closingOptions:[['네, 조심히 들어갈게요. 감사합니다.', 'はい、気をつけて帰ります。ありがとうございます。', true], ['여기서 기다려 주세요.', 'ここで待ってください。', false], ['배가 고파요.', 'お腹が空きました。', false]]},
  {id:'daily', title:'日常の挨拶', desc:'ふだんの会話みたいに話す練習',
   greeting:['안녕하세요! 오늘 날씨가 좋네요.', 'こんにちは！今日は天気がいいですね。'],
   greetingOptions:[['네, 정말 좋아요!', 'はい、本当にいいです！', true], ['죄송합니다, 얼마예요?', 'すみません、いくらですか？', false], ['모르겠어요, 싫어요.', 'わかりません、嫌です。', false]],
   question:['한국어를 공부하고 있어요?', '韓国語を勉強していますか？'],
   questionOptions:[['네, 열심히 공부하고 있어요.', 'はい、一生懸命勉強しています。', true], ['아니요, 계산해 주세요.', 'いいえ、お会計してください。', false], ['저기에 화장실이 있어요.', 'あそこにトイレがあります。', false]],
   speakTarget:['한국어로 이야기할 수 있어서 행복해요.', '韓国語で話せて幸せです。'],
   closing:['다음에 또 이야기해요!', '次にまた話しましょう！'],
   closingOptions:[['네, 또 이야기해요!', 'はい、また話しましょう！', true], ['안녕히 가세요, 싫어요.', 'さようなら、嫌です。', false], ['할인해 주세요.', '割引してください。', false]]}
];
// Builds a 6-turn mock conversation. Learned words are woven into the
// oshi's lines, a shadowing speak turn, and a meaning choice, so the
// conversation is mostly made of words the learner already knows.
// Without learned words, beginner basics are used and marked as new.
function buildMockConversation(scenarioId, opts = {}){
  const scenario = MOCK_SCENARIOS.find(s => s.id === scenarioId) || MOCK_SCENARIOS[0];
  const allWords = opts.allWords || [];
  const learned = (opts.learnedWords || []).filter(w => w && w.ko);
  const basics = allWords.filter(w => ['挨拶・基本', '推し活・K-POP'].includes(w.cat));
  const pool = learned.length ? learned : basics;
  const wordA = pool[0] || null;
  const wordB = pool[1] || pool[0] || null;
  const isLearned = w => !!w && learned.some(x => x.ko === w.ko);
  const highlight = w => w ? [{ko: w.ko, ja: w.ja, kana: w.kana, learned: isLearned(w)}] : [];
  const choiceTurn = (oshi, options, explain) => ({
    oshiKo: oshi[0], oshiJa: oshi[1], action: 'choice',
    prompt: '返事を選んでください',
    options: shuffle(options.map(o => ({ko: o[0], ja: o[1], ok: !!o[2]}))),
    explain: explain || '', highlightWords: []
  });
  const turns = [];
  turns.push(choiceTurn(scenario.greeting, scenario.greetingOptions, '挨拶には挨拶で返すのが自然です。'));
  if(wordA){
    turns.push({
      oshiKo: wordA.ex, oshiJa: wordA.exJa, action: 'speak',
      prompt: isLearned(wordA) ? '習得した単語の文です。まねして声に出してみましょう' : '新しい単語の文です。まねして声に出してみましょう',
      target: wordA.ex, targetJa: wordA.exJa,
      highlightWords: highlight(wordA)
    });
  }
  turns.push(choiceTurn(scenario.question, scenario.questionOptions, '質問に合った返事を選ぶのがポイントです。'));
  if(wordB){
    const distractors = shuffle(allWords.filter(w => w.ja !== wordB.ja && w.cat === wordB.cat))
      .concat(shuffle(allWords.filter(w => w.ja !== wordB.ja && w.cat !== wordB.cat)))
      .slice(0, 3);
    turns.push({
      oshiKo: `「${wordB.ko}」라는 말, 무슨 뜻인지 알아요?`,
      oshiJa: `「${wordB.ko}」という言葉、意味がわかりますか？`,
      action: 'choice', prompt: '単語の意味を選んで答えましょう',
      options: shuffle([{ko: wordB.ja, ja: '', ok: true},
        ...distractors.map(w => ({ko: w.ja, ja: '', ok: false}))]),
      explain: `${wordB.ko}（${wordB.kana}）＝ ${wordB.ja}。例：${wordB.ex}（${wordB.exJa}）`,
      highlightWords: highlight(wordB)
    });
  }
  turns.push({
    oshiKo: '마음을 전해 주세요.', oshiJa: '気持ちを伝えてください。',
    action: 'speak', prompt: '声に出して気持ちを伝えましょう',
    target: scenario.speakTarget[0], targetJa: scenario.speakTarget[1],
    highlightWords: []
  });
  turns.push(choiceTurn(scenario.closing, scenario.closingOptions, '最後は感謝と挨拶で締めるのが自然です。'));
  // Member tone on the oshi's chat lines (greeting / question / closing).
  // Speak targets stay untouched so shadowing material remains clean.
  const toneProfile = oshiToneProfile(opts.presetId);
  if(toneProfile){
    const scenes = ['greeting', null, 'question', 'question', null, 'closing'];
    turns.forEach((turn, i) => {
      if(turn.action === 'choice' && scenes[i]){
        const [ko, ja] = applyOshiTone([turn.oshiKo, turn.oshiJa], toneProfile, i, scenes[i]);
        turn.oshiKo = ko; turn.oshiJa = ja;
      }
    });
  }
  const usedMap = new Map();
  turns.forEach(turn => (turn.highlightWords || []).forEach(w => usedMap.set(w.ko, w)));
  return {scenario, turns, usedWords: [...usedMap.values()]};
}
// ---- end oshi pure logic ----

const LESSON_LEVELS = ['入門','初級','中級','上級','ミックス'];
const LESSON_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const lessonItemId = (kind, item) => kind === 'word' ? `w:${item.ko}` : kind === 'grammar' ? `g:${item.pattern}` : `n:${item.expr}`;
function lessonLevelFromTest(testLevel){
  if(!testLevel) return '';
  if(testLevel.includes('上級') || testLevel.includes('TOPIK 5') || testLevel.includes('TOPIK5-6')) return '上級';
  if(testLevel.includes('中級') || testLevel.includes('TOPIK 3') || testLevel.includes('TOPIK3-4')) return '中級';
  if(testLevel.includes('初級') || testLevel.includes('TOPIK 2') || testLevel.includes('TOPIK2')) return '初級';
  if(testLevel.includes('入門レベル') || testLevel.includes('TOPIK 1目安')) return '初級';
  return '入門';
}
// レッスン生成: 初めて出る項目は必ず紹介カードを先に出し、少し間を置いてから
// 同じ項目をクイズで出す。既出（seenItemsに記録あり）は紹介を省略して復習問題にし、
// 7日以上空いた既出は軽い思い出しカードを挟む。新出は1レッスン3つまで。
function buildLesson(level, opts = {}){
  const seen = opts.seen || {};
  const now = opts.now || Date.now();
  const conf = {
    '入門': {cats:['挨拶・基本','推し活・K-POP'], grammar:['入門'], nativeLimit:20, practice:['入門','推し活']},
    '初級': {cats:['挨拶・基本','日常','食べ物','旅行','推し活・K-POP'], grammar:['入門','初級（TOPIK1-2）'], nativeLimit:40, practice:['入門','初級','推し活','日常','旅行']},
    '中級': {cats:['日常','食べ物','旅行','感情','学校・仕事','推し活・K-POP','挨拶・基本'], grammar:['初級（TOPIK1-2）','中級（TOPIK3-4）'], nativeLimit:60, practice:['初級','中級','日常','旅行','推し活']},
    '上級': {cats:['上級表現','感情','学校・仕事','日常'], grammar:['中級（TOPIK3-4）','上級（TOPIK5-6）'], nativeLimit:60, practice:['中級','上級']},
    'ミックス': {cats:['挨拶・基本','推し活・K-POP','日常','食べ物','旅行','感情','学校・仕事','上級表現'], grammar:['入門','初級（TOPIK1-2）','中級（TOPIK3-4）','上級（TOPIK5-6）'], nativeLimit:60, practice:null}
  }[level] || {cats:['挨拶・基本','推し活・K-POP','日常','食べ物','旅行','感情','学校・仕事','上級表現'], grammar:['入門','初級（TOPIK1-2）','中級（TOPIK3-4）','上級（TOPIK5-6）'], nativeLimit:60, practice:null};
  // 学習順序を意識した並び（カテゴリ順→データ順）。新出はこの順に前から取る。
  const ordered = (pool, rank) => pool.map((item,i)=>({item,i})).sort((a,b)=>rank(a.item)-rank(b.item) || a.i-b.i).map(x=>x.item);
  const wordPool = ordered(D.words.filter(w=>conf.cats.includes(w.cat)), w=>conf.cats.indexOf(w.cat));
  const grammarPool = ordered(D.grammar.filter(g=>conf.grammar.includes(g.level)), g=>conf.grammar.indexOf(g.level));
  const nativePool = D.native.slice(0, conf.nativeLimit);
  const practicePool = conf.practice ? D.practice.filter(p=>conf.practice.includes(p.level)) : [...D.practice];
  const seenTs = (kind,item) => seen[lessonItemId(kind,item)] || 0;
  const split = (kind,pool) => ({
    fresh: pool.filter(item=>!seenTs(kind,item)),
    // 復習は久しぶりのもの（古い順）を優先
    review: pool.filter(item=>seenTs(kind,item)).sort((a,b)=>seenTs(kind,a)-seenTs(kind,b))
  });
  const W = split('word', wordPool), G = split('grammar', grammarPool), N = split('native', nativePool);
  // 新出は3つまで: 単語2つ＋文法かネイティブ表現1つ（レッスンごとに交互）。
  // 足りない種類はほかの種類で補う。
  const preferGrammar = (opts.lessonsDone || 0) % 2 === 0;
  const newItems = [];
  const addNew = (kind,item) => { if(item && newItems.length < 3 && !newItems.some(x=>x.id===lessonItemId(kind,item))) newItems.push({kind,item,id:lessonItemId(kind,item)}); };
  addNew('word', W.fresh[0]); addNew('word', W.fresh[1]);
  if(preferGrammar){ addNew('grammar', G.fresh[0]); addNew('native', N.fresh[0]); }
  else { addNew('native', N.fresh[0]); addNew('grammar', G.fresh[0]); }
  addNew('word', W.fresh[2]); addNew('grammar', G.fresh[1]); addNew('native', N.fresh[1]); addNew('word', W.fresh[3]);
  const newWordItems = newItems.filter(x=>x.kind==='word').map(x=>x.item);
  const newOther = newItems.find(x=>x.kind!=='word') || null;
  const usedReview = new Set();
  const takeReview = (kind,pool) => {
    const item = pool.find(x=>!usedReview.has(lessonItemId(kind,x))) || pool[0] || null;
    if(item) usedReview.add(lessonItemId(kind,item));
    return item;
  };
  const choices = (correct, distractors) => {
    const seenSet = new Set([correct]), out = [{text:correct, ok:true}];
    for(const d of shuffle(distractors)){
      if(seenSet.has(d)) continue;
      seenSet.add(d); out.push({text:d, ok:false});
      if(out.length >= 4) break;
    }
    return shuffle(out);
  };
  const introStep = (kind,item,isNew) => ({type:isNew?'intro':'remind', scored:false, isNew:!!isNew, kind, item, itemId:lessonItemId(kind,item),
    label:isNew ? (kind==='word'?'新しい単語':kind==='grammar'?'新しい文法':'新しい表現') : '思い出そう',
    prompt:isNew ? 'まず意味を覚えよう' : '久しぶりの言葉です。意味を思い出してね',
    sub:kind==='word' ? item.cat : kind==='grammar' ? item.level : 'ネイティブ表現'});
  const wordQ = (w, reverse) => reverse
    ? {type:'word', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'単語クイズ', prompt:`「${w.ja}」は韓国語で？`, sub:w.cat, ko:w.ko, ja:w.ja,
       options:choices(w.ko, wordPool.map(x=>x.ko)), explain:`${w.ko}（${w.kana}）＝ ${w.ja}。例：${w.ex}（${w.exJa}）`}
    : {type:'word', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'単語クイズ', prompt:'この単語の意味は？', sub:w.cat, ko:w.ko, ja:w.ja, kana:w.kana,
       options:choices(w.ja, wordPool.map(x=>x.ja)), explain:`${w.ko}（${w.kana}）＝ ${w.ja}。例：${w.ex}（${w.exJa}）`};
  const listenQ = w => ({type:'listen', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'聞いて選ぶ', prompt:'聞こえた単語の意味は？', sub:w.cat, ko:w.ko, ja:w.ja,
    options:choices(w.ja, wordPool.map(x=>x.ja)), explain:`聞こえたのは ${w.ko}（${w.kana}）＝ ${w.ja} でした。`});
  const grammarQ = g => ({type:'grammar', scored:true, kind:'grammar', item:g, itemId:lessonItemId('grammar',g), label:'文法クイズ', prompt:'空欄に入るのは？', sub:g.level, ko:g.quiz, ja:g.meaning,
    options:shuffle(g.options.map((text,i)=>({text, ok:i===g.answer}))),
    explain:`${g.pattern}（${g.meaning}）：${g.rule}。例：${g.ex1}（${g.ex1Ja}）`});
  const nativeQ = n => ({type:'native', scored:true, kind:'native', item:n, itemId:lessonItemId('native',n), label:'ネイティブ表現クイズ', prompt:'この表現の意味は？', sub:'使う場面に注意', ko:n.expr, ja:n.meaning, kana:n.kana,
    options:choices(n.meaning, nativePool.map(x=>x.meaning)),
    explain:`${n.expr}（${n.kana}）＝ ${n.meaning}。${n.nuance} 注意：${n.caution}`});
  const otherQ = x => x.kind==='grammar' ? grammarQ(x.item) : nativeQ(x.item);
  const writeQ = w => ({type:'write', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'書きレッスン', prompt:'指でなぞって書いてください', sub:w.cat, ko:w.ko, ja:w.ja});
  const typeQ = w => ({type:'typing', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'キーボード打ち込み', prompt:'韓国語キーボードで打ち込んでください', sub:w.cat, ko:w.ko, ja:w.ja});
  const dictQ = w => ({type:'dictation', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'書き取り', prompt:'聞こえた文を韓国語で入力してください', sub:w.cat, ko:w.ex, ja:w.exJa,
    explain:`正解：${w.ex}（${w.exJa}）`});
  const speakWordQ = w => ({type:'speak', scored:true, kind:'word', item:w, itemId:lessonItemId('word',w), label:'発音', prompt:'声に出して読んでください', sub:w.cat, target:w.ex, ko:w.ex, ja:w.exJa});
  const speakPracticeQ = p => ({type:'speak', scored:true, kind:'practice', item:p, itemId:`p:${p.ko}`, label:'発音', prompt:'声に出して読んでください', sub:p.level, target:p.ko, ko:p.ko, ja:p.ja});
  const practices = shuffle(practicePool);
  const reviewWord1 = takeReview('word', W.review);
  const reviewWord2 = takeReview('word', W.review);
  // 文法/ネイティブの復習は、新出で出ていない方を優先
  const reviewOtherKind = newOther && newOther.kind==='grammar' ? 'native' : 'grammar';
  const reviewOtherPool = reviewOtherKind==='grammar' ? G.review : N.review;
  const reviewOtherItem = takeReview(reviewOtherKind, reviewOtherPool)
    || takeReview(reviewOtherKind==='grammar'?'native':'grammar', reviewOtherKind==='grammar' ? N.review : G.review);
  const reviewOther = reviewOtherItem ? {kind:reviewOtherItem.pattern ? 'grammar' : 'native', item:reviewOtherItem} : null;
  const w1 = newWordItems[0] || reviewWord1 || wordPool[0];
  const w2 = newWordItems[1] || reviewWord2 || reviewWord1 || wordPool[1] || w1;
  const slots = [
    listenQ(reviewWord1 || w1),
    speakPracticeQ(practices[0]),
    wordQ(w1, false),
    wordQ(w2, true),
    speakWordQ(w1),
    newOther ? otherQ(newOther) : (reviewOther ? otherQ(reviewOther) : listenQ(w2)),
    (newOther && reviewOther) ? otherQ(reviewOther) : listenQ(w2),
    speakPracticeQ(practices[1] || practices[0]),
    writeQ(w1),
    typeQ(w2),
    dictQ(w2)
  ];
  const steps = [...newItems.map(x=>introStep(x.kind,x.item,true)), ...slots];
  // 新出が少ない分は復習問題で補って12ステップ前後に保つ
  const fillerMakers = [
    () => { const w=takeReview('word',W.review); return w ? wordQ(w,false) : null; },
    () => { const g=takeReview('grammar',G.review); return g ? grammarQ(g) : null; },
    () => { const n=takeReview('native',N.review); return n ? nativeQ(n) : null; },
    () => { const w=takeReview('word',W.review); return w ? listenQ(w) : null; },
    () => speakPracticeQ(practices[2] || practices[0])
  ];
  for(const make of fillerMakers){
    if(steps.length >= 12) break;
    const q = make(); if(q) steps.push(q);
  }
  // 久しぶりの既出は、クイズの前に軽い思い出しカードを挟む（最大2枚）
  const reminded = new Set();
  for(let i=0;i<steps.length && reminded.size<2;i++){
    const s = steps[i];
    if(!s.scored || !s.kind || s.kind==='practice' || reminded.has(s.itemId)) continue;
    const ts = seen[s.itemId] || 0;
    if(ts && now - ts >= LESSON_STALE_MS){
      steps.splice(i, 0, introStep(s.kind, s.item, false));
      reminded.add(s.itemId);
      i++;
    }
  }
  return steps;
}

function viewLesson(){
  let level = LESSON_LEVELS.includes(state.lastLessonLevel) ? state.lastLessonLevel : (lessonLevelFromTest(state.testLevel) || '入門');
  let questions = [], idx = 0, correct = 0, xpEarned = 0, speakBest = {}, speakPassed = {}, finished = false;
  const gain = n => { xpEarned += n; addXp(n, ''); };
  const renderStart = () => {
    $('#app').innerHTML = `
    <div class="eyebrow">Lesson</div><h1>レッスン</h1>
    <p class="lead">初めて出る単語や文法は、まず意味を解説してから出題します。単語・文法・聞き取りの合間に発音問題も入るので、声に出して覚えられます。</p>
    <section class="card lesson-card">
      ${companionHtml(state.streak >= 2 ? 'streak' : 'start', state.lessonsDone || 0)}
      <h3>レベルを選ぶ</h3>
      <div class="chips" id="lessonLevels">${LESSON_LEVELS.map(l=>`<button class="chip ${l===level?'active':''}" data-level="${esc(l)}">${esc(l)}</button>`).join('')}</div>
      <div class="grid2">
        <article class="card soft"><div class="stat">新出 3つ</div><p class="muted small">新しい単語・文法は紹介カードで意味を覚えてから、後半でクイズに出ます</p></article>
        <article class="card pink"><div class="stat">発音 3回</div><p class="muted small">録音してAI採点。60点以上で合格するまで次へ進めません。再挑戦は何回でもできます</p></article>
      </div>
      <p class="muted small">完了したレッスン：${state.lessonsDone || 0}回。これまでに見た言葉：${Object.keys(state.seenItems || {}).length}件（見た言葉は次回から復習問題になります）。発音採点は端末内のAIで行い、録音は端末の外に出ません。初回だけAIモデルのダウンロードがあります（Wi-Fi推奨）。</p>
      <button class="btn pink big-btn" id="lessonStart">レッスンを始める</button>
    </section>`;
    $$('#lessonLevels .chip').forEach(ch=>ch.addEventListener('click',()=>{
      level = ch.dataset.level;
      $$('#lessonLevels .chip').forEach(x=>x.classList.toggle('active', x===ch));
    }));
    $('#lessonStart').addEventListener('click', start);
  };
  const start = () => {
    const seen = {...state.seenItems};
    // 単語カードで「覚えた」単語も既出として扱う
    Object.keys(state.learned || {}).forEach(ko=>{ if(!seen[`w:${ko}`]) seen[`w:${ko}`] = Date.now(); });
    questions = buildLesson(level, {seen, lessonsDone: state.lessonsDone || 0});
    idx = 0; correct = 0; xpEarned = 0; speakBest = {}; speakPassed = {}; finished = false;
    state.lastLessonLevel = level; save();
    renderQ();
  };
  const header = () => `
    <div class="lesson-head">
      <span class="chip active">${esc(level)}</span>
      <span class="muted small">${Math.min(idx+1, questions.length)} / ${questions.length}ステップ</span>
      <span class="muted small">正解 ${correct} / ${questions.filter(q=>q.scored).length}問</span>
    </div>
    <div class="progress" style="margin:10px 0 16px"><i style="width:${idx/questions.length*100}%"></i></div>`;
  const nextButton = label => `<p style="margin-top:14px"><button class="btn pink big-btn" id="lessonNext">${label || (idx+1>=questions.length ? '結果を見る' : '次へ')}</button></p>`;
  const markSeen = q => { if(q.itemId && q.kind !== 'practice'){ state.seenItems[q.itemId] = Date.now(); save(); } };
  const bindNext = () => $('#lessonNext')?.addEventListener('click', ()=>{ idx++; renderQ(); });
  const renderQ = () => {
    if(idx >= questions.length) return renderFinish();
    const q = questions[idx];
    let answered = false;
    let body = '';
    if(q.type === 'intro' || q.type === 'remind'){
      const it = q.item;
      if(q.kind === 'word'){
        body = `<div class="intro-box">
          <p class="ko lesson-target">${esc(it.ko)}</p><p class="kana">${esc(it.kana)}</p>
          <p class="intro-meaning">${esc(it.ja)}</p>
          <div class="intro-example"><p class="ko">${esc(it.ex)}</p><p class="muted small">${esc(it.exJa)}</p></div>
          <div class="row"><button class="speak-btn" data-speak="${esc(it.ko)}">単語を聞く</button>
          <button class="speak-btn" data-speak="${esc(it.ex)}" data-rate="0.8">例文を聞く</button></div>
        </div>`;
      }else if(q.kind === 'grammar'){
        body = `<div class="intro-box">
          <p class="ko lesson-target">${esc(it.pattern)}</p>
          <p class="intro-meaning">${esc(it.meaning)}</p>
          <p><strong>つなぎ方：</strong>${esc(it.rule)}</p>
          <div class="intro-example"><p class="ko">${esc(it.ex1)}</p><p class="muted small">${esc(it.ex1Ja)}</p>
          <p class="ko">${esc(it.ex2)}</p><p class="muted small">${esc(it.ex2Ja)}</p></div>
          ${it.note ? `<p class="muted small">${esc(it.note)}</p>` : ''}
          <div class="row"><button class="speak-btn" data-speak="${esc(it.ex1)}" data-rate="0.8">例文を聞く</button></div>
        </div>`;
      }else{
        body = `<div class="intro-box">
          <p class="ko lesson-target">${esc(it.expr)}</p><p class="kana">${esc(it.kana)}</p>
          <p class="intro-meaning">${esc(it.meaning)}</p>
          <p><strong>使う場面：</strong>${esc(it.nuance)}</p>
          <p class="muted small">注意：${esc(it.caution)}</p>
          <div class="row"><button class="speak-btn" data-speak="${esc(it.expr)}">発音を聞く</button></div>
        </div>`;
      }
      if(q.type === 'intro'){
        body += `<div class="row" style="margin-top:14px"><button class="btn secondary" id="lessonIntroSpeak">声に出してみる（任意）</button></div>
        <div id="lessonIntroMount" style="margin-top:12px"></div>`;
      }
    }else if(q.type === 'word' || q.type === 'native'){
      body = `<p class="ko lesson-target">${esc(q.ko)}</p>${q.kana ? `<p class="kana">${esc(q.kana)}</p>` : ''}
        <p><button class="speak-btn" data-speak="${esc(q.ko)}">発音を聞く</button></p>
        <div class="options">${q.options.map(o=>`<button class="option" data-ok="${o.ok}">${esc(o.text)}</button>`).join('')}</div>`;
    }else if(q.type === 'listen'){
      body = `<p class="muted">音声を聞いて、意味を選んでください。</p>
        <div class="row"><button class="btn blue big-btn" data-speak="${esc(q.ko)}" data-rate="0.8">ゆっくり聞く</button>
        <button class="btn big-btn" data-speak="${esc(q.ko)}">普通に聞く</button></div>
        <div class="options">${q.options.map(o=>`<button class="option" data-ok="${o.ok}">${esc(o.text)}</button>`).join('')}</div>`;
    }else if(q.type === 'grammar'){
      body = `<p class="ko lesson-target">${esc(q.ko)}</p>
        <div class="options">${q.options.map(o=>`<button class="option" data-ok="${o.ok}">${esc(o.text)}</button>`).join('')}</div>`;
    }else if(q.type === 'dictation'){
      body = `<div class="row"><button class="btn blue big-btn" data-speak="${esc(q.ko)}" data-rate="0.68">ゆっくり聞く</button>
        <button class="btn big-btn" data-speak="${esc(q.ko)}" data-rate="0.95">普通に聞く</button></div>
        <label class="field">聞き取った韓国語<textarea id="lessonDictInput" placeholder="ここに韓国語で入力"></textarea></label>
        <button class="btn pink big-btn" id="lessonDictCheck">採点する</button>`;
    }else if(q.type === 'write'){
      body = `<p class="ko lesson-target">${esc(q.ko)}</p><p class="muted">${esc(q.ja)}（なぞり書き→自由書きに切り替えられます）</p><div id="lessonWriteMount"></div>`;
    }else if(q.type === 'typing'){
      body = `<p class="ko lesson-target">${esc(q.ko)}</p><p class="muted">${esc(q.ja)}</p><div id="lessonTypeMount"></div>`;
    }else if(q.type === 'speak'){
      const seg = segmentedReading(q.target);
      body = `<p class="ko lesson-target">${esc(q.target)}</p><p class="muted">${esc(q.ja)}</p>
        <div class="row"><button class="speak-btn" data-speak="${esc(q.target)}" data-rate="0.68">ゆっくり聞く</button>
        <button class="speak-btn" data-speak="${esc(q.target)}" data-rate="0.95">お手本を聞く</button>
        <span class="chip active">合格ライン ${LESSON_SPEAK_PASS_SCORE}点</span></div>
        <p class="small muted" style="margin:14px 0 6px">単語ごとに聞いて練習できます（タップでゆっくり再生）</p>
        <div class="speak-words">${seg.words.map(w=>`<button type="button" class="speak-word" data-speak="${esc(w)}" data-rate="0.68">${esc(w)}</button>`).join('')}</div>
        <div id="lessonSpeakStatus" class="speak-status">合格するまで次へ進めません。再挑戦は何回でもできます。</div>
        <div id="lessonSpeakMount" style="margin-top:14px"></div>
        <div id="lessonSpeakHint"></div>`;
    }
    $('#app').innerHTML = `
    <div class="eyebrow">Lesson</div><h1 style="font-size:clamp(28px,6vw,44px)">レッスン</h1>
    ${header()}
    <section class="card lesson-card">
      <div class="lesson-type">${esc(q.label)}<span class="muted small">　${esc(q.sub || '')}</span></div>
      <h2 style="margin:8px 0 14px">${esc(q.prompt)}</h2>
      <div id="lessonCompanion"></div>
      ${body}
      <div id="lessonFeedback"></div>
    </section>`;
    setCompanion($('#lessonCompanion'), q.type === 'intro' || q.type === 'remind' ? 'intro' : q.type === 'speak' ? 'hint' : 'start', idx + (state.lessonsDone || 0));
    window.scrollTo({top:0, behavior:'smooth'});
    const feedback = (ok, html) => {
      setCompanion($('#lessonCompanion'), ok ? 'correct' : 'wrong', idx + correct);
      $('#lessonFeedback').innerHTML = `<div class="feedback ${ok?'good':'bad'}">${html}</div>${nextButton()}`;
      bindNext();
    };
    if(q.type === 'intro' || q.type === 'remind'){
      markSeen(q);
      if(q.type === 'intro') gain(2);
      $('#lessonFeedback').innerHTML = nextButton(q.type === 'intro' ? '覚えた、次へ' : '思い出した、次へ');
      bindNext();
      const speakBtn = $('#lessonIntroSpeak');
      if(speakBtn){
        speakBtn.addEventListener('click',()=>{
          speakBtn.disabled = true;
          const it = q.item;
          const target = q.kind === 'word' ? it.ex : q.kind === 'grammar' ? it.ex1 : it.expr;
          let rewarded = false;
          mountAiPronunciation($('#lessonIntroMount'), {
            target, passScore: 60, recordLabel: '録音してAI採点',
            onScore: score => { setCompanion($('#lessonCompanion'), score >= 60 ? 'speakPass' : 'speakFail', idx + score); if(!rewarded && score >= 60){ rewarded = true; gain(5); } }
          });
        });
      }
    }
    if(q.options){
      $$('#app .option').forEach(btn=>btn.addEventListener('click',()=>{
        if(answered) return; answered = true;
        markSeen(q);
        const ok = btn.dataset.ok === 'true';
        btn.classList.add(ok ? 'correct' : 'wrong');
        $$('#app .option').forEach(b=>{ b.disabled = true; if(b.dataset.ok==='true') b.classList.add('correct'); });
        if(ok){ correct++; gain(5); }
        feedback(ok, `${ok ? '正解です。' : 'おしいです。'} ${esc(q.explain)}`);
      }));
    }
    if(q.type === 'dictation'){
      $('#lessonDictCheck').addEventListener('click',()=>{
        if(answered) return; answered = true;
        markSeen(q);
        const input = $('#lessonDictInput').value;
        const {score, marks} = scoreSpeech(q.ko, input);
        const ok = score >= 80;
        if(ok){ correct++; gain(10); } else gain(2);
        $('#lessonDictCheck').disabled = true;
        feedback(ok, `<div class="score">${score}<span class="small">点</span></div>
          <p>${marks.map(m=>`<span class="wordmark ${m.ok?'ok':'ng'}">${esc(m.word)}</span>`).join(' ')}</p>
          <p>${esc(q.explain)}</p>`);
      });
    }
    if(q.type === 'write'){
      mountWriting($('#lessonWriteMount'), {target:q.ko, ja:q.ja, onResult:(score,ok)=>{ if(answered) return; answered=true; markSeen(q); if(ok){correct++; gain(10);} else gain(2); feedback(ok, `<div class="score">${score}<span class="small">点</span></div><p>${ok?'きれいに書けました！':'お手本の形をよく見て、もう一度なぞってみましょう。'} ${esc(q.ko)}（${esc(q.ja)}）</p>`); }});
    }
    if(q.type === 'typing'){
      mountTyping($('#lessonTypeMount'), {target:q.ko, ja:q.ja, onResult:(res)=>{ if(answered) return; answered=true; markSeen(q); if(res.ok){correct++; gain(10);} else gain(2); feedback(res.ok, `<p>${res.ok?'正しく打てました！':'おしいです。'} 正解：<span class="ko">${esc(q.ko)}</span>（${esc(q.ja)}）／ 正確さ ${res.accuracy}% ／ 速度 ${res.cpm}字/分</p>`); }});
    }
    if(q.type === 'speak'){
      let gate = {attempts: 0, best: 0, passed: false};
      let counted = false;
      const statusEl = $('#lessonSpeakStatus');
      const hintEl = $('#lessonSpeakHint');
      const renderStatus = () => {
        statusEl.innerHTML = gate.attempts
          ? `挑戦 ${gate.attempts}回 ／ ベスト <strong>${gate.best}点</strong> ／ 合格ライン ${LESSON_SPEAK_PASS_SCORE}点${gate.passed ? ' ／ <strong>合格済み</strong>' : ''}`
          : `合格するまで次へ進めません。再挑戦は何回でもできます。`;
      };
      const renderHint = () => {
        const seg = segmentedReading(q.target);
        hintEl.innerHTML = `<div class="feedback speak-hint">
          <p style="margin-top:0"><strong>ヒント</strong>（読み方は目安です。連音化などで実際の音が変わる場合があります）</p>
          <p class="ko" style="margin:6px 0">${esc(seg.hangul)}</p>
          <p style="margin:6px 0">読み方目安：<strong>${esc(seg.kana)}</strong></p>
          <p class="small muted" style="margin-bottom:0">「ゆっくり聞く」→ 単語ごとのボタンで一語ずつ → 全体を通して読む、の順で練習してみてください。上のフィードバックのアドバイスも見てみましょう。</p>
        </div>`;
      };
      mountAiPronunciation($('#lessonSpeakMount'), {
        target: q.target,
        passScore: LESSON_SPEAK_PASS_SCORE,
        recordLabel: '録音してAI採点',
        onScore: score => {
          markSeen(q);
          gate = evaluateLessonSpeakAttempt(gate, score);
          speakBest[idx] = gate.best;
          renderStatus();
          setCompanion($('#lessonCompanion'), gate.isPass || gate.passed ? 'speakPass' : 'speakFail', idx + gate.attempts);
          if(gate.isPass){
            speakPassed[idx] = Math.max(speakPassed[idx] ?? 0, score);
            if(!counted){ counted = true; correct++; gain(15); }
            hintEl.innerHTML = '';
            $('#lessonFeedback').innerHTML = `<div class="feedback good"><strong>合格！</strong> ${score}点で合格ライン（${LESSON_SPEAK_PASS_SCORE}点）を超えました。フィードバックを読んでから次へ進んでください。もっと点数を上げたい場合は、もう一度録音もできます。</div>${nextButton()}`;
            bindNext();
          }else if(!gate.passed){
            if(gate.showHint) renderHint();
            $('#lessonFeedback').innerHTML = `<div class="feedback bad">あと${gate.remaining}点で合格です（今回 ${score}点 ／ ベスト ${gate.best}点）。合格するまで次へ進めないので、お手本を聞いてもう一度挑戦してください。何回でも挑戦できます。</div>`;
          }
          $('#lessonFeedback').scrollIntoView({behavior:'smooth', block:'nearest'});
        }
      });
    }
  };
  const renderFinish = () => {
    if(!finished){
      finished = true;
      state.lessonsDone = (state.lessonsDone || 0) + 1;
      save();
      gain(20);
      toast('レッスン完了 +20 XP');
    }
    const scores = Object.values(speakPassed);
    const avg = scores.length ? Math.round(scores.reduce((a,b)=>a+b,0) / scores.length) : null;
    $('#app').innerHTML = `
    <div class="eyebrow">Lesson Complete</div><h1>レッスン完了</h1>
    <div class="progress" style="margin:10px 0 16px"><i style="width:100%"></i></div>
    <section class="card lesson-card">
      <div class="grid">
        <article class="card soft"><div class="stat">${correct}<span class="small muted"> / ${questions.filter(q=>q.scored).length}問</span></div><p class="muted small">正解（発音は60点以上で正解）</p></article>
        <article class="card pink"><div class="stat">${avg === null ? '—' : avg}<span class="small muted">${avg === null ? '' : ' 点'}</span></div><p class="muted small">発音の平均（合格スコア）${scores.length ? `（発音${scores.length}問）` : ''}</p></article>
        <article class="card lav"><div class="stat">+${xpEarned} XP</div><p class="muted small">このレッスンで獲得（完了ボーナス含む）</p></article>
      </div>
      ${oshiCheerCardHtml()}
      ${questions.some(q=>q.type==='intro') ? `<p><strong>今日新しく覚えた言葉：</strong></p><div class="chips">${questions.filter(q=>q.type==='intro').map(q=>`<span class="chip active">${esc(q.kind==='word' ? q.item.ko : q.kind==='grammar' ? q.item.pattern : q.item.expr)}</span>`).join('')}</div>` : ''}
      <p class="muted">完了したレッスン：${state.lessonsDone}回。声に出した分だけ、単語と文が口に残ります。</p>
      <div class="row">
        <button class="btn pink big-btn" id="lessonAgain">もう1レッスン</button>
        <button class="btn secondary big-btn" data-nav="home">ホームへ</button>
      </div>
    </section>`;
    $('#lessonAgain').addEventListener('click', renderStart);
  };
  renderStart();
}


// ---- Oshi registration + mock conversation (DOM) ----
function oshiDisplayName(){ return state.oshi?.name || '推し'; }
function oshiAvatarHtml(cls = ''){
  const visual = resolveOshiVisual(state.oshi);
  if(visual.image) return `<img class="oshi-avatar ${cls}" src="${esc(visual.image)}" alt="${esc(oshiDisplayName())}の画像">`;
  const initial = esc((oshiDisplayName() || '推').slice(0, 1));
  return `<span class="oshi-avatar oshi-avatar-fallback ${cls}" style="--oshi-color:${esc(visual.color)}" aria-hidden="true">${initial}</span>`;
}
// Mini-character companion image. Presets have a dedicated mini character;
// a freely registered oshi falls back to their photo in a decorated ring,
// and with no photo at all an initial badge, so the layout never breaks.
function miniSheetInfo(preset){
  if(!state.oshi) return {src:'/oshi/sheet-mascot.png', row:0, rows:1};
  if(!preset) return null;
  const group = OSHI_GROUPS.find(g => g.id === preset.groupId);
  if(!group) return null;
  const row = group.members.findIndex(m => m[0] === preset.id);
  if(row < 0) return null;
  return {src:`/oshi/sheet-${group.id}.png`, row, rows:group.members.length};
}
function companionImgHtml(cls = ''){
  const visual = resolveOshiVisual(state.oshi);
  if(visual.mini){
    const sheet = miniSheetInfo(visual.preset);
    const sheetAttrs = sheet ? ` data-mini-sheet data-sheet-src="${esc(sheet.src)}" data-sheet-row="${sheet.row}" data-sheet-rows="${sheet.rows}"` : '';
    const sheetLayers = sheet ? `<span class="mini-char mini-cutout mini-sheet-layer mini-layer-a" aria-hidden="true"></span><span class="mini-char mini-cutout mini-sheet-layer mini-layer-b" aria-hidden="true"></span>` : '';
    return `<span class="mini-layers"${sheetAttrs}><img class="mini-char mini-cutout mini-base-img ${cls}" data-mini-base="${esc(visual.mini)}" src="${esc(visual.mini)}" alt="${esc(state.oshi ? oshiDisplayName() : 'ハングルうさぎ')}のミニキャラ" draggable="false" onerror="this.onerror=null;this.src='${esc(visual.image)}';this.classList.remove('mini-cutout');this.classList.add('mini-char-photo')">${sheetLayers}</span>`;
  }
  // No mini character (non-BTS presets / free registration): photo avatar
  // in a group-color ring, so the companion layout stays the same.
  if(visual.image) return `<span class="mini-char-wrap ${cls}" style="--oshi-color:${esc(visual.color)}"><img class="mini-char mini-char-photo" src="${esc(visual.image)}" alt="${esc(oshiDisplayName())}の画像"></span>`;
  const initial = esc((oshiDisplayName() || '推').slice(0, 1));
  return `<span class="mini-char-wrap ${cls}" style="--oshi-color:${esc(visual.color)}"><span class="mini-char mini-char-fallback" aria-hidden="true">${initial}</span></span>`;
}
// Roaming 3D mini companion: no visible frame or card around the
// character. The mini walks around a wide transparent stage with
// depth (smaller/higher at the back, bigger/lower at the front),
// turns around by flipping, bobs while walking, and its ground
// shadow follows. Decor layers parallax against its movement.
// Home gets a large stage; lessons get a compact strip at the top
// of the question so it never blocks the exercise.
function companionStageHtml(mood = 'home', cls = ''){
  const particles = ['♥','★','♥','★','♥','★']
    .map((g, i) => `<span class="mini-particle ${g === '♥' ? 'p-heart' : 'p-star'}" style="--i:${i}" aria-hidden="true">${g}</span>`).join('');
  const context = cls.includes('home-companion') ? 'home' : cls.includes('compact') ? 'lesson' : 'default';
  const decor = [
    ['★', '6%', '16%', '.55', '15px'], ['♥', '18%', '8%', '.35', '13px'],
    ['한', '84%', '10%', '.28', '24px'], ['★', '93%', '30%', '.7', '12px'],
    ['♥', '72%', '20%', '.45', '11px'], ['글', '38%', '6%', '.22', '18px'],
    ['★', '55%', '14%', '.6', '10px'], ['♥', '28%', '28%', '.8', '10px']
  ].map(([g, x, y, d, size]) =>
    `<span class="mini-decor" style="left:${x};top:${y};--d:${d};font-size:${size}" aria-hidden="true">${g}</span>`).join('');
  return `<div class="mini-world is-${context}" data-mini-world data-context="${context}" data-mood="${esc(mood)}" aria-label="${esc(state.oshi ? oshiDisplayName() : 'ハングルうさぎ')}のミニキャラが動き回るステージ。タップするとそこへ移動します">
    <span class="mini-decor-layer" aria-hidden="true">${decor}</span><span class="mini-trail" aria-hidden="true"></span>
    <span class="mini-floor" aria-hidden="true"></span>
    <span class="mini-stage mood-${esc(mood)}" role="button" tabindex="0" aria-label="${esc(state.oshi ? oshiDisplayName() : 'ハングルうさぎ')}のミニキャラをタップ">
      <span class="mini-shadow" aria-hidden="true"></span>
      <span class="mini-tilt"><span class="mini-float"><span class="mini-facing">${companionImgHtml()}</span></span></span>
      <span class="mini-particles" aria-hidden="true">${particles}<span class="mini-sweat"></span></span>
    </span>
  </div>`;
}
// Speech-bubble companion block used on home, in lessons, on the finish
// screen and next to pronunciation feedback. The scene doubles as the
// animation mood (correct / wrong / speakPass / speakFail / intro / ...).
function companionHtml(scene = 'home', seed = 0, cls = ''){
  const [ko, ja] = companionMessage(scene, seed, state.oshi?.presetId);
  return `<div class="companion ${cls}" data-companion-scene="${esc(scene)}" data-companion-seed="${Number(seed) || 0}">
    ${companionStageHtml(scene, cls)}
    <div class="companion-bubble">
      <p class="ko companion-ko">${esc(ko)}</p>
      <p class="muted small companion-ja">${esc(ja)}</p>
    </div>
  </div>`;
}

// ---- Roaming engine (requestAnimationFrame, transform-only) ----
const miniWorlds = new Map();
const miniPoseMemory = {};
let miniRafId = 0;
let miniLastTime = 0;
const miniReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const miniClamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// 3D-style action frames are packed into one sprite sheet per group
// (sheet-<groupId>.png: rows = members in OSHI_GROUPS order,
// columns = MINI_3D_POSES, cell 235x350). Only the oshi's group
// sheet is loaded; frames switch via background-position on two
// stacked layers for crossfading. If the sheet fails to load, the
// base mini image underneath stays visible as the fallback.
const miniSheetCache = new Map();
const MINI_3D_POSES = ['walk1','walk2','walk3','walk4','walk5','walk6','walk7','walk8','idle','blink','wave','joy','sad','think'];
function miniProbeSheet(st){
  const wrap = st.world.querySelector('[data-mini-sheet]');
  if(!wrap || !st.layers.length) return;
  st.sheetSrc = wrap.dataset.sheetSrc;
  st.sheetRow = Number(wrap.dataset.sheetRow) || 0;
  st.sheetRows = Math.max(1, Number(wrap.dataset.sheetRows) || 1);
  const ready = ok => {
    if(!ok){ st.sheetReady = false; return; }
    for(const layer of st.layers){
      layer.style.backgroundImage = `url("${st.sheetSrc}")`;
    }
    st.pose = null; // force the next miniSetPose to paint a frame
    st.sheetReady = true;
    // Paint the first sheet frame before hiding the base image, so
    // there is never a blank/white flash during the handover.
    miniSetPose(st, miniDesiredPose(st, performance.now()));
    if(st.baseImg) st.baseImg.style.opacity = '0';
  };
  if(miniSheetCache.has(st.sheetSrc)){ ready(miniSheetCache.get(st.sheetSrc)); return; }
  const probe = new Image();
  probe.onload = () => {
    // Wait for decode so the first background paint is not a
    // partially-decoded (flickering) image.
    const done = () => { miniSheetCache.set(st.sheetSrc, true); ready(true); };
    if(probe.decode) probe.decode().then(done, done); else done();
  };
  probe.onerror = () => { miniSheetCache.set(st.sheetSrc, false); ready(false); };
  probe.src = st.sheetSrc;
}
function miniSetPose(st, pose){
  if(!st.sheetReady || !st.layers.length) return;
  const col = MINI_3D_POSES.indexOf(pose);
  if(col < 0 || st.pose === pose) return;
  const prevPose = st.pose;
  st.pose = pose;
  // Integer-pixel sprite positioning: percentage positions land on
  // sub-pixels and shimmer while the stage transform moves.
  const layer0 = st.layers[0];
  const w = layer0.offsetWidth || 92;
  const h = layer0.offsetHeight || 138;
  st.sheetW = w; st.sheetH = h;
  const bgSize = `${w * MINI_3D_POSES.length}px ${h * st.sheetRows}px`;
  const bgPos = `${-col * w}px ${-st.sheetRow * h}px`;
  // Walk frames swap ~6x/sec and blinks are brief: crossfading those
  // keeps both layers semi-transparent and flickers. Swap instantly
  // on the visible layer; only soft expression changes crossfade.
  const instant = !prevPose || pose.startsWith('walk') ||
    (prevPose && prevPose.startsWith('walk')) ||
    pose === 'blink' || prevPose === 'blink';
  const cur = st.layers[st.layerIndex];
  const next = st.layers[st.layerIndex ^ 1];
  if(instant){
    cur.classList.remove('mini-fade');
    next.classList.remove('mini-fade');
    cur.style.backgroundSize = bgSize;
    cur.style.backgroundPosition = bgPos;
    cur.style.opacity = '1';
    next.style.opacity = '0';
    return;
  }
  next.style.backgroundSize = bgSize;
  next.style.backgroundPosition = bgPos;
  // Force the new frame to paint before fading it in.
  void next.offsetWidth;
  cur.classList.add('mini-fade');
  next.classList.add('mini-fade');
  next.style.opacity = '1';
  cur.style.opacity = '0';
  st.layerIndex ^= 1;
}
function miniDesiredPose(st, now){
  if(st.mood === 'wrong' && now < st.moodUntil) return 'sad';
  if((st.mood === 'correct' && now < st.poseUntil) ||
     ((st.mood === 'speakPass' || st.mood === 'complete') && now < st.poseUntil)) return 'joy';
  if(st.mood === 'speakFail' && now < st.poseUntil) return 'sad';
  if(now < st.tapWaveUntil) return 'wave';
  if(st.walking){
    // 8-frame cycle locked to gait phase (full cycle = 2*PI).
    const frame = Math.floor(((st.gaitPhase % (Math.PI * 2)) + Math.PI * 2) / (Math.PI / 4)) % 8;
    return `walk${frame + 1}`;
  }
  if(now < st.actionUntil && st.idleAction) return st.idleAction;
  if(now >= st.nextBlinkAt && now < st.nextBlinkAt + 160) return 'blink';
  return 'idle';
}
function miniSpawnStep(st, rect){
  const trail = st.world.querySelector('.mini-trail');
  if(!trail || miniReducedMotion()) return;
  const el = document.createElement('span');
  el.className = 'mini-step';
  const side = st.lastStep % 2 ? 1 : -1;
  el.style.left = `${(st.x * rect.width + side * 7 * st.dir).toFixed(1)}px`;
  el.style.bottom = `${(5 + (1 - st.z) * rect.height * 0.30).toFixed(1)}px`;
  el.style.transform = `translateX(-50%) rotate(${st.dir > 0 ? 18 : -18}deg) scale(${0.7 + st.z * 0.5})`;
  trail.appendChild(el);
  while(trail.children.length > 14) trail.firstChild.remove();
  setTimeout(() => el.remove(), 950);
}
function miniActorState(world){
  const context = world.dataset.context || 'default';
  const saved = miniPoseMemory[context] || {};
  const now = performance.now();
  const st = {
    world,
    stage: world.querySelector('.mini-stage'),
    context,
    mood: world.dataset.mood || 'home',
    x: saved.x ?? 0.66,
    z: saved.z ?? 0.68,
    dir: saved.dir ?? -1,
    tx: null, tz: null,
    pauseUntil: now + 500 + Math.random() * 900,
    moodUntil: 0,
    poseUntil: 0,
    tapJoyUntil: 0,
    hopStart: 0, hopUntil: 0, hopHeight: 0, spin: false,
    walking: false,
    gaitPhase: Math.random() * Math.PI * 2,
    lastStep: 0,
    speedPx: 0,
    turnStart: 0,
    pose: '',
    baseImg: world.querySelector('.mini-base-img'),
    layers: [...world.querySelectorAll('.mini-layers .mini-sheet-layer')],
    layerIndex: 0,
    vel: 0,
    turnPauseUntil: 0,
    pendingDir: 0,
    tapWaveUntil: 0,
    tapPending: false,
    idleAction: '',
    actionUntil: 0,
    nextBlinkAt: now + 1600 + Math.random() * 2600,
    sheetSrc: '',
    sheetRow: 0,
    sheetRows: 1,
    sheetReady: false,
    seed: Math.random() * 1000
  };
  miniProbeSheet(st);
  miniApplyMood(st, st.mood, true);
  return st;
}
function miniHop(st, height, ms, spin = false){
  const now = performance.now();
  st.hopStart = now;
  st.hopUntil = now + ms;
  st.hopHeight = height;
  st.spin = spin;
}
function miniApplyMood(st, mood, initial = false){
  const now = performance.now();
  st.mood = mood;
  if(st.stage){
    st.stage.className = st.stage.className.replace(/\bmood-\S+/g, '').trim() + ` mood-${mood}`;
  }
  if(mood === 'intro'){
    // Come close to the front-center to show the new word.
    st.tx = 0.5; st.tz = 0.92; st.pauseUntil = 0;
  }else if(mood === 'correct'){
    st.poseUntil = now + 1100;
    miniHop(st, 30, 820);
    st.tx = miniClamp(st.x + (st.dir > 0 ? 0.16 : -0.16), 0.08, 0.92);
    st.tz = miniClamp(st.z + 0.18, 0.1, 0.95);
    st.pauseUntil = 0;
  }else if(mood === 'speakPass' || mood === 'complete'){
    st.poseUntil = now + 1600;
    miniHop(st, 44, 1250, true);
    st.tx = st.x < 0.5 ? 0.82 : 0.18;
    st.tz = 0.9;
    st.pauseUntil = 0;
  }else if(mood === 'wrong'){
    // Sit down / droop for a moment, then get back up.
    st.moodUntil = now + 1700;
    st.tx = null; st.tz = null;
    st.pauseUntil = st.moodUntil + 250;
  }else if(mood === 'speakFail'){
    st.poseUntil = now + 850;
    miniHop(st, 14, 620);
    st.tx = miniClamp(st.x + (0.5 - st.x) * 0.45, 0.1, 0.9);
    st.tz = miniClamp(st.z + 0.12, 0.1, 0.92);
    st.pauseUntil = 0;
  }else if(!initial){
    st.pauseUntil = Math.min(st.pauseUntil, now + 350);
  }
}
function miniPickTarget(st, now){
  // Wander: mostly sideways, sometimes drifting front/back for depth.
  const homeBias = st.context === 'home' ? 0.5 : 0.62;
  st.tx = miniClamp(0.12 + Math.random() * 0.76, 0.12, 0.88);
  // Lesson stage is compact: keep the character toward the front so
  // depth scaling never shrinks it into a tiny squished figure.
  const zMin = st.context === 'lesson' ? 0.45 : 0.14;
  st.tz = miniClamp(homeBias + (Math.random() - 0.5) * 0.72, zMin, 0.9);
  st.pauseUntil = 0;
}
function miniRenderActor(st, now){
  const {world, stage} = st;
  if(!stage) return;
  const rect = world.getBoundingClientRect();
  if(!rect.width || !rect.height) return;
  // Lesson: shallower depth range so the mini stays near home size
  // instead of shrinking when it wanders to the back of the lane.
  const scale = st.context === 'lesson' ? 1 + st.z * 0.06 : 0.68 + st.z * 0.52;
  let hopY = 0, spinDeg = 0;
  if(now < st.hopUntil){
    const p = miniClamp((now - st.hopStart) / Math.max(1, st.hopUntil - st.hopStart), 0, 1);
    hopY = Math.sin(p * Math.PI) * st.hopHeight;
    if(st.spin) spinDeg = p * 360;
  }
  // Walking gait: phase advances with distance travelled (see tick),
  // so bob / roll / squash stay in sync with the actual speed and
  // with the walk1/walk2 frame swap. Idle is just soft breathing.
  const gait = st.gaitPhase;
  const bob = st.walking
    ? Math.abs(Math.sin(gait)) * (4.5 + st.z * 4)
    : Math.sin(now / 900 + st.seed) * 1.1;
  const roll = st.walking ? Math.sin(gait) * 4.6 : Math.sin(now / 1400 + st.seed) * 0.8;
  const contact = st.walking ? Math.exp(-Math.pow((gait % Math.PI) / 0.38, 2)) : 0;
  const stretch = st.walking ? Math.abs(Math.sin(gait)) : 0;
  const squashY = 1 - contact * 0.055 + stretch * 0.02 + (st.walking ? 0 : Math.sin(now / 900 + st.seed) * 0.012);
  const squashX = 1 + contact * 0.045 - stretch * 0.012;
  const turnP = miniClamp((now - st.turnStart) / 260, 0, 1);
  const turnSquash = st.turnStart ? 0.35 + 0.65 * Math.abs(Math.sin(turnP * Math.PI / 2)) : 1;
  const sitting = st.mood === 'wrong' && now < st.moodUntil;
  const sitY = sitting ? 9 : 0;
  const stretching = now < (st.stretchUntil || 0);
  const squash = sitting ? ' scaleY(.9)' : stretching ? ' scaleY(1.05)' : '';
  const xPx = (st.x - 0.5) * rect.width;
  const bottomPx = st.context === 'lesson' ? 6 + (1 - st.z) * 14 : 4 + (1 - st.z) * rect.height * 0.26;
  stage.style.bottom = `${bottomPx.toFixed(1)}px`;
  stage.style.zIndex = String(10 + Math.round(st.z * 20));
  stage.style.transform =
    `translate3d(calc(-50% + ${xPx.toFixed(1)}px), ${(-bob - hopY + sitY).toFixed(1)}px, 0) scale(${scale.toFixed(3)})${squash}`;
  const facing = stage.querySelector('.mini-facing');
  if(facing) facing.style.transform =
    `rotate(${(roll + spinDeg).toFixed(2)}deg) scaleX(${(st.dir * turnSquash * squashX).toFixed(3)}) scaleY(${squashY.toFixed(3)})`;
  // If layout changed since the sprite was sized (e.g. lesson stage
  // grew), the old background-size leaves a small character anchored
  // at the top with its shadow far below. Force a repaint at the
  // current layer size.
  if(st.sheetReady && st.layers.length){
    const lw = st.layers[0].offsetWidth, lh = st.layers[0].offsetHeight;
    if(lw && lh && (lw !== st.sheetW || lh !== st.sheetH)) st.pose = null;
  }
  miniSetPose(st, miniDesiredPose(st, now));
  const shadow = stage.querySelector('.mini-shadow');
  if(shadow){
    const lift = miniClamp((bob + hopY) / 46, 0, 1);
    shadow.style.transform = `scaleX(${(1 - lift * 0.42).toFixed(3)})`;
    shadow.style.opacity = String(0.9 - lift * 0.45);
  }
  world.style.setProperty('--actor-x', st.x.toFixed(3));
  world.style.setProperty('--actor-z', st.z.toFixed(3));
  miniPoseMemory[st.context] = {x: st.x, z: st.z, dir: st.dir};
}
function miniTick(now){
  miniRafId = 0;
  const dt = miniClamp((now - miniLastTime) / 1000, 0, 0.05);
  miniLastTime = now;
  let anyVisible = false;
  for(const [world, st] of [...miniWorlds]){
    if(!world.isConnected){ miniWorlds.delete(world); continue; }
    const rect = world.getBoundingClientRect();
    if(rect.bottom < -80 || rect.top > window.innerHeight + 80){
      st.walking = false;
      continue;
    }
    anyVisible = true;
    const sitting = st.mood === 'wrong' && now < st.moodUntil;
    // Blink scheduling
    if(now >= st.nextBlinkAt + 160) st.nextBlinkAt = now + 1800 + Math.random() * 3000;
    if(!sitting && st.tx === null && now >= st.pauseUntil && now >= st.actionUntil) miniPickTarget(st, now);
    st.walking = false;
    if(!sitting && st.tx !== null && rect.width){
      const dxPx = (st.tx - st.x) * rect.width;
      const dzPx = (st.tz - st.z) * rect.height * 0.85;
      const dist = Math.hypot(dxPx, dzPx);
      const wantDir = Math.abs(dxPx) > 3 ? (dxPx > 0 ? 1 : -1) : st.dir;
      if(wantDir !== st.dir && now >= st.turnPauseUntil && st.pendingDir !== wantDir){
        // Pause a beat before turning around, like a real person.
        st.pendingDir = wantDir;
        st.turnPauseUntil = now + 260;
        st.vel = 0;
      }
      if(st.pendingDir && now >= st.turnPauseUntil){
        st.dir = st.pendingDir;
        st.pendingDir = 0;
        st.turnStart = now;
      }
      const turning = now < st.turnPauseUntil;
      const maxSpeed = (st.context === 'home' ? 92 : 76) * (0.72 + st.z * 0.5);
      // Ease in/out: accelerate from rest, decelerate near the target.
      const targetVel = turning ? 0 : Math.min(maxSpeed, 26 + dist * 1.15);
      st.vel += (targetVel - st.vel) * Math.min(1, dt * 5.2);
      const step = st.vel * dt;
      if(dist <= Math.max(step, 2) && !turning){
        st.x = st.tx; st.z = st.tz;
        st.tx = null; st.tz = null;
        st.vel = 0;
        if(st.tapPending){
          st.tapPending = false;
          st.tapWaveUntil = now + 1500;
          st.pauseUntil = now + 1700;
        }else{
          // Random idle behaviour: wave / think / stretch / just look around.
          const roll = Math.random();
          st.idleAction = roll < 0.3 ? 'wave' : roll < 0.55 ? 'think' : roll < 0.75 ? 'idle' : '';
          st.actionUntil = now + (st.idleAction ? 1400 + Math.random() * 1400 : 0);
          if(st.idleAction === 'idle') st.stretchUntil = now + 1100;
          st.pauseUntil = st.actionUntil + 350 + Math.random() * 1500;
        }
      }else if(dist > 0 && step > 0.01){
        st.x += (dxPx / dist) * step / rect.width;
        st.z += (dzPx / dist) * step / (rect.height * 0.85);
        st.x = miniClamp(st.x, 0.1, 0.9);
        st.z = miniClamp(st.z, 0.12, 0.92);
        st.walking = st.vel > 6;
        st.speedPx = st.vel;
        // Full 8-frame gait cycle per 118px travelled (preview lock),
        // scaled by depth so stride and speed stay in sync.
        const cyclePx = 118 * (st.context === 'lesson' ? 1 + st.z * 0.06 : 0.68 + st.z * 0.52);
        st.gaitPhase += (step / cyclePx) * Math.PI * 2;
        const stepIndex = Math.floor(st.gaitPhase / Math.PI);
        if(stepIndex !== st.lastStep){
          st.lastStep = stepIndex;
          miniSpawnStep(st, rect);
        }
      }
    }else{
      st.vel = 0;
    }
    miniRenderActor(st, now);
  }
  if(anyVisible && !miniReducedMotion()){
    miniRafId = requestAnimationFrame(miniTick);
  }
}
function miniStartLoop(){
  if(miniRafId || miniReducedMotion()) return;
  miniLastTime = performance.now();
  miniRafId = requestAnimationFrame(miniTick);
}
function scanMiniWorlds(){
  document.querySelectorAll('[data-mini-world]').forEach(world => {
    if(!miniWorlds.has(world)){
      const st = miniActorState(world);
      miniWorlds.set(world, st);
      miniRenderActor(st, performance.now());
    }
  });
  if(miniWorlds.size) miniStartLoop();
}
// Tap / tilt reactions (delegated, bound once). Tapping the stage
// sends the mini hopping to that spot; on the home card it also
// cycles the speech-bubble line.
let companionMotionBound = false;
function bindCompanionMotion(){
  if(companionMotionBound) return;
  companionMotionBound = true;
  // Sprite positions are integer px; repaint the current pose after
  // a resize so the frame never sits half a cell off.
  window.addEventListener('resize', () => {
    for(const st of miniWorlds.values()) st.pose = null;
  }, {passive: true});
  const cycleHomeBubble = box => {
    if(!box || !box.classList.contains('home-companion')) return;
    const scene = box.dataset.companionScene || 'home';
    const seed = (Number(box.dataset.companionSeed) || 0) + 1;
    box.dataset.companionSeed = seed;
    const [ko, ja] = companionMessage(scene, seed, state.oshi?.presetId);
    const koEl = box.querySelector('.companion-ko');
    const jaEl = box.querySelector('.companion-ja');
    if(koEl) koEl.textContent = ko;
    if(jaEl) jaEl.textContent = ja;
    const bubble = box.querySelector('.companion-bubble');
    if(bubble){ bubble.classList.remove('bubble-pop'); void bubble.offsetWidth; bubble.classList.add('bubble-pop'); }
  };
  const tapWorld = (world, clientX, clientY) => {
    const st = miniWorlds.get(world);
    if(!st) return;
    const rect = world.getBoundingClientRect();
    if(rect.width && clientX !== null){
      st.tx = miniClamp((clientX - rect.left) / rect.width, 0.12, 0.88);
      st.tz = miniClamp(((clientY - rect.top) / rect.height - 0.18) / 0.82, st.context === 'lesson' ? 0.45 : 0.14, 0.9);
      if(Math.abs(st.tx - st.x) > 0.02){ const nd = st.tx > st.x ? 1 : -1; if(nd !== st.dir){ st.dir = nd; st.turnStart = performance.now(); } }
      st.pauseUntil = 0;
      st.moodUntil = 0;
    }
    st.tapPending = true;
    st.tapWaveUntil = 0;
    if(st.stage){
      st.stage.classList.remove('tapped');
      void st.stage.offsetWidth;
      st.stage.classList.add('tapped');
    }
    cycleHomeBubble(world.closest('.companion'));
    miniStartLoop();
  };
  document.addEventListener('click', e => {
    const world = e.target.closest?.('[data-mini-world]');
    if(world) tapWorld(world, e.clientX, e.clientY);
  });
  document.addEventListener('keydown', e => {
    if(e.key !== 'Enter' && e.key !== ' ') return;
    const stage = e.target.closest?.('.mini-stage');
    const world = stage?.closest('[data-mini-world]');
    if(world){ e.preventDefault(); tapWorld(world, null, null); }
  });
  document.addEventListener('pointermove', e => {
    if(miniReducedMotion()) return;
    const world = e.target.closest?.('[data-mini-world]');
    if(!world) return;
    const r = world.getBoundingClientRect();
    if(!r.width || !r.height) return;
    const dx = (e.clientX - r.left) / r.width - 0.5;
    const dy = (e.clientY - r.top) / r.height - 0.5;
    world.style.setProperty('--pointer-x', dx.toFixed(3));
    world.style.setProperty('--pointer-y', dy.toFixed(3));
    const stage = world.querySelector('.mini-stage');
    if(stage){
      stage.style.setProperty('--tilt-y', `${(dx * 18).toFixed(1)}deg`);
      stage.style.setProperty('--tilt-x', `${(-dy * 12).toFixed(1)}deg`);
    }
  }, { passive: true });
  document.addEventListener('pointerout', e => {
    const world = e.target.closest?.('[data-mini-world]');
    if(world && !world.contains(e.relatedTarget)){
      world.style.setProperty('--pointer-x', '0');
      world.style.setProperty('--pointer-y', '0');
      const stage = world.querySelector('.mini-stage');
      if(stage){
        stage.style.setProperty('--tilt-x', '0deg');
        stage.style.setProperty('--tilt-y', '0deg');
      }
    }
  });
  window.addEventListener('scroll', miniStartLoop, {passive: true});
  window.addEventListener('resize', miniStartLoop, {passive: true});
  // New companion blocks appear via innerHTML renders; pick them up.
  new MutationObserver(() => scanMiniWorlds())
    .observe(document.body, {childList: true, subtree: true});
  scanMiniWorlds();
}
bindCompanionMotion();
function setCompanion(el, scene, seed){
  if(!el) return;
  el.innerHTML = companionHtml(scene, seed, 'compact');
  scanMiniWorlds();
}
function bondHtml(){
  const bond = bondLevel(state.xp, state.streak);
  return `<div class="bond"><strong>絆レベル ${bond.level}</strong>（${esc(bond.title)}）
    <div class="progress" style="margin:6px 0"><i style="width:${bond.progress}%"></i></div>
    <span class="small muted">${bond.nextAt === null ? '最高レベルです' : `次のレベルまであと${bond.nextAt - bond.points}ポイント`}（XPと連続日数で上がります）</span></div>`;
}
function oshiHomeCardHtml(){
  const o = state.oshi;
  if(!o){
    return `<section class="card oshi-card" style="margin-top:18px">
      ${companionHtml(state.streak >= 2 ? 'streak' : 'home', state.lessonsDone || 0, 'home-companion')}
      <div class="oshi-head">${oshiAvatarHtml()}
        <div><h3 style="margin:0">推しを登録しよう</h3>
        <p class="muted small" style="margin:4px 0 0">人気グループのメンバーは写真が準備済みです。グループを選んでワンタップで登録すると、学習のお供として応援してくれます（BTSはミニキャラ付き）。自分の写真での登録もできます（画像はこの端末の中だけに保存され、サーバーには送信されません）。</p></div>
      </div>
      <div class="preset-strip">${OSHI_GROUPS.map(g=>{const rep=g.members.map(m=>oshiPresetById(m[0])).find(p=>p && p.image); return `<button type="button" class="preset-strip-item" data-nav="oshi" data-oshi-group="${esc(g.id)}" aria-label="${esc(g.name)}から選ぶ">${rep?`<img class="preset-strip-photo" src="${esc(rep.image)}" alt="${esc(g.name)}" loading="lazy">`:`<span class="preset-group-initial" style="--preset-color:${esc(g.color)}" aria-hidden="true">${esc(g.name.slice(0,1))}</span>`}<span>${esc(g.name)}</span></button>`;}).join('')}</div>
      <div class="row" style="margin-top:12px">
        <button class="btn pink" data-nav="oshi">推しを選ぶ・登録する</button>
        <button class="btn secondary" data-nav="oshi">登録なしで模擬会話を試す</button>
      </div>
    </section>`;
  }
  return `<section class="card oshi-card" style="margin-top:18px">
    <div class="oshi-head">${oshiAvatarHtml()}
      <div><h3 style="margin:0">${esc(o.name || '推し')}${o.nameKo ? ` <span class="muted small">${esc(o.nameKo)}</span>` : ''}</h3>
      <p class="muted small" style="margin:4px 0 0">${o.group ? `${esc(o.group)} ／ ` : ''}今日も一緒に韓国語を頑張ろう</p></div>
    </div>
    ${companionHtml(state.streak >= 2 ? 'streak' : 'home', state.lessonsDone || 0, 'home-companion')}
    ${bondHtml()}
    <div class="row" style="margin-top:12px">
      <button class="btn pink" data-nav="oshi">推しと模擬会話</button>
      <button class="btn secondary" data-nav="oshi">登録を変更</button>
    </div>
  </section>`;
}
function oshiCheerCardHtml(){
  const o = state.oshi;
  const [ko, ja] = oshiCheerMessage(state.lessonsDone || 0, state.oshi?.presetId);
  return `<div class="oshi-cheer">
    <div class="oshi-head">${oshiAvatarHtml('small')}
      <div><strong>${esc(state.oshi ? oshiDisplayName()+'からの応援メッセージ風' : 'ハングルうさぎからの応援メッセージ')}</strong>
      <p class="ko" style="margin:4px 0 0">${esc(ko)}</p>
      <p class="muted small" style="margin:2px 0 0">${esc(ja)}</p></div>
    </div>
    ${companionHtml('complete', state.lessonsDone || 0)}
    ${bondHtml()}
    <p class="small muted" style="margin:8px 0 0">ミニキャラと応援メッセージはファンメイドの練習用です。本人の実際の発言ではありません。</p>
  </div>`;
}
function learnedWordsFromState(){
  const seen = state.seenItems || {};
  return D.words
    .filter(w => state.learned[w.ko] || seen[`w:${w.ko}`])
    .sort((a, b) => (seen[`w:${b.ko}`] || 0) - (seen[`w:${a.ko}`] || 0));
}
function viewOshi(){
  let tempImage = state.oshi?.image || '';
  let tempPresetId = state.oshi?.presetId || '';
  let tempMini = state.oshi?.mini || '';
  let scenarioId = MOCK_SCENARIOS[0].id;
  let showJa = true;
  const o = state.oshi || {};
  $('#app').innerHTML = `
  <div class="eyebrow">My Oshi</div><h1>推しと模擬会話</h1>
  <p class="lead">推しを登録して、習得した単語を使った模擬会話で練習できます。会話はファンメイドの練習用で、本人の実際の発言ではありません。</p>

  <section class="card lesson-card">
    <h3>推しの登録</h3>
    <p class="muted small">人気グループのメンバーは写真が準備済みです（BTSはミニキャラお供付き）。グループを選んでメンバーをタップするだけで登録できます。写真がないメンバーはイニシャル表示で登録できます。</p>
    <input type="search" class="preset-search" id="oshiPresetSearch" placeholder="名前・グループ名で検索（例：원영、TWICE、txt）" aria-label="推しを検索">
    <div class="preset-group-grid" id="oshiPresetGroups"></div>
    <div class="preset-grid" id="oshiPresets"></div>
    <p class="muted small">ミニキャラと応援メッセージはファンメイドの練習用です。本人の実際の発言ではありません。</p>
    <div class="oshi-head" id="oshiPreview">${oshiAvatarHtml()}
      <div><strong id="oshiPreviewName">${esc(o.name || '推し')}</strong>
      <p class="muted small" style="margin:2px 0 0" id="oshiPreviewSub">${esc([o.nameKo, o.group].filter(Boolean).join(' ／ '))}</p></div>
      <span id="oshiPreviewMini">${tempMini ? `<img class="mini-char compact" src="${esc(tempMini)}" alt="ミニキャラプレビュー">` : ''}</span>
    </div>
    <label class="field">推しの名前<input type="text" id="oshiName" value="${esc(o.name || '')}" placeholder="例：テヒョン"></label>
    <label class="field">韓国語表記（任意）<input type="text" id="oshiNameKo" value="${esc(o.nameKo || '')}" placeholder="例：태형"></label>
    <label class="field">グループ名（任意）<input type="text" id="oshiGroup" value="${esc(o.group || '')}" placeholder="例：BTS"></label>
    <label class="field">推し画像（任意・端末の写真から）
      <input type="file" id="oshiImageFile" accept="image/*">
    </label>
    <p class="muted small">画像はこの端末の中だけに保存され、サーバーには送信されません。画像なしでも名前だけで使えます。</p>
    <div id="oshiFormFeedback"></div>
    <div class="row">
      <button class="btn pink big-btn" id="oshiSave">保存する</button>
      <button class="btn secondary" id="oshiDeleteImage">画像を削除</button>
      ${state.oshi ? '<button class="btn secondary" id="oshiDelete">登録を削除</button>' : ''}
    </div>
    ${bondHtml()}
  </section>

  <section class="card lesson-card" style="margin-top:16px">
    <h3>推しと模擬会話</h3>
    ${state.oshi ? '' : '<div class="feedback">推しが未登録です。上のフォームで登録すると名前と画像が会話に出ます。登録なしでも「推し」としてそのまま試せます。</div>'}
    <p class="muted small">習得した単語（${learnedWordsFromState().length}語）を会話に優先的に組み込みます。習得単語にはハイライトと意味が付きます。</p>
    <div class="chips" id="mockScenarios">${MOCK_SCENARIOS.map(s=>`<button class="chip ${s.id===scenarioId?'active':''}" data-scenario="${s.id}">${esc(s.title)}</button>`).join('')}</div>
    <p class="muted small" id="mockScenarioDesc">${esc(MOCK_SCENARIOS[0].desc)}</p>
    <div class="row">
      <button class="btn pink big-btn" id="mockStart">模擬会話を始める</button>
      <button class="btn secondary" id="mockToggleJa">日本語訳：表示中</button>
    </div>
    <div id="mockArea" style="margin-top:16px"></div>
  </section>`;

  const updatePreview = () => {
    const name = $('#oshiName').value.trim() || '推し';
    $('#oshiPreviewName').textContent = name;
    $('#oshiPreviewSub').textContent = [$('#oshiNameKo').value.trim(), $('#oshiGroup').value.trim()].filter(Boolean).join(' ／ ');
    const preview = $('#oshiPreview');
    const old = preview.querySelector('.oshi-avatar');
    const holder = document.createElement('div');
    holder.innerHTML = tempImage
      ? `<img class="oshi-avatar" src="${tempImage}" alt="推し画像プレビュー">`
      : `<span class="oshi-avatar oshi-avatar-fallback" aria-hidden="true">${esc(name.slice(0, 1))}</span>`;
    old.replaceWith(holder.firstElementChild);
    const miniHolder = $('#oshiPreviewMini');
    if(miniHolder) miniHolder.innerHTML = tempMini ? `<img class="mini-char compact" src="${esc(tempMini)}" alt="ミニキャラプレビュー">` : '';
    $$('#oshiPresets .preset-item').forEach(b => b.classList.toggle('active', b.dataset.preset === tempPresetId));
  };
  // Two-step preset picker: group grid -> member grid, plus name search
  // across all groups. Members without a prepared photo show an initial
  // badge in the group color and can still be registered.
  let selectedGroupId = pendingOshiGroup || oshiPresetById(tempPresetId)?.groupId || 'bts';
  pendingOshiGroup = '';
  const presetItemHtml = p => `<button type="button" class="preset-item ${tempPresetId===p.id?'active':''}" data-preset="${p.id}" style="--preset-color:${p.color}">
        <span class="preset-media">${p.image ? `<img class="preset-photo" src="${esc(p.image)}" alt="${esc(p.name)}の写真" loading="lazy">${p.mini ? `<img class="preset-mini-badge" src="${esc(p.mini)}" alt="" loading="lazy" onerror="this.remove()">` : ''}`
        : p.mini ? `<img class="preset-mini-full" src="${esc(p.mini)}" alt="${esc(p.name)}のミニキャラ" loading="lazy">`
        : `<span class="preset-initial" aria-hidden="true">${esc(p.name.slice(0,1))}</span>`}</span>
        <span class="preset-name">${esc(p.name)}</span>
        <span class="preset-sub">${esc([p.nameKo, p.group].filter(Boolean).join(' ／ '))}</span>
      </button>`;
  const bindPresetItems = () => $$('#oshiPresets .preset-item').forEach(btn => btn.addEventListener('click', () => {
    const preset = oshiPresetById(btn.dataset.preset);
    if(!preset) return;
    tempPresetId = preset.id;
    tempImage = preset.image;
    tempMini = preset.mini;
    $('#oshiName').value = preset.name;
    $('#oshiNameKo').value = preset.nameKo;
    $('#oshiGroup').value = preset.group;
    updatePreview();
    const toneLabel = OSHI_TONE_BTS[preset.id]?.label;
    $('#oshiFormFeedback').innerHTML = `<div class="feedback good">${esc(preset.group)}の${esc(preset.name)}を選びました。${preset.mini ? '写真とミニキャラお供が付きます。' : preset.image ? '写真が付きます。' : '写真は未準備なのでイニシャル表示になります。自分の写真も追加できます。'}${toneLabel ? `応援や模擬会話の口調は「${esc(toneLabel)}」風になります（ファンメイドの練習用です）。` : '応援や模擬会話の口調もメンバーらしくなります（ファンメイドの練習用です）。'}「保存する」を押すと登録されます。</div>`;
  }));
  const renderPresetGroups = () => {
    $('#oshiPresetGroups').innerHTML = OSHI_GROUPS.map(g => {
      const rep = g.members.map(m => oshiPresetById(m[0])).find(p => p && p.image);
      return `<button type="button" class="preset-group-item ${selectedGroupId===g.id?'active':''}" data-preset-group="${g.id}" style="--preset-color:${g.color}">
        <span class="preset-group-media">${rep ? `<img class="preset-group-photo" src="${esc(rep.image)}" alt="${esc(g.name)}" loading="lazy">` : `<span class="preset-group-initial" aria-hidden="true">${esc(g.name.slice(0,1))}</span>`}</span>
        <span class="preset-group-name">${esc(g.name)}</span>
        <span class="preset-group-count">${g.members.length}人</span>
      </button>`;
    }).join('');
    $$('#oshiPresetGroups .preset-group-item').forEach(btn => btn.addEventListener('click', () => {
      selectedGroupId = btn.dataset.presetGroup;
      $('#oshiPresetSearch').value = '';
      renderPresetGroups();
      renderPresetMembers();
    }));
  };
  const renderPresetMembers = () => {
    const query = $('#oshiPresetSearch').value.trim();
    const list = query ? oshiPresetSearch(query) : OSHI_PRESETS.filter(p => p.groupId === selectedGroupId);
    $('#oshiPresets').innerHTML = list.length
      ? list.map(presetItemHtml).join('')
      : '<div class="preset-empty">見つかりませんでした。名前やグループ名を変えて検索するか、下のフォームで自由に登録できます。</div>';
    bindPresetItems();
  };
  $('#oshiPresetSearch').addEventListener('input', renderPresetMembers);
  renderPresetGroups();
  renderPresetMembers();
  ['oshiName', 'oshiNameKo', 'oshiGroup'].forEach(id => $('#' + id).addEventListener('input', updatePreview));
  $('#oshiImageFile').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if(!file) return;
    try{
      tempImage = await shrinkImageToDataUrl(file, 512);
      tempPresetId = ''; tempMini = '';
      updatePreview();
      $('#oshiFormFeedback').innerHTML = '<div class="feedback good">画像を取り込みました。「保存する」を押すと登録されます。</div>';
    }catch{
      $('#oshiFormFeedback').innerHTML = '<div class="feedback bad">画像を読み込めませんでした。別の写真で試してください。</div>';
    }
  });
  $('#oshiDeleteImage').addEventListener('click', () => { tempImage = ''; tempPresetId = ''; tempMini = ''; updatePreview(); });
  $('#oshiSave').addEventListener('click', () => {
    const name = $('#oshiName').value.trim();
    const preset = oshiPresetById(tempPresetId);
    const keepPreset = preset && (name || '推し') === preset.name;
    state.oshi = {
      name: name || '推し',
      nameKo: $('#oshiNameKo').value.trim(),
      group: $('#oshiGroup').value.trim(),
      image: tempImage || '',
      presetId: keepPreset ? preset.id : '',
      mini: keepPreset ? preset.mini : ''
    };
    try{
      save();
    }catch{
      $('#oshiFormFeedback').innerHTML = '<div class="feedback bad">保存できませんでした。画像が大きすぎる可能性があります。画像を削除するか、別の写真で試してください。</div>';
      return;
    }
    toast('推しを登録しました');
    viewOshi();
  });
  $('#oshiDelete')?.addEventListener('click', () => {
    if(!confirm('推しの登録（名前と画像）を削除しますか？')) return;
    state.oshi = null;
    save();
    toast('登録を削除しました');
    viewOshi();
  });

  $$('#mockScenarios .chip').forEach(ch => ch.addEventListener('click', () => {
    scenarioId = ch.dataset.scenario;
    $$('#mockScenarios .chip').forEach(x => x.classList.toggle('active', x === ch));
    $('#mockScenarioDesc').textContent = MOCK_SCENARIOS.find(s => s.id === scenarioId)?.desc || '';
  }));
  $('#mockToggleJa').addEventListener('click', () => {
    showJa = !showJa;
    $('#mockToggleJa').textContent = `日本語訳：${showJa ? '表示中' : '非表示'}`;
    $('#mockArea').classList.toggle('hide-ja', !showJa);
  });
  $('#mockStart').addEventListener('click', () => startMockConversation(scenarioId, () => showJa));
}
async function shrinkImageToDataUrl(file, maxSize){
  let bitmap = null;
  try{ bitmap = await createImageBitmap(file, {imageOrientation: 'from-image'}); }catch{}
  if(!bitmap){
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = reject;
      img.src = url;
    });
  }
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.82);
}
function highlightLearnedWords(text, highlightWords){
  let html = esc(text);
  (highlightWords || []).forEach(w => {
    const needle = esc(w.ko);
    if(needle && html.includes(needle)){
      html = html.replace(needle, `<mark class="learned-word">${needle}</mark>`);
    }
  });
  return html;
}
function startMockConversation(scenarioId, isJaShown){
  const area = $('#mockArea');
  const {scenario, turns, usedWords} = buildMockConversation(scenarioId, {
    learnedWords: learnedWordsFromState(),
    allWords: D.words,
    presetId: state.oshi?.presetId || '',
    level: state.lastLessonLevel || lessonLevelFromTest(state.testLevel) || '入門'
  });
  let turnIdx = 0, xpEarned = 0;
  area.classList.toggle('hide-ja', !isJaShown());
  area.innerHTML = `
    <p class="muted small">${esc(scenario.title)} ／ ファンメイドの練習用会話です。本人の実際の発言ではありません。</p>
    <div class="mock-chat">
      <div class="mock-chat-head">
        ${oshiAvatarHtml('small')}
        <div class="mock-chat-head-text"><strong>${esc(oshiDisplayName())}</strong>
        <span class="mock-chat-status" id="mockStatus">オンライン</span></div>
        <span class="mock-chat-scenario">${esc(scenario.title)}</span>
      </div>
      <div class="chat-log mock-log" id="mockLog"></div>
      <div class="mock-input-area" id="mockAction"></div>
    </div>`;
  const log = $('#mockLog'), action = $('#mockAction');
  const setStatus = text => { const el = $('#mockStatus'); if(el) el.textContent = text; };
  const scrollLog = () => { log.scrollTop = log.scrollHeight; };
  const gain = n => { xpEarned += n; addXp(n, ''); };
  const oshiBubble = turn => {
    const chips = (turn.highlightWords || []).map(w =>
      `<span class="chip active">${w.learned ? '習得単語' : '新しい単語'}：${esc(w.ko)}（${esc(w.kana)}）＝ ${esc(w.ja)}</span>`).join('');
    log.insertAdjacentHTML('beforeend', `
      <div class="chat-row">
        ${oshiAvatarHtml('small')}
        <div class="bubble oshi-bubble">
          <small>${esc(oshiDisplayName())}</small>
          <div class="ko">${highlightLearnedWords(turn.oshiKo, turn.highlightWords)}</div>
          <div class="chat-ja muted small">${esc(turn.oshiJa)}</div>
          ${chips ? `<div class="chips" style="margin:8px 0 0">${chips}</div>` : ''}
          <p style="margin:8px 0 0"><button class="speak-btn" data-speak="${esc(turn.oshiKo)}" data-rate="0.85">聞く</button></p>
        </div>
      </div>`);
    scrollLog();
  };
  const typingBubble = () => {
    log.insertAdjacentHTML('beforeend', `
      <div class="chat-row" id="mockTyping">
        ${oshiAvatarHtml('small')}
        <div class="bubble oshi-bubble typing-bubble" aria-label="入力中"><span></span><span></span><span></span></div>
      </div>`);
    scrollLog();
  };
  const userBubble = (ko, ja) => {
    log.insertAdjacentHTML('beforeend', `
      <div class="chat-row user">
        <div class="bubble user-bubble">
          <div class="ko">${esc(ko)}</div>
          ${ja ? `<div class="chat-ja small">${esc(ja)}</div>` : ''}
        </div>
      </div>`);
    scrollLog();
  };
  const nextTurn = () => { turnIdx++; renderTurn(); };
  const renderFinish = () => {
    gain(10);
    const learnedUsed = usedWords.filter(w => w.learned);
    action.innerHTML = `<div class="feedback good">
      <strong>模擬会話おわり！</strong>
      <p>使えた習得単語：<strong>${learnedUsed.length}語</strong>${learnedUsed.length ? `（${learnedUsed.map(w => esc(w.ko)).join('、')}）` : '（レッスンで単語を覚えると、ここに組み込まれます）'} ／ 獲得XP：<strong>+${xpEarned} XP</strong>（完了ボーナス含む）</p>
      ${bondHtml()}
      <p class="small muted">ファンメイドの練習用会話です。本人の実際の発言ではありません。</p>
      <div class="row">
        <button class="btn pink big-btn" id="mockAgain">もう一度話す</button>
        <button class="btn secondary big-btn" data-nav="lesson">レッスンへ</button>
      </div>
    </div>`;
    $('#mockAgain').addEventListener('click', () => startMockConversation(scenarioId, isJaShown));
    action.scrollIntoView({behavior:'smooth', block:'nearest'});
  };
  const renderTurn = () => {
    if(turnIdx >= turns.length) return renderFinish();
    const turn = turns[turnIdx];
    action.innerHTML = `<div class="mock-input-bar"><span class="mock-input-placeholder">メッセージを入力…</span><span class="mock-send" aria-hidden="true">送信</span></div>`;
    setStatus('入力中…');
    typingBubble();
    setTimeout(() => {
      $('#mockTyping')?.remove();
      if(!document.body.contains(log)) return;
      setStatus('オンライン');
      oshiBubble(turn);
      renderAction(turn);
    }, 750);
  };
  const renderAction = turn => {
    const progress = `<p class="muted small" style="margin:0 0 6px">${turnIdx + 1} / ${turns.length}ターン</p>`;
    if(turn.action === 'choice'){
      action.innerHTML = `${progress}<p style="margin:0"><strong>${esc(turn.prompt)}</strong></p>
        <div class="options mock-options">${turn.options.map(o=>`<button class="option" data-ok="${o.ok}">${esc(o.ko)}${o.ja ? `<span class="chat-ja muted small" style="display:block">${esc(o.ja)}</span>` : ''}</button>`).join('')}</div>
        <div class="mock-input-bar"><span class="mock-input-placeholder">返事を選ぶと送信されます</span><span class="mock-send" aria-hidden="true">送信</span></div>
        <div id="mockFeedback"></div>`;
      let answered = false;
      $$('#mockAction .option').forEach((btn, i) => btn.addEventListener('click', () => {
        if(answered) return; answered = true;
        const opt = turn.options[i];
        const ok = opt.ok;
        btn.classList.add(ok ? 'correct' : 'wrong');
        $$('#mockAction .option').forEach((b, j) => { b.disabled = true; if(turn.options[j].ok) b.classList.add('correct'); });
        userBubble(opt.ko, opt.ja);
        if(ok) gain(5);
        $('#mockFeedback').innerHTML = `<div class="feedback ${ok ? 'good' : 'bad'}">${ok ? 'いい返事です。' : 'おしいです。正解の返事も確認してみましょう。'} ${esc(turn.explain || '')}</div>
          <p style="margin-top:12px"><button class="btn pink big-btn" id="mockNext">${turnIdx + 1 >= turns.length ? '結果を見る' : '次へ'}</button></p>`;
        $('#mockNext').addEventListener('click', nextTurn);
        $('#mockFeedback').scrollIntoView({behavior:'smooth', block:'nearest'});
      }));
    }else{
      action.innerHTML = `${progress}<p style="margin:0"><strong>${esc(turn.prompt)}</strong></p>
        <p class="ko lesson-target">${highlightLearnedWords(turn.target, turn.highlightWords)}</p>
        <p class="chat-ja muted">${esc(turn.targetJa)}</p>
        <div class="row"><button class="speak-btn" data-speak="${esc(turn.target)}" data-rate="0.68">ゆっくり聞く</button>
        <button class="speak-btn" data-speak="${esc(turn.target)}" data-rate="0.95">お手本を聞く</button></div>
        <div class="mock-input-bar"><span class="mock-input-placeholder">声に出して返事を送信</span><span class="mock-send" aria-hidden="true">送信</span></div>
        <div id="mockSpeakMount" style="margin-top:14px"></div>
        <div id="mockFeedback"></div>`;
      let rewarded = false, bubbled = false;
      mountAiPronunciation($('#mockSpeakMount'), {
        target: turn.target,
        passScore: 60,
        recordLabel: '録音して返事する',
        onScore: score => {
          if(!bubbled){ bubbled = true; userBubble(turn.target, turn.targetJa); }
          if(!rewarded){ rewarded = true; gain(score >= 60 ? 10 : 5); }
          $('#mockFeedback').innerHTML = `<div class="feedback ${score >= 60 ? 'good' : ''}">${score >= 60 ? '伝わる発音です。' : 'もう一度録音して点数を上げることもできます。'}</div>
            <p style="margin-top:12px"><button class="btn pink big-btn" id="mockNext">${turnIdx + 1 >= turns.length ? '結果を見る' : '次へ'}</button></p>`;
          $('#mockNext').addEventListener('click', nextTurn);
        }
      });
    }
    action.scrollIntoView({behavior:'smooth', block:'nearest'});
  };
  renderTurn();
}

function viewWords(){
  const cats=['すべて',...new Set(D.words.map(w=>w.cat))];
  $('#app').innerHTML=`
  <div class="eyebrow">Vocabulary</div><h1>単語 ${D.words.length}語</h1>
  <p class="lead">フラッシュカードで間隔反復、検索、4択クイズができます。カタカナ読みは目安です。</p>
  <div class="chips" id="wordCats">${cats.map((c,i)=>`<button class="chip ${i===0?'active':''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
  <label class="field">単語検索<input type="text" id="wordSearch" placeholder="韓国語・日本語・カタカナで検索"></label>
  <h2>フラッシュカード</h2><section class="card flash" id="flash"></section>
  <h2>4択クイズ</h2><section class="card" id="wordQuiz"></section>
  <h2>単語一覧</h2><div class="word-list" id="wordList"></div>`;
  let cat='すべて';
  const filtered=()=>{
    const q=$('#wordSearch').value.trim().toLowerCase();
    return D.words.filter(w=>(cat==='すべて'||w.cat===cat)&&(!q||`${w.ko} ${w.kana} ${w.ja} ${w.ex}`.toLowerCase().includes(q)));
  };
  const renderList=()=>{
    const list=filtered();
    $('#wordList').innerHTML=list.length?list.map(w=>`<article class="card"><div class="row" style="justify-content:space-between"><div><span class="ko">${esc(w.ko)}</span> <span class="kana">${esc(w.kana)}</span></div><button class="speak-btn" data-speak="${esc(w.ko)}">聞く</button></div><p><strong>${esc(w.ja)}</strong> <span class="muted small">${esc(w.cat)}</span></p><p class="ko" style="font-size:16px">${esc(w.ex)}</p><p class="muted small">${esc(w.exJa)}</p>${state.learned[w.ko]?'<span class="chip active">覚えた</span>':''}</article>`).join(''):'<div class="feedback">該当する単語がありません。</div>';
  };
  let flashWord=null, flipped=false;
  const nextFlash=()=>{
    const now=Date.now();
    const pool=filtered();
    const due=pool.filter(w=>!state.due[w.ko]||state.due[w.ko]<=now);
    flashWord=sample(due.length?due:pool,1)[0]; flipped=false; renderFlash();
  };
  const renderFlash=()=>{
    if(!flashWord){$('#flash').innerHTML='<p>単語がありません。</p>';return;}
    $('#flash').innerHTML=flipped?`
      <div><div class="ko">${esc(flashWord.ko)}</div><p class="kana">${esc(flashWord.kana)}</p><p style="font-size:22px"><strong>${esc(flashWord.ja)}</strong></p>
      <p class="ko" style="font-size:17px">${esc(flashWord.ex)}</p><p class="muted">${esc(flashWord.exJa)}</p>
      <div class="row" style="justify-content:center"><button class="speak-btn" data-speak="${esc(flashWord.ex)}">例文を聞く</button><button class="btn secondary" id="flashAgain">まだ</button><button class="btn pink" id="flashKnown">覚えた</button></div></div>`
    :`<div><div class="ko">${esc(flashWord.ko)}</div><p class="muted">${esc(flashWord.cat)}</p><div class="row" style="justify-content:center"><button class="speak-btn" data-speak="${esc(flashWord.ko)}">発音を聞く</button><button class="btn" id="flashFlip">意味を見る</button></div></div>`;
    $('#flashFlip')?.addEventListener('click',()=>{flipped=true;renderFlash();});
    $('#flashAgain')?.addEventListener('click',()=>{
      state.boxes[flashWord.ko]=0; state.due[flashWord.ko]=Date.now()+10*60*1000; delete state.learned[flashWord.ko]; save(); addXp(2,'カード復習'); renderList(); nextFlash();
    });
    $('#flashKnown')?.addEventListener('click',()=>{
      const box=Math.min(5,(state.boxes[flashWord.ko]||0)+1); const days=[1,3,7,14,30,60][box];
      state.boxes[flashWord.ko]=box; state.due[flashWord.ko]=Date.now()+days*86400000; state.learned[flashWord.ko]=true; save(); addXp(5,'単語を覚えた'); renderList(); nextFlash();
    });
  };
  const renderQuiz=()=>{
    const pool=filtered().length>=4?filtered():D.words;
    const answer=sample(pool,1)[0];
    const options=shuffle([answer,...sample(D.words.filter(w=>w.ko!==answer.ko),3)]);
    $('#wordQuiz').innerHTML=`<p class="muted">この単語の意味はどれですか。</p><p class="ko" style="font-size:36px">${esc(answer.ko)} <button class="speak-btn" data-speak="${esc(answer.ko)}">聞く</button></p>
    <div class="options">${options.map(o=>`<button class="option" data-ko="${esc(o.ko)}">${esc(o.ja)}</button>`).join('')}</div><div id="wqFeedback"></div>`;
    $$('#wordQuiz .option').forEach(btn=>btn.addEventListener('click',()=>{
      const ok=btn.dataset.ko===answer.ko; btn.classList.add(ok?'correct':'wrong');
      $('#wqFeedback').innerHTML=`<div class="feedback ${ok?'good':'bad'}">${ok?'正解です。':'おしいです。'} ${esc(answer.ko)}（${esc(answer.kana)}）＝ ${esc(answer.ja)}<br><button class="btn secondary" id="wqNext">次の問題</button></div>`;
      if(ok)addXp(5,'単語クイズ正解');
      $('#wqNext').addEventListener('click',renderQuiz);
    }));
  };
  $$('#wordCats .chip').forEach(ch=>ch.addEventListener('click',()=>{
    $$('#wordCats .chip').forEach(x=>x.classList.remove('active'));ch.classList.add('active');cat=ch.dataset.cat;renderList();nextFlash();renderQuiz();
  }));
  $('#wordSearch').addEventListener('input',()=>{renderList();nextFlash();});
  renderList(); nextFlash(); renderQuiz();
}

function viewGrammar(){
  const levels=['すべて',...new Set(D.grammar.map(g=>g.level))];
  $('#app').innerHTML=`
  <div class="eyebrow">Grammar</div><h1>文法 ${D.grammar.length}項目</h1>
  <p class="lead">パターン、接続ルール、例文、注意点をまとめて確認できます。穴埋めクイズで定着させましょう。</p>
  <div class="chips" id="grammarLevels">${levels.map((l,i)=>`<button class="chip ${i===0?'active':''}" data-level="${esc(l)}">${esc(l)}</button>`).join('')}</div>
  <h2>穴埋めクイズ</h2><section class="card" id="grammarQuiz"></section>
  <h2>文法一覧</h2><div class="grid2" id="grammarList"></div>`;
  let level='すべて';
  const filtered=()=>level==='すべて'?D.grammar:D.grammar.filter(g=>g.level===level);
  const renderList=()=>{
    $('#grammarList').innerHTML=filtered().map(g=>`<article class="card">
      <div class="eyebrow">${esc(g.level)}</div><h3 style="font-size:24px">${esc(g.pattern)}</h3>
      <p><strong>${esc(g.meaning)}</strong></p><p class="muted"><strong>接続：</strong>${esc(g.rule)}</p>
      <p class="ko" style="font-size:17px">${esc(g.ex1)} <button class="speak-btn" data-speak="${esc(g.ex1)}">聞く</button></p><p class="muted small">${esc(g.ex1Ja)}</p>
      <p class="ko" style="font-size:17px">${esc(g.ex2)} <button class="speak-btn" data-speak="${esc(g.ex2)}">聞く</button></p><p class="muted small">${esc(g.ex2Ja)}</p>
      <div class="feedback"><strong>注意：</strong>${esc(g.note)}</div></article>`).join('');
  };
  const renderQuiz=()=>{
    const g=sample(filtered(),1)[0];
    const options=shuffle(g.options.map((text,i)=>({text,ok:i===g.answer})));
    $('#grammarQuiz').innerHTML=`<p class="muted">${esc(g.level)}｜${esc(g.meaning)}</p><p class="ko" style="font-size:26px">${esc(g.quiz)}</p>
    <div class="options">${options.map(o=>`<button class="option" data-ok="${o.ok}">${esc(o.text)}</button>`).join('')}</div><div id="gqFeedback"></div>`;
    $$('#grammarQuiz .option').forEach(btn=>btn.addEventListener('click',()=>{
      const ok=btn.dataset.ok==='true'; btn.classList.add(ok?'correct':'wrong');
      $('#gqFeedback').innerHTML=`<div class="feedback ${ok?'good':'bad'}">${ok?'正解です。':'おしいです。'} <strong>${esc(g.pattern)}</strong>：${esc(g.rule)}<br><span class="ko" style="font-size:16px">${esc(g.ex1)}</span><br><button class="btn secondary" id="gqNext">次の問題</button></div>`;
      if(ok)addXp(5,'文法クイズ正解');
      $('#gqNext').addEventListener('click',renderQuiz);
    }));
  };
  $$('#grammarLevels .chip').forEach(ch=>ch.addEventListener('click',()=>{
    $$('#grammarLevels .chip').forEach(x=>x.classList.remove('active'));ch.classList.add('active');level=ch.dataset.level;renderList();renderQuiz();
  }));
  renderList(); renderQuiz();
}

function viewTalk(){
  $('#app').innerHTML=`
  <div class="eyebrow">Conversation</div><h1>会話表現</h1>
  <p class="lead">シーン別のフレーズ、短い会話、ロールプレイ選択式で練習できます。タメ口表現は使う相手に注意してください。</p>
  <div class="chips">${D.scenes.map((s,i)=>`<button class="chip ${i===0?'active':''}" data-scene="${esc(s.id)}">${esc(s.title)}</button>`).join('')}</div>
  <div id="sceneArea"></div>`;
  const render=id=>{
    const s=D.scenes.find(x=>x.id===id)||D.scenes[0];
    $('#sceneArea').innerHTML=`
    <section class="card"><div class="scene-head"><div class="scene-icon">${esc(s.icon)}</div><div><h2 style="margin:0">${esc(s.title)}</h2><p class="muted" style="margin:0">フレーズ集</p></div></div>
    <div class="grid2" style="margin-top:16px">${s.phrases.map(p=>`<article class="card soft"><p class="ko" style="font-size:18px">${esc(p[0])}</p><p class="muted">${esc(p[1])}</p><button class="speak-btn" data-speak="${esc(p[0])}">聞く</button></article>`).join('')}</div></section>
    <h2>短い会話例</h2><section class="card"><div class="dialogue">${s.dialogue.map((d,i)=>`<div class="bubble ${d[0]==='나'||d[0]==='팬'?'me':''}"><small>${esc(d[0])}</small><div class="ko" style="font-size:17px">${esc(d[1])}</div><div class="small" style="opacity:.75">${esc(d[2])}</div><button class="speak-btn" data-speak="${esc(d[1])}">聞く</button></div>`).join('')}</div></section>
    <h2>ロールプレイ</h2><section class="card"><p class="ko" style="font-size:19px">${esc(s.roleplay.q)}</p>
    <div class="options">${s.roleplay.options.map((o,i)=>`<button class="option" data-i="${i}">${esc(o)}</button>`).join('')}</div><div id="rpFeedback"></div></section>`;
    $$('#sceneArea .option').forEach(btn=>btn.addEventListener('click',()=>{
      const ok=+btn.dataset.i===s.roleplay.answer; btn.classList.add(ok?'correct':'wrong');
      $('#rpFeedback').innerHTML=`<div class="feedback ${ok?'good':'bad'}">${ok?'正解です。':'おしいです。'} ${esc(s.roleplay.explain)}</div>`;
      if(ok)addXp(10,'ロールプレイ正解');
    }));
  };
  $$('[data-scene]').forEach(ch=>ch.addEventListener('click',()=>{
    $$('[data-scene]').forEach(x=>x.classList.remove('active'));ch.classList.add('active');render(ch.dataset.scene);
  }));
  render(D.scenes[0].id);
}

function viewNative(){
  $('#app').innerHTML=`
  <div class="eyebrow">Native Expressions</div><h1>ネイティブ表現 ${D.native.length}</h1>
  <p class="lead">スラング・若者言葉・推し活用語です。意味だけでなく、使う相手と場面が大切です。タメ口や強い俗語は目上の人に使わないでください。</p>
  <label class="field">表現を検索<input type="text" id="nativeSearch" placeholder="例：최애、胸キュン、スラング"></label>
  <div class="grid" id="nativeList"></div>`;
  const render=()=>{
    const q=$('#nativeSearch').value.trim().toLowerCase();
    const list=D.native.filter(n=>!q||`${n.expr} ${n.kana} ${n.meaning} ${n.nuance}`.toLowerCase().includes(q));
    $('#nativeList').innerHTML=list.length?list.map(n=>`<article class="card"><div class="row" style="justify-content:space-between"><div><span class="ko" style="font-size:28px">${esc(n.expr)}</span> <span class="kana">${esc(n.kana)}</span></div><button class="speak-btn" data-speak="${esc(n.expr)}">聞く</button></div>
    <p><strong>${esc(n.meaning)}</strong></p><p>${esc(n.nuance)}</p><div class="feedback"><strong>注意：</strong>${esc(n.caution)}</div></article>`).join(''):'<div class="feedback">該当する表現がありません。</div>';
  };
  $('#nativeSearch').addEventListener('input',render); render();
}

function viewListen(){
  let current=sample(D.practice,1)[0];
  $('#app').innerHTML=`
  <div class="eyebrow">Dictation</div><h1>リスニング書き取り</h1>
  <p class="lead">TTSで文を聞いて、韓国語で入力してください。句読点の違いは採点に影響しません。</p>
  <section class="card">
    <div class="row"><button class="btn blue" id="dictSlow">ゆっくり聞く</button><button class="btn" id="dictNormal">普通に聞く</button><span class="chip active" id="dictLevel">${esc(current.level)}</span></div>
    <label class="field">聞き取った韓国語<textarea id="dictInput" placeholder="ここに韓国語で入力"></textarea></label>
    <div class="row"><button class="btn pink" id="dictCheck">採点する</button><button class="btn secondary" id="dictNext">次の文</button></div>
    <div id="dictResult"></div>
  </section>`;
  $('#dictSlow').addEventListener('click',()=>speak(current.ko,.68));
  $('#dictNormal').addEventListener('click',()=>speak(current.ko,.95));
  $('#dictCheck').addEventListener('click',()=>{
    const input=$('#dictInput').value;
    const {score,marks}=scoreSpeech(current.ko,input);
    $('#dictResult').innerHTML=`<div class="feedback ${score>=80?'good':''}"><div class="score">${score}<span class="small">点</span></div>
    <p><strong>正解：</strong><span class="ko" style="font-size:18px">${esc(current.ko)}</span></p>
    <p>${marks.map(m=>`<span class="wordmark ${m.ok?'ok':'ng'}">${esc(m.word)}</span>`).join(' ')}</p>
    <p class="muted">${esc(current.ja)}</p></div>`;
    addXp(score>=80?15:5,'書き取り完了');
  });
  $('#dictNext').addEventListener('click',()=>{current=sample(D.practice,1)[0];$('#dictLevel').textContent=current.level;$('#dictInput').value='';$('#dictResult').innerHTML='';});
}

// ---- レベル判定（段階式） ----
// 入門→初級→中級→上級のステージ制。各ステージ8問（単語/文法/リスニング/読解 各2問を
// プールからランダム抽出、選択肢はシャッフル）。6問以上正解で次ステージへ、
// 届かなければその時点で判定終了。途中でやめても途中結果を出す。
const TEST_FIELDS = ['単語','文法','リスニング','読解'];
const TEST_PER_FIELD = 2;
const TEST_PASS_SCORE = 6; // 8問中6問（75%）で次ステージへ
const TEST_FIELD_ADVICE = {
  '単語':'単語カードで語彙を増やす',
  '文法':'文法ページで形と使い方を確認する',
  'リスニング':'書き取りと発音チェックで耳を慣らす',
  '読解':'会話シーンと短文を音読して読む速度を上げる'
};
function pickStageQuestions(stage){
  const picked = TEST_FIELDS.flatMap(f => sample(stage.questions.filter(q => q.field === f), TEST_PER_FIELD));
  return shuffle(picked).map(q => {
    const opts = shuffle(q.options.map((t,i) => ({t, ok:i === q.answer})));
    return {...q, options:opts.map(o => o.t), answer:opts.findIndex(o => o.ok)};
  });
}
function judgeTestLevel(cleared){
  // cleared = クリアしたステージ数（0〜4）
  return [
    {label:'ハングル0〜入門', topik:'TOPIK 1未満の目安', lesson:'入門', advice:'ハングル特訓 → 挨拶・基本単語 → 発音チェック'},
    {label:'入門レベル', topik:'TOPIK 1目安', lesson:'初級', advice:'単語カード → 入門文法 → 会話シーン'},
    {label:'初級レベル', topik:'TOPIK 2目安', lesson:'中級', advice:'初級文法の総復習 → 書き取り → 推し活フレーズ'},
    {label:'中級レベル', topik:'TOPIK 3〜4目安', lesson:'上級', advice:'中級文法 → ネイティブ表現 → シャドーイング'},
    {label:'上級レベル', topik:'TOPIK 5〜6目安', lesson:'上級', advice:'上級文法 → スラングの使い分け → ファンレター作成'}
  ][Math.max(0, Math.min(4, cleared))];
}
function viewTest(){
  const stages = D.levelTestStages;
  let stageIdx = 0, questions = [], qIdx = 0, answered = false;
  let cleared = 0, finished = false, stageOkCount = 0;
  const fieldStats = Object.fromEntries(TEST_FIELDS.map(f => [f, {ok:0, total:0}]));
  const stageResults = [];
  let totalOk = 0, totalAnswered = 0;

  $('#app').innerHTML = `
  <div class="eyebrow">Level Test</div><h1>レベル判定テスト</h1>
  <p class="lead">入門 → 初級 → 中級 → 上級の段階式です。各ステージ8問（単語・文法・リスニング・読解）で、6問以上正解すると次へ進みます。届かないステージで判定が終わるので、難しすぎる問題を延々と解くことはありません。最短8問・最長32問です。</p>
  <section class="card" id="testArea"></section>`;
  const area = $('#testArea');

  const stageChips = () => `<div class="chips test-stages">${stages.map((st,i) =>
    `<span class="chip ${i < cleared ? 'active' : ''} ${i === stageIdx && !finished ? 'test-current' : ''}">${i < cleared ? '✓ ' : ''}${esc(st.name)}</span>`).join('')}</div>`;

  const showIntro = () => {
    area.innerHTML = `
    ${stageChips()}
    <p>リスニングは音声を聞いて答えます（再生ボタン付き）。読解は短い韓国語の文を読んで答えます。途中でやめても、その時点の途中結果が出ます。</p>
    <p class="muted small">結果のTOPIK表記は学習の目安です。公式試験の級を保証するものではありません。</p>
    ${state.testLevel ? `<div class="feedback">前回の判定：<strong>${esc(state.testLevel)}</strong></div>` : ''}
    <div class="row" style="margin-top:14px"><button class="btn pink" id="testStart">判定を始める</button></div>`;
    $('#testStart').addEventListener('click', () => startStage(0));
  };

  const startStage = i => {
    stageIdx = i; qIdx = 0; stageOkCount = 0;
    questions = pickStageQuestions(stages[i]);
    renderQuestion();
  };

  const renderQuestion = () => {
    const st = stages[stageIdx], q = questions[qIdx];
    answered = false;
    area.innerHTML = `
    ${stageChips()}
    <div class="row" style="justify-content:space-between">
      <span class="muted">${esc(st.name)}ステージ ${qIdx + 1} / ${questions.length}問</span>
      <span class="chip active">${esc(q.field)}</span>
    </div>
    <div class="progress" style="margin-top:8px"><i style="width:${(qIdx / questions.length) * 100}%"></i></div>
    ${q.field === 'リスニング' ? `
      <div class="test-audio">
        <button class="btn blue" id="testPlay">▶ 音声を聞く</button>
        <button class="btn secondary" id="testPlaySlow">ゆっくり聞く</button>
        <span class="muted small">何回でも聞けます</span>
      </div>` : ''}
    ${q.field === '読解' ? `<div class="test-passage ko">${esc(q.extra)}</div>` : ''}
    <p class="ko" style="font-size:22px;margin-top:16px">${esc(q.q)}</p>
    <div class="options">${q.options.map((o,i) => `<button class="option" data-i="${i}">${esc(o)}</button>`).join('')}</div>
    <div id="testFeedback"></div>
    <div class="row" style="margin-top:16px"><button class="btn secondary" id="testQuit">ここで終了して${totalAnswered ? '途中結果' : '結果'}を見る</button></div>`;
    if(q.field === 'リスニング'){
      $('#testPlay').addEventListener('click', () => speak(q.extra, 0.92));
      $('#testPlaySlow').addEventListener('click', () => speak(q.extra, 0.68));
    }
    $('#testQuit').addEventListener('click', () => showResult(true));
    $$('#testArea .option').forEach(btn => btn.addEventListener('click', () => {
      if(answered) return; answered = true;
      const ok = +btn.dataset.i === q.answer;
      totalAnswered++; if(ok){ totalOk++; stageOkCount++; }
      fieldStats[q.field].total++; if(ok) fieldStats[q.field].ok++;
      btn.classList.add(ok ? 'correct' : 'wrong');
      $$('#testArea .option').forEach(b => { if(+b.dataset.i === q.answer) b.classList.add('correct'); b.disabled = true; });
      const isLast = qIdx + 1 >= questions.length;
      $('#testFeedback').innerHTML = `<div class="feedback ${ok ? 'good' : 'bad'}">
        ${ok ? '正解です。' : `正解は「${esc(q.options[q.answer])}」です。`}
        ${q.field === 'リスニング' ? `<br><span class="ko" style="font-size:16px">${esc(q.extra)}</span>` : ''}
        ${q.explain ? `<br>${esc(q.explain)}` : ''}
        <br><button class="btn" id="testNext">${isLast ? 'ステージ結果を見る' : '次の問題'}</button></div>`;
      $('#testNext').addEventListener('click', () => {
        if(!isLast){ qIdx++; renderQuestion(); }
        else finishStage();
      });
    }));
  };

  const finishStage = () => {
    const st = stages[stageIdx];
    const okCount = stageOkCount;
    const pass = okCount >= TEST_PASS_SCORE;
    stageResults.push({name:st.name, ok:okCount, total:questions.length, pass});
    if(pass){
      cleared = stageIdx + 1;
      if(stageIdx + 1 >= stages.length){ showResult(false); return; }
      area.innerHTML = `
      ${stageChips()}
      <div class="score">${okCount}<span class="small"> / ${questions.length}問</span></div>
      <h2 style="margin-top:8px">${esc(st.name)}ステージ クリア</h2>
      <p>次は${esc(stages[stageIdx + 1].name)}ステージ（${esc(stages[stageIdx + 1].topik)}）です。ここで終了して途中結果を見ることもできます。</p>
      <div class="row"><button class="btn pink" id="testNextStage">${esc(stages[stageIdx + 1].name)}ステージへ</button>
      <button class="btn secondary" id="testQuit2">ここで終了して結果を見る</button></div>`;
      $('#testNextStage').addEventListener('click', () => startStage(stageIdx + 1));
      $('#testQuit2').addEventListener('click', () => showResult(true));
    } else {
      showResult(false);
    }
  };

  const showResult = provisional => {
    finished = true;
    const judge = judgeTestLevel(cleared);
    const fieldRows = TEST_FIELDS.map(f => {
      const s = fieldStats[f];
      const rate = s.total ? Math.round(s.ok / s.total * 100) : null;
      return {f, ...s, rate};
    });
    const answeredFields = fieldRows.filter(r => r.total > 0);
    const weak = answeredFields.length ? [...answeredFields].sort((a,b) => a.rate - b.rate)[0] : null;
    const order = [...answeredFields].sort((a,b) => a.rate - b.rate).map(r => TEST_FIELD_ADVICE[r.f]);
    if(totalAnswered > 0){
      state.testLevel = `${judge.label}（${judge.topik}）${provisional ? '・途中結果' : ''}`;
      state.testDetail = {cleared, totalOk, totalAnswered, provisional,
        fields:Object.fromEntries(fieldRows.map(r => [r.f, {ok:r.ok, total:r.total}])),
        stages:stageResults, at:Date.now()};
      state.lastLessonLevel = judge.lesson;
      save();
      addXp(provisional ? 10 : 30, provisional ? 'レベル判定（途中結果）' : 'レベル判定完了');
    }
    area.innerHTML = `
    ${stageChips()}
    <div class="score">${totalOk}<span class="small"> / ${totalAnswered}問正解</span></div>
    <h2 style="margin-top:8px">現在地：${esc(judge.label)}${provisional ? '（途中結果）' : ''}</h2>
    <p><strong>${esc(judge.topik)}</strong>です。TOPIK表記は学習の目安で、公式試験の級を保証するものではありません。</p>
    ${stageResults.length ? `<p class="muted">${stageResults.map(r => `${esc(r.name)} ${r.ok}/${r.total}${r.pass ? ' クリア' : ''}`).join('　')}</p>` : ''}
    <h3 style="margin-top:18px">分野別スコア</h3>
    <div class="test-fields">
      ${fieldRows.map(r => `<div class="test-field">
        <span class="test-field-name">${esc(r.f)}</span>
        <span class="progress test-field-bar"><i style="width:${r.rate ?? 0}%"></i></span>
        <span class="test-field-rate">${r.total ? `${r.ok}/${r.total}（${r.rate}%）` : '未出題'}</span>
      </div>`).join('')}
    </div>
    ${weak ? `<div class="feedback">苦手分野は<strong>${esc(weak.f)}</strong>（${weak.rate}%）です。おすすめ学習順：${order.map(esc).join(' → ')}</div>` : ''}
    <p><strong>おすすめ学習順：</strong>${esc(judge.advice)}</p>
    <p class="muted small">レッスンのレベルを「${esc(judge.lesson)}」に自動で合わせました。</p>
    <div class="row"><button class="btn pink" data-nav="lesson">レッスンを始める</button>
    <button class="btn secondary" id="testRetry">もう一度受ける</button></div>`;
    $('#testRetry').addEventListener('click', viewTest);
  };

  showIntro();
}

function viewLetter(){
  const parts=D.letterParts;
  const select=(id,label,options)=>`<label class="field">${label}<select id="${id}">${options.map(o=>`<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select></label>`;
  $('#app').innerHTML=`
  <div class="eyebrow">Fan Letter Helper</div><h1>ファンレター / Weverseコメント作成</h1>
  <p class="lead">テンプレートを組み合わせて、コピーできる韓国語文を作ります。名前や具体的なエピソードを足すと、あなただけの手紙になります。</p>
  <section class="card">
    <div class="grid2">
      <label class="field">あなたの名前（韓国語表記）<input type="text" id="letterName" placeholder="예: 리코"></label>
      <label class="field">宛名<input type="text" id="letterTo" placeholder="예: 진, 정국, 태형, 남준, 윤기, 호석, 지민에게"></label>
    </div>
    ${select('letterGreeting','挨拶',parts.greeting)}
    ${select('letterThanks','感謝',parts.thanks)}
    ${select('letterStory','あなたのエピソード',parts.story)}
    ${select('letterDream','夢・応援',parts.dream)}
    ${select('letterClosing','締め',parts.closing)}
    <label class="field">自由に追加する一文（任意）<textarea id="letterFree" placeholder="한국어로 쓰고 싶은 문장을 입력하세요."></textarea></label>
    <label class="field">完成文<textarea id="letterOutput" style="min-height:260px"></textarea></label>
    <div class="row"><button class="btn pink" id="letterCopy">コピーする</button><button class="btn secondary" id="letterSpeak">読み上げを聞く</button></div>
    <div id="letterFeedback"></div>
  </section>`;
  const update=()=>{
    const name=$('#letterName').value.trim();
    const to=$('#letterTo').value.trim();
    const lines=[];
    if(to)lines.push(to,'');
    lines.push($('#letterGreeting').value);
    if(name){const last=name.charCodeAt(name.length-1);const copula=last>=0xAC00&&last<=0xD7A3&&(last-0xAC00)%28!==0?'이에요':'예요';lines.push(`저는 ${name}${copula}.`);}
    lines.push($('#letterThanks').value,$('#letterStory').value,$('#letterDream').value);
    const free=$('#letterFree').value.trim(); if(free)lines.push(free);
    lines.push($('#letterClosing').value);
    $('#letterOutput').value=lines.join('\n');
  };
  $$('#app input,#app select,#app textarea').forEach(el=>{if(el.id!=='letterOutput')el.addEventListener('input',update);});
  update();
  $('#letterCopy').addEventListener('click',async()=>{
    try{await navigator.clipboard.writeText($('#letterOutput').value);$('#letterFeedback').innerHTML='<div class="feedback good">コピーしました。Weverseやファンレターに貼り付けてください。</div>';addXp(10,'手紙を作成');}
    catch{$('#letterOutput').select();document.execCommand('copy');$('#letterFeedback').innerHTML='<div class="feedback">選択しました。コピーして使ってください。</div>';}
  });
  $('#letterSpeak').addEventListener('click',()=>speak($('#letterOutput').value,.85));
}

function viewSearch(){
  const q=$('#globalSearch').value.trim().toLowerCase();
  const match=s=>!q||String(s).toLowerCase().includes(q);
  const words=D.words.filter(w=>match(`${w.ko} ${w.kana} ${w.ja} ${w.cat} ${w.ex}`));
  const grammar=D.grammar.filter(g=>match(`${g.pattern} ${g.meaning} ${g.level} ${g.ex1} ${g.ex2}`));
  const native=D.native.filter(n=>match(`${n.expr} ${n.kana} ${n.meaning} ${n.nuance}`));
  const scenes=D.scenes.flatMap(s=>s.phrases.map(p=>({scene:s.title,ko:p[0],ja:p[1]}))).filter(p=>match(`${p.scene} ${p.ko} ${p.ja}`));
  $('#app').innerHTML=`
  <div class="eyebrow">Search</div><h1>全体検索</h1>
  <p class="lead">${q?`「${esc($('#globalSearch').value.trim())}」の検索結果です。`:'上の検索欄に単語・文法・表現を入れてください。'}</p>
  <h2>単語（${words.length}）</h2><div class="word-list">${words.slice(0,30).map(w=>`<article class="card"><span class="ko">${esc(w.ko)}</span> <span class="kana">${esc(w.kana)}</span><p><strong>${esc(w.ja)}</strong></p><button class="speak-btn" data-speak="${esc(w.ko)}">聞く</button> <button class="btn secondary" data-nav="words">単語へ</button></article>`).join('')||'<div class="feedback">該当なし</div>'}</div>
  <h2>文法（${grammar.length}）</h2><div class="grid2">${grammar.slice(0,20).map(g=>`<article class="card"><h3>${esc(g.pattern)}</h3><p>${esc(g.meaning)}</p><p class="muted small">${esc(g.level)}</p><button class="btn secondary" data-nav="grammar">文法へ</button></article>`).join('')||'<div class="feedback">該当なし</div>'}</div>
  <h2>ネイティブ表現（${native.length}）</h2><div class="grid">${native.slice(0,20).map(n=>`<article class="card"><span class="ko">${esc(n.expr)}</span><p><strong>${esc(n.meaning)}</strong></p><button class="btn secondary" data-nav="native">表現へ</button></article>`).join('')||'<div class="feedback">該当なし</div>'}</div>
  <h2>会話フレーズ（${scenes.length}）</h2><div class="grid2">${scenes.slice(0,20).map(p=>`<article class="card"><p class="muted small">${esc(p.scene)}</p><p class="ko" style="font-size:17px">${esc(p.ko)}</p><p>${esc(p.ja)}</p><button class="speak-btn" data-speak="${esc(p.ko)}">聞く</button></article>`).join('')||'<div class="feedback">該当なし</div>'}</div>`;
}


// ---- Writing lesson (trace / free writing on canvas) ----
const JAMO_STROKES = {
  'ㄱ':[[[.2,.25],[.8,.25],[.8,.8]]],'ㄴ':[[[.25,.2],[.25,.8],[.8,.8]]],
  'ㄷ':[[[.75,.22],[.25,.22],[.25,.78],[.75,.78]]],'ㄹ':[[[.25,.18],[.75,.18],[.75,.42],[.25,.42],[.25,.82],[.78,.82]]],
  'ㅁ':[[[.25,.22],[.75,.22],[.75,.78],[.25,.78],[.25,.22]]],
  'ㅂ':[[[.28,.18],[.28,.82]],[[.72,.18],[.72,.82]],[[.28,.5],[.72,.5]],[[.28,.82],[.72,.82]]],
  'ㅅ':[[[.5,.18],[.24,.82]],[[.5,.18],[.76,.82]]],
  'ㅇ':[[[.5,.2],[.76,.32],[.78,.58],[.5,.82],[.24,.58],[.26,.32],[.5,.2]]],
  'ㅈ':[[[.2,.24],[.8,.24]],[[.5,.24],[.26,.82]],[[.5,.24],[.74,.82]]],
  'ㅊ':[[[.5,.1],[.5,.24]],[[.2,.3],[.8,.3]],[[.5,.3],[.26,.84]],[[.5,.3],[.74,.84]]],
  'ㅋ':[[[.2,.24],[.8,.24],[.8,.82]],[[.2,.52],[.8,.52]]],
  'ㅌ':[[[.75,.2],[.25,.2],[.25,.8],[.75,.8]],[[.25,.5],[.72,.5]]],
  'ㅍ':[[[.18,.24],[.82,.24]],[[.32,.24],[.32,.82]],[[.68,.24],[.68,.82]],[[.18,.82],[.82,.82]]],
  'ㅎ':[[[.34,.12],[.66,.12]],[[.2,.3],[.8,.3]],[[.5,.42],[.74,.54],[.72,.74],[.5,.86],[.28,.74],[.28,.54],[.5,.42]]],
  'ㅏ':[[[.42,.14],[.42,.86]],[[.42,.5],[.76,.5]]],'ㅑ':[[[.42,.14],[.42,.86]],[[.42,.38],[.76,.38]],[[.42,.62],[.76,.62]]],
  'ㅓ':[[[.58,.14],[.58,.86]],[[.24,.5],[.58,.5]]],'ㅕ':[[[.58,.14],[.58,.86]],[[.24,.38],[.58,.38]],[[.24,.62],[.58,.62]]],
  'ㅗ':[[[.18,.62],[.82,.62]],[[.5,.62],[.5,.22]]],'ㅛ':[[[.18,.66],[.82,.66]],[[.36,.66],[.36,.3]],[[.64,.66],[.64,.3]]],
  'ㅜ':[[[.18,.38],[.82,.38]],[[.5,.38],[.5,.8]]],'ㅠ':[[[.18,.34],[.82,.34]],[[.36,.34],[.36,.74]],[[.64,.34],[.64,.74]]],
  'ㅡ':[[[.18,.5],[.82,.5]]],'ㅣ':[[[.5,.14],[.5,.86]]],
  'ㅐ':[[[.34,.14],[.34,.86]],[[.34,.5],[.62,.5]],[[.68,.14],[.68,.86]]],
  'ㅔ':[[[.34,.14],[.34,.86]],[[.34,.5],[.62,.5]],[[.7,.14],[.7,.86]]]
};
function decomposeSyllable(ch){
  const code = ch.charCodeAt(0) - 0xAC00;
  if(code < 0 || code >= 11172) return [ch];
  const cho = Math.floor(code / 588), jung = Math.floor((code % 588) / 28), jong = code % 28;
  const parts = [INITIALS[cho], MEDIALS[jung]];
  if(jong) parts.push(FINALS[jong]);
  return parts;
}
function writingTargetFont(ctx, text, w, h){
  let size = Math.min(h * .72, w / Math.max(1, [...text].length) * 1.25);
  ctx.font = `900 ${size}px "Noto Sans KR","Apple SD Gothic Neo",sans-serif`;
  while(ctx.measureText(text).width > w * .9 && size > 20){ size -= 6; ctx.font = `900 ${size}px "Noto Sans KR","Apple SD Gothic Neo",sans-serif`; }
  return size;
}
function mountWriting(el, opts){
  if(!el) return;
  const target = opts.target;
  let mode = opts.mode || 'trace';
  let strokes = [], current = null, checked = false;
  const jamo = [...target].flatMap(decomposeSyllable).filter(c => JAMO_STROKES[c]);
  el.innerHTML = `
    <div class="row" style="margin:8px 0">
      <button type="button" class="chip ${mode==='trace'?'active':''}" data-wmode="trace">なぞり書き</button>
      <button type="button" class="chip ${mode==='free'?'active':''}" data-wmode="free">自由書き</button>
      <button type="button" class="speak-btn" data-speak="${esc(target)}">発音を聞く</button>
    </div>
    ${jamo.length ? `<div class="write-order"><span class="small muted">書き順の目安：</span>${jamo.map((j,i)=>`<span class="write-order-item"><b>${i+1}</b>${esc(j)}</span>`).join('<span class="muted">→</span>')}<button type="button" class="btn secondary" id="writeAnim">書き順アニメ</button></div>` : ''}
    <canvas class="write-canvas" width="640" height="360" aria-label="${esc(target)}を書くキャンバス"></canvas>
    <div class="row" style="margin-top:10px">
      <button type="button" class="btn secondary" id="writeUndo">1画戻す</button>
      <button type="button" class="btn secondary" id="writeClear">消す</button>
      <button type="button" class="btn pink" id="writeCheck">採点する</button>
    </div>
    <div class="write-result" aria-live="polite"></div>`;
  const canvas = el.querySelector('.write-canvas');
  const ctx = canvas.getContext('2d');
  const draw = (animStrokes = null, animProgress = 1) => {
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0,0,w,h);
    ctx.fillStyle = '#fffafd'; ctx.fillRect(0,0,w,h);
    ctx.strokeStyle = 'rgba(255,126,182,.25)'; ctx.lineWidth = 2; ctx.setLineDash([8,8]);
    ctx.beginPath(); ctx.moveTo(w/2,10); ctx.lineTo(w/2,h-10); ctx.moveTo(10,h/2); ctx.lineTo(w-10,h/2); ctx.stroke();
    ctx.setLineDash([]);
    if(mode === 'trace' || animStrokes){
      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      writingTargetFont(ctx, target, w, h);
      ctx.fillStyle = 'rgba(90,70,160,.16)';
      ctx.fillText(target, w/2, h/2 + 6);
      ctx.restore();
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const drawStroke = (pts, color, width) => {
      if(pts.length < 2){ if(pts.length){ ctx.fillStyle = color; ctx.beginPath(); ctx.arc(pts[0][0],pts[0][1],width/2,0,7); ctx.fill(); } return; }
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for(let i=1;i<pts.length;i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    };
    if(animStrokes){
      // Stroke-order animation for a single jamo / first syllable parts.
      const box = Math.min(w,h) * .78, ox = (w-box)/2, oy = (h-box)/2;
      const total = animStrokes.length;
      animStrokes.forEach((stroke, si) => {
        const local = Math.min(1, Math.max(0, animProgress * total - si));
        if(local <= 0) return;
        const pts = stroke.map(([x,y])=>[ox+x*box, oy+y*box]);
        const upto = Math.max(2, Math.ceil(pts.length * local));
        drawStroke(pts.slice(0, upto), '#7c5cff', 13);
        ctx.fillStyle = '#ff5fa2'; ctx.font = '900 26px sans-serif'; ctx.textAlign='center';
        ctx.fillText(String(si+1), pts[0][0]-16, pts[0][1]-16);
      });
      return;
    }
    strokes.forEach(s => drawStroke(s, '#3b2d5c', 15));
    if(current) drawStroke(current, '#ff5fa2', 15);
  };
  const pos = e => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX-r.left) * canvas.width / r.width, (e.clientY-r.top) * canvas.height / r.height];
  };
  canvas.addEventListener('pointerdown', e => { e.preventDefault(); canvas.setPointerCapture(e.pointerId); current = [pos(e)]; draw(); });
  canvas.addEventListener('pointermove', e => { if(!current) return; e.preventDefault(); current.push(pos(e)); draw(); });
  const endStroke = () => { if(current && current.length) strokes.push(current); current = null; draw(); };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  el.querySelectorAll('[data-wmode]').forEach(b=>b.addEventListener('click',()=>{
    mode = b.dataset.wmode;
    el.querySelectorAll('[data-wmode]').forEach(x=>x.classList.toggle('active', x===b));
    draw();
  }));
  el.querySelector('#writeUndo').addEventListener('click',()=>{ strokes.pop(); draw(); });
  el.querySelector('#writeClear').addEventListener('click',()=>{ strokes = []; checked = false; el.querySelector('.write-result').innerHTML=''; draw(); });
  const animBtn = el.querySelector('#writeAnim');
  if(animBtn) animBtn.addEventListener('click',()=>{
    const guide = jamo.flatMap(j => JAMO_STROKES[j] || []);
    if(!guide.length) return;
    const t0 = performance.now();
    const tick = now => {
      const p = Math.min(1, (now-t0) / (guide.length * 650));
      draw(guide, p);
      if(p < 1) requestAnimationFrame(tick); else setTimeout(draw, 500);
    };
    requestAnimationFrame(tick);
  });
  el.querySelector('#writeCheck').addEventListener('click',()=>{
    if(checked && opts.onResult) return;
    if(!strokes.length){ toast('まず指で書いてみてね'); return; }
    const score = scoreWriting(target, strokes, canvas.width, canvas.height);
    const ok = score >= 60;
    el.querySelector('.write-result').innerHTML = `<div class="feedback ${ok?'good':'bad'}"><div class="score">${score}<span class="small">点</span></div><p>${ok?'合格！お手本の形にしっかり重なっています。':'あと少し。お手本を薄く表示する「なぞり書き」で形を確かめてみましょう。'}</p></div>`;
    if(opts.onResult){ checked = true; opts.onResult(score, ok); }
    else if(opts.onScore) opts.onScore(score, ok);
  });
  draw();
  return {redraw:draw};
}
function scoreWriting(target, strokes, w, h){
  const gw = 96, gh = 54;
  const mask = document.createElement('canvas'); mask.width = gw; mask.height = gh;
  const mctx = mask.getContext('2d', {willReadFrequently:true});
  mctx.fillStyle = '#000'; mctx.textAlign='center'; mctx.textBaseline='middle';
  writingTargetFont(mctx, target, gw, gh);
  mctx.fillText(target, gw/2, gh/2 + 1);
  const tdata = mctx.getImageData(0,0,gw,gh).data;
  const targetCells = new Set(), userCells = new Set();
  for(let y=0;y<gh;y++) for(let x=0;x<gw;x++) if(tdata[(y*gw+x)*4+3] > 40) targetCells.add(y*gw+x);
  const mark = (x,y) => {
    const cx = Math.round(x/w*gw), cy = Math.round(y/h*gh);
    for(let dy=-1;dy<=1;dy++) for(let dx=-1;dx<=1;dx++){
      const nx=cx+dx, ny=cy+dy;
      if(nx>=0&&nx<gw&&ny>=0&&ny<gh) userCells.add(ny*gw+nx);
    }
  };
  strokes.forEach(s=>{
    for(let i=0;i<s.length;i++){
      mark(s[i][0], s[i][1]);
      if(i){ const [x1,y1]=s[i-1],[x2,y2]=s[i]; const steps=Math.max(1,Math.round(Math.hypot(x2-x1,y2-y1)/8));
        for(let k=1;k<steps;k++) mark(x1+(x2-x1)*k/steps, y1+(y2-y1)*k/steps); }
    }
  });
  if(!targetCells.size || !userCells.size) return 0;
  let hit = 0; targetCells.forEach(c=>{ if(userCells.has(c)) hit++; });
  let inside = 0; userCells.forEach(c=>{ if(targetCells.has(c)) inside++; });
  const coverage = hit / targetCells.size;
  const precision = inside / userCells.size;
  return Math.max(0, Math.min(100, Math.round(100 * (coverage*.68 + precision*.32))));
}
const WRITE_LEVELS = [
  {id:'jamo', label:'자모', title:'母音・子音', desc:'ハングルの部品から。書き順アニメ付き'},
  {id:'syllable', label:'음절', title:'音節', desc:'가・한・글など1文字'},
  {id:'word', label:'단어', title:'単語', desc:'推し活・日常の単語'},
  {id:'sentence', label:'문장', title:'文', desc:'会話フレーズを書く'}
];
function writingPool(level){
  if(level==='jamo') return [...D.vowels.map(v=>({ko:v[0],ja:v[1]})), ...D.consonants.map(v=>({ko:v[0],ja:v[1]}))];
  if(level==='syllable') return ['가','나','다','라','마','바','사','아','자','차','카','타','파','하','한','글','사','랑','최','애','공','부','학','교','친','구','밥','물','집','꿈'].map(ko=>({ko,ja:'音節'}));
  if(level==='word') return D.words.filter(w=>[...w.ko].length<=5).map(w=>({ko:w.ko,ja:w.ja}));
  return D.scenes.flatMap(s=>s.phrases).filter(p=>[...p[0]].length<=14).map(p=>({ko:p[0],ja:p[1]}));
}
function viewWrite(){
  let level = 'jamo', idx = 0, pool = shuffle(writingPool(level)), done = 0;
  const render = () => {
    const item = pool[idx % pool.length];
    const prog = state.writing?.[level] || {done:0,best:0};
    $('#app').innerHTML = `
    <div class="eyebrow">Writing</div><h1>書きレッスン</h1>
    <p class="lead">指でなぞってハングルを書く練習です。まず「なぞり書き」で形を覚えて、慣れたら「自由書き」に挑戦しましょう。60点以上で合格です。</p>
    <div class="chips">${WRITE_LEVELS.map(l=>`<button class="chip ${l.id===level?'active':''}" data-wlevel="${l.id}">${l.label} ${l.title}</button>`).join('')}</div>
    <section class="card lesson-card">
      <div id="writeCompanion"></div>
      <p class="muted small">${esc(WRITE_LEVELS.find(l=>l.id===level).desc)} ／ このレベルで合格 ${prog.done||0}回 ／ ベスト ${prog.best||0}点</p>
      <p class="ko lesson-target">${esc(item.ko)}</p>
      <p class="muted">${esc(item.ja)}</p>
      <div id="writeMount"></div>
      <p style="margin-top:14px"><button class="btn pink big-btn" id="writeNext" disabled>合格したら次へ</button></p>
    </section>`;
    setCompanion($('#writeCompanion'), 'intro', idx);
    $$('#app [data-wlevel]').forEach(b=>b.addEventListener('click',()=>{ level=b.dataset.wlevel; pool=shuffle(writingPool(level)); idx=0; render(); }));
    mountWriting($('#writeMount'), {target:item.ko, ja:item.ja, onScore:(score,ok)=>{
      setCompanion($('#writeCompanion'), ok?'correct':'wrong', idx+score);
      state.writing = state.writing || {};
      const p = state.writing[level] || {done:0,best:0};
      p.best = Math.max(p.best||0, score);
      if(ok && !render._rewarded){ p.done=(p.done||0)+1; done++; addXp(10,'書きレッスン合格'); }
      state.writing[level]=p; save();
      if(ok) $('#writeNext').disabled = false;
    }});
    render._rewarded = false;
    $('#writeNext').addEventListener('click',()=>{ idx++; render(); });
  };
  render();
}

// ---- Korean 2-beolsik keyboard typing lesson ----
const KB_ROWS = [
  ['ㅂ','ㅈ','ㄷ','ㄱ','ㅅ','ㅛ','ㅕ','ㅑ','ㅐ','ㅔ'],
  ['ㅁ','ㄴ','ㅇ','ㄹ','ㅎ','ㅗ','ㅓ','ㅏ','ㅣ'],
  ['ㅋ','ㅌ','ㅊ','ㅍ','ㅠ','ㅜ','ㅡ']
];
const KB_SHIFT = {'ㅂ':'ㅃ','ㅈ':'ㅉ','ㄷ':'ㄸ','ㄱ':'ㄲ','ㅅ':'ㅆ','ㅐ':'ㅒ','ㅔ':'ㅖ'};
const KB_COMPLEX_VOWEL = {'ㅗㅏ':'ㅘ','ㅗㅐ':'ㅙ','ㅗㅣ':'ㅚ','ㅜㅓ':'ㅝ','ㅜㅔ':'ㅞ','ㅜㅣ':'ㅟ','ㅡㅣ':'ㅢ'};
const KB_DOUBLE_FINAL = {'ㄱㅅ':'ㄳ','ㄴㅈ':'ㄵ','ㄴㅎ':'ㄶ','ㄹㄱ':'ㄺ','ㄹㅁ':'ㄻ','ㄹㅂ':'ㄼ','ㄹㅅ':'ㄽ','ㄹㅌ':'ㄾ','ㄹㅍ':'ㄿ','ㄹㅎ':'ㅀ','ㅂㅅ':'ㅄ'};
const KB_FINAL_SPLIT = Object.fromEntries(Object.entries(KB_DOUBLE_FINAL).map(([k,v])=>[v,[...k]]));
const KB_IS_VOWEL = j => MEDIALS.includes(j);
function kbCompose(cho,jung,jong){
  if(!cho) return jung || '';
  if(!jung) return cho;
  return composeHangul(INITIALS.indexOf(cho), MEDIALS.indexOf(jung), jong ? FINALS.indexOf(jong) : 0);
}
function createKoreanIME(){
  let committed = '', cho='', jung='', jong='';
  const current = () => committed + kbCompose(cho,jung,jong);
  const flush = () => { committed += kbCompose(cho,jung,jong); cho=jung=jong=''; };
  return {
    get value(){ return current(); },
    input(j){
      if(j === ' '){ flush(); committed += ' '; return current(); }
      if(KB_IS_VOWEL(j)){
        if(!cho && !jung){ jung = j; }
        else if(cho && !jung){ jung = j; }
        else if(jung && !jong){
          const complex = KB_COMPLEX_VOWEL[jung+j];
          if(complex) jung = complex; else { flush(); jung = j; }
        }else if(jong){
          const split = KB_FINAL_SPLIT[jong];
          if(split){ jong = split[0]; const nextCho = split[1]; flush(); cho = nextCho; jung = j; }
          else { const nextCho = jong; jong=''; flush(); cho = nextCho; jung = j; }
        }
        return current();
      }
      // consonant
      if(!cho && !jung){ cho = j; }
      else if(!cho && jung){ flush(); cho = j; }
      else if(cho && !jung){ flush(); cho = j; }
      else if(cho && jung && !jong){
        if(FINALS.includes(j) && !['ㄸ','ㅃ','ㅉ'].includes(j)) jong = j;
        else { flush(); cho = j; }
      }else if(jong){
        const dbl = KB_DOUBLE_FINAL[jong+j];
        if(dbl) jong = dbl; else { flush(); cho = j; }
      }
      return current();
    },
    backspace(){
      if(jong){ const split = KB_FINAL_SPLIT[jong]; jong = split ? split[0] : ''; }
      else if(jung){
        const rev = Object.entries(KB_COMPLEX_VOWEL).find(([,v])=>v===jung);
        jung = rev ? [...rev[0]][0] : '';
      }
      else if(cho){ cho=''; }
      else if(committed){
        const chars=[...committed]; const last=chars.pop(); committed=chars.join('');
        const parts = decomposeSyllable(last);
        if(parts.length>1){ cho=parts[0]; jung=parts[1]; jong=parts[2]||''; }
        else if(KB_IS_VOWEL(last)) jung=last; else if(last!==' ') cho=last;
        // one backspace removes one jamo from the reopened syllable
        if(jong){ const split=KB_FINAL_SPLIT[jong]; jong=split?split[0]:''; }
        else if(jung && cho){ const rev=Object.entries(KB_COMPLEX_VOWEL).find(([,v])=>v===jung); jung=rev?[...rev[0]][0]:''; }
      }
      return current();
    },
    reset(){ committed=''; cho=jung=jong=''; }
  };
}
function targetJamoSequence(text){
  const seq = [];
  for(const ch of text){
    if(ch===' '){ seq.push(' '); continue; }
    if('.,!?'.includes(ch)){ seq.push(ch); continue; }
    const parts = decomposeSyllable(ch);
    for(const p of parts){
      const splitFinal = KB_FINAL_SPLIT[p];
      if(splitFinal){ seq.push(...splitFinal); continue; }
      const revVowel = Object.entries(KB_COMPLEX_VOWEL).find(([,v])=>v===p);
      if(revVowel){ seq.push(...revVowel[0]); continue; }
      seq.push(p);
    }
  }
  return seq;
}
function mountTyping(el, opts){
  if(!el) return;
  const target = opts.target;
  const ime = createKoreanIME();
  let shift = false, keys = 0, correctKeys = 0, startedAt = 0, finished = false;
  const seq = targetJamoSequence(target);
  let seqPos = 0;
  el.innerHTML = `
    <div class="typing-display" aria-live="polite"><span class="typing-done"></span><span class="typing-cursor">|</span></div>
    <p class="small muted typing-guide">光っているキーが次に押すキーです。左手＝子音（青）、右手＝母音（ピンク）が基本です。ㄲ・ㅒなどは ⇧ を押してから。</p>
    <div class="kb" role="group" aria-label="韓国語キーボード">
      ${KB_ROWS.map((row,ri)=>`<div class="kb-row kb-row-${ri}">${ri===2?'<button type="button" class="kb-key kb-shift" data-kb-shift aria-label="シフト">⇧</button>':''}${row.map(j=>{
        const shifted = KB_SHIFT[j];
        const finger = KB_IS_VOWEL(j) ? 'vowel' : 'cons';
        return `<button type="button" class="kb-key ${finger}" data-kb="${esc(j)}" aria-label="${esc(j)}">${shifted?`<small>${esc(shifted)}</small>`:''}<b>${esc(j)}</b></button>`;
      }).join('')}${ri===2?'<button type="button" class="kb-key kb-back" data-kb-back aria-label="1文字消す">⌫</button>':''}</div>`).join('')}
      <div class="kb-row"><button type="button" class="kb-key kb-space" data-kb=" ">스페이스</button></div>
    </div>
    <div class="row" style="margin-top:10px">
      <button type="button" class="speak-btn" data-speak="${esc(target)}">お題を聞く</button>
      <button type="button" class="btn secondary" id="typeReset">最初から</button>
      <button type="button" class="btn pink" id="typeCheck">判定する</button>
    </div>
    <div class="typing-result" aria-live="polite"></div>`;
  const display = el.querySelector('.typing-done');
  const highlight = () => {
    const next = seq[seqPos];
    el.querySelectorAll('.kb-key').forEach(k=>{
      const j = k.dataset.kb;
      const isNext = j && (j === next || KB_SHIFT[j] === next);
      k.classList.toggle('kb-next', !!isNext);
      const b = k.querySelector('b');
      if(b && j) b.textContent = shift && KB_SHIFT[j] ? KB_SHIFT[j] : j;
    });
    el.querySelector('[data-kb-shift]')?.classList.toggle('kb-next', !!next && Object.values(KB_SHIFT).includes(next) && !shift);
    el.querySelector('[data-kb-shift]')?.classList.toggle('active', shift);
  };
  const update = () => { display.textContent = ime.value; highlight(); };
  const press = j => {
    if(finished) return;
    if(!startedAt) startedAt = Date.now();
    keys++;
    if(j === seq[seqPos]){ correctKeys++; seqPos++; }
    ime.input(j);
    update();
    if(ime.value === target) finish();
  };
  const finish = () => {
    if(finished) return; finished = true;
    const mins = Math.max((Date.now()-(startedAt||Date.now()))/60000, 1/60);
    const cpm = Math.round([...target].length / mins);
    const accuracy = keys ? Math.round(correctKeys/keys*100) : 100;
    const ok = ime.value === target;
    el.querySelector('.typing-result').innerHTML = `<div class="feedback ${ok?'good':'bad'}"><p>${ok?'完成！':'おしいです。'} 正確さ <strong>${accuracy}%</strong> ／ 速度 <strong>${cpm}字/分</strong></p></div>`;
    if(opts.onResult) opts.onResult({ok, accuracy, cpm});
  };
  el.querySelectorAll('[data-kb]').forEach(k=>k.addEventListener('click',()=>{
    let j = k.dataset.kb;
    if(shift && KB_SHIFT[j]) j = KB_SHIFT[j];
    shift = false;
    press(j);
  }));
  el.querySelector('[data-kb-shift]')?.addEventListener('click',()=>{ shift = !shift; highlight(); });
  el.querySelector('[data-kb-back]')?.addEventListener('click',()=>{
    if(finished) return;
    keys++; ime.backspace();
    // Recompute progress from current value prefix.
    seqPos = 0;
    const val = ime.value;
    let built = '';
    const probe = createKoreanIME();
    for(const j of seq){ probe.input(j); if(target.startsWith(probe.value) && probe.value.length <= val.length && val.startsWith(probe.value)) seqPos++; else break; }
    update();
  });
  el.querySelector('#typeReset').addEventListener('click',()=>{ ime.reset(); keys=0; correctKeys=0; seqPos=0; startedAt=0; finished=false; el.querySelector('.typing-result').innerHTML=''; update(); });
  el.querySelector('#typeCheck').addEventListener('click',finish);
  update();
}
const TYPING_LEVELS = [
  {id:'word', label:'단어', title:'単語', desc:'短い単語から'},
  {id:'phrase', label:'문장', title:'文', desc:'会話フレーズ'},
  {id:'listen', label:'듣기', title:'聞いて打つ', desc:'お題を隠して音声だけ'}
];
function typingPool(level){
  if(level==='phrase' || level==='listen') return D.scenes.flatMap(s=>s.phrases).filter(p=>[...p[0]].length<=16).map(p=>({ko:p[0].replace(/[.!?]$/,''),ja:p[1]}));
  return D.words.filter(w=>[...w.ko].length<=5).map(w=>({ko:w.ko,ja:w.ja}));
}
function viewTyping(){
  let level='word', idx=0, pool=shuffle(typingPool(level));
  const render = () => {
    const item = pool[idx % pool.length];
    const prog = state.typing?.[level] || {done:0,bestCpm:0,bestAcc:0};
    $('#app').innerHTML = `
    <div class="eyebrow">Typing</div><h1>キーボード打ち込み</h1>
    <p class="lead">韓国語2ボル式キーボードで、お題を打ち込む練習です。子音と母音を打つと自動で1文字に組み合わさります（例：ㅎ→ㅏ→ㄴ→ㄱ→ㅜ→ㄱ ＝ 한국）。</p>
    <div class="chips">${TYPING_LEVELS.map(l=>`<button class="chip ${l.id===level?'active':''}" data-tlevel="${l.id}">${l.label} ${l.title}</button>`).join('')}</div>
    <section class="card lesson-card">
      <div id="typeCompanion"></div>
      <p class="muted small">${esc(TYPING_LEVELS.find(l=>l.id===level).desc)} ／ 合格 ${prog.done||0}回 ／ ベスト速度 ${prog.bestCpm||0}字/分 ／ ベスト正確さ ${prog.bestAcc||0}%</p>
      ${level==='listen'
        ? `<p class="muted">音声を聞いて打ち込んでください。</p><button class="btn blue big-btn" data-speak="${esc(item.ko)}" data-rate="0.8">お題を聞く</button><p class="muted small">意味：${esc(item.ja)}</p>`
        : `<p class="ko lesson-target">${esc(item.ko)}</p><p class="muted">${esc(item.ja)}</p>`}
      <div id="typeMount"></div>
      <p style="margin-top:14px"><button class="btn pink big-btn" id="typeNext" disabled>合格したら次へ</button></p>
    </section>`;
    setCompanion($('#typeCompanion'), 'intro', idx);
    $$('#app [data-tlevel]').forEach(b=>b.addEventListener('click',()=>{ level=b.dataset.tlevel; pool=shuffle(typingPool(level)); idx=0; render(); }));
    mountTyping($('#typeMount'), {target:item.ko, ja:item.ja, onResult:res=>{
      setCompanion($('#typeCompanion'), res.ok?'correct':'wrong', idx+res.cpm);
      state.typing = state.typing || {};
      const p = state.typing[level] || {done:0,bestCpm:0,bestAcc:0};
      p.bestCpm = Math.max(p.bestCpm||0, res.cpm); p.bestAcc = Math.max(p.bestAcc||0, res.accuracy);
      if(res.ok){ p.done=(p.done||0)+1; addXp(10,'打ち込み合格'); $('#typeNext').disabled=false; }
      state.typing[level]=p; save();
    }});
    $('#typeNext').addEventListener('click',()=>{ idx++; render(); });
  };
  render();
}


/* ---- Board (mini timeline) ---- */
function boardClientId(){
  if(!state.boardClientId){
    state.boardClientId = 'c' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    save();
  }
  return state.boardClientId;
}
function boardLevel(xp){ return Math.floor(Math.sqrt(Math.max(0, xp || 0) / 100)) + 1; }
function boardMyGroup(){
  const preset = state.oshi ? oshiPresetById(state.oshi.presetId) : null;
  if(preset) return {groupId:preset.groupId, groupName:preset.group};
  if(state.oshi && state.oshi.group){
    const g = OSHI_GROUPS.find(x => x.name.toLowerCase() === String(state.oshi.group).trim().toLowerCase());
    if(g) return {groupId:g.id, groupName:g.name};
  }
  return {groupId:'', groupName:''};
}
function boardIconChoice(){
  // Returns the icon value sent to the server for the chosen icon type.
  const visual = resolveOshiVisual(state.oshi);
  const type = state.boardIconType || (visual.preset ? 'oshi' : 'mascot');
  if(type === 'photo' && state.boardIconPhoto) return state.boardIconPhoto;
  if(type === 'initial') return 'initial';
  if(type === 'oshi' && visual.preset) return visual.image || visual.mini || '/oshi/mini-mascot.png';
  return '/oshi/mini-mascot.png';
}
function boardMyMeta(){
  const visual = resolveOshiVisual(state.oshi);
  const g = boardMyGroup();
  return {
    name: (state.boardName || '').trim() || 'ハングルうさぎ',
    groupId: g.groupId, groupName: g.groupName,
    oshiName: state.oshi ? state.oshi.name : '',
    icon: boardIconChoice(),
    mini: visual.preset ? (visual.mini || '') : '/oshi/mini-mascot.png',
    xp: state.xp || 0, level: boardLevel(state.xp), streak: state.streak || 0,
    clientId: boardClientId()
  };
}
function boardAvatarHtml(icon, name, cls){
  if(icon === 'initial' || !icon){
    return `<span class="${cls || 'board-avatar'} board-initial" aria-hidden="true">${esc((name || '한').trim().slice(0,1) || '한')}</span>`;
  }
  return `<img class="${cls || 'board-avatar'}" src="${esc(icon)}" alt="" loading="lazy" onerror="this.src='/oshi/mini-mascot.png'">`;
}
function boardLang(text){
  const ko = (String(text).match(/[가-힣]/g) || []).length;
  const ja = (String(text).match(/[ぁ-んァ-ヶ一-龠]/g) || []).length;
  if(ko === 0 && ja === 0) return '';
  return ko >= ja ? 'ko' : 'ja';
}
function boardTime(ts){
  const diff = Date.now() - ts;
  if(diff < 60_000) return 'たった今';
  if(diff < 3600_000) return Math.floor(diff/60000) + '分前';
  if(diff < 86400_000) return Math.floor(diff/3600000) + '時間前';
  const d = new Date(ts);
  return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
const boardTranslateCache = new Map();
async function boardTranslate(text){
  const from = boardLang(text);
  if(!from) return '';
  const to = from === 'ko' ? 'ja' : 'ko';
  const key = from + '|' + text;
  if(boardTranslateCache.has(key)) return boardTranslateCache.get(key);
  let translated = '';
  // Translate directly from the user's device first: the free server's
  // shared IP gets blocked/quota-limited by Google and MyMemory, while
  // the device IP usually works. Try several free routes in order,
  // each with a short timeout, and only then fall back to our server.
  const q = encodeURIComponent(text);
  const fetchJson = async (url, opts = {}) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try{
      const r = await fetch(url, {...opts, signal: ctrl.signal});
      if(!r.ok) throw new Error('http ' + r.status);
      return await r.json();
    }finally{ clearTimeout(timer); }
  };
  const routes = [
    async () => {
      const data = await fetchJson('https://translate.googleapis.com/translate_a/single?client=gtx&sl=' + from + '&tl=' + to + '&dt=t&q=' + q);
      return Array.isArray(data?.[0]) ? data[0].map(seg => seg?.[0] || '').join('').trim() : '';
    },
    async () => {
      const data = await fetchJson('https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=' + from + '&tl=' + to + '&q=' + q);
      return Array.isArray(data) ? String(data[0] || '').trim() : '';
    },
    async () => {
      const data = await fetchJson('https://api.mymemory.translated.net/get?q=' + q + '&langpair=' + from + '|' + to);
      const t = String(data?.responseData?.translatedText || '').trim();
      return /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t) ? '' : t;
    },
    async () => {
      const data = await fetchJson('https://lingva.ml/api/v1/' + from + '/' + to + '/' + q);
      return String(data?.translation || '').trim();
    },
    async () => {
      const data = await fetchJson('https://simplytranslate.org/api/translate/?engine=google&from=' + from + '&to=' + to + '&text=' + q);
      return String(data?.translated_text || '').trim();
    },
    async () => {
      const data = await fetchJson('/api/translate', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({text, from})});
      return String(data?.translated || '').trim();
    }
  ];
  for(const route of routes){
    try{ translated = await route(); }catch{ translated = ''; }
    if(translated) break;
  }
  if(!translated) throw new Error('翻訳に失敗しました');
  boardTranslateCache.set(key, translated);
  return translated;
}
function boardTextHtml(text){
  const lang = boardLang(text);
  if(lang !== 'ko') return esc(text).replace(/\n/g, '<br>');
  return String(text).split(/(\s+)/).map(part => {
    if(!part.trim()) return part;
    const core = part.replace(/[.,!?~…"'()]/g, '');
    if(!/[가-힣]/.test(core)) return esc(part);
    return `<button type="button" class="board-word" data-board-word="${esc(core)}">${esc(part)}</button>`;
  }).join('').replace(/\n/g, '<br>');
}
function boardWordMeaning(word){
  const hit = D.words.find(w => w.ko === word) ||
    D.words.find(w => word.startsWith(w.ko) && w.ko.length >= 2) ||
    D.words.find(w => w.ko.startsWith(word) && word.length >= 2);
  if(hit) return `${hit.ko}（${hit.kana}）＝ ${hit.ja}`;
  return '';
}
async function boardSaveProfileRemote(){
  try{
    await fetch('/api/board/profile', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(boardMyMeta())});
  }catch{ /* profile also rides along with the next post */ }
}

function viewBoard(){
  // First visit: profile setup gate before viewing/posting.
  if(!state.boardSetupDone){ viewBoardSetup(false); return; }
  const myGroup = boardMyGroup();
  let filter = 'all';
  let posts = [];
  let openReplies = new Set();
  let showTranslation = state.boardTranslate !== false;
  let pollTimer = null;

  $('#app').innerHTML = `
    <div class="eyebrow">Board</div><h1>掲示板</h1>
    <p class="lead">同じグループ推しの友達と、韓国語と日本語でトークできるプチXです。韓国語の投稿には日本語訳、日本語の投稿には韓国語訳が自動で付きます。韓国語の単語をタップすると意味が、投稿主をタップするとプロフィールが見られます。</p>
    <section class="card board-compose">
      <div class="board-compose-head">
        <button type="button" class="board-author-btn" id="boardMyProfile" aria-label="自分のプロフィール">${boardAvatarHtml(boardIconChoice(), state.boardName)}</button>
        <div class="board-head-main">
          <strong>${esc(state.boardName || 'ハングルうさぎ')}</strong>
          ${myGroup.groupId ? `<span class="board-badge">${esc(myGroup.groupName)}推し</span>` : '<span class="board-badge soft">推し未登録</span>'}
          <span class="board-badge soft">Lv.${boardLevel(state.xp)} ・ ${state.xp || 0} XP</span>
        </div>
        <button class="btn secondary" id="boardEditProfile">プロフィール編集</button>
      </div>
      <textarea id="boardText" maxlength="280" placeholder="韓国語でも日本語でもOK。例：오늘 무대 최고였어요! / 今日のステージ最高だった！"></textarea>
      <div class="board-compose-foot">
        <span class="muted small" id="boardCount">0 / 280</span>
        <label class="board-toggle"><input type="checkbox" id="boardTranslateToggle" ${showTranslation ? 'checked' : ''}> 自動翻訳</label>
        <button class="btn pink" id="boardPost">投稿する</button>
      </div>
      <p class="muted small" style="margin:8px 0 0">投稿は保存されるので、サイトを更新しても消えません。電話番号・SNSのIDなどの個人情報は投稿できません。</p>
    </section>
    <div class="chips board-filters" id="boardFilters"></div>
    <div class="row" style="justify-content:space-between;margin:4px 0 10px">
      <span class="muted small" id="boardStatus">読み込み中…</span>
      <button class="btn secondary" id="boardRefresh">更新</button>
    </div>
    <div id="boardProfileArea"></div>
    <div id="boardList" class="board-list"></div>`;

  const renderFilters = () => {
    const chips = [['all','すべて']];
    if(myGroup.groupId) chips.push(['mine', `自分の推し（${myGroup.groupName}）`]);
    for(const g of OSHI_GROUPS) chips.push([g.id, g.name]);
    $('#boardFilters').innerHTML = chips.map(([id,label]) =>
      `<button class="chip ${filter===id?'active':''}" data-board-filter="${esc(id)}">${esc(label)}</button>`).join('');
    $$('#boardFilters [data-board-filter]').forEach(b => b.addEventListener('click', () => { filter = b.dataset.boardFilter; renderFilters(); load(); }));
  };

  const postHtml = (p, isReply) => {
    const lang = boardLang(p.text);
    const transLabel = lang === 'ko' ? '日本語訳' : lang === 'ja' ? '한국어 번역' : '';
    return `<article class="card board-post ${isReply ? 'board-reply' : ''}" data-post-id="${esc(p.id)}">
      <div class="board-head">
        <button type="button" class="board-author-btn" data-board-author="${esc(p.authorId || '')}" aria-label="${esc(p.name)}のプロフィール">${boardAvatarHtml(p.icon, p.name)}</button>
        <div class="board-head-main">
          <button type="button" class="board-author-name" data-board-author="${esc(p.authorId || '')}">${esc(p.name)}</button>
          ${p.groupName ? `<span class="board-badge">${esc(p.groupName)}推し</span>` : ''}
          <span class="board-badge soft">Lv.${p.level || 1}</span>
          ${p.oshiName ? `<span class="muted small">推し：${esc(p.oshiName)}</span>` : ''}
          <div class="muted small">${boardTime(p.createdAt)}</div>
        </div>
      </div>
      <p class="board-text">${boardTextHtml(p.text)}</p>
      <div class="board-word-tip" hidden></div>
      ${showTranslation && transLabel ? `<div class="board-trans" data-trans-for="${esc(p.id)}"><span class="muted small">${transLabel}を翻訳中…</span></div>` : ''}
      <div class="board-actions">
        <button type="button" class="board-action ${p.liked ? 'liked' : ''}" data-board-like="${esc(p.id)}" aria-label="いいね">${p.liked ? '♥' : '♡'} <span>${p.likes || 0}</span></button>
        ${isReply ? '' : `<button type="button" class="board-action" data-board-reply-toggle="${esc(p.id)}">返信 ${p.replies ? p.replies.length : 0}</button>`}
        ${lang ? `<button type="button" class="board-action" data-board-speak="${esc(p.text)}">聞く</button>` : ''}
      </div>
      ${!isReply && openReplies.has(p.id) ? `
        <div class="board-thread">
          ${(p.replies || []).map(r => postHtml(r, true)).join('') || '<p class="muted small">まだ返信はありません。韓国語で返してみましょう。</p>'}
          <div class="board-reply-form">
            <textarea maxlength="280" placeholder="返信を書く（韓国語でも日本語でもOK）" data-reply-input="${esc(p.id)}"></textarea>
            <button class="btn pink" data-board-reply-send="${esc(p.id)}">返信する</button>
          </div>
        </div>` : ''}
    </article>`;
  };

  const fillTranslations = async (list) => {
    if(!showTranslation) return;
    const all = [];
    for(const p of list){ all.push(p); for(const r of (p.replies || [])) all.push(r); }
    for(const p of all){
      const el = document.querySelector(`[data-trans-for="${CSS.escape(p.id)}"]`);
      if(!el || !boardLang(p.text)) continue;
      try{
        const translated = await boardTranslate(p.text);
        const label = boardLang(p.text) === 'ko' ? '日本語訳' : '한국어 번역';
        el.innerHTML = `<span class="board-trans-label">${label}</span> ${esc(translated)}`;
      }catch{
        el.innerHTML = `<span class="muted small">翻訳に失敗しました。</span> <button type="button" class="board-action" data-board-retrans="${esc(p.id)}">再試行</button>`;
      }
    }
  };

  const showProfile = async (authorId) => {
    const area = $('#boardProfileArea');
    if(!authorId){ toast('プロフィールがありません'); return; }
    area.innerHTML = '<div class="feedback">プロフィールを読み込み中…</div>';
    area.scrollIntoView({behavior:'smooth', block:'nearest'});
    try{
      const r = await fetch(`/api/board/profile?authorId=${encodeURIComponent(authorId)}&clientId=${encodeURIComponent(boardClientId())}`);
      const data = await r.json();
      if(!r.ok) throw new Error(data.message || 'プロフィールが見つかりませんでした');
      const p = data.profile;
      const isMe = authorId === boardClientId();
      area.innerHTML = `<section class="card board-profile">
        <div class="board-profile-head">
          ${boardAvatarHtml(p.icon, p.name, 'board-avatar board-avatar-lg')}
          <div class="board-head-main">
            <strong style="font-size:20px">${esc(p.name)}</strong>
            ${p.groupName ? `<span class="board-badge">${esc(p.groupName)}推し</span>` : ''}
            ${p.oshiName ? `<div class="muted small">設定した推し：${esc(p.oshiName)}${p.groupName ? `（${esc(p.groupName)}）` : ''}</div>` : '<div class="muted small">推し未登録</div>'}
          </div>
          ${p.mini ? `<img class="board-profile-mini" src="${esc(p.mini)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
        </div>
        <div class="board-profile-stats">
          <div><b>Lv.${p.level || 1}</b><span>レベル</span></div>
          <div><b>${p.xp || 0}</b><span>獲得XP</span></div>
          <div><b>${p.streak || 0}日</b><span>連続学習</span></div>
          <div><b>${p.postCount || 0}</b><span>投稿数</span></div>
        </div>
        ${isMe ? '<p><button class="btn secondary" id="boardProfileEdit2">プロフィールを編集</button></p>' : ''}
        <h3 style="margin-top:14px">最近の投稿</h3>
        <div class="board-list">${(p.recentPosts || []).map(x => postHtml(x, false)).join('') || '<p class="muted small">まだ投稿がありません。</p>'}</div>
        <p><button class="btn secondary" id="boardProfileClose">プロフィールを閉じる</button></p>
      </section>`;
      $('#boardProfileClose').addEventListener('click', () => { area.innerHTML = ''; });
      $('#boardProfileEdit2')?.addEventListener('click', () => viewBoardSetup(true));
      bindList(area);
      fillTranslations(p.recentPosts || []);
    }catch(e){
      area.innerHTML = `<div class="feedback bad">${esc(e.message)}</div>`;
    }
  };

  const renderList = () => {
    const list = $('#boardList');
    if(!list) return;
    list.innerHTML = posts.length ? posts.map(p => postHtml(p, false)).join('')
      : '<div class="feedback">まだ投稿がありません。最初の投稿をしてみましょう。</div>';
    bindList(list);
    fillTranslations(posts);
  };

  const bindList = (root) => {
    $$('[data-board-author]', root).forEach(b => b.addEventListener('click', () => showProfile(b.dataset.boardAuthor)));
    $$('[data-board-like]', root).forEach(b => b.addEventListener('click', async () => {
      try{
        const r = await fetch(`/api/board/${encodeURIComponent(b.dataset.boardLike)}/like`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({clientId:boardClientId()})});
        const data = await r.json();
        if(!r.ok) throw new Error(data.message || 'いいねできませんでした');
        const p = posts.find(x => x.id === b.dataset.boardLike);
        if(p){ p.likes = data.likes; p.liked = data.liked; }
        renderList();
      }catch(e){ toast(e.message); }
    }));
    $$('[data-board-reply-toggle]', root).forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.boardReplyToggle;
      if(openReplies.has(id)) openReplies.delete(id); else openReplies.add(id);
      renderList();
    }));
    $$('[data-board-reply-send]', root).forEach(b => b.addEventListener('click', async () => {
      const id = b.dataset.boardReplySend;
      const input = document.querySelector(`[data-reply-input="${CSS.escape(id)}"]`);
      const text = input.value.trim();
      if(!text){ toast('返信を入力してください'); return; }
      b.disabled = true;
      try{
        const r = await fetch(`/api/board/${encodeURIComponent(id)}/reply`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...boardMyMeta(), text})});
        const data = await r.json();
        if(!r.ok) throw new Error(data.message || '返信できませんでした');
        const idx = posts.findIndex(x => x.id === id);
        if(idx >= 0) posts[idx] = data.post;
        addXp(5, '掲示板で返信');
        renderList();
      }catch(e){ toast(e.message); b.disabled = false; }
    }));
    $$('[data-board-speak]', root).forEach(b => b.addEventListener('click', () => speak(b.dataset.boardSpeak, 0.9)));
    $$('[data-board-retrans]', root).forEach(b => b.addEventListener('click', () => {
      const p = posts.flatMap(x => [x, ...(x.replies || [])]).find(x => x.id === b.dataset.boardRetrans);
      if(p){ boardTranslateCache.delete(boardLang(p.text) + '|' + p.text); fillTranslations(posts); }
    }));
    $$('[data-board-word]', root).forEach(b => b.addEventListener('click', async () => {
      const word = b.dataset.boardWord;
      const card = b.closest('.board-post');
      const tip = card ? card.querySelector(':scope > .board-word-tip') : null;
      if(!tip) return;
      // Tapping the same word again closes the tip.
      if(!tip.hidden && tip.dataset.word === word){
        tip.hidden = true; tip.innerHTML = ''; delete tip.dataset.word;
        b.classList.remove('active');
        return;
      }
      card.querySelectorAll('.board-word.active').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      tip.dataset.word = word;
      tip.hidden = false;
      const meaning = boardWordMeaning(word);
      const show = (body) => {
        tip.innerHTML = `<strong>${esc(word)}</strong> ${body} <button type="button" class="speak-btn">聞く</button> <button type="button" class="board-word-tip-close" aria-label="閉じる">×</button>`;
        tip.querySelector('.speak-btn').addEventListener('click', () => speak(word, 0.9));
        tip.querySelector('.board-word-tip-close').addEventListener('click', () => {
          tip.hidden = true; tip.innerHTML = ''; delete tip.dataset.word;
          b.classList.remove('active');
        });
      };
      show(meaning ? esc(meaning.replace(word, '').trim()) : '意味を調べています…');
      if(!meaning){
        try{
          const translated = await boardTranslate(word);
          if(tip.dataset.word === word) show(`＝ ${esc(translated)}`);
        }catch{
          if(tip.dataset.word === word) show('の意味を調べられませんでした。');
        }
      }
    }));
  };

  const load = async () => {
    const groupParam = filter === 'all' ? '' : filter === 'mine' ? myGroup.groupId : filter;
    try{
      const r = await fetch(`/api/board?group=${encodeURIComponent(groupParam)}&clientId=${encodeURIComponent(boardClientId())}`);
      const data = await r.json();
      if(!r.ok) throw new Error('読み込めませんでした');
      posts = data.posts || [];
      const status = $('#boardStatus');
      if(status) status.textContent = `${posts.length}件の投稿`;
      renderList();
    }catch{
      const status = $('#boardStatus');
      if(status) status.textContent = '読み込みに失敗しました。更新を押してみてください。';
    }
  };

  $('#boardMyProfile').addEventListener('click', () => showProfile(boardClientId()));
  $('#boardEditProfile').addEventListener('click', () => viewBoardSetup(true));
  $('#boardText').addEventListener('input', e => { $('#boardCount').textContent = `${[...e.target.value].length} / 280`; });
  $('#boardTranslateToggle').addEventListener('change', e => {
    showTranslation = e.target.checked;
    state.boardTranslate = showTranslation; save();
    renderList();
  });
  $('#boardPost').addEventListener('click', async () => {
    const text = $('#boardText').value.trim();
    if(!text){ toast('投稿内容を入力してください'); return; }
    const btn = $('#boardPost'); btn.disabled = true;
    try{
      const r = await fetch('/api/board', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...boardMyMeta(), text})});
      const data = await r.json();
      if(!r.ok) throw new Error(data.message || '投稿できませんでした');
      $('#boardText').value = ''; $('#boardCount').textContent = '0 / 280';
      addXp(5, '掲示板に投稿');
      if(filter !== 'all' && filter !== 'mine' && filter !== myGroup.groupId) filter = 'all';
      renderFilters();
      await load();
    }catch(e){ toast(e.message); }
    btn.disabled = false;
  });
  $('#boardRefresh').addEventListener('click', load);

  boardSaveProfileRemote();
  renderFilters();
  load();
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if(currentView === 'board' && !document.hidden) load(); else clearInterval(pollTimer); }, 30000);
}

function viewBoardSetup(isEdit){
  const visual = resolveOshiVisual(state.oshi);
  let iconType = state.boardIconType || (visual.preset ? 'oshi' : 'mascot');
  let photo = state.boardIconPhoto || '';
  const iconOptions = () => {
    const opts = [];
    if(visual.preset) opts.push(['oshi', `推し（${state.oshi.name}）`, visual.image || visual.mini]);
    opts.push(['mascot', 'うさぎマスコット', '/oshi/mini-mascot.png']);
    opts.push(['photo', '自分の写真', photo || '']);
    opts.push(['initial', 'イニシャル', 'initial']);
    return opts;
  };
  const render = () => {
    $('#app').innerHTML = `
      <div class="eyebrow">Board Profile</div>
      <h1>${isEdit ? 'プロフィール編集' : '掲示板プロフィール設定'}</h1>
      <p class="lead">${isEdit ? '名前とアイコンを変更できます。' : '掲示板で投稿・閲覧する前に、名前とアイコンを設定しましょう。設定はこの端末に保存され、投稿やプロフィールに表示されます。'}</p>
      <section class="card">
        <label class="field">ニックネーム
          <input type="text" id="boardSetupName" maxlength="20" placeholder="例：グクペン / 최애는 정국 / ARMYの○○" value="${esc(state.boardName || '')}">
        </label>
        <p style="font-weight:700;margin:14px 0 8px">アイコンを選ぶ</p>
        <div class="board-icon-options">
          ${iconOptions().map(([type,label,src]) => `
            <button type="button" class="board-icon-option ${iconType===type?'active':''}" data-board-icon-type="${type}">
              ${src === 'initial'
                ? `<span class="board-avatar board-avatar-lg board-initial">${esc((state.boardName || '한').trim().slice(0,1) || '한')}</span>`
                : src
                  ? `<img class="board-avatar board-avatar-lg" src="${esc(src)}" alt="">`
                  : `<span class="board-avatar board-avatar-lg board-initial">＋</span>`}
              <span>${esc(label)}</span>
            </button>`).join('')}
        </div>
        <label class="field" id="boardPhotoField" style="${iconType==='photo' ? '' : 'display:none'}">写真を選ぶ（掲示板でみんなに表示されます）
          <input type="file" id="boardSetupPhoto" accept="image/*">
        </label>
        <div class="feedback" style="margin-top:14px">
          プレビュー：
          <span id="boardSetupPreview"></span>
          <strong id="boardSetupPreviewName">${esc(state.boardName || 'ニックネーム')}</strong>
          <span class="board-badge soft">Lv.${boardLevel(state.xp)} ・ ${state.xp || 0} XP ・ ${state.streak || 0}日連続</span>
          ${state.oshi ? `<span class="muted small">推し：${esc(state.oshi.name)}${state.oshi.group ? `（${esc(state.oshi.group)}）` : ''}</span>` : '<span class="muted small">推し未登録（推し会話タブで登録できます）</span>'}
        </div>
        <div class="row" style="margin-top:16px">
          <button class="btn pink big-btn" id="boardSetupSave">${isEdit ? '保存する' : '設定して掲示板を見る'}</button>
          ${isEdit ? '<button class="btn secondary big-btn" id="boardSetupCancel">キャンセル</button>' : ''}
        </div>
      </section>`;
    const updatePreview = () => {
      const name = $('#boardSetupName').value.trim();
      $('#boardSetupPreviewName').textContent = name || 'ニックネーム';
      const savedType = state.boardIconType, savedPhoto = state.boardIconPhoto;
      state.boardIconType = iconType; state.boardIconPhoto = photo;
      $('#boardSetupPreview').innerHTML = boardAvatarHtml(boardIconChoice(), name);
      state.boardIconType = savedType; state.boardIconPhoto = savedPhoto;
    };
    updatePreview();
    $('#boardSetupName').addEventListener('input', updatePreview);
    $$('#app [data-board-icon-type]').forEach(b => b.addEventListener('click', () => { iconType = b.dataset.boardIconType; render(); }));
    $('#boardSetupPhoto')?.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if(!file) return;
      try{
        photo = await shrinkImageToDataUrl(file, 256);
        render();
      }catch{ toast('写真を読み込めませんでした'); }
    });
    $('#boardSetupCancel')?.addEventListener('click', () => viewBoard());
    $('#boardSetupSave').addEventListener('click', async () => {
      const name = $('#boardSetupName').value.trim();
      if(!name){ toast('ニックネームを入力してください'); return; }
      if(iconType === 'photo' && !photo){ toast('写真を選んでください'); return; }
      state.boardName = name.slice(0, 20);
      state.boardIconType = iconType;
      state.boardIconPhoto = photo;
      state.boardSetupDone = true;
      try{ save(); }catch{ toast('保存できませんでした。写真を小さくしてみてください'); return; }
      await boardSaveProfileRemote();
      toast(isEdit ? 'プロフィールを保存しました' : 'プロフィール設定完了');
      viewBoard();
    });
  };
  render();
}

renderTop();
nav('home');
