/**
 * Node.js version support.
 *
 * create-vite requires `^20.19.0 || >=22.12.0`, Node 18 and 20 are end of
 * life, and the monthly maintenance lines are 22 and 24. DevBoiler therefore
 * supports Node.js >= 22.12.0 and refuses to run anywhere else.
 */
export const MINIMUM_NODE_VERSION = '22.12.0';

export interface ParsedNodeVersion {
  major: number;
  minor: number;
  patch: number;
}

/**
 * Parse a `process.version`-style string ("v22.12.0" or "22.12.0").
 * Returns null when the string cannot be understood.
 */
export function parseNodeVersion(version: string): ParsedNodeVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim());
  if (!match) {
    return null;
  }
  const major = Number.parseInt(match[1] ?? '', 10);
  const minor = Number.parseInt(match[2] ?? '', 10);
  const patch = Number.parseInt(match[3] ?? '', 10);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) {
    return null;
  }
  return { major, minor, patch };
}

/**
 * Compare two parsed versions: negative when `a < b`, positive when `a > b`,
 * zero when they are equal.
 */
export function compareNodeVersions(
  a: ParsedNodeVersion,
  b: ParsedNodeVersion
): number {
  if (a.major !== b.major) {
    return a.major - b.major;
  }
  if (a.minor !== b.minor) {
    return a.minor - b.minor;
  }
  return a.patch - b.patch;
}

/**
 * Whether a Node.js version satisfies the supported baseline (>= 22.12.0).
 */
export function isSupportedNodeVersion(
  version: string,
  minimum: string = MINIMUM_NODE_VERSION
): boolean {
  const parsed = parseNodeVersion(version);
  const parsedMinimum = parseNodeVersion(minimum);
  if (!parsed || !parsedMinimum) {
    return false;
  }
  return compareNodeVersions(parsed, parsedMinimum) >= 0;
}

/**
 * The exact message the CLI and `devboiler doctor` use when the running
 * Node.js version is too old.
 */
export function unsupportedNodeMessage(version: string): string {
  return `DevBoiler requires Node.js >= ${MINIMUM_NODE_VERSION}. You are running ${version}. Upgrade from https://nodejs.org/en/download`;
}
