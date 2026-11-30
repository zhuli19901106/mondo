# Mondo Skills

技能是给助手的**结构化上下文**，不是工具。加载后，`SKILL.md` 的正文会追加到助手系统提示里；工具调用仍然走原有工具。

## 目录

```
skills/
  audio_master/
    SKILL.md
```

用户技能放在：

```
~/.mondo/skills/<skill-id>/SKILL.md
```

应用启动后，助手「技能」浮层会列出 `~/.mondo/skills` 下的技能。点选即加载，再次点「卸载」清除。

## Frontmatter

```md
---
name: audio_master
description: 一句话说明这个技能覆盖什么
summary: 可选，短标签
---
```

正文建议控制在 150–250 行以内：先给系统地图和决策表，再给关键规则；不要把整本手册塞进去。

## 当前技能

- `audio_master`：Mondo 全流程与音频处理总纲。包含任务分层、系统地图、标准流程、增益/EQ/压缩/声场基线、工具调用规则、前端对应关系和常见问题诊断。

仓库里的 `skills/audio_master/SKILL.md` 是源文件；复制到 `~/.mondo/skills/audio_master/SKILL.md` 后即可在应用里加载。
