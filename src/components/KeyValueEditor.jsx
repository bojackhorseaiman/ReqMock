import React, { useState, useEffect, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import VarInput from './VarInput.jsx';
import { JbIcon } from './Icons.jsx';
import SelectionCodecMenu from './SelectionCodecMenu.jsx';
import { execNativeEdit } from '../utils/nativeEdit.js';

/**
 * 通用键值对编辑器（Params / Headers / Form 共用）
 * rows: [{key, value, enabled}]
 * 功能：
 *   - 工具栏：隐藏/显示锁定行、{} 批量编辑、复制全部、新增行、清空全部
 *   - lockedRows：自动生成的锁定行内联置顶展示（带锁图标，值为空时显示"默认自动生成"占位）
 *   - 幽灵尾行：在末尾灰色空行直接输入即自动追加新行（免点"+ 添加"）
 *   - key 可挂 datalist 补全，value 支持 {{变量}} 补全与 chip 高亮
 */
export default function KeyValueEditor({
  rows, onChange,
  keyPlaceholder = 'Key', valuePlaceholder = 'Value',
  keySuggestions = [], varNames = [], varMap = null, allowBulk = true,
  label = '', lockedRows = [], toolbarExtra = null, columnHeaders = false,
  enableOnHover = false
}) {
  const [bulk, setBulk] = useState(false);
  const [showLocked, setShowLocked] = useState(true);
  const [copied, setCopied] = useState(false);
  const listId = useId();
  const [expandIdx, setExpandIdx] = useState(-1); // 当前弹出浮层展示值的行索引
  const [popoverCopied, setPopoverCopied] = useState(false);
  const [previewSelMenu, setPreviewSelMenu] = useState(null);
  const [encMenu, setEncMenu] = useState(null); // { x, y, index, start, end, text }
  const bodyRef = useRef(null);
  const popoverRef = useRef(null);
  const popoverCloseTimerRef = useRef(null);
  const popoverSelectingRef = useRef(false);
  const previewMenuOpenRef = useRef(false);
  // 幽灵行输入后待聚焦的目标 { index, field }
  const focusReq = useRef(null);

  // 幽灵行输入创建新行后，把焦点移交给新生成的真实行输入框
  useEffect(() => {
    if (!focusReq.current || !bodyRef.current) return;
    const { index, field } = focusReq.current;
    focusReq.current = null;
    const rowEl = bodyRef.current.querySelector(`.kv-row[data-idx="${index}"]`);
    const input = rowEl && rowEl.querySelector(field === 'key' ? '.kv-key' : '.kv-value');
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }, [rows]);

  const update = (index, field, value) => {
    const next = rows.map((r, i) => (i === index ? { ...r, [field]: value } : r));
    onChange(next);
  };

  const remove = (index) => {
    onChange(rows.filter((r, i) => i !== index));
  };

  const add = () => {
    onChange([...rows, { key: '', value: '', enabled: true }]);
    focusReq.current = { index: rows.length, field: 'key' };
  };

  /** 幽灵行输入 → 追加真实行并转移焦点 */
  const ghostInput = (field, value) => {
    onChange([...rows, { key: field === 'key' ? value : '', value: field === 'value' ? value : '', enabled: true }]);
    focusReq.current = { index: rows.length, field };
  };

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(rowsToBulkText(rows));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch (e) { /* 剪贴板不可用时静默 */ }
  };

  const hasContent = rows.some((r) => r.key || r.value);

  /** 右键菜单：对选中文本进行 URL 编解码 */
  const handleValueContext = (e, index) => {
    const input = e.target;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    if (start === end) return; // 无选区不弹菜单
    e.preventDefault();
    const text = String(input.value).slice(start, end);
    setEncMenu({
      // 菜单 portal 到 body 后使用视口坐标；贴边时向内收，避免溢出窗口
      x: Math.max(8, Math.min(e.clientX, window.innerWidth - 334)),
      y: Math.max(8, Math.min(e.clientY, window.innerHeight - 300)),
      index, start, end, text, target: input
    });
  };

  /** 右键菜单里的原生编辑动作：先恢复输入框选区，再交由系统命令完成删除/粘贴等 */
  const runNativeEdit = (command) => {
    if (!encMenu) return;
    const target = encMenu.target;
    if (target && target.isConnected) {
      target.focus({ preventScroll: true });
      if (typeof target.setSelectionRange === 'function') {
        target.setSelectionRange(encMenu.start, encMenu.end);
      }
    }
    execNativeEdit(command);
    setEncMenu(null);
  };

  const applyEnc = (fn) => {
    if (!encMenu) return;
    const { index, start, end, text } = encMenu;
    try {
      const result = fn(text);
      const val = rows[index].value;
      const newVal = val.slice(0, start) + result + val.slice(end);
      update(index, 'value', newVal);
      setExpandIdx(index);
    } catch (e) { /* 转换失败静默 */ }
    setEncMenu(null);
  };

  // 点击外部关闭菜单
  useEffect(() => {
    if (!encMenu) return;
    const close = () => setEncMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [encMenu]);

  // 点击外部关闭值浮层
  useEffect(() => {
    if (expandIdx < 0) return;
    const close = (e) => {
      const wrap = bodyRef.current && bodyRef.current.querySelector(`.kv-row[data-idx="${expandIdx}"] .kv-value-wrap`);
      if (wrap && !wrap.contains(e.target) && !(encMenu) && !previewMenuOpenRef.current) {
        setExpandIdx(-1);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [expandIdx, encMenu]);

  // 预览浮层交互：允许双击/拖拽选中文本，移入预览不会因输入框失焦而立刻关闭
  const cancelPopoverClose = () => {
    if (popoverCloseTimerRef.current) {
      clearTimeout(popoverCloseTimerRef.current);
      popoverCloseTimerRef.current = null;
    }
  };
  const schedulePopoverClose = (idx) => {
    cancelPopoverClose();
    popoverCloseTimerRef.current = setTimeout(() => {
      popoverCloseTimerRef.current = null;
      if (popoverSelectingRef.current) return;
      const pop = popoverRef.current;
      if (pop && pop.matches(':hover')) return;
      if (previewMenuOpenRef.current) return;
      setExpandIdx((cur) => (cur === idx ? -1 : cur));
    }, 220);
  };
  useEffect(() => {
    const onUp = () => {
      if (!popoverSelectingRef.current) return;
      popoverSelectingRef.current = false;
      const pop = popoverRef.current;
      if (!pop || !pop.matches(':hover')) schedulePopoverClose(expandIdx);
    };
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mouseup', onUp);
      cancelPopoverClose();
    };
  }, [expandIdx]);

  const copyExpandedValue = async (value) => {
    try {
      await navigator.clipboard.writeText(String(value ?? ''));
      setPopoverCopied(true);
      setTimeout(() => setPopoverCopied(false), 1200);
    } catch (e) { /* 剪贴板不可用时保留选中文本供手动复制 */ }
  };

  const selectPreviewText = (e) => {
    const el = e.currentTarget;
    e.stopPropagation();
    cancelPopoverClose();
    // 放到下一帧：先让浏览器完成原生双击选词，再扩展为选中完整内容
    requestAnimationFrame(() => {
      const selection = window.getSelection && window.getSelection();
      if (!selection) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
    });
  };

  const openPreviewSelectionMenu = (e) => {
    const selection = window.getSelection && window.getSelection();
    const text = selection ? selection.toString() : '';
    if (!text.trim()) return;
    e.preventDefault();
    e.stopPropagation();
    cancelPopoverClose();
    previewMenuOpenRef.current = true;
    setPreviewSelMenu({ x: e.clientX, y: e.clientY, text });
  };

  return (
    <div className={`kv-editor${columnHeaders ? ' col-heads' : ''}${enableOnHover ? ' enable-on-hover' : ''}`}>
      <div className="kv-toolbar">
        <span className="kv-toolbar-lead">
          {label && <span className="kv-toolbar-label">{label}</span>}
          {toolbarExtra}
        </span>
        <span className="flex-spacer" />
        <span className="kv-toolbar-actions">
          {lockedRows.length > 0 && !bulk && (
            <button
              className={`icon-btn ${showLocked ? '' : 'on'}`}
              title={showLocked ? '隐藏自动生成项' : '显示自动生成项'}
              aria-label={showLocked ? '隐藏自动生成项' : '显示自动生成项'}
              onClick={() => setShowLocked((v) => !v)}
            >
              <JbIcon name={showLocked ? 'eye' : 'eye-crossed'} size={14} />
            </button>
          )}
          {allowBulk && (
            <button
              className={`icon-btn kv-bulk-btn ${bulk ? 'on' : ''}`}
              title={bulk ? '返回表格编辑' : '批量文本编辑'}
              aria-label={bulk ? '返回表格编辑' : '批量文本编辑'}
              onClick={() => setBulk((v) => !v)}
            >{'{}'}</button>
          )}
          <button className="icon-btn" title="复制全部为文本" aria-label="复制全部为文本" disabled={!hasContent} onClick={copyAll}>
            {copied ? <span className="kv-copied"><JbIcon name="checkmark" size={12} /></span> : <JbIcon name="copy" size={14} />}
          </button>
          {!bulk && (
            <button className="icon-btn" title="新增一行" aria-label="新增一行" onClick={add}>
              <JbIcon name="add" size={14} />
            </button>
          )}
          <button className="icon-btn" title="清空全部" aria-label="清空全部" disabled={!hasContent} onClick={() => onChange([])}>
            <JbIcon name="trash" size={14} />
          </button>
        </span>
      </div>

      {bulk ? (
        <>
          <textarea
            className="body-textarea kv-bulk-textarea"
            placeholder={'每行一条：key: value\n以 # 开头的行为禁用项'}
            value={rowsToBulkText(rows)}
            onChange={(e) => onChange(bulkTextToRows(e.target.value))}
            spellCheck={false}
          />
          <div className="env-hint">格式：<code>key: value</code>，行首加 <code>#</code> 表示禁用该行</div>
        </>
      ) : (
        <>
          {columnHeaders && (
            <div className="kv-col-head" aria-hidden="true">
              {!enableOnHover && <span className="kv-col-check" />}
              <span className="kv-col-key">{keyPlaceholder}</span>
              <span className="kv-col-val">{valuePlaceholder}</span>
              <span className="kv-col-pad" />
            </div>
          )}
          <div ref={bodyRef}>
          {keySuggestions.length > 0 && (
            <datalist id={listId}>
              {keySuggestions.map((s) => <option key={s} value={s} />)}
            </datalist>
          )}
          <AnimatePresence initial={false}>
            {showLocked && lockedRows.length > 0 && (
              <motion.div
                key="locked"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.13, ease: 'easeOut' }}
              >
                {lockedRows.map((row) => (
                  <div key={row.key} className="kv-row kv-locked" title={row.hint || '由 ReqMock 在发送时自动生成'}>
                    {!enableOnHover && <input type="checkbox" checked disabled />}
                    <span className="kv-locked-key">
                      {row.key}
                      <span className="kv-lock-icon" aria-hidden="true">{row.mark ? <JbIcon name={row.mark} size={12} /> : <JbIcon name="lock" size={12} />}</span>
                    </span>
                    {row.value
                      ? <span className="kv-locked-value">{row.value}</span>
                      : <span className="kv-locked-value kv-locked-auto">默认自动生成</span>}
                    {enableOnHover && <span className="kv-row-actions" />}
                  </div>
                ))}
              </motion.div>
            )}
          </AnimatePresence>
          {rows.map((row, i) => (
            <div key={i} className={`kv-row${row.enabled === false ? ' kv-disabled' : ''}`} data-idx={i}>
              {!enableOnHover && (
                <input
                  type="checkbox"
                  checked={row.enabled !== false}
                  onChange={(e) => update(i, 'enabled', e.target.checked)}
                />
              )}
              <input
                className="kv-key"
                placeholder={keyPlaceholder}
                value={row.key}
                title={row.key || undefined}
                list={keySuggestions.length > 0 ? listId : undefined}
                onChange={(e) => update(i, 'key', e.target.value)}
              />
              <span className="kv-value-wrap">
                <VarInput
                  className="kv-value"
                  placeholder={valuePlaceholder}
                  value={row.value}
                  varNames={varNames}
                  varMap={varMap}
                  highlight="vars"
                  onChange={(v) => update(i, 'value', v)}
                  onContextMenu={(e) => handleValueContext(e, i)}
                  onFocus={(e) => {
                    const el = e.target;
                    if (el.scrollWidth > el.clientWidth || (row.value || '').length > 50) {
                      setExpandIdx(i);
                    }
                  }}
                onBlur={() => { if (expandIdx === i && !encMenu) schedulePopoverClose(i); }}
                />
                {expandIdx === i && (row.value || '').length > 0 && (
                  <div
                    ref={popoverRef}
                    className="kv-value-popover"
                    onMouseEnter={() => { cancelPopoverClose(); setPopoverCopied(false); }}
                    onMouseLeave={() => schedulePopoverClose(i)}
                    onMouseDown={() => { popoverSelectingRef.current = true; cancelPopoverClose(); }}
                    onMouseUp={() => { popoverSelectingRef.current = false; }}
                  >
                    <div className="kv-value-popover-head">
                      <span className="kv-value-popover-title">完整值</span>
                      <span className="kv-value-popover-hint">双击全选 · 可拖拽选择</span>
                      <button
                        type="button"
                        className={`kv-value-popover-copy${popoverCopied ? ' copied' : ''}`}
                        title="复制完整值"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={() => copyExpandedValue(row.value)}
                      >
                        <JbIcon name={popoverCopied ? 'checkmark' : 'copy'} size={11} />
                        {popoverCopied ? '已复制' : '复制'}
                      </button>
                    </div>
                    <div
                      className="kv-value-popover-content"
                      title="双击选中完整内容"
                      onDoubleClick={selectPreviewText}
                      onContextMenu={openPreviewSelectionMenu}
                    >{row.value}</div>
                    <SelectionCodecMenu
                      selection={previewSelMenu}
                      onClose={() => {
                        previewMenuOpenRef.current = false;
                        setPreviewSelMenu(null);
                        schedulePopoverClose(i);
                      }}
                    />
                  </div>
                )}
              </span>
              {enableOnHover ? (
                <span className="kv-row-actions">
                  <button
                    type="button"
                    className={`kv-enable-btn${row.enabled === false ? ' off' : ''}`}
                    title={row.enabled === false
                      ? '启用此变量：恢复参与请求变量替换与 .env 导出'
                      : '停用此变量：保留配置，但不参与请求变量替换与 .env 导出'}
                    aria-label={`${row.enabled === false ? '启用' : '停用'}变量 ${row.key || '未命名'}`}
                    onClick={() => update(i, 'enabled', row.enabled === false)}
                  >
                    <JbIcon name={row.enabled === false ? 'eye-crossed' : 'eye'} size={13} />
                  </button>
                  <span className="item-delete" title="删除此行" onClick={() => remove(i)}>×</span>
                </span>
              ) : (
                <span className="item-delete" title="删除此行" onClick={() => remove(i)}>×</span>
              )}
            </div>
          ))}
          <div className="kv-row kv-ghost">
            {!enableOnHover && <input type="checkbox" checked={false} disabled />}
            <input
              className="kv-key"
              placeholder={`${keyPlaceholder} ${rows.length + 1}`}
              value=""
              onChange={(e) => ghostInput('key', e.target.value)}
            />
            <input
              className="kv-value"
              placeholder={`${valuePlaceholder} ${rows.length + 1}`}
              value=""
              onChange={(e) => ghostInput('value', e.target.value)}
            />
            {enableOnHover ? (
              <span className="kv-row-actions kv-ghost-actions">
                <span className="item-delete kv-ghost-pad">×</span>
              </span>
            ) : (
              <span className="item-delete kv-ghost-pad">×</span>
            )}
          </div>
          </div>
        </>
      )}
      {encMenu && createPortal(
        <div
          className="kv-encode-menu selection-codec-menu"
          style={{ left: encMenu.x, top: encMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="kv-encode-menu-title">选中: {encMenu.text.length > 30 ? encMenu.text.slice(0, 30) + '…' : encMenu.text}</div>
          <button className="kv-encode-menu-item" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => runNativeEdit('cut')}><span>剪切</span><span className="selection-codec-kbd">Ctrl+X</span></button>
          <button className="kv-encode-menu-item" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => runNativeEdit('copy')}><span>复制</span><span className="selection-codec-kbd">Ctrl+C</span></button>
          <button className="kv-encode-menu-item" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => runNativeEdit('paste')}><span>粘贴</span><span className="selection-codec-kbd">Ctrl+V</span></button>
          <button className="kv-encode-menu-item" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => runNativeEdit('delete')}><span>删除</span><span className="selection-codec-kbd">Delete</span></button>
          <button className="kv-encode-menu-item" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={() => runNativeEdit('selectAll')}><span>全选</span><span className="selection-codec-kbd">Ctrl+A</span></button>
          <div className="selection-codec-sep" />
          <button className="kv-encode-menu-item" role="menuitem" onClick={() => applyEnc(encodeURIComponent)}>URL Encode</button>
          <button className="kv-encode-menu-item" role="menuitem" onClick={() => applyEnc(decodeURIComponent)}>URL Decode</button>
        </div>,
        document.body
      )}
    </div>
  );
}

/** 键值行 → 批量文本（禁用行加 # 前缀） */
export function rowsToBulkText(rows) {
  return (rows || [])
    .filter((r) => r.key || r.value)
    .map((r) => `${r.enabled === false ? '#' : ''}${r.key}: ${r.value ?? ''}`)
    .join('\n');
}

/** 批量文本 → 键值行 */
export function bulkTextToRows(text) {
  return String(text ?? '')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      let enabled = true;
      let s = line;
      if (s.trimStart().startsWith('#')) {
        enabled = false;
        s = s.trimStart().slice(1);
      }
      const ci = s.indexOf(':');
      if (ci < 0) return { key: s.trim(), value: '', enabled };
      return { key: s.slice(0, ci).trim(), value: s.slice(ci + 1).trim(), enabled };
    });
}
