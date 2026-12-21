import { defineConfig } from 'vitest/config'

// R0.4：Vitest 覆盖率只统计产品源码（src + electron），排除测试与生成目录，
// 避免 tmp/ 历史脚本或 out/ 构建产物污染覆盖率基线。
export default defineConfig({
  test: {
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      'electron/**/*.{test,spec}.ts',
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'electron/**/*.ts'],
      exclude: [
        '**/__tests__/**',
        '**/*.{test,spec}.{ts,tsx}',
        '**/*.d.ts',
      ],
      reporter: ['text-summary', 'text', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: {
        statements: 40,
        branches: 70,
        functions: 50,
        lines: 40,
      },
    },
  },
})
