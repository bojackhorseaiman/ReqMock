import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion } from 'framer-motion';
import { TOOLS } from './ToolsPanel.jsx';
import { JbIcon } from './Icons.jsx';
import { HighlightText } from './HighlightText.jsx';
import {
  addRecentId, buildPaletteView, loadRecentIds, saveRecentIds
} from '../utils/commandPaletteUtil.js';
import { useFocusTrap } from '../hooks/useFocusTrap.js';

/**
 * 聚光灯式快速操作中心（Ctrl+K / Ctrl+Shift+A）：
 * 跨集合请求、历史记录、环境、Mock 路由、工具与常用命令的统一入口。
 * 无关键字时展示最近使用 → 快捷操作 → 最近请求；有关键字时按相关性分组显示。
 */

const TYPE_TAG = {
  command: '命令', request: '请求', env: '环境', mock: 'Mock', tool: '工具', history: '历史'
};

const TYPE_ICON = {
  command: 'play', request: 'file', env: 'earth', mock: 'cloud', tool: 'activity', history: 'history'
};

const METHOD_TINT = {
  GET: 'green', POST: 'orange', PUT: 'blue', PATCH: 'purple', DELETE: 'red', HEAD: 'cyan', OPTIONS: 'gray'
};

export default function CommandPalette(props) {
  const {
    collections, environments, history, mock,
    onClose, onOpenRequest, onOpenEnv, onSelectRoute,
    onOpenTool, onNewTab, onNewWs, onNewSse, onOpenMock, onOpenCookies,
    onOpenSettings, onActivateEnv, activeEnvId,
    onSaveCurrent, onSendCurrent, onImportCurl, onToggleLayout
  } = props;

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [recentIds, setRecentIds] = useState(() => loadRecentIds(typeof window !== 'undefined' ? window.localStorage : null));
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const pickedRef = useRef(false);
  const dialogRef = useRef(null);

  useFocusTrap(dialogRef, {
    onEscape: onClose,
    initialFocusRef: inputRef,
    shouldRestoreFocus: () => !pickedRef.current
  });

  // ---- 建立可搜索索引（id 稳定，用于最近使用记忆） ----
  const index = useMemo(() => {
    const items = [
      {
        id: 'cmd:send-current', type: 'command', label: '发送当前请求', sub: '立即使用当前标签的 URL、参数与脚本',
        hint: 'Shift+F10', icon: 'play', tint: 'green',
        keywords: ['send', 'run', 'play', '发送', '运行', '请求', '当前'],
        run: () => onSendCurrent && onSendCurrent()
      },
      {
        id: 'cmd:save-current', type: 'command', label: '保存当前请求', sub: '已入集合则原地保存，否则选择位置',
        hint: 'Ctrl+S', icon: 'archive', tint: 'blue',
        keywords: ['save', '保存', '入库', '存储'],
        run: () => onSaveCurrent && onSaveCurrent()
      },
      {
        id: 'cmd:import-curl', type: 'command', label: '导入 cURL / 报文', sub: '把 cURL 或原始 HTTP 报文变成请求',
        icon: 'import', tint: 'green', keywords: ['import', 'curl', 'http', '导入', '报文', '粘贴'],
        run: () => onImportCurl && onImportCurl()
      },
      {
        id: 'cmd:toggle-layout', type: 'command', label: '切换请求 / 响应布局', sub: '上下分栏与左右分栏互换',
        icon: 'wrap', tint: 'purple', keywords: ['layout', 'split', 'vertical', 'horizontal', '布局', '分栏', '切换'],
        run: () => onToggleLayout && onToggleLayout()
      },
      {
        id: 'cmd:new-request', type: 'command', label: '新建请求标签', sub: '从空白请求开始调试',
        hint: 'Ctrl+T', icon: 'add', tint: 'blue',
        keywords: ['new', 'create', 'request', '新建', '请求', '标签'],
        run: () => onNewTab()
      },
      {
        id: 'cmd:new-ws', type: 'command', label: '新建 WebSocket 连接', sub: '实时双向消息调试',
        icon: 'link', tint: 'purple', keywords: ['new', 'ws', 'websocket', '新建', '实时', '连接'],
        run: () => onNewWs()
      },
      {
        id: 'cmd:new-sse', type: 'command', label: '新建 SSE 连接', sub: '服务端事件流调试',
        icon: 'activity', tint: 'cyan', keywords: ['new', 'sse', 'eventsource', '新建', '实时', '事件流'],
        run: () => onNewSse()
      },
      {
        id: 'cmd:open-mock', type: 'command', label: '打开 Mock 服务面板', sub: '模板、脚本与条件路由',
        icon: 'cloud', tint: 'green', keywords: ['mock', 'server', 'mock服务', '服务', '路由', '模拟'],
        run: () => onOpenMock()
      },
      {
        id: 'cmd:open-cookies', type: 'command', label: '打开 Cookie 管理器', sub: '查看、搜索与清理 Cookie',
        icon: 'lock', tint: 'orange', keywords: ['cookie', 'cookies', '饼干', '管理器'],
        run: () => onOpenCookies()
      },
      {
        id: 'cmd:open-settings', type: 'command', label: '打开设置', sub: '外观、编辑器、网络与 AI 助手',
        icon: 'settings', tint: 'gray', keywords: ['settings', 'preferences', 'theme', '外观', '主题', '偏好', '配置'],
        run: () => onOpenSettings()
      }
    ];
    for (const env of environments || []) {
      const isCurrent = env.id === activeEnvId;
      items.push({
        id: `cmd:env:${env.id}`, type: 'command', label: `切换环境：${env.name}`,
        sub: isCurrent ? '当前环境' : '立即切换并生效', icon: 'earth', tint: isCurrent ? 'green' : 'blue',
        keywords: ['env', 'environment', '环境', '切换', env.name, isCurrent ? 'current 当前' : ''],
        run: () => onActivateEnv(env.id)
      });
    }
    // 集合请求（带路径）
    const walk = (node, path) => {
      const cur = [...path, node.name];
      for (const r of node.requests || []) {
        const method = String(r.method || 'GET').toUpperCase();
        items.push({
          id: `request:${r.id}`, type: 'request', label: r.name || r.url, sub: cur.join(' › '),
          method, url: r.url, icon: 'file', tint: METHOD_TINT[method] || 'blue',
          keywords: ['request', 'api', '请求', '接口', r.id],
          run: () => onOpenRequest(r)
        });
      }
      for (const f of node.folders || []) walk(f, cur);
    };
    for (const c of collections || []) walk(c, []);
    // 环境
    for (const env of environments || []) {
      items.push({
        id: `env:${env.id}`, type: 'env', label: env.name, sub: '环境变量',
        icon: 'parameters', tint: 'green', keywords: ['env', 'environment', '环境', '变量'],
        run: () => onOpenEnv(env.id)
      });
    }
    // Mock 路由
    for (const route of mock.routes || []) {
      items.push({
        id: `mock:${route.id}`, type: 'mock', label: route.name || route.path,
        sub: `Mock · ${route.method || 'ANY'} ${route.path || ''}`, method: route.method,
        icon: 'cloud', tint: 'green', keywords: ['mock', 'route', '路由', '接口'],
        run: () => onSelectRoute(route.id)
      });
    }
    // 工具
    for (const t of TOOLS) {
      items.push({
        id: `tool:${t.key}`, type: 'tool', label: t.label, sub: t.desc,
        icon: t.icon || 'activity', tint: 'purple', keywords: ['tool', 'tools', '工具', '分析', t.key],
        run: () => onOpenTool(t.key)
      });
    }
    // 历史（最近 20 条）
    for (const h of (history || []).slice(0, 20)) {
      const method = String(h.method || 'GET').toUpperCase();
      items.push({
        id: `history:${h.id || `${h.time}-${h.url}`}`, type: 'history', label: h.url || '(空)',
        sub: `历史 · ${String(h.status)}`, method, url: h.url,
        icon: 'history', tint: 'gray', keywords: ['history', 'recent', '历史', '最近发送'],
        run: () => onOpenRequest(h)
      });
    }
    return items;
  }, [
    collections, environments, history, mock, activeEnvId,
    onSaveCurrent, onSendCurrent, onImportCurl, onToggleLayout,
    onNewTab, onNewWs, onNewSse, onOpenMock, onOpenCookies, onOpenSettings,
    onActivateEnv, onOpenRequest, onOpenEnv, onSelectRoute, onOpenTool
  ]);

  const view = useMemo(
    () => buildPaletteView(index, query, recentIds),
    [index, query, recentIds]
  );
  const { groups, flat } = view;
  const recentSet = useMemo(() => new Set(recentIds), [recentIds]);
  const activeEnv = (environments || []).find((e) => e.id === activeEnvId);

  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => {
    setCursor((c) => Math.min(c, Math.max(0, flat.length - 1)));
  }, [flat.length]);

  // 光标项保持可见（按 data 属性查找，兼容分组标题与空状态）
  useEffect(() => {
    const el = listRef.current && listRef.current.querySelector(`[data-palette-index="${cursor}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [cursor, groups]);

  const persistRecent = (next) => {
    setRecentIds(next);
    saveRecentIds(next, typeof window !== 'undefined' ? window.localStorage : null);
  };

  const pick = (item) => {
    if (!item) return;
    pickedRef.current = true;
    persistRecent(addRecentId(recentIds, item.id));
    onClose();
    if (typeof item.run === 'function') item.run();
  };

  const refocusInput = () => { if (inputRef.current) inputRef.current.focus(); };
  const clearQuery = () => { setQuery(''); refocusInput(); };
  const useSuggestion = (text) => { setQuery(text); refocusInput(); };

  const onKeyDown = (e) => {
    if (e.nativeEvent && e.nativeEvent.isComposing) return; // 中文输入法组词中不误触
    const len = flat.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (len) setCursor((c) => (c + 1) % len);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (len) setCursor((c) => (c - 1 + len) % len);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      if (len) setCursor((c) => Math.min(len - 1, c + 5));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      if (len) setCursor((c) => Math.max(0, c - 5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (len) setCursor(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (len) setCursor(len - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[cursor]) pick(flat[cursor]);
    }
  };

  const panelInitial = { opacity: 0, y: -18, scale: 0.94 };
  const panelAnimate = { opacity: 1, y: 0, scale: 1 };
  const panelExit = { opacity: 0, y: -10, scale: 0.97 };
  const panelTransition = { type: 'spring', stiffness: 460, damping: 34, mass: 0.8 };

  return (
    <motion.div
      className="palette-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="快速操作"
        initial={panelInitial}
        animate={panelAnimate}
        exit={panelExit}
        transition={panelTransition}
      >
        <div className="palette-search">
          <span className="palette-search-icon" aria-hidden="true"><JbIcon name="search" size={19} /></span>
          <input
            ref={inputRef}
            className="palette-input"
            placeholder="搜索请求、环境、工具，或输入你要做的事…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoComplete="off"
            role="combobox"
            aria-label="搜索快速操作"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={flat[cursor] ? `palette-opt-${cursor}` : undefined}
          />
          {query && (
            <button type="button" className="palette-clear" title="清空搜索" aria-label="清空搜索" onClick={clearQuery}>
              <JbIcon name="close" size={12} />
            </button>
          )}
          <button type="button" className="palette-esc" title="关闭 (Esc)" onClick={onClose}>esc</button>
        </div>

        <div className="palette-results" id="palette-results" role="listbox" aria-label="搜索结果" ref={listRef}>
          {flat.length === 0 && (
            <div className="palette-empty">
              <div className="palette-empty-icon"><JbIcon name="search" size={24} /></div>
              <div className="palette-empty-title">没有找到“{query.trim()}”</div>
              <div className="palette-empty-desc">换个关键词试试，或从下面选一个开始</div>
              <div className="palette-suggestions">
                {['GET', '环境', 'Mock', 'Cookie'].map((s) => (
                  <button key={s} type="button" className="palette-suggestion" onMouseDown={(e) => e.preventDefault()} onClick={() => useSuggestion(s)}>{s}</button>
                ))}
              </div>
            </div>
          )}
          {groups.map((group) => (
            <section className="palette-group" key={group.key} aria-label={group.title}>
              <div className="palette-group-title">
                <span>{group.title}</span>
                <span className="palette-group-count">{group.items.length}</span>
              </div>
              {group.items.map((item) => {
                const active = item._index === cursor;
                return (
                  <div
                    key={item.id}
                    id={`palette-opt-${item._index}`}
                    data-palette-index={item._index}
                    role="option"
                    aria-selected={active}
                    className={`palette-item${active ? ' palette-item-active' : ''}`}
                    onMouseMove={() => { if (cursor !== item._index) setCursor(item._index); }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(item)}
                  >
                    {active && (
                      <motion.span
                        layoutId="palette-active-bg"
                        className="palette-active-bg"
                        transition={{ type: 'spring', stiffness: 520, damping: 36, mass: 0.7 }}
                      />
                    )}
                    <span className={`palette-icon palette-tint-${item.tint || 'blue'}`} aria-hidden="true">
                      <JbIcon name={item.icon || TYPE_ICON[item.type] || 'file'} size={17} />
                    </span>
                    <div className="palette-main">
                      <div className="palette-title-row">
                        {item.method && <span className={`palette-method method method-${item.method}`}>{item.method}</span>}
                        <span className="palette-label" title={item.url || item.label}>
                          <HighlightText text={item.label} query={view.query} />
                        </span>
                        {recentSet.has(item.id) && <span className="palette-recent-dot" title="最近使用" aria-label="最近使用" />}
                      </div>
                      {item.sub && <div className="palette-sub" title={item.sub}>{item.sub}</div>}
                    </div>
                    <div className="palette-trail">
                      {item.hint
                        ? <kbd className="palette-kbd">{item.hint.replace(/\+/g, ' ')}</kbd>
                        : <span className={`palette-tag palette-tag-${item.type}`}>{TYPE_TAG[item.type]}</span>}
                      <span className="palette-enter" aria-hidden="true">↵</span>
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>

        <div className="palette-footer">
          <div className="palette-context">
            <span className={`palette-context-dot${activeEnv ? ' on' : ''}`} />
            {activeEnv ? <>当前环境 <strong>{activeEnv.name}</strong></> : '未选择环境'}
            <span className="palette-context-sep">·</span>
            {flat.length} 项
          </div>
          <div className="palette-keyhints">
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
            <span><kbd>↵</kbd> 打开</span>
            <span><kbd>esc</kbd> 关闭</span>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
