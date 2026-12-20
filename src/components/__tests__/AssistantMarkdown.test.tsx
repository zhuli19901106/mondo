import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AssistantMarkdown } from '../AssistantMarkdown'

describe('AssistantMarkdown', () => {
  it('renders headings, code block cards, tables and audio cards', () => {
    const text = [
      '## 标题',
      '',
      '**加粗** 和 `inline`',
      '',
      '```ts',
      'const answer: number = 42',
      '```',
      '',
      '[试听](file:///C:/Users/test/preview.mp3)',
      '',
      '| 指标 | 值 |',
      '| --- | --- |',
      '| 峰值 | -1 dB |',
    ].join('\n')

    const html = renderToStaticMarkup(<AssistantMarkdown text={text} />)

    expect(html).toContain('assistant-markdown')
    expect(html).toContain('<h2>标题</h2>')
    expect(html).toContain('assistant-code-card')
    expect(html).toContain('const')
    expect(html).toContain('assistant-media-card audio')
    expect(html).toContain('assistant-table-wrap')
  })

  it('renders inline media cards without invalid block elements inside paragraphs', () => {
    const html = renderToStaticMarkup(
      <AssistantMarkdown text={'**试听** [preview](file:///C:/Users/test/preview.mp3)'} />,
    )
    expect(html).toContain('assistant-media-card audio')
    expect(html).not.toMatch(/<p>(?:(?!<\/p>).)*<div/s)
  })

  it('renders user text with soft line breaks preserved', () => {
    const html = renderToStaticMarkup(
      <AssistantMarkdown variant="user" text={'第一行\n第二行'} />,
    )
    expect(html).toContain('assistant-markdown user')
    expect(html).toContain('第一行')
    expect(html).toContain('第二行')
  })
})
