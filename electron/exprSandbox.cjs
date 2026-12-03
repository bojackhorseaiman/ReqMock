/**
 * 响应查询表达式沙箱（主进程）：在本地对完整响应执行 AI 生成（或用户手写）的 `data => ...` 表达式。
 *
 * 隔离措施：
 *   - 独立 V8 上下文，全局对象为 Object.create(null)：没有 require / process / fetch，
 *     也拿不到外部对象（规避经典的 this.constructor.constructor 逃逸）
 *   - 响应体以原始字符串传入，在上下文内 JSON.parse，表达式只接触内部对象
 *   - 禁止 eval / new Function 动态生成代码（codeGeneration.strings=false）
 *   - 同步超时 2 秒；microtaskMode=afterEvaluate 防止借 Promise 微任务绕过超时；不支持异步表达式
 *   - 结果在上下文内 JSON.stringify 后以字符串带出，外部不持有内部对象引用
 * 注意：vm 不是安全沙箱的绝对边界，此处防的是“模型写错/写坏的表达式”，而非恶意攻击者。
 */
const vm = require('vm');

const DEFAULT_TIMEOUT = 2000;
const MAX_EXPR = 4000;
/** 返回给渲染层的结果最大字符数，超出截断（结果仍完整统计数量） */
const MAX_OUTPUT = 2 * 1024 * 1024;
const SEP = '\u0001';

/**
 * @param {string} expr     形如 `data => data.list.filter(x => x.id > 1)` 的函数表达式
 * @param {string} bodyText 完整响应体文本（JSON）
 * @returns {{ok:boolean, error?:string, json?:string, type?:string, count?:number|null, ms?:number, truncated?:boolean, size?:number}}
 */
function evalExpr(expr, bodyText, { timeout = DEFAULT_TIMEOUT } = {}) {
  const src = String(expr || '').trim();
  if (!src) return { ok: false, error: '表达式为空' };
  if (src.length > MAX_EXPR) return { ok: false, error: `表达式过长（>${MAX_EXPR} 字符）` };
  if (typeof bodyText !== 'string' || !bodyText.trim()) return { ok: false, error: '响应体为空' };

  const code = [
    '"use strict";',
    '(function () {',
    '  var data;',
    '  try { data = JSON.parse(__src); } catch (e) { throw new Error("响应体不是合法 JSON：" + e.message); }',
    `  var __f = (${src}\n);`,
    '  if (typeof __f !== "function") throw new Error("表达式必须是函数，形如 data => data.list");',
    '  var __r = __f(data);',
    '  if (__r && typeof __r.then === "function") throw new Error("不支持异步表达式");',
    '  var __t = __r === null ? "null" : Array.isArray(__r) ? "array" : typeof __r;',
    '  var __n = Array.isArray(__r) ? __r.length : (__r && typeof __r === "object" ? Object.keys(__r).length : null);',
    '  var __s = JSON.stringify(__r === undefined ? null : __r);',
    `  return __t + "${SEP}" + __n + "${SEP}" + (__s === undefined ? "null" : __s);`,
    '})()'
  ].join('\n');

  let script;
  try {
    script = new vm.Script(code, { filename: 'ai-query.js' });
  } catch (e) {
    return { ok: false, error: `表达式语法错误：${(e && e.message) || e}` };
  }

  const ctx = vm.createContext(Object.create(null), {
    name: 'reqmock-ai-query',
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate'
  });
  ctx.__src = bodyText;

  const t0 = Date.now();
  let raw;
  try {
    raw = script.runInContext(ctx, { timeout, breakOnSigint: false });
  } catch (e) {
    const timedOut = e && (e.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(String(e.message)));
    return { ok: false, ms: Date.now() - t0, error: timedOut ? `执行超时（>${timeout}ms），请缩小范围或简化表达式` : `执行出错：${(e && e.message) || String(e)}` };
  }
  const ms = Date.now() - t0;
  if (typeof raw !== 'string') return { ok: false, ms, error: '执行结果异常' };

  const i1 = raw.indexOf(SEP);
  const i2 = raw.indexOf(SEP, i1 + 1);
  const type = raw.slice(0, i1);
  const nText = raw.slice(i1 + 1, i2);
  let json = raw.slice(i2 + 1);
  const size = json.length;
  const truncated = size > MAX_OUTPUT;
  if (truncated) json = json.slice(0, MAX_OUTPUT);
  return { ok: true, ms, type, count: nText === 'null' ? null : Number(nText), json, size, truncated };
}

module.exports = { evalExpr, DEFAULT_TIMEOUT, MAX_OUTPUT };
