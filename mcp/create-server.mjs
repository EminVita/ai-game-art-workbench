import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const projectStore = require(path.join(repoRoot, 'electron/project-store.cjs'));
const projectAssets = require(path.join(repoRoot, 'electron/project-assets.cjs'));
const sceneFile = require(path.join(repoRoot, 'electron/scene-file.cjs'));

function ok(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

function fail(error) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

/**
 * Parse the JSON chunk (chunk 0) from a GLB binary buffer without requiring a browser.
 */
export function parseGlbSummary(bytes) {
  if (bytes.length < 20) throw new Error('GLB 文件长度不足');
  if (bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error('无效的 GLB 魔数');
  const version = bytes.readUInt32LE(4);
  if (version !== 2) throw new Error(`不支持的 GLB 版本: ${version}`);

  const chunkLength = bytes.readUInt32LE(12);
  const chunkType = bytes.toString('ascii', 16, 20);
  if (chunkType !== 'JSON') throw new Error('GLB 缺少 JSON 块');

  const jsonEnd = 20 + chunkLength;
  if (jsonEnd > bytes.length) throw new Error('GLB JSON 块越界');
  const gltf = JSON.parse(bytes.subarray(20, jsonEnd).toString('utf8'));

  return {
    byteLength: bytes.length,
    nodes: (gltf.nodes ?? []).map((n, index) => ({
      index,
      name: n.name ?? null,
      mesh: n.mesh ?? null,
      children: n.children ?? [],
      translation: n.translation ?? null,
    })),
    meshes: (gltf.meshes ?? []).map((m, index) => ({
      index,
      name: m.name ?? null,
      primitives: (m.primitives ?? []).length,
    })),
    materials: (gltf.materials ?? []).map((m, index) => ({
      index,
      name: m.name ?? null,
    })),
    texturesCount: (gltf.textures ?? []).length,
    imagesCount: (gltf.images ?? []).length,
    animations: (gltf.animations ?? []).map((a, index) => ({
      index,
      name: a.name ?? null,
      channels: (a.channels ?? []).length,
    })),
  };
}

export function createWorkbenchMcpServer({ onToolCall } = {}) {
  const server = new McpServer({
    name: 'game-art-workbench',
    version: '0.1.0',
  });

  const wrap = (toolName, handler) => async (args) => {
    try {
      const result = await handler(args);
      onToolCall?.({ tool: toolName, ok: !result?.isError });
      return result;
    } catch (error) {
      onToolCall?.({ tool: toolName, ok: false, error: error instanceof Error ? error.message : String(error) });
      return fail(error);
    }
  };

  server.registerTool(
    'create_project',
    {
      title: '创建工作台项目',
      description: '在指定工作目录下创建一个新的游戏美术工作台项目并初始化 project.sqlite。',
      inputSchema: {
        workspace: z.string().describe('工作目录的绝对路径'),
        name: z.string().describe('新项目名称'),
      },
    },
    wrap('create_project', async ({ workspace, name }) => {
      const project = projectStore.createProject(workspace, name);
      return ok({ project });
    }),
  );

  server.registerTool(
    'open_project',
    {
      title: '打开已有项目',
      description: '校验并读取指定项目根目录的元数据（project.sqlite）。',
      inputSchema: {
        projectRoot: z.string().describe('项目根目录绝对路径'),
      },
    },
    wrap('open_project', async ({ projectRoot }) => {
      const project = projectStore.openProject(projectRoot);
      const existingScene = sceneFile.existing(projectRoot);
      return ok({
        project,
        hasScene: Boolean(existingScene),
        sceneFile: existingScene ? path.relative(projectRoot, existingScene) : null,
      });
    }),
  );

  server.registerTool(
    'list_project_files',
    {
      title: '列出项目目录文件',
      description: '列出项目内指定相对目录下的文件夹、模型与场景文件（自动做项目沙箱校验）。',
      inputSchema: {
        projectRoot: z.string().describe('项目根目录绝对路径'),
        relativeDir: z.string().optional().describe('相对项目根目录的子目录路径，留空表示根目录'),
      },
    },
    wrap('list_project_files', async ({ projectRoot, relativeDir = '' }) => {
      const project = projectStore.openProject(projectRoot);
      const listing = projectAssets.directory(project.root, relativeDir);
      return ok({ projectRoot: project.root, relativeDir, ...listing });
    }),
  );

  server.registerTool(
    'inspect_glb',
    {
      title: '无头检查 GLB 资产',
      description: '读取项目内指定 GLB 模型，校验文件头与 SHA-256，并返回节点、网格、材质、贴图与动画摘要。',
      inputSchema: {
        projectRoot: z.string().describe('项目根目录绝对路径'),
        relativePath: z.string().describe('GLB 相对项目根目录的路径，例如 assets/lamp.glb'),
      },
    },
    wrap('inspect_glb', async ({ projectRoot, relativePath }) => {
      const project = projectStore.openProject(projectRoot);
      const asset = projectAssets.model(project.root, relativePath);
      const summary = parseGlbSummary(asset.bytes);
      return ok({
        name: asset.name,
        sha256: asset.id,
        relativePath,
        ...summary,
      });
    }),
  );

  server.registerTool(
    'get_scene_info',
    {
      title: '读取项目场景信息',
      description: '读取项目根目录的 scene.wbscene（或兼容的 scene.glb），返回场景文件状态与内部节点摘要。',
      inputSchema: {
        projectRoot: z.string().describe('项目根目录绝对路径'),
      },
    },
    wrap('get_scene_info', async ({ projectRoot }) => {
      const project = projectStore.openProject(projectRoot);
      const target = sceneFile.existing(project.root);
      if (!target) {
        return ok({
          project,
          hasScene: false,
          sceneFile: null,
          summary: null,
        });
      }
      const raw = fs.readFileSync(target);
      const unpacked = sceneFile.unpack(raw, target);
      const summary = parseGlbSummary(unpacked);
      return ok({
        project,
        hasScene: true,
        sceneFile: path.relative(project.root, target),
        summary,
      });
    }),
  );

  server.registerTool(
    'open_workbench',
    {
      title: '启动工作台客户端',
      description: '在本地启动游戏美术工作台桌面客户端，可选指定独立预览的 GLB 路径。',
      inputSchema: {
        modelPath: z.string().optional().describe('可选，直接预览的 GLB 文件路径'),
      },
    },
    wrap('open_workbench', async ({ modelPath }) => {
      const exePath = path.join(repoRoot, '游戏美术工作台.exe');
      const args = modelPath ? [`--model=${modelPath}`] : [];
      const child = fs.existsSync(exePath)
        ? spawn(exePath, args, { cwd: repoRoot, detached: true, stdio: 'ignore' })
        : spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['start', ...(args.length ? ['--', ...args] : [])], {
            cwd: repoRoot,
            detached: true,
            stdio: 'ignore',
          });
      child.unref();
      return ok({ launched: true, pid: child.pid ?? null });
    }),
  );

  return server;
}
