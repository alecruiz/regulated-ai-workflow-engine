/**
 * executeMockAction.ts
 *
 * Simulates execution of a regulated action within a tenant's scope.
 *
 * Supported actions:
 *   markVendorApproved — sets the first pending vendor's status to 'approved'
 *
 * PRECONDITION: this function must only be called AFTER requestOrVerifyApproval()
 * returns true. The orchestrator enforces this; this module does not re-check.
 *
 * WHY a mock: the spec requires in-memory only. In production this would call
 * a transactional service with idempotency keys to prevent double-execution.
 */

import { ActionStatus } from '../types';
import { dataStore } from '../data';

/** Set of actions this engine currently supports. */
const SUPPORTED_ACTIONS = new Set(['markVendorApproved']);

/**
 * Execute a mock action scoped to a single tenant.
 *
 * @param action   — action identifier (e.g. 'markVendorApproved')
 * @param tenantId — tenant context for any in-memory state mutations
 * @returns        — 'executed' on success, 'blocked' for unknown actions
 */
export function executeMockAction(
  action: string,
  tenantId: string
): ActionStatus {
  // Return 'blocked' for unrecognised actions rather than throwing.
  // WHY: the orchestrator treats any non-'executed' status as a blocked run
  // and writes an audit event accordingly, avoiding silent failures.
  if (!SUPPORTED_ACTIONS.has(action)) {
    console.warn(
      `[executeMockAction] Unknown action "${action}" for tenant ${tenantId}`
    );
    return 'blocked';
  }

  switch (action) {
    case 'markVendorApproved': {
      const tenantData = dataStore[tenantId];
      if (!tenantData) {
        console.warn(
          `[executeMockAction] No data found for tenant ${tenantId}`
        );
        return 'blocked';
      }

      // Find the first pending vendor and mark it approved.
      // In production: target a specific vendorId from WorkflowInput and
      // use a DB transaction to prevent race conditions.
      const vendor = tenantData.vendors.find((v) => v.status === 'pending');
      if (vendor) {
        vendor.status = 'approved';
        console.log(
          `[MOCK ACTION] markVendorApproved → vendor "${vendor.name}" ` +
            `(${vendor.id}) approved for tenant ${tenantId}`
        );
      } else {
        console.log(
          `[MOCK ACTION] markVendorApproved → no pending vendors found ` +
            `for tenant ${tenantId}`
        );
      }
      return 'executed';
    }

    default:
      // TypeScript exhaustiveness safety — should never reach here
      // if SUPPORTED_ACTIONS is kept in sync with the switch.
      return 'blocked';
  }
}
