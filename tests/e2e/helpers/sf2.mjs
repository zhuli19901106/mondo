// R0-W/R0-AE：生成最小但符合 SoundFont 2.04 结构的真实 .sf2 测试夹具
// （RIFF sfbk → LIST INFO/sdta/pdta；pdta 含 phdr/pbag/pmod/pgen/inst/ibag/imod/igen/shdr）。
// 支持单 zone（旧字段）与多 zone（zones: keyRange/velRange/rootKey/loop/overrideRootKey）。
import { writeFileSync } from 'node:fs'

function padToEven(buf) {
  return buf.length % 2 === 0 ? buf : Buffer.concat([buf, Buffer.alloc(1)])
}

function chunk(id, payload) {
  const padded = padToEven(payload)
  const head = Buffer.alloc(8)
  head.write(id, 0, 4, 'ascii')
  head.writeUInt32LE(payload.length, 4)
  return Buffer.concat([head, padded])
}

function list(type, chunks) {
  return chunk('LIST', Buffer.concat([Buffer.from(type, 'ascii'), ...chunks]))
}

function fixedName(name, length) {
  const out = Buffer.alloc(length)
  Buffer.from(String(name).slice(0, length - 1), 'ascii').copy(out, 0)
  return out
}

function makePcm(frequency, seconds, sampleRate, amplitude) {
  const frames = Math.floor(seconds * sampleRate)
  const buf = Buffer.alloc(frames * 2)
  for (let i = 0; i < frames; i++) {
    const value = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * amplitude
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(value * 32767))), i * 2)
  }
  return buf
}

/**
 * @param {{
 *   name: string;
 *   presets: Array<{
 *     name: string;
 *     program: number;
 *     bank?: number;
 *     frequency?: number;
 *     seconds?: number;
 *     sampleRate?: number;
 *     rootKey?: number;
 *     amplitude?: number;
 *     loop?: boolean;
 *     attenuationCb?: number;
 *     pan?: number;
 *     zones?: Array<{
 *       name?: string;
 *       frequency: number;
 *       seconds?: number;
 *       sampleRate?: number;
 *       rootKey?: number;
 *       amplitude?: number;
 *       loop?: boolean;
 *       keyLow?: number;
 *       keyHigh?: number;
 *       velLow?: number;
 *       velHigh?: number;
 *       overrideRootKey?: number;
 *       attenuationCb?: number;
 *       pan?: number;
 *       filterFcCents?: number;
 *       filterQCb?: number;
 *       modLfoToPitchCents?: number;
 *       vibLfoToPitchCents?: number;
 *       modEnvToPitchCents?: number;
 *       modLfoToFilterFcCents?: number;
 *       modEnvToFilterFcCents?: number;
 *       delayModLfoTc?: number;
 *       freqModLfoCents?: number;
 *       delayVibLfoTc?: number;
 *       freqVibLfoCents?: number;
 *       delayModEnvTc?: number;
 *       attackModEnvTc?: number;
 *       holdModEnvTc?: number;
 *       decayModEnvTc?: number;
 *       sustainModEnvPermille?: number;
 *       releaseModEnvTc?: number;
 *       modulators?: Array<{ src: number; dest: number; amount: number; amtSrc?: number; transform?: number }>;
 *     }>;
 *     modulators?: Array<{ src: number; dest: number; amount: number; amtSrc?: number; transform?: number }>;
 *     filterFcCents?: number;
 *     filterQCb?: number;
 *     modLfoToPitchCents?: number;
 *     vibLfoToPitchCents?: number;
 *     modEnvToPitchCents?: number;
 *     modLfoToFilterFcCents?: number;
 *     modEnvToFilterFcCents?: number;
 *     delayModLfoTc?: number;
 *     freqModLfoCents?: number;
 *     delayVibLfoTc?: number;
 *     freqVibLfoCents?: number;
 *     delayModEnvTc?: number;
 *     attackModEnvTc?: number;
 *     holdModEnvTc?: number;
 *     decayModEnvTc?: number;
 *     sustainModEnvPermille?: number;
 *     releaseModEnvTc?: number;
 *   }>;
 * }} spec
 * @returns {Buffer}
 */
export function buildSf2(spec) {
  const presets = spec.presets
  const pcmParts = []
  const sampleHeaders = []
  let cursor = 0
  const presetZones = []

  const makeHeader = (name, start, end, sampleRate, rootKey, sampleLink, sampleType) => {
    const sh = Buffer.alloc(46)
    fixedName(name, 20).copy(sh, 0)
    sh.writeUInt32LE(start, 20)
    sh.writeUInt32LE(end, 24)
    sh.writeUInt32LE(start, 28)
    sh.writeUInt32LE(end, 32)
    sh.writeUInt32LE(sampleRate, 36)
    sh.writeUInt8(rootKey, 40)
    sh.writeInt8(0, 41)
    sh.writeUInt16LE(sampleLink, 42)
    sh.writeUInt16LE(sampleType, 44)
    return sh
  }

  for (const preset of presets) {
    const sourceZones =
      Array.isArray(preset.zones) && preset.zones.length > 0 ? preset.zones : [preset]
    const zones = []
    for (const rawZone of sourceZones) {
      const sampleRate = rawZone.sampleRate ?? preset.sampleRate ?? 48000
      const seconds = rawZone.seconds ?? preset.seconds ?? 2
      const rootKey = rawZone.rootKey ?? preset.rootKey ?? 69
      const frequency = rawZone.frequency ?? preset.frequency
      const amplitude = rawZone.amplitude ?? preset.amplitude ?? 0.3
      const stereo = rawZone.stereo === true || preset.stereo === true
      const zoneName = rawZone.name ?? preset.name
      let sampleIndex
      if (stereo) {
        // R0-AG：左右声道各一个 shdr，sampleType 4(left)/2(right)，sampleLink 互指。
        const leftPcm = makePcm(frequency, seconds, sampleRate, amplitude)
        const rightFreq = rawZone.frequencyRight ?? preset.frequencyRight ?? frequency
        const rightAmp = rawZone.amplitudeRight ?? preset.amplitudeRight ?? amplitude
        const rightPcm = makePcm(rightFreq, seconds, sampleRate, rightAmp)
        const leftFrames = leftPcm.length / 2
        const rightFrames = rightPcm.length / 2
        const leftIndex = sampleHeaders.length
        const rightIndex = leftIndex + 1
        const leftStart = cursor
        const leftEnd = leftStart + leftFrames
        pcmParts.push(leftPcm)
        cursor = leftEnd
        const rightStart = cursor
        const rightEnd = rightStart + rightFrames
        pcmParts.push(rightPcm)
        cursor = rightEnd
        sampleHeaders.push(
          makeHeader(zoneName, leftStart, leftEnd, sampleRate, rootKey, rightIndex, 4),
        )
        sampleHeaders.push(
          makeHeader(`${zoneName} R`, rightStart, rightEnd, sampleRate, rootKey, leftIndex, 2),
        )
        sampleIndex = leftIndex
      } else {
        const pcm = makePcm(frequency, seconds, sampleRate, amplitude)
        const frames = pcm.length / 2
        sampleIndex = sampleHeaders.length
        pcmParts.push(pcm)
        sampleHeaders.push(
          makeHeader(zoneName, cursor, cursor + frames, sampleRate, rootKey, 0, 1),
        )
        cursor += frames
      }
      zones.push({
        sampleIndex,
        loop: rawZone.loop ?? preset.loop ?? false,
        keyLow: rawZone.keyLow,
        keyHigh: rawZone.keyHigh,
        velLow: rawZone.velLow,
        velHigh: rawZone.velHigh,
        overrideRootKey: rawZone.overrideRootKey,
        attenuationCb: rawZone.attenuationCb ?? preset.attenuationCb,
        pan: rawZone.pan ?? preset.pan,
        filterFcCents: rawZone.filterFcCents ?? preset.filterFcCents,
        filterQCb: rawZone.filterQCb ?? preset.filterQCb,
        modLfoToPitchCents: rawZone.modLfoToPitchCents ?? preset.modLfoToPitchCents,
        vibLfoToPitchCents: rawZone.vibLfoToPitchCents ?? preset.vibLfoToPitchCents,
        modEnvToPitchCents: rawZone.modEnvToPitchCents ?? preset.modEnvToPitchCents,
        modLfoToFilterFcCents: rawZone.modLfoToFilterFcCents ?? preset.modLfoToFilterFcCents,
        modEnvToFilterFcCents: rawZone.modEnvToFilterFcCents ?? preset.modEnvToFilterFcCents,
        delayModLfoTc: rawZone.delayModLfoTc ?? preset.delayModLfoTc,
        freqModLfoCents: rawZone.freqModLfoCents ?? preset.freqModLfoCents,
        delayVibLfoTc: rawZone.delayVibLfoTc ?? preset.delayVibLfoTc,
        freqVibLfoCents: rawZone.freqVibLfoCents ?? preset.freqVibLfoCents,
        delayModEnvTc: rawZone.delayModEnvTc ?? preset.delayModEnvTc,
        attackModEnvTc: rawZone.attackModEnvTc ?? preset.attackModEnvTc,
        holdModEnvTc: rawZone.holdModEnvTc ?? preset.holdModEnvTc,
        decayModEnvTc: rawZone.decayModEnvTc ?? preset.decayModEnvTc,
        sustainModEnvPermille: rawZone.sustainModEnvPermille ?? preset.sustainModEnvPermille,
        releaseModEnvTc: rawZone.releaseModEnvTc ?? preset.releaseModEnvTc,
        modulators: rawZone.modulators,
      })
    }
    presetZones.push(zones)
  }

  // INFO
  const ifil = Buffer.alloc(4)
  ifil.writeUInt16LE(2, 0)
  ifil.writeUInt16LE(1, 2)
  const inam = padToEven(Buffer.from(`${spec.name}\0`, 'ascii'))
  const infoList = list('INFO', [chunk('ifil', ifil), chunk('INAM', inam)])
  const smpl = Buffer.concat(pcmParts)
  const sdtaList = list('sdta', [chunk('smpl', smpl)])

  // pdta lists
  const phdr = Buffer.alloc(38 * (presets.length + 1))
  const pbag = Buffer.alloc(4 * (presets.length + 1))
  const pgen = Buffer.alloc(4 * (presets.length + 1))
  const inst = Buffer.alloc(22 * (presets.length + 1))
  const totalZones = presetZones.reduce((sum, zones) => sum + zones.length, 0)
  const ibag = Buffer.alloc(4 * (totalZones + 1))
  const igenRecords = []
  const pmodRecords = []
  const imodRecords = []
  let ibagCursor = 0
  for (let i = 0; i < presets.length; i++) {
    const p = presets[i]
    const presetBase = i * 38
    fixedName(p.name, 20).copy(phdr, presetBase)
    phdr.writeUInt16LE(p.program, presetBase + 20)
    phdr.writeUInt16LE(p.bank ?? 0, presetBase + 22)
    phdr.writeUInt16LE(i, presetBase + 24)
    // pbag: genNdx=i, modNdx 指向该 preset 的 pmod 记录起点
    pbag.writeUInt16LE(i, i * 4)
    pbag.writeUInt16LE(pmodRecords.length, i * 4 + 2)
    if (Array.isArray(p.modulators)) pmodRecords.push(...p.modulators)
    // pgen: instrument generator (oper 41) amount i
    pgen.writeUInt16LE(41, i * 4)
    pgen.writeUInt16LE(i, i * 4 + 2)
    // inst: instBagNdx = first ibag of this preset's zones
    fixedName(`Inst ${p.name}`, 20).copy(inst, i * 22)
    inst.writeUInt16LE(ibagCursor, i * 22 + 20)
    for (const zone of presetZones[i]) {
      ibag.writeUInt16LE(igenRecords.length, ibagCursor * 4)
      ibag.writeUInt16LE(imodRecords.length, ibagCursor * 4 + 2)
      if (Array.isArray(zone.modulators)) imodRecords.push(...zone.modulators)
      ibagCursor += 1
      const hasKeyRange = zone.keyLow !== undefined || zone.keyHigh !== undefined
      if (hasKeyRange) {
        const lo = zone.keyLow ?? 0
        const hi = zone.keyHigh ?? 127
        igenRecords.push([43, (hi << 8) | lo])
      }
      const hasVelRange = zone.velLow !== undefined || zone.velHigh !== undefined
      if (hasVelRange) {
        const lo = zone.velLow ?? 0
        const hi = zone.velHigh ?? 127
        igenRecords.push([44, (hi << 8) | lo])
      }
      igenRecords.push([53, zone.sampleIndex]) // sampleID
      if (zone.loop) igenRecords.push([54, 1]) // sampleModes = continuous loop
      if (zone.overrideRootKey !== undefined) {
        igenRecords.push([58, zone.overrideRootKey & 0xffff])
      }
      if (zone.attenuationCb !== undefined) {
        igenRecords.push([48, Math.max(0, Math.min(1440, Math.round(zone.attenuationCb)))])
      }
      if (zone.pan !== undefined) {
        igenRecords.push([17, Math.round(zone.pan) & 0xffff])
      }
      if (zone.filterFcCents !== undefined) {
        igenRecords.push([8, Math.round(zone.filterFcCents) & 0xffff])
      }
      if (zone.filterQCb !== undefined) {
        igenRecords.push([9, Math.round(zone.filterQCb) & 0xffff])
      }
      const lfoEnvOps = [
        [5, zone.modLfoToPitchCents],
        [6, zone.vibLfoToPitchCents],
        [7, zone.modEnvToPitchCents],
        [10, zone.modLfoToFilterFcCents],
        [11, zone.modEnvToFilterFcCents],
        [21, zone.delayModLfoTc],
        [22, zone.freqModLfoCents],
        [23, zone.delayVibLfoTc],
        [24, zone.freqVibLfoCents],
        [25, zone.delayModEnvTc],
        [26, zone.attackModEnvTc],
        [27, zone.holdModEnvTc],
        [28, zone.decayModEnvTc],
        [29, zone.sustainModEnvPermille],
        [30, zone.releaseModEnvTc],
      ]
      for (const [oper, value] of lfoEnvOps) {
        if (value !== undefined) igenRecords.push([oper, Math.round(value) & 0xffff])
      }
    }
  }
  const igen = Buffer.alloc(4 * (igenRecords.length + 1))
  const shdr = Buffer.alloc(46 * (sampleHeaders.length + 1))
  for (let i = 0; i < sampleHeaders.length; i++) sampleHeaders[i].copy(shdr, i * 46)
  for (let g = 0; g < igenRecords.length; g++) {
    igen.writeUInt16LE(igenRecords[g][0], g * 4)
    igen.writeUInt16LE(igenRecords[g][1], g * 4 + 2)
  }
  // terminal records
  fixedName('EOP', 20).copy(phdr, presets.length * 38)
  phdr.writeUInt16LE(presets.length, presets.length * 38 + 24)
  pbag.writeUInt16LE(presets.length, presets.length * 4)
  pbag.writeUInt16LE(pmodRecords.length, presets.length * 4 + 2)
  pgen.writeUInt16LE(0, presets.length * 4)
  fixedName('EOI', 20).copy(inst, presets.length * 22)
  inst.writeUInt16LE(totalZones, presets.length * 22 + 20)
  ibag.writeUInt16LE(igenRecords.length, totalZones * 4)
  ibag.writeUInt16LE(imodRecords.length, totalZones * 4 + 2)
  igen.writeUInt16LE(0, igenRecords.length * 4)
  fixedName('EOS', 20).copy(shdr, sampleHeaders.length * 46)
  const serializeMods = (records) => {
    const buf = Buffer.alloc(10 * (records.length + 1))
    records.forEach((m, i) => {
      const base = i * 10
      buf.writeUInt16LE((m.src ?? 0) & 0xffff, base)
      buf.writeUInt16LE((m.dest ?? 0) & 0xffff, base + 2)
      buf.writeInt16LE(m.amount ?? 0, base + 4)
      buf.writeUInt16LE((m.amtSrc ?? 0) & 0xffff, base + 6)
      buf.writeUInt16LE((m.transform ?? 0) & 0xffff, base + 8)
    })
    return buf
  }
  const pmod = serializeMods(pmodRecords)
  const imod = serializeMods(imodRecords)
  const pdtaList = list('pdta', [
    chunk('phdr', phdr),
    chunk('pbag', pbag),
    chunk('pmod', pmod),
    chunk('pgen', pgen),
    chunk('inst', inst),
    chunk('ibag', ibag),
    chunk('imod', imod),
    chunk('igen', igen),
    chunk('shdr', shdr),
  ])

  const body = Buffer.concat([Buffer.from('sfbk', 'ascii'), infoList, sdtaList, pdtaList])
  const riff = Buffer.alloc(8)
  riff.write('RIFF', 0, 4, 'ascii')
  riff.writeUInt32LE(body.length, 4)
  return Buffer.concat([riff, body])
}

export const GOLDEN_SF2 = Object.freeze({
  fileName: 'golden.sf2',
  fontName: 'Mondo Golden SF',
  programA: 0,
  nameA: 'Golden A 440',
  frequencyA: 440,
  programB: 2,
  nameB: 'Golden B 880',
  frequencyB: 880,
  programSplit: 4,
  nameSplit: 'Golden Split',
  frequencySplitLow: 440,
  frequencySplitHigh: 660,
  programStereo: 6,
  nameStereo: 'Golden Stereo',
  frequencyStereoLeft: 440,
  frequencyStereoRight: 880,
  programPanned: 8,
  namePanned: 'Golden Panned',
  attenuationCbPanned: 60,
  panPanned: 500,
  programModulated: 10,
  nameModulated: 'Golden Modulated',
  modPanSrc: 0x0002,
  modPanDest: 17,
  modPanAmount: 500,
  modAttenSrc: 0x0002,
  modAttenDest: 48,
  modAttenAmount: 100,
  programFiltered: 12,
  nameFiltered: 'Golden Filtered',
  filterFcCents: 7000,
  filterQCb: 0,
  programModEnv: 14,
  nameModEnv: 'Golden ModEnv',
  modEnvFilterFcCents: 8000,
  modEnvFilterDepthCents: -6000,
  modEnvAttackTc: -2400,
  modEnvSustainPermille: 1000,
  rootKey: 69,
})

export function writeGoldenSf2(filePath) {
  const bytes = buildSf2({
    name: GOLDEN_SF2.fontName,
    presets: [
      {
        name: GOLDEN_SF2.nameA,
        program: GOLDEN_SF2.programA,
        frequency: GOLDEN_SF2.frequencyA,
        rootKey: GOLDEN_SF2.rootKey,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
      },
      {
        name: GOLDEN_SF2.nameB,
        program: GOLDEN_SF2.programB,
        frequency: GOLDEN_SF2.frequencyB,
        rootKey: GOLDEN_SF2.rootKey,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
      },
      {
        // R0-AE：真实多 zone 键区 preset；A4(69) 必须选低键区 0..71 的 440Hz 样本
        // （旧解析器只取首 zone 高键区 72..127 的 660Hz/root72，会得到 554Hz 而非 440Hz）。
        name: GOLDEN_SF2.nameSplit,
        program: GOLDEN_SF2.programSplit,
        rootKey: GOLDEN_SF2.rootKey,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
        zones: [
          {
            name: 'Split High',
            frequency: GOLDEN_SF2.frequencySplitHigh,
            rootKey: 72,
            keyLow: 72,
            keyHigh: 127,
            seconds: 3,
            sampleRate: 48000,
            amplitude: 0.3,
          },
          {
            name: 'Split Low',
            frequency: GOLDEN_SF2.frequencySplitLow,
            rootKey: 69,
            keyLow: 0,
            keyHigh: 71,
            seconds: 3,
            sampleRate: 48000,
            amplitude: 0.3,
          },
        ],
      },
      {
        // R0-AG：真实 stereo linked sample：left 440Hz / right 880Hz，sampleType 4/2 互指。
        name: GOLDEN_SF2.nameStereo,
        program: GOLDEN_SF2.programStereo,
        rootKey: GOLDEN_SF2.rootKey,
        frequency: GOLDEN_SF2.frequencyStereoLeft,
        frequencyRight: GOLDEN_SF2.frequencyStereoRight,
        stereo: true,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
      },
      {
        // R0-BH：igen 48 initialAttenuation 60cB(-6dB) + igen 17 pan +500(右声道满)
        name: GOLDEN_SF2.namePanned,
        program: GOLDEN_SF2.programPanned,
        frequency: 440,
        rootKey: GOLDEN_SF2.rootKey,
        attenuationCb: GOLDEN_SF2.attenuationCbPanned,
        pan: GOLDEN_SF2.panPanned,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
      },
      {
        // R0-BL：preset pmod → pan，instrument zone imod → initialAttenuation（velocity 100 时叠加）
        name: GOLDEN_SF2.nameModulated,
        program: GOLDEN_SF2.programModulated,
        frequency: 440,
        rootKey: GOLDEN_SF2.rootKey,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
        modulators: [
          {
            src: GOLDEN_SF2.modPanSrc,
            dest: GOLDEN_SF2.modPanDest,
            amount: GOLDEN_SF2.modPanAmount,
          },
        ],
        zones: [
          {
            frequency: 440,
            rootKey: GOLDEN_SF2.rootKey,
            modulators: [
              {
                src: GOLDEN_SF2.modAttenSrc,
                dest: GOLDEN_SF2.modAttenDest,
                amount: GOLDEN_SF2.modAttenAmount,
              },
            ],
          },
        ],
      },
      {
        // R0-BM：igen 8 initialFilterFc / igen 9 initialFilterQ（velocity 默认调制器会把 cutoff 再拉低）
        name: GOLDEN_SF2.nameFiltered,
        program: GOLDEN_SF2.programFiltered,
        frequency: 440,
        rootKey: GOLDEN_SF2.rootKey,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
        filterFcCents: GOLDEN_SF2.filterFcCents,
        filterQCb: GOLDEN_SF2.filterQCb,
      },
      {
        // R0-BQ：ModEnv → Filter cutoff 慢开包络（attack 0.25s 把 cutoff 从 ~8000c 压到 2000c）
        name: GOLDEN_SF2.nameModEnv,
        program: GOLDEN_SF2.programModEnv,
        frequency: 440,
        rootKey: GOLDEN_SF2.rootKey,
        seconds: 3,
        sampleRate: 48000,
        amplitude: 0.3,
        filterFcCents: GOLDEN_SF2.modEnvFilterFcCents,
        filterQCb: 0,
        modEnvToFilterFcCents: GOLDEN_SF2.modEnvFilterDepthCents,
        attackModEnvTc: GOLDEN_SF2.modEnvAttackTc,
        sustainModEnvPermille: GOLDEN_SF2.modEnvSustainPermille,
      },
    ],
  })
  writeFileSync(filePath, bytes)
  return filePath
}
