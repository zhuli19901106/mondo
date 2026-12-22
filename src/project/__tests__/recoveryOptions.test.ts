import { describe, expect, it } from 'vitest'
import {
  DEFAULT_AUTO_RECOVERY_INTERVAL_MS,
  MAX_AUTO_RECOVERY_INTERVAL_MS,
  MIN_AUTO_RECOVERY_INTERVAL_MS,
  normalizeAutoRecoveryEnabled,
  normalizeAutoRecoveryIntervalMs,
} from '../recoveryOptions'

describe('R1-C recovery options', () => {
  it('normalizes enabled flag and clamps interval to 500..10000ms', () => {
    expect(normalizeAutoRecoveryEnabled(undefined)).toBe(true)
    expect(normalizeAutoRecoveryEnabled(false)).toBe(false)
    expect(normalizeAutoRecoveryEnabled('false')).toBe(true)
    expect(normalizeAutoRecoveryIntervalMs(undefined)).toBe(DEFAULT_AUTO_RECOVERY_INTERVAL_MS)
    expect(normalizeAutoRecoveryIntervalMs(Number.NaN)).toBe(DEFAULT_AUTO_RECOVERY_INTERVAL_MS)
    expect(normalizeAutoRecoveryIntervalMs(100)).toBe(MIN_AUTO_RECOVERY_INTERVAL_MS)
    expect(normalizeAutoRecoveryIntervalMs(999999)).toBe(MAX_AUTO_RECOVERY_INTERVAL_MS)
    expect(normalizeAutoRecoveryIntervalMs(777.6)).toBe(778)
  })
})
