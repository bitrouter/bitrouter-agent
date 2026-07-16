/**
 * Secret scrubbing for zero-leak safety. BitRouter configs may carry literal API
 * keys (placeholders are optional), so before we (a) embed a user's config in a
 * model prompt or (b) write a model-produced config as an artifact, we
 * redact/verify that no real credential rides along. Invariant #2: emitted
 * config uses `${VAR}` placeholders only.
 */

/** A line whose key names a credential field. Captures: indent, key, sep, value. */
const SECRET_KEY_LINE =
  /^(\s*(?:-\s*)?)(api[_-]?key|apikey|authorization|auth[_-]?token|access[_-]?token|secret[_-]?key|secret|password|passwd|bearer[_-]?token|token)(\s*:\s*)(.+?)\s*$/i;

/** Inline provider-key shapes that must never appear literally, anywhere. */
const INLINE_SECRET =
  /\b(sk-[A-Za-z0-9_-]{16,}|brvk_[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,})\b/g;

const PLACEHOLDER_ONLY = /^\$\{[^}]+\}$/;

function unquote(v: string): string {
  const t = v.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

/** True when a credential field's value is a literal (not empty, not `${VAR}`). */
function isLiteralValue(rawValue: string): boolean {
  const v = unquote(rawValue);
  if (v === '' || /^(~|null|nil)$/i.test(v)) return false;
  return !PLACEHOLDER_ONLY.test(v);
}

/**
 * Find credential literals in a config blob — used to REJECT a model-produced
 * artifact before it is written. Returns short, non-revealing descriptors.
 */
export function findSecretLiterals(text: string): string[] {
  const hits: string[] = [];
  for (const line of text.split('\n')) {
    const m = SECRET_KEY_LINE.exec(line);
    if (m && isLiteralValue(m[4]))
      hits.push(`${m[2].toLowerCase()}: <literal>`);
  }
  INLINE_SECRET.lastIndex = 0;
  let im: RegExpExecArray | null;
  while ((im = INLINE_SECRET.exec(text)) !== null) {
    hits.push(`${im[1].slice(0, 6)}…`);
  }
  return [...new Set(hits)];
}

/**
 * Redact credential literals to `${REDACTED}` — used before embedding a user's
 * config in a model prompt so real keys never leave the machine.
 */
export function redactSecrets(text: string): string {
  const scrubbed = text
    .split('\n')
    .map((line) => {
      const m = SECRET_KEY_LINE.exec(line);
      if (m && isLiteralValue(m[4])) return `${m[1]}${m[2]}${m[3]}\${REDACTED}`;
      return line;
    })
    .join('\n');
  return scrubbed.replace(INLINE_SECRET, () => '${REDACTED}');
}
