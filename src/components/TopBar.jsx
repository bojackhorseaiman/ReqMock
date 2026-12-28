import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { popoverRise } from '../utils/motionPresets.js';
import { JbIcon } from './Icons.jsx';
import { HighlightText } from './HighlightText.jsx';
import { TOOLS } from './ToolsPanel.jsx';
import { buildRequestIndex, searchRequests } from '../utils/requestSearch.js';

/**
 * 顶部集成菜单栏（软件壳）：Logo + 应用菜单（文件/编辑/视图/工具/帮助）+ 搜索框 + 右侧快捷动作（＋新建 / 环境切换器）
 * 菜单即功能索引：所有核心动作都能从菜单发现，快捷键以 kbd 提示展示
 * 编辑菜单经主进程 webContents 执行，保证与系统一致的复制/粘贴/撤销行为
 * 同时承担无边框窗口的标题栏：空白区域可拖拽，最右侧为最小化 / 最大化还原 / 关闭
 */

/** 顶栏内嵌搜索：结果行内下拉，最多 8 条；更大范围交给 Ctrl+Shift+F 的完整面板 */
const TOP_SEARCH_LIMIT = 8;

const METHOD_TINT = {
  GET: 'green', POST: 'orange', PUT: 'blue', PATCH: 'purple', DELETE: 'red', HEAD: 'cyan', OPTIONS: 'gray'
};

function methodOf(item) {
  return String((item && item.method) || 'GET').toUpperCase();
}

/** 窗口控制图标：12px 细线，与顶栏图标风格保持一致 */
function WindowGlyph({ kind }) {
  const props = {
    className: 'win-ico',
    width: 12,
    height: 12,
    viewBox: '0 0 12 12',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.15,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: 'false'
  };
  if (kind === 'minimize') {
    return <svg {...props}><path d="M2 6h8" /></svg>;
  }
  if (kind === 'maximize') {
    return <svg {...props}><rect x="2" y="2" width="8" height="8" rx="1.4" /></svg>;
  }
  if (kind === 'restore') {
    return (
      <svg {...props}>
        <rect x="1.8" y="3.9" width="6.3" height="6.3" rx="1.1" />
        <path d="M4 3.9V3.1a1.1 1.1 0 0 1 1.1-1.1h4a1.1 1.1 0 0 1 1.1 1.1v4a1.1 1.1 0 0 1-1.1 1.1h-.8" />
      </svg>
    );
  }
  return <svg {...props}><path d="M2.6 2.6l6.8 6.8M9.4 2.6L2.6 9.4" /></svg>;
}

/**
 * 顶栏搜索框：填掉菜单与右侧动作之间的空档。
 * 索引与匹配复用 utils/requestSearch.js，与 Ctrl+Shift+F 浮层结果一致。
 * 空查询不出下拉——没输入的列表只是噪音。
 */
function TopSearch({ collections, onOpenRequest, onOpenFullSearch }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef(null);
  const boxRef = useRef(null);

  const index = useMemo(() => buildRequestIndex(collections), [collections]);
  const results = useMemo(() => searchRequests(index, query, TOP_SEARCH_LIMIT), [index, query]);
  const q = query.trim();
  // 结果变短时把光标夹回合法范围
  const active = results.length ? Math.min(cursor, results.length - 1) : 0;

  useEffect(() => { setCursor(0); }, [q]);

  // 点击搜索框外部：收起下拉（保留已输入内容，便于再点回来接着看）
  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (!(e.target instanceof Element)) return;
      if (boxRef.current && boxRef.current.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = (item) => {
    if (!item) return;
    setOpen(false);
    setQuery('');
    if (inputRef.current) inputRef.current.blur();
    onOpenRequest && onOpenRequest(item.request);
  };

  const closeAll = () => {
    setQuery('');
    setOpen(false);
    if (inputRef.current) inputRef.current.blur();
  };

  const onKeyDown = (e) => {
    if (e.nativeEvent && e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (q && results.length) setCursor((c) => (c + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (q && results.length) setCursor((c) => (c - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (q && results[active]) pick(results[active]);
      else if (q) {
        setOpen(false);
        if (inputRef.current) inputRef.current.blur();
        onOpenFullSearch && onOpenFullSearch(query);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeAll();
    }
  };

  return (
    <div className="top-search" ref={boxRef}>
      <span className="top-search-icon"><JbIcon name="search" size={13} /></span>
      <input
        ref={inputRef}
        className="top-search-input"
        placeholder="搜索请求（名称 / URL / 参数 / Header）"
        value={query}
        spellCheck={false}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {q ? (
        <button
          className="top-search-tail top-search-clear"
          title="清空"
          tabIndex={-1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { setQuery(''); if (inputRef.current) inputRef.current.focus(); }}
        ><JbIcon name="close" size={12} /></button>
      ) : (
        <button
          className="top-search-tail top-search-kbd"
          title="打开完整搜索面板（搜索范围相同，结果不分页）"
          tabIndex={-1}
          onClick={() => { setOpen(false); if (inputRef.current) inputRef.current.blur(); onOpenFullSearch && onOpenFullSearch(); }}
        >Ctrl+Shift+F</button>
      )}

      {open && q && (
        <div className="top-search-pop top-search-spot">
          {results.length === 0 ? (
            <div className="top-search-empty">
              <span className="palette-empty-icon top-search-empty-icon"><JbIcon name="search" size={19} /></span>
              <div>
                <div className="top-search-empty-title">没有找到匹配「{q}」的请求</div>
                <div className="top-search-empty-desc">可按名称、URL、方法、参数或 Header 搜索，按 Enter 在完整面板中重试</div>
              </div>
            </div>
          ) : (
            <div className="top-search-pop-head">
              <span>匹配请求</span>
              <span className="palette-group-count">{results.length}{results.length >= TOP_SEARCH_LIMIT ? '+' : ''}</span>
            </div>
          )}
          {results.map((item, i) => (
            <div
              key={item.id || i}
              className={`top-search-item top-search-spot-item ${i === active ? 'active' : ''}`}
              onMouseMove={() => { if (active !== i) setCursor(i); }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(item)}
            >
              <span className={`palette-icon top-search-spot-icon palette-tint-${METHOD_TINT[methodOf(item)] || 'blue'}`} aria-hidden="true">
                <JbIcon name="file" size={15} />
              </span>
              <span className="top-search-main">
                <span className="top-search-title-row">
                  <span className={`palette-method method method-${methodOf(item)}`}>{methodOf(item)}</span>
                  <span className="top-search-name" title={item.name}><HighlightText text={item.name} query={query} /></span>
                </span>
                <span className="top-search-url" title={item.url}><HighlightText text={item.url} query={query} /></span>
              </span>
              <span className="top-search-path" title={item.path}>{item.path}</span>
              {i === active && <span className="palette-enter top-search-enter" aria-hidden="true">↵</span>}
            </div>
          ))}
          <div
            className="top-search-more top-search-spot-more"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { setOpen(false); if (inputRef.current) inputRef.current.blur(); onOpenFullSearch && onOpenFullSearch(query); }}
          >
            <span>在完整搜索面板中查看全部</span>
            <kbd className="palette-kbd">Ctrl Shift F</kbd>
            <span className="top-search-more-arrow">↗</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** 菜单模型：sep 分隔线；kbd 快捷键提示；icon 为 JetBrains 图标名 */
function buildMenus(handlers) {
  return [
    {
      key: 'file', label: '文件', items: [
        { label: '新建 HTTP 请求', kbd: 'Ctrl+T', onClick: handlers.onNewRequest },
        { label: '新建 WebSocket 连接', onClick: handlers.onNewWs },
        { label: '新建 SSE 连接', onClick: handlers.onNewSse },
        { label: '新建 Mock 路由', onClick: handlers.onNewMockRoute },
        { label: '新建环境', onClick: handlers.onNewEnv },
        { sep: true },
        { label: '导入 cURL / 报文…', onClick: handlers.onImportCurl },
        { label: '导入文件…', onClick: handlers.onImportFile },
        { label: '导出工作区…', onClick: handlers.onExportAll },
        { label: '备份数据…', onClick: handlers.onBackup },
        { sep: true },
        { label: '新建窗口', kbd: 'Ctrl+Shift+N', onClick: () => window.api.newWindow() }
      ]
    },
    {
      key: 'edit', label: '编辑', items: [
        { label: '撤销', kbd: 'Ctrl+Z', onClick: () => window.api.editExec('undo') },
        { label: '重做', kbd: 'Ctrl+Y', onClick: () => window.api.editExec('redo') },
        { sep: true },
        { label: '剪切', kbd: 'Ctrl+X', onClick: () => window.api.editExec('cut') },
        { label: '复制', kbd: 'Ctrl+C', onClick: () => window.api.editExec('copy') },
        { label: '粘贴', kbd: 'Ctrl+V', onClick: () => window.api.editExec('paste') },
        { label: '全选', kbd: 'Ctrl+A', onClick: () => window.api.editExec('selectAll') }
      ]
    },
    {
      key: 'view', label: '视图', items: [
        { label: '切换请求/响应布局', onClick: handlers.onToggleLayout },
        { label: '切换控制台', onClick: handlers.onToggleConsole },
        { label: '切换侧栏', kbd: 'Alt+1', onClick: handlers.onToggleSidebar },
        { label: '快速操作中心', kbd: 'Ctrl+K', onClick: handlers.onOpenPalette },
        { label: '全局搜索', kbd: 'Ctrl+Shift+F', onClick: handlers.onOpenFullSearch },
        { sep: true },
        { label: '开发者工具', onClick: () => window.api.toggleDevtools() }
      ]
    },
    {
      key: 'tools', label: '工具', items: [
        { label: 'Mock 服务面板', icon: 'services', onClick: handlers.onOpenMock },
        { label: 'Cookie 管理器', icon: 'archive', onClick: handlers.onOpenCookies },
        { sep: true },
        ...TOOLS.map((t) => ({ label: t.label, icon: t.icon, onClick: () => handlers.onOpenTool(t.key) }))
      ]
    },
    {
      key: 'help', label: '帮助', items: [
        { label: '快捷键速查', kbd: 'F1', onClick: handlers.onKbd },
        { label: '欢迎与入门', onClick: handlers.onOpenWelcome },
        { sep: true },
        { label: '检查更新…', icon: 'update', onClick: handlers.onCheckUpdate },
        { label: '关于 ReqMock', icon: 'info', onClick: handlers.onAbout }
      ]
    }
  ];
}

export default function TopBar(props) {
  const {
    environments, activeEnvId, globals = [], onActivateEnv, onOpenGlobals, onManageEnvs,
    onNewRequest, onNewWs, onNewSse, onNewMockRoute, onNewEnv, onImportCurl, onImportFile,
    collections = [], onOpenRequest, onOpenFullSearch
  } = props;
  // 当前展开的下拉菜单：菜单 key | 'new' | 'env' | null
  const [menu, setMenu] = useState(null);
  // 环境变量快速预览（悬停延时展示，菜单展开时不叠加）
  const [envPreview, setEnvPreview] = useState(false);
  // 窗口是否为最大化（无边框模式下用于切换“最大化 / 还原”图标）
  const [winMaximized, setWinMaximized] = useState(false);
  const previewTimer = useRef(null);

  // preload 在旧版主进程下没有这些字段，此时保持原生标题栏、不渲染自定义按钮
  const api = typeof window !== 'undefined' ? window.api : null;
  const isMac = !!(api && api.platform === 'darwin');
  const hasWindowControls = !!(api && api.framelessWindow && typeof api.windowControl === 'function');

  useEffect(() => {
    if (!hasWindowControls) return undefined;
    let alive = true;
    const sync = (state) => {
      if (alive && state && typeof state.maximized === 'boolean') setWinMaximized(state.maximized);
    };
    // 查询初始状态 + 订阅后续变化（双击拖拽区、Win+↑、贴靠等由主进程推送）
    try {
      const pending = api.windowState && api.windowState();
      if (pending && typeof pending.then === 'function') pending.then(sync).catch(() => {});
    } catch (e) { /* 查询失败时保留当前图标 */ }
    const unsubscribe = typeof api.onWindowState === 'function' ? api.onWindowState(sync) : null;
    return () => {
      alive = false;
      if (typeof unsubscribe === 'function') unsubscribe();
    };
  }, [hasWindowControls]);

  const handleWindowControl = async (action) => {
    if (!api || typeof api.windowControl !== 'function') return;
    try {
      const state = await api.windowControl(action);
      if (state && typeof state.maximized === 'boolean') setWinMaximized(state.maximized);
    } catch (e) { /* 窗口操作失败时保持当前图标 */ }
  };

  // 菜单展开后：点击弹层外部或按 Esc 自动关闭（触发按钮自身除外，避免关闭后又被切换重开）
  useEffect(() => {
    if (!menu) return;
    const onMouseDown = (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest('.topbar-menu') || e.target.closest('[data-topbar-toggle]')) return;
      setMenu(null);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMenu(null);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menu]);

  const activeEnv = environments.find((e) => e.id === activeEnvId) || null;
  /** 菜单项点击：先收起菜单再执行动作 */
  const pick = (fn) => () => { setMenu(null); fn && fn(); };

  // 预览内容：激活环境变量（同名覆盖全局）+ 全局变量，最多展示 12 条
  const envVars = activeEnv ? (activeEnv.variables || []).filter((v) => v.key) : [];
  const envKeys = new Set(envVars.map((v) => v.key));
  const globalVars = (globals || []).filter((v) => v.key && !envKeys.has(v.key));
  const previewVars = [
    ...envVars.map((v) => ({ ...v, scope: 'env' })),
    ...globalVars.map((v) => ({ ...v, scope: 'global' }))
  ];

  const startPreview = () => {
    if (menu) return;
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => setEnvPreview(true), 350);
  };
  const stopPreview = () => {
    clearTimeout(previewTimer.current);
    setEnvPreview(false);
  };

  const menus = buildMenus(props);

  return (
    <div className={`top-bar${isMac ? ' is-mac' : ''}`}>
      <span className="top-logo" aria-label="ReqMock">
        <span className="top-logo-mark" aria-hidden="true">R</span>
        <span className="top-logo-text">ReqMock</span>
      </span>

      {/* 应用菜单：文件 / 编辑 / 视图 / 工具 / 帮助 */}
      <nav className="top-menubar" aria-label="应用菜单">
        {menus.map((m) => (
          <span key={m.key} className="top-menu-anchor">
            <button
              className={`top-menu-btn ${menu === m.key ? 'open' : ''}`}
              data-topbar-toggle
              onClick={() => setMenu(menu === m.key ? null : m.key)}
              onMouseEnter={() => { if (menu && menu !== m.key) setMenu(m.key); }}
            >{m.label}</button>
            <AnimatePresence>
              {menu === m.key && (
                <motion.div className="ctx-menu topbar-menu" {...popoverRise}>
                  {m.items.map((it, i) => (
                    it.sep ? <div key={i} className="ctx-sep" /> : (
                      <div key={i} className="ctx-item" onClick={pick(it.onClick)}>
                        {it.icon && <JbIcon name={it.icon} size={14} className="ctx-icon" />}
                        <span className="ctx-label">{it.label}</span>
                        {it.kbd && <span className="ctx-kbd">{it.kbd}</span>}
                      </div>
                    )
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </span>
        ))}
      </nav>

      {/* 搜索框：占掉菜单与右侧动作之间的空档（原来是纯占位 spacer） */}
      <div className="top-search-wrap">
        <TopSearch
          collections={collections}
          onOpenRequest={onOpenRequest}
          onOpenFullSearch={onOpenFullSearch}
        />
      </div>

      <span className="top-menu-anchor">
        <button
          className="btn-new"
          data-topbar-toggle
          title="新建请求 / 连接 / Mock 路由 / 环境"
          onClick={() => setMenu(menu === 'new' ? null : 'new')}
        ><JbIcon name="add" size={13} /> 新建 <JbIcon name="caret-down" size={10} className="caret-icon" /></button>
        <AnimatePresence>
          {menu === 'new' && (
            <motion.div className="ctx-menu topbar-menu topbar-menu-right" {...popoverRise}>
              <div className="ctx-item" onClick={pick(onNewRequest)}>HTTP 请求<span className="ctx-kbd">Ctrl+T</span></div>
              <div className="ctx-item" onClick={pick(onNewWs)}>WebSocket 连接</div>
              <div className="ctx-item" onClick={pick(onNewSse)}>SSE 连接</div>
              <div className="ctx-item" onClick={pick(onNewMockRoute)}>Mock 路由</div>
              <div className="ctx-item" onClick={pick(onNewEnv)}>环境</div>
              <div className="ctx-sep" />
              <div className="ctx-item" onClick={pick(onImportCurl)}>导入 cURL / 报文…</div>
              <div className="ctx-item" onClick={pick(onImportFile)}>导入文件…</div>
            </motion.div>
          )}
        </AnimatePresence>
      </span>

      <span className="top-menu-anchor" onMouseEnter={startPreview} onMouseLeave={stopPreview}>
        <button
          className={`env-switcher ${activeEnv ? 'on' : ''}`}
          data-topbar-toggle
          style={activeEnv && activeEnv.color ? { '--env-accent': activeEnv.color } : undefined}
          title="切换激活环境（Ctrl+E 循环切换）"
          onClick={() => { stopPreview(); setMenu(menu === 'env' ? null : 'env'); }}
        >
          <span className="env-color-dot" style={{ background: activeEnv && activeEnv.color ? activeEnv.color : 'currentColor' }} />
          {activeEnv ? activeEnv.name : '无环境'} <JbIcon name="caret-down" size={10} className="caret-icon" />
        </button>
        {envPreview && !menu && (
          <div className="ctx-menu topbar-menu topbar-menu-right env-preview-pop">
            <div className="env-preview-title">
              {activeEnv ? `环境「${activeEnv.name}」` : '未激活环境'}（悬停预览，点击切换）
            </div>
            {previewVars.length === 0 && <div className="empty-hint">暂无可用变量</div>}
            {previewVars.slice(0, 12).map((v) => (
              <div key={v.scope + ':' + v.key} className="env-preview-row" title={`${v.key} = ${v.value}`}>
                <span className="env-preview-scope"><JbIcon name={v.scope === 'env' ? 'earth' : 'galaxy'} size={12} /></span>
                <span className="env-preview-key">{v.key}</span>
                <span className="env-preview-val">{v.secret ? '••••••' : String(v.value ?? '')}</span>
              </div>
            ))}
            {previewVars.length > 12 && <div className="env-hint">共 {previewVars.length} 个变量，仅展示前 12 个</div>}
          </div>
        )}
        <AnimatePresence>
          {menu === 'env' && (
            <motion.div className="ctx-menu topbar-menu topbar-menu-right" {...popoverRise}>
              <div className="ctx-item" data-menu-default={!activeEnvId ? 'true' : undefined} onClick={pick(() => onActivateEnv(null))}>
                <span className="ctx-check">{!activeEnvId ? <JbIcon name="checkmark" size={12} /> : ''}</span>无环境
              </div>
              {environments.map((env) => (
                <div key={env.id} className="ctx-item" data-menu-default={env.id === activeEnvId ? 'true' : undefined} onClick={pick(() => onActivateEnv(env.id))}>
                  <span className="ctx-check">{env.id === activeEnvId ? <JbIcon name="checkmark" size={12} /> : ''}</span>
                  {env.color && <span className="ctx-dot" style={{ background: env.color }} />}
                  <span className="ctx-label">{env.name}</span>
                  <span className="ctx-kbd">{(env.variables || []).filter((v) => v.key).length}</span>
                </div>
              ))}
              {environments.length === 0 && (
                <div className="ctx-item" onClick={pick(onNewEnv)}>＋ 新建环境…</div>
              )}
              <div className="ctx-sep" />
              <div className="ctx-item" onClick={pick(onOpenGlobals)}><JbIcon name="galaxy" size={14} className="ctx-icon" />全局变量</div>
              <div className="ctx-item" onClick={pick(onManageEnvs)}><JbIcon name="pencil" size={14} className="ctx-icon" />管理环境…</div>
            </motion.div>
          )}
        </AnimatePresence>
      </span>

      {hasWindowControls && (
        <div className="win-controls" role="group" aria-label="窗口控制">
          <button
            type="button"
            className="win-btn"
            title="最小化"
            aria-label="最小化窗口"
            onClick={() => handleWindowControl('minimize')}
          >
            <WindowGlyph kind="minimize" />
          </button>
          <button
            type="button"
            className="win-btn"
            title={winMaximized ? '还原窗口' : '最大化窗口'}
            aria-label={winMaximized ? '还原窗口' : '最大化窗口'}
            aria-pressed={winMaximized}
            onClick={() => handleWindowControl('toggle-maximize')}
          >
            <WindowGlyph kind={winMaximized ? 'restore' : 'maximize'} />
          </button>
          <button
            type="button"
            className="win-btn win-close"
            title="关闭（Alt+F4）"
            aria-label="关闭窗口"
            onClick={() => handleWindowControl('close')}
          >
            <WindowGlyph kind="close" />
          </button>
        </div>
      )}
    </div>
  );
}
