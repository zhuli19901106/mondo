import type { AiStoredMessage } from '../api/mondoApi'
import { AudioCard } from './AssistantMarkdown'

function parseJson(text?: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function pretty(text?: string): string {
  if (!text) return '{}'
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function db(value: unknown): string {
  const n = num(value)
  if (n === null) return '—'
  if (n <= -119.9) return '−∞'
  return `${n.toFixed(2)} dB`
}

function fixed(value: unknown, digits = 2): string {
  const n = num(value)
  return n === null ? '—' : n.toFixed(digits)
}

function MetricGrid({ metrics }: { metrics: Record<string, unknown> }) {
  const items: Array<[string, string]> = [
    ['峰值', db(metrics.peakDb)],
    ['RMS', db(metrics.rmsDb)],
    ['峰均比', db(metrics.crestDb)],
    ['立体声相关', fixed(metrics.stereoCorrelation)],
    ['DC 偏移', fixed(metrics.dcOffset, 5)],
    ['削波样本', num(metrics.clippedSamples)?.toLocaleString('zh-CN') ?? '—'],
  ]
  return (
    <div className="assistant-metric-grid">
      {items.map(([label, value]) => (
        <div className="assistant-metric" key={label}>
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  )
}

export function AssistantToolCard({ message }: { message: AiStoredMessage }) {
  const result = asRecord(parseJson(message.toolResult))
  const ok = result?.ok !== false
  const error = typeof result?.error === 'string' ? result.error : ''
  const url = typeof result?.url === 'string' ? result.url : ''
  const fileName = typeof result?.fileName === 'string' ? result.fileName : ''
  const metrics = asRecord(result?.metrics)
  const range = asRecord(result?.range)
  const rangeText =
    range && num(range.startSec) !== null && num(range.endSec) !== null
      ? `${fixed(range.startSec, 2)}s – ${fixed(range.endSec, 2)}s`
      : ''

  return (
    <div className={`assistant-tool-card ${ok ? 'ok' : 'failed'}`}>
      <div className="assistant-tool-head">
        <span className="assistant-tool-badge">工具</span>
        <span className="assistant-tool-name">{message.toolName}</span>
        <span className={`assistant-tool-status ${ok ? 'ok' : 'failed'}`}>
          {ok ? '完成' : '失败'}
        </span>
        {rangeText ? <span className="assistant-tool-range">{rangeText}</span> : null}
      </div>
      {error ? <div className="assistant-tool-error">{error}</div> : null}
      {url && (/\.(mp3|wav|ogg|m4a|flac|aac)([?#].*)?$/i.test(url) || /^blob:/i.test(url)) ? (
        <AudioCard src={url} label={fileName || undefined} />
      ) : null}
      {metrics ? <MetricGrid metrics={metrics} /> : null}
      <details className="assistant-tool-raw">
        <summary>参数与原始结果</summary>
        <div className="assistant-tool-label">参数</div>
        <pre>{pretty(message.toolArgs)}</pre>
        <div className="assistant-tool-label">结果</div>
        <pre>{pretty(message.toolResult).slice(0, 6000)}</pre>
      </details>
    </div>
  )
}
