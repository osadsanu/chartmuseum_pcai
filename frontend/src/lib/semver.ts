// Semantic-version helpers. The server already returns versions newest first.

export interface Parsed {
  valid: boolean;
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

export function parse(version: string): Parsed {
  const core = version.trim().replace(/^v/i, '').split('+')[0];
  const dash = core.indexOf('-');
  const numbers = (dash >= 0 ? core.slice(0, dash) : core).split('.');
  const pre = dash >= 0 ? core.slice(dash + 1).split('.') : [];
  const nums = numbers.map((n) => (/^\d+$/.test(n) ? Number(n) : NaN));
  const valid = nums.length <= 3 && nums.every((n) => !Number.isNaN(n));
  return { valid, major: nums[0] || 0, minor: nums[1] || 0, patch: nums[2] || 0, pre };
}

export function compare(a: string, b: string): number {
  const x = parse(a);
  const y = parse(b);
  if (x.valid !== y.valid) return x.valid ? 1 : -1;
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (x[key] !== y[key]) return x[key] - y[key];
  }
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn && Number(p) !== Number(q)) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return a.localeCompare(b);
}

export type ChangeKind = 'major' | 'minor' | 'patch' | 'pre' | 'first' | 'other';

/** Kind of each release, newest first. A stable release is compared with the previous stable
 * release, so 0.3.0 after 0.3.0-rc.1 still counts as a minor release over 0.2.x. */
export function releaseKinds(versions: string[]): ChangeKind[] {
  return versions.map((version, i) => {
    const stable = !parse(version).pre.length;
    const older = versions.slice(i + 1).find((v) => !stable || !parse(v).pre.length);
    return changeKind(version, older);
  });
}

/** What kind of release `newer` was, compared with the release before it. */
export function changeKind(newer: string, older?: string): ChangeKind {
  if (older === undefined) return 'first';
  const a = parse(newer);
  const b = parse(older);
  if (!a.valid || !b.valid) return 'other';
  if (a.pre.length) return 'pre';
  if (a.major !== b.major) return 'major';
  if (a.minor !== b.minor) return 'minor';
  return 'patch';
}

export const KIND_LABEL: Record<ChangeKind, string> = {
  major: 'Major release',
  minor: 'Minor release',
  patch: 'Patch release',
  pre: 'Pre-release',
  first: 'First release',
  other: 'Release',
};
