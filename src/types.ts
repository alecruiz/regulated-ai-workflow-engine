/**
 * types.ts — All shared interfaces and type aliases for the
 * Regulated AI Action Workflow Engine.
 *
 * WHY a single types file: keeps the type surface small and visible,
 * makes it easy for a reviewer to understand the whole data model at a
 * glance, and avoids circular imports between modules.
 */

// ─── Primitive aliases ────────────────────────────────────────────────────────

/** Risk level: ordinal scale used throughout the engine */
export type RiskLevel = 'low' | 'medium' | 'high';

/**
 * Final status of the requested action for a given workflow run.
 * - executed      → approval gate passed; action ran
 * - blocked       → approval gate failed; action did NOT run
 * - pending_approval → (future) async approval flow not yet resolved
 */
export type ActionStatus = 'executed' | 'blocked' | 'pending_approval';

// ─── Workflow I/O ─────────────────────────────────────────────────────────────

/**
 * Input to runWorkflow(). All fields are required except approvedBy,
 * which must be supplied by the caller for high-risk actions.
 */
export interface WorkflowInput {
  tenantId: string;    // which tenant's data scope to use
  userId: string;      // who is making the request
  role: string;        // user's role (e.g. 'admin', 'reviewer', 'auditor')
  question: string;    // natural-language question driving the workflow
  requestedAction: string; // action identifier, e.g. 'markVendorApproved'
  approvedBy?: string; // human approver ID — required for high-risk actions
}

/**
 * Canonical output shape for every workflow run.
 * This is the contract the orchestrator validates before returning.
 */
export interface WorkflowOutput {
  riskLevel: RiskLevel;
  recommendation: string;  // human-readable next-step guidance
  reasons: string[];       // why this risk level was assigned
  citations: string[];     // evidence snippet IDs / source labels used
  missingEvidence: string[]; // descriptions of evidence that was absent
  requiresApproval: boolean;
  actionStatus: ActionStatus;
}

// ─── Evidence ─────────────────────────────────────────────────────────────────

/**
 * A piece of evidence retrieved from a tenant's data scope.
 * Tenant isolation is enforced by the tenantId field — searchEvidence()
 * must NEVER return snippets whose tenantId doesn't match the caller's.
 */
export interface EvidenceSnippet {
  id: string;
  tenantId: string;
  source: string;   // e.g. 'policy:data-privacy', 'contract:vendor-x'
  content: string;
  tags?: string[];  // optional semantic tags for query matching
}

// ─── Risk evaluation ──────────────────────────────────────────────────────────

/**
 * Internal result of evaluateRisk().
 *
 * injectionDetected is an INTERNAL flag only — it is NOT forwarded to
 * WorkflowOutput.  When true it hard-sets riskLevel to 'high' and adds
 * a reason string, but the raw injection text is never acted upon.
 */
export interface RiskEvaluation {
  riskLevel: RiskLevel;
  reasons: string[];
  citations: string[];
  missingEvidence: string[];
  injectionDetected: boolean; // internal only — never leaks to caller
}

// ─── Audit ────────────────────────────────────────────────────────────────────

/**
 * A single immutable entry in the in-memory audit log.
 * Every workflow run — including blocked attempts — must produce one.
 *
 * WHY include injectionDetected: audit consumers (SIEM, compliance team)
 * need to know when an injection was attempted, even if neutralised.
 */
export interface AuditEvent {
  id: string;                // UUID — unique per event
  timestamp: string;         // ISO 8601 UTC
  tenantId: string;
  userId: string;
  role: string;
  requestedAction: string;
  riskLevel: RiskLevel;
  requiresApproval: boolean;
  approvedBy?: string;       // undefined when not provided or not required
  actionStatus: ActionStatus;
  injectionDetected: boolean;
  evidenceIds: string[];     // IDs of snippets used in risk evaluation
  notes?: string;            // optional freeform notes (e.g. 'approval invalid')
}

// ─── Tenant data model ────────────────────────────────────────────────────────

/** A vendor record scoped to a tenant */
export interface Vendor {
  id: string;
  tenantId: string;
  name: string;
  status: 'pending' | 'approved' | 'rejected';
}

/**
 * A compliance policy document scoped to a tenant.
 * required=true means absence of this policy in evidence → elevated risk.
 */
export interface Policy {
  id: string;
  tenantId: string;
  name: string;
  content: string;
  required: boolean;
}

/**
 * A contract between a tenant and a vendor.
 * signedDate undefined → contract exists but is unsigned → evidence gap.
 */
export interface Contract {
  id: string;
  tenantId: string;
  vendorId: string;
  terms: string;
  signedDate?: string; // ISO 8601 date; undefined = not yet signed
}

/** All data belonging to a single tenant */
export interface TenantData {
  vendors: Vendor[];
  policies: Policy[];
  contracts: Contract[];
  evidence: EvidenceSnippet[];
  validApprovers: string[]; // user IDs that may approve high-risk actions
}

/** Central in-memory data store, keyed by tenantId */
export type DataStore = Record<string, TenantData>;
