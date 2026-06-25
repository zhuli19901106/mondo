# 实施计划

- [x] 1. bufferOps.ts（slice / deleteRange / copyRange / pasteAtOffset 纯函数）
  - _需求：需求 5_

- [x] 2. drawWaveform.ts（drawMonoWaveform / drawDbGrid）
  - _需求：需求 2_

- [x] 3. projectStore：selection / editorTool / viewport / clipboard 字段 + 动作
  - _需求：需求 4、5、6、9_

- [x] 4. AudioEngine.playRange / setListenerOnEnded
  - _需求：需求 6_

- [x] 5. MiniMap.tsx + TimeRuler.tsx + InfoPanel.tsx
  - _需求：需求 3、7_

- [x] 6. Waveform.tsx（pointer events + 工具模式）
  - _需求：需求 2、4_

- [x] 7. DetailView.tsx 重写（header + toolbar + 布局 + 快捷键）
  - _需求：需求 1、4、7_

- [x] 8. TrackLane ClipBlock 增加 selection band
  - _需求：需求 8_

- [x] 9. 样式重构（清理旧 detail-view rules）
  - _需求：需求 1_

- [x] 10. 卸载 wavesurfer.js + 删除 wavEncoder.ts
  - _需求：需求 1_

- [x] 11. 验证：typecheck + build + dev 烟雾（5 类编辑动作 + undo/redo）
  - _需求：所有_
