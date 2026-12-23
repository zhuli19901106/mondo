# 能力清单（自动生成）

> 本文件由 `node scripts/audit-capabilities.mjs` 从 `commandBus` 与 `MONDO_TOOLS` 实时注册结果生成。
> 请勿手改本表的命令清单；修改命令注册后重新运行生成器。状态/验收/缺陷见 `feature-matrix.md` 与 `defects.md`。

## 统计

- 已注册命令：198
- 运行期统一能力（capabilityRuntime）：227（命令 198 + AI 工具 29）
- CMD 常量：189；未注册（允许清单外）：0
- 命令分类：15
- AI 工具：29

## 已注册命令（按分类）

### 助手（`assistant`，3）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `assistant:clear` | 清空助手对话 | 清空助手对话 | — | 是 | disabled | `command:assistant:clear` |
| `assistant:settings` | 模型 API 设置… | 模型 API 设置… | — | 是 | disabled | `command:assistant:settings` |
| `assistant:toggle` | 打开 / 收起 AI 助手 | 打开 / 收起 AI 助手 | Ctrl+Shift+A | 是 | disabled | `command:assistant:toggle` |

### 片段（`clip`，21）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `clip:color` | 片段颜色… | Clip Color... | — | 否 | disabled | `command:clip:color` |
| `clip:createSampler` | 从片段创建采样乐器… | 从片段创建采样乐器… | — | 否 | disabled | `command:clip:createSampler` |
| `clip:editSource` | 编辑源文件 | Edit Source Clip | — | 否 | disabled | `command:clip:editSource` |
| `clip:gain` | 片段增益… | Clip Gain... | — | 否 | disabled | `command:clip:gain` |
| `clip:group` | 成组 | Group Clips | — | 否 | disabled | `command:clip:group` |
| `clip:lock` | 锁定片段 | Lock Clip | — | 否 | disabled | `command:clip:lock` |
| `clip:nudgeDown` | 向下微移 | 向下微移 | Alt+ArrowDown | 否 | disabled | `command:clip:nudgeDown` |
| `clip:nudgeLeft` | 向左微移 | 向左微移 | Alt+, | 否 | disabled | `command:clip:nudgeLeft` |
| `clip:nudgeRight` | 向右微移 | 向右微移 | Alt+. | 否 | disabled | `command:clip:nudgeRight` |
| `clip:nudgeUp` | 向上微移 | 向上微移 | Alt+ArrowUp | 否 | disabled | `command:clip:nudgeUp` |
| `clip:processAudio` | 处理片段… | Process Clip... | — | 否 | disabled | `command:clip:processAudio` |
| `clip:properties` | 片段属性… | Clip Properties... | — | 否 | disabled | `command:clip:properties` |
| `clip:rename` | 重命名片段… | Rename Clip... | — | 否 | disabled | `command:clip:rename` |
| `clip:renderMidiToAudio` | 把 MIDI 片段转为音频 | 把 MIDI 片段转为音频 | — | 否 | disabled | `command:clip:renderMidiToAudio` |
| `clip:snapToZero` | 吸附到过零点 | Snap to Zero Crossings | — | 否 | disabled | `command:clip:snapToZero` |
| `clip:splitAllAtPlayhead` | 在播放头分割所有片段 | 在播放头分割所有片段 | Ctrl+Alt+Shift+K | 否 | disabled | `command:clip:splitAllAtPlayhead` |
| `clip:splitAtPlayhead` | 在播放头处分割 | Split at Playhead | Ctrl+K / Ctrl+B | 否 | disabled | `command:clip:splitAtPlayhead` |
| `clip:splitAtSelection` | 在选区边缘分割 | Split at Selection Edges | — | 否 | disabled | `command:clip:splitAtSelection` |
| `clip:timeStretch` | 变速变调… | Time Stretch / Pitch Shift... | — | 否 | disabled | `command:clip:timeStretch` |
| `clip:ungroup` | 取消成组 | Ungroup Clips | — | 否 | disabled | `command:clip:ungroup` |
| `clip:unlock` | 解锁片段 | Unlock Clip | — | 否 | disabled | `command:clip:unlock` |

### 编辑（`edit`，14）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `edit:commandPalette` | 命令面板… | Command Palette... | Ctrl+Shift+P | 是 | disabled | `help/command-palette` |
| `edit:copy` | 复制 | Copy | Ctrl+C | 否 | disabled | `command:edit:copy` |
| `edit:cut` | 剪切 | Cut | Ctrl+X | 否 | disabled | `command:edit:cut` |
| `edit:delete` | 删除 | Delete | Delete | 否 | disabled | `command:edit:delete` |
| `edit:deselect` | 取消选择 | Deselect | Escape | 否 | disabled | `command:edit:deselect` |
| `edit:duplicate` | 创建副本 | Duplicate | Ctrl+D | 否 | disabled | `command:edit:duplicate` |
| `edit:exportTransactionHistory` | 导出操作记录… | Export Transaction History... | — | 是 | disabled | `help/transaction-history` |
| `edit:paste` | 粘贴 | Paste | Ctrl+V | 否 | disabled | `command:edit:paste` |
| `edit:preferences` | 首选项… | Preferences... | — | 是 | disabled | `command:edit:preferences` |
| `edit:redo` | 重做 | Redo | Ctrl+Y / Ctrl+Shift+Z | 否 | disabled | `command:edit:redo` |
| `edit:repeatLast` | 重复上次命令 | Repeat Last Command | Ctrl+R | 否 | disabled | `command:edit:repeatLast` |
| `edit:selectAll` | 全选 | Select All | Ctrl+A | 否 | disabled | `command:edit:selectAll` |
| `edit:transactionHistory` | 操作记录… | Transaction History... | — | 是 | disabled | `help/transaction-history` |
| `edit:undo` | 撤销 | Undo | Ctrl+Z | 否 | disabled | `command:edit:undo` |

### 效果（`effects`，22）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `effects:addAutoPan` | Add Auto-Pan | Add Auto-Pan | — | 否 | disabled | `command:effects:addAutoPan` |
| `effects:addChorus` | Add Chorus | Add Chorus | — | 否 | disabled | `command:effects:addChorus` |
| `effects:addCompressor` | 添加压缩 | Add Compressor | — | 否 | disabled | `command:effects:addCompressor` |
| `effects:addDelay` | Add Delay | Add Delay | — | 否 | disabled | `command:effects:addDelay` |
| `effects:addDistortion` | Add Distortion | Add Distortion | — | 否 | disabled | `command:effects:addDistortion` |
| `effects:addEq` | 添加均衡 | Add EQ | — | 否 | disabled | `command:effects:addEq` |
| `effects:addFilter` | Add Filter | Add Filter | — | 否 | disabled | `command:effects:addFilter` |
| `effects:addFlanger` | Add Flanger | Add Flanger | — | 否 | disabled | `command:effects:addFlanger` |
| `effects:addGain` | 添加增益 | Add Gain | — | 否 | disabled | `command:effects:addGain` |
| `effects:addInvertPhase` | 添加反相 | Add Invert Phase | — | 否 | disabled | `command:effects:addInvertPhase` |
| `effects:addLimiter` | Add Limiter | Add Limiter | — | 否 | disabled | `command:effects:addLimiter` |
| `effects:addMultiband` | Add Multiband | Add Multiband | — | 否 | disabled | `command:effects:addMultiband` |
| `effects:addNoiseGate` | Add Noise Gate | Add Noise Gate | — | 否 | disabled | `command:effects:addNoiseGate` |
| `effects:addPan` | 添加声像 | Add Pan | — | 否 | disabled | `command:effects:addPan` |
| `effects:addPhaser` | Add Phaser | Add Phaser | — | 否 | disabled | `command:effects:addPhaser` |
| `effects:addReverb` | Add Reverb | Add Reverb | — | 否 | disabled | `command:effects:addReverb` |
| `effects:addTremolo` | Add Tremolo | Add Tremolo | — | 否 | disabled | `command:effects:addTremolo` |
| `effects:analyzeMix` | 分析混音… | 分析混音… | — | 是 | disabled | `command:effects:analyzeMix` |
| `effects:bypassAll` | 全部旁通 | Bypass All | — | 否 | disabled | `command:effects:bypassAll` |
| `effects:copyChainToAllTracks` | Copy Effects to All Tracks | Copy Effects to All Tracks | — | 否 | disabled | `command:effects:copyChainToAllTracks` |
| `effects:removeAll` | 全部移除 | Remove All | — | 否 | disabled | `command:effects:removeAll` |
| `effects:toggleRack` | 显示 / 隐藏效果器架 | Toggle Effect Rack | — | 是 | disabled | `command:effects:toggleRack` |

### 文件（`file`，25）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `file:batchProcess` | 批量处理音频… | Batch Process Audio... | — | 是 | disabled | `command:file:batchProcess` |
| `file:bounceMp3` | 导出整曲 MP3… | Bounce to MP3... | — | 是 | disabled | `command:file:bounceMp3` |
| `file:bounceWav` | 导出整曲 WAV… | Bounce to WAV... | Ctrl+Shift+M | 是 | disabled | `command:file:bounceWav` |
| `file:clearRecent` | 清空最近 | 清空最近 | — | 是 | disabled | `command:file:clearRecent` |
| `file:close` | 关闭 | Close | — | 是 | disabled | `command:file:close` |
| `file:exit` | 退出 | Exit | — | 是 | disabled | `command:file:exit` |
| `file:exportAudio` | 导出音频… | Export Audio... | — | 否 | disabled | `command:file:exportAudio` |
| `file:exportMidiSmf` | 导出 MIDI… | Export MIDI as SMF... | — | 否 | disabled | `command:file:exportMidiSmf` |
| `file:exportMusicXml` | 导出 MusicXML… | Export as MusicXML... | — | 否 | disabled | `command:file:exportMusicXml` |
| `file:exportSelectionWav` | 导出选区为 WAV… | Export Selection as WAV... | — | 否 | disabled | `command:file:exportSelectionWav` |
| `file:exportVideo` | Export Video MP4... | Export Video MP4... | — | 否 | disabled | `guide/video-editing` |
| `file:importAudio` | 导入音频… | Import Audio File... | — | 是 | disabled | `command:file:importAudio` |
| `file:importImage` | Import Image... | Import Image... | — | 是 | disabled | `guide/video-editing` |
| `file:importMidi` | 导入 MIDI… | Import MIDI... | — | 是 | disabled | `command:file:importMidi` |
| `file:importMusicXml` | 导入 MusicXML… | Import MusicXML... | — | 是 | disabled | `command:file:importMusicXml` |
| `file:importVideo` | Import Video... | Import Video... | — | 是 | disabled | `guide/video-editing` |
| `file:new` | 新建 | New | Ctrl+N | 是 | disabled | `command:file:new` |
| `file:open` | 打开… | Open... | Ctrl+O | 是 | disabled | `command:file:open` |
| `file:openPath` | 打开路径 | Open Path | — | 是 | disabled | `command:file:openPath` |
| `file:openRecent` | 最近打开 | Open Recent | — | 是 | disabled | `command:file:openRecent` |
| `file:projectSettings` | 工程设置… | Project Settings... | — | 是 | disabled | `command:file:projectSettings` |
| `file:relinkMissingMedia` | 重新链接缺失媒体… | Relink Missing Media... | — | 否 | disabled | `command:file:relinkMissingMedia` |
| `file:revert` | 恢复到已保存版本 | Revert | — | 否 | disabled | `command:file:revert` |
| `file:save` | 保存 | Save | Ctrl+S | 是 | disabled | `command:file:save` |
| `file:saveAs` | 另存为… | Save As... | Ctrl+Shift+S | 是 | disabled | `command:file:saveAs` |

### 帮助（`help`，5）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `help:about` | 关于 Mondo | About Mondo | — | 是 | disabled | `command:help:about` |
| `help:documentation` | 文档 | Documentation | — | 是 | disabled | `command:help:documentation` |
| `help:openLogs` | 打开日志目录 | Open Logs Folder | — | 是 | disabled | `command:help:openLogs` |
| `help:openUserData` | Open Mondo Home Folder | Open Mondo Home Folder | — | 是 | disabled | `command:help:openUserData` |
| `help:shortcuts` | 快捷键 | Shortcuts | — | 是 | disabled | `command:help:shortcuts` |

### 循环素材（`loops`，3）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `loops:dropToArrange` | 把循环放入编排区 | Drop Loop to Arrange | — | 是 | disabled | `command:loops:dropToArrange` |
| `loops:importAudio` | 导入音频循环 | Import Audio Loop | — | 是 | disabled | `command:loops:importAudio` |
| `loops:importMidi` | 导入 MIDI 循环 | Import MIDI Loop | — | 是 | disabled | `command:loops:importMidi` |

### 节拍器（`metronome`，11）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `metronome:editPattern` | 编辑节拍器模式… | 编辑节拍器模式… | — | 是 | disabled | `command:metronome:editPattern` |
| `metronome:sound:africa1` | 非洲 1 | 非洲 1 | — | 是 | disabled | `command:metronome:sound:africa1` |
| `metronome:sound:africa2` | 非洲 2 | 非洲 2 | — | 是 | disabled | `command:metronome:sound:africa2` |
| `metronome:sound:beep` | 哔哔声 | 哔哔声 | — | 是 | disabled | `command:metronome:sound:beep` |
| `metronome:sound:handdrum` | 手鼓 | 手鼓 | — | 是 | disabled | `command:metronome:sound:handdrum` |
| `metronome:sound:latin1` | 拉丁 1 | 拉丁 1 | — | 是 | disabled | `command:metronome:sound:latin1` |
| `metronome:sound:latin2` | 拉丁 2 | 拉丁 2 | — | 是 | disabled | `command:metronome:sound:latin2` |
| `metronome:sound:latin3` | 拉丁 3 | 拉丁 3 | — | 是 | disabled | `command:metronome:sound:latin3` |
| `metronome:sound:rim` | 镜鼓声 | 镜鼓声 | — | 是 | disabled | `command:metronome:sound:rim` |
| `metronome:sound:snare` | 小鼓 | 小鼓 | — | 是 | disabled | `command:metronome:sound:snare` |
| `metronome:sound:woodblock` | 根管声 | 根管声 | — | 是 | disabled | `command:metronome:sound:woodblock` |

### 多轨（`multitrack`，12）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `multitrack:addAudio` | 新增音频轨 | Add Audio Track | — | 是 | disabled | `command:multitrack:addAudio` |
| `multitrack:addMidi` | 新增 MIDI 轨 | Add MIDI Track | — | 是 | disabled | `command:multitrack:addMidi` |
| `multitrack:arm` | 录音预备 | Arm for Recording | — | 否 | disabled | `command:multitrack:arm` |
| `multitrack:color` | 轨道颜色… | Track Color... | — | 否 | disabled | `command:multitrack:color` |
| `multitrack:delete` | 删除轨道 | Delete Track | — | 否 | disabled | `command:multitrack:delete` |
| `multitrack:duplicateTrack` | 复制轨道 | Duplicate Track | — | 否 | disabled | `command:multitrack:duplicateTrack` |
| `multitrack:metronome` | 节拍器 | 节拍器 | — | 是 | disabled | `command:multitrack:metronome` |
| `multitrack:muteAll` | 全部静音 | Mute All Tracks | — | 否 | disabled | `command:multitrack:muteAll` |
| `multitrack:rename` | 重命名轨道… | Rename Track... | — | 否 | disabled | `command:multitrack:rename` |
| `multitrack:setInstrument` | 选择音色 | Set Instrument | — | 是 | disabled | `command:multitrack:setInstrument` |
| `multitrack:unmuteAll` | 全部取消静音 | Unmute All | — | 否 | disabled | `command:multitrack:unmuteAll` |
| `multitrack:unsoloAll` | 取消全部独奏 | Unsolo All | — | 否 | disabled | `command:multitrack:unsoloAll` |

### 钢琴卷帘（`pianoRoll`，12）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `pianoRoll:copy` | 复制音符 | Copy Notes | CmdOrCtrl+C | 否 | disabled | `command:pianoRoll:copy` |
| `pianoRoll:delete` | 删除音符 | Delete Notes | Delete | 否 | disabled | `command:pianoRoll:delete` |
| `pianoRoll:paste` | 粘贴音符 | Paste Notes | CmdOrCtrl+V | 否 | disabled | `command:pianoRoll:paste` |
| `pianoRoll:quantizeBar` | 量化 · 小节 | Quantize · Bar | — | 否 | disabled | `command:pianoRoll:quantizeBar` |
| `pianoRoll:quantizeBeat` | 量化 · 拍 | Quantize · Beat | Q | 否 | disabled | `command:pianoRoll:quantizeBeat` |
| `pianoRoll:quantizeHalf` | 量化 · 1/2 拍 | Quantize · 1/2 | — | 否 | disabled | `command:pianoRoll:quantizeHalf` |
| `pianoRoll:quantizeSixteenth` | 量化 · 1/16 拍 | Quantize · 1/16 | Shift+Q | 否 | disabled | `command:pianoRoll:quantizeSixteenth` |
| `pianoRoll:scaleHighlight` | 音阶高亮 | Scale Highlight | Shift+H | 是 | disabled | `command:pianoRoll:scaleHighlight` |
| `pianoRoll:selectAll` | 全选音符 | Select All Notes | CmdOrCtrl+A | 否 | disabled | `command:pianoRoll:selectAll` |
| `pianoRoll:toolDraw` | 钢琴卷帘 · 绘制 | Piano Roll · Draw | — | 是 | disabled | `command:pianoRoll:toolDraw` |
| `pianoRoll:toolErase` | 钢琴卷帘 · 擦除 | Piano Roll · Erase | — | 是 | disabled | `command:pianoRoll:toolErase` |
| `pianoRoll:toolSelect` | 钢琴卷帘 · 选择 | Piano Roll · Select | — | 是 | disabled | `command:pianoRoll:toolSelect` |

### 混响总线（`reverbBus`，1）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `reverbBus:toggle` | 开关混响总线 | Toggle Reverb Bus | — | 是 | disabled | `command:reverbBus:toggle` |

### 传输（`transport`，25）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `transport:goEnd` | 跳到结尾 | 跳到结尾 | End | 是 | disabled | `command:transport:goEnd` |
| `transport:goStart` | 回到开头 | 回到开头 | Home | 是 | disabled | `command:transport:goStart` |
| `transport:nextEdge` | 下一个片段边缘 | 下一个片段边缘 | Ctrl+ArrowRight | 是 | disabled | `command:transport:nextEdge` |
| `transport:playPause` | 播放 / 暂停 | 播放 / 暂停 | Space | 是 | disabled | `command:transport:playPause` |
| `transport:prevEdge` | 上一个片段边缘 | 上一个片段边缘 | Ctrl+ArrowLeft | 是 | disabled | `command:transport:prevEdge` |
| `transport:setKey-A-major` | A Major | A Major | — | 是 | disabled | `command:transport:setKey-A-major` |
| `transport:setKey-A-minor` | A Minor | A Minor | — | 是 | disabled | `command:transport:setKey-A-minor` |
| `transport:setKey-B-major` | B Major | B Major | — | 是 | disabled | `command:transport:setKey-B-major` |
| `transport:setKey-B-minor` | B Minor | B Minor | — | 是 | disabled | `command:transport:setKey-B-minor` |
| `transport:setKey-C-major` | C Major | C Major | — | 是 | disabled | `command:transport:setKey-C-major` |
| `transport:setKey-D-major` | D Major | D Major | — | 是 | disabled | `command:transport:setKey-D-major` |
| `transport:setKey-D-minor` | D Minor | D Minor | — | 是 | disabled | `command:transport:setKey-D-minor` |
| `transport:setKey-E-major` | E Major | E Major | — | 是 | disabled | `command:transport:setKey-E-major` |
| `transport:setKey-E-minor` | E Minor | E Minor | — | 是 | disabled | `command:transport:setKey-E-minor` |
| `transport:setKey-F#-major` | F# Major | F# Major | — | 是 | disabled | `command:transport:setKey-F#-major` |
| `transport:setKey-G-major` | G Major | G Major | — | 是 | disabled | `command:transport:setKey-G-major` |
| `transport:setKey-G-minor` | G Minor | G Minor | — | 是 | disabled | `command:transport:setKey-G-minor` |
| `transport:setTempo` | 设置速度 | Set Tempo | — | 是 | disabled | `command:transport:setTempo` |
| `transport:setTimeSig-3/4` | 3/4 | 3/4 | — | 是 | disabled | `command:transport:setTimeSig-3/4` |
| `transport:setTimeSig-4/4` | 4/4 | 4/4 | — | 是 | disabled | `command:transport:setTimeSig-4/4` |
| `transport:setTimeSig-6/8` | 6/8 | 6/8 | — | 是 | disabled | `command:transport:setTimeSig-6/8` |
| `transport:setTimeSig-7/8` | 7/8 | 7/8 | — | 是 | disabled | `command:transport:setTimeSig-7/8` |
| `transport:stop` | 停止 | 停止 | — | 是 | disabled | `command:transport:stop` |
| `transport:toggleMetronome` | 开关节拍器 | Toggle Metronome | Shift+M | 是 | disabled | `command:transport:toggleMetronome` |
| `transport:toggleMetronomeMute` | 静音节拍器 | 静音节拍器 | M | 否 | disabled | `command:transport:toggleMetronomeMute` |

### video（`video`，20）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `video:addBeatMarker` | Video · Add Beat Marker at Playhead | Video · Add Beat Marker at Playhead | — | 是 | disabled | `guide/video-editing` |
| `video:addKeyframe` | Video · Add Opacity Keyframe at Playhead | Video · Add Opacity Keyframe at Playhead | — | 否 | disabled | `guide/video-editing` |
| `video:addSubtitleTrack` | Video · Add Subtitle Track | Video · Add Subtitle Track | — | 是 | disabled | `guide/video-editing` |
| `video:addTextClip` | Video · Add Text Clip at Playhead | Video · Add Text Clip at Playhead | — | 是 | disabled | `guide/video-editing` |
| `video:addTrack` | Video · Add Video Track | Video · Add Video Track | — | 是 | disabled | `guide/video-editing` |
| `video:applyDucking` | Video · Apply Ducking to Extracted Audio | Video · Apply Ducking to Extracted Audio | — | 否 | disabled | `guide/video-editing` |
| `video:copySelected` | Video · Copy Selected Clips | Video · Copy Selected Clips | — | 否 | disabled | `guide/video-editing` |
| `video:deleteSelected` | Video · Delete Selected Clips | Video · Delete Selected Clips | — | 否 | disabled | `guide/video-editing` |
| `video:duplicateSelected` | Video · Duplicate Selected Clips | Video · Duplicate Selected Clips | — | 否 | disabled | `guide/video-editing` |
| `video:exportSubtitleSrt` | Video · Export Subtitles as SRT | Video · Export Subtitles as SRT | — | 否 | disabled | `guide/video-editing` |
| `video:exportSubtitleVtt` | Video · Export Subtitles as WebVTT | Video · Export Subtitles as WebVTT | — | 否 | disabled | `guide/video-editing` |
| `video:extractAudio` | Video · Extract Embedded Audio | Video · Extract Embedded Audio | — | 否 | disabled | `guide/video-editing` |
| `video:importSubtitle` | Video · Import SRT/VTT Subtitle | Video · Import SRT/VTT Subtitle | — | 是 | disabled | `guide/video-editing` |
| `video:pasteAtPlayhead` | Video · Paste Clips at Playhead | Video · Paste Clips at Playhead | — | 否 | disabled | `guide/video-editing` |
| `video:removeKeyframe` | Video · Remove Nearest Opacity Keyframe | Video · Remove Nearest Opacity Keyframe | — | 否 | disabled | `guide/video-editing` |
| `video:resetTransform` | Video · Reset Selected Clip Transform | Video · Reset Selected Clip Transform | — | 否 | disabled | `guide/video-editing` |
| `video:rippleDeleteSelected` | Video · Ripple Delete Selected Clips | Video · Ripple Delete Selected Clips | — | 否 | disabled | `guide/video-editing` |
| `video:splitAtPlayhead` | Video · Split at Playhead | Video · Split at Playhead | — | 否 | disabled | `guide/video-editing` |
| `video:toggleDucking` | Video · Toggle Audio Ducking | Video · Toggle Audio Ducking | — | 否 | disabled | `guide/video-editing` |
| `video:toggleSnap` | Video · Toggle Timeline Snap | Video · Toggle Timeline Snap | — | 是 | disabled | `guide/video-editing` |

### 视图（`view`，20）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `view:showHeaderDetails` | 轨道头详情 | Track Header Details | — | 是 | disabled | `command:view:showHeaderDetails` |
| `view:showLevelMeters` | 电平表 | Level Meters | — | 是 | disabled | `command:view:showLevelMeters` |
| `view:showMediaBrowser` | 媒体浏览器 | Media Browser | — | 是 | disabled | `command:view:showMediaBrowser` |
| `view:showMiniMap` | 全局缩略图 | Mini-map | — | 是 | disabled | `command:view:showMiniMap` |
| `view:showTimeRuler` | 时间标尺 | Time Ruler | — | 是 | disabled | `command:view:showTimeRuler` |
| `view:snapClipEdges` | 吸附到片段边缘 | Snap to Clip Edges | Shift+E | 是 | disabled | `command:view:snapClipEdges` |
| `view:snapGrid` | 吸附到网格 | Snap to Grid | Shift+G | 是 | disabled | `command:view:snapGrid` |
| `view:snapPlayhead` | 吸附到播放头 | Snap to Playhead | Shift+P | 是 | disabled | `command:view:snapPlayhead` |
| `view:switchArrange` | 视图 · 编排 | View · Arrange | — | 是 | disabled | `command:view:switchArrange` |
| `view:switchDetail` | 视图 · 编辑器 | View · Detail | — | 是 | disabled | `command:view:switchDetail` |
| `view:switchPerformance` | 视图 · 演奏台 | View · Performance | — | 是 | disabled | `command:view:switchPerformance` |
| `view:switchScore` | 视图 · 乐谱 | View · Score | — | 是 | disabled | `command:view:switchScore` |
| `view:switchVideo` | View · Video | View · Video | — | 是 | disabled | `guide/video-editing` |
| `view:trackHeightL` | 大 | Large | — | 是 | disabled | `command:view:trackHeightL` |
| `view:trackHeightM` | 中 | Medium | — | 是 | disabled | `command:view:trackHeightM` |
| `view:trackHeightS` | 小 | Small | — | 是 | disabled | `command:view:trackHeightS` |
| `view:zoomFit` | 缩放到全曲 | Zoom to Fit | Ctrl+0 | 是 | disabled | `command:view:zoomFit` |
| `view:zoomIn` | 放大 | Zoom In | = / Ctrl+= | 是 | disabled | `command:view:zoomIn` |
| `view:zoomOut` | 缩小 | Zoom Out | - / Ctrl+- | 是 | disabled | `command:view:zoomOut` |
| `view:zoomSelection` | 缩放到选区 | Zoom to Selection | Ctrl+Shift+0 | 否 | disabled | `command:view:zoomSelection` |

### 窗口（`window`，4）

| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |
|---|---|---|---|---|---|---|
| `window:close` | 关闭窗口 | Close Window | — | 是 | disabled | `command:window:close` |
| `window:devtools` | 开发者工具 | Toggle DevTools | — | 是 | disabled | `command:window:devtools` |
| `window:fullscreen` | 全屏 | Toggle Full Screen | — | 是 | disabled | `command:window:fullscreen` |
| `window:new` | 新建工程窗口 | New Project Window | — | 是 | disabled | `command:window:new` |

## AI 工具（MONDO_TOOLS + toolCatalog）

> AI 工具运行期仍由 MONDO_TOOLS 执行注册；R0-AI 起能力元数据与预览策略统一由 `toolRegistry` 单源提供，`toolCatalog` 派生目录，帮助 > 文档能力目录与审计统一读取；R7 再迁移到 CapabilityRegistry 统一能力适配。

| name | 暴露 | 需预览 | 文档锚点 | 手动路径 | 描述 |
|---|---|---|---|---|---|
| `project_get_snapshot` | read | 否 | `help/ai-tools` | 只读：助手面板或命令面板查看当前工程摘要 | 读取当前 Mondo 工程快照：轨道、片段、播放头、节拍器、选择状态。修改工程前需要先确认 id 时调用。 |
| `project_update` | write-preview | 是 | `command:file:projectSettings` | 文件 > 工程设置…（名称/速度/拍号/调性） | 修改工程基本信息：名称、BPM、拍号、调号。 |
| `audio_import` | write-preview | 是 | `command:file:importAudio` | 文件 > 导入音频…（Ctrl+I） | 从绝对路径导入一个音频文件（wav/mp3 等），创建音频轨和片段。用于把采样素材带进工程。 |
| `musicxml_import` | write-preview | 是 | `command:file:importMusicXml` | 文件 > 导入 MusicXML… | 从绝对路径导入 MusicXML 乐谱（.xml / .musicxml / 压缩 .mxl）；先形成 ScoreDocument 并按谱面语义（连音/反复/力度/奏法/速度）实现，每个 part 建一条 MIDI 轨和片段。 |
| `sampler_create` | write-preview | 是 | `command:clip:createSampler` | 选中音频片段 > 片段 > 创建采样器 | 从一段音频片段或音频文件创建采样乐器 MIDI 轨。默认 rootNote=60；之后可以用 midi_create_clip 写旋律。 |
| `sampler_update` | write-preview | 是 | `command:clip:createSampler` | 轨道头采样器按钮 > 采样乐器编辑器 | 修改采样乐器的 root note、键区、ADSR、滤波和增益。 |
| `transport_seek` | transport | 否 | `help/ai-tools` | 时间标尺或播放头点击定位 | 把播放头移动到指定秒数。 |
| `transport_play` | transport | 否 | `command:transport:playPause` | 传输栏播放/暂停（Space） | 开始播放。 |
| `transport_pause` | transport | 否 | `command:transport:playPause` | 传输栏暂停 | 暂停播放。 |
| `transport_stop` | transport | 否 | `command:transport:stop` | 传输栏停止 | 停止播放。 |
| `track_add` | write-preview | 是 | `command:multitrack:addAudio` | 多轨 > 新增音频轨 / 新增 MIDI 轨 | 新建一条空轨道。kind=audio 为音频轨，kind=midi 为 MIDI 轨。 |
| `track_update` | write-preview | 是 | `help/ai-tools` | 轨道头右键菜单（重命名/静音/独奏/颜色） | 修改轨道属性：名称、增益、声像、静音、独奏、混响发送；也可设置内置合成器音色（sine/square/sawtooth/triangle/none）或开启/关闭 GM 鼓组模式 drumKit。 |
| `clip_update` | write-preview | 是 | `command:clip:rename` | 片段右键 > 重命名 / 属性 / 增益 / 颜色 | 修改片段：名称、开始时间、时长、增益、颜色、目标轨道。开始时间 / 轨道变化会走片段移动逻辑。 |
| `midi_create_clip` | write-preview | 是 | `help/ai-tools` | 演奏台录制 Take 或导入 MIDI/MusicXML 创建 MIDI 片段 | 创建 MIDI 片段。没有指定 trackId 时会自动新建 MIDI 轨道。notes 的 pitch 使用 MIDI 音高（60=中央 C），start_beat / duration_beats 以四分音符为一拍，相对于片段开头。 |
| `midi_get_notes` | read | 否 | `help/ai-tools` | 双击 MIDI 片段进入钢琴卷帘查看音符（只读） | 读取一个 MIDI 片段里的音符。 |
| `midi_set_notes` | write-preview | 是 | `help/ai-tools` | 钢琴卷帘绘制/移动/删除音符或替换 MIDI 片段音符 | 整体替换一个已有 MIDI 片段的音符（用于修改、发展、变奏已有片段）。notes 字段与 midi_create_clip 相同：pitch、start_beat、duration_beats、velocity，均相对片段开头。 |
| `clip_duplicate` | write-preview | 是 | `command:edit:duplicate` | 编辑 > 创建副本（Ctrl+D） | 复制一个已有片段（MIDI 音符 / 音频引用）到指定位置，用于重复段落。默认复制到同一轨并命名为「原名 副本」。 |
| `clip_delete` | write-preview | 是 | `command:edit:delete` | 编辑 > 删除（Delete） | 删除一个片段（轨道保留；可撤销，不删除磁盘媒体）。 |
| `track_delete` | write-preview | 是 | `command:multitrack:delete` | 轨道头右键 > 删除轨道 | 删除一条轨道及其所有片段（可撤销，不删除磁盘媒体）。 |
| `style_adapt` | write-preview | 是 | `help/ai-tools` | 编排工具栏 > 风格抽屉（风格改编） | 用内置规则引擎把一段旋律改编为 Jazz / Pop / Bossa / Funk 伴奏：保留源旋律不变，生成和弦轨（可关闭写入）、和弦伴奏、贝斯和 GM 鼓组轨，并写入工程。可传入 sourceClipId 或 sourceTrackId |
| `project_save` | io | 否 | `command:file:save` | 文件 > 保存（Ctrl+S） | 把当前工程保存到当前工程目录；若工程尚无目录，会弹出选择文件夹对话框。 |
| `render_midi_to_audio` | write-preview | 是 | `command:clip:renderMidiToAudio` | 片段右键或命令面板 > 把 MIDI 片段转为音频 | 把 MIDI 片段用当前音色、效果和发送渲染成音频片段，放到新建音频轨。 |
| `render_audio_preview` | read | 否 | `help/ai-tools` | 双击音频片段 > 编辑器波形预览/选区（只读） | 把当前工程离线渲染成一段 MP3 试听，返回 file:// 音频 URL。用户要求试听、播放成品或检查混音时调用。 |
| `analyze_mix` | read | 否 | `command:effects:analyzeMix` | 效果 > 混音分析（只读） | 离线渲染当前工程并计算可观测混音指标：峰值、RMS、峰均比、立体声相关性、DC、削波样本。评价响度/动态/混音时先调用它，不要凭感觉编数字。 |
| `analyze_track` | read | 否 | `help/ai-tools` | 混音分析/轨道电平查看单轨指标（只读） | 离线渲染单条轨道（含该轨效果和发送）并计算峰值/RMS/峰均比/立体声相关性。怀疑某条轨太响、太窄或削波时调用。 |
| `score_coach_report` | read | 否 | `command:view:switchScore` | 视图 > 乐谱（教练/练习报告，只读） | 只读分析 MIDI 片段并返回难度摘要与提案式读谱/练习建议（调性拼写、谱号/左右手双谱表、慢练小节与建议 BPM）。不修改工程；用户需在乐谱页“练习建议”面板中预览/接受/拒绝。 |
| `metronome_update` | write-preview | 是 | `command:transport:toggleMetronome` | 传输栏节拍器开关/设置（M 按钮与齿轮） | 修改节拍器：开关、音量、音色、每拍重音模式。pattern 使用 strong / weak / subdivision / none。 |
| `undo` | history | 否 | `command:edit:undo` | 编辑 > 撤销（Ctrl+Z） | 撤销上一步工程修改。 |
| `redo` | history | 否 | `command:edit:redo` | 编辑 > 重做（Ctrl+Y） | 重做上一步被撤销的工程修改。 |

## 快捷键重复审计

- `delete`：`edit:delete`、`pianoRoll:delete`

## 未注册常量 / 允许清单

- 动态前缀：`metronome:sound:` 由循环逐项注册（运行时为具体 sound id）；其余 CMD 常量应全部接入注册表。

