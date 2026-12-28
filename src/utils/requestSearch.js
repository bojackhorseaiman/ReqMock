/**
 * 请求检索：把集合树压成扁平索引，再按关键词匹配。
 *
 * 顶栏内嵌搜索框与 GlobalSearch（Ctrl+Shift+F 浮层）共用这一份实现——
 * 两处入口必须给出同样的结果，否则用户会怀疑自己搜错了。
 * 纯函数、无 React 依赖，便于单测。
 */

/** 单条请求的可搜索文本：方法 / 名称 / URL / 所属路径 / 参数 / Header，统一小写 */
function searchTextOf(r, path = '') {
  return [
    r.method || 'GET',
    r.name || '',
    r.url || '',
    path,
    ...(r.params || []).map((p) => `${p.key || ''} ${p.value || ''}`),
    ...(r.headers || []).map((h) => `${h.key || ''} ${h.value || ''}`)
  ].join(' ').toLowerCase();
}

/**
 * 遍历集合树 → 扁平索引。
 * 文件夹用 ' › ' 连接成路径，供结果行右侧展示「这个请求在哪」。
 * @param {Array} collections
 * @returns {Array<{request: object, id: string, name: string, method: string, url: string, path: string, searchTexts: string}>}
 */
export function buildRequestIndex(collections) {
  const items = [];
  const walk = (node, path) => {
    const cur = [...path, node.name];
    for (const r of node.requests || []) {
      items.push({
        request: r,
        id: r.id,
        name: r.name || r.url || '未命名请求',
        method: r.method || 'GET',
        url: r.url || '',
        path: cur.join(' › '),
        searchTexts: searchTextOf(r, cur.join(' › '))
      });
    }
    for (const f of node.folders || []) walk(f, cur);
  };
  for (const c of collections || []) walk(c, []);
  return items;
}

/**
 * 按关键词过滤并排序索引。
 * 多个空格分隔的关键词需同时命中（跨名称/URL/参数/Header）；标题前缀优先，
 * 其次方法、URL、路径。空查询返回空数组（「没输入」时不展示全量列表）。
 * @param {Array} index buildRequestIndex 的结果
 * @param {string} query
 * @param {number} limit 最多返回多少条
 */
export function searchRequests(index, query, limit = 50) {
  const raw = String(query == null ? '' : query).trim().toLowerCase();
  if (!raw) return [];
  const tokens = raw.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const item of index || []) {
    const haystack = item.searchTexts || '';
    if (!tokens.every((token) => haystack.includes(token))) continue;
    const name = String(item.name || '').toLowerCase();
    const method = String(item.method || '').toLowerCase();
    const url = String(item.url || '').toLowerCase();
    const path = String(item.path || '').toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (name === token) score += 0;
      else if (name.startsWith(token)) score += 4;
      else if (name.includes(token)) score += 12;
      else if (method === token) score += 16;
      else if (url.includes(token)) score += 22;
      else if (path.includes(token)) score += 26;
      else score += 32; // 参数值 / Header 值命中
    }
    scored.push({ item, score, order: scored.length });
  }
  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.slice(0, limit).map((x) => x.item);
}
