import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { GROUP_COLORS } from '../utils/tabGroupUtil.js';
import { motion, AnimatePresence } from 'framer-motion';
import { JbIcon } from './Icons.jsx';
import { tabIn } from '../utils/motionPresets.js';
import { nameFromUrl } from '../utils/collectionUtil.js';
import { reqDisplayName } from '../App.jsx';

/**
 * 主区统一标签栏：请求 / 环境 / Cookie / Mock / 工具都以标签页承载（Reqable 式）
 * 非请求标签由 tabMeta 提供图标与名称
 * 支持 Chrome 式标签分组：同组标签包进组色容器（徽标 + 底色条），可折叠；右键菜单管理分组
 * 标签溢出时横向滚动，左右三角按钮 + 右侧「全部标签」下拉快速定位
 * 支持固定（Pin）：被固定的标签/分组常驻左侧固定区，不随滚动、防误关
 * 支持拖拽排序（HTML5 DnD）与双击重命名
 */
export default function TabBar({
  tabs, groups, activeTabId, tabMeta, isTabDirty, rtState,
  onSelect, onClose, onCloneTab, onNew, onNewWs, onNewSse,
  onNewGroup, onAssignGroup, onLeaveGroup, onCloseAll, onCloseToRight, onCloseToLeft,
  onRenameGroup, onRecolorGroup, onToggleGroupCollapse, onUngroup, onCloseGroup,
  onTogglePinTab, onTogglePinGroup,
  onReorderTabs, onRenameTab
}) {
  // 右键菜单：{ type: 'tab', tabId } | { type: 'group', groupId } | { type: 'add' } | { type: 'all' }，含 x/y 弹出坐标
  const [menu, setMenu] = useState(null);
  // 拖拽排序状态
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const [dragOverSide, setDragOverSide] = useState(null); // 'left' | 'right'
  // 双击重命名状态
  const [editingTabId, setEditingTabId] = useState(null);
  const [editingName, setEditingName] = useState('');
  // 标签溢出检测：内容宽度超出可视宽度时显示「全部标签」下拉；同时跟踪左右可滚方向用于边缘渐隐提示
  const listRef = useRef(null);
  const [overflowing, setOverflowing] = useState(false);
  const [fadeL, setFadeL] = useState(false);
  const [fadeR, setFadeR] = useState(false);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    let raf;
    const check = () => {
      const over = el.scrollWidth > el.clientWidth + 4;
      setOverflowing(over);
      setFadeL(over && el.scrollLeft > 4);
      setFadeR(over && el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    };
    check();
    // 延迟复查：等标签入场动画展开后再检测一次
    raf = requestAnimationFrame(() => {
      check();
      raf = requestAnimationFrame(check);
    });
    el.addEventListener('scroll', check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    // 监听子元素变化（标签增减、动画展开），触发溢出重算
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', check);
      ro.disconnect();
      mo.disconnect();
    };
  }, [tabs.length]);

  // 鼠标滚轮横向滚动：纵向滚轮映射为标签列表横向滚动（无可横向空间时放行，避免拦截页面滚动）
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth + 4) return;
      const delta = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 1) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 激活标签自动滚入可视区：只滚动 .tab-list 自身。

  // 不用 scrollIntoView —— 它会向上冒泡滚动 overflow:hidden 的祖先（.app-body/.main-area/.page-body），

  // 这类容器被脚本拨走 scrollTop 后没有滚动条，用户无法滚回来

  useEffect(() => {
    const list = listRef.current;
    if (!list || !activeTabId) return;
    const activeTab = tabs.find((t) => t.id === activeTabId);
    const target = list.querySelector(`[data-tab-id="${activeTabId}"]`)
      || (activeTab && activeTab.groupId
        ? list.querySelector(`[data-group-id="${activeTab.groupId}"]`)
        : null);
    if (!target) return;
    const lr = list.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    let delta = 0;
    if (tr.left < lr.left) delta = tr.left - lr.left - 8;
    else if (tr.right > lr.right) delta = tr.right - lr.right + 8;
    if (delta) list.scrollTo({ left: list.scrollLeft + delta, behavior: 'smooth' });
  }, [activeTabId, tabs.length]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const openMenu = (e, m) => {
    e.preventDefault();
    setMenu({ ...m, x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 240) });
  };

  // 左右三角按钮：按可视宽度的 70% 平滑滚动标签列表
  const scrollTabs = (dir) => {
    const el = listRef.current;
    if (el) el.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.7), behavior: 'smooth' });
  };

  const groupOf = (gid) => (groups || []).find((g) => g.id === gid) || null;
  const memberCount = (gid) => tabs.filter((t) => t.groupId === gid).length;
  // 有效固定态：标签自身被固定，或所在分组被固定（整组常驻）
  const isPinnedTab = (t) => !!(t.pinned || (t.groupId && (groupOf(t.groupId) || {}).pinned));

  // ---- 拖拽排序 ----
  const handleDragStart = (e, idx) => {
    setDragIdx(idx);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(idx));
    // 延迟添加 dragging 样式（避免拖拽图像也半透明）
    requestAnimationFrame(() => {
      e.target.classList.add('dragging');
    });
  };

  const handleDragOver = (e, idx) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragIdx === null || idx === dragIdx) {
      setDragOverIdx(null);
      setDragOverSide(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const mid = rect.left + rect.width / 2;
    const side = e.clientX < mid ? 'left' : 'right';
    setDragOverIdx(idx);
    setDragOverSide(side);
  };

  const handleDrop = (e, toIdx) => {
    e.preventDefault();
    const fromIdx = dragIdx;
    if (fromIdx !== null && fromIdx !== toIdx && onReorderTabs) {
      onReorderTabs(fromIdx, toIdx);
    }
    setDragIdx(null);
    setDragOverIdx(null);
    setDragOverSide(null);
  };

  const handleDragEnd = (e) => {
    e.target.classList.remove('dragging');
    setDragIdx(null);
    setDragOverIdx(null);
    setDragOverSide(null);
  };

  // ---- 双击重命名 ----
  const handleDoubleClick = (tab) => {
    if (!tab.kind || tab.kind === 'request') {
      setEditingTabId(tab.id);
      setEditingName(reqDisplayName(tab.request));
    }
  };

  const handleRenameConfirm = (tab) => {
    const trimmed = editingName.trim();
    setEditingTabId(null);
    if (trimmed && trimmed !== reqDisplayName(tab.request) && onRenameTab) {
      onRenameTab(tab.id, trimmed);
    }
  };

  // 单个标签渲染（组内/组外通用，组色由容器 CSS 变量接管；固定标签显示 pin 图标、隐藏关闭按钮）
  const renderTab = (tab, pinned) => {
    const tabIndex = tabs.indexOf(tab);
    const isReq = !tab.kind || tab.kind === 'request';
    const meta = isReq ? null : tabMeta(tab);
    const active = tab.id === activeTabId;
    const dirty = isReq && isTabDirty && isTabDirty(tab);
    // WS/SSE 标签：连接状态点复用恒定 8px 的 .tab-mark 槽（不改变标签宽度），未读数用脱流徽标
    const isRt = tab.kind === 'ws' || tab.kind === 'sse';
    const rt = isRt && rtState ? rtState[tab.id] : null;
    const rtStatus = rt ? rt.status : 'idle';
    return (
      <div
        key={tab.id}
        data-tab-id={tab.id}
        className={`tab-item ${active ? 'active' : ''} ${tab.groupId ? 'in-group' : ''} ${pinned ? 'pinned' : ''}${dragOverIdx === tabIndex && dragOverSide === 'left' ? ' drag-over-left' : ''}${dragOverIdx === tabIndex && dragOverSide === 'right' ? ' drag-over-right' : ''}`}
        title={pinned ? `已固定：${isReq ? (tab.request.url || tab.request.name) : meta.title}\n右键取消固定` : (isReq ? (tab.request.url || tab.request.name) : meta.title)}
        onClick={() => onSelect(tab.id)}
        onContextMenu={(e) => openMenu(e, { type: 'tab', tabId: tab.id })}
        draggable="true"
        onDragStart={(e) => handleDragStart(e, tabIndex)}
        onDragOver={(e) => handleDragOver(e, tabIndex)}
        onDrop={(e) => handleDrop(e, tabIndex)}
        onDragEnd={handleDragEnd}
      >
        {pinned && <JbIcon name="pin" size={12} className="tab-pin" />}
        {isReq ? (
          <span className={`method method-${tab.request.method}`}>{tab.request.method}</span>
        ) : (
          <JbIcon name={meta.icon} size={14} className="tab-icon" />
        )}
        {editingTabId === tab.id ? (
          <input
            className="tab-rename-input"
            value={editingName}
            autoFocus
            onChange={(e) => setEditingName(e.target.value)}
            onBlur={() => handleRenameConfirm(tab)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleRenameConfirm(tab);
              if (e.key === 'Escape') setEditingTabId(null);
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span className="tab-name" onDoubleClick={() => handleDoubleClick(tab)}>{isReq ? reqDisplayName(tab.request) : meta.label}</span>
        )}
        {isReq && (
          /* 固定 8px 占位槽：脏标记/发送中只在槽内出现，不改变标签宽度、不推开兄弟标签 */
          <span className="tab-mark" aria-hidden="true">
            {tab.sending
              ? <span className="tab-sending" title="发送中" />
              : dirty ? <span className="tab-dirty" title="有未保存的修改 (Ctrl+S 保存)" /> : null}
          </span>
        )}
        {isRt && (
          <span className="tab-mark" aria-hidden="true">
            {rtStatus === 'connected' && <span className="tab-dirty rt-tab-on" />}
            {rtStatus === 'connecting' && <span className="tab-sending rt-tab-connecting" />}
            {rtStatus === 'error' && <span className="tab-dirty rt-tab-err" />}
          </span>
        )}
        {isRt && rt && rt.unread > 0 && !active && (
          <span className="tab-unread" title={`${rt.unread} 条新消息`}>{rt.unread > 99 ? '99+' : rt.unread}</span>
        )}
        {!pinned && (
          <span
            className="tab-close"
            title="关闭标签页 (Ctrl+F4)"
            onClick={(e) => { e.stopPropagation(); onClose(tab.id); }}
          ><JbIcon name="close" size={12} /></span>
        )}
      </div>
    );
  };

  // 按顺序渲染：同组连续标签包进带组色底条的容器；折叠的分组只保留组牌（弹簧动画收合）
  const buildItems = (list) => {
    const out = [];
    let i = 0;
    while (i < list.length) {
      const tab = list[i];
      const group = tab.groupId ? groupOf(tab.groupId) : null;
      if (!group) {
        out.push(renderTab(tab, isPinnedTab(tab)));
        i++;
        continue;
      }
      const members = [];
      while (i < list.length && list[i].groupId === group.id) {
        members.push(list[i]);
        i++;
      }
      out.push(
        <motion.div
          key={'grp-' + group.id}
          data-group-id={group.id}
          className={`tab-group ${group.collapsed ? 'collapsed' : ''} ${group.pinned ? 'is-pinned' : ''}`}
          style={{ '--group-color': group.color }}
          {...tabIn}
        >
          <div
            className="tab-group-chip"
            title={`分组「${group.name}」（${members.length} 个标签）${group.pinned ? '· 已固定' : ''}\n单击折叠/展开，右键管理分组`}
            onClick={() => onToggleGroupCollapse(group.id)}
            onContextMenu={(e) => openMenu(e, { type: 'group', groupId: group.id })}
            onDragOver={(e) => {
              if (dragIdx === null) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              e.currentTarget.classList.add('drag-over-group');
            }}
            onDragLeave={(e) => { e.currentTarget.classList.remove('drag-over-group'); }}
            onDrop={(e) => {
              e.currentTarget.classList.remove('drag-over-group');
              if (dragIdx === null) return;
              const draggedTab = tabs[dragIdx];
              if (draggedTab && onAssignGroup) {
                onAssignGroup(draggedTab.id, group.id);
              }
              setDragIdx(null);
            }}
          >
            <JbIcon name={group.collapsed ? 'chevron-right' : 'chevron-down'} size={12} className="tab-group-caret" />
            {group.pinned && <JbIcon name="pin" size={11} className="tab-pin tab-pin-light" />}
            <span className="tab-group-name">{group.name}</span>
            <span className="tab-group-count">{members.length}</span>
          </div>
          {/* 成员区折叠/展开走弹簧宽度动画，收起时只留组牌 */}
          <AnimatePresence initial={false}>
            {!group.collapsed && (
              <motion.div
                className="tab-group-members"
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 'auto', opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
              >
                {members.map((t) => renderTab(t, isPinnedTab(t)))}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      );
    }
    return out;
  };

  // 固定区（常驻左侧）与滚动区按有效固定态拆分
  const pinnedItems = buildItems(tabs.filter(isPinnedTab));
  const items = buildItems(tabs.filter((t) => !isPinnedTab(t)));

  const menuTab = menu && menu.type === 'tab' ? tabs.find((t) => t.id === menu.tabId) : null;
  const menuGroup = menu && menu.type === 'group' ? groupOf(menu.groupId) : null;

  return (
    <div className="tab-bar">
      <button
        className={`tab-scroll-btn ${fadeL ? '' : 'is-hidden'}`}
        title="向左滚动标签"
        aria-label="向左滚动标签"
        onClick={() => scrollTabs(-1)}
      ><JbIcon name="chevron-left" size={14} /></button>
      <div
        className="tab-list-wrap"
        onDoubleClick={(e) => {
          if (e.target.closest('.tab-item') || e.target.closest('.tab-group')) return;
          onNew();
        }}
      >
        {fadeL && <span className="tab-fade tab-fade-l" aria-hidden="true" />}
        <div className="tab-list" ref={listRef}>
          {pinnedItems}
          {items}
        </div>
        {fadeR && <span className="tab-fade tab-fade-r" aria-hidden="true" />}
      </div>
      <button
        className={`tab-scroll-btn ${fadeR ? '' : 'is-hidden'}`}
        title="向右滚动标签"
        aria-label="向右滚动标签"
        onClick={() => scrollTabs(1)}
      ><JbIcon name="chevron-right" size={14} /></button>
      <button
        className="tab-add"
        title="新建标签页 (Ctrl+T 新建请求)"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setMenu({ type: 'add', x: Math.min(rect.left, window.innerWidth - 200), y: rect.bottom + 4 });
        }}
      ><JbIcon name="add" size={14} /></button>
      {/* 标签溢出时提供全部标签下拉，快速定位被挤出可视区的标签 */}
      {overflowing && (
        <button
          className="tab-all-btn"
          title={`全部标签（${tabs.length}）`}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ type: 'all', x: Math.min(rect.left, window.innerWidth - 240), y: rect.bottom + 4 });
          }}
        >
          <JbIcon name="chevron-down" size={14} />
        </button>
      )}

      {/* 标签栏带 backdrop-filter + overflow:hidden，fixed 菜单若留在栏内会被裁成不可见；
          用 portal 挂到 body，保证“＋”菜单、全部标签与右键菜单都能正常显示。 */}
      {createPortal(
        <>
      {menu && menu.type === 'add' && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <div className="ctx-item" onClick={() => { onNew(); setMenu(null); }}>HTTP 请求</div>
          <div className="ctx-item" onClick={() => { onNewWs(); setMenu(null); }}>WebSocket 连接</div>
          <div className="ctx-item" onClick={() => { onNewSse(); setMenu(null); }}>SSE 连接</div>
        </div>
      )}

      {menu && menu.type === 'all' && (
        <div className="ctx-menu tab-all-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          {tabs.map((t) => {
            const isReq = !t.kind || t.kind === 'request';
            const meta = isReq ? null : tabMeta(t);
            const g = t.groupId ? groupOf(t.groupId) : null;
            return (
              <div
                key={t.id}
                className={`ctx-item ${t.id === activeTabId ? 'ctx-item-active' : ''}`}
                onClick={() => { onSelect(t.id); setMenu(null); }}
              >
                {isReq
                  ? <span className={`method method-${t.request.method}`}>{t.request.method}</span>
                  : <JbIcon name={meta.icon} size={14} className="tab-icon" />}
                <span className="ctx-label">{isReq ? reqDisplayName(t.request) : meta.label}</span>
                {g && <span className="ctx-dot" style={{ background: g.color }} title={`分组「${g.name}」`} />}
              </div>
            );
          })}
        </div>
      )}

      {menuTab && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <div
            className="ctx-item"
            onClick={() => {
              const g = menuTab.groupId ? groupOf(menuTab.groupId) : null;
              if (g && g.pinned) onTogglePinGroup(g.id);
              else onTogglePinTab(menuTab.id);
              setMenu(null);
            }}
          >{isPinnedTab(menuTab) ? '取消固定' : '固定标签'}</div>
          <div className="ctx-sep" />
          <div className="ctx-item" onClick={() => { onNewGroup(menuTab.id); setMenu(null); }}>添加到新分组…</div>
          {(groups || []).filter((g) => g.id !== menuTab.groupId).map((g) => (
            <div key={g.id} className="ctx-item" onClick={() => { onAssignGroup(menuTab.id, g.id); setMenu(null); }}>
              <span className="ctx-dot" style={{ background: g.color }} />加入「{g.name}」
            </div>
          ))}
          {menuTab.groupId && (
            <div className="ctx-item" onClick={() => { onLeaveGroup(menuTab.id); setMenu(null); }}>从分组中移除</div>
          )}
          <div className="ctx-sep" />
          {onCloneTab && (!menuTab.kind || menuTab.kind === 'request') && (
            <div className="ctx-item" onClick={() => { onCloneTab(menuTab.id); setMenu(null); }}>复制为新标签</div>
          )}
          <div className="ctx-item ctx-danger" onClick={() => { onClose(menuTab.id); setMenu(null); }}>关闭标签页</div>
          <div className="ctx-item ctx-danger" onClick={() => { onCloseToRight(menuTab.id); setMenu(null); }}>关闭右侧所有标签</div>
          <div className="ctx-item ctx-danger" onClick={() => { onCloseToLeft(menuTab.id); setMenu(null); }}>关闭左侧所有标签</div>
          <div className="ctx-sep" />
          <div className="ctx-item ctx-danger" onClick={() => { onCloseAll(); setMenu(null); }}>关闭所有标签</div>
        </div>
      )}

      {menuGroup && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={(e) => e.stopPropagation()}>
          <div className="ctx-colors">
            {GROUP_COLORS.map((c) => (
              <span
                key={c}
                className={`ctx-color ${menuGroup.color === c ? 'on' : ''}`}
                style={{ background: c }}
                onClick={() => onRecolorGroup(menuGroup.id, c)}
              />
            ))}
          </div>
          <div className="ctx-sep" />
          <div className="ctx-item" onClick={() => { onRenameGroup(menuGroup.id); setMenu(null); }}>重命名分组…</div>
          <div className="ctx-item" onClick={() => { onToggleGroupCollapse(menuGroup.id); setMenu(null); }}>
            {menuGroup.collapsed ? '展开分组' : '折叠分组'}
          </div>
          <div className="ctx-item" onClick={() => { onTogglePinGroup(menuGroup.id); setMenu(null); }}>
            {menuGroup.pinned ? '取消固定分组' : '固定分组'}
          </div>
          <div className="ctx-item" onClick={() => { onUngroup(menuGroup.id); setMenu(null); }}>取消分组（保留标签）</div>
          <div className="ctx-sep" />
          <div className="ctx-item ctx-danger" onClick={() => { onCloseGroup(menuGroup.id); setMenu(null); }}>关闭分组内所有标签</div>
        </div>
      )}
        </>,
        document.body
      )}
    </div>
  );
}
