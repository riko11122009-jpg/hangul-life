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
  function translateText(text) {
    if (!/[ぁ-んァ-ヶ一-龥]/.test(text)) return text;
    const trimmed = text.trim();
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
    if (node.closest && node.closest(SKIP_SELECTOR) && !node.matches('body')) {
      // Still translate UI chrome around board posts, but not post bodies.
      if (node.matches('.board-post, .board-reply, .board-preview-post')) return;
    }
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      const v = node.getAttribute && node.getAttribute(attr);
      if (v && /[ぁ-んァ-ヶ一-龥]/.test(v)) node.setAttribute(attr, translateText(v));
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
