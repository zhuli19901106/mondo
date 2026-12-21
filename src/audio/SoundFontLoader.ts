// L7 SoundFont 加载器 + SoundFontPlayer
// 按 SoundFont 2.04 的最小可用子集解析真实 .sf2：
//   - RIFF sfbk → LIST INFO / sdta / pdta
//   - pdta: phdr → pbag/pgen(instrument) → inst → ibag/igen(sampleID/rootKey/sampleModes) → shdr
//   - sdta: smpl 16-bit PCM → 单声道 AudioBuffer；支持 loop 点与原始根音/音分修正
//   - 内置 4 个 SynthEngine 波形仍作为内置音色

import type { MidiNote } from './Clip'
import type { Waveform, SynthParams } from './SynthEngine'
import {
  applySoundFontModulators,
  mergeSoundFontModulators,
  sf2AbsoluteCentsToHz,
  sf2FilterCutoffHz,
  sf2FilterQ,
  sf2TimecentsToSeconds,
  type SoundFontModulator,
} from './soundFontModulators'
import { buildModEnvelopeCurve } from './sf2Envelope'

export interface SoundFontLfoParams {
  delaySec: number
  freqHz: number
  toPitchCents: number
  toFilterFcCents: number
}

export interface SoundFontModEnvParams {
  delaySec: number
  attackSec: number
  holdSec: number
  decaySec: number
  /** 0..1（SF2 sustainModEnv permille / 1000） */
  sustain: number
  releaseSec: number
  toPitchCents: number
  toFilterFcCents: number
}

export interface SoundFontZone {
  /** 对应 SoundFont.samples 的下标 */
  sampleIndex: number
  /** 实际根音（含 overridingRootKey 与采样音高修正） */
  rootKey: number
  keyLow: number
  keyHigh: number
  velLow: number
  velHigh: number
  /** R0-BH：igen 48 initialAttenuation（centibels，10cB=1dB） */
  attenuationCb?: number
  /** R0-BH：igen 17 pan（-500..500，对应 -100%..100%） */
  pan?: number
  /** R0-BL：该 instrument zone 的 imod 显式调制器 */
  modulators?: SoundFontModulator[]
  /** R0-BM：igen 8 initialFilterFc（绝对 cents，1500..13500；未设置时默认 13500 近似直通） */
  filterFcCents?: number
  /** R0-BM：igen 9 initialFilterQ（centibels，0..960） */
  filterQCb?: number
  /** R0-BQ：igen 21/22/5/10 调制 LFO（delay/freq/depth；depth 单位 cents） */
  modLfo?: SoundFontLfoParams
  /** R0-BQ：igen 23/24/6 颤音 LFO */
  vibLfo?: SoundFontLfoParams
  /** R0-BQ：igen 25..30/7/11 调制包络 */
  modEnv?: SoundFontModEnvParams
}

export interface PresetInfo {
  program: number
  bank: number
  name: string
  /** 默认/首 zone 的 sample 下标（兼容旧调用） */
  sampleIndex: number
  rootKey: number
  /** R0-AE：完整 zone 列表（键区/力度区，键位与力度分层） */
  zones?: SoundFontZone[]
  /** R0-BH：首 zone 的 attenuation（centibels）与 pan（-500..500），供展示/兼容旧调用 */
  attenuationCb?: number
  pan?: number
  /** R0-BL：该 preset 的 pmod 显式调制器（对所有 zone 生效，先于 imod） */
  modulators?: SoundFontModulator[]
  /** R0-BM：首 zone 的 filterFcCents / filterQCb（展示/兼容旧调用） */
  filterFcCents?: number
  filterQCb?: number
}

/** 按 pitch/velocity 选择 preset 中匹配的 SF2 zone（旧数据无 zones 时退化为单 zone）。 */
export function selectSf2Zones(
  preset: PresetInfo,
  pitch: number,
  velocity: number,
): SoundFontZone[] {
  const vel = Math.max(0, Math.min(127, velocity))
  const zones: SoundFontZone[] =
    preset.zones && preset.zones.length > 0
      ? preset.zones
      : [
          {
            sampleIndex: preset.sampleIndex,
            rootKey: preset.rootKey,
            keyLow: 0,
            keyHigh: 127,
            velLow: 0,
            velHigh: 127,
          },
        ]
  return zones.filter(
    (zone) =>
      pitch >= zone.keyLow &&
      pitch <= zone.keyHigh &&
      vel >= zone.velLow &&
      vel <= zone.velHigh,
  )
}

export interface SampleInfo {
  buffer: AudioBuffer
  sampleRate: number
  rootKey: number
  loop: boolean
  loopStart: number
  loopEnd: number
}

export interface SoundFont {
  name: string
  presets: PresetInfo[]
  samples: SampleInfo[]
  findPreset(bank: number, program: number): PresetInfo | null
  findByProgram(program: number): PresetInfo | null
}

/** v1 内置音色：4 个 SynthEngine 波形作为 GM 占位 */
export interface BuiltInInstrument {
  id: string
  /** 'built-in:sine' 等 */
  source: string
  program: number
  name: string
  /** SynthEngine 波形（v1 占位用） */
  waveform: Waveform
}

export const BUILT_IN_INSTRUMENTS: BuiltInInstrument[] = [
  { id: 'builtin-sine',     source: 'built-in:sine',     program: 80, name: '正弦主音', waveform: 'sine' },
  { id: 'builtin-square',   source: 'built-in:square',   program: 81, name: '方波主音', waveform: 'square' },
  { id: 'builtin-sawtooth', source: 'built-in:sawtooth', program: 82, name: '锯齿主音', waveform: 'sawtooth' },
  { id: 'builtin-triangle', source: 'built-in:triangle', program: 83, name: '三角主音', waveform: 'triangle' },
]

interface RiffChunk {
  dataOffset: number
  size: number
}

interface RiffList extends RiffChunk {
  type: string
}

/**
 * 解析真实 SF2 文件（SoundFont 2.04 最小可用子集）。
 * 支持 LIST INFO(INAM) / sdta(smpl) / pdta(phdr,pbag,pgen,inst,ibag,igen,shdr)。
 * 只取每个 preset 的首个 bag/instrument 的首个 sample（单层、单声道）。
 */
export async function loadSf2(
  ctx: BaseAudioContext,
  bytes: ArrayBuffer,
): Promise<SoundFont> {
  const view = new DataView(bytes)
  const lists = readRiffLists(view, bytes.byteLength)
  const infoList = lists.find((list) => list.type === 'INFO')
  let sfName = 'Loaded SF2'
  if (infoList) {
    const inam = findSubChunk(view, infoList, 'INAM')
    if (inam) {
      const parsed = readAscii(view, inam.dataOffset, Math.min(inam.size, 64))
        .replace(/\0/g, '')
        .trim()
      if (parsed) sfName = parsed
    }
  }

  const sdtaList = lists.find((list) => list.type === 'sdta')
  if (!sdtaList) throw new Error('SF2: missing sdta list')
  const pdtaList = lists.find((list) => list.type === 'pdta')
  if (!pdtaList) throw new Error('SF2: missing pdta list')

  const smpl = findSubChunk(view, sdtaList, 'smpl')
  if (!smpl) throw new Error('SF2: smpl chunk not found')
  const required = (id: string): RiffChunk => {
    const chunk = findSubChunk(view, pdtaList, id)
    if (!chunk) throw new Error(`SF2: missing pdta chunk ${id}`)
    return chunk
  }
  const phdr = required('phdr')
  const pbag = required('pbag')
  const pgen = required('pgen')
  const inst = required('inst')
  const ibag = required('ibag')
  const igen = required('igen')
  const shdr = required('shdr')

  const presetCount = recordCount(phdr, 38, 'phdr')
  const pbagCount = recordCount(pbag, 4, 'pbag')
  const pgenCount = recordCount(pgen, 4, 'pgen', false)
  const instCount = recordCount(inst, 22, 'inst')
  const ibagCount = recordCount(ibag, 4, 'ibag')
  const igenCount = recordCount(igen, 4, 'igen', false)
  const sampleHeaderCount = recordCount(shdr, 46, 'shdr')

  interface RawPreset {
    name: string
    program: number
    bank: number
    bagNdx: number
  }
  interface RawBag {
    genNdx: number
    modNdx: number
  }
  interface RawInst {
    name: string
    bagNdx: number
  }
  interface RawSampleHeader {
    start: number
    end: number
    startLoop: number
    endLoop: number
    sampleRate: number
    originalPitch: number
    pitchCorrection: number
    sampleLink: number
    sampleType: number
  }

  const rawPresets: RawPreset[] = []
  for (let i = 0; i < presetCount; i++) {
    const base = phdr.dataOffset + i * 38
    rawPresets.push({
      name: readName(view, base, 20),
      program: view.getUint16(base + 20, true),
      bank: view.getUint16(base + 22, true),
      bagNdx: view.getUint16(base + 24, true),
    })
  }
  const rawPbag: RawBag[] = []
  for (let i = 0; i < pbagCount; i++) {
    rawPbag.push({
      genNdx: view.getUint16(pbag.dataOffset + i * 4, true),
      modNdx: view.getUint16(pbag.dataOffset + i * 4 + 2, true),
    })
  }
  const rawInst: RawInst[] = []
  for (let i = 0; i < instCount; i++) {
    const base = inst.dataOffset + i * 22
    rawInst.push({
      name: readName(view, base, 20),
      bagNdx: view.getUint16(base + 20, true),
    })
  }
  const rawIbag: RawBag[] = []
  for (let i = 0; i < ibagCount; i++) {
    rawIbag.push({
      genNdx: view.getUint16(ibag.dataOffset + i * 4, true),
      modNdx: view.getUint16(ibag.dataOffset + i * 4 + 2, true),
    })
  }
  const rawSamples: RawSampleHeader[] = []
  for (let i = 0; i < sampleHeaderCount; i++) {
    const base = shdr.dataOffset + i * 46
    rawSamples.push({
      start: view.getUint32(base + 20, true),
      end: view.getUint32(base + 24, true),
      startLoop: view.getUint32(base + 28, true),
      endLoop: view.getUint32(base + 32, true),
      sampleRate: view.getUint32(base + 36, true),
      originalPitch: view.getUint8(base + 40),
      pitchCorrection: view.getInt8(base + 41),
      sampleLink: view.getUint16(base + 42, true),
      sampleType: view.getUint16(base + 44, true),
    })
  }

  const readModulators = (chunk: RiffChunk | null): SoundFontModulator[] => {
    if (!chunk || chunk.size < 10) return []
    // pmod/imod 末尾固定有一条 10 字节终止记录（全 0），不参与求值
    const count = Math.max(0, Math.floor(chunk.size / 10) - 1)
    const mods: SoundFontModulator[] = []
    for (let i = 0; i < count; i++) {
      const base = chunk.dataOffset + i * 10
      const src = view.getUint16(base, true)
      const dest = view.getUint16(base + 2, true)
      const amount = view.getInt16(base + 4, true)
      const amtSrc = view.getUint16(base + 6, true)
      const transform = view.getUint16(base + 8, true)
      if (src === 0 && dest === 0 && amount === 0 && amtSrc === 0 && transform === 0) continue
      mods.push({ src, dest, amount, amtSrc, transform })
    }
    return mods
  }
  const rawPmod = readModulators(findSubChunk(view, pdtaList, 'pmod'))
  const rawImod = readModulators(findSubChunk(view, pdtaList, 'imod'))
  const modsForBag = (
    mods: SoundFontModulator[],
    bag: RawBag,
    nextBag: RawBag | undefined,
  ): SoundFontModulator[] => {
    const start = Math.max(0, bag.modNdx)
    const end = Math.min(nextBag ? nextBag.modNdx : mods.length, mods.length)
    return end > start ? mods.slice(start, end) : []
  }

  const readGenerator = (chunk: RiffChunk, index: number) => {
    const base = chunk.dataOffset + index * 4
    return {
      oper: view.getUint16(base, true),
      unsigned: view.getUint16(base + 2, true),
      signed: view.getInt16(base + 2, true),
    }
  }
  const generatorRange = (chunk: RiffChunk, count: number, bag: RawBag, nextBag: RawBag | undefined) => {
    const start = bag.genNdx
    const end = nextBag ? nextBag.genNdx : count
    return { start, end: Math.min(end, count) }
  }

  const presets: PresetInfo[] = []
  const samples: SampleInfo[] = []
  const pcmFrames = Math.floor(smpl.size / 2)
  const pcmBase = smpl.dataOffset

  for (let i = 0; i < rawPresets.length; i++) {
    const preset = rawPresets[i]!
    const nextPreset = rawPresets[i + 1]
    const presetBagStart = preset.bagNdx
    const presetBagEnd = Math.min(nextPreset ? nextPreset.bagNdx : pbagCount, pbagCount)
    let instrumentIndex = -1
    const presetMods: SoundFontModulator[] = []
    for (let b = presetBagStart; b < presetBagEnd; b++) {
      const bag = rawPbag[b]
      if (!bag) continue
      presetMods.push(...modsForBag(rawPmod, bag, rawPbag[b + 1]))
      if (instrumentIndex >= 0) continue
      const { start, end } = generatorRange(pgen, pgenCount, bag, rawPbag[b + 1])
      for (let g = start; g < end; g++) {
        const gen = readGenerator(pgen, g)
        if (gen.oper === 41) {
          instrumentIndex = gen.unsigned
          break
        }
      }
    }
    if (instrumentIndex < 0 || instrumentIndex >= rawInst.length) continue
    const instrument = rawInst[instrumentIndex]!
    const nextInstrument = rawInst[instrumentIndex + 1]
    const instBagStart = instrument.bagNdx
    const instBagEnd = Math.min(
      nextInstrument ? nextInstrument.bagNdx : ibagCount,
      ibagCount,
    )
    const decodedZones: SoundFontZone[] = []
    const instrumentGlobalMods: SoundFontModulator[] = []
    for (let b = instBagStart; b < instBagEnd; b++) {
      const bag = rawIbag[b]
      if (!bag) continue
      const bagMods = modsForBag(rawImod, bag, rawIbag[b + 1])
      const { start, end } = generatorRange(igen, igenCount, bag, rawIbag[b + 1])
      let sampleIndex = -1
      let sampleModes = 0
      let rootKeyOverride: number | null = null
      let keyLow = 0
      let keyHigh = 127
      let velLow = 0
      let velHigh = 127
      let attenuationCb = 0
      let pan = 0
      let filterFcCents: number | null = null
      let filterQCb: number | null = null
      let hasModLfo = false
      let modLfoDelayTc = -12000
      let modLfoFreqCents = 0
      let modLfoToPitchCents = 0
      let modLfoToFilterCents = 0
      let hasVibLfo = false
      let vibLfoDelayTc = -12000
      let vibLfoFreqCents = 0
      let vibLfoToPitchCents = 0
      let hasModEnv = false
      let modEnvDelayTc = -12000
      let modEnvAttackTc = -12000
      let modEnvHoldTc = -12000
      let modEnvDecayTc = -12000
      let modEnvSustainPermille = 0
      let modEnvReleaseTc = -12000
      let modEnvToPitchCents = 0
      let modEnvToFilterCents = 0
      for (let g = start; g < end; g++) {
        const gen = readGenerator(igen, g)
        if (gen.oper === 53) sampleIndex = gen.unsigned
        else if (gen.oper === 54) sampleModes = gen.unsigned & 0x3
        else if (gen.oper === 58 && gen.signed >= 0 && gen.signed <= 127) {
          rootKeyOverride = gen.signed
        } else if (gen.oper === 43) {
          const lo = gen.unsigned & 0xff
          const hi = (gen.unsigned >> 8) & 0xff
          keyLow = Math.min(lo, hi)
          keyHigh = Math.max(lo, hi)
        } else if (gen.oper === 44) {
          const lo = gen.unsigned & 0xff
          const hi = (gen.unsigned >> 8) & 0xff
          velLow = Math.min(lo, hi)
          velHigh = Math.max(lo, hi)
        } else if (gen.oper === 48) {
          attenuationCb = Math.max(0, Math.min(1440, gen.unsigned))
        } else if (gen.oper === 17) {
          pan = Math.max(-500, Math.min(500, gen.signed))
        } else if (gen.oper === 8) {
          filterFcCents = Math.max(1500, Math.min(13500, gen.signed))
        } else if (gen.oper === 9) {
          filterQCb = Math.max(0, Math.min(960, gen.signed))
        } else if (gen.oper === 5) {
          hasModLfo = true
          modLfoToPitchCents = Math.max(-12000, Math.min(12000, gen.signed))
        } else if (gen.oper === 10) {
          hasModLfo = true
          modLfoToFilterCents = Math.max(-12000, Math.min(12000, gen.signed))
        } else if (gen.oper === 21) {
          hasModLfo = true
          modLfoDelayTc = gen.signed
        } else if (gen.oper === 22) {
          hasModLfo = true
          modLfoFreqCents = gen.signed
        } else if (gen.oper === 6) {
          hasVibLfo = true
          vibLfoToPitchCents = Math.max(-12000, Math.min(12000, gen.signed))
        } else if (gen.oper === 23) {
          hasVibLfo = true
          vibLfoDelayTc = gen.signed
        } else if (gen.oper === 24) {
          hasVibLfo = true
          vibLfoFreqCents = gen.signed
        } else if (gen.oper === 7) {
          hasModEnv = true
          modEnvToPitchCents = Math.max(-12000, Math.min(12000, gen.signed))
        } else if (gen.oper === 11) {
          hasModEnv = true
          modEnvToFilterCents = Math.max(-12000, Math.min(12000, gen.signed))
        } else if (gen.oper === 25) {
          hasModEnv = true
          modEnvDelayTc = gen.signed
        } else if (gen.oper === 26) {
          hasModEnv = true
          modEnvAttackTc = gen.signed
        } else if (gen.oper === 27) {
          hasModEnv = true
          modEnvHoldTc = gen.signed
        } else if (gen.oper === 28) {
          hasModEnv = true
          modEnvDecayTc = gen.signed
        } else if (gen.oper === 29) {
          hasModEnv = true
          modEnvSustainPermille = Math.max(0, Math.min(1000, gen.signed))
        } else if (gen.oper === 30) {
          hasModEnv = true
          modEnvReleaseTc = gen.signed
        }
      }
      if (sampleIndex < 0) {
        // instrument 全局 zone（无 sampleID）：其 imod 调制器叠加到该 instrument 全部 zone
        instrumentGlobalMods.push(...bagMods)
        continue
      }
      if (sampleIndex >= rawSamples.length) continue
      const header = rawSamples[sampleIndex]!
      // R0-AG：SF2 stereo linked sample —— sampleType 4=left / 2=right，sampleLink 指向另一声道。
      // 将两声道原始采样解码为 2 通道 AudioBuffer，使离线 Bounce / 实时 runtime 直接立体声回放。
      let leftHeader = header
      let rightHeader: RawSampleHeader | null = null
      const linkedHeader = (link: number): RawSampleHeader | null =>
        link >= 0 && link < rawSamples.length && link !== sampleIndex
          ? rawSamples[link] ?? null
          : null
      if (header.sampleType === 4) {
        const linked = linkedHeader(header.sampleLink)
        if (linked && linked.start < pcmFrames && linked.end > linked.start) rightHeader = linked
      } else if (header.sampleType === 2) {
        const linked = linkedHeader(header.sampleLink)
        if (linked && linked.start < pcmFrames && linked.end > linked.start) {
          leftHeader = linked
          rightHeader = header
        }
      }
      if (leftHeader.start >= pcmFrames || leftHeader.end <= leftHeader.start) continue
      const startFrame = leftHeader.start
      const frameEnd = Math.min(leftHeader.end, pcmFrames)
      let frameLen = frameEnd - startFrame
      if (frameLen <= 1) continue
      const sampleRate =
        leftHeader.sampleRate >= 8000 && leftHeader.sampleRate <= 96000
          ? leftHeader.sampleRate
          : 44100
      let channels = 1
      let rightStartFrame = 0
      if (rightHeader) {
        rightStartFrame = rightHeader.start
        const rightEnd = Math.min(rightHeader.end, pcmFrames)
        const rightLen = rightEnd - rightStartFrame
        if (rightLen > 1) {
          frameLen = Math.min(frameLen, rightLen)
          channels = 2
        } else {
          rightHeader = null
        }
      }
      const buffer = ctx.createBuffer(channels, frameLen, sampleRate)
      const data = buffer.getChannelData(0)
      for (let f = 0; f < frameLen; f++) {
        data[f] = view.getInt16(pcmBase + (startFrame + f) * 2, true) / 32768
      }
      if (channels === 2) {
        const rightData = buffer.getChannelData(1)
        for (let f = 0; f < frameLen; f++) {
          rightData[f] = view.getInt16(pcmBase + (rightStartFrame + f) * 2, true) / 32768
        }
      }
      const loopStart = Math.max(0, Math.min(frameLen - 1, leftHeader.startLoop - startFrame))
      const loopEnd = Math.max(loopStart, Math.min(frameLen, leftHeader.endLoop - startFrame))
      const loop = (sampleModes === 1 || sampleModes === 3) && loopEnd > loopStart
      const baseRoot = rootKeyOverride !== null ? rootKeyOverride : leftHeader.originalPitch
      const rootKey =
        (baseRoot >= 0 && baseRoot <= 127 ? baseRoot : 60) + leftHeader.pitchCorrection / 100
      const sampleInfo: SampleInfo = {
        buffer,
        sampleRate,
        rootKey,
        loop,
        loopStart,
        loopEnd,
      }
      samples.push(sampleInfo)
      const zone: SoundFontZone = {
        sampleIndex: samples.length - 1,
        rootKey,
        keyLow,
        keyHigh,
        velLow,
        velHigh,
      }
      if (attenuationCb > 0) zone.attenuationCb = attenuationCb
      if (pan !== 0) zone.pan = pan
      if (filterFcCents !== null) zone.filterFcCents = filterFcCents
      if (filterQCb !== null) zone.filterQCb = filterQCb
      if (hasModLfo) {
        zone.modLfo = {
          delaySec: sf2TimecentsToSeconds(modLfoDelayTc),
          freqHz: sf2AbsoluteCentsToHz(modLfoFreqCents),
          toPitchCents: modLfoToPitchCents,
          toFilterFcCents: modLfoToFilterCents,
        }
      }
      if (hasVibLfo) {
        zone.vibLfo = {
          delaySec: sf2TimecentsToSeconds(vibLfoDelayTc),
          freqHz: sf2AbsoluteCentsToHz(vibLfoFreqCents),
          toPitchCents: vibLfoToPitchCents,
          toFilterFcCents: 0,
        }
      }
      if (hasModEnv) {
        zone.modEnv = {
          delaySec: sf2TimecentsToSeconds(modEnvDelayTc),
          attackSec: sf2TimecentsToSeconds(modEnvAttackTc),
          holdSec: sf2TimecentsToSeconds(modEnvHoldTc),
          decaySec: sf2TimecentsToSeconds(modEnvDecayTc),
          sustain: modEnvSustainPermille / 1000,
          releaseSec: sf2TimecentsToSeconds(modEnvReleaseTc),
          toPitchCents: modEnvToPitchCents,
          toFilterFcCents: modEnvToFilterCents,
        }
      }
      const zoneMods = [...instrumentGlobalMods, ...bagMods]
      if (zoneMods.length > 0) zone.modulators = zoneMods
      decodedZones.push(zone)
    }
    if (decodedZones.length === 0) continue
    const firstZone = decodedZones[0]!
    const presetInfo: PresetInfo = {
      program: preset.program,
      bank: preset.bank,
      name: preset.name,
      sampleIndex: firstZone.sampleIndex,
      rootKey: firstZone.rootKey,
      zones: decodedZones,
    }
    if (firstZone.attenuationCb !== undefined) presetInfo.attenuationCb = firstZone.attenuationCb
    if (firstZone.pan !== undefined) presetInfo.pan = firstZone.pan
    if (firstZone.filterFcCents !== undefined) presetInfo.filterFcCents = firstZone.filterFcCents
    if (firstZone.filterQCb !== undefined) presetInfo.filterQCb = firstZone.filterQCb
    if (presetMods.length > 0) presetInfo.modulators = presetMods
    presets.push(presetInfo)
  }

  if (presets.length === 0) throw new Error('SF2: no playable presets found')

  return {
    name: sfName,
    presets,
    samples,
    findPreset(b, p) {
      return presets.find((x) => x.bank === b && x.program === p) ?? null
    },
    findByProgram(p) {
      return presets.find((x) => x.bank === 0 && x.program === p) ?? null
    },
  }
}

function recordCount(chunk: RiffChunk, recordSize: number, name: string, hasTerminator = true): number {
  if (chunk.size < recordSize) throw new Error(`SF2: invalid ${name} chunk`)
  const total = Math.floor(chunk.size / recordSize)
  return hasTerminator ? Math.max(0, total - 1) : total
}

function readRiffLists(view: DataView, totalSize: number): RiffList[] {
  if (totalSize < 12) throw new Error('SF2: file too small')
  if (readAscii(view, 0, 4) !== 'RIFF') throw new Error('SF2: not a RIFF file')
  const riffSize = view.getUint32(4, true)
  const riffEnd = Math.min(totalSize, 8 + riffSize)
  if (readAscii(view, 8, 4) !== 'sfbk') throw new Error('SF2: missing sfbk magic')
  const lists: RiffList[] = []
  let off = 12
  while (off + 8 <= riffEnd) {
    const id = readAscii(view, off, 4)
    const size = view.getUint32(off + 4, true)
    const dataOffset = off + 8
    if (dataOffset + size > totalSize) throw new Error(`SF2: truncated chunk ${id.trim()}`)
    if (id === 'LIST' && size >= 4) {
      lists.push({
        type: readAscii(view, dataOffset, 4),
        dataOffset: dataOffset + 4,
        size: size - 4,
      })
    }
    off = dataOffset + size + (size % 2)
  }
  return lists
}

function findSubChunk(view: DataView, list: RiffList, fourcc: string): RiffChunk | null {
  let off = list.dataOffset
  const end = list.dataOffset + list.size
  while (off + 8 <= end) {
    const id = readAscii(view, off, 4)
    const size = view.getUint32(off + 4, true)
    const dataOffset = off + 8
    if (id === fourcc) return { dataOffset, size }
    off = dataOffset + size + (size % 2)
  }
  return null
}

function readAscii(view: DataView, offset: number, length: number): string {
  let s = ''
  for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i))
  return s
}

function readName(view: DataView, offset: number, length: number): string {
  return readAscii(view, offset, length).replace(/\0/g, '').trim()
}

/**
 * SoundFontPlayer：用 AudioBufferSourceNode 触发样本回放。
 * dest：连接到 effect chain 或 master 的 AudioNode
 * note：MidiNote（pitch + durationSec + velocity）
 * when：绝对时间（ctx.currentTime）
 */
export class SoundFontPlayer {
  constructor(private sf: SoundFont) {}

  triggerNote(
    ctx: BaseAudioContext,
    dest: AudioNode,
    note: MidiNote,
    when: number,
    preset?: { program: number },
  ): void {
    const p = preset?.program ?? note.pitch
    const presetInfo = this.sf.findByProgram(p)
    if (!presetInfo) return
    // R0-AE：按键区/力度区触发全部匹配 zone（单 zone 时与原行为一致）。
    const zones = selectSf2Zones(presetInfo, note.pitch, note.velocity)
    const vel = Math.max(0, Math.min(1, note.velocity / 127))
    for (const zone of zones) {
      const sample = this.sf.samples[zone.sampleIndex]
      if (!sample) continue

      const modulation = applySoundFontModulators(
        mergeSoundFontModulators(presetInfo.modulators, zone.modulators),
        { velocity: note.velocity, key: note.pitch },
        {
          attenuationCb: zone.attenuationCb ?? 0,
          pan: zone.pan ?? 0,
          filterFcCents: zone.filterFcCents ?? 13500,
          filterQCb: zone.filterQCb ?? 0,
          vibLfoToPitchCents: zone.vibLfo?.toPitchCents ?? 0,
        },
      )
      const src = ctx.createBufferSource()
      src.buffer = sample.buffer
      const semitones =
        note.pitch -
        zone.rootKey +
        modulation.coarseTuneSemitones +
        modulation.fineTuneCents / 100
      src.playbackRate.value = Math.pow(2, semitones / 12)
      if (sample.loop && sample.loopEnd > sample.loopStart && sample.sampleRate > 0) {
        src.loop = true
        src.loopStart = sample.loopStart / sample.sampleRate
        src.loopEnd = sample.loopEnd / sample.sampleRate
      }

      // R0-BH：igen 48 衰减与 igen 17 pan；R0-BL：叠加 pmod/imod 调制后的衰减/声像/音高
      const attenuationGain = modulation.attenuationCb
        ? Math.pow(10, -modulation.attenuationCb / 200)
        : 1
      const zonePeak = vel * attenuationGain
      const gain = ctx.createGain()
      gain.gain.value = 0
      gain.gain.setValueAtTime(0, when)
      gain.gain.linearRampToValueAtTime(zonePeak, when + 0.005)
      gain.gain.setValueAtTime(zonePeak, when + note.durationSec)
      gain.gain.linearRampToValueAtTime(0, when + note.durationSec + 0.05)

      let panner: StereoPannerNode | null = null
      if (modulation.pan !== 0) {
        panner = ctx.createStereoPanner()
        panner.pan.value = Math.max(-1, Math.min(1, modulation.pan / 500))
      }

      let filter: BiquadFilterNode | null = null
      const hasFilterMod =
        Math.abs(zone.modLfo?.toFilterFcCents ?? 0) > 1e-6 ||
        Math.abs(zone.modEnv?.toFilterFcCents ?? 0) > 1e-6
      const bypassFilter =
        modulation.filterFcCents >= 13400 && modulation.filterQCb <= 0 && !hasFilterMod
      if (!bypassFilter) {
        filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        const nyquistLimit = Math.max(20, ctx.sampleRate * 0.49)
        filter.frequency.value = Math.max(
          20,
          Math.min(nyquistLimit, sf2FilterCutoffHz(modulation.filterFcCents)),
        )
        filter.Q.value = sf2FilterQ(modulation.filterQCb)
        src.connect(filter)
        filter.connect(gain)
      } else {
        src.connect(gain)
      }
      if (panner) {
        gain.connect(panner)
        panner.connect(dest)
      } else {
        gain.connect(dest)
      }

      // R0-BQ：ModLFO / VibLFO（Oscillator→depth Gain→detune cents）与 ModEnv（ConstantSource 曲线→depth Gain→detune）
      const modNodes: AudioScheduledSourceNode[] = []
      const modGains: GainNode[] = []
      const noteEnd = when + note.durationSec
      const stopAt = noteEnd + 0.09
      const attachLfo = (
        freqHz: number,
        delaySec: number,
        targets: Array<{ param: AudioParam; depth: number }>,
      ) => {
        const delay = Math.max(0, Number.isFinite(delaySec) ? delaySec : 0)
        if (delay >= note.durationSec) return
        const active = targets.filter((target) => Math.abs(target.depth) > 1e-6)
        if (active.length === 0) return
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.value = Math.max(0.01, Math.min(100, freqHz))
        osc.start(when + delay)
        osc.stop(stopAt)
        modNodes.push(osc)
        for (const target of active) {
          const depthGain = ctx.createGain()
          depthGain.gain.value = target.depth
          osc.connect(depthGain)
          depthGain.connect(target.param)
          modGains.push(depthGain)
        }
      }
      if (zone.modLfo) {
        const targets: Array<{ param: AudioParam; depth: number }> = [
          { param: src.detune, depth: zone.modLfo.toPitchCents },
        ]
        if (filter) {
          targets.push({ param: filter.detune, depth: zone.modLfo.toFilterFcCents })
        }
        attachLfo(zone.modLfo.freqHz, zone.modLfo.delaySec, targets)
      }
      // R0-BQ：VibLFO 深度可来自区域 generator（6）与默认/区域调制器（dest 6，如 channel pressure/CC1）
      if (zone.vibLfo || Math.abs(modulation.vibLfoToPitchCents) > 1e-6) {
        const vibFreq = zone.vibLfo?.freqHz ?? 8.176
        const vibDelay = zone.vibLfo?.delaySec ?? 0
        attachLfo(vibFreq, vibDelay, [
          { param: src.detune, depth: modulation.vibLfoToPitchCents },
        ])
      }
      if (
        zone.modEnv &&
        (Math.abs(zone.modEnv.toPitchCents) > 1e-6 ||
          Math.abs(zone.modEnv.toFilterFcCents) > 1e-6)
      ) {
        const envSource = ctx.createConstantSource()
        envSource.offset.value = 0
        const total = Math.max(0.01, note.durationSec + zone.modEnv.releaseSec)
        envSource.offset.setValueCurveAtTime(
          buildModEnvelopeCurve(zone.modEnv, note.durationSec, 96),
          when,
          total,
        )
        envSource.start(when)
        envSource.stop(when + total + 0.02)
        modNodes.push(envSource)
        if (Math.abs(zone.modEnv.toPitchCents) > 1e-6) {
          const depthGain = ctx.createGain()
          depthGain.gain.value = zone.modEnv.toPitchCents
          envSource.connect(depthGain)
          depthGain.connect(src.detune)
          modGains.push(depthGain)
        }
        if (filter && Math.abs(zone.modEnv.toFilterFcCents) > 1e-6) {
          const depthGain = ctx.createGain()
          depthGain.gain.value = zone.modEnv.toFilterFcCents
          envSource.connect(depthGain)
          depthGain.connect(filter.detune)
          modGains.push(depthGain)
        }
      }
      src.onended = () => {
        for (const modNode of modNodes) {
          try {
            modNode.stop()
          } catch {
            /* 清理/释放阶段忽略：调制源可能已停止 */
          }
          try {
            modNode.disconnect()
          } catch {
            /* 清理/释放阶段忽略：调制源可能已断开 */
          }
        }
        for (const modGain of modGains) {
          try {
            modGain.disconnect()
          } catch {
            /* 清理/释放阶段忽略：调制增益可能已断开 */
          }
        }
        try {
          src.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
        if (filter) {
          try {
            filter.disconnect()
          } catch {
            /* 清理/释放阶段忽略：滤波节点可能已断开，避免中断后续清理 */
          }
        }
        try {
          gain.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
        if (panner) {
          try {
            panner.disconnect()
          } catch {
            /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
          }
        }
      }
      src.start(when)
      src.stop(when + note.durationSec + 0.06)
    }
  }
}

/** v1 工具：给定 instrument.source 返回 SynthParams（内置波形占位） */
export function resolveBuiltInSynthParams(source: string): SynthParams | null {
  if (!source.startsWith('built-in:')) return null
  const wf = source.slice('built-in:'.length) as Waveform
  const valid: Waveform[] = ['sine', 'square', 'sawtooth', 'triangle']
  if (!valid.includes(wf)) return null
  return {
    waveform: wf,
    envelope: { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.2 },
    masterGain: 0.6,
  }
}