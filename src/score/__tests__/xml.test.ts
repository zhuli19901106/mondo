import { describe, expect, it } from 'vitest'
import {
  childElement,
  childElements,
  childText,
  descendantElement,
  descendantElements,
  escapeXmlAttr,
  escapeXmlText,
  parseXmlDocument,
} from '../xml'

describe('score xml parser', () => {
  it('parses declaration, doctype, comments, CDATA, attributes, self-closing tags and entities', () => {
    const xml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE root PUBLIC "x" "y" [
  <!ELEMENT root ANY>
]>
<!-- leading comment -->
<root a="1 &amp; 2" b='single'>
  <child name="x">hello &lt;world&gt; &#65; &#x42;</child>
  <selfclosing flag="yes"/>
  <data><![CDATA[<raw> & text]]></data>
</root>`
    const root = parseXmlDocument(xml)
    expect(root.name).toBe('root')
    expect(root.attrs).toEqual({ a: '1 & 2', b: 'single' })
    expect(childText(root, 'child')).toBe('hello <world> A B')
    expect(childElement(root, 'selfclosing')?.attrs.flag).toBe('yes')
    expect(childText(root, 'data')).toBe('<raw> & text')
    expect(descendantElement(root, 'missing')).toBeUndefined()
    expect(descendantElements(root, 'child')).toHaveLength(1)
    expect(childElements(root, 'child')[0]!.text).toBe('hello <world> A B')
  })

  it('escapes XML text and attributes', () => {
    expect(escapeXmlText('a & <b>')).toBe('a &amp; &lt;b&gt;')
    expect(escapeXmlAttr(`"a" & 'b' <c>`)).toBe(
      '&quot;a&quot; &amp; &apos;b&apos; &lt;c&gt;',
    )
  })

  it('throws readable errors for empty, malformed, mismatched and truncated XML', () => {
    expect(() => parseXmlDocument('   ')).toThrow(/XML 内容为空/)
    expect(() => parseXmlDocument('<a><b></a>')).toThrow(/标签不匹配/)
    expect(() => parseXmlDocument('<a></b>')).toThrow(/标签不匹配/)
    expect(() => parseXmlDocument('<a><b/></a>')).not.toThrow()
    expect(() => parseXmlDocument('<a')).toThrow(/未闭合/)
    expect(() => parseXmlDocument('<!-- x')).toThrow(/注释未闭合/)
    expect(() => parseXmlDocument('<a/><b/>')).toThrow(/多个根元素/)
  })
})
