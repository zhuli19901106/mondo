// R2-G2：视觉性能夹具（schema v14，多轨/蒙版/滤镜/字幕/调整层/复合片段；真实图片媒体）
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeImageFixture } from './video.mjs'

export const VISUAL_PERF_COUNTS = Object.freeze({
  tracks: 5,
  clips: 6,
  durationSec: 4,
})

export function writeVisualPerfProjectFixture(dir) {
  const mediaDir = join(dir, 'media')
  mkdirSync(mediaDir, { recursive: true })
  writeImageFixture(join(mediaDir, 'bg.png'), { width: 640, height: 360, color: 'red' })
  writeImageFixture(join(mediaDir, 'fg.png'), { width: 320, height: 180, color: 'blue' })
  writeImageFixture(join(mediaDir, 'top.png'), { width: 160, height: 90, color: 'green' })

  const canvas = {
    width: 640,
    height: 360,
    frameRate: 30,
    sampleRate: 48000,
    colorSpace: 'sRGB',
    background: '#000000',
  }
  const baseTransform = {
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    anchorX: 0.5,
    anchorY: 0.5,
    opacity: 1,
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    flipX: false,
    flipY: false,
    fit: 'contain',
  }
  const persisted = {
    version: 14,
    name: '视觉性能工程',
    sampleRate: 48000,
    tempo: 120,
    duration: VISUAL_PERF_COUNTS.durationSec,
    media: {
      m_bg: {
        id: 'm_bg',
        name: 'bg.png',
        file: 'media/bg.png',
        kind: 'image',
        duration: 0,
        sampleRate: 0,
        channels: 0,
        checksumAlgo: 'sha256',
        image: { width: 640, height: 360, format: 'png', hasAlpha: false },
        storage: 'managed',
      },
      m_fg: {
        id: 'm_fg',
        name: 'fg.png',
        file: 'media/fg.png',
        kind: 'image',
        duration: 0,
        sampleRate: 0,
        channels: 0,
        checksumAlgo: 'sha256',
        image: { width: 320, height: 180, format: 'png', hasAlpha: false },
        storage: 'managed',
      },
      m_top: {
        id: 'm_top',
        name: 'top.png',
        file: 'media/top.png',
        kind: 'image',
        duration: 0,
        sampleRate: 0,
        channels: 0,
        checksumAlgo: 'sha256',
        image: { width: 160, height: 90, format: 'png', hasAlpha: false },
        storage: 'managed',
      },
    },
    tracks: [],
    midiClips: [],
    groups: [],
    canvas,
    visualTracks: [
      {
        id: 'vt_subtitle',
        kind: 'subtitle',
        name: '字幕轨',
        clips: [
          {
            id: 'vc_text_1',
            trackId: 'vt_subtitle',
            kind: 'text',
            name: '字幕 1',
            startTime: 0,
            duration: 4,
            text: {
              content: '性能字幕 Performance Overlay',
              style: { fontSize: 40, color: '#ffffff', outlineWidth: 2 },
              keywords: 'Performance',
              keywordColor: '#ffe45c',
            },
          },
        ],
      },
      {
        id: 'vt_adj',
        kind: 'video',
        name: '调整层轨',
        clips: [
          {
            id: 'vc_adj',
            trackId: 'vt_adj',
            kind: 'adjustment',
            name: '调整层',
            startTime: 0,
            duration: 4,
            colorGrading: {
              hsl: { hue: 0, saturation: 0.15, lightness: 0 },
              curves: { master: [{ x: 0, y: 0 }, { x: 0.5, y: 0.55 }, { x: 1, y: 1 }] },
            },
          },
        ],
      },
      {
        id: 'vt_comp',
        kind: 'video',
        name: '复合轨',
        clips: [
          {
            id: 'vc_compound',
            trackId: 'vt_comp',
            kind: 'compound',
            name: '复合混合',
            startTime: 0,
            duration: 4,
            precompId: 'p_perf',
            transform: { ...baseTransform, x: -120, y: -70, scale: 0.5 },
          },
        ],
      },
      {
        id: 'vt_fg',
        kind: 'video',
        name: '前景轨',
        clips: [
          {
            id: 'vc_fg_1',
            trackId: 'vt_fg',
            kind: 'image',
            name: '前景',
            mediaId: 'm_fg',
            startTime: 0,
            duration: 4,
            transform: { ...baseTransform, x: 140, y: 60, scale: 0.55, opacity: 0.85 },
            filters: { contrast: 0.12, saturation: 0.2, vignette: 0.25 },
            mask: {
              shape: 'ellipse',
              x: 0.1,
              y: 0.1,
              width: 0.8,
              height: 0.8,
              rotation: 0,
              feather: 0.05,
              expansion: 0,
              invert: false,
            },
          },
          {
            id: 'vc_fg_2',
            trackId: 'vt_fg',
            kind: 'image',
            name: '前景 2',
            mediaId: 'm_fg',
            startTime: 0,
            duration: 4,
            transform: { ...baseTransform, x: 190, y: -20, scale: 0.35, rotation: 12 },
            filters: { vignette: 0.15, grain: 0.08 },
          },
        ],
      },
      {
        id: 'vt_bg',
        kind: 'video',
        name: '背景轨',
        clips: [
          {
            id: 'vc_bg',
            trackId: 'vt_bg',
            kind: 'image',
            name: '背景',
            mediaId: 'm_bg',
            startTime: 0,
            duration: 4,
            transform: { ...baseTransform },
            filters: { brightness: -0.05, contrast: 0.05 },
          },
        ],
      },
    ],
    precomps: [
      {
        id: 'p_perf',
        name: '性能预合成',
        canvas,
        visualTracks: [
          {
            id: 'pt_inner',
            kind: 'video',
            name: '内部轨',
            clips: [
              {
                id: 'pc_top',
                trackId: 'pt_inner',
                kind: 'image',
                name: '内部图片',
                mediaId: 'm_top',
                startTime: 0,
                duration: 4,
                transform: { ...baseTransform, scale: 1.2 },
                filters: { contrast: 0.1 },
              },
            ],
          },
        ],
      },
    ],
    ui: { trackHeight: 'S', view: 'video', reverbBusEnabled: true, reverbBusLevel: 0.5 },
    snapping: {
      enabled: true,
      grid: true,
      clipEdges: true,
      playhead: false,
      gridDivision: 'bar',
    },
    favorites: [],
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    metronomeEnabled: false,
    masterGain: 1,
    seeds: [],
    chords: [],
  }
  writeFileSync(join(dir, 'project.json'), JSON.stringify(persisted, null, 2), 'utf8')
  return { dir, projectJson: join(dir, 'project.json') }
}
