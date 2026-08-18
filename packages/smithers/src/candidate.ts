import { createHash } from 'node:crypto';
import { parse } from 'yaml';

export interface FrozenCandidateValidation {
  policyName: string;
  requestKey: string;
  lockedTier: 'economy';
  learnerEnabled: false;
  exploreEnabled: false;
  maxDowngradedRequestsPerSession: number;
  sha256: string;
}

function mapping(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

export function validateFrozenCandidate(
  raw: string,
  policyName: string,
  requestKey: string,
): FrozenCandidateValidation {
  let decoded: unknown;
  try {
    decoded = parse(raw);
  } catch (error) {
    throw new Error(
      `candidate must be valid YAML: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const root = mapping(decoded, 'candidate');
  const policies = mapping(root.policies, 'candidate policies');
  const policy = mapping(
    policies[policyName],
    `candidate policy ${policyName}`,
  );
  const routes = mapping(
    policy.routes,
    `candidate policy ${policyName} routes`,
  );
  if (routes[requestKey] !== 'economy') {
    throw new Error(
      `target request key is not locked to economy: ${requestKey}`,
    );
  }
  const adequacy = mapping(
    policy.adequacy,
    `candidate policy ${policyName} adequacy`,
  );
  if (adequacy.enabled !== false) {
    throw new Error('frozen candidate must disable adequacy learning');
  }
  if (adequacy.explore_enabled !== false) {
    throw new Error('frozen candidate must disable exploration');
  }
  const sessionBudget = adequacy.max_downgraded_requests_per_session;
  if (!Number.isSafeInteger(sessionBudget) || Number(sessionBudget) < 1) {
    throw new Error(
      'frozen candidate must cap downgraded requests per session',
    );
  }
  return {
    policyName,
    requestKey,
    lockedTier: 'economy',
    learnerEnabled: false,
    exploreEnabled: false,
    maxDowngradedRequestsPerSession: Number(sessionBudget),
    sha256: createHash('sha256').update(raw).digest('hex'),
  };
}
