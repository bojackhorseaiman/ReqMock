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

/** 深度脱敏：返回新对象，不修改入参 */
function redactDeep(value, keys, depth = 0) {
  if (depth > 40 || value === null || typeof value !== 'object') {
    return typeof value === 'string' && /^https?:\/\/.+\?/.test(value) ? redactUrl(value, keys) : value;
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
  }
};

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
  redactContext, redactDeep, redactUrl,
  getTask, buildMessages, parseResult
};
