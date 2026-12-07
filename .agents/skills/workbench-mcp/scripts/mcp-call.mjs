#!/usr/bin/env node
/**
 * Zero-dependency MCP Streamable HTTP client helper for external harnesses.
 * Usage:
 *   node scripts/mcp-call.mjs list
 *   node scripts/mcp-call.mjs call <toolName> [jsonArgs]
 */

import http from 'node:http';
import https from 'node:https';

const endpoint = process.env.WB_MCP_URL || 'http://127.0.0.1:4190/mcp';

function postJson(urlString, payload) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const transport = url.protocol === 'https:' ? https : http;
    const body = JSON.stringify(payload);
    const req = transport.request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            contentType: String(res.headers['content-type'] || ''),
            raw: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', (err) => {
      if (err?.code === 'ECONNREFUSED') {
        reject(new Error(`无法连接工作台 MCP (${endpoint})：请先在工作台客户端顶部最右侧开启「MCP」开关。`));
        return;
      }
      reject(err);
    });
    req.end(body);
  });
}

async function rpc(method, params = {}) {
  const { status, contentType, raw } = await postJson(endpoint, {
    jsonrpc: '2.0',
    id: Date.now(),
    method,
    params,
  });

  if (status < 200 || status >= 300) {
    throw new Error(`HTTP ${status}: ${raw}`);
  }

  let message;
  if (contentType.includes('text/event-stream')) {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (!dataLines.length) throw new Error('MCP SSE 响应为空');
    message = JSON.parse(dataLines[dataLines.length - 1]);
  } else {
    message = JSON.parse(raw);
  }

  if (message.error) {
    throw new Error(message.error.message || JSON.stringify(message.error));
  }
  return message.result;
}

async function main() {
  const [, , cmd, toolName, rawArgs] = process.argv;
  if (cmd === 'list') {
    const result = await rpc('tools/list', {});
    console.log(JSON.stringify(result.tools ?? result, null, 2));
    return;
  }
  if (cmd === 'call') {
    if (!toolName) throw new Error('请提供工具名称，例如: call open_project \'{"projectRoot":"..."}\'');
    const args = rawArgs ? JSON.parse(rawArgs) : {};
    const result = await rpc('tools/call', { name: toolName, arguments: args });
    if (result?.isError) {
      const text = result.content?.map((c) => c.text).join('\n') || '工具调用失败';
      console.error(text);
      process.exitCode = 1;
      return;
    }
    const text = result?.content?.map((c) => c.text).join('\n');
    console.log(text || JSON.stringify(result, null, 2));
    return;
  }
  console.error('用法:\n  node scripts/mcp-call.mjs list\n  node scripts/mcp-call.mjs call <toolName> [jsonArgs]');
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
