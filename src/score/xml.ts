// 轻量 XML 解析（零依赖，纯 TS）：供 MusicXML / .mxl container 解析使用。
// 不依赖浏览器 DOMParser，使 MusicXML 适配器可在 Node 测试与 Electron 渲染进程一致运行。
// 支持：声明/DOCTYPE/注释/元素/属性/自闭合/文本/实体（含数字实体）/CDATA。
// 不支持：命名空间前缀映射、DTD 自定义实体展开、混合内容顺序保留（文本简单聚合到父节点）。

export interface XmlElement {
  name: string
  attrs: Record<string, string>
  children: XmlElement[]
  text: string
}

function decodeEntities(input: string): string {
  if (!input.includes('&')) return input
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    switch (entity) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      case 'nbsp':
        return '\u00a0'
      default:
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
          const code = Number.parseInt(entity.slice(2), 16)
          return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match
        }
        if (entity.startsWith('#')) {
          const code = Number.parseInt(entity.slice(1), 10)
          return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match
        }
        return match
    }
  })
}

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

function skipDeclaration(xml: string, start: number, terminator: string): number {
  const end = xml.indexOf(terminator, start)
  return end < 0 ? xml.length : end + terminator.length
}

function skipDoctype(xml: string, start: number): number {
  let i = start + 2
  let bracketDepth = 0
  while (i < xml.length) {
    const ch = xml[i]!
    if (ch === '[') bracketDepth += 1
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1)
    else if (ch === '>' && bracketDepth === 0) return i + 1
    else if (ch === '"' || ch === "'") {
      const quote = ch
      i += 1
      while (i < xml.length && xml[i] !== quote) i += 1
    }
    i += 1
  }
  return xml.length
}

/**
 * 解析 XML 文档为根元素。解析失败抛出带位置的 Error。
 */
export function parseXmlDocument(xml: string): XmlElement {
  if (typeof xml !== 'string' || xml.trim().length === 0) {
    throw new Error('XML 内容为空')
  }
  const source = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml
  const stack: XmlElement[] = []
  let root: XmlElement | null = null
  let i = 0
  const len = source.length

  const appendText = (raw: string) => {
    if (stack.length === 0 || raw.length === 0) return
    stack[stack.length - 1]!.text += decodeEntities(raw)
  }

  while (i < len) {
    const lt = source.indexOf('<', i)
    if (lt < 0) {
      appendText(source.slice(i))
      break
    }
    if (lt > i) appendText(source.slice(i, lt))
    i = lt

    if (source.startsWith('<!--', i)) {
      const end = source.indexOf('-->', i + 4)
      if (end < 0) throw new Error('XML 解析失败：注释未闭合')
      i = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', i)) {
      const end = source.indexOf(']]>', i + 9)
      if (end < 0) throw new Error('XML 解析失败：CDATA 未闭合')
      if (stack.length > 0) stack[stack.length - 1]!.text += source.slice(i + 9, end)
      i = end + 3
      continue
    }
    if (source.startsWith('<?', i)) {
      i = skipDeclaration(source, i, '?>')
      continue
    }
    if (source.startsWith('<!DOCTYPE', i) || source.startsWith('<!doctype', i)) {
      i = skipDoctype(source, i)
      continue
    }
    if (source.startsWith('<!', i)) {
      const end = source.indexOf('>', i + 2)
      i = end < 0 ? len : end + 1
      continue
    }
    if (source.startsWith('</', i)) {
      let j = i + 2
      while (j < len && /\s/.test(source[j]!)) j += 1
      const nameStart = j
      while (j < len && !/[\s>]/.test(source[j]!)) j += 1
      const name = source.slice(nameStart, j)
      const gt = source.indexOf('>', j)
      if (gt < 0) throw new Error('XML 解析失败：结束标签未闭合')
      i = gt + 1
      const open = stack.pop()
      if (!open) throw new Error(`XML 解析失败：多余的结束标签 </${name}>`)
      if (open.name !== name) {
        throw new Error(`XML 解析失败：标签不匹配 <${open.name}> / </${name}>`)
      }
      continue
    }

    // 开始标签
    let j = i + 1
    const nameStart = j
    while (j < len && !/[\s/>]/.test(source[j]!)) j += 1
    const name = source.slice(nameStart, j)
    if (!name) throw new Error(`XML 解析失败：无效标签（位置 ${i}）`)
    const attrs: Record<string, string> = {}
    let selfClosing = false
    while (j < len) {
      while (j < len && /\s/.test(source[j]!)) j += 1
      if (j >= len) throw new Error(`XML 解析失败：开始标签 <${name}> 未闭合`)
      const ch = source[j]!
      if (ch === '>') {
        j += 1
        break
      }
      if (ch === '/') {
        if (source[j + 1] !== '>') throw new Error(`XML 解析失败：标签 <${name}> 语法错误`)
        selfClosing = true
        j += 2
        break
      }
      const attrStart = j
      while (j < len && !/[\s=/>]/.test(source[j]!)) j += 1
      const attrName = source.slice(attrStart, j)
      while (j < len && /\s/.test(source[j]!)) j += 1
      let attrValue = ''
      if (source[j] === '=') {
        j += 1
        while (j < len && /\s/.test(source[j]!)) j += 1
        const quote = source[j]
        if (quote !== '"' && quote !== "'") {
          throw new Error(`XML 解析失败：属性 ${attrName} 缺少引号`)
        }
        j += 1
        const valueStart = j
        const quoteEnd = source.indexOf(quote, j)
        if (quoteEnd < 0) throw new Error(`XML 解析失败：属性 ${attrName} 未闭合`)
        attrValue = decodeEntities(source.slice(valueStart, quoteEnd))
        j = quoteEnd + 1
      }
      if (!attrName) throw new Error(`XML 解析失败：标签 <${name}> 属性为空`)
      attrs[attrName] = attrValue
    }
    i = j
    const element: XmlElement = { name, attrs, children: [], text: '' }
    if (stack.length > 0) {
      stack[stack.length - 1]!.children.push(element)
    } else if (!root) {
      root = element
    } else {
      throw new Error('XML 解析失败：存在多个根元素')
    }
    if (!selfClosing) stack.push(element)
  }

  if (!root) throw new Error('XML 解析失败：缺少根元素')
  if (stack.length > 0) {
    throw new Error(`XML 解析失败：标签 <${stack[stack.length - 1]!.name}> 未闭合`)
  }
  return root
}

export function childElement(parent: XmlElement | undefined | null, name: string): XmlElement | undefined {
  if (!parent) return undefined
  return parent.children.find((child) => child.name === name)
}

export function childElements(parent: XmlElement | undefined | null, name: string): XmlElement[] {
  if (!parent) return []
  return parent.children.filter((child) => child.name === name)
}

export function childText(parent: XmlElement | undefined | null, name: string): string | undefined {
  const child = childElement(parent, name)
  return child ? child.text.trim() : undefined
}

export function descendantElements(parent: XmlElement | undefined | null, name: string): XmlElement[] {
  if (!parent) return []
  const out: XmlElement[] = []
  const visit = (el: XmlElement) => {
    for (const child of el.children) {
      if (child.name === name) out.push(child)
      visit(child)
    }
  }
  visit(parent)
  return out
}

export function descendantElement(parent: XmlElement | undefined | null, name: string): XmlElement | undefined {
  return descendantElements(parent, name)[0]
}
