import React, { useState, useEffect, useRef, useMemo } from 'react';
import { motion } from 'framer-motion';
import { buildRequestIndex, searchRequests } from '../utils/requestSearch.js';
import { JbIcon } from './Icons.jsx';
import { HighlightText } from './HighlightText.jsx';
import { addRecentId, loadRecentIds, saveRecentIds } from '../utils/commandPaletteUtil.js';
import { useFocusTrap } from '../hooks/useFocusTrap.js';

/**
 * 全局搜索面板（Ctrl+Shift+F）— 聚光灯方案：
 * 搜索所有集合中的名称、URL、方法、参数与 Header 值；结果按所属集合分组。
 * 与顶栏内嵌搜索共用 requestSearch 的同一套匹配与排序；空查询展示最近搜索。
 */

const GLOBAL_SEARCH_RECENT_KEY = 'reqmock.globalsearch.recent.v1';
const GS_RECENT_LIMIT = 6;
const RESULT_LIMIT = 60;

const METHOD_TINT = {
  GET: 'green', POST: 'orange', PUT: 'blue', PATCH: 'purple', DELETE: 'red', HEAD: 'cyan', OPTIONS: 'gray'
};

function storageOf() {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export default function GlobalSearch({ collections, initialQuery = '', onClose, onOpenRequest }) {
  const [query, setQuery] = useState(initialQuery);
  const [cursor, setCursor] = useState(0);
  const [recentIds, setRecentIds] = useState(() => loadRecentIds(storageOf(), GLOBAL_SEARCH_RECENT_KEY));
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const pickedRef = useRef(false);
  const dialogRef = useRef(null);

  useFocusTrap(dialogRef, {
    onEscape: onClose,
    initialFocusRef: inputRef,
    shouldRestoreFocus: () => !pickedRef.current
  });

  const index = useMemo(() => buildRequestIndex(collections), [collections]);
  const q = query.trim().toLowerCase();
  const results = useMemo(() => searchRequests(index, query, RESULT_LIMIT), [index, query]);
  const byId = useMemo(() => new Map(index.map((item) => [item.id, item])), [index]);
  const recentSet = useMemo(() => new Set(recentIds), [recentIds]);

  const view = useMemo(() => {
    const groups = [];
    if (!q) {
      const recent = recentIds.map((id) => byId.get(id)).filter(Boolean).slice(0, GS_RECENT_LIMIT);
      if (recent.length) groups.push({ key: 'recent', title: '最近搜索', items: recent });
    } else {
      const byCollection = new Map();
      for (const item of results) {
        const collection = String(item.path || '').split(' › ')[0] || '未分组';
        if (!byCollection.has(collection)) {
          const group = { key: `collection:${collection}`, title: collection, items: [] };
          byCollection.set(collection, group);
          groups.push(group);
        }
        byCollection.get(collection).items.push(item);
      }
    }
    const flat = [];
    for (const group of groups) {
      group.items = group.items.map((item) => {
        const annotated = { ...item, _index: flat.length };
        flat.push(annotated);
        return annotated;
      });
    }
    return { groups, flat };
  }, [q, results, recentIds, byId]);

  const { groups, flat } = view;

  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => { setCursor((c) => Math.min(c, Math.max(0, flat.length - 1))); }, [flat.length]);
  useEffect(() => {
    const el = listRef.current && listRef.current.querySelector(`[data-gs-index="${cursor}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [cursor, groups]);

  const pick = (item) => {
    if (!item) return;
    pickedRef.current = true;
    const next = addRecentId(recentIds, item.id, GS_RECENT_LIMIT);
    setRecentIds(next);
    saveRecentIds(next, storageOf(), GLOBAL_SEARCH_RECENT_KEY);
    onClose();
    if (onOpenRequest) onOpenRequest(item.request);
  };

  const refocusInput = () => { if (inputRef.current) inputRef.current.focus(); };
  const clearQuery = () => { setQuery(''); refocusInput(); };
  const useSuggestion = (text) => { setQuery(text); refocusInput(); };

  const onKeyDown = (e) => {
    if (e.nativeEvent && e.nativeEvent.isComposing) return;
    const len = flat.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (len) setCursor((c) => (c + 1) % len);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (len) setCursor((c) => (c - 1 + len) % len);
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      if (len) setCursor((c) => Math.min(len - 1, c + 5));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      if (len) setCursor((c) => Math.max(0, c - 5));
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (len) setCursor(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      if (len) setCursor(len - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[cursor]) pick(flat[cursor]);
    }
  };

  const panelInitial = { opacity: 0, y: -18, scale: 0.94 };
  const panelAnimate = { opacity: 1, y: 0, scale: 1 };
  const panelTransition = { type: 'spring', stiffness: 460, damping: 34, mass: 0.8 };
  const suggestions = q ? ['GET', 'Header', '参数', '用户'] : ['GET', 'POST', 'Header', '登录'];

  return (
    <motion.div
      className="palette-overlay gs2-overlay"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        className="palette gs2-panel"
        role="dialog"
        aria-modal="true"
        aria-label="全局搜索"
        initial={panelInitial}
        animate={panelAnimate}
        transition={panelTransition}
      >
        <div className="palette-search">
          <span className="palette-search-icon" aria-hidden="true"><JbIcon name="search" size={19} /></span>
          <input
            ref={inputRef}
            className="palette-input gs2-input"
            placeholder="搜索所有请求（名称、URL、方法、参数、Header）…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoComplete="off"
            role="combobox"
            aria-label="搜索所有请求"
            aria-expanded="true"
            aria-controls="gs2-results"
            aria-activedescendant={flat[cursor] ? `gs2-opt-${cursor}` : undefined}
          />
          {query && (
            <button type="button" className="palette-clear" title="清空搜索" aria-label="清空搜索" onClick={clearQuery}>
              <JbIcon name="close" size={12} />
            </button>
          )}
          <button type="button" className="palette-esc" title="关闭 (Esc)" onClick={onClose}>esc</button>
        </div>

        <div className="palette-results" id="gs2-results" role="listbox" aria-label="搜索结果" ref={listRef}>
          {flat.length === 0 && (
            <div className="palette-empty">
              <div className="palette-empty-icon">
                <JbIcon name={q ? 'search' : 'folder'} size={24} />
              </div>
              <div className="palette-empty-title">{q ? `没有找到“${query.trim()}”` : '搜索所有请求'}</div>
              <div className="palette-empty-desc">
                {q ? '试试接口名称、方法、路径或 Header，多个关键词用空格分隔' : '支持名称、URL、方法、参数与 Header，多个关键词用空格分隔'}
              </div>
              <div className="palette-suggestions">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="palette-suggestion"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => useSuggestion(s)}
                  >{s}</button>
                ))}
              </div>
            </div>
          )}
          {groups.map((group) => (
            <section className="palette-group" key={group.key} aria-label={group.title}>
              <div className="palette-group-title">
                <span>{group.title}</span>
                <span className="palette-group-count">{group.items.length}</span>
              </div>
              {group.items.map((item) => {
                const active = item._index === cursor;
                const method = String(item.method || 'GET').toUpperCase();
                return (
                  <div
                    key={item.id}
                    id={`gs2-opt-${item._index}`}
                    data-gs-index={item._index}
                    role="option"
                    aria-selected={active}
                    className={`palette-item gs2-item${active ? ' palette-item-active' : ''}`}
                    onMouseMove={() => { if (cursor !== item._index) setCursor(item._index); }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(item)}
                  >
                    {active && (
                      <motion.span
                        layoutId="gs2-active-bg"
                        className="palette-active-bg"
                        transition={{ type: 'spring', stiffness: 520, damping: 36, mass: 0.7 }}
                      />
                    )}
                    <span className={`palette-icon palette-tint-${METHOD_TINT[method] || 'blue'}`} aria-hidden="true">
                      <JbIcon name="file" size={17} />
                    </span>
                    <div className="palette-main">
                      <div className="palette-title-row">
                        <span className={`palette-method method method-${method}`}>{method}</span>
                        <span className="palette-label" title={item.name}><HighlightText text={item.name} query={query} /></span>
                        {recentSet.has(item.id) && <span className="palette-recent-dot" title="最近搜索" aria-label="最近搜索" />}
                      </div>
                      <div className="palette-sub gs2-url" title={item.url}><HighlightText text={item.url} query={query} /></div>
                    </div>
                    <div className="palette-trail">
                      <span className="palette-tag gs2-path" title={item.path}>{item.path}</span>
                      <span className="palette-enter" aria-hidden="true">↵</span>
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>

        <div className="palette-footer">
          <div className="palette-context">
            <span className={`palette-context-dot${groups.length ? ' on' : ''}`} />
            {collections.length} 个集合<span className="palette-context-sep">·</span>{index.length} 个请求
            {q && <><span className="palette-context-sep">·</span>{flat.length} 条匹配</>}
          </div>
          <div className="palette-keyhints">
            <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
            <span><kbd>↵</kbd> 打开</span>
            <span><kbd>esc</kbd> 关闭</span>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
