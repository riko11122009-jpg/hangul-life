// HANGUL LIFE デプロイ前スモークテスト
//
// 目的: 「画面真っ白」バグ（app.js の実行時エラーで初期描画が止まる）を
// デプロイ前に必ず捕まえる。node --check は構文しか見ないため、
// 実際にローカルサーバーを起動し、jsdom でページを実行して
// 全タブが描画されること・コンソールエラーがないことを確認する。
//
// 使い方: npm run smoke   （check と合わせて npm run verify）
// 失敗したら非ゼロ終了する。通らなければデプロイ禁止（AGENTS.md 参照）。
//
// jsdom は本番依存に入れない。未インストールなら scripts/.smoke-deps に
// 自動で入れる（初回のみネットワークが必要）。

import { spawn, execSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// jsdom 内の非同期エラーでスモーク自体が落ちないように拾う（失敗として数える）
const strayErrors = [];
process.on('unhandledRejection', e => strayErrors.push(`unhandled rejection: ${e?.message || e}`));

async function loadJsdom() {
  try {
    return await import('jsdom');
  } catch { /* fall through */ }
  const depsDir = join(root, 'scripts', '.smoke-deps');
  const entry = join(depsDir, 'node_modules', 'jsdom', 'lib', 'api.js');
  if (!existsSync(entry)) {
    console.log('[smoke] jsdom がないため scripts/.smoke-deps にインストールします（初回のみ）…');
    execSync(`npm install --prefix "${depsDir}" --no-save --no-audit --no-fund jsdom@^25`, {
      cwd: root, stdio: 'inherit'
    });
  }
  return import(pathToFileURL(entry).href);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(base, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`サーバーが起動直後に終了しました (exit ${child.exitCode})`);
    try {
      const res = await fetch(base + '/');
      if (res.ok) return;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('サーバーが20秒以内に応答しませんでした');
}

// 既存ユーザーの localStorage を模したシナリオ。
// 新規 / 推し登録済み(BTS) / 新グループ登録済み の3パターンで描画を確認する。
const SCENARIOS = [
  { name: '新規ユーザー', state: null, expectXp: '0', lang: 'ja' },
  {
    name: '推し登録済みユーザー (JUNGKOOK)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JUNGKOOK', nameKo: '정국', group: 'BTS', groupId: 'bts', presetId: 'jungkook' },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja'
  },
  {
    // ジンのミニキャラが歩く場所に影だけ出る不具合の再発防止。
    // 新シートはCDNの@mainキャッシュに無いため自サーバー配信にする。
    name: '推し登録済みユーザー (JIN ミニキャラ)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JIN', nameKo: '진', group: 'BTS', groupId: 'bts', presetId: 'jin' },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja', jinMini: true
  },
  {
    name: '新グループ登録済みユーザー (BOYNEXTDOOR LEEHAN)',
    state: {
      xp: 42, streak: 1, lessonsDone: 1,
      oshi: { name: 'LEEHAN', nameKo: '이한', group: 'BOYNEXTDOOR', groupId: 'boynextdoor', presetId: 'boynextdoor-leehan' },
      boardSetupDone: false, boardPromoSeen: true
    },
    expectXp: '42', lang: 'ja'
  },
  { name: '英語モード (English)', state: null, expectXp: '0', lang: 'en' },
  { name: '中国語モード (中文)', state: null, expectXp: '0', lang: 'zh' },
  {
    // ?preview=leveltalk のときだけレベル連動のテストプレイが見える。
    // XP 1234 = Lv.4 なので、テストXP +500 で Lv.5 の節目に届き、
    // 「推しが会いに来た」演出が出るはず。
    name: 'プレビュー leveltalk (JUNGKOOK)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JUNGKOOK', nameKo: '정국', group: 'BTS', groupId: 'bts', presetId: 'jungkook' },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja', preview: true
  },
  {
    // 日本語勉強モードは全体実装。?preview=japanese では最初から開く。
    // 地の文は韓国語/英語/中国語から選べて保存される。
    name: '日本語モード特別リンク (JUNGKOOK)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JUNGKOOK', nameKo: '정국', group: 'BTS', groupId: 'bts', presetId: 'jungkook' },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja', previewJapanese: true
  },
  {
    // 推しの曲プレーヤーは全体実装。通常アクセスで全員に出ること。
    name: '推しの曲・通常アクセス (JUNGKOOK)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JUNGKOOK', nameKo: '정국', group: 'BTS', groupId: 'bts', presetId: 'jungkook' },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja', music: true
  },
  {
    // 推しの歌詞カードはテストプレイ専用。?preview=lyrics の
    // 特別リンクでのみ、レッスン完了時に表示されること。
    name: 'プレビュー lyrics (JUNGKOOK)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JUNGKOOK', nameKo: '정국', group: 'BTS', groupId: 'bts', presetId: 'jungkook' },
      seenItems: { 'g:-지만': 1700000000000 },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja', previewLyrics: true
  },
  {
    // 推しの歌詞カードと歌詞部分の再生ボタンは全体実装。
    // 通常アクセスでもレッスン完了時に表示され、ランダム単語＋
    // 文法のテストボタンだけが出ないこと。
    name: '歌詞カード全体実装・通常アクセス (JUNGKOOK)',
    state: {
      xp: 1234, streak: 3, lessonsDone: 5,
      oshi: { name: 'JUNGKOOK', nameKo: '정국', group: 'BTS', groupId: 'bts', presetId: 'jungkook' },
      seenItems: { 'g:-지만': 1700000000000 },
      boardName: 'テスト', boardSetupDone: true, boardPromoSeen: true
    },
    expectXp: '1234', lang: 'ja', lyricsLive: true
  }
];

async function runScenario({ JSDOM, VirtualConsole }, base, scenario, failures) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => {
    const msg = String(e.detail?.message || e.message || e);
    // 画像の読み込み失敗と、jsdom の CSS パーサが現代的な CSS を
    // 読めない件は描画バグではないので除外（スクリプトエラーは対象）
    if (/Could not load img/i.test(msg)) return;
    if (/Could not parse CSS stylesheet/i.test(msg)) return;
    // 公式MVプレーヤー（YouTube埋め込み）の外部読み込み失敗は
    // jsdom環境の通信事情であり描画バグではない（src自体は別途確認）
    if (/Could not load iframe|EPROTO/i.test(msg)) return;
    errors.push(`jsdomError: ${msg}`);
  });
  vc.on('error', (...args) => errors.push(`console.error: ${args.join(' ')}`));

  const pagePath = scenario.preview ? '/?preview=leveltalk' : scenario.previewJapanese ? '/?preview=japanese' : scenario.previewLyrics ? '/?preview=lyrics' : '/';
  const html = await (await fetch(base + pagePath)).text();
  const dom = new JSDOM(html, {
    url: base + pagePath,
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(window) {
      if (scenario.state) {
        window.localStorage.setItem('hangul-life-v1', JSON.stringify(scenario.state));
      }
      if (scenario.lang) {
        window.localStorage.setItem('hangul-life-lang', scenario.lang);
      }
      window.scrollTo = () => {};
      window.matchMedia = window.matchMedia || (() => ({
        matches: false, addEventListener() {}, removeEventListener() {}
      }));
      window.IntersectionObserver = window.IntersectionObserver || class {
        observe() {} unobserve() {} disconnect() {}
      };
      window.ResizeObserver = window.ResizeObserver || class {
        observe() {} unobserve() {} disconnect() {}
      };
      // 相対URLの fetch をローカルサーバーへ向ける（掲示板API等）
      const nodeFetch = fetch;
      window.fetch = (input, init) => nodeFetch(new URL(String(input), base), init);
      // jsdom にない CSS.escape を補う（実ブラウザにはある）
      window.CSS = window.CSS || {};
      window.CSS.escape = window.CSS.escape ||
        (s => String(s).replace(/[^a-zA-Z0-9_-]/g, c => '\\' + c));
      // jsdom の canvas は未実装。書きレッスンの描画で落ちないよう最小スタブ
      window.HTMLCanvasElement.prototype.getContext = function () {
        const el = this;
        const ctx = { canvas: el, measureText: () => ({ width: 0 }),
          getImageData: () => ({ data: new Uint8ClampedArray(4) }) };
        return new Proxy(ctx, {
          get: (t, p) => (p in t ? t[p] : () => undefined),
          set: (t, p, v) => { t[p] = v; return true; }
        });
      };
      window.addEventListener('error', e => errors.push(`window error: ${e.message}`));
      window.addEventListener('unhandledrejection', e =>
        errors.push(`unhandled rejection: ${e.reason?.message || e.reason}`));
    }
  });

  const { window } = dom;
  const { document } = window;
  try {
    // スクリプト読み込み＋初期描画を待つ
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const app = document.querySelector('#app');
      // #app starts with the boot-loading placeholder; only count it as
      // rendered once the real screen replaced it.
      if (app && !document.querySelector('#bootLoading') &&
          app.innerHTML.trim().length > 500) break;
      if (errors.length) break;
      await sleep(200);
    }
    await sleep(400); // 非同期の初期処理を落ち着かせる

    const app = document.querySelector('#app');
    const check = (cond, label) => {
      if (cond) console.log(`  ok: ${label}`);
      else { failures.push(`[${scenario.name}] ${label}`); console.log(`  NG: ${label}`); }
    };

    check(app && app.innerHTML.trim().length > 500,
      `ホーム本文が描画されている (${app ? app.innerHTML.trim().length : 0} chars)`);
    // 同時人数（今○人が勉強中）の表示は出さない
    check(!document.querySelector('#onlineNow') && !document.querySelector('.online-now'),
      '同時人数の表示がホームに出ない');
    if (scenario.jinMini) {
      check(!!document.querySelector('.mini-world .mini-sheet-layer'),
        'ジン登録時、歩く場所にミニキャラのシート層がある（影だけではない）');
      const avatarSrc = document.querySelector('.oshi-avatar')?.getAttribute('src') || '';
      check(avatarSrc.includes('member-jin-20261227.jpg') && !avatarSrc.includes('jsdelivr'),
        'ジンの写真はCDNではなく自サーバーから読む');
      const sheetRes = await fetch(base + '/oshi/sheet-bts-20261228-v3.png');
      check(sheetRes.ok && (sheetRes.headers.get('content-type') || '').includes('png'),
        'ジンのミニキャラシートが自サーバーから取得できる');
      const appJs = await (await fetch(base + '/app.js')).text();
      check(appJs.includes("'/oshi/sheet-bts-20261228-v3.png'") &&
        appJs.includes('HL_SAME_ORIGIN_ASSETS'),
        'ジン分はCDN書き換えを迂回する設定になっている');
    }
    if (scenario.previewJapanese) {
      check(!!document.querySelector('.jp-preview'),
        '特別リンクでは日本語勉強モードが最初から出る');
      check((document.querySelector('.jp-preview')?.textContent || '').includes('최애와 함께 일본어 공부'),
        '地の文の初期表示が韓国語');
      check(document.querySelectorAll('[data-jp-lang]').length === 3,
        '地の文の言語が韓国語/英語/中国語の3つある');
      check(!!document.querySelector('.jp-preview-photo') && !!document.querySelector('.jp-preview-mini'),
        '推しの写真とミニキャラがそのまま出る');
      document.querySelector('[data-jp-lang="en"]')?.click();
      await sleep(300);
      check((document.querySelector('.jp-preview')?.textContent || '').includes('Learn Japanese with your bias'),
        '地の文を英語に切り替えられる');
      check(window.localStorage.getItem('hangul-life-preview-japanese-lang') === 'en',
        '地の文の言語選択が保存される');
      document.querySelector('[data-jp-lang="zh"]')?.click();
      await sleep(300);
      check((document.querySelector('.jp-preview')?.textContent || '').includes('和推一起学日语'),
        '地の文を中国語に切り替えられる');
      document.querySelector('[data-jp-lang="ko"]')?.click();
      await sleep(300);
      // ホームに全機能を全部表示しないこと
      check(!document.querySelector('#jp-sec-lesson') && !document.querySelector('#jp-sec-words') &&
        !document.querySelector('.jp-feature-grid'),
        '日本語モードのホームに全機能が全部表示されない');
      check(!!document.querySelector('.jp-level-card') &&
        (document.querySelector('.jp-level-card')?.textContent || '').includes('Lv.4'),
        '日本語モードでレベルが分かる');
      document.querySelector('#settingsGearBtn')?.click();
      await sleep(250);
      check(document.querySelectorAll('.settings-panel [data-settings-jp-voice]').length === 5,
        '日本語モードで歯車から読み上げの声を選べる');
      check(document.querySelectorAll('.settings-panel [data-settings-jp-sentlen]').length === 2,
        '日本語モードで歯車から文章の長さを選べる');
      document.querySelector('#settingsCloseBtn')?.click();
      await sleep(200);
      // 上のタブで各画面（日本語版）が開くこと
      const jpTab = async (view, selector, label) => {
        document.querySelector(`.tabs button[data-nav="${view}"]`)?.click();
        // 推し会話タブは会話データを遅延読み込みしてから描画される
        for (let i = 0; i < 20 && !document.querySelector(selector); i++) await sleep(200);
        check(!!document.querySelector(selector), label);
        check(document.querySelector(`.tabs button[data-nav="${view}"]`)?.classList.contains('active'),
          `日本語モードでタブ「${view}」がアクティブになる`);
      };
      await jpTab('lesson', '#jp-sec-lesson', '日本語モードでレッスンタブが開く');
      // レッスンは韓国語モードと同じ形: 開始画面（レベル選択・文章の
      // 長さ・新出/発音カード）→ 新出紹介 → クイズ/発音のステップ進行
      check(document.querySelectorAll('[data-jp-lesson-level]').length === 6 &&
        !!document.querySelector('#jpLessonStart') &&
        (document.querySelector('#jpLessonRoot')?.textContent || '').includes('JLPT N5') &&
        (document.querySelector('#jpLessonRoot')?.textContent || '').includes('JLPT N1'),
        '日本語レッスンの開始画面にJLPT N5〜N1のレベル選択と開始ボタンがある');
      // ミニキャラのセリフは大きい方が日本語、小さい方が地の文（韓国語）
      check(/[ぁ-んァ-ヶ]/.test(document.querySelector('#jpLessonRoot .companion-ko')?.textContent || '') &&
        /[가-힣]/.test(document.querySelector('#jpLessonRoot .companion-ja')?.textContent || ''),
        '日本語レッスン開始前のミニキャラは大きい文字が日本語で小さい文字が地の文');
      check(document.querySelectorAll('[data-jp-lesson-sentlen]').length === 2,
        '日本語レッスンの開始画面で文章の長さを選べる');
      check((document.querySelector('#jpLessonRoot')?.textContent || '').includes('자동 레벨업'),
        '日本語レッスンの開始画面に自動レベルアップの案内がある');
      check((document.querySelector('#jpLessonRoot')?.textContent || '').includes('새로 배우는 것 3개') &&
        (document.querySelector('#jpLessonRoot')?.textContent || '').includes('발음 3번'),
        '日本語レッスンの開始画面に新出3つ・発音3回のカードがある');
      document.querySelector('#jpLessonStart')?.click();
      await sleep(300);
      check(!!document.querySelector('#jpLessonRoot .intro-box') &&
        !!document.querySelector('#jpLessonRoot .lesson-head') &&
        !!document.querySelector('#jpLessonRoot .progress'),
        '日本語レッスンは新出紹介カードから始まり進捗が出る');
      // 紹介3枚を進めると聞いて選ぶ問題（選択肢）になる
      for (let i = 0; i < 3; i++) {
        document.querySelector('#jpLessonNextBtn')?.click();
        await sleep(200);
      }
      check(document.querySelectorAll('#jpLessonRoot .option').length >= 3,
        '日本語レッスンの紹介の後に選択肢問題が出る');
      // XP期待値がぶれないよう、不正解の選択肢を押す（紹介3枚で+6 XP）
      document.querySelector('#jpLessonRoot .option[data-ok="false"]')?.click();
      await sleep(200);
      check(!!document.querySelector('#jpLessonNextBtn') &&
        !!document.querySelector('#jpLessonRoot .feedback'),
        '日本語レッスンで答えると解説と次へボタンが出る');
      document.querySelector('#jpLessonNextBtn')?.click();
      await sleep(300);
      check(!!document.querySelector('#jpLessonSpeakMount .ai-record-btn') &&
        (document.querySelector('#jpLessonSpeakStatus')?.textContent || '').includes('합격'),
        '日本語レッスンの合間に発音問題（60点合格まで進めない）がある');
      await jpTab('oshi', '#jp-sec-oshiTalk', '日本語モードで推し会話タブが開く');
      document.querySelector('[data-jp-talk="だいすき！"]')?.click();
      await sleep(700);
      check(/照れる|好きです|力が出ます/.test(document.querySelector('#jpOshiChat')?.textContent || ''),
        '推し会話で「だいすき」に日本語で反応する');
      await jpTab('hangul', '#jp-sec-kana', '日本語モードでかなタブが開く');
      check(document.querySelectorAll('.jp-kana-cell').length >= 90,
        '日本語モードでひらがな・カタカナ表がある');
      await jpTab('speak', '#jp-sec-speak', '日本語モードで発音タブが開く');
      check(!!document.querySelector('#jpRecordArea .ai-record-btn'),
        '日本語モードで発音の録音AI採点が使える');
      await jpTab('words', '#jp-sec-words', '日本語モードで単語タブが開く');
      await jpTab('grammar', '#jp-sec-grammar', '日本語モードで文法タブが開く');
      await jpTab('talk', '#jp-sec-talk', '日本語モードで会話タブが開く');
      check(!!document.querySelector('#jp-sec-greetings'),
        '日本語モードの会話タブに挨拶がある');
      await jpTab('native', '#jp-sec-native', '日本語モードでネイティブタブが開く');
      await jpTab('listen', '#jp-sec-dictation', '日本語モードで書き取りタブが開く');
      // 日本語書き取りも段階式: N5選ぶだけ / N4穴あき / N2全文入力
      check(document.querySelectorAll('[data-jp-dict-level]').length === 5 &&
        document.querySelectorAll('#jpDictBody .option').length === 4 &&
        !document.querySelector('#jpDictInput'),
        '日本語書き取りN5は選ぶだけになる');
      document.querySelector('[data-jp-dict-level="1"]')?.click();
      await sleep(200);
      check((document.querySelector('#jpDictBody')?.textContent || '').includes('＿＿＿') &&
        !!document.querySelector('#jpDictInput'),
        '日本語書き取りN4は穴あき1単語になる');
      document.querySelector('[data-jp-dict-level="3"]')?.click();
      await sleep(200);
      check(!!document.querySelector('#jpDictInput') &&
        !(document.querySelector('#jpDictBody')?.textContent || '').includes('＿＿＿') &&
        !document.querySelector('#jpDictBody .option'),
        '日本語書き取りN2は全文入力になる');
      document.querySelector('[data-jp-dict-level="0"]')?.click();
      await sleep(200);
      await jpTab('write', '#jp-sec-write', '日本語モードで書きタブが開く');
      check(!!document.querySelector('#jpWriteCanvas'),
        '日本語モードで書き練習が使える');
      await jpTab('typing', '#jp-sec-typing', '日本語モードでキーボードタブが開く');
      check(document.querySelectorAll('[data-jp-key]').length >= 40,
        '日本語モードでキーボードが使える');
      await jpTab('test', '#jp-sec-test', '日本語モードでレベル判定タブが開く');
      check((document.querySelector('#jp-sec-test')?.textContent || '').includes('JLPT N5'),
        '日本語モードのレベル判定がJLPT N5〜N1基準で表示される');
      await jpTab('letter', '#jp-sec-letter', '日本語モードで手紙タブが開く');
      document.querySelector('#jpLetterMake')?.click();
      await sleep(200);
      check((document.querySelector('#jpLetterOut')?.value || '').includes('大好きです'),
        '日本語モードで手紙ヘルパーが使える');
      // 検索は上の検索バーから日本語版が開く
      document.querySelector('#searchBtn')?.click();
      await sleep(350);
      check(!!document.querySelector('#jp-sec-search'),
        '日本語モードで検索が開く');
      const jpSearch = document.querySelector('#jpSearchInput');
      if (jpSearch) {
        jpSearch.value = '夢';
        jpSearch.dispatchEvent(new window.Event('input', {bubbles: true}));
        await sleep(200);
      }
      check((document.querySelector('#jpSearchResults')?.textContent || '').includes('夢'),
        '日本語モードで検索が使える');
      // ホームタブで日本語ホームへ戻れること
      document.querySelector('.tabs button[data-nav="home"]')?.click();
      await sleep(400);
      check(!!document.querySelector('.jp-preview') && !document.querySelector('#jp-sec-lesson'),
        '日本語モードでホームタブに戻れる');
      // ワンタップで韓国語モード⇄日本語モード切り替え（特別リンクのみ）
      check(!!document.querySelector('#jpModeToggle'),
        '特別リンクではモード切り替えボタンが出る');
      document.querySelector('#jpModeToggle')?.click();
      await sleep(400);
      check((document.querySelector('#app')?.textContent || '').includes('推しの言葉を') &&
        !document.querySelector('.jp-preview'),
        'ワンタップで韓国語学習モードに切り替わる');
      check(document.querySelector('.tabs button[data-nav="lesson"]')?.textContent.includes('レッスン'),
        '韓国語モードではタブ表記も戻る');
      document.querySelector('.tabs button[data-nav="lesson"]')?.click();
      await sleep(400);
      check(!document.querySelector('#jp-sec-lesson'),
        '韓国語モードのレッスンタブは韓国語版が開く');
      document.querySelector('#jpModeToggle')?.click();
      await sleep(400);
      check(!!document.querySelector('#jp-sec-lesson'),
        'ワンタップで日本語モードに戻り同じタブが日本語版になる');
      document.querySelector('.tabs button[data-nav="home"]')?.click();
      await sleep(400);
    } else {
      check(!document.querySelector('.jp-preview') && !!document.querySelector('#jpModeToggle'),
        '通常アクセスは韓国語モードで始まり切り替えボタンが見える');
    }
    if (scenario.lang && scenario.lang !== 'ja') {
      check(app && !app.textContent.includes('推しの言葉を'),
        `ホーム見出しが${scenario.lang}に翻訳されている`);
      check(document.querySelector('#langSelect')?.value === scenario.lang,
        `言語切替が${scenario.lang}になっている`);
    } else if (scenario.previewJapanese) {
      check(app && app.textContent.includes('최애와 함께 일본어 공부'),
        '日本語モードのホーム見出しが表示されている');
    } else {
      check(app && app.textContent.includes('推しの言葉を'),
        'ホーム見出し「推しの言葉を、自分の言葉に。」が表示されている');
    }
    // 設定は右上（地の文切り替えの隣）の歯車から開く。ホームには
    // 設定系カードを置かない
    const gearBtn = document.querySelector('#settingsGearBtn');
    check(!!gearBtn && gearBtn.previousElementSibling?.classList.contains('lang-switch'),
      '地の文切り替えの隣に歯車（設定）ボタンがある');
    check(!document.querySelector('#app .auth-card') &&
      !document.querySelector('#app .voice-card') &&
      !document.querySelector('#app .sentence-length-card') &&
      !document.querySelector('#app .notify-card'),
      'ホームに設定系カードがない');
    gearBtn?.click();
    await sleep(250);
    check(!!document.querySelector('.settings-panel') &&
      !!document.querySelector('.settings-panel .notify-card') &&
      !!document.querySelector('.settings-panel .asr-model-select'),
      '歯車を押すと設定パネル（通知・聞き取り精度含む）が開く');
    // 読み上げの声カード（デフォルト＋男性1・男性2・女性1・女性2）
    check(document.querySelectorAll('.settings-panel .tts-voice-select [data-tts-voice]').length === 5,
      '読み上げの声の選択肢が5つある');
    // 文章の長さ（短い/長い）: デフォルト短い、選択が保存される
    check(document.querySelectorAll('.settings-panel .sentence-length-select [data-sentence-length]').length === 2,
      '文章の長さの選択肢が2つある');
    check(document.querySelector('[data-sentence-length="short"]')?.classList.contains('active'),
      '文章の長さのデフォルトは短い');
    document.querySelector('[data-sentence-length="long"]')?.click();
    check(JSON.parse(window.localStorage.getItem('hangul-life-v1') || '{}').sentenceLength === 'long',
      '文章の長さの選択が保存される');
    document.querySelector('[data-sentence-length="short"]')?.click();
    const advPractice = window.HL_DATA.practice.filter(x => x.level === '上級');
    check(advPractice.length === 12 && advPractice.every(x => x.koShort && x.koShort.length < x.ko.length),
      '上級発音文12件すべてに短い版がある');
    const advWords = window.HL_DATA.words.filter(x => x.cat === '上級表現');
    check(advWords.length === 30 && advWords.every(x => x.exShort && x.exShort.length < x.ex.length),
      '上級単語30語すべてに短い例文がある');
    const advGrammar = window.HL_DATA.grammar.filter(x => x.level.includes('上級'));
    check(advGrammar.length === 25 && advGrammar.every(x => x.ex1Short && x.ex2Short),
      '上級文法25項目すべてに短い例文がある');
    const advTest = window.HL_DATA.levelTestStages.find(x => x.id === 'advanced').questions;
    check(advTest.slice(0, 10).every(x => x.qShort) &&
      advTest.filter(x => x.field === 'リスニング').every(x => x.extraShort && x.optionsShort?.length === 4) &&
      advTest.filter(x => x.field === '読解').every(x => x.extraShort && x.extraShort.length < x.extra.length),
      '上級レベル判定すべてに短い版がある');
    // 上級の難易度ランプ: 入口→中盤→終盤。終盤は今までのTOPIK5-6を残す
    const advNative = window.HL_DATA.native.slice(36, 60);
    const stageCounts = list => [1,2,3].map(stage => list.filter(x => x.advStage === stage).length);
    check(stageCounts(advWords).every(n => n > 0) &&
      stageCounts(advGrammar).every(n => n > 0) &&
      stageCounts(advNative).every(n => n > 0) &&
      stageCounts(advPractice).every(n => n > 0),
      '上級の単語・文法・表現・発音文すべてに入口/中盤/終盤がある');
    check(['単語','文法','リスニング','読解'].every(f =>
      advTest.some(x => x.field === f && x.advStage === 1) &&
      advTest.some(x => x.field === f && x.advStage === 3)),
      '上級レベル判定の全分野に入口問題と終盤問題がある');
    const advLesson = window.eval("buildLesson('上級', {seen:{}, lessonsDone:0})");
    const advIntroStages = advLesson.filter(x => x.type === 'intro').map(x => x.item.advStage || 2);
    const advSpeakStages = advLesson.filter(x => x.type === 'speak' && x.kind === 'practice').map(x => x.item.advStage || 2);
    check(advIntroStages.length > 0 && advIntroStages.every(stage => stage === 1) &&
      advSpeakStages.length > 0 && advSpeakStages.every(stage => stage === 1),
      '上級レッスンの最初は入口レベルから始まる');
    // レッスン内になぞり書きはなく、書き問題はキーボード打ち込み2問
    check(!advLesson.some(x => x.type === 'write') &&
      advLesson.filter(x => x.type === 'typing').length === 2,
      'レッスン内はなぞり書きなしでキーボード打ち込みになる');
    // リスニング段階式: 入門は選ぶだけ、初級は穴あき1単語、
    // 中級・上級は全文入力（ミックスは穴あき）
    const dictQs = ['入門','初級','中級','上級','ミックス'].map(lv =>
      window.eval(`buildLesson('${lv}', {seen:{}, lessonsDone:0})`)
        .find(x => x.type === 'dictation'));
    check(JSON.stringify(dictQs.map(q => q?.mode)) ===
      JSON.stringify(['choice','blank','full','full','blank']),
      `レッスンの書き取りがレベルで段階式になる (${dictQs.map(q => q?.mode).join('/')})`);
    check(dictQs[0].options?.length === 4 &&
      dictQs[0].options.filter(o => o.ok).length === 1 &&
      new Set(dictQs[0].options.map(o => o.text)).size === 4,
      '入門の書き取りは正解1つの4択になる');
    check(dictQs[1].blank?.display.includes('＿＿＿') && !!dictQs[1].blank?.answer,
      '初級の書き取りは空欄1単語になる');
    // レッスン単語の優先順位: どのレベルでも日常単語を推し活用
    // 単語より先に出す。推し活用単語は消えず、入門の新出では
    // 日常3 : 推し活1で混ざり、復習では3レッスンに1回先に出る
    // ので、完璧判定（2回正解）も止まらない。
    const dailyFirst = window.eval(`(() => {
      const oshiCat = LESSON_OSHI_WORD_CAT;
      const introWordCats = lv => buildLesson(lv, {seen:{}, lessonsDone:0})
        .filter(x => x.type === 'intro' && x.kind === 'word')
        .map(x => x.item.cat);
      const levels = ['入門','初級','中級','上級','ミックス'];
      const firstCats = Object.fromEntries(levels.map(lv => [lv, introWordCats(lv)]));
      // 入門の新出を順に消費すると日常3 : 推し活1で出て、
      // 推し活用単語45語が全部、日常単語を使い切る前に出そろう
      const seen = {};
      const freshSeq = [];
      let oshiIntroduced = 0, dailyIntroduced = 0, lessonsUsed = 0;
      for(let i = 0; i < 200 && oshiIntroduced < 45; i++){
        const intros = buildLesson('入門', {seen, lessonsDone:i})
          .filter(x => x.type === 'intro' && x.kind === 'word');
        if(!intros.length) break;
        lessonsUsed++;
        for(const x of intros){
          const isOshi = x.item.cat === oshiCat;
          freshSeq.push(isOshi ? 'O' : 'D');
          if(isOshi) oshiIntroduced++; else dailyIntroduced++;
          seen[x.itemId] = 1000 + i;
        }
      }
      // 復習: 推し活用単語が一番古くても、通常レッスンでは日常
      // 単語の復習が先。3レッスンに1回だけ推し活用単語が先に出る
      const greet = D.words.find(w => w.cat === '挨拶・基本');
      const daily = D.words.find(w => w.cat === '日常');
      const oshi = D.words.find(w => w.cat === oshiCat);
      const reviewSeen = {
        ['w:' + oshi.ko]: 1000,
        ['w:' + greet.ko]: 2000,
        ['w:' + daily.ko]: 3000
      };
      const listenCat = done => buildLesson('初級',
        {seen:{...reviewSeen}, lessonsDone:done, masteryS:() => 0})
        .find(x => x.type === 'listen')?.item?.cat;
      return {
        firstCats,
        freshSeq: freshSeq.slice(0, 12).join(''),
        oshiTotal: D.words.filter(w => w.cat === oshiCat).length,
        jpOshiKept: JP_ALL_WORDS.some(w => w.jp === '推し'),
        oshiIntroduced, dailyIntroduced, lessonsUsed,
        listenCats: [0,1,2,3,4,5].map(listenCat)
      };
    })()`);
    check(Object.values(dailyFirst.firstCats).every(cats =>
        cats.length > 0 && cats.every(cat => cat !== '推し活・K-POP')) &&
      dailyFirst.firstCats['入門'].includes('挨拶・基本'),
      `どのレベルでも新出単語は日常単語が先に出る (${JSON.stringify(dailyFirst.firstCats)})`);
    check(dailyFirst.freshSeq === 'DDDODDDODDDO' &&
      dailyFirst.oshiTotal === 45 && dailyFirst.jpOshiKept &&
      dailyFirst.oshiIntroduced === 45 &&
      dailyFirst.dailyIntroduced === 135 &&
      dailyFirst.lessonsUsed === 90,
      `入門の新出は日常3:推し活1で、推し活用単語も全部出そろう (${dailyFirst.freshSeq} / 推し活${dailyFirst.oshiIntroduced}語・日常${dailyFirst.dailyIntroduced}語・${dailyFirst.lessonsUsed}レッスン)`);
    check(JSON.stringify(dailyFirst.listenCats) === JSON.stringify(
        ['挨拶・基本','挨拶・基本','推し活・K-POP',
         '挨拶・基本','挨拶・基本','推し活・K-POP']),
      `復習は日常単語が先で、3レッスンに1回だけ推し活用単語が先に出る (${dailyFirst.listenCats.join('/')})`);
    // 自動レベルアップ: 正解率ではなく項目ごと。レベル内の全項目が
    // 「別のレッスンで続けて2回、その項目の問題を全部正解」で
    // 完璧になって初めて上がる。間違えた項目は0回に戻る。
    const mastery = window.eval(`(() => {
      const homeOf = id => id.startsWith('a') ? 'A' : id.startsWith('b') ? 'B' : null;
      const idsOf = lv => lv === 'A' ? ['a1','a2'] : ['b1'];
      const rec = (entries, cur, results) =>
        recordLessonMastery(entries, cur, results, homeOf, idsOf);
      let entries = {A:{}, B:{}}, flags = [], stats = [];
      const lessons = [
        // a1は同じレッスンで2問正解でも1回分。まだ完璧は0個
        [{itemId:'a1',ok:true},{itemId:'a1',ok:true},{itemId:'a2',ok:true}],
        // a1は2レッスン目で完璧。a2は間違えて0回に戻る
        [{itemId:'a1',ok:true},{itemId:'a2',ok:false}],
        [{itemId:'a2',ok:true}],
        // 同じレッスンで正解と不正解が混ざったら失敗で0回に戻る
        [{itemId:'a2',ok:true},{itemId:'a2',ok:false}],
        [{itemId:'a2',ok:true}],
        // 全項目そろって初めて上がる
        [{itemId:'a2',ok:true}],
        // 繰り返し上がらない
        [{itemId:'a1',ok:true},{itemId:'a2',ok:true}]
      ];
      for(const results of lessons){
        const r = rec(entries, 'A', results);
        entries = r.entries; flags.push(r.mastered);
        stats.push(r.stats.mastered + '/' + r.stats.total + '+' + r.stats.learning);
      }
      // 下のレベルの項目は、上のレッスンで出ても所属レベルに数える
      let cross = {A:{}, B:{}};
      cross = rec(cross, 'A', [{itemId:'b1',ok:true}]).entries;
      const crossFirst = cross.B.items.b1?.s;
      const crossDone = rec(cross, 'A', [{itemId:'b1',ok:true}]);
      // 旧判定（直近5回の正解項目）の記録を引き継ぐ
      const legacy = migrateLegacyMastery({
        A:{recent:[{answered:8,correct:8,items:['a1','b1']},
                   {answered:8,correct:7,items:['a1']}]},
        B:{}}, homeOf);
      // アカウント側と端末側の合流
      const merged = mergeMasteryEntry(
        {items:{a1:{s:1}}, promotedAt:100},
        {items:{a1:{s:2,m:50}, a2:{s:1}}, promotedAt:200});
      // 韓国語の全項目が重複なく4レベルに分かれる
      const koCounts = LESSON_LEVEL_ORDER.map(lv => koLessonLevelItemIds(lv).length);
      const koTotal = koCounts.reduce((a,b) => a+b, 0);
      const koAll = D.words.length + D.grammar.length + D.native.length;
      // 日本語の全項目も重複なく5レベルに分かれる
      const jpIds = [
        ...JP_ALL_WORDS.map(w => 'jp:word:' + w.jp),
        ...JP_ALL_GRAMMAR.map(g => 'jp:grammar:' + g.pattern),
        ...JP_ALL_NATIVE.map(n => 'jp:native:' + n.jp)];
      const jpCounts = [0,1,2,3,4].map(lv =>
        JP_ALL_WORDS.filter(w => w.level === lv).length +
        JP_ALL_GRAMMAR.filter(g => g.level === lv).length +
        JP_ALL_NATIVE.filter(n => n.level === lv).length);
      return {flags:flags.join(','), stats:stats.join(' '),
        promotedAt:!!entries.A.promotedAt,
        crossFirst, crossMastered:crossDone.mastered,
        crossPromoted:!!crossDone.entries.B.promotedAt,
        legacyA1:legacy.A.items.a1?.s, legacyB1:legacy.B.items.b1?.s,
        legacyCleared:legacy.A.recent.length === 0 && legacy.A.v === 2,
        mergedA1:merged.items.a1?.s, mergedA2:merged.items.a2?.s,
        mergedPromotedAt:merged.promotedAt,
        koCounts, koTotal, koAll, jpCounts,
        jpUnique:new Set(jpIds).size, jpTotal:jpIds.length};
    })()`);
    check(mastery.flags === 'false,false,false,false,false,true,false' &&
      mastery.stats === '0/2+2 1/2+0 1/2+1 1/2+0 1/2+1 2/2+0 2/2+0' &&
      mastery.promotedAt,
      `自動レベルアップは全項目が別レッスンで続けて2回正解して初めて上がる (${mastery.flags} / ${mastery.stats})`);
    check(mastery.crossFirst === 1 && mastery.crossMastered === false &&
      mastery.crossPromoted,
      '下のレベルの復習は所属レベルの記録に数える');
    check(mastery.legacyA1 === 2 && mastery.legacyB1 === 1 &&
      mastery.legacyCleared,
      '旧判定の正解記録を項目別記録へ引き継ぐ');
    check(mastery.mergedA1 === 2 && mastery.mergedA2 === 1 &&
      mastery.mergedPromotedAt === 100,
      '項目別記録はアカウント側と端末側で合流する');
    check(mastery.koTotal === mastery.koAll &&
      mastery.koCounts.every(n => n > 0),
      `韓国語の全項目が重複なく4レベルに分かれる (${mastery.koCounts.join('/')})`);
    check(mastery.jpUnique === mastery.jpTotal &&
      mastery.jpCounts.every(n => n > 0) &&
      mastery.jpCounts.reduce((a,b) => a+b, 0) === mastery.jpTotal,
      `日本語の全項目が重複なく5レベルに分かれる (${mastery.jpCounts.join('/')})`);
    // 発音チェックが定期的に認識しなくなる対策: 空の聞き取り結果は
    // 劣化したAIセッションを捨てて同じ録音を聞き直し、忙しい状態も
    // 残らない。録音中にお手本を押しても再生セッションへ切り替えない。
    const asrHeal = await window.eval(`(async () => {
      let calls = 0, loads = 0;
      const fake = async () => ({ text: ++calls === 1 ? '' : '안녕하세요' });
      fake.dispose = async () => {};
      loadLocalTranscriber = async () => { loads++; localTranscriberReady = true; return fake; };
      const r = await transcribeOnDevice(new Float32Array(1600), null, '안녕하세요', 'ko');
      return { text: r.text, calls, loads, busy: localTranscribeBusy };
    })()`);
    check(asrHeal.text === '안녕하세요' && asrHeal.calls === 2 &&
      asrHeal.loads === 2 && !asrHeal.busy,
      '空の聞き取りはAIセッションを立て直して聞き直す');
    check(window.eval(`(() => {
      micActive = true;
      const t = speakToken;
      speak('안녕하세요');
      const same = speakToken === t;
      micActive = false;
      return same;
    })()`), '録音中はお手本再生でマイクのセッションを奪わない');
    // 音声認識が死ぬ再発防止: 破棄が終わらないセッションでも
    // reset が返ってきて busy が残らないこと、iOS の自動は軽量
    // モデルから始まること、音声まわりの待ちに上限があること。
    if (scenario.name === '新規ユーザー') {
      const asrWedge = await window.eval(`(async () => {
        const hung = async () => ({ text: '안녕하세요' });
        hung.dispose = () => new Promise(() => {});
        localTranscriberPromise = Promise.resolve(hung);
        localTranscriberKey = 'tiny';
        localTranscriberReady = true;
        const started = Date.now();
        await resetLocalTranscriber();
        const resetMs = Date.now() - started;
        const timeoutKind = await withAudioTimeout(
          new Promise(() => {}), 50, 'audio_decode_timeout')
          .then(() => 'resolved', e => e.message);
        return {
          resetMs,
          cleared: localTranscriberPromise === null && !localTranscribeBusy,
          ios: isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'iPhone', 5),
          ipad: isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 5),
          desktop: isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X)', 'MacIntel', 0),
          timeoutKind
        };
      })()`);
      check(asrWedge.resetMs < 6000 && asrWedge.cleared,
        '破棄が終わらないAIセッションでも立て直しが返ってきてbusyが残らない');
      check(asrWedge.ios && asrWedge.ipad && !asrWedge.desktop,
        'iOS判定がiPhone/iPadだけを軽量モデル開始にする');
      check(asrWedge.timeoutKind === 'audio_decode_timeout',
        '音声まわりの待ちには上限があり固まらない');
    }
    const advPicked = window.eval("pickStageQuestions(HL_DATA.levelTestStages.find(x => x.id === 'advanced'))");
    check(advPicked.length === 8 &&
      advPicked.slice(0, 4).every(x => x.advStage === 1) &&
      advPicked.slice(4).every(x => x.advStage === 3),
      '上級レベル判定は前半が入口、後半が終盤になる');
    // 空欄補充は訳に沿って答えが1つに決まる形にする
    check(window.HL_DATA.grammar.length === 108 &&
      window.HL_DATA.grammar.every(g => g.quizJa && g.quiz.includes('___')),
      '文法108項目すべての空欄補充に文の訳がある');
    check(window.HL_DATA.levelTestStages.every(stage =>
      stage.questions.filter(q => q.field === '文法' && q.q.includes('___'))
        .every(q => /（[^）]+）/.test(q.q))),
      'レベル判定の文法空欄すべてに訳の手がかりがある');
    // 日本語プレビューではレッスンの新出紹介3枚で+6 XP入っている
    const expectedXpNow = scenario.previewJapanese
      ? String(Number(scenario.expectXp) + 6) : scenario.expectXp;
    check(document.querySelector('#xpTop')?.textContent === expectedXpNow,
      `XP表示が正しい (${document.querySelector('#xpTop')?.textContent} / 期待 ${expectedXpNow})`);
    // ログイン（ID+パスワード）カードがホームに出ること。ログインは
    // 任意で、未ログインでも今まで通り使える。
    check(!!document.querySelector('.settings-panel .auth-card [data-auth-id]') &&
      !!document.querySelector('.settings-panel .auth-card [data-auth-password]') &&
      !!document.querySelector('.settings-panel .auth-card [data-auth-action="login"]') &&
      !!document.querySelector('.settings-panel .auth-card [data-auth-action="register"]'),
      '設定パネルにログインカード（ID・パスワード・ログイン・新規登録）が出る');
    document.querySelector('#settingsCloseBtn')?.click();
    await sleep(200);
    check(!document.querySelector('.settings-panel'),
      '設定パネルを閉じられる');
    // 推しの曲プレーヤーは全体実装で、通常アクセスでも全員に出る。
    // 曲データは開くまで読み込まない（ホーム軽量化）。
    if (scenario.music) {
      check(!!document.querySelector('#musicLauncher'),
        '通常アクセスでも推しの曲ボタンが出る');
      check(document.body.classList.contains('hl-music') &&
        !!document.querySelector('#musicDock'),
        '右上に小さく置くためのレイアウトになる');
      check(window.eval('typeof OSHI_MUSIC') === 'undefined',
        'ホーム表示では曲データを読み込んでいない（軽量化）');
      document.querySelector('#musicLauncher')?.click();
      for (let i = 0; i < 25 && !document.querySelector('#musicFrame')?.getAttribute('src'); i++)
        await sleep(200);
      check((document.querySelector('#musicFrame')?.getAttribute('src') || '')
          .includes('youtube-nocookie.com/embed/gdZLi9oWNZg'),
        '推し（BTS）の公式MVがプレーヤーに入る');
      check(document.querySelectorAll('#musicGroup option').length >= 27,
        `全グループから曲を選べる (${document.querySelectorAll('#musicGroup option').length}グループ)`);
      check(document.querySelectorAll('#musicSong option').length >= 40,
        `推し（BTS）の公式MVが全部入っている (${document.querySelectorAll('#musicSong option').length}曲)`);
      check((document.querySelector('#musicSongLabel')?.textContent || '').includes('('),
        '曲数が表示される');
      check((document.querySelector('#musicAdNote')?.textContent || '').includes('広告'),
        '広告が入る可能性が表示される');
      // 小さい公式プレーヤーの再生ボタンは押しにくいので、動画の下に
      // 大きな再生ボタンがあり、押すと autoplay 付きで読み直すこと
      const playBtn = document.querySelector('#musicPlayBtn');
      check(!!playBtn && (playBtn.textContent || '').includes('再生'),
        '動画の下に大きな再生ボタンが出る');
      playBtn?.click();
      await sleep(200);
      check((document.querySelector('#musicFrame')?.getAttribute('src') || '')
          .includes('autoplay=1'),
        '大きな再生ボタンを押すと再生が始まる形になる');
      check((document.querySelector('#musicPlayBtn')?.textContent || '').includes('一時停止'),
        '再生中は一時停止ボタンに変わる');
      // 再生中は曲名と再生／一時停止ボタンだけに畳まれること。
      // 公式プレーヤー自体は隠さない（音だけ再生の偽装にしない）。
      check(document.querySelector('#musicPlayer')?.classList.contains('is-folded') &&
        document.querySelector('#musicPlayer')?.classList.contains('is-minimized'),
        '再生が始まるとプレーヤーが小さく畳まれる');
      check((document.querySelector('#musicTitle')?.textContent || '').includes('Dynamite'),
        '畳まれた状態では曲名が表示される');
      const frameWrap = document.querySelector('.music-frame-wrap');
      check(!!frameWrap && !!document.querySelector('#musicFrame')?.getAttribute('src') &&
        window.getComputedStyle(frameWrap).display !== 'none' &&
        window.getComputedStyle(frameWrap).visibility !== 'hidden' &&
        window.getComputedStyle(frameWrap).opacity !== '0',
        '畳まれても公式プレーヤーは隠れず表示されたまま');
      check(window.getComputedStyle(document.querySelector('.music-selects')).display === 'none',
        '畳まれた状態では曲選択などの周りが消えて場所を取らない');
      document.querySelector('#musicPlayBtn')?.click();
      await sleep(150);
      check((document.querySelector('#musicPlayBtn')?.textContent || '').includes('再生') &&
        !(document.querySelector('#musicPlayBtn')?.textContent || '').includes('一時停止'),
        '一時停止を押すと再生ボタンに戻る');
      check(document.querySelector('#musicPlayer')?.classList.contains('is-folded') &&
        (document.querySelector('#musicTitle')?.textContent || '').includes('Dynamite'),
        '一時停止中も曲名と再生ボタンだけの畳まれた形のまま');
      // 曲を変えるために手動で広げられること
      document.querySelector('#musicMinimize')?.click();
      await sleep(150);
      check(!document.querySelector('#musicPlayer')?.classList.contains('is-folded'),
        '畳まれた状態から手動で広げて曲を変えられる');
      const groupSel = document.querySelector('#musicGroup');
      groupSel.value = 'twice';
      groupSel.dispatchEvent(new window.Event('change', { bubbles: true }));
      await sleep(200);
      check((document.querySelector('#musicFrame')?.getAttribute('src') || '')
          .includes('youtube-nocookie.com/embed/ePpPVE-GGJw'),
        'グループを変えるとその公式MVに切り替わる');
      document.querySelector('.tabs button[data-nav="words"]')?.click();
      await sleep(350);
      check(!!document.querySelector('#musicPlayer') &&
        !document.querySelector('#musicPlayer').hidden,
        'タブを切り替えてもプレーヤーが消えない');
      document.querySelector('#musicMinimize')?.click();
      await sleep(150);
      check(document.querySelector('#musicPlayer')?.classList.contains('is-minimized'),
        'プレーヤーを小さくできる');
      document.querySelector('#musicClose')?.click();
      await sleep(150);
      check(document.querySelector('#musicPlayer')?.hidden &&
        !document.querySelector('#musicFrame')?.getAttribute('src'),
        'プレーヤーを閉じると再生が止まる');
      document.querySelector('.tabs button[data-nav="home"]')?.click();
      await sleep(300);
    } else {
      check(!!document.querySelector('#musicLauncher') &&
        document.body.classList.contains('hl-music'),
        '通常アクセスでも推しの曲ボタンが右上に出る');
      check(window.eval('typeof OSHI_MUSIC') === 'undefined',
        '開くまでは曲データを読み込んでいない（軽量化）');
    }
    // 推しの歌詞カードと再生ボタンは全体実装。通常アクセスでも
    // レッスン完了時に出る。ランダム単語＋文法のテストボタン
    // だけ ?preview=lyrics 限定。
    if (scenario.previewLyrics) {
      check(!document.querySelector('.lyrics-card'),
        '歌詞プレビューでもホームには歌詞カードが出ない');
      check(window.eval('typeof OSHI_LYRICS') === 'undefined',
        'ホーム表示では歌詞データを読み込んでいない（軽量化）');
      // テストプレイ専用: ランダム単語＋文法を覚えたことにするボタン
      const testBtn = document.querySelector('#lyricsTestLearnBtn');
      check(!!testBtn &&
        (testBtn.textContent || '').includes('ランダムな単語＋文法を覚えたことにする'),
        'プレビューではランダム単語＋文法ボタンが出る');
      const stateBefore = window.localStorage.getItem('hangul-life-v1');
      testBtn?.click();
      await sleep(600);
      const testMount = document.querySelector('#lyricsTestMount');
      const testCard = testMount?.querySelector('.lyrics-card');
      check(!!testCard &&
        (testCard.textContent || '').includes('この曲のこの歌詞がわかるようになったよ！') &&
        !!(testCard.querySelector('.lyrics-line .lyrics-hl')?.textContent || '').trim(),
        'ボタンを押すと歌詞カードがその場で確認できる');
      check((testMount?.textContent || '').includes('単語：') &&
        (testMount?.textContent || '').includes('文法：'),
        'ランダムな単語と文法の両方が覚えたことになる');
      const previewLearned = JSON.parse(
        window.localStorage.getItem('hangul-life-preview-lyrics-learned') || '[]');
      check(previewLearned.some(id => id.startsWith('w:')) &&
        previewLearned.some(id => id.startsWith('g:')),
        'テストで覚えた単語・文法はプレビュー専用に記録される');
      check(window.localStorage.getItem('hangul-life-v1') === stateBefore &&
        document.querySelector('#xpTop')?.textContent === scenario.expectXp,
        'テストボタンは本番XP・学習記録に影響しない');
      check(await window.loadOshiLyricsData?.() === true &&
        window.eval('typeof OSHI_LYRICS') === 'object',
        '歌詞データが遅延読み込みできる');
      const lyricGroups = window.eval('Object.keys(OSHI_LYRICS)') || [];
      const lyricCounts = window.eval(
        'Object.values(OSHI_LYRICS).map(list => list.length)') || [];
      check(lyricGroups.length === 27 && lyricCounts.every(n => n >= 6),
        `全27グループ分の歌詞がある (${lyricGroups.length}グループ / 最少${Math.min(...lyricCounts)}件)`);
      // 韓国語の歌詞だけ: 英語・日本語曲の同じ意味方式は出さない
      check(await window.loadOshiMusicData?.() === true,
        '曲データが遅延読み込みできる');
      const coverage = window.eval(`(() => {
        let total = 0, covered = 0, entries = 0;
        for (const [g, songs] of Object.entries(OSHI_MUSIC)) {
          const have = new Set((OSHI_LYRICS[g] || []).map(e => e.song));
          entries += (OSHI_LYRICS[g] || []).length;
          for (const [song] of songs) { total++; if (have.has(song)) covered++; }
        }
        return { total, covered, entries };
      })()`);
      check(coverage && coverage.covered >= 570 && coverage.entries >= 700,
        `韓国語曲対応: ${coverage?.covered}/${coverage?.total}曲・${coverage?.entries}件の歌詞エントリ`);
      const nonKorean = window.eval(`Object.values(OSHI_LYRICS).flat()
        .filter(e => e.equiv || !/[\\uAC00-\\uD7A3]/.test(e.line)).length`);
      check(nonKorean === 0,
        `歌詞は韓国語だけ（英語・日本語の同じ意味方式なし: ${nonKorean}件）`);
      const illitPick = window.pickOshiLyric?.('illit', [], ['g:-지만']);
      check(illitPick?.entry?.song === "You're Under Arrest" &&
        illitPick?.key?.hl === '지만' &&
        illitPick.entry.line.includes('약속은 안 했지만'),
        'ILLITは-지만習得で「You\'re Under Arrest」の歌詞が出る');
      const btsPick = window.pickOshiLyric?.('bts', ['w:보고 싶다'], []);
      check(!!btsPick && btsPick.entry.line.includes('보고 싶다'),
        `BTSは보고 싶다習得でその歌詞が出る (${btsPick?.entry?.song || ''})`);
      // レッスン完了画面へのマウント（新出アイテム優先・色付け・訳）
      // ランダムテストで表示済みになった歌詞に左右されないよう、
      // 表示済み記録だけを消してから確認する（決定的にする）。
      window.localStorage.removeItem('hangul-life-preview-lyrics-shown');
      document.querySelector('#app').innerHTML =
        '<div id="lessonLyricsMount"></div>';
      window.mountLessonLyrics?.([{ itemId: 'w:보고 싶다' }]);
      await sleep(400);
      const lyricCard = document.querySelector('.lyrics-card');
      check(!!lyricCard &&
        (lyricCard.textContent || '').includes('この曲のこの歌詞がわかるようになったよ！') &&
        (lyricCard.textContent || '').includes('BTS／'),
        'レッスン完了時に推しの曲名つきで歌詞カードが出る');
      check((lyricCard?.querySelector('.lyrics-line .lyrics-hl')?.textContent || '')
          .includes('보고 싶다') &&
        !!(lyricCard?.querySelector('.lyrics-trans')?.textContent || '').trim(),
        '習得した部分だけ色が変わり、歌詞の訳も出る');
      // 再生ボタンは全体実装。押すと公式MVの該当歌詞部分だけ
      // (start/end付き) がカード内に表示される。
      const playBtn = lyricCard?.querySelector('.lyrics-play-btn');
      check(!!playBtn &&
        (playBtn.textContent || '').includes('この歌詞の部分だけ聞く'),
        '歌詞部分だけ聞く再生ボタンが出る');
      playBtn?.click();
      await sleep(200);
      const playFrame = lyricCard?.querySelector('.lyrics-frame-wrap iframe');
      check(!!playFrame &&
        (playFrame.getAttribute('src') || '').includes('youtube-nocookie.com/embed/') &&
        (playFrame.getAttribute('src') || '').includes('start=') &&
        (playFrame.getAttribute('src') || '').includes('end=') &&
        (playFrame.getAttribute('src') || '').includes('enablejsapi=1'),
        '再生ボタンを押すと公式MVの該当部分だけが表示される');
      // 終わり位置を過ぎたら必ず止まること (embedのend指定だけに
      // 頼らず、再生位置を見てpauseVideoを送る)。そのまま
      // 流れ続ける回帰を防ぐ。
      const segSession = window.eval('lyricsSegmentSession');
      check(!!segSession &&
        (lyricCard?.querySelector('.lyrics-player-status')?.textContent || '')
          .includes('自動で止まる'),
        '再生中は「終わったら自動で止まる」と表示される');
      if (segSession) {
        const sent = [];
        segSession.frame = { contentWindow: {
          postMessage: msg => sent.push(String(msg)) } };
        window.handleLyricsSegmentInfo?.(segSession, {
          playerState: 1, currentTime: segSession.start + 0.1,
          duration: segSession.end + 60,
          videoData: { video_id: segSession.vid } });
        check(segSession.seenSegment && !!segSession.timer,
          '歌詞部分の再生位置から停止タイマーが張られる');
        window.handleLyricsSegmentInfo?.(segSession, {
          playerState: 1, currentTime: segSession.end + 0.5,
          duration: segSession.end + 60,
          videoData: { video_id: segSession.vid } });
        check(segSession.stopped && !segSession.timer &&
          sent.some(m => m.includes('pauseVideo')) &&
          (lyricCard?.querySelector('.lyrics-player-status')?.textContent || '')
            .includes('ここまで'),
          '歌詞部分が終わったらpauseVideoで必ず止まる（流れ続けない）');
        window.eval('disposeLyricsSegment(lyricsSegmentSession)');
      }
      const playableCount = window.eval(
        'Object.values(OSHI_LYRICS).flat().filter(e => e.vid && Number.isFinite(e.start) && Number.isFinite(e.end) && e.end > e.start).length');
      check(playableCount >= 100,
        `再生位置が確認できた歌詞エントリがある (${playableCount}件)`);
      document.querySelector('.tabs button[data-nav="home"]')?.click();
      await sleep(300);
    } else if (scenario.lyricsLive) {
      check(!document.querySelector('.lyrics-card') &&
        !document.querySelector('#lyricsTestLearnBtn'),
        '通常アクセスのホームには歌詞カードもテストボタンも出ない');
      check(window.eval('typeof OSHI_LYRICS') === 'undefined',
        '通常アクセスでもホームでは歌詞データを読み込んでいない（軽量化）');
      document.querySelector('#app').innerHTML =
        '<div id="lessonLyricsMount"></div>';
      window.mountLessonLyrics?.([{ itemId: 'w:보고 싶다' }]);
      await sleep(600);
      const liveCard = document.querySelector('.lyrics-card');
      check(!!liveCard &&
        (liveCard.textContent || '').includes('この曲のこの歌詞がわかるようになったよ！') &&
        (liveCard.textContent || '').includes('BTS／') &&
        !(liveCard.textContent || '').includes('テストプレイ'),
        '通常アクセスでもレッスン完了時に曲名つき歌詞カードが出る');
      check((liveCard?.querySelector('.lyrics-line .lyrics-hl')?.textContent || '')
          .includes('보고 싶다') &&
        !!(liveCard?.querySelector('.lyrics-trans')?.textContent || '').trim(),
        '全体実装でも習得部分だけ色が変わり、訳も出る');
      check(!document.querySelector('#lyricsTestLearnBtn'),
        '通常アクセスではテストボタンが出ない');
      // 再生ボタンは全体実装: 通常アクセスでも出て、押すと公式MVの
      // 該当歌詞部分だけ (start/end付き) がカード内に表示され、
      // 終わり位置を過ぎたら必ず止まる (流れ続けない)。
      const livePlayBtn = liveCard?.querySelector('.lyrics-play-btn');
      check(!!livePlayBtn &&
        (livePlayBtn.textContent || '').includes('この歌詞の部分だけ聞く'),
        '通常アクセスでも歌詞部分だけ聞く再生ボタンが出る');
      livePlayBtn?.click();
      await sleep(200);
      const liveFrame = liveCard?.querySelector('.lyrics-frame-wrap iframe');
      check(!!liveFrame &&
        (liveFrame.getAttribute('src') || '').includes('youtube-nocookie.com/embed/') &&
        (liveFrame.getAttribute('src') || '').includes('start=') &&
        (liveFrame.getAttribute('src') || '').includes('end=') &&
        (liveFrame.getAttribute('src') || '').includes('enablejsapi=1'),
        '通常アクセスでも再生ボタンを押すと公式MVの該当部分だけが表示される');
      const liveSession = window.eval('lyricsSegmentSession');
      check(!!liveSession &&
        (liveCard?.querySelector('.lyrics-player-status')?.textContent || '')
          .includes('自動で止まる'),
        '通常アクセスでも再生中は「終わったら自動で止まる」と表示される');
      if (liveSession) {
        const sent = [];
        liveSession.frame = { contentWindow: {
          postMessage: msg => sent.push(String(msg)) } };
        window.handleLyricsSegmentInfo?.(liveSession, {
          playerState: 1, currentTime: liveSession.start + 0.1,
          duration: liveSession.end + 60,
          videoData: { video_id: liveSession.vid } });
        check(liveSession.seenSegment && !!liveSession.timer,
          '通常アクセスでも歌詞部分の再生位置から停止タイマーが張られる');
        window.handleLyricsSegmentInfo?.(liveSession, {
          playerState: 1, currentTime: liveSession.end + 0.5,
          duration: liveSession.end + 60,
          videoData: { video_id: liveSession.vid } });
        check(liveSession.stopped && !liveSession.timer &&
          sent.some(m => m.includes('pauseVideo')) &&
          (liveCard?.querySelector('.lyrics-player-status')?.textContent || '')
            .includes('ここまで'),
          '通常アクセスでも歌詞部分が終わったらpauseVideoで必ず止まる（流れ続けない）');
        window.eval('disposeLyricsSegment(lyricsSegmentSession)');
      }
      document.querySelector('.tabs button[data-nav="home"]')?.click();
      await sleep(300);
    } else {
      check(!document.querySelector('.lyrics-card') &&
        !document.querySelector('#lyricsTestLearnBtn') &&
        window.eval('typeof OSHI_LYRICS') === 'undefined',
        '通常アクセスのホームには歌詞カードもテストボタンも出ず、歌詞データも読み込んでいない');
    }
    // レベル連動テストプレイは ?preview=leveltalk のときだけ表示され、
    // 通常アクセスでは一切出ないこと
    if (scenario.preview) {
      check(!!document.querySelector('.leveltalk-preview-card'),
        'プレビューではレベル表示カードが出る');
      check((document.querySelector('.leveltalk-preview-card')?.textContent || '').includes('Lv.4'),
        'プレビューで現在のレベル (Lv.4) が分かる');
      const levelCardText = document.querySelector('.leveltalk-preview-card')?.textContent || '';
      check(levelCardText.includes('一定レベルになると推しが会いに来てくれます') &&
        !/Lv\.\d+になると推しが会いに/.test(levelCardText),
        '会いに来る条件は具体的なレベルを出さず「一定レベルになると」と表示される');
      document.querySelector('[data-preview-leveltalk-xp="500"]')?.click();
      await sleep(300);
      check((document.querySelector('.leveltalk-preview-card')?.textContent || '').includes('Lv.5'),
        'テストXPでレベルが上がる (Lv.5)');
      check(!!document.querySelector('.leveltalk-visit-overlay'),
        'Lv.5到達で推しが会いに来る演出が出る');
      check(document.querySelector('#xpTop')?.textContent === scenario.expectXp,
        'テストXPは本番XP表示に反映されない');
      // 会話データはホームでは読み込まず、推し会話を開くときに遅延読み込み
      check(window.eval('typeof OSHI_MOCK_TURNS') === 'undefined',
        'ホーム表示では会話データを読み込んでいない（軽量化）');
      check(await window.loadOshiChatData?.() === true &&
        window.eval('typeof OSHI_MOCK_TURNS') === 'object',
        '推し会話用データが遅延読み込みできる');
      // 特別会話は到達レベルごとに内容が変わること
      const script5 = window.buildLevelTalkSpecialTurns?.(5);
      const script10 = window.buildLevelTalkSpecialTurns?.(10);
      const script15 = window.buildLevelTalkSpecialTurns?.(15);
      check(!!script5 && !!script10 && !!script15 &&
        script5.title !== script10.title && script10.title !== script15.title &&
        script5.turns[0].oshi[0] !== script10.turns[0].oshi[0] &&
        script10.turns[0].oshi[0] !== script15.turns[0].oshi[0],
        '特別会話はLv.5/Lv.10/Lv.15で内容が変わる');
      // メンバー一言は毎回ではなく、同じメンバーでも回ごとに違うこと
      const asidePool = window.memberAsidePool?.('jungkook') || [];
      check(asidePool.length >= 7,
        `メンバーごとに一言ネタが複数ある (${asidePool.length}件)`);
      const asideLines = [0,1,2,3].map(step => window.memberAsideLine?.('jungkook','weverse',step)?.[0]);
      check(new Set(asideLines).size === asideLines.length,
        '同じメンバーでも一言が回ごとに変わる');
      check(!asideLines.some(l => (l || '').includes('제 얘기도 하나 할게요')),
        '「私の話も一つしますね」固定導入が出ない');
      const asideReplies = Array.from({length:6}, () =>
        window.mockOkReply?.('jungkook', {ko:'네.', reply:['네.','はい。']}, 1, {id:'weverse'})?.[0]);
      check(asideReplies.every(l => l === '네.'),
        '選択肢への返事に無関係な一言ネタを継ぎ足さない');
      // 自由トークは言われた内容に反応すること（「だいすき」に
      // 相槌だけ返さない）
      const loveReply = window.freeTalkReply?.('だいすき', 'jungkook', 0, 'daily') || [];
      check(!!loveReply[0] && !loveReply[1].includes('聞いてるよ') &&
        /照れ|ありがとう|ドキッ|へへ|好き/.test(loveReply[1]),
        `「だいすき」に照れ・喜びで反応する (${loveReply[1] || ''})`);
      const loveReply2 = window.freeTalkReply?.('ダイスキ！', 'twice-sana', 1, 'daily') || [];
      check(!!loveReply2[0] && !loveReply2[1].includes('聞いてるよ'),
        'カタカナの「ダイスキ」にも反応する');
      const topicReply = window.freeTalkReply?.('今日はピアノの発表会だった', 'jungkook', 0, 'daily') || [];
      check((topicReply[1] || '').includes('ピアノ'),
        `話題を拾って反応する (${topicReply[1] || ''})`);
      // 自由トークAI: 無料・キー不要のクライアント呼び出し用ヘルパーと
      // メンバー別プロフィール（一人称・小ネタ）があり、個人情報を落とす
      check(typeof window.freeTalkAiReply === 'function',
        '自由トークAIヘルパーがある');
      const aiProfile = window.freeTalkAiProfile?.('jungkook') || {};
      check(aiProfile.pronoun === '俺' && !!aiProfile.flavor,
        'AIプロフィールに一人称とメンバー小ネタが入る');
      const personaMap = window.eval('typeof OSHI_PERSONA === "object" ? OSHI_PERSONA : {}') || {};
      const personaIds = Object.keys(personaMap);
      check(personaIds.length === 172 &&
        personaIds.every(id => (personaMap[id] || '').length >= 180) &&
        new Set(Object.values(personaMap)).size === 172,
        `自由トークAI用に全172人の本人プロフィールがある (${personaIds.length}人)`);
      check((aiProfile.persona || '').length >= 180 && !!aiProfile.style,
        'AIプロフィールに性格・口調・関係の厚い情報が入る');
      // Zeta風: 全172人に専用AIカード（核/声/話題/聞き返し/回避/
      // 状況別サンプル6件）があり、サンプルは全員分重複なし
      const cardMap = window.eval('typeof OSHI_AI_CARD === "object" ? OSHI_AI_CARD : {}') || {};
      const cardIds = Object.keys(cardMap);
      const cardSamples = cardIds.flatMap(id => (cardMap[id]?.samples || []).map(x => x[0]));
      check(cardIds.length === 172 &&
        cardIds.every(id => ['core','voice','topics','ask','avoid']
          .every(f => (cardMap[id]?.[f] || '').length >= 30) &&
          (cardMap[id]?.samples || []).length === 6) &&
        cardSamples.length === 1032 &&
        new Set(cardSamples).size === cardSamples.length,
        `全172人に専用AIカードと状況別サンプル6件がある (${cardIds.length}人)`);
      const tillCard = window.freeTalkAiProfile?.('alien-stage-till') || {};
      const jkCard = window.freeTalkAiProfile?.('jungkook') || {};
      check(!!tillCard.card?.core && !!jkCard.card?.core &&
        tillCard.card.core !== jkCard.card.core &&
        tillCard.samples.length >= 10 && jkCard.samples.length >= 10 &&
        !JSON.stringify(cardMap['alien-stage-ivan'] || {}).includes('甘いもの'),
        'ティルとグクのAIカード・口調サンプルが別人で厚い');
      // タメ口への反応は全172人メンバー固有（3パターン定型の廃止。
      // ティルがグクと同じ優しいアイドル口調にならないこと）
      const casualMap = window.eval('typeof OSHI_CASUAL_REACTIONS === "object" ? OSHI_CASUAL_REACTIONS : {}') || {};
      const casualIds = Object.keys(casualMap);
      const casualLines = casualIds.flatMap(id =>
        ['meal','thanks','where'].map(k => casualMap[id]?.[k]?.[0]));
      check(casualIds.length === 172 &&
        casualLines.every(l => !!l) &&
        new Set(casualLines).size === casualLines.length,
        `タメ口反応が全172人×3場面メンバー固有 (${casualIds.length}人)`);
      const tillCasual = window.mockCasualReply?.('alien-stage-till', {ko:'밥 먹었어?'}) || [];
      const jkCasual = window.mockCasualReply?.('jungkook', {ko:'밥 먹었어?'}) || [];
      check(!!tillCasual[0] && tillCasual[0] !== jkCasual[0] &&
        !tillCasual[0].includes('부끄럽지만 친근하게') &&
        !tillCasual[1].includes('親しみを感じます'),
        `ティルのタメ口反応が定型文でなくグクと違う (${tillCasual[0] || ''})`);
      // 会話全体の見直し: 挨拶・締め・発音・自由トーク導入・大好き／
      // 慰め／汎用の返事まで全172人メンバー固有（枠セリフ）
      const frameMap = window.eval('typeof OSHI_FRAME_LINES === "object" ? OSHI_FRAME_LINES : {}') || {};
      const frameKeys = ['open','greetReply','close','closeReply','speakAsk','speakAck','freeIntro','love','comfort','generic'];
      const frameIds = Object.keys(frameMap);
      const frameLines = frameIds.flatMap(id => frameKeys.map(k => frameMap[id]?.[k]?.[0]));
      check(frameIds.length === 172 &&
        frameLines.every(l => !!l) &&
        new Set(frameLines).size === frameLines.length,
        `枠セリフが全172人×10場面メンバー固有 (${frameIds.length}人)`);
      const mockTill = window.buildMockConversation?.('yonton', {presetId:'alien-stage-till', allWords:[], learnedWords:[]});
      const mockJk = window.buildMockConversation?.('yonton', {presetId:'jungkook', allWords:[], learnedWords:[]});
      const frameText = m => (m?.turns || []).map(t => t.oshiKo).join(' ') + (m?.scenario?.freeIntro?.[0] || '');
      check(!!mockTill && !!mockJk && frameText(mockTill) !== frameText(mockJk) &&
        frameText(mockTill).includes(frameMap['alien-stage-till'].open[0]) &&
        frameText(mockJk).includes(frameMap['jungkook'].open[0]),
        '挨拶から自由トーク導入までティルとグクで違う');
      // 自然な流れ: 5ターン、挨拶の二重化なし、選択肢ごとに返事が違い、
      // 場違いギャグ選択肢なし、タメ口は挨拶だけ、自由トーク導入に場面の橋渡し
      const mockScenes = ['yonton','weverse','live','daily'].map(id =>
        window.buildMockConversation?.(id, {presetId:'alien-stage-till', allWords:[], learnedWords:[]}));
      check(mockScenes.every(m => m && m.turns.length === 5 &&
        m.turns.filter(x => x.action === 'speak').length === 1),
        '模擬会話は5ターンで発音は1回だけ');
      check(mockScenes.every(m => {
        const greet = m.turns[0].oshiKo;
        return (greet.match(/안녕하세요/g) || []).length <= 1;
      }), '挨拶が二重にならない');
      check(mockScenes.every(m => m.turns.every(turn =>
        turn.action !== 'choice' || (() => {
          const replies = turn.options.filter(o => o.reply).map(o => o.reply[0]);
          return new Set(replies).size === replies.length;
        })())),
        'どの選択肢を選んでも同じ返事にならない');
      check(mockScenes.every(m => m.turns.every(turn =>
        !(turn.options || []).some(o => o.ok === false))),
        '場違いギャグの不正解選択肢が出ない');
      check(mockScenes.every(m => m.turns.every((turn, i) =>
        i === 0 || !(turn.options || []).some(o => o.tag === 'casual'))),
        'タメ口選択肢は挨拶の場面だけに出る');
      check(mockScenes.every(m => (m.scenario.freeIntro[0] || '')
        .includes(frameMap['alien-stage-till'].freeIntro[0])),
        '自由トーク導入がメンバー固有で場面からつながる');
      // 固定会話の返事は自由トークと同じ高性能AI＋専用カードで
      // 本人らしく答え、次ターンへ橋渡しする（質問で終わらない）。
      // AIが使えないときのフォールバックも、挨拶・締めはメンバー
      // 固有の枠セリフで、グクとティルで分かれること。
      check(typeof window.mockChoiceAiReply === 'function' &&
        typeof window.mockChoiceAiInstruction === 'function',
        '固定会話にも本人AI返事がある');
      const choiceInstr = window.mockChoiceAiInstruction?.(
        {stageIdx:1}, {ko:'네.'}, {oshiKo:'다음 질문이에요?'}, 'ヨントン') || '';
      const closeInstr = window.mockChoiceAiInstruction?.(
        {stageIdx:3}, {ko:'또 만나요!'}, null, 'ヨントン') || '';
      check(choiceInstr.includes('do NOT ask any new question') &&
        closeInstr.includes('do not say a final goodbye') &&
        closeInstr.includes('free talk'),
        '固定会話AIは次ターンへ橋渡しし、締めで最終挨拶にしない');
      const greetReplies = m => (m?.turns?.[0]?.options || [])
        .filter(o => o.tag !== 'casual').map(o => o.reply?.[0]);
      const closeReplies = m => (m?.turns?.[4]?.options || [])
        .map(o => o.reply?.[0]);
      check(JSON.stringify(greetReplies(mockTill)) !== JSON.stringify(greetReplies(mockJk)) &&
        JSON.stringify(closeReplies(mockTill)) !== JSON.stringify(closeReplies(mockJk)) &&
        (mockTill.turns[4].oshiKo || '').includes(frameMap['alien-stage-till'].close[0].split('.')[0]) &&
        (mockJk.turns[4].oshiKo || '').includes(frameMap['jungkook'].close[0].split('.')[0]),
        '挨拶・締めのフォールバックと締め文がメンバー固有でグクとティルで分かれる');
      check(mockScenes.every(m =>
        (m.turns[0].oshiKo.match(/안녕하세요/g) || []).length <= 1 &&
        m.turns[4].oshiKo.includes(frameMap['alien-stage-till'].close[0].split('.')[0])),
        '全場面で挨拶が二重にならず締めがメンバー固有');
      check(mockScenes.every(m => [1, 2].every(i =>
        (m.turns[i].options || []).some(o => o.ko.includes('둘 다 아니에요')))),
        'メンバー質問に二択の逃げ道がある');
      check(mockScenes.every(m => m.turns.every(t =>
        !(t.oshiKo || '').includes('당신은 '))),
        '面接調の「당신은」が質問に出ない');
      check(!window.findKeywordHit?.([{keys:['게'], ko:'x', ja:'x'}], '오늘 뭐 하게?') &&
        window.findKeywordHit?.([{keys:['DIVE'], ko:'a', ja:'a'}, {keys:['LOVE DIVE'], ko:'b', ja:'b'}], 'LOVE DIVE 좋아요')?.ko === 'b',
        'キーワードの断片誤爆がなく長いトリガーが勝つ');
      check((window.groupKeywordEntries?.('andteam') || []).length > 0 &&
        (window.groupKeywordEntries?.('cortis') || []).length > 0,
        '&TEAM/CORTISのグループキーワードが届く');
      const negLove = window.freeTalkReply?.('大好きじゃない', 'jungkook', 0, 'daily') || [];
      check(negLove[0] !== frameMap['jungkook'].love[0],
        '「大好きじゃない」に大好き反応を返さない');
      const tillLove = window.freeTalkReply?.('だいすき', 'alien-stage-till', 0, 'daily') || [];
      check(tillLove[0] === frameMap['alien-stage-till'].love[0] &&
        tillLove[0] !== (window.freeTalkReply?.('だいすき', 'jungkook', 0, 'daily') || [])[0],
        '自由トーク「だいすき」もメンバー固有の返事');
      // 回帰 (2026-12-22): ヨントン自由トークで bare「好き」が
      // 好意判定に当たらず場面フォールバック「時間が短いから、
      // 核心だけ…」に落ちた。好意表明の全表記がメンバー固有の
      // love 返事になり、否定形は好意反応にならないこと。
      const loveForms = ['好き','すき','スキ','好き！','好きです','好きだよ','大好き','だいすき',
        '사랑해','사랑해요','사랑합니다','좋아해','좋아해요','좋아합니다','좋아요','愛してる'];
      check(loveForms.every(t =>
        (window.freeTalkReply?.(t, 'jungkook', 0, 'yonton') || [])[0] === frameMap['jungkook'].love[0] &&
        (window.freeTalkReply?.(t, 'alien-stage-till', 0, 'yonton') || [])[0] === frameMap['alien-stage-till'].love[0]),
        '「好き」等の好意表明が場面フォールバックに落ちずメンバー固有の返事になる');
      const negForms = ['好きじゃない','大好きじゃない','会いたくない','안 좋아해','좋아하지 않아','사랑하지 않아'];
      check(negForms.every(t => {
        const r = window.freeTalkReply?.(t, 'jungkook', 0, 'yonton') || [];
        return r[0] && r[0] !== frameMap['jungkook'].love[0] &&
          !r[0].includes('핵심만') && !r[1].includes('核心だけ');
      }), '否定形の好意表現に好意反応も場面フォールバックも返さない');
      // 同種の穴: 短い感情表現（日・韓）が汎用フォールバックに
      // 落ちず、グクとティルで口調が分かれること。
      const emotionForms = ['ありがとう','고맙다','감사합니다','疲れた','피곤해','寂しい','さびしい',
        '외로워','슬프다','会いたい','보고 싶어','만나고 싶어','応援してる','응원해','응원하고 있어',
        'かわいい','예쁘다','うれしい','행복해','疲れてない','피곤하지 않아'];
      check(emotionForms.every(t => {
        const jk = window.freeTalkReply?.(t, 'jungkook', 0, 'yonton') || [];
        const till = window.freeTalkReply?.(t, 'alien-stage-till', 0, 'yonton') || [];
        return jk[0] && till[0] && jk[0] !== till[0] &&
          !jk[0].includes('핵심만') && !till[0].includes('핵심만');
      }), '短い感情表現が汎用フォールバックに落ちずグクとティルで分かれる');
      // 全172人: 「好き」は本人のlove返事、「疲れた」は本人のcomfort
      // 返事になり、否定形はlove返事にならず、どれも場面
      // フォールバック「核心だけ…」に落ちないこと。選択肢会話も
      // 全員分、返事が空・重複・場面フォールバックでないこと。
      check(frameIds.length === 172 && frameIds.every(id => {
        const love = window.freeTalkReply?.('好き', id, 0, 'yonton') || [];
        const tired = window.freeTalkReply?.('疲れた', id, 0, 'yonton') || [];
        const neg = window.freeTalkReply?.('大好きじゃない', id, 0, 'yonton') || [];
        return love[0] === frameMap[id].love[0] &&
          tired[0] === frameMap[id].comfort[0] &&
          neg[0] && neg[0] !== frameMap[id].love[0] &&
          ![love, tired, neg].some(r => (r[0] || '').includes('핵심만') ||
            (r[1] || '').includes('核心だけ'));
      }), '全172人で好き/疲れた/否定形が本人返事になり場面フォールバックに落ちない');
      check(frameIds.every(id => {
        const m = window.buildMockConversation?.('yonton',
          {presetId:id, allWords:[], learnedWords:[]});
        return m && m.turns.every(turn => turn.action !== 'choice' ||
          (turn.options.length >= 2 && turn.options.every(o =>
            o.tag === 'casual' || (o.reply?.[0] && o.reply?.[1] &&
              !o.reply[0].includes('핵심만')))));
      }), '全172人の選択肢会話の返事が空・場面フォールバックでない');
      const aiSource = String(window.freeTalkAiReply || '');
      check(aiSource.includes('nvidia/nemotron-3-ultra-550b-a55b:free') &&
        aiSource.includes('reflection/beam-contributor') &&
        aiSource.includes('upstage/solar-mini-4-5-free'),
        '自由トークAIが無料の高性能モデル競合（Ultra/Beam）＋Solar予備になっている');
      check((window.freeTalkReply?.('好きな食べ物は？', 'jungkook', 0, 'yonton') || [])[0] !==
          frameMap['jungkook'].love[0] &&
        window.isCoreEmotionText?.('好き') === true &&
        window.isCoreEmotionText?.('사랑해요') === true &&
        window.isCoreEmotionText?.('今日はピアノの発表会だった') === false,
        '好きなもの質問は告白扱いせず、短い感情を判定できる');
      check(!(window.freeTalkAiClean?.('test@example.com 090-1234-5678') || '').includes('@'),
        'AI送信前に個人情報を落とす');
      // DANIELLE追加でNewJeans 5人、MONSTA X追加で全体147人
      const presets = window.eval('OSHI_PRESETS') || [];
      check(presets.length === 172, `メンバー総数が172人 (${presets.length}人)`);
      check(presets.filter(p => p.groupId === 'monsta-x').length === 6,
        'MONSTA Xが6人体制');
      check(!!window.oshiPresetById?.('monsta-x-jooheon') &&
        (window.memberAsidePool?.('monsta-x-jooheon') || []).length >= 7,
        'JOOHEONの一言プールが複数ある');
      const mxReply = window.freeTalkReply?.('몬베베', 'monsta-x-shownu', 0, 'daily') || [];
      check((mxReply[0] || '').includes('몬베베'), 'MONSTA Xのキーワード反応がある');
      check(presets.filter(p => p.groupId === 'alien-stage').length === 6,
        'ALIEN STAGEが6人体制');
      check(!!window.oshiPresetById?.('alien-stage-mizi') &&
        (window.memberAsidePool?.('alien-stage-mizi') || []).length >= 7,
        'ミジの一言プールが複数ある');
      const asReply = window.freeTalkReply?.('아낙트 가든', 'alien-stage-hyuna', 0, 'daily') || [];
      check((asReply[0] || '').includes('아낙트'), 'ALIEN STAGEのキーワード反応がある');
      check(window.freeTalkAiProfile?.('alien-stage-ivan')?.pronoun === '俺',
        'イヴァンの一人称が俺');
      check(presets.filter(p => p.groupId === 'andteam').length === 9,
        '&TEAMが9人体制');
      check(presets.filter(p => p.groupId === 'cortis').length === 5,
        'CORTISが5人体制');
      check(presets.filter(p => p.groupId === 'astro').length === 5,
        'ASTROがムンビン入り5人体制');
      check(!!window.oshiPresetById?.('astro-mj') &&
        (window.memberAsidePool?.('astro-mj') || []).length >= 7,
        'MJの一言プールが複数ある');
      const astroReply = window.freeTalkReply?.('아로하', 'astro-yoon-sanha', 0, 'daily') || [];
      check(!!astroReply[0], 'ASTROのキーワード反応がある');
      check(!!window.oshiPresetById?.('astro-moonbin') &&
        (window.memberAsidePool?.('astro-moonbin') || []).length >= 7,
        'ムンビンの一言プールが複数ある');
      const moonbinReply = window.freeTalkReply?.('멍냥이', 'astro-moonbin', 0, 'daily') || [];
      check(!!moonbinReply[0], 'ムンビンのキーワード反応がある');
      check(!!window.oshiPresetById?.('andteam-k') &&
        (window.memberAsidePool?.('andteam-k') || []).length >= 7,
        'Kの一言プールが複数ある');
      check(!!window.oshiPresetById?.('cortis-martin') &&
        (window.memberAsidePool?.('cortis-martin') || []).length >= 7,
        'MARTINの一言プールが複数ある');
      const atReply = window.freeTalkReply?.('마라톤', 'andteam-k', 0, 'daily') || [];
      check((atReply[0] || '').includes('마라톤'), '&TEAMのキーワード反応がある');
      const coReply = window.freeTalkReply?.('코어', 'cortis-keonho', 0, 'daily') || [];
      check(!!coReply[0], 'CORTISのキーワード反応がある');
      // 模擬会話はメンバー固有: 全員に固有ターンがあり、共通の定型質問が出ない
      const mockTurns = window.eval('OSHI_MOCK_TURNS') || {};
      check(presets.every(p => (mockTurns[p.id] || []).length === 2),
        '全メンバーに固有の模擬会話ターンが2つある');
      const mockA = window.buildMockConversation?.('yonton', {presetId:'jungkook', allWords:[], learnedWords:[]});
      const mockB = window.buildMockConversation?.('yonton', {presetId:'twice-sana', allWords:[], learnedWords:[]});
      const mockQs = m => (m?.turns || []).filter(t => t.action === 'choice').map(t => t.oshiJa).join(' ');
      check(!!mockA && !!mockB && mockQs(mockA) !== mockQs(mockB) &&
        !mockQs(mockA).includes('最近一番頑張っていること') &&
        !mockQs(mockB).includes('最近一番頑張っていること'),
        '模擬会話の質問がメンバーごとに違い、定型質問が出ない');
      const jpLines = window.eval('OSHI_JP_TALK_LINE') || {};
      check(presets.every(p => !!jpLines[p.id]),
        '日本語モードの推しセリフも全メンバー分ある');
      check(presets.filter(p => p.groupId === 'newjeans').length === 5,
        'NewJeansが5人体制');
      check(!!window.oshiPresetById?.('newjeans-danielle') &&
        (window.memberAsidePool?.('newjeans-danielle') || []).length >= 5,
        'DANIELLEの一言プールがある');
      const danReply = window.freeTalkReply?.('햇살', 'newjeans-danielle', 0, 'daily') || [];
      check((danReply[0] || '').includes('햇살'), 'DANIELLEのキーワード反応がある');
      const specialAsideCount = [5,10,15,20].map(lv =>
        window.buildLevelTalkSpecialTurns?.(lv)?.turns.length);
      check(new Set(specialAsideCount).size > 1,
        `特別会話でも一言は毎回ではない (${specialAsideCount.join('/')})`);
      // 会いに来た演出からそのまま特別会話へ突入できること
      document.querySelector('[data-leveltalk-visit-talk]')?.click();
      await sleep(900);
      check(!document.querySelector('.leveltalk-visit-overlay'),
        '話そうボタンで演出が閉じる');
      check(!!document.querySelector('.leveltalk-special'),
        'そのまま特別会話画面に入る');
      check((document.querySelector('#app')?.textContent || '').includes('特別会話'),
        '特別会話と分かる表示がある');
      check(document.querySelectorAll('#specialAction .option').length >= 2,
        '特別会話の選択肢が出る');
      document.querySelector('#specialAction .option')?.click();
      await sleep(700);
      check(!!document.querySelector('#specialNext'),
        '特別会話で返事を選ぶと続きへ進める');
    } else if (!scenario.previewJapanese) {
      // レベル制は全体実装: カードは出るがテストXPボタンは出ない
      check(!!document.querySelector('.leveltalk-preview-card'),
        '通常アクセスでもレベル表示カードが出る');
      check(!document.querySelector('[data-preview-leveltalk-xp]'),
        '通常アクセスではテストXPボタンが出ない');
      check(!document.querySelector('.leveltalk-special'),
        '通常アクセスでは特別会話が最初から出ない');
      // 日本語モード全体実装: 通常アクセスは韓国語モードで始まり、
      // ワンタップ切り替えボタンが全員に見える
      check(!!document.querySelector('#jpModeToggle'),
        '通常アクセスでも日本語モード切り替えボタンが見える');
      check(!document.querySelector('.jp-preview') &&
        !!document.querySelector('.home-section'),
        '通常アクセスの初期表示は韓国語学習モード');
      check(window.eval('typeof OSHI_MOCK_TURNS') === 'undefined',
        'ホーム表示では会話データを読み込んでいない（軽量化）');
      // ホーム整理: セクション分けされ、全機能へ辿れる
      check(document.querySelectorAll('.home-section').length >= 3 &&
        !!document.querySelector('.home-menu-list [data-nav="speak"]') &&
        !!document.querySelector('.home-menu-list [data-nav="board"]') &&
        !!document.querySelector('#newsHomeCard') &&
        !!document.querySelector('#rankingHomeCard'),
        'ホームがセクション分けされ全機能へ辿れる');
      document.querySelector('#jpModeToggle')?.click();
      await sleep(350);
      check(!!document.querySelector('.jp-preview') &&
        document.querySelectorAll('[data-jp-lang]').length === 3,
        'ワンタップで日本語モードへ切り替わる');
      document.querySelector('#settingsGearBtn')?.click();
      await sleep(250);
      check(!!document.querySelector('.settings-panel .auth-card') &&
        document.querySelectorAll('.settings-panel [data-settings-jp-voice]').length === 5 &&
        document.querySelectorAll('.settings-panel [data-settings-jp-sentlen]').length === 2 &&
        !!document.querySelector('.settings-panel .notify-card'),
        '日本語モードでも歯車から設定パネルが開く');
      document.querySelector('#settingsCloseBtn')?.click();
      await sleep(200);
      document.querySelector('#jpModeToggle')?.click();
      await sleep(350);
      check(!document.querySelector('.jp-preview') &&
        !!document.querySelector('.home-section'),
        'ワンタップで韓国語モードへ戻る');
    }

    // 全タブを順に開いて描画とエラーを確認
    const tabs = [...document.querySelectorAll('.tabs button[data-nav]')];
    check(tabs.length >= 10, `タブが存在する (${tabs.length}個)`);
    for (const tab of tabs) {
      const view = tab.dataset.nav;
      const before = errors.length;
      tab.click();
      await sleep(350);
      if (view === 'oshi') {
        // 会話データの遅延読み込み後に推し会話画面そのものが出ること
        for (let i = 0; i < 25 && !document.querySelector('[data-scenario], .preset-group-grid, #jp-sec-oshiTalk'); i++)
          await sleep(200);
        check(!!document.querySelector('[data-scenario], .preset-group-grid, #jp-sec-oshiTalk'),
          '推し会話タブで遅延読み込み後に会話画面が開く');
      }
      const text = document.querySelector('#app')?.textContent.trim() || '';
      check(text.length > 30, `タブ「${view}」が描画される (${text.length} chars)`);
      if (errors.length > before) {
        check(false, `タブ「${view}」でエラーなし`);
      }
    }
    // 推しニュース: タブでもホームのカードからでも、ホームへ落ちずに
    // ニュース画面そのものが開くこと（描画文字数だけでは home への
    // フォールバックを検出できないため、専用要素で確認する）
    document.querySelector('.tabs button[data-nav="news"]')?.click();
    await sleep(350);
    check(!!document.querySelector('#newsList'),
      '推しニュースタブでニュース画面が開く（ホームへ飛ばない）');
    if (!scenario.previewJapanese) {
      document.querySelector('.tabs button[data-nav="home"]')?.click();
      await sleep(300);
      document.querySelector('#newsHomeCard [data-nav="news"]')?.click();
      await sleep(350);
      check(!!document.querySelector('#newsList'),
        'ホームのニュースカードからニュース画面が開く');
    }

    // XPランキング: タブでランキング画面そのものが開くこと
    document.querySelector('.tabs button[data-nav="ranking"]')?.click();
    await sleep(600);
    check(!!document.querySelector('#rankingList'),
      'ランキングタブでランキング画面が開く（ホームへ飛ばない）');
    // ランキングは都度更新: 取得後に人数と更新時刻が表示されること
    check(/\d{2}:\d{2}:\d{2}/.test(document.querySelector('#rankingStatus')?.textContent || ''),
      'ランキングに更新時刻が表示される（都度更新）');

    // 韓国語書き取り画面も段階式: 入門選ぶだけ / 初級穴あき / 中級全文
    if (!scenario.previewJapanese) {
      document.querySelector('.tabs button[data-nav="listen"]')?.click();
      await sleep(350);
      document.querySelector('#dictLevels .chip[data-level="入門"]')?.click();
      await sleep(200);
      check(document.querySelectorAll('#dictBody .option').length === 4 &&
        !document.querySelector('#dictInput'),
        '書き取り入門は聞こえた文を選ぶだけになる');
      document.querySelector('#dictLevels .chip[data-level="初級"]')?.click();
      await sleep(200);
      check((document.querySelector('#dictBody')?.textContent || '').includes('＿＿＿') &&
        !!document.querySelector('#dictInput') &&
        !document.querySelector('#dictBody textarea'),
        '書き取り初級は穴あき1単語になる');
      document.querySelector('#dictLevels .chip[data-level="中級"]')?.click();
      await sleep(200);
      check(!!document.querySelector('#dictBody textarea') &&
        !document.querySelector('#dictBody .option'),
        '書き取り中級は全文入力になる');
    }

    // ホームへ戻れること
    document.querySelector('.tabs button[data-nav="home"]')?.click();
    await sleep(300);
    check(scenario.previewJapanese
      ? (document.querySelector('#app')?.textContent || '').includes('최애와 함께 일본어 공부')
      : scenario.lang && scenario.lang !== 'ja'
      ? !(document.querySelector('#app')?.textContent || '').includes('推しの言葉を')
      : (document.querySelector('#app')?.textContent || '').includes('推しの言葉を'),
      'ホームへ戻って再描画される');

    if (errors.length) {
      for (const e of errors) failures.push(`[${scenario.name}] ${e}`);
      console.log(`  NG: コンソールエラー ${errors.length}件`);
      for (const e of errors) console.log(`      ${e}`);
    } else {
      console.log('  ok: コンソールエラーなし');
    }
  } finally {
    window.close();
  }
}

async function main() {
  const jsdom = await loadJsdom();
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  child.stdout.on('data', d => { serverLog += d; });
  child.stderr.on('data', d => { serverLog += d; });

  const failures = [];
  try {
    await waitForServer(base, child);
    console.log(`[smoke] ローカルサーバー起動 ${base}`);
    // アカウントAPI: 登録→データ保存→別セッションでログインして復元→
    // ログアウト。パスワードは平文で返らないこと。
    {
      const authCheck = (ok, label) => {
        console.log(`  ${ok ? 'ok' : 'NG'}: ${label}`);
        if (!ok) failures.push(`[auth] ${label}`);
      };
      const post = (path, body, cookie) => fetch(base + path, {
        method: 'POST', headers: {'Content-Type': 'application/json', ...(cookie ? {Cookie: cookie} : {})},
        body: JSON.stringify(body)});
      const reg = await post('/api/auth/register',
        {id: 'smoke-user', password: 'smoke-pass-1', data: {state: {xp: 777}, extras: {}}});
      const regBody = await reg.json();
      const cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
      authCheck(reg.status === 201 && regBody.user?.id === 'smoke-user' && !!cookie &&
        !JSON.stringify(regBody).includes('smoke-pass-1'),
        '新規登録でき、パスワードが平文で返らない');
      const dup = await post('/api/auth/register',
        {id: 'SMOKE-USER', password: 'smoke-pass-1', data: {}});
      authCheck(dup.status === 409, '同じID（大文字違い含む）は登録できない');
      const wrong = await post('/api/auth/login', {id: 'smoke-user', password: 'wrong-pass'});
      authCheck(wrong.status === 401, '違うパスワードではログインできない');
      // Phone keyboards produce full-width input: it must still log
      // in instead of "ID or password is incorrect" (2026-12-24).
      const fwLogin = await post('/api/auth/login',
        {id: 'ｓｍｏｋｅ－ｕｓｅｒ', password: 'ｓｍｏｋｅ－ｐａｓｓ－１'});
      authCheck(fwLogin.status === 200, '全角ID・全角パスワードでもログインできる');
      const login = await post('/api/auth/login', {id: 'smoke-user', password: 'smoke-pass-1'});
      const loginBody = await login.json();
      const cookie2 = (login.headers.get('set-cookie') || '').split(';')[0];
      authCheck(login.status === 200 && loginBody.data?.state?.xp === 777,
        '別セッションでログインしてデータを復元できる');
      const saveRes = await fetch(base + '/api/auth/data', {
        method: 'PUT', headers: {'Content-Type': 'application/json', Cookie: cookie2},
        body: JSON.stringify({data: {state: {xp: 888}, extras: {}}})});
      const me = await (await fetch(base + '/api/auth/me', {headers: {Cookie: cookie2}})).json();
      authCheck(saveRes.ok && me.data?.state?.xp === 888, 'ログイン中はデータが自動保存先へ書ける');
      const noAuth = await fetch(base + '/api/auth/data', {
        method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({data: {state: {xp: 1}}})});
      authCheck(noAuth.status === 401, '未ログインでは他人のデータを書けない');
      await post('/api/auth/logout', {}, cookie2);
      const meAfter = await (await fetch(base + '/api/auth/me', {headers: {Cookie: cookie2}})).json();
      authCheck(meAfter.user === null, 'ログアウト後はセッションが無効になる');
    }
    for (const scenario of SCENARIOS) {
      console.log(`[smoke] シナリオ: ${scenario.name}`);
      await runScenario(jsdom, base, scenario, failures);
    }
  } catch (e) {
    failures.push(`スモークテスト自体の失敗: ${e.message}`);
    if (serverLog.trim()) console.log('[smoke] サーバーログ:\n' + serverLog.trim().slice(-2000));
  } finally {
    child.kill('SIGTERM');
    await sleep(200);
    if (child.exitCode === null) child.kill('SIGKILL');
  }

  for (const e of strayErrors) failures.push(e);
  if (failures.length) {
    console.error(`\n[smoke] FAILED (${failures.length}件) — デプロイ禁止`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('\n[smoke] PASSED — 全タブ描画・エラーなしを確認');
}

main();
