import React, { useState, useMemo } from 'react';
import { Modal } from './Modals.jsx';
import { nameFromUrl } from '../utils/collectionUtil.js';
import { applyBatchOp, hostsOf, paramKeysOf, bodyKeysOf, jsonBodyCount } from '../utils/batchEditUtil.js';

const OPS = [
  { value: 'host', label: '替换域名' },
  { value: 'setParam', label: '设置参数' },
  { value: 'removeParam', label: '删除参数' },
  { value: 'setBody', label: '设置 Body 字段' }
];
const displayName = (r) => (r.name && r.name !== '未命名请求' ? r.name : nameFromUrl(r.url));

/**
 * 同接口批量修改：选操作 → 逐条预览改动（可取消勾选）→ 确认应用 → 可一键撤销。
 * 只改集合里已保存的请求；在标签中打开且有未保存修改的请求不改（避免覆盖草稿）。
 *
 * @param {Array<{req, path}>} items  同接口的已保存请求
 * @param {Set<string>} dirtyIds      在标签中打开且有未保存修改的请求 id
 * @param {string} title              接口标识（method + 路径）
 * @param {function} onApply          (updatedRequests[]) => previousRequests[]（用于撤销）
 * @param {function} onClose
 */
export default function BatchEditModal({ items, dirtyIds, title, onApply, onClose }) {
  const reqs = useMemo(() => (items || []).map((x) => x.req), [items]);
  const hosts = useMemo(() => hostsOf(reqs), [reqs]);
  const keys = useMemo(() => paramKeysOf(reqs), [reqs]);
  const bodyKeys = useMemo(() => bodyKeysOf(reqs), [reqs]);
  const jsonCount = useMemo(() => jsonBodyCount(reqs), [reqs]);
  const ops = OPS.filter((o) => o.value !== 'setBody' || jsonCount > 0);

  const [type, setType] = useState('host');
  const [from, setFrom] = useState(hosts.length > 1 ? null : (hosts[0] ? hosts[0][0] : null)); // null = 全部域名
  const [to, setTo] = useState('');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [addIfMissing, setAddIfMissing] = useState(false);
  const [unchecked, setUnchecked] = useState(() => new Set());
  const [applied, setApplied] = useState(null); // { count, prev }

  const op = type === 'host' ? { type, from, to }
    : type === 'setParam' ? { type, key, value, addIfMissing }
      : type === 'setBody' ? { type, key, value }
        : { type, key };
  const keyList = type === 'setBody' ? bodyKeys : keys;

  const preview = useMemo(() => (items || []).map(({ req, path }) => ({
    req, path, change: applyBatchOp(req, op), dirty: dirtyIds && dirtyIds.has(req.id)
  })), [items, dirtyIds, type, from, to, key, value, addIfMissing]);

  const changed = preview.filter((p) => p.change);
  const selected = changed.filter((p) => !p.dirty && !unchecked.has(p.req.id));
  const unchangedCount = preview.length - changed.length;

  const toggle = (id) => setUnchecked((prev) => {
    const n = new Set(prev);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const apply = () => {
    if (!selected.length) return;
    const updated = selected.map((p) => ({
      ...p.req,
      url: p.change.url,
      params: p.change.params,
      ...(p.change.body !== undefined ? { body: p.change.body } : {})
    }));
    const prev = onApply(updated);
    setApplied({ count: updated.length, prev: prev || [] });
  };

  const undo = () => {
    if (!applied || !applied.prev.length) return;
    onApply(applied.prev);
    setApplied({ ...applied, undone: true });
  };

  if (applied) {
    return (
      <Modal title="批量修改" onClose={onClose} width={420}>
        <div className="confirm-message">
          {applied.undone ? `已撤销，${applied.count} 条请求恢复为修改前的内容。` : `已修改 ${applied.count} 条请求，并已保存到集合。`}
        </div>
        <div className="modal-footer">
          {!applied.undone && <button className="btn-secondary" onClick={undo}>撤销</button>}
          <button className="btn-primary" onClick={onClose}>完成</button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`批量修改 · ${title}`} onClose={onClose} width={640}>
      <div className="be-ops">
        {ops.map((o) => (
          <button key={o.value} type="button" className={`seg-btn${type === o.value ? ' active' : ''}`} onClick={() => { setType(o.value); setUnchecked(new Set()); }}>
            {o.label}
          </button>
        ))}
      </div>

      {type === 'host' && (
        <div className="be-form">
          <label className="be-field">
            <span>把</span>
            <select className="modal-input" value={from == null ? '__all__' : from} onChange={(e) => setFrom(e.target.value === '__all__' ? null : e.target.value)}>
              {hosts.length > 1 && <option value="__all__">所有域名（{reqs.length}）</option>}
              {hosts.map(([h, n]) => <option key={h} value={h}>{h || '（无域名）'}（{n}）</option>)}
            </select>
          </label>
          <label className="be-field">
            <span>改为</span>
            <input className="modal-input" list="be-hosts" placeholder="如 10.18.210.168 或 {{baseUrl}}" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} />
            <datalist id="be-hosts">{hosts.map(([h]) => h && <option key={h} value={h} />)}</datalist>
          </label>
        </div>
      )}

      {type !== 'host' && (
        <div className="be-form">
          <label className="be-field">
            <span>{type === 'setBody' ? '字段名' : '参数名'}</span>
            <input className="modal-input" list="be-keys" placeholder={type === 'setBody' ? '如 deviceId（任意层级的同名字段都会改）' : '如 deviceId'} value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} />
            <datalist id="be-keys">{keyList.map(([k, n]) => <option key={k} value={k}>{`${n} 条请求`}</option>)}</datalist>
          </label>
          {type === 'setBody' && (
            <label className="be-field">
              <span>值</span>
              <input className="modal-input" placeholder="原来是字符串仍写字符串；数字 / 布尔保持类型" value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} />
            </label>
          )}
          {type === 'setBody' && jsonCount < reqs.length && (
            <div className="meta be-note">只改 Body 类型为 JSON 的 {jsonCount} 条；保留原格式和 // 注释行</div>
          )}
          {type === 'setParam' && (
            <>
              <label className="be-field">
                <span>值</span>
                <input className="modal-input" placeholder="可用 {{变量}}" value={value} onChange={(e) => setValue(e.target.value)} spellCheck={false} />
              </label>
              <label className="inline-label be-check">
                <input type="checkbox" checked={addIfMissing} onChange={(e) => setAddIfMissing(e.target.checked)} />
                没有这个参数的请求也添加
              </label>
            </>
          )}
        </div>
      )}

      <div className="be-preview-head">
        预览：将修改 <b>{selected.length}</b> 条
        {unchangedCount > 0 && <span className="meta">，{unchangedCount} 条不受影响</span>}
      </div>
      <div className="be-preview">
        {changed.length === 0 && <div className="empty-hint">{(type === 'host' ? to.trim() : key.trim()) ? '没有请求需要修改' : '填写上面的内容后在这里预览改动'}</div>}
        {changed.map(({ req, path, change, dirty }) => (
          <label key={req.id} className={`be-row${dirty ? ' disabled' : ''}`} title={dirty ? '已在标签中打开且有未保存的修改，先保存或关闭后再批量修改' : change.url}>
            <input type="checkbox" disabled={dirty} checked={!dirty && !unchecked.has(req.id)} onChange={() => toggle(req.id)} />
            <span className="be-row-main">
              <span className="be-name">{displayName(req)}</span>
              <span className="be-path">{(path || []).join(' / ')}</span>
            </span>
            <span className="be-change">
              {dirty ? <span className="be-skip">有未保存修改，跳过</span> : (
                <>
                  <span className="be-old">{change.before}</span>
                  <span className="be-arrow">→</span>
                  <span className="be-new">{change.after}</span>
                </>
              )}
            </span>
          </label>
        ))}
      </div>

      <div className="modal-footer">
        <button className="btn-secondary" onClick={onClose}>取消</button>
        <button className="btn-primary" disabled={!selected.length} onClick={apply}>应用到 {selected.length} 条</button>
      </div>
    </Modal>
  );
}
