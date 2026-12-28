import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, memo, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { findRequestAncestorIds, nameFromUrl, countRequests } from '../utils/collectionUtil.js';
import { uriKey } from '../utils/endpointUtil.js';
import { JbIcon } from './Icons.jsx';

/**
 * API 集合浮层（替代原左侧集合树）
 * - 点活动栏「API 集合」图标从图标处弹簧放大，铺满活动栏右侧整块主区；点外部 / Esc / 再点图标收起（缩回图标）
 * - 左栏：置顶 / 最近发送 / 各集合的顶层文件夹（滑动选中块）；右侧：子文件夹分段（段标题吸顶）+ 请求卡片
 * - 卡片：方法 + 名称 / 路径 / 域名（变量或固定）+ 同接口 ×N + 最近状态；悬停 ▶ 发送、⋯ 菜单
 * - 收起后保留搜索词、所在文件夹、筛选与滚动位置（组件常驻，只是隐藏）
 *
 * 性能：
 * - App 每次输入都会重渲染：外层只把最新回调存进 ref，内层 Body / 卡片用 memo + 稳定回调，只随数据变化重渲染
 * - 启动后空闲时预先渲染（隐藏），首次打开不用现建几百张卡片；收起后整体 content-visibility:hidden，不参与样式/布局
 * - 打开 / 切换只给前 9 张卡片播入场动画；搜索不播动画、用 useDeferredValue 保证输入跟手
 * - 切换文件夹先渲染前 ~40 张卡片，其余下一帧补上；屏幕外分段 content-visibility:auto 跳过排版
 */
const LEAD = 9;          // 播入场动画的卡片数（16ms 错开，最后一张 128ms 开始）
const FIRST_BATCH = 40;  // 切换后首帧渲染的卡片数

const METHOD_SHORT = { DELETE: 'DEL', OPTIONS: 'OPT' };
const NAV_TONES = ['blue', 'green', 'orange', 'purple', 'cyan', 'red'];
const displayName = (r) => (r.name && r.name !== '未命名请求' ? r.name : nameFromUrl(r.url));
const okStatus = (s) => typeof s === 'number' && s < 400;
const RECENT_MAX = 60;
// 已处理的「定位当前请求」信号：浮层首次挂载时不重放之前的旧信号
let handledRevealTick = 0;

function splitUrl(url) {
  const u = String(url || '').trim();
  const m = u.match(/^([a-zA-Z][\w+.-]*:\/\/)?([^/?#]*)([^?#]*)/);
  if (!m) return { host: '', path: u };
  return { host: m[2] || '', path: m[3] || (m[2] ? '/' : '') };
}

function relTime(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return new Date(t).toLocaleDateString();
}

export default function CollectionsPopover(props) {
  const { open, barRef, btnRef } = props;
  // 最新回调放 ref：Body 用 memo 拦住无关重渲染，同时永远调到最新的处理函数
  const hRef = useRef(props);
  hRef.current = props;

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

  // 点外部收起 / Esc 收起（弹窗、右键菜单、提示里的操作不算外部）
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

const PopBody = memo(function PopBody({ hRef, open, collections, pinnedIds, openRequestIds, sendingIds, lastSendMap, activeRequestId, importing, reveal }) {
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

  // ===== 视图状态（收起后保留） =====
  const [nav, setNav] = useState(null); // node id | 'pin' | 'recent'
  const [q, setQ] = useState('');
  const [chip, setChip] = useState('all'); // all | fixed | fail
  const [menu, setMenu] = useState(null); // { x, y, kind, id, name }
  const [flashId, setFlashId] = useState(null);
  const [pressedId, setPressedId] = useState(null);
  const searchRef = useRef(null);
  const scrollRef = useRef(null);
  const animRef = useRef(null);
  // 入场动画：只切换容器 class 重播前 LEAD 张卡片的动画，不重建 DOM（以前是换 key 整体重挂载）
  const bump = () => {
    const el = animRef.current;
    if (!el) return;
    el.classList.remove('cpop-anim-stagger');
    void el.offsetWidth;
    el.classList.add('cpop-anim-stagger');
  };
  // 切换文件夹 / 筛选后先渲染一部分卡片，下一帧补齐，首帧更快出现
  const [fullRender, setFullRender] = useState(true);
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

  // 打开：前几张卡片依次弹出 + 聚焦搜索
  useLayoutEffect(() => {
    if (!open) { setMenu(null); return undefined; }
    bump();
    const t = setTimeout(() => { if (searchRef.current) searchRef.current.focus({ preventScroll: true }); }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 定位当前请求：切到所在文件夹、清空搜索、滚到卡片并闪一下
  const revealTick = reveal && reveal.tick;
  useEffect(() => {
    if (!revealTick || !reveal.reqId || revealTick <= handledRevealTick) return undefined;
    handledRevealTick = revealTick;
    const hit = index.reqs.get(reveal.reqId);
    if (!hit) return undefined;
    setNav(hit.top); setQ(''); setChip('all');
    setFlashId(reveal.reqId);
    const t1 = setTimeout(() => {
      const el = scrollRef.current && scrollRef.current.querySelector(`[data-card-id="${reveal.reqId}"]`);
      if (el && scrollRef.current) scrollRef.current.scrollTop = Math.max(0, el.offsetTop - scrollRef.current.clientHeight / 2 + el.offsetHeight / 2);
    }, 40);
    const t2 = setTimeout(() => setFlashId(null), 1400);
    return () => { clearTimeout(t1); clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTick]);

  // ===== 内容：分段 =====
  // 搜索词延后一拍参与计算：输入框先更新，结果在空闲时跟上
  const dq = useDeferredValue(q);
  const qq = dq.trim().toLowerCase();
  const sections = useMemo(() => {
    const out = [];
    const reqsOf = (node) => (node.requests || []).map((r) => index.reqs.get(r.id)).filter(Boolean);
    if (qq) {
      const groups = new Map();
      for (const hit of index.reqs.values()) {
        const r = hit.req;
        const { host, path } = splitUrl(r.url);
        const text = `${displayName(r)} ${r.name || ''} ${path} ${host} ${r.method || ''} ${hit.path.join('/')}`.toLowerCase();
        if (!text.includes(qq)) continue;
        const key = hit.pathIds[hit.pathIds.length - 1];
        if (!groups.has(key)) groups.set(key, { id: key, title: hit.path.join(' / '), items: [], nodeId: key });
        groups.get(key).items.push(hit);
      }
      out.push(...groups.values());
    } else if (curNav === 'pin') {
      out.push({ id: 'pin', title: '置顶', sub: '右键卡片 → 置顶', items: pinned });
    } else if (curNav === 'recent') {
      out.push({ id: 'recent', title: '最近发送', sub: '按时间倒序', items: recent });
    } else if (curNav && index.nodes.has(curNav)) {
      const { node, isCol } = index.nodes.get(curNav);
      if (isCol) {
        out.push({ id: node.id, title: '根目录', items: reqsOf(node), nodeId: node.id, nodeKind: 'collection', runnable: true });
      } else {
        const hasSub = (node.folders || []).length > 0;
        if ((node.requests || []).length || !hasSub) {
          out.push({ id: node.id, title: hasSub ? '本文件夹' : node.name, items: reqsOf(node), nodeId: node.id, nodeKind: 'folder', runnable: true });
        }
        const walk = (f, prefix) => {
          const label = prefix ? `${prefix} / ${f.name}` : f.name;
          out.push({ id: f.id, title: label, items: reqsOf(f), nodeId: f.id, nodeKind: 'folder', runnable: true });
          (f.folders || []).forEach((x) => walk(x, label));
        };
        (node.folders || []).forEach((f) => walk(f, ''));
      }
    }
    return out;
  }, [qq, curNav, index, pinned, recent]);

  const isFixed = (r) => { const u = String(r.url || '').trim(); return !!u && !u.startsWith('{{'); };
  const isFail = (r) => { const l = lastSendMap && lastSendMap.get(r.id); return !!l && !okStatus(l.status); };
  const allItems = sections.flatMap((s) => s.items);
  const counts = { all: allItems.length, fixed: allItems.filter((x) => isFixed(x.req)).length, fail: allItems.filter((x) => isFail(x.req)).length };
  const pass = (x) => chip === 'all' || (chip === 'fixed' && isFixed(x.req)) || (chip === 'fail' && isFail(x.req));
  const shownCount = allItems.filter(pass).length;
  const firstShown = allItems.find(pass);

  // ===== 操作 =====
  const closeSoon = (ms = 0) => setTimeout(() => h().onClose(), ms);
  const flashEditor = () => {
    setTimeout(() => {
      const bar = document.querySelector('.request-bar');
      if (!bar) return;
      bar.classList.remove('cpop-flash'); void bar.offsetWidth; bar.classList.add('cpop-flash');
      setTimeout(() => bar.classList.remove('cpop-flash'), 800);
    }, 60);
  };
  const openReq = (r) => {
    setPressedId(r.id);
    h().onOpenRequest(r);
    h().onClose();
    flashEditor();
  };
  const sendReq = (r) => { if (h().onSendRequest) h().onSendRequest(r); };
  const openMenu = (e, kind, id, name) => {
    e.preventDefault(); e.stopPropagation();
    let x = e.clientX; let y = e.clientY;
    if (e.type === 'click') { const r = e.currentTarget.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
    setMenu({ x, y, kind, id, name, pinned: pinnedSet.has(id) });
  };
  const runAction = (action) => {
    const m = menu; setMenu(null);
    if (!m) return;
    const H = h();
    const hit = index.reqs.get(m.id);
    switch (action) {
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

  const pickNav = (id) => { if (id === curNav && !q) return; setNav(id); setQ(''); partial(); if (scrollRef.current) scrollRef.current.scrollTop = 0; };
  const pickChip = (c) => { if (c === chip) return; setChip(c); partial(); if (scrollRef.current) scrollRef.current.scrollTop = 0; };
  const onSearch = (v) => { setQ(v); if (scrollRef.current) scrollRef.current.scrollTop = 0; };
  // 切换文件夹 / 筛选 / 定位后（DOM 已更新）重播入场动画
  const viewKey = `${curNav}|${chip}|${revealTick || 0}`;
  const firstView = useRef(true);
  useLayoutEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    bump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

  // 卡片回调保持引用稳定（memo 才有效）：实际逻辑每次渲染更新到 ref
  const cardApi = useRef({});
  cardApi.current = {
    open: openReq,
    send: sendReq,
    menu: openMenu,
    same: (r) => { h().onOpenSameEndpoint && h().onOpenSameEndpoint(r); h().onClose(); }
  };
  const stable = useMemo(() => ({
    open: (r) => cardApi.current.open(r),
    send: (r) => cardApi.current.send(r),
    menu: (e, k, id, name) => cardApi.current.menu(e, k, id, name),
    same: (r) => cardApi.current.same(r)
  }), []);
  const locate = () => {
    const H = h();
    if (H.onRevealRequest) H.onRevealRequest();
  };

  // 弹性滚动：滚到顶 / 底后继续滚，内容被拉开一段（越拉越紧），停手后弹回
  const innerRef = useRef(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    let pull = 0; let timer = null;
    const onWheel = (e) => {
      const inner = innerRef.current;
      if (!inner) return;
      const atTop = el.scrollTop <= 0;
      const atBot = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if (!((atTop && e.deltaY < 0) || (atBot && e.deltaY > 0))) return;
      e.preventDefault();
      pull = Math.max(-72, Math.min(72, pull - e.deltaY * 0.35 * (1 - Math.abs(pull) / 90)));
      inner.style.transition = 'none';
      inner.style.transform = `translateY(${pull}px)`;
      clearTimeout(timer);
      timer = setTimeout(() => { inner.style.transition = ''; inner.style.transform = ''; pull = 0; }, 120);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); clearTimeout(timer); };
  }, []);

  // 当前请求所在的顶层节点（左栏标蓝点）
  const activeTop = activeRequestId && index.reqs.get(activeRequestId) ? index.reqs.get(activeRequestId).top : null;

  let crumb = null;
  if (qq) crumb = <>搜索「<b>{q.trim()}</b>」</>;
  else if (curNav === 'pin') crumb = <b>置顶</b>;
  else if (curNav === 'recent') crumb = <b>最近发送</b>;
  else if (curNav && index.nodes.has(curNav)) {
    const p = index.nodes.get(curNav).path;
    crumb = p.map((x, i) => (i === p.length - 1 ? <b key={i}>{x}</b> : <span key={i}>{x} / </span>));
  }

  let stagger = 0;
  let budget = fullRender ? Infinity : FIRST_BATCH;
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
              if (e.key === 'Enter' && firstShown) { e.preventDefault(); openReq(firstShown.req); }
              if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); onSearch(''); }
            }}
          />
          {q && <span className="cpop-clear" title="清空" onMouseDown={(e) => { e.preventDefault(); onSearch(''); }}><JbIcon name="close" size={12} /></span>}
        </label>
        <button className="cpop-ib" title="定位当前请求" onClick={locate}><JbIcon name="locate" size={15} /></button>
        <button className="cpop-ib" title="新建请求" onClick={() => { h().onNewRequest && h().onNewRequest(); closeSoon(); }}><JbIcon name="add" size={15} /></button>
        <button className="cpop-ib" title="新建集合 / 导入 / 导出" onClick={(e) => openMenu(e, 'global', null, '')}><JbIcon name="more-options" size={15} /></button>
        <button className="cpop-ib" title="收起（Esc）" onClick={() => h().onClose()}><JbIcon name="close" size={14} /></button>
      </div>

      <div className="cpop-body">
        <NavPane
          collections={collections}
          curNav={curNav}
          activeTop={activeTop}
          pinnedCount={pinned.length}
          recentCount={recent.length}
          searching={!!qq}
          onPick={pickNav}
          onMenu={openMenu}
        />

        <div className="cpop-content">
          <div className="cpop-bar">
            <span className="cpop-crumb">{crumb}</span>
            <span className="cpop-sp" />
            <Segmented
              value={chip}
              onChange={pickChip}
              options={[['all', `全部 ${counts.all}`], ['fixed', `固定域名 ${counts.fixed}`], ['fail', `最近失败 ${counts.fail}`]]}
            />
          </div>
          <div className="cpop-scroll" ref={scrollRef}>
            <div className="cpop-scroll-in" ref={innerRef}>
              <div ref={animRef} className="cpop-anim">
                {importing && <div className="pane-skeleton" aria-busy="true"><i /><i /><i /><i /></div>}
                {!importing && (collections || []).length === 0 && (
                  <div className="empty-guide cpop-empty-guide">
                    <div className="empty-guide-title">还没有集合</div>
                    <div className="empty-guide-desc">集合用于归类保存请求，支持公共 Headers / 授权 / 批量运行</div>
                    <button className="btn-block" onClick={() => runActionDirect(h, 'newCollection')}>+ 新建集合</button>
                    <button className="btn-block" onClick={() => { h().onNewRequest && h().onNewRequest(); closeSoon(); }}>+ 新建请求</button>
                    <button className="btn-block" onClick={() => runActionDirect(h, 'import')}>导入…（也可直接拖文件到窗口）</button>
                  </div>
                )}
                {!importing && sections.map((s) => {
                  const all = s.items.filter(pass);
                  if (!all.length && (chip !== 'all' || !s.nodeId)) return null;
                  if (budget <= 0) return null;
                  const items = all.length > budget ? all.slice(0, budget) : all;
                  budget -= Math.max(1, items.length);
                  const si = stagger;
                  return (
                    <section key={s.id} className="cpop-sec-wrap" style={{ containIntrinsicSize: `auto ${48 + Math.ceil(all.length / 3) * 96}px` }}>
                      <div
                        className={`cpop-sec${si < LEAD ? ' lead' : ''}`}
                        style={si < LEAD ? { '--i': si } : undefined}
                        onContextMenu={s.nodeId ? (e) => openMenu(e, s.nodeKind || 'folder', s.nodeId, index.nodes.get(s.nodeId) ? index.nodes.get(s.nodeId).node.name : '') : undefined}
                      >
                        <span className={`cpop-sec-ic palette-tint-${NAV_TONES[si % NAV_TONES.length]}`} aria-hidden="true">
                          <JbIcon name="folder" size={12} />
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
                        <div className="cpop-grid">
                          {items.map((x) => (
                            <Card
                              key={x.req.id}
                              req={x.req}
                              idx={stagger++}
                              where={curNav === 'pin' || curNav === 'recent' ? x.path.slice(1).join(' / ') || x.path[0] : ''}
                              same={index.same.get(uriKey(x.req)) || 1}
                              last={lastSendMap ? lastSendMap.get(x.req.id) : null}
                              sending={sending.has(x.req.id)}
                              inTab={inTab.has(x.req.id)}
                              selected={x.req.id === activeRequestId || x.req.id === pressedId}
                              flash={x.req.id === flashId}
                              onOpen={stable.open}
                              onSend={stable.send}
                              onMenu={stable.menu}
                              onSame={stable.same}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })}
                {!importing && (collections || []).length > 0 && shownCount === 0 && (
                  <div className="cpop-empty">
                    {qq ? '没有匹配的请求' : chip !== 'all' ? '没有符合筛选条件的请求' : curNav === 'pin' ? '还没有置顶的请求：在卡片上右键 → 置顶' : curNav === 'recent' ? '还没有发送记录' : sections.length ? '' : '这里还没有请求'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="cpop-foot">
        <span>单击卡片打开</span>
        <span>▶ 直接发送</span>
        <span>右键更多操作</span>
        <span><kbd>Enter</kbd> 打开第一条</span>
        <span><kbd>Esc</kbd> 或点浮层外收起</span>
        <span className="cpop-sp" />
        <span>显示 {shownCount} 条</span>
      </div>

      {menu && <PopMenu menu={menu} onAction={runAction} onClose={() => setMenu(null)} />}
    </>
  );
});

function runActionDirect(h, action) {
  const H = h();
  if (action === 'newCollection' && H.onNewCollection) H.onNewCollection();
  if (action === 'import' && H.onImport) H.onImport();
}

/** 左栏：置顶 / 最近 / 各集合顶层文件夹，选中块在条目间弹簧滑动 */
function NavPane({ collections, curNav, activeTop, pinnedCount, recentCount, searching, onPick, onMenu }) {
  const boxRef = useRef(null);
  const [ind, setInd] = useState(null);
  useLayoutEffect(() => {
    const box = boxRef.current;
    const el = box && !searching ? box.querySelector('.cpop-ni.on') : null;
    setInd(el ? { top: el.offsetTop, height: el.offsetHeight } : null);
  }, [curNav, searching, collections, pinnedCount, recentCount]);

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
      {(collections || []).map((c, ci) => (
        <React.Fragment key={c.id}>
          <div className="cpop-ng" onContextMenu={(e) => onMenu(e, 'collection', c.id, c.name)} title={c.doc || c.name}>
            <span className={`cpop-ng-ic palette-tint-${NAV_TONES[ci % NAV_TONES.length]}`} aria-hidden="true">
              <JbIcon name="archive" size={11} />
            </span>
            <span className="cpop-ng-nm">{c.name}</span>
            <span className="cpop-ng-c">{countRequests(c)}</span>
            <span className="cpop-ni-more" title="集合操作" onClick={(e) => onMenu(e, 'collection', c.id, c.name)}><JbIcon name="more-options" size={13} /></span>
          </div>
          {((c.requests || []).length > 0 || (c.folders || []).length === 0) && item(c.id, '根目录', (c.requests || []).length, { dim: true, title: '集合根目录下的请求', icon: 'folder', tone: 'gray' })}
          {(c.folders || []).map((f, fi) => item(f.id, f.name, countRequests(f), {
            menuKind: 'folder', name: f.name, title: f.name,
            icon: 'folder', tone: NAV_TONES[fi % NAV_TONES.length]
          }))}
        </React.Fragment>
      ))}
    </div>
  );
}

/** macOS 分段控件：滑块在选项间弹簧移动 */
function Segmented({ value, options, onChange }) {
  const boxRef = useRef(null);
  const [thumb, setThumb] = useState(null);
  useLayoutEffect(() => {
    const el = boxRef.current && boxRef.current.querySelector('.cpop-seg-opt.on');
    setThumb(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
  }, [value, options.map((o) => o[1]).join('|')]);
  return (
    <div className="cpop-seg" ref={boxRef}>
      <span className="cpop-seg-thumb" style={thumb ? { transform: `translateX(${thumb.left}px)`, width: thumb.width, opacity: 1 } : { opacity: 0 }} />
      {options.map(([k, label]) => (
        <span key={k} className={`cpop-seg-opt${value === k ? ' on' : ''}`} onClick={() => onChange(k)}>{label}</span>
      ))}
    </div>
  );
}

/** 请求卡片 */
const Card = memo(function Card({ req, idx, where, same, last, sending, inTab, selected, flash, onOpen, onSend, onMenu, onSame }) {
  const method = (req.method || 'GET').toUpperCase();
  const { host, path } = splitUrl(req.url);
  const fixed = !!String(req.url || '').trim() && !String(req.url || '').trim().startsWith('{{');

  // 发送完成（最近一次时间变化）时状态点脉冲两下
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

  return (
    <div
      className={`cpop-card${selected ? ' sel' : ''}${flash ? ' flash' : ''}${idx < LEAD ? ' lead' : ''}`}
      style={idx < LEAD ? { '--i': idx } : undefined}
      data-card-id={req.id}
      title={`${method} ${req.url || ''}`}
      onClick={() => onOpen(req)}
      onContextMenu={(e) => onMenu(e, 'request', req.id, req.name)}
    >
      <div className="cpop-r1">
        <span className={`cpop-badge method-${method}`}>{METHOD_SHORT[method] || method}</span>
        <span className="cpop-cn" title={displayName(req)}>{displayName(req)}</span>
        {inTab && <span className="cpop-tabdot" title="已在标签中打开" />}
      </div>
      <div className="cpop-cp"><span title={path || '（无 URL）'}>{path || '（无 URL）'}</span></div>
      <div className="cpop-r3">
        {where ? <span className="cpop-where" title={where}>{where}</span> : host && (
          fixed
            ? <span className="cpop-host fixed" title={`固定域名：${host}（切换环境不起作用）`}><JbIcon name="earth" size={10} />{host}</span>
            : <span className="cpop-host var" title={`环境变量：${host}`}><JbIcon name="link" size={10} />{host}</span>
        )}
        {same > 1 && <span className="cpop-same" title={`同接口共 ${same} 条，点开查看列表`} onClick={(e) => { e.stopPropagation(); onSame(req); }}>×{same}</span>}
        <span className="cpop-sp" />
        {sending ? (
          <span className="cpop-last"><span className="cpop-ring" />发送中…</span>
        ) : last ? (
          <span className="cpop-last" title={last.time ? new Date(last.time).toLocaleString() : ''}>
            <span className={`cpop-dot ${okStatus(last.status) ? 'ok' : 'bad'}${pulse ? ' pulse' : ''}`} />
            <span className={okStatus(last.status) ? 'cpop-ok' : 'cpop-bad'}>{last.status}</span>
            {last.timeMs != null && <span> · {last.timeMs} ms</span>}
            {last.time && <span> · {relTime(last.time)}</span>}
          </span>
        ) : <span className="cpop-last cpop-never">未发送</span>}
      </div>
      <div className="cpop-acts" onClick={(e) => e.stopPropagation()}>
        <span className="cpop-act" title="发送" onClick={() => onSend(req)}><JbIcon name="play" size={12} /></span>
        <span className="cpop-act" title="更多操作" onClick={(e) => onMenu(e, 'request', req.id, req.name)}><JbIcon name="more-options" size={14} /></span>
      </div>
    </div>
  );
});

function menuItems(kind, pinned) {
  switch (kind) {
    case 'request':
      return [
        ['open', '打开'], ['send', '发送'], ['togglePin', pinned ? '取消置顶' : '置顶'], '-',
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
