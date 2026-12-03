import React, { useState, useEffect, useRef } from 'react';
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

export default function Sidebar(props) {
  const {
    activity, panelOpen, onActivity, onTogglePanel,
    collections, environments, activeEnvId,
    history, mock, mockRunning, selectedRouteId,
    cookieJar, curTab, activeRequestId, onToast,
    onOpenRequest, onNewRequest, onNewCollection,
    onImport, onImportContent, onExportAll,
    onOpenEnv, onNewEnv, onExportEnvs,
    onSelectRoute, onAddRoute, onOpenMock,
    onOpenCookies, onOpenTool,
    onOpenHistory, onDeleteHistory, onClearHistory, onCopyHistoryCurl,
    settings, onChangeSettings, onOpenSettings,
    noticeUnread, onToggleNotices,
    reveal, onRevealRequest,
    collectionsOpen, onToggleCollections, onCloseCollections
  } = props;

  // 环境面板拖拽高亮状态
  const [envDragOver, setEnvDragOver] = useState(false);
  // 「API 集合」改为浮层：活动项是 collections 时不显示侧栏
  const showPanel = panelOpen && activity !== 'collections';
  const barRef = useRef(null);
  const colBtnRef = useRef(null);

  /**
   * Dock 放大：鼠标在活动栏上移动时，附近的图标放大（最大 1.22 倍）。
   * 上组以顶部为锚向下长、下组以底部为锚向上长，互相不挤出活动栏。
   * 用布局位置（offsetTop，不受 transform 影响）计算，直接改 style，不触发重渲染。
   */
  const dockMove = (e) => {
    const bar = barRef.current;
    if (!bar || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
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
            className={`activity-btn ${(a.key === 'collections' ? collectionsOpen : activity === a.key && showPanel) ? 'active' : ''}`}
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
                <div className="sidebar-toolbar">
                  <button className="btn-block" onClick={onNewEnv}>+ 新建环境</button>
                  <button className="btn-block" title="从 JSON 文件导入环境（支持 ReqMock / Reqable / Postman / Hoppscotch / Insomnia）" onClick={onImport}>导入</button>
                  <button className="btn-block" title="导出全部环境与全局变量" onClick={onExportEnvs}>导出</button>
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
                {environments.length === 0 && <div className="empty-hint">暂无环境</div>}
                {environments.map((env) => (
                  <div
                    key={env.id}
                    className={`list-item ${env.id === openEnvId ? 'selected' : ''}`}
                    onClick={() => onOpenEnv(env.id)}
                  >
                    <span className={`env-dot ${env.id === activeEnvId ? 'env-dot-active' : ''}`}><JbIcon name="earth" size={12} /></span>
                    <span className="item-name">{env.name}</span>
                    <span className="tree-count">{(env.variables || []).filter((v) => v.key).length}</span>
                  </div>
                ))}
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
                  >
                    <span className={`method method-${route.method}`}>{route.method}</span>
                    <span className="item-name" title={route.path}>{route.name}</span>
                  </div>
                ))}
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
              <>
                {TOOLS.map((t) => (
                  <div
                    key={t.key}
                    className={`list-item tool-list-item ${openTool === t.key ? 'selected' : ''}`}
                    onClick={() => onOpenTool(t.key)}
                  >
                    <span className="tool-item-icon"><JbIcon name={t.icon} size={14} /></span>
                    <span className="tool-item-text">
                      <span className="item-name">{t.label}</span>
                      <span className="tool-item-desc">{t.desc}</span>
                    </span>
                  </div>
                ))}
              </>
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

/** 历史面板：按域名分组折叠，条目带状态/耗时徽标，右键菜单支持打开/查看当时响应/复制 cURL/删除 */
function HistoryPane({ history, onOpen, onDelete, onClear, onCopyCurl }) {
  const [menu, setMenu] = useState(null); // { item, x, y }
  const [collapsed, setCollapsed] = useState({}); // domain -> 是否折叠
  const [filter, setFilter] = useState(''); // URL 搜索过滤

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);

  // 按搜索关键字过滤
  const filtered = filter.trim()
    ? history.filter((item) => (item.url || '').toLowerCase().includes(filter.trim().toLowerCase()))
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

  /** 去掉 origin 只显示路径，分组后更紧凑 */
  const pathOf = (url) => {
    try {
      const u = new URL(url);
      return (u.pathname || '/') + u.search;
    } catch (e) { return url || '(空)'; }
  };

  const fmtTime = (t) => {
    const d = new Date(t);
    return isNaN(d) ? '' : d.toLocaleString();
  };

  return (
    <>
      <div className="tree-search-wrap history-search-wrap">
        <JbIcon name="search" size={13} />
        <input
          className="tree-search"
          placeholder="搜索 URL…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {filtered.length === 0 && <div className="empty-hint">{filter ? '无匹配记录' : '暂无历史记录，发送请求后自动记录'}</div>}
      {history.length > 0 && (
        <div className="sidebar-toolbar">
          <button className="btn-block" title="清空全部历史记录" onClick={onClear}>清空历史（{history.length}）</button>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.domain} className="history-group">
          <div
            className="history-group-head"
            title={g.domain}
            onClick={() => setCollapsed((prev) => ({ ...prev, [g.domain]: !prev[g.domain] }))}
          >
            <span className="tree-arrow"><JbIcon name={collapsed[g.domain] ? 'chevron-right' : 'chevron-down'} size={12} /></span>
            <span className="item-name">{g.domain}</span>
            <span className="tree-count">{g.items.length}</span>
          </div>
          {!collapsed[g.domain] && g.items.map((item) => (
            <div
              key={item.id}
              className="list-item history-item"
              title={`${item.url}\n${fmtTime(item.time)}${item.responseSnapshot ? '\n右键可查看当时响应' : ''}`}
              onClick={() => onOpen(item)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ item, x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 200) });
              }}
            >
              <span className={`method method-${item.method}`}>{item.method}</span>
              <span className="item-name">{pathOf(item.url)}</span>
              {item.timeMs != null && <span className="history-ms">{item.timeMs}ms</span>}
              <span className={`status-tag ${item.status === 'ERR' || item.status >= 400 ? 'status-bad' : 'status-good'}`}>
                {item.status}
              </span>
            </div>
          ))}
        </div>
      ))}
      {menu && (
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
        </div>
      )}
    </>
  );
}
