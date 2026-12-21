import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createProject } from '../../audio/Clip'
import { summarizeProjectDiff } from '../../state/transactionService'
import {
  formatProjectDiffSummary,
  TransactionHistoryDialog,
} from '../TransactionHistoryDialog'

describe('TransactionHistoryDialog (SSR smoke)', () => {
  it('renders a labeled modal with close action and empty state', () => {
    const html = renderToStaticMarkup(<TransactionHistoryDialog initialOpen />)
    expect(html).toContain('data-testid="transaction-history-dialog"')
    expect(html).toContain('操作记录')
    expect(html).toContain('最近事务与来源日志')
    expect(html).toContain('data-tx-empty')
    expect(html).toContain('data-tx-export')
    expect(html).toContain('导出 JSON')
    expect(html).toContain('关闭')
  })

  it('formats project diff summaries with readable field names and counts', () => {
    const before = createProject()
    const after = createProject()
    after.name = '改名'
    after.tempo = 132
    after.tracks.push({
      ...createProject().tracks[0],
      id: 't_new',
      kind: 'audio',
      name: '新轨',
      color: '#fff',
      gain: 1,
      pan: 0,
      muted: false,
      solo: false,
    })
    after.clips.push({
      kind: 'midi',
      id: 'c_new',
      trackId: 't_new',
      name: 'MIDI',
      startTime: 0,
      duration: 1,
      notes: [],
    })
    const summary = formatProjectDiffSummary(summarizeProjectDiff(before, after))
    expect(summary).toContain('名称')
    expect(summary).toContain('速度')
    expect(summary).toContain('轨道 +1')
    expect(summary).toContain('片段 +1')
    expect(formatProjectDiffSummary(summarizeProjectDiff(before, before))).toBe('无工程变化')
  })
})
