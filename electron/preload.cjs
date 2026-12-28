/**
 * preload：以 contextBridge 暴露受控 API 给渲染进程
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 请求客户端
  sendRequest: (payload) => ipcRenderer.invoke('request:send', payload),
  cancelRequest: (token) => ipcRenderer.invoke('request:cancel', token),

  // 持久化
  loadStore: () => ipcRenderer.invoke('store:load'),
  saveStore: (state) => ipcRenderer.invoke('store:save', state),

  // Mock 服务
  startMock: (config) => ipcRenderer.invoke('mock:start', config),
  stopMock: () => ipcRenderer.invoke('mock:stop'),
  mockStatus: () => ipcRenderer.invoke('mock:status'),
  updateMockRoutes: (routes) => ipcRenderer.invoke('mock:updateRoutes', routes),
  openMetricsReport: () => ipcRenderer.invoke('metrics:report'),
  analyzeMetrics: (opts) => ipcRenderer.invoke('metrics:analyze', opts),
  aiAnalyze: (arg) => ipcRenderer.invoke('ai:analyze', arg),
  // 通用 AI 任务：{ id, kind, context, ai? } → { ok, text, result, error, aborted }
  aiTask: (arg) => ipcRenderer.invoke('ai:task', arg),
  // 本地沙箱执行响应查询表达式：{ expr, body } → { ok, json, type, count, ms, truncated, error }
  aiEval: (arg) => ipcRenderer.invoke('ai:eval', arg),
  aiAbort: (id) => ipcRenderer.invoke('ai:abort', id),
  onAiDelta: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('ai:delta', listener);
    return () => ipcRenderer.removeListener('ai:delta', listener);
  },

  // WebSocket / SSE 实时连接
  wsConnect: (config) => ipcRenderer.invoke('ws:connect', config),
  wsSend: (id, data) => ipcRenderer.invoke('ws:send', { id, data }),
  wsClose: (id) => ipcRenderer.invoke('ws:close', id),
  sseConnect: (config) => ipcRenderer.invoke('sse:connect', config),
  sseClose: (id) => ipcRenderer.invoke('sse:close', id),
  onWsEvent: (callback) => {
    const listener = (event, evt) => callback(evt);
    ipcRenderer.on('ws:event', listener);
    return () => ipcRenderer.removeListener('ws:event', listener);
  },
  onSseEvent: (callback) => {
    const listener = (event, evt) => callback(evt);
    ipcRenderer.on('sse:event', listener);
    return () => ipcRenderer.removeListener('sse:event', listener);
  },

  // 文件导入导出
  exportFile: (payload) => ipcRenderer.invoke('file:export', payload),
  importFile: () => ipcRenderer.invoke('file:import'),

  // 选择本地文件（multipart 上传）与新建窗口
  pickFile: () => ipcRenderer.invoke('file:pick'),
  newWindow: () => ipcRenderer.invoke('window:new'),

  // 窗口标题栏合并：自定义窗口控制（Windows/Linux）与最大化状态
  // framelessWindow 必须与主进程 windowChromeOptions() 的分支保持一致
  platform: process.platform,
  framelessWindow: process.platform !== 'darwin',
  windowState: () => ipcRenderer.invoke('window:state'),
  windowControl: (action) => ipcRenderer.invoke('window:control', action),
  onWindowState: (callback) => {
    const listener = (event, state) => callback(state);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },

  // 应用信息 / 编辑命令 / 开发者工具（自定义菜单栏用）
  appVersion: () => ipcRenderer.invoke('app:version'),
  // GPU 合成状态：{ accelerated, compositing, disabledByCrash }；onGpuStatus 在会话中 GPU 进程崩溃时推送
  gpuStatus: () => ipcRenderer.invoke('gpu:status'),
  onGpuStatus: (callback) => {
    const listener = (event, st) => callback(st);
    ipcRenderer.on('gpu:status', listener);
    return () => ipcRenderer.removeListener('gpu:status', listener);
  },
  editExec: (command) => {
    const allowed = ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'];
    if (!allowed.includes(command)) return Promise.resolve({ ok: false });
    return ipcRenderer.invoke('edit:exec', command);
  },
  toggleDevtools: () => ipcRenderer.invoke('window:devtools'),
  onMockLog: (callback) => {
    const listener = (event, entry) => callback(entry);
    ipcRenderer.on('mock:log', listener);
    return () => ipcRenderer.removeListener('mock:log', listener);
  },

  // 脚本外部编辑器（VSCode）：打开/关闭 + 保存回传监听
  openScriptExternal: (payload) => ipcRenderer.invoke('script:openExternal', payload),
  closeScriptExternal: (token) => ipcRenderer.invoke('script:closeExternal', token),
  onScriptChanged: (callback) => {
    const listener = (event, payload) => callback(payload);
    ipcRenderer.on('script:changed', listener);
    return () => ipcRenderer.removeListener('script:changed', listener);
  },

  // 自动更新：检查/下载/重启安装 + 进度事件监听
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdateEvent: (callback) => {
    const listener = (event, evt) => callback(evt);
    ipcRenderer.on('update:event', listener);
    return () => ipcRenderer.removeListener('update:event', listener);
  }
});
