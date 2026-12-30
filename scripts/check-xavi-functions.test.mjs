// Tests for scripts/check-xavi-functions.mjs — built-in node:test, no dependencies.
//
//   node --test 'scripts/*.test.mjs'
//
// Every test runs the CLI as a child process in a temporary directory that holds a small
// Markdown "skill", a functions.json manifest and (optionally) an allowlist, so the tests
// exercise the real exit codes and output a maintainer or CI would see.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-xavi-functions.mjs');
const SKILL_FILE = 'plugins/demo/skills/demo/references/formulas.md';
const WARNING = 'There is no `XAVI.SPECTYPE` or `XAVI.SPECACCTTYPE` function';

let caseCounter = 0;
let tmpRoot;

before(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), 'check-xavi-functions-'));
});

after(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

// Creates an isolated fixture directory. `files` maps relative paths to contents; a value
// of `null` creates an empty directory instead of a file.
function fixture(files) {
  const dir = join(tmpRoot, `case-${++caseCounter}`);
  mkdirSync(dir, { recursive: true });
  for (const [path, contents] of Object.entries(files)) {
    const absolute = join(dir, path);
    if (contents === null) {
      mkdirSync(absolute, { recursive: true });
    } else {
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, contents);
    }
  }
  return dir;
}

function manifest(...names) {
  return JSON.stringify({ functions: names.map((name) => ({ id: name, name })) });
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, all: result.stdout + result.stderr };
}

// The report block that starts with `header`, up to the next blank line — so a test can
// assert exactly which occurrences a section lists and nothing else.
function block(stdout, header) {
  const start = stdout.indexOf(header);
  assert.notEqual(start, -1, `no "${header}" block in:\n${stdout}`);
  return stdout.slice(start).split('\n\n')[0];
}

const MISSING_HEADER = (count) => `MISSING from runtime (${count}) — referenced by the skill but not in functions.json:`;

const RUNTIME = manifest('BALANCE', 'TYPEBALANCE', 'NETINCOME', 'CTA');

test('a referenced name the runtime does not ship -> exit 1 with file:line', () => {
  const dir = fixture({
    [SKILL_FILE]: 'Use `=XAVI.TYPEBALANCE("Income",C$9,C$9)` here.\nNever `=XAVI.BALNCE($A11,...)`.\n',
    'functions.json': RUNTIME,
  });
  const { code, stdout, stderr } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1);
  assert.match(stdout, /MISSING from runtime \(1\)/);
  assert.match(stdout, new RegExp(`XAVI\\.BALNCE  \\(${SKILL_FILE}:2\\)`));
  assert.match(stderr, /FAIL: 1 XAVI function name/);
});

test('in sync (prefixed names, trailing period, lower case, table and fence) -> exit 0', () => {
  const dir = fixture({
    [SKILL_FILE]: [
      '| XAVI.BALANCE | balance |',
      'Prose uses xavi.netincome.',
      '```',
      '=XAVI.TYPEBALANCE("Bank",,$B$10)',
      '```',
    ].join('\n'),
    'functions.json': RUNTIME,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 0, stdout);
  assert.match(stdout, /Referenced XAVI functions: 3/);
  assert.match(stdout, /MISSING from runtime \(0\)/);
  assert.match(stdout, /OK: every XAVI function/);
});

test('scoped allowlist entry covers the warning sentence -> exit 0 and reported as in use', () => {
  const dir = fixture({
    [SKILL_FILE]: `- ${WARNING}\n`,
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': [
      '# comment line',
      `XAVI.SPECTYPE\t${SKILL_FILE}\t${WARNING}`,
      `SPECACCTTYPE\t${SKILL_FILE}\t${WARNING}`,
      '',
    ].join('\n'),
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 0, stdout);
  assert.match(stdout, /Allowlisted exceptions in use \(2\)/);
  assert.match(stdout, new RegExp(`XAVI\\.SPECACCTTYPE  \\(${SKILL_FILE}:1\\)`));
  assert.match(stdout, new RegExp(`XAVI\\.SPECTYPE  \\(${SKILL_FILE}:1\\)`));
  assert.doesNotMatch(stdout, /no longer match anything/);
});

test('REGRESSION: allowlisted name used as a real call elsewhere -> exit 1 naming the call', () => {
  const otherFile = 'plugins/demo/skills/demo/references/templates-balance-sheet.md';
  const dir = fixture({
    [SKILL_FILE]: `- ${WARNING}\n`,
    [otherFile]: 'Row 12:\n`=XAVI.SPECTYPE($A12)`\n',
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': `XAVI.SPECTYPE\t${SKILL_FILE}\t${WARNING}\nXAVI.SPECACCTTYPE\t${SKILL_FILE}\t${WARNING}\n`,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1, stdout);
  // The warning line is still exempt …
  assert.match(stdout, new RegExp(`Allowlisted exceptions in use \\(2\\):[^]*XAVI\\.SPECTYPE  \\(${SKILL_FILE}:1\\)`));
  // … but the real call is reported with its own file:line.
  assert.match(stdout, new RegExp(`MISSING from runtime \\(1\\)[^]*XAVI\\.SPECTYPE  \\(${otherFile}:2\\)`));
});

test('REGRESSION: the exact warning sentence in a file the allowlist does not name -> exit 1 naming that file', () => {
  // Same line wording as the allowlisted one, so only the FILE condition can reject it.
  const otherFile = 'plugins/demo/skills/demo/references/templates-balance-sheet.md';
  const dir = fixture({
    [SKILL_FILE]: `- ${WARNING}\n`,
    [otherFile]: `Intro.\n- ${WARNING}\n`,
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': `XAVI.SPECTYPE\t${SKILL_FILE}\t${WARNING}\nXAVI.SPECACCTTYPE\t${SKILL_FILE}\t${WARNING}\n`,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1, stdout);
  assert.equal(
    block(stdout, 'Allowlisted exceptions in use (2)'),
    `Allowlisted exceptions in use (2):\n  - XAVI.SPECACCTTYPE  (${SKILL_FILE}:1)\n  - XAVI.SPECTYPE  (${SKILL_FILE}:1)`,
  );
  assert.equal(
    block(stdout, 'MISSING from runtime (2)'),
    `${MISSING_HEADER(2)}\n  - XAVI.SPECACCTTYPE  (${otherFile}:2)\n  - XAVI.SPECTYPE  (${otherFile}:2)`,
  );
});

test('REGRESSION: a real call appended to the allowlisted warning line -> exit 1 naming that file:line', () => {
  // The exception covers only the occurrence inside the required text, not the whole line.
  const dir = fixture({
    [SKILL_FILE]: `- ${WARNING}. Use =XAVI.SPECTYPE(A1) here.\n`,
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': `XAVI.SPECTYPE\t${SKILL_FILE}\t${WARNING}\nXAVI.SPECACCTTYPE\t${SKILL_FILE}\t${WARNING}\n`,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1, stdout);
  // The two names inside the warning sentence are still exempt …
  assert.equal(
    block(stdout, 'Allowlisted exceptions in use (2)'),
    `Allowlisted exceptions in use (2):\n  - XAVI.SPECACCTTYPE  (${SKILL_FILE}:1)\n  - XAVI.SPECTYPE  (${SKILL_FILE}:1)`,
  );
  // … but the appended call on the same line is reported (one occurrence, SPECTYPE only).
  assert.equal(block(stdout, 'MISSING from runtime (1)'), `${MISSING_HEADER(1)}\n  - XAVI.SPECTYPE  (${SKILL_FILE}:1)`);
});

test('allowlisted name in the right file but on a line without the required text -> exit 1', () => {
  const dir = fixture({
    [SKILL_FILE]: `- ${WARNING}\nLater: \`=XAVI.SPECTYPE("1")\`\n`,
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': `XAVI.SPECTYPE\t${SKILL_FILE}\t${WARNING}\nXAVI.SPECACCTTYPE\t${SKILL_FILE}\t${WARNING}\n`,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1, stdout);
  assert.match(stdout, new RegExp(`MISSING from runtime \\(1\\)[^]*XAVI\\.SPECTYPE  \\(${SKILL_FILE}:2\\)`));
});

test('bare NAME allowlist entry (old format) -> exit 2 with a clear message', () => {
  const dir = fixture({
    [SKILL_FILE]: 'XAVI.BALANCE\n',
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': 'XAVI.SPECTYPE\n',
  });
  const { code, stderr } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 2);
  assert.match(stderr, /allowlist:1: each allowlist entry must be NAME<TAB>relative\/file\/path<TAB>required text/);
  assert.match(stderr, /a bare name is no longer accepted/);
});

test('stale allowlist entries are reported (runtime gained the name / line no longer present)', () => {
  const dir = fixture({
    [SKILL_FILE]: 'Only `XAVI.BALANCE` here.\n',
    'functions.json': RUNTIME,
    'scripts/xavi-functions.allowlist': `XAVI.CTA\t${SKILL_FILE}\tsome text\nXAVI.SPECTYPE\t${SKILL_FILE}\t${WARNING}\n`,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 0, stdout);
  assert.match(stdout, /allowlist entries that no longer match anything \(2\)/);
  assert.match(stdout, /XAVI\.CTA  \(scripts\/xavi-functions\.allowlist:1/);
  assert.match(stdout, /XAVI\.SPECTYPE  \(scripts\/xavi-functions\.allowlist:2/);
});

test('missing, malformed, array-less and empty manifests -> exit 2', () => {
  const dir = fixture({
    [SKILL_FILE]: 'XAVI.BALANCE\n',
    'malformed.json': '{"functions": [',
    'no-array.json': '{"message": "Not Found"}',
    'empty.json': '{"functions": []}',
    'nameless.json': '{"functions": [{"description": "x"}]}',
  });
  for (const [file, pattern] of [
    ['does-not-exist.json', /Cannot read functions\.json at .*does-not-exist\.json: ENOENT/],
    ['malformed.json', /Cannot parse functions\.json at .*malformed\.json: .+/],
    ['no-array.json', /has no "functions" array/],
    ['empty.json', /lists zero functions/],
    ['nameless.json', /neither "name" nor "id"/],
  ]) {
    const { code, stderr } = run(dir, '--functions', file);
    assert.equal(code, 2, `${file}: ${stderr}`);
    assert.match(stderr, pattern, file);
  }
});

test('--ci reports a malformed manifest with a fixed message, never the parser text', () => {
  // V8's JSON.parse message quotes the text around the error, i.e. a fragment of the manifest.
  const dir = fixture({
    [SKILL_FILE]: 'XAVI.BALANCE\n',
    'malformed-private.json': '{"functions":[PRIVATEFUTURENAME]}',
  });
  const ci = run(dir, '--functions', 'malformed-private.json', '--ci');
  assert.equal(ci.code, 2, ci.all);
  assert.match(ci.stderr, /^check-xavi-functions: runtime manifest is not valid JSON \(parser message withheld in --ci mode; run locally without --ci for details\)\n$/);
  assert.doesNotMatch(ci.all, /PRIVATEFUT|Unexpected|token/);

  // Local runs keep the detailed parser message.
  const local = run(dir, '--functions', 'malformed-private.json');
  assert.equal(local.code, 2, local.all);
  assert.match(local.stderr, /Cannot parse functions\.json at .*malformed-private\.json: .+/);
  assert.doesNotMatch(local.stderr, /runtime manifest is not valid JSON/);

  // A missing file is a read error in both modes and keeps the filesystem message.
  const missing = run(dir, '--functions', 'does-not-exist.json', '--ci');
  assert.equal(missing.code, 2, missing.all);
  assert.match(missing.stderr, /Cannot read functions\.json at .*does-not-exist\.json: ENOENT/);
});

test('no --functions and no XAVI_FUNCTIONS_JSON -> exit 2; env var is accepted', () => {
  const dir = fixture({ [SKILL_FILE]: 'XAVI.BALANCE\n', 'functions.json': RUNTIME });
  const none = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8', env: { ...process.env, XAVI_FUNCTIONS_JSON: '' } });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /No functions\.json given/);
  const env = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8', env: { ...process.env, XAVI_FUNCTIONS_JSON: 'functions.json' } });
  assert.equal(env.status, 0, env.stdout + env.stderr);
});

test('a scan that finds zero Markdown files -> exit 2', () => {
  const dir = fixture({ 'plugins/empty': null, 'plugins/notes.txt': 'XAVI.BALANCE', 'functions.json': RUNTIME });
  const { code, stderr } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 2);
  assert.match(stderr, /No markdown files found under plugins\//);
  const missingRoot = run(dir, '--functions', 'functions.json', '--root', 'nope');
  assert.equal(missingRoot.code, 2);
  assert.match(missingRoot.stderr, /--root nope does not exist/);
});

test('explicit --allowlist path that does not exist -> exit 2; absent default -> empty allowlist', () => {
  const dir = fixture({ [SKILL_FILE]: 'XAVI.BALANCE\n', 'functions.json': RUNTIME });
  const explicit = run(dir, '--functions', 'functions.json', '--allowlist', 'scripts/xavi-functions.alowlist');
  assert.equal(explicit.code, 2);
  assert.match(explicit.stderr, /xavi-functions\.alowlist does not exist \(given with --allowlist\)/);
  const implicit = run(dir, '--functions', 'functions.json');
  assert.equal(implicit.code, 0, implicit.stdout);
  assert.match(implicit.stdout, /Allowlist entries: 0/);
});

test('bare calls of runtime names count as used; bare words and never-prefixed bare calls do not', () => {
  const dir = fixture({
    [SKILL_FILE]: [
      'RE excluded from TYPEBALANCE("Equity") and added back.', // bare call -> used
      'CTA captures residual translation.', // bare word of a runtime name, no "(" -> not counted
      '`=BALNCE($A11)` is a typo nobody can catch without the prefix.', // never prefixed -> ignored
      '`=XAVI.NETINCOME($B$10,$B$11)`',
    ].join('\n'),
    'functions.json': RUNTIME,
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 0, stdout);
  assert.match(stdout, /Referenced XAVI functions: 2/);
  assert.match(stdout, /never references \(2\):\n  - XAVI\.BALANCE\n  - XAVI\.CTA/);
  assert.doesNotMatch(stdout, /BALNCE/);
});

test('REGRESSION: a function the runtime removed is reported at its bare call and bare mentions too', () => {
  // The manifest no longer ships BALANCE. The skill mentions XAVI.BALANCE once, calls =BALANCE(
  // elsewhere and lists the bare name in prose: every location must be in the report, while
  // Excel functions and words that merely contain the name are not.
  const skillMd = 'plugins/demo/skills/demo/SKILL.md';
  const template = 'plugins/demo/skills/demo/references/templates-balance-sheet.md';
  const dir = fixture({
    [skillMd]: [
      'Knows every XAVI formula: BALANCE, TYPEBALANCE, CTA.', // bare list -> BALANCE reported (line 1)
      'Filters use `XAVI.BALANCE` for account lookups.', // the only prefixed mention (line 2)
      'BALANCES is another word; `=SUM(C5:C9)` and `=DATE(2026,1,1)` are Excel.', // ignored (line 3)
    ].join('\n'),
    [template]: 'Row 12:\n`=BALANCE($A12,C$9,C$9)`\n`=TYPEBALANCE("Bank",,$B$10)`\n', // bare call (line 2)
    'functions.json': manifest('TYPEBALANCE', 'NETINCOME', 'CTA'),
  });
  const { code, stdout, stderr } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1, stdout);
  assert.match(stdout, /MISSING from runtime \(1\)/);
  // Occurrences are listed in file order (references/ sorts before SKILL.md), then by line.
  assert.equal(block(stdout, 'MISSING from runtime (1)'), `${MISSING_HEADER(1)}\n  - XAVI.BALANCE  (${template}:2, ${skillMd}:1, ${skillMd}:2)`);
  assert.match(stderr, /FAIL: 1 XAVI function name/);
  // TYPEBALANCE and CTA are in the runtime: the bare call counts as a use, the bare words do not.
  assert.match(stdout, /Referenced XAVI functions: 2/);
  assert.match(stdout, /never references \(2\):\n  - XAVI\.CTA\n  - XAVI\.NETINCOME/);
  assert.doesNotMatch(stdout, /BALANCES|SUM|DATE/);
});

test('REGRESSION: a bare call nested directly inside another call (SUM(GONE(1))) is reported', () => {
  // The manifest no longer ships GONE. On line 2 the bare call follows the "(" of SUM with no
  // other delimiter in between; it must be listed next to the prefixed mention on line 1.
  // Line 3 holds only look-alikes: a dotted name, and longer names that merely start with a
  // function name. None of them is a match — foo.BALANCE( and BALANCES( would otherwise make
  // BALANCE count as referenced.
  const dir = fixture({
    [SKILL_FILE]: [
      'Legacy filters used `XAVI.GONE`.',
      '`=SUM(GONE(1))` nests the bare call.',
      '`foo.GONE(1)`, `GONES(2)`, `foo.BALANCE(3)` and `BALANCES(4)` are something else.',
    ].join('\n'),
    'functions.json': manifest('BALANCE'),
  });
  const { code, stdout, stderr } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 1, stdout);
  assert.equal(block(stdout, 'MISSING from runtime (1)'), `${MISSING_HEADER(1)}\n  - XAVI.GONE  (${SKILL_FILE}:1, ${SKILL_FILE}:2)`);
  assert.match(stderr, /FAIL: 1 XAVI function name/);
  assert.match(stdout, /Referenced XAVI functions: 1/);
  assert.match(stdout, /never references \(1\):\n  - XAVI\.BALANCE/);
  assert.doesNotMatch(stdout, /GONES|BALANCES|SUM/);
});

test('a bare call that is never written with the prefix anywhere cannot be detected (documented limitation)', () => {
  const dir = fixture({
    [SKILL_FILE]: '`=BALANCE($A12)` and `=XAVI.NETINCOME($B$10)`\n',
    'functions.json': manifest('NETINCOME'),
  });
  const { code, stdout } = run(dir, '--functions', 'functions.json');
  assert.equal(code, 0, stdout);
  assert.match(stdout, /Referenced XAVI functions: 1/);
  assert.doesNotMatch(stdout, /BALANCE/);
});

test('--ci withholds the names of runtime functions the skill never references', () => {
  const dir = fixture({
    [SKILL_FILE]: '`=XAVI.BALANCE($A11)`\n',
    'functions.json': manifest('BALANCE', 'FUTUREPRIVATEFN', 'ANOTHERPRIVATEFN'),
  });
  const plain = run(dir, '--functions', 'functions.json');
  assert.equal(plain.code, 0, plain.stdout);
  assert.match(plain.stdout, /never references \(2\):\n  - XAVI\.ANOTHERPRIVATEFN\n  - XAVI\.FUTUREPRIVATEFN/);

  const ci = run(dir, '--functions', 'functions.json', '--ci');
  assert.equal(ci.code, 0, ci.stdout);
  assert.match(ci.stdout, /never references: 2 \(names withheld in --ci mode\)/);
  assert.doesNotMatch(ci.all, /PRIVATEFN/);
});

test('--ci still reports drift for names present in the skill', () => {
  const dir = fixture({
    [SKILL_FILE]: '`=XAVI.BALNCE($A11)`\n',
    'functions.json': manifest('BALANCE', 'FUTUREPRIVATEFN'),
  });
  const { code, stdout, all } = run(dir, '--functions', 'functions.json', '--ci');
  assert.equal(code, 1, stdout);
  assert.match(stdout, new RegExp(`XAVI\\.BALNCE  \\(${SKILL_FILE}:1\\)`));
  assert.doesNotMatch(all, /FUTUREPRIVATEFN/);
});

test('--help -> exit 0 and prints the options; unknown option -> exit 2', () => {
  const dir = fixture({});
  const help = run(dir, '--help');
  assert.equal(help.code, 0);
  assert.match(help.stdout, /Options/);
  assert.match(help.stdout, /--ci/);
  assert.match(help.stdout, /Allowlist format/);
  const unknown = run(dir, '--functions', 'x.json', '--bogus');
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown option: --bogus/);
});
