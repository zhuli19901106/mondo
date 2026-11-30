import React from 'react'

interface State {
  error: Error | null
}

/** 渲染进程兜底：任何未捕获的 React 错误都显示可读信息，而不是整窗白屏。 */
export class ErrorBoundary extends React.Component<React.PropsWithChildren, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    // Electron 主进程在 ELECTRON_ENABLE_LOGGING 下会收集 console
    console.error('[mondo] renderer crash:', error, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div
        style={{
          padding: 24,
          color: '#e6e6e6',
          background: '#14161a',
          minHeight: '100vh',
          fontFamily: 'Segoe UI, sans-serif',
        }}
      >
        <h2 style={{ marginTop: 0 }}>mondo 遇到了一个错误</h2>
        <p style={{ color: '#a9b0bb' }}>
          工程数据仍在内存里。先复制下面的信息，再尝试重新加载窗口。
        </p>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            background: '#0d0f12',
            border: '1px solid #2a2f36',
            borderRadius: 6,
            padding: 12,
            maxHeight: 320,
            overflow: 'auto',
          }}
        >
          {this.state.error.stack ?? this.state.error.message}
        </pre>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={() => window.location.reload()}>Reload</button>
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(
                this.state.error?.stack ?? this.state.error?.message ?? '',
              )
            }}
          >
            Copy error
          </button>
        </div>
      </div>
    )
  }
}
