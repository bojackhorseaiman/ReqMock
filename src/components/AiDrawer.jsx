import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { JbIcon } from './Icons.jsx';
import { splitAiText } from '../utils/aiContext.js';

/**
 * AI 结果抽屉（右侧浮出）：所有 AI 功能共用的展示壳。
 * - 流式显示说明文字（结构化 JSON 块在说明中隐去，单独预览）
 * - 结构化结果预览：默认格式化 JSON，可用 renderResult 自定义
 * - 操作：应用（onApply 且有结果时）/ 复制 / 重试 / 停止 / 关闭
 *
 * @param {object} task  useAiTask() 返回值
 * @param {string} title 标题
 * @param {function} onClose
 * @param {function} [onApply]      (result) => void
 * @param {string}   [applyLabel]   应用按钮文案
 * @param {function} [renderResult] (result) => ReactNode
 * @param {function} [copyText]     (result, prose) => string，自定义「复制」内容
 * @param {string}   [copyLabel]    复制按钮文案
 * @param {ReactNode} [top]         标题下方的固定区域（如提问输入框）
 * @param {ReactNode} [footer]      结果下方的附加区域（如本地执行结果）
 * @param {function}  [onDismiss]   传入后：在抽屉外按下鼠标或按 Esc 时调用（只收起，不清空状态）。
 *                                  带 data-ai-trigger 的元素（打开抽屉的按钮）不算外部，避免收起后又被按钮重新打开。
 */
export default function AiDrawer({ task, title = 'AI 助手', onClose, onApply, applyLabel = '应用', renderResult, copyText, copyLabel = '复制', top, footer, onDismiss }) {
  const [copied, setCopied] = useState(false);
  const rootRef = useRef(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const enableDismiss = !!onDismiss;

  useEffect(() => {
    if (!enableDismiss) return undefined;
    const onDown = (e) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.isConnected) return;
      if (rootRef.current && rootRef.current.contains(t)) return;
      if (t.closest('[data-ai-trigger]')) return;
      // 弹窗 / 右键菜单等浮层里的操作不算点外部
      if (t.closest('.modal-mask, .context-menu, .toast, [role="dialog"], [role="menu"]')) return;
      if (dismissRef.current) dismissRef.current();
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && dismissRef.current) dismissRef.current();
    };
    // 捕获阶段监听：内部有 stopPropagation 的区域（编辑器等）也能收起
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [enableDismiss]);
  const { status, text, result, error } = task;
  const { prose } = splitAiText(text);
  const running = status === 'running';

  const copy = async () => {
    const body = copyText && result ? copyText(result, prose)
      : result ? `${prose}\n\n${JSON.stringify(result, null, 2)}` : prose;
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch (e) { /* 剪贴板不可用时静默 */ }
  };

  return createPortal(
    <motion.aside
      ref={rootRef}
      className="ai-drawer"
      initial={{ x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: 24, opacity: 0 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="ai-drawer-head">
        <JbIcon name="magic-wand" size={15} />
        <span className="ai-drawer-title">{title}</span>
        <span className={`ai-drawer-status ai-st-${status}`}>
          {running ? <><span className="btn-ring" /> 生成中…</>
            : status === 'done' ? '已完成'
              : status === 'error' ? '失败'
                : status === 'stopped' ? '已停止' : ''}
        </span>
        <span className="flex-spacer" />
        <button className="icon-btn" title="关闭" onClick={onClose}><JbIcon name="close" size={14} /></button>
      </div>

      {top && <div className="ai-drawer-top">{top}</div>}

      <div className="ai-drawer-body">
        {error && <div className="ai-drawer-error">{error}</div>}
        {prose
          ? <div className="ai-drawer-prose">{prose}</div>
          : running && <div className="ai-drawer-empty">正在调用模型…</div>}
        {result && (
          <div className="ai-drawer-result">
            <div className="ai-drawer-result-title">结构化结果</div>
            {renderResult ? renderResult(result) : <pre className="ai-drawer-json">{JSON.stringify(result, null, 2)}</pre>}
          </div>
        )}
        {status === 'done' && !result && (
          <div className="ai-drawer-hint">未解析到结构化结果，仅展示文字说明。</div>
        )}
        {footer}
      </div>

      <div className="ai-drawer-foot">
        {running
          ? <button className="btn-secondary" onClick={task.stop}>停止</button>
          : <button className="btn-secondary" onClick={task.retry} disabled={status === 'idle'}>重试</button>}
        <button className="btn-secondary" onClick={copy} disabled={running || (!prose && !result)}>{copied ? '已复制' : copyLabel}</button>
        <span className="flex-spacer" />
        {onApply && <button className="btn-primary" disabled={running || !result} onClick={() => onApply(result)}>{applyLabel}</button>}
      </div>
    </motion.aside>,
    document.body
  );
}
