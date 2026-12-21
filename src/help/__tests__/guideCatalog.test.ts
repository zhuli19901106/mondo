import { describe, expect, it } from 'vitest'
import { registerAllCommands } from '../../commands/registry'
import { buildCapabilityCatalog, searchCapabilityCatalog } from '../capabilityCatalog'
import { HELP_GUIDES } from '../guideCatalog'

describe('R0-BE help guide catalog', () => {
  it('defines unique anchored guides with non-empty steps and search terms', () => {
    expect(HELP_GUIDES.length).toBeGreaterThanOrEqual(5)
    const ids = new Set(HELP_GUIDES.map((guide) => guide.id))
    const anchors = new Set(HELP_GUIDES.map((guide) => guide.anchor))
    expect(ids.size).toBe(HELP_GUIDES.length)
    expect(anchors.size).toBe(HELP_GUIDES.length)
    for (const guide of HELP_GUIDES) {
      expect(guide.anchor).toBe(`guide/${guide.id}`)
      expect(guide.title.trim().length).toBeGreaterThan(0)
      expect(guide.summary.trim().length).toBeGreaterThan(0)
      expect(guide.steps.length).toBeGreaterThanOrEqual(3)
      expect(guide.steps.every((step) => step.trim().length > 0)).toBe(true)
      expect(guide.query.trim().length).toBeGreaterThan(0)
    }
  })

  it('maps every guide search term to at least one capability entry', () => {
    registerAllCommands()
    const catalog = buildCapabilityCatalog()
    for (const guide of HELP_GUIDES) {
      const results = searchCapabilityCatalog(catalog, guide.query)
      const count = results.reduce((sum, group) => sum + group.entries.length, 0)
      expect(count, `guide ${guide.id} query "${guide.query}" should match capabilities`).toBeGreaterThan(
        0,
      )
      if (guide.id === 'effects') {
        expect(results.some((group) => group.category === 'effects')).toBe(true)
      }
    }
  })
})
