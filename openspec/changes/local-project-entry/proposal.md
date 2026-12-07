# Proposal

## Why
当前客户端能加载模型，但用户需要在指定目录内创建并重新打开整套项目。

## What Changes
增加工作目录选择、新建项目和打开项目三个入口，先交付独立中文 HTML 预览，确认后再接入 Windows 客户端。

## Capabilities
### New Capabilities
- `local-project-entry`：在本地建立命名项目，按项目目录重新打开。
### Modified Capabilities
无。

## Impact
影响后续 Electron 文件菜单、系统目录选择器和本地项目服务。模型原地修改、场景刷新与跨软件导出有各自的验收流程。


