// Electron Web MIDI 权限策略（B2，纯函数便于单测）：
// - Electron 31 / Chromium 126 在 requestMIDIAccess({sysex:false}) 时仍以
//   permission='midiSysex' 触发主进程权限请求（实测），因此 main 侧把
//   'midi' / 'midiSysex' 都按用户偏好 midiInputEnabled 显式允许/关闭。
// - 不请求 SysEx 由渲染进程保证：midiInput.ts 只调用 {sysex:false}，并校验
//   access.sysexEnabled !== true（若出现 SysEx 授权则关闭端口并拒绝连接）。
// - 其他权限不归本模块管（保留 Electron 默认行为）。

export type MidiPermissionDecision = 'allow' | 'deny-disabled' | 'not-midi'

export function decideMidiPermission(
  permission: string,
  enabled: boolean,
): MidiPermissionDecision {
  if (permission === 'midi' || permission === 'midiSysex') {
    return enabled ? 'allow' : 'deny-disabled'
  }
  return 'not-midi'
}
