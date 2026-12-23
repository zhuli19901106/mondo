// R2-D：批量导出/视频导出共用的工程快照克隆（不携带 AudioBuffer；嵌套对象深拷贝）
import type { Project } from '../audio/Clip'
import { isAudioClip } from '../audio/Clip'

export function cloneProjectForExport(project: Project): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      effects: track.effects ? track.effects.map((effect) => ({ ...effect })) : track.effects,
      automation: track.automation
        ? track.automation.map((lane) => ({
            ...lane,
            points: lane.points.map((point) => ({ ...point })),
          }))
        : track.automation,
    })),
    clips: project.clips.map((clip) =>
      isAudioClip(clip)
        ? { ...clip, buffer: undefined }
        : { ...clip, notes: clip.notes.map((note) => ({ ...note })) },
    ),
    media: project.media
      ? Object.fromEntries(
          Object.entries(project.media).map(([id, media]) => [
            id,
            {
              ...media,
              ...(media.video ? { video: { ...media.video } } : {}),
              ...(media.image ? { image: { ...media.image } } : {}),
              ...(media.origin ? { origin: { ...media.origin } } : {}),
            },
          ]),
        )
      : {},
    canvas: { ...project.canvas },
    visualTracks: project.visualTracks.map((track) => ({ ...track })),
    visualClips: project.visualClips.map((clip) => ({
      ...clip,
      transform: { ...clip.transform, crop: { ...clip.transform.crop } },
      ...(clip.audio ? { audio: { ...clip.audio } } : {}),
    })),
    ...(project.precomps
      ? {
          precomps: project.precomps.map((precomp) => ({
            ...precomp,
            canvas: { ...precomp.canvas },
            tracks: precomp.tracks.map((track) => ({ ...track })),
            clips: precomp.clips.map((clip) => ({
              ...clip,
              transform: { ...clip.transform, crop: { ...clip.transform.crop } },
              ...(clip.audio ? { audio: { ...clip.audio } } : {}),
            })),
          })),
        }
      : {}),
  }
}
