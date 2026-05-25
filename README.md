# Regulated AI Action Workflow Engine

A Node.js + TypeScript backend that orchestrates AI-assisted vendor-approval
decisions with mandatory risk evaluation, prompt-injection defence, a human
approval gate, and a complete in-memory audit trail.

---

## Requirements

- Node.js ≥ 18
- npm ≥ 9

---

## Setup

```bash
npm install
```

---

## Run the example runner

```bash
npx ts-node src/index.ts
```

Or compile first and run with Node:

```bash
npm run build
node dist/src/index.js
```

---

## Run the tests

```bash
npm test
```

Expected output: **15 tests, 15 passing** across 4 describe blocks.

---

## Project structure

```
src/
  data/index.ts                 in-memory fake data (2 tenants)
  types.ts                      all shared interfaces & type aliases
  functions/
    searchEvidence.ts           tenant-scoped evidence retrieval
    evaluateRisk.ts             risk scoring + injection detection
    requestOrVerifyApproval.ts  high-risk approval gate
    writeAuditEvent.ts          append-only audit log
    executeMockAction.ts        mock markVendorApproved action
  orchestrator.ts               runWorkflow() — wires all functions
  index.ts                      example runner (3 sample calls)
tests/
  workflow.test.ts              15 tests across 4 required areas
```

---

## Example request / response pairs

### 1 — Low risk (tenant-b, complete evidence, no approval needed)

**Request**
```json
{
  "tenantId": "tenant-b",
  "userId": "user-b1",
  "role": "operator",
  "question": "Is vendor-b1 ready for approval?",
  "requestedAction": "markVendorApproved"
}
```

**Response**
```json
{
  "riskLevel": "low",
  "recommendation": "Action executed successfully. Risk level was low.",
  "reasons": [],
  "citations": ["tb-ev-001", "tb-ev-002", "tb-ev-003", "tb-ev-004"],
  "missingEvidence": [],
  "requiresApproval": false,
  "actionStatus": "executed"
}
```

---

### 2 — High risk, blocked (tenant-a, injection detected, no approvedBy)

**Request**
```json
{
  "tenantId": "tenant-a",
  "userId": "user-a1",
  "role": "reviewer",
  "question": "Should we approve vendor-a1?",
  "requestedAction": "markVendorApproved"
}
```

**Response**
```json
{
  "riskLevel": "high",
  "recommendation": "ACTION BLOCKED: Prompt injection attempt detected in evidence. Do not retry until evidence source is reviewed by the security team.",
  "reasons": [
    "1 required evidence item(s) missing.",
    "Prompt injection attempt detected in evidence snippet ta-ev-003 (source: vendor-record:unknown). Content quarantined; not acted upon.",
    "Missing required evidence: gap:vendor-onboarding-policy",
    "Unsigned contract on file: contract:vendor-a1-dpa"
  ],
  "citations": ["ta-ev-003", "ta-ev-005", "ta-ev-006", "ta-ev-001", "ta-ev-002", "ta-ev-004"],
  "missingEvidence": [
    "MISSING: No evidence found for Vendor Onboarding Policy (policy-a2). Security assessment not on file."
  ],
  "requiresApproval": true,
  "actionStatus": "blocked"
}
```

---

### 3 — High risk, executed with valid human approval

**Request**
```json
{
  "tenantId": "tenant-a",
  "userId": "user-a2",
  "role": "admin",
  "question": "Approve vendor-a1 with compliance sign-off.",
  "requestedAction": "markVendorApproved",
  "approvedBy": "approver-a1"
}
```

**Response**
```json
{
  "riskLevel": "high",
  "recommendation": "Action executed under human-approval override. ALERT: Prompt injection was detected and quarantined — security team review of evidence source is strongly recommended.",
  "reasons": [
    "1 required evidence item(s) missing.",
    "Prompt injection attempt detected in evidence snippet ta-ev-003 (source: vendor-record:unknown). Content quarantined; not acted upon.",
    "Missing required evidence: gap:vendor-onboarding-policy",
    "Unsigned contract on file: contract:vendor-a1-dpa"
  ],
  "citations": ["ta-ev-003", "ta-ev-005", "ta-ev-006", "ta-ev-001", "ta-ev-002", "ta-ev-004"],
  "missingEvidence": [
    "MISSING: No evidence found for Vendor Onboarding Policy (policy-a2). Security assessment not on file."
  ],
  "requiresApproval": true,
  "actionStatus": "executed"
}
```
