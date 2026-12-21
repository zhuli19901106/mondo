import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ErrorBoundary } from '../ErrorBoundary'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ErrorBoundary (R0-J)', () => {
  it('derives error state and logs renderer crash details', () => {
    const error = new Error('boom')
    expect(ErrorBoundary.getDerivedStateFromError(error)).toEqual({ error })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const boundary = new ErrorBoundary({ children: null })
    boundary.componentDidCatch(error, { componentStack: '\n at Broken' } as React.ErrorInfo)
    expect(spy).toHaveBeenCalledWith('[mondo] renderer crash:', error, '\n at Broken')
  })

  it('renders readable fallback with stack and recovery buttons instead of a blank screen', () => {
    const error = new Error('boom')
    const boundary = new ErrorBoundary({ children: null })
    boundary.state = ErrorBoundary.getDerivedStateFromError(error)
    const html = renderToStaticMarkup(boundary.render())
    expect(html).toContain('mondo 遇到了一个错误')
    expect(html).toContain('工程数据仍在内存里')
    expect(html).toContain('boom')
    expect(html).toContain('Reload')
    expect(html).toContain('Copy error')
  })

  it('renders children unchanged while no error is captured', () => {
    const boundary = new ErrorBoundary({ children: <div data-ok>content</div> })
    expect(renderToStaticMarkup(boundary.render())).toContain('data-ok')
  })
})
