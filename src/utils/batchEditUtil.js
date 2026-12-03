/**
 * 同接口批量修改：替换域名 / 设置参数 / 删除参数 / 设置 JSON Body 字段（纯函数，UI 无关）。
 *
 * URL 采用「外科手术式」修改：只改命中的那一段，其余参数原样保留
 * （不走 parse → rebuild，避免把没改的参数重新编码，例如 + 变成 %20）。
 * 修改后的 Params 表按编辑器同样的规则从 URL 同步（禁用行保留）。
 */
import { syncParamsFromUrl } from './urlSync.js';

function safeDecode(s) {
  try { return decodeURIComponent(String(s).replace(/\+/g, '%20')); } catch (e) { return String(s); }
}

/** 与 urlSync.lightEncode 一致：只转义会破坏 query 结构的字符，保留 {{var}} 可读 */
function lightEncode(s) {
  return String(s ?? '').replace(/[&=#+%\s]/g, (c) => encodeURIComponent(c));
}

/** 拆出 scheme://、host、其余部分；无 scheme 时首段视为 host（如 {{baseUrl}}/api）。没有 host 返回 null */
export function hostParts(url) {
  const s = String(url || '');
  const m = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/?#\s]*)([\s\S]*)$/);
  if (m) return { prefix: m[1], host: m[2], rest: m[3] };
  const i = s.search(/[/?#]/);
  if (i > 0) return { prefix: '', host: s.slice(0, i), rest: s.slice(i) };
  return null;
}

/** 对 query 段逐个 pair 处理，fragment 原样保留 */
function editQuery(url, fn) {
  const s = String(url || '');
  const hi = s.indexOf('#');
  const hash = hi >= 0 ? s.slice(hi) : '';
  const u = hi >= 0 ? s.slice(0, hi) : s;
  const qi = u.indexOf('?');
  const base = qi < 0 ? u : u.slice(0, qi);
  const pairs = qi < 0 ? [] : u.slice(qi + 1).split('&').filter((p) => p !== '');
  const next = fn(pairs);
  return base + (next.length ? `?${next.join('&')}` : '') + hash;
}

const pairKey = (p) => safeDecode(p.indexOf('=') < 0 ? p : p.slice(0, p.indexOf('=')));
const pairValue = (p) => (p.indexOf('=') < 0 ? '' : safeDecode(p.slice(p.indexOf('=') + 1)));

/** URL 中某个参数的当前值（首个）；不存在返回 undefined */
export function queryValue(url, key) {
  let v;
  editQuery(url, (pairs) => {
    const hit = pairs.find((p) => pairKey(p) === key);
    if (hit !== undefined) v = pairValue(hit);
    return pairs;
  });
  return v;
}

// ---- JSON Body 字段：在原文上替换，保留格式、缩进与 // 注释行 ----

const SCALAR = String.raw`"(?:[^"\\\n]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null`;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isJsonBody = (req) => req && req.bodyType === 'json' && typeof req.body === 'string' && req.body.trim() !== '';

/** 找出 body 中 "key": <标量值> 的所有位置（跳过以 // 开头的注释行） */
function bodyFieldHits(body, key) {
  const re = new RegExp(`("${escRe(key)}"\\s*:\\s*)(${SCALAR})`, 'g');
  const hits = [];
  let m;
  while ((m = re.exec(body))) {
    const lineStart = body.lastIndexOf('\n', m.index) + 1;
    if (body.slice(lineStart, m.index).trim().startsWith('//')) continue;
    hits.push({ index: m.index + m[1].length, raw: m[2] });
  }
  return hits;
}

const rawToText = (raw) => (raw[0] === '"' ? (() => { try { return JSON.parse(raw); } catch (e) { return raw.slice(1, -1); } })() : raw);

/** 新值写成什么字面量：原来是字符串 → 仍写字符串；原来是数字/布尔/null → 合法则原样写，否则写成字符串 */
function toLiteral(value, oldRaw) {
  const v = String(value ?? '');
  if (oldRaw[0] !== '"' && /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)$/.test(v.trim())) return v.trim();
  return JSON.stringify(v);
}

/** 组内 JSON Body 出现过的字段名 → 出现在几条请求里（按次数降序；只统计标量值字段） */
export function bodyKeysOf(requests) {
  const m = new Map();
  const re = new RegExp(`"((?:[^"\\\\\n]|\\\\.)+)"\\s*:\\s*(?:${SCALAR})`, 'g');
  for (const r of requests || []) {
    if (!isJsonBody(r)) continue;
    const keys = new Set();
    let x;
    while ((x = re.exec(r.body))) keys.add(x[1]);
    keys.forEach((k) => m.set(k, (m.get(k) || 0) + 1));
  }
  return [...m].sort((a, b) => b[1] - a[1]);
}

/** 组内 JSON Body 请求数 */
export const jsonBodyCount = (requests) => (requests || []).filter(isJsonBody).length;

/** 域名写成「变量」或带 scheme 时（如 {{cmsopapi}}、http://1.2.3.4）连同原 scheme 一起替换，否则只换 host 部分 */
const replacesScheme = (to) => /^\{\{/.test(to) || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(to);

/** 把 "http://a:8080/" / "a:8080" 统一成 { scheme, host }，有路径时返回 null（只匹配纯域名的变量） */
function originOf(value) {
  const s = String(value || '').trim().replace(/\/+$/, '');
  const m = s.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)?([^/?#\s]+)$/);
  return m ? { scheme: (m[1] || '').toLowerCase(), host: m[2].toLowerCase() } : null;
}

/**
 * 找出值等于某个域名的环境变量，用于「改为」的一键建议（如 localhost:8080 → {{cmsopapi}}）。
 * 只认值是纯域名（可带 scheme、不带路径）的变量；scheme 不一致的也算匹配，但会标出来。
 * @returns {Array<{ key, envs: Array<{ name, value, active, schemeDiff }> }>}  命中环境多的在前；当前环境命中的优先
 */
export function envVarsForHost(environments, activeEnvId, host, scheme = '') {
  const target = originOf(String(scheme || '') + String(host || ''));
  if (!target || /\{\{/.test(host || '')) return [];
  const map = new Map();
  for (const e of environments || []) {
    for (const v of e.variables || []) {
      if (!v || !v.key || v.enabled === false) continue;
      const o = originOf(v.value);
      if (!o || o.host !== target.host) continue;
      if (!map.has(v.key)) map.set(v.key, []);
      map.get(v.key).push({
        name: e.name, value: v.value, active: e.id === activeEnvId,
        schemeDiff: !!(target.scheme && o.scheme && target.scheme !== o.scheme)
      });
    }
  }
  return [...map].map(([key, envs]) => ({ key, envs }))
    .sort((a, b) => (b.envs.some((x) => x.active) - a.envs.some((x) => x.active)) || b.envs.length - a.envs.length || a.key.localeCompare(b.key));
}

/** 组内某个 host 最常见的 scheme（用于匹配环境变量） */
export function schemeOfHost(requests, host) {
  const m = new Map();
  for (const r of requests || []) {
    const hp = hostParts(r.url);
    if (hp && hp.host === host) m.set(hp.prefix, (m.get(hp.prefix) || 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1]).map(([p]) => p)[0] || '';
}

/** 组内出现过的域名 → 次数（按次数降序） */
export function hostsOf(requests) {
  const m = new Map();
  for (const r of requests || []) {
    const hp = hostParts(r.url);
    const h = hp ? hp.host : '';
    m.set(h, (m.get(h) || 0) + 1);
  }
  return [...m].sort((a, b) => b[1] - a[1]);
}

/** 组内出现过的参数名 → 出现在几条请求里（按次数降序） */
export function paramKeysOf(requests) {
  const m = new Map();
  for (const r of requests || []) {
    const keys = new Set();
    editQuery(r.url, (pairs) => { pairs.forEach((p) => keys.add(pairKey(p))); return pairs; });
    keys.forEach((k) => m.set(k, (m.get(k) || 0) + 1));
  }
  return [...m].filter(([k]) => k).sort((a, b) => b[1] - a[1]);
}

/**
 * 对单条请求应用一项修改。
 * @param {object} req
 * @param {object} op  { type: 'host', from: string|null(=全部), to }
 *                     { type: 'setParam', key, value, addIfMissing }
 *                     { type: 'removeParam', key }
 *                     { type: 'setBody', key, value }  JSON Body 中所有同名标量字段（任意层级）
 * @returns {{ url: string, params: Array, before: string, after: string } | null}  null = 不适用 / 无变化
 */
export function applyBatchOp(req, op) {
  if (!req || !op) return null;
  const url = String(req.url || '');
  let next = url;
  let before = '';
  let after = '';

  if (op.type === 'host') {
    const to = String(op.to || '').trim().replace(/\/+$/, '');
    const hp = hostParts(url);
    if (!to || !hp) return null;
    if (op.from != null && hp.host !== op.from) return null;
    const whole = replacesScheme(to);
    next = (whole ? '' : hp.prefix) + to + hp.rest;
    if (next === url) return null;
    before = whole ? (hp.prefix + hp.host) || '（无）' : hp.host || '（无）';
    after = to;
  } else if (op.type === 'setParam') {
    const key = String(op.key || '').trim();
    if (!key) return null;
    const value = String(op.value ?? '');
    let found = false;
    next = editQuery(url, (pairs) => {
      const out = pairs.map((p) => {
        if (pairKey(p) !== key) return p;
        if (!found) before = pairValue(p);
        found = true;
        const eq = p.indexOf('=');
        return `${eq < 0 ? p : p.slice(0, eq)}=${lightEncode(value)}`;
      });
      if (!found && op.addIfMissing) out.push(`${lightEncode(key)}=${lightEncode(value)}`);
      return out;
    });
    if (!found && !op.addIfMissing) return null;
    before = found ? `${key}=${before}` : '（无）';
    after = `${key}=${value}`;
  } else if (op.type === 'removeParam') {
    const key = String(op.key || '').trim();
    if (!key) return null;
    let found = false;
    next = editQuery(url, (pairs) => pairs.filter((p) => {
      if (pairKey(p) !== key) return true;
      if (!found) before = `${key}=${pairValue(p)}`;
      found = true;
      return false;
    }));
    if (!found) return null;
    after = '（删除）';
  } else if (op.type === 'setBody') {
    const key = String(op.key || '').trim();
    if (!key || !isJsonBody(req)) return null;
    const hits = bodyFieldHits(req.body, key);
    if (!hits.length) return null;
    let body = req.body;
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      const h = hits[i];
      body = body.slice(0, h.index) + toLiteral(op.value, h.raw) + body.slice(h.index + h.raw.length);
    }
    if (body === req.body) return null;
    const lit = toLiteral(op.value, hits[0].raw);
    return {
      url,
      params: req.params || [],
      body,
      before: `${key}: ${hits[0].raw}${hits.length > 1 ? ` 等 ${hits.length} 处` : ''}`,
      after: `${key}: ${lit}`,
      beforeText: rawToText(hits[0].raw)
    };
  } else {
    return null;
  }

  if (next === url) return null;
  // Params 表：有内容时按编辑器规则从新 URL 同步（禁用行保留；删除参数时同名禁用行一起删）
  let params = req.params || [];
  if (params.length) {
    // 编辑器的 Params 表不含 #fragment，同步前去掉，避免拼进最后一个参数值
    const hi = next.indexOf('#');
    params = syncParamsFromUrl(hi >= 0 ? next.slice(0, hi) : next, params);
    if (op.type === 'removeParam') params = params.filter((p) => !(p.enabled === false && p.key === String(op.key).trim()));
  }
  return { url: next, params, before, after };
}
