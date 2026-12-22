// 给内置 AI 助手调用的本地工具。
// 只暴露“可恢复 / 低风险”的工程操作；删除类操作暂不开放给模型。

import { useProjectStore } from '../state/projectStore'
import { transactionService, type ProjectDiffSummary } from '../state/transactionService'
import { getAudioEngine } from '../audio/AudioEngine'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import {
  genId,
  isMidiClip,
  type ChordEvent,
  type MidiClip,
  type MidiNote,
} from '../audio/Clip'
import { BUILT_IN_INSTRUMENTS } from '../audio/SoundFontLoader'
import {
  buildStyleAdaptation,
  collectTrackRangeNotes,
  getStyleDef,
  STYLE_DEFS,
  type StyleChordSource,
  type StyleHarmonyMode,
  type StyleId,
} from '../audio/style'
import {
  isMetronomeSoundId,
  METRONOME_SOUNDS,
  metronomeBeatsPerBar,
  type MetronomeAccent,
  type MetronomeSoundId,
} from '../audio/Metronome'
import { aiToolRequiresPreview } from './toolRegistry'
import type { AiToolDefinition } from '../api/mondoApi'
import { analyzeAudioBuffer } from '../audio/analysis'
import {
  groupRealizedNotesByPart,
  parseMusicXmlData,
} from '../score/musicXmlAdapter'
import { scoreToPerformance } from '../score/performanceAdapter'
import { scoreFromMidiClip } from '../score/midiAdapter'
import { buildScoreCoachReport } from '../score/coach'

export interface MondoTool {
  name: string
  description: string
  parameters: Record<string, unknown>
  execute: (args: Record<string, unknown>) => Promise<unknown> | unknown
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}
function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
function bool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export function projectSnapshot() {
  const s = useProjectStore.getState()
  const p = s.project
  return {
    project: {
      name: p.name,
      tempo: p.tempo,
      timeSignature: p.timeSignature,
      key: p.key,
      masterGain: p.masterGain,
      metronome: {
        enabled: p.metronomeEnabled === true,
        muted: p.metronomeMuted === true,
        pattern: p.metronomePattern ?? [],
        sound: p.metronomeSound ?? 'beep',
        gain: p.metronomeGain ?? 0.6,
      },
    },
    transport: {
      currentTime: s.currentTime,
      isPlaying: s.isPlaying,
      isPaused: s.isPaused,
      loopStart: s.loopStart,
      loopEnd: s.loopEnd,
      view: s.ui.view,
      pxPerSecond: s.pxPerSecond,
    },
    selectedClipIds: s.selectedClipIds,
    currentClipId: s.currentClipId,
    tracks: p.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      gain: t.gain,
      pan: t.pan,
      muted: t.muted,
      solo: t.solo,
      armed: t.armed ?? false,
      instrument: t.instrument ?? null,
      drumKit: t.drumKit === true,
      sends: t.sends ?? null,
      sampler: t.sampler
        ? {
            sampleName: t.sampler.sampleName,
            rootNote: t.sampler.rootNote,
            keyLow: t.sampler.keyLow,
            keyHigh: t.sampler.keyHigh,
          }
        : null,
      clipCount: p.clips.filter((c) => c.trackId === t.id).length,
    })),
    chords: (p.chords ?? []).map((c) => ({
      id: c.id,
      startTime: c.startTime,
      duration: c.duration,
      symbol: c.symbol,
    })),
    clips: p.clips.map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name,
      trackId: c.trackId,
      startTime: c.startTime,
      duration: c.duration,
      gain: c.kind === 'audio' ? c.gain : undefined,
      locked: c.locked ?? false,
      ...(c.kind === 'midi' ? { noteCount: c.notes.length } : {}),
    })),
  }
}

function projectSummary(): string {
  const s = useProjectStore.getState()
  const p = s.project
  const lines = [
    `工程名：${p.name || '未命名'}；速度：${p.tempo} BPM；拍号：${p.timeSignature}；播放头：${s.currentTime.toFixed(3)}s。`,
    `节拍器：${p.metronomeEnabled ? '开' : '关'}${p.metronomeMuted ? '（静音）' : ''}；音色：${p.metronomeSound ?? 'beep'}；模式：${(p.metronomePattern ?? []).join(',') || '默认'}。`,
    `轨道（${p.tracks.length}）：${p.tracks
      .map(
        (t) =>
          `${t.id}=${t.kind}/${t.name}${t.muted ? '(静音)' : ''}${t.solo ? '(独奏)' : ''}`,
      )
      .join('；') || '无'}`,
  ]
  return lines.join('\n')
}

function fail(message: string): { ok: false; error: string } {
  return { ok: false, error: message }
}

/** 解析 beat 单位的音符数组为 MidiNote（用于 midi_create_clip / midi_set_notes）。 */
function parseBeatNotes(raw: unknown, secPerBeat: number): MidiNote[] {
  const rawNotes = Array.isArray(raw) ? raw : []
  return rawNotes
    .map((v) => {
      if (!v || typeof v !== 'object') return null
      const o = v as Record<string, unknown>
      const pitch = num(o.pitch)
      const startBeat = num(o.start_beat)
      const durationBeats = num(o.duration_beats)
      if (pitch === undefined || startBeat === undefined || durationBeats === undefined) {
        return null
      }
      return {
        id: genId('note'),
        pitch: Math.max(0, Math.min(127, Math.round(pitch))),
        velocity: Math.max(1, Math.min(127, Math.round(num(o.velocity) ?? 100))),
        startSec: Math.max(0, startBeat) * secPerBeat,
        durationSec: Math.max(0.01, durationBeats) * secPerBeat,
      }
    })
    .filter((n): n is NonNullable<typeof n> => n !== null)
}

const tools: MondoTool[] = [
  {
    name: 'project_get_snapshot',
    description:
      '读取当前 Mondo 工程快照：轨道、片段、播放头、节拍器、选择状态。修改工程前需要先确认 id 时调用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => ({ ok: true, snapshot: projectSnapshot() }),
  },
  {
    name: 'project_update',
    description: '修改工程基本信息：名称、BPM、拍号、调号。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '新的工程名' },
        tempo: { type: 'number', description: 'BPM，20-300' },
        timeSignature: {
          type: 'string',
          enum: ['4/4', '3/4', '6/8', '7/8'],
          description: '拍号',
        },
        keyRoot: {
          type: 'string',
          enum: ['C', 'G', 'D', 'A', 'E', 'B', 'F#'],
          description: '调号根音',
        },
        keyMode: { type: 'string', enum: ['major', 'minor'], description: '大调 / 小调' },
      },
      additionalProperties: false,
    },
    execute: (args) => {
      const s = useProjectStore.getState()
      const name = str(args.name)
      const tempo = num(args.tempo)
      const ts = str(args.timeSignature)
      const keyRoot = str(args.keyRoot)
      const keyMode = str(args.keyMode)
      if (name) s.setProjectName(name)
      if (tempo !== undefined) s.setProjectTempo(tempo)
      if (ts) s.setProjectTimeSignature(ts as '4/4' | '3/4' | '6/8' | '7/8')
      if (keyRoot || keyMode) {
        const current = useProjectStore.getState().project.key
        s.setProjectKey({
          root: (keyRoot as typeof current.root) ?? current.root,
          mode: (keyMode as typeof current.mode) ?? current.mode,
        })
      }
      return { ok: true, project: projectSnapshot().project }
    },
  },
  {
    name: 'audio_import',
    description:
      '从绝对路径导入一个音频文件（wav/mp3 等），创建音频轨和片段。用于把采样素材带进工程。',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '音频文件的绝对路径' },
        name: { type: 'string', description: '片段/轨道显示名，默认用文件名' },
        startTime: { type: 'number', minimum: 0, description: '放到时间线的秒数，默认 0' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
    execute: async (args) => {
      const filePath = str(args.filePath)
      if (!filePath) return fail('缺少 filePath')
      const name = str(args.name) ?? filePath.split(/[\\/]/).pop() ?? 'audio'
      try {
        const buf = await window.mondo.readFile(filePath)
        const engine = getAudioEngine()
        const buffer = await engine.loadWav(buf, filePath, name)
        const s = useProjectStore.getState()
        const track = s.addTrackWithClip(name, filePath, buffer.duration)
        const clip = useProjectStore.getState().project.clips.find((c) => c.trackId === track.id)
        const attached = clip ? s.attachBufferToClip(clip.id, buffer) : null
        const start = num(args.startTime)
        if (clip && start !== undefined) s.moveClip(clip.id, Math.max(0, start))
        return {
          ok: true,
          trackId: track.id,
          clipId: clip?.id,
          mediaId: attached?.mediaId,
          reusedMedia: attached?.reused === true,
          duration: buffer.duration,
        }
      } catch (err) {
        return fail(`导入音频失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
  },
  {
    name: 'musicxml_import',
    description:
      '从绝对路径导入 MusicXML 乐谱（.xml / .musicxml / 压缩 .mxl）；先形成 ScoreDocument 并按谱面语义（连音/反复/力度/奏法/速度）实现，每个 part 建一条 MIDI 轨和片段。',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: 'MusicXML 文件绝对路径（.xml / .musicxml / .mxl）' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
    execute: async (args) => {
      const filePath = str(args.filePath)
      if (!filePath) return fail('缺少 filePath')
      try {
        const bytes = await window.mondo.readFile(filePath)
        const score = await parseMusicXmlData({ bytes, fileName: filePath })
        if (score.parts.length === 0) return fail('乐谱没有 part')
        const realization = scoreToPerformance(score, { expandRepeats: true })
        const groups = groupRealizedNotesByPart(score, realization.notes)
        if (groups.length === 0) return fail('乐谱没有可导入的音符')
        const s = useProjectStore.getState()
        const result: Array<{ trackId: string; name: string; notes: number }> = []
        for (const part of groups) {
          const duration = part.notes.reduce(
            (m, n) => Math.max(m, n.startSec + n.durationSec),
            0,
          )
          const track = s.addMidiTrack(part.name || '乐谱声部')
          useProjectStore
            .getState()
            .importMidiClip(track.id, part.name || '乐谱声部', part.notes, Math.max(1, duration))
          result.push({ trackId: track.id, name: part.name, notes: part.notes.length })
        }
        return { ok: true, parts: result }
      } catch (err) {
        return fail(`导入 MusicXML 失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
  },
  {
    name: 'sampler_create',
    description:
      '从一段音频片段或音频文件创建采样乐器 MIDI 轨。默认 rootNote=60；之后可以用 midi_create_clip 写旋律。',
    parameters: {
      type: 'object',
      properties: {
        sourceClipId: { type: 'string', description: '作为采样的音频片段 id' },
        filePath: { type: 'string', description: '或直接给音频文件绝对路径' },
        name: { type: 'string', description: '采样乐器/轨道名' },
        rootNote: { type: 'number', minimum: 0, maximum: 127, description: '采样原始音高，默认 60' },
        keyLow: { type: 'number', minimum: 0, maximum: 127 },
        keyHigh: { type: 'number', minimum: 0, maximum: 127 },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const s = useProjectStore.getState()
      const sourceClipId = str(args.sourceClipId)
      const filePathArg = str(args.filePath)
      let filePath = filePathArg
      let sampleName = str(args.name)
      if (sourceClipId) {
        const clip = s.project.clips.find((c) => c.id === sourceClipId)
        if (!clip || clip.kind !== 'audio') return fail('sourceClipId 不是音频片段')
        filePath = clip.filePath
        sampleName = sampleName ?? clip.name
      }
      if (!filePath) return fail('需要 sourceClipId 或 filePath')
      const engine = getAudioEngine()
      if (!engine.getBuffer(filePath)) {
        try {
          const buf = await window.mondo.readFile(filePath)
          await engine.loadWav(buf, filePath, sampleName ?? filePath)
        } catch (err) {
          return fail(`读取采样失败：${err instanceof Error ? err.message : String(err)}`)
        }
      }
      const track = s.createSamplerTrack(
        { filePath, name: sampleName ?? filePath.split(/[\\/]/).pop() ?? 'sample' },
        {
          ...(num(args.rootNote) !== undefined ? { rootNote: num(args.rootNote)! } : {}),
          ...(num(args.keyLow) !== undefined ? { keyLow: num(args.keyLow)! } : {}),
          ...(num(args.keyHigh) !== undefined ? { keyHigh: num(args.keyHigh)! } : {}),
        },
      )
      return { ok: true, trackId: track.id, sampler: track.sampler }
    },
  },
  {
    name: 'sampler_update',
    description: '修改采样乐器的 root note、键区、ADSR、滤波和增益。',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        rootNote: { type: 'number', minimum: 0, maximum: 127 },
        keyLow: { type: 'number', minimum: 0, maximum: 127 },
        keyHigh: { type: 'number', minimum: 0, maximum: 127 },
        attack: { type: 'number', minimum: 0, maximum: 2 },
        decay: { type: 'number', minimum: 0, maximum: 2 },
        sustain: { type: 'number', minimum: 0, maximum: 1 },
        release: { type: 'number', minimum: 0.01, maximum: 3 },
        cutoff: { type: 'number', minimum: 40, maximum: 20000 },
        gain: { type: 'number', minimum: 0, maximum: 1.5 },
      },
      required: ['trackId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const trackId = str(args.trackId)
      if (!trackId) return fail('缺少 trackId')
      const s = useProjectStore.getState()
      const track = s.project.tracks.find((t) => t.id === trackId)
      if (!track?.sampler) return fail('该轨道不是采样乐器')
      const patch: Record<string, number> = {}
      for (const key of ['rootNote', 'keyLow', 'keyHigh', 'attack', 'decay', 'sustain', 'release', 'cutoff', 'gain'] as const) {
        const v = num(args[key])
        if (v !== undefined) patch[key] = v
      }
      if (Object.keys(patch).length === 0) return fail('没有可更新的参数')
      s.updateSampler(trackId, patch)
      return { ok: true, trackId, sampler: useProjectStore.getState().project.tracks.find((t) => t.id === trackId)?.sampler }
    },
  },
  {
    name: 'transport_seek',
    description: '把播放头移动到指定秒数。',
    parameters: {
      type: 'object',
      properties: { timeSec: { type: 'number', minimum: 0 } },
      required: ['timeSec'],
      additionalProperties: false,
    },
    execute: (args) => {
      const time = num(args.timeSec)
      if (time === undefined) return fail('缺少 timeSec')
      const s = useProjectStore.getState()
      s.setCurrentTime(Math.max(0, time))
      s.setPaused(false)
      s.clearPlayStartMarker()
      void getAudioEngine().seek(s.project.tracks, s.project.clips, Math.max(0, time))
      return { ok: true, currentTime: Math.max(0, time) }
    },
  },
  {
    name: 'transport_play',
    description: '开始播放。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      const engine = getAudioEngine()
      if (!engine.isPlaying) {
        await commandBus.dispatch(CMD.TRANSPORT_PLAY_PAUSE, { source: 'system' })
      }
      return { ok: true, isPlaying: getAudioEngine().isPlaying }
    },
  },
  {
    name: 'transport_pause',
    description: '暂停播放。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      const engine = getAudioEngine()
      if (engine.isPlaying) {
        await commandBus.dispatch(CMD.TRANSPORT_PLAY_PAUSE, { source: 'system' })
      }
      return { ok: true, isPlaying: getAudioEngine().isPlaying }
    },
  },
  {
    name: 'transport_stop',
    description: '停止播放。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      await commandBus.dispatch(CMD.TRANSPORT_STOP, { source: 'system' })
      return { ok: true }
    },
  },
  {
    name: 'track_add',
    description: '新建一条空轨道。kind=audio 为音频轨，kind=midi 为 MIDI 轨。',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['audio', 'midi'] },
        name: { type: 'string', description: '轨道名称' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
    execute: (args) => {
      const kind = args.kind === 'midi' ? 'midi' : args.kind === 'audio' ? 'audio' : null
      if (!kind) return fail('kind 必须是 audio 或 midi')
      const track = useProjectStore.getState().addTrack(kind, str(args.name))
      return { ok: true, track: { id: track.id, kind: track.kind, name: track.name } }
    },
  },
  {
    name: 'track_update',
    description:
      '修改轨道属性：名称、增益、声像、静音、独奏、混响发送；也可设置内置合成器音色（sine/square/sawtooth/triangle/none）或开启/关闭 GM 鼓组模式 drumKit。',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        name: { type: 'string' },
        gain: { type: 'number', minimum: 0, maximum: 2 },
        pan: { type: 'number', minimum: -1, maximum: 1 },
        muted: { type: 'boolean' },
        solo: { type: 'boolean' },
        reverbSend: {
          type: 'number',
          minimum: 0,
          maximum: 1,
          description: '混响发送量（0~1，走全局 Reverb Bus）',
        },
        instrument: {
          type: 'string',
          enum: ['sine', 'square', 'sawtooth', 'triangle', 'none'],
          description: '内置合成器波形；none 清除自定义音色（回到默认三角波）',
        },
        drumKit: {
          type: 'boolean',
          description: '是否按 GM 鼓组音高触发（36 底鼓 / 38 军鼓 / 42 闭镲 / 46 开镲 / 49 Crash 等）',
        },
      },
      required: ['trackId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const trackId = str(args.trackId)
      if (!trackId) return fail('缺少 trackId')
      const s = useProjectStore.getState()
      const track = s.project.tracks.find((t) => t.id === trackId)
      if (!track) return fail(`找不到轨道 ${trackId}`)
      const name = str(args.name)
      const gain = num(args.gain)
      const pan = num(args.pan)
      const muted = bool(args.muted)
      const solo = bool(args.solo)
      const instrument = str(args.instrument)
      const drumKit = bool(args.drumKit)
      const reverbSend = num(args.reverbSend)
      if (reverbSend !== undefined) s.setTrackSend(trackId, Math.max(0, Math.min(1, reverbSend)))
      if (instrument) {
        if (instrument === 'none' || instrument === 'default') {
          s.setInstrument(trackId, undefined)
        } else {
          const found = BUILT_IN_INSTRUMENTS.find(
            (b) =>
              b.waveform === instrument ||
              b.id === instrument ||
              b.source === instrument ||
              b.name === instrument,
          )
          if (!found) {
            return fail(`未知内置音色：${instrument}；可选 sine / square / sawtooth / triangle / none`)
          }
          s.setInstrument(trackId, {
            source: found.source,
            program: found.program,
            name: found.name,
          })
        }
      }
      if (drumKit !== undefined) s.setDrumKit(trackId, drumKit)
      if (name) s.renameTrack(trackId, name)
      if (gain !== undefined) s.setTrackGain(trackId, Math.max(0, Math.min(2, gain)))
      if (pan !== undefined) s.setTrackPan(trackId, Math.max(-1, Math.min(1, pan)))
      if (muted !== undefined) s.setTrackMute(trackId, muted)
      if (solo !== undefined) s.setTrackSolo(trackId, solo)
      const updated = useProjectStore.getState().project.tracks.find((t) => t.id === trackId)
      return {
        ok: true,
        trackId,
        instrument: updated?.instrument ?? null,
        drumKit: updated?.drumKit === true,
      }
    },
  },
  {
    name: 'clip_update',
    description:
      '修改片段：名称、开始时间、时长、增益、颜色、目标轨道。开始时间 / 轨道变化会走片段移动逻辑。',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        name: { type: 'string' },
        startTime: { type: 'number', minimum: 0 },
        duration: { type: 'number', minimum: 0.05 },
        gain: { type: 'number', minimum: 0, maximum: 2 },
        color: { type: 'string' },
        trackId: { type: 'string' },
      },
      required: ['clipId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const clipId = str(args.clipId)
      if (!clipId) return fail('缺少 clipId')
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.id === clipId)
      if (!clip) return fail(`找不到片段 ${clipId}`)
      const name = str(args.name)
      const start = num(args.startTime)
      const duration = num(args.duration)
      const gain = num(args.gain)
      const color = str(args.color)
      const trackId = str(args.trackId)
      if (name) s.renameClip(clipId, name)
      if (start !== undefined || trackId) {
        s.moveClip(clipId, start ?? clip.startTime, trackId)
      }
      if (duration !== undefined) s.resizeClipRight(clipId, Math.max(0.05, duration))
      if (gain !== undefined) s.setClipGain(clipId, Math.max(0, Math.min(2, gain)))
      if (color) s.setClipColor(clipId, color)
      return { ok: true, clipId }
    },
  },
  {
    name: 'midi_create_clip',
    description:
      '创建 MIDI 片段。没有指定 trackId 时会自动新建 MIDI 轨道。notes 的 pitch 使用 MIDI 音高（60=中央 C），start_beat / duration_beats 以四分音符为一拍，相对于片段开头。',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        name: { type: 'string' },
        startBar: { type: 'number', minimum: 1, description: '从第几小节开始，1 表示第 1 小节' },
        bars: { type: 'number', minimum: 0.25, description: '片段长度（小节）' },
        notes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pitch: { type: 'number', minimum: 0, maximum: 127 },
              start_beat: { type: 'number', minimum: 0 },
              duration_beats: { type: 'number', minimum: 0.01 },
              velocity: { type: 'number', minimum: 1, maximum: 127 },
            },
            required: ['pitch', 'start_beat', 'duration_beats'],
            additionalProperties: false,
          },
        },
      },
      required: ['notes'],
      additionalProperties: false,
    },
    execute: (args) => {
      const s = useProjectStore.getState()
      const project = s.project
      const beatsPerBar = metronomeBeatsPerBar(project.timeSignature)
      const secPerBeat = 60 / project.tempo
      const startBar = Math.max(1, num(args.startBar) ?? 1)
      const bars = Math.max(0.25, num(args.bars) ?? 4)
      const startSec = (startBar - 1) * beatsPerBar * secPerBeat
      const durationSec = bars * beatsPerBar * secPerBeat
      let trackId = str(args.trackId)
      let track = trackId ? project.tracks.find((t) => t.id === trackId) : undefined
      if (track && track.kind !== 'midi') return fail('目标轨道不是 MIDI 轨')
      if (!track) {
        track = s.addTrack('midi', 'AI MIDI')
        trackId = track.id
      }
      const notes = parseBeatNotes(args.notes, secPerBeat)
      const clip = s.addMidiClip(trackId!, [], durationSec)
      s.setMidiClipNotes(clip.id, notes)
      s.moveClip(clip.id, startSec)
      if (str(args.name)) s.renameClip(clip.id, str(args.name)!)
      return {
        ok: true,
        clipId: clip.id,
        trackId,
        noteCount: notes.length,
        startTime: startSec,
        duration: durationSec,
      }
    },
  },
  {
    name: 'midi_get_notes',
    description: '读取一个 MIDI 片段里的音符。',
    parameters: {
      type: 'object',
      properties: { clipId: { type: 'string' } },
      required: ['clipId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const clipId = str(args.clipId)
      if (!clipId) return fail('缺少 clipId')
      const clip = useProjectStore.getState().project.clips.find((c) => c.id === clipId)
      if (!clip) return fail(`找不到片段 ${clipId}`)
      if (clip.kind !== 'midi') return fail('该片段不是 MIDI 片段')
      return { ok: true, clipId, notes: clip.notes }
    },
  },
  {
    name: 'midi_set_notes',
    description:
      '整体替换一个已有 MIDI 片段的音符（用于修改、发展、变奏已有片段）。notes 字段与 midi_create_clip 相同：pitch、start_beat、duration_beats、velocity，均相对片段开头。',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        notes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              pitch: { type: 'number', minimum: 0, maximum: 127 },
              start_beat: { type: 'number', minimum: 0 },
              duration_beats: { type: 'number', minimum: 0.01 },
              velocity: { type: 'number', minimum: 1, maximum: 127 },
            },
            required: ['pitch', 'start_beat', 'duration_beats'],
            additionalProperties: false,
          },
        },
        bars: {
          type: 'number',
          minimum: 0.25,
          description: '可选：设置片段长度（小节）；不填则保留原时长或扩展到最长音符',
        },
      },
      required: ['clipId', 'notes'],
      additionalProperties: false,
    },
    execute: (args) => {
      const clipId = str(args.clipId)
      if (!clipId) return fail('缺少 clipId')
      const s = useProjectStore.getState()
      const project = s.project
      const clip = project.clips.find((c) => c.id === clipId)
      if (!clip) return fail(`找不到片段 ${clipId}`)
      if (clip.kind !== 'midi') return fail('该片段不是 MIDI 片段')
      const beatsPerBar = metronomeBeatsPerBar(project.timeSignature)
      const secPerBeat = 60 / project.tempo
      const notes = parseBeatNotes(args.notes, secPerBeat)
      const bars = num(args.bars)
      const duration =
        bars !== undefined ? Math.max(0.25, bars) * beatsPerBar * secPerBeat : undefined
      const updated = s.replaceMidiClipNotes(clipId, notes, duration)
      return {
        ok: true,
        clipId,
        noteCount: notes.length,
        duration: updated?.duration ?? clip.duration,
      }
    },
  },
  {
    name: 'clip_duplicate',
    description:
      '复制一个已有片段（MIDI 音符 / 音频引用）到指定位置，用于重复段落。默认复制到同一轨并命名为「原名 副本」。',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string' },
        startBar: { type: 'number', minimum: 1, description: '目标起始小节，1 表示第 1 小节' },
        startTime: { type: 'number', minimum: 0, description: '或直接指定目标起始秒数' },
        trackId: { type: 'string', description: '目标轨道；不填则与原片段同轨' },
        name: { type: 'string', description: '新片段名称' },
      },
      required: ['clipId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const clipId = str(args.clipId)
      if (!clipId) return fail('缺少 clipId')
      const s = useProjectStore.getState()
      const project = s.project
      const src = project.clips.find((c) => c.id === clipId)
      if (!src) return fail(`找不到片段 ${clipId}`)
      const beatsPerBar = metronomeBeatsPerBar(project.timeSignature)
      const secPerBeat = 60 / project.tempo
      const startBar = num(args.startBar)
      const startTime =
        startBar !== undefined
          ? Math.max(0, (startBar - 1) * beatsPerBar * secPerBeat)
          : num(args.startTime)
      const dup = s.duplicateClipAt(clipId, {
        startTime,
        trackId: str(args.trackId),
        name: str(args.name),
      })
      if (!dup) return fail('复制失败：目标轨道不存在')
      return {
        ok: true,
        clipId: dup.id,
        trackId: dup.trackId,
        name: dup.name,
        startTime: dup.startTime,
        duration: dup.duration,
      }
    },
  },
  {
    name: 'clip_delete',
    description: '删除一个片段（轨道保留；可撤销，不删除磁盘媒体）。',
    parameters: {
      type: 'object',
      properties: { clipId: { type: 'string' } },
      required: ['clipId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const clipId = str(args.clipId)
      if (!clipId) return fail('缺少 clipId')
      const ok = useProjectStore.getState().removeClip(clipId)
      return ok ? { ok: true, clipId } : fail(`找不到片段 ${clipId}`)
    },
  },
  {
    name: 'track_delete',
    description: '删除一条轨道及其所有片段（可撤销，不删除磁盘媒体）。',
    parameters: {
      type: 'object',
      properties: { trackId: { type: 'string' } },
      required: ['trackId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const trackId = str(args.trackId)
      if (!trackId) return fail('缺少 trackId')
      const s = useProjectStore.getState()
      if (!s.project.tracks.some((t) => t.id === trackId)) return fail(`找不到轨道 ${trackId}`)
      s.removeTrack(trackId)
      return { ok: true, trackId }
    },
  },
  {
    name: 'style_adapt',
    description:
      '用内置规则引擎把一段旋律改编为 Jazz / Pop / Bossa / Funk 伴奏：保留源旋律不变，生成和弦轨（可关闭写入）、和弦伴奏、贝斯和 GM 鼓组轨，并写入工程。可传入 sourceClipId 或 sourceTrackId（合并该轨全部 MIDI 片段作为旋律范围）。',
    parameters: {
      type: 'object',
      properties: {
        sourceClipId: { type: 'string', description: '作为旋律来源的 MIDI 片段 id' },
        sourceTrackId: {
          type: 'string',
          description: '或指定一条 MIDI 轨：合并该轨全部片段作为旋律范围（适合多段编曲）',
        },
        styleId: {
          type: 'string',
          enum: STYLE_DEFS.map((s) => s.id),
          description: 'jazz / pop / bossa / funk',
        },
        chordSource: {
          type: 'string',
          enum: ['auto', 'project'],
          description: 'auto 由旋律自动推导和弦；project 读取工程和弦轨（仅当和弦轨覆盖范围）',
        },
        writeChords: { type: 'boolean', description: '是否写入/替换工程和弦轨，默认 true' },
        harmony: { type: 'string', enum: ['style', 'triads', 'sevenths'] },
        compingDensity: { type: 'number', minimum: 0.3, maximum: 1 },
        bassDensity: { type: 'number', minimum: 0.3, maximum: 1 },
        drumDensity: { type: 'number', minimum: 0.3, maximum: 1 },
        sectionName: { type: 'string', description: '可选段落名，用于生成轨道/片段名称，例如 A段 / 间奏' },
        muteTrackIds: {
          type: 'array',
          items: { type: 'string' },
          description: '生成后要静音的源伴奏轨 id（源旋律轨不会被静音）',
        },
      },
      required: ['styleId'],
      additionalProperties: false,
    },
    execute: (args) => {
      const s = useProjectStore.getState()
      const p = s.project
      const styleIdRaw = str(args.styleId)
      if (!styleIdRaw || !STYLE_DEFS.some((d) => d.id === styleIdRaw)) {
        return fail(`未知风格：${styleIdRaw ?? ''}；可选 ${STYLE_DEFS.map((d) => d.id).join(' / ')}`)
      }
      const styleId = styleIdRaw as StyleId
      const sourceClipId = str(args.sourceClipId)
      const sourceTrackId = str(args.sourceTrackId)
      let sourceClip: MidiClip | undefined
      let sourceName = ''
      let startTime = 0
      let duration = 0
      let notes: MidiNote[] = []
      let sourceMelodyTrackId = ''
      if (sourceClipId) {
        const found = p.clips.find((c) => c.id === sourceClipId)
        if (!found) return fail(`找不到源片段 ${sourceClipId}`)
        if (found.kind !== 'midi') return fail('sourceClipId 必须是 MIDI 片段')
        sourceClip = found
        sourceName = found.name
        startTime = found.startTime
        duration = found.duration
        notes = found.notes
        sourceMelodyTrackId = found.trackId
      } else if (sourceTrackId) {
        const track = p.tracks.find((t) => t.id === sourceTrackId)
        if (!track) return fail(`找不到源轨道 ${sourceTrackId}`)
        if (track.kind !== 'midi') return fail('sourceTrackId 必须是 MIDI 轨道')
        const trackClips = p.clips
          .filter((c): c is MidiClip => c.kind === 'midi' && c.trackId === sourceTrackId)
          .sort((a, b) => a.startTime - b.startTime)
        if (trackClips.length === 0) return fail('该源轨道没有 MIDI 片段')
        startTime = Math.min(...trackClips.map((c) => c.startTime))
        const endTime = Math.max(...trackClips.map((c) => c.startTime + c.duration))
        duration = Math.max(0.05, endTime - startTime)
        notes = collectTrackRangeNotes(track.id, p.clips, startTime, duration)
        sourceName = track.name
        sourceMelodyTrackId = track.id
      } else {
        return fail('需要 sourceClipId 或 sourceTrackId')
      }
      if (notes.length === 0) return fail('源旋律没有音符，无法改编')

      const chordSourceRaw = str(args.chordSource)
      const chordSource: StyleChordSource = chordSourceRaw === 'project' ? 'project' : 'auto'
      const harmonyRaw = str(args.harmony)
      const harmony: StyleHarmonyMode | undefined =
        harmonyRaw === 'triads' || harmonyRaw === 'sevenths' ? harmonyRaw : undefined
      const writeChords = bool(args.writeChords) ?? true
      const sectionName = str(args.sectionName)?.trim()
      let adaptation
      try {
        adaptation = buildStyleAdaptation({
          sourceName,
          sourceClipId: sourceClip?.id,
          startTime,
          notes,
          duration,
          tempo: p.tempo,
          timeSignature: p.timeSignature,
          projectChords: p.chords,
          chordSource,
          styleId,
          recipe: {
            harmony,
            ...(num(args.compingDensity) !== undefined
              ? { compingDensity: num(args.compingDensity)! }
              : {}),
            ...(num(args.bassDensity) !== undefined
              ? { bassDensity: num(args.bassDensity)! }
              : {}),
            ...(num(args.drumDensity) !== undefined
              ? { drumDensity: num(args.drumDensity)! }
              : {}),
          },
        })
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }

      const chordEvents: ChordEvent[] = adaptation.chords.map((chord) => ({
        id: genId('chord'),
        startTime: startTime + chord.startSec,
        duration: chord.durationSec,
        symbol: chord.symbol,
      }))
      const validTrackIds = new Set(p.tracks.map((t) => t.id))
      const requestedMutes = Array.isArray(args.muteTrackIds)
        ? args.muteTrackIds.filter((id): id is string => typeof id === 'string')
        : []
      const warnings = [...adaptation.warnings]
      const muteTrackIds: string[] = []
      for (const id of requestedMutes) {
        if (!validTrackIds.has(id)) {
          warnings.push(`忽略不存在的静音轨：${id}`)
          continue
        }
        if (id === sourceMelodyTrackId) {
          warnings.push('源旋律轨不会被静音，已忽略该 muteTrackId')
          continue
        }
        if (!muteTrackIds.includes(id)) muteTrackIds.push(id)
      }
      const labelPrefix = `风格${adaptation.style.name}${sectionName ? `（${sectionName}）` : ''}`
      const layers = adaptation.layers.map((layer) => ({
        name: `${labelPrefix} · ${layer.name}`,
        notes: layer.notes,
        instrument: layer.instrument,
        drumKit: layer.drumKit,
      }))
      const out = s.acceptStyleAdaptation({
        styleName: adaptation.style.name,
        sourceClipId: sourceClip?.id,
        startTime,
        duration: adaptation.durationSec,
        chords: chordEvents,
        chordRange: chordEvents.length
          ? {
              start: startTime,
              end: startTime + adaptation.bars * adaptation.barSec,
            }
          : null,
        replaceChords: writeChords,
        muteTrackIds,
        layers,
      })
      return {
        ok: true,
        style: adaptation.style.name,
        styleId,
        lens: adaptation.lens.label,
        bars: adaptation.bars,
        durationSec: Math.round(adaptation.durationSec * 1000) / 1000,
        chordSource: adaptation.chordSource,
        recipe: adaptation.recipe,
        chordsWritten: writeChords ? chordEvents.length : 0,
        chords: adaptation.chords.map((c) => `${c.bar + 1}:${c.symbol}`).join(', '),
        selected: {
          sourceName,
          sourceTrackId: sourceMelodyTrackId,
          rangeStart: startTime,
          rangeEnd: startTime + adaptation.durationSec,
        },
        created: adaptation.layers.map((layer, i) => ({
          trackId: out.trackIds[i],
          clipId: out.clipIds[i],
          name: layers[i]!.name,
          role: layer.role,
          noteCount: layer.notes.length,
          instrument: layer.instrument?.name ?? (layer.drumKit ? 'GM 鼓组' : null),
          drumKit: layer.drumKit === true,
        })),
        mutedTrackIds: muteTrackIds,
        warnings,
        undoHint: '本次生成是一次可撤销提交（UI 撤销或 undo 工具可整体回退）',
      }
    },
  },
  {
    name: 'project_save',
    description: '把当前工程保存到当前工程目录；若工程尚无目录，会弹出选择文件夹对话框。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: async () => {
      const result = await useProjectStore.getState().saveProject()
      return result.ok
        ? { ok: true, dirPath: result.dirPath }
        : fail('保存已取消或失败')
    },
  },
  {
    name: 'render_midi_to_audio',
    description: '把 MIDI 片段用当前音色、效果和发送渲染成音频片段，放到新建音频轨。',
    parameters: {
      type: 'object',
      properties: { clipId: { type: 'string' } },
      required: ['clipId'],
      additionalProperties: false,
    },
    execute: async (args) => {
      const clipId = str(args.clipId)
      if (!clipId) return fail('缺少 clipId')
      const result = await useProjectStore.getState().renderMidiClipToAudio(clipId)
      return result ? { ok: true, ...result } : fail('MIDI 片段不存在或不是 MIDI')
    },
  },
  {
    name: 'render_audio_preview',
    description:
      '把当前工程离线渲染成一段 MP3 试听，返回 file:// 音频 URL。用户要求试听、播放成品或检查混音时调用。',
    parameters: {
      type: 'object',
      properties: {
        startSec: { type: 'number', minimum: 0 },
        endSec: { type: 'number', minimum: 0 },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const s = useProjectStore.getState()
      let maxEnd = 0
      for (const c of s.project.clips) maxEnd = Math.max(maxEnd, c.startTime + c.duration)
      if (maxEnd <= 0) return fail('当前工程为空，无法试听')
      const startSec = Math.max(0, num(args.startSec) ?? 0)
      const endSec = Math.max(startSec + 0.5, num(args.endSec) ?? maxEnd + 1.5)
      const mp3 = await s.bounceProjectToMp3({
        startSec,
        endSec,
        sampleRate: 48000,
        channels: 2,
        bitrate: 192,
      })
      const fileUrl = await window.mondo.savePreviewMp3(mp3)
      // dev 页面是 http://localhost，直接引用 file:// 会被 Chromium 拦截；
      // 用同源 blob URL 保证试听卡片在当前会话里立即能播。
      const url = URL.createObjectURL(new Blob([mp3], { type: 'audio/mpeg' }))
      const fileName = decodeURIComponent((fileUrl.split(/[\\/]/).pop() || 'preview.mp3').split('?')[0]!)
      return { ok: true, url, fileUrl, fileName, startSec, endSec }
    },
  },
  {
    name: 'analyze_mix',
    description:
      '离线渲染当前工程并计算可观测混音指标：峰值、RMS、峰均比、立体声相关性、DC、削波样本。评价响度/动态/混音时先调用它，不要凭感觉编数字。',
    parameters: {
      type: 'object',
      properties: {
        startSec: { type: 'number', minimum: 0 },
        endSec: { type: 'number', minimum: 0 },
      },
      additionalProperties: false,
    },
    execute: async (args) => {
      const s = useProjectStore.getState()
      let maxEnd = 0
      for (const c of s.project.clips) maxEnd = Math.max(maxEnd, c.startTime + c.duration)
      if (maxEnd <= 0) return fail('当前工程为空')
      const startSec = Math.max(0, num(args.startSec) ?? 0)
      const endSec = Math.max(startSec + 0.5, num(args.endSec) ?? maxEnd)
      const { bounceProject } = await import('../audio/Bounce')
      const buffer = await bounceProject(s.project, {
        startSec,
        endSec,
        sampleRate: 48000,
        channels: 2,
        includeMidi: true,
        reverbEnabled: s.ui.reverbBusEnabled,
        reverbLevel: s.ui.reverbBusLevel,
      })
      return { ok: true, range: { startSec, endSec }, metrics: analyzeAudioBuffer(buffer) }
    },
  },
  {
    name: 'analyze_track',
    description:
      '离线渲染单条轨道（含该轨效果和发送）并计算峰值/RMS/峰均比/立体声相关性。怀疑某条轨太响、太窄或削波时调用。',
    parameters: {
      type: 'object',
      properties: { trackId: { type: 'string' } },
      required: ['trackId'],
      additionalProperties: false,
    },
    execute: async (args) => {
      const s = useProjectStore.getState()
      const trackId = str(args.trackId)
      if (!trackId) return fail('缺少 trackId')
      const track = s.project.tracks.find((t) => t.id === trackId)
      if (!track) return fail(`找不到轨道 ${trackId}`)
      const clips = s.project.clips.filter((c) => c.trackId === trackId)
      if (clips.length === 0) return fail('该轨道没有片段')
      let maxEnd = 0
      for (const c of clips) maxEnd = Math.max(maxEnd, c.startTime + c.duration)
      const { bounceProject } = await import('../audio/Bounce')
      const buffer = await bounceProject(
        {
          ...s.project,
          masterGain: 1,
          tracks: [{ ...track, muted: false, solo: false }],
          clips,
          groups: [],
        },
        {
          startSec: 0,
          endSec: maxEnd,
          sampleRate: 48000,
          channels: 2,
          includeMidi: true,
          reverbEnabled: s.ui.reverbBusEnabled,
          reverbLevel: s.ui.reverbBusLevel,
        },
      )
      return { ok: true, trackId, metrics: analyzeAudioBuffer(buffer) }
    },
  },
  {
    name: 'score_coach_report',
    description:
      '只读分析 MIDI 片段并返回难度摘要与提案式读谱/练习建议（调性拼写、谱号/左右手双谱表、慢练小节与建议 BPM）。不修改工程；用户需在乐谱页“练习建议”面板中预览/接受/拒绝。',
    parameters: {
      type: 'object',
      properties: {
        clipId: { type: 'string', description: 'MIDI 片段 id；省略时使用当前选中 MIDI 片段' },
      },
      additionalProperties: false,
    },
    execute: (args) => {
      const s = useProjectStore.getState()
      const clipId = str(args.clipId) ?? s.currentClipId ?? undefined
      const clip = clipId
        ? s.project.clips.find((c) => c.id === clipId)
        : s.project.clips.find((c) => isMidiClip(c))
      if (!clip || !isMidiClip(clip)) return fail('找不到 MIDI 片段')
      const track = s.project.tracks.find((t) => t.id === clip.trackId)
      const score = scoreFromMidiClip(clip, {
        tempo: s.project.tempo,
        timeSignature: s.project.timeSignature,
        key: s.project.key,
        grid: '1/16',
        partName: clip.name,
        title: clip.name,
        clef: track?.drumKit ? 'percussion' : undefined,
      })
      const report = buildScoreCoachReport(score, {
        tempo: s.project.tempo,
        currentKey: s.project.key,
      })
      return {
        ok: true,
        clipId: clip.id,
        clipName: clip.name,
        readOnly: true,
        notice:
          '本工具只读；建议仅用于乐谱页“练习建议”面板中的预览/接受/拒绝，不会自动修改工程或工程 BPM。',
        ...report,
      }
    },
  },
  {
    name: 'metronome_update',
    description:
      '修改节拍器：开关、音量、音色、每拍重音模式。pattern 使用 strong / weak / subdivision / none。',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        muted: { type: 'boolean' },
        gain: { type: 'number', minimum: 0, maximum: 1.5 },
        sound: {
          type: 'string',
          enum: METRONOME_SOUNDS.map((s) => s.id),
        },
        pattern: {
          type: 'array',
          items: { type: 'string', enum: ['strong', 'weak', 'subdivision', 'none'] },
        },
      },
      additionalProperties: false,
    },
    execute: (args) => {
      const s = useProjectStore.getState()
      const enabled = bool(args.enabled)
      const muted = bool(args.muted)
      const gain = num(args.gain)
      const sound = str(args.sound)
      const pattern = Array.isArray(args.pattern) ? (args.pattern as MetronomeAccent[]) : undefined
      if (enabled !== undefined) s.setMetronomeEnabled(enabled)
      if (muted !== undefined) s.setMetronomeMute(muted)
      if (gain !== undefined) s.setMetronomeGain(gain)
      if (sound && isMetronomeSoundId(sound)) s.setMetronomeSound(sound as MetronomeSoundId)
      if (pattern) s.setMetronomePattern(pattern)
      return { ok: true, metronome: projectSnapshot().project.metronome }
    },
  },
  {
    name: 'undo',
    description: '撤销上一步工程修改。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => {
      const result = useProjectStore.getState().undo()
      return result ? { ok: true } : fail('没有可撤销的操作')
    },
  },
  {
    name: 'redo',
    description: '重做上一步被撤销的工程修改。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    execute: () => {
      const result = useProjectStore.getState().redo()
      return result ? { ok: true } : fail('没有可重做的操作')
    },
  },
]

export const MONDO_TOOLS = tools

export function toOpenAiTools(): AiToolDefinition[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }))
}

function parseToolArgs(
  argsJson: string,
): { args: Record<string, unknown> } | { error: string } {
  if (!argsJson.trim()) return { args: {} }
  try {
    const parsed = JSON.parse(argsJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown> }
    }
    return { args: {} }
  } catch {
    return { error: '工具参数不是合法 JSON' }
  }
}

/** 会直接修改工程状态、需要先预览并由用户接受/拒绝的 AI 工具（策略来自 toolRegistry 单一元数据）。 */
export function toolRequiresPreview(name: string): boolean {
  return aiToolRequiresPreview(name)
}

export function isToolFailureResult(result: unknown): boolean {
  return (
    !!result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    (result as { ok?: unknown }).ok === false
  )
}

export interface MondoToolPreview {
  toolName: string
  description: string
  args: Record<string, unknown>
  result: unknown
  diff: ProjectDiffSummary
}

export type PreviewMondoToolOutcome =
  | { requiresPreview: false }
  | { requiresPreview: true; error: string }
  | { requiresPreview: true; preview: MondoToolPreview; result: unknown }

/**
 * R0-Q：写工具预览。试运行工具并回滚工程，返回 diff 与工具结果；
 * 不写撤销历史、不记 Provenance。只读/播放/历史工具返回 requiresPreview:false。
 */
export async function previewMondoTool(
  name: string,
  argsJson: string,
): Promise<PreviewMondoToolOutcome> {
  if (!toolRequiresPreview(name)) return { requiresPreview: false }
  const tool = tools.find((t) => t.name === name)
  if (!tool) return { requiresPreview: true, error: `未知工具：${name}` }
  const parsed = parseToolArgs(argsJson)
  if ('error' in parsed) return { requiresPreview: true, error: parsed.error }
  try {
    const outcome = await transactionService.previewAtomic(
      {
        label: `AI 预览：${name}`,
        source: 'agent',
        description: tool.description,
        details: { tool: name, args: parsed.args },
      },
      () => tool.execute(parsed.args),
    )
    return {
      requiresPreview: true,
      result: outcome.result,
      preview: {
        toolName: name,
        description: tool.description,
        args: parsed.args,
        result: outcome.result,
        diff: outcome.diff,
      },
    }
  } catch (err) {
    return { requiresPreview: true, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function executeMondoTool(
  name: string,
  argsJson: string,
): Promise<unknown> {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return fail(`未知工具：${name}`)
  const parsed = parseToolArgs(argsJson)
  if ('error' in parsed) return fail(parsed.error)
  const args = parsed.args
  try {
    // undo/redo 自己操作撤销历史，不能再包进事务批处理；project_save 直接写文件不改变工程。
    if (name === 'undo' || name === 'redo' || name === 'project_save') {
      return await tool.execute(args)
    }
    const outcome = await transactionService.runAtomic(
      {
        label: `AI 工具：${name}`,
        source: 'agent',
        description: tool.description,
        details: { tool: name, args },
      },
      () => tool.execute(args),
      // 工具返回 { ok: false } 时回滚事务内任何部分写入。
      (result) => !isToolFailureResult(result),
    )
    return outcome.result
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

export { projectSummary }
