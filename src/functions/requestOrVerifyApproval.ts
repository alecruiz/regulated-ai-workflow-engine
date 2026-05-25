/**
 * requestOrVerifyApproval.ts
 *
 * Gate function: decides whether a workflow may proceed based on risk level
 * and the presence/validity of a human approver.
 *
 * Rules:
 *   low / medium → approval not required; always returns true
 *   high         → approvedBy must be a non-empty string AND must appear in
 *                  the tenant's validApprovers list
 *
 * WHY validate against a per-tenant list (not just non-empty string):
 * A caller could supply any string (e.g. "anyone", "true") to bypass the
 * gate. Checking against a known list closes that loophole. The list is
 * per-tenant so tenant-a's approvers cannot approve tenant-b actions.
 */

import { RiskLevel } from '../types';
import { getValidApprovers } from '../data';

/**
 * @param riskLevel  — output of evaluateRisk()
 * @param tenantId   — used to look up the tenant's valid approvers list
 * @param approvedBy — optional human approver ID supplied by the caller
 * @returns          — true if the action may proceed; false if blocked
 */
export function requestOrVerifyApproval(
  riskLevel: RiskLevel,
  tenantId: string,
  approvedBy?: string
): boolean {
  // Low and medium risk: no human approval required.
  if (riskLevel === 'low' || riskLevel === 'medium') {
    return true;
  }

  // High risk: approvedBy must be present and recognised.
  if (!approvedBy || approvedBy.trim() === '') {
    return false;
  }

  const validApprovers = getValidApprovers(tenantId);
  const isValid = validApprovers.includes(approvedBy.trim());

  // WHY not throw on invalid approver: returning false lets the orchestrator
  // write a 'blocked' audit event with context, rather than crashing the run.
  return isValid;
}
