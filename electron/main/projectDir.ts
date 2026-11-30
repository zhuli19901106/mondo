// 当前工程目录的运行时状态。
// 工作产物（渲染、预览、导出）应落在工程目录下；~/.mondo 只放配置和会话元信息。

let currentProjectDir: string | null = null

export function setCurrentProjectDir(dir: string | null): void {
  currentProjectDir = dir
}

export function getCurrentProjectDir(): string | null {
  return currentProjectDir
}
