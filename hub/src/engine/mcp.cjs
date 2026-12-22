// 各家命令行起的转发进程：把 MCP 消息原样交给后台。它跟着应用走，不放进数据目录：批准也从这里过，被人改了就等于自己批准自己。
'use strict';
const http = require('node:http');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n');
function forward(msg) {
  return new Promise((resolve) => {
    const body = JSON.stringify(msg), url = new URL(process.env.SP_URL);
    // 不设超时：批准可能要等很久，人不在电脑前
    const req = http.request({ hostname: url.hostname, port: url.port, path: url.pathname, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-shark-run': process.env.SP_KEY } }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => { try { const j = JSON.parse(data); resolve(res.statusCode === 200 ? j : { error: { code: -32000, message: 'Shark Pool refused this call' } }); } catch { resolve({ error: { code: -32000, message: 'bad reply' } }); } });
    });
    req.on('error', () => resolve({ error: { code: -32000, message: 'Shark Pool is not running' } }));
    req.end(body);
  });
}
async function handle(msg) {
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') return out({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'shark-pool', version: '1' } } });
  if (msg.method === 'ping') return out({ jsonrpc: '2.0', id: msg.id, result: {} });
  if (msg.method !== 'tools/list' && msg.method !== 'tools/call') return out({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'not supported' } });
  out({ jsonrpc: '2.0', id: msg.id, ...(await forward({ method: msg.method, params: msg.params })) });
}
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  buf += c;
  for (let i; (i = buf.indexOf('\n')) >= 0; ) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) { try { handle(JSON.parse(line)); } catch {} } }
});
process.stdin.on('end', () => process.exit(0));
