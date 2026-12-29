import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, memo, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { countRequests } from '../utils/collectionUtil.js';
import { uriKey, splitUrl } from '../utils/endpointUtil.js';
import {
  METHOD_SHORT, requestTitle, formatRelativeTime, isOkStatus,
  groupRequestsByEndpoint, searchRequestHits
} from '../utils/collectionView.js';
import { JbIcon } from './Icons.jsx';
import CollectionQuickLook from './CollectionQuickLook.jsx';

/**
 * API 集合浮层（Finder / Mail 式集合库）
 * - 左栏：置顶 / 最近发送 / 各集合的顶层文件夹；右侧：文件夹分段（标题吸顶）+ 端点分组
 * - 默认「列表」：同 method + path 归为一组，分组头承载方法 / 路径 / 同接口数量，
 *   行内只保留名称、环境地址、最近结果；单条接口与置顶/最近/搜索保持方法 + 路径
 * - 可选「卡片」：保留视觉浏览，同样按端点分组（分组头跨列）
 * - 交互：单击打开；Ctrl/⌘ / Shift 或「选择」进入多选并出现操作条；
 *   Space 打开 Quick Look；方向键移动焦点（卡片视图按几何位置）；Enter 打开；
 *   Shift+F10 / 右键菜单；Esc 逐层关闭 Quick Look → 选择模式 → 浮层
 * - 收起后保留搜索词、所在文件夹、筛选、视图、折叠状态与滚动位置
 *
 * 性能：
 * - App 每次输入都会重渲染：外层只把最新回调存进 ref，内层 Body / 行 / 卡片用 memo + 稳定回调
 * - 启动后空闲时预先渲染（隐藏），首次打开不用现建几百个条目；收起后 content-visibility:hidden
 * - 搜索用 useDeferredValue 保证输入跟手；切换文件夹/筛选先渲染前 ~40 条，其余下一帧补齐
 */
const FIRST_BATCH = 40;
const NAV_TONES = ['blue', 'green', 'orange', 'purple', 'cyan', 'red'];
const RECENT_MAX = 60;
const PREF_KEY = 'reqmock.collections.view.v1';
// 已处理的「定位当前请求」信号：浮层首次挂载时不重放之前的旧信号
let handledRevealTick = 0;

function loadViewPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    return {
      view: raw.view === 'card' ? 'card' : 'list',
      collapsed: raw.collapsed && typeof raw.collapsed === 'object' && !Array.isArray(raw.collapsed) ? raw.collapsed : {}
    };
  } catch (e) {
    return { view: 'list', collapsed: {} };
  }
}

const isFixedRequest = (req) => {
  const u = String((req && req.url) || '').trim();
  return !!u && !u.startsWith('{{');
};

function passChip(hit, chip, lastSendMap) {
  if (chip === 'all') return true;
  if (chip === 'fixed') return isFixedRequest(hit.req);
  if (chip === 'fail') {
    const last = lastSendMap && lastSendMap.get(hit.req.id);
    return !!last && !isOkStatus(last.status);
  }
  return true;
}

function ListGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function GridGlyph() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.5" y="2.5" width="4.4" height="4.4" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9.1" y="2.5" width="4.4" height="4.4" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2.5" y="9.1" width="4.4" height="4.4" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9.1" y="9.1" width="4.4" height="4.4" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function SelectGlyph({ on }) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2.6" y="2.6" width="10.8" height="10.8" rx="3" stroke="currentColor" strokeWidth="1.4" />
      {on && <path d="M5.1 8.2l2 2 3.8-4.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

function HostChip({ req }) {
  const raw = String((req && req.url) || '').trim();
  const { host } = splitUrl(raw);
  if (!host) return <span className="cpop-req-host is-empty">未填写地址</span>;
  const fixed = !!raw && !raw.startsWith('{{');
  return (
    <span
      className={`cpop-req-host ${fixed ? 'is-fixed' : 'is-var'}`}
      title={fixed ? `固定地址：${host}（切换环境不起作用）` : `环境变量：${host}`}
    >
      <JbIcon name={fixed ? 'earth' : 'link'} size={10} />
      <span>{host}</span>
    </span>
  );
}

/** 发送完成（最近一次时间变化）时状态点脉冲两下 */
function useSendPulse(last) {
  const prev = useRef(last ? last.time : null);
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    const t = last ? last.time : null;
    if (t && prev.current !== t && prev.current !== undefined) {
      setPulse(true);
      const timer = setTimeout(() => setPulse(false), 2100);
      prev.current = t;
      return () => clearTimeout(timer);
    }
    prev.current = t;
    return undefined;
  }, [last && last.time]);
  return pulse;
}

function SendStatus({ last, sending, pulse }) {
  if (sending) {
    return <span className="cpop-req-status is-sending"><span className="cpop-ring" />发送中…</span>;
  }
  if (!last) {
    return <span className="cpop-req-status is-empty" title="尚未发送">—</span>;
  }
  const ok = isOkStatus(last.status);
  return (
    <span className={`cpop-req-status ${ok ? 'is-ok' : 'is-bad'}`} title={last.time ? new Date(last.time).toLocaleString() : ''}>
      <span className={`cpop-dot ${ok ? 'ok' : 'bad'}${pulse ? ' pulse' : ''}`} />
      <span className="cpop-status-code">{last.status}</span>
      {last.timeMs != null && <span className="cpop-status-meta">{last.timeMs} ms</span>}
      {last.time && <span className="cpop-status-meta cpop-row-time">{formatRelativeTime(last.time)}</span>}
    </span>
  );
}

/** 端点分组头：方法 + 路径 + 同接口数量；可折叠、运行同接口、查看其他位置的同接口请求 */
function EndpointHeader({ group, sameTotal, collapsed, viewMode, onToggle, onSame, onRun }) {
  const hasOthers = sameTotal > group.total;
  const countText = hasOthers ? `同接口 ${sameTotal} · 当前 ${group.total}` : `同接口 ${group.total} 条`;
  return (
    <div className={`cpop-ep${collapsed ? ' is-collapsed' : ''}${viewMode === 'card' ? ' is-grid' : ''}`}>
      <button
        type="button"
        className="cpop-ep-toggle"
        onClick={onToggle}
        aria-expanded={!collapsed}
        title={`${collapsed ? '展开' : '收起'} ${group.method} ${group.path}`}
      >
        <JbIcon name={collapsed ? 'chevron-right' : 'chevron-down'} size={12} />
        <span className={`cpop-badge method-${group.method}`}>{METHOD_SHORT[group.method] || group.method}</span>
        <span className="cpop-ep-path" title={group.path}>{group.path}</span>
      </button>
      {hasOthers && onSame ? (
        <button
          type="button"
          className="cpop-ep-count is-link"
          onClick={onSame}
          title={`同接口共 ${sameTotal} 条请求，点击查看全部`}
        >
          {countText}
        </button>
      ) : (
        <span className="cpop-ep-count">{countText}</span>
      )}
      <span className="cpop-sp" />
      {onRun && (
        <button
          type="button"
          className="cpop-ep-run"
          onClick={onRun}
          title={`批量运行同接口全部 ${sameTotal} 条请求`}
        >
          <JbIcon name="play" size={11} />运行
        </button>
      )}
    </div>
  );
}

/** 列表行：外层为布局壳，主按钮覆盖名称/路径/地址/状态，内部按钮独立可访问 */
const RequestRow = memo(function RequestRow({
  hit, last, sending, inTab, current, selected, previewing, flash, active, focused,
  grouped, showMethod, showPath, showWhere, where, act
}) {
  const req = hit.req;
  const method = String(req.method || 'GET').toUpperCase();
  const title = requestTitle(req);
  const { path } = splitUrl(req.url);
  const pulse = useSendPulse(last);
  const mainTab = active ? 0 : -1;
  const innerTab = focused ? 0 : -1;
  return (
    <div
      className={`cpop-row${grouped ? ' is-grouped' : ''}${selected ? ' is-selected' : ''}${current ? ' is-current' : ''}${previewing ? ' is-previewing' : ''}${flash ? ' is-flash' : ''}`}
      data-card-id={req.id}
      onContextMenu={(e) => act.context(e, hit)}
    >
      <button
        type="button"
        className="cpop-check"
        aria-label={`选择 ${title}`}
        aria-pressed={selected}
        tabIndex={innerTab}
        title="选择（Ctrl/⌘ 多选，Shift 连选）"
        onClick={(e) => act.check(e, hit)}
      >
        {selected && <JbIcon name="checkmark" size={11} />}
      </button>
      {showMethod && <span className={`cpop-badge method-${method}`}>{METHOD_SHORT[method] || method}</span>}
      <button
        ref={(el) => act.ref(req.id, el)}
        type="button"
        className={`cpop-row-main${showPath ? ' has-path' : ''}`}
        tabIndex={mainTab}
        title={`${method} ${req.url || ''}`}
        onClick={(e) => act.click(e, hit)}
        onKeyDown={(e) => act.key(e, hit)}
        onFocus={() => act.focus(hit)}
      >
        <span className="cpop-row-name-wrap">
          <span className="cpop-cn" title={title}>{title}</span>
          {inTab && <span className="cpop-tabdot" title="已在标签中打开" />}
          {showWhere && where && <span className="cpop-row-where" title={`所在位置：${where}`}>{where}</span>}
        </span>
        {showPath && <span className="cpop-row-path" title={path || '（无 URL）'}>{path || '（无 URL）'}</span>}
        <HostChip req={req} />
        <SendStatus last={last} sending={sending} pulse={pulse} />
      </button>
      <span className="cpop-row-acts">
        <button
          type="button"
          className="cpop-act"
          tabIndex={innerTab}
          aria-label="快速预览"
          title="快速预览（Space）"
          onClick={() => act.preview(hit)}
        >
          <JbIcon name="eye" size={14} />
        </button>
        <button
          type="button"
          className="cpop-act"
          tabIndex={innerTab}
          aria-label="发送"
          title="发送"
          onClick={() => act.send(hit)}
        >
          <JbIcon name="play" size={12} />
        </button>
        <button
          type="button"
          className="cpop-act"
          tabIndex={innerTab}
          aria-label="更多操作"
          title="更多操作"
          onClick={(e) => act.menu(e, hit)}
        >
          <JbIcon name="more-options" size={14} />
        </button>
      </span>
    </div>
  );
});

/** 卡片：可选视图；组内卡片不再重复方法/路径，只保留名称、地址与最近结果 */
const RequestTile = memo(function RequestTile({
  hit, last, sending, inTab, current, selected, previewing, flash, active, focused,
  grouped, showMethod, showPath, showWhere, where, act
}) {
  const req = hit.req;
  const method = String(req.method || 'GET').toUpperCase();
  const title = requestTitle(req);
  const { path } = splitUrl(req.url);
  const pulse = useSendPulse(last);
  const mainTab = active ? 0 : -1;
  const innerTab = focused ? 0 : -1;
  return (
    <article
      className={`cpop-tile${grouped ? ' is-grouped' : ''}${selected ? ' is-selected' : ''}${current ? ' is-current' : ''}${previewing ? ' is-previewing' : ''}${flash ? ' is-flash' : ''}`}
      data-card-id={req.id}
      onContextMenu={(e) => act.context(e, hit)}
    >
      <button
        type="button"
        className="cpop-check"
        aria-label={`选择 ${title}`}
        aria-pressed={selected}
        tabIndex={innerTab}
        title="选择（Ctrl/⌘ 多选，Shift 连选）"
        onClick={(e) => act.check(e, hit)}
      >
        {selected && <JbIcon name="checkmark" size={11} />}
      </button>
      <button
        ref={(el) => act.ref(req.id, el)}
        type="button"
        className="cpop-tile-main"
        tabIndex={mainTab}
        title={`${method} ${req.url || ''}`}
        onClick={(e) => act.click(e, hit)}
        onKeyDown={(e) => act.key(e, hit)}
        onFocus={() => act.focus(hit)}
      >
        <span className="cpop-tile-r1">
          {showMethod && <span className={`cpop-badge method-${method}`}>{METHOD_SHORT[method] || method}</span>}
          <span className="cpop-cn" title={title}>{title}</span>
          {inTab && <span className="cpop-tabdot" title="已在标签中打开" />}
        </span>
        {showPath && <span className="cpop-tile-path" title={path || '（无 URL）'}>{path || '（无 URL）'}</span>}
        <span className="cpop-tile-r3">
          <HostChip req={req} />
          {showWhere && where && <span className="cpop-tile-where" title={`所在位置：${where}`}>{where}</span>}
          <span className="cpop-sp" />
          <SendStatus last={last} sending={sending} pulse={pulse} />
        </span>
      </button>
      <span className="cpop-tile-acts">
        <button
          type="button"
          className="cpop-act"
          tabIndex={innerTab}
          aria-label="快速预览"
          title="快速预览（Space）"
          onClick={() => act.preview(hit)}
        >
          <JbIcon name="eye" size={14} />
        </button>
        <button
          type="button"
          className="cpop-act"
          tabIndex={innerTab}
          aria-label="发送"
          title="发送"
          onClick={() => act.send(hit)}
        >
          <JbIcon name="play" size={12} />
        </button>
        <button
          type="button"
          className="cpop-act"
          tabIndex={innerTab}
          aria-label="更多操作"
          title="更多操作"
          onClick={(e) => act.menu(e, hit)}
        >
          <JbIcon name="more-options" size={14} />
        </button>
      </span>
    </article>
  );
});

export default function CollectionsPopover(props) {
  const { open, barRef, btnRef } = props;
  // 最新回调放 ref：Body 用 memo 拦住无关重渲染，同时永远调到最新的处理函数
  const hRef = useRef(props);
  hRef.current = props;
  // Esc 处理链：Quick Look → 选择模式 → 浮层（由 Body 动态注入）
  const escRef = useRef(null);

  // 启动后空闲时预先挂载（隐藏），之后常驻（收起时保留状态）
  const [mounted, setMounted] = useState(open);
  useEffect(() => { if (open) setMounted(true); }, [open]);
  useEffect(() => {
    if (mounted) return undefined;
    const ric = window.requestIdleCallback || ((fn) => setTimeout(fn, 1200));
    const cancel = window.cancelIdleCallback || clearTimeout;
    const id = ric(() => setMounted(true), { timeout: 4000 });
    return () => cancel(id);
  }, [mounted]);

  // 收起动画结束后「停放」：content-visibility:hidden 跳过隐藏浮层的样式与布局（打开前先解除）
  const [parked, setParked] = useState(!open);
  useLayoutEffect(() => {
    if (open) { setParked(false); return undefined; }
    const t = setTimeout(() => setParked(true), 300);
    return () => clearTimeout(t);
  }, [open]);

  // 位置：活动栏右侧整块（四周留 6–8px）；缩放原点 = 「API 集合」图标中心
  const [geo, setGeo] = useState(null);
  useLayoutEffect(() => {
    if (!mounted) return undefined;
    const measure = () => {
      const bar = barRef && barRef.current;
      if (!bar) return;
      const r = bar.getBoundingClientRect();
      const left = r.right + 8;
      const top = r.top + 6;
      const bottom = Math.max(6, window.innerHeight - r.bottom + 6);
      const b = btnRef && btnRef.current ? btnRef.current.getBoundingClientRect() : null;
      const ox = b ? b.left + b.width / 2 - left : -20;
      const oy = b ? b.top + b.height / 2 - top : 20;
      setGeo({ pop: { left, top, right: 8, bottom }, scrim: { left: r.right, top: r.top, right: 0, bottom: window.innerHeight - r.bottom }, origin: `${ox}px ${oy}px` });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [mounted, open, barRef, btnRef]);

  // 点外部收起 / Esc 收起（弹窗、菜单先处理；Quick Look、选择模式由 Body 先拦截）
  const rootRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.isConnected) return;
      if (rootRef.current && rootRef.current.contains(t)) return;
      if (t.closest('[data-col-trigger], .modal-mask, .context-menu, .toast, [role="dialog"], [role="menu"]')) return;
      hRef.current.onClose();
    };
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('.modal-mask')) return; // 弹窗自己处理 Esc
      if (document.querySelector('.cpop-menu')) return; // 菜单先关
      if (escRef.current && escRef.current()) return;
      hRef.current.onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!mounted) return null;
  return createPortal(
    <>
      <div className={`cpop-scrim${open ? ' show' : ''}`} style={geo ? geo.scrim : undefined} />
      <div
        ref={rootRef}
        className={`cpop${open ? ' show' : ''}${parked && !open ? ' parked' : ''}`}
        style={geo ? { ...geo.pop, transformOrigin: geo.origin } : { visibility: 'hidden' }}
        aria-hidden={!open}
      >
        <PopBody
          hRef={hRef}
          escRef={escRef}
          open={open}
          collections={props.collections}
          pinnedIds={props.pinnedIds}
          openRequestIds={props.openRequestIds}
          sendingIds={props.sendingRequestIds}
          lastSendMap={props.lastSendMap}
          activeRequestId={props.activeRequestId}
          importing={props.importing}
          reveal={props.reveal}
        />
      </div>
    </>,
    document.body
  );
}

const PopBody = memo(function PopBody({ hRef, escRef, open, collections, pinnedIds, openRequestIds, sendingIds, lastSendMap, activeRequestId, importing, reveal }) {
  const h = () => hRef.current;

  // ===== 索引 =====
  const index = useMemo(() => {
    const reqs = new Map(); // id -> { req, path: [names], pathIds: [ids], top }
    const nodes = new Map(); // id -> { node, path, pathIds, isCol, colId }
    const same = new Map();
    const walk = (node, path, pathIds, isCol, colId, top) => {
      const p = [...path, node.name];
      const ids = [...pathIds, node.id];
      const myTop = isCol ? null : (top || node.id);
      nodes.set(node.id, { node, path: p, pathIds: ids, isCol, colId });
      (node.requests || []).forEach((r) => {
        reqs.set(r.id, { req: r, path: p, pathIds: ids, top: myTop || colId });
        const k = uriKey(r);
        same.set(k, (same.get(k) || 0) + 1);
      });
      (node.folders || []).forEach((f) => walk(f, p, ids, false, colId, myTop));
    };
    (collections || []).forEach((c) => walk(c, [], [], true, c.id, null));
    return { reqs, nodes, same };
  }, [collections]);

  const total = index.reqs.size;
  const inTab = useMemo(() => new Set(openRequestIds || []), [openRequestIds]);
  const sending = useMemo(() => new Set(sendingIds || []), [sendingIds]);
  const pinnedSet = useMemo(() => new Set(pinnedIds || []), [pinnedIds]);
  const pinned = useMemo(() => (pinnedIds || []).map((id) => index.reqs.get(id)).filter(Boolean), [pinnedIds, index]);
  const recent = useMemo(() => {
    const list = [];
    if (lastSendMap) for (const [id, hItem] of lastSendMap) { const hit = index.reqs.get(id); if (hit) list.push({ ...hit, at: hItem.time }); }
    return list.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, RECENT_MAX);
  }, [lastSendMap, index]);

  // ===== 视图状态（收起后保留；视图与折叠状态跨会话记住） =====
  const prefsRef = useRef(null);
  if (!prefsRef.current) prefsRef.current = loadViewPrefs();
  const [viewMode, setViewMode] = useState(prefsRef.current.view);
  const [collapsedEps, setCollapsedEps] = useState(prefsRef.current.collapsed);
  const [nav, setNav] = useState(null); // node id | 'pin' | 'recent'
  const [q, setQ] = useState('');
  const [chip, setChip] = useState('all'); // all | fixed | fail
  const [menu, setMenu] = useState(null); // { x, y, kind, id, name, pinned }
  const [flashId, setFlashId] = useState(null);
  const [focusId, setFocusId] = useState(null); // 键盘焦点 / Shift 连选锚点所在行
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [anchorId, setAnchorId] = useState(null);
  const [previewId, setPreviewId] = useState(null); // Quick Look 展示的请求
  const [fullRender, setFullRender] = useState(true);
  const searchRef = useRef(null);
  const scrollRef = useRef(null);
  const itemRefs = useRef(new Map());
  const hadSelectionRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ view: viewMode, collapsed: collapsedEps }));
    } catch (e) { /* 存储不可用时退回会话内状态 */ }
  }, [viewMode, collapsedEps]);

  // 切换文件夹 / 筛选后先渲染一部分，下一帧补齐，首帧更快出现
  const partial = () => setFullRender(false);
  useEffect(() => {
    if (fullRender) return undefined;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setFullRender(true)));
    return () => cancelAnimationFrame(id);
  }, [fullRender]);

  const navValid = nav === 'pin' || nav === 'recent' || (nav && index.nodes.has(nav));
  const defaultNav = () => {
    const hit = activeRequestId && index.reqs.get(activeRequestId);
    if (hit) return hit.top;
    const c = (collections || [])[0];
    if (!c) return null;
    return (c.folders || [])[0] ? c.folders[0].id : c.id;
  };
  const curNav = navValid ? nav : defaultNav();

  // ===== 内容：分段 =====
  // 搜索词延后一拍参与计算：输入框先更新，结果在空闲时跟上
  const dq = useDeferredValue(q);
  const qq = dq.trim().toLowerCase();
  const sections = useMemo(() => {
    const out = [];
    const reqsOf = (node) => (node.requests || []).map((r) => index.reqs.get(r.id)).filter(Boolean);
    if (qq) {
      // Apple 式扁平搜索结果：按匹配度排序，不再套文件夹分组；所在路径在行内作为次要信息展示
      const hits = searchRequestHits([...index.reqs.values()], qq);
      out.push({ id: 'search', title: '搜索结果', sub: '按匹配度排序', items: hits, flat: true, icon: 'search' });
    } else if (curNav === 'pin') {
      out.push({ id: 'pin', title: '置顶', sub: '快捷入口', items: pinned, flat: true, icon: 'pin' });
    } else if (curNav === 'recent') {
      out.push({ id: 'recent', title: '最近发送', sub: '按时间倒序', items: recent, flat: true, icon: 'time' });
    } else if (curNav && index.nodes.has(curNav)) {
      const { node, isCol } = index.nodes.get(curNav);
      if (isCol) {
        out.push({ id: node.id, title: '根目录', items: reqsOf(node), nodeId: node.id, nodeKind: 'collection', runnable: true, flat: false, icon: 'folder' });
      } else {
        const hasSub = (node.folders || []).length > 0;
        if ((node.requests || []).length || !hasSub) {
          out.push({ id: node.id, title: hasSub ? '本文件夹' : node.name, items: reqsOf(node), nodeId: node.id, nodeKind: 'folder', runnable: true, flat: false, icon: 'folder' });
        }
        const walk = (f, prefix) => {
          const label = prefix ? `${prefix} / ${f.name}` : f.name;
          out.push({ id: f.id, title: label, items: reqsOf(f), nodeId: f.id, nodeKind: 'folder', runnable: true, flat: false, icon: 'folder' });
          (f.folders || []).forEach((x) => walk(x, label));
        };
        (node.folders || []).forEach((f) => walk(f, ''));
      }
    }
    return out;
  }, [qq, curNav, index, pinned, recent]);

  const allItems = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const counts = useMemo(() => ({
    all: allItems.length,
    fixed: allItems.filter((x) => isFixedRequest(x.req)).length,
    fail: allItems.filter((x) => {
      const l = lastSendMap && lastSendMap.get(x.req.id);
      return !!l && !isOkStatus(l.status);
    }).length
  }), [allItems, lastSendMap]);
  const shownCount = allItems.filter((x) => passChip(x, chip, lastSendMap)).length;
  const firstShown = allItems.find((x) => passChip(x, chip, lastSendMap));

  // 当前可见 / 当前筛选下的全部 id（列表与卡片共用；折叠分组里的条目仍在「全选」范围）
  const { visibleIds, allFilteredIds } = useMemo(() => {
    const visible = [];
    const all = [];
    for (const s of sections) {
      const items = s.items.filter((x) => passChip(x, chip, lastSendMap));
      if (s.flat) {
        for (const x of items) { visible.push(x.req.id); all.push(x.req.id); }
        continue;
      }
      const groups = groupRequestsByEndpoint(items);
      for (const g of groups) {
        for (const x of g.items) all.push(x.req.id);
        if (g.total > 1 && collapsedEps[`${s.id}|${g.key}`]) continue;
        for (const x of g.items) visible.push(x.req.id);
      }
    }
    return { visibleIds: visible, allFilteredIds: all };
  }, [sections, chip, lastSendMap, collapsedEps]);

  const activeFocusId = focusId && visibleIds.includes(focusId) ? focusId : (visibleIds[0] || null);
  const hasSelection = selectedIds.size > 0;
  const allSelected = allFilteredIds.length > 0 && allFilteredIds.every((id) => selectedIds.has(id));
  const filteredSet = useMemo(() => new Set(allFilteredIds), [allFilteredIds]);
  const selectedOrdered = useMemo(() => [...index.reqs.keys()].filter((id) => selectedIds.has(id)), [index, selectedIds]);
  const allPinned = hasSelection && selectedOrdered.every((id) => pinnedSet.has(id));
  const previewHit = previewId ? index.reqs.get(previewId) : null;

  // ===== 基础操作 =====
  const closeSoon = (ms = 0) => setTimeout(() => h().onClose(), ms);
  const flashEditor = () => {
    setTimeout(() => {
      const bar = document.querySelector('.request-bar');
      if (!bar) return;
      bar.classList.remove('cpop-flash'); void bar.offsetWidth; bar.classList.add('cpop-flash');
      setTimeout(() => bar.classList.remove('cpop-flash'), 800);
    }, 60);
  };

  const resetSelection = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
    setAnchorId(null);
    setPreviewId(null);
    hadSelectionRef.current = false;
  };
  const clearTransient = () => {
    resetSelection();
    setFocusId(null);
    setMenu(null);
  };

  const openReq = (r) => {
    resetSelection();
    h().onOpenRequest(r);
    h().onClose();
    flashEditor();
  };
  const sendReq = (r) => {
    if (h().onSendRequest) h().onSendRequest(r);
  };
  const openPreview = (hit) => {
    setFocusId(hit.req.id);
    setPreviewId(hit.req.id);
  };
  const togglePreview = (hit) => {
    setFocusId(hit.req.id);
    setPreviewId((prev) => (prev === hit.req.id ? null : hit.req.id));
  };

  const openMenuAt = (x, y, kind, id, name, pinnedFlag) => {
    setMenu({ x, y, kind, id, name, pinned: pinnedFlag != null ? pinnedFlag : pinnedSet.has(id) });
  };
  const openMenu = (e, kind, id, name) => {
    e.preventDefault();
    e.stopPropagation();
    let x = e.clientX; let y = e.clientY;
    if (e.type === 'click') {
      const r = e.currentTarget.getBoundingClientRect();
      x = r.left; y = r.bottom + 4;
    }
    openMenuAt(x, y, kind, id, name);
  };

  const runAction = (action) => {
    const m = menu; setMenu(null);
    if (!m) return;
    const H = h();
    const hit = index.reqs.get(m.id);
    switch (action) {
      case 'preview': if (hit) openPreview(hit); break;
      case 'send': if (hit) sendReq(hit.req); break;
      case 'open': if (hit) openReq(hit.req); break;
      case 'togglePin': H.onTogglePin && H.onTogglePin(m.id); break;
      case 'duplicateRequest': H.onDuplicateRequest && H.onDuplicateRequest(m.id); break;
      case 'copyAsCurl': H.onCopyAsCurl && H.onCopyAsCurl(m.id); break;
      case 'renameRequest': H.onRenameRequestNode && H.onRenameRequestNode(m.id); break;
      case 'moveRequest': H.onMoveToNode && H.onMoveToNode(m.id, 'request'); break;
      case 'deleteRequest': H.onDeleteRequest && H.onDeleteRequest(m.id); break;
      case 'run': H.onOpenRunner && H.onOpenRunner(m.id); closeSoon(); break;
      case 'batchEdit': H.onBatchEditNode && H.onBatchEditNode(m.id); break;
      case 'newRequest': H.onNewRequest && H.onNewRequest(m.id); closeSoon(); break;
      case 'newFolder': H.onAddFolder && H.onAddFolder(m.id); break;
      case 'rename': H.onRenameNode && H.onRenameNode(m.id, m.name); break;
      case 'moveFolder': H.onMoveToNode && H.onMoveToNode(m.id, 'folder'); break;
      case 'deleteFolder': H.onDeleteFolder && H.onDeleteFolder(m.id); break;
      case 'duplicate': H.onDuplicateNode && H.onDuplicateNode(m.id); break;
      case 'settings': H.onCollectionSettings && H.onCollectionSettings(m.id); break;
      case 'exportCollection': H.onExportCollection && H.onExportCollection(m.id); break;
      case 'deleteCollection': H.onDeleteCollection && H.onDeleteCollection(m.id); break;
      case 'newCollection': H.onNewCollection && H.onNewCollection(); break;
      case 'import': H.onImport && H.onImport(); break;
      case 'exportAll': H.onExportAll && H.onExportAll(); break;
      default: break;
    }
  };

  // ===== 键盘 / 选择 / 分组操作 =====
  const registerItem = (id, el) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  };

  const focusItem = (id) => {
    if (!id) return;
    const el = itemRefs.current.get(id);
    if (el && typeof el.focus === 'function') {
      el.focus({ preventScroll: true });
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    setFocusId(id);
    if (previewId) setPreviewId(id);
  };

  /** 方向键移动：列表按下一行；卡片视图按几何位置（上下找最近行，左右找同行下一项） */
  const moveFocus = (dir) => {
    const els = visibleIds.map((id) => ({ id, el: itemRefs.current.get(id) })).filter((x) => x.el);
    if (!els.length) return;
    const curEl = document.activeElement;
    let idx = els.findIndex((x) => x.el === curEl || x.el.contains(curEl));
    if (idx < 0) idx = els.findIndex((x) => x.id === activeFocusId);
    if (idx < 0) { focusItem(els[0].id); return; }
    const cur = els[idx].el.getBoundingClientRect();
    const centerX = (r) => (r.left + r.right) / 2;
    let target = null;
    if (dir === 'down' || dir === 'up') {
      const candidates = els.filter((x) => {
        const r = x.el.getBoundingClientRect();
        return dir === 'down' ? r.top > cur.bottom - 4 : r.bottom < cur.top + 4;
      });
      if (candidates.length) {
        const edge = dir === 'down'
          ? Math.min(...candidates.map((x) => x.el.getBoundingClientRect().top))
          : Math.max(...candidates.map((x) => x.el.getBoundingClientRect().bottom));
        const row = candidates.filter((x) => {
          const r = x.el.getBoundingClientRect();
          return dir === 'down' ? Math.abs(r.top - edge) < 8 : Math.abs(r.bottom - edge) < 8;
        });
        row.sort((a, b) => Math.abs(centerX(a.el.getBoundingClientRect()) - centerX(cur)) - Math.abs(centerX(b.el.getBoundingClientRect()) - centerX(cur)));
        target = row[0];
      }
    } else if (dir === 'left' || dir === 'right') {
      const row = els.filter((x) => Math.abs(x.el.getBoundingClientRect().top - cur.top) < 8);
      const candidates = row.filter((x) => {
        const r = x.el.getBoundingClientRect();
        return dir === 'right' ? r.left > cur.right - 4 : r.right < cur.left + 4;
      });
      candidates.sort((a, b) => {
        const da = dir === 'right' ? a.el.getBoundingClientRect().left - cur.right : cur.left - a.el.getBoundingClientRect().right;
        const db = dir === 'right' ? b.el.getBoundingClientRect().left - cur.right : cur.left - b.el.getBoundingClientRect().right;
        return da - db;
      });
      target = candidates[0];
    }
    if (target) focusItem(target.id);
    else if (dir === 'up' && idx === 0 && searchRef.current) searchRef.current.focus({ preventScroll: true });
  };

  const applySelectToggle = (e, hit, fromCheck = false) => {
    const id = hit.req.id;
    const shift = e.shiftKey;
    const additive = e.metaKey || e.ctrlKey;
    if (shift && anchorId) {
      const order = visibleIds;
      const a = order.indexOf(anchorId);
      const b = order.indexOf(id);
      if (a >= 0 && b >= 0) {
        const lo = Math.min(a, b); const hi = Math.max(a, b);
        setSelectedIds((prev) => {
          const next = additive ? new Set(prev) : new Set();
          for (let i = lo; i <= hi; i++) next.add(order[i]);
          return next;
        });
        setSelectMode(true);
        if (fromCheck) requestAnimationFrame(() => focusItem(id));
        return;
      }
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setAnchorId(id);
    setSelectMode(true);
    if (fromCheck) requestAnimationFrame(() => focusItem(id));
  };

  const handleMainClick = (e, hit) => {
    if (selectMode || e.metaKey || e.ctrlKey || e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      applySelectToggle(e, hit, false);
      return;
    }
    openReq(hit.req);
  };

  const handleMainKeyDown = (e, hit) => {
    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault(); e.stopPropagation();
      togglePreview(hit);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); e.stopPropagation();
      const dir = e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowLeft' ? 'left' : 'right';
      moveFocus(dir);
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault(); e.stopPropagation();
      if (visibleIds.length) focusItem(e.key === 'Home' ? visibleIds[0] : visibleIds[visibleIds.length - 1]);
      return;
    }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault(); e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect();
      openMenuAt(r.left, r.bottom + 4, 'request', hit.req.id, hit.req.name, pinnedSet.has(hit.req.id));
      return;
    }
  };

  const handleCheckClick = (e, hit) => {
    e.preventDefault();
    e.stopPropagation();
    applySelectToggle(e, hit, true);
  };

  const handleMainFocus = (hit) => {
    const id = hit.req.id;
    setFocusId(id);
    if (previewId && previewId !== id) setPreviewId(id);
  };

  const toggleSelectMode = () => {
    if (selectMode) {
      resetSelection();
      return;
    }
    setSelectMode(true);
    setSelectedIds(new Set());
    setAnchorId(null);
    setPreviewId(null);
  };

  const toggleSelectAll = () => {
    if (!allFilteredIds.length) return;
    if (allFilteredIds.every((id) => selectedIds.has(id))) {
      setSelectedIds(new Set());
      setAnchorId(null);
      return;
    }
    setSelectMode(true);
    setSelectedIds(new Set(allFilteredIds));
    setAnchorId(allFilteredIds[0] || null);
  };

  const toggleGroup = (sectionId, endpointKey) => {
    const k = `${sectionId}|${endpointKey}`;
    setCollapsedEps((prev) => {
      const next = { ...prev };
      if (next[k]) delete next[k]; else next[k] = true;
      return next;
    });
  };

  const bulkRun = () => {
    if (!selectedOrdered.length) return;
    if (h().onRunRequests) { h().onRunRequests(selectedOrdered); closeSoon(); }
  };
  const bulkPin = () => {
    if (!selectedOrdered.length) return;
    if (h().onSetPinned) h().onSetPinned(selectedOrdered, !allPinned);
  };
  const bulkEdit = () => {
    if (selectedOrdered.length && h().onBatchEditRequests) h().onBatchEditRequests(selectedOrdered);
  };
  const bulkMove = () => {
    if (selectedOrdered.length && h().onMoveSelection) h().onMoveSelection(selectedOrdered);
  };
  const bulkDelete = () => {
    if (selectedOrdered.length && h().onDeleteRequests) h().onDeleteRequests(selectedOrdered);
  };

  // 稳定回调转发：列表行 / 卡片用 memo，父层因选择/焦点重渲染时不连带刷新全部条目
  const apiRef = useRef({});
  apiRef.current = {
    ref: registerItem,
    click: handleMainClick,
    key: handleMainKeyDown,
    check: handleCheckClick,
    focus: handleMainFocus,
    preview: openPreview,
    send: (hit) => sendReq(hit.req),
    menu: (e, hit) => openMenu(e, 'request', hit.req.id, hit.req.name),
    context: (e, hit) => openMenu(e, 'request', hit.req.id, hit.req.name)
  };
  const act = useMemo(() => ({
    ref: (id, el) => apiRef.current.ref(id, el),
    click: (e, hit) => apiRef.current.click(e, hit),
    key: (e, hit) => apiRef.current.key(e, hit),
    check: (e, hit) => apiRef.current.check(e, hit),
    focus: (hit) => apiRef.current.focus(hit),
    preview: (hit) => apiRef.current.preview(hit),
    send: (hit) => apiRef.current.send(hit),
    menu: (e, hit) => apiRef.current.menu(e, hit),
    context: (e, hit) => apiRef.current.context(e, hit)
  }), []);

  // ===== 加载 / 定位 / 选择状态生命周期 =====
  // 打开：聚焦搜索；收起：清理临时选择与预览（保留查询、文件夹、视图与滚动位置）
  useLayoutEffect(() => {
    if (!open) {
      setMenu(null);
      resetSelection();
      setFocusId(null);
      return undefined;
    }
    const t = setTimeout(() => { if (searchRef.current) searchRef.current.focus({ preventScroll: true }); }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 集合数据变化（删除 / 移动 / 取消置顶等）后，剔除不再属于当前视图的选中项与预览项；
  // 全删空后自动退出选择模式，避免操作完成后仍显示“已选 N 项”却没有对应条目。
  useEffect(() => {
    setSelectedIds((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const next = new Set();
      for (const id of prev) { if (filteredSet.has(id)) next.add(id); else changed = true; }
      return changed ? next : prev;
    });
    setPreviewId((prev) => (prev && !filteredSet.has(prev) ? null : prev));
    setFlashId((prev) => (prev && !index.reqs.has(prev) ? null : prev));
  }, [index, filteredSet]);

  useEffect(() => {
    if (selectedIds.size > 0) {
      hadSelectionRef.current = true;
      return;
    }
    if (selectMode && hadSelectionRef.current) setSelectMode(false);
    hadSelectionRef.current = false;
  }, [selectedIds, selectMode]);

  // 定位当前请求：切到所在文件夹、展开该接口分组、清空搜索并滚动闪烁
  const revealTick = reveal && reveal.tick;
  useEffect(() => {
    if (!revealTick || !reveal.reqId || revealTick <= handledRevealTick) return undefined;
    handledRevealTick = revealTick;
    const hit = index.reqs.get(reveal.reqId);
    if (!hit) return undefined;
    setNav(hit.top);
    setQ('');
    setChip('all');
    resetSelection();
    setFocusId(reveal.reqId);
    setFlashId(reveal.reqId);
    const ownerId = hit.pathIds[hit.pathIds.length - 1];
    const groupKey = `${ownerId}|${uriKey(hit.req)}`;
    setCollapsedEps((prev) => {
      if (!prev[groupKey]) return prev;
      const next = { ...prev };
      delete next[groupKey];
      return next;
    });
    const t1 = setTimeout(() => {
      const el = scrollRef.current && scrollRef.current.querySelector(`[data-card-id="${reveal.reqId}"]`);
      if (el && scrollRef.current) scrollRef.current.scrollTop = Math.max(0, el.offsetTop - scrollRef.current.clientHeight / 2 + el.offsetHeight / 2);
    }, 90);
    const t2 = setTimeout(() => setFlashId(null), 1600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTick]);

  // Esc 层级：Quick Look → 选择模式 / 多选 → 搜索词（由浮层外层统一调用）
  escRef.current = () => {
    if (previewId) { setPreviewId(null); return true; }
    if (selectMode || selectedIds.size > 0) { resetSelection(); return true; }
    if (q && document.activeElement === searchRef.current) { onSearch(''); return true; }
    return false;
  };

  const pickNav = (id) => {
    if (id === curNav && !q) {
      if (selectMode || selectedIds.size > 0) { resetSelection(); setFocusId(null); }
      return;
    }
    setNav(id);
    setQ('');
    clearTransient();
    partial();
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };
  const pickChip = (c) => {
    if (c === chip) return;
    setChip(c);
    clearTransient();
    partial();
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };
  const onSearch = (value) => {
    setQ(value);
    clearTransient();
    partial();
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  // ===== 渲染 =====
  let crumb = null;
  if (qq) crumb = <>搜索「<b>{q.trim()}</b>」</>;
  else if (curNav === 'pin') crumb = <b>置顶</b>;
  else if (curNav === 'recent') crumb = <b>最近发送</b>;
  else if (curNav && index.nodes.has(curNav)) {
    const p = index.nodes.get(curNav).path;
    crumb = p.map((x, i) => (i === p.length - 1 ? <b key={i}>{x}</b> : <span key={i}>{x} / </span>));
  }

  const whereOf = (s, hit) => {
    if (!s.flat) return '';
    return s.id === 'search'
      ? hit.path.join(' / ')
      : (hit.path.slice(1).join(' / ') || hit.path[0] || '');
  };

  const renderItem = (s, hit, opts) => {
    const req = hit.req;
    const last = lastSendMap ? lastSendMap.get(req.id) : null;
    const common = {
      hit,
      last,
      sending: sending.has(req.id),
      inTab: inTab.has(req.id),
      current: activeRequestId === req.id,
      selected: selectedIds.has(req.id),
      previewing: previewId === req.id,
      flash: flashId === req.id,
      active: activeFocusId === req.id,
      focused: focusId === req.id,
      grouped: !opts.showMethod,
      showMethod: opts.showMethod,
      showPath: opts.showPath,
      showWhere: opts.showWhere,
      where: opts.where || '',
      act
    };
    return viewMode === 'list'
      ? <RequestRow key={req.id} {...common} />
      : <RequestTile key={req.id} {...common} />;
  };

  let budget = fullRender ? Infinity : FIRST_BATCH;
  // 右侧 Quick Look 定位信息
  const previewWhere = previewHit ? previewHit.path.join(' / ') : '';

  return (
    <>
      <div className="cpop-head">
        <span className="cpop-title">API 集合<span>{total}</span></span>
        <label className="cpop-search">
          <JbIcon name="search" size={14} />
          <input
            ref={searchRef}
            value={q}
            placeholder="搜索名称 / 路径 / 方法 / 域名…"
            spellCheck={false}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                if (!visibleIds.length) return;
                e.preventDefault();
                focusItem(e.key === 'ArrowDown' ? visibleIds[0] : visibleIds[visibleIds.length - 1]);
              }
              if (e.key === 'Enter' && q.trim() && firstShown && qq === q.trim().toLowerCase()) {
                e.preventDefault();
                openReq(firstShown.req);
              }
              if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); onSearch(''); }
            }}
          />
          {q && <span className="cpop-clear" title="清空" onMouseDown={(e) => { e.preventDefault(); onSearch(''); }}><JbIcon name="close" size={12} /></span>}
        </label>
        <button type="button" className="cpop-ib" title="定位当前请求" onClick={() => { if (h().onRevealRequest) h().onRevealRequest(); }}><JbIcon name="locate" size={15} /></button>
        <button type="button" className="cpop-ib" title="新建请求" onClick={() => { h().onNewRequest && h().onNewRequest(); closeSoon(); }}><JbIcon name="add" size={15} /></button>
        <button type="button" className="cpop-ib" title="新建集合 / 导入 / 导出" onClick={(e) => openMenu(e, 'global', null, '')}><JbIcon name="more-options" size={15} /></button>
        <button type="button" className="cpop-ib" title="收起（Esc）" onClick={() => h().onClose()}><JbIcon name="close" size={14} /></button>
      </div>

      <div className={`cpop-body${previewHit ? ' has-preview' : ''}`}>
        <NavPane
          collections={collections}
          curNav={curNav}
          activeTop={activeRequestId && index.reqs.get(activeRequestId) ? index.reqs.get(activeRequestId).top : null}
          pinnedCount={pinned.length}
          recentCount={recent.length}
          searching={!!qq}
          onPick={pickNav}
          onMenu={openMenu}
        />

        <div className={`cpop-content${selectMode ? ' is-selecting' : ''}`}>
          <div className="cpop-bar" onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && visibleIds.length && e.target instanceof HTMLElement && e.target.closest('button')) {
              e.preventDefault();
              focusItem(visibleIds[0]);
            }
          }}>
            <span className="cpop-crumb">{crumb}</span>
            <span className="cpop-sp" />
            <div className="cpop-bar-tools">
              <Segmented
                value={chip}
                onChange={pickChip}
                ariaLabel="筛选请求"
                options={[['all', `全部 ${counts.all}`], ['fixed', `固定地址 ${counts.fixed}`], ['fail', `最近失败 ${counts.fail}`]]}
              />
              <span className="cpop-bar-sep" aria-hidden="true" />
              <Segmented
                value={viewMode}
                onChange={setViewMode}
                ariaLabel="视图"
                className="cpop-viewseg"
                options={[['list', <><ListGlyph />列表</>], ['card', <><GridGlyph />卡片</>]]}
              />
              <button
                type="button"
                className={`cpop-select-btn${selectMode ? ' on' : ''}`}
                onClick={toggleSelectMode}
                aria-pressed={selectMode}
                title={selectMode ? '退出选择模式（Esc）' : '进入选择模式；也可用 Ctrl/⌘ 或 Shift 点击多选'}
              >
                <SelectGlyph on={selectMode} />
                <span>{selectMode ? '完成' : '选择'}</span>
              </button>
            </div>
          </div>

          <div className={`cpop-scroll${selectMode ? ' is-selecting' : ''}`} ref={scrollRef}>
            <div className="cpop-scroll-in">
              <div className="cpop-anim">
                {importing && <div className="pane-skeleton" aria-busy="true"><i /><i /><i /><i /></div>}
                {!importing && (collections || []).length === 0 && (
                  <div className="empty-guide cpop-empty-guide">
                    <div className="empty-guide-title">还没有集合</div>
                    <div className="empty-guide-desc">集合用于归类保存请求，支持公共 Headers / 授权 / 批量运行</div>
                    <button className="btn-block" onClick={() => h().onNewCollection && h().onNewCollection()}>+ 新建集合</button>
                    <button className="btn-block" onClick={() => { h().onNewRequest && h().onNewRequest(); closeSoon(); }}>+ 新建请求</button>
                    <button className="btn-block" onClick={() => h().onImport && h().onImport()}>导入…（也可直接拖文件到窗口）</button>
                  </div>
                )}
                {!importing && sections.map((s, si) => {
                  const all = s.items.filter((x) => passChip(x, chip, lastSendMap));
                  if (!all.length && (chip !== 'all' || !s.nodeId)) return null;
                  if (budget <= 0) return null;
                  const groups = s.flat ? null : groupRequestsByEndpoint(all);
                  const groupHeaders = groups ? groups.filter((g) => g.total > 1).length : 0;
                  const estimate = viewMode === 'list'
                    ? 54 + all.length * 48 + groupHeaders * 42
                    : 54 + Math.ceil(all.length / 4) * 104 + groupHeaders * 46;
                  const children = [];

                  if (s.flat) {
                    for (const hit of all) {
                      if (budget <= 0) break;
                      budget -= 1;
                      children.push(renderItem(s, hit, { showMethod: true, showPath: true, showWhere: true, where: whereOf(s, hit) }));
                    }
                  } else if (all.length > 0) {
                    for (const g of groups) {
                      if (budget <= 0) break;
                      const isMulti = g.total > 1;
                      const gk = `${s.id}|${g.key}`;
                      const collapsed = isMulti && !!collapsedEps[gk];
                      if (isMulti) {
                        children.push(
                          <EndpointHeader
                            key={`ep:${g.key}`}
                            group={g}
                            sameTotal={index.same.get(g.key) || g.total}
                            collapsed={collapsed}
                            viewMode={viewMode}
                            onToggle={() => toggleGroup(s.id, g.key)}
                            onSame={h().onOpenSameEndpoint ? () => { h().onOpenSameEndpoint(g.items[0].req); h().onClose(); } : null}
                            onRun={h().onRunEndpoint ? () => { h().onRunEndpoint(g.items[0].req); closeSoon(); } : null}
                          />
                        );
                        if (collapsed) continue;
                      }
                      for (const hit of g.items) {
                        if (budget <= 0) break;
                        budget -= 1;
                        children.push(renderItem(s, hit, {
                          showMethod: !isMulti,
                          showPath: !isMulti,
                          showWhere: false,
                          where: ''
                        }));
                      }
                    }
                  }

                  return (
                    <section
                      key={s.id}
                      className={`cpop-sec-wrap cpop-sec-${viewMode}`}
                      style={{ containIntrinsicSize: `auto ${Math.max(84, estimate)}px` }}
                    >
                      <div
                        className="cpop-sec"
                        onContextMenu={s.nodeId ? (e) => openMenu(e, s.nodeKind || 'folder', s.nodeId, index.nodes.get(s.nodeId) ? index.nodes.get(s.nodeId).node.name : '') : undefined}
                      >
                        <span className={`cpop-sec-ic palette-tint-${NAV_TONES[si % NAV_TONES.length]}`} aria-hidden="true">
                          <JbIcon name={s.icon || 'folder'} size={12} />
                        </span>
                        <b>{s.title}</b>
                        {s.sub && <span className="cpop-sec-sub">{s.sub}</span>}
                        <span className="cpop-sec-c">{all.length}</span>
                        <span className="cpop-sec-ln" />
                        {s.runnable && all.length > 0 && (
                          <span className="cpop-sec-act" title="批量运行这个文件夹里的请求" onClick={() => { h().onOpenRunner && h().onOpenRunner(s.nodeId); closeSoon(); }}>
                            <JbIcon name="play" size={11} />运行全部
                          </span>
                        )}
                        {s.nodeId && !qq && (
                          <span className="cpop-sec-act cpop-sec-more" title="更多操作" onClick={(e) => openMenu(e, s.nodeKind || 'folder', s.nodeId, index.nodes.get(s.nodeId).node.name)}>
                            <JbIcon name="more-options" size={14} />
                          </span>
                        )}
                      </div>
                      {all.length === 0 ? (
                        <div className="cpop-sec-empty">空文件夹</div>
                      ) : (
                        <div className={viewMode === 'list' ? 'cpop-list' : 'cpop-tile-grid'}>
                          {children}
                        </div>
                      )}
                    </section>
                  );
                })}
                {!importing && (collections || []).length > 0 && shownCount === 0 && (
                  <div className="cpop-empty">
                    {qq ? '没有匹配的请求' : chip !== 'all' ? '没有符合筛选条件的请求' : curNav === 'pin' ? '还没有置顶的请求：在条目上右键 → 置顶' : curNav === 'recent' ? '还没有发送记录' : sections.length ? '' : '这里还没有请求'}
                  </div>
                )}
              </div>
            </div>
          </div>

          {(selectMode || hasSelection) ? (
            <div className="cpop-bulkbar" role="toolbar" aria-label="已选请求操作">
              <span className="cpop-bulk-info">
                {hasSelection ? <>已选 <b>{selectedIds.size}</b> 项</> : '点选条目，可多选'}
              </span>
              <button type="button" className="cpop-bulk-link" onClick={toggleSelectAll} disabled={!allFilteredIds.length}>
                {allSelected ? '取消全选' : '全选'}
              </button>
              <span className="cpop-bulk-hint">Enter 选择 · Space 预览 · Esc 退出</span>
              <span className="cpop-sp" />
              <button type="button" className="cpop-bulk-btn is-primary" onClick={bulkRun} disabled={!hasSelection} title="批量运行选中的请求（打开 Collection Runner）">
                <JbIcon name="play" size={12} />运行
              </button>
              <button type="button" className="cpop-bulk-btn" onClick={bulkPin} disabled={!hasSelection} title={allPinned ? '取消置顶选中的请求' : '置顶选中的请求'}>
                <JbIcon name="pin" size={12} />{allPinned ? '取消置顶' : '置顶'}
              </button>
              <button type="button" className="cpop-bulk-btn" onClick={bulkEdit} disabled={!hasSelection} title="批量修改选中的请求">
                <JbIcon name="pencil" size={12} />批量修改
              </button>
              <button type="button" className="cpop-bulk-btn" onClick={bulkMove} disabled={!hasSelection} title="把选中的请求移动到其他文件夹">
                <JbIcon name="folder" size={12} />移动
              </button>
              <span className="cpop-bulk-sep" aria-hidden="true" />
              <button type="button" className="cpop-bulk-btn is-danger" onClick={bulkDelete} disabled={!hasSelection} title="删除选中的请求">
                <JbIcon name="trash" size={12} />删除
              </button>
            </div>
          ) : (
            <div className="cpop-foot">
              <span className="cpop-foot-hint"><b>点击</b>打开</span>
              <span className="cpop-foot-hint"><kbd>Space</kbd>预览</span>
              <span className="cpop-foot-hint"><kbd>↑ ↓ ← →</kbd>导航</span>
              <span className="cpop-foot-hint"><kbd>Ctrl/⌘</kbd> / <kbd>Shift</kbd> 多选</span>
              <span className="cpop-sp" />
              <span className="cpop-foot-count">显示 {shownCount} 条</span>
            </div>
          )}
        </div>

        {previewHit && (
          <CollectionQuickLook
            req={previewHit.req}
            last={lastSendMap ? lastSendMap.get(previewHit.req.id) : null}
            sending={sending.has(previewHit.req.id)}
            inTab={inTab.has(previewHit.req.id)}
            pinned={pinnedSet.has(previewHit.req.id)}
            where={previewWhere}
            onClose={() => setPreviewId(null)}
            onOpen={openReq}
            onSend={(r) => sendReq(r)}
            onTogglePin={(id) => { if (h().onTogglePin) h().onTogglePin(id); }}
          />
        )}
      </div>

      {menu && <PopMenu menu={menu} onAction={runAction} onClose={() => setMenu(null)} />}
    </>
  );
});

/** 左栏：置顶 / 最近 / 集合树（集合 → 文件夹 → 嵌套文件夹），选中块在条目间弹簧滑动 */
function NavPane({ collections, curNav, activeTop, pinnedCount, recentCount, searching, onPick, onMenu }) {
  const boxRef = useRef(null);
  const [ind, setInd] = useState(null);
  const [collapsed, setCollapsed] = useState(() => new Set());

  // 子节点 → 父节点；用于切换位置时自动展开目标所在路径
  const parentMap = useMemo(() => {
    const map = new Map();
    const walk = (folder, parentId) => {
      map.set(folder.id, parentId);
      (folder.folders || []).forEach((sub) => walk(sub, folder.id));
    };
    (collections || []).forEach((c) => (c.folders || []).forEach((f) => walk(f, c.id)));
    return map;
  }, [collections]);

  // 选中文件夹 / 当前请求所在目录始终展开；用户手动收起后保持收起，直到切换位置
  useEffect(() => {
    if (!curNav && !activeTop) return;
    setCollapsed((prev) => {
      if (!prev.size) return prev;
      let changed = false;
      const next = new Set(prev);
      const expandChain = (id) => {
        let cur = id;
        while (cur) {
          if (next.delete(cur)) changed = true;
          cur = parentMap.get(cur) || null;
        }
      };
      if (curNav && curNav !== 'pin' && curNav !== 'recent') expandChain(curNav);
      if (activeTop) expandChain(activeTop);
      return changed ? next : prev;
    });
    // 仅在位置变化时处理；parentMap 变化（编辑 / 移动后）不应强制重新展开用户收起的目录
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curNav, activeTop]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const el = box && !searching ? box.querySelector('.cpop-ni.on') : null;
    if (!box || !el) { setInd(null); return; }
    const br = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    // 指示块相对滚动内容定位（含 scrollTop），嵌套目录展开 / 收起后仍能准确跟随
    setInd({ top: r.top - br.top + box.scrollTop, height: r.height });
  }, [curNav, searching, collections, pinnedCount, recentCount, collapsed]);

  const toggleNode = (id) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // 文件夹树行：层级缩进 + 树形引导线 + 展开箭头；根目录与叶子节点保留占位箭头以对齐图标
  const treeRow = ({ id, label, count, depth = 0, tone = 'blue', hasChildren = false, dim = false, menuKind = null, name = '', title = '' }) => {
    const isCollapsed = collapsed.has(id);
    const guides = [];
    for (let i = 0; i <= depth; i++) {
      guides.push(<span key={i} className="cpop-tree-guide" style={{ left: 9 + i * 20 }} aria-hidden="true" />);
    }
    return (
      <div
        key={id}
        className={`cpop-ni cpop-tree-row${!searching && curNav === id ? ' on' : ''}${dim ? ' dim' : ''}`}
        style={{ paddingLeft: 22 + depth * 20 }}
        onContextMenu={menuKind ? (e) => onMenu(e, menuKind, id, name || label) : undefined}
      >
        {guides}
        {hasChildren ? (
          <button
            type="button"
            className="cpop-twist cpop-ni-twist"
            onClick={(e) => { e.stopPropagation(); toggleNode(id); }}
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? '展开' : '收起'} ${label}`}
            title={isCollapsed ? '展开子文件夹' : '收起子文件夹'}
          >
            <JbIcon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={11} />
          </button>
        ) : (
          <span className="cpop-twist is-leaf" aria-hidden="true" />
        )}
        <button
          type="button"
          className="cpop-ni-main"
          onClick={() => onPick(id)}
          title={title || label}
          aria-current={!searching && curNav === id ? 'page' : undefined}
        >
          <span className={`cpop-ni-ic palette-tint-${tone}`} aria-hidden="true">
            <JbIcon name="folder" size={12} />
          </span>
          <span className="cpop-ni-nm">{label}</span>
          {activeTop === id && <span className="cpop-ni-cur" title="当前请求在这里" />}
          <span className="cpop-ni-c">{count}</span>
        </button>
        {menuKind && (
          <button
            type="button"
            className="cpop-ni-more"
            title="更多操作"
            aria-label={`${label} 更多操作`}
            onClick={(e) => { e.stopPropagation(); onMenu(e, menuKind, id, name || label); }}
          >
            <JbIcon name="more-options" size={13} />
          </button>
        )}
      </div>
    );
  };

  const renderFolder = (folder, depth, toneIdx) => {
    const children = folder.folders || [];
    return (
      <React.Fragment key={folder.id}>
        {treeRow({
          id: folder.id,
          label: folder.name,
          count: countRequests(folder),
          depth,
          tone: NAV_TONES[toneIdx % NAV_TONES.length],
          hasChildren: children.length > 0,
          menuKind: 'folder',
          name: folder.name,
          title: folder.doc || folder.name
        })}
        {children.length > 0 && !collapsed.has(folder.id) &&
          children.map((sub, i) => renderFolder(sub, depth + 1, toneIdx + 1 + i))}
      </React.Fragment>
    );
  };

  const item = (id, label, count, opts = {}) => (
    <div
      key={id}
      className={`cpop-ni${!searching && curNav === id ? ' on' : ''}${opts.dim ? ' dim' : ''}`}
      onClick={() => onPick(id)}
      onContextMenu={opts.menuKind ? (e) => onMenu(e, opts.menuKind, id, opts.name || label) : undefined}
      title={opts.title}
    >
      {opts.icon && (
        <span className={`cpop-ni-ic palette-tint-${opts.tone || 'blue'}`} aria-hidden="true">
          <JbIcon name={opts.icon} size={13} />
        </span>
      )}
      <span className="cpop-ni-nm">{label}</span>
      {activeTop === id && <span className="cpop-ni-cur" title="当前请求在这里" />}
      <span className="cpop-ni-c">{count}</span>
      {opts.menuKind && (
        <span className="cpop-ni-more" title="更多操作" onClick={(e) => onMenu(e, opts.menuKind, id, opts.name || label)}><JbIcon name="more-options" size={13} /></span>
      )}
    </div>
  );

  return (
    <div className="cpop-nav" ref={boxRef}>
      <div className="cpop-nav-ind" style={ind ? { transform: `translateY(${ind.top}px)`, height: ind.height, opacity: 1 } : { opacity: 0 }} />
      {item('pin', '置顶', pinnedCount, { icon: 'pin', tone: 'orange' })}
      {item('recent', '最近发送', recentCount, { icon: 'time', tone: 'blue' })}
      {(collections || []).length > 0 && (
        <>
          <div className="cpop-nav-sep" />
          <div className="cpop-nav-label">集合与文件夹</div>
        </>
      )}
      {(collections || []).map((c, ci) => {
        const rootCount = (c.requests || []).length;
        const folders = c.folders || [];
        const hasChildren = rootCount > 0 || folders.length > 0;
        const isCollapsed = collapsed.has(c.id);
        const showRoot = rootCount > 0 || folders.length === 0;
        return (
          <React.Fragment key={c.id}>
            <div className="cpop-ng" onContextMenu={(e) => onMenu(e, 'collection', c.id, c.name)} title={c.doc || c.name}>
              <button
                type="button"
                className="cpop-ng-main"
                onClick={() => { if (hasChildren) toggleNode(c.id); }}
                disabled={!hasChildren}
                aria-expanded={hasChildren ? !isCollapsed : undefined}
                title={hasChildren ? `${isCollapsed ? '展开' : '收起'} ${c.name}` : c.name}
              >
                {hasChildren ? (
                  <span className="cpop-twist cpop-ng-twist" aria-hidden="true">
                    <JbIcon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={11} />
                  </span>
                ) : (
                  <span className="cpop-twist cpop-ng-twist is-leaf" aria-hidden="true" />
                )}
                <span className={`cpop-ng-ic palette-tint-${NAV_TONES[ci % NAV_TONES.length]}`} aria-hidden="true">
                  <JbIcon name="archive" size={11} />
                </span>
                <span className="cpop-ng-nm">{c.name}</span>
                <span className="cpop-ng-c">{countRequests(c)}</span>
              </button>
              <button
                type="button"
                className="cpop-ni-more"
                title="集合操作"
                aria-label={`${c.name} 集合操作`}
                onClick={(e) => onMenu(e, 'collection', c.id, c.name)}
              >
                <JbIcon name="more-options" size={13} />
              </button>
            </div>
            {hasChildren && !isCollapsed && (
              <div className="cpop-tree" role="group" aria-label={c.name}>
                {showRoot && treeRow({
                  id: c.id, label: '根目录', count: rootCount, depth: 0, tone: 'gray', dim: true,
                  title: '集合根目录下的请求'
                })}
                {folders.map((f, fi) => renderFolder(f, 0, fi))}
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** macOS 分段控件：滑块在选项间弹簧移动；支持左右方向键 */
function Segmented({ value, options, onChange, className = '', ariaLabel }) {
  const boxRef = useRef(null);
  const [thumb, setThumb] = useState(null);
  useLayoutEffect(() => {
    const el = boxRef.current && boxRef.current.querySelector('.cpop-seg-opt.on');
    setThumb(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
  }, [value, options.map((o) => o[0]).join('|')]);

  const move = (dir) => {
    const idx = options.findIndex(([k]) => k === value);
    if (idx < 0) return;
    const next = options[(idx + dir + options.length) % options.length];
    if (!next) return;
    onChange(next[0]);
    requestAnimationFrame(() => {
      const el = boxRef.current && boxRef.current.querySelector(`[data-seg="${next[0]}"]`);
      if (el) el.focus();
    });
  };

  return (
    <div
      className={`cpop-seg ${className}`}
      ref={boxRef}
      role="group"
      aria-label={ariaLabel}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          move(e.key === 'ArrowRight' ? 1 : -1);
        }
      }}
    >
      <span className="cpop-seg-thumb" style={thumb ? { transform: `translateX(${thumb.left}px)`, width: thumb.width, opacity: 1 } : { opacity: 0 }} />
      {options.map(([k, label]) => (
        <button
          key={k}
          type="button"
          data-seg={k}
          className={`cpop-seg-opt${value === k ? ' on' : ''}`}
          aria-pressed={value === k}
          onClick={() => onChange(k)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function menuItems(kind, pinned) {
  switch (kind) {
    case 'request':
      return [
        ['preview', '快速预览'], ['open', '打开'], ['send', '发送'], ['togglePin', pinned ? '取消置顶' : '置顶'], '-',
        ['duplicateRequest', '复制请求'], ['copyAsCurl', '复制为 cURL'], '-',
        ['renameRequest', '重命名'], ['moveRequest', '移动到…'], '-',
        ['deleteRequest', '删除', true]
      ];
    case 'folder':
      return [
        ['run', '运行全部'], ['batchEdit', '批量修改…'], '-',
        ['newRequest', '新建请求'], ['newFolder', '新建子文件夹'], '-',
        ['rename', '重命名'], ['moveFolder', '移动到…'], '-',
        ['deleteFolder', '删除文件夹', true]
      ];
    case 'collection':
      return [
        ['run', '运行全部'], ['batchEdit', '批量修改…'], '-',
        ['newRequest', '新建请求'], ['newFolder', '新建文件夹'], '-',
        ['rename', '重命名'], ['duplicate', '复制'], ['settings', '集合设置…'], ['exportCollection', '导出集合'], '-',
        ['deleteCollection', '删除集合', true]
      ];
    case 'global':
      return [['newCollection', '新建集合'], '-', ['import', '导入…'], ['exportAll', '导出全部集合与环境…']];
    default:
      return [];
  }
}

function PopMenu({ menu, onAction, onClose }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const r = ref.current.getBoundingClientRect();
    let left = menu.x; let top = menu.y;
    if (left + r.width > window.innerWidth - 4) left = window.innerWidth - r.width - 4;
    if (top + r.height > window.innerHeight - 4) top = Math.max(4, menu.y - r.height - 8);
    setPos({ left: Math.max(4, left), top: Math.max(4, top) });
  }, [menu]);
  useEffect(() => {
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true); };
  }, [onClose]);
  return createPortal(
    <div ref={ref} className="context-menu cpop-menu" style={pos} onContextMenu={(e) => e.preventDefault()} onMouseDown={(e) => e.stopPropagation()}>
      {menuItems(menu.kind, menu.pinned).map((it, i) => (it === '-'
        ? <div key={`s${i}`} className="context-menu-separator" />
        : <div key={it[0]} className={`context-menu-item${it[2] ? ' context-menu-item-danger' : ''}`} onClick={() => onAction(it[0])}>{it[1]}</div>))}
    </div>,
    document.body
  );
}
