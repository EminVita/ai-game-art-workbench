---
name: workbench-mcp
description: 通过本地 MCP 接口操作「游戏美术资源工作台」项目、资产与场景（创建/打开项目、列举目录、无头检查 GLB、读取场景信息、启动工作台）。适用于外部 Agent/Harness 通过 Skill 接入运行中的工作台客户端。
---

# 游戏美术工作台 MCP 访问指南

本技能用于外部 Agent / Harness 通过本地 MCP 协议访问「游戏美术资源工作台」。本技能目录可整体复制到任意外部 Harness 的 skills 目录中独立使用（内置零依赖调用脚本 `scripts/mcp-call.mjs`）。

## 1. 前置条件与连接方式

1. **优先方式（客户端开关控制）**：在工作台客户端顶部最右侧点击 **「MCP 已关」** 并开启服务，工作台会在本机监听 `http://127.0.0.1:4190/mcp`（可通过环境变量 `WB_MCP_URL` 覆盖）。
2. **如果连接被拒绝（`ECONNREFUSED`）**：说明客户端中的 MCP 开关处于关闭状态，请先提示用户在工作台右上角打开 MCP 开关（或在已配置本地仓库路径时使用 `stdio` 模式 `node mcp/server.mjs`）。

## 2. 通过内置脚本调用 MCP（零依赖）

在技能目录下运行：

```bash
# 列出当前可用 MCP 工具
node scripts/mcp-call.mjs list

# 调用工具（传入 JSON 参数）
node scripts/mcp-call.mjs call <toolName> '<jsonArgs>'
```

### 常用调用示例

```bash
# 1. 创建新项目
node scripts/mcp-call.mjs call create_project '{"workspace":"D:/Projects","name":"street-corner"}'

# 2. 打开已有项目并查看场景状态
node scripts/mcp-call.mjs call open_project '{"projectRoot":"D:/Projects/street-corner"}'

# 3. 列出项目资产目录
node scripts/mcp-call.mjs call list_project_files '{"projectRoot":"D:/Projects/street-corner","relativeDir":"assets"}'

# 4. 无头检查 GLB 节点/材质/动画摘要
node scripts/mcp-call.mjs call inspect_glb '{"projectRoot":"D:/Projects/street-corner","relativePath":"assets/arc-lamp.glb"}'

# 5. 读取场景文件摘要（scene.wbscene / scene.glb）
node scripts/mcp-call.mjs call get_scene_info '{"projectRoot":"D:/Projects/street-corner"}'

# 6. 启动工作台桌面客户端
node scripts/mcp-call.mjs call open_workbench '{}'
```

## 3. 原生 MCP 客户端配置（可选）

如果外部 Harness 支持原生配置 HTTP MCP Server，可直接指向客户端端点：

```json
{
  "mcpServers": {
    "game-art-workbench": {
      "url": "http://127.0.0.1:4190/mcp"
    }
  }
}
```

## 4. 操作规范

* 所有文件操作必须显式传入 `projectRoot`，并遵守项目相对路径约束（禁止越权访问项目目录外路径）。
* 修改或生成 GLB 后，务必调用 `inspect_glb` 核对节点、网格与材质数量，再汇报结果。
