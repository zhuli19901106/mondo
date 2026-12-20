import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useAssistantStore } from '../state/assistantStore'
import type { MondoUserState } from '../api/mondoApi'

type PrefCategory = 'startup' | 'storage' | 'midi' | 'ai'

const CATEGORIES: Array<{ id: PrefCategory; label: string; hint: string }> = [
  { id: 'startup', label: '启动', hint: '启动时恢复上次工程' },
  { id: 'storage', label: '配置与元信息', hint: '~/.mondo 与最近工程' },
  { id: 'midi', label: 'MIDI 输入', hint: '外接 MIDI 设备权限' },
  { id: 'ai', label: 'AI 助手', hint: '模型 API 与安全存储' },
]

export function PreferencesDialog() {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<PrefCategory>('startup')
  const [state, setState] = useState<MondoUserState | null>(null)
  const [home, setHome] = useState('')
  const clearRecentProjects = useProjectStore((s) => s.clearRecentProjects)

  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('mondo:openPreferences', onOpen)
    return () => window.removeEventListener('mondo:openPreferences', onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    void Promise.all([window.mondo.getUserState(), window.mondo.getMondoHome()]).then(
      ([userState, homeDir]) => {
        setState(userState)
        setHome(homeDir)
      },
    )
  }, [open])

  if (!open) return null

  const toggleRestore = async () => {
    if (!state) return
    const updated = await window.mondo.setUserSettings({
      restoreLastProject: !state.settings.restoreLastProject,
    })
    setState(updated)
  }

  const toggleMidiInput = async () => {
    if (!state) return
    const updated = await window.mondo.setMidiInputEnabled(
      !(state.settings.midiInputEnabled ?? true),
    )
    setState(updated)
  }

  const handleClearRecent = async () => {
    await clearRecentProjects()
    const updated = await window.mondo.getUserState()
    setState(updated)
  }

  const openAssistantSettings = () => {
    const assistant = useAssistantStore.getState()
    assistant.setOpen(true)
    assistant.setView('settings')
    setOpen(false)
  }

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal preferences-modal" onClick={(e) => e.stopPropagation()}>
        <h3>首选项</h3>

        <div className="pref-layout">
          <nav className="pref-nav">
            {CATEGORIES.map((item) => (
              <button
                key={item.id}
                className={`pref-nav-item ${category === item.id ? 'active' : ''}`}
                onClick={() => setCategory(item.id)}
              >
                <span>{item.label}</span>
                <small>{item.hint}</small>
              </button>
            ))}
          </nav>

          <div className="pref-pane">
            {category === 'startup' && (
              <>
                <div className="pref-section-title">启动</div>
                <label className="pref-check">
                  <input
                    type="checkbox"
                    checked={state?.settings.restoreLastProject ?? true}
                    disabled={!state}
                    onChange={() => void toggleRestore()}
                  />
                  <span>启动时恢复上次打开的工程</span>
                </label>
                <p className="pref-hint">
                  关闭后，Mondo 启动时保持空工程；最近工程仍然可以从「文件 → 最近打开」中打开。
                </p>
              </>
            )}

            {category === 'storage' && (
              <>
                <div className="pref-section-title">配置与元信息</div>
                <div className="pref-path">{home || '~/.mondo'}</div>
                <p className="pref-hint">
                  最近工程、上次工程、窗口位置等轻量状态保存在这里；工程内容仍在各自的工程目录中。
                </p>
                <div className="pref-actions">
                  <button onClick={() => void window.mondo.openMondoHome()}>
                    打开配置目录
                  </button>
                  <button
                    onClick={() => void handleClearRecent()}
                    disabled={(state?.recent.length ?? 0) === 0}
                  >
                    清空最近工程（{state?.recent.length ?? 0}）
                  </button>
                </div>
              </>
            )}

            {category === 'midi' && (
              <>
                <div className="pref-section-title">外接 MIDI 输入</div>
                <label className="pref-check">
                  <input
                    type="checkbox"
                    checked={state?.settings.midiInputEnabled ?? true}
                    disabled={!state}
                    onChange={() => void toggleMidiInput()}
                    data-pref-midi-enabled
                  />
                  <span>允许演奏台连接外接 MIDI 输入设备（Web MIDI）</span>
                </label>
                <p className="pref-hint">
                  仅允许非 SysEx 的 MIDI 输入，Mondo 始终不请求 SysEx。主进程按此开关显式允许或拒绝
                  Web MIDI 权限；关闭后演奏台会立即断开外接设备并停止其音符，仍可使用屏幕键盘、鼓垫与电脑键盘。
                </p>
                <p className="pref-hint">
                  重新开启后，返回演奏台会自动尝试连接；当前开关保存在{' '}
                  <code>~/.mondo/state.json</code>。
                </p>
              </>
            )}

            {category === 'ai' && (
              <>
                <div className="pref-section-title">AI 助手</div>
                <p className="pref-hint">
                  模型接口地址、模型名和 API Key 在右侧助手面板里配置；Key 保存在{' '}
                  <code>~/.mondo/ai.json</code>，优先使用系统安全存储加密。
                </p>
                <div className="pref-actions">
                  <button onClick={openAssistantSettings}>打开模型设置</button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>关闭</button>
        </div>
      </div>
    </div>
  )
}
