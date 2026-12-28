/**
 * 快速操作中心（Spotlight）的纯逻辑：
 *   - 模糊搜索：支持空格拆分多关键词、名称/关键词/方法/路径/URL 跨字段匹配
 *   - 最近使用：稳定 id 记忆，置顶且去重
 *   - 分组视图：无关键词时展示“最近使用 → 快捷操作 → 最近请求”
 */

export const PALETTE_RECENT_KEY = 'reqmock.palette.recent.v1';
export const PALETTE_RECENT_LIMIT = 8;

export const PALETTE_SECTIONS = {
  recent: '最近使用',
  command: '快捷操作',
  request: '集合请求',
  env: '环境',
  mock: 'Mock 路由',
  tool: '分析工具',
  history: '历史请求'
};

const TYPE_PRIORITY = { command: 0, request: 1, env: 2, mock: 3, tool: 4, history: 5 };

/** 最近使用：把 id 移到最前并去重，限长 */
export function addRecentId(ids, id, limit = PALETTE_RECENT_LIMIT) {
  if (!id) return (ids || []).slice(0, limit);
  return [id, ...(ids || []).filter((x) => x !== id)].slice(0, limit);
}

export function loadRecentIds(storage, key = PALETTE_RECENT_KEY) {
  try {
    const raw = storage && typeof storage.getItem === 'function' ? storage.getItem(key) : null;
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string').slice(0, PALETTE_RECENT_LIMIT) : [];
  } catch (e) {
    return [];
  }
}

export function saveRecentIds(ids, storage, key = PALETTE_RECENT_KEY) {
  try {
    if (storage && typeof storage.setItem === 'function') {
      storage.setItem(key, JSON.stringify((ids || []).slice(0, PALETTE_RECENT_LIMIT)));
    }
  } catch (e) { /* 隐私模式/配额满时不影响使用 */ }
}

/**
 * 单字段匹配评分：越小越相关，-1 为不匹配。
 * 依次尝试：完全相等 → 前缀 → 连续子串（词边界优先）→ 字符子序列。
 */
export function matchText(raw, token, allowFuzzy = true) {
  const text = String(raw ?? '').toLowerCase();
  const term = String(token ?? '').toLowerCase();
  if (!term) return 0;
  if (!text) return -1;
  if (text === term) return 0;
  if (text.startsWith(term)) return 4;
  const direct = text.indexOf(term);
  if (direct > 0) {
    const boundary = /[\s/\-_.:]/.test(text[direct - 1]);
    return boundary ? 12 : 22;
  }
  if (!allowFuzzy) return -1;
  // 子序列匹配（例如 "gt" 命中 "GET"、"stg" 命中 "设置" 的英文关键词 settings）
  let ti = 0;
  let first = -1;
  let prev = -1;
  let gaps = 0;
  for (let i = 0; i < text.length && ti < term.length; i += 1) {
    if (text[i] !== term[ti]) continue;
    if (first < 0) first = i;
    if (prev >= 0) gaps += i - prev - 1;
    prev = i;
    ti += 1;
  }
  if (ti === term.length) return 60 + first + gaps;
  return -1;
}

/** 计算条目对全部关键词的匹配分；任一关键词无匹配返回 -1 */
export function scorePaletteItem(item, tokens) {
  if (!tokens.length) return 0;
  const keywordText = Array.isArray(item.keywords) ? item.keywords.join(' ') : (item.keywords || '');
  // 只有标题、关键词、方法允许子序列模糊匹配；路径/URL 必须连续命中，
  // 否则 "zz" 这类字符会从长 URL 里拼出大量无关结果。
  const fields = [
    [item.label, 0, true],
    [keywordText, 5, true],
    [item.method, 11, true],
    [item.sub, 16, false],
    [item.url, 18, false]
  ];
  let total = 0;
  for (const token of tokens) {
    let best = Infinity;
    for (const [text, weight, allowFuzzy] of fields) {
      const m = matchText(text, token, allowFuzzy);
      if (m >= 0) best = Math.min(best, m + weight * (m === 0 ? 0.5 : 1));
    }
    if (best === Infinity) return -1;
    total += best;
  }
  if (String(item.label || '').toLowerCase() === tokens.join(' ')) total -= 8;
  return total;
}

/**
 * 搜索并排序条目。
 * @returns 新数组（条目附带 _score），最多 limit 条
 */
export function filterPaletteItems(items, query, recentIds = [], limit = 60) {
  const tokens = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const recentRank = new Map((recentIds || []).map((id, i) => [id, i]));
  return (items || [])
    .map((item) => ({ item, score: scorePaletteItem(item, tokens) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => {
      const ra = recentRank.has(a.item.id) ? recentRank.get(a.item.id) : 999;
      const rb = recentRank.has(b.item.id) ? recentRank.get(b.item.id) : 999;
      // 最近使用带来轻微加权，但不压过明显的标题匹配
      return (a.score - (ra < 999 ? 3 : 0)) - (b.score - (rb < 999 ? 3 : 0))
        || ra - rb
        || (TYPE_PRIORITY[a.item.type] ?? 99) - (TYPE_PRIORITY[b.item.type] ?? 99)
        || String(a.item.label || '').localeCompare(String(b.item.label || ''), 'zh-CN');
    })
    .slice(0, limit)
    .map((x) => ({ ...x.item, _score: x.score }));
}

function groupByType(items) {
  const groups = [];
  const byType = new Map();
  for (const item of items) {
    if (!byType.has(item.type)) {
      const group = { key: item.type, title: PALETTE_SECTIONS[item.type] || '其他', items: [] };
      byType.set(item.type, group);
      groups.push(group);
    }
    byType.get(item.type).items.push(item);
  }
  return groups;
}

/**
 * 生成面板视图：
 *   - 有关键词：按相关性排序，再按类别分组（分组顺序由最佳命中决定）
 *   - 无关键词：最近使用 → 其余快捷命令 → 最近历史
 * 返回的 flat 顺序即键盘上下选择顺序；每个条目带 _index 供 aria/ref 使用。
 */
export function buildPaletteView(items, query, recentIds = [], options = {}) {
  const historyLimit = options.historyLimit ?? 6;
  const all = items || [];
  const q = String(query || '').trim();
  let groups;

  if (q) {
    groups = groupByType(filterPaletteItems(all, q, recentIds));
  } else {
    const byId = new Map(all.map((item) => [item.id, item]));
    const recent = [];
    for (const id of recentIds || []) {
      const item = byId.get(id);
      if (item) recent.push({ ...item });
    }
    const recentSet = new Set(recent.map((item) => item.id));
    const commands = all.filter((item) => item.type === 'command' && !recentSet.has(item.id));
    const histories = all.filter((item) => item.type === 'history' && !recentSet.has(item.id)).slice(0, historyLimit);
    groups = [];
    if (recent.length) groups.push({ key: 'recent', title: PALETTE_SECTIONS.recent, items: recent });
    if (commands.length) groups.push({ key: 'command', title: PALETTE_SECTIONS.command, items: commands });
    if (histories.length) groups.push({ key: 'history', title: PALETTE_SECTIONS.history, items: histories });
  }

  const flat = [];
  for (const group of groups) {
    group.items = group.items.map((item) => {
      const annotated = { ...item, _index: flat.length };
      flat.push(annotated);
      return annotated;
    });
  }
  return { groups, flat, query: q };
}
