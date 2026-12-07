import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const tempWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-mcp-test-'));

const transport = new StdioClientTransport({
  command: 'node',
  args: [path.join(repoRoot, 'mcp/server.mjs')],
  cwd: repoRoot,
});

const client = new Client({
  name: 'workbench-mcp-verifier',
  version: '0.1.0',
});

try {
  await client.connect(transport);

  const { tools } = await client.listTools();
  const toolNames = tools.map((t) => t.name).sort();
  console.log('Registered tools:', toolNames);
  assert.deepEqual(toolNames, [
    'create_project',
    'get_scene_info',
    'inspect_glb',
    'list_project_files',
    'open_project',
    'open_workbench',
  ]);

  // 1. create_project
  const createRes = await client.callTool({
    name: 'create_project',
    arguments: { workspace: tempWorkspace, name: 'street-corner' },
  });
  assert.notEqual(createRes.isError, true, createRes.content?.[0]?.text);
  const created = JSON.parse(createRes.content[0].text);
  const projectRoot = created.project.root;
  assert.equal(created.project.name, 'street-corner');
  assert.ok(fs.existsSync(path.join(projectRoot, 'project.sqlite')));

  // 2. open_project
  const openRes = await client.callTool({
    name: 'open_project',
    arguments: { projectRoot },
  });
  assert.notEqual(openRes.isError, true);
  const opened = JSON.parse(openRes.content[0].text);
  assert.equal(opened.hasScene, false);

  // 3. copy sample GLB and test list_project_files + inspect_glb
  const sampleGlb = path.join(repoRoot, 'src/arc-lamp.glb');
  assert.ok(fs.existsSync(sampleGlb), 'Expected src/arc-lamp.glb to exist');
  const assetsDir = path.join(projectRoot, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.copyFileSync(sampleGlb, path.join(assetsDir, 'arc-lamp.glb'));

  const listRes = await client.callTool({
    name: 'list_project_files',
    arguments: { projectRoot, relativeDir: 'assets' },
  });
  assert.notEqual(listRes.isError, true);
  const listed = JSON.parse(listRes.content[0].text);
  assert.equal(listed.entries.length, 1);
  assert.equal(listed.entries[0].path, 'assets/arc-lamp.glb');

  const inspectRes = await client.callTool({
    name: 'inspect_glb',
    arguments: { projectRoot, relativePath: 'assets/arc-lamp.glb' },
  });
  assert.notEqual(inspectRes.isError, true);
  const inspected = JSON.parse(inspectRes.content[0].text);
  console.log('Inspected GLB summary:', {
    name: inspected.name,
    nodes: inspected.nodes.length,
    meshes: inspected.meshes.length,
    materials: inspected.materials.length,
  });
  assert.ok(inspected.sha256.length === 64);
  assert.ok(inspected.meshes.length > 0);

  // 4. get_scene_info
  const sceneRes = await client.callTool({
    name: 'get_scene_info',
    arguments: { projectRoot },
  });
  assert.notEqual(sceneRes.isError, true);
  const sceneInfo = JSON.parse(sceneRes.content[0].text);
  assert.equal(sceneInfo.hasScene, false);

  // 5. sandbox rejection test
  const escapeRes = await client.callTool({
    name: 'inspect_glb',
    arguments: { projectRoot, relativePath: '../outside.glb' },
  });
  assert.equal(escapeRes.isError, true);
  console.log('Sandbox check passed:', escapeRes.content[0].text);

  console.log('ALL MCP CHECKS PASSED');
} finally {
  await client.close();
  fs.rmSync(tempWorkspace, { recursive: true, force: true });
}
