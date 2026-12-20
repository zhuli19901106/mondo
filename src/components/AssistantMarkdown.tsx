import { Children, isValidElement, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Highlight, themes } from 'prism-react-renderer'
import type { Components } from 'react-markdown'

function baseName(url: string): string {
  try {
    const clean = url.split(/[?#]/)[0] ?? url
    const parts = clean.split(/[\\/]/)
    return decodeURIComponent(parts[parts.length - 1] || clean)
  } catch {
    return url
  }
}

function isAudioUrl(url: string): boolean {
  return /\.(mp3|wav|ogg|m4a|flac|aac)([?#].*)?$/i.test(url) || /^blob:/i.test(url)
}
function isVideoUrl(url: string): boolean {
  return /\.(mp4|webm|mov|m4v)([?#].*)?$/i.test(url)
}
function isImageUrl(url: string): boolean {
  return /\.(png|jpe?g|gif|webp|avif|svg|bmp)([?#].*)?$/i.test(url)
}
function isLocalFileUrl(url: string): boolean {
  return /^file:\/\//i.test(url)
}

function urlTransform(url: string): string {
  if (/^(https?:\/\/|file:\/\/|mondo-media:\/\/|blob:|data:image\/)/i.test(url)) return url
  return ''
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const total = Math.round(seconds)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${min}:${sec.toString().padStart(2, '0')}`
}

function fallbackCopy(text: string): void {
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  try {
    document.execCommand('copy')
  } finally {
    document.body.removeChild(area)
  }
}

function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text))
  }
  fallbackCopy(text)
  return Promise.resolve()
}

function nodeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children)
  return ''
}

function normalizeLanguage(raw: string): string {
  const lang = raw.toLowerCase()
  if (!lang || lang === 'text' || lang === 'plaintext' || lang === 'plain') return ''
  const aliases: Record<string, string> = {
    ts: 'typescript',
    js: 'javascript',
    jsx: 'jsx',
    tsx: 'tsx',
    sh: 'bash',
    shell: 'bash',
    zsh: 'bash',
    yml: 'yaml',
    md: 'markdown',
    py: 'python',
    html: 'markup',
    xml: 'markup',
    svg: 'markup',
    vue: 'markup',
    jsonc: 'json',
  }
  return aliases[lang] ?? lang
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false)
  const lang = normalizeLanguage(language)
  const label = language || 'text'

  const handleCopy = () => {
    void copyText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    })
  }

  return (
    <div className="assistant-code-card">
      <div className="assistant-code-head">
        <span className="assistant-code-lang">{label}</span>
        <button
          type="button"
          className={`assistant-code-copy ${copied ? 'copied' : ''}`}
          onClick={handleCopy}
        >
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <Highlight code={code.replace(/\n$/, '')} language={lang} theme={themes.oneDark}>
        {({ tokens, getLineProps, getTokenProps }) => (
          <pre className="assistant-code-body">
            {tokens.map((line, i) => {
              const lineProps = getLineProps({ line })
              return (
                <div
                  key={i}
                  {...lineProps}
                  className={`assistant-code-line ${lineProps.className ?? ''}`}
                >
                  <span className="assistant-code-line-no" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="assistant-code-line-content">
                    {line.map((token, j) => (
                      <span key={j} {...getTokenProps({ token })} />
                    ))}
                  </span>
                </div>
              )
            })}
          </pre>
        )}
      </Highlight>
    </div>
  )
}

function MediaShell({
  kind,
  src,
  meta,
  label,
  children,
}: {
  kind: string
  src: string
  meta?: string
  label?: string
  children: ReactNode
}) {
  return (
    <span className={`assistant-media-card ${kind}`}>
      <span className="assistant-media-head">
        <span className="assistant-media-kind">{kind === 'audio' ? '音频' : kind === 'video' ? '视频' : '文件'}</span>
        <span className="assistant-media-title" title={label ?? baseName(src)}>
          {label ?? baseName(src)}
        </span>
        {meta ? <span className="assistant-media-meta">{meta}</span> : null}
        {/^(https?:|file:|blob:)/i.test(src) ? (
          <a className="assistant-media-open" href={src} target="_blank" rel="noreferrer">
            打开
          </a>
        ) : null}
      </span>
      {children}
    </span>
  )
}

export function AudioCard({ src, label }: { src: string; label?: string }) {
  const [duration, setDuration] = useState('')
  const [failed, setFailed] = useState(false)
  return (
    <MediaShell kind="audio" src={src} meta={duration} label={label}>
      {failed ? (
        <span className="assistant-media-error">无法加载音频，可在外部打开。</span>
      ) : (
        <audio
          controls
          preload="metadata"
          src={src}
          onLoadedMetadata={(e) => setDuration(formatDuration(e.currentTarget.duration))}
          onError={() => setFailed(true)}
        />
      )}
    </MediaShell>
  )
}

function VideoCard({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  return (
    <MediaShell kind="video" src={src}>
      {failed ? (
        <span className="assistant-media-error">无法加载视频，可在外部打开。</span>
      ) : (
        <video controls preload="metadata" src={src} onError={() => setFailed(true)} />
      )}
    </MediaShell>
  )
}

function ImageCard({ src, alt }: { src: string; alt?: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <FileCard src={src} />
  return (
    <span className="assistant-image-card">
      <img
        src={src}
        alt={alt ?? ''}
        loading="lazy"
        onError={() => setFailed(true)}
      />
      <span className="assistant-image-caption" title={alt || baseName(src)}>
        {alt || baseName(src)}
      </span>
    </span>
  )
}

function FileCard({ src }: { src: string }) {
  return (
    <MediaShell kind="file" src={src}>
      <span className="assistant-file-hint">本地文件 · 点击右上角打开</span>
    </MediaShell>
  )
}

const components: Components = {
  pre({ children }) {
    const first = Children.toArray(children)[0]
    if (isValidElement<{ className?: string; children?: ReactNode }>(first)) {
      const className = first.props.className ?? ''
      const match = /language-([\w-]+)/.exec(className)
      return <CodeBlock code={nodeText(first.props.children)} language={match?.[1] ?? ''} />
    }
    return <pre className="assistant-code-body">{children}</pre>
  },
  code({ className, children, ...props }) {
    return (
      <code className={className} {...props}>
        {children}
      </code>
    )
  },
  a({ href, children, ...props }) {
    const url = href ?? ''
    if (isAudioUrl(url)) return <AudioCard src={url} />
    if (isVideoUrl(url)) return <VideoCard src={url} />
    if (isImageUrl(url)) return <ImageCard src={url} alt={nodeText(children)} />
    if (isLocalFileUrl(url)) return <FileCard src={url} />
    return (
      <a {...props} href={url} target="_blank" rel="noreferrer">
        {children}
      </a>
    )
  },
  img({ src, alt }) {
    const url = typeof src === 'string' ? src : ''
    if (!url) return null
    if (isAudioUrl(url)) return <AudioCard src={url} />
    if (isVideoUrl(url)) return <VideoCard src={url} />
    return <ImageCard src={url} alt={alt} />
  },
  table({ children }) {
    return (
      <div className="assistant-table-wrap">
        <table>{children}</table>
      </div>
    )
  },
}

export function AssistantMarkdown({
  text,
  variant = 'assistant',
}: {
  text: string
  variant?: 'user' | 'assistant'
}) {
  return (
    <div className={`assistant-markdown ${variant}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        urlTransform={urlTransform}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}
