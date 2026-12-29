import React, { useMemo, useRef, useState } from 'react';
import { JbIcon } from './Icons.jsx';

/**
 * 底部控制台抽屉：请求日志（可展开 Headers 详情）/ 脚本 console 输出 / Mock 命中日志
 * 数据均为会话级（不持久化），由 App 在发送管线与 Mock 日志回调中采集。
 *
 * 交互：
 * - 请求行可点击 / Enter / Space 展开最终 URL、错误与请求 / 响应 Headers
 * - 顶部胶囊页签带数量，左右方向键切换；筛选仅作用于当前页签
 * - 警告 / 错误脚本输出和未匹配 Mock 请求用语义色区分
 */
const TABS = [
  { key: 'requests', label: '请求', icon: 'activity', title: '请求日志' },
  { key: 'script', label: '脚本', icon: 'code', title: '脚本输出' },
  { key: 'mock', label: 'Mock', icon: 'cloud', title: 'Mock 命中' }
];
const FILTER_PLACEHOLDER = {
  requests: '筛选 URL / 状态 / 方法…',
  script: '筛选来源 / 内容…',
  mock: '筛选路径 / 路由…'
};
const EMPTY = {
  requests: {
    icon: 'activity',
    title: '还没有请求日志',
    desc: '发送请求后，这里会记录最终 URL、状态码与耗时；展开可查看请求和响应 Headers。'
  },
  script: {
    icon: 'code',
    title: '还没有脚本输出',
    desc: '在请求的前置 / 后置脚本中使用 console.log、console.warn 或 console.error，输出会汇总在这里。'
  },
  mock: {
    icon: 'cloud',
    title: '还没有 Mock 命中记录',
    desc: '启动 Mock 服务并访问本地路由后，命中结果会实时出现在这里。'
  }
};
const LEVEL_LABEL = { log: 'LOG', warn: 'WARN', error: 'ERROR' };

function formatTime(value) {
  if (!value) return '—';
  if (typeof value === 'string' && /^\d{1,2}:\d{2}:\d{2}/.test(value)) return value.slice(0, 8);
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString('zh-CN', { hour12: false });
}

function ConsoleEmpty({ icon, title, desc, action }) {
  return (
    <div className="con-empty">
      <span className="con-empty-ic" aria-hidden="true"><JbIcon name={icon} size={18} /></span>
      <b>{title}</b>
      <p>{desc}</p>
      {action}
    </div>
  );
}

function ConStatus({ status, failed = false }) {
  const numeric = typeof status === 'number';
  const bad = failed || (numeric && status >= 400);
  const neutral = !failed && !numeric;
  return (
    <span className={`con-status${bad ? ' is-bad' : ' is-good'}${neutral ? ' is-empty' : ''}`}>
      <span className="con-dot" aria-hidden="true" />
      {failed ? '失败' : numeric ? status : '—'}
    </span>
  );
}

function methodOf(log) {
  return String((log && log.method) || 'GET').toUpperCase();
}

export default function ConsolePanel({
  requestLogs = [], scriptLogs = [], mockLogs = [],
  onClearRequests, onClearScripts, onClearMock, onClose
}) {
  const [tab, setTab] = useState('requests');
  const [query, setQuery] = useState('');
  // 已展开详情的请求日志 id 集合
  const [expanded, setExpanded] = useState(() => new Set());
  const tabsRef = useRef(null);

  const switchTab = (key) => {
    if (key === tab) return;
    setTab(key);
    setQuery('');
  };

  const moveTab = (dir) => {
    const idx = TABS.findIndex((t) => t.key === tab);
    if (idx < 0) return;
    const next = TABS[(idx + dir + TABS.length) % TABS.length];
    switchTab(next.key);
    requestAnimationFrame(() => {
      const el = tabsRef.current && tabsRef.current.querySelector(`[data-tab="${next.key}"]`);
      if (el) el.focus();
    });
  };

  const counts = {
    requests: requestLogs.length,
    script: scriptLogs.length,
    mock: mockLogs.length
  };
  const activeTotal = counts[tab] || 0;
  const q = query.trim().toLowerCase();

  const filteredRequests = useMemo(() => requestLogs.filter((log) => {
    if (!q) return true;
    return [log.method, log.url, log.status, log.timeMs, log.error]
      .filter((v) => v != null && v !== '')
      .join(' ')
      .toLowerCase()
      .includes(q);
  }), [requestLogs, q]);

  const filteredScripts = useMemo(() => scriptLogs.filter((log) => {
    if (!q) return true;
    return [log.level, log.source, log.text, log.time]
      .filter((v) => v != null && v !== '')
      .join(' ')
      .toLowerCase()
      .includes(q);
  }), [scriptLogs, q]);

  const filteredMock = useMemo(() => mockLogs.filter((log) => {
    if (!q) return true;
    return [log.method, log.path, log.status, log.routeName, log.ruleName, log.scriptError, log.matched ? '命中 matched' : '未匹配 unmatched']
      .filter((v) => v != null && v !== '')
      .join(' ')
      .toLowerCase()
      .includes(q);
  }), [mockLogs, q]);

  const activeFiltered = tab === 'requests' ? filteredRequests : tab === 'script' ? filteredScripts : filteredMock;

  const toggleExpand = (id) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearCurrent = () => {
    setQuery('');
    if (tab === 'requests') {
      onClearRequests && onClearRequests();
      setExpanded(new Set());
    } else if (tab === 'script') onClearScripts && onClearScripts();
    else onClearMock && onClearMock();
  };

  const emptyMeta = EMPTY[tab];
  const baseEmpty = (
    <ConsoleEmpty icon={emptyMeta.icon} title={emptyMeta.title} desc={emptyMeta.desc} />
  );
  const filterEmpty = q ? (
    <ConsoleEmpty
      icon="search"
      title="没有匹配的日志"
      desc={`当前${TABS.find((t) => t.key === tab)?.title || '日志'}中没有找到包含「${query.trim().slice(0, 28)}」的记录。`}
      action={<button type="button" className="con-empty-btn" onClick={() => setQuery('')}>清除筛选</button>}
    />
  ) : (
    baseEmpty
  );

  return (
    <div className="console-drawer">
      <div className="console-head">
        <span className="console-heading">
          <span className="console-title-ic" aria-hidden="true"><JbIcon name="terminal" size={14} /></span>
          <span className="console-title-copy">
            <b>控制台</b>
            <span>本次会话日志</span>
          </span>
        </span>

        <div
          className="console-tabs"
          role="tablist"
          aria-label="控制台日志类型"
          ref={tabsRef}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault();
              e.stopPropagation();
              moveTab(e.key === 'ArrowRight' ? 1 : -1);
            }
          }}
        >
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              data-tab={t.key}
              aria-selected={tab === t.key}
              className={`console-tab${tab === t.key ? ' is-active' : ''}`}
              onClick={() => switchTab(t.key)}
            >
              <JbIcon name={t.icon} size={12} />
              <span>{t.label}</span>
              <span className="console-tab-count">{counts[t.key]}</span>
            </button>
          ))}
        </div>

        <span className="flex-spacer" />

        <label className="console-filter">
          <JbIcon name="search" size={12} />
          <input
            value={query}
            placeholder={FILTER_PLACEHOLDER[tab]}
            aria-label={`筛选${TABS.find((t) => t.key === tab)?.title || '日志'}`}
            spellCheck={false}
            disabled={activeTotal === 0}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="console-filter-clear"
              title="清除筛选"
              aria-label="清除筛选"
              onClick={() => setQuery('')}
            >
              <JbIcon name="close" size={10} />
            </button>
          )}
        </label>

        <button
          type="button"
          className="console-action"
          onClick={clearCurrent}
          disabled={activeTotal === 0}
          title={`清空${TABS.find((t) => t.key === tab)?.title || '当前日志'}`}
        >
          <JbIcon name="trash" size={12} /><span>清空</span>
        </button>
        <button type="button" className="console-close" title="关闭控制台" aria-label="关闭控制台" onClick={onClose}>
          <JbIcon name="close" size={13} />
        </button>
      </div>

      <div className="console-body" role="tabpanel">
        {activeTotal === 0 ? baseEmpty : activeFiltered.length === 0 ? filterEmpty : null}

        {activeTotal > 0 && activeFiltered.length > 0 && tab === 'requests' && (
          <div className="con-list">
            {filteredRequests.map((log) => {
              const open = expanded.has(log.id);
              const requestHeaders = Array.isArray(log.requestHeaders) ? log.requestHeaders : [];
              const responseHeaders = Object.entries(log.responseHeaders || {});
              return (
                <div key={log.id} className="con-item">
                  <button
                    type="button"
                    className={`con-req${open ? ' is-open' : ''}`}
                    onClick={() => toggleExpand(log.id)}
                    aria-expanded={open}
                    title={open ? '收起 Headers 详情' : '展开 Headers 详情'}
                  >
                    <span className="con-time">{formatTime(log.time)}</span>
                    <span className={`con-method method-${methodOf(log)}`}>{methodOf(log)}</span>
                    <span className="con-url" title={log.url}>{log.url}</span>
                    <ConStatus status={log.status} failed={log.ok === false} />
                    <span className="con-dur">{log.timeMs != null ? `${log.timeMs} ms` : '—'}</span>
                    <span className="con-chev" aria-hidden="true"><JbIcon name="chevron-right" size={11} /></span>
                  </button>
                  {open && (
                    <div className="con-detail">
                      <div className="con-detail-urlrow">
                        <span className="con-detail-label">最终请求</span>
                        <code className="con-detail-url">{log.url}</code>
                      </div>
                      {log.ok === false && log.error && (
                        <div className="con-error">
                          <JbIcon name="warning" size={13} />
                          <span>{log.error}</span>
                        </div>
                      )}
                      <div className="con-detail-grid">
                        <section className="con-detail-sec">
                          <div className="con-detail-title">请求 Headers <span className="con-count">{requestHeaders.length}</span></div>
                          {requestHeaders.length > 0 ? (
                            <div className="con-headers">
                              {requestHeaders.map((h, i) => (
                                <div key={i} className="con-hrow">
                                  <span className="con-hk">{h.key}</span>
                                  <span className="con-hv">{h.value}</span>
                                </div>
                              ))}
                            </div>
                          ) : <div className="con-none">无请求头</div>}
                        </section>
                        <section className="con-detail-sec">
                          <div className="con-detail-title">响应 Headers <span className="con-count">{responseHeaders.length}</span></div>
                          {responseHeaders.length > 0 ? (
                            <div className="con-headers">
                              {responseHeaders.map(([key, value]) => (
                                <div key={key} className="con-hrow">
                                  <span className="con-hk">{key}</span>
                                  <span className="con-hv">{value}</span>
                                </div>
                              ))}
                            </div>
                          ) : <div className="con-none">无响应头</div>}
                        </section>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {activeTotal > 0 && activeFiltered.length > 0 && tab === 'script' && (
          <div className="con-list">
            {filteredScripts.map((log) => {
              const level = log.level === 'warn' || log.level === 'error' ? log.level : 'log';
              return (
                <div key={log.id} className={`con-log-row is-${level}`}>
                  <span className="con-time">{formatTime(log.time)}</span>
                  <span className={`con-level is-${level}`}>{LEVEL_LABEL[level]}</span>
                  <span className="con-source" title={log.source}>{log.source}</span>
                  <pre className="con-message">{log.text}</pre>
                </div>
              );
            })}
          </div>
        )}

        {activeTotal > 0 && activeFiltered.length > 0 && tab === 'mock' && (
          <div className="con-list">
            {filteredMock.map((log, i) => {
              const routeText = log.scriptError
                ? '脚本错误'
                : log.matched
                  ? `${log.routeName || '已命中'}${log.ruleName ? ` · ${log.ruleName}` : ''}`
                  : '未匹配';
              const routeTone = log.scriptError ? 'error' : log.matched ? 'hit' : 'miss';
              return (
                <div key={log.id || i} className="con-mock-row">
                  <span className="con-time">{formatTime(log.time)}</span>
                  <span className={`con-method method-${methodOf(log)}`}>{methodOf(log)}</span>
                  <span className="con-url" title={log.path}>{log.path}</span>
                  <span
                    className={`con-route is-${routeTone}`}
                    title={log.scriptError || routeText}
                  >
                    {routeText}
                  </span>
                  <ConStatus status={log.status} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
