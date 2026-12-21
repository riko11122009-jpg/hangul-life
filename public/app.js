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
    return {xp:s.xp||0, streak:s.streak||0, lastDay:s.lastDay||'', missionDay:s.missionDay||'', missionDone:!!s.missionDone, learned:s.learned||{}, boxes:s.boxes||{}, due:s.due||{}, testLevel:s.testLevel||'', lessonsDone:s.lessonsDone||0, lastLessonLevel:s.lastLessonLevel||'', seenItems:s.seenItems||{}};
  }catch{ return {xp:0,streak:0,lastDay:'',missionDay:'',missionDone:false,learned:{},boxes:{},due:{},testLevel:'',lessonsDone:0,lastLessonLevel:'',seenItems:{}}; }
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
  const views = {home:viewHome,lesson:viewLesson,hangul:viewHangul,speak:viewSpeak,words:viewWords,grammar:viewGrammar,talk:viewTalk,native:viewNative,listen:viewListen,test:viewTest,letter:viewLetter,search:viewSearch};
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
    ['レッスンを1回終わらせる','lesson'],['単語カードを10枚めくる','words'],['発音チェックを3文やる','speak'],['文法クイズを5問解く','grammar'],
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
    ${[['lesson','수업','レッスン','新しい言葉は解説してから出題、合間に発音チェック'],['hangul','한','ハングル特訓','母音・子音・パッチム、文字組み立て、発音変化'],['speak','말','発音チェック','お手本を聞いて声に出し、認識結果と照合'],['words','단어','単語','300語のカード・検索・4択クイズ'],['grammar','문법','文法','60項目を例文と穴埋めクイズで'],['talk','대화','会話表現','コンサートからヨントン、旅行まで8シーン'],['native','찐','ネイティブ表現','スラングと推し活用語60表現']].map(x=>`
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
      result.innerHTML = '<div class="feedback bad">マイクを使えませんでした。ブラウザのマイク許可を確認してください。X内ブラウザで許可できない場合は、Safariで開いて試してください。</div>';
      opts.onError?.();
    }
  });
  stopBtn.addEventListener('click', ()=>{ if(recorder?.state==='recording') recorder.stop(); });
}
const LESSON_LEVELS = ['入門','初級','中級','上級','ミックス'];
const LESSON_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const lessonItemId = (kind, item) => kind === 'word' ? `w:${item.ko}` : kind === 'grammar' ? `g:${item.pattern}` : `n:${item.expr}`;
function lessonLevelFromTest(testLevel){
  if(!testLevel) return '';
  if(testLevel.includes('TOPIK5-6')) return '上級';
  if(testLevel.includes('TOPIK3-4')) return '中級';
  if(testLevel.includes('TOPIK2')) return '初級';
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
  let questions = [], idx = 0, correct = 0, xpEarned = 0, speakBest = {}, finished = false;
  const gain = n => { xpEarned += n; addXp(n, ''); };
  const renderStart = () => {
    $('#app').innerHTML = `
    <div class="eyebrow">Lesson</div><h1>レッスン</h1>
    <p class="lead">初めて出る単語や文法は、まず意味を解説してから出題します。単語・文法・聞き取りの合間に発音問題も入るので、声に出して覚えられます。</p>
    <section class="card lesson-card">
      <h3>レベルを選ぶ</h3>
      <div class="chips" id="lessonLevels">${LESSON_LEVELS.map(l=>`<button class="chip ${l===level?'active':''}" data-level="${esc(l)}">${esc(l)}</button>`).join('')}</div>
      <div class="grid2">
        <article class="card soft"><div class="stat">新出 3つ</div><p class="muted small">新しい単語・文法は紹介カードで意味を覚えてから、後半でクイズに出ます</p></article>
        <article class="card pink"><div class="stat">発音 3回</div><p class="muted small">録音してAI採点、60点以上で合格。再挑戦もスキップもできます</p></article>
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
    idx = 0; correct = 0; xpEarned = 0; speakBest = {}; finished = false;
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
    }else if(q.type === 'speak'){
      body = `<p class="ko lesson-target">${esc(q.target)}</p><p class="muted">${esc(q.ja)}</p>
        <div class="row"><button class="speak-btn" data-speak="${esc(q.target)}" data-rate="0.68">ゆっくり聞く</button>
        <button class="speak-btn" data-speak="${esc(q.target)}" data-rate="0.95">普通に聞く</button>
        <span class="chip active">合格ライン 60点</span></div>
        <div id="lessonSpeakMount" style="margin-top:14px"></div>
        <div class="row" style="margin-top:12px"><button class="btn secondary" id="lessonSkip">スキップ</button></div>`;
    }
    $('#app').innerHTML = `
    <div class="eyebrow">Lesson</div><h1 style="font-size:clamp(28px,6vw,44px)">レッスン</h1>
    ${header()}
    <section class="card lesson-card">
      <div class="lesson-type">${esc(q.label)}<span class="muted small">　${esc(q.sub || '')}</span></div>
      <h2 style="margin:8px 0 14px">${esc(q.prompt)}</h2>
      ${body}
      <div id="lessonFeedback"></div>
    </section>`;
    window.scrollTo({top:0, behavior:'smooth'});
    const feedback = (ok, html) => {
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
            onScore: score => { if(!rewarded && score >= 60){ rewarded = true; gain(5); } }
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
    if(q.type === 'speak'){
      let counted = false, attempted = false;
      const showNext = () => {
        if($('#lessonNext')) return;
        $('#lessonFeedback').innerHTML = nextButton();
        bindNext();
      };
      mountAiPronunciation($('#lessonSpeakMount'), {
        target: q.target,
        passScore: 60,
        recordLabel: '録音してAI採点',
        onScore: score => {
          markSeen(q);
          if(!attempted){ attempted = true; gain(score >= 60 ? 15 : 5); }
          speakBest[idx] = Math.max(speakBest[idx] ?? 0, score);
          if(score >= 60 && !counted){ counted = true; correct++; }
          showNext();
        }
      });
      $('#lessonSkip').addEventListener('click', showNext);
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
    const scores = Object.values(speakBest);
    const avg = scores.length ? Math.round(scores.reduce((a,b)=>a+b,0) / scores.length) : null;
    $('#app').innerHTML = `
    <div class="eyebrow">Lesson Complete</div><h1>レッスン完了</h1>
    <div class="progress" style="margin:10px 0 16px"><i style="width:100%"></i></div>
    <section class="card lesson-card">
      <div class="grid">
        <article class="card soft"><div class="stat">${correct}<span class="small muted"> / ${questions.filter(q=>q.scored).length}問</span></div><p class="muted small">正解（発音は60点以上で正解）</p></article>
        <article class="card pink"><div class="stat">${avg === null ? '—' : avg}<span class="small muted">${avg === null ? '' : ' 点'}</span></div><p class="muted small">発音の平均${scores.length ? `（${scores.length}回挑戦）` : '（今回はスキップ）'}</p></article>
        <article class="card lav"><div class="stat">+${xpEarned} XP</div><p class="muted small">このレッスンで獲得（完了ボーナス含む）</p></article>
      </div>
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
