/**
 * 同接口工具：method + 路径 相同即视为同一接口（域名与 query 不参与判断）。
 *
 * 只是派生出来的视角，不改存储：集合树仍按用户自己的文件夹和请求名称组织，
 * 编辑器里用它列出「同接口」的其他请求（可跨文件夹），供切换、对比响应、看历史。
 */

/** 去掉 query / fragment，返回 { host, path }。host 可能是 {{baseUrl}} 这类未解析变量 */
export function splitUrl(url) {
  let s = String(url || '').trim();
  if (!s) return { host: '', path: '' };
  const hash = s.indexOf('#');
  if (hash >= 0) s = s.slice(0, hash);
  const q = s.indexOf('?');
  if (q >= 0) s = s.slice(0, q);
  // scheme://host/path → host / path
  const m = s.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/\s]*)(\/.*)?$/);
  if (m) return { host: m[1], path: m[2] || '/' };
  // 无 scheme：首段可能是 {{var}} 或裸 host，其余视为 path
  const slash = s.indexOf('/');
  if (slash > 0) return { host: s.slice(0, slash), path: s.slice(slash) };
  return { host: '', path: s };
}

/** 同接口键：method + path（path 精确匹配，末尾多余斜杠归一；/orders/1 与 /orders/2 是两个接口） */
export function uriKey(item) {
  if (!item) return '';
  const method = (item.method || 'GET').toUpperCase();
  let { path } = splitUrl(item.url);
  if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '');
  return `${method} ${path}`;
}

/** 键是否有效（没有路径的空请求不参与同接口判断） */
const validKey = (key) => !!key && !/^[A-Z]+ $/.test(key);

/**
 * 发送记录是否属于某条请求的历史。
 * - scope='endpoint'：同接口（method + 路径）的所有请求都算
 * - 其他：只算这条请求自己的发送（按发送时记录的 requestId 匹配；
 *   老数据没有 requestId 时回退到接口键，避免历史凭空消失）
 */
export function historyMatches(item, request, scope = 'request') {
  if (!item || !request) return false;
  if (scope === 'endpoint') return validKey(uriKey(request)) && uriKey(item) === uriKey(request);
  if (item.requestId && request.id) return item.requestId === request.id;
  return uriKey(item) === uriKey(request);
}

/**
 * 在所有集合里找与 req 同接口的已保存请求（可跨文件夹，包含 req 自身），按树中顺序返回。
 * @returns {Array<{ req: object, path: string[] }>} path 为所在位置（集合 → 各级文件夹）
 */
export function findSameEndpoint(collections, req) {
  const key = uriKey(req);
  if (!validKey(key)) return [];
  const out = [];
  const walk = (node, trail) => {
    for (const r of node.requests || []) if (uriKey(r) === key) out.push({ req: r, path: trail });
    for (const f of node.folders || []) walk(f, [...trail, f.name]);
  };
  for (const c of collections || []) walk(c, [c.name]);
  return out;
}

const normText = (s) => String(s ?? '').trim();

/** 两条请求内容是否相同：method + URL + body 类型 + body 都一致 */
export function sameRequestContent(a, b) {
  if (!a || !b) return false;
  return (a.method || 'GET').toUpperCase() === (b.method || 'GET').toUpperCase()
    && normText(a.url) === normText(b.url)
    && (a.bodyType || 'none') === (b.bodyType || 'none')
    && ((a.bodyType || 'none') === 'none' || normText(a.body) === normText(b.body));
}
