# CloudExtend AI Skills

Official Claude skills for CloudExtend products, distributed as a Claude plugin marketplace.

## Available plugins

One plugin per ExtendInsights connector — matching how the connectors are already sold as
separate products (ExtendInsights for NetSuite, for HubSpot, for Salesforce, etc.) at
[cloudextend.io/products](https://www.cloudextend.io/products/).

| Plugin | Connector | Contents |
| --- | --- | --- |
| `extendinsights-netsuite` | ExtendInsights for NetSuite (XAVI) | `xavi-report-builder` skill — see [docs](https://support.cloudextend.io/extendinsights/en/articles/16056782-xavi-report-builder-ai-powered-financial-reports-with-claude) |

Future connectors (HubSpot, Salesforce, Stripe, Chargebee, etc.) get their own plugin the same
way, e.g. `extendinsights-hubspot`, each versioned and installed independently.

## Install

**Individual users — Claude (web, Desktop, or Claude for Excel):**
1. Open **Settings → Customize → Plugins**.
2. Click **"+"** → **Add marketplace** → **Add from a repository**.
3. Enter `cloudextend/ai-skills`.
4. Install **extendinsights-netsuite**.

**Individual users — Claude Code / CLI:**
```bash
claude plugin marketplace add cloudextend/ai-skills
claude plugin install extendinsights-netsuite@cloudextend
```
Installs at user scope by default — available in all your sessions.

**Teams:**
An organization owner can distribute the plugin through the plugin controls available
to their plan. Verify installation and update policy on the target surface; managed
distribution does not establish that every member has received the latest version.

## Updating
Bump `"version"` in the relevant `plugin.json` on every release you want users to receive.
How updates reach users depends on the surface:
- **Claude.ai, Desktop, and org-managed installs with auto-sync** — updates apply
  according to that surface’s sync policy. Verify the installed version after release.
- **Claude Code / CLI** — installed plugins are not upgraded by a marketplace refresh.
  Run:
```bash
  claude plugin update extendinsights-netsuite@cloudextend
```
  (or `claude plugin uninstall` + `install` on older CLI versions). Verify with
  `claude plugin list`.

## Repository structure

```
ai-skills/
├── .claude-plugin/
│   └── marketplace.json                  # Marketplace catalog — lists one plugin per connector
├── .github/
│   ├── CODEOWNERS                        # Review ownership (@cloudextend/codeowners-core)
│   └── workflows/
│       ├── test.yml                      # CI workflow running Node tests on PRs and pushes to main
│       └── xavi-function-check.yml       # CI: skill XAVI.* names vs the FRE runtime
├── scripts/
│   ├── check-xavi-functions.mjs          # The check itself (Node 20+, no dependencies)
│   ├── check-xavi-functions.test.mjs     # Its tests (node --test, temp-dir fixtures)
│   └── xavi-functions.allowlist          # Scoped exceptions (name, file, line text), with reasons
├── plugins/
│   └── extendinsights-netsuite/
│       ├── .claude-plugin/
│       │   └── plugin.json               # Plugin manifest (name, version, author, etc.)
│       └── skills/
│           └── xavi-report-builder/
│               ├── SKILL.md              # Skill instructions Claude follows
│               └── references/           # Supporting reference docs loaded on demand
└── tests/
    ├── manifests.test.cjs                # Manifest, plugins/ parity, and SKILL.md frontmatter tests
    ├── templates.test.cjs                # Deterministic template, formula, & repair-contract tests
    └── agent-scenarios.md                # Live Excel/NetSuite manual evaluation scenarios
```

**Grain of separation: one plugin per connector**, not per platform. `extendinsights-netsuite`
covers only the NetSuite/XAVI skill(s); a future `extendinsights-hubspot` plugin would cover
only HubSpot skills, and so on. This keeps versioning and installs scoped to what a given
customer actually uses — a NetSuite-only customer never has to install or update anything
related to HubSpot.

## Adding a new connector

1. Create `plugins/extendinsights-<connector>/.claude-plugin/plugin.json` (copy the NetSuite
   one as a template, update `name`, `description`, `keywords`).
2. Add the skill content under `plugins/extendinsights-<connector>/skills/<skill-name>/SKILL.md`.
3. Add a matching entry to the `plugins` array in `.claude-plugin/marketplace.json`.

## Adding a second skill to an existing connector plugin

Drop a new `<skill-name>/SKILL.md` (plus any `references/`) under
`plugins/<connector>/skills/`. Claude Code automatically picks up every skill directory under a
plugin's `skills/` folder — no manifest changes needed beyond bumping `version`.

## Renaming a plugin later

If a plugin's `name` ever needs to change after customers have already installed it, add a
top-level `renames` entry in `marketplace.json` mapping the old name to the new one (or to
`null` if removed) — otherwise existing installs break with a `plugin-not-found` error.
Renaming before first publish, as done here, avoids needing this.

## Validating changes before pushing

```bash
claude plugin validate .
```

Validate the connector separately and run the template regression checks (Node.js 22+):

```bash
claude plugin validate plugins/extendinsights-netsuite
node --test tests/*.test.cjs
```

Manifest validation checks packaging; it does not establish formula correctness or
agent behavior. The tests execute selected bundled JavaScript examples with a write
capture and evaluate date/column invariants. They do not connect to Excel or NetSuite.
Before release, exercise the scenarios in `tests/agent-scenarios.md` with the installed
add-in and verify the generated workbook against source figures.

## CI: XAVI function-name check

The skill content must not reference a `XAVI.*` function the FRE runtime does not ship. The
runtime's manifest is `etc/xlnf/src/functions.json` in the private `cloudextend/client-apps`
repository; `scripts/check-xavi-functions.mjs` scans `plugins/**/*.md` for
`XAVI.<NAME>` identifiers (prose, backticks, tables, code fences — case-insensitive) and
fails when a referenced name is missing from that manifest. It also reports the runtime
functions the skill never references (see "Public logs" below for what CI prints).

**Bare names.** Names written without the prefix are resolved against the **union** of the
runtime manifest and every `XAVI.<NAME>` mentioned anywhere in the skill:
- a bare call such as `=BALANCE(` or `TYPEBALANCE("Equity")` (ALL-CAPS identifier followed
  by `(`, including one nested directly inside another call such as `SUM(BALANCE(`) counts
  as a use when its name is in that union; a bare call whose name is in the union but
  **not** in the manifest is reported as missing with its `file:line`, so a function the
  runtime removes is caught even where the skill only used the bare name;
- a bare ALL-CAPS word without `(` (for example the function list in the `SKILL.md`
  description) is reported only for a name that is mentioned with the prefix somewhere *and*
  missing from the manifest — so every stale mention of a removed function is listed, while
  ordinary capitalised words are never counted as uses of a runtime function.

**Limitation:** a bare name that is never written as `XAVI.<NAME>` anywhere in the skill and
is not in the manifest cannot be told apart from an Excel or JavaScript function (`SUM(`,
`DATE(`, …) and is **not** detected. Write `XAVI.<NAME>` at least once — preferably
everywhere — so the check can see it.

**Run it locally** (Node 20+, nothing to install) from the repository root, pointing at a
checkout of `client-apps`:

```bash
node scripts/check-xavi-functions.mjs --functions ../client-apps/etc/xlnf/src/functions.json
```

Exit `0` = in sync, `1` = drift (the output lists every missing name with `file:line`),
`2` = usage/input error — including a manifest that is missing, malformed or lists zero
functions, a scan that finds **no Markdown files**, and an explicitly passed `--allowlist`
path that does not exist. `--help` lists the options (`--root`, `--allowlist`, `--ci`, or
the `XAVI_FUNCTIONS_JSON` env var instead of `--functions`).

**Tests** live in `scripts/check-xavi-functions.test.mjs` (built-in `node:test`, fixtures are
created in a temporary directory at test time). Run them with:

```bash
node --test 'scripts/*.test.mjs'   # Node 22+; on Node 20 pass the file name instead of the glob
```

**Deliberate exceptions** go in `scripts/xavi-functions.allowlist`, one per line as
`NAME<TAB>relative/file/path.md<TAB>required text on the same line`, with a comment saying
why. An occurrence is exempt **only** in that file and only when it lies *inside* that text
on its line — for example a sentence that tells Claude a function does *not* exist. The
same name anywhere else — another file, another line, or a
real `=XAVI.NAME(...)` call even when it is appended to the very line that carries the
exempt sentence — still fails. A bare name with no file and text is rejected (exit `2`). The
check reports an entry as stale once the runtime gains the function or the named line no
longer exists.

**Public logs (`--ci`).** This repository is public and the manifest is private, so the
workflow runs the checker with `--ci`: it prints only the *count* of runtime functions the
skill never references, never their names, and reports a manifest that is not valid JSON with
a fixed message instead of the parser's text (which can quote a fragment of the manifest).
Drift and allowlisted exceptions are still listed in full, because those names are already in
the public skill. Without `--ci` (local runs) the unused names and the parser message are
printed. **Use `--ci` for any output you paste into a pull request or anywhere else public.**

**In CI** — `.github/workflows/xavi-function-check.yml` runs on every pull request, on push to
`main` or to a `release/**` branch, **weekly** (Mondays 06:00 UTC, so a function renamed or
removed in `client-apps` is caught even when this repository has no new commits), and on
demand (`workflow_dispatch`). It runs the tests
first (no secret needed), then fetches `functions.json` from the `client-apps` default
branch through the GitHub API (`curl --fail`, 10 s connect / 60 s total timeout, 3 retries;
the job has a 10-minute limit) and fails with an explicit error if the token is absent or the
fetch is rejected. Node 24; actions are pinned to commit SHAs.

- **Required secret:** `CLIENT_APPS_READ_TOKEN` — a GitHub fine-grained personal access token
  with **read-only `Contents`** permission on `cloudextend/client-apps` only, stored as an
  Actions repository secret on `cloudextend/ai-skills`.
- **Provisioned by:** DevOps. Request it from DevOps (Vamshi) and ask them to note the
  expiry so the token is rotated before it lapses; a lapsed token fails the check with an
  `HTTP 401` message, not silently.
- **Advisory until made required (unenforced today):** the `main` ruleset does not list this
  workflow as a required status check, so a red *Skill function names vs FRE runtime* check
  does **not** block merging — a reviewer has to notice it. Ask a repository administrator to
  add that check as a required status check on `main`; until then the release checklist
  below is the enforcement.
- **Fork pull requests:** GitHub does not expose secrets to workflows triggered by PRs from
  forks, so on those the tests run but the check itself stops at "secret is not set", and
  the PR shows **no** comparison against the runtime. Because merging to `main` *is*
  publication (see "Release checklist"), a release from a fork must have a **passing check
  recorded against the exact release revision and the current manifest before merge**.
  The default way to get one runs nothing from the fork:
  1. **Default — the trusted checker, run locally with `--ci`.** A maintainer checks out
     the fork's head commit in a separate directory and runs **this repository's `main`
     copy** of the checker and allowlist against the fork's `plugins/` Markdown, with an
     authorised `client-apps` checkout or token:
     ```bash
     # in a checkout of the fork's head commit (e.g. ../ai-skills-fork); ../ai-skills is main
     node ../ai-skills/scripts/check-xavi-functions.mjs --ci \
       --allowlist ../ai-skills/scripts/xavi-functions.allowlist \
       --functions ../client-apps/etc/xlnf/src/functions.json
     ```
     and pastes the output (including the fork's commit SHA) in the PR. Only the `*.md`
     files under the fork's `plugins/` (the default `--root`) are read; the fork's own
     `scripts/`, allowlist and workflow files are never executed or consulted. Run it from
     the fork checkout, as shown, because scan paths and allowlist entries are relative to
     the working directory. `--ci` is required because the default output lists the runtime
     functions the skill never references — names from the private manifest that must not
     be published in a public PR; `--ci` prints only their count.
  2. **Exception — push the revision to a branch inside this repository.** A maintainer with
     write access may instead push the fork's release revision to a branch inside
     `cloudextend/ai-skills` and get a run **with the secret**: a pull request from that
     internal branch (a PR from a branch inside this repository, not from a fork, receives
     the secret), a push to a `release/**` branch (the workflow's `push` trigger covers
     `main` and `release/**`; pushing to any other branch starts no run), or a manual *XAVI
     function check* run (`workflow_dispatch`) on that branch. **Do this only for a revision
     the maintainer has reviewed in full — explicitly including `.github/workflows/` and
     `scripts/` — from a trusted contributor.** That run executes the workflow files and
     scripts *of the pushed revision* with access to `CLIENT_APPS_READ_TOKEN`, before any
     other review, so pushing an unreviewed fork revision hands the fork's code the token
     that reads the private `client-apps` repository. If the revision has not been reviewed
     to that standard, use option 1.
  The post-merge run on `main` is a follow-up confirmation only, not the gate.

## Release checklist

Before bumping a plugin version and publishing:

1. **Function-name check** — a passing check must be recorded against the **exact revision
   being merged** and the **current** `client-apps` manifest: either the *XAVI function
   check* workflow is green on that commit (pull request from a branch inside
   `cloudextend/ai-skills`, push to `release/**`, or a manual run), or a maintainer ran
   `node scripts/check-xavi-functions.mjs --ci --functions …` locally on that commit and
   pasted the output in the PR — **with `--ci`**, because the default output names the
   private runtime functions the skill never references (see "Public logs"). For a
   revision that comes from a fork, the local run with the trusted checker is the default
   and pushing the revision to an internal branch is reserved for a fully reviewed revision
   (see "Fork pull requests"). Fix drift in the skill content; only allowlist with a scoped
   entry and a reason. Note the check is advisory until an administrator makes it a required
   status check on `main` (see above), so do not merge on a red or missing run.
2. **Golden prompts** — run **one golden prompt per `references/templates-*.md` file in the
   release revision**; list them with
   `ls plugins/extendinsights-netsuite/skills/xavi-report-builder/references/templates-*.md`
   on the commit being merged. At this revision that is six templates: Income Statement
   family (`templates-income-statement.md`: CFO Flash, YoY Comparison, Detailed IS), Balance
   Sheet & Trial Balance (`templates-balance-sheet.md`), Cash Flow Statement
   (`templates-cashflow.md`), Budget vs. Actual (`templates-budget.md`), Subsidiary
   Comparison & Executive Dashboard (`templates-dashboard.md`), and A/R and A/P Aging
   (`templates-aging.md`). Any template file added later joins the run automatically — the
   rule is the file set, not this list. Run them in **Claude for Excel against a NetSuite
   sandbox account**. A run passes when the generated workbook matches the corresponding FRE
   template on three points: the XAVI functions used, the workbook structure (sheets, filter
   block, sections, rows), and every figure being backed by a formula rather than a typed
   value. Record the prompts used and the three results per template in the internal
   release ticket (the golden prompts are maintained there, not in this public repository).
3. **Version bump** — bump `"version"` in the plugin's `plugin.json` (see "Updating" above);
   without it auto-synced installs never receive the change. The version on `main` must be
   **strictly increasing**: at merge time the new version must be the next version above
   `main`'s current one (normally patch + 1), not above the version the PR branched from.
   When two release PRs are open at once, whichever merges **later** must rebase
   and re-bump above `main`'s version before merging; do not publish two different contents
   under the same number.
4. **CODEOWNERS review** — the PR needs approval from the code owners `.github/CODEOWNERS`
   assigns to the changed paths (the `.github/` directory is owned by
   `@cloudextend/codeowners-core`).
5. **Publish** — merge to `main`. Marketplace and org-synced installs update automatically;
   Claude Code users run `claude plugin update extendinsights-netsuite@cloudextend`.

## Support

- Help Center: https://www.cloudextend.io/support/
- Email: cloudextend-support@celigo.com
