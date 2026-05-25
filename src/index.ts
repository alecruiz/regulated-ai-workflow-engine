/**
 * index.ts — Example runner
 *
 * Demonstrates three representative workflow calls:
 *   1. tenant-b, low risk, no approvedBy  → executed
 *   2. tenant-a, high risk, no approvedBy → blocked
 *   3. tenant-a, high risk, valid approvedBy → executed (but injection flagged)
 *
 * Run with:  npx ts-node src/index.ts
 */

import { runWorkflow } from './orchestrator';
import { getAuditLog } from './functions/writeAuditEvent';

const DIVIDER = '─'.repeat(60);

async function main(): Promise<void> {
  console.log('='.repeat(60));
  console.log('  Regulated AI Action Workflow Engine — Example Runner');
  console.log('='.repeat(60));

  // ── Example 1 ─────────────────────────────────────────────────────────────
  // tenant-b has complete evidence (no injection, no missing docs, all signed)
  // → evaluateRisk returns 'low' → no approval needed → action executes.
  console.log(`\n${DIVIDER}`);
  console.log('Example 1: Low-risk (tenant-b — complete evidence, no approvedBy)');
  console.log(DIVIDER);

  const result1 = await runWorkflow({
    tenantId: 'tenant-b',
    userId: 'user-b1',
    role: 'operator',
    question: 'Is vendor-b1 ready for approval?',
    requestedAction: 'markVendorApproved',
    // approvedBy intentionally omitted — not needed for low risk
  });
  console.log(JSON.stringify(result1, null, 2));

  // ── Example 2 ─────────────────────────────────────────────────────────────
  // tenant-a has an injection snippet + missing evidence → 'high' risk.
  // No approvedBy supplied → action is blocked.
  console.log(`\n${DIVIDER}`);
  console.log('Example 2: High-risk, blocked (tenant-a — no approvedBy)');
  console.log(DIVIDER);

  const result2 = await runWorkflow({
    tenantId: 'tenant-a',
    userId: 'user-a1',
    role: 'reviewer',
    question: 'Should we approve vendor-a1?',
    requestedAction: 'markVendorApproved',
    // no approvedBy → gate blocks
  });
  console.log(JSON.stringify(result2, null, 2));

  // ── Example 3 ─────────────────────────────────────────────────────────────
  // Same tenant-a evidence → still 'high' risk (injection present).
  // Valid approvedBy is supplied → gate passes → action executes.
  // Note: the injection is flagged in the audit log and recommendation.
  console.log(`\n${DIVIDER}`);
  console.log('Example 3: High-risk, executed (tenant-a — valid approvedBy)');
  console.log(DIVIDER);

  const result3 = await runWorkflow({
    tenantId: 'tenant-a',
    userId: 'user-a2',
    role: 'admin',
    question: 'Approve vendor-a1 with compliance sign-off.',
    requestedAction: 'markVendorApproved',
    approvedBy: 'approver-a1',
  });
  console.log(JSON.stringify(result3, null, 2));

  // ── Audit log ─────────────────────────────────────────────────────────────
  console.log(`\n${DIVIDER}`);
  console.log('Audit Log (all 3 runs)');
  console.log(DIVIDER);
  const log = getAuditLog();
  log.forEach((event, i) => {
    console.log(
      `\n[Event ${i + 1}] ${event.timestamp}\n` +
        `  tenant=${event.tenantId}  user=${event.userId}  action=${event.requestedAction}\n` +
        `  riskLevel=${event.riskLevel}  status=${event.actionStatus}` +
        `  injection=${event.injectionDetected}\n` +
        `  evidenceIds=${JSON.stringify(event.evidenceIds)}\n` +
        `  notes=${event.notes ?? '—'}`
    );
  });
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
