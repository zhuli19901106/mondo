// Preferences 弹窗（占位）

import { useEffect, useState } from 'react'

export function PreferencesDialog() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('mondo:openPreferences', onOpen)
    return () => window.removeEventListener('mondo:openPreferences', onOpen)
  }, [])

  if (!open) return null

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Preferences</h3>
        <p>暂未实现，下版本提供。</p>
        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>Close</button>
        </div>
      </div>
    </div>
  )
}