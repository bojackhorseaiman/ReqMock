/**
 * AI 任务注册表：各任务的提示词模板 + 输出约定 + 发送前脱敏。
 *
 * 输出约定（所有任务统一）：
 *   先用中文给出简短说明，最后必须附且只附一个 ```json 代码块作为结构化结果，
 *   渲染层据此做「预览 → 一键应用」。解析失败时退化为纯文本展示。
 *
 * 脱敏在主进程统一执行（任何调用方都绕不过去）：
 *   - 对象键名命中 → 值替换为 ***
 *   - [{key, value}] 形式的请求头/参数行，key 命中 → value 替换为 ***
 *   - URL 查询串中参数名命中 → 值替换为 ***
 */

/** 与渲染层 themeUtil.AI_DEFAULT_REDACT 保持一致：默认只脱敏认证类请求头 */
const AI_DEFAULT_REDACT = ['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key', 'x-auth-token', 'x-access-token'];

/** 发给模型的上下文上限（字符），超出截断，防止误把超大响应整块发出 */
const MAX_CONTEXT_CHARS = 60000;

const MASK = '***';

function redactKeySet(ai) {
  const extra = String((ai && ai.redactKeys) || '')
    .split(/[,，\s]+/).map((k) => k.trim().toLowerCase()).filter(Boolean);
  return new Set([...AI_DEFAULT_REDACT, ...extra]);
}

function redactUrl(url, keys) {
  if (typeof url !== 'string' || url.indexOf('?') < 0) return url;
  const qi = url.indexOf('?');
  const hi = url.indexOf('#', qi);
  const query = url.slice(qi + 1, hi < 0 ? undefined : hi);
  const masked = query.split('&').map((pair) => {
    const ei = pair.indexOf('=');
    const name = ei < 0 ? pair : pair.slice(0, ei);
    let decoded = name;
    try { decoded = decodeURIComponent(name); } catch (e) { /* 保持原样 */ }
    return ei >= 0 && keys.has(decoded.toLowerCase()) ? `${name}=${MASK}` : pair;
  }).join('&');
  return url.slice(0, qi + 1) + masked + (hi < 0 ? '' : url.slice(hi));
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 文本中的结构化键值脱敏："key": value / key=value / Key: value（行首） */
function redactText(s, keys) {
  const lower = s.toLowerCase();
  let out = s;
  for (const k of keys) {
    if (!lower.includes(k)) continue;
    const e = escRe(k);
    out = out
      .replace(new RegExp(`("${e}"\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|[^,}\\]\\s]+)`, 'gi'), `$1"${MASK}"`)
      .replace(new RegExp(`([?&]${e}=)[^&\\s"]*`, 'gi'), `$1${MASK}`)
      .replace(new RegExp(`(^|\\n)([ +\\-]?\\s*${e}\\s*:\\s*)[^\\n]*`, 'gi'), `$1$2${MASK}`);
  }
  return out;
}

function redactString(s, keys) {
  if (/^https?:\/\/.+\?/.test(s)) return redactUrl(s, keys);
  return redactText(s, keys);
}

/** 差异示例 { at: '$.data.deviceId', old, new }：按路径末段字段名判断 */
function lastSegment(path) {
  const seg = String(path).split('.').pop() || '';
  return seg.replace(/\[\]$/, '').toLowerCase();
}

/** 深度脱敏：返回新对象，不修改入参 */
function redactDeep(value, keys, depth = 0) {
  if (typeof value === 'string') return redactString(value, keys);
  if (depth > 40 || value === null || typeof value !== 'object') return value;
  if (!Array.isArray(value) && typeof value.at === 'string' && ('old' in value || 'new' in value) && keys.has(lastSegment(value.at))) {
    return { ...value, old: MASK, new: MASK };
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      // 请求头 / 参数行：{ key, value, enabled }
      if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.key === 'string' && 'value' in item) {
        return keys.has(item.key.toLowerCase()) ? { ...item, value: MASK } : { ...item, value: redactDeep(item.value, keys, depth + 1) };
      }
      return redactDeep(item, keys, depth + 1);
    });
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = keys.has(String(k).toLowerCase()) ? MASK : redactDeep(v, keys, depth + 1);
  }
  return out;
}

/** 根据设置决定是否脱敏；redact=false 时原样返回（适合内网模型网关） */
function redactContext(context, ai) {
  if (ai && ai.redact === false) return context;
  return redactDeep(context, redactKeySet(ai));
}

const SYS_BASE = [
  '你是 ReqMock（桌面 API 调试工具）内置的接口调试助手，用户是做搜索 / 媒资方向接口开发的工程师。',
  '要求：用中文；结论先行、不复述输入；字段名、路径、表达式保持原样；不确定时直说依据不足。',
  '上下文中值为 *** 的是已脱敏字段，不要猜测其原值。',
  '输出格式：先给简短说明（纯文本或简单分点），最后必须附且只附一个 ```json 代码块，内容严格符合本任务给定的 JSON 结构。'
].join('\n');

/**
 * 任务注册表。新增任务只需在此登记：
 *   title  抽屉标题
 *   system 任务专属系统提示（会拼在 SYS_BASE 之后）
 *   user(ctx) 生成用户消息
 */
const TASKS = {
  /** 连接自检：验证 Base URL / Key / 模型 / 流式 / 结构化解析整条链路 */
  ping: {
    title: 'AI 连接测试',
    system: '这是一次连通性测试。用一句话确认你已就绪，并说明你是哪个模型。JSON 结构：{"ok": true, "model": "模型名称", "message": "一句话"}',
    user: (ctx) => `连通性测试，客户端版本 ${ctx && ctx.appVersion ? ctx.appVersion : 'dev'}。`
  },

  /** 新旧接口对比解读：差异已在本地算好，模型只做语义归纳与回归结论 */
  'diff-explain': {
    title: 'AI 对比解读',
    system: [
      '解读两份接口响应的差异，用于新老接口 / 重构前后的回归判断。通常左侧是旧接口或基准，右侧是新接口或当前结果。',
      '差异已在本地精确算好（字段级差异按路径模式聚合、数组下标归一为 []、仅一侧存在的字段、列表按 id 比对的成员与顺序信号），不要逐条复述，要归纳语义：',
      '1) 结构变化：新增 / 缺失字段及影响；2) 值变化：区分业务含义变化（状态、数量、过滤结果、排序策略）与可忽略的抖动（时间戳、traceId、签名、缓存时间、随机推荐、耗时）；',
      '3) 列表差异：条数、成员、顺序——若 sameOrder=false 但成员一致，说明只是排序变化；4) 若涉及 _filter 字段，重点解读过滤条件差异；',
      '5) 给出回归结论 verdict：consistent（无实质差异）/ acceptable（有差异但可解释、不影响业务）/ inconsistent（存在需修复或需确认的差异）。',
      '说明文字控制在 300 字内。',
      'JSON 结构：{"verdict":"consistent|acceptable|inconsistent","summary":"一句话结论","groups":[{"type":"added|removed|changed|list|type","title":"简述","paths":["$.a.b"],"impact":"high|medium|low","note":"原因判断与影响"}],"ignorable":[{"path":"$.x","reason":"为何可忽略"}],"suggestions":["下一步要核对的具体参数/接口/环境"]}'
    ].join('\n'),
    user: (c) => formatDiffContext(c)
  },

  /** 用自然语言查响应：模型只写表达式，在本地沙箱对完整响应执行（完整数据不发给模型） */
  'resp-query': {
    title: 'AI 查询响应',
    system: [
      '根据用户的自然语言问题，为给定的 JSON 响应写一个 JavaScript 箭头函数表达式 data => ...，data 是完整的响应 JSON（即字段结构中的 $）。',
      '表达式会在本地隔离环境中对完整数据执行：只能用纯同步 JS（Array / Object / JSON / Math / String / Number / Date / RegExp），不能用 require、process、fetch、eval、async/await。',
      '字段路径以【字段结构】为准，[] 表示数组元素，括号内是数组长度；样例只截取了部分数据，不要依据样例推断数量或枚举全部取值。',
      '对可能缺失的中间字段用 ?. 和 ?? 防御；字符串比较时注意数字与字符串类型（必要时 String(x) 统一）。',
      '返回值必须可 JSON 序列化：筛选类返回数组（保留整条记录或问题关心的关键字段），计数类返回数字，分组统计返回对象；问题含“前 N 个”时用 slice。',
      '问题含糊时选最合理的解释并在 explain 中说明。说明文字控制在 80 字内。',
      'JSON 结构：{"expr":"data => ...","returns":"array|number|object|string|boolean","explain":"一句话说明表达式做了什么"}'
    ].join('\n'),
    user: (c) => [
      `【问题】${c.question || ''}`,
      `【响应】Content-Type: ${c.contentType || '未知'}，大小 ${c.sizeChars || 0} 字符`,
      '【字段结构】（$ 即 data）',
      ...(c.fields || []),
      `【结构样例】${JSON.stringify(c.sample)}`
    ].join('\n')
  }
};

const j = (v) => JSON.stringify(v);

/** 把 diff-explain 上下文组织成可读的分节文本（省 token，也便于模型对齐路径） */
function formatDiffContext(c) {
  const out = [`对比对象：左 = ${c.leftLabel || '旧/基准'}；右 = ${c.rightLabel || '新/当前'}`];
  if (c.mode === 'text') {
    const st = c.stats || {};
    out.push(`【模式】文本对比（至少一侧不是 JSON）。新增 ${st.added || 0} 行，删除 ${st.removed || 0} 行。`);
    out.push('【差异片段】（+ 右侧新增，- 左侧独有，… 省略相同内容）', c.hunks || '');
    return out.join('\n');
  }
  const st = c.stats || {};
  out.push(`【统计】字段级差异 ${st.diffCount || 0} 处，聚合为 ${st.patterns || 0} 类（已过滤 signatureServer、traceSign 等已知抖动字段）。`);
  out.push('【差异聚合】路径 | 类型(added=右侧新增 removed=右侧缺失 changed=值变化 type=类型变化) | 次数 | 示例(旧 → 新)');
  for (const g of c.diffGroups || []) {
    const ex = (g.examples || []).map((e) => `${e.old} → ${e.new}`).join(' ; ');
    out.push(`${g.path} | ${g.kind} | ${g.count} | ${ex}`);
  }
  if (c.truncatedGroups) out.push(`…另有 ${c.truncatedGroups} 类差异未列出`);
  if ((c.arraySignals || []).length) {
    out.push('【列表信号】lenOld/lenNew=条数，idKey=比对字段，onlyOld/onlyNew=仅一侧存在的条数，sameOrder=共同成员顺序是否一致');
    for (const s of c.arraySignals) out.push(j(s));
  }
  if ((c.fieldsOnlyLeft || []).length) out.push(`【仅左侧存在的字段】${c.fieldsOnlyLeft.join(', ')}`);
  if ((c.fieldsOnlyRight || []).length) out.push(`【仅右侧存在的字段】${c.fieldsOnlyRight.join(', ')}`);
  out.push(`【左侧结构样例】${j(c.leftSample)}`);
  out.push(`【右侧结构样例】${j(c.rightSample)}`);
  return out.join('\n');
}

function getTask(kind) {
  return TASKS[kind] || null;
}

function clampContext(text) {
  return text.length > MAX_CONTEXT_CHARS ? text.slice(0, MAX_CONTEXT_CHARS) + '\n…（上下文过长已截断）' : text;
}

/** 组装 messages；未知任务返回 null */
function buildMessages(kind, context) {
  const task = getTask(kind);
  if (!task) return null;
  const user = clampContext(String(task.user(context || {})));
  return [
    { role: 'system', content: `${SYS_BASE}\n\n【本任务】${task.system}` },
    { role: 'user', content: user }
  ];
}

/** 从模型完整输出中取最后一个 ```json 代码块（兜底取最后一个平衡的 {...}） */
function parseResult(text) {
  const s = String(text || '');
  const fences = [...s.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)];
  for (let i = fences.length - 1; i >= 0; i--) {
    try { return JSON.parse(fences[i][1].trim()); } catch (e) { /* 继续尝试更前一个 */ }
  }
  const last = s.lastIndexOf('}');
  if (last < 0) return null;
  let depth = 0;
  for (let i = last; i >= 0; i--) {
    if (s[i] === '}') depth++;
    else if (s[i] === '{' && --depth === 0) {
      try { return JSON.parse(s.slice(i, last + 1)); } catch (e) { return null; }
    }
  }
  return null;
}

module.exports = {
  AI_DEFAULT_REDACT, MAX_CONTEXT_CHARS,
  redactContext, redactDeep, redactUrl, redactText,
  getTask, buildMessages, parseResult
};
