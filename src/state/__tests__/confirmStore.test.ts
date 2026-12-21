import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { requestConfirm, useConfirmStore } from '../confirmStore'

beforeEach(() => {
  useConfirmStore.getState().resolve(false)
})

afterEach(() => {
  useConfirmStore.getState().resolve(false)
})

describe('R0-I confirmStore', () => {
  it('shows a request and resolves true/false while clearing the dialog', async () => {
    const promise = requestConfirm({
      title: '新建工程',
      message: '当前工程有未保存的改动，确定新建吗？',
      detail: '未保存内容将丢失',
      confirmLabel: '新建',
      cancelLabel: '取消',
      danger: true,
    })
    const request = useConfirmStore.getState().request
    expect(request).toMatchObject({
      title: '新建工程',
      message: '当前工程有未保存的改动，确定新建吗？',
      detail: '未保存内容将丢失',
      confirmLabel: '新建',
      cancelLabel: '取消',
      danger: true,
    })
    expect(request?.id).toMatch(/^confirm_/)
    useConfirmStore.getState().resolve(true)
    await expect(promise).resolves.toBe(true)
    expect(useConfirmStore.getState().request).toBeNull()

    const second = requestConfirm('删除文件？')
    expect(useConfirmStore.getState().request?.message).toBe('删除文件？')
    useConfirmStore.getState().resolve(false)
    await expect(second).resolves.toBe(false)
    expect(useConfirmStore.getState().request).toBeNull()
  })

  it('cancels a pending request when a new one replaces it', async () => {
    const first = requestConfirm('第一个？')
    const second = requestConfirm({ message: '第二个？', confirmLabel: '继续' })
    await expect(first).resolves.toBe(false)
    expect(useConfirmStore.getState().request?.message).toBe('第二个？')
    useConfirmStore.getState().resolve(true)
    await expect(second).resolves.toBe(true)
    expect(useConfirmStore.getState().request).toBeNull()
  })
})
