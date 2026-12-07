const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const HOST = '127.0.0.1';
const DEFAULT_PORT = Number(process.env.WB_MCP_PORT || 4190);
const ENDPOINT_PATH = '/mcp';

let httpServer = null;
let lastCall = null;
let lastError = '';
let onChangeCallback = null;

function setOnChange(cb) {
  onChangeCallback = cb;
}

function getStatus() {
  return {
    running: Boolean(httpServer && httpServer.listening),
    endpoint: `http://${HOST}:${DEFAULT_PORT}${ENDPOINT_PATH}`,
    toolCount: 6,
    lastCall,
    error: lastError,
  };
}

function notify() {
  onChangeCallback?.(getStatus());
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function start() {
  if (httpServer && httpServer.listening) return getStatus();
  lastError = '';

  const [{ createWorkbenchMcpServer }, { StreamableHTTPServerTransport }] = await Promise.all([
    import(pathToFileURL(path.join(__dirname, '../mcp/create-server.mjs')).href),
    import('@modelcontextprotocol/sdk/server/streamableHttp.js'),
  ]);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${HOST}:${DEFAULT_PORT}`);
    if (url.pathname !== ENDPOINT_PATH) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null }));
      return;
    }

    try {
      const body = await readJsonBody(req);
      const mcpServer = createWorkbenchMcpServer({
        onToolCall: (info) => {
          lastCall = { ...info, at: new Date().toISOString() };
          notify();
        },
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => {
        transport.close().catch(() => {});
        mcpServer.close().catch(() => {});
      });
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: err.message }, id: null }));
      }
    }
  });

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(DEFAULT_PORT, HOST, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    httpServer = server;
    notify();
    return getStatus();
  } catch (err) {
    lastError = err.code === 'EADDRINUSE'
      ? `端口 ${HOST}:${DEFAULT_PORT} 已被占用（EADDRINUSE），无法启动 MCP 服务。`
      : (err.message || String(err));
    try { server.close(); } catch {}
    httpServer = null;
    notify();
    return getStatus();
  }
}

async function stop() {
  lastError = '';
  if (httpServer) {
    const server = httpServer;
    httpServer = null;
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(() => resolve()));
  }
  notify();
  return getStatus();
}

module.exports = { start, stop, getStatus, setOnChange };
