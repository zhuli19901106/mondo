// R0-M Provenance 操作记录导出：把本次会话的事务日志写成 JSON 文件（JSON 对话框 + writeFile IPC）。
import { formatErrorMessage, notifyError, notifySuccess } from './notificationStore'
import { transactionService } from './transactionService'

export async function exportTransactionHistoryToFile(): Promise<string | null> {
  const target = await window.mondo.saveJsonDialog('mondo-transaction-history.json')
  if (!target) return null
  try {
    const payload = transactionService.exportLog()
    await window.mondo.writeFile(target, JSON.stringify(payload, null, 2))
    notifySuccess('已导出操作记录', target)
    return target
  } catch (err) {
    notifyError('导出操作记录失败', formatErrorMessage(err))
    return null
  }
}
