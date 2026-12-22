import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR,
  MAX_PROCESS_TEMPLATE_NAME_LENGTH,
  MAX_USER_PROCESS_TEMPLATES,
  PROCESS_TEMPLATE_LIBRARY_KIND,
  PROCESS_TEMPLATES_STORAGE_KEY,
  PROCESS_TEMPLATES_VERSION,
  listProcessTemplates,
  parseProcessTemplateLibrary,
  parseStoredProcessTemplates,
  previewProcessTemplateLibrary,
  useProcessTemplateStore,
} from '../processTemplateStore'
import { BUILTIN_PROCESS_TEMPLATES, type ProcessStep } from '../../audio/processChain'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => map.clear(),
  }
}

const steps: ProcessStep[] = [
  { processId: 'process:gain', params: { gainDb: -6 } },
  { processId: 'process:peakNormalize', params: { targetPeakDb: -1 } },
]

describe('R0-BS process template store', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    useProcessTemplateStore.setState({ userTemplates: [] })
  })

  it('saves normalized user templates, trims names, updates same-name template and persists', () => {
    const store = useProcessTemplateStore
    expect(store.getState().saveUserTemplate('   ', steps)).toBeNull()
    expect(store.getState().saveUserTemplate('empty', [])).toBeNull()
    expect(store.getState().saveUserTemplate('bad', [{ processId: 'missing', params: {} }])).toBeNull()
    const longName = 'T'.repeat(MAX_PROCESS_TEMPLATE_NAME_LENGTH + 8)
    const saved = store.getState().saveUserTemplate(`  ${longName}  `, [
      { processId: 'process:gain', params: { gainDb: 999 } },
      { processId: 'process:peakNormalize', params: { targetPeakDb: -1 } },
    ])
    expect(saved).toBeTruthy()
    expect(saved!.id).toMatch(/^u_/)
    expect(saved!.name).toHaveLength(MAX_PROCESS_TEMPLATE_NAME_LENGTH)
    expect(saved!.builtin).toBe(false)
    expect(saved!.steps[0]).toEqual({ processId: 'process:gain', params: { gainDb: 24 } })
    expect(store.getState().userTemplates).toHaveLength(1)
    const raw = JSON.parse(localStorage.getItem(PROCESS_TEMPLATES_STORAGE_KEY)!)
    expect(raw.version).toBe(PROCESS_TEMPLATES_VERSION)
    expect(raw.templates).toHaveLength(1)
    expect(raw.templates[0].name).toBe(longName.slice(0, MAX_PROCESS_TEMPLATE_NAME_LENGTH))

    // 同名更新而非追加
    const updated = store.getState().saveUserTemplate(longName, [
      { processId: 'process:fade', params: { fadeIn: 0.2, fadeOut: 0.3 } },
    ])
    expect(updated!.id).toBe(saved!.id)
    expect(store.getState().userTemplates).toHaveLength(1)
    expect(store.getState().userTemplates[0]!.steps[0]!.processId).toBe('process:fade')
  })

  it('lists built-ins first and returns isolated copies', () => {
    const user = useProcessTemplateStore.getState().saveUserTemplate('My Chain', steps)!
    const list = listProcessTemplates(useProcessTemplateStore.getState().userTemplates)
    expect(list.slice(0, BUILTIN_PROCESS_TEMPLATES.length).every((tpl) => tpl.builtin)).toBe(true)
    expect(list.at(-1)!.id).toBe(user.id)
    // 修改副本不影响 store/builtin
    list.at(-1)!.steps[0]!.params.gainDb = 99
    expect(useProcessTemplateStore.getState().userTemplates[0]!.steps[0]!.params.gainDb).toBe(-6)
    expect(BUILTIN_PROCESS_TEMPLATES[0]!.steps[0]!.params).toEqual({})
  })

  it('deletes user templates only and enforces capacity limit', () => {
    const store = useProcessTemplateStore
    for (let i = 0; i < MAX_USER_PROCESS_TEMPLATES; i++) {
      expect(
        store.getState().saveUserTemplate(`tpl ${i}`, [
          { processId: 'process:gain', params: { gainDb: 0 } },
        ]),
      ).toBeTruthy()
    }
    expect(
      store.getState().saveUserTemplate('overflow', [
        { processId: 'process:gain', params: { gainDb: 0 } },
      ]),
    ).toBeNull()
    const firstId = store.getState().userTemplates[0]!.id
    store.getState().removeUserTemplate('builtin:cleanup')
    expect(store.getState().userTemplates).toHaveLength(MAX_USER_PROCESS_TEMPLATES)
    store.getState().removeUserTemplate(firstId)
    expect(store.getState().userTemplates).toHaveLength(MAX_USER_PROCESS_TEMPLATES - 1)
    store.getState().removeUserTemplate('u_missing')
    expect(store.getState().userTemplates).toHaveLength(MAX_USER_PROCESS_TEMPLATES - 1)
  })

  it('exports/imports template library JSON with preview, merge and replace modes', () => {
    const store = useProcessTemplateStore
    const saved = store.getState().saveUserTemplate('Library Chain', steps)!
    const json = store.getState().exportLibraryJson()
    const exported = JSON.parse(json)
    expect(exported.version).toBe(1)
    expect(exported.kind).toBe(PROCESS_TEMPLATE_LIBRARY_KIND)
    expect(exported.templates).toEqual([
      { id: saved.id, name: 'Library Chain', steps },
    ])
    expect(previewProcessTemplateLibrary(json)).toEqual({
      ok: true,
      templateCount: 1,
      stepCount: 2,
    })
    expect(parseProcessTemplateLibrary(json)).toHaveLength(1)
    expect(parseProcessTemplateLibrary('not json')).toBeNull()
    expect(
      parseProcessTemplateLibrary(JSON.stringify({ version: 2, kind: PROCESS_TEMPLATE_LIBRARY_KIND, templates: [] })),
    ).toBeNull()
    expect(
      parseProcessTemplateLibrary(JSON.stringify({ version: 1, kind: 'wrong', templates: [] })),
    ).toBeNull()
    expect(previewProcessTemplateLibrary('{}')).toEqual({
      ok: false,
      error: INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR,
    })

    // 删除后 merge 导入恢复；无效导入返回错误计数 0
    store.getState().removeUserTemplate(saved.id)
    expect(store.getState().userTemplates).toEqual([])
    expect(store.getState().importLibrary('not json')).toEqual({
      ok: false,
      error: INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR,
      added: 0,
      updated: 0,
      skipped: 0,
    })
    expect(store.getState().importLibrary(json, 'merge')).toEqual({
      ok: true,
      added: 1,
      updated: 0,
      skipped: 0,
    })
    expect(store.getState().userTemplates[0]!.name).toBe('Library Chain')

    // 同 id/名称更新而非重复追加（参数规范化）
    const updatedJson = JSON.stringify({
      version: 1,
      kind: PROCESS_TEMPLATE_LIBRARY_KIND,
      templates: [
        {
          id: saved.id,
          name: 'Library Chain',
          steps: [{ processId: 'process:gain', params: { gainDb: 999 } }],
        },
      ],
    })
    expect(store.getState().importLibrary(updatedJson, 'merge')).toEqual({
      ok: true,
      added: 0,
      updated: 1,
      skipped: 0,
    })
    expect(store.getState().userTemplates).toHaveLength(1)
    expect(store.getState().userTemplates[0]!.id).toBe(saved.id)
    expect(store.getState().userTemplates[0]!.steps).toEqual([
      { processId: 'process:gain', params: { gainDb: 24 } },
    ])

    // replace 替换当前全部用户模板
    store.getState().saveUserTemplate('Second', steps)
    expect(store.getState().userTemplates).toHaveLength(2)
    expect(store.getState().importLibrary(json, 'replace')).toEqual({
      ok: true,
      added: 1,
      updated: 0,
      skipped: 0,
    })
    expect(store.getState().userTemplates).toHaveLength(1)
    expect(store.getState().userTemplates[0]!.name).toBe('Library Chain')
  })

  it('parses persisted storage defensively (corrupt/version/invalid entries)', () => {
    expect(parseStoredProcessTemplates(null)).toEqual({ templates: [] })
    expect(parseStoredProcessTemplates('not json')).toEqual({ templates: [] })
    expect(parseStoredProcessTemplates('[]')).toEqual({ templates: [] })
    expect(parseStoredProcessTemplates(JSON.stringify({ version: 2, templates: [] }))).toEqual({
      templates: [],
    })
    const valid = { id: 'u_1', name: ' Mine ', steps }
    const parsed = parseStoredProcessTemplates(
      JSON.stringify({
        version: 1,
        templates: [
          valid,
          valid,
          { id: 'builtin:x', name: 'bad id', steps },
          { id: 'u_2', name: '', steps },
          { id: 'u_3', name: 'no steps', steps: [] },
          { id: 'u_4', name: 'bad step', steps: [{ processId: 'missing', params: {} }] },
          { id: 'u_5', name: 'bad param', steps: [{ processId: 'process:gain', params: { gainDb: 'x' } }] },
          { id: 'u_6', name: 'non object', steps: 'x' },
        ],
      }),
    )
    expect(parsed.templates).toEqual([
      { id: 'u_1', name: 'Mine', builtin: false, steps },
    ])
  })
})
