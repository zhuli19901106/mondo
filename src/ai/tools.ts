// 给内置 AI 助手调用的本地工具。
// 只暴露“可恢复 / 低风险”的工程操作；删除类操作暂不开放给模型。

import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import { genId } from '../audio/Clip'
import {
  isMetronomeSoundId,
  METRONOME_SOUNDS,
  metronomeBeatsPerBar,
  type MetronomeAccent,
  type MetronomeSoundId,
} from '../audio/Metronome'
import type { AiToolDefinition } from '../api/mondoApi'
import { analyzeAudioBuffer } from '../audio/analysis'
import { parseMusicXml } from '../audio/musicXml'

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
      clipCount: p.clips.filter((c) => c.trackId === t.id).length,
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
    description: '修改工程基本信息：名称、BPM、拍号。',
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
      },
      additionalProperties: false,
    },
    execute: (args) => {
      const s = useProjectStore.getState()
      const name = str(args.name)
      const tempo = num(args.tempo)
      const ts = str(args.timeSignature)
      if (name) s.setProjectName(name)
      if (tempo !== undefined) s.setProjectTempo(tempo)
      if (ts) s.setProjectTimeSignature(ts as '4/4' | '3/4' | '6/8' | '7/8')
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
        if (clip) s.attachBufferToClip(clip.id, buffer)
        const start = num(args.startTime)
        if (clip && start !== undefined) s.moveClip(clip.id, Math.max(0, start))
        return { ok: true, trackId: track.id, clipId: clip?.id, duration: buffer.duration }
      } catch (err) {
        return fail(`导入音频失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
  },
  {
    name: 'musicxml_import',
    description:
      '从绝对路径导入 MusicXML 乐谱；每个 part 建一条 MIDI 轨和片段。用于把多声部谱子组织成多轨。',
    parameters: {
      type: 'object',
      properties: {
        filePath: { type: 'string', description: '未压缩 .xml / .musicxml 文件绝对路径' },
      },
      required: ['filePath'],
      additionalProperties: false,
    },
    execute: async (args) => {
      const filePath = str(args.filePath)
      if (!filePath) return fail('缺少 filePath')
      try {
        const bytes = await window.mondo.readFile(filePath)
        const content = new TextDecoder('utf-8').decode(bytes)
        const score = parseMusicXml(content)
        if (score.parts.length === 0) return fail('乐谱没有 part')
        const s = useProjectStore.getState()
        const result: Array<{ trackId: string; name: string; notes: number }> = []
        for (const part of score.parts) {
          if (part.notes.length === 0) continue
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
    description: '修改轨道属性：名称、增益、声像、静音、独奏。',
    parameters: {
      type: 'object',
      properties: {
        trackId: { type: 'string' },
        name: { type: 'string' },
        gain: { type: 'number', minimum: 0, maximum: 2 },
        pan: { type: 'number', minimum: -1, maximum: 1 },
        muted: { type: 'boolean' },
        solo: { type: 'boolean' },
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
      if (name) s.renameTrack(trackId, name)
      if (gain !== undefined) s.setTrackGain(trackId, Math.max(0, Math.min(2, gain)))
      if (pan !== undefined) s.setTrackPan(trackId, Math.max(-1, Math.min(1, pan)))
      if (muted !== undefined) s.setTrackMute(trackId, muted)
      if (solo !== undefined) s.setTrackSolo(trackId, solo)
      return { ok: true, trackId }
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
      const rawNotes = Array.isArray(args.notes) ? args.notes : []
      const notes = rawNotes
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

export async function executeMondoTool(
  name: string,
  argsJson: string,
): Promise<unknown> {
  const tool = tools.find((t) => t.name === name)
  if (!tool) return fail(`未知工具：${name}`)
  let args: Record<string, unknown> = {}
  if (argsJson.trim()) {
    try {
      const parsed = JSON.parse(argsJson)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>
      }
    } catch {
      return fail('工具参数不是合法 JSON')
    }
  }
  try {
    return await tool.execute(args)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

export { projectSummary }
