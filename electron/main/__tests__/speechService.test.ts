import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: vi.fn(() => Buffer.from('mock-encrypted')),
    decryptString: vi.fn(() => 'mock-secret'),
  },
}))

import {
  _resetSpeechStoreForTests,
  deleteSpeechProvider,
  getSpeechProviderWithKey,
  listSpeechProviders,
  saveSpeechProvider,
  speechConfigFile,
} from '../speechStore'
import {
  listSpeechVoices,
  parseWavInfo,
  runSpeechAsr,
  runSpeechTts,
  testSpeechProvider,
} from '../speechService'

let home = ''

function makePcmWav(seconds: number, sampleRate: number): Buffer {
  const frames = Math.round(seconds * sampleRate)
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
  for (let i = 0; i < frames; i += 1) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 8000), 44 + i * 2)
  }
  return buf
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'mondo-speech-'))
  process.env['MONDO_HOME'] = home
  _resetSpeechStoreForTests()
})

afterEach(async () => {
  delete process.env['MONDO_HOME']
  _resetSpeechStoreForTests()
  await rm(home, { recursive: true, force: true })
})

describe('R2-C2 speech service framework and adapters', () => {
  it('stores providers with masked keys, defaults and explicit fallback secret storage', async () => {
    const initial = await listSpeechProviders()
    expect(initial).toHaveLength(1)
    expect(initial[0]).toMatchObject({
      id: 'speech_mock',
      kind: 'mock',
      defaultAsr: true,
      defaultTts: true,
      capabilities: { asr: true, tts: true },
    })
    const mockVoices = await listSpeechVoices()
    expect(mockVoices.ok).toBe(true)
    expect(mockVoices.voices.length).toBeGreaterThan(0)
    expect(mockVoices.dynamic).toBe(false)
    const saved = await saveSpeechProvider({
      name: '本地网关',
      kind: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:9999/v1/',
      model: 'whisper-large',
      ttsModel: 'tts-1',
      voice: 'alloy',
      apiKey: 'test-secret-key-123456',
      defaultAsr: true,
      defaultTts: true,
    })
    expect(saved).toMatchObject({
      name: '本地网关',
      kind: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:9999/v1',
      model: 'whisper-large',
      ttsModel: 'tts-1',
      voice: 'alloy',
      hasApiKey: true,
      apiKeyMasked: 'tes****456',
      secretStorage: 'fallback',
      defaultAsr: true,
      defaultTts: true,
    })
    expect(JSON.stringify(saved)).not.toContain('test-secret-key-123456')
    const rawConfig = await readFile(speechConfigFile(), 'utf8')
    expect(rawConfig).not.toContain('test-secret-key-123456')
    expect(rawConfig).toContain('plain:')
    const providers = await listSpeechProviders()
    expect(providers.find((item) => item.id === 'speech_mock')).toMatchObject({
      defaultAsr: false,
      defaultTts: false,
    })
    const withKey = await getSpeechProviderWithKey(saved.id)
    expect(withKey?.apiKey).toBe('test-secret-key-123456')
    const cleared = await saveSpeechProvider({ id: saved.id, clearApiKey: true })
    expect(cleared.hasApiKey).toBe(false)
    expect(cleared.apiKeyMasked).toBe('')
    const afterDelete = await deleteSpeechProvider(saved.id)
    expect(afterDelete).toHaveLength(1)
    expect(afterDelete[0]).toMatchObject({ id: 'speech_mock', defaultAsr: true, defaultTts: true })
  })

  it('runs offline mock TTS/ASR end-to-end and parses generated WAV', async () => {
    const tts = await runSpeechTts({ text: '你好 Mondo 字幕配音' })
    expect(tts.ok).toBe(true)
    if (!tts.ok) return
    expect(tts.providerId).toBe('speech_mock')
    expect(tts.sampleRate).toBe(16000)
    expect(tts.channels).toBe(1)
    expect(tts.durationSec).toBeGreaterThan(0.5)
    const info = parseWavInfo(new Uint8Array(tts.wav))
    expect(info).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16 })
    expect(info!.durationSec).toBeCloseTo(tts.durationSec, 2)

    const asr = await runSpeechAsr({ wav: tts.wav, durationSec: tts.durationSec })
    expect(asr.ok).toBe(true)
    if (!asr.ok) return
    expect(asr.text).toContain('本地模拟转写片段')
    expect(asr.segments.length).toBeGreaterThanOrEqual(1)
    expect(asr.segments[0]!.startSec).toBe(0)
    expect(asr.segments[asr.segments.length - 1]!.endSec).toBeGreaterThan(0)
    expect(await runSpeechTts({ text: '   ' })).toMatchObject({ ok: false, error: 'TTS 文本为空' })
    expect(await runSpeechAsr({ wav: new ArrayBuffer(0) })).toMatchObject({
      ok: false,
      error: '音频数据为空',
    })
    expect(parseWavInfo(new Uint8Array(10))).toBeNull()
  })

  it('calls OpenAI-compatible ASR/TTS over local HTTP with bearer auth and maps errors without leaking key', async () => {
    const mockTts = await runSpeechTts({ text: 'fixture-tone' })
    expect(mockTts.ok).toBe(true)
    if (!mockTts.ok) return
    const fixtureWav = Buffer.from(new Uint8Array(mockTts.wav))
    const requests: Array<{ method: string; url: string; auth: string; body: Buffer }> = []
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      req.on('end', () => {
        const body = Buffer.concat(chunks)
        requests.push({
          method: req.method ?? '',
          url: req.url ?? '',
          auth: String(req.headers.authorization ?? ''),
          body,
        })
        if (req.headers.authorization !== 'Bearer test-secret-key-123456') {
          res.writeHead(401, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'invalid key' }))
          return
        }
        if (req.method === 'GET' && req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ data: [{ id: 'whisper-large' }] }))
          return
        }
        if (req.method === 'GET' && req.url === '/v1/audio/voices') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              voices: [
                { id: 'nova', name: 'Nova', language: 'multi', gender: 'female' },
                { id: 'custom-voice', name: '自定义音色' },
              ],
            }),
          )
          return
        }
        if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              text: '你好世界',
              segments: [
                { start: 0, end: 0.8, text: '你好' },
                { start: 0.8, end: 1.4, text: '世界' },
              ],
            }),
          )
          return
        }
        if (req.method === 'POST' && req.url === '/v1/audio/speech') {
          res.writeHead(200, { 'Content-Type': 'audio/wav' })
          res.end(fixtureWav)
          return
        }
        res.writeHead(404)
        res.end('not found')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    try {
      const provider = await saveSpeechProvider({
        name: '本地 OpenAI 兼容网关',
        kind: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'whisper-large',
        ttsModel: 'tts-1',
        voice: 'alloy',
        apiKey: 'test-secret-key-123456',
        defaultAsr: true,
        defaultTts: true,
        timeoutMs: 8000,
      })
      const tested = await testSpeechProvider(
        (await getSpeechProviderWithKey(provider.id))!.provider,
        'test-secret-key-123456',
      )
      expect(tested.ok).toBe(true)
      expect(tested.message).toContain('连接成功')
      const dynamicVoices = await listSpeechVoices(provider.id)
      expect(dynamicVoices).toMatchObject({
        ok: true,
        dynamic: true,
      })
      expect(dynamicVoices.voices.map((voice) => voice.id)).toEqual(['nova', 'custom-voice'])
      expect(dynamicVoices.voices[0]).toMatchObject({ name: 'Nova', language: 'multi', gender: 'female' })

      const asr = await runSpeechAsr({
        wav: fixtureWav.buffer.slice(
          fixtureWav.byteOffset,
          fixtureWav.byteOffset + fixtureWav.byteLength,
        ) as ArrayBuffer,
        fileName: 'sample.wav',
        language: 'zh-CN',
      })
      expect(asr).toMatchObject({
        ok: true,
        text: '你好世界',
        providerName: '本地 OpenAI 兼容网关',
        segments: [
          { startSec: 0, endSec: 0.8, text: '你好' },
          { startSec: 0.8, endSec: 1.4, text: '世界' },
        ],
      })
      const tts = await runSpeechTts({ text: '你好 Mondo', voice: 'nova' })
      expect(tts.ok).toBe(true)
      if (tts.ok) {
        expect(tts.sampleRate).toBe(16000)
        expect(tts.channels).toBe(1)
        expect(tts.durationSec).toBeGreaterThan(0.5)
      }
      const transcribeBody = requests.find((item) => item.url === '/v1/audio/transcriptions')!.body
      expect(transcribeBody.toString('utf8')).toContain('whisper-large')
      expect(transcribeBody.toString('utf8')).toContain('sample.wav')
      const speechReq = requests.find((item) => item.url === '/v1/audio/speech')!
      expect(JSON.parse(speechReq.body.toString('utf8'))).toMatchObject({
        model: 'tts-1',
        input: '你好 Mondo',
        voice: 'nova',
        response_format: 'wav',
      })
      expect(requests.every((item) => item.auth === 'Bearer test-secret-key-123456')).toBe(true)

      // 401 错误映射且不泄漏密钥
      const badSaved = await saveSpeechProvider({
        id: provider.id,
        apiKey: 'wrong-secret-key',
        defaultAsr: true,
        defaultTts: true,
      })
      const badTest = await testSpeechProvider(
        (await getSpeechProviderWithKey(badSaved.id))!.provider,
        'wrong-secret-key',
      )
      expect(badTest.ok).toBe(false)
      expect(badTest.message).toContain('鉴权失败')
      expect(badTest.message).not.toContain('wrong-secret-key')
      const badAsr = await runSpeechAsr({
        wav: fixtureWav.buffer.slice(
          fixtureWav.byteOffset,
          fixtureWav.byteOffset + fixtureWav.byteLength,
        ) as ArrayBuffer,
      })
      expect(badAsr).toMatchObject({ ok: false })
      if (!badAsr.ok) {
        expect(badAsr.error).toContain('鉴权失败')
        expect(badAsr.error).not.toContain('wrong-secret-key')
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('signs Tencent TC3 requests and calls Aliyun DashScope with workspace header over local HTTP', async () => {
    const mockTone = await runSpeechTts({ text: 'fixture-tone' })
    expect(mockTone.ok).toBe(true)
    if (!mockTone.ok) return
    const fixtureWav = Buffer.from(new Uint8Array(mockTone.wav)).toString('base64')
    const calls: Array<{ path: string; auth: string; action: string; contentType: string; body: string; workspace?: string }> = []
    let asyncCreateCount = 0
    let asyncPollCount = 0
    let asyncMode: 'success' | 'running' = 'success'
    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        calls.push({
          path: req.url ?? '',
          auth: String(req.headers.authorization ?? ''),
          action: String(req.headers['x-tc-action'] ?? ''),
          contentType: String(req.headers['content-type'] ?? ''),
          body,
          workspace: String(req.headers['x-dashscope-workspace'] ?? ''),
        })
        if (req.url === '/') {
          const action = String(req.headers['x-tc-action'] ?? '')
          if (!String(req.headers.authorization ?? '').startsWith('TC3-HMAC-SHA256 Credential=AKID-test/')) {
            res.writeHead(401, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ Response: { Error: { Code: 'AuthFailure', Message: 'bad signature' } } }))
            return
          }
          if (action === 'SentenceRecognition') {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                Response: {
                  RequestId: 'req-1',
                  Result: JSON.stringify({
                    result: '腾讯识别结果',
                    words: [
                      { Word: '腾讯', Offset: 0, Duration: 400 },
                      { Word: '识别', Offset: 400, Duration: 350 },
                    ],
                  }),
                },
              }),
            )
            return
          }
          if (action === 'TextToVoice') {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ Response: { RequestId: 'req-2', Audio: fixtureWav } }))
            return
          }
          if (action === 'CreateRecTask') {
            asyncCreateCount += 1
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ Response: { RequestId: 'req-async', Data: { TaskId: 4242 } } }))
            return
          }
          if (action === 'DescribeTaskStatus') {
            asyncPollCount += 1
            if (asyncMode === 'running') {
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ Response: { RequestId: 'req-poll', Data: { Status: 1 } } }))
              return
            }
            if (asyncPollCount === 2) {
              res.writeHead(500, { 'Content-Type': 'text/plain' })
              res.end('temporary backend failure')
              return
            }
            if (asyncPollCount === 1) {
              res.writeHead(200, { 'Content-Type': 'application/json' })
              res.end(JSON.stringify({ Response: { RequestId: 'req-poll', Data: { Status: 1 } } }))
              return
            }
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                Response: {
                  RequestId: 'req-poll',
                  Data: {
                    Status: 2,
                    Result: JSON.stringify({
                      result: '异步识别结果',
                      words: [
                        { Word: '异步', Offset: 0, Duration: 500 },
                        { Word: '识别', Offset: 500, Duration: 500 },
                      ],
                    }),
                  },
                },
              }),
            )
            return
          }
          res.writeHead(404, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ Response: { Error: { Code: 'InvalidAction', Message: 'unknown' } } }))
          return
        }
        if (req.url === '/api/v1/services/aigc/multimodal-generation/generation') {
          if (req.headers.authorization !== 'Bearer sk-aliyun-test') {
            res.writeHead(401, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ code: 'InvalidApiKey', message: 'bad key' }))
            return
          }
          const parsed = JSON.parse(body) as Record<string, unknown>
          const input = parsed['input'] as Record<string, unknown>
          const messages = input['messages'] as Array<Record<string, unknown>> | undefined
          if (messages) {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(
              JSON.stringify({
                output: {
                  choices: [
                    {
                      message: {
                        role: 'assistant',
                        content: [{ text: '千问识别结果' }],
                      },
                    },
                  ],
                },
              }),
            )
            return
          }
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ output: { audio: { data: fixtureWav } } }))
          return
        }
        res.writeHead(404)
        res.end('not found')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : 0
    try {
      const tencent = await saveSpeechProvider({
        name: '本地腾讯云合同测试',
        kind: 'tencent-cloud',
        baseUrl: `http://127.0.0.1:${port}`,
        region: 'ap-guangzhou',
        model: '16k_zh',
        ttsModel: 'tts-basic',
        voice: '101001',
        apiKey: 'AKID-test',
        secretKey: 'tencent-secret-key',
        defaultAsr: true,
        defaultTts: true,
        timeoutMs: 8000,
      })
      expect(tencent).toMatchObject({
        kind: 'tencent-cloud',
        hasApiKey: true,
        hasSecretKey: true,
        secretIdMasked: 'AKI****est',
        secretStorage: 'fallback',
      })
      const rawConfig = await readFile(speechConfigFile(), 'utf8')
      expect(rawConfig).not.toContain('tencent-secret-key')
      const wavBuffer = Buffer.from(fixtureWav, 'base64')
      const wavArray = wavBuffer.buffer.slice(
        wavBuffer.byteOffset,
        wavBuffer.byteOffset + wavBuffer.byteLength,
      ) as ArrayBuffer
      const tencentAsr = await runSpeechAsr({ wav: wavArray, language: 'zh-CN' })
      expect(tencentAsr).toMatchObject({ ok: true, text: '腾讯识别结果' })
      if (tencentAsr.ok) {
        expect(tencentAsr.segments.map((seg) => seg.text)).toEqual(['腾讯', '识别'])
        expect(tencentAsr.segments[1]!.startSec).toBeCloseTo(0.4, 3)
      }
      const tencentTts = await runSpeechTts({ text: '腾讯合成' })
      expect(tencentTts).toMatchObject({ ok: true, sampleRate: 16000, channels: 1 })
      const testedTencent = await testSpeechProvider(
        (await getSpeechProviderWithKey(tencent.id))!.provider,
        'AKID-test',
        'tencent-secret-key',
      )
      expect(testedTencent.ok).toBe(true)
      const tencentCalls = calls.filter((item) => item.path === '/')
      expect(tencentCalls.length).toBeGreaterThanOrEqual(3)
      expect(tencentCalls.every((item) => item.auth.startsWith('TC3-HMAC-SHA256 Credential=AKID-test/'))).toBe(true)
      expect(tencentCalls.some((item) => item.action === 'TextToVoice')).toBe(true)
      expect(tencentCalls.some((item) => item.action === 'SentenceRecognition')).toBe(true)

      // 超过能力上限的音频自动按 16-bit PCM 分块并在主进程还原全局时间戳
      const longWavBuffer = makePcmWav(65, 8000)
      const longWavArray = longWavBuffer.buffer.slice(
        longWavBuffer.byteOffset,
        longWavBuffer.byteOffset + longWavBuffer.byteLength,
      ) as ArrayBuffer
      const longAsr = await runSpeechAsr({ wav: longWavArray, language: 'zh-CN' })
      expect(longAsr.ok).toBe(true)
      if (longAsr.ok) {
        expect(longAsr.text.split('\n')).toHaveLength(2)
        expect(longAsr.segments).toHaveLength(4)
        expect(longAsr.segments[2]!.startSec).toBeCloseTo(59, 1)
        expect(longAsr.segments[3]!.startSec).toBeCloseTo(59.4, 1)
      }
      // 长文本按 provider 上限分句/分段合成并拼接 WAV
      const longTts = await runSpeechTts({ text: '语音合成分段测试'.repeat(30) })
      expect(longTts.ok).toBe(true)
      if (longTts.ok) {
        expect(longTts.durationSec).toBeGreaterThan(2.1)
        expect(parseWavInfo(new Uint8Array(longTts.wav))?.durationSec).toBeCloseTo(
          longTts.durationSec,
          2,
        )
      }
      expect(
        calls.filter((item) => item.action === 'TextToVoice').length,
      ).toBeGreaterThanOrEqual(4)

      // 腾讯云异步长音频任务：CreateRecTask → 轮询（运行中/瞬态 500 重试/成功）
      await saveSpeechProvider({ id: tencent.id, preferAsync: true })
      const asyncAsr = await runSpeechAsr({ wav: longWavArray, language: 'zh-CN' })
      expect(asyncAsr).toMatchObject({ ok: true, text: '异步识别结果' })
      if (asyncAsr.ok) {
        expect(asyncAsr.segments.map((seg) => seg.text)).toEqual(['异步', '识别'])
      }
      expect(asyncCreateCount).toBe(1)
      expect(asyncPollCount).toBeGreaterThanOrEqual(3)

      // 取消进行中的异步轮询
      asyncMode = 'running'
      const controller = new AbortController()
      const cancelStarted = Date.now()
      setTimeout(() => controller.abort(), 70)
      const cancelled = await runSpeechAsr({ wav: longWavArray }, controller.signal)
      expect(cancelled).toMatchObject({ ok: false, error: '操作已取消' })
      expect(Date.now() - cancelStarted).toBeLessThan(2000)

      const aliyun = await saveSpeechProvider({
        name: '本地百炼合同测试',
        kind: 'aliyun-dashscope',
        baseUrl: `http://127.0.0.1:${port}`,
        workspaceId: 'ws-test-1',
        model: 'qwen3-asr-flash',
        ttsModel: 'qwen-tts',
        voice: 'Cherry',
        apiKey: 'sk-aliyun-test',
        defaultAsr: true,
        defaultTts: true,
        timeoutMs: 8000,
      })
      expect(aliyun).toMatchObject({ kind: 'aliyun-dashscope', workspaceId: 'ws-test-1' })
      const aliyunAsr = await runSpeechAsr({ wav: wavArray, language: 'zh-CN' })
      expect(aliyunAsr).toMatchObject({ ok: true, text: '千问识别结果' })
      const aliyunTts = await runSpeechTts({ text: '千问合成', voice: 'Ethan' })
      expect(aliyunTts).toMatchObject({ ok: true, sampleRate: 16000, channels: 1 })
      const aliyunCalls = calls.filter(
        (item) => item.path === '/api/v1/services/aigc/multimodal-generation/generation',
      )
      expect(aliyunCalls.length).toBeGreaterThanOrEqual(2)
      expect(aliyunCalls.every((item) => item.auth === 'Bearer sk-aliyun-test')).toBe(true)
      expect(aliyunCalls.every((item) => item.workspace === 'ws-test-1')).toBe(true)
      expect(aliyunCalls.some((item) => item.body.includes('千问合成'))).toBe(true)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
