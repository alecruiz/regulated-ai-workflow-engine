# AI Usage Log

Honest account of how AI (Claude Sonnet 4.6 via Claude Code) was used,
what I reviewed and approved, and where corrections were needed.

---

## What AI generated

- **All TypeScript source files** — types, data, five function modules,
  orchestrator, example runner, and test suite.
- **Initial architecture decisions** — file structure, type shapes, risk
  ladder logic, tenant isolation approach, and injection detection strategy.
- **All markdown documentation** — README, this file, PRODUCTION_NOTES,
  THREAT_NOTES.

## What I (PM) reviewed and approved at each checkpoint

### Checkpoint 1 — Types & scaffold
- Reviewed every field on `WorkflowInput`, `WorkflowOutput`, `AuditEvent`,
  `EvidenceSnippet`, `RiskEvaluation`, `TenantData`.
- Approved adding `tenantId` as a second argument to
  `requestOrVerifyApproval()` so approval is validated against a per-tenant
  list rather than a global one. This was flagged by AI as a design decision.
- Approved `validApprovers: string[]` on `TenantData` for the same reason.
- Approved `pending_approval` as a third `ActionStatus` value — future-proofs
  async approval flows without requiring a schema change.

### Checkpoint 2 — Fake data & function logic
- Reviewed the fake data for both tenants and confirmed:
  - Injection snippet `ta-ev-003` present in tenant-a only.
  - Missing-evidence sentinel `ta-ev-005` present in tenant-a.
  - Unsigned-contract sentinel `ta-ev-006` present in tenant-a.
  - tenant-b evidence is clean (no injection, no gaps).
- Reviewed injection detection regex patterns — confirmed they match the
  spec phrase and common variants without being so broad they cause false
  positives on legitimate evidence.
- Reviewed the risk ladder priority: injection > missing evidence > unsigned
  contract > low. Approved.
- Confirmed `_query` prefix convention signals intentionally unused param.

### Checkpoint 3 — Orchestrator & sample output
- Reviewed all three example outputs against expected behaviour before tests
  were written.
- **Caught a bug:** in the first run, Example 3's `recommendation` said
  `"ACTION BLOCKED"` even though `actionStatus` was `"executed"`. The
  `buildRecommendation` function was checking `injectionDetected` before
  `actionStatus`, so an approved-but-injected run got the wrong message.
  AI fixed it by splitting into `injectionDetected && blocked` vs
  `injectionDetected && executed` branches.
- Similarly caught that the audit note for Event 3 said `"BLOCKED:"` despite
  the action executing. Fixed to `"ALERT: ... executed under human-approval
  override"`.

### Checkpoint 4 — Tests
- Reviewed all 15 tests before running.
- Approved expanding from the 4 required tests to 15 assertions — the extra
  tests cover boundary cases (unknown tenantId, unrecognised approver string,
  cross-tenant approver bypass, control case with clean evidence) that are
  individually important and inexpensive to add.
- All 15 passed on first run with no changes needed.

---

## What AI got wrong

1. **Recommendation / audit note inconsistency (Checkpoint 3):** `buildRecommendation`
   and `buildAuditNote` both checked `injectionDetected` first without
   considering whether the action actually ran. This produced internally
   inconsistent output (status=executed, recommendation=BLOCKED). Fixed at
   review.

2. **Minor — `_query` naming:** AI initially proposed ignoring the `query`
   parameter in `searchEvidence` without naming it `_query`. A TypeScript
   compiler warning would have flagged an unused parameter. The underscore
   prefix was added during review.

---

## What I would change if doing this without AI

- I would have written types first manually (same approach, likely same shape).
- The regex injection patterns and risk ladder logic I would have designed
  myself — AI's choices happen to match what I'd reach for.
- I would have written fewer tests (probably 4 instead of 15) and added more
  only if edge cases surfaced during implementation.
