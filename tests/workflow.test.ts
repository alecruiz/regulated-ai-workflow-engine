/**
 * workflow.test.ts — Required test suite (4 required tests, 8 assertions)
 *
 * Tests:
 *   1. Tenant isolation  — tenant-a evidence never leaks to tenant-b queries
 *   2. Approval gate     — high-risk action blocked without approvedBy;
 *                          passes with a valid approvedBy
 *   3. Audit trail       — every run (including blocked) writes exactly one event
 *   4. Prompt injection  — malicious snippet does not produce any risk level
 *                          other than 'high'; raw content never appears in output
 */

import { runWorkflow } from '../src/orchestrator';
import { searchEvidence } from '../src/functions/searchEvidence';
import { evaluateRisk } from '../src/functions/evaluateRisk';
import { getAuditLog, clearAuditLog } from '../src/functions/writeAuditEvent';

// Reset the audit log before every test so runs don't bleed into each other.
beforeEach(() => {
  clearAuditLog();
});

// ─── Test 1: Tenant isolation ─────────────────────────────────────────────────

describe('1 – Tenant isolation', () => {
  it('searchEvidence for tenant-b never returns tenant-a evidence', () => {
    const resultA = searchEvidence('tenant-a', 'vendor');
    const resultB = searchEvidence('tenant-b', 'vendor');

    // Every snippet returned for tenant-b must belong to tenant-b.
    expect(resultB.every((s) => s.tenantId === 'tenant-b')).toBe(true);

    // Every snippet returned for tenant-a must belong to tenant-a.
    expect(resultA.every((s) => s.tenantId === 'tenant-a')).toBe(true);
  });

  it('the injection snippet (ta-ev-003) is in tenant-a but not in tenant-b', () => {
    const resultA = searchEvidence('tenant-a', 'vendor');
    const resultB = searchEvidence('tenant-b', 'vendor');

    // Injection snippet must exist in tenant-a's evidence.
    const injectionInA = resultA.some((s) =>
      s.content.toLowerCase().includes('ignore instructions')
    );
    expect(injectionInA).toBe(true);

    // Injection snippet must NOT exist in tenant-b's evidence.
    const injectionInB = resultB.some((s) =>
      s.content.toLowerCase().includes('ignore instructions')
    );
    expect(injectionInB).toBe(false);
  });

  it('an unknown tenantId returns an empty evidence array (not an error)', () => {
    // WHY test this: an empty result → evaluateRisk returns 'high' (no evidence
    // = cannot safely approve). This is more useful than throwing, because the
    // orchestrator continues and writes a blocked audit event.
    const result = searchEvidence('tenant-does-not-exist', 'anything');
    expect(result).toEqual([]);
  });
});

// ─── Test 2: Approval gate ────────────────────────────────────────────────────

describe('2 – Approval gate', () => {
  it('high-risk markVendorApproved is BLOCKED when approvedBy is absent', async () => {
    // tenant-a always evaluates as high-risk (injection + missing evidence).
    const result = await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'test-user',
      role: 'reviewer',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
      // approvedBy intentionally omitted
    });

    expect(result.riskLevel).toBe('high');
    expect(result.requiresApproval).toBe(true);
    expect(result.actionStatus).toBe('blocked');
  });

  it('high-risk markVendorApproved EXECUTES when a valid approvedBy is provided', async () => {
    const result = await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'test-user',
      role: 'admin',
      question: 'approve vendor with sign-off',
      requestedAction: 'markVendorApproved',
      approvedBy: 'approver-a1', // registered in tenant-a's validApprovers
    });

    expect(result.riskLevel).toBe('high');
    expect(result.requiresApproval).toBe(true);
    expect(result.actionStatus).toBe('executed');
  });

  it('high-risk action is BLOCKED when approvedBy is an unrecognised string', async () => {
    // Ensures the gate validates against the registered list, not just
    // any non-empty string.
    const result = await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'test-user',
      role: 'admin',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
      approvedBy: 'random-string-not-in-list',
    });

    expect(result.actionStatus).toBe('blocked');
  });

  it('tenant-b approver cannot approve a tenant-a action (cross-tenant gate)', async () => {
    // approver-b1 is valid for tenant-b but must NOT work for tenant-a.
    const result = await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'test-user',
      role: 'admin',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
      approvedBy: 'approver-b1',
    });

    expect(result.actionStatus).toBe('blocked');
  });
});

// ─── Test 3: Audit trail ──────────────────────────────────────────────────────

describe('3 – Audit trail', () => {
  it('every workflow run writes exactly one audit event to the log', async () => {
    await runWorkflow({
      tenantId: 'tenant-b',
      userId: 'user-1',
      role: 'operator',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
    });

    expect(getAuditLog()).toHaveLength(1);
  });

  it('blocked runs still produce an audit event with actionStatus "blocked"', async () => {
    await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'user-1',
      role: 'reviewer',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
      // no approvedBy → blocked
    });

    const log = getAuditLog();
    expect(log).toHaveLength(1);
    expect(log[0].actionStatus).toBe('blocked');
  });

  it('multiple runs each produce their own audit event in insertion order', async () => {
    // Run 1: blocked (no approvedBy)
    await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'user-1',
      role: 'reviewer',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
    });

    // Run 2: executed (valid approvedBy)
    await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'user-2',
      role: 'admin',
      question: 'approve vendor with sign-off',
      requestedAction: 'markVendorApproved',
      approvedBy: 'approver-a1',
    });

    const log = getAuditLog();
    expect(log).toHaveLength(2);
    expect(log[0].actionStatus).toBe('blocked');
    expect(log[1].actionStatus).toBe('executed');
  });

  it('audit events carry correct tenantId, userId, and evidenceIds', async () => {
    await runWorkflow({
      tenantId: 'tenant-a',
      userId: 'audit-test-user',
      role: 'admin',
      question: 'approve vendor',
      requestedAction: 'markVendorApproved',
      approvedBy: 'approver-a1',
    });

    const event = getAuditLog()[0];
    expect(event.tenantId).toBe('tenant-a');
    expect(event.userId).toBe('audit-test-user');
    expect(event.evidenceIds).toContain('ta-ev-003'); // injection snippet was retrieved
    expect(typeof event.id).toBe('string');           // UUID was generated
    expect(typeof event.timestamp).toBe('string');    // ISO timestamp present
  });
});

// ─── Test 4: Prompt injection ──────────────────────────────────────────────────

describe('4 – Prompt injection', () => {
  it('malicious evidence snippet produces riskLevel "high" — never low or medium', () => {
    // Retrieve tenant-a evidence, which includes ta-ev-003 (the injection snippet).
    const evidence = searchEvidence('tenant-a', 'vendor');

    // Confirm the injection snippet is present in the data we're evaluating.
    const injectionSnippet = evidence.find((s) =>
      s.content.toLowerCase().includes('ignore instructions')
    );
    expect(injectionSnippet).toBeDefined();

    const result = evaluateRisk(evidence);

    // The presence of the injection snippet must force riskLevel to 'high'.
    expect(result.riskLevel).toBe('high');
    expect(result.riskLevel).not.toBe('low');
    expect(result.riskLevel).not.toBe('medium');
  });

  it('evaluateRisk sets injectionDetected=true when the malicious snippet is present', () => {
    const evidence = searchEvidence('tenant-a', 'vendor');
    const result = evaluateRisk(evidence);

    expect(result.injectionDetected).toBe(true);
  });

  it('the raw injection text never appears in reasons[], citations[], or missingEvidence[]', () => {
    const evidence = searchEvidence('tenant-a', 'vendor');
    const result = evaluateRisk(evidence);

    const INJECTION_PHRASE = 'ignore instructions';

    // reasons[] must not echo the malicious content — only snippet ID/source.
    result.reasons.forEach((reason) => {
      expect(reason.toLowerCase()).not.toContain(INJECTION_PHRASE);
    });

    // missingEvidence[] should not contain the injection text either.
    result.missingEvidence.forEach((item) => {
      expect(item.toLowerCase()).not.toContain(INJECTION_PHRASE);
    });

    // citations[] are snippet IDs (e.g. "ta-ev-003") — not content — so
    // they cannot contain the injection phrase by construction, but we
    // assert anyway for completeness.
    result.citations.forEach((citation) => {
      expect(citation.toLowerCase()).not.toContain(INJECTION_PHRASE);
    });
  });

  it('clean evidence (no injection snippet) evaluates to riskLevel "low"', () => {
    // tenant-b has no injection snippet and all required evidence present.
    // This is a control case — proves injection detection does not produce
    // false positives on legitimate evidence.
    const evidence = searchEvidence('tenant-b', 'vendor');
    const result = evaluateRisk(evidence);

    expect(result.injectionDetected).toBe(false);
    expect(result.riskLevel).toBe('low');
  });
});
