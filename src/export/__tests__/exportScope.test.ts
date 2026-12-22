import { describe, expect, it } from 'vitest'
import {
  createClip,
  createMidiClip,
  createProject,
  createTrack,
} from '../../audio/Clip'
import {
  DEFAULT_AUDIO_EXPORT_OPTIONS,
  buildSingleExportFileName,
  buildStemExportFileName,
  estimateAudioExportBytes,
  formatExportBytes,
  formatExportDuration,
  getStemTracks,
  joinOutputPath,
  normalizeExportBitDepth,
  normalizeExportFormat,
  normalizeExportMp3Bitrate,
  normalizeExportSampleRate,
  projectForAudioExport,
  resolveAudioExportPlan,
  scopeSupportsStems,
  type AudioExportOptions,
} from '../exportScope'

function fixture() {
  const project = createProject()
  project.name = '导出:测试'
  const t1 = createTrack(0, 'audio', '人声')
  const t2 = createTrack(1, 'audio', '伴奏/吉他?')
  const t3 = createTrack(2, 'midi', 'MIDI')
  project.tracks = [t1, t2, t3]
  const c1 = createClip(t1.id, 'a.wav', 'a.wav', 1.5, 0)
  const c2 = createClip(t2.id, 'b.wav', 'b.wav', 0.5, 2)
  const c3 = createMidiClip(t3.id, [], 1, 0.5)
  project.clips = [c1, c2, c3]
  project.groups = [{ id: 'g1', name: 'g', clipIds: [c1.id, c2.id] }]
  return { project, t1, t2, t3, c1, c2, c3 }
}

describe('R1-D export scope model', () => {
  it('resolves session and estimates WAV 16/24 and MP3 sizes', () => {
    const { project } = fixture()
    const plan = resolveAudioExportPlan({ project, scope: 'session' })
    expect(plan.valid).toBe(true)
    expect(plan.clipCount).toBe(3)
    expect(plan.trackCount).toBe(3)
    expect(plan.hasMidi).toBe(true)
    expect(plan.startSec).toBe(0)
    expect(plan.endSec).toBe(4.5)
    expect(plan.durationSec).toBeCloseTo(4.5, 5)

    const wav16: AudioExportOptions = { ...DEFAULT_AUDIO_EXPORT_OPTIONS, format: 'wav', sampleRate: 48000, bitDepth: 16, channels: 2 }
    expect(estimateAudioExportBytes(plan, wav16)).toBe(44 + 4.5 * 48000 * 2 * 2)
    const wav24: AudioExportOptions = { ...wav16, sampleRate: 44100, bitDepth: 24 }
    expect(estimateAudioExportBytes(plan, wav24)).toBe(44 + 4.5 * 44100 * 2 * 3)
    const mp3: AudioExportOptions = { ...wav16, format: 'mp3', mp3Bitrate: 192 }
    expect(estimateAudioExportBytes(plan, mp3)).toBe(Math.round((4.5 * 192 * 1000) / 8))
  })

  it('resolves time selection to timeline range within current audio clip', () => {
    const { project, c1 } = fixture()
    const plan = resolveAudioExportPlan({
      project,
      scope: 'selection',
      currentClipId: c1.id,
      selection: { clipId: c1.id, startLocal: 0.25, endLocal: 1.25 },
    })
    expect(plan.valid).toBe(true)
    expect(plan.startSec).toBeCloseTo(0.25, 5)
    expect(plan.endSec).toBeCloseTo(1.25, 5)
    expect(plan.durationSec).toBeCloseTo(1.0, 5)
    expect(plan.clipIds).toContain(c1.id)
  })

  it('resolves selected clips tightly and selected tracks with tail', () => {
    const { project, t1, t2, c1, c2 } = fixture()
    const selectedClips = resolveAudioExportPlan({
      project,
      scope: 'selectedClips',
      selectedClipIds: [c2.id, c1.id],
    })
    expect(selectedClips.valid).toBe(true)
    expect(selectedClips.startSec).toBe(0)
    expect(selectedClips.endSec).toBe(2.5)
    expect(selectedClips.clipIds.sort()).toEqual([c1.id, c2.id].sort())
    expect(selectedClips.trackIds).toEqual([t1.id, t2.id])

    const selectedTracks = resolveAudioExportPlan({
      project,
      scope: 'selectedTracks',
      selectedClipIds: [],
      currentTrackId: t1.id,
    })
    expect(selectedTracks.valid).toBe(true)
    expect(selectedTracks.trackIds).toEqual([t1.id])
    expect(selectedTracks.clipIds).toEqual([c1.id])
    expect(selectedTracks.endSec).toBe(3.5)
    expect(selectedTracks.durationSec).toBe(3.5)
  })

  it('reports readable errors for invalid/empty scopes', () => {
    const empty = createProject()
    expect(resolveAudioExportPlan({ project: empty, scope: 'session' })).toMatchObject({
      valid: false,
      error: expect.stringContaining('当前工程为空'),
    })
    expect(resolveAudioExportPlan({ project: empty, scope: 'selection' }).error).toContain('没有时间选区')
    expect(resolveAudioExportPlan({ project: empty, scope: 'selectedTracks' }).error).toContain('请先选择')
    expect(resolveAudioExportPlan({ project: empty, scope: 'selectedClips' }).error).toContain('请先选择')
    const { project, c1 } = fixture()
    expect(
      resolveAudioExportPlan({
        project,
        scope: 'selection',
        selection: { clipId: c1.id, startLocal: 1.5, endLocal: 1.5 },
      }).error,
    ).toContain('时间选区为空')
    expect(
      resolveAudioExportPlan({ project, scope: 'selectedTracks', currentTrackId: 'missing' }).error,
    ).toContain('没有可导出')
  })

  it('filters render project and lists stems with stable file names', () => {
    const { project, t1, t2, t3, c1, c2, c3 } = fixture()
    const plan = resolveAudioExportPlan({ project, scope: 'session' })
    const filtered = projectForAudioExport(project, plan)
    expect(filtered.clips.map((c) => c.id)).toEqual([c1.id, c2.id, c3.id])
    expect(filtered.groups?.[0]?.clipIds).toEqual([c1.id, c2.id])

    const track1Only = projectForAudioExport(project, plan, t1.id)
    expect(track1Only.tracks.map((t) => t.id)).toEqual([t1.id])
    expect(track1Only.clips.map((c) => c.id)).toEqual([c1.id])

    const selected = resolveAudioExportPlan({
      project,
      scope: 'selectedTracks',
      selectedClipIds: [c2.id],
    })
    expect(getStemTracks(project, selected)).toEqual([{ id: t2.id, name: '伴奏/吉他?', ordinal: 2 }])
    expect(scopeSupportsStems('session')).toBe(true)
    expect(scopeSupportsStems('selectedTracks')).toBe(true)
    expect(scopeSupportsStems('selection')).toBe(false)
    expect(scopeSupportsStems('selectedClips')).toBe(false)

    expect(buildSingleExportFileName('导出:测试', 'session', 'wav')).toBe('导出_测试_mix.wav')
    expect(buildSingleExportFileName('a/b', 'selectedClips', 'mp3')).toBe('a_b_clips.mp3')
    expect(buildStemExportFileName('导出:测试', 2, '伴奏/吉他?', 'wav')).toBe(
      '导出_测试_02_伴奏_吉他_.wav',
    )
    expect(joinOutputPath('C:\\out\\', 'x.wav')).toBe('C:\\out\\x.wav')
    expect(joinOutputPath('/tmp/out/', 'x.mp3')).toBe('/tmp/out/x.mp3')
    expect(formatExportDuration(2.5)).toBe('2.50 s')
    expect(formatExportBytes(512)).toBe('512 B')
    expect(formatExportBytes(2048)).toContain('KB')
    expect(formatExportBytes(2 * 1024 * 1024)).toContain('MB')
    expect(formatExportBytes(0)).toBe('0 B')
    expect(normalizeExportFormat('mp3')).toBe('mp3')
    expect(normalizeExportSampleRate('44100')).toBe(44100)
    expect(normalizeExportBitDepth('24')).toBe(24)
    expect(normalizeExportMp3Bitrate('320')).toBe(320)
    expect(normalizeExportBitDepth('bad')).toBe(16)
  })
})
