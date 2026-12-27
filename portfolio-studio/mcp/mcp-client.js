'use strict';
/*
 * 最小 MCP stdio 客户端（零依赖）。
 * 够用的能力集：initialize 握手、tools/list、tools/call；ndjson JSON-RPC 2.0。
 */

const { spawn } = require('child_process');

class McpClient {
  constructor(opts) {
    this.serverPath = opts.serverPath;
    this.env = opts.env || {};
    this.log = opts.log || function () {};
    this.proc = null;
    this.pending = new Map(); // id -> { resolve, reject, timer }
    this.nextId = 1;
    this.buf = '';
    this.exiting = false;
  }

  start() {
    if (this.proc && this.proc.exitCode == null) return;
    if (this.exiting) throw new Error('MCP 客户端已停止');
    this.buf = '';
    this.proc = spawn(process.execPath, [this.serverPath], {
      env: Object.assign({}, process.env, this.env),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (c) => {
      this.buf += c;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        if (line) this._onLine(line);
      }
    });
    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (c) => { this.log('[canvasflow-mcp] ' + c.trim()); });
    this.proc.on('exit', (code, sig) => {
      this.proc = null;
      const err = new Error('MCP server 进程已退出 code=' + code + (sig ? ' ' + sig : ''));
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); }
      this.pending.clear();
    });
  }

  _onLine(line) {
    let msg;
    try { msg = JSON.parse(line); } catch (e) { this.log('[canvasflow-mcp] 非 JSON 输出: ' + line); return; }
    if (msg.id == null) return; // 通知，忽略
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  }

  request(method, params, timeoutMs) {
    this.start();
    const id = this.nextId++;
    const entry = { resolve: null, reject: null, timer: null };
    const promise = new Promise((resolve, reject) => { entry.resolve = resolve; entry.reject = reject; });
    entry.timer = setTimeout(() => {
      this.pending.delete(id);
      entry.reject(new Error('MCP 请求超时：' + method));
    }, timeoutMs || 120000);
    this.pending.set(id, entry);
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }) + '\n');
    return promise;
  }

  notify(method, params) {
    this.start();
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params: params || {} }) + '\n');
  }

  async initialize() {
    const r = await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'portfolio-studio', version: '0.1.0' }
    }, 15000);
    this.notify('notifications/initialized', {});
    return r;
  }

  listTools() { return this.request('tools/list', {}, 15000); }

  callTool(name, args, timeoutMs) {
    return this.request('tools/call', { name, arguments: args || {} }, timeoutMs || 620000);
  }

  stop() {
    this.exiting = true;
    if (this.proc) {
      try { this.proc.kill(); } catch (e) { /* 已退出 */ }
      this.proc = null;
    }
  }
}

module.exports = { McpClient };
