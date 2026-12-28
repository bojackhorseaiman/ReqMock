/**
 * WebSocket 连接管理器（主进程）
 * 走主进程的原因：浏览器 WebSocket 无法自定义握手 Header，node 端 ws 可以。
 * 事件（connecting/open/message/close/error）通过构造时传入的 onEvent 回调上抛，
 * 事件结构：{ id, type, direction: 'in'|'out'|'sys', data, binary?, size?, time }
 */
const WebSocket = require('ws');

class WsManager {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});
    this.connections = new Map(); // id -> WebSocket
  }

  emit(id, type, data, direction = 'sys', extra = {}) {
    this.onEvent({ id, type, direction, data: data ?? '', time: Date.now(), ...extra });
  }

  /** 建立连接；同 id 已存在时先关闭旧连接 */
  connect({ id, url, headers = [], protocols = [] }) {
    if (!id || !url) return { ok: false, error: '缺少连接 id 或 URL' };
    this.close(id);
    const headerMap = {};
    for (const h of headers) {
      if (h && h.enabled !== false && h.key) headerMap[h.key] = h.value ?? '';
    }
    const protoList = (protocols || []).filter(Boolean);
    let ws;
    try {
      ws = new WebSocket(url, protoList.length ? protoList : undefined, { headers: headerMap });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    this.connections.set(id, ws);
    this.emit(id, 'connecting', `正在连接 ${url}${protoList.length ? `（子协议 ${protoList.join(', ')}）` : ''}`);
    ws.on('open', () => {
      if (this.connections.get(id) !== ws) return;
      this.emit(id, 'open', `已连接 ${url}`);
    });
    ws.on('message', (data, isBinary) => {
      if (this.connections.get(id) !== ws) return;
      if (isBinary) {
        // 二进制帧不猜测内容，展示帧大小（Buffer 或分片数组）
        const buf = Array.isArray(data) ? Buffer.concat(data) : data;
        this.emit(id, 'message', `[二进制帧 ${buf.length} 字节]`, 'in', { binary: true, size: buf.length });
      } else {
        this.emit(id, 'message', data.toString(), 'in');
      }
    });
    ws.on('close', (code, reason) => {
      if (this.connections.get(id) !== ws) return;
      this.connections.delete(id);
      this.emit(id, 'close', `连接已关闭（code ${code}${reason && reason.length ? '，' + reason.toString() : ''}）`);
    });
    ws.on('error', (e) => {
      if (this.connections.get(id) !== ws) return;
      this.emit(id, 'error', e.message);
    });
    return { ok: true };
  }

  /** 发送文本帧，未连接时返回错误 */
  send(id, data) {
    const ws = this.connections.get(id);
    if (!ws || ws.readyState !== WebSocket.OPEN) return { ok: false, error: '连接未建立' };
    try {
      ws.send(String(data ?? ''));
      this.emit(id, 'message', String(data ?? ''), 'out');
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  close(id) {
    const ws = this.connections.get(id);
    if (!ws) return { ok: false };
    this.connections.delete(id);
    try { ws.close(); } catch (e) { try { ws.terminate(); } catch (e2) { /* 已销毁 */ } }
    // 先解除 map 关联，旧连接的异步 close/error 事件会被身份检查忽略；
    // 手动断开在此直接通知一次，避免漏掉关闭事件或误伤同一 id 的新连接。
    this.emit(id, 'close', '已断开连接');
    return { ok: true };
  }

  /** 关闭全部连接（窗口关闭 / 应用退出时清理） */
  closeAll() {
    for (const id of [...this.connections.keys()]) this.close(id);
  }
}

module.exports = { WsManager };
