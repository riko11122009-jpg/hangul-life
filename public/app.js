const D = window.HL_DATA;
const $ = (s, el=document) => el.querySelector(s);
const $$ = (s, el=document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const todayKey = () => new Date().toLocaleDateString('sv-SE');
const shuffle = a => [...a].sort(() => Math.random() - .5);
const sample = (a,n) => shuffle(a).slice(0,n);

let state = loadState();
function loadState(){
  try{
    const s = JSON.parse(localStorage.getItem('hangul-life-v1') || '{}');
    return {xp:s.xp||0, streak:s.streak||0, lastDay:s.lastDay||'', missionDay:s.missionDay||'', missionDone:!!s.missionDone, learned:s.learned||{}, boxes:s.boxes||{}, due:s.due||{}, testLevel:s.testLevel||''};
  }catch{ return {xp:0,streak:0,lastDay:'',missionDay:'',missionDone:false,learned:{},boxes:{},due:{},testLevel:''}; }
}
function save(){ localStorage.setItem('hangul-life-v1', JSON.stringify(state)); renderTop(); }
function renderTop(){ $('#xpTop').textContent = state.xp; $('#streakTop').textContent = state.streak; }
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
function speak(text, rate=0.92){
  if(!('speechSynthesis' in window)){ toast('このブラウザでは音声読み上げが使えません'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR'; u.rate = rate;
  const voice = speechSynthesis.getVoices().find(v => v.lang && v.lang.toLowerCase().startsWith('ko'));
  if(voice) u.voice = voice;
  speechSynthesis.speak(u);
}
if('speechSynthesis' in window) speechSynthesis.getVoices();

let currentView = 'home';
function nav(view){
  currentView = view;
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.nav === view));
  const views = {home:viewHome,hangul:viewHangul,speak:viewSpeak,words:viewWords,grammar:viewGrammar,talk:viewTalk,native:viewNative,listen:viewListen,test:viewTest,letter:viewLetter,search:viewSearch};
  (views[view] || viewHome)();
  window.scrollTo({top:0,behavior:'smooth'});
  $('#app').focus({preventScroll:true});
}
document.addEventListener('click', e => {
  const navBtn = e.target.closest('[data-nav]');
  if(navBtn){ nav(navBtn.dataset.nav); return; }
  const sp = e.target.closest('[data-speak]');
  if(sp){ speak(sp.dataset.speak, Number(sp.dataset.rate || 0.92)); }
});
$('#searchBtn').addEventListener('click', () => nav('search'));
$('#globalSearch').addEventListener('keydown', e => { if(e.key === 'Enter') nav('search'); });

function missionForToday(){
  const missions = [
    ['単語カードを10枚めくる','words'],['発音チェックを3文やる','speak'],['文法クイズを5問解く','grammar'],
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
      <button class="btn pink" data-nav="hangul">ハングルから始める</button>
      <button class="btn secondary" data-nav="test">今のレベルを判定</button>
      <button class="speak-btn" data-speak="안녕하세요. 한글 라이프에 오신 것을 환영합니다.">韓国語で聞く</button>
    </div>
  </section>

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
    ${[['hangul','한','ハングル特訓','母音・子音・パッチム、文字組み立て、発音変化'],['speak','말','発音チェック','お手本を聞いて声に出し、認識結果と照合'],['words','단어','単語','300語のカード・検索・4択クイズ'],['grammar','문법','文法','60項目を例文と穴埋めクイズで'],['talk','대화','会話表現','コンサートからヨントン、旅行まで8シーン'],['native','찐','ネイティブ表現','スラングと推し活用語60表現']].map(x=>`
      <article class="card"><div class="scene-head"><div class="scene-icon">${x[1]}</div><div><h3>${x[2]}</h3><p class="muted small" style="margin:0">${x[3]}</p></div></div><p><button class="btn secondary" data-nav="${x[0]}">開く</button></p></article>`).join('')}
  </div>`;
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
function scoreSpeech(target, heard){
  const t = normalizeKo(target).split(' ').filter(Boolean);
  const h = normalizeKo(heard).split(' ').filter(Boolean);
  const marks = t.map((w,i)=>({word:w, ok:h[i]===w || h.includes(w)}));
  const score = t.length ? Math.round(marks.filter(m=>m.ok).length / t.length * 100) : 0;
  return {score, marks};
}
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
async function blobToWav16k(blob){
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if(!AudioCtx) throw new Error('no_audio_context');
  const ctx = new AudioCtx();
  try{
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.min(Math.ceil(decoded.duration * 16000), 16000 * 15);
    const offline = new OfflineAudioContext(1, frames, 16000);
    const src = offline.createBufferSource();
    src.buffer = decoded; src.connect(offline.destination); src.start();
    const rendered = await offline.startRendering();
    return encodeWav16k(rendered.getChannelData(0));
  } finally { ctx.close?.(); }
}
function viewSpeak(){
  const levels = ['すべて',...new Set(D.practice.map(p=>p.level))];
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  $('#app').innerHTML = `
  <div class="eyebrow">Pronunciation</div><h1>発音チェック</h1>
  <p class="lead">お手本を聞いて、シャドーイングしてから声に出してください。ブラウザの音声認識か、録音してAIが聞き取る方法で、iPhoneでも採点できます。</p>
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
    <h3>録音してAI採点（iPhoneでもOK）</h3>
    <p class="muted small">録音ボタンを押して韓国語で読み、停止するとAIが聞き取って採点します。録音は採点のためにサーバーへ送信されますが、保存されず採点後に破棄されます。初回はAIの準備に時間がかかることがあります。</p>
    <div class="row"><button class="btn pink" id="recordBtn">録音してAI採点</button><button class="btn secondary" id="stopRecordBtn" disabled>停止して採点</button></div>
    <div id="recordArea" style="margin-top:12px"></div>
    <hr style="border:0;border-top:1px solid var(--line);margin:22px 0">
    <h3>ブラウザの音声認識でチェック</h3>
    ${Recognition
      ? '<p class="muted small">対応ブラウザではその場で文字起こしして採点します。うまくいかないときは上のAI採点を使ってください。</p>'
      : '<div class="feedback">このブラウザでは音声認識が使えない可能性があります（iOS Safari / X内ブラウザなど）。上の「録音してAI採点」ならこの端末でも採点できます。</div>'}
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
    const {score,marks} = scoreSpeech(target,heard);
    area.innerHTML=`<div class="feedback ${score>=70?'good':''}"><div class="score">${score}<span class="small">点</span></div>
    <p><strong>${esc(sourceLabel)}：</strong>${esc(heard || '（聞き取れませんでした）')}</p>
    <p>${marks.map(m=>`<span class="wordmark ${m.ok?'ok':'ng'}">${esc(m.word)}</span>`).join(' ')}</p>
    <p class="small muted">緑は一致した単語、赤は聞き取りと違う単語です。認識結果は環境で変わるため、発音の絶対評価ではありません。</p></div>`;
    addXp(score>=70?15:5,'発音チェック完了');
    return score;
  };
  const aiGuideButton = `<p style="margin-top:10px"><button class="btn pink" id="gotoAi">録音してAI採点を使う</button></p>`;
  const bindAiGuide = area => area.querySelector('#gotoAi')?.addEventListener('click',()=>{
    $('#recordBtn').scrollIntoView({behavior:'smooth',block:'center'});
    $('#recordBtn').focus();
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
    try{ rec.start(); }catch{
      errored = true;
      $('#speakResult').innerHTML=`<div class="feedback bad">音声認識を開始できませんでした。AI採点を使ってください。${aiGuideButton}</div>`;
      bindAiGuide($('#speakResult'));
      finish();
    }
  });
  let recorder=null,chunks=[],recordTimer=null,recordStartedAt=0;
  const setRecordButtons = recording => {
    $('#recordBtn').disabled = recording;
    $('#stopRecordBtn').disabled = !recording;
  };
  const aiScore = async blob => {
    const area = $('#recordArea');
    const url = URL.createObjectURL(blob);
    const player = `<audio controls src="${url}" style="width:100%;margin-top:10px"></audio><p class="small muted">自分の録音です。お手本と交互に再生して聞き比べもできます。</p>`;
    area.innerHTML = `<div class="feedback" id="aiStatus">音声を準備しています…</div>${player}`;
    let wav;
    try{ wav = await blobToWav16k(blob); }
    catch{
      area.innerHTML = `<div class="feedback bad">録音データを変換できませんでした。もう一度録音してください。</div>${player}`;
      return;
    }
    const startedAt = Date.now();
    let statusNote = '';
    try{
      const st = await (await fetch('/api/transcribe/status')).json();
      if(!st.ready) statusNote = 'AI準備中です。初回はモデル読み込みで1〜2分かかることがあります。そのまま待ってください。';
      else if(st.busy) statusNote = 'ほかの人のAI採点が終わるのを待っています…';
    }catch{}
    const tick = () => {
      const el = $('#aiStatus'); if(!el) return;
      const sec = Math.round((Date.now()-startedAt)/1000);
      el.textContent = `AIが聞き取って採点しています…（${sec}秒）${statusNote}`;
    };
    tick();
    const ticker = setInterval(tick, 1000);
    try{
      const controller = new AbortController();
      const abortTimer = setTimeout(()=>controller.abort(), 300000);
      const res = await fetch('/api/transcribe', {method:'POST', headers:{'Content-Type':'audio/wav'}, body:wav, signal:controller.signal});
      clearTimeout(abortTimer);
      const data = await res.json().catch(()=>({}));
      clearInterval(ticker);
      if(!res.ok){
        area.innerHTML = `<div class="feedback bad">${esc(data.message || 'AI採点に失敗しました。少し待ってからもう一度録音してください。')}</div>${player}`;
        return;
      }
      if(data.silent || !data.text){
        area.innerHTML = `<div class="feedback bad">${esc(data.message || '声を聞き取れませんでした。マイクに近づいて、もう少し大きな声で読んでください。')}</div>${player}`;
        return;
      }
      showScore(data.text, area, 'AIの聞き取り結果');
      area.insertAdjacentHTML('beforeend', player);
    }catch{
      clearInterval(ticker);
      area.innerHTML = `<div class="feedback bad">AI採点に接続できませんでした。通信環境を確認して、もう一度録音してください。</div>${player}`;
    }
  };
  $('#recordBtn').addEventListener('click',async()=>{
    if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined'){
      $('#recordArea').innerHTML='<div class="feedback bad">このブラウザでは録音が使えません。SafariやChromeで開いて試してください。</div>';
      return;
    }
    try{
      const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
      chunks=[];
      const mime = ['audio/mp4','audio/webm;codecs=opus','audio/webm','audio/ogg'].find(m=>MediaRecorder.isTypeSupported?.(m));
      recorder = new MediaRecorder(stream, mime ? {mimeType:mime} : undefined);
      recorder.ondataavailable = e=>{ if(e.data.size) chunks.push(e.data); };
      recorder.onstop = ()=>{
        clearInterval(recordTimer);
        stream.getTracks().forEach(t=>t.stop());
        setRecordButtons(false);
        const blob = new Blob(chunks, {type:recorder.mimeType || mime || 'audio/webm'});
        if(!blob.size){
          $('#recordArea').innerHTML='<div class="feedback bad">録音できませんでした。もう一度試してください。</div>';
          return;
        }
        aiScore(blob);
      };
      recorder.start(250);
      recordStartedAt = Date.now();
      setRecordButtons(true);
      const showTimer = () => {
        const sec = Math.min(15, Math.round((Date.now()-recordStartedAt)/1000));
        $('#recordArea').innerHTML=`<div class="feedback">録音中です… ${sec}秒 / 15秒。読み終わったら「停止して採点」を押してください。</div>`;
      };
      showTimer();
      recordTimer = setInterval(()=>{
        showTimer();
        if(Date.now()-recordStartedAt >= 15000 && recorder?.state === 'recording') recorder.stop();
      }, 500);
    }catch{
      $('#recordArea').innerHTML='<div class="feedback bad">マイクを使えませんでした。ブラウザのマイク許可を確認してください。X内ブラウザで許可できない場合は、Safariで開いて試してください。</div>';
    }
  });
  $('#stopRecordBtn').addEventListener('click',()=>{ if(recorder?.state==='recording') recorder.stop(); });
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

function viewTest(){
  let idx=0, score=0, answered=false;
  $('#app').innerHTML=`
  <div class="eyebrow">Level Test</div><h1>レベル判定テスト</h1>
  <p class="lead">全${D.levelTest.length}問です。結果から現在地とおすすめ学習順を表示します。</p>
  <section class="card" id="testArea"></section>`;
  const render=()=>{
    if(idx>=D.levelTest.length){
      let level, advice;
      if(score<=4){level='ハングル0〜入門';advice='ハングル特訓 → 挨拶・基本単語 → 発音チェック';}
      else if(score<=8){level='入門〜TOPIK1';advice='単語カード → 入門文法 → 会話シーン';}
      else if(score<=12){level='TOPIK2前後';advice='初級文法 → 書き取り → 推し活フレーズ';}
      else if(score<=16){level='TOPIK3-4前後';advice='中級文法 → ネイティブ表現 → シャドーイング';}
      else{level='TOPIK5-6を目指す段階';advice='上級文法 → スラングの使い分け → ファンレター作成';}
      state.testLevel=level; save(); addXp(30,'レベル判定完了');
      $('#testArea').innerHTML=`<div class="score">${score}<span class="small"> / ${D.levelTest.length}問</span></div>
      <h2 style="margin-top:8px">現在地：${esc(level)}</h2><p><strong>おすすめ学習順：</strong>${esc(advice)}</p>
      <div class="row"><button class="btn pink" data-nav="hangul">学習を始める</button><button class="btn secondary" id="testRetry">もう一度受ける</button></div>`;
      $('#testRetry').addEventListener('click',viewTest);
      return;
    }
    const q=D.levelTest[idx]; answered=false;
    $('#testArea').innerHTML=`<p class="muted">${idx+1} / ${D.levelTest.length}問</p><div class="progress"><i style="width:${idx/D.levelTest.length*100}%"></i></div>
    <p class="ko" style="font-size:24px;margin-top:18px">${esc(q.q)}</p>
    <div class="options">${q.options.map((o,i)=>`<button class="option" data-i="${i}">${esc(o)}</button>`).join('')}</div><div id="testFeedback"></div>`;
    $$('#testArea .option').forEach(btn=>btn.addEventListener('click',()=>{
      if(answered)return; answered=true;
      const ok=+btn.dataset.i===q.answer; if(ok)score++;
      btn.classList.add(ok?'correct':'wrong');
      $$('#testArea .option').forEach(b=>{if(+b.dataset.i===q.answer)b.classList.add('correct');});
      $('#testFeedback').innerHTML=`<div class="feedback ${ok?'good':'bad'}">${ok?'正解です。':'正解を確認してください。'}<br><button class="btn" id="testNext">${idx+1>=D.levelTest.length?'結果を見る':'次の問題'}</button></div>`;
      $('#testNext').addEventListener('click',()=>{idx++;render();});
    }));
  };
  render();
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

renderTop();
nav('home');
