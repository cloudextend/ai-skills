const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '../plugins/extendinsights-netsuite/skills/xavi-report-builder');
const read = name => fs.readFileSync(path.join(root, 'references', name), 'utf8');
const readSkill = () => fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
const normalizeWs = text => text.replace(/\s+/g, ' ');
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;
const toExcelSerial = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - EXCEL_EPOCH_MS) / MS_PER_DAY);
const fromExcelSerial = serial => new Date(EXCEL_EPOCH_MS + Math.floor(serial) * MS_PER_DAY);

function block(file, marker) {
  const blocks = [...read(file).matchAll(/```javascript\n([\s\S]*?)```/g)].map(m => m[1]);
  const result = blocks.find(b => b.includes(marker));
  assert.ok(result, `Missing runnable example: ${file} ${marker}`);
  return result;
}

const colIndex = col => [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

const colLetter = num => {
  let out = '';
  let n = num;
  while (n) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
};

function capture() {
  const cells = new Map();
  return {
    cells,
    sheet: {
      getRange(address) {
        const m = address.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
        assert.ok(m, address);
        return {
          set formulas(rows) {
            const width = colIndex(m[3] || m[1]) - colIndex(m[1]) + 1;
            const height = +(m[4] || m[2]) - +m[2] + 1;
            assert.equal(rows.length, height, address);
            rows.forEach((row, y) => {
              assert.equal(row.length, width, address);
              row.forEach((formula, x) => {
                cells.set(`${colLetter(colIndex(m[1]) + x)}${+m[2] + y}`, formula);
              });
            });
          }
        };
      }
    }
  };
}

function run(code, extra = {}) {
  const cap = capture();
  vm.runInNewContext(code, {
    sheet: cap.sheet,
    includePriorYear: true,
    includeTextHelpers: false,
    ...extra
  });
  return cap.cells;
}

function evaluateDate(formula, inputs) {
  let text = formula.slice(1);
  for (const [cell, value] of Object.entries(inputs)) {
    text = text.replaceAll(cell, String(value));
  }
  return vm.runInNewContext(text, { DATE: (y, m, d) => new Date(Date.UTC(y, m - 1, d)) });
}

const iso = date => date.toISOString().slice(0, 10);

test('all fiscal starts generate twelve consecutive months, including leap years', () => {
  const cells = run(block('_conventions.md', 'const months'));
  for (const year of [2023, 2024, 2025]) {
    for (let start = 1; start <= 12; start++) {
      for (let monthOffset = 0; monthOffset < 12; monthOffset++) {
        for (const [row, fyYear] of [[3, year], [4, year - 2]]) {
          const actual = evaluateDate(cells.get(`${colLetter(4 + monthOffset)}${row}`), {
            '$B$2': year,
            '$B$11': year - 2,
            '$B$9': start
          });
          assert.equal(iso(actual), iso(new Date(Date.UTC(fyYear, start - 1 + monthOffset, 1))));
        }
      }
    }
  }
});

test('quarter boundaries partition the same fiscal year without gaps or overlaps', () => {
  const cells = run(block('_conventions.md', 'const quarterStarts'));
  for (let start = 1; start <= 12; start++) {
    for (let quarter = 0; quarter < 4; quarter++) {
      for (const [startRow, endRow, year] of [[8, 9, 2025], [10, 11, 2022]]) {
        const inputs = { '$B$2': 2025, '$B$11': 2022, '$B$9': start };
        assert.equal(
          iso(evaluateDate(cells.get(`${colLetter(4 + quarter)}${startRow}`), inputs)),
          iso(new Date(Date.UTC(year, start - 1 + 3 * quarter, 1)))
        );
        assert.equal(
          iso(evaluateDate(cells.get(`${colLetter(4 + quarter)}${endRow}`), inputs)),
          iso(new Date(Date.UTC(year, start + 1 + 3 * quarter, 1)))
        );
      }
    }
  }
});

test('summary whole-fill covers every revenue and expense month with shared scope', () => {
  const helpers = run(block('_conventions.md', 'const months'));
  const cells = run(block('templates-income-statement.md', 'const liveRows'));
  for (const row of [31, 32, 35, 38, 41]) {
    for (let monthOffset = 0; monthOffset < 12; monthOffset++) {
      const formula = cells.get(`${colLetter(monthOffset + 3)}${row}`);
      assert.ok(formula, `Missing ${colLetter(monthOffset + 3)}${row}`);
      assert.ok(formula.includes('$B$3,$B$4,$B$5,$B$6,$B$8'));
      const helperCell = `${colLetter(monthOffset + 4)}3`;
      assert.ok(helpers.has(helperCell));
      assert.ok(formula.includes(`$${colLetter(monthOffset + 4)}$3,$${colLetter(monthOffset + 4)}$3`));
    }
  }
  for (const addr of helpers.keys()) {
    assert.ok(!cells.has(addr), `Helper overwritten: ${addr}`);
  }
});

test('summary arithmetic includes other income once and subtracts other expense', () => {
  const cells = run(block('templates-income-statement.md', 'const liveRows'));
  const values = { C31: 100, C32: 7, C35: 30, C38: 20, C41: 5 };
  for (const row of [33, 36, 39, 42]) {
    const expr = cells.get(`C${row}`).slice(1).replace(/[A-Z]+\d+/g, ref => {
      assert.ok(ref in values);
      return String(values[ref]);
    });
    values[`C${row}`] = vm.runInNewContext(expr);
  }
  assert.equal(values.C36, 70);
  assert.equal(values.C39, 50);
  assert.equal(values.C42, 52);
});

test('budget column maps contain no overlap and reserve all periods before FY', () => {
  for (const quarterly of [false, true]) {
    const code = block('templates-budget.md', 'const colLetter');
    const blocks = vm.runInNewContext(`${code}\nblocks`, { isQuarterly: quarterly });
    assert.equal(blocks.length, quarterly ? 5 : 13);
    const cols = blocks.flatMap(b => Object.values(b));
    assert.equal(new Set(cols).size, cols.length);
    assert.equal(blocks.at(-1).actual, quarterly ? 'S' : 'AY');
    assert.equal(blocks.at(-1).percent, quarterly ? 'V' : 'BB');
    assert.equal(colIndex(blocks.at(-1).actual), 3 + (quarterly ? 4 : 12) * 4);
  }
});

test('budget calls use quarter range helpers with account, book and category slots intact', () => {
  const code = block('templates-budget.md', 'const budgetFormula');
  for (let quarter = 0; quarter < 4; quarter++) {
    const formula = vm.runInNewContext(`${code}\nbudgetFormula(37,${quarter})`);
    const calls = [...formula.matchAll(/XAVI\.BUDGET\(([^)]+)\)/g)];
    assert.equal(calls.length, 1);
    const args = calls[0][1].split(',');
    assert.equal(args.length, 9);
    assert.equal(args[0], '$A37');
    assert.equal(args[1], `$${colLetter(4 + quarter)}$8`);
    assert.equal(args[2], `$${colLetter(4 + quarter)}$9`);
    assert.equal(args.slice(3).join(','), '$B$3,$B$4,$B$5,$B$6,$B$8,$B$7');
  }
});

test('as-of fiscal start never lies after as-of or more than eleven months before it', () => {
  const e14Match = read('_conventions.md').match(/\| E14 \|[^\n]+`(=[^`]+)`/);
  assert.ok(e14Match, 'Missing E14 formula in _conventions.md');
  const formula = e14Match[1];
  for (const year of [2024, 2025]) {
    for (let month = 1; month <= 12; month++) {
      for (let start = 1; start <= 12; start++) {
        const expr = formula.slice(1).replaceAll('$B$12', 'asOf').replaceAll('$B$9', 'start');
        const date = vm.runInNewContext(expr, {
          asOf: new Date(Date.UTC(year, month - 1, 1)),
          start,
          YEAR: d => d.getUTCFullYear(),
          MONTH: d => d.getUTCMonth() + 1,
          IF: (cond, a, b) => (cond ? a : b),
          DATE: (y, m, d) => new Date(Date.UTC(y, m - 1, d))
        });
        const delta = (year - date.getUTCFullYear()) * 12 + month - 1 - date.getUTCMonth();
        assert.ok(delta >= 0 && delta < 12);
        assert.equal(date.getUTCMonth() + 1, start);
      }
    }
  }
});

test('balance-sheet includes UnbilledRec and equity formulas match per-formula argument order', () => {
  const bs = read('templates-balance-sheet.md');
  assert.ok(bs.includes('| 33 | Unbilled receivables | UnbilledRec |'));
  assert.ok(bs.includes('| 36 | Total current assets | SUM(C31:C35) |'));
  assert.ok(bs.includes('| 58 | Total equity | SUM(C54:C57) |'));
  assert.ok(bs.includes('| 62 | Balance check | C42-C60 |'));
  const lines = bs.split('\n').filter(line => /^C5[4-7]: =/.test(line));
  assert.equal(lines.length, 4);
  assert.ok(lines[0].includes('XAVI.TYPEBALANCE("Equity",,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)'));
  assert.ok(lines[0].includes('XAVI.BALANCE($B$10,,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)'));
  assert.equal(lines[1], 'C55: =XAVI.RETAINEDEARNINGS($E$13,$B$3,$B$8,$B$6,$B$4,$B$5)');
  assert.equal(lines[2], 'C56: =XAVI.NETINCOME($E$14,$E$13,$B$3,$B$8,$B$6,$B$4,$B$5)');
  assert.equal(lines[3], 'C57: =XAVI.CTA($E$13,$B$3,$B$8)');
});

const FORMULA_SPECS = {
  NETINCOME: {
    signature: 'fromPeriod,toPeriod,[subsidiary],[accountingBook],[class],[department],[location],[customSegment],[fields]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 7 && args.length <= 9, `${name}: NETINCOME arg count ${args.length}`);
      const expectedSub = name === 'templates-dashboard.md' && normalized[2] === 'C30' ? 'C30' : 'B3';
      assert.equal(normalized.slice(2, 7).join(','), `${expectedSub},B8,B6,B4,B5`, `${name}: ${raw}`);
    }
  },
  RETAINEDEARNINGS: {
    signature: 'period,[subsidiary],[accountingBook],[class],[department],[location],[customSegment],[fields]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 6 && args.length <= 8, `${name}: RETAINEDEARNINGS arg count ${args.length}`);
      assert.equal(normalized.slice(1, 6).join(','), 'B3,B8,B6,B4,B5', `${name}: ${raw}`);
    }
  },
  CTA: {
    signature: 'period,[subsidiary],[accountingBook]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 1 && args.length <= 3, `${name}: CTA arg count ${args.length}`);
      if (args.length >= 2) assert.equal(normalized[1], 'B3', `${name}: ${raw}`);
      if (args.length === 3) assert.equal(normalized[2], 'B8', `${name}: ${raw}`);
    }
  },
  BUDGET: {
    signature: 'account,fromPeriod,toPeriod,[subsidiary],[department],[location],[class],[accountingBook],[budgetCategory]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.equal(args.length, 9, `${name}: BUDGET arg count ${args.length}`);
      assert.equal(normalized.slice(3, 9).join(','), 'B3,B4,B5,B6,B8,B7', `${name}: ${raw}`);
    }
  },
  AGING: {
    signature: 'type,entity,bucket,[asOfDate],[ageAsOf],[agingBasis],[subsidiary],[department],[location],[class],[accountingBook],[customSegment],[fields]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 11 && args.length <= 13, `${name}: AGING arg count ${args.length}`);
      const expectedSub = name === 'templates-aging.md' && (normalized[6] === 'C31' || normalized[6] === '{subRef}')
        ? normalized[6]
        : 'B3';
      assert.equal(normalized.slice(6, 11).join(','), `${expectedSub},B4,B5,B6,B8`, `${name}: ${raw}`);
    }
  },
  TYPEBALANCE: {
    signature: 'accountType,fromPeriod,toPeriod,[subsidiary],[department],[location],[class],[accountingBook],[useSpecialAccount],[customSegment],[fields]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 8 && args.length <= 11, `${name}: TYPEBALANCE arg count ${args.length}`);
      const expectedSub = name === 'templates-dashboard.md' && normalized[3] === 'C30' ? 'C30' : 'B3';
      assert.equal(normalized.slice(3, 8).join(','), `${expectedSub},B4,B5,B6,B8`, `${name}: ${raw}`);
    }
  },
  BALANCE: {
    signature: 'account,fromPeriod,toPeriod,[subsidiary],[department],[location],[class],[accountingBook],[customSegment],[fields]',
    minCalls: 1,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 8 && args.length <= 10, `${name}: BALANCE arg count ${args.length}`);
      assert.equal(normalized.slice(3, 8).join(','), 'B3,B4,B5,B6,B8', `${name}: ${raw}`);
    }
  },
  BALANCECURRENCY: {
    signature: 'account,fromPeriod,toPeriod,[subsidiary],[currency],[department],[location],[class],[accountingBook],[customSegment],[fields]',
    minCalls: 0,
    checkCall: (name, args, normalized, raw) => {
      assert.ok(args.length >= 9 && args.length <= 11, `${name}: BALANCECURRENCY arg count ${args.length}`);
      assert.equal(normalized[3], 'B3', `${name}: ${raw}`);
      assert.equal(normalized.slice(5, 9).join(','), 'B4,B5,B6,B8', `${name}: ${raw}`);
    }
  }
};

test('every formula call and signature across references matches v1.13 argument order', () => {
  const refDir = path.join(root, 'references');
  const files = fs.readdirSync(refDir).filter(file => file.endsWith('.md'));
  const formulaNames = Object.keys(FORMULA_SPECS);
  const formulaCounts = Object.fromEntries(formulaNames.map(fn => [fn, 0]));
  const signatureCounts = Object.fromEntries(formulaNames.map(fn => [fn, 0]));
  const callPattern = new RegExp(`(=[-+]?|(?<=\\))[-+])?XAVI\\.(${formulaNames.join('|')})\\(([^)]+)\\)`, 'g');
  let negatedOrCompoundCalls = 0;

  for (const name of files) {
    const text = read(name);
    for (const match of text.matchAll(callPattern)) {
      const prefix = match[1];
      const fn = match[2];
      const spec = FORMULA_SPECS[fn];
      const args = match[3].split(',').map(arg => arg.trim());
      if (!prefix) {
        if (name === 'formulas.md' && args[0] === spec.signature.split(',')[0]) {
          signatureCounts[fn]++;
          assert.equal(args.join(','), spec.signature, `${name}: ${match[0]}`);
        }
        continue;
      }
      if (prefix !== '=') negatedOrCompoundCalls++;
      const normalized = args.map(arg => arg.replaceAll('$', ''));
      formulaCounts[fn]++;
      spec.checkCall(name, args, normalized, match[0]);
    }
  }
  for (const [fn, spec] of Object.entries(FORMULA_SPECS)) {
    assert.ok(formulaCounts[fn] >= spec.minCalls, `Expected >= ${spec.minCalls} XAVI.${fn} call(s) across references`);
    assert.equal(signatureCounts[fn], 1, `Expected 1 XAVI.${fn} signature in formulas.md`);
  }
  assert.ok(negatedOrCompoundCalls >= 2, `Expected negated/compound calls (cashflow & BS) to be swept, got ${negatedOrCompoundCalls}`);
  assert.ok(
    read('formulas.md').includes('=XAVI.TYPEBALANCE("AcctRec",,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)'),
    'formulas.md AcctRec example must use ending-balance form (,,$E$13)'
  );
});

test('aging template covers subsidiary scope, numeric internal IDs, Excel-serial E14/E16, and standard buckets', () => {
  const agingDoc = read('templates-aging.md');
  const agingNormalized = normalizeWs(agingDoc);
  const formulasNormalized = normalizeWs(read('formulas.md'));
  const queriesNormalized = normalizeWs(read('queries-and-searches.md'));
  const convNormalized = normalizeWs(read('_conventions.md'));
  const readmeNormalized = normalizeWs(read('readme-worksheet.md'));

  assert.ok(agingNormalized.includes('numeric internal IDs (`customer.id` for AR or `vendor.id` for AP)'));
  assert.ok(agingNormalized.includes('never pass NetSuite\'s free-text `entityid`'));
  assert.ok(formulasNormalized.includes('numeric internal ID (`customer.id` for AR or `vendor.id` for AP'));
  assert.ok(formulasNormalized.includes('`asOfDate` and `ageAsOf` each accept strict zero-padded `YYYY-MM-DD`, an Excel date serial, or `"today"`'));
  assert.ok(formulasNormalized.includes('`"XAVI_NULL"` matches unassigned aging entities in `1.13+`'));
  assert.ok(queriesNormalized.includes('SELECT id, entityid, companyname FROM customer'));
  assert.ok(agingNormalized.includes('strict zero-padded `YYYY-MM-DD`'));
  assert.ok(convNormalized.includes('strict zero-padded `YYYY-MM-DD`'));
  assert.ok(agingNormalized.includes('Subsidiary & currency scope'));
  assert.ok(agingNormalized.includes('`Parent (Consolidated)`'));
  assert.ok(agingNormalized.includes('consolidated exchange rates'));
  assert.ok(agingNormalized.includes('Multi-subsidiary entity layout'));
  assert.ok(agingNormalized.includes('subtotal **per currency**'));
  assert.ok(agingNormalized.includes('SUM(C..G)'));
  assert.ok(agingNormalized.includes('SUM(D..H)'));
  assert.ok(agingNormalized.includes('GL cross-check'));
  assert.ok(agingNormalized.includes('`yyyy-mm-dd` date-formatted formula'));
  assert.ok(readmeNormalized.includes('subsidiary/currency scope'));
  assert.ok(readmeNormalized.includes('`ageAsOf` setting (`E14`'));

  assert.ok(agingNormalized.includes('format as `@` text before writing via `.values`): `today`'));
  assert.ok(agingNormalized.includes('Whenever the user specifies a historical `B12` date, explicitly ask'));
  assert.ok(agingDoc.includes('=XAVI.TYPEBALANCE("AcctRec",,$E$16,$B$3,$B$4,$B$5,$B$6,$B$8)'));

  const evalB12Formula = (formula, b12) => {
    const expr = formula.slice(1)
      .replaceAll('$B$12', 'b12')
      .replaceAll('=', '===');
    return vm.runInNewContext(expr, {
      b12,
      TODAY: () => toExcelSerial(2026, 12, 28),
      IF: (cond, a, b) => (cond ? a : b),
      OR: (...vals) => vals.some(Boolean),
      LOWER: v => String(v).toLowerCase(),
      ISNUMBER: v => typeof v === 'number' && Number.isFinite(v),
      YEAR: serial => fromExcelSerial(serial).getUTCFullYear(),
      MONTH: serial => fromExcelSerial(serial).getUTCMonth() + 1,
      DATE: (y, m, d) => toExcelSerial(y, m, d),
      LEFT: (s, n) => String(s).slice(0, n),
      MID: (s, start, len) => String(s).slice(start - 1, start - 1 + len),
      VALUE: s => Number(s)
    });
  };

  const serial2026_03_05 = toExcelSerial(2026, 3, 5);
  const serial2026_03_15 = toExcelSerial(2026, 3, 15);
  const serial2026_11_28 = toExcelSerial(2026, 11, 28);

  const e14HistMatch = agingDoc.match(/Historical bucket measurement[^\n]*?: `(=[^`]+)`/);
  assert.ok(e14HistMatch, 'Missing historical E14 formula in templates-aging.md');
  assert.equal(evalB12Formula(e14HistMatch[1], ''), 'today');
  assert.equal(evalB12Formula(e14HistMatch[1], 'today'), 'today');
  // normalizeDateFilter handles "TODAY" case-insensitively, so passing $B$12 through works directly.
  assert.equal(evalB12Formula(e14HistMatch[1], 'TODAY'), 'TODAY');
  assert.equal(evalB12Formula(e14HistMatch[1], serial2026_03_05), serial2026_03_05);
  assert.equal(evalB12Formula(e14HistMatch[1], serial2026_11_28), serial2026_11_28);
  assert.equal(evalB12Formula(e14HistMatch[1], '2026-04-30'), '2026-04-30');

  const e16Match = agingDoc.match(/`E16` \(formula\): `(=[^`]+)`/);
  assert.ok(e16Match, 'Missing E16 recon period formula in templates-aging.md');
  assert.equal(iso(fromExcelSerial(evalB12Formula(e16Match[1], ''))), '2026-12-01');
  assert.equal(iso(fromExcelSerial(evalB12Formula(e16Match[1], 'today'))), '2026-12-01');
  assert.equal(iso(fromExcelSerial(evalB12Formula(e16Match[1], 'TODAY'))), '2026-12-01');
  assert.equal(iso(fromExcelSerial(evalB12Formula(e16Match[1], serial2026_03_15))), '2026-03-01');
  assert.equal(iso(fromExcelSerial(evalB12Formula(e16Match[1], '2026-03-15'))), '2026-03-01');

  const agingBlock = block('templates-aging.md', 'const agingBuckets');
  const expectedBuckets = ['current', '1-30', '31-60', '61-90', '90+', 'total'];

  for (const { multiSubsidiary, startCol, untouchedCell, untouchedMsg, expectedSub } of [
    {
      multiSubsidiary: false,
      startCol: 3,
      untouchedCell: 'I31',
      untouchedMsg: 'Single-subsidiary mode must write C31:H31 only',
      expectedSub: '$B$3'
    },
    {
      multiSubsidiary: true,
      startCol: 4,
      untouchedCell: 'C31',
      untouchedMsg: 'Multi-subsidiary mode must preserve column C for Subsidiary',
      expectedSub: '$C31'
    }
  ]) {
    const cells = run(agingBlock, { multiSubsidiary });
    assert.equal(cells.has(untouchedCell), false, untouchedMsg);
    expectedBuckets.forEach((bucket, i) => {
      const cell = `${colLetter(startCol + i)}31`;
      const formula = cells.get(cell);
      assert.ok(formula, `Missing ${cell} (multiSubsidiary=${multiSubsidiary})`);
      const match = formula.match(/^=XAVI\.AGING\(([^)]+)\)$/);
      assert.ok(match, formula);
      const args = match[1].split(',');
      assert.equal(args.length, 11);
      assert.equal(args[0], '"AR"');
      assert.equal(args[1], '$A31');
      assert.equal(args[2], `"${bucket}"`);
      assert.equal(args.slice(3, 6).join(','), '$E$13,$E$14,$E$15');
      assert.equal(args.slice(6).join(','), `${expectedSub},$B$4,$B$5,$B$6,$B$8`);
    });
  }
});

test('range table reserves A2:B14 (including B13/B14) and G13:H16', () => {
  const conv = read('_conventions.md');
  assert.ok(conv.includes('| A2:B14 |'));
  assert.ok(conv.includes('`B13` = custom segments filter'));
  assert.ok(conv.includes('`B14` = NetSuite fields filter'));
  assert.ok(conv.includes('| G13:H16 |'));
});

test('cash flow uses ranged balance-sheet movement calls and includes UnbilledRec', () => {
  const cf = read('templates-cashflow.md');
  assert.ok(cf.includes('`UnbilledRec`'));
  assert.ok(cf.includes('| 41 | Operating cash draft = `SUM(C31:C40)` |'));
  assert.ok(cf.includes('| 52 | Explained net cash change = `C41+C45+C49+C51` |'));
  assert.ok(cf.includes('| 57 | Unreconciled difference = `C56-C55` |'));
  assert.ok(cf.includes('=-XAVI.TYPEBALANCE("AcctRec",$E$14,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)'));
  assert.ok(cf.includes('=XAVI.TYPEBALANCE("AcctPay",$E$14,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)'));
  assert.ok(cf.includes('=XAVI.NETINCOME($E$14,$E$13,$B$3,$B$8,$B$6,$B$4,$B$5)'));
});

test('every packaged local Markdown link resolves', () => {
  for (const file of fs.readdirSync(root, { recursive: true }).filter(name => name.endsWith('.md'))) {
    const source = path.join(root, file);
    const text = fs.readFileSync(source, 'utf8');
    for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(https?:|#)/.test(match[1])) continue;
      assert.ok(
        fs.existsSync(path.resolve(path.dirname(source), match[1].split('#')[0])),
        `${file}: ${match[1]}`
      );
    }
  }
});

test('single-year examples do not write comparison or optional text helpers by default', () => {
  const monthly = run(block('_conventions.md', 'const months'), { includePriorYear: false });
  const monthlyWithText = run(block('_conventions.md', 'const months'), {
    includePriorYear: false,
    includeTextHelpers: true
  });
  const quarters = run(block('_conventions.md', 'const quarterStarts'), { includePriorYear: false });
  assert.equal(monthly.has('D4'), false);
  assert.equal(monthly.has('D5'), false);
  assert.equal(monthly.has('D6'), false);
  assert.equal(monthlyWithText.has('D5'), true);
  assert.equal(monthlyWithText.has('D6'), false);
  assert.equal(quarters.has('D10'), false);
  assert.equal(quarters.has('D11'), false);
  assert.ok(monthly.has('D3'));
  assert.ok(quarters.has('D8'));
});

test('SKILL.md v1.0.2 repair flow loads formulas.md, maps legacy slots by label, catches filterless equity, and guards rebuilds', () => {
  const skill = readSkill();
  const sectionMatch = skill.match(/## Repair reports built by v1\.0\.2\r?\n([\s\S]*?)(?=\r?\n## |$)/);
  assert.ok(sectionMatch, 'Missing ## Repair reports built by v1.0.2 section in SKILL.md');
  const repair = normalizeWs(sectionMatch[1]);

  assert.ok(repair.includes('load [formula reference](references/formulas.md)'));
  assert.ok(repair.includes('`XAVI.NETINCOME` or `XAVI.RETAINEDEARNINGS`'));
  assert.ok(repair.includes('4-arg `NETINCOME` or 3-arg `RETAINEDEARNINGS`'));
  assert.ok(repair.includes('ask the user when unclear'));
  assert.ok(repair.includes('`XAVI.CTA` passing more than 3 arguments'));
  assert.ok(repair.includes('`XAVI.BUDGET` passing the budget category in the accounting-book slot'));
  assert.ok(repair.includes('Filterless `XAVI.NETINCOME`, `XAVI.RETAINEDEARNINGS`, or `XAVI.CTA`'));
  assert.ok(repair.includes('Map legacy arguments by meaning (column-A label), never by cell address'));
  assert.ok(repair.includes('NETINCOME(from,to,sub,,class,dept,loc)'));
  assert.ok(repair.includes('RETAINEDEARNINGS(period,sub,,class,dept,loc)'));
  assert.ok(repair.includes('CTA(period,sub,bookOrBlank)'));
  assert.ok(repair.includes('BUDGET(acct,from,to,sub,dept,loc,class,,cat)'));
  assert.ok(repair.includes('validate one representative repaired formula before bulk'));
  assert.ok(repair.includes('non-January fiscal-year start helper errors'));
  assert.ok(repair.includes('Balance Sheet (`FY Start`'));
  assert.ok(repair.includes('Dashboard (`YTD From`'));
  assert.ok(repair.includes('Quarterly YoY'));
  assert.ok(repair.includes('MOD($B$9'));
  assert.ok(repair.includes('"OthIncome"'));
  assert.ok(repair.includes('"DeferRev"'));
  assert.ok(repair.includes('located by label and formula'));
  assert.ok(repair.includes('**ask before changing anything**'));
  assert.ok(repair.includes('Never rewrite silently'));
  assert.ok(repair.includes('do **not** patch those logic issues in place'));
});

test('rules.md Refresh All period guidance matches v1.13 formula reader', () => {
  const rulesText = normalizeWs(read('rules.md'));
  assert.equal(
    rulesText.includes('XAVI resolves `DATE`, `DAY`, `EDATE`, `EOMONTH`, `MONTH`, `TEXT`, and `YEAR`'),
    false,
    'rules.md must not claim Refresh All resolves all seven inline date functions'
  );
  assert.ok(rulesText.includes('`DATE(YEAR(<cell>),1,1)`'));
  assert.ok(rulesText.includes('literal-plus-cell `&` concatenation'));
  assert.ok(rulesText.includes('`EOMONTH($B$12,0)`'));
  assert.ok(rulesText.includes('skipped on Refresh All'));
});

test('budget category/B13-B14 guards, self-contained subsidiary comparison, and CTA caveat parity hold', () => {
  const budget = normalizeWs(read('templates-budget.md'));
  assert.ok(budget.includes('budget category (when using NetSuite budgets — never hardcode `"Legacy"`)'));
  assert.ok(budget.includes('Leaving `B7` blank or passing `"All Categories"` **sums every NetSuite budget category**'));
  assert.ok(budget.includes('check `B13` (Custom Segments) and `B14` (Fields) before filling variance'));
  assert.ok(budget.includes('"Budget not filtered by custom segments/fields"'));

  const dashboard = read('templates-dashboard.md');
  assert.equal(
    dashboard.includes('templates-income-statement.md'),
    false,
    'templates-dashboard.md must stay self-contained within the 1-template load rule'
  );
  assert.ok(dashboard.includes('=XAVI.NETINCOME($D$3,$O$3,C$30,$B$8,$B$6,$B$4,$B$5)'));

  const ctaCaveat = '"CTA is not filtered by department, location, class, custom segments, or fields"';
  for (const name of ['rules.md', 'formulas.md', 'templates-balance-sheet.md']) {
    const text = normalizeWs(read(name));
    assert.ok(text.includes(ctaCaveat), `${name} missing updated CTA caveat`);
  }
  const skill = normalizeWs(readSkill());
  assert.ok(skill.includes(ctaCaveat), 'SKILL.md missing updated CTA caveat');
  const readmeGuide = normalizeWs(read('readme-worksheet.md'));
  assert.ok(readmeGuide.includes('department/location/class/custom segments/fields filter caveat'));
});

test('dimension filters document multi-value, combined XAVI_NULL, non-OneWorld defaults, and 1.14+ prerequisite', () => {
  const skillText = normalizeWs(readSkill());
  const conv = read('_conventions.md');
  const formulas = read('formulas.md');
  const agingText = normalizeWs(read('templates-aging.md'));
  const scenariosText = normalizeWs(fs.readFileSync(path.join(__dirname, 'agent-scenarios.md'), 'utf8'));
  const formulasText = normalizeWs(formulas);

  assert.ok(skillText.includes('XAVI add-in 1.14 or later'), 'SKILL.md missing 1.14+ prerequisite');
  assert.ok(formulasText.includes('XAVI add-in 1.14 or later'), 'formulas.md missing 1.14+ prerequisite');
  assert.ok(agingText.includes('XAVI add-in 1.14 or later'), 'templates-aging.md missing 1.14+ prerequisite');
  assert.ok(agingText.includes('`1.13+` for `XAVI.AGING` alone'), 'templates-aging.md missing 1.13+ AGING qualifier');
  assert.ok(scenariosText.includes('**1.14 or later**'), 'tests/agent-scenarios.md missing 1.14+ prerequisite');

  const convFilters = conv.match(/Dimension filters \(`B4:B6`\)[\s\S]*?(?=\r?\n\r?\n|\r?\n## |$)/);
  assert.ok(convFilters, 'Missing Dimension filters section in _conventions.md');
  const formulaFilters = formulas.match(/- \*\*Dimension filters \(`B4:B6`\):\*\*[\s\S]*?(?=\r?\n- \*\*|\r?\n\r?\n|\r?\n## |$)/);
  assert.ok(formulaFilters, 'Missing Dimension filters bullet in formulas.md');

  const convFiltersText = normalizeWs(convFilters[0]);
  const formulaFiltersText = normalizeWs(formulaFilters[0]);

  for (const [file, section] of [
    ['_conventions.md', convFiltersText],
    ['formulas.md', formulaFiltersText]
  ]) {
    assert.ok(section.includes('Sales, Marketing'), `${file} missing multi-value filter example`);
    assert.ok(section.includes('Sales, XAVI_NULL'), `${file} missing combined XAVI_NULL example`);
    assert.ok(section.includes('`None` in the Filters pane'), `${file} missing None Filters-pane label`);
    assert.ok(section.includes('\\,'), `${file} missing escaped-comma syntax`);
    assert.ok(section.includes('(Consolidated)'), `${file} missing (Consolidated) syntax`);
    assert.ok(section.includes('per value'), `${file} missing per-value Consolidated rule`);
  }

  assert.ok(formulaFiltersText.includes('10, 20'), 'formulas.md missing multi-ID filter example');
  assert.ok(formulaFiltersText.includes('report filter cells'), 'formulas.md missing report filter cells support');
  assert.ok(formulaFiltersText.includes('OR-match'), 'formulas.md missing within-dimension OR-match rule');
  assert.ok(formulaFiltersText.includes('AND-match'), 'formulas.md missing cross-dimension AND-match rule');

  const dimensionFilteredFormulas = Object.keys(FORMULA_SPECS).filter(fn => fn !== 'CTA');
  for (const fn of dimensionFilteredFormulas) {
    assert.ok(formulaFiltersText.includes(`\`${fn}\``), `Missing ${fn} in Dimension filters bullet`);
  }
  assert.equal(
    formulaFiltersText.includes('`CTA`'),
    false,
    'CTA does not accept B4:B6 dimension filters and must not appear in Dimension filters bullet'
  );
  assert.ok(
    formulaFiltersText.includes('Drill Down (on `BALANCE`, `BALANCECURRENCY`, and `TYPEBALANCE` only — not `AGING`)'),
    'Drill Down qualifier missing from Dimension filters bullet'
  );

  assert.ok(formulasText.includes('"Company"'), 'formulas.md missing non-OneWorld Subsidiary default');
  assert.ok(formulasText.includes('"Primary Accounting Book"'), 'formulas.md missing non-OneWorld Book default');
  assert.ok(
    formulasText.includes('"XAVI: Currency conversion isn\'t available for this account. Leave Currency blank."'),
    'formulas.md missing non-OneWorld BALANCECURRENCY #N/A message'
  );

  const naRow = formulas.match(/^\| `#N\/A` \|[^\r\n]+$/m);
  assert.ok(naRow, 'Missing #N/A row in formulas.md troubleshooting table');
  const naRowText = normalizeWs(naRow[0]);
  assert.ok(naRowText.includes('`1.14+`'), '#N/A row missing 1.14+ version check');
  assert.ok(naRowText.includes('unrecognized dimension filter values'), '#N/A row missing unrecognized dimension filter guidance');
  assert.ok(naRowText.includes('`BALANCECURRENCY`'), '#N/A row missing BALANCECURRENCY mention');
  assert.ok(naRowText.includes('leave currency blank'), '#N/A row missing leave currency blank guidance');
});
