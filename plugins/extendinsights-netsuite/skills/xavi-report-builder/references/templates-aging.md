# A/R and A/P Aging

Requires **XAVI add-in 1.14 or later** (`1.13+` for `XAVI.AGING` alone; `1.14+` for
multi-value / `XAVI_NULL` dimension filters; available to every licensed customer).
Build this report directly by default; see [report-templates.md](report-templates.md)
for the optional built-in task pane alternative if the user asks for it.

## Inputs and helpers

Ask for:
- **Aging type:** `AR` (customers) or `AP` (vendors).
- **Subsidiary & currency scope:** On OneWorld accounts, each `XAVI.AGING` call
  returns one subsidiary scope in one reporting currency — either a single operating
  subsidiary in its base currency, or a `Parent (Consolidated)` subsidiary rolling up
  children translated into the parent's currency via NetSuite consolidated exchange
  rates (`BUILTIN.CONSOLIDATE`). Explicitly confirm whether to scope the whole sheet
  to one chosen subsidiary in `B3` (a single operating subsidiary or a
  `Parent (Consolidated)` parent), or use the multi-subsidiary row layout below when
  an entity has open balances across multiple subsidiaries and the user wants each
  subsidiary in its own base currency.
- **Entity list:** NetSuite's numeric internal IDs (`customer.id` for AR or
  `vendor.id` for AP) and display names, obtained from the user, an existing sheet,
  or a SuiteQL / Saved Search pull. Never invent IDs and never pass NetSuite's
  free-text `entityid` ("Customer ID" / "Vendor ID") or display name into
  `XAVI.AGING`.
- **As-of date (`B12`):** Defaults to today.
- **Optional `ageAsOf` (`E14`):** Defaults to `today` (matching NetSuite and XAVI's
  built-in Aging report). Whenever the user specifies a historical `B12` date,
  explicitly ask whether to age open balances as of `today` (NetSuite default) or as
  of `B12` (point-in-time historical snapshot), and record the chosen `E14` setting
  in the report summary/README.
- **Aging basis (`E15`) and buckets:** `dueDate` (default) or `transactionDate`;
  standard buckets (`current`, `1-30`, `31-60`, `61-90`, `90+`, `total`) or custom
  day ranges (such as `0-15`, `121+`).

Use the shared reserved layout (`A2:B14`):
- `B3:B6` = Subsidiary, Department, Location, Class; `B8` = Accounting Book (optional)
- `B12` = As-of date (Excel date serial preferred; blank defaults `E13` to `"today"`; if typed as text, use strict zero-padded `YYYY-MM-DD` such as `2026-03-05` — never unpadded `2026-3-5` — or `"today"`)
- `B13:B14` = Custom Segments / Fields (omit from formulas unless requested)
- `D13:E16` helpers:
  - `D13`: `As-of date` | `E13` (formula, `yyyy-mm-dd` date format — not `@` text, so date serials display as `YYYY-MM-DD` and `"today"` displays as text): `=IF($B$12="","today",$B$12)`
  - `D14`: `Age as of` | `E14`:
    - Default (NetSuite / built-in XAVI parity — format as `@` text before writing via `.values`): `today`
    - Historical bucket measurement (when the user chooses to age as of `B12` — `yyyy-mm-dd` date-formatted formula, not `General` or `@`, so date serials display as `YYYY-MM-DD`, `"today"` displays as text, and `E14` stays in sync if `B12` changes later; `ageAsOf` accepts Excel date serials, strict `YYYY-MM-DD`, and `"today"` directly): `=IF($B$12="","today",$B$12)`
  - `D15`: `Aging basis` | `E15` (plain text via `.values`): `dueDate` (or `transactionDate`)
  - `D16`: `Recon period` | `E16` (formula): `=IF(OR($B$12="",LOWER($B$12)="today"),DATE(YEAR(TODAY()),MONTH(TODAY()),1),IF(ISNUMBER($B$12),DATE(YEAR($B$12),MONTH($B$12),1),DATE(VALUE(LEFT($B$12,4)),VALUE(MID($B$12,6,2)),1)))`

## Layout

Headers on row 30; entity rows start on row 31. Format column `A` as `@` text before
writing numeric internal IDs.

| Column | Header | Contents |
|---|---|---|
| A | Entity ID | NetSuite numeric internal ID (`customer.id` for AR or `vendor.id` for AP — not `entityid` or name), stored as text |
| B | Name | Customer or vendor display name |
| C | Current | `XAVI.AGING(..., "current", ...)` |
| D | 1–30 | `XAVI.AGING(..., "1-30", ...)` |
| E | 31–60 | `XAVI.AGING(..., "31-60", ...)` |
| F | 61–90 | `XAVI.AGING(..., "61-90", ...)` |
| G | 90+ | `XAVI.AGING(..., "90+", ...)` |
| H | Total | `XAVI.AGING(..., "total", ...)` (or `SUM(C:G)` reconciled against `"total"`) |

Generate bucket formulas from one parameterized map (omitting args 12–13
`customSegment`/`fields` unless the user requested them):

```javascript
const agingBuckets = ['current', '1-30', '31-60', '61-90', '90+', 'total'];
const agingFormula = (type, row, bucket, subRef = '$B$3') =>
  `=XAVI.AGING("${type}",$A${row},"${bucket}",$E$13,$E$14,$E$15,${subRef},$B$4,$B$5,$B$6,$B$8)`;
if (!multiSubsidiary) {
  // Single-subsidiary mode: buckets C:H, subsidiary in $B$3
  sheet.getRange('C31:H31').formulas = [agingBuckets.map(b => agingFormula('AR', 31, b))];
} else {
  // Multi-subsidiary mode: col C = Subsidiary, buckets D:I, subsidiary in $C31
  sheet.getRange('D31:I31').formulas = [agingBuckets.map(b => agingFormula('AR', 31, b, '$C31'))];
}
```

- **Single-subsidiary Totals & Check (`C:H`):** Add a **Total** row below the last
  entity using `SUM` across `C:H`, plus a check comparing `SUM(C..G)` to `H` (`total`)
  per entity or at the grand total.

### Multi-subsidiary entity layout (optional)

When a customer or vendor has open balances in multiple subsidiaries and the user
wants each subsidiary shown in its own base currency on one sheet (rather than one
`Parent (Consolidated)` subsidiary in `B3` or separate tabs per subsidiary):
- Insert a **Subsidiary** column (column `C`, shifting buckets to `D:I`) and write
  one row per `(Entity ID, Subsidiary)` pair.
- Write buckets to `D${row}:I${row}` with `subRef = '$C' + row` (never overwrite
  column `C` with `C:H`):
  `=XAVI.AGING("AR",$A31,"current",$E$13,$E$14,$E$15,$C31,$B$4,$B$5,$B$6,$B$8)`.
- Group rows by subsidiary/currency, subtotal **per currency** across `D:I` (never
  sum mixed base currencies into one grand total), and run the bucket check on
  `SUM(D..H)` vs `I` (`total`) per entity or per currency subtotal.

## Verification and notes

Seed `C31` first (or `D31` in multi-subsidiary mode) and confirm numeric resolution
before bulk filling the entity list. If `XAVI.AGING` returns `#VALUE!` or `#NAME?`
on first use, follow the version check (`1.14+` for this skill, or `1.13+` for
`XAVI.AGING` alone) and reload step in [formulas.md](formulas.md). Note that **Drill
Down** works on `BALANCE`, `BALANCECURRENCY`, and `TYPEBALANCE` only — not `AGING`.
Tie out each subsidiary / currency subgroup against NetSuite's A/R or A/P Aging
report (or equivalent SuiteQL / Saved Search source) using the **exact same
subsidiary, currency, filters, entity coverage, and cutoff**. When the report covers
**all** open entities for a full accounting period, you can also run a **GL
cross-check** against
`=XAVI.TYPEBALANCE("AcctRec",,$E$16,$B$3,$B$4,$B$5,$B$6,$B$8)` (or `"AcctPay"` for
AP; per subsidiary in multi-subsidiary mode) via helper cell `$E$16` — never pass
`"today"`, raw ISO text, or an inline `TODAY()` expression directly into
`TYPEBALANCE` (for non-calendar NetSuite calendars, pass the matching NetSuite period
name instead). `TYPEBALANCE` alone cannot match a selected subset of entities or an
intra-month `B12` cutoff (later same-month transactions cause a normal difference).
Disclose any unincluded entities or open credits.
