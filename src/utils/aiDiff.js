/**
 * AI 对比解读的上下文打包（全部在本地计算，模型只做语义归纳）。
 *
 * JSON 模式：
 *   - 复用 responseDiff.diffJson 的字段级差异（已过滤 signatureServer / traceSign 等抖动字段）
 *   - 按路径模式聚合：数组下标归一为 []，同一模式只给计数 + 3 个示例，避免逐条罗列
 *   - 仅一侧存在的字段（字段结构集合求差）
 *   - 列表信号：长度、按 id 类字段比对的成员差异与顺序是否一致
 *     （diffJson 按下标对比，列表重排会产生大量噪声，这里给模型一个“只是顺序变了”的明确依据）
 * 文本模式：任一侧不是 JSON 时，给行级差异片段（带少量上下文）。
 */
import { diffJson, DIFF_NOISE, fmtDiffValue } from './responseDiff.js';
import { fieldPaths, shrinkJson, tryParseJson } from './aiContext.js';
import { diffLines, diffStats } from './diffUtil.js';

const MAX_GROUPS = 200;
const VALUE_MAX = 120;
const ID_KEYS = ['id', 'mediaId', 'media_id', 'programId', 'program_id', 'contentId', 'content_id', 'code', 'key', 'uuid', 'vid'];

/** $.data.list.0.title → $.data.list[].title */
const normPath = (p) => p.replace(/\.(\d+)(?=\.|$)/g, '[]');

const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function classify(a, b) {
  if (a === '(无)') return 'added';
  if (b === '(无)') return 'removed';
  return kindOf(a) !== kindOf(b) ? 'type' : 'changed';
}

/** 字段级差异按「路径模式 + 类型」聚合，按出现次数降序 */
export function aggregateDiffs(diffs) {
  const map = new Map();
  for (const [path, a, b] of diffs) {
    const pattern = normPath(path);
    const kind = classify(a, b);
    const k = `${pattern}|${kind}`;
    if (!map.has(k)) map.set(k, { path: pattern, kind, count: 0, examples: [] });
    const g = map.get(k);
    g.count++;
    if (g.examples.length < 3) g.examples.push({ at: path, old: fmtDiffValue(a, VALUE_MAX), new: fmtDiffValue(b, VALUE_MAX) });
  }
  return [...map.values()].sort((x, y) => y.count - x.count);
}

function pickIdKey(a, b) {
  const head = [...a.slice(0, 5), ...b.slice(0, 5)].filter((x) => x && typeof x === 'object' && !Array.isArray(x));
  if (!head.length) return null;
  return ID_KEYS.find((k) => head.every((x) => x[k] !== undefined && x[k] !== null && typeof x[k] !== 'object')) || null;
}

/** 并行遍历两侧，收集有差异的列表信号（按路径去重，最多 30 条） */
export function arraySignals(a, b, path = '$', out = [], depth = 0) {
  if (out.length >= 30 || depth > 10 || !a || !b || typeof a !== 'object' || typeof b !== 'object') return out;
  if (Array.isArray(a) && Array.isArray(b)) {
    const sig = { path, lenOld: a.length, lenNew: b.length };
    const idKey = pickIdKey(a, b);
    if (idKey) {
      const ia = a.map((x) => x && x[idKey]).filter((v) => v !== undefined && v !== null).map(String);
      const ib = b.map((x) => x && x[idKey]).filter((v) => v !== undefined && v !== null).map(String);
      const sa = new Set(ia);
      const sb = new Set(ib);
      const onlyOld = ia.filter((x) => !sb.has(x));
      const onlyNew = ib.filter((x) => !sa.has(x));
      Object.assign(sig, {
        idKey,
        onlyOld: onlyOld.length, onlyNew: onlyNew.length,
        onlyOldSample: onlyOld.slice(0, 5), onlyNewSample: onlyNew.slice(0, 5),
        sameOrder: ia.filter((x) => sb.has(x)).join('\u0001') === ib.filter((x) => sa.has(x)).join('\u0001')
      });
    }
    const differs = sig.lenOld !== sig.lenNew || (idKey && (sig.onlyOld || sig.onlyNew || !sig.sameOrder));
    if (differs && !out.some((s) => s.path === path)) out.push(sig);
    // 列表内的嵌套列表只看首项，避免同一路径重复
    if (a.length && b.length) arraySignals(a[0], b[0], `${path}[]`, out, depth + 1);
    return out;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return out;
  for (const k of Object.keys(a)) {
    if (DIFF_NOISE.has(k) || !(k in b)) continue;
    arraySignals(a[k], b[k], `${path}.${k}`, out, depth + 1);
  }
  return out;
}

function fieldSet(json) {
  return new Set(fieldPaths(json, { limit: 800 }).map((l) => l.split(' : ')[0]));
}

/** 压缩样例：保持对象形式（主进程才能按字段名脱敏），过大时再降深度 */
function sampleOf(json) {
  let s = shrinkJson(json, { arrayItems: 1 });
  if (JSON.stringify(s).length > 8000) s = shrinkJson(json, { arrayItems: 1, maxDepth: 4, strMax: 80 });
  return s;
}

function buildJsonContext(a, b, labels) {
  const diffs = diffJson(a, b);
  const groups = aggregateDiffs(diffs);
  const fa = fieldSet(a);
  const fb = fieldSet(b);
  return {
    mode: 'json',
    ...labels,
    stats: { diffCount: diffs.length, patterns: groups.length },
    diffGroups: groups.slice(0, MAX_GROUPS),
    truncatedGroups: Math.max(0, groups.length - MAX_GROUPS),
    fieldsOnlyLeft: [...fa].filter((p) => !fb.has(p)).slice(0, 80),
    fieldsOnlyRight: [...fb].filter((p) => !fa.has(p)).slice(0, 80),
    arraySignals: arraySignals(a, b),
    leftSample: sampleOf(a),
    rightSample: sampleOf(b)
  };
}

/** 文本差异：只保留变更行及上下各 2 行上下文，最多 300 行 */
function buildTextContext(left, right, labels) {
  const diff = diffLines(left, right);
  const keep = new Set();
  diff.forEach((d, i) => {
    if (d.type !== 'same') for (let j = Math.max(0, i - 2); j <= Math.min(diff.length - 1, i + 2); j++) keep.add(j);
  });
  const out = [];
  let last = -1;
  [...keep].sort((x, y) => x - y).forEach((i) => {
    if (out.length >= 300) return;
    if (last >= 0 && i > last + 1) out.push('…');
    const d = diff[i];
    out.push(`${d.type === 'add' ? '+' : d.type === 'del' ? '-' : ' '} ${String(d.text).slice(0, 300)}`);
    last = i;
  });
  const st = diffStats(diff);
  return { mode: 'text', ...labels, stats: { added: st.added, removed: st.removed }, hunks: out.join('\n') };
}

/**
 * 对比上下文：两侧都能解析为 JSON 走字段级模式，否则走文本模式。
 * @returns {object|null} 两侧完全一致时返回 null（无需调用模型）
 */
export function buildDiffContext(leftText, rightText, { leftLabel = '左侧（旧/基准）', rightLabel = '右侧（新/当前）' } = {}) {
  const labels = { leftLabel, rightLabel };
  const a = tryParseJson(leftText);
  const b = tryParseJson(rightText);
  if (a !== undefined && b !== undefined) {
    const ctx = buildJsonContext(a, b, labels);
    return ctx.stats.diffCount === 0 && ctx.arraySignals.length === 0 ? null : ctx;
  }
  if (String(leftText ?? '') === String(rightText ?? '')) return null;
  return buildTextContext(String(leftText ?? ''), String(rightText ?? ''), labels);
}
