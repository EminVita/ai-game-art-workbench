import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createWorkbenchMcpServer } from './create-server.mjs';

const server = createWorkbenchMcpServer();
const transport = new StdioServerTransport();
await server.connect(transport);
