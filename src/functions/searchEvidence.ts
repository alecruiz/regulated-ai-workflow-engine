/**
 * searchEvidence.ts
 *
 * Returns tenant-scoped evidence snippets relevant to a query.
 *
 * SECURITY INVARIANT: this function must only return snippets whose
 * tenantId strictly equals the caller-supplied tenantId. A cross-tenant
 * leak is a P0 security defect and is tested explicitly in workflow.test.ts.
 *
 * MOCK NOTE: In this in-memory implementation we return ALL evidence for the
 * tenant rather than filtering by query. With only 4–6 snippets per tenant,
 * keyword filtering would risk hiding critical evidence (missing-evidence or
 * injection sentinels) from evaluateRisk(). In production, `query` would be
 * forwarded to a vector/semantic search layer.
 */

import { EvidenceSnippet } from '../types';
import { dataStore } from '../data';

/**
 * Retrieve all evidence snippets within a single tenant's data scope.
 *
 * @param tenantId — the requesting tenant; enforces the isolation boundary
 * @param query    — search query (reserved for production semantic search)
 * @returns        — array of EvidenceSnippets; empty array for unknown tenant
 */
export function searchEvidence(
  tenantId: string,
  _query: string          // prefixed _ to signal intentionally unused in mock
): EvidenceSnippet[] {
  const tenantData = dataStore[tenantId];

  // WHY return [] instead of throwing on unknown tenantId: an unknown tenant
  // should surface as "no evidence → high risk", not a crashable error. Throwing
  // here would require every caller to wrap in try/catch for a non-exceptional case.
  if (!tenantData) return [];

  // Belt-and-suspenders filter: even though data is already keyed by tenantId,
  // we re-check every snippet. This defends against data-entry bugs where a
  // snippet might accidentally carry the wrong tenantId.
  return tenantData.evidence.filter(
    (snippet) => snippet.tenantId === tenantId
  );
}
