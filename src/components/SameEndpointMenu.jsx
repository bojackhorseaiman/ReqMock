import React, { useState, useRef, useEffect, useMemo } from 'react';
import { JbIcon } from './Icons.jsx';
import { nameFromUrl } from '../utils/collectionUtil.js';
import { splitUrl } from '../utils/endpointUtil.js';

// 集合树 ×N 发来的展开信号：每个 tick 只响应一次（组件随请求切换会重新挂载）
let handledSignalTick = 0;

const displayName = (r) => (r.name && r.name !== '未命名请求' ? r.name : nameFromUrl(r.url));
const hostOf = (url) => splitUrl(url).host || '';

function fmtTime(t) {
  const d = new Date(t);
  if (isNaN(d)) return '';
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

/**
 * 编辑器标题行的「同接口 N」：列出 method + 路径相同的所有已保存请求（可跨文件夹），
 * 按用户自己的请求名称显示，标注所在文件夹与最近一次发送；单击打开，「对比」比较两者最近一次的响应。
 *
 * @param {Array<{req, path}>} items  findSameEndpoint 的结果（含当前请求自身，若已保存）
 * @param {object} current            当前请求
 * @param {function} lastSendOf       (reqId) => 最近一次发送记录 | null
 * @param {function} hasResponse      (req) => 是否有可用于对比的响应
 * @param {function} onOpen           (req) => void
 * @param {function} onCompare        (req) => void
 * @param {function} [onRunAll]       () => void  批量运行同接口全部已保存请求
 * @param {function} [onBatchEdit]    () => void  批量修改同接口请求（域名 / 参数）
 */
export default function SameEndpointMenu({ items, current, lastSendOf, hasResponse, onOpen, onCompare, onRunAll, onBatchEdit, openSignal }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  // 切换请求时收起
  useEffect(() => { setOpen(false); setQ(''); }, [current && current.id]);

  // 集合树点 ×N：打开对应请求后自动展开列表（放在「切换请求时收起」之后执行）
  useEffect(() => {
    if (!openSignal || !current || openSignal.reqId !== current.id || openSignal.tick <= handledSignalTick) return;
    handledSignalTick = openSignal.tick;
    setOpen(true);
  }, [openSignal, current && current.id]);

  const list = items || [];
  const selfSaved = list.some((x) => x.req.id === (current && current.id));
  const others = list.filter((x) => x.req.id !== (current && current.id));
  const multiHost = useMemo(() => new Set([...list.map((x) => hostOf(x.req.url)), hostOf(current && current.url)]).size > 1, [list, current]);

  if (!current || others.length === 0) return null;

  const total = others.length + 1;
  const curCanCompare = hasResponse(current);
  const kw = q.trim().toLowerCase();
  const rows = [
    { req: current, path: selfSaved ? (list.find((x) => x.req.id === current.id) || {}).path : null, self: true },
    ...others.map((x) => ({ ...x, self: false }))
  ].filter((x) => !kw || x.self
    || displayName(x.req).toLowerCase().includes(kw)
    || String(x.req.url || '').toLowerCase().includes(kw)
    || (x.path || []).join('/').toLowerCase().includes(kw));
  const folders = new Set(others.map((x) => (x.path || []).join('/')));

  return (
    <span className="same-ep" ref={wrapRef}>
      <button
        type="button"
        className={`same-ep-btn${open ? ' on' : ''}`}
        title={`method + 路径相同的请求共 ${total} 个${folders.size > 1 ? `，分布在 ${folders.size} 个文件夹` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        同接口 {total}
        <JbIcon name="chevron-down" size={11} />
      </button>
      {open && (
        <div className="same-ep-menu">
          <div className="same-ep-head">
            <span className={`method method-${(current.method || 'GET').toUpperCase()}`}>{(current.method || 'GET').toUpperCase()}</span>
            <span className="same-ep-path" title={splitUrl(current.url).path}>{splitUrl(current.url).path}</span>
            <span className="same-ep-total">共 {total} 个</span>
          </div>
          {total > 8 && (
            <input
              className="same-ep-filter"
              autoFocus
              placeholder="筛选名称 / 参数 / 文件夹"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
          <div className="same-ep-list">
            {rows.map(({ req, path, self }) => {
              const last = lastSendOf(req.id);
              const bad = last && (last.status === 'ERR' || (typeof last.status === 'number' && last.status >= 400));
              const canCompare = !self && curCanCompare && hasResponse(req);
              return (
                <div
                  key={self ? '__self__' : req.id}
                  className={`same-ep-row${self ? ' self' : ''}`}
                  title={req.url}
                  onClick={() => { if (!self) { setOpen(false); onOpen(req); } }}
                >
                  <div className="same-ep-main">
                    <span className="same-ep-name">{displayName(req)}</span>
                    {self && <span className="same-ep-self">当前{selfSaved ? '' : ' · 未保存'}</span>}
                    {multiHost && <span className="same-ep-host">{hostOf(req.url) || '无域名'}</span>}
                  </div>
                  <div className="same-ep-sub">
                    <span className="same-ep-folder">{path && path.length ? path.join(' / ') : '未保存到集合'}</span>
                    {last
                      ? <span className={`same-ep-last${bad ? ' bad' : ''}`}>{last.status} · {fmtTime(last.time)}</span>
                      : <span className="same-ep-last none">未发送</span>}
                  </div>
                  {!self && (
                    <button
                      type="button"
                      className="btn-text same-ep-cmp"
                      disabled={!canCompare}
                      title={canCompare ? '在 Diff 对比中比较两者最近一次的响应'
                        : !curCanCompare ? '当前请求还没有响应，先发送一次' : '该请求还没有发送记录'}
                      onClick={(e) => { e.stopPropagation(); setOpen(false); onCompare(req); }}
                    >对比</button>
                  )}
                </div>
              );
            })}
            {rows.length === 1 && kw && <div className="same-ep-empty">没有匹配的请求</div>}
          </div>
          <div className="same-ep-foot">
            <span className="same-ep-foot-hint">单击打开；「对比」比较两者最近一次的响应</span>
            {onRunAll && (
              <button type="button" className="btn-secondary same-ep-act" title={`运行集合里已保存的 ${list.length} 个请求，汇总状态码和耗时`} onClick={() => { setOpen(false); onRunAll(); }}>
                运行全部 {list.length}
              </button>
            )}
            {onBatchEdit && (
              <button type="button" className="btn-secondary same-ep-act" title="统一替换域名、设置或删除参数，应用前逐条预览" onClick={() => { setOpen(false); onBatchEdit(); }}>
                批量修改…
              </button>
            )}
          </div>
        </div>
      )}
    </span>
  );
}
