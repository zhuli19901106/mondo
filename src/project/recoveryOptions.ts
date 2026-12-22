// R1-C：自动恢复快照偏好（应用级 state.json，不写工程 schema）。

export const MIN_AUTO_RECOVERY_INTERVAL_MS = 500
export const MAX_AUTO_RECOVERY_INTERVAL_MS = 10000
export const DEFAULT_AUTO_RECOVERY_INTERVAL_MS = 1200

export function normalizeAutoRecoveryEnabled(value: unknown): boolean {
  return typeof value === 'boolean' ? value : true
}

export function normalizeAutoRecoveryIntervalMs(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return DEFAULT_AUTO_RECOVERY_INTERVAL_MS
  return Math.max(
    MIN_AUTO_RECOVERY_INTERVAL_MS,
    Math.min(MAX_AUTO_RECOVERY_INTERVAL_MS, Math.round(num)),
  )
}
