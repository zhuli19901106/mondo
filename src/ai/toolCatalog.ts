// R0-AA / R0.5：AI 工具能力目录（由 toolRegistry 单一元数据源 + MONDO_TOOLS 描述派生）。
// 统一记录文档锚点、手工操作路径、暴露类型与是否先试运行预览，供审计/帮助/测试读取。
import { MONDO_TOOLS, toolRequiresPreview } from './tools'
import {
  requireAiToolMetadata,
  type AiToolExposure,
} from './toolRegistry'

export type { AiToolExposure }

export interface AiToolCatalogEntry {
  name: string
  description: string
  docsAnchor: string
  manualPath: string
  exposure: AiToolExposure
  requiresPreview: boolean
}

export function buildAiToolCatalog(): AiToolCatalogEntry[] {
  return MONDO_TOOLS.map((tool) => {
    const meta = requireAiToolMetadata(tool.name)
    const requiresPreview = toolRequiresPreview(tool.name)
    const expectedPreview = meta.exposure === 'write-preview'
    if (requiresPreview !== expectedPreview) {
      throw new Error(
        `AI tool preview policy mismatch: ${tool.name} (catalog=${expectedPreview}, actual=${requiresPreview})`,
      )
    }
    return {
      name: tool.name,
      description: tool.description,
      docsAnchor: meta.docsAnchor,
      manualPath: meta.manualPath,
      exposure: meta.exposure,
      requiresPreview,
    }
  })
}

export const AI_TOOL_CATALOG = buildAiToolCatalog()
