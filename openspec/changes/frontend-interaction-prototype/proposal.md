# Proposal

## Why

先用可操作的街角样例验证选区、部件编辑和实例摆放，再确定后续项目服务与 Agent 所需的接口。

## What Changes

- 制作Windows 桌面工作台，覆盖创建道具、修改部件与摆放实例。
- 用内置路灯样例验证当前实例与源资产的修改范围，并支持撤销。
- 提供可收起的 AI 对话入口，用于评审布局。

## Capabilities

### New Capabilities

- `workbench-interaction`：工作区导航、场景选区、部件编辑、实例摆放与会话内编辑。

### Modified Capabilities

无。

## Impact

新增采用 Electron、React、TypeScript 和 Three.js 的 Windows 客户端原型。原型使用内存数据，启动时预置路灯。GLB 导出留待后续。项目服务、持久化、Pi 和 MCP 留到后续阶段。

工作区提供模型制作和场景搭建两个页面，用共享资产库衔接。
