/**
 * writeAuditEvent.ts
 *
 * Append-only in-memory audit log.
 *
 * Every workflow run — including blocked attempts and injection detections —
 * must produce exactly one AuditEvent. This is enforced by the orchestrator,
 * not by this module (single-responsibility).
 *
 * WHY append-only array: preserves insertion order for chronological replay,
 * matches how a real audit table behaves, and makes test assertions simple
 * ("was this event written?").
 *
 * In production: write to an immutable store (CloudTrail, WORM log,
 * append-only DB table). The in-memory slice returned by getAuditLog() maps
 * cleanly to a SELECT * FROM audit_events query.
 */

import { AuditEvent } from '../types';

// Module-level singleton — private to this module.
// All writes must go through writeAuditEvent() to preserve the append-only
// invariant. Direct mutation of the array from outside is not possible.
const auditLog: AuditEvent[] = [];

/**
 * Append one audit event to the in-memory log.
 * This function is intentionally synchronous: audit writes must never be
 * fire-and-forget; they must complete before the orchestrator returns.
 *
 * @param event — the fully-constructed AuditEvent to record
 */
export function writeAuditEvent(event: AuditEvent): void {
  auditLog.push(event);
}

/**
 * Return a shallow copy of the audit log (read-only snapshot).
 * Callers get a stable array they can iterate; mutations don't affect the log.
 */
export function getAuditLog(): ReadonlyArray<AuditEvent> {
  return auditLog.slice();
}

/**
 * Clear the audit log — for test teardown only.
 * WHY exported: Jest needs a clean slate between test cases to avoid
 * log pollution across tests.
 */
export function clearAuditLog(): void {
  auditLog.length = 0;
}
