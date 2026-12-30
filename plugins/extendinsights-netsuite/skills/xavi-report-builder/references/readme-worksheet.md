# README worksheet

After a build, create `README` or append a report section without overwriting existing
content. Use the null-safe append procedure in [office-js-notes.md](office-js-notes.md). If sheet creation
is unavailable, place the documentation below all report/chart ranges or deliver it
in chat when there is no workbook access.

Include:
1. Report name, target worksheet, build date, scope, and completion status.
2. Actual input addresses and meanings for this report (including `B13`/`B14` only if
   used). Copy the applicable layout, not a generic filter list.
3. Formulas actually used, their argument meanings, and how helpers supply periods.
   **Write formula examples as text**: prefix with an apostrophe (`'=XAVI...`) or
   write to a `@` text-formatted range via `.values`, never through `.formulas`.
4. How to change scope, refresh (**Refresh All** / **Refresh Selected**), **Drill
   Down** (on `BALANCE`, `BALANCECURRENCY`, `TYPEBALANCE` cells), share a values-only
   copy (**Download Snapshot**), update selected accounts, and maintain manual budgets.
5. Validation performed, outstanding errors, and limitations. Mention that AI output
   must be cross-checked with NetSuite before reliance.

Report-specific notes:
- Income statement: fiscal boundaries, FY naming convention, account coverage,
  net-income comparison.
- Balance sheet: as-of date, FY start, `UnbilledRec` coverage, `B10` RE exclusion,
  calculated RE, CTA scope (and department/location/class/custom segments/fields
  filter caveat if active), selected segments/book, and observed balance check (`C62`).
- Trial balance: Excel date From/To periods (`B2`/`B11`), sign convention, leaf/parent
  handling, any hidden or deleted rows, and how to rebuild when period/filter changes.
- Budget: selected accounts and coverage, manual-input status, `B7` category / `B8`
  book, ranged `BUDGET` quarter/FY calls (or summed periods), and percentage-total
  calculation.
- Cash flow: balance-delta draft status, ranged BS period-activity movements (with
  `UnbilledRec`), noncash adjustments, sources of verified FX on cash, and the
  unreconciled difference. Read the `Unreconciled difference` cell (row 57, `=C56-C55`)
  before writing this note and state what it showed: `0`, a non-zero difference to
  review, or still resolving (`#CALC!`/`#BUSY!`), so not yet confirmed. Never write that
  the statement ties to NetSuite without reading that cell.
  A residual is not proof of FX or a valid reconciliation.
  Never place cash-flow methodology under a balance-sheet heading.
- Dashboard: last closed period, fiscal YTD boundary, prior-month comparison, card
  layout (rows 30–41) / detail table (row 45), and chart source ranges. Subsidiary
  comparisons disclose eliminations/currency limits.
- Aging: AR/AP type, subsidiary/currency scope (single subsidiary in `B3` vs
  multi-subsidiary rows subtotaled per currency), as-of date (`B12`), `ageAsOf`
  setting (`E14`: `today` vs `B12`), `agingBasis` (`dueDate` vs `transactionDate`),
  bucket definitions, entity coverage, and selected filters/book.

Use headings, a compact formula table, and wrapped prose. Dates/figures that should
change with inputs reference cells instead of hardcoded text. Avoid blanket claims
that all accounts, financial totals, or NetSuite UI results necessarily agree.
