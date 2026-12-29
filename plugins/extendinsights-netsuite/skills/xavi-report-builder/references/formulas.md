# XAVI formula reference

Requires **XAVI add-in 1.14 or later** (check the bottom of the left Main Menu drawer
in the XAVI task pane: `version: v1.14`). All formulas pull from the user's connected
NetSuite account. This is a bundled reference, not a runtime API schema. If the
installed add-in disagrees, inspect its function help or an existing working formula
and verify a representative cell before proceeding. Report a mismatch; do not invent
a signature.

## Signatures

Arguments are positional. Filter order is **not** identical across formulas — notably
`NETINCOME` and `RETAINEDEARNINGS` take `accountingBook` before `class`, `department`,
and `location`, and `CTA` takes three arguments only.

```text
XAVI.BALANCE(account, fromPeriod, toPeriod, [subsidiary], [department], [location], [class], [accountingBook], [customSegment], [fields])
XAVI.BALANCECURRENCY(account, fromPeriod, toPeriod, [subsidiary], [currency], [department], [location], [class], [accountingBook], [customSegment], [fields])
XAVI.TYPEBALANCE(accountType, fromPeriod, toPeriod, [subsidiary], [department], [location], [class], [accountingBook], [useSpecialAccount], [customSegment], [fields])
XAVI.BUDGET(account, fromPeriod, toPeriod, [subsidiary], [department], [location], [class], [accountingBook], [budgetCategory])
XAVI.NETINCOME(fromPeriod, toPeriod, [subsidiary], [accountingBook], [class], [department], [location], [customSegment], [fields])
XAVI.RETAINEDEARNINGS(period, [subsidiary], [accountingBook], [class], [department], [location], [customSegment], [fields])
XAVI.CTA(period, [subsidiary], [accountingBook])
XAVI.AGING(type, entity, bucket, [asOfDate], [ageAsOf], [agingBasis], [subsidiary], [department], [location], [class], [accountingBook], [customSegment], [fields])
XAVI.NAME(accountNumber)
XAVI.TYPE(accountNumber)
XAVI.PARENT(accountNumber)
```

Examples using the shared input/helper layout (standard templates omit `$B$13,$B$14`
unless Custom Segments or Fields filtering was requested):

```excel
=XAVI.TYPEBALANCE("Income",$D$3,$D$3,$B$3,$B$4,$B$5,$B$6,$B$8)
=XAVI.TYPEBALANCE("Bank",,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)
=XAVI.TYPEBALANCE("AcctRec",,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8)
=XAVI.TYPEBALANCE("UndepFunds",,$E$13,$B$3,$B$4,$B$5,$B$6,$B$8,TRUE)
=XAVI.BALANCE($A31,$D$3,$D$3,$B$3,$B$4,$B$5,$B$6,$B$8)
=XAVI.BUDGET($A31,$D$8,$D$9,$B$3,$B$4,$B$5,$B$6,$B$8,$B$7)
=XAVI.NETINCOME($E$14,$E$13,$B$3,$B$8,$B$6,$B$4,$B$5)
=XAVI.RETAINEDEARNINGS($E$13,$B$3,$B$8,$B$6,$B$4,$B$5)
=XAVI.CTA($E$13,$B$3,$B$8)
=XAVI.AGING("AR",$A31,"1-30",$E$13,,"dueDate",$B$3,$B$4,$B$5,$B$6,$B$8)
=XAVI.NAME($A31)
```

### Formula-specific notes

- **Subsidiary (`B3`) & Accounting book (`B8`):** `B8` is optional; leave empty to
  default to the Primary Book. Base-book and non-OneWorld accounts are handled
  automatically (including custom roles without Subsidiaries or Multi-Book access,
  which default Subsidiary to `"Company"` and Accounting Book to
  `"Primary Accounting Book"`).
- **Budget category (`B7`):** Used by `XAVI.BUDGET` (arg 9). Leaving `B7` blank or
  passing `"All Categories"` omits the category filter and **sums every NetSuite
  budget category** — confirm the user's target category for NetSuite budgets and use
  blank / `"All Categories"` only when they explicitly request all categories.
- **Dimension filters (`B4:B6`):** Accept a single name or ID, or multiple
  comma-separated values (e.g. `Sales, Marketing` or `10, 20`; escape a literal
  comma inside a name as `\,`). Append ` (Consolidated)` per value (after each parent
  name) to include its children. Use `XAVI_NULL` (`None` in the Filters pane) alone
  or combined with other values (e.g. `Sales, XAVI_NULL`) for transactions with no
  value in that dimension. Supported across `BALANCE`, `BALANCECURRENCY`,
  `TYPEBALANCE`, `BUDGET`, `NETINCOME`, `RETAINEDEARNINGS`, `AGING`, report filter
  cells, and Drill Down (on `BALANCE`, `BALANCECURRENCY`, and `TYPEBALANCE` only —
  not `AGING`). Values within one dimension OR-match; filters across dimensions
  AND-match.
- **Non-OneWorld currency conversion (`BALANCECURRENCY`):** On non-OneWorld
  accounts, leave `currency` blank. Passing a non-base currency (or any currency
  with a custom role) returns `#N/A` with `"XAVI: Currency conversion isn't
  available for this account. Leave Currency blank."`
- **Custom Segments (`customSegment`, `B13`):** Penultimate argument on `BALANCE`,
  `BALANCECURRENCY`, `TYPEBALANCE`, `NETINCOME`, `RETAINEDEARNINGS`, and `AGING`
  (not supported on `BUDGET` or `CTA`). Cell text format:
  `Segment Label: Value, Value; Other Segment: Value`. Send users to the task pane
  **Custom Segments** screen to write this cell rather than hand-typing names.
- **NetSuite Fields (`fields`, `B14`):** Last argument on the same six formulas (not
  supported on `BUDGET` or `CTA`). Cell text format:
  `fieldId: value, value; otherField: value`; nested custom record fields use
  `parent/child: value`; prefix with `line.` or `header.` to disambiguate; escape a
  literal comma inside a value as `\,`. Send users to the task pane **Fields** screen
  to write this cell rather than hand-typing field IDs.
- **Per-sheet toggle for Fields & Custom Segments:** Both features are enabled per
  worksheet. Passing a `customSegment` or `fields` argument on a sheet where the
  toggle is off returns an error; omit `$B$13,$B$14` from standard templates unless
  the user asks for them.
- **Balance Sheet period activity:** On `BALANCE`, `BALANCECURRENCY`, and
  `TYPEBALANCE`, leaving `fromPeriod` empty (`,,`) returns the cumulative ending
  balance through `toPeriod`; supplying `fromPeriod` returns the period movement for
  that range (using Cash Flow FX consolidation rates).
- **NETINCOME FYTD shortcut:** Leaving `fromPeriod` empty returns fiscal year-to-date
  through `toPeriod`. Standard templates still pass the explicit `$E$14` FY-start
  helper for clarity.
- **CTA filter limit:** `XAVI.CTA` takes `(period, subsidiary, accountingBook)` only.
  Never pass department, location, class, customSegment, or fields. When any
  department, location, class, custom segments (`B13`), or fields (`B14`) filter is
  active, place a visible note beside CTA:
  `"CTA is not filtered by department, location, class, custom segments, or fields"`.
- **AGING (`XAVI.AGING`):** Available to every licensed customer. `type` is `"AR"` or
  `"AP"`; `entity` is NetSuite's numeric internal ID (`customer.id` for AR or
  `vendor.id` for AP — never NetSuite's free-text `entityid` "Customer ID"/"Vendor ID"
  or display name; `"XAVI_NULL"` matches unassigned aging entities in `1.13+`, distinct
  from `B4:B6` dimension filters); `bucket` is `"current"`, `"1-30"`, `"31-60"`,
  `"61-90"`, `"90+"` (or `"over90"`), `"total"`, or a custom day range like `"0-15"`
  or `"121+"`; `asOfDate` and `ageAsOf` each accept strict zero-padded `YYYY-MM-DD`,
  an Excel date serial, or `"today"` (both default to today; `ageAsOf` is the date
  buckets are measured from); `agingBasis` is `"dueDate"` (default, falls back to
  transaction date) or `"transactionDate"`.

## Account types

Assets: `Bank`, `AcctRec`, `UnbilledRec`, `OthCurrAsset`, `FixedAsset`, `OthAsset`,
`DeferExpense`.
Liabilities: `AcctPay`, `CredCard`, `OthCurrLiab`, `DeferRevenue`, `LongTermLiab`.
Equity: `Equity`.
P&L: `Income`, `OthIncome`, `COGS`, `Expense`, `OthExpense`.

Category totals accepted by `TYPEBALANCE`: `Asset` (`Assets`), `Liability`
(`Liabilities`), `Equity`.

Special account types (`TYPEBALANCE` with 9th argument `useSpecialAccount = TRUE`):
`InvtAsset`, `PayrollLiab`, `SalesTaxPay`, `OpeningBalEquity`, `UndepFunds`.
(Retained Earnings and CTA are **not** in this special-account list.)

Use `DeferRevenue` consistently; do not shorten it to `DeferRev`. Include
`UnbilledRec` for customers using Advanced Revenue Management. Check the COA for
additional account types before treating a summary as exhaustive. A user-defined
account number or prefix does not establish an account's type.

`RETAINEDEARNINGS` provides calculated prior-period retained earnings; reconcile its
fiscal boundary and opening balance treatment with NetSuite. The GL RE account is
part of `Equity`. Do not add both its balance and calculated RE without excluding
the GL RE account (`B10`). `CTA` is a separate dynamic equity component where
applicable; verify its inclusion against the source statement rather than adding it
twice.

## Periods and troubleshooting

Excel date serials (`DATE(...)` helper cells) are the default period format across
all reports, including Trial Balance. `BUDGET` accepts a period range (`fromPeriod`
through `toPeriod`) for quarter and year totals, but rejects a year-only string such
as `"2025"`.

For non-calendar fiscal calendars (such as 4-4-5) or renamed NetSuite periods, pass
the exact NetSuite period name directly (inspect actual names via **Bulk Add GL and
Periods**). Avoid free-form month text labels like `"Apr 2025"` on non-January
fiscal years unless verified in the user's account; Excel date serials resolve
reliably.

When `XAVI.AGING`, multi-value / `XAVI_NULL` dimension filters, `fields`,
`customSegment`, or `useSpecialAccount` error on first use, first confirm the add-in
is **1.14 or later** (see top of this file) and reload the add-in.

| Result | Response |
|---|---|
| `INVALIDACCT` / `NOTFOUND` | Check the account input and its type against COA |
| `INV_SUB_CUR` | Verify subsidiary/currency pairing; do not treat returned zero as verified |
| `TIMEOUT` | Report incomplete fetch; bounded retry after checking connectivity |
| `#BUSY!` / transient `#CALC!` | Wait within the host's execution budget, then report pending |
| `#VALUE!` | Re-enter once; if persistent, check add-in version (`1.14+`), signature arg order, input types, periods, and per-sheet Fields/Custom Segments toggle |
| `#N/A` | Hover the cell for XAVI's reason: check add-in version (`1.14+` for multi-value / `XAVI_NULL`), unrecognized dimension filter values, or `BALANCECURRENCY` currency on a non-OneWorld account (leave currency blank) |
| Slow Balance Sheet load | Run **Preload Balance Sheet** under task pane **Performance Tools** |
| Stale lookups / outdated periods or accounts | Run **Clear Local Cache** under task pane **Settings** |
| Numeric zero | Check account activity, period, budget category, and filter scope before deciding it is correct |

A workbook write or successful recalc is not reconciliation. Compare representative
figures and totals to NetSuite for the exact periods, segments, and accounting book.
