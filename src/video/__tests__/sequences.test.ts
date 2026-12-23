import { describe, expect, it } from 'vitest'
import {
  createClip,
  createMidiClip,
  createMidiNote,
  createProject,
  createTrack,
  type AudioClip,
  type AudioTrack,
} from '../../audio/Clip'
import { createVisualClip, createVisualTrack } from '../model'
import {
  createVisualSequence,
  deleteVisualSequence,
  duplicateVisualSequence,
  listVisualSequences,
  renameVisualSequence,
  switchVisualSequence,
} from '../sequences'
import { fromPersisted, toPersisted } from '../../project/schema'

function projectWithClip() {
  const project = createProject()
  const track = createVisualTrack(0, 'V1')
  const clip = createVisualClip({
    id: 'c1',
    trackId: track.id,
    kind: 'image',
    name: 'Hero',
    mediaId: 'mi',
    startTime: 0,
    duration: 2,
  })
  project.visualTracks = [track]
  project.visualClips = [clip]
  return project
}

describe('R2-D multi visual sequences', () => {
  it('creates blank/copied sequences, switches with snapshot restore, renames and dedupes', () => {
    let project = projectWithClip()
    expect(listVisualSequences(project)).toEqual([
      {
        id: 'seq_main',
        name: '主序列',
        active: true,
        trackCount: 1,
        clipCount: 1,
        audioTrackCount: 0,
        audioClipCount: 0,
        midiClipCount: 0,
        durationSec: 2,
      },
    ])

    const blank = createVisualSequence(project, { name: '空序列' })
    expect(blank.ok).toBe(true)
    project = blank.project!
    expect(project.visualClips).toEqual([])
    expect(project.activeSequenceName).toBe('空序列')
    expect(listVisualSequences(project).map((item) => [item.name, item.active])).toEqual([
      ['空序列', true],
      ['主序列', false],
    ])

    const copied = createVisualSequence(project, { name: '副本序列', copyCurrent: true })
    expect(copied.ok).toBe(true)
    project = copied.project!
    expect(project.visualClips).toHaveLength(0)

    const back = switchVisualSequence(project, 'seq_main')
    expect(back.ok).toBe(true)
    project = back.project!
    expect(project.visualClips).toHaveLength(1)
    expect(project.activeSequenceName).toBe('主序列')
    expect(switchVisualSequence(project, 'seq_main').project).toBe(project)
    expect(switchVisualSequence(project, 'missing').ok).toBe(false)

    const renamed = renameVisualSequence(project, 'seq_main', '成片')
    expect(renamed.ok).toBe(true)
    project = renamed.project!
    expect(project.activeSequenceName).toBe('成片')
    expect(renameVisualSequence(project, 'seq_main', '成片').ok).toBe(false)
    expect(renameVisualSequence(project, 'seq_main', '   ').ok).toBe(false)

    const duplicated = duplicateVisualSequence(project)
    expect(duplicated.ok).toBe(true)
    const dupId = duplicated.sequenceId!
    project = duplicated.project!
    const summary = listVisualSequences(project)
    expect(summary).toHaveLength(4)
    expect(summary.find((item) => item.id === dupId)?.name).toBe('成片 副本')
  })

  it('keeps audio/MIDI tracks and clips per sequence and persists them with media references', () => {
    const project = projectWithClip()
    const audioTrack: AudioTrack = createTrack(0, 'audio', 'Voice')
    audioTrack.effects = [
      { id: 'fx1', type: 'gain', enabled: true, params: { gain: 0.5 } },
    ]
    const midiTrack: AudioTrack = createTrack(1, 'midi', 'MIDI')
    midiTrack.instrument = { source: 'built-in:sine', program: 1 }
    const midiClip = createMidiClip(midiTrack.id, [createMidiNote(60, 0, 1)], 2, 0, 'M')
    const audioClip: AudioClip = {
      ...createClip(audioTrack.id, 'A tone', 'tone_a', 2, 0),
      buffer: undefined,
    }
    project.tracks = [audioTrack, midiTrack]
    project.clips = [audioClip, midiClip]
    project.media = {
      ...(project.media ?? {}),
      tone_a: {
        id: 'tone_a',
        name: 'tone_a.wav',
        file: 'media/tone_a.wav',
        kind: 'audio',
        duration: 2,
        sampleRate: 48000,
        channels: 1,
        bitDepth: 16,
        storage: 'managed',
      },
    }

    const copied = createVisualSequence(project, { name: '副本序列', copyCurrent: true })
    expect(copied.ok).toBe(true)
    const copiedProject = copied.project!
    expect(copiedProject.tracks).toHaveLength(2)
    expect(copiedProject.clips.map((clip) => clip.kind).sort()).toEqual(['audio', 'midi'])
    expect(copiedProject.tracks[0]?.effects?.[0]?.params.gain).toBe(0.5)
    expect(copiedProject.visualSequences?.[0]?.audioTracks).toHaveLength(2)
    expect(copiedProject.visualSequences?.[0]?.audioClips).toHaveLength(2)

    const blank = createVisualSequence(copiedProject, { name: '空音频序列' })
    expect(blank.ok).toBe(true)
    const blankProject = blank.project!
    expect(blankProject.tracks).toEqual([])
    expect(blankProject.clips).toEqual([])
    const mainSeqId = blankProject.visualSequences!.find((seq) => seq.name === '主序列')!.id
    const restored = switchVisualSequence(blankProject, mainSeqId)
    expect(restored.ok).toBe(true)
    expect(restored.project?.tracks.map((track) => track.name)).toEqual(['Voice', 'MIDI'])
    expect(restored.project?.clips).toHaveLength(2)
    expect(listVisualSequences(restored.project!).find((seq) => seq.active)).toMatchObject({
      audioTrackCount: 2,
      audioClipCount: 1,
      midiClipCount: 1,
      durationSec: 2,
    })

    // schema v14 往返：非活动序列音频轨/MIDI/效果与媒体引用保留
    const persisted = toPersisted(restored.project!, {})
    expect(persisted.visualSequences?.length).toBeGreaterThanOrEqual(2)
    expect(persisted.media?.tone_a).toBeTruthy()
    const seqWithAudio = persisted.visualSequences!.find((seq) => seq.name === '副本序列')!
    expect(seqWithAudio.audioTracks).toHaveLength(2)
    expect(seqWithAudio.midiClips).toHaveLength(1)
    const loaded = fromPersisted(JSON.parse(JSON.stringify(persisted)), { tone_a: {} as AudioBuffer })
    const loadedBlank = loaded.project.visualSequences!.find((seq) => seq.name === '副本序列')!
    expect(loadedBlank.audioTracks.map((track) => track.name)).toEqual(['Voice', 'MIDI'])
    expect(loadedBlank.audioClips).toHaveLength(2)
    expect(loadedBlank.audioClips.find((clip) => clip.kind === 'midi')).toMatchObject({
      notes: [{ pitch: 60 }],
    })
    const loadedSwitch = switchVisualSequence(loaded.project, loadedBlank.id)
    expect(loadedSwitch.ok).toBe(true)
    expect(loadedSwitch.project?.tracks).toHaveLength(2)
  })

  it('enforces sequence count, protects active deletion and persists sequences through schema v14', () => {
    let project = projectWithClip()
    expect(deleteVisualSequence(project, 'seq_main').ok).toBe(false)
    for (let i = 0; i < 8; i += 1) {
      const created = createVisualSequence(project, { name: `S${i}` })
      expect(created.ok).toBe(true)
      project = created.project!
    }
    expect(createVisualSequence(project, { name: 'too many' }).ok).toBe(false)

    const inactiveId = listVisualSequences(project).find((item) => !item.active)!.id
    const deleted = deleteVisualSequence(project, inactiveId)
    expect(deleted.ok).toBe(true)
    project = deleted.project!

    const persisted = toPersisted(project, {})
    expect(persisted.visualSequences?.length).toBeGreaterThan(0)
    expect(persisted.activeSequenceName).toBeTruthy()
    const loaded = fromPersisted(JSON.parse(JSON.stringify(persisted)), {})
    expect(loaded.project.visualSequences?.length).toBe(project.visualSequences?.length)
    expect(loaded.project.activeSequenceName).toBe(project.activeSequenceName)
    const back = switchVisualSequence(loaded.project, loaded.project.visualSequences![0]!.id)
    expect(back.ok).toBe(true)
    expect(back.project?.activeSequenceId).toBe(loaded.project.visualSequences![0]!.id)
    expect(back.project?.activeSequenceName).toBe(loaded.project.visualSequences![0]!.name)
  })
})
