#!/usr/bin/env node
// Check that every XAVI.* function name the skill content references exists in the
// FRE runtime's function manifest (`etc/xlnf/src/functions.json` in cloudextend/client-apps).
//
// Dependency-free: Node 20+, no npm install. Run from the repository root:
//
//   node scripts/check-xavi-functions.mjs --functions /path/to/functions.json
//
// Options
//   --functions <path>   functions.json to compare against (or env XAVI_FUNCTIONS_JSON)
//   --root <dir>         directory to scan for *.md files      (default: plugins)
//   --allowlist <path>   scoped exceptions, see the file header (default: scripts/xavi-functions.allowlist)
//   --ci                 public-log mode: report only the COUNT of runtime functions the skill
//                        never references, never their names (the manifest is private), and
//                        report a manifest that is not valid JSON with a fixed message instead
//                        of the parser's text (which can quote a fragment of the manifest)
//   --help               print this help
//
// Exit codes
//   0  every referenced name exists in the runtime (or is covered by a scoped allowlist entry)
//   1  at least one referenced name is missing from the runtime
//   2  usage or input error (missing/invalid/empty functions.json, no markdown files under
//      --root, an explicitly given --allowlist that does not exist, a malformed allowlist, ...)
//
// What is scanned: `XAVI.<NAME>` identifiers anywhere in the Markdown (prose, backticks, code
// fences, tables), case-insensitively, with a sentence-ending "." stripped.
//
// Bare names (no `XAVI.` prefix) are resolved against the UNION of the runtime manifest and
// every `XAVI.<NAME>` mentioned anywhere in the scanned Markdown:
//   - a bare call such as `=BALANCE(` or `TYPEBALANCE("Equity")` (ALL-CAPS identifier followed
//     by "(") counts as a use of NAME when NAME is in that union. A bare call whose name is
//     in the union but NOT in the manifest is reported as missing, with file:line;
//   - a bare ALL-CAPS word without "(" (e.g. a list of names in prose) is reported only when
//     NAME is mentioned with the prefix somewhere AND is missing from the manifest, so that
//     every stale mention of a removed function is listed. Ordinary capitalised words are
//     never counted as uses of a runtime function.
// Limitation: a bare name that is never written as `XAVI.<NAME>` anywhere in the skill and is
// not in the manifest cannot be told apart from an Excel or JavaScript function (SUM, DATE,
// ...) and is NOT detected. Always write `XAVI.<NAME>` at least once so the check can see it.
//
// Allowlist format (scripts/xavi-functions.allowlist), one exception per line, TAB-separated:
//   NAME<TAB>relative/file/path.md<TAB>required text on the same line
// An occurrence is exempt only when it is in that file AND it lies inside the span of that
// text on its line. Another occurrence of the same name on the same line — for example a real
// call appended after the warning sentence — is still reported.
// A bare NAME with no path and text is rejected (exit 2).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const XAVI_IDENTIFIER = /XAVI\.[A-Za-z_][A-Za-z0-9_.]*/gi;
// A bare ALL-CAPS identifier with word boundaries: not preceded by an identifier character or
// "." (so the NAME inside XAVI.NAME is not counted twice and foo.NAME or lower-case JavaScript
// identifiers are not treated as XAVI names) and not followed by an identifier character (so
// CTAs is not CTA). Both boundaries are lookarounds, so the match is exactly the identifier:
// group 1, captured inside the lookahead, is the "(" that makes it a call, and it is NOT
// consumed — otherwise the name right after it, as in SUM(GONE(1)), would have no delimiter
// of its own and be skipped. Which names are kept is decided in collectReferences().
const BARE_IDENTIFIER = /(?<![A-Za-z0-9_.])[A-Z_][A-Z0-9_]*(?![A-Za-z0-9_])(?=(\()?)/g;
const DEFAULT_ROOT = 'plugins';
const DEFAULT_ALLOWLIST = 'scripts/xavi-functions.allowlist';
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const EXIT_OK = 0;
const EXIT_DRIFT = 1;
const EXIT_USAGE = 2;

// --help prints the comment block at the top of this file.
function printHelp() {
  const lines = [];
  for (const line of readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1)) {
    if (!line.startsWith('//')) break;
    lines.push(line.replace(/^\/\/ ?/, ''));
  }
  console.log(lines.join('\n'));
}

function parseArgs(argv) {
  const args = {
    functions: process.env.XAVI_FUNCTIONS_JSON,
    root: DEFAULT_ROOT,
    allowlist: DEFAULT_ALLOWLIST,
    allowlistExplicit: false,
    ci: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) fail(`Option ${arg} needs a value`);
      return value;
    };
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(EXIT_OK);
    } else if (arg === '--functions') args.functions = next();
    else if (arg === '--root') args.root = next();
    else if (arg === '--allowlist') {
      args.allowlist = next();
      args.allowlistExplicit = true;
    } else if (arg === '--ci') args.ci = true;
    else fail(`Unknown option: ${arg} (see --help)`);
  }
  if (!args.functions) {
    fail('No functions.json given. Pass --functions <path> or set XAVI_FUNCTIONS_JSON.');
  }
  return args;
}

function fail(message) {
  console.error(`check-xavi-functions: ${message}`);
  process.exit(EXIT_USAGE);
}

function toPosix(path) {
  return path.split(sep).join('/');
}

function walkMarkdown(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    fail(`Cannot read directory ${dir}: ${err.message}`);
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(path, out);
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) out.push(path);
  }
  return out;
}

// Returns Map<UPPERCASE "XAVI.NAME", { display, occurrences }> where each occurrence is
// { file, line, text, column, length }: `column`/`length` locate the name on the line so a
// scoped allowlist entry can exempt exactly that occurrence and no other on the same line.
// `runtime` (Map of UPPERCASE bare names) is needed to resolve bare names, see the header.
function collectReferences(files, rootDir, runtime) {
  const refs = new Map();
  const add = (display, file, lineNumber, text, column, length) => {
    const key = display.toUpperCase();
    const entry = refs.get(key) ?? { display, occurrences: [] };
    entry.occurrences.push({ file, line: lineNumber, text, column, length });
    refs.set(key, entry);
  };
  const sources = files.map((absolute) => ({
    file: toPosix(relative(rootDir, absolute)),
    lines: readFileSync(absolute, 'utf8').split('\n'),
  }));

  // Pass 1: prefixed identifiers. They also define which bare names pass 2 may resolve.
  const prefixed = new Set();
  for (const { file, lines } of sources) {
    lines.forEach((text, index) => {
      for (const match of text.matchAll(XAVI_IDENTIFIER)) {
        // A sentence-ending period is not part of the name ("uses XAVI.NETINCOME.").
        const display = match[0].replace(/\.+$/, '');
        prefixed.add(display.toUpperCase().replace(/^XAVI\./, ''));
        add(display, file, index + 1, text, match.index, display.length);
      }
    });
  }

  // Pass 2: bare names, resolved against the union of the manifest and pass 1.
  for (const { file, lines } of sources) {
    lines.forEach((text, index) => {
      for (const match of text.matchAll(BARE_IDENTIFIER)) {
        const name = match[0];
        const key = name.toUpperCase();
        const isCall = match[1] === '(';
        const inRuntime = runtime.has(key);
        const keep = isCall ? inRuntime || prefixed.has(key) : prefixed.has(key) && !inRuntime;
        if (keep) add(`XAVI.${name}`, file, index + 1, text, match.index, name.length);
      }
    });
  }

  for (const entry of refs.values()) {
    entry.occurrences.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column);
  }
  return refs;
}

// True when the occurrence at [column, column + length) on `line` lies inside one of the
// places where `required` appears on that line. Any other occurrence on the same line — for
// example a real call appended after the warning sentence — is not covered.
function insideRequiredText(line, required, column, length) {
  for (let start = line.indexOf(required); start !== -1; start = line.indexOf(required, start + 1)) {
    if (column >= start && column + length <= start + required.length) return true;
  }
  return false;
}

// Returns Map<UPPERCASE name, display name> from the runtime manifest.
// In --ci mode a parse failure is reported with a fixed message: the parser's own message can
// quote a fragment of the (private) manifest, and the workflow log is public.
function loadRuntimeFunctions(path, ci) {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    fail(`Cannot read functions.json at ${path}: ${err.message}`);
  }
  let manifest;
  try {
    manifest = JSON.parse(raw);
  } catch (err) {
    if (ci) fail('runtime manifest is not valid JSON (parser message withheld in --ci mode; run locally without --ci for details)');
    fail(`Cannot parse functions.json at ${path}: ${err.message}`);
  }
  if (!Array.isArray(manifest?.functions)) {
    fail(`${path} has no "functions" array — is it really etc/xlnf/src/functions.json?`);
  }
  const names = new Map();
  for (const fn of manifest.functions) {
    const name = typeof fn?.name === 'string' && fn.name ? fn.name : fn?.id;
    if (typeof name !== 'string' || !name) {
      fail(`${path}: a functions[] entry has neither "name" nor "id"`);
    }
    names.set(name.toUpperCase(), name);
  }
  if (names.size === 0) {
    fail(`${path} lists zero functions — refusing to compare against an empty runtime`);
  }
  return names;
}

// Returns Array<{ key: UPPERCASE "XAVI.NAME", display, file, text, line: number }>.
// The default path may be absent (empty allowlist); an explicitly given path must exist.
function loadAllowlist(path, explicit) {
  let content;
  try {
    content = readFileSync(path, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' && !explicit) return [];
    if (err.code === 'ENOENT') fail(`Allowlist ${path} does not exist (given with --allowlist)`);
    fail(`Cannot read allowlist ${path}: ${err.message}`);
  }
  const entries = [];
  content.split('\n').forEach((rawLine, index) => {
    const line = rawLine.replace(/\r$/, '');
    // Full-line comments only: the required-text field may legitimately contain "#".
    if (!line.trim() || line.trimStart().startsWith('#')) return;
    const fields = line.split('\t').map((field) => field.trim());
    if (fields.length !== 3 || fields.some((field) => !field)) {
      fail(
        `${path}:${index + 1}: each allowlist entry must be NAME<TAB>relative/file/path<TAB>required text ` +
          `on the same line (a bare name is no longer accepted); got: ${JSON.stringify(line)}`,
      );
    }
    const [name, file, text] = fields;
    const display = name.toUpperCase().startsWith('XAVI.') ? name : `XAVI.${name}`;
    entries.push({ key: display.toUpperCase(), display, file: toPosix(file), text, line: index + 1 });
  });
  return entries;
}

function formatList(items) {
  return items.length ? items.map((item) => `  - ${item}`).join('\n') : '  (none)';
}

// One file:line per line, even when the name occurs on that line more than once.
function formatOccurrences(display, occurrences) {
  const locations = [...new Set(occurrences.map((o) => `${o.file}:${o.line}`))];
  return `${display}  (${locations.join(', ')})`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootDir = process.cwd();
  const scanRoot = resolve(rootDir, args.root);
  try {
    if (!statSync(scanRoot).isDirectory()) fail(`--root ${args.root} is not a directory`);
  } catch (err) {
    if (err.code === 'ENOENT') fail(`--root ${args.root} does not exist`);
    throw err;
  }

  const files = walkMarkdown(scanRoot);
  if (files.length === 0) {
    fail(`No markdown files found under ${args.root}/ — nothing to check (wrong --root?)`);
  }
  const runtime = loadRuntimeFunctions(resolve(rootDir, args.functions), args.ci);
  const allowlist = loadAllowlist(resolve(rootDir, args.allowlist), args.allowlistExplicit);
  const references = collectReferences(files, rootDir, runtime);

  // Reference/allowlist keys are "XAVI.NAME"; runtime keys are the bare "NAME".
  const bare = (key) => key.replace(/^XAVI\./, '');

  const missing = [];
  const allowlisted = [];
  const usedAllowlistEntries = new Set();
  for (const [key, ref] of [...references].sort(([a], [b]) => a.localeCompare(b))) {
    if (runtime.has(bare(key))) continue;
    const unmatched = [];
    const matched = [];
    for (const occurrence of ref.occurrences) {
      // Same name, same file, and this occurrence sits inside the required text on its line.
      const entry = allowlist.find(
        (candidate) =>
          candidate.key === key &&
          candidate.file === occurrence.file &&
          insideRequiredText(occurrence.text, candidate.text, occurrence.column, occurrence.length),
      );
      if (entry) {
        matched.push(occurrence);
        usedAllowlistEntries.add(entry);
      } else {
        unmatched.push(occurrence);
      }
    }
    if (matched.length) allowlisted.push({ display: ref.display, occurrences: matched });
    if (unmatched.length) missing.push({ display: ref.display, occurrences: unmatched });
  }

  const referencedBareKeys = new Set([...references.keys()].map(bare));
  const unused = [...runtime]
    .filter(([key]) => !referencedBareKeys.has(key))
    .map(([, name]) => `XAVI.${name}`)
    .sort();

  // An allowlist entry is stale once the runtime gained the function, or no occurrence in
  // the named file still carries the required text.
  const staleAllowlist = allowlist
    .filter((entry) => runtime.has(bare(entry.key)) || !usedAllowlistEntries.has(entry))
    .map((entry) => `${entry.display}  (${args.allowlist}:${entry.line}, scoped to ${entry.file})`)
    .sort();

  console.log(`Scanned ${files.length} markdown file(s) under ${args.root}/`);
  console.log(
    `Referenced XAVI functions: ${references.size}   Runtime functions: ${runtime.size}   Allowlist entries: ${allowlist.length}`,
  );
  console.log('');
  console.log(`MISSING from runtime (${missing.length}) — referenced by the skill but not in functions.json:`);
  console.log(formatList(missing.map((ref) => formatOccurrences(ref.display, ref.occurrences))));
  console.log('');
  console.log(`Allowlisted exceptions in use (${allowlisted.length}):`);
  console.log(formatList(allowlisted.map((ref) => formatOccurrences(ref.display, ref.occurrences))));
  console.log('');
  if (args.ci) {
    // Never print private runtime names that the public skill does not already contain.
    console.log(`INFO — runtime functions the skill never references: ${unused.length} (names withheld in --ci mode)`);
  } else {
    console.log(`INFO — runtime functions the skill never references (${unused.length}):`);
    console.log(formatList(unused));
  }
  if (staleAllowlist.length) {
    console.log('');
    console.log(`INFO — allowlist entries that no longer match anything (${staleAllowlist.length}):`);
    console.log(formatList(staleAllowlist));
  }
  console.log('');

  if (missing.length) {
    console.error(`FAIL: ${missing.length} XAVI function name(s) referenced by the skill do not exist in the FRE runtime.`);
    console.error(
      `Fix the skill content, or add a scoped exception (NAME<TAB>file<TAB>text, with a comment saying why) to ${args.allowlist}.`,
    );
    process.exit(EXIT_DRIFT);
  }
  console.log('OK: every XAVI function referenced by the skill exists in the FRE runtime.');
  process.exit(EXIT_OK);
}

main();
