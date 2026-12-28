// HANGUL LIFE UI language switcher (Japanese / English / Simplified Chinese).
// The learning content itself is authored in Japanese; this layer
// translates the rendered text (UI, explanations, meanings, dialogue
// translations) using the dictionary in i18n-data.js, and swaps
// katakana readings for romanization outside Japanese mode.
// Korean text is left untouched. Board post bodies are skipped so the
// board's own auto-translation keeps working as before.
(() => {
  const STORAGE_KEY = 'hangul-life-lang';
  const supported = ['ja', 'en', 'zh'];
  let lang = '';
  try { lang = localStorage.getItem(STORAGE_KEY) || ''; } catch { /* ignore */ }
  if (!supported.includes(lang)) {
    const nav = (navigator.language || 'ja').toLowerCase();
    lang = nav.startsWith('zh') ? 'zh' : nav.startsWith('en') ? 'en' : 'ja';
  }
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  window.HL_LANG = lang;

  const select = document.getElementById('langSelect');
  if (select) {
    select.value = lang;
    select.addEventListener('change', () => {
      try { localStorage.setItem(STORAGE_KEY, select.value); } catch { /* ignore */ }
      location.reload();
    });
  }
  if (lang === 'ja') return;

  const dict = window.HL_I18N || {};
  const idx = lang === 'en' ? 0 : 1;
  const keys = Object.keys(dict).filter(k => dict[k] && dict[k][idx]);

  // --- Aho-Corasick over dictionary keys for substring replacement ---
  const root = { next: new Map(), fail: null, out: [] };
  for (const key of keys) {
    let node = root;
    for (const ch of key) {
      if (!node.next.has(ch)) node.next.set(ch, { next: new Map(), fail: null, out: [] });
      node = node.next.get(ch);
    }
    node.out.push(key);
  }
  const queue = [];
  for (const child of root.next.values()) { child.fail = root; queue.push(child); }
  while (queue.length) {
    const node = queue.shift();
    for (const [ch, child] of node.next) {
      let f = node.fail;
      while (f && !f.next.has(ch)) f = f.fail;
      child.fail = f ? f.next.get(ch) : root;
      child.out = child.out.concat(child.fail.out);
      queue.push(child);
    }
  }
  // Dynamic sentences with names / numbers embedded cannot be dictionary
  // keys, so handle the known templates with patterns. Captured names are
  // translated recursively (e.g. ハングルうさぎ) but user input such as
  // nicknames passes through unchanged.
  const LABELS = {
    '高精度': ['high-accuracy', '高精度'],
    '軽量': ['lightweight', '轻量']
  };
  const label = s => (LABELS[s] ? LABELS[s][idx] : translateText(s));
  const PATTERNS = [
    [/^あなたのレベル Lv\.(\d+)$/, m => idx === 0 ? `Your level: Lv.${m[1]}` : `你的等级 Lv.${m[1]}`],
    [/^推し会話 (\d+)往復$/, m => idx === 0 ? `Bias chat: ${m[1]} turns` : `和推聊天 ${m[1]} 轮`],
    [/^XP ([\d,]+)／ 次のレベルまであと ([\d,]+) XP$/, m => idx === 0 ? `XP ${m[1]} / ${m[2]} XP to the next level` : `XP ${m[1]}／距离下一等级还差 ${m[2]} XP`],
    [/^レベルが上がると推しとの会話が長くなります（今は(\d+)往復・(.+)）。一定レベルになると推しが会いに来てくれます。会話の長さは、話し始めた時点のレベルで決まります。$/,
      m => idx === 0 ? `As your level rises, chats with your bias get longer (now ${m[1]} turns, ${m[2] === '自由トーク無制限' ? 'unlimited free talk' : m[2].replace('自由トーク ', 'free talk up to ').replace('往復まで', ' turns')}). When you reach a certain level, your bias will come to visit you. Chat length is set by your level when you start.`
        : `等级提升后，和推的聊天会变长（现在 ${m[1]} 轮，${m[2] === '自由トーク無制限' ? '自由聊天不限次数' : m[2].replace('自由トーク ', '自由聊天最多 ').replace('往復まで', ' 轮')}）。达到一定等级时，推会来见你。聊天长度由开始时的等级决定。`],
    [/^Lv\.(\d+) ・ この会話は(\d+)往復(.+)（レベルが上がると長くなります）$/,
      m => idx === 0 ? `Lv.${m[1]} · This chat is ${m[2]} turns${m[3].includes('無制限') ? ' + unlimited free talk' : ''} (it gets longer as your level rises)`
        : `Lv.${m[1]} · 本次聊天 ${m[2]} 轮${m[3].includes('無制限') ? '＋自由聊天不限次数' : ''}（等级提升后会变长）`],
    [/^自由トークはあと(\d+)往復できます。レベルが上がるともっと長く話せます。$/,
      m => idx === 0 ? `Free talk: ${m[1]} more turns. Level up to talk longer.` : `自由聊天还可以聊 ${m[1]} 轮。提升等级可以聊更久。`],
    [/^「(.+)」の話だね。それ、あなたにとってはどんな意味？もう少し話して。$/,
      m => idx === 0 ? `Talking about "${m[1]}", huh. What does that mean to you? Tell me a bit more.`
        : `是「${m[1]}」的话题呢。那对你来说意味着什么？再多说一点。`],
    [/^お、「(.+)」。その話を聞いたら気になってきた。いつからそうなの？$/,
      m => idx === 0 ? `Oh, "${m[1]}". Hearing that made me curious. Since when?`
        : `哦，「${m[1]}」。听到这个我好奇起来了。从什么时候开始的？`],
    [/^「(.+)」って言うとき、顔が明るく見える。一番良かったところは何？$/,
      m => idx === 0 ? `Your face lights up when you say "${m[1]}". What part was best?`
        : `说「${m[1]}」的时候，你的表情都亮了。最好的部分是什么？`],
    [/^(.+)から通知を受け取る$/, m => idx === 0 ? `Get notifications from ${translateText(m[1])}` : `接收来自${translateText(m[1])}的通知`],
    [/^(.+)からメッセージ$/, m => idx === 0 ? `Message from ${translateText(m[1])}` : `来自${translateText(m[1])}的消息`],
    [/^(.+)のプロフィール$/, m => idx === 0 ? `${translateText(m[1])}'s profile` : `${translateText(m[1])}的资料`],
    [/^(.+)を書くキャンバス$/, m => idx === 0 ? `Canvas for writing ${m[1]}` : `书写 ${m[1]} 的画布`],
    [/^今 (\d+) 人が勉強中$/, m => idx === 0 ? `${m[1]} people studying now` : `现在有 ${m[1]} 人在学习`],
    [/^今は(.+)モデル（初回のみ約(\d+)MBダウンロード）で聞き取ります。録音は端末の外に出ません。$/,
      m => idx === 0
        ? `Listening with the ${label(m[1])} model (about ${m[2]}MB download, first time only). Your recording never leaves your device.`
        : `使用${label(m[1])}模型听取（仅首次下载约 ${m[2]}MB）。录音不会离开你的设备。`],
    [/^端末内のAI（(.+)モデル）が聞き取って採点しています…$/,
      m => idx === 0 ? `The on-device AI (${label(m[1])} model) is listening and scoring…`
        : `设备内 AI（${label(m[1])}模型）正在听取并评分…`],
    [/^AIモデル（(.+)・初回のみ約(\d+)MB）をダウンロードしています。Wi-Fi推奨です。次回から速くなります…$/,
      m => idx === 0
        ? `Downloading the AI model (${label(m[1])}, about ${m[2]}MB, first time only). Wi-Fi recommended. It will be faster next time…`
        : `正在下载 AI 模型（${label(m[1])}，仅首次约 ${m[2]}MB）。建议使用 Wi-Fi。下次会更快…`],
    [/^AIモデルをダウンロードしています (\d+)%(.*?)（初回のみ。Wi-Fi推奨、次回から速くなります）…$/,
      m => idx === 0
        ? `Downloading the AI model ${m[1]}%${m[2]} (first time only. Wi-Fi recommended, faster next time)…`
        : `正在下载 AI 模型 ${m[1]}%${m[2]}（仅首次。建议使用 Wi-Fi，下次会更快）…`],
    [/^端末内AI（(.+)モデル）の聞き取り結果$/,
      m => idx === 0 ? `On-device AI (${label(m[1])} model) result` : `设备内 AI（${label(m[1])}模型）的听取结果`],
    [/^サーバーが聞き取って採点しています…（(\d+)秒）$/,
      m => idx === 0 ? `The server is listening and scoring… (${m[1]}s)` : `服务器正在听取并评分…（${m[1]}秒）`],
    [/^今日のレッスン、5分だけでも一緒にやろう。(.+)が見てるよ$/,
      m => idx === 0 ? `Let's do today's lesson together, even just 5 minutes. ${translateText(m[1])} is watching.`
        : `今天的课程，哪怕只学5分钟也一起学吧。${translateText(m[1])}在看着你哦。`],
    [/^発音チェック、今日は1文だけ声に出してみて。(.+)に聞かせるつもりで$/,
      m => idx === 0 ? `Pronunciation check: read just one sentence out loud today, as if ${translateText(m[1])} were listening.`
        : `发音检查：今天只大声读一句就好，就当是读给${translateText(m[1])}听。`],
    [/^自動レベルアップ：(.+)に属する単語・文法・表現(\d+)個を全部完璧に覚えたら、自動で(.+)レッスンに上がります。1つの項目は、紹介のあとのクイズと別のレッスンの復習で続けて2回正解したら完璧です。間違えたらその項目は最初からやり直しです。（今：完璧に覚えた項目 (\d+)\/(\d+)個・1回正解した項目 (\d+)個）$/,
      m => idx === 0
        ? `Auto level-up: master all ${m[2]} words, grammar points and phrases in ${translateText(m[1])} and you move up to ${translateText(m[3])} lessons automatically. An item counts as mastered when you answer it correctly in two lessons in a row — the quiz after its intro card, then a review in a later lesson. One mistake resets that item. (So far: ${m[4]}/${m[5]} items mastered, ${m[6]} answered correctly once)`
        : `自动升级：把${translateText(m[1])}的单词·语法·表达共${m[2]}个全部完全记住，就会升到${translateText(m[3])}课程。一个项目要在介绍后的测验和另一节课的复习中连续答对2次才算完全记住，答错一次该项目就要从头再来。（目前：完全记住的项目 ${m[4]}/${m[5]}个，答对过1次的项目${m[6]}个）`],
    [/^自動レベルアップ：上級に属する単語・文法・表現(\d+)個を全部完璧に覚えたら、完璧達成と表示されます。1つの項目は、紹介のあとのクイズと別のレッスンの復習で続けて2回正解したら完璧です。間違えたらその項目は最初からやり直しです。（今：完璧に覚えた項目 (\d+)\/(\d+)個・1回正解した項目 (\d+)個）$/,
      m => idx === 0
        ? `Auto level-up: master all ${m[1]} words, grammar points and phrases in Advanced to complete the top level. An item counts as mastered when you answer it correctly in two lessons in a row — the quiz after its intro card, then a review in a later lesson. One mistake resets that item. (So far: ${m[2]}/${m[3]} items mastered, ${m[4]} answered correctly once)`
        : `自动升级：把高级的单词·语法·表达共${m[1]}个全部完全记住，就显示为完全达成。一个项目要在介绍后的测验和另一节课的复习中连续答对2次才算完全记住，答错一次该项目就要从头再来。（目前：完全记住的项目 ${m[2]}/${m[3]}个，答对过1次的项目${m[4]}个）`],
    [/^(.+)はもう完璧に覚えました。復習としてもう一度やっても大丈夫です。$/,
      m => idx === 0 ? `You have already mastered ${translateText(m[1])}. Feel free to review it.`
        : `${translateText(m[1])}已经完全记住了，可以当作复习再做。`],
    [/^(.+)に属する単語・文法・表現(\d+)\/(\d+)個を全部完璧に覚えました。次からは(.+)レッスンに上がります。$/,
      m => idx === 0
        ? `You have mastered all ${m[2]}/${m[3]} words, grammar points and phrases in ${translateText(m[1])}. Your lessons move up to ${translateText(m[4])} from now on.`
        : `你已经把${translateText(m[1])}的单词·语法·表达${m[2]}/${m[3]}个全部完全记住了。接下来会升到${translateText(m[4])}课程。`],
    [/^上級に属する単語・文法・表現(\d+)\/(\d+)個を全部完璧に覚えました。一番上のレベルです！$/,
      m => idx === 0
        ? `You have mastered all ${m[1]}/${m[2]} words, grammar points and phrases in Advanced. That is the top level!`
        : `你已经把高级的单词·语法·表达${m[1]}/${m[2]}个全部完全记住了。这是最高等级！`],
    [/^自動レベルアップ判定：完璧に覚えた項目 (\d+)\/(\d+)個（1回正解した項目 (\d+)個）。全部完璧になったら上がります。$/,
      m => idx === 0
        ? `Auto level-up check: ${m[1]}/${m[2]} items mastered (${m[3]} answered correctly once). Master them all to move up.`
        : `自动升级判定：完全记住的项目 ${m[1]}/${m[2]}个（答对过1次的项目${m[3]}个）。全部完全记住就会升级。`],
    [/^完了したレッスン：(\d+)回。これまでに見た言葉：(\d+)件（見た言葉は次回から復習問題になります）。発音採点は端末内のAIで行い、録音は端末の外に出ません。初回だけAIモデルのダウンロードがあります（Wi-Fi推奨）。$/,
      m => idx === 0
        ? `Lessons completed: ${m[1]}. Words seen so far: ${m[2]} (seen words become review questions next time). Pronunciation scoring runs on-device and recordings never leave your device. The AI model downloads only the first time (Wi-Fi recommended).`
        : `已完成课程：${m[1]}次。至今看过的词语：${m[2]}个（看过的词语下次会变成复习题）。发音评分在设备内进行，录音不会离开你的设备。AI 模型仅首次需要下载（建议使用 Wi-Fi）。`]
  ];
  function translateText(text) {
    if (!/[ぁ-んァ-ヶ一-龥]/.test(text)) return text;
    const trimmed = text.trim();
    for (const [re, fn] of PATTERNS) {
      const m = trimmed.match(re);
      if (m) return text.replace(trimmed, fn(m));
    }
    // Standalone katakana readings (e.g. シムァドェダ) must be romanized
    // whole; dictionary substring matches would mangle them first.
    if (/^[ァ-ヶー・\s]+$/.test(trimmed) && trimmed.length >= 2) {
      return romanizeKana(text);
    }
    if (dict[trimmed] && dict[trimmed][idx]) {
      return text.replace(trimmed, dict[trimmed][idx]);
    }
    // Find non-overlapping longest matches.
    const matches = [];
    let node = root;
    const chars = [...text];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i];
      while (node !== root && !node.next.has(ch)) node = node.fail;
      node = node.next.get(ch) || root;
      for (const key of node.out) {
        matches.push({ start: i - [...key].length + 1, end: i + 1, key });
      }
    }
    if (!matches.length) return romanizeKana(text);
    matches.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
    const taken = new Array(chars.length).fill(false);
    const chosen = [];
    for (const m of matches) {
      let free = true;
      for (let i = m.start; i < m.end; i++) if (taken[i]) { free = false; break; }
      if (!free) continue;
      for (let i = m.start; i < m.end; i++) taken[i] = true;
      chosen.push(m);
    }
    chosen.sort((a, b) => a.start - b.start);
    let out = '', pos = 0;
    for (const m of chosen) {
      out += chars.slice(pos, m.start).join('') + dict[m.key][idx];
      pos = m.end;
    }
    out += chars.slice(pos).join('');
    return romanizeKana(out);
  }

  // --- Katakana -> romaji (readings and names outside Japanese mode) ---
  const KANA = {
    'キャ':'kya','キュ':'kyu','キョ':'kyo','シャ':'sha','シュ':'shu','ショ':'sho',
    'チャ':'cha','チュ':'chu','チョ':'cho','ニャ':'nya','ニュ':'nyu','ニョ':'nyo',
    'ヒャ':'hya','ヒュ':'hyu','ヒョ':'hyo','ミャ':'mya','ミュ':'myu','ミョ':'myo',
    'リャ':'rya','リュ':'ryu','リョ':'ryo','ギャ':'gya','ギュ':'gyu','ギョ':'gyo',
    'ジャ':'ja','ジュ':'ju','ジョ':'jo','ヂャ':'ja','ヂュ':'ju','ヂョ':'jo',
    'ビャ':'bya','ビュ':'byu','ビョ':'byo','ピャ':'pya','ピュ':'pyu','ピョ':'pyo',
    'ウィ':'wi','ウェ':'we','ウォ':'wo','ヴァ':'va','ヴィ':'vi','ヴ':'vu','ヴェ':'ve','ヴォ':'vo',
    'ファ':'fa','フィ':'fi','フェ':'fe','フォ':'fo','ティ':'ti','ディ':'di','トゥ':'tu','ドゥ':'du',
    'チェ':'che','ジェ':'je','シェ':'she','ツァ':'tsa','ツィ':'tsi','ツェ':'tse','ツォ':'tso',
    'ア':'a','イ':'i','ウ':'u','エ':'e','オ':'o','カ':'ka','キ':'ki','ク':'ku','ケ':'ke','コ':'ko',
    'サ':'sa','シ':'shi','ス':'su','セ':'se','ソ':'so','タ':'ta','チ':'chi','ツ':'tsu','テ':'te','ト':'to',
    'ナ':'na','ニ':'ni','ヌ':'nu','ネ':'ne','ノ':'no','ハ':'ha','ヒ':'hi','フ':'fu','ヘ':'he','ホ':'ho',
    'マ':'ma','ミ':'mi','ム':'mu','メ':'me','モ':'mo','ヤ':'ya','ユ':'yu','ヨ':'yo',
    'ラ':'ra','リ':'ri','ル':'ru','レ':'re','ロ':'ro','ワ':'wa','ヲ':'wo','ン':'n',
    'ガ':'ga','ギ':'gi','グ':'gu','ゲ':'ge','ゴ':'go','ザ':'za','ジ':'ji','ズ':'zu','ゼ':'ze','ゾ':'zo',
    'ダ':'da','ヂ':'ji','ヅ':'zu','デ':'de','ド':'do','バ':'ba','ビ':'bi','ブ':'bu','ベ':'be','ボ':'bo',
    'パ':'pa','ピ':'pi','プ':'pu','ペ':'pe','ポ':'po','ァ':'a','ィ':'i','ゥ':'u','ェ':'e','ォ':'o',
    'ャ':'ya','ュ':'yu','ョ':'yo','ヮ':'wa'
  };
  // Prefer proper Korean romanization for known readings (kana -> ko).
  const kanaToKo = new Map();
  try {
    const D = window.HL_DATA;
    const add = (ko, kana) => { if (ko && kana && !kanaToKo.has(kana)) kanaToKo.set(kana, ko); };
    (D.words || []).forEach(w => add(w.ko, w.kana));
    (D.native || []).forEach(n => add(n.expr, n.kana));
    (D.practice || []).forEach(p => add(p.ko, p.kana));
  } catch { /* data not ready */ }
  const CHO = ['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
  const JUNG = ['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','wo','we','wi','yu','eu','ui','i'];
  const JONG = ['','k','k','ks','n','nj','nh','t','l','lk','lm','lb','ls','lt','lp','lh','m','p','ps','t','t','ng','t','t','k','t','p','t'];
  function romanizeKorean(text) {
    return [...String(text)].map(ch => {
      const code = ch.codePointAt(0);
      if (code < 0xac00 || code > 0xd7a3) return ch;
      const n = code - 0xac00;
      return CHO[Math.floor(n / 588)] + JUNG[Math.floor((n % 588) / 28)] + JONG[n % 28];
    }).join('');
  }
  function romanizeKana(text) {
    if (!/[ァ-ヶー]/.test(text)) return text;
    const trimmed = text.trim();
    if (kanaToKo.has(trimmed)) return text.replace(trimmed, romanizeKorean(kanaToKo.get(trimmed)));
    // Only romanize standalone readings (a text node that is all
    // katakana) or bracketed readings. Katakana words inside Japanese
    // sentences are handled by the dictionary, not romanized raw.
    const bracketed = text.replace(/([「『（(])([ァ-ヶー・\s]{2,})([」』）)])/g,
      (m, a, kana, b) => a + (kanaToKo.has(kana.trim())
        ? romanizeKorean(kanaToKo.get(kana.trim()))
        : romanizeKanaRun(kana)) + b);
    if (!/^[ァ-ヶー・\s]+$/.test(trimmed)) return bracketed;
    return text.replace(trimmed, kanaToKo.has(trimmed)
      ? romanizeKorean(kanaToKo.get(trimmed))
      : romanizeKanaRun(trimmed));
  }
  function romanizeKanaRun(text) {
    let out = '', i = 0;
    const chars = [...text];
    while (i < chars.length) {
      const two = chars.slice(i, i + 2).join('');
      if (KANA[two]) { out += KANA[two]; i += 2; continue; }
      const ch = chars[i];
      // Small vowels (ァィゥェォ) after a consonant kana: ドェ -> dwe,
      // ムァ -> mwa, クィ -> kwi. Replace the previous vowel, inserting
      // w when the previous kana was in the u/o row.
      if ('ァィゥェォ'.includes(ch) && /[aiueo]$/.test(out)) {
        const small = { 'ァ': 'a', 'ィ': 'i', 'ゥ': 'u', 'ェ': 'e', 'ォ': 'o' }[ch];
        const prevVowel = out[out.length - 1];
        out = out.slice(0, -1) + ((prevVowel === 'u' || prevVowel === 'o') && small !== 'u' ? 'w' : '') + small;
        i++; continue;
      }
      if (ch === 'ッ' || ch === 'っ') {
        const next = KANA[chars.slice(i + 1, i + 3).join('')] || KANA[chars[i + 1]] || '';
        out += next ? next[0] : '';
        i++; continue;
      }
      if (ch === 'ー') { const m = out.match(/[aiueo]$/); if (m) out += m[0]; i++; continue; }
      out += KANA[ch] || ch;
      i++;
    }
    return out;
  }

  // --- DOM translation ---
  const SKIP_SELECTOR = 'script, style, textarea, .board-post, .board-reply, .board-preview-post, [data-no-i18n]';
  function translateNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP_SELECTOR)) return;
      const next = translateText(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    // Translate attributes on this element AND all descendants: the
    // static header/search/tabs and innerHTML-inserted subtrees would
    // otherwise keep Japanese placeholders, titles and aria-labels.
    // Attributes are UI chrome even inside board posts (like button,
    // profile button, compose placeholder); only opt-outs are skipped.
    const attrEls = [node, ...node.querySelectorAll('[placeholder], [title], [aria-label]')];
    for (const el of attrEls) {
      if (el.closest && el.closest('[data-no-i18n]')) continue;
      for (const attr of ['placeholder', 'title', 'aria-label']) {
        const v = el.getAttribute && el.getAttribute(attr);
        if (v && /[ぁ-んァ-ヶ一-龥]/.test(v)) el.setAttribute(attr, translateText(v));
      }
    }
    if (node.closest && node.closest(SKIP_SELECTOR) && !node.matches('body')) {
      // Post bodies themselves stay untranslated (board auto-translation
      // handles them); only their UI chrome attributes above are done.
      if (node.matches('.board-post, .board-reply, .board-preview-post')) return;
    }
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach(translateNode);
  }
  let scheduled = false;
  const pending = new Set();
  const observer = new MutationObserver(mutations => {
    for (const m of mutations) {
      m.addedNodes.forEach(n => pending.add(n));
      if (m.type === 'characterData') pending.add(m.target);
    }
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const nodes = [...pending];
      pending.clear();
      observer.disconnect();
      nodes.forEach(n => { if (n.isConnected !== false) translateNode(n); });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    });
  });
  translateNode(document.body);
  document.title = translateText(document.title);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
})();
