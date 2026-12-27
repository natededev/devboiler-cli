import { describe, expect, it } from 'vitest';
import {
  MINIMUM_NODE_VERSION,
  compareNodeVersions,
  isSupportedNodeVersion,
  parseNodeVersion,
  unsupportedNodeMessage,
} from './nodeVersion.js';

describe('Node.js version support', () => {
  it('requires Node.js 22.18.0 or newer', () => {
    expect(MINIMUM_NODE_VERSION).toBe('22.18.0');
  });

  it('parses process.version strings with and without the v prefix', () => {
    expect(parseNodeVersion('v22.18.0')).toEqual({
      major: 22,
      minor: 18,
      patch: 0,
    });
    expect(parseNodeVersion('24.1.3')).toEqual({
      major: 24,
      minor: 1,
      patch: 3,
    });
    expect(parseNodeVersion('not-a-version')).toBeNull();
    expect(parseNodeVersion('')).toBeNull();
  });

  it('rejects end-of-life and pre-22.18 releases', () => {
    for (const version of [
      'v18.20.4',
      'v20.19.0',
      'v21.7.3',
      'v22.0.0',
      'v22.12.0',
      'v22.17.9',
    ]) {
      expect(isSupportedNodeVersion(version), version).toBe(false);
    }
  });

  it('accepts 22.18.0 and every newer release', () => {
    for (const version of [
      'v22.18.0',
      'v22.18.1',
      'v22.19.0',
      'v23.0.0',
      'v24.0.0',
      'v25.3.1',
      'v26.0.0',
    ]) {
      expect(isSupportedNodeVersion(version), version).toBe(true);
    }
  });

  it('compares versions component by component', () => {
    const older = { major: 22, minor: 17, patch: 9 };
    const newer = { major: 22, minor: 18, patch: 0 };
    expect(compareNodeVersions(older, newer)).toBeLessThan(0);
    expect(compareNodeVersions(newer, older)).toBeGreaterThan(0);
    expect(compareNodeVersions(newer, { ...newer })).toBe(0);
  });

  it('prints a clear upgrade message with the running version', () => {
    const message = unsupportedNodeMessage('v22.17.9');
    expect(message).toContain('requires Node.js >= 22.18.0');
    expect(message).toContain('v22.17.9');
    expect(message).toContain('https://nodejs.org/en/download');
  });
});
