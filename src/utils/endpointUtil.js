/**
 * 聚合模式（Endpoint Mode）工具
 *
 * 聚合键 = method + path（精确匹配，路径参数不归一：/orders/1 与 /orders/2 是两条接口）；
 * 域名与 query 不进键——它们是「变体」维度：同 path 的不同 host + 参数组合归在同一接口下。
 * 存储层完全不动（仍是平铺 requests），聚合是纯派生的视图层概念。
 */

/** 去掉 query/fragment，返回 { host, path }。host 可能是 {{baseUrl}} 这类未解析变量 */
function splitUrl(url) {
  let s = String(url || '').trim();
  if (!s) return { host: '', path: '' };
  // 去 fragment 与 query
  const hash = s.indexOf('#');
  if (hash >= 0) s = s.slice(0, hash);
  const q = s.indexOf('?');
  const query = q >= 0 ? s.slice(q + 1) : '';
  if (q >= 0) s = s.slice(0, q);
  // scheme://host/path → host / path
  const m = s.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/\s]*)(\/.*)?$/);
  if (m) return { host: m[1], path: m[2] || '/' };
  // 无 scheme：首段可能是 {{var}} 或裸 host，其余视为 path
  const slash = s.indexOf('/');
  if (slash > 0) return { host: s.slice(0, slash), path: s.slice(slash) };
  return { host: '', path: s };
}

/** host 短名：域名取首段；IP 形态保留完整；{{var}} 去花括号 */
function hostShortOf(host) {
  const bare = String(host || '').replace(/^\{\{/, '').replace(/\}\}$/, '');
  if (!bare) return '未命名';
  if (/^[\d.]+$/.test(bare)) return bare;
  return bare.split('.')[0] || bare;
}

/** 聚合键：method + path（path 精确匹配；末尾多余斜杠归一） */
export function uriKey(item) {
  if (!item) return '';
  const method = (item.method || 'GET').toUpperCase();
  let { path } = splitUrl(item.url);
  if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '');
  return `${method} ${path}`;
}

/**
 * 「历史」页签的作用域判定：这条发送记录是否属于当前标签的流水。
 *
 * - endpoint（聚合）：接口视角 —— 同 method+path 的所有变体发送都算一条流水，
 *   因为聚合模式下「同一接口」就是一个实体，域名/参数组合只是它的变体。
 * - classic（经典）：记录视角 —— 每条请求一条记录，只算这条记录自己的发送，
 *   按 requestId（发送时记录的原请求 id）匹配；保存不会换 id，所以历史能跨重启留存。
 *   经典模式里用户常拿一条记录当草稿台反复改 URL/参数，这些尝试本就属于同一次调查。
 * - 老数据没有 requestId 字段，回退到接口键匹配，避免历史凭空消失。
 */
export function historyMatches(item, request, mode) {
  if (!item || !request) return false;
  if (mode === 'endpoint') return uriKey(item) === uriKey(request);
  if (item.requestId && request.id) return item.requestId === request.id;
  return uriKey(item) === uriKey(request);
}

/** 变体展示名：优先用户命名 variantName，否则 host 短名 + query 摘要 */
export function variantLabel(req) {
  if (!req) return '';
  if (req.variantName) return req.variantName;
  const { host, path } = splitUrl(req.url);
  let q = '';
  const raw = String(req.url || '');
  const qi = raw.indexOf('?');
  if (qi >= 0) q = raw.slice(qi);
  const hostShort = hostShortOf(host);
  const base = path === '/' ? hostShort : hostShort + (q ? '' : path);
  return base + (q && q !== '?' ? q.slice(0, 24) : '');
}

/** 解析 URL query 为 [key, value] 对（保留重复键，decode 后比较） */
function parseQueryPairs(url) {
  const raw = String(url || '');
  const i = raw.indexOf('?');
  if (i < 0) return [];
  return raw.slice(i + 1)
    .split('&')
    .filter(Boolean)
    .map((seg) => {
      const eq = seg.indexOf('=');
      const k = eq < 0 ? seg : seg.slice(0, eq);
      const v = eq < 0 ? '' : seg.slice(eq + 1);
      let dk = k, dv = v;
      try { dk = decodeURIComponent(k); } catch (e) { /* 保留原样 */ }
      try { dv = decodeURIComponent(v); } catch (e) { /* 保留原样 */ }
      return [dk, dv];
    });
}

/**
 * 变体标签优先级：用户命名 variantName > 请求名称 name > host 短名 + 参数差异。
 * 参数差异 = 仅保留与组内其他变体【不同】的参数（同 key 同值的公共参数省略）；
 * 单变体组退化为完整 host+query。悬浮提示里始终有差异标签与完整 URL。
 */
export function variantDiffLabel(req, siblings = []) {
  if (!req) return '';
  if (req.variantName) return req.variantName;
  if (req.name) return req.name;
  const others = (siblings || []).filter((x) => x && x.id !== req.id);
  const { host, path } = splitUrl(req.url);
  const hostShort = hostShortOf(host);
  if (others.length === 0) return variantLabel(req);
  // 其他变体的 query 键值（重复键取首个）
  const otherMaps = others.map((o) => {
    const m = new Map();
    for (const [k, v] of parseQueryPairs(o.url)) if (!m.has(k)) m.set(k, v);
    return m;
  });
  const diffs = [];
  const seen = new Set();
  for (const [k, v] of parseQueryPairs(req.url)) {
    if (seen.has(k)) continue;
    seen.add(k);
    const allSame = otherMaps.every((m) => m.has(k) && m.get(k) === v);
    if (!allSame) diffs.push(k + '=' + v);
  }
  if (diffs.length === 0) return hostShort + '（参数同）';
  return hostShort + '?' + diffs.join('&');
}

/** 重名变体之间的区分信息：先找组内取值不同的参数，其次看域名；都相同返回空串 */
function distinguish(dups) {
  const maps = dups.map((r) => {
    const m = new Map();
    for (const [k, v] of parseQueryPairs(r.url)) if (!m.has(k)) m.set(k, v);
    return m;
  });
  const keys = [...new Set(maps.flatMap((m) => [...m.keys()]))];
  const diffKeys = keys.filter((k) => new Set(maps.map((m) => (m.has(k) ? m.get(k) : '\u0000'))).size > 1);
  if (diffKeys.length) {
    return maps.map((m) => diffKeys.slice(0, 2)
      .map((k) => (m.has(k) ? `${k}=${String(m.get(k)).slice(0, 20)}` : `无${k}`))
      .join('&'));
  }
  const hosts = dups.map((r) => hostShortOf(splitUrl(r.url).host));
  if (new Set(hosts).size > 1) return hosts;
  return dups.map(() => '');
}

/**
 * 一组变体的展示名（id → 标签）：先用 variantDiffLabel；仍然重名的，
 * 补上彼此不同的参数或域名（如「dynamicDetail · id=123」），内容完全一样的再补 #序号。
 */
export function variantLabels(variants) {
  const list = (variants || []).filter(Boolean);
  const out = new Map(list.map((r) => [r.id, variantDiffLabel(r, list)]));
  const byLabel = new Map();
  for (const r of list) {
    const l = out.get(r.id);
    if (!byLabel.has(l)) byLabel.set(l, []);
    byLabel.get(l).push(r);
  }
  for (const [label, dups] of byLabel) {
    if (dups.length < 2) continue;
    const suffix = distinguish(dups);
    dups.forEach((r, i) => out.set(r.id, suffix[i] ? `${label} · ${suffix[i]}` : label));
    // 补完仍重名（参数/域名都一样）→ 按出现顺序编号
    const seen = new Map();
    for (const r of dups) {
      const l = out.get(r.id);
      seen.set(l, (seen.get(l) || 0) + 1);
    }
    const idx = new Map();
    for (const r of dups) {
      const l = out.get(r.id);
      if (seen.get(l) < 2) continue;
      idx.set(l, (idx.get(l) || 0) + 1);
      out.set(r.id, `${l} #${idx.get(l)}`);
    }
  }
  return out;
}

/**
 * 把一个集合/文件夹节点下的【直接】请求按聚合键分组（不递归子文件夹，
 * 层级由视图层保留：每个文件夹各自聚合各自请求）。
 * 返回 [{ key, method, path, variants: [req...] }]，变体保持出现顺序，组间按首次出现顺序。
 */
export function aggregateNode(node) {
  const map = new Map();
  for (const r of node.requests || []) {
    const key = uriKey(r);
    if (!key || key === 'GET ') continue;
    if (!map.has(key)) {
      const { path } = splitUrl(r.url);
      map.set(key, { key, method: (r.method || 'GET').toUpperCase(), path, variants: [] });
    }
    map.get(key).variants.push(r);
  }
  return Array.from(map.values());
}

/** 在树中查找与目标请求同键的其他请求（返回同组全部成员，含自身；找不到返回 null） */
export function findVariantGroup(collections, req) {
  if (!req) return null;
  const key = uriKey(req);
  let found = null;
  const walk = (n) => {
    if (found) return;
    const members = (n.requests || []).filter((r) => uriKey(r) === key);
    if (members.length > 0) { found = { node: n, key, members }; return; }
    for (const f of n.folders || []) walk(f);
  };
  for (const c of collections || []) walk(c);
  return found;
}

/** 在树中查找包含同键成员的节点（供自动落变体：不含自身也在内） */
export function findGroupNodeForKey(collections, req) {
  const g = findVariantGroup(collections, req);
  return g ? g.node : null;
}

/**
 * 同接口分组（优先当前文件夹）：同一接口可能散落在多个文件夹，按以下顺序选节点：
 *   1) 请求本身所在的节点（已保存的请求）
 *   2) 最近发送过的同接口请求所在的节点（history 为新→旧）
 *   3) 树中第一个出现的节点
 * 返回 { node, key, members } 或 null
 */
export function findVariantGroupFor(collections, req, history = []) {
  if (!req) return null;
  const key = uriKey(req);
  if (!key || key === 'GET ') return null;
  const nodes = [];
  const walk = (n) => {
    const members = (n.requests || []).filter((r) => uriKey(r) === key);
    if (members.length > 0) nodes.push({ node: n, key, members });
    for (const f of n.folders || []) walk(f);
  };
  for (const c of collections || []) walk(c);
  if (nodes.length === 0) return null;
  const own = nodes.find((g) => g.members.some((m) => m.id === req.id));
  if (own) return own;
  for (const h of history || []) {
    const id = h && h.requestId;
    if (!id) continue;
    const hit = nodes.find((g) => g.members.some((m) => m.id === id));
    if (hit) return hit;
  }
  return nodes[0];
}

const normText = (s) => String(s ?? '').trim();

/** 内容是否相同（用于变体去重）：method + URL + body 类型 + body 都一致即视为同一个 */
export function sameRequestContent(a, b) {
  if (!a || !b) return false;
  return (a.method || 'GET').toUpperCase() === (b.method || 'GET').toUpperCase()
    && normText(a.url) === normText(b.url)
    && (a.bodyType || 'none') === (b.bodyType || 'none')
    && ((a.bodyType || 'none') === 'none' || normText(a.body) === normText(b.body));
}

/** 在成员中找与 req 内容相同的变体（排除 req 自身已保存的那一条） */
export function findDuplicateVariant(members, req) {
  return (members || []).find((m) => m && m.id !== (req && req.id) && sameRequestContent(m, req)) || null;
}
