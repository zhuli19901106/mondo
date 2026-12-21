// E2E 音频 fixture：生成 440Hz 测试音、通过系统输出播放（回环输入测试）、解析 WAV 客观指标。
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

export function writeToneWav(
  path,
  { freq = 440, seconds = 1.5, sampleRate = 48000, amplitude = 0.3 } = {},
) {
  const frames = Math.floor(seconds * sampleRate)
  const dataSize = frames * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < frames; i++) {
    const v = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amplitude
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  writeFileSync(path, buf)
}

/** R0-E：写出最小单轨 SMF（format 1, PPQ 480），含 tempo/拍号与一个长音，供导入/Bounce golden 使用。 */
export function writeMidiToneFile(
  path,
  { midiNote = 69, seconds = 1, bpm = 120, ppq = 480, velocity = 100, name = 'Golden A4' } = {},
) {
  const vlq = (value) => {
    const bytes = [value & 0x7f]
    let v = value >> 7
    while (v > 0) {
      bytes.push((v & 0x7f) | 0x80)
      v >>= 7
    }
    return bytes.reverse()
  }
  const u32 = (value) => [
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]
  const u16 = (value) => [(value >>> 8) & 0xff, value & 0xff]
  const nameBytes = [...Buffer.from(name, 'utf8')]
  const usPerQuarter = Math.round(60000000 / bpm)
  const lengthTicks = Math.max(1, Math.round((seconds * ppq * bpm) / 60))
  const track = [
    ...vlq(0),
    0xff,
    0x03,
    ...vlq(nameBytes.length),
    ...nameBytes,
    ...vlq(0),
    0xff,
    0x51,
    0x03,
    (usPerQuarter >> 16) & 0xff,
    (usPerQuarter >> 8) & 0xff,
    usPerQuarter & 0xff,
    ...vlq(0),
    0xff,
    0x58,
    0x04,
    4,
    2,
    24,
    8,
    ...vlq(0),
    0x90,
    midiNote & 0x7f,
    velocity & 0x7f,
    ...vlq(lengthTicks),
    0x80,
    midiNote & 0x7f,
    0,
    ...vlq(0),
    0xff,
    0x2f,
    0x00,
  ]
  const header = [
    ...Buffer.from('MThd', 'ascii'),
    ...u32(6),
    ...u16(1),
    ...u16(1),
    ...u16(ppq),
  ]
  const chunk = [...Buffer.from('MTrk', 'ascii'), ...u32(track.length), ...track]
  writeFileSync(path, Buffer.from([...header, ...chunk]))
}

/** 通过 Windows 默认输出设备播放 WAV（用于验证 WASAPI 回环录音；仅 win32 使用）。 */
export function playToneWindows(path) {
  if (process.platform !== 'win32') return null
  const escaped = path.replace(/'/g, "''")
  return spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-WindowStyle',
      'Hidden',
      '-Command',
      `(New-Object Media.SoundPlayer '${escaped}').PlaySync()`,
    ],
    { stdio: 'ignore' },
  )
}

export function analyzeWav(filePath, { segments = [] } = {}) {
  const buf = readFileSync(filePath)
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
    throw new Error('not a RIFF WAV file')
  }
  let offset = 12
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let dataOffset = -1
  let dataSize = 0
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(offset + 10)
      sampleRate = buf.readUInt32LE(offset + 12)
      bits = buf.readUInt16LE(offset + 22)
    } else if (id === 'data') {
      dataOffset = offset + 8
      dataSize = size
      break
    }
    offset += 8 + size + (size % 2)
  }
  if (dataOffset < 0 || bits !== 16 || channels <= 0) throw new Error('unsupported WAV format')
  const sampleCount = Math.floor(dataSize / 2)
  let peak = 0
  let sumSq = 0
  for (let i = 0; i < sampleCount; i++) {
    const v = buf.readInt16LE(dataOffset + i * 2) / 32768
    const a = Math.abs(v)
    if (a > peak) peak = a
    sumSq += v * v
  }
  const frames = Math.floor(sampleCount / channels)
  const segmentMetrics = {}
  for (const segment of segments) {
    const startFrame = Math.max(0, Math.floor(segment.startSec * sampleRate))
    const endFrame = Math.min(frames, Math.ceil(segment.endSec * sampleRate))
    let segPeak = 0
    let segSumSq = 0
    let segCount = 0
    const channelSumSq = new Array(channels).fill(0)
    let segFrames = 0
    for (let frame = startFrame; frame < endFrame; frame++) {
      segFrames += 1
      for (let channel = 0; channel < channels; channel++) {
        const index = frame * channels + channel
        const v = buf.readInt16LE(dataOffset + index * 2) / 32768
        const a = Math.abs(v)
        if (a > segPeak) segPeak = a
        segSumSq += v * v
        channelSumSq[channel] += v * v
        segCount += 1
      }
    }
    segmentMetrics[segment.name] = {
      startSec: segment.startSec,
      endSec: segment.endSec,
      peak: segPeak,
      rms: Math.sqrt(segSumSq / Math.max(1, segCount)),
      channelRms: channelSumSq.map((sum) => Math.sqrt(sum / Math.max(1, segFrames))),
    }
  }
  return {
    channels,
    sampleRate,
    bits,
    durationSec: frames / sampleRate,
    peak,
    rms: Math.sqrt(sumSq / Math.max(1, sampleCount)),
    dominantFrequencyHz: estimateDominantFrequencyHz(
      buf,
      dataOffset,
      channels,
      frames,
      sampleRate,
      peak,
      0,
    ),
    channelFrequenciesHz: Array.from({ length: channels }, (_, channel) =>
      estimateDominantFrequencyHz(buf, dataOffset, channels, frames, sampleRate, peak, channel),
    ),
    segments: segmentMetrics,
    size: buf.length,
  }
}

/**
 * R0-L 波形对比：读取两个 16-bit WAV 的同一时间窗/声道，返回皮尔逊相关系数与 RMS。
 * 用于验证效果链（如反相）在离线 Bounce 后确实改变/保持波形。
 */
export function compareWavCorrelation(
  pathA,
  pathB,
  { startSec = 0, endSec = 1.5, channel = 0 } = {},
) {
  const readPcm = (filePath) => {
    const buf = readFileSync(filePath)
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') {
      throw new Error('not a RIFF WAV file')
    }
    let offset = 12
    let channels = 0
    let sampleRate = 0
    let bits = 0
    let dataOffset = -1
    let dataSize = 0
    while (offset + 8 <= buf.length) {
      const id = buf.toString('ascii', offset, offset + 4)
      const size = buf.readUInt32LE(offset + 4)
      if (id === 'fmt ') {
        channels = buf.readUInt16LE(offset + 10)
        sampleRate = buf.readUInt32LE(offset + 12)
        bits = buf.readUInt16LE(offset + 22)
      } else if (id === 'data') {
        dataOffset = offset + 8
        dataSize = size
        break
      }
      offset += 8 + size + (size % 2)
    }
    if (dataOffset < 0 || bits !== 16 || channels <= 0) {
      throw new Error('unsupported WAV format')
    }
    const frames = Math.floor(Math.floor(dataSize / 2) / channels)
    return { buf, dataOffset, channels, sampleRate, frames }
  }
  const a = readPcm(pathA)
  const b = readPcm(pathB)
  if (a.channels !== b.channels || a.sampleRate !== b.sampleRate) {
    throw new Error('WAV format mismatch')
  }
  if (channel < 0 || channel >= a.channels) throw new Error('invalid channel')
  const startFrame = Math.max(0, Math.floor(startSec * a.sampleRate))
  const endFrame = Math.min(
    a.frames,
    b.frames,
    Math.ceil(endSec * a.sampleRate),
  )
  if (endFrame <= startFrame) throw new Error('empty comparison window')
  let sumAB = 0
  let sumA2 = 0
  let sumB2 = 0
  let maxAbsDiff = 0
  for (let frame = startFrame; frame < endFrame; frame++) {
    const indexA = (frame * a.channels + channel) * 2
    const indexB = (frame * b.channels + channel) * 2
    const va = a.buf.readInt16LE(a.dataOffset + indexA) / 32768
    const vb = b.buf.readInt16LE(b.dataOffset + indexB) / 32768
    sumAB += va * vb
    sumA2 += va * va
    sumB2 += vb * vb
    maxAbsDiff = Math.max(maxAbsDiff, Math.abs(va - vb))
  }
  const sampleCount = endFrame - startFrame
  return {
    sampleCount,
    correlation: sumAB / Math.sqrt(Math.max(1e-12, sumA2 * sumB2)),
    rmsA: Math.sqrt(sumA2 / sampleCount),
    rmsB: Math.sqrt(sumB2 / sampleCount),
    maxAbsDiff,
  }
}

/**
 * R0.4 golden WAV 辅助：从第一声道中间稳定段（0.2s–1.2s 或可用长度）统计正向过零，
 * 用线性插值求正弦/单音主频（用于验证导入/离线 Bounce 未变调、未变速）。
 */
function estimateDominantFrequencyHz(
  buf,
  dataOffset,
  channels,
  frames,
  sampleRate,
  peak,
  channel = 0,
) {
  if (frames < 64 || peak <= 0) return 0
  const startFrame = Math.min(frames - 1, Math.floor(sampleRate * 0.2))
  const endFrame = Math.min(frames, Math.floor(sampleRate * 0.2 + sampleRate))
  if (endFrame - startFrame < 64) return 0
  // 用正向过零间隔的中位数估计主频：对混响/静音间隙稳健，
  // 且不受过零附近采样点幅度阈值误判影响。
  const positions = []
  let prev = buf.readInt16LE(dataOffset + (startFrame * channels + channel) * 2) / 32768
  for (let frame = startFrame + 1; frame < endFrame; frame++) {
    const curr = buf.readInt16LE(dataOffset + (frame * channels + channel) * 2) / 32768
    if (prev <= 0 && curr > 0) {
      positions.push(frame - 1 + -prev / (curr - prev))
    }
    prev = curr
  }
  if (positions.length < 3) return 0
  const intervals = []
  for (let i = 1; i < positions.length; i++) {
    intervals.push(positions[i] - positions[i - 1])
  }
  intervals.sort((a, b) => a - b)
  const median = intervals[Math.floor(intervals.length / 2)]
  if (!(median > 0)) return 0
  return sampleRate / median
}
