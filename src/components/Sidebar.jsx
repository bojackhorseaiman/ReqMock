import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { badgeSpring, paneSlide } from '../utils/motionPresets.js';
import CollectionsPopover from './CollectionsPopover.jsx';
 import { TOOLS } from './ToolsPanel.jsx';
import { JbIcon } from './Icons.jsx';

/**
 * 左侧导航（Reqable 式布局）：
 * - 活动栏（窄图标竖条）：切换导航面板内容，底部为主题/设置/新窗口
 * - 导航面板（可折叠）：集合树 / 环境列表 / Mock 路由 / 历史 / Cookie 域 / 工具列表
 * 面板中的条目不直接占据主区，而是在主区以标签页打开
 */
const ACTIVITIES = [
  { key: 'collections', icon: 'folder', label: 'API 集合' },
  { key: 'env', icon: 'parameters', label: '环境变量' },
  { key: 'mocks', icon: 'cloud', label: 'Mock 服务' },
  { key: 'cookies', icon: 'data', label: 'Cookie' },
  { key: 'history', icon: 'time', label: '历史记录' },
  { key: 'tools', icon: 'magic-wand', label: '工具箱' }
];
const TOOL_TONES = ['blue', 'orange', 'purple', 'green'];

/** 右键菜单坐标夹在视口内；菜单经 portal 挂到 body，坐标即视口坐标。 */
function clampMenuPoint(x, y, width = 220, height = 200) {
  return {
    x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    y: Math.max(8, Math.min(y, window.innerHeight - height - 8))
  };
}

export default function Sidebar(props) {
  const {
    activity, panelOpen, onActivity, onTogglePanel,
    collections, environments, activeEnvId,
    history, mock, mockRunning, selectedRouteId,
    cookieJar, curTab, activeRequestId, onToast,
    onOpenRequest, onNewRequest, onNewCollection,
    onImport, onImportContent, onExportAll,
    onOpenEnv, onNewEnv, onExportEnvs,
    onDeleteEnv,
    onSelectRoute, onAddRoute, onOpenMock, onRouteToRequest, onDeleteRoute,
    onOpenCookies, onOpenTool,
    onOpenHistory, onDeleteHistory, onClearHistory, onCopyHistoryCurl,
    settings, onChangeSettings, onOpenSettings,
    noticeUnread, onToggleNotices,
    reveal, onRevealRequest,
    collectionsOpen, onToggleCollections, onCloseCollections
  } = props;

  // 环境面板拖拽高亮状态
  const [envDragOver, setEnvDragOver] = useState(false);
  // 环境列表右键菜单：{ env, x, y }
  const [envMenu, setEnvMenu] = useState(null);
  // Mock 路由右键菜单：{ route, x, y }
  const [routeMenu, setRouteMenu] = useState(null);
  useEffect(() => {
    if (!envMenu) return undefined;
    const close = () => setEnvMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') setEnvMenu(null); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [envMenu]);
  useEffect(() => {
    if (!routeMenu) return undefined;
    const close = () => setRouteMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') setRouteMenu(null); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [routeMenu]);
  // 「API 集合」改为浮层：活动项是 collections 时不显示侧栏
  const showPanel = panelOpen && activity !== 'collections';
  // 集合浮层是最上层导航：它打开时不显示底层导航项的激活态，避免两个图标同时高亮
  const activeActivity = collectionsOpen ? 'collections' : (showPanel ? activity : null);
  const barRef = useRef(null);
  const colBtnRef = useRef(null);

  /**
   * Dock 放大：鼠标在活动栏上移动时，附近的图标放大（最大 1.22 倍）。
   * 上组以顶部为锚向下长、下组以底部为锚向上长，互相不挤出活动栏。
   * 用布局位置（offsetTop，不受 transform 影响）计算，直接改 style，不触发重渲染。
   */
  const dockMove = (e) => {
    const bar = barRef.current;
    if (!bar) return;
    const y = e.clientY - bar.getBoundingClientRect().top;
    const btns = [...bar.querySelectorAll('.activity-btn')];
    const groups = [btns.filter((b) => b.dataset.dock === 'top'), btns.filter((b) => b.dataset.dock !== 'top')];
    groups.forEach((g, gi) => {
      const sc = g.map((b) => {
        const d = Math.min(1, Math.abs(y - (b.offsetTop + b.offsetHeight / 2)) / 80);
        return 1 + 0.22 * (1 + Math.cos(Math.PI * d)) / 2;
      });
      const ext = g.map((b, i) => b.offsetHeight * (sc[i] - 1));
      g.forEach((b, i) => {
        const ty = gi === 0
          ? ext.slice(0, i).reduce((a, x) => a + x, 0) + ext[i] / 2
          : -(ext.slice(i + 1).reduce((a, x) => a + x, 0) + ext[i] / 2);
        b.style.transform = sc[i] > 1.001 ? `translateY(${ty.toFixed(2)}px) scale(${sc[i].toFixed(3)})` : '';
      });
    });
  };
  const dockLeave = () => {
    if (barRef.current) barRef.current.querySelectorAll('.activity-btn').forEach((b) => { b.style.transform = ''; });
  };
  const pressBounce = (el) => {
    if (!el) return;
    el.classList.remove('dock-press'); void el.offsetWidth; el.classList.add('dock-press');
    setTimeout(() => el.classList.remove('dock-press'), 520);
  };
  // 侧栏宽度拖拽中：拖拽时关闭宽度过渡动画，保证手柄跟手
  const [resizing, setResizing] = useState(false);
  const sbWidth = settings.sidebarWidth || 264;

  /** 拖拽调整侧栏宽度（200–420px，结果存入 settings 持久化） */
  const startResize = (e) => {
    e.preventDefault();
    setResizing(true);
    document.body.classList.add('resizing');
    const onMove = (ev) => {
      // 活动栏固定 46px，面板宽度 = 鼠标横坐标 - 活动栏宽度
      const w = Math.min(420, Math.max(200, ev.clientX - 46));
      onChangeSettings({ sidebarWidth: w });
    };
    const onUp = () => {
      setResizing(false);
      document.body.classList.remove('resizing');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  /** 拖入环境/集合 JSON 文件直接导入 */
  const handleEnvDrop = (e) => {
    e.preventDefault();
    setEnvDragOver(false);
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => onImportContent && onImportContent(String(reader.result));
    reader.readAsText(file);
  };

  const activityMeta = ACTIVITIES.find((a) => a.key === activity);
  // 活动项切换方向：序号变大向右滑入，变小向左（渲染期间同步计算）
  const prevActivityRef = useRef(activity);
  const actDirRef = useRef(1);
  if (prevActivityRef.current !== activity) {
    const idx = (k) => ACTIVITIES.findIndex((a) => a.key === k);
    actDirRef.current = idx(activity) >= idx(prevActivityRef.current) ? 1 : -1;
    prevActivityRef.current = activity;
  }
  // 主区当前标签对应的导航条目高亮
  const openEnvId = curTab.kind === 'env' ? curTab.envId : null;
  const openTool = curTab.kind === 'tool' ? curTab.tool : null;

  // Cookie 按域名分组统计
  const cookieDomains = [];
  for (const c of cookieJar) {
    const found = cookieDomains.find((d) => d.domain === c.domain);
    if (found) found.count += 1;
    else cookieDomains.push({ domain: c.domain, count: 1 });
  }

  return (
    <>
      <div className="activity-bar" ref={barRef} onMouseMove={dockMove} onMouseLeave={dockLeave}>
        {ACTIVITIES.map((a) => (
          <button
            key={a.key}
            ref={a.key === 'collections' ? colBtnRef : undefined}
            data-dock="top"
            {...(a.key === 'collections' ? { 'data-col-trigger': '' } : {})}
            className={`activity-btn${activeActivity === a.key ? ' active' : ''}`}
            aria-pressed={activeActivity === a.key}
            title={a.key === 'collections' ? 'API 集合 (F2)' : a.label}
            onClick={(e) => {
              if (a.key === 'collections') { pressBounce(e.currentTarget); onToggleCollections(); }
              else onActivity(a.key);
            }}
          >
            <JbIcon name={a.icon} size={17} />
            {a.key === 'mocks' && mockRunning && <span className="activity-dot" title="Mock 运行中" />}
          </button>
        ))}
        <span className="activity-spacer" />
        <button className="activity-btn" title="通知中心" data-notice-toggle onClick={onToggleNotices}>
          <JbIcon name="bell" size={17} />
          {noticeUnread > 0 && (
            <motion.span className="activity-badge" key={noticeUnread} {...badgeSpring}>
              {noticeUnread > 99 ? '99+' : noticeUnread}
            </motion.span>
          )}
        </button>
        <button
          className="activity-btn"
          title={settings.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
          onClick={() => onChangeSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
        >
          <JbIcon name="theme" size={17} />
        </button>
        <button className="activity-btn" title="新建窗口 (Ctrl+Shift+N)" onClick={() => window.api.newWindow()}><JbIcon name="new-window" size={16} /></button>
        <button className="activity-btn" title="设置" onClick={onOpenSettings}><JbIcon name="settings" size={17} /></button>
      </div>

      <AnimatePresence initial={false}>
      {showPanel && (
        <motion.div
          className="side-panel"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: sbWidth, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={resizing ? { duration: 0 } : { duration: 0.18, ease: 'easeOut' }}
        >
        <div className="side-panel-inner" style={{ width: sbWidth, minWidth: sbWidth }}>
          <div className="side-panel-header">
            <span>{activityMeta ? activityMeta.label : ''}</span>
            <span className="panel-collapse" title="折叠面板" onClick={() => onActivity(activity)}>«</span>
          </div>

          <div className="side-panel-body">
            {/* key 随活动项变化触发方向滑动交叉淡出 */}
            <AnimatePresence initial={false} custom={actDirRef.current} mode="sync">
            <motion.div className="side-panel-pane" key={activity} custom={actDirRef.current} {...paneSlide}>
            {activity === 'env' && (
              <div
                className={`env-drop-zone ${envDragOver ? 'drag-over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setEnvDragOver(true); }}
                onDragLeave={() => setEnvDragOver(false)}
                onDrop={handleEnvDrop}
              >
                <div className="sidebar-toolbar env-side-toolbar">
                  <button className="btn-block env-new-env" onClick={onNewEnv}><JbIcon name="add" size={12} /> 新建环境</button>
                  <button className="btn-block env-side-act" title="从 JSON 文件导入环境（支持 ReqMock / Reqable / Postman / Hoppscotch / Insomnia）" onClick={onImport}><JbIcon name="import" size={12} /> 导入</button>
                  <button className="btn-block env-side-act" title="导出全部环境与全局变量" onClick={onExportEnvs}><JbIcon name="export" size={12} /> 导出</button>
                </div>
                <div
                  className={`list-item ${openEnvId === '__globals__' ? 'selected' : ''}`}
                  onClick={() => onOpenEnv('__globals__')}
                  title="全局变量对所有环境生效，同名时被环境变量覆盖"
                >
                  <span className="env-dot env-dot-global"><JbIcon name="galaxy" size={12} /></span>
                  <span className="item-name">全局变量</span>
                  <span className="tree-count">{(props.globals || []).filter((v) => v.key).length}</span>
                </div>
                {environments.length > 0 && <div className="env-side-label">环境</div>}
                {environments.length === 0 && <div className="empty-hint">暂无环境</div>}
                {environments.map((env) => (
                  <div
                    key={env.id}
                    className={`list-item ${env.id === openEnvId ? 'selected' : ''}`}
                    onClick={() => onOpenEnv(env.id)}
                    title={`${env.name}（${env.id === activeEnvId ? '当前激活环境，点击编辑' : '点击编辑'}${onDeleteEnv ? '；右键可删除' : ''}）`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setEnvMenu({ env, ...clampMenuPoint(e.clientX, e.clientY, 200, 150) });
                    }}
                  >
                    <span className={`env-dot ${env.id === activeEnvId ? 'env-dot-active' : ''}`}><JbIcon name="earth" size={12} /></span>
                    <span className="item-name">{env.name}</span>
                    <span className="tree-count">{(env.variables || []).filter((v) => v.key).length}</span>
                  </div>
                ))}
                {envMenu && createPortal(
                  <div
                    className="ctx-menu env-list-menu"
                    style={{ position: 'fixed', left: envMenu.x, top: envMenu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div className="ctx-item" onClick={() => { onOpenEnv(envMenu.env.id); setEnvMenu(null); }}>打开环境</div>
                    {onDeleteEnv && (
                      <>
                        <div className="ctx-sep" />
                        <div
                          className="ctx-item ctx-danger"
                          onClick={() => {
                            const id = envMenu.env.id;
                            setEnvMenu(null);
                            onDeleteEnv(id);
                          }}
                        >删除环境</div>
                      </>
                    )}
                  </div>,
                  document.body
                )}
                <div className="env-hint">可将环境 / 集合 JSON 文件拖入此处导入</div>
              </div>
            )}

            {activity === 'mocks' && (
              <>
                <div className="sidebar-toolbar">
                  <button className="btn-block" onClick={onAddRoute}>+ 新建路由</button>
                  <button className="btn-block" onClick={onOpenMock}>
                    {mockRunning ? <span className="dot-running" /> : <span className="dot-stopped" />} 服务面板
                  </button>
                </div>
                {mock.routes.length === 0 && <div className="empty-hint">暂无 Mock 路由</div>}
                {mock.routes.map((route) => (
                  <div
                    key={route.id}
                    className={`list-item ${route.id === selectedRouteId && curTab.kind === 'mock' ? 'selected' : ''} ${route.enabled === false ? 'disabled' : ''}`}
                    onClick={() => onSelectRoute(route.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setRouteMenu({ route, ...clampMenuPoint(e.clientX, e.clientY, 210, 170) });
                    }}
                    title={`${route.method} ${route.path}｜右键可转调试请求或删除`}
                  >
                    <span className={`method method-${route.method}`}>{route.method}</span>
                    <span className="item-name" title={route.path}>{route.name}</span>
                  </div>
                ))}
                {routeMenu && createPortal(
                  <div
                    className="ctx-menu route-list-menu"
                    style={{ position: 'fixed', left: routeMenu.x, top: routeMenu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <div
                      className="ctx-item"
                      onClick={() => { onSelectRoute(routeMenu.route.id); setRouteMenu(null); }}
                    >打开路由</div>
                    {onRouteToRequest && (
                      <div
                        className="ctx-item"
                        onClick={() => { onRouteToRequest(routeMenu.route); setRouteMenu(null); }}
                      >转调试请求</div>
                    )}
                    <div
                      className="ctx-item"
                      onClick={() => {
                        const path = routeMenu.route.path || '';
                        if (navigator.clipboard) navigator.clipboard.writeText(path).then(() => onToast?.('已复制路由路径', 'success')).catch(() => {});
                        setRouteMenu(null);
                      }}
                    >复制路径</div>
                    {onDeleteRoute && (
                      <>
                        <div className="ctx-sep" />
                        <div
                          className="ctx-item ctx-danger"
                          onClick={() => { const id = routeMenu.route.id; setRouteMenu(null); onDeleteRoute(id); }}
                        >删除路由</div>
                      </>
                    )}
                  </div>,
                  document.body
                )}
              </>
            )}

            {activity === 'cookies' && (
              <>
                <div className="sidebar-toolbar">
                  <button className="btn-block" onClick={onOpenCookies}>打开 Cookie 管理器</button>
                </div>
                {cookieDomains.length === 0 && <div className="empty-hint">暂无 Cookie（发送请求后自动记录 Set-Cookie）</div>}
                {cookieDomains.map((d) => (
                  <div key={d.domain} className="list-item" onClick={onOpenCookies}>
                    <span className="env-dot"><JbIcon name="archive" size={12} /></span>
                    <span className="item-name" title={d.domain}>{d.domain}</span>
                    <span className="tree-count">{d.count}</span>
                  </div>
                ))}
              </>
            )}

            {activity === 'history' && (
              <HistoryPane
                history={history}
                onOpen={onOpenHistory || onOpenRequest}
                onDelete={onDeleteHistory}
                onClear={onClearHistory}
                onCopyCurl={onCopyHistoryCurl}
              />
            )}

            {activity === 'tools' && (
              <div className="tool-nav">
                <div className="tool-nav-label">分析工具</div>
                {TOOLS.map((t, i) => (
                  <div
                    key={t.key}
                    className={`list-item tool-list-item${openTool === t.key ? ' selected' : ''}`}
                    onClick={() => onOpenTool(t.key)}
                    title={t.desc}
                  >
                    <span className={`tool-item-icon palette-tint-${TOOL_TONES[i % TOOL_TONES.length]}`} aria-hidden="true">
                      <JbIcon name={t.icon} size={15} />
                    </span>
                    <span className="tool-item-text">
                      <span className="item-name">{t.label}</span>
                      <span className="tool-item-desc">{t.desc}</span>
                    </span>
                    <span className="tool-item-go" aria-hidden="true"><JbIcon name="chevron-right" size={11} /></span>
                  </div>
                ))}
                <div className="tool-nav-hint">
                  <JbIcon name="info" size={11} />
                  <span>分析结果在标签页中打开，可同时保留多个工具页进行对比。</span>
                </div>
              </div>
            )}
            </motion.div>
            </AnimatePresence>
          </div>
        </div>
        </motion.div>
      )}
      </AnimatePresence>

      <CollectionsPopover
        {...props}
        open={!!collectionsOpen}
        barRef={barRef}
        btnRef={colBtnRef}
        onClose={onCloseCollections}
        reveal={reveal}
      />

      {/* 侧栏宽度拖拽手柄：悬停/拖拽时高亮为强调色 */}
      {showPanel && (
        <div
          className={`panel-resizer ${resizing ? 'dragging' : ''}`}
          title="拖拽调整面板宽度"
          onMouseDown={startResize}
        />
      )}
    </>
  );
}

const HISTORY_GROUP_TONES = ['blue', 'orange', 'purple', 'green', 'cyan', 'red'];

/** 域名分组图标：模板变量 / 本地地址 / 普通域名 */
function historyGroupIcon(domain) {
  if (!domain) return 'earth';
  if (String(domain).includes('{{')) return 'parameters';
  if (/^(localhost|127\.0\.0\.1|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/i.test(domain)) return 'terminal';
  return 'earth';
}

/**
 * 历史面板：按域名分组折叠。
 * 行内保留「方法胶囊 + 路径尾部 + 耗时/状态胶囊」的紧凑结构；
 * 路径从尾部保留（长 URL 也能看到 endpoint），完整 URL 与时间在悬停提示中。
 * 右键菜单支持打开、查看当时响应、复制 cURL、删除。
 */
function HistoryPane({ history, onOpen, onDelete, onClear, onCopyCurl }) {
  const [menu, setMenu] = useState(null); // { item, x, y }
  const [collapsed, setCollapsed] = useState({}); // domain -> 是否折叠
  const [filter, setFilter] = useState('');

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  // 历史被清空后收起旧搜索词，避免显示“没有匹配”的误导空态
  useEffect(() => {
    if (history.length === 0 && filter) setFilter('');
  }, [history.length, filter]);

  const q = filter.trim().toLowerCase();
  // 支持 URL / 请求名 / 方法 / 状态码搜索
  const filtered = q
    ? history.filter((item) => {
        const hay = [item.url, item.name, item.method, item.status]
          .filter((v) => v != null && v !== '')
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : history;

  // 按域名分组（保持时间倒序，组顺序按首次出现）
  const groups = [];
  for (const item of filtered) {
    let domain = '（未知地址）';
    try { domain = new URL(item.url).host || domain; } catch (e) { /* URL 不完整 */ }
    let g = groups.find((x) => x.domain === domain);
    if (!g) { g = { domain, items: [] }; groups.push(g); }
    g.items.push(item);
  }

  /**
   * 行内只展示 pathname：query 往往很长，且会让同域名下的记录看起来一样。
   * 域名已在分组标题中展示，完整 URL 放在悬停提示与打开动作中。
   */
  const pathOf = (url) => {
    try {
      return new URL(url).pathname || '/';
    } catch (e) {
      const s = String(url || '');
      const noOrigin = s.replace(/^[a-zA-Z][\w+.-]*:\/\/[^/?#]*/, '');
      return noOrigin.split(/[?#]/)[0] || s || '/';
    }
  };

  const fmtTime = (t) => {
    const d = new Date(t);
    return isNaN(d) ? '' : d.toLocaleString();
  };

  /** 输入搜索词时展开所有分组，避免匹配项被旧的折叠状态藏起来 */
  const changeFilter = (value) => {
    setFilter(value);
    if (value.trim()) setCollapsed({});
  };

  return (
    <>
      {history.length > 0 && (
        <>
          <div className="history-search-row">
            <label className="history-search">
              <JbIcon name="search" size={13} />
              <input
                value={filter}
                placeholder="搜索 URL、名称或方法…"
                aria-label="搜索历史记录：URL、名称、方法或状态"
                spellCheck={false}
                onChange={(e) => changeFilter(e.target.value)}
              />
              {filter && (
                <button
                  type="button"
                  className="history-search-clear"
                  aria-label="清空搜索"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => changeFilter('')}
                >
                  <JbIcon name="close" size={10} />
                </button>
              )}
            </label>
          </div>
          <div className="history-summary">
            <span className="history-summary-text">
              {q
                ? `找到 ${filtered.length} 条 · 共 ${history.length} 条`
                : `${history.length} 条记录 · ${groups.length} 个域名`}
            </span>
            {onClear && (
              <button
                type="button"
                className="history-clear-btn"
                title={`清空全部 ${history.length} 条历史记录（可在提示条中撤销）`}
                onClick={onClear}
              >
                <JbIcon name="trash" size={11} /> 清空
              </button>
            )}
          </div>
        </>
      )}

      {filtered.length === 0 && (
        <div className="history-empty">
          <span className="history-empty-ic" aria-hidden="true">
            <JbIcon name={q ? 'search' : 'time'} size={18} />
          </span>
          <b>{q ? `没有匹配「${filter.trim()}」的记录` : '暂无历史记录'}</b>
          <span>
            {q
              ? '试试 URL 片段、请求名称、方法或状态码。'
              : '发送请求后，会在这里按域名自动归档；右键可打开响应快照、复制 cURL 或删除。'}
          </span>
          {q && (
            <button type="button" className="history-empty-clear" onClick={() => changeFilter('')}>
              清除搜索
            </button>
          )}
        </div>
      )}

      {groups.map((g, gi) => {
        const isCollapsed = !!collapsed[g.domain];
        return (
          <div key={g.domain} className="history-group">
            <div
              className={`history-group-head${isCollapsed ? ' collapsed' : ''}`}
              title={`${g.domain} · ${g.items.length} 条记录（点击${isCollapsed ? '展开' : '折叠'}）`}
              aria-expanded={!isCollapsed}
              onClick={() => setCollapsed((prev) => ({ ...prev, [g.domain]: !prev[g.domain] }))}
            >
              <span
                className={`history-group-ic palette-tint-${HISTORY_GROUP_TONES[gi % HISTORY_GROUP_TONES.length]}`}
                aria-hidden="true"
              >
                <JbIcon name={historyGroupIcon(g.domain)} size={11} />
              </span>
              <span className="item-name">{g.domain}</span>
              <span className="history-group-count">{g.items.length}</span>
              <span className="history-group-caret" aria-hidden="true">
                <JbIcon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={11} />
              </span>
            </div>
            {!isCollapsed && g.items.map((item) => {
              const method = String(item.method || 'GET').toUpperCase();
              const err = item.status === 'ERR' || item.status === 'ERROR';
              const bad = err || Number(item.status) >= 400;
              const statusLabel = err ? '失败' : String(item.status ?? '—');
              return (
                <div
                  key={item.id}
                  className="list-item history-item"
                  title={`${item.name ? item.name + '\n' : ''}${item.url || ''}\n${fmtTime(item.time)}${item.responseSnapshot ? '\n右键可查看当时响应' : ''}`}
                  onClick={() => onOpen(item)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ item, ...clampMenuPoint(e.clientX, e.clientY, 200, 200) });
                  }}
                >
                  <span className={`history-method method-${method}`}>{method}</span>
                  <span className="history-path"><span>{pathOf(item.url)}</span></span>
                  <span className="history-result">
                    {item.timeMs != null && <span className="history-latency">{item.timeMs}ms</span>}
                    <span className={`history-status ${bad ? 'bad' : 'ok'}`}>{statusLabel}</span>
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}

      {menu && createPortal(
        <div className="ctx-menu" style={{ position: 'fixed', left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <div className="ctx-item" onClick={() => { onOpen(menu.item); setMenu(null); }}>打开请求</div>
          {menu.item.responseSnapshot && (
            <div className="ctx-item" onClick={() => { onOpen(menu.item, true); setMenu(null); }}>打开并查看当时响应</div>
          )}
          {onCopyCurl && (
            <div className="ctx-item" onClick={() => { onCopyCurl(menu.item); setMenu(null); }}>复制为 cURL</div>
          )}
          <div className="ctx-sep" />
          {onDelete && (
            <div className="ctx-item ctx-danger" onClick={() => { onDelete(menu.item.id); setMenu(null); }}>删除该记录</div>
          )}
        </div>,
        document.body
      )}
    </>
  );
}
