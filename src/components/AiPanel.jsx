import { useState, useEffect, useRef, useCallback } from 'react';
import { JbIcon } from './Icons.jsx';

/**
 * 应用内实时 AI 分析面板：进页面自动跑一次，也可点「重新分析」。
 * 数据由主进程 ai:analyze 从同一 analyze() 引擎取，流式回传渲染。
 * @param {string} kind 'report'|'endpoints'（全局）或 'endpoint'（单接口）
 * @param {object} filter {days,src,host}
 * @param {string} endpointKey kind='endpoint' 时的接口 key
 * @param {number} refreshToken 父级刷新数据时递增，用于重新触发分析
 */
export default function AiPanel({ kind = 'report', filter, endpointKey, refreshToken = 0 }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const seq = useRef(0);
  const curId = useRef(null);
  const unsub = useRef(null);

  const run = useCallback(async () => {
    if (unsub.current) { unsub.current(); unsub.current = null; }
    const id = 'ai-' + (++seq.current) + '-' + Date.now();
    curId.current = id;
    setErr(''); setText(''); setBusy(true);
    unsub.current = window.api.onAiDelta((p) => { if (p.id === id) setText((t) => t + p.text); });
    try {
      const r = await window.api.aiAnalyze({ id, kind, filter, key: endpointKey });
      if (!r.ok && !r.aborted) setErr(r.error || '分析失败');
    } catch (e) {
      setErr((e && e.message) || String(e));
    } finally {
      if (curId.current === id) {
        setBusy(false);
        if (unsub.current) { unsub.current(); unsub.current = null; }
      }
    }
  }, [kind, endpointKey, JSON.stringify(filter), refreshToken]);

  useEffect(() => {
    run();
    return () => { if (unsub.current) unsub.current(); if (curId.current) window.api.aiAbort(curId.current); };
  }, [run]);

  const stop = () => { if (curId.current) window.api.aiAbort(curId.current); setBusy(false); };
  // “未配置/未启用”属于引导提示，不是运行故障：用中性提示样式，避免整页红色警报
  const isHint = /未配置|未启用|未设置|请先配置/.test(err);
  const status = busy ? '分析中…' : (text && !err ? '已完成' : '');

  return (
    <div className={`ai-panel${busy ? ' is-busy' : ''}${text ? ' has-text' : ''}`}>
      <div className="ai-head">
        <span className="ai-ic" aria-hidden="true"><JbIcon name="magic-wand" size={13} /></span>
        <span className="ai-title">AI 分析{endpointKey ? ' · 当前接口' : ' · 全局'}</span>
        {status && <span className={`ai-state${busy ? ' busy' : ' done'}`}>{status}</span>}
        <span className="ai-spacer" />
        {busy && <button type="button" className="ai-btn" onClick={stop}>停止</button>}
        <button type="button" className="ai-btn ai-btn-run" onClick={run} disabled={busy}>
          <JbIcon name="update" size={11} /> {busy ? '分析中…' : '重新分析'}
        </button>
      </div>
      {err && (
        <div className={`ai-err${isHint ? ' is-hint' : ''}`}>
          <JbIcon name={isHint ? 'info' : 'warning'} size={12} />
          <span>{err}</span>
        </div>
      )}
      {text && <pre className="ai-text">{text}</pre>}
      {!text && busy && <div className="ai-empty">正在请求模型分析…</div>}
      {!text && !busy && !err && (
        <div className="ai-empty">（无返回，检查 设置 → AI 分析 是否已启用并填好 Base URL / API Key）</div>
      )}
    </div>
  );
}
