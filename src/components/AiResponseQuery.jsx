import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { AnimatePresence } from 'framer-motion';
import { JbIcon } from './Icons.jsx';
import AiDrawer from './AiDrawer.jsx';
import useAiTask from '../hooks/useAiTask.js';
import { fieldPaths, shrinkJson, tryParseJson } from '../utils/aiContext.js';

const EXAMPLES = ['列表一共有多少条', '取出所有 title', '按 vender_id 分组计数', '找出 id 重复的记录'];
const TYPE_LABEL = { array: '数组', object: '对象', number: '数字', string: '字符串', boolean: '布尔', null: '空' };
/** 结果预览最大字符数（完整结果可复制） */
const PREVIEW_MAX = 200000;

/**
 * 只把字段结构 + 少量样例发给模型；完整数据留在本地，由表达式在沙箱里求值。
 */
function buildQueryContext(question, response) {
  const body = response && typeof response.body === 'string' ? response.body : '';
  const json = tryParseJson(body);
  if (json === undefined) return null;
  let sample = shrinkJson(json, { arrayItems: 2 });
  if (JSON.stringify(sample).length > 12000) sample = shrinkJson(json, { arrayItems: 1, maxDepth: 5, strMax: 80 });
  const headers = response.headers || {};
  return {
    question,
    contentType: headers['content-type'] || headers['Content-Type'] || '',
    sizeChars: body.length,
    fields: fieldPaths(json, { limit: 400 }),
    sample
  };
}

/**
 * 响应体工具栏的「AI 查询」：一句话 → 模型生成 data => ... → 本地沙箱对完整响应执行。
 * 表达式可手改后重新执行（不再调用模型），AI 未配置时也能手写表达式使用。
 */
export default function AiResponseQuery({ response }) {
  const task = useAiTask();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [expr, setExpr] = useState('');
  const [res, setRes] = useState(null);
  const [evaluating, setEvaluating] = useState(false);
  const [copied, setCopied] = useState(false);
  const lastResultRef = useRef(null);

  const body = response && typeof response.body === 'string' ? response.body : '';
  const jsonLike = /^\s*[[{]/.test(body.slice(0, 64));

  // 响应变了（重新发送 / 切换标签），旧结果作废
  useEffect(() => { setRes(null); }, [response]);

  const execute = useCallback(async (src) => {
    const e = String(src ?? expr).trim();
    if (!e || !body) return;
    setEvaluating(true);
    try {
      setRes(await window.api.aiEval({ expr: e, body }));
    } catch (err) {
      setRes({ ok: false, error: (err && err.message) || String(err) });
    } finally {
      setEvaluating(false);
    }
  }, [expr, body]);

  // 模型返回表达式后自动在本地执行一次
  useEffect(() => {
    const r = task.result;
    if (task.status !== 'done' || !r || lastResultRef.current === r) return;
    lastResultRef.current = r;
    if (typeof r.expr === 'string' && r.expr.trim()) {
      setExpr(r.expr);
      execute(r.expr);
    }
  }, [task.status, task.result, execute]);

  const ask = () => {
    const q = question.trim();
    if (!q || task.running) return;
    const ctx = buildQueryContext(q, response);
    if (!ctx) { setRes({ ok: false, error: '响应体不是合法 JSON，无法查询' }); return; }
    setRes(null);
    task.run('resp-query', ctx);
  };

  const { preview, complete } = useMemo(() => {
    if (!res || !res.ok || typeof res.json !== 'string') return { preview: '', complete: true };
    let s = res.json;
    if (!res.truncated && s.length < 500000) {
      try { s = JSON.stringify(JSON.parse(s), null, 2); } catch (e) { /* 保持原样 */ }
    }
    const cut = s.length > PREVIEW_MAX;
    return { preview: cut ? s.slice(0, PREVIEW_MAX) : s, complete: !cut && !res.truncated };
  }, [res]);

  const copyResult = async () => {
    if (!res || !res.ok) return;
    try {
      await navigator.clipboard.writeText(complete ? preview : res.json);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch (e) { /* 剪贴板不可用时静默 */ }
  };

  const top = (
    <>
      <form className="aiq-ask" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input
          className="aiq-input"
          autoFocus
          placeholder="用一句话描述要查什么，如：vender_id 为 5 的节目"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          spellCheck={false}
        />
        <button className="btn-primary" type="submit" disabled={!question.trim() || task.running}>
          {task.running ? '生成中…' : '查询'}
        </button>
      </form>
      {!expr && task.status === 'idle' && (
        <div className="aiq-examples">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" className="aiq-chip" onClick={() => setQuestion(x)}>{x}</button>
          ))}
        </div>
      )}
    </>
  );

  const footer = (
    <>
      <div className="aiq-expr-box">
        <div className="aiq-label">表达式 <span>可修改后重新执行，不会再调用模型</span></div>
        <textarea
          className="aiq-expr"
          value={expr}
          spellCheck={false}
          placeholder="data => data.list.filter(x => x.vender_id === 5)"
          onChange={(e) => setExpr(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); execute(); } }}
        />
        <div className="aiq-row">
          <button className="btn-secondary" disabled={!expr.trim() || evaluating} onClick={() => execute()}>
            {evaluating ? '执行中…' : '本地执行'}
          </button>
          <span className="aiq-hint">Ctrl+Enter 执行 · 在本机对完整响应运行，数据不外发</span>
        </div>
      </div>
      {res && (res.ok ? (
        <div className="aiq-result">
          <div className="aiq-result-head">
            <span className="aiq-result-title">结果</span>
            <span className="aiq-badge">{TYPE_LABEL[res.type] || res.type}</span>
            {res.count != null && <span className="aiq-meta">{res.type === 'array' ? `${res.count} 条` : `${res.count} 个键`}</span>}
            <span className="aiq-meta">{res.ms} ms</span>
            <span className="flex-spacer" />
            <button className="btn-text" onClick={copyResult}>{copied ? '已复制' : '复制结果'}</button>
          </div>
          <pre className="aiq-result-body">{preview}</pre>
          {!complete && (
            <div className="aiq-hint aiq-trunc">结果较大（{(res.size / 1024).toFixed(0)} KB），仅预览前 {(PREVIEW_MAX / 1024).toFixed(0)} KB，可缩小表达式范围</div>
          )}
        </div>
      ) : <div className="ai-drawer-error">{res.error}</div>)}
    </>
  );

  return (
    <>
      <button
        className={`icon-btn ai-query-btn${open ? ' on' : ''}`}
        data-ai-trigger
        title={jsonLike ? '用自然语言查询响应（模型只生成表达式，在本地执行）' : '仅支持 JSON 响应'}
        disabled={!jsonLike}
        onClick={() => setOpen((v) => !v)}
      >
        <JbIcon name="magic-wand" size={13} /><span>AI 查询</span>
      </button>
      <AnimatePresence>
        {open && (
          <AiDrawer
            task={task}
            title="AI 查询响应"
            onClose={() => { task.reset(); setOpen(false); }}
            onDismiss={() => setOpen(false)}
            renderResult={(r) => (
              <div className="aiq-plan">返回类型：{TYPE_LABEL[r.returns] || r.returns || '-'}{r.explain ? ` · ${r.explain}` : ''}</div>
            )}
            top={top}
            footer={footer}
          />
        )}
      </AnimatePresence>
    </>
  );
}
