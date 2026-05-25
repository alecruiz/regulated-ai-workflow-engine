# Production Notes

Design decisions made for this exercise and how they would change at scale.

---

## Authentication & authorisation

**Now:** `userId` and `role` are trusted strings passed in by the caller.
There is no token verification.

**Production:** Every `runWorkflow` call should arrive with a verified JWT
(or equivalent) containing `tenantId`, `userId`, and `role` claims signed by
the identity provider. The orchestrator should extract these from the token
rather than accepting them as raw input — otherwise any caller can claim any
identity. Role-based access control (RBAC) should gate which roles may call
`markVendorApproved` at all, before risk evaluation even runs.

---

## Tenant isolation at scale

**Now:** Isolation is enforced by a runtime `tenantId === snippet.tenantId`
filter inside `searchEvidence`. All tenants share the same in-memory object.

**Production:**
- **Database row-level security (RLS):** Every query carries a `WHERE
  tenant_id = $1` clause enforced at the DB layer, not the application layer.
  PostgreSQL RLS policies, for example, can make cross-tenant leaks impossible
  even if the application has a bug.
- **Separate schemas or databases per tenant** for high-compliance
  environments (financial, healthcare).
- **Network isolation:** tenant workloads run in separate VPCs or namespaces
  so a bug in one tenant's processing cannot affect another's data in transit.
- **Integration tests** that hit the actual DB with two tenant identities and
  assert no cross-tenant rows are returned, run on every deploy.

---

## Audit storage

**Now:** `AuditEvent[]` in a module-level array. Lost on process restart.

**Production:**
- Write to an **append-only, immutable store**: AWS CloudTrail, an
  append-only PostgreSQL table (no `UPDATE`/`DELETE` granted to the app user),
  or a WORM (Write Once Read Many) object store.
- **Structured log forwarding:** emit each audit event as a structured JSON
  log line (e.g. via Winston/Pino) and ship to a SIEM (Splunk, Datadog,
  Elastic) for alerting and long-term retention.
- **Retention policy:** regulatory requirements often mandate 7 years for
  financial audit trails. Storage tier (hot → warm → cold archive) should be
  automated.
- **Tamper evidence:** consider signing each event with an HMAC or writing
  to a blockchain-anchored ledger for high-assurance compliance.

---

## Observability

**Now:** `console.log` statements in `executeMockAction`.

**Production:**
- **Structured logging** at every function boundary: `searchEvidence` start/
  end, `evaluateRisk` result (without raw evidence content), gate decision,
  action result.
- **Distributed tracing** (OpenTelemetry): each `runWorkflow` call should
  emit a trace span with `tenantId`, `riskLevel`, and `actionStatus` as
  attributes. Child spans cover each of the five sub-functions.
- **Metrics:** emit counters for `workflow.runs`, `workflow.blocked`,
  `workflow.injection_detected`, and `workflow.approvals` to a metrics
  backend. Alert on spikes in `injection_detected`.
- **Error tracking:** unhandled exceptions should route to Sentry or
  equivalent, tagged with `tenantId` (but not with PII).

---

## Retries & idempotency

**Now:** Calling `runWorkflow` twice with the same input runs the action
twice. `executeMockAction` has no guard against double-execution.

**Production:**
- **Idempotency key:** the caller supplies a UUID per request. The engine
  checks whether that key already exists in the audit log before executing.
  If found, return the previous result without re-running.
- **Exactly-once execution:** for state-mutating actions (like approving a
  vendor), wrap the DB write in a transaction keyed on the idempotency token.
- **Retry policy:** network calls to downstream services (LLM, evidence DB)
  should use exponential backoff with jitter. The orchestrator should not
  retry the full workflow on a partial failure — it should resume from the
  failed step using the stored intermediate state.

---

## Rate limiting

**Now:** No rate limiting. Any caller can flood the endpoint.

**Production:**
- **Per-tenant rate limits** at the API gateway layer (e.g. 100 workflow
  runs/minute per tenant). Prevents one tenant from starving others.
- **Per-user limits** for interactive use cases (e.g. 10 runs/minute per
  userId) to block credential-stuffing or automated abuse.
- **Cost-based throttling:** if `searchEvidence` calls an LLM or vector DB,
  track token consumption per tenant and enforce monthly caps.

---

## Compliance controls

**Now:** Risk evaluation is deterministic and rule-based (regex + tag checks).

**Production:**
- **Audit trail completeness:** every access to evidence (not just
  `runWorkflow`) should be logged. SOC 2 Type II and ISO 27001 require
  demonstrating that access controls work — not just that they exist.
- **Data residency:** evidence for EU tenants must not leave EU regions.
  `searchEvidence` should route to the correct regional endpoint based on
  `tenantId` metadata.
- **Separation of duties:** the user who submits a vendor for approval must
  not be the same user who appears in `approvedBy`. This should be enforced
  by comparing `userId` and `approvedBy` in `requestOrVerifyApproval`.
- **Penetration testing:** the injection-detection regex should be reviewed
  by a red team on a regular cadence, as new injection patterns emerge.
- **Model governance:** if `evaluateRisk` is replaced by an LLM call, the
  model version, temperature, and system prompt must be recorded in the audit
  event so evaluations are reproducible.
