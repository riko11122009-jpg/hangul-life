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
    name: '新グループ登録済みユーザー (BOYNEXTDOOR LEEHAN)',
    state: {
      xp: 42, streak: 1, lessonsDone: 1,
      oshi: { name: 'LEEHAN', nameKo: '이한', group: 'BOYNEXTDOOR', groupId: 'boynextdoor', presetId: 'boynextdoor-leehan' },
      boardSetupDone: false, boardPromoSeen: true
    },
    expectXp: '42', lang: 'ja'
  },
  { name: '英語モード (English)', state: null, expectXp: '0', lang: 'en' },
  { name: '中国語モード (中文)', state: null, expectXp: '0', lang: 'zh' }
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
    errors.push(`jsdomError: ${msg}`);
  });
  vc.on('error', (...args) => errors.push(`console.error: ${args.join(' ')}`));

  const html = await (await fetch(base + '/')).text();
  const dom = new JSDOM(html, {
    url: base + '/',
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
      if (app && app.innerHTML.trim().length > 0) break;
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
    if (scenario.lang && scenario.lang !== 'ja') {
      check(app && !app.textContent.includes('推しの言葉を'),
        `ホーム見出しが${scenario.lang}に翻訳されている`);
      check(document.querySelector('#langSelect')?.value === scenario.lang,
        `言語切替が${scenario.lang}になっている`);
    } else {
      check(app && app.textContent.includes('推しの言葉を'),
        'ホーム見出し「推しの言葉を、自分の言葉に。」が表示されている');
    }
    check(document.querySelector('#xpTop')?.textContent === scenario.expectXp,
      `XP表示が正しい (${document.querySelector('#xpTop')?.textContent} / 期待 ${scenario.expectXp})`);

    // 全タブを順に開いて描画とエラーを確認
    const tabs = [...document.querySelectorAll('.tabs button[data-nav]')];
    check(tabs.length >= 10, `タブが存在する (${tabs.length}個)`);
    for (const tab of tabs) {
      const view = tab.dataset.nav;
      const before = errors.length;
      tab.click();
      await sleep(350);
      const text = document.querySelector('#app')?.textContent.trim() || '';
      check(text.length > 30, `タブ「${view}」が描画される (${text.length} chars)`);
      if (errors.length > before) {
        check(false, `タブ「${view}」でエラーなし`);
      }
    }
    // ホームへ戻れること
    document.querySelector('.tabs button[data-nav="home"]')?.click();
    await sleep(300);
    check(scenario.lang && scenario.lang !== 'ja'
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
