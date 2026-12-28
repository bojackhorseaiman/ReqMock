import React from 'react';

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 搜索命中高亮：按空白拆分多个关键词，大小写不敏感，长词优先匹配。
 * 供快速操作中心、全局搜索与顶栏搜索共用，保证三处命中显示一致。
 */
export function HighlightText({ text, query }) {
  const value = String(text ?? '');
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return value;
  const pattern = tokens.map(escapeRegExp).sort((a, b) => b.length - a.length).join('|');
  if (!pattern) return value;
  let re;
  try { re = new RegExp(`(${pattern})`, 'ig'); } catch (e) { return value; }
  const lowerTokens = tokens.map((t) => t.toLowerCase());
  return value.split(re).map((part, i) => (
    lowerTokens.includes(part.toLowerCase())
      ? <mark key={i} className="palette-match">{part}</mark>
      : <React.Fragment key={i}>{part}</React.Fragment>
  ));
}
