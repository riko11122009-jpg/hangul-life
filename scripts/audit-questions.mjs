// Question-bank audit for HANGUL LIFE.
//
// Run by `npm run audit-questions`, by `npm run verify`, and by the
// daily check. It catches the mechanical ways a question can become
// unfair or broken: missing fields, duplicate options, an answer index
// outside the options, a fill-in-the-blank with no translation to pin
// down the intended meaning, and duplicate word/phrase entries that
// could make two choices correct. Semantic accuracy (is the Korean /
// Japanese itself right?) still needs the daily human-style review in
// the scheduled check; this script guarantees the structure that
// review relies on.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const fail = msg => errors.push(msg);
const blank = v => typeof v !== 'string' || !v.trim();

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(readFileSync(join(root, 'public/data.js'), 'utf8'), ctx);
const D = ctx.window.HL_DATA;
if (!D) fail('data.js did not expose HL_DATA');

function checkOptions(label, options, answer) {
  if (!Array.isArray(options) || options.length < 3) {
    fail(`${label}: options must have at least 3 choices`);
    return;
  }
  if (options.some(blank)) fail(`${label}: an option is empty`);
  if (new Set(options).size !== options.length) {
    fail(`${label}: duplicate options (${options.join(' / ')})`);
  }
  if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) {
    fail(`${label}: answer index ${answer} is outside the options`);
  }
}

function checkDuplicates(label, items, key, describe) {
  const seen = new Map();
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) fail(`${label}: duplicate "${k}" (${describe(seen.get(k))} / ${describe(item)})`);
    else seen.set(k, item);
  }
}

// Words: a duplicated Korean form or Japanese meaning could make two
// quiz choices correct, so both must stay unique.
checkDuplicates('words', D.words, w => w.ko, w => w.ja);
checkDuplicates('words', D.words, w => w.ja, w => w.ko);
for (const w of D.words) {
  for (const f of ['ko', 'kana', 'ja', 'ex', 'exJa']) {
    if (blank(w[f])) fail(`word ${w.ko || '(no ko)'}: missing ${f}`);
  }
  for (const near of w.near || []) {
    if (!D.words.some(x => x.ko === near)) fail(`word ${w.ko}: near "${near}" is not in the word list`);
  }
}

// Grammar fill-in-the-blank: every question must carry the sentence
// translation (quizJa) so the intended meaning picks exactly one
// option even when another option would also form a grammatical
// sentence with a different meaning.
for (const g of D.grammar) {
  const label = `grammar ${g.pattern}`;
  for (const f of ['pattern', 'meaning', 'rule', 'ex1', 'ex1Ja', 'ex2', 'ex2Ja', 'quiz', 'quizJa']) {
    if (blank(g[f])) fail(`${label}: missing ${f}`);
  }
  if (!String(g.quiz).includes('___')) fail(`${label}: quiz has no ___ blank`);
  checkOptions(label, g.options, g.answer);
}

// Native phrases: duplicated expressions or meanings could make two
// choices correct.
checkDuplicates('native', D.native, n => n.expr, n => n.meaning);
checkDuplicates('native', D.native, n => n.meaning, n => n.expr);
for (const n of D.native) {
  for (const f of ['expr', 'kana', 'meaning', 'nuance', 'caution']) {
    if (blank(n[f])) fail(`native ${n.expr || '(no expr)'}: missing ${f}`);
  }
  for (const near of n.near || []) {
    if (!D.native.some(x => x.expr === near)) fail(`native ${n.expr}: near "${near}" is not in the native list`);
  }
}

// Level test: every stage keeps its field balance, options stay
// unique, listening/reading questions keep their passage, and every
// fill-in-the-blank question carries a Japanese translation hint in
// parentheses so only one option matches the intended meaning.
for (const stage of D.levelTestStages) {
  const byField = {};
  for (const [i, q] of stage.questions.entries()) {
    const label = `levelTest ${stage.id} #${i + 1} (${q.field})`;
    byField[q.field] = (byField[q.field] || 0) + 1;
    if (blank(q.q)) fail(`${label}: missing question text`);
    checkOptions(label, q.options, q.answer);
    if ((q.field === 'リスニング' || q.field === '読解') && blank(q.extra)) {
      fail(`${label}: missing listening/reading passage`);
    }
    if (q.q.includes('___') && q.field === '文法' && !/[（(][^）)]*[ぁ-んァ-ヶ一-龥][^）)]*[）)]/.test(q.q)) {
      fail(`${label}: fill-in-the-blank without a Japanese translation hint: ${q.q}`);
    }
    if (q.optionsShort) checkOptions(`${label} short`, q.optionsShort, q.answer);
  }
  for (const field of ['単語', '文法', 'リスニング', '読解']) {
    if (!byField[field]) fail(`levelTest ${stage.id}: no ${field} questions`);
  }
}

// Japanese-mode grammar blanks live in app.js. Every quiz sentence
// must have a matching sentence translation entry so the blank is
// pinned to one meaning in Korean / English / Chinese body text.
const app = readFileSync(join(root, 'public/app.js'), 'utf8');
const jpQuizCount = (app.match(/＿＿/g) || []).length;
const jpMeaningBlock = app.match(/const JP_GRAMMAR_QUIZ_MEANINGS = \[([\s\S]*?)\n\];/);
if (!jpMeaningBlock) {
  fail('app.js: JP_GRAMMAR_QUIZ_MEANINGS is missing');
} else {
  let entries = (jpMeaningBlock[1].match(/^\s*\[/gm) || []).length;
  const testBlock = app.match(/const JP_TEST_Q_MEANINGS = \[([\s\S]*?)\n\];/);
  if (!testBlock) fail('app.js: JP_TEST_Q_MEANINGS is missing');
  else entries += (testBlock[1].match(/^\s*\[/gm) || []).length;
  if (entries < jpQuizCount) {
    fail(`app.js: ${jpQuizCount} Japanese grammar blanks but only ${entries} sentence translations`);
  }
}
if (!app.includes('quizJa')) fail('app.js: grammar quiz translation (quizJa) is not displayed');
if (/리코|りこです|예: 리코/.test(readFileSync(join(root, 'public/data.js'), 'utf8') + app)) {
  fail('public screens must not contain the site owner name as an example');
}

if (errors.length) {
  console.error(`Question audit FAILED (${errors.length}):`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log(
  `Question audit PASSED: ${D.words.length} words, ${D.grammar.length} grammar blanks (all with translations), ` +
  `${D.native.length} native phrases, ${D.levelTest.length} level-test questions.`
);
