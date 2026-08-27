# Stock Additional — Repository Rules

Read this file before changing this repository. It applies to the entire `stock_additional` app and
overrides skills. It records persistent policy and invariants, not progress.

At the start of each task, read these files in order:

1. `AGENTS.md` for repository policy and invariants.
2. `CLAUDE.md` for the repository entry point.
3. `PROJECT_STATE.md` for the active goal, progress, evidence, open problems, and next action.

Read `../roti_ropi_pos/PROJECT_STATE.md` only when the task needs cross-app extraction history.

## Canonical authorities

Resolve questions in this order. When two disagree, report the disagreement rather than choosing
silently.

| Authority | Path | Use for |
| --- | --- | --- |
| Extraction design (binding) | `../roti_ropi_pos/docs/superpowers/specs/2026-08-14-app-ownership-extraction-design.md` | Architecture, target ownership, non-goals |
| This app's cutover plan | `../roti_ropi_pos/docs/superpowers/plans/2026-08-14-stock-additional-cutover.md` | Task sequencing and rationale (Phase 1, closed) |
| Execution ledger | `../roti_ropi_pos/.superpowers/sdd/2026-08-14-stock-additional-cutover/progress.md` | Rulings, measured evidence, task completion history |
| Resume checkpoint | `../roti_ropi_pos/PROJECT_STATE.md` | Current state and the next action |

These files live under `roti_ropi_pos` today. That is accepted; a separate task will rehome them.
Installed Frappe and ERPNext source, plus executable tests, outrank all four on framework behaviour.

## Communication and change control

- Communicate with the user in Indonesian. Write code, comments, docstrings, test names, technical
  Markdown, and commit messages in English.
- Preserve unrelated user changes. Never revert, stage, or clean work you did not create.
- Do not commit, push, tag, deploy, modify business data, run destructive cleanup, or begin a later
  project phase without the applicable explicit authorization.
- Authorization is task-specific and site-specific. A grant for one task or one site never
  generalizes to another.
- Never claim completion without fresh command output and a review of the intended diff.

## What this repository owns

- `Item.custom_default_uom_warehouse` — the single Custom Field this app owns.
- The effective `erpnext.stock.utils.scan_barcode` override.
- Custom-UOM resolution and conversion-factor validation, including batch default-UOM resolution.
- The `Item` validation hook that enforces the same rule at save time.
- Its own fixture, migration preflight, patch, and tests.
- Its own `Stock Additional` Workspace and Workspace Sidebar, imported only from app JSON.

## What this repository does not own

- Manufacturing behaviour, including Manufacture Stock Entry batch-quantity synchronization. That
  stays with `bakery_manufacturing`.
- Any selling feature: Price Group and its child DocTypes, walk-in selling, POS past orders.
- ERPNext's own `Stock` Workspace or Workspace Sidebar. This app gets its own and never edits
  ERPNext's navigation.
- The Mobile POS API, its authorization model, its DTOs, and its error codes. Those belong to
  `roti_ropi_pos` alone.
- Any DocType of its own. Introducing one is an architecture change and needs approval.

## The fail-closed barcode contract

This is the behavioural core of the app and the reason it exists. It replaced the previous
warning-and-continue behaviour so one carton can no longer silently post as one stock unit
(design §7.1-7.2). Every clause below is asserted by tests. Do not soften any of them.

Validation rules, applied both at `Item` save and again at scan time:

- An empty custom UOM is allowed. Validation succeeds.
- A custom UOM equal to the Item's stock UOM is allowed, and needs no conversion row.
- When the custom UOM differs from the stock UOM, the Item must carry a **positive** conversion
  factor for it.
- A missing, zero, or negative factor **raises**. It never warns, never falls back, and never
  returns a partial result.

Scanner rules:

- The override keeps the installed ERPNext scanner signature exactly. A test compares it against
  core by reflection, so a signature drift in either direction fails.
- It calls the core scanner **first**, then enriches.
- It enriches only a result carrying **both** `batch_no` and `item_code`; anything else passes
  through untouched.
- Enrichment sets `uom` and `conversion_factor` and nothing else.
- On validation failure the override **must not** return the custom UOM, and the caller's
  transaction row must remain unchanged.

The runtime re-validation is deliberate redundancy: it protects against legacy invalid rows and
direct database edits that never passed through `Item.validate`. Removing it because "validation
already ran" reopens the hole.

## Hook shape

Hooks are contract, pinned by `tests/test_hooks.py`. Changing any of them means changing that test
in the same edit, with a stated reason.

- `required_apps = ["erpnext"]` — this app never depends on `bakery_manufacturing`,
  `selling_additional`, or `roti_ropi_pos`.
- `before_install` guards installation order.
- Exactly one `override_whitelisted_methods` entry: `erpnext.stock.utils.scan_barcode`.
- Exactly one `doc_events` entry: `Item.validate`.
- Exactly two `fixtures` entries: Custom Fields filtered by exact names
  `Item-custom_default_uom_warehouse` and `Item-custom_warehouse_uoms`.

**One active provider per moved hook.** The design requires it (§5) and a test enumerates providers
across every installed app. Installed-app order must never be what selects behaviour. Never register
a second provider for a method this app already owns, and never rely on ordering to win.

## Data and migration safety

- Never rename a DocType, table, field, or business document, and never move ERPNext transactional
  rows to new tables (design §6).
- The Custom Field name `Item-custom_default_uom_warehouse` is identity, not a label. Its fixture
  filter shape is asserted; a filter that merely happens to select it is not equivalent.
- Never mutate operator business data to make a check pass. An Item with an invalid conversion is an
  operator remediation, surfaced by preflight — not something this app repairs or works around.

Migration lifecycle invariants for this repository:

- `patches.txt` carries a `[pre_model_sync]` section holding one assertion-only patch, and an
  intentionally **empty** `[post_model_sync]` section. The empty section is the shape, not an
  oversight. Adding a patch there is a design decision, not housekeeping.
- The `pre_model_sync` patch asserts and nothing else: it runs the preflight and raises. It performs
  no writes. Keep it that way — a patch that both asserts and mutates cannot be safely re-run.
- `migration/preflight.run()` and its collectors are **read-only**. No `set_value`, no `commit`, no
  `delete`, no `save`. Tests enforce this by patching those calls to raise during `run()`.
- `preflight.check()` must stay bench-executable by dotted path
  (`bench --site <site> execute stock_additional.migration.preflight.check`). The rollout runbook
  invokes it that way, so its signature is an operator interface.
- This app's preflight phases are `"staged_upgrade"` and `"final"`. `selling_additional` uses a
  different three-phase vocabulary on purpose. Do not "harmonize" them; they describe different
  cutovers.
- **Preflight is fail-closed and has been reopened once already.** `scanner_ok` is a conjunction:
  exactly one provider, that provider being this app, the effective hook matching the expected path,
  and the signature matching core. Weakening any conjunct is a regression with its own commit in
  history (`fix(preflight): close the fail-open fixture ownership gate`). Fixture ownership is
  likewise checked positively, not assumed.

## Workspace and sidebar safety

- This app's standard Workspace and Workspace Sidebar records are created by JSON import only.
- Never create or update either record with `save()` from application code or a patch.
- Never edit ERPNext's `Stock` Workspace, Workspace Sidebar, or their JSON files.
- Navigation links may target ERPNext records that this app extends, but ownership stays with ERPNext.

## Cross-app boundaries

- Never import private implementation helpers across extension apps, in either direction. Integrate
  through registered hooks, persisted ERPNext data, and intentionally public contracts.
- `InvalidCustomUOMError` is this app's own type. It subclasses `frappe.ValidationError` so consumers
  handle it through the standard framework path and its native HTTP status. Do not ask
  `roti_ropi_pos` to import it, and do not invent a new error code for it — the Mobile POS v1
  contract is closed (design §6).
- Never edit `apps/frappe` or `apps/erpnext`. Use hooks, fixtures, Custom DocPerm, controller
  overrides, or whitelisted methods. Never touch `apps/erpnext/banking/yarn.lock`, or any
  `.codegraph/` or `graphify-out/` directory in any repo — those are tool output.
- `bakery_manufacturing` may retain lazy import shims for moved Python paths for one compatibility
  release. Shims carry no business logic and register no hooks. Do not add logic to one, and do not
  route behaviour back through one.
- Respect the ownership boundaries the extraction design sets. Phase 1 is closed architecture: do not
  reopen its cutover decisions casually. If a decision looks wrong, read the ledger's ruling for it
  first, then raise it — do not quietly implement the alternative.

## Testing and verification

Run targeted modules before any broad suite:

```bash
cd /workspace/development/frappe-bench
bench --site <site> run-tests --module stock_additional.tests.<module>
bench --site <site> run-tests --app stock_additional
```

Use the test site named by the current checkpoint and the active plan — it is project state, not a
constant, and the shared development site holds real operator business data that must never be
written. Bench commands run inside the devcontainer, never with `docker exec -it`. Never run two
suites concurrently against one site; they deadlock on `tabSingles`. Check for orphan test processes
before starting.

Lint and format from the app root:

```bash
uvx ruff check .
uvx ruff format --check .
```

`uvx` lives at `/home/frappe/.local/bin/uvx`; plain `ruff` is not installed. `pre-commit` is
configured (ruff, eslint, prettier, pyupgrade) and `pyproject.toml` is present.

Test conventions:

- `IntegrationTestCase` in this bench has **no per-test rollback** — it registers only a class-level
  cleanup. Any mutating test must register `self.addCleanup(frappe.db.rollback)` first in `setUp` so
  it runs last.
- **Never call `frappe.db.commit()` in a test.** It commits whatever uncommitted state anything else
  left behind, not only yours. This has already turned a transient failure into permanent site
  residue elsewhere in this project.
- Tests may hardcode values. Production code must derive them.
- `tests/fixtures.py` resolves master data rather than assuming setup-wizard defaults. Two commits
  exist specifically to fix that assumption. Keep it resolving.
- A test that asserts a key exists cannot detect a wrong value, and `len(x) > 0` cannot detect the
  wrong element. Assert the exact values you mean. When judging whether a test is strong, ask which
  single line you could delete from the implementation and still see it pass.
- Some tests may be intentionally RED while a cutover is mid-flight. Never weaken an assertion, add a
  skip, or adjust an expected count to reach green. Confirm ownership in the checkpoint or ledger,
  report the count you measured, and leave it RED.

Cross-app regressions to run when this app's boundary is exercised: `roti_ropi_pos`'s source-contract
module (it asserts this app's scanner is the effective one) and the relevant ERPNext stock modules.

## Navigation

`.codegraph/` exists here, so navigate in this order:

1. `codegraph_explore` with the symbol or question — one call returns verbatim line-numbered source
   plus callers, callees, and blast radius.
2. Identify the symbols actually involved and their impact surface.
3. Read the exact implementation files you will change.
4. Fall back to Grep/Glob/direct reads when the index looks stale or incomplete, or when you need
   detail CodeGraph does not carry.

Broad repository scans are not required and not wanted. Never infer framework correctness from
CodeGraph output alone — read installed Frappe and ERPNext source for that.

## Session state and continuity

`PROJECT_STATE.md` is the canonical checkpoint for active work in this repository. Every agent must:

1. Read it after `AGENTS.md` and `CLAUDE.md`.
2. Verify it against Git, source, and executable tests.
3. Continue from its next action without repeating completed investigation.
4. Update it after meaningful progress, a decision, a verification result, a blocker, or a handoff.
5. Record the current goal, completed work, evidence, open problems, and next action.
6. Replace obsolete status instead of appending an unbounded history.
7. Compress old progress when the file grows. Keep decisions, evidence, blockers, and recovery facts.

The paused Operational UOM project also has a task-specific handoff at
`docs/superpowers/reports/2026-08-25-operational-uom-pause-handoff.md`. When resuming that project,
read it after `PROJECT_STATE.md`; it records the dirty-worktree inventory, strict Desk evidence,
known blockers, and exact remaining completion gates. Update or remove this reference when Task 12
is completed.

Git, tests, and the live site override every checkpoint. Correct `PROJECT_STATE.md` when verified
evidence conflicts with it. Use `../roti_ropi_pos/PROJECT_STATE.md` as the historical checkpoint for
the completed extraction project. This `AGENTS.md` must not accumulate progress notes.

## Skills and workflow

Installed skills are selective supporting tools, not a checklist to load for every task. Invoke the
ones the task actually needs and skip the rest. Scale the process to the change: ceremony that does
not fit the change costs context and buys nothing.

Skills never override, in this order: this file; the binding extraction design; the active task's
dispatch notes, plan, and rulings; `../roti_ropi_pos/PROJECT_STATE.md`; executable tests and verified
Git evidence; verified installed Frappe and ERPNext behaviour. Where generic skill guidance conflicts
with a project ruling or with measured framework behaviour, the project-specific authority wins —
report the conflict rather than resolving it silently.

### Framework skills

- **`frappe-app-dev` is the primary skill for meaningful work here.** Use it whenever the task
  touches hooks, DocTypes, controllers, Custom Fields, fixtures, patches, migrations, Frappe
  lifecycle behaviour, permissions, framework contracts, or framework-specific tests — which is most
  of this app. Prefer its verified guidance over generic coding guidance when Frappe-specific
  behaviour is what decides the answer. It still does not outrank installed framework source,
  executable tests, the extraction design, or a ruling.
- `code-style` for general implementation quality, readability, and repository conventions. Skip it
  as a separate step on a trivial edit where the surrounding convention is already plain. On a
  framework-architectural decision, `frappe-app-dev` takes precedence.
- `quality-code-review` selectively, for changes that are complex, migration-sensitive,
  data-integrity-sensitive, cross-app, security-sensitive, or lifecycle-sensitive. The preflight, the
  `pre_model_sync` patch, the scanner override, and the fixture filter all qualify. A mechanical or
  documentation-only change does not need a heavyweight independent review.
- `technical-writing` when creating or substantially editing documentation, plans, runbooks, reports,
  migration notes, or release notes — not for an incidental Markdown line.
- `ui-design` only when the task genuinely concerns UI or UX. This app ships a small standard Desk
  navigation surface; combine it with `frappe-app-dev` when changing that surface or other Frappe UI.

### Engineering and workflow skills

- `karpathy` is the default lightweight discipline: understand before changing, keep the change
  surgical, avoid speculative abstraction, prefer the smallest correct implementation, make
  assumptions explicit. It adds no workflow ceremony of its own.
- **Superpowers is an on-demand toolkit, not the mandatory execution framework.** Use the workflow
  that fits: brainstorming only for genuinely new or ambiguous architecture; planning only where no
  authoritative plan exists; test-driven development when behaviour changes or regression risk
  warrants it; systematic debugging for non-obvious failures — find the root cause first, and if
  three fixes have failed, question the design instead of attempting a fourth; review for meaningful
  high-risk changes; verification before any completion claim.

  For this project specifically: do not restart brainstorming when the extraction design already
  decides the architecture, do not rewrite a plan that is already approved and active, and do not
  repeat investigation the checkpoint, the ledger, tests, or Git already establish. Phase 1 here is
  closed — its plan is a record, not an invitation to re-plan. Execute established plans rather than
  re-deriving them.
- `caveman` is optional output compression. It never suppresses required evidence, lowers test or
  verification quality, or omits a blocker, a migration-safety finding, or a measured count. Do not
  load it merely because it is installed.

### Skills against navigation

CodeGraph and skills answer different questions and do not substitute for each other: **CodeGraph is
navigation and scope reduction; skills are implementation, review, and workflow guidance.** Narrow the
relevant code path with `codegraph_explore` first, then read the exact files, then apply whatever skill
the work needs. Invoking a skill is not a substitute for focused repository navigation, and no skill
justifies broad source exploration that CodeGraph has already narrowed.

### Subagents

Do not dispatch repository-wide exploration for small, well-scoped work. When a subagent is
warranted:

- give it a narrow task brief;
- give it only the relevant slice of the checkpoint or plan, never accumulated session history;
- point it at the symbols and files CodeGraph already identified, so it does not rediscover the
  repository;
- pick the lightest workflow that fits the task;
- require concise findings back — conclusions and file references, not raw source or log dumps.
