# 游戏美术资源智能工作台（AI Game Art Workbench）

面向游戏 3D 道具制作与场景搭建的 Windows 桌面端工作台（基于 **Electron + React + TypeScript + Three.js / Threepipe**），支持传统可视化编辑，并通过 **MCP（Model Context Protocol）** 与外部 Agent / Harness 打通渠道，实现「参考图 / 自然语言指令 → 程序化建模 → 场景检查 → 资产校验」闭环。

---

## 核心特性

* **桌面端 3D 编辑器**：基于 Electron 与 Threepipe 构建多模式编辑工作台，支持场景层级树、属性检查器、模型剪辑试播、项目资产库拖放与独立模型预览。
* **本地项目管理与归档**：使用 `node:sqlite` 管理项目元数据（`project.sqlite`）与本机最近项目历史，场景以 `.wbscene` 打包存储，资产采用项目内相对路径引用。
* **双传输 MCP Server**：抽离共享无头项目服务层，基于 `@modelcontextprotocol/sdk` 与 Zod 提供：
  * `StdioServerTransport`（`npm run mcp`）：供外部客户端以标准命令行方式接入。
  * `StreamableHTTPServerTransport`（`http://127.0.0.1:4190/mcp`）：内嵌于 Electron 主进程，支持通过工作台右上角 **「MCP」** 开关热启停。
* **可安装 Agent Skills**：
  * [workbench-mcp](.agents/skills/workbench-mcp/SKILL.md)：内置零依赖 `node:http` 调用脚本（`scripts/mcp-call.mjs`），方便外部 Harness 通过 Skill 访问工作台 MCP。
  * [workbench-model](.agents/skills/workbench-model/SKILL.md)：程序化 Three.js 建模、GLB 导出与无头回读校验工作流。

---

## 项目截图

### 工作台客户端与 MCP 开关

| 项目管理入口 | 工作台编辑器主界面 | MCP 服务热启停开关 |
| :---: | :---: | :---: |
| ![项目管理入口](docs/screenshots/project-entry.png) | ![工作台编辑器](docs/screenshots/workbench-ui.png) | ![MCP 服务开关](docs/screenshots/mcp-toggle.png) |

### 程序化建模与场景示例

| Low-Poly 可变形飞机机器人 | 程序化咖啡厅场景 | 守钟人的树屋 |
| :---: | :---: | :---: |
| ![变形飞机机器人](docs/screenshots/transformer-jet-preview.png) | ![咖啡厅场景](docs/screenshots/cafe-scene.png) | ![守钟人的树屋](docs/screenshots/treehouse-preview.png) |

---

## 技术栈

* **桌面端与进程通信**：Electron 45、`contextBridge` / `ipcMain` / `ipcRenderer`
* **前端界面与构建**：React 18、TypeScript、Vite
* **3D 渲染与编辑底座**：Three.js、Threepipe（`tweakpane-editor`、`gltf-transform`、`geometry-generator`、`timeline-ui` 等插件）、`three-mesh-bvh`
* **本地存储与无头处理**：Node.js（`node:sqlite`、`node:http`）、`.wbscene` 自定义打包、GLB 二进制解析与 SHA-256 校验、`@napi-rs/canvas`
* **AI Agent 与协议层**：`@modelcontextprotocol/sdk`（`Stdio` / `StreamableHTTP`）、Zod、Agent Skills（`workbench-mcp` / `workbench-model`）

---

## 快速开始

### 1. 安装依赖与构建前端
```bash
npm install
npm run build
```

### 2. 启动桌面端工作台
```bash
npm start
# 或在 Windows 根目录直接双击「游戏美术工作台.exe」
```

### 3. 接入外部 Agent（MCP）

#### 方式一：通过工作台右上角开关（HTTP 模式）
1. 在工作台顶部最右侧点击 **「MCP 已关」** 并开启服务，工作台将在本机监听 `http://127.0.0.1:4190/mcp`。
2. 外部客户端配置：
```json
{
  "mcpServers": {
    "game-art-workbench": {
      "url": "http://127.0.0.1:4190/mcp"
    }
  }
}
```
或直接安装 [`.agents/skills/workbench-mcp`](.agents/skills/workbench-mcp/SKILL.md) 后执行：
```bash
node .agents/skills/workbench-mcp/scripts/mcp-call.mjs list
```

#### 方式二：独立进程模式（Stdio）
```json
{
  "mcpServers": {
    "game-art-workbench": {
      "command": "node",
      "args": ["mcp/server.mjs"]
    }
  }
}
```

### 4. 已暴露的 MCP 工具
* `create_project`：在指定工作目录创建项目并初始化 `project.sqlite`
* `open_project`：校验并读取项目元数据与场景状态
* `list_project_files`：列举项目目录文件（带项目沙箱路径校验）
* `inspect_glb`：无头校验 GLB 文件头与 SHA-256，返回节点、网格、材质、贴图与动画摘要
* `get_scene_info`：解包并读取 `scene.wbscene` / `scene.glb` 场景摘要
* `open_workbench`：启动本地工作台桌面客户端

---

## 目录结构

```text
├── electron/               # Electron 主进程、预加载脚本、SQLite 项目服务与 HTTP MCP 宿主
├── mcp/                    # 共享 MCP Server 工具定义与 Stdio 入口
├── src/                    # React / TypeScript / Threepipe 前端编辑器与 MCP 开关 UI
├── .agents/skills/         # 外部可安装的 Agent Skills（workbench-mcp / workbench-model）
├── docs/screenshots/       # README 展示截图
├── scripts/                # 自动化验收脚本（verify-mcp.mjs 等）
├── openspec/               # OpenSpec 规格与变更记录
└── SPEC.md                 # 项目规格说明
```
