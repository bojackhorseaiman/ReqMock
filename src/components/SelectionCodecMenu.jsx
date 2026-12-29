import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { transformUrlSelection } from '../utils/toolboxUtil.js';

/**
 * 选区菜单：
 * - 可编辑输入框（传入 onEdit）：提供剪切 / 复制 / 粘贴 / 删除 / 全选等原生编辑动作，
 *   以及只读的 URL Decode / URL Encode 预览；
 * - 只读预览区（不传 onEdit）：仅提供 URL 编解码与复制选区。
 */
export default function SelectionCodecMenu({ selection, onClose, onEdit }) {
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

  /**
   * 可编辑输入框：先恢复输入框焦点与选区，再执行原生编辑命令。
   * 自定义菜单会替代系统右键菜单，若只保留编解码会让用户找不到剪切 / 粘贴 / 删除。
   */
  const runEdit = (command) => {
    const target = selection && selection.target;
    if (target && target.isConnected) {
      target.focus({ preventScroll: true });
      if (typeof selection.start === 'number' && typeof target.setSelectionRange === 'function') {
        target.setSelectionRange(selection.start, selection.end);
      }
    }
    if (onEdit) onEdit(command);
    if (onClose) onClose();
  };

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(selection.x, vw - 330));
  const top = Math.max(8, Math.min(selection.y, vh - (onEdit ? 380 : 300)));
  const editItem = (command, label, shortcut) => (
    <button
      type="button"
      role="menuitem"
      className="kv-encode-menu-item"
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => runEdit(command)}
    >
      <span>{label}</span>
      <span className="selection-codec-kbd">{shortcut}</span>
    </button>
  );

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
          {onEdit && (
            <>
              {editItem('cut', '剪切', 'Ctrl+X')}
              {editItem('copy', '复制', 'Ctrl+C')}
              {editItem('paste', '粘贴', 'Ctrl+V')}
              {editItem('delete', '删除', 'Delete')}
              {editItem('selectAll', '全选', 'Ctrl+A')}
              <div className="selection-codec-sep" />
            </>
          )}
          <div className="selection-codec-scope">
            {onEdit ? 'URL 编解码 · 仅处理 API 路径与参数' : '仅处理 API 路径与参数，协议和域名保持原样'}
          </div>
          <button type="button" role="menuitem" className="kv-encode-menu-item" onClick={() => run('decode')}>URL Decode</button>
          <button type="button" role="menuitem" className="kv-encode-menu-item" onClick={() => run('encode')}>URL Encode</button>
          {!onEdit && (
            <>
              <div className="selection-codec-sep" />
              <button type="button" role="menuitem" className="kv-encode-menu-item" onClick={() => copy(selection.text)}>
                {copied ? '已复制选区' : '复制选区'}
              </button>
            </>
          )}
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
