import React, { useState, useMemo } from 'react';
import { Modal } from './Modals.jsx';
import { findNode, findRequestAncestorIds, collectRequestsByIds, findRequestLocation } from '../utils/collectionUtil.js';

/**
 * 「移动到…」：选目标集合 / 文件夹。
 * - 移动请求：当前所在位置不可选
 * - 移动文件夹：自身、子孙、当前父级不可选（集合本身不能移动）
 * - 多选移动：全部请求已在同一父级时，该父级不可选
 * @param {{ id?: string, ids?: string[], kind: 'request' | 'folder' | 'selection' }} target
 * @param {function} onMove (targetNodeId, targetLabel) => void
 */
export default function MoveToModal({ collections, target, onMove, onClose }) {
  const [q, setQ] = useState('');
  const [pick, setPick] = useState(null);
  const isSelection = target.kind === 'selection';
  const ids = isSelection ? (target.ids || []) : [];

  const { rows, name } = useMemo(() => {
    const out = [];
    let currentParent = null;
    let blocked = new Set();
    let label = '';
    if (target.kind === 'request' || isSelection) {
      if (isSelection) {
        const locations = collectRequestsByIds(collections, ids)
          .map(({ request }) => findRequestLocation(collections, request.id))
          .filter(Boolean);
        const parents = locations.map((l) => l.parentId).filter(Boolean);
        currentParent = parents.length && parents.every((p) => p === parents[0]) ? parents[0] : null;
        label = `${ids.length} 个请求`;
      } else {
        const chain = findRequestAncestorIds(collections, target.id) || [];
        currentParent = chain[chain.length - 1] || null;
        const walkFind = (n) => (n.requests || []).find((r) => r.id === target.id) || (n.folders || []).map(walkFind).find(Boolean);
        const r = collections.map(walkFind).find(Boolean);
        label = r ? (r.name || r.url) : '';
      }
    } else {
      const self = findNode(collections, target.id);
      label = self ? self.name : '';
      const mark = (n) => { blocked.add(n.id); (n.folders || []).forEach(mark); };
      if (self) mark(self);
      const findParent = (nodes, parent) => {
        for (const n of nodes) {
          if (n.id === target.id) return parent;
          const p = findParent(n.folders || [], n);
          if (p) return p;
        }
        return null;
      };
      const p = findParent(collections, null);
      currentParent = p ? p.id : null;
    }
    const walk = (n, depth, path) => {
      const p = [...path, n.name];
      out.push({ id: n.id, name: n.name, depth, path: p.join(' / '), isCol: depth === 0, disabled: blocked.has(n.id) || n.id === currentParent, current: n.id === currentParent });
      (n.folders || []).forEach((f) => walk(f, depth + 1, p));
    };
    collections.forEach((c) => walk(c, 0, []));
    return { rows: out, name: label };
  }, [collections, target, isSelection, ids]);

  const qq = q.trim().toLowerCase();
  const shown = qq ? rows.filter((r) => r.path.toLowerCase().includes(qq)) : rows;
  const picked = rows.find((r) => r.id === pick && !r.disabled);

  return (
    <Modal title={isSelection ? `移动 ${ids.length} 个请求到…` : `移动${target.kind === 'folder' ? '文件夹' : '请求'}「${name}」到…`} onClose={onClose} width={460}>
      <input
        className="modal-input"
        autoFocus
        placeholder="搜索文件夹…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && picked) onMove(picked.id, picked.path); }}
      />
      <div className="moveto-list">
        {shown.map((r) => (
          <div
            key={r.id}
            className={`moveto-row${r.isCol ? ' col' : ''}${r.disabled ? ' disabled' : ''}${pick === r.id ? ' on' : ''}`}
            style={{ paddingLeft: (qq ? 0 : r.depth * 16) + 10 }}
            title={r.path}
            onClick={() => { if (!r.disabled) setPick(r.id); }}
            onDoubleClick={() => { if (!r.disabled) onMove(r.id, r.path); }}
          >
            <span className="moveto-name">{qq ? r.path : r.name}</span>
            {r.current && <span className="moveto-tag">当前位置</span>}
          </div>
        ))}
        {shown.length === 0 && <div className="empty-hint">没有匹配的文件夹</div>}
      </div>
      <div className="modal-footer">
        <button className="btn-secondary" onClick={onClose}>取消</button>
        <button className="btn-primary" disabled={!picked} onClick={() => picked && onMove(picked.id, picked.path)}>移动到这里</button>
      </div>
    </Modal>
  );
}
