/**
 * API 集合浮层的视图逻辑（UI 无关）：
 * - 端点分组：仅用于文件夹浏览；同 method + path 的请求聚合为一组，
 *   让路径、方法、同接口数量只出现一次，行/卡片只展示请求之间的差异。
 * - 搜索：返回扁平结果，按匹配度排序（名称精确 > 名称前缀 > 名称包含 > 路径 > 域名/方法）。
 * - 标题、相对时间与状态判定：供列表、卡片、Quick Look 共用。
 */
import { nameFromUrl } from './collectionUtil.js';
import { splitUrl, uriKey } from './endpointUtil.js';

export const METHOD_SHORT = { DELETE: 'DEL', OPTIONS: 'OPT' };

/** 请求展示名：优先名称，未命名时回退到 URL 最后一段 */
export function requestTitle(req) {
  return req && req.name && req.name !== '未命名请求' ? req.name : nameFromUrl(req && req.url);
}

export function isOkStatus(status) {
  return typeof status === 'number' && status < 400;
}

/** 相对时间（发送状态 / Quick Look 用） */
export function formatRelativeTime(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return '刚刚';
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} 天前`;
  return new Date(t).toLocaleDateString();
}

/**
 * 将当前文件夹的请求按「同接口」分组，保持请求原有顺序。
 * - 有效键 = 有路径的 method + path；query / host 不参与。
 * - 空 URL / 只有 method 的请求不合并，各自成为一个独立组（不显示分组头）。
 * @param {Array<{req: object}>} items
 * @returns {Array<{key:string, method:string, path:string, items:Array, total:number, single:boolean, valid:boolean}>}
 */
export function groupRequestsByEndpoint(items) {
  const groups = new Map();
  const out = [];
  for (const hit of items || []) {
    const key = uriKey(hit.req);
    const sp = key.indexOf(' ');
    const method = sp > 0 ? key.slice(0, sp) : 'GET';
    const path = sp > 0 ? key.slice(sp + 1) : '';
    if (!path) {
      out.push({
        key: `__loose__:${hit.req.id}`, method, path: '', items: [hit], total: 1, single: true, valid: false
      });
      continue;
    }
    let g = groups.get(key);
    if (!g) {
      g = { key, method, path, items: [], total: 0, single: false, valid: true };
      groups.set(key, g);
      out.push(g);
    }
    g.items.push(hit);
  }
  for (const g of out) {
    g.total = g.items.length;
    g.single = g.total === 1;
  }
  return out;
}

/**
 * 搜索命中与排序。输入保留原 index 顺序；输出为按匹配度降序的扁平列表。
 * 匹配字段：名称、原始名称、路径、域名、方法、所在文件夹。
 */
export function searchRequestHits(hits, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  let order = 0;
  for (const hit of hits || []) {
    order += 1;
    const req = hit.req || {};
    const { host, path } = splitUrl(req.url);
    const title = requestTitle(req).toLowerCase();
    const rawName = String(req.name || '').toLowerCase();
    const pathLc = path.toLowerCase();
    const hostLc = host.toLowerCase();
    const methodLc = String(req.method || 'GET').toLowerCase();
    const folderLc = (hit.path || []).join(' / ').toLowerCase();
    const haystack = [title, rawName, pathLc, hostLc, methodLc, folderLc].join(' ');
    if (!haystack.includes(q)) continue;

    let score = 0;
    if (title === q) score = Math.max(score, 1000);
    else if (title.startsWith(q)) score = Math.max(score, 800);
    else if (title.includes(q)) score = Math.max(score, 600);
    if (rawName === q) score = Math.max(score, 950);
    else if (rawName.startsWith(q)) score = Math.max(score, 750);
    else if (rawName.includes(q)) score = Math.max(score, 550);
    if (pathLc === q) score = Math.max(score, 700);
    else if (pathLc.startsWith(q)) score = Math.max(score, 500);
    else if (pathLc.includes(q)) score = Math.max(score, 400);
    if (hostLc === q) score = Math.max(score, 350);
    else if (hostLc.includes(q)) score = Math.max(score, 300);
    if (methodLc === q) score = Math.max(score, 250);
    if (folderLc.includes(q)) score = Math.max(score, 200);
    scored.push({ hit, score, order });
  }
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.map((x) => x.hit);
}
