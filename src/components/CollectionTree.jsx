import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { countRequests, findRequestAncestorIds, nameFromUrl } from '../utils/collectionUtil.js';
import { uriKey } from '../utils/endpointUtil.js';
import { JbIcon } from './Icons.jsx';

// 拖拽自定义 MIME：与文件拖入导入（Files）区分，仅树内移动响应
const DRAG_MIME_REQUEST = 'application/x-reqmock-request';
const DRAG_MIME_FOLDER = 'application/x-reqmock-folder';
const hasTreeDrag = (e) => {
  const types = Array.from(e.dataTransfer.types || []);
  return types.includes(DRAG_MIME_REQUEST) || types.includes(DRAG_MIME_FOLDER);
};
const hasReqDrag = (e) => Array.from(e.dataTransfer.types || []).includes(DRAG_MIME_REQUEST);
const hasFolderDrag = (e) => Array.from(e.dataTransfer.types || []).includes(DRAG_MIME_FOLDER);

/** 判断拖入位置：上 1/4 = before, 下 1/4 = after, 中间 = into */
function getDropZone(e, el) {
  const rect = el.getBoundingClientRect();
  const y = e.clientY - rect.top;
  const h = rect.height;
  if (y < h * 0.25) return 'before';
  if (y > h * 0.75) return 'after';
  return 'into';
}

/** 判断拖入位置（仅上/下）：上半 = before, 下半 = after */
function getDropZoneHalf(e, el) {
  const rect = el.getBoundingClientRect();
  const y = e.clientY - rect.top;
  return y < rect.height * 0.5 ? 'before' : 'after';
}

// 展开状态持久化（界面状态，不进数据文件）：{ [nodeId]: bool }，没记录时集合默认展开、文件夹默认折叠
const OPEN_KEY = 'reqmock.tree.open.v1';
function loadOpenMap() {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) { return {}; }
}

const METHOD_SHORT = { DELETE: 'DEL', OPTIONS: 'OPT' };
const displayName = (r) => (r.name && r.name !== '未命名请求' ? r.name : nameFromUrl(r.url));
/** URL 不以 {{变量}} 开头 = 写死了域名，切换环境不起作用 */
const isHardHost = (url) => { const u = String(url || '').trim(); return !!u && !u.startsWith('{{'); };
const okStatus = (s) => typeof s === 'number' && s < 400;

function splitForTip(url) {
  const m = String(url || '').trim().match(/^([a-zA-Z][\w+.-]*:\/\/)?([^/?#]*)([^?#]*)(.*)$/);
  if (!m) return { host: '', path: url || '', hasQuery: false };
  return { host: (m[1] || '') + m[2], path: m[3] || '/', hasQuery: !!m[4] };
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

/**
 * 集合树：集合 > 嵌套文件夹 > 请求，支持按关键字过滤（filter）
 * - 过滤范围：集合/文件夹名称、请求名称、请求 URL、请求方法（GET/POST 等）
 * - 拖拽排序：请求之间、文件夹之间、请求拖入/拖出文件夹、悬停自动展开
 * - 行尾信息：同接口条数（点开同接口列表）/ 写死域名标记 / 最近一次发送状态；悬停显示路径与状态
 * - 悬停只露「运行/发送」和「⋯」，其余操作在 ⋯ 与右键菜单里
 * - 置顶区：右键「置顶」的请求固定在最上方；展开状态重启后保留
 */
export default function CollectionTree(props) {
  const { collections, filter, onNewRequest, onNewCollection, onImport,
    onRenameNode, onDeleteCollection, onDeleteFolder, onDeleteRequest,
    onExportCollection, onAddFolder, onDuplicateNode, onDuplicateRequest,
    onCopyAsCurl, onMoveToNode, onBatchEditNode, onOpenRunner, onCollectionSettings,
    onOpenRequest, onMoveRequest, onMoveFolder, activeRequestId, settings,
    openRequestIds, lastSendMap, pinnedIds, onTogglePin, onSendRequest, onOpenSameEndpoint,
    collapseTick
  } = props;
  const q = (filter || '').trim().toLowerCase();
  const shown = q ? collections.map((c) => filterNode(c, q)).filter(Boolean) : collections;

  // ===== 展开状态 =====
  const [openMap, setOpenMap] = useState(loadOpenMap);
  useEffect(() => {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(openMap)); } catch (e) { /* 存不下就只在本次会话生效 */ }
  }, [openMap]);
  const setNodeOpen = useCallback((id, v) => setOpenMap((m) => (m[id] === v ? m : { ...m, [id]: v })), []);
  const isNodeOpen = (id, isCol) => (q ? true : (openMap[id] ?? isCol));

  // 标题栏「全部折叠」：折叠所有文件夹，集合保持展开
  useEffect(() => {
    if (!collapseTick) return;
    const next = {};
    const walk = (node, isCol) => { next[node.id] = isCol; (node.folders || []).forEach((f) => walk(f, false)); };
    collections.forEach((c) => walk(c, true));
    setOpenMap(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collapseTick]);

  // ===== 定位当前请求：reveal = { reqId, tick }，tick 递增即触发一次定位 =====
  const revealTick = props.reveal && props.reveal.tick;
  useEffect(() => {
    const reqId = props.reveal && props.reveal.reqId;
    if (!reqId || !revealTick) return;
    const ids = findRequestAncestorIds(collections, reqId);
    if (!ids) return; // 未保存到集合：由按钮侧提示，这里不动树
    setOpenMap((m) => {
      const next = { ...m };
      ids.forEach((id) => { next[id] = true; });
      return next;
    });
    // 目标行要等父级展开之后才会渲染出来，找不到行就重试几次
    let cancelled = false;
    let timer = null;
    let tries = 0;
    const locate = () => {
      if (cancelled) return;
      const row = document.querySelector(`.tree-request[data-request-id="${reqId}"]`);
      if (!row) {
        if (tries++ < 6) timer = setTimeout(locate, 80);
        return;
      }
      const box = row.closest('.side-panel-body');
      if (box) {
        const rr = row.getBoundingClientRect();
        const rb = box.getBoundingClientRect();
        if (rr.top < rb.top) box.scrollTop -= rb.top - rr.top + 8;
        else if (rr.bottom > rb.bottom) box.scrollTop += rr.bottom - rb.bottom + 8;
      }
      row.classList.add('tree-reveal');
      setTimeout(() => row.classList.remove('tree-reveal'), 1200);
    };
    timer = setTimeout(locate, 60);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTick]);

  // ===== 行尾信息 =====
  const sameCount = useMemo(() => {
    const m = new Map();
    const walk = (n) => {
      (n.requests || []).forEach((r) => { const k = uriKey(r); m.set(k, (m.get(k) || 0) + 1); });
      (n.folders || []).forEach(walk);
    };
    collections.forEach(walk);
    return m;
  }, [collections]);
  // 请求 id → { req, parentName }（置顶区与菜单「发送」用）
  const reqIndex = useMemo(() => {
    const m = new Map();
    const walk = (n) => {
      (n.requests || []).forEach((r) => m.set(r.id, { req: r, parentName: n.name }));
      (n.folders || []).forEach(walk);
    };
    collections.forEach(walk);
    return m;
  }, [collections]);
  const hot = useMemo(
    () => new Set((activeRequestId && findRequestAncestorIds(collections, activeRequestId)) || []),
    [collections, activeRequestId]
  );
  const inTabSet = useMemo(() => new Set(openRequestIds || []), [openRequestIds]);
  const pinnedSet = useMemo(() => new Set(pinnedIds || []), [pinnedIds]);
  const rowInfo = (req) => {
    const last = lastSendMap ? lastSendMap.get(req.id) : null;
    return {
      same: sameCount.get(uriKey(req)) || 1,
      hard: isHardHost(req.url),
      last: last || null,
      inTab: inTabSet.has(req.id),
      pinned: pinnedSet.has(req.id)
    };
  };

  // ===== 悬停提示 =====
  const [tip, setTip] = useState(null); // { x, y, req, info }
  const tipTimer = useRef(null);
  const hideTip = useCallback(() => { clearTimeout(tipTimer.current); setTip(null); }, []);
  const showTip = useCallback((el, req, info) => {
    clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => {
      if (!el.isConnected) return;
      const r = el.getBoundingClientRect();
      setTip({ x: r.right + 8, y: r.top, req, info });
    }, 450);
  }, []);
  useEffect(() => () => clearTimeout(tipTimer.current), []);

  // ===== 右键 / ⋯ 菜单 =====
  const [ctxMenu, setCtxMenu] = useState(null); // { x, y, nodeType, nodeId, nodeName, pinned }
  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);

  useEffect(() => {
    if (!ctxMenu) return;
    const handler = () => closeCtxMenu();
    document.addEventListener('click', handler);
    document.addEventListener('contextmenu', handler);
    return () => {
      document.removeEventListener('click', handler);
      document.removeEventListener('contextmenu', handler);
    };
  }, [ctxMenu, closeCtxMenu]);

  useEffect(() => {
    if (!ctxMenu) return;
    const handler = (e) => { if (e.key === 'Escape') closeCtxMenu(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [ctxMenu, closeCtxMenu]);

  const handleContextMenu = useCallback((e, nodeType, nodeId, nodeName) => {
    e.preventDefault();
    e.stopPropagation();
    hideTip();
    setCtxMenu({ x: e.clientX, y: e.clientY, nodeType, nodeId, nodeName, pinned: pinnedSet.has(nodeId) });
  }, [hideTip, pinnedSet]);

  /** 行内 ⋯ 按钮：菜单贴在按钮下方 */
  const openMenuAt = useCallback((e, nodeType, nodeId, nodeName) => {
    e.preventDefault();
    e.stopPropagation();
    hideTip();
    const r = e.currentTarget.getBoundingClientRect();
    setCtxMenu({ x: r.left, y: r.bottom + 2, nodeType, nodeId, nodeName, pinned: pinnedSet.has(nodeId) });
  }, [hideTip, pinnedSet]);

  const handleMenuAction = (action) => {
    if (!ctxMenu) return;
    const { nodeId, nodeName } = ctxMenu;
    closeCtxMenu();
    const hit = reqIndex.get(nodeId);
    switch (action) {
      case 'send': if (hit && onSendRequest) onSendRequest(hit.req); break;
      case 'togglePin': if (onTogglePin) onTogglePin(nodeId); break;
      case 'run': if (onOpenRunner) onOpenRunner(nodeId); break;
      case 'settings': if (onCollectionSettings) onCollectionSettings(nodeId); break;
      case 'newRequest': if (onNewRequest) onNewRequest(nodeId); break;
      case 'newFolder':
      case 'newSubFolder': if (onAddFolder) onAddFolder(nodeId); break;
      case 'rename': if (onRenameNode) onRenameNode(nodeId, nodeName); break;
      case 'duplicate': if (onDuplicateNode) onDuplicateNode(nodeId); break;
      case 'duplicateRequest':
        if (onDuplicateRequest) onDuplicateRequest(nodeId);
        else if (onDuplicateNode) onDuplicateNode(nodeId);
        break;
      case 'copyAsCurl': if (onCopyAsCurl) onCopyAsCurl(nodeId); break;
      case 'exportCollection': if (onExportCollection) onExportCollection(nodeId); break;
      case 'moveTo': if (onMoveToNode) onMoveToNode(nodeId); break;
      case 'batchEdit': if (onBatchEditNode) onBatchEditNode(nodeId); break;
      case 'deleteCollection': if (onDeleteCollection) onDeleteCollection(nodeId); break;
      case 'deleteFolder': if (onDeleteFolder) onDeleteFolder(nodeId); break;
      case 'deleteRequest': if (onDeleteRequest) onDeleteRequest(nodeId); break;
      default: break;
    }
  };

  // 传给各层节点的共享上下文
  const t = {
    q, hot, isNodeOpen, setNodeOpen, rowInfo, showTip, hideTip, openMenuAt,
    onContextMenu: handleContextMenu, activeRequestId,
    onOpenRequest, onMoveRequest, onMoveFolder, onOpenRunner, onSendRequest, onOpenSameEndpoint
  };

  const pinnedRows = !q ? (pinnedIds || []).map((id) => reqIndex.get(id)).filter(Boolean) : [];
  const density = settings && settings.treeDensity === 'standard' ? ' tree-standard' : '';

  return (
    <div className={`collection-tree tv2${density}`} onWheel={hideTip}>
      {/* 导入解析中：先给骨架，避免大集合阻塞主线程时被误认为卡死（也防止重复点导入） */}
      {props.importing && (
        <div className="pane-skeleton" aria-busy="true" aria-label="正在解析导入的集合">
          <i /><i /><i /><i />
        </div>
      )}
      {!props.importing && collections.length === 0 && (
        <div className="empty-guide">
          <div className="empty-guide-title">还没有集合</div>
          <div className="empty-guide-desc">集合用于归类保存请求，支持公共 Headers / 授权 / 批量运行</div>
          <button className="btn-block" onClick={onNewCollection}>+ 新建集合</button>
          <button className="btn-block" onClick={onNewRequest}>+ 新建请求</button>
          <button className="btn-block" title="支持 ReqMock / Reqable / Postman / Hoppscotch / OpenAPI / Insomnia / HAR" onClick={onImport}>导入…（也可直接拖文件到窗口）</button>
        </div>
      )}
      {!props.importing && q && collections.length > 0 && shown.length === 0 && <div className="empty-hint">无匹配结果</div>}

      {!props.importing && pinnedRows.length > 0 && (
        <>
          <div className="tree-sec"><JbIcon name="pin" size={10} />置顶</div>
          {pinnedRows.map(({ req, parentName }) => (
            <RequestRow key={'pin-' + req.id} t={t} req={req} pinnedRow parentName={parentName} />
          ))}
          <div className="tree-sec">集合</div>
        </>
      )}

      {!props.importing && shown.map((col) => (
        <CollectionNode key={col.id} t={t} collection={col} />
      ))}

      {ctxMenu && <ContextMenu ctxMenu={ctxMenu} onAction={handleMenuAction} />}
      {tip && <TreeTip tip={tip} />}
    </div>
  );
}

/** 节点命中时保留整棵子树；否则递归过滤子文件夹与请求（按名称/URL/方法），全空则剔除 */
function filterNode(node, q) {
  if ((node.name || '').toLowerCase().includes(q)) return node;
  const folders = (node.folders || []).map((f) => filterNode(f, q)).filter(Boolean);
  const requests = (node.requests || []).filter(
    (r) => (r.name || '').toLowerCase().includes(q) ||
           (r.url || '').toLowerCase().includes(q) ||
           (r.method || '').toLowerCase().includes(q)
  );
  if (folders.length === 0 && requests.length === 0) return null;
  return { ...node, folders, requests };
}

/** 缩进引导线：每层一条竖线，当前请求所在那一路高亮 */
function Guides({ ids, hot }) {
  return ids.map((id) => <span key={id} className={`tree-guide${hot.has(id) ? ' hot' : ''}`} />);
}

const dropCls = (z) => (z === 'into' ? ' drop-into' : z === 'before' ? ' drop-before' : z === 'after' ? ' drop-after' : '');

function CollectionNode({ t, collection }) {
  const [dropState, setDropState] = useState(null); // 'into' | 'before' | 'after'
  const rowRef = useRef(null);
  const expandTimer = useRef(null);
  const isOpen = t.isNodeOpen(collection.id, true);
  const clearExpand = () => { if (expandTimer.current) { clearTimeout(expandTimer.current); expandTimer.current = null; } };

  return (
    <div className="tree-collection">
      <div
        ref={rowRef}
        className={`tree-row tree-collection-row${dropCls(dropState)}`}
        onClick={() => t.setNodeOpen(collection.id, !isOpen)}
        onContextMenu={(e) => t.onContextMenu(e, 'collection', collection.id, collection.name)}
        onDragOver={(e) => {
          if (!hasTreeDrag(e)) return;
          e.preventDefault(); e.stopPropagation();
          // 文件夹拖拽可以有 before/after/into；请求拖拽只有 into
          setDropState(hasFolderDrag(e) ? getDropZone(e, rowRef.current) : 'into');
          if (!isOpen && !expandTimer.current) {
            expandTimer.current = setTimeout(() => { t.setNodeOpen(collection.id, true); expandTimer.current = null; }, 500);
          }
        }}
        onDragLeave={(e) => {
          if (rowRef.current && !rowRef.current.contains(e.relatedTarget)) { setDropState(null); clearExpand(); }
        }}
        onDrop={(e) => {
          if (!hasTreeDrag(e)) return;
          e.preventDefault(); e.stopPropagation();
          setDropState(null); clearExpand();
          if (hasReqDrag(e)) {
            const id = e.dataTransfer.getData(DRAG_MIME_REQUEST);
            if (id && t.onMoveRequest) t.onMoveRequest(id, collection.id);
          } else if (hasFolderDrag(e)) {
            const id = e.dataTransfer.getData(DRAG_MIME_FOLDER);
            if (id && id !== collection.id && t.onMoveFolder) t.onMoveFolder(id, collection.id);
          }
        }}
      >
        <span className="tree-chev"><JbIcon name={isOpen ? 'chevron-down' : 'chevron-right'} size={12} /></span>
        <span className="item-name" title={collection.doc || collection.name}>{collection.name}</span>
        <span className="tree-count">{countRequests(collection)}</span>
        <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
          <span className="tree-act" title="运行全部（批量运行）" onClick={() => t.onOpenRunner(collection.id)}><JbIcon name="play" size={12} /></span>
          <span className="tree-act" title="更多操作" onClick={(e) => t.openMenuAt(e, 'collection', collection.id, collection.name)}><JbIcon name="more-options" size={14} /></span>
        </span>
      </div>
      {isOpen && (
        <div className="tree-children">
          <NodeBody t={t} node={collection} guides={[]} />
        </div>
      )}
    </div>
  );
}

function FolderNode({ t, folder, parentNode, guides }) {
  const [dropState, setDropState] = useState(null); // 'into' | 'before' | 'after'
  const [dragging, setDragging] = useState(false);
  const rowRef = useRef(null);
  const expandTimer = useRef(null);
  const isOpen = t.isNodeOpen(folder.id, false);
  const clearExpand = () => { if (expandTimer.current) { clearTimeout(expandTimer.current); expandTimer.current = null; } };

  return (
    <div className={`tree-folder${dragging ? ' dragging' : ''}`}>
      <div
        ref={rowRef}
        className={`tree-row tree-folder-row${isOpen ? ' open' : ''}${dropCls(dropState)}`}
        onClick={() => t.setNodeOpen(folder.id, !isOpen)}
        draggable
        onContextMenu={(e) => t.onContextMenu(e, 'folder', folder.id, folder.name)}
        onDragStart={(e) => {
          t.hideTip();
          e.dataTransfer.setData(DRAG_MIME_FOLDER, folder.id);
          e.dataTransfer.effectAllowed = 'move';
          // 延迟设置 dragging 状态避免立即隐藏影响拖拽预览
          requestAnimationFrame(() => setDragging(true));
        }}
        onDragEnd={() => { setDragging(false); }}
        onDragOver={(e) => {
          if (!hasTreeDrag(e)) return;
          e.preventDefault(); e.stopPropagation();
          const zone = getDropZone(e, rowRef.current);
          setDropState(zone);
          // 悬停中间区域 >500ms 自动展开
          if (zone === 'into' && !isOpen && !expandTimer.current) {
            expandTimer.current = setTimeout(() => { t.setNodeOpen(folder.id, true); expandTimer.current = null; }, 500);
          }
          if (zone !== 'into') clearExpand();
        }}
        onDragLeave={(e) => {
          if (rowRef.current && !rowRef.current.contains(e.relatedTarget)) { setDropState(null); clearExpand(); }
        }}
        onDrop={(e) => {
          if (!hasTreeDrag(e)) return;
          e.preventDefault(); e.stopPropagation();
          const zone = dropState;
          setDropState(null); clearExpand();
          if (hasReqDrag(e)) {
            // 请求拖到文件夹行上（任意位置）都视为移入该文件夹末尾
            const id = e.dataTransfer.getData(DRAG_MIME_REQUEST);
            if (id && t.onMoveRequest) t.onMoveRequest(id, folder.id);
          } else if (hasFolderDrag(e)) {
            const id = e.dataTransfer.getData(DRAG_MIME_FOLDER);
            if (!id || id === folder.id || !t.onMoveFolder) return;
            if (zone === 'into') {
              t.onMoveFolder(id, folder.id);
            } else if (zone === 'before') {
              t.onMoveFolder(id, parentNode.id, folder.id);
            } else {
              // 在该文件夹之后插入：找到下一个兄弟
              const siblings = parentNode.folders || [];
              const curIdx = siblings.findIndex((f) => f.id === folder.id);
              const nextSibling = curIdx >= 0 && curIdx < siblings.length - 1 ? siblings[curIdx + 1] : null;
              t.onMoveFolder(id, parentNode.id, nextSibling ? nextSibling.id : null);
            }
          }
        }}
      >
        <Guides ids={guides} hot={t.hot} />
        <span className="tree-chev"><JbIcon name={isOpen ? 'chevron-down' : 'chevron-right'} size={12} /></span>
        <span className="item-name" title={folder.name}>{folder.name}</span>
        <span className="tree-count">{countRequests(folder)}</span>
        <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
          <span className="tree-act" title="运行全部（批量运行）" onClick={() => t.onOpenRunner(folder.id)}><JbIcon name="play" size={12} /></span>
          <span className="tree-act" title="更多操作" onClick={(e) => t.openMenuAt(e, 'folder', folder.id, folder.name)}><JbIcon name="more-options" size={14} /></span>
        </span>
      </div>
      {isOpen && <NodeBody t={t} node={folder} guides={[...guides, folder.id]} />}
    </div>
  );
}

/** 渲染某节点下的子文件夹与请求（先文件夹后请求） */
function NodeBody({ t, node, guides }) {
  const folders = node.folders || [];
  const requests = node.requests || [];
  return (
    <>
      {folders.map((f) => <FolderNode key={f.id} t={t} folder={f} parentNode={node} guides={guides} />)}
      {requests.map((req) => <RequestRow key={req.id} t={t} req={req} node={node} guides={guides} />)}
      {folders.length === 0 && requests.length === 0 && (
        <div
          className="tree-row tree-empty"
          onDragOver={(e) => { if (hasTreeDrag(e)) { e.preventDefault(); e.stopPropagation(); } }}
          onDrop={(e) => {
            if (!hasTreeDrag(e)) return;
            e.preventDefault(); e.stopPropagation();
            if (hasReqDrag(e)) {
              const id = e.dataTransfer.getData(DRAG_MIME_REQUEST);
              if (id && t.onMoveRequest) t.onMoveRequest(id, node.id);
            } else if (hasFolderDrag(e)) {
              const id = e.dataTransfer.getData(DRAG_MIME_FOLDER);
              if (id && t.onMoveFolder) t.onMoveFolder(id, node.id);
            }
          }}
        >
          <Guides ids={guides} hot={t.hot} />
          <span className="tree-spacer" />
          <span className="tree-empty-text">空（可拖入请求）</span>
        </div>
      )}
    </>
  );
}

/** 单个请求行，支持拖拽排序；pinnedRow = 置顶区里的副本（不拖拽、不缩进，显示所在文件夹） */
function RequestRow({ t, req, node, guides, pinnedRow = false, parentName }) {
  const [dropZone, setDropZone] = useState(null); // 'before' | 'after'
  const [dragging, setDragging] = useState(false);
  const rowRef = useRef(null);
  const info = t.rowInfo(req);
  const method = (req.method || 'GET').toUpperCase();
  const selected = req.id === t.activeRequestId;

  const dragProps = pinnedRow ? {} : {
    draggable: true,
    onDragStart: (e) => {
      t.hideTip();
      e.dataTransfer.setData(DRAG_MIME_REQUEST, req.id);
      e.dataTransfer.effectAllowed = 'move';
      requestAnimationFrame(() => setDragging(true));
    },
    onDragEnd: () => { setDragging(false); },
    onDragOver: (e) => {
      if (!hasReqDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      setDropZone(getDropZoneHalf(e, rowRef.current));
    },
    onDragLeave: (e) => {
      if (rowRef.current && !rowRef.current.contains(e.relatedTarget)) setDropZone(null);
    },
    onDrop: (e) => {
      if (!hasReqDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      const zone = dropZone;
      setDropZone(null);
      const id = e.dataTransfer.getData(DRAG_MIME_REQUEST);
      if (!id || id === req.id || !t.onMoveRequest) return;
      // before 时传当前 req.id，after 时传下一个 req 的 id（或 null 表示末尾）
      if (zone === 'before') {
        t.onMoveRequest(id, node.id, req.id);
      } else {
        const reqs = node.requests || [];
        const curIdx = reqs.findIndex((r) => r.id === req.id);
        const nextReq = curIdx >= 0 && curIdx < reqs.length - 1 ? reqs[curIdx + 1] : null;
        t.onMoveRequest(id, node.id, nextReq ? nextReq.id : null);
      }
    }
  };

  return (
    <div
      ref={rowRef}
      {...(pinnedRow ? { 'data-pin-id': req.id } : { 'data-request-id': req.id })}
      className={`tree-row ${pinnedRow ? 'tree-pin-row' : 'tree-request'}${selected ? ' selected' : ''}${dropZone === 'before' ? ' drop-before' : ''}${dropZone === 'after' ? ' drop-after' : ''}${dragging ? ' dragging' : ''}`}
      onClick={() => { t.hideTip(); t.onOpenRequest(req); }}
      onMouseEnter={(e) => t.showTip(e.currentTarget, req, info)}
      onMouseLeave={t.hideTip}
      onContextMenu={(e) => t.onContextMenu(e, 'request', req.id, req.name)}
      {...dragProps}
    >
      {!pinnedRow && <Guides ids={guides} hot={t.hot} />}
      <span className="tree-spacer" />
      <span className={`tree-badge method-${method}`}>{METHOD_SHORT[method] || method}</span>
      <span className="item-name">{displayName(req)}</span>
      {pinnedRow && parentName && <span className="tree-where">{parentName}</span>}
      {info.inTab && <span className="tree-tabdot" />}
      <span className="tree-meta">
        {info.same > 1 && (
          <span
            className="tree-same"
            onClick={(e) => { e.stopPropagation(); t.hideTip(); if (t.onOpenSameEndpoint) t.onOpenSameEndpoint(req); }}
          >×{info.same}</span>
        )}
        {info.hard && <span className="tree-hard"><JbIcon name="earth" size={11} /></span>}
        {info.last && <span className={`tree-dot ${okStatus(info.last.status) ? 'ok' : 'bad'}`} />}
      </span>
      <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
        <span className="tree-act" title="发送" onClick={() => { t.hideTip(); if (t.onSendRequest) t.onSendRequest(req); }}><JbIcon name="play" size={12} /></span>
        <span className="tree-act" title="更多操作" onClick={(e) => t.openMenuAt(e, 'request', req.id, req.name)}><JbIcon name="more-options" size={14} /></span>
      </span>
    </div>
  );
}

/** 请求行悬停提示：路径 / 域名 / 最近状态 / 同接口 / 写死域名 */
function TreeTip({ tip }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: tip.x, top: tip.y });
  useEffect(() => {
    if (!ref.current) return;
    const r = ref.current.getBoundingClientRect();
    let left = tip.x;
    let top = tip.y;
    if (left + r.width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - r.width - 8);
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - r.height - 8);
    setPos({ left, top });
  }, [tip]);
  const { req, info } = tip;
  const method = (req.method || 'GET').toUpperCase();
  const u = splitForTip(req.url);
  const last = info.last;
  return (
    <div ref={ref} className="tree-tip" style={{ left: pos.left, top: pos.top }}>
      <div className="tree-tip-url">
        <span className={`method-${method}`}>{method}</span> {u.path}{u.hasQuery && <span className="tree-tip-dim">?…</span>}
      </div>
      {u.host && <div className="tree-tip-dim tree-tip-host">{u.host}</div>}
      <div>
        {last ? (
          <>
            <span className={okStatus(last.status) ? 'tree-tip-ok' : 'tree-tip-bad'}>最近 {last.status}</span>
            <span className="tree-tip-dim">{last.timeMs != null ? ` · ${last.timeMs} ms` : ''}{last.time ? ` · ${relTime(last.time)}` : ''}</span>
          </>
        ) : <span className="tree-tip-dim">还没有发送记录</span>}
      </div>
      {info.same > 1 && <div className="tree-tip-dim">同接口共 {info.same} 条，点 ×{info.same} 查看列表</div>}
      {info.hard && <div className="tree-tip-warn">写死域名，切换环境不起作用</div>}
      {info.inTab && <div className="tree-tip-dim">已在标签中打开</div>}
    </div>
  );
}

/** 右键 / ⋯ 菜单 */
function ContextMenu({ ctxMenu, onAction }) {
  const { x, y, nodeType, pinned } = ctxMenu;
  const menuRef = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    let left = x;
    let top = y;
    if (x + rect.width > window.innerWidth) left = window.innerWidth - rect.width - 4;
    if (y + rect.height > window.innerHeight) top = window.innerHeight - rect.height - 4;
    if (left < 0) left = 4;
    if (top < 0) top = 4;
    setPos({ left, top });
  }, [x, y]);

  const items = getMenuItems(nodeType, { pinned });
  return (
    <div
      ref={menuRef}
      className="context-menu"
      style={{ left: pos.left, top: pos.top }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {items.map((item, i) =>
        item.separator ? (
          <div key={`sep-${i}`} className="context-menu-separator" />
        ) : (
          <div
            key={item.action}
            className={`context-menu-item${item.danger ? ' context-menu-item-danger' : ''}`}
            onClick={() => onAction(item.action)}
          >
            {item.label}
          </div>
        )
      )}
    </div>
  );
}

/** 根据节点类型返回菜单项列表 */
function getMenuItems(nodeType, { pinned } = {}) {
  switch (nodeType) {
    case 'collection':
      return [
        { label: '运行全部', action: 'run' },
        { label: '批量修改…', action: 'batchEdit' },
        { separator: true },
        { label: '新建请求', action: 'newRequest' },
        { label: '新建文件夹', action: 'newFolder' },
        { separator: true },
        { label: '重命名', action: 'rename' },
        { label: '复制', action: 'duplicate' },
        { label: '集合设置…', action: 'settings' },
        { label: '导出集合', action: 'exportCollection' },
        { separator: true },
        { label: '删除集合', action: 'deleteCollection', danger: true },
      ];
    case 'folder':
      return [
        { label: '运行全部', action: 'run' },
        { label: '批量修改…', action: 'batchEdit' },
        { separator: true },
        { label: '新建请求', action: 'newRequest' },
        { label: '新建子文件夹', action: 'newSubFolder' },
        { separator: true },
        { label: '重命名', action: 'rename' },
        { separator: true },
        { label: '删除', action: 'deleteFolder', danger: true },
      ];
    case 'request':
      return [
        { label: '发送', action: 'send' },
        { label: pinned ? '取消置顶' : '置顶', action: 'togglePin' },
        { separator: true },
        { label: '复制请求', action: 'duplicateRequest' },
        { label: '复制为 cURL', action: 'copyAsCurl' },
        { separator: true },
        { label: '重命名', action: 'rename' },
        { separator: true },
        { label: '删除', action: 'deleteRequest', danger: true },
      ];
    default:
      return [];
  }
}
