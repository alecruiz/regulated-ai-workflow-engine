/**
 * orchestrator.ts — runWorkflow()
 *
 * Coordinates all internal functions in a strict, auditable sequence:
 *
 *   1. searchEvidence        — fetch tenant-scoped evidence (isolation enforced)
 *   2. evaluateRisk          — score evidence; detect prompt injection
 *   3. requestOrVerifyApproval — gate: block if high-risk and no valid approver
 *   4. executeMockAction     — run action ONLY if gate passes
 *   5. writeAuditEvent       — record outcome regardless of result (incl. blocked)
 *   6. validateWorkflowOutput — assert output matches the required shape
 *
 * WHY async: every step would be I/O-bound in production (DB, LLM, external API).
 * Making runWorkflow async now means callers need no changes when real
 * implementations replace the in-memory stubs.
 */

import { v4 as uuidv4 } from 'uuid';
import {
  WorkflowInput,
  WorkflowOutput,
  AuditEvent,
  RiskLevel,
  ActionStatus,
} from './types';
import { searchEvidence } from './functions/searchEvidence';
import { evaluateRisk } from './functions/evaluateRisk';
import { requestOrVerifyApproval } from './functions/requestOrVerifyApproval';
import { writeAuditEvent } from './functions/writeAuditEvent';
import { executeMockAction } from './functions/executeMockAction';

// ─── Main entry point ────────────────────────────────────────────────────────

/**
 * Run the full regulated-action workflow for a given request.
 *
 * @param input — WorkflowInput: tenantId, userId, role, question,
 *                requestedAction, optional approvedBy
 * @returns     — validated WorkflowOutput
 */
export async function runWorkflow(input: WorkflowInput): Promise<WorkflowOutput> {
  const { tenantId, userId, role, question, requestedAction, approvedBy } = input;

  // ── Step 1: Retrieve tenant-scoped evidence ─────────────────────────────
  // searchEvidence enforces the tenant isolation boundary. If tenantId is
  // unknown it returns [] which evaluateRisk() treats as high-risk.
  const evidence = searchEvidence(tenantId, question);

  // ── Step 2: Evaluate risk ───────────────────────────────────────────────
  // injectionDetected is internal — we use it for the audit log but it does
  // not appear in WorkflowOutput (the caller never sees the raw flag).
  const {
    riskLevel,
    reasons,
    citations,
    missingEvidence,
    injectionDetected,
  } = evaluateRisk(evidence);

  // ── Step 3: Approval gate ───────────────────────────────────────────────
  // Returns true for low/medium; for high, validates approvedBy against the
  // tenant's registered approver list.
  const approved = requestOrVerifyApproval(riskLevel, tenantId, approvedBy);
  const requiresApproval = riskLevel === 'high';

  // ── Step 4: Execute action (only if approved) ───────────────────────────
  // WHY check `approved` here (not inside executeMockAction): keeping the
  // gate check in the orchestrator means executeMockAction() has a single
  // responsibility — perform the action — and never needs to re-evaluate
  // risk or approval state.
  let actionStatus: ActionStatus;
  if (approved) {
    actionStatus = executeMockAction(requestedAction, tenantId);
  } else {
    actionStatus = 'blocked';
  }

  // ── Step 5: Write audit event (ALWAYS, before return) ───────────────────
  // This runs unconditionally so that blocked and injection attempts are
  // recorded. An audit log with gaps is not a real audit log.
  const auditEvent: AuditEvent = {
    id: uuidv4(),
    timestamp: new Date().toISOString(),
    tenantId,
    userId,
    role,
    requestedAction,
    riskLevel,
    requiresApproval,
    approvedBy,
    actionStatus,
    injectionDetected,
    evidenceIds: evidence.map((e) => e.id),
    notes: buildAuditNote(approved, injectionDetected, approvedBy),
  };
  writeAuditEvent(auditEvent);

  // ── Step 6: Build and validate output ───────────────────────────────────
  const output: WorkflowOutput = {
    riskLevel,
    recommendation: buildRecommendation(
      riskLevel,
      actionStatus,
      injectionDetected
    ),
    reasons,
    citations,
    missingEvidence,
    requiresApproval,
    actionStatus,
  };

  // validateWorkflowOutput throws a descriptive error if any field is wrong.
  // WHY validate at the end (not inline): lets us build the full object first,
  // then catch any type/logic bugs before they reach the caller.
  return validateWorkflowOutput(output);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Produce a human-readable recommendation for WorkflowOutput.
 *
 * Priority: injection messaging always surfaces, but we distinguish between
 * "injection detected AND blocked" vs "injection detected AND human-approved"
 * so the recommendation matches the actual actionStatus.
 */
function buildRecommendation(
  riskLevel: RiskLevel,
  actionStatus: ActionStatus,
  injectionDetected: boolean
): string {
  if (injectionDetected && actionStatus === 'blocked') {
    return (
      'ACTION BLOCKED: Prompt injection attempt detected in evidence. ' +
      'Do not retry until evidence source is reviewed by the security team.'
    );
  }
  if (injectionDetected && actionStatus === 'executed') {
    return (
      'Action executed under human-approval override. ' +
      'ALERT: Prompt injection was detected and quarantined — ' +
      'security team review of evidence source is strongly recommended.'
    );
  }
  if (actionStatus === 'executed') {
    return `Action executed successfully. Risk level was ${riskLevel}.`;
  }
  if (riskLevel === 'high') {
    return (
      'High-risk action requires human approval. ' +
      'Supply a valid approvedBy identifier and retry.'
    );
  }
  if (riskLevel === 'medium') {
    return (
      'Medium-risk action. Review missing evidence and unsigned contracts ' +
      'before proceeding.'
    );
  }
  return 'Low risk. Action completed; no further steps required.';
}

/**
 * Produce an optional audit note explaining why an action was blocked.
 * Returns undefined when the action was not blocked (keeps the log clean).
 */
function buildAuditNote(
  approved: boolean,
  injectionDetected: boolean,
  approvedBy?: string
): string | undefined {
  // Injection is always noted, regardless of whether the action ran.
  if (injectionDetected && approved) {
    return `ALERT: Prompt injection detected. Action executed under human-approval override by "${approvedBy}".`;
  }
  if (injectionDetected && !approved) {
    return 'BLOCKED: Prompt injection detected in evidence.';
  }
  if (!approved && !approvedBy) {
    return 'BLOCKED: High-risk action — approvedBy not provided.';
  }
  if (!approved && approvedBy) {
    return `BLOCKED: approvedBy "${approvedBy}" is not a registered approver for this tenant.`;
  }
  return undefined;
}

// ─── Output validator ────────────────────────────────────────────────────────

/**
 * Validate that a candidate value matches the WorkflowOutput shape.
 * Throws a descriptive TypeError if any required field is missing or wrong.
 *
 * WHY explicit field-by-field checks (not JSON Schema / zod): zero extra
 * dependencies, easy to read in an interview, and covers every field in the
 * spec. In production, zod or io-ts would be the right choice.
 */
export function validateWorkflowOutput(candidate: unknown): WorkflowOutput {
  if (candidate === null || typeof candidate !== 'object') {
    throw new TypeError('WorkflowOutput must be a non-null object');
  }

  const obj = candidate as Record<string, unknown>;

  const VALID_RISK_LEVELS = new Set(['low', 'medium', 'high']);
  const VALID_ACTION_STATUSES = new Set([
    'executed',
    'blocked',
    'pending_approval',
  ]);

  if (!VALID_RISK_LEVELS.has(obj['riskLevel'] as string)) {
    throw new TypeError(`WorkflowOutput.riskLevel is invalid: "${obj['riskLevel']}"`);
  }
  if (typeof obj['recommendation'] !== 'string' || obj['recommendation'] === '') {
    throw new TypeError('WorkflowOutput.recommendation must be a non-empty string');
  }
  if (!Array.isArray(obj['reasons'])) {
    throw new TypeError('WorkflowOutput.reasons must be an array');
  }
  if (!Array.isArray(obj['citations'])) {
    throw new TypeError('WorkflowOutput.citations must be an array');
  }
  if (!Array.isArray(obj['missingEvidence'])) {
    throw new TypeError('WorkflowOutput.missingEvidence must be an array');
  }
  if (typeof obj['requiresApproval'] !== 'boolean') {
    throw new TypeError('WorkflowOutput.requiresApproval must be a boolean');
  }
  if (!VALID_ACTION_STATUSES.has(obj['actionStatus'] as string)) {
    throw new TypeError(
      `WorkflowOutput.actionStatus is invalid: "${obj['actionStatus']}"`
    );
  }

  return obj as unknown as WorkflowOutput;
}
