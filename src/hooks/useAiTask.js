import { useState, useRef, useCallback, useEffect } from 'react';

/**
 * 统一管理一次 AI 任务：开始 → 流式拼接 → 结束解析结构化结果 / 停止 / 重试。
 *
 * const ai = useAiTask();
 * ai.run('ping', context, { ai: overrideConfig });
 * ai.status: 'idle' | 'running' | 'done' | 'error' | 'stopped'
 * ai.text   流式累积的完整输出
 * ai.result 结束后解析出的结构化结果（解析失败为 null）
 */
export default function useAiTask() {
  const [status, setStatus] = useState('idle');
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const seqRef = useRef(0);
  const curIdRef = useRef(null);
  const unsubRef = useRef(null);
  const lastArgsRef = useRef(null);

  const detach = () => {
    if (unsubRef.current) { unsubRef.current(); unsubRef.current = null; }
  };

  const run = useCallback(async (kind, context, opts = {}) => {
    detach();
    if (curIdRef.current) window.api.aiAbort(curIdRef.current);
    const id = `ai-${kind}-${++seqRef.current}-${Date.now()}`;
    curIdRef.current = id;
    lastArgsRef.current = [kind, context, opts];
    setStatus('running'); setText(''); setResult(null); setError('');
    unsubRef.current = window.api.onAiDelta((p) => { if (p.id === id) setText((t) => t + p.text); });
    try {
      const r = await window.api.aiTask({ id, kind, context, ai: opts.ai });
      if (curIdRef.current !== id) return r; // 已被新任务取代
      if (r.ok) {
        setText(r.text || '');
        setResult(r.result ?? null);
        setStatus('done');
      } else if (r.aborted) {
        setStatus('stopped');
      } else {
        setError(r.error || 'AI 调用失败');
        setStatus('error');
      }
      return r;
    } catch (e) {
      if (curIdRef.current === id) { setError((e && e.message) || String(e)); setStatus('error'); }
      return { ok: false, error: String(e) };
    } finally {
      if (curIdRef.current === id) { detach(); curIdRef.current = null; }
    }
  }, []);

  const stop = useCallback(() => {
    if (curIdRef.current) window.api.aiAbort(curIdRef.current);
  }, []);

  const retry = useCallback(() => {
    if (lastArgsRef.current) return run(...lastArgsRef.current);
    return null;
  }, [run]);

  const reset = useCallback(() => {
    if (curIdRef.current) window.api.aiAbort(curIdRef.current);
    detach();
    curIdRef.current = null;
    setStatus('idle'); setText(''); setResult(null); setError('');
  }, []);

  // 组件卸载时中止进行中的请求，避免流式回调写入已卸载组件
  useEffect(() => () => {
    if (curIdRef.current) window.api.aiAbort(curIdRef.current);
    detach();
  }, []);

  return { status, text, result, error, running: status === 'running', run, stop, retry, reset };
}
