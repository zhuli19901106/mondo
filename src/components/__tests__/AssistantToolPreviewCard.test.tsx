import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AssistantToolPreviewCard } from '../AssistantToolPreviewCard'
import type { PendingToolPreview } from '../../state/assistantStore'

describe('AssistantToolPreviewCard (SSR smoke)', () => {
  it('renders pending tool name/description/diff and accept/reject controls', () => {
    const preview: PendingToolPreview = {
      id: 'tprev_1',
      callId: 'call_1',
      toolName: 'midi_create_clip',
      description: '创建 MIDI 片段并写入音符',
      diff: {
        changedFields: [],
        tracksAdded: ['t1'],
        tracksRemoved: [],
        tracksChanged: [],
        clipsAdded: ['c1'],
        clipsRemoved: [],
        clipsChanged: [],
        chordsChanged: false,
        seedsChanged: false,
        groupsChanged: false,
        totalChanges: 2,
      },
    }
    const html = renderToStaticMarkup(
      <AssistantToolPreviewCard preview={preview} onAccept={() => {}} onReject={() => {}} />,
    )
    expect(html).toContain('data-tool-preview')
    expect(html).toContain('data-preview-tool="midi_create_clip"')
    expect(html).toContain('midi_create_clip')
    expect(html).toContain('尚未写入工程')
    expect(html).toContain('创建 MIDI 片段并写入音符')
    expect(html).toContain('data-preview-diff')
    expect(html).toContain('轨道 +1')
    expect(html).toContain('片段 +1')
    expect(html).toContain('data-preview-accept')
    expect(html).toContain('接受并执行')
    expect(html).toContain('data-preview-reject')
    expect(html).toContain('拒绝')
  })
})
