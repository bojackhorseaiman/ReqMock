import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { transformUrlSelection } from '../utils/toolboxUtil.js';

/**
 * 只读预览选区菜单：对选中的 URL 文本执行 URL Decode / URL Encode，
 * 展示转换结果并支持复制；不修改原始输入或环境变量。
 */
export default function SelectionCodecMenu({ selection, onClose }) {
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const boxRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    setResult(null);
    setCopied(false);
  }, [selection]);

  useEffect(() => {
    if (!selection) return undefined;
    const onDown = (e) => {
      if (boxRef.current && boxRef.current.contains(e.target)) return;
      closeRef.current && closeRef.current();
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        closeRef.current && closeRef.current();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [selection]);

  if (!selection) return null;

  const run = (kind) => {
    const label = kind === 'decode' ? 'URL Decode' : 'URL Encode';
    try {
      const text = transformUrlSelection(selection.text, kind);
      setResult({ label, text, error: '' });
    } catch (e) {
      setResult({ label, text: '', error: e.message || '转换失败' });
    }
    setCopied(false);
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch (e) { /* 剪贴板不可用时仍可手动选择结果文本 */ }
  };

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(selection.x, vw - 330));
  const top = Math.max(8, Math.min(selection.y, vh - 300));

  return createPortal(
    <div
      ref={boxRef}
      className="kv-encode-menu selection-codec-menu"
      style={{ left, top }}
      role="menu"
      aria-label="选区编码操作"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {!result ? (
        <>
          <div className="kv-encode-menu-title">已选 {selection.text.length} 个字符</div>
          <div className="selection-codec-scope">仅处理 API 路径与参数，协议和域名保持原样</div>
          <button type="button" className="kv-encode-menu-item" onClick={() => run('decode')}>URL Decode</button>
          <button type="button" className="kv-encode-menu-item" onClick={() => run('encode')}>URL Encode</button>
          <div className="selection-codec-sep" />
          <button type="button" className="kv-encode-menu-item" onClick={() => copy(selection.text)}>
            {copied ? '已复制选区' : '复制选区'}
          </button>
        </>
      ) : (
        <>
          <div className="selection-codec-head">
            <span>{result.label} 结果</span>
            <button type="button" className="selection-codec-back" onClick={() => { setResult(null); setCopied(false); }}>返回</button>
          </div>
          {result.error ? (
            <div className="selection-codec-error">{result.error}</div>
          ) : (
            <>
              <div className="selection-codec-result">{result.text || '（空）'}</div>
              <button type="button" className="kv-encode-menu-item selection-codec-copy" onClick={() => copy(result.text)}>
                {copied ? '已复制结果' : '复制结果'}
              </button>
            </>
          )}
        </>
      )}
    </div>,
    document.body
  );
}
