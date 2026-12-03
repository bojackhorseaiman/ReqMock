/**
 * AI 上下文打包（渲染层）：负责「控体积」。
 * 脱敏统一在主进程 aiPrompts.redactContext 执行，这里不重复处理。
 *
 * 原则：能在本地算的不交给模型 —— 大响应只发字段结构 + 少量样例，
 * 需要对完整数据求值的（如过滤表达式）由模型产出表达式，在本地执行。
 */

/** 单个字符串最长保留字符数 */
const STR_MAX = 200;
/** 数组保留的样例条数 */
const ARRAY_SAMPLES = 2;
/** 小于该字符数的响应体直接整体发送 */
export const SMALL_BODY_CHARS = 20000;

/** 截断长文本 */
export function clampText(s, max = STR_MAX) {
  const t = String(s ?? '');
  return t.length > max ? `${t.slice(0, max)}…（共 ${t.length} 字符）` : t;
}

/**
 * 压缩 JSON：结构不变，数组只留前 N 条 + 计数标记，长字符串截断，限制深度。
 * 用于给模型看「长什么样」，而不是全部数据。
 */
export function shrinkJson(value, { arrayItems = ARRAY_SAMPLES, strMax = STR_MAX, maxDepth = 8 } = {}, depth = 0) {
  if (typeof value === 'string') return clampText(value, strMax);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= maxDepth) return Array.isArray(value) ? `[…${value.length} 项]` : '{…}';
  if (Array.isArray(value)) {
    const head = value.slice(0, arrayItems).map((v) => shrinkJson(v, { arrayItems, strMax, maxDepth }, depth + 1));
    if (value.length > arrayItems) head.push(`…另 ${value.length - arrayItems} 项（共 ${value.length}）`);
    return head;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = shrinkJson(v, { arrayItems, strMax, maxDepth }, depth + 1);
  return out;
}

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `array(${v.length})`;
  return typeof v;
}

/**
 * 字段结构清单：["$.data.list[] : array(40)", "$.data.list[].id : number", …]
 * 数组按前若干项合并字段（并集），去重后按出现顺序输出。
 */
export function fieldPaths(value, { limit = 400, arrayScan = 20 } = {}) {
  const seen = new Map();
  const walk = (v, path, depth) => {
    if (seen.size >= limit || depth > 12) return;
    const t = typeOf(v);
    if (!seen.has(path)) seen.set(path, new Set());
    seen.get(path).add(t.startsWith('array') ? 'array' : t);
    if (Array.isArray(v)) {
      if (!seen.has(`${path}#len`)) seen.set(`${path}#len`, new Set());
      seen.get(`${path}#len`).add(v.length);
      v.slice(0, arrayScan).forEach((item) => walk(item, `${path}[]`, depth + 1));
    } else if (v && typeof v === 'object') {
      for (const [k, child] of Object.entries(v)) walk(child, `${path}.${k}`, depth + 1);
    }
  };
  walk(value, '$', 0);
  const lines = [];
  for (const [path, types] of seen) {
    if (path.endsWith('#len')) continue;
    let desc = [...types].join('|');
    const lens = seen.get(`${path}#len`);
    if (lens) desc = desc.replace('array', `array(${[...lens].length === 1 ? [...lens][0] : `${Math.min(...lens)}~${Math.max(...lens)}`})`);
    lines.push(`${path} : ${desc}`);
  }
  return lines;
}

/** 安全解析 JSON；失败返回 undefined */
export function tryParseJson(text) {
  if (typeof text !== 'string' || !text.trim()) return undefined;
  try { return JSON.parse(text); } catch (e) { return undefined; }
}

/**
 * 打包一次请求（脱敏由主进程统一做）。
 * body 小于阈值原样带上，否则只带压缩后的结构。
 */
export function buildRequestContext(req) {
  if (!req) return null;
  const enabled = (rows) => (rows || []).filter((r) => r && r.key && r.enabled !== false).map((r) => ({ key: r.key, value: clampText(r.value) }));
  const bodyJson = req.bodyType === 'json' ? tryParseJson(req.body) : undefined;
  return {
    method: req.method,
    url: clampText(req.url, 2000),
    params: enabled(req.params),
    headers: enabled(req.headers),
    bodyType: req.bodyType,
    body: req.bodyType === 'none' ? undefined
      : bodyJson !== undefined ? shrinkJson(bodyJson, { arrayItems: 5 })
        : clampText(req.body, 4000)
  };
}

/**
 * 打包一次响应：小响应整体发送；大响应只发字段结构 + 压缩样例。
 * @param {object} response ResponsePanel 使用的响应对象
 * @param {object} opts { full: 强制整体发送（仍受主进程总上限约束） }
 */
export function buildResponseContext(response, { full = false } = {}) {
  if (!response) return null;
  const headers = response.headers || {};
  const contentType = headers['content-type'] || headers['Content-Type'] || '';
  const body = typeof response.body === 'string' ? response.body : '';
  const json = tryParseJson(body);
  const base = {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    error: response.ok ? undefined : clampText(response.error, 1000),
    contentType,
    timeMs: response.timeMs,
    sizeChars: body.length
  };
  if (json === undefined) {
    return { ...base, bodyKind: 'text', body: clampText(body, full ? SMALL_BODY_CHARS : 4000) };
  }
  if (full || body.length <= SMALL_BODY_CHARS) {
    return { ...base, bodyKind: 'json', body: json };
  }
  return { ...base, bodyKind: 'json-summary', fields: fieldPaths(json), sample: shrinkJson(json) };
}

/**
 * 拆分模型输出：说明文字 + 结构化结果块。
 * 流式过程中 ```json 块尚未闭合时也把它从说明里隐去，避免半截 JSON 闪现。
 */
export function splitAiText(text) {
  const s = String(text || '');
  const idx = s.lastIndexOf('```json');
  if (idx < 0) return { prose: s.trim(), jsonText: '' };
  const rest = s.slice(idx + 7);
  const end = rest.indexOf('```');
  return {
    prose: s.slice(0, idx).trim(),
    jsonText: (end < 0 ? rest : rest.slice(0, end)).trim(),
    closed: end >= 0
  };
}
