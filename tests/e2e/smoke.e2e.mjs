// R0 真实 Electron 冒烟 E2E：生产构建窗口 + 隔离用户目录（不接触真实 ~/.mondo 与用户工程）。
// 运行：pnpm test:e2e（会先 pnpm build）
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestEnv, launchMondo, waitFor } from './helpers/mondo-app.mjs'
import { analyzeWav, playToneWindows, writeToneWav } from './helpers/audio.mjs'

const MENU_LABELS = ['文件', '编辑', '多轨', '片段', '效果', '收藏', '视图', '助手', '窗口', '帮助']

async function withMondo(fn) {
  const env = createTestEnv()
  const mondo = await launchMondo(env)
  try {
    await fn(mondo, env)
  } finally {
    await mondo.close()
    env.cleanup()
  }
}

function runtimeErrors(mondo) {
  return [
    ...mondo.pageErrors.map((text) => `pageerror: ${text}`),
    ...mondo.consoleMessages
      .filter((msg) => msg.type === 'error')
      .map((msg) => `console.error: ${msg.text}`),
  ]
}

/** 等待 JSON 文件写完且可解析（仅 existsSync 可能在写入中途返回 true）。 */
function jsonReady(filePath) {
  try {
    JSON.parse(readFileSync(filePath, 'utf8'))
    return true
  } catch {
    return false
  }
}

test('启动：十个顶层菜单、菜单悬停自动切换、离开关闭与首选项弹窗', async () => {
  await withMondo(async (mondo) => {
    const { page } = mondo
    assert.match(await page.title(), /Mondo/)
    const labels = await page.locator('.menu-bar-btn').allTextContents()
    assert.deepEqual(labels.map((s) => s.trim()), MENU_LABELS)
    assert.equal(await page.locator('.arrange-view').count(), 1)

    // 点击效果展开后，悬停视图/帮助自动切换面板内容
    await page.locator('.menu-bar-btn', { hasText: '效果' }).click()
    await page.waitForSelector('.menu-panel')
    // R0-L：效果菜单包含混响总线开关入口（来自 CommandSummary）
    assert.match(await page.locator('.menu-panel').innerText(), /开关混响总线/)
    await page.locator('.menu-bar-btn', { hasText: '视图' }).hover()
    await page.waitForTimeout(150)
    assert.equal((await page.locator('.menu-bar-btn.open').textContent()).trim(), '视图')
    assert.match(await page.locator('.menu-panel').innerText(), /放大|缩小|缩放/)
    // R0-F：视图菜单切换项来自 CapabilityRegistry；菜单项带描述/禁用原因 tooltip
    assert.equal(await page.locator('.menu-panel [data-menu-id="view:switchScore"]').count(), 1)
    assert.match(await page.locator('.menu-panel [data-menu-id="view:switchScore"]').innerText(), /乐谱/)
    const zoomSelectionTitle = await page
      .locator('.menu-panel [data-menu-id="view:zoomSelection"]')
      .getAttribute('title')
    assert.match(zoomSelectionTitle ?? '', /当前选区/)
    assert.match(zoomSelectionTitle ?? '', /不可用：当前上下文不可用/)
    await page.locator('.menu-bar-btn', { hasText: '帮助' }).hover()
    await page.waitForTimeout(150)
    assert.equal((await page.locator('.menu-bar-btn.open').textContent()).trim(), '帮助')
    assert.match(await page.locator('.menu-panel').innerText(), /关于 Mondo|快捷键|日志/)

    // R0-AA：Help > 快捷键来自 CapabilityRegistry，支持搜索与 Esc 关闭
    await page.locator('.menu-panel [data-menu-id="help:shortcuts"]').click()
    await page.waitForSelector('[data-help-shortcuts]')
    assert.equal(
      await page
        .locator('[data-help-shortcuts] [data-help-command-id="edit:commandPalette"]')
        .count(),
      1,
    )
    assert.match(await page.locator('[data-help-shortcuts]').innerText(), /Ctrl\+Shift\+P/)
    assert.match(await page.locator('[data-help-shortcuts]').innerText(), /共 \d+ 个快捷键/)
    const shortcutSearch = page.locator('[data-help-shortcut-search]')
    await shortcutSearch.fill('commandPalette')
    await page.waitForTimeout(100)
    assert.equal(
      await page.locator('[data-help-shortcuts] [data-help-command-id]').count(),
      1,
    )
    assert.equal(
      await page
        .locator('[data-help-shortcuts] [data-help-command-id="edit:commandPalette"]')
        .count(),
      1,
    )
    await page.keyboard.press('Escape')
    await page.waitForTimeout(120)
    assert.equal(await page.locator('[data-help-shortcuts]').count(), 0)

    // R0-AI：Help > 文档 → 统一能力目录（命令 + AI 工具元数据），支持搜索与 Esc 关闭
    await page.locator('.menu-bar-btn', { hasText: '帮助' }).click()
    await page.waitForTimeout(120)
    await page.locator('.menu-panel [data-menu-id="help:documentation"]').click()
    await page.waitForSelector('[data-help-capabilities]')
    assert.equal(
      await page
        .locator('[data-help-capabilities] [data-help-capability-id="clip:renderMidiToAudio"]')
        .count(),
      1,
    )
    assert.equal(
      await page
        .locator('[data-help-capabilities] [data-help-capability-id="ai:render_midi_to_audio"]')
        .count(),
      1,
    )
    const aiToolRow = page.locator(
      '[data-help-capabilities] [data-help-capability-id="ai:render_midi_to_audio"]',
    )
    const aiToolRowText = await aiToolRow.innerText()
    assert.match(aiToolRowText, /需预览/)
    assert.match(aiToolRowText, /片段右键或命令面板/)
    // R0-BE：帮助指南卡片 + 稳定锚点 + 一键筛选能力目录
    assert.equal(await page.locator('[data-help-guides] [data-help-guide]').count(), 6)
    assert.equal(await page.locator('[id="guide/quick-start"]').count(), 1)
    assert.equal(await page.locator('[id="guide/video-editing"]').count(), 1)
    assert.match(await page.locator('[id="guide/effects"]').innerText(), /噪声门/)
    await page.locator('[data-help-guide-apply="effects"]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-help-capability-search]')?.value === '效果',
    )
    assert.equal(
      await page
        .locator('[data-help-capabilities] [data-help-capability-category="effects"]')
        .count(),
      1,
    )
    const capabilitySearch = page.locator('[data-help-capability-search]')
    await capabilitySearch.fill('renderMidiToAudio')
    await page.waitForTimeout(100)
    assert.equal(
      await page.locator('[data-help-capabilities] [data-help-capability-id]').count(),
      2,
    )
    assert.equal(
      await page
        .locator('[data-help-capabilities] [data-help-capability-id="ai:render_midi_to_audio"]')
        .count(),
      1,
    )
    assert.equal(
      await page
        .locator('[data-help-capabilities] [data-help-capability-id="clip:renderMidiToAudio"]')
        .count(),
      1,
    )
    await page.keyboard.press('Escape')
    await page.waitForTimeout(120)
    assert.equal(await page.locator('[data-help-capabilities]').count(), 0)

    // 鼠标离开菜单栏与面板区域后关闭
    await page.mouse.move(900, 650)
    await page.waitForTimeout(180)
    assert.equal(await page.locator('.menu-panel').count(), 0)

    // 编辑 → 首选项 打开/关闭
    await page.locator('.menu-bar-btn', { hasText: '编辑' }).click()
    await page.locator('.menu-panel .menu-item', { hasText: '首选项' }).click()
    await page.waitForSelector('.preferences-modal')
    assert.match(await page.locator('.preferences-modal h3').innerText(), /首选项/)

    // R0-AK：首选项 > 音频硬件页（设备清单/引擎诊断/测试音/刷新）
    await page.locator('.preferences-modal .pref-nav-item', { hasText: '音频硬件' }).click()
    await page.waitForSelector('[data-audio-hardware]')
    const hwText = await page.locator('[data-audio-hardware]').innerText()
    assert.match(hwText, /引擎诊断/)
    assert.match(hwText, /输出设备/)
    assert.match(hwText, /输入设备/)
    assert.match(hwText, /时钟源/)
    assert.match(await page.locator('[data-hw-clock-source]').innerText(), /Web Audio/)
    await page.locator('[data-hw-test-tone]').click()
    await page.waitForFunction(
      () => /48000 Hz/.test(document.querySelector('[data-hw-sample-rate]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    assert.match(await page.locator('[data-hw-message]').innerText(), /已播放 440Hz 测试音/)

    // R0-BK：延迟标定（引擎报告值）、延迟模式切换与输入声道映射偏好
    await page.locator('[data-hw-calibrate-latency]').click()
    await page.waitForSelector('[data-hw-latency-calibration]')
    const calibrationText = await page.locator('[data-hw-latency-calibration]').innerText()
    assert.match(calibrationText, /合计/)
    assert.match(calibrationText, /非声学往返测量/)
    const latencyModeSelect = page.locator('[data-hw-latency-mode]')
    assert.equal(await latencyModeSelect.inputValue(), 'interactive')
    await latencyModeSelect.selectOption('playback')
    await page.waitForFunction(
      () => /播放模式/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    assert.match(await page.locator('[data-hw-latency-mode-current]').innerText(), /播放/)
    const channelMapSelect = page.locator('[data-hw-channel-map]')
    assert.equal(await channelMapSelect.inputValue(), 'auto')
    await channelMapSelect.selectOption('swap')
    await page.waitForFunction(
      () => /输入声道映射：交换左右声道/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-hw-refresh]').click()
    await page.waitForFunction(
      () => /设备列表已刷新/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    // R0-AN：左右声道测试与诊断自检
    await page.locator('[data-hw-test-left]').click()
    await page.waitForFunction(
      () =>
        /已播放左声道测试音/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-hw-test-right]').click()
    await page.waitForFunction(
      () =>
        /已播放右声道测试音/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-hw-self-check]').click()
    await page.waitForSelector('[data-hw-check-list]')
    assert.equal(await page.locator('[data-hw-check-id="media-devices"]').count(), 1)
    assert.equal(await page.locator('[data-hw-check-id="clock"]').count(), 1)
    assert.match(await page.locator('[data-hw-check-id="engine"]').innerText(), /48000 Hz/)
    assert.match(await page.locator('[data-hw-message]').innerText(), /自检完成：/)
    const hasLoopbackOption =
      (await page
        .locator('[data-hw-input-select] option[value="windows-wasapi-loopback"]')
        .count()) > 0
    if (hasLoopbackOption) {
      await page.locator('[data-hw-input-select]').selectOption('windows-wasapi-loopback')
      await page.waitForFunction(
        () =>
          /已保存默认输入设备/.test(
            document.querySelector('[data-hw-message]')?.textContent ?? '',
          ),
        undefined,
        { timeout: 5000 },
      )
    }

    // R0-AL：关闭并重开首选项，验证默认输入偏好从 state.json 持久化
    await page.locator('.preferences-modal .modal-actions button').click()
    await page.waitForTimeout(120)
    await page.locator('.menu-bar-btn', { hasText: '编辑' }).click()
    await page.locator('.menu-panel .menu-item', { hasText: '首选项' }).click()
    await page.waitForSelector('.preferences-modal')
    await page.locator('.preferences-modal .pref-nav-item', { hasText: '音频硬件' }).click()
    await page.waitForSelector('[data-hw-input-select]')
    assert.equal(await page.locator('[data-hw-latency-mode]').inputValue(), 'playback')
    assert.equal(await page.locator('[data-hw-channel-map]').inputValue(), 'swap')
    if (hasLoopbackOption) {
      await page.waitForFunction(
        () =>
          document.querySelector('[data-hw-input-select]')?.value === 'windows-wasapi-loopback',
        undefined,
        { timeout: 5000 },
      )
    }
    // 已保存但当前不可用的输出设备在刷新后回显为“已保存设备（不可用）”
    await page.evaluate(() =>
      window.mondo.setUserSettings({ audioOutputDeviceId: 'saved-output-test' }),
    )
    await page.locator('[data-hw-refresh]').click()
    await page.waitForFunction(
      () => /设备列表已刷新/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    assert.equal(await page.locator('[data-hw-output-select]').inputValue(), 'saved-output-test')
    assert.match(
      await page.locator('[data-hw-output-select] option[value="saved-output-test"]').innerText(),
      /已保存设备（不可用）：saved-output-test/,
    )

    // R0-AM：禁用输入设备并重开首选项验证持久化，再重新启用
    const loopbackToggle = page.locator('[data-hw-toggle-input="windows-wasapi-loopback"]')
    if ((await loopbackToggle.count()) > 0) {
      await loopbackToggle.click()
      await page.waitForFunction(
        () => /已禁用输入设备/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
        undefined,
        { timeout: 5000 },
      )
      assert.equal(await page.locator('[data-hw-input-select]').inputValue(), '')
      await page.locator('.preferences-modal .modal-actions button').click()
      await page.waitForTimeout(120)
      await page.locator('.menu-bar-btn', { hasText: '编辑' }).click()
      await page.locator('.menu-panel .menu-item', { hasText: '首选项' }).click()
      await page.waitForSelector('.preferences-modal')
      await page.locator('.preferences-modal .pref-nav-item', { hasText: '音频硬件' }).click()
      await page.waitForSelector('[data-hw-toggle-input="windows-wasapi-loopback"]')
      assert.equal(
        await page.locator('[data-hw-toggle-input="windows-wasapi-loopback"]').isChecked(),
        false,
      )
      await page.locator('[data-hw-toggle-input="windows-wasapi-loopback"]').click()
      await page.waitForFunction(
        () => /已启用输入设备/.test(document.querySelector('[data-hw-message]')?.textContent ?? ''),
        undefined,
        { timeout: 5000 },
      )
    }
    await page.evaluate(async () => {
      await window.mondo.setUserSettings({
        audioInputDeviceId: null,
        audioOutputDeviceId: null,
        disabledAudioInputIds: [],
        disabledAudioOutputIds: [],
        audioLatencyMode: 'interactive',
        audioInputChannelMap: 'auto',
      })
    })
    await page.locator('.preferences-modal .modal-actions button').click()
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.preferences-modal').count(), 0)

    // 工程设置弹窗 Esc 关闭（R0-D 统一弹窗键盘路径）
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('projectSettings')
    await page.waitForTimeout(100)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForSelector('.modal')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.modal').count(), 0)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('确认弹窗：脏工程新建弹应用内确认，焦点陷阱/归还，取消保留/确认新建', async () => {
  await withMondo(async (mondo) => {
    const { page } = mondo
    // 新增空音频轨使工程变脏
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('addAudio')
    await page.waitForTimeout(100)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForSelector('.track-input-select')
    await page.waitForTimeout(120)

    // 把焦点放到稳定的工具栏按钮上，之后验证弹窗关闭后焦点归还
    const addAudioButton = page.locator(
      '.arrange-toolbar [data-command-id="multitrack:addAudio"]',
    )
    await addAudioButton.focus()
    assert.equal(
      await addAudioButton.evaluate((el) => document.activeElement === el),
      true,
    )

    await page.keyboard.press('Control+n')
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    const dialog = page.locator('[data-testid="confirm-dialog"]')
    assert.equal(await dialog.getAttribute('role'), 'alertdialog')
    assert.equal(await dialog.getAttribute('data-confirm-danger'), 'true')
    assert.match(await dialog.innerText(), /未保存的改动/)
    // 应用内确认，不触发 Electron 原生 dialog
    assert.equal(mondo.dialogs.length, 0)
    // 初始焦点在取消按钮，Tab 在弹窗内循环
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="confirm-dialog"]')
      return !!el && el.contains(document.activeElement)
    })
    assert.equal(
      await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-cancel')),
      true,
    )
    await page.keyboard.press('Tab')
    assert.equal(
      await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-ok')),
      true,
    )
    await page.keyboard.press('Tab')
    assert.equal(
      await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-cancel')),
      true,
    )
    await page.keyboard.press('Shift+Tab')
    assert.equal(
      await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-ok')),
      true,
    )

    // Esc 取消：工程保留，焦点归还到打开前的工具栏按钮
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('[data-testid="confirm-dialog"]').count(), 0)
    assert.equal(await page.locator('.track-input-select').count(), 1)
    assert.equal(
      await addAudioButton.evaluate((el) => document.activeElement === el),
      true,
    )

    // 再次 Ctrl+N 并确认：新建空工程
    await page.keyboard.press('Control+n')
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    await page.locator('[data-confirm-ok]').click()
    await page.waitForTimeout(250)
    assert.equal(await page.locator('[data-testid="confirm-dialog"]').count(), 0)
    assert.equal(await page.locator('.track-input-select').count(), 0)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('多轨：空白右键新增轨道、轨道头自适应、旋钮弹层与 BPM 输入', async () => {
  await withMondo(async (mondo) => {
    const { page } = mondo

    // 1) 空白区域右键新增音频轨 / MIDI 轨
    const lanes = page.locator('.lanes')
    const box = await lanes.boundingBox()
    assert.ok(box)
    await page.mouse.click(box.x + box.width - 80, box.y + box.height - 50, { button: 'right' })
    await page.waitForSelector('.context-menu[data-ctx-area="multitrack"]')
    assert.match(await page.locator('.context-menu').innerText(), /新增音频轨[\s\S]*新增 MIDI 轨/)
    await page.locator('.context-menu .ctx-item', { hasText: '新增音频轨' }).click()
    await page.waitForSelector('.track-input-select')

    await page.mouse.click(box.x + box.width - 80, box.y + box.height - 50, { button: 'right' })
    await page.waitForSelector('.context-menu[data-ctx-area="multitrack"]')
    await page.locator('.context-menu .ctx-item', { hasText: '新增 MIDI 轨' }).click()
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.track-header-v2 .track-input-select').count(), 1)
    assert.equal(await page.locator('.track-header-v2 .instrument-btn').count(), 1)

    // 2) 左侧轨道面板双指滑动调整轨道高度，并检查各高度无重叠溢出
    const arrange = page.locator('.arrange-view')
    assert.equal(await arrange.getAttribute('data-track-height'), 'M')
    const list = page.locator('.track-list')
    const listBox = await list.boundingBox()
    assert.ok(listBox)
    await page.mouse.move(listBox.x + 80, listBox.y + 100)
    await page.mouse.wheel(0, -30)
    await page.waitForTimeout(200)
    assert.equal(await arrange.getAttribute('data-track-height'), 'L')
    const fitsL = await page.evaluate(() =>
      [...document.querySelectorAll('.track-header-v2')].every((el) => el.scrollHeight <= el.clientHeight + 1),
    )
    assert.equal(fitsL, true)
    await page.mouse.wheel(0, 30)
    await page.waitForTimeout(200)
    assert.equal(await arrange.getAttribute('data-track-height'), 'M')

    // 3) 音量旋钮弹层 Portal 到 body、z-index=10000，不被轨道裁剪
    const audioHeader = page.locator('.track-header-v2:has(.track-input-select)')
    await audioHeader.locator('.thv-row.bottom .knob').first().click()
    await page.waitForSelector('.value-knob-popover')
    const pop = await page.evaluate(() => {
      const el = document.querySelector('.value-knob-popover')
      const r = el.getBoundingClientRect()
      return {
        parentIsBody: el.parentElement === document.body,
        zIndex: getComputedStyle(el).zIndex,
        title: el.querySelector('.value-knob-title')?.textContent,
        inViewport: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
      }
    })
    assert.deepEqual(pop, { parentIsBody: true, zIndex: '10000', title: '音量', inViewport: true })
    await page.mouse.click(5, 5)
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.value-knob-popover').count(), 0)

    // 4) 声像弹层为横向 L100—C—R100 滑块
    await audioHeader.locator('.thv-row.bottom .knob').nth(1).click()
    await page.waitForSelector('.value-knob-popover')
    const pan = await page.evaluate(() => {
      const el = document.querySelector('.value-knob-popover')
      const scale = el.querySelector('.value-knob-scale')
      const slider = el.querySelector('.value-knob-slider')
      const r = slider.getBoundingClientRect()
      const min = el.querySelector('.scale-min').getBoundingClientRect()
      const mid = el.querySelector('.scale-mid').getBoundingClientRect()
      const max = el.querySelector('.scale-max').getBoundingClientRect()
      return {
        title: el.querySelector('.value-knob-title')?.textContent,
        horizontal: scale?.classList.contains('horizontal') ?? false,
        sliderHorizontal: r.width > r.height * 2,
        labelsOrder: min.left < mid.left && mid.left < max.left,
        labelTexts: [
          el.querySelector('.scale-min')?.textContent,
          el.querySelector('.scale-mid')?.textContent,
          el.querySelector('.scale-max')?.textContent,
        ],
      }
    })
    assert.deepEqual(pan, {
      title: '声像',
      horizontal: true,
      sliderHorizontal: true,
      labelsOrder: true,
      labelTexts: ['L100', 'C', 'R100'],
    })
    await page.mouse.click(5, 5)
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.value-knob-popover').count(), 0)

    // 5) BPM 可清空；回车校验；非法/越界回退上一有效值
    const bpm = page.locator('.tempo-input')
    await bpm.click()
    await bpm.fill('')
    assert.equal(await bpm.inputValue(), '')
    await bpm.fill('135')
    await bpm.press('Enter')
    await page.waitForTimeout(120)
    assert.equal(await bpm.inputValue(), '135')
    await bpm.click()
    await bpm.fill('999')
    await bpm.press('Enter')
    await page.waitForTimeout(120)
    assert.equal(await bpm.inputValue(), '135')

    // 6) R0-K：轨道右键菜单命令项来自 CommandSummary，复制轨道真实执行
    const audioTracksBefore = await page.locator('.track-header-v2 .track-input-select').count()
    const headerToRightClick = page.locator('.track-header-v2:has(.track-input-select)').first()
    await headerToRightClick.click({ button: 'right' })
    await page.waitForSelector('.context-menu[data-ctx-area="track"]')
    const duplicateItem = page.locator(
      '.context-menu [data-ctx-command="multitrack:duplicateTrack"]',
    )
    assert.equal(await duplicateItem.count(), 1)
    assert.match(await duplicateItem.innerText(), /复制轨道/)
    assert.match((await duplicateItem.getAttribute('title')) ?? '', /复制指定轨道/)
    assert.equal(
      await page.locator('.context-menu [data-ctx-command="multitrack:delete"]').count(),
      1,
    )
    await duplicateItem.click()
    await page.waitForFunction(
      (expected) => document.querySelectorAll('.track-header-v2 .track-input-select').length === expected,
      audioTracksBefore + 1,
      { timeout: 5000 },
    )

    // 7) R0-BC：批量复制效果链到全部轨道（单次撤销/重做）
    const firstAudioHeader = page.locator('.track-header-v2:has(.track-input-select)').first()
    await firstAudioHeader.locator('.fx-btn').click()
    await page.waitForSelector('.effect-rack')
    await page.locator('.effect-rack .fx-add-btn').click()
    await page.locator('.effect-rack .add-menu button').nth(2).click()
    await page.waitForSelector('.fx-card')
    assert.equal(await page.locator('.fx-card .fx-card-name').first().innerText(), '增益')
    const batchCopyBtn = page.locator('.effect-rack .fx-batch-copy-btn')
    assert.equal(await batchCopyBtn.isDisabled(), false)
    await batchCopyBtn.click()
    await page.waitForTimeout(150)
    const secondAudioHeader = page.locator('.track-header-v2:has(.track-input-select)').nth(1)
    await secondAudioHeader.locator('.name').click()
    await page.waitForFunction(
      () => {
        const headers = [...document.querySelectorAll('.track-header-v2:has(.track-input-select)')]
        return headers[1]?.classList.contains('selected') ?? false
      },
      undefined,
      { timeout: 5000 },
    )
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.fx-card').count(), 1)
    assert.equal(await page.locator('.fx-card .fx-card-name').first().innerText(), '增益')
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.fx-card').count(), 0)
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.fx-card').count(), 1)

    // R0-BF：全部旁路/全部启用与确认清空（单步撤销恢复）
    const bypassBtn = page.locator('.effect-rack .fx-batch-bypass-btn')
    assert.equal(await bypassBtn.innerText(), '全部旁路')
    await bypassBtn.click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.fx-card.off').count(), 1)
    assert.equal(await bypassBtn.innerText(), '全部启用')
    await bypassBtn.click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.fx-card.off').count(), 0)
    await page.locator('.effect-rack .fx-batch-clear-btn').click()
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    assert.match(
      await page.locator('[data-testid="confirm-dialog"]').innerText(),
      /清空当前轨道效果/,
    )
    await page.locator('[data-testid="confirm-dialog"] [data-confirm-ok]').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'))
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.fx-card').count(), 0)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('.fx-card').count(), 1)
    await page.locator('.effect-rack-header button[title="关闭效果器架"]').click()
    await page.waitForTimeout(100)
    assert.equal(await page.locator('.effect-rack').count(), 0)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('命令面板：Ctrl+Shift+P 打开、搜索执行、禁用原因、Esc 关闭与弹窗 Esc', async () => {
  await withMondo(async (mondo) => {
    const { page } = mondo
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const input = page.locator('[data-command-palette-input]')
    await input.waitFor({ state: 'visible' })
    await page.waitForTimeout(80)
    assert.equal(await input.evaluate((el) => document.activeElement === el), true)

    // 禁用命令显示原因，回车不执行、面板不关闭
    await input.fill('Redo')
    await page.waitForTimeout(120)
    const redo = page.locator('.command-palette [data-command-id="edit:redo"]')
    assert.equal(await redo.getAttribute('data-command-enabled'), 'false')
    assert.match(await redo.innerText(), /当前上下文不可用/)
    await input.press('Enter')
    await page.waitForTimeout(100)
    assert.equal(await page.locator('[data-command-palette]').count(), 1)

    // R0-F：还没有可重复命令时 Repeat Last 禁用并说明原因
    await input.fill('repeatLast')
    await page.waitForTimeout(120)
    const repeatEmpty = page.locator(
      '.command-palette [data-command-id="edit:repeatLast"]',
    )
    assert.equal(await repeatEmpty.getAttribute('data-command-enabled'), 'false')
    assert.match(await repeatEmpty.innerText(), /还没有可重复的上次命令/)

    // 搜索并执行“新增音频轨”命令
    await input.fill('addAudio')
    await page.waitForTimeout(120)
    await input.press('Enter')
    await page.waitForSelector('.track-input-select', { timeout: 5000 })
    assert.equal(await page.locator('[data-command-palette]').count(), 0)
    assert.equal(await page.locator('.track-input-select').count(), 1)

    // R0-F：重复上次命令（动态显示“重复 新增音频轨”）再新增一条音频轨
    await page.waitForTimeout(100)
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const repeatInput = page.locator('[data-command-palette-input]')
    await repeatInput.fill('repeatLast')
    await page.waitForTimeout(120)
    const repeatReady = page.locator(
      '.command-palette [data-command-id="edit:repeatLast"]',
    )
    assert.equal(await repeatReady.getAttribute('data-command-enabled'), 'true')
    assert.match(await repeatReady.innerText(), /重复 新增音频轨/)
    await repeatInput.press('Enter')
    await page.waitForFunction(
      () => document.querySelectorAll('.track-input-select').length === 2,
      undefined,
      { timeout: 5000 },
    )
    assert.equal(await page.locator('[data-command-palette]').count(), 0)

    // 再次打开后 Esc 关闭
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(120)
    assert.equal(await page.locator('[data-command-palette]').count(), 0)

    // 首选项弹窗 Esc 关闭（R0 UI 基础一致性）
    await page.locator('.menu-bar-btn', { hasText: '编辑' }).click()
    await page.locator('.menu-panel .menu-item', { hasText: '首选项' }).click()
    await page.waitForSelector('.preferences-modal')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.preferences-modal').count(), 0)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('工程设置事务：名称/速度一次接受，单次撤销同时回退', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const initialTitle = await page.title()
    assert.match(initialTitle, /未命名/)
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('projectSettings')
    await page.waitForTimeout(100)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForSelector('.modal')
    await page.locator('.modal label', { hasText: '工程名称' }).locator('input').fill('事务测试工程')
    await page.locator('.modal label', { hasText: '速度' }).locator('input').fill('142')
    await page.locator('.modal .modal-actions button.primary').click()
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.modal').count(), 0)
    assert.match(await page.title(), /事务测试工程/)
    assert.equal(await page.locator('.tempo-input').inputValue(), '142')

    // 一次撤销应同时恢复名称与速度（TransactionService 单事务）
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(250)
    assert.match(await page.title(), /未命名/)
    assert.equal(await page.locator('.tempo-input').inputValue(), '120')

    // R0-F：打开操作记录（Provenance 审计视图），应显示刚接受的手动事务
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('edit:transactionHistory')
    await page.waitForTimeout(100)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForSelector('[data-testid="transaction-history-dialog"]')
    const entry = page.locator('[data-testid="transaction-history-dialog"] [data-tx-entry]').first()
    assert.equal(await entry.getAttribute('data-source'), 'manual')
    assert.equal(await entry.getAttribute('data-status'), 'accepted')
    const entryText = await entry.innerText()
    assert.match(entryText, /projectSettings/)
    assert.match(entryText, /修改工程设置/)

    // R0-M：操作记录导出 JSON（真实保存对话框拦截 + 文件内容断言）
    const exportedPath = join(env.base, 'transaction-history.json')
    await mondo.setSaveDialogPath(exportedPath)
    await page.locator('[data-tx-export]').click()
    await waitFor(() => jsonReady(exportedPath), 5000, 'exported transaction history JSON')
    const exportedLog = JSON.parse(readFileSync(exportedPath, 'utf8'))
    assert.equal(exportedLog.schema, 'mondo.transaction-history')
    assert.equal(exportedLog.version, 1)
    assert.match(exportedLog.exportedAt, /^\d{4}-\d{2}-\d{2}T/)
    const exportedEntry = exportedLog.entries.find((item) => item.label === 'projectSettings')
    assert.ok(exportedEntry, 'exported JSON should contain projectSettings transaction')
    assert.equal(exportedEntry.source, 'manual')
    assert.equal(exportedEntry.status, 'accepted')
    assert.match(exportedEntry.description, /修改工程设置/)
    assert.match(exportedEntry.createdAt, /^\d{4}-\d{2}-\d{2}T/)
    assert.deepEqual(exportedEntry.diff.changedFields, ['name', 'tempo'])

    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    assert.equal(await page.locator('[data-testid="transaction-history-dialog"]').count(), 0)

    // R0-G：空工程导出触发非阻塞警告通知（不再使用阻塞式 window.alert），可手动关闭
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('bounceWav')
    await page.waitForTimeout(100)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForSelector('[data-notification-host] [data-notification-kind="warning"]')
    const warning = page.locator('[data-notification-host] [data-notification-kind="warning"]')
    assert.match(await warning.innerText(), /当前工程为空/)
    assert.equal(mondo.dialogs.length, 0)
    await warning.locator('.notification-close').click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('[data-notification-kind="warning"]').count(), 0)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('Provenance 持久化：重启应用后操作记录恢复', async () => {
  const env = createTestEnv()
  let first = null
  let second = null
  try {
    first = await launchMondo(env)
    const p1 = first.page
    await p1.keyboard.press('Control+Shift+P')
    await p1.waitForSelector('[data-command-palette]')
    await p1.locator('[data-command-palette-input]').fill('projectSettings')
    await p1.waitForTimeout(100)
    await p1.locator('[data-command-palette-input]').press('Enter')
    await p1.waitForSelector('.modal')
    await p1.locator('.modal label', { hasText: '工程名称' }).locator('input').fill('跨会话事务工程')
    await p1.locator('.modal .modal-actions button.primary').click()
    await p1.waitForTimeout(400)
    assert.equal(await p1.locator('.modal').count(), 0)
    assert.deepEqual(runtimeErrors(first), [])
    await first.close()
    first = null

    second = await launchMondo(env)
    const p2 = second.page
    await p2.keyboard.press('Control+Shift+P')
    await p2.waitForSelector('[data-command-palette]')
    await p2.locator('[data-command-palette-input]').fill('edit:transactionHistory')
    await p2.waitForTimeout(100)
    await p2.locator('[data-command-palette-input]').press('Enter')
    await p2.waitForSelector('[data-testid="transaction-history-dialog"]')
    const entry = p2
      .locator('[data-testid="transaction-history-dialog"] [data-tx-entry]')
      .first()
    assert.equal(await entry.getAttribute('data-source'), 'manual')
    assert.equal(await entry.getAttribute('data-status'), 'accepted')
    const text = await entry.innerText()
    assert.match(text, /projectSettings/)
    assert.match(text, /修改工程设置/)
    await p2.keyboard.press('Escape')
    await p2.waitForTimeout(120)
    assert.equal(await p2.locator('[data-testid="transaction-history-dialog"]').count(), 0)
    assert.deepEqual(runtimeErrors(second), [])
  } finally {
    if (first) await first.close()
    if (second) await second.close()
    env.cleanup()
  }
})

test('工程：保存/新建/打开经主进程对话框与 project.json 往返', async () => {
  await withMondo(async (mondo, env) => {
    const { page, app } = mondo
    await page.locator('button[data-command-id="multitrack:addAudio"]').click()
    await page.waitForSelector('.track-input-select')
    const select = page.locator('.track-input-select')
    const values = await select
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => o.value))
    const useLoopback = values.includes('windows-wasapi-loopback')
    if (useLoopback) await select.selectOption('windows-wasapi-loopback')

    const bpm = page.locator('.tempo-input')
    await bpm.click()
    await bpm.fill('138')
    await bpm.press('Enter')
    await page.waitForTimeout(120)
    assert.equal(await bpm.inputValue(), '138')

    await app.evaluate(
      ({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      },
      env.project,
    )
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    const projectJson = join(env.project, 'project.json')
    await waitFor(() => jsonReady(projectJson), 15000, 'saved project.json')
    const persisted = JSON.parse(readFileSync(projectJson, 'utf8'))
    assert.equal(persisted.version, 14)
    assert.equal(persisted.tempo, 138)
    // R0-AJ：新工程默认采样率与引擎/Bounce/录音统一为 48kHz
    assert.equal(persisted.sampleRate, 48000)
    const audioTrack = persisted.tracks.find((t) => t.kind === 'audio')
    assert.ok(audioTrack)
    assert.equal(
      audioTrack.inputDeviceId,
      useLoopback ? 'windows-wasapi-loopback' : undefined,
    )
    // project.json 先落盘，渲染进程随后才收到保存结果并把 isDirty 置回 false（标题去掉 *）。
    // 等标题干净后再 Ctrl+N，否则会偶发弹出未保存确认而不是新建空工程。
    await page.waitForFunction(() => !document.title.endsWith('*'), undefined, { timeout: 10000 })

    // 新建空工程
    await page.keyboard.press('Control+n')
    await page.waitForFunction(() => !document.querySelector('.track-input-select'), undefined, {
      timeout: 10000,
    })
    assert.equal(await page.locator('.track-input-select').count(), 0)

    // 打开刚才保存的工程
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.track-input-select', { timeout: 15000 })
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.tempo-input').inputValue(), '138')
    if (useLoopback) {
      assert.equal(await page.locator('.track-input-select').inputValue(), 'windows-wasapi-loopback')
    }
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test(
  '录音：WASAPI 回环实时反馈（红轨/增长片段/计时）与保存 WAV 非静音',
  { skip: process.platform !== 'win32' },
  async () => {
    await withMondo(async (mondo, env) => {
      const { page, app } = mondo
      await page.locator('button[data-command-id="multitrack:addAudio"]').click()
      await page.waitForSelector('.track-input-select')
      const select = page.locator('.track-input-select')
      assert.equal(await select.locator('option[value="windows-wasapi-loopback"]').count(), 1)
      await select.selectOption('windows-wasapi-loopback')

      await page.locator('.mini-btn.r').click()
      assert.equal(await page.locator('.mini-btn.r.active').count(), 1)

      await page.locator('.transport-btn.rec').click()
      await page.waitForSelector('[data-recording-indicator]', { timeout: 10000 })
      await page.waitForSelector('[data-recording-preview]', { timeout: 10000 })
      await page.waitForTimeout(650)
      const width1 = await page
        .locator('[data-recording-preview]')
        .evaluate((el) => el.getBoundingClientRect().width)
      const time1 = await page.locator('.transport-position .bars').textContent()
      const blocks1 = Number(
        await page.locator('[data-recording-preview]').getAttribute('data-recording-blocks'),
      )

      const tonePath = join(env.base, 'tone-440.wav')
      writeToneWav(tonePath, { freq: 440, seconds: 1.5 })
      const player = playToneWindows(tonePath)
      assert.ok(player, 'Windows PowerShell tone player should spawn')
      await page.waitForTimeout(1750)

      const width2 = await page
        .locator('[data-recording-preview]')
        .evaluate((el) => el.getBoundingClientRect().width)
      const time2 = await page.locator('.transport-position .bars').textContent()
      const blocks2 = Number(
        await page.locator('[data-recording-preview]').getAttribute('data-recording-blocks'),
      )
      assert.ok(width2 > width1 + 20, `preview width should grow: ${width1} -> ${width2}`)
      assert.notEqual(time2, time1)
      // R0-BI：录音预览按 250ms 分块提交（Audition 风格），不再按 40ms 高频刷新
      assert.ok(
        blocks1 >= 1 && blocks1 <= 4,
        `~650ms recording should commit ~1-3 block previews, got ${blocks1}`,
      )
      assert.ok(
        blocks2 - blocks1 >= 4 && blocks2 - blocks1 <= 10,
        `~1.75s more recording should add ~5-8 block previews: ${blocks1} -> ${blocks2}`,
      )
      assert.match(await page.locator('.transport-rec-status').innerText(), /REC/)
      const redState = await page.evaluate(() => ({
        header: !!document.querySelector('.track-header-v2.recording'),
        lane: !!document.querySelector('.lane.recording-lane'),
      }))
      assert.deepEqual(redState, { header: true, lane: true })

      await page.locator('.transport-btn.rec').click()
      await page.waitForFunction(
        () => document.querySelector('.transport-btn.rec')?.classList.contains('on') === false,
        undefined,
        { timeout: 15000 },
      )
      try {
        player.kill()
      } catch {
        /* ignore */
      }
      await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
      assert.equal(await page.locator('[data-recording-preview]').count(), 0)

      await app.evaluate(
        ({ dialog }, dir) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
        },
        env.project,
      )
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+s')
      const projectJson = join(env.project, 'project.json')
      await waitFor(() => jsonReady(projectJson), 15000, 'recording project.json')
      const persisted = JSON.parse(readFileSync(projectJson, 'utf8'))
      const audioTrack = persisted.tracks.find((t) => t.kind === 'audio')
      const clip = audioTrack?.clips?.[0]
      assert.ok(audioTrack && clip, 'saved project should contain audio track and recorded clip')
      assert.equal(clip.name, '录音')
      assert.equal(audioTrack.inputDeviceId, 'windows-wasapi-loopback')
      const mediaFile = join(env.project, 'media', `${clip.mediaId}.wav`)
      assert.ok(existsSync(mediaFile), `recorded media wav should exist: ${mediaFile}`)
      const wav = analyzeWav(mediaFile)
      assert.ok(wav.durationSec > 1.2, `wav duration: ${wav.durationSec}`)
      assert.ok(wav.peak > 0.02, `wav peak: ${wav.peak}`)
      assert.ok(wav.rms > 0.005, `wav rms: ${wav.rms}`)

      assert.deepEqual(runtimeErrors(mondo), [])
    })
  },
)

test(
  '多轨录音：两条音频轨同时 WASAPI 回环采集、监听提示、停止生成两片段并保存 WAV',
  { skip: process.platform !== 'win32' },
  async () => {
    await withMondo(async (mondo, env) => {
      const { page, app } = mondo
      const addAudioBtn = page.locator('button[data-command-id="multitrack:addAudio"]')
      await addAudioBtn.click()
      await addAudioBtn.click()
      await page.waitForFunction(
        () => document.querySelectorAll('.track-input-select').length === 2,
        undefined,
        { timeout: 10000 },
      )
      const selects = page.locator('.track-input-select')
      for (let i = 0; i < 2; i++) {
        const select = selects.nth(i)
        assert.equal(await select.locator('option[value="windows-wasapi-loopback"]').count(), 1)
        await select.selectOption('windows-wasapi-loopback')
      }

      // R0-BJ 输入监听：默认关闭；开启有耳机/防啸叫提示；关闭有通知
      const monitorBtn = page.locator('[data-input-monitor]')
      assert.equal(await monitorBtn.getAttribute('data-input-monitor'), 'off')
      await monitorBtn.click()
      assert.equal(await monitorBtn.getAttribute('data-input-monitor'), 'on')
      const monitorWarning = page.locator(
        '[data-notification-host] [data-notification-kind="warning"]',
        { hasText: '输入监听已开启' },
      )
      await monitorWarning.waitFor({ timeout: 5000 })
      assert.match(await monitorWarning.innerText(), /耳机/)
      await monitorBtn.click()
      assert.equal(await monitorBtn.getAttribute('data-input-monitor'), 'off')

      // R0-BJ 多轨预备：两条音频轨可同时 R，不再互相取消
      const armButtons = page.locator('.mini-btn.r')
      await armButtons.nth(0).click()
      await armButtons.nth(1).click()
      assert.equal(await page.locator('.mini-btn.r.active').count(), 2)

      await page.locator('.transport-btn.rec').click()
      await page.waitForSelector('[data-recording-indicator]', { timeout: 10000 })
      await page.waitForFunction(
        () => document.querySelectorAll('[data-recording-preview]').length === 2,
        undefined,
        { timeout: 10000 },
      )
      await page.waitForTimeout(650)
      const blocksAtStart = await page
        .locator('[data-recording-preview]')
        .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-recording-blocks'))))
      assert.equal(blocksAtStart.length, 2)
      for (const blocks of blocksAtStart) {
        assert.ok(
          blocks >= 1 && blocks <= 4,
          `each armed track should commit 1-4 block previews around 650ms, got ${blocksAtStart}`,
        )
      }
      const redState = await page.evaluate(() => ({
        headers: document.querySelectorAll('.track-header-v2.recording').length,
        lanes: document.querySelectorAll('.lane.recording-lane').length,
      }))
      assert.deepEqual(redState, { headers: 2, lanes: 2 })
      assert.match(await page.locator('.transport-rec-status').innerText(), /2 轨/)

      const tonePath = join(env.base, 'tone-440-multi.wav')
      writeToneWav(tonePath, { freq: 440, seconds: 1.5 })
      const player = playToneWindows(tonePath)
      assert.ok(player, 'Windows PowerShell tone player should spawn')
      await page.waitForTimeout(1750)
      const blocksLater = await page
        .locator('[data-recording-preview]')
        .evaluateAll((els) => els.map((el) => Number(el.getAttribute('data-recording-blocks'))))
      for (let i = 0; i < 2; i++) {
        const delta = blocksLater[i] - blocksAtStart[i]
        assert.ok(
          delta >= 4 && delta <= 10,
          `track ${i} should add 4-10 block previews during 1.75s: ${blocksAtStart[i]} -> ${blocksLater[i]}`,
        )
      }

      await page.locator('.transport-btn.rec').click()
      await page.waitForFunction(
        () => document.querySelector('.transport-btn.rec')?.classList.contains('on') === false,
        undefined,
        { timeout: 15000 },
      )
      try {
        player.kill()
      } catch {
        /* ignore */
      }
      await page.waitForFunction(
        () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 2,
        undefined,
        { timeout: 15000 },
      )
      assert.equal(await page.locator('[data-recording-preview]').count(), 0)

      // 两条轨录音在同一事务：一次 Ctrl+Z 同时移除两个录音片段，Ctrl+Y 恢复
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+z')
      await page.waitForFunction(
        () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 0,
        undefined,
        { timeout: 5000 },
      )
      await page.keyboard.press('Control+y')
      await page.waitForFunction(
        () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 2,
        undefined,
        { timeout: 5000 },
      )

      await app.evaluate(
        ({ dialog }, dir) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
        },
        env.project,
      )
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+s')
      const projectJson = join(env.project, 'project.json')
      await waitFor(() => jsonReady(projectJson), 15000, 'multi recording project.json')
      const persisted = JSON.parse(readFileSync(projectJson, 'utf8'))
      const audioTracks = persisted.tracks.filter((t) => t.kind === 'audio')
      assert.equal(audioTracks.length, 2)
      for (const track of audioTracks) {
        assert.equal(track.inputDeviceId, 'windows-wasapi-loopback')
        const clip = track.clips?.[0]
        assert.ok(clip, 'each armed audio track should have a recorded clip')
        assert.equal(clip.name, '录音')
        const mediaFile = join(env.project, 'media', `${clip.mediaId}.wav`)
        assert.ok(existsSync(mediaFile), `recorded media wav should exist: ${mediaFile}`)
        const wav = analyzeWav(mediaFile)
        assert.ok(wav.durationSec > 1.2, `wav duration: ${wav.durationSec}`)
        assert.ok(wav.peak > 0.02, `wav peak: ${wav.peak}`)
        assert.ok(wav.rms > 0.005, `wav rms: ${wav.rms}`)
      }

      assert.deepEqual(runtimeErrors(mondo), [])
    })
  },
)
