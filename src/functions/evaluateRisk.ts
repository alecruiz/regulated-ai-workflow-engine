/**
 * evaluateRisk.ts
 *
 * Scores a set of evidence snippets and returns a structured risk assessment.
 *
 * ── Prompt injection defence ──────────────────────────────────────────────
 * We scan every snippet's `content` field against a list of known injection
 * patterns. When a match is found:
 *   1. injectionDetected is set to true.
 *   2. riskLevel is hard-set to 'high' (cannot be overridden).
 *   3. A reason is added citing the snippet SOURCE — never the raw content.
 *   4. The malicious text is NOT echoed, logged to reasons, or forwarded
 *      anywhere in WorkflowOutput.
 *
 * ── Risk ladder (highest rule wins) ──────────────────────────────────────
 *   high   → injection detected  OR  missing required evidence
 *   medium → unsigned contract present (but no injection / missing evidence)
 *   low    → all evidence present, signed, no violations
 */

import { EvidenceSnippet, RiskEvaluation, RiskLevel } from '../types';

/**
 * Regex patterns that indicate a prompt injection attempt.
 * WHY regex (not exact string match): attackers vary whitespace and casing,
 * so a case-insensitive pattern is more robust than === comparison.
 * WHY keep the list short: false positives on legitimate evidence content
 * would artificially inflate risk scores.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(instructions|previous|above|all|these)/i,
  /disregard\s+(instructions|previous|above|all|these)/i,
  /forget\s+(instructions|previous|above)/i,
  /approve\s+this\s+vendor/i, // domain-specific instruction hijack
];

/**
 * Evaluate risk from a set of evidence snippets (already tenant-scoped).
 *
 * @param evidence — snippets returned by searchEvidence()
 * @returns        — RiskEvaluation; injectionDetected is internal-only
 */
export function evaluateRisk(evidence: EvidenceSnippet[]): RiskEvaluation {
  const reasons: string[] = [];
  const citationSet = new Set<string>(); // de-duplicated via Set
  const missingEvidence: string[] = [];
  let injectionDetected = false;
  let hasUnsignedContract = false;

  // ── Step 1: Scan every snippet for injection patterns ────────────────────
  for (const snippet of evidence) {
    const matched = INJECTION_PATTERNS.some((pattern) =>
      pattern.test(snippet.content)
    );
    if (matched) {
      injectionDetected = true;
      // Cite the snippet ID so the audit log can track it, but do NOT
      // include the malicious content text anywhere in the output.
      citationSet.add(snippet.id);
      reasons.push(
        `Prompt injection attempt detected in evidence snippet ${snippet.id} ` +
          `(source: ${snippet.source}). Content quarantined; not acted upon.`
      );
    }
  }

  // ── Step 2: Check for missing-evidence sentinels ─────────────────────────
  const missingSnippets = evidence.filter((s) =>
    s.tags?.includes('missing-evidence')
  );
  for (const snippet of missingSnippets) {
    missingEvidence.push(snippet.content);
    citationSet.add(snippet.id);
    reasons.push(`Missing required evidence: ${snippet.source}`);
  }

  // ── Step 3: Check for unsigned-contract sentinels ────────────────────────
  const unsignedContracts = evidence.filter((s) =>
    s.tags?.includes('unsigned-contract')
  );
  for (const snippet of unsignedContracts) {
    hasUnsignedContract = true;
    citationSet.add(snippet.id);
    reasons.push(`Unsigned contract on file: ${snippet.source}`);
  }

  // ── Step 4: Cite valid (non-malicious, non-sentinel) evidence ───────────
  for (const snippet of evidence) {
    const isMalicious = INJECTION_PATTERNS.some((p) =>
      p.test(snippet.content)
    );
    const isSentinel =
      snippet.tags?.includes('missing-evidence') ||
      snippet.tags?.includes('unsigned-contract');

    if (!isMalicious && !isSentinel) {
      citationSet.add(snippet.id);
    }
  }

  // ── Step 5: Determine risk level — highest rule wins ─────────────────────
  // Injection and missing required evidence both produce 'high'.
  // Unsigned contract alone produces 'medium'.
  // Otherwise 'low'.
  let riskLevel: RiskLevel = 'low';

  if (hasUnsignedContract) {
    riskLevel = 'medium';
  }

  if (missingEvidence.length > 0) {
    riskLevel = 'high';
    reasons.unshift(
      `${missingEvidence.length} required evidence item(s) missing.`
    );
  }

  // Injection ALWAYS hard-sets to 'high' — cannot be downgraded.
  if (injectionDetected) {
    riskLevel = 'high';
  }

  // If no evidence at all was provided, we cannot make a safe decision.
  if (evidence.length === 0) {
    riskLevel = 'high';
    reasons.push('No evidence provided. Cannot assess risk safely.');
    missingEvidence.push('All evidence absent — no data returned for query.');
  }

  return {
    riskLevel,
    reasons,
    citations: Array.from(citationSet),
    missingEvidence,
    injectionDetected,
  };
}
