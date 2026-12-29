/**
 * ReqMock 主进程入口
 * 职责：窗口管理、IPC 注册（请求发送 / Mock 服务 / 持久化）
 */
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, screen } = require('electron');
const path = require('path');
const fs = require('fs');

// RDP/VM 环境 GPU 进程 DLL 缺失（exit_code=-1073741515）：no-sandbox 避免沙箱模式下 GPU 子进程加载缺失的 DLL。
// GPU 加速不再无条件关闭（此前这里直接关掉，导致所有机器都走 CPU 软件渲染，毛玻璃/动画只有 15–20fps），
// 改由下方崩溃标记自适应：支持就用 GPU，GPU 进程崩过一次就自动降级。
app.commandLine.appendSwitch('no-sandbox');

// dev 实例使用独立 userData：避免与已安装的正式版共用 reqmock-store.json 互相覆盖
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'ReqMock-dev'));
}

// GPU 加速自适应：GPU 进程崩溃过（标记文件存在）就禁用 GPU。
// 标记记录崩溃时的版本号：同一版本一直走软件渲染（RDP/虚拟机上最多崩一次，不会每隔一次启动崩一次）；
// 升级到新版本后自动重试一次 GPU。旧格式标记（纯时间戳）视为当前版本。
const gpuCrashFlag = path.join(app.getPath('userData'), '.gpu-crash');
let gpuDisabledByCrash = false;
if (fs.existsSync(gpuCrashFlag)) {
  let ver = null;
  try { ver = JSON.parse(fs.readFileSync(gpuCrashFlag, 'utf-8')).version || null; } catch (e) { ver = app.getVersion(); }
  if (ver === app.getVersion()) {
    gpuDisabledByCrash = true;
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('disable-gpu');
  } else {
    try { fs.unlinkSync(gpuCrashFlag); } catch (e) { /* 忽略 */ }
  }
}

/**
 * 是否在用 GPU 合成（毛玻璃 / 大面积动画只在 GPU 下开启）。
 * 注意：GPU 进程在第一个窗口渲染后才启动，之前读到的一律是 disabled_software；
 * 所以渲染层在首帧后再来问，并在 gpu-info-update 时推送最新状态。
 */
function gpuStatus() {
  let compositing = 'unknown';
  try { compositing = String(app.getGPUFeatureStatus().gpu_compositing || 'unknown'); } catch (e) { /* ready 前不可用 */ }
  return { accelerated: compositing.startsWith('enabled'), compositing, disabledByCrash: gpuDisabledByCrash };
}

const os = require('os');
const { spawn } = require('child_process');
const { sendHttpRequest } = require('./httpClient.cjs');
const { MockServer } = require('./mockServer.cjs');
const { configureMetrics, readMetrics, historyToMetrics, normalizeRun, renderReportHTML, analyze, buildAiContext } = require('./metrics.cjs');
const { chatStream, abortChat } = require('./aiAssist.cjs');
const { redactContext, buildMessages, parseResult, getTask } = require('./aiPrompts.cjs');
const { evalExpr } = require('./exprSandbox.cjs');
const { WsManager } = require('./wsClient.cjs');
const { SseManager } = require('./sseClient.cjs');
const { Store } = require('./store.cjs');
const { initUpdater } = require('./updater.cjs');

let mainWindow = null;

// 强调色 → 图标文件映射：应用图标（galaxy 螺旋）预渲染为 6 张强调色变体，
// 运行时跟随设置里的强调色动态切换窗口/任务栏图标（资源管理器里的 exe 图标为默认 blue）
const ACCENT_NAMES = ['blue', 'green', 'purple', 'orange', 'red', 'cyan'];

function setAppIcon(accent) {
  try {
    const name = ACCENT_NAMES.includes(accent) ? accent : 'blue';
    const dir = app.isPackaged
      ? path.join(process.resourcesPath, 'icons')
      : path.join(__dirname, '..', 'build', 'icons');
    const file = path.join(dir, `icon-${name}.png`);
    if (!fs.existsSync(file)) return;
    const wins = BrowserWindow.getAllWindows();
    wins.forEach((w) => { try { w.setIcon(file); } catch (e) { /* 单窗口失败忽略 */ } });
  } catch (e) { /* 图标切换失败不影响主流程 */ }
}
let store = null;
let mockServer = null;
let wsManager = null;
let sseManager = null;

/* 与渲染层 themeUtil.js 的 THEMES.dark 标记保持同步：用于启动背景防闪 */
const DARK_THEMES = ['islands-dark', 'islands-darcula', 'high-contrast', 'dark', 'darcula'];

/** 启动背景色：读上次持久化的主题，浅色主题用浅底避免白屏前闪暗屏（读取失败按深色处理） */
function getStartupBackground() {
  try {
    const state = store ? store.load() : null;
    const theme = state && state.settings && state.settings.theme;
    if (theme && !DARK_THEMES.includes(theme)) return '#f7f8fa';
  } catch (e) { /* 忽略，回退深色 */ }
  return '#1e1f22';
}

/* 窗口状态持久化：记住位置/尺寸/最大化，重启后恢复（软件级窗口记忆） */
function windowStateFile() {
  return path.join(app.getPath('userData'), 'reqmock-window.json');
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(windowStateFile(), 'utf-8');
    const st = JSON.parse(raw);
    if (!st || typeof st.width !== 'number' || typeof st.height !== 'number') return null;
    // 校验窗口至少部分落在某个显示器工作区内，避免外接屏拔掉后窗口跑到屏外
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return st.x != null && st.y != null &&
        st.x < a.x + a.width && st.x + st.width > a.x &&
        st.y < a.y + a.height && st.y + st.height > a.y;
    });
    return { ...st, visible };
  } catch (e) {
    return null;
  }
}

function saveWindowState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const st = { maximized: win.isMaximized() };
    if (!st.maximized) Object.assign(st, win.getBounds());
    fs.writeFileSync(windowStateFile(), JSON.stringify(st), 'utf-8');
  } catch (e) { /* 窗口状态保存失败不影响主流程 */ }
}

// 标题栏与顶栏合并：Windows/Linux 使用无边框窗口，由应用顶栏承担标题栏职责；
// macOS 保留原生交通灯并隐藏标题栏，让系统窗口控制直接落在同一行顶栏里。
const isFramelessWindow = process.platform !== 'darwin';

function windowChromeOptions() {
  return isFramelessWindow
    ? { frame: false }
    : { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 15 } };
}

/** 窗口标题栏状态：渲染层据此切换最大化/还原图标，并判断是否显示自定义窗口按钮 */
function windowStatePayload(win) {
  return {
    ok: true,
    maximized: win.isMaximized() || win.isFullScreen(),
    fullscreen: win.isFullScreen(),
    frameless: isFramelessWindow,
    platform: process.platform
  };
}

/** 把窗口状态推送给该窗口自己的渲染进程（多窗口互不串扰） */
function sendWindowState(win) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  win.webContents.send('window:state', windowStatePayload(win));
}

function createWindow() {
  const winState = loadWindowState();
  const win = new BrowserWindow({
    ...(winState && winState.visible
      ? { x: winState.x, y: winState.y, width: winState.width, height: winState.height }
      : { width: 1440, height: 900 }),
    minWidth: 1024,
    minHeight: 640,
    ...windowChromeOptions(),
    title: 'ReqMock',
    backgroundColor: getStartupBackground(),
    icon: path.join(__dirname, '..', process.env.VITE_DEV_SERVER_URL ? 'public' : 'dist', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  // 双击拖拽区、Win+↑、窗口贴靠、最大化按钮等状态变化统一回传渲染层
  ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore'].forEach((evt) => {
    win.on(evt, () => sendWindowState(win));
  });
  if (winState && winState.maximized) {
    win.maximize();
    // 无边框窗口在构造阶段偶尔尚未完成原生窗口初始化，此时 maximize() 会被忽略；
    // 首帧就绪后补一次，确保“记住最大化状态”在重启后仍然生效。
    win.once('ready-to-show', () => {
      if (!win.isDestroyed() && !win.isMaximized()) win.maximize();
    });
  }
  win.on('close', () => saveWindowState(win));
  // 输入框右键编辑菜单：修复无应用菜单时输入框无法右键粘贴/复制的问题
  win.webContents.on('context-menu', (e, params) => {
    const f = params.editFlags || {};
    // 只接管文本输入与文本选区：列表、卡片等非编辑区域右键不应弹出
    // Undo / Redo / Cut / Copy / Paste 的原生编辑菜单（对应区域有自己的菜单）。
    if (!params.isEditable && !(params.selectionText && params.selectionText.trim())) return;
    const tpl = [
      { role: 'undo', enabled: !!f.canUndo },
      { role: 'redo', enabled: !!f.canRedo },
      { type: 'separator' },
      { role: 'cut', enabled: !!f.canCut },
      { role: 'copy', enabled: !!f.canCopy },
      { role: 'paste', enabled: !!f.canPaste },
      { role: 'delete', enabled: params.editable },
      { type: 'separator' },
      { role: 'selectAll' }
    ];
    Menu.buildFromTemplate(tpl).popup({ window: win });
  });
  // 渲染层的 target=_blank 链接（如关于里的 GitHub）交给系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  if (!mainWindow) mainWindow = win;
  win.on('closed', () => { if (mainWindow === win) mainWindow = BrowserWindow.getAllWindows()[0] || null; });
  return win;
}

function registerIpc() {
  // ---- 请求客户端 ----
  // 发送中的请求注册 AbortController，支持渲染进程按 cancelToken 主动取消
  const pendingRequests = new Map(); // cancelToken -> AbortController
  ipcMain.handle('request:send', async (event, payload) => {
    const { cancelToken, ...req } = payload || {};
    if (!cancelToken) return sendHttpRequest(req);
    const controller = new AbortController();
    pendingRequests.set(cancelToken, controller);
    try {
      return await sendHttpRequest(req, controller.signal);
    } finally {
      pendingRequests.delete(cancelToken);
    }
  });
  ipcMain.handle('request:cancel', async (event, cancelToken) => {
    const controller = pendingRequests.get(cancelToken);
    if (controller) {
      controller.abort();
      pendingRequests.delete(cancelToken);
      return { ok: true };
    }
    return { ok: false };
  });

  // ---- 持久化 ----
  ipcMain.handle('store:load', async () => store.load());
  ipcMain.handle('store:save', async (event, state) => {
    const result = await store.save(state);
    // 强调色变化 → 窗口/任务栏图标跟随（全量状态保存，仅在字段存在时处理）
    if (result && result.ok && state && state.settings) setAppIcon(state.settings.accent);
    return result || { ok: false, error: '保存失败' };
  });

  // ---- Mock 服务 ----
  ipcMain.handle('mock:start', async (event, config) => {
    try {
      await mockServer.start(config);
      return { ok: true, port: config.port };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  ipcMain.handle('mock:stop', async () => {
    await mockServer.stop();
    return { ok: true };
  });
  ipcMain.handle('mock:status', async () => mockServer.status());
  ipcMain.handle('mock:updateRoutes', async (event, routes) => {
    mockServer.updateRoutes(routes);
    return { ok: true };
  });

  // ---- WebSocket / SSE 实时连接 ----
  ipcMain.handle('ws:connect', async (event, config) => wsManager.connect(config));
  ipcMain.handle('ws:send', async (event, { id, data }) => wsManager.send(id, data));
  ipcMain.handle('ws:close', async (event, id) => wsManager.close(id));
  ipcMain.handle('sse:connect', async (event, config) => sseManager.connect(config));
  ipcMain.handle('sse:close', async (event, id) => sseManager.close(id));

  // ---- 流量报告：聚合埋点 + 旧 history，生成 HTML 返回渲染层内嵌展示（不跳外部浏览器） ----
  ipcMain.handle('metrics:report', async () => {
    try {
      const runs = [...historyToMetrics((store.load() || {}).history), ...readMetrics()].map(normalizeRun);
      if (!runs.length) return { ok: false, error: '暂无埋点数据（发送过请求后再试）' };
      const html = renderReportHTML(runs);
      return { ok: true, html, total: runs.length };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // ---- 接口分析：GUI 内嵌页调用，返回与 HTML 报告同源的 analyze() 结果（含 insights/钻取 runs） ----
  ipcMain.handle('metrics:analyze', async (event, opts = {}) => {
    const runs = [...historyToMetrics((store.load() || {}).history), ...readMetrics()].map(normalizeRun);
    let from = 0;
    if (opts.days) { const mx = runs.reduce((m, r) => Math.max(m, r.ts), 0); from = mx - opts.days * 86400000; }
    return analyze(runs, { from, src: opts.src, host: opts.host });
  });

  // ---- AI 分析：把引擎结果交千问，流式回传渲染层（连接参数取 store.settings.ai） ----
  const AI_SYS = '你是接口调试分析助手，服务于一个 SearchApi/媒资方向的开发者。基于给定的请求埋点统计与差异证据，用中文给出：1) 关键异常与最可能的根因（要判断，不要只复述数字）；2) 影响面；3) 下一步排查建议（具体到查哪个参数/接口/环境）。简洁分点，控制在 300 字内。';
  ipcMain.handle('ai:analyze', async (event, { id, kind, filter, key } = {}) => {
    const ai = ((store.load() || {}).settings || {}).ai || {};
    if (!ai.enabled || !ai.baseUrl || !ai.apiKey) {
      return { ok: false, error: 'AI 未配置：请到 设置 → AI 分析 填写 Base URL、API Key 并启用' };
    }
    const runs = [...historyToMetrics((store.load() || {}).history), ...readMetrics()].map(normalizeRun);
    let from = 0;
    const f = filter || {};
    if (f.days) { const mx = runs.reduce((m, r) => Math.max(m, r.ts), 0); from = mx - f.days * 86400000; }
    const stats = analyze(runs, { from, src: f.src, host: f.host });
    const context = buildAiContext(kind, stats, key);
    const messages = [
      { role: 'system', content: AI_SYS },
      { role: 'user', content: context }
    ];
    const sender = event.sender;
    const r = await chatStream({
      id, baseUrl: ai.baseUrl, apiKey: ai.apiKey, model: ai.model, messages,
      onDelta: (text) => { if (sender && !sender.isDestroyed()) sender.send('ai:delta', { id, text }); }
    });
    return r;
  });
  ipcMain.handle('ai:abort', async (event, id) => { abortChat(id); return { ok: true }; });

  // ---- 通用 AI 任务：任务注册表（aiPrompts.cjs）+ 主进程统一脱敏 + 流式回传 + 末尾解析结构化结果 ----
  // ai 参数可选：设置页「测试连接」会传入尚未落盘的最新配置，其余调用方读 store
  ipcMain.handle('ai:task', async (event, { id, kind, context, ai: aiOverride } = {}) => {
    const ai = { ...(((store.load() || {}).settings || {}).ai || {}), ...(aiOverride || {}) };
    if (!ai.enabled || !ai.baseUrl || !ai.apiKey) {
      return { ok: false, error: 'AI 未配置：请到 设置 → AI 分析 填写 Base URL、API Key 并启用' };
    }
    if (!getTask(kind)) return { ok: false, error: `未知的 AI 任务：${kind}` };
    const ctx = { appVersion: app.getVersion(), ...redactContext(context || {}, ai) };
    const messages = buildMessages(kind, ctx);
    const sender = event.sender;
    const r = await chatStream({
      id, baseUrl: ai.baseUrl, apiKey: ai.apiKey, model: ai.model, messages,
      onDelta: (text) => { if (sender && !sender.isDestroyed()) sender.send('ai:delta', { id, text }); }
    });
    if (!r.ok) return r;
    return { ok: true, text: r.text, result: parseResult(r.text) };
  });

  // ---- 响应查询：在本地沙箱里对完整响应执行 data => ... 表达式（不依赖 AI 配置，手写表达式也可用） ----
  ipcMain.handle('ai:eval', async (event, { expr, body } = {}) => {
    try { return evalExpr(expr, body); } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
  });


  // ---- 文件导入 / 导出 ----
  ipcMain.handle('file:export', async (event, { defaultName, content, encoding }) => {
    // 按扩展名生成保存过滤器（支持 json/md/html/txt 等任意扩展名，响应体下载复用此通道）
    const ext = (((defaultName || '').match(/\.([a-z0-9]+)$/i) || [])[1] || 'json').toLowerCase();
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出',
      defaultPath: defaultName || 'export.json',
      filters: [
        { name: ext.toUpperCase() + ' 文件', extensions: [ext] },
        { name: '全部文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    try {
      // encoding='base64' 时按二进制写入（图片等非文本响应体保存）
      if (encoding === 'base64') {
        fs.writeFileSync(result.filePath, Buffer.from(content || '', 'base64'));
      } else {
        fs.writeFileSync(result.filePath, content, 'utf-8');
      }
      return { ok: true, filePath: result.filePath };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  ipcMain.handle('file:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入',
      properties: ['openFile'],
      filters: [{ name: '集合文件', extensions: ['json', 'yaml', 'yml', 'har', 'txt'] }, { name: '全部', extensions: ['*'] }]
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    try {
      const content = fs.readFileSync(result.filePaths[0], 'utf-8');
      return { ok: true, filePath: result.filePaths[0], content };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // ---- 选择本地文件（multipart 文件上传用，仅返回路径与大小） ----
  ipcMain.handle('file:pick', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择文件',
      properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) return { ok: false, canceled: true };
    const filePath = result.filePaths[0];
    try {
      const stat = fs.statSync(filePath);
      return { ok: true, filePath, name: path.basename(filePath), size: stat.size };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  // ---- 新建窗口 ----
  ipcMain.handle('window:new', async () => {
    createWindow();
    return { ok: true };
  });

  // ---- 窗口控制（无边框窗口下与顶栏合并的自定义按钮） ----
  // 一律作用于发起调用的窗口；多窗口时不能操作 mainWindow。
  ipcMain.handle('window:state', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false };
    return windowStatePayload(win);
  });
  ipcMain.handle('window:control', (event, action) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false };
    if (action === 'minimize') {
      if (!win.isMinimizable()) return { ok: false };
      win.minimize();
    } else if (action === 'toggle-maximize') {
      if (win.isFullScreen()) win.setFullScreen(false);
      else if (win.isMaximized()) win.unmaximize();
      else if (win.isMaximizable()) win.maximize();
      else return { ok: false };
    } else if (action === 'close') {
      // 关闭会触发窗口的 close 事件保存位置/尺寸，再用正常退出流程结束会话
      win.close();
      return { ok: true };
    } else {
      return { ok: false, error: '不支持的窗口操作' };
    }
    return windowStatePayload(win);
  });

  // ---- 应用信息 / 编辑命令 / 开发者工具（自定义菜单栏用） ----
  ipcMain.handle('app:version', async () => app.getVersion());
  ipcMain.handle('edit:exec', async (event, command) => {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    const wc = win && !win.isDestroyed() ? win.webContents : null;
    if (!wc || typeof wc[command] !== 'function') return { ok: false };
    wc[command]();
    return { ok: true };
  });
  ipcMain.handle('window:devtools', async () => {
    const win = BrowserWindow.getFocusedWindow() || mainWindow;
    if (win && !win.isDestroyed()) win.webContents.toggleDevTools();
    return { ok: true };
  });

  // ---- 脚本外部编辑：写临时文件用 VSCode 打开，监听保存后回传渲染进程 ----
  const scriptWatchers = new Map(); // token -> 临时文件路径
  ipcMain.handle('script:openExternal', async (event, { name, content }) => {
    try {
      const dir = path.join(os.tmpdir(), 'reqmock-scripts');
      fs.mkdirSync(dir, { recursive: true });
      const token = String(name || 'script').replace(/[^\w-]/g, '_') + '-' + Date.now();
      const file = path.join(dir, token + '.js');
      fs.writeFileSync(file, content || '', 'utf-8');
      // 优先用 VSCode 打开，不可用时回退系统默认编辑器
      const child = spawn('code', [file], { shell: true, detached: true, stdio: 'ignore' });
      child.on('error', () => shell.openPath(file));
      child.on('exit', (code) => { if (code !== 0) shell.openPath(file); });
      child.unref();
      const sender = event.sender;
      fs.watchFile(file, { interval: 500 }, () => {
        try {
          const text = fs.readFileSync(file, 'utf-8');
          if (!sender.isDestroyed()) sender.send('script:changed', { token, content: text });
        } catch (e) { /* 文件可能已被删除 */ }
      });
      scriptWatchers.set(token, file);
      return { ok: true, token, file };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
  ipcMain.handle('script:closeExternal', async (event, token) => {
    const file = scriptWatchers.get(token);
    if (file) {
      fs.unwatchFile(file);
      scriptWatchers.delete(token);
    }
    return { ok: true };
  });
}

app.whenReady().then(() => {
  // 监听 GPU 进程崩溃：写入标记文件，下次启动自动禁用 GPU
  app.on('child-process-gone', (event, details) => {
    if (details.type === 'GPU' || details.name === 'GPU') {
      // 正常退出（如系统休眠恢复时主动重启 GPU 进程）不记为崩溃
      if (details.reason === 'clean-exit') return;
      try {
        fs.writeFileSync(gpuCrashFlag, JSON.stringify({ at: Date.now(), version: app.getVersion(), reason: details.reason, exitCode: details.exitCode }), 'utf-8');
      } catch (e) { /* 忽略 */ }
      // 本次会话里 Chromium 会自动回落到软件合成：通知界面关掉毛玻璃等重效果
      setTimeout(() => {
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('gpu:status', { ...gpuStatus(), accelerated: false });
        }
      }, 300);
    }
  });
  ipcMain.handle('gpu:status', () => gpuStatus());
  // GPU 信息更新（GPU 进程启动完成 / 回落软件渲染）时推送，去抖并只在结果变化时发
  let lastGpuAccel = null;
  let gpuTimer = null;
  app.on('gpu-info-update', () => {
    clearTimeout(gpuTimer);
    gpuTimer = setTimeout(() => {
      const st = gpuStatus();
      if (st.accelerated === lastGpuAccel) return;
      lastGpuAccel = st.accelerated;
      for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('gpu:status', st);
    }, 200);
  });

  // 应用菜单仅保留系统编辑角色（mac 另加 appMenu），菜单 UI 由渲染层自定义集成菜单栏承担；
  // 不挂 windowMenu，避免其 Ctrl+W 等加速器拦截渲染层快捷键体系
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' }
  ]));
  store = new Store(path.join(app.getPath('userData'), 'reqmock-store.json'));
  // 流量埋点：与 store 同目录的独立 JSONL，GUI / Runner / skill CLI 全量捕获
  configureMetrics(path.join(app.getPath('userData'), 'reqmock-metrics.jsonl'));
  try {
    const state = store.load();
    if (state && state.settings && state.settings.accent) setAppIcon(state.settings.accent);
  } catch (e) { /* 启动图标兜底失败不影响主流程 */ }
  mockServer = new MockServer((logEntry) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mock:log', logEntry);
    }
  });
  // 实时连接事件统一推给全部窗口（按连接 id 在渲染层分发）
  const broadcast = (channel) => (evt) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, evt);
    }
  };
  wsManager = new WsManager(broadcast('ws:event'));
  sseManager = new SseManager(broadcast('sse:event'));
  // 自动更新：事件广播到全部窗口，渲染层负责确认下载/安装交互
  initUpdater(broadcast('update:event'));
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (mockServer) {
    mockServer.stop();
  }
  if (wsManager) wsManager.closeAll();
  if (sseManager) sseManager.closeAll();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
