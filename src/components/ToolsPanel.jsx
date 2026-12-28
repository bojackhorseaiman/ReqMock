import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  b64Encode, b64Decode, urlEncode, urlDecode,
  jsonEscape, jsonUnescape, unicodeEscape, unicodeUnescape,
  tsToDate, dateToTs, formatDate, genUuids
} from '../utils/toolboxUtil.js';
import { diffLines, diffStats, similarity, alignSideBySide } from '../utils/diffUtil.js';
import { diffRequests, describeChange, changeLabel, shortenValue } from '../utils/requestDelta.js';
import { diffJson, parseSnapJson, fmtDiffValue } from '../utils/responseDiff.js';
import AiPanel from './AiPanel.jsx';
import AiDiffExplain from './AiDiffExplain.jsx';
import { JbIcon } from './Icons.jsx';

/** 工具清单：侧栏工具箱展示，每个工具在主区以独立标签页打开 */
export const TOOLS = [
  { key: 'metrics', label: '请求总览', icon: 'activity', desc: '全部请求埋点的统计与 AI 分析' },
  { key: 'analysis', label: '接口总览', icon: 'compare', desc: '按接口聚合：时间轴、参数变动、响应差异与 AI 分析' }
];

const REPORT_THEME_MAP = [
  ['--bg', '--bg'],
  ['--bg2', '--bg-panel'],
  ['--bg3', '--bg-elevated'],
  ['--bg4', '--bg-hover'],
  ['--line', '--border'],
  ['--line-soft', '--glass-line'],
  ['--fg', '--text'],
  ['--fg2', '--text-dim'],
  ['--ac', '--accent'],
  ['--ok', '--green'],
  ['--err', '--red'],
  ['--warn', '--orange'],
  ['--mono', '--font-mono']
];

/** 将当前应用主题注入 iframe 报告，使其跟随明暗主题与强调色 */
async function buildThemedReportDoc(html) {
  if (!html) return '';
  let upgraded = html;
  try {
    // 按需加载：升级器只在打开「请求总览」时需要，不污染首屏包
    const mod = await import('../utils/reportUpgrade.js');
    upgraded = mod.upgradeReportMarkup(html) || html;
  } catch (e) { /* 升级失败时退回主进程生成的原始报告 */ }
  let cs;
  try { cs = getComputedStyle(document.documentElement); } catch (e) { return upgraded; }
  const decls = REPORT_THEME_MAP.map(([reportVar, appVar]) => {
    const v = cs.getPropertyValue(appVar).trim();
    return v ? `${reportVar}:${v}` : '';
  }).filter(Boolean);
  if (!decls.length) return upgraded;
  const style = `<style id="host-theme">:root{${decls.join(';')}}</style>`;
  return upgraded.includes('</head>') ? upgraded.replace('</head>', `${style}</head>`) : style + upgraded;
}

function fmtClock(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (isNaN(d)) return '';
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

/** 接口 key「GET /api/x」→ 方法 + 路径（用于表格与钻取标题） */
function splitEndpointKey(key) {
  const m = String(key || '').match(/^([A-Za-z]+)\s+(.*)$/);
  if (m) return { method: m[1].toUpperCase(), path: m[2] };
  return { method: '', path: String(key || '') };
}

const CODECS = [
  { key: 'base64', label: 'Base64', enc: b64Encode, dec: b64Decode },
  { key: 'url', label: 'URL', enc: urlEncode, dec: urlDecode },
  { key: 'json', label: 'JSON 转义', enc: jsonEscape, dec: jsonUnescape },
  { key: 'unicode', label: 'Unicode', enc: unicodeEscape, dec: unicodeUnescape }
];

function CodecTool() {
  const [codec, setCodec] = useState('base64');
  const [input, setInput] = useState('');
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');

  const run = (mode) => {
    const c = CODECS.find((x) => x.key === codec);
    try {
      setOutput(mode === 'enc' ? c.enc(input) : c.dec(input));
      setError('');
    } catch (e) {
      setError(e.message || '转换失败');
      setOutput('');
    }
  };

  return (
    <div className="tool-section">
      <div className="tool-row">
        <select className="body-type-select" value={codec} onChange={(e) => setCodec(e.target.value)}>
          {CODECS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </select>
        <button className="btn-secondary" onClick={() => run('enc')}>编码 ↓</button>
        <button className="btn-secondary" onClick={() => run('dec')}>解码 ↓</button>
        <button className="btn-secondary" onClick={() => { setInput(output); setOutput(''); }} disabled={!output}>
          结果作为输入 ↑
        </button>
      </div>
      <textarea
        className="tool-textarea"
        placeholder="输入文本..."
        value={input}
        onChange={(e) => setInput(e.target.value)}
      />
      {error && <div className="script-error">{error}</div>}
      <textarea className="tool-textarea" placeholder="输出结果" value={output} readOnly />
      <div className="tool-row">
        <button
          className="btn-secondary"
          disabled={!output}
          onClick={() => navigator.clipboard.writeText(output)}
        >
          复制结果
        </button>
      </div>
    </div>
  );
}

function TimestampTool() {
  const [ts, setTs] = useState(String(Date.now()));
  const [dateStr, setDateStr] = useState(formatDate(new Date()));
  const [tsResult, setTsResult] = useState('');
  const [dateResult, setDateResult] = useState('');
  const [now, setNow] = useState(Date.now());

  return (
    <div className="tool-section">
      <div className="tool-block">
        <div className="tool-block-title">当前时间戳</div>
        <div className="tool-row">
          <code className="tool-code">{now}</code>
          <code className="tool-code">{Math.floor(now / 1000)}（秒）</code>
          <button className="btn-secondary" onClick={() => setNow(Date.now())}>刷新</button>
          <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(String(now))}>复制毫秒</button>
        </div>
      </div>
      <div className="tool-block">
        <div className="tool-block-title">时间戳 → 日期</div>
        <div className="tool-row">
          <input className="url-input tool-input" value={ts} onChange={(e) => setTs(e.target.value)} placeholder="支持秒 / 毫秒" />
          <button
            className="btn-secondary"
            onClick={() => {
              try {
                const r = tsToDate(ts.trim());
                setTsResult(`${r.date}（按${r.unit}解析）`);
              } catch (e) {
                setTsResult(e.message);
              }
            }}
          >
            转换
          </button>
          {tsResult && <code className="tool-code">{tsResult}</code>}
        </div>
      </div>
      <div className="tool-block">
        <div className="tool-block-title">日期 → 时间戳</div>
        <div className="tool-row">
          <input className="url-input tool-input" value={dateStr} onChange={(e) => setDateStr(e.target.value)} placeholder="如 2026-07-29 12:00:00" />
          <button
            className="btn-secondary"
            onClick={() => {
              try {
                const r = dateToTs(dateStr.trim());
                setDateResult(`${r.millis} 毫秒 / ${r.seconds} 秒`);
              } catch (e) {
                setDateResult(e.message);
              }
            }}
          >
            转换
          </button>
          {dateResult && <code className="tool-code">{dateResult}</code>}
        </div>
      </div>
    </div>
  );
}

function UuidTool() {
  const [count, setCount] = useState(5);
  const [upper, setUpper] = useState(false);
  const [noDash, setNoDash] = useState(false);
  const [list, setList] = useState(() => genUuids(5));

  const display = list.map((u) => {
    let s = noDash ? u.replaceAll('-', '') : u;
    return upper ? s.toUpperCase() : s;
  });

  return (
    <div className="tool-section">
      <div className="tool-row">
        <label className="inline-label">数量
          <input
            type="number" min="1" max="100" className="url-input tool-num"
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
          />
        </label>
        <label className="inline-label">
          <input type="checkbox" checked={upper} onChange={(e) => setUpper(e.target.checked)} /> 大写
        </label>
        <label className="inline-label">
          <input type="checkbox" checked={noDash} onChange={(e) => setNoDash(e.target.checked)} /> 无连字符
        </label>
        <button className="btn-primary" onClick={() => setList(genUuids(count))}>生成</button>
        <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(display.join('\n'))}>复制全部</button>
      </div>
      <textarea className="tool-textarea uuid-output" readOnly value={display.join('\n')} />
    </div>
  );
}

function DiffTool({ prefill } = {}) {
  const [left, setLeft] = useState(() => (prefill && prefill.left) || '');
  const [right, setRight] = useState(() => (prefill && prefill.right) || '');
  // 两侧来源说明（「同接口 → 对比」预填时有值，手动粘贴时为空）
  const [labels, setLabels] = useState(() => (prefill ? { left: prefill.leftLabel, right: prefill.rightLabel } : null));
  const [view, setView] = useState('split'); // 'split' | 'unified'
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [fmtJson, setFmtJson] = useState(() => !!(prefill && prefill.fmtJson));
  const prefillSeqRef = useRef(prefill ? prefill.seq : null);
  // 标签页已打开时再次「对比」：按序号覆盖为新内容
  useEffect(() => {
    if (!prefill || prefill.seq === prefillSeqRef.current) return;
    prefillSeqRef.current = prefill.seq;
    setLeft(prefill.left || '');
    setRight(prefill.right || '');
    setLabels({ left: prefill.leftLabel, right: prefill.rightLabel });
    if (prefill.fmtJson) setFmtJson(true);
  }, [prefill]);
  const [collapsed, setCollapsed] = useState(true); // 折叠连续相同行
  const leftPaneRef = useRef(null);
  const rightPaneRef = useRef(null);
  const syncingRef = useRef(false);

  // JSON 格式化
  const formatIfJson = useCallback((text) => {
    if (!fmtJson) return text;
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch (e) { return text; }
  }, [fmtJson]);

  const leftText = useMemo(() => formatIfJson(left), [left, fmtJson]);
  const rightText = useMemo(() => formatIfJson(right), [right, fmtJson]);

  // 实时对比（debounce）
  const diff = useMemo(() => {
    if (!leftText && !rightText) return null;
    return diffLines(leftText, rightText, { ignoreWhitespace: ignoreWs });
  }, [leftText, rightText, ignoreWs]);

  const stats = useMemo(() => diff ? diffStats(diff) : null, [diff]);
  const sim = useMemo(() => diff ? similarity(diff) : null, [diff]);
  const aligned = useMemo(() => diff ? alignSideBySide(diff) : [], [diff]);

  // 同步滚动
  const handleScroll = (source) => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    const other = source === 'left' ? rightPaneRef.current : leftPaneRef.current;
    const src = source === 'left' ? leftPaneRef.current : rightPaneRef.current;
    if (other && src) { other.scrollTop = src.scrollTop; }
    requestAnimationFrame(() => { syncingRef.current = false; });
  };

  // 折叠逻辑：连续 same 行超过 3 行时折叠中间部分
  const buildRows = (rows) => {
    if (!collapsed) return rows.map((r, i) => ({ ...r, _idx: i }));
    const result = [];
    let sameRun = [];
    const flush = () => {
      if (sameRun.length <= 6) {
        sameRun.forEach((r) => result.push(r));
      } else {
        result.push(sameRun[0], sameRun[1], sameRun[2]);
        result.push({ _fold: true, count: sameRun.length - 6 });
        result.push(sameRun[sameRun.length - 3], sameRun[sameRun.length - 2], sameRun[sameRun.length - 1]);
      }
      sameRun = [];
    };
    for (let i = 0; i < rows.length; i++) {
      const r = { ...rows[i], _idx: i };
      if (r.left && r.left.type === 'same') { sameRun.push(r); }
      else { if (sameRun.length) flush(); result.push(r); }
    }
    if (sameRun.length) flush();
    return result;
  };

  const displayRows = useMemo(() => buildRows(aligned), [aligned, collapsed]);

  /** 渲染字符级高亮 */
  const renderChars = (chars, side) => {
    if (!chars) return null;
    return chars.map((c, i) => {
      if (c.type === 'same') return <span key={i}>{c.text}</span>;
      if (side === 'left' && c.type === 'del') return <span key={i} className="diff-char-del">{c.text}</span>;
      if (side === 'right' && c.type === 'add') return <span key={i} className="diff-char-add">{c.text}</span>;
      return null;
    });
  };

  return (
    <div className="tool-section diff-tool">
      {/* 工具栏 */}
      <div className="diff-toolbar">
        <div className="diff-toolbar-left">
          <button className={`seg-btn ${view === 'split' ? 'active' : ''}`} onClick={() => setView('split')}>分栏视图</button>
          <button className={`seg-btn ${view === 'unified' ? 'active' : ''}`} onClick={() => setView('unified')}>统一视图</button>
        </div>
        <div className="diff-toolbar-right">
          <AiDiffExplain
            left={left}
            right={right}
            leftLabel={(labels && labels.left) || '左侧（原始/旧）'}
            rightLabel={(labels && labels.right) || '右侧（对比/新）'}
            disabled={!left.trim() || !right.trim() || (stats && stats.added === 0 && stats.removed === 0)}
          />
          <label className="inline-label"><input type="checkbox" checked={ignoreWs} onChange={(e) => setIgnoreWs(e.target.checked)} />忽略空白</label>
          <label className="inline-label"><input type="checkbox" checked={fmtJson} onChange={(e) => setFmtJson(e.target.checked)} />格式化 JSON</label>
          <label className="inline-label"><input type="checkbox" checked={collapsed} onChange={(e) => setCollapsed(e.target.checked)} />折叠相同行</label>
          <button className="btn-secondary" title="交换左右" onClick={() => { const t = left; setLeft(right); setRight(t); if (labels) setLabels({ left: labels.right, right: labels.left }); }}>⇄ 交换</button>
          <button className="btn-secondary" onClick={() => { setLeft(''); setRight(''); setLabels(null); }}>清除</button>
        </div>
      </div>

      {labels && (
        <div className="diff-labels">
          <span title={labels.left}>左：{labels.left}</span>
          <span title={labels.right}>右：{labels.right}</span>
        </div>
      )}

      {/* 输入区 */}
      <div className="diff-inputs">
        <textarea
          className="tool-textarea"
          placeholder="原始文本（左）"
          value={left}
          onChange={(e) => setLeft(e.target.value)}
          spellCheck={false}
        />
        <textarea
          className="tool-textarea"
          placeholder="对比文本（右）"
          value={right}
          onChange={(e) => setRight(e.target.value)}
          spellCheck={false}
        />
      </div>

      {/* 统计栏 */}
      {stats && (diff && diff.length > 0) && (
        <div className="diff-stats-bar">
          <span className="diff-stat-add">+{stats.added}</span>
          <span className="diff-stat-del">−{stats.removed}</span>
          <span className="diff-stat-mod">~{Math.min(stats.added, stats.removed)} 修改</span>
          <span className="diff-stat-sim">相似度: {sim}%</span>
          {stats.added === 0 && stats.removed === 0 && <span className="diff-stat-ok">✓ 完全一致</span>}
        </div>
      )}

      {/* 分栏视图 */}
      {diff && view === 'split' && (
        <div className="diff-split">
          <div className="diff-pane diff-pane-left" ref={leftPaneRef} onScroll={() => handleScroll('left')}>
            {displayRows.map((row, i) => row._fold ? (
              <div key={`fold-${i}`} className="diff-fold-line" onClick={() => setCollapsed(false)}>⋯ {row.count} 行相同</div>
            ) : (
              <div key={i} className={`diff-row diff-row-${row.left.type}`}>
                <span className="diff-linenum">{row.left.lineNo ?? ''}</span>
                <span className="diff-text">
                  {row.left.chars ? renderChars(row.left.chars, 'left') : (row.left.text || '\u00A0')}
                </span>
              </div>
            ))}
          </div>
          <div className="diff-pane diff-pane-right" ref={rightPaneRef} onScroll={() => handleScroll('right')}>
            {displayRows.map((row, i) => row._fold ? (
              <div key={`fold-${i}`} className="diff-fold-line" onClick={() => setCollapsed(false)}>⋯ {row.count} 行相同</div>
            ) : (
              <div key={i} className={`diff-row diff-row-${row.right.type}`}>
                <span className="diff-linenum">{row.right.lineNo ?? ''}</span>
                <span className="diff-text">
                  {row.right.chars ? renderChars(row.right.chars, 'right') : (row.right.text || '\u00A0')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 统一视图 */}
      {diff && view === 'unified' && (
        <div className="diff-unified">
          {diff.length === 0 || diff.every((l) => l.type === 'same') ? (
            <div className="empty-hint">两段文本完全一致</div>
          ) : diff.map((l, i) => (
            <div key={i} className={`diff-line diff-line-${l.type}`}>
              <span className="diff-sign">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>
              <span className="diff-text">{l.text || '\u00A0'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 流量报告：聚合 GUI / Runner / skill 埋点，生成 HTML 报告并内嵌在本页 iframe 展示 */
function MetricsTool() {
  const [busy, setBusy] = useState(false);
  const [html, setHtml] = useState('');
  const [info, setInfo] = useState({ total: 0, at: 0 });
  const [err, setErr] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [themeRev, setThemeRev] = useState(0);
  const [doc, setDoc] = useState('');

  // 主题切换时重新注入报告主题（仅外观更新，不重新读取数据）
  useEffect(() => {
    const obs = new MutationObserver(() => setThemeRev((v) => v + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-gpu'] });
    return () => obs.disconnect();
  }, []);

  const load = async () => {
    setBusy(true); setErr('');
    try {
      const r = await window.api.openMetricsReport();
      if (r.ok) {
        setHtml(r.html);
        setInfo({ total: r.total || 0, at: Date.now() });
      } else {
        setErr(r.error || '生成失败');
      }
    } catch (e) {
      setErr('生成失败: ' + (e.message || e));
    } finally { setBusy(false); }
  };
  useEffect(() => { load(); }, []);

  const reload = () => { setRefreshKey((v) => v + 1); load(); };

  // 报告内容升级 + 主题注入（升级器按需加载，避免进入首屏包）
  useEffect(() => {
    let alive = true;
    if (!html) { setDoc(''); return () => { alive = false; }; }
    buildThemedReportDoc(html)
      .then((d) => { if (alive) setDoc(d); })
      .catch(() => { if (alive) setDoc(html); });
    return () => { alive = false; };
  }, [html, themeRev]);

  return (
    <div className="metrics-tool">
      <div className="metrics-toolbar">
        <div className="metrics-meta">
          <span className="metrics-pill"><JbIcon name="activity" size={11} /> 交互报告</span>
          <span className="metrics-count">{info.total ? `${info.total} 条记录` : '暂无数据'}</span>
          {info.at > 0 && (
            <span className="metrics-gen" title={new Date(info.at).toLocaleString('zh-CN')}>生成于 {fmtClock(info.at)}</span>
          )}
          <span className="metrics-note" title="汇总 GUI 单发 / Runner 批量 / 千问办公 skill 调用的全部埋点，旧历史记录并入统计">
            汇总 GUI 单发 / Runner 批量 / 千问办公 skill 调用 · 旧历史记录并入统计
          </span>
        </div>
        <button type="button" className="btn-secondary metrics-refresh" onClick={reload} disabled={busy}>
          <JbIcon name="update" size={13} /> {busy ? '生成中…' : '刷新报告'}
        </button>
      </div>

      <AiPanel kind="report" refreshToken={refreshKey} />

      {err && (
        <div className="metrics-alert" role="status">
          <JbIcon name="warning" size={13} />
          <span>{err}</span>
          {html && <span className="metrics-alert-extra">已保留上一次生成的报告</span>}
        </div>
      )}

      {html ? (
        <iframe className="metrics-frame" title="ReqMock 请求总览报告" srcDoc={doc || html} />
      ) : busy ? (
        <div className="metrics-state">
          <span className="metrics-spinner" aria-hidden="true" />
          <b>正在生成交互报告…</b>
          <span>聚合埋点、旧历史与多视图统计</span>
        </div>
      ) : !err ? (
        <div className="metrics-state"><b>暂无报告</b></div>
      ) : null}
    </div>
  );
}

/** 参数级 diff（两组 [{k,v}] → 变动列表），与 analyze 输出的 run.params 同构 */
function paramChanges(pa, pb) {
  const A = {}, B = {};
  (pa || []).forEach((x) => { A[x.k] = x.v; });
  (pb || []).forEach((x) => { B[x.k] = x.v; });
  const keys = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort();
  const out = [];
  for (const k of keys) {
    if (!(k in A)) out.push({ t: 'add', k, to: B[k] });
    else if (!(k in B)) out.push({ t: 'del', k, from: A[k] });
    else if (String(A[k]) !== String(B[k])) out.push({ t: 'mod', k, from: A[k], to: B[k] });
  }
  return out;
}

/**
 * 接口总览：基于主进程 analyze() 的聚合结果，提供多维筛选、KPI、
 * 自动结论、AI 分析与可钻取的接口榜单。
 */
function AnalysisTool() {
  const [filter, setFilter] = useState({ days: 0, src: 'all', host: 'all' });
  const [data, setData] = useState(null);
  const [drill, setDrill] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const drillRef = useRef(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    window.api.analyzeMetrics(filter).then((d) => {
      if (!alive) return;
      setData(d);
      setLoading(false);
    }).catch((e) => {
      if (!alive) return;
      setError((e && e.message) || String(e));
      setLoading(false);
    });
    return () => { alive = false; };
  }, [filter, refreshKey]);

  useEffect(() => {
    if (drill && drillRef.current) drillRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [drill]);

  useEffect(() => { setDrill(null); }, [filter]);

  const fmtT = (t) => {
    const d = new Date(t);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    return d.toDateString() === new Date().toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  };

  if (!data) {
    return (
      <div className="analytics-page">
        {error ? (
          <div className="analytics-state error" role="alert">
            <span className="analytics-state-ic"><JbIcon name="warning" size={18} /></span>
            <b>分析失败</b>
            <span>{error}</span>
            <button type="button" className="btn-secondary" onClick={() => setRefreshKey((v) => v + 1)}>重试</button>
          </div>
        ) : (
          <div className="analytics-state">
            <span className="analytics-spinner" aria-hidden="true" />
            <b>正在聚合埋点数据…</b>
            <span>从请求历史、Runner 与千问办公 skill 埋点中计算</span>
          </div>
        )}
      </div>
    );
  }

  const { summary, insights, endpoints, heat } = data;
  const srcs = ['all', ...Object.keys(summary.bySrc || {})];
  const hosts = ['all', ...heat.map((h) => h.host)];
  const failRatePct = (summary.failRate * 100).toFixed(1);
  const failRateTone = summary.failRate > 0.3 ? 'red' : summary.failRate > 0.1 ? 'orange' : 'green';

  const kpis = [
    { key: 'total', label: '总请求', value: summary.total, icon: 'data', tone: 'blue' },
    {
      key: 'okfail', label: '成功 / 失败', tone: 'green', icon: 'checkmark',
      valueNode: (
        <>
          <span className="kpi-ok">{summary.ok}</span>
          <span className="kpi-sep">/</span>
          <span className={summary.fail ? 'kpi-fail' : 'kpi-ok'}>{summary.fail}</span>
        </>
      )
    },
    { key: 'failRate', label: '失败率', value: `${failRatePct}%`, icon: 'warning', tone: failRateTone, valueTone: failRateTone, alert: summary.failRate > 0.3 },
    { key: 'avg', label: '平均耗时', value: `${summary.avg}ms`, icon: 'time', tone: 'cyan' },
    { key: 'p95', label: 'P95 耗时', value: `${summary.p95}ms`, icon: 'activity', tone: 'orange' },
    { key: 'endpoints', label: '接口数', value: summary.endpoints, icon: 'parameters', tone: 'purple' }
  ];

  const drillEp = drill ? endpoints.find((e) => e.key === drill) : null;

  let drillBody = null;
  if (drillEp) {
    const runs = drillEp.runs || [];
    let ja = null, jb = null;
    if (runs.length >= 2) { try { ja = JSON.parse(runs[1].respBody); } catch {} try { jb = JSON.parse(runs[0].respBody); } catch {} }
    const ds = (ja && jb) ? diffJson(ja, jb) : null;
    drillBody = (
      <div className="tool-section analytics-drill-body">
        <div className="tool-section-head drill-section-head">发送时间轴（{runs.length} 次，新→旧）</div>
        <div className="drill-timeline">
          {runs.map((r, i) => {
            const prev = runs[i + 1] || null;
            const ch = prev ? paramChanges(prev.params, r.params) : [];
            const bad = !r.ok;
            return (
              <div key={r.ts + '-' + i} className="editor-history-row drill-run">
                <div className="editor-history-main" style={{ flexWrap: 'wrap', rowGap: 2 }}>
                  <span className="editor-history-idx">{runs.length - i}</span>
                  <span className="editor-history-time">{fmtT(r.ts)}</span>
                  <span className={`status-tag ${bad ? 'status-bad' : 'status-good'}`}>{r.status || 'ERR'}</span>
                  <span className="editor-history-ms">{r.timeMs}ms</span>
                  <span className="chip-src">{r.src}</span>
                  {r.err && <span className="eh-to" style={{ color: 'var(--red)' }}>{r.err}</span>}
                  <span className="editor-history-delta">
                    {!prev && <span className="editor-history-origin">最早记录</span>}
                    {prev && ch.length === 0 && <span className="editor-history-none">无参数改动</span>}
                    {prev && ch.slice(0, 4).map((c) => (
                      <span key={c.k} className="editor-history-change">
                        <span className="eh-k">{c.k}</span>{' '}
                        {c.t === 'mod' ? <><span className="eh-from">{fmtDiffValue(c.from, 20)}</span><span className="editor-history-arrow">→</span><span className="eh-to">{fmtDiffValue(c.to, 20)}</span></>
                          : c.t === 'add' ? <span className="eh-to">+{fmtDiffValue(c.to, 20)}</span>
                          : <span className="eh-from">-{fmtDiffValue(c.from, 20)}</span>}
                      </span>
                    ))}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="tool-section-head drill-section-head">最近两次响应差异</div>
        {ds === null ? <div className="drill-empty">快照不足（需 2 次 JSON 响应）</div>
          : ds.length === 0 ? <div className="analytics-good"><JbIcon name="checkmark" size={14} /> 响应完全一致（已滤 signatureServer/traceSign）</div>
          : (
            <div className="editor-history-changes drill-diff">
              {ds.slice(0, 50).map(([p, va, vb]) => (
                <React.Fragment key={p}>
                  <div className="eh-line del"><span className="eh-sign">−</span><span className="eh-name">{p}</span><span>{fmtDiffValue(va)}</span></div>
                  <div className="eh-line add"><span className="eh-sign">+</span><span className="eh-name">{p}</span><span>{fmtDiffValue(vb)}</span></div>
                </React.Fragment>
              ))}
              {ds.length > 50 && <div className="eh-line"><span className="eh-sign">…</span><span className="eh-name">其余 {ds.length - 50} 处略</span></div>}
            </div>
          )}
        <AiPanel kind="endpoint" endpointKey={drillEp.key} filter={filter} refreshToken={refreshKey} />
      </div>
    );
  }

  return (
    <div className="analytics-page">
      <div className="analytics-filters">
        <div className="analytics-filter">
          <span className="analytics-filter-label">时间范围</span>
          <div className="analytics-seg" role="group" aria-label="时间范围">
            {[[0, '全部'], [1, '近1天'], [7, '近7天'], [30, '近30天']].map(([d, l]) => (
              <button key={d} type="button" className={filter.days === d ? 'on' : ''} aria-pressed={filter.days === d} onClick={() => setFilter((f) => ({ ...f, days: d }))}>{l}</button>
            ))}
          </div>
        </div>
        <label className="analytics-filter">
          <span className="analytics-filter-label">来源</span>
          <select className="analytics-select" value={filter.src} onChange={(e) => setFilter((f) => ({ ...f, src: e.target.value }))}>
            {srcs.map((s) => <option key={s} value={s}>{s === 'all' ? '全部来源' : s}</option>)}
          </select>
        </label>
        <label className="analytics-filter">
          <span className="analytics-filter-label">域名</span>
          <select className="analytics-select" value={filter.host} onChange={(e) => setFilter((f) => ({ ...f, host: e.target.value }))}>
            {hosts.map((h) => <option key={h} value={h}>{h === 'all' ? '全部域名' : h}</option>)}
          </select>
        </label>
        <span className="analytics-filters-spacer" />
        {loading && <span className="analytics-loading"><span className="analytics-spinner sm" aria-hidden="true" /> 分析中…</span>}
        <button type="button" className="analytics-refresh" onClick={() => setRefreshKey((v) => v + 1)} disabled={loading} title="重新读取埋点并分析">
          <JbIcon name="update" size={12} /> 刷新
        </button>
      </div>

      {error && (
        <div className="analytics-alert" role="status">
          <JbIcon name="warning" size={13} /><span>{error}</span>
        </div>
      )}

      <div className="analytics-kpis">
        {kpis.map((k) => (
          <div key={k.key} className={`analytics-kpi${k.alert ? ' is-alert' : ''}`}>
            <span className={`analytics-kpi-ic palette-tint-${k.tone}`} aria-hidden="true"><JbIcon name={k.icon} size={14} /></span>
            <div className="analytics-kpi-body">
              <span className="analytics-kpi-label">{k.label}</span>
              <span className={`analytics-kpi-val${k.valueTone ? ` tone-${k.valueTone}` : ''}`}>{k.valueNode || k.value}</span>
            </div>
          </div>
        ))}
      </div>

      <section className="analytics-panel">
        <div className="analytics-panel-head">
          <span className="analytics-panel-ic palette-tint-orange" aria-hidden="true"><JbIcon name="quick-guide" size={14} /></span>
          <div className="analytics-panel-copy">
            <h2>自动结论</h2>
            <p>根据当前筛选范围自动归纳异常与风险</p>
          </div>
          <span className="analytics-count" title="自动结论数量">{insights.length}</span>
        </div>
        {insights.length === 0 ? (
          <div className="analytics-good"><JbIcon name="checkmark" size={14} /> 未发现明显异常，当前范围整体平稳</div>
        ) : (
          <div className="analytics-insights">
            {insights.map((it, i) => (
              <div key={i} className={`analytics-insight sev-${it.sev || 'info'}`}>
                <span className="analytics-insight-ic" aria-hidden="true">{it.icon || '•'}</span>
                <div className="analytics-insight-body">
                  <div className="analytics-insight-title">{it.title}</div>
                  <div className="analytics-insight-detail">{it.detail}</div>
                </div>
                {it.key && (
                  <button type="button" className="analytics-evidence" onClick={() => setDrill(it.key)}>
                    查看证据 <JbIcon name="chevron-right" size={10} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <AiPanel kind="endpoints" filter={filter} refreshToken={refreshKey} />

      <section className="analytics-panel analytics-endpoints">
        <div className="analytics-panel-head">
          <span className="analytics-panel-ic palette-tint-purple" aria-hidden="true"><JbIcon name="parameters" size={14} /></span>
          <div className="analytics-panel-copy">
            <h2>接口榜单</h2>
            <p>点击任意行查看时间轴、参数变动与响应差异</p>
          </div>
          <span className="analytics-count" title="接口数量">{endpoints.length}</span>
        </div>
        {endpoints.length === 0 ? (
          <div className="analytics-empty">当前筛选下没有接口数据</div>
        ) : (
          <div className="analytics-table-wrap">
            <table className="analytics-table">
              <thead>
                <tr>
                  <th>接口</th>
                  <th className="num">次数</th>
                  <th className="num">失败</th>
                  <th className="num">失败率</th>
                  <th className="num">平均</th>
                  <th className="num">P95</th>
                </tr>
              </thead>
              <tbody>
                {endpoints.map((e) => {
                  const { method, path } = splitEndpointKey(e.key);
                  const fr = Math.round(e.failRate * 100);
                  return (
                    <tr
                      key={e.key}
                      className={drill === e.key ? 'sel' : ''}
                      onClick={() => setDrill(e.key)}
                      title={`${e.key}\n点击查看时间轴、参数变动与响应差异`}
                    >
                      <td>
                        <div className="analytics-endpoint">
                          {method && <span className={`analytics-method method-${method}`}>{method}</span>}
                          <span className="analytics-path"><span>{path}</span></span>
                        </div>
                      </td>
                      <td className="num mono">{e.count}</td>
                      <td className="num"><span className={e.fail ? 'analytics-bad' : 'analytics-zero'}>{e.fail}</span></td>
                      <td className="num"><span className={fr > 30 ? 'analytics-rate bad' : fr > 0 ? 'analytics-rate warn' : 'analytics-rate'}>{fr}%</span></td>
                      <td className="num mono">{e.avg}ms</td>
                      <td className="num mono">{e.p95}ms</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {drillBody && drillEp && (
        <section className="analytics-panel analytics-drill" ref={drillRef}>
          <div className="analytics-panel-head">
            <span className="analytics-panel-ic palette-tint-orange" aria-hidden="true"><JbIcon name="activity" size={14} /></span>
            <div className="analytics-panel-copy">
              <h2>证据与钻取</h2>
              <p className="analytics-drill-key" title={drillEp.key}>{drillEp.key}</p>
            </div>
            <button type="button" className="analytics-close" title="关闭证据" aria-label="关闭证据" onClick={() => setDrill(null)}>
              <JbIcon name="close" size={12} />
            </button>
          </div>
          {drillBody}
        </section>
      )}
    </div>
  );
}

/** 单个工具面板：作为主区标签页内容渲染 */
export default function ToolsPanel({ tool, history, collections, diffPrefill }) {
  const meta = TOOLS.find((t) => t.key === tool) || TOOLS[0];
  return (
    <div className={`tools-panel tools-${meta.key}`}>
      <div className="page-header">
        <span className="page-header-icon"><JbIcon name={meta.icon} size={17} /></span>
        <div className="page-header-copy">
          <span className="page-header-title">{meta.label}</span>
          <span className="page-header-desc">{meta.desc}</span>
        </div>
      </div>
      <div className={`tools-body${meta.key === 'metrics' ? ' tools-body-fill' : ''}`}>
        {meta.key === 'codec' && <CodecTool />}
        {meta.key === 'timestamp' && <TimestampTool />}
        {meta.key === 'uuid' && <UuidTool />}
        {meta.key === 'diff' && <DiffTool prefill={diffPrefill} />}
        {meta.key === 'metrics' && <MetricsTool />}
        {meta.key === 'analysis' && <AnalysisTool history={history} collections={collections} />}
      </div>
    </div>
  );
}
