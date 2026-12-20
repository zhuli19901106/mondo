import { describe, expect, it } from 'vitest'
import { buildMxlBytes, crc32, isMxlBytes, parseMxlBytes } from '../mxl'
import { parseMusicXmlData, parseMusicXmlToScore } from '../musicXmlAdapter'

const SIMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`

describe('mxl zip container', () => {
  it('computes CRC32 and recognizes ZIP bytes', () => {
    const bytes = new TextEncoder().encode('123456789')
    expect(crc32(bytes)).toBe(0xcbf43926)
    expect(isMxlBytes(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true)
    expect(isMxlBytes(Uint8Array.from([0x3c, 0x3f, 0x78, 0x6d]))).toBe(false)
  })

  it('roundtrips stored MusicXML through MXL container and reads score', async () => {
    const mxl = await buildMxlBytes(SIMPLE_XML)
    expect(mxl[0]).toBe(0x50)
    expect(mxl[1]).toBe(0x4b)
    const decoded = await parseMxlBytes(mxl)
    expect(decoded).toBe(SIMPLE_XML)
    const score = await parseMusicXmlData({ bytes: mxl, fileName: 'test.mxl' })
    expect(score.parts[0]!.name).toBe('Flute')
    expect(score.tempoMap[0]!.bpm).toBe(120)
    expect(score.keySignatures[0]!.fifths).toBe(0)
  })

  it('roundtrips compressed deflate-raw MusicXML (when CompressionStream is available)', async () => {
    const largeXml = SIMPLE_XML.replace(
      '<part id="P1">',
      `<!-- ${'padding '.repeat(80)} -->\n  <part id="P1">`,
    )
    const mxl = await buildMxlBytes(largeXml, { compress: true })
    expect(mxl[0]).toBe(0x50)
    expect(mxl[1]).toBe(0x4b)
    const decoded = await parseMxlBytes(mxl)
    expect(decoded).toBe(largeXml)
    expect(() => parseMusicXmlToScore(decoded)).not.toThrow()
    // 支持 CompressionStream 的环境下压缩后应明显小于原文
    if (typeof CompressionStream !== 'undefined') {
      expect(mxl.length).toBeLessThan(largeXml.length)
    }
  })

  it('accepts custom rootfile path and rejects invalid containers clearly', async () => {
    const mxl = await buildMxlBytes(SIMPLE_XML, { scorePath: 'scores/main.musicxml' })
    const xml = await parseMxlBytes(mxl)
    expect(xml).toBe(SIMPLE_XML)

    await expect(parseMxlBytes(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/不是有效的 \.mxl/)
    await expect(parseMxlBytes(new Uint8Array(40))).rejects.toThrow(/不是有效的 \.mxl/)
    await expect(parseMusicXmlData({ content: SIMPLE_XML, fileName: 'x.mxl' })).rejects.toThrow(
      /需要文件字节数据/,
    )
  })
})
