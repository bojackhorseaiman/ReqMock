// 快速操作中心纯逻辑冒烟测试：最近使用、模糊匹配、排序与分组
import {
  addRecentId, loadRecentIds, saveRecentIds, matchText,
  scorePaletteItem, filterPaletteItems, buildPaletteView
} from '../../src/utils/commandPaletteUtil.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

const items = [
  { id: 'cmd:new', type: 'command', label: '新建请求标签', keywords: ['new', 'create', 'request', '新建'] },
  { id: 'cmd:mock', type: 'command', label: '打开 Mock 服务面板', keywords: ['mock', 'server'] },
  { id: 'req:get', type: 'request', label: '用户列表', method: 'GET', sub: '示例 › 用户', url: 'http://api.test/users?page=1' },
  { id: 'req:post', type: 'request', label: '创建用户', method: 'POST', sub: '示例 › 用户', url: 'http://api.test/users' },
  { id: 'env:prod', type: 'env', label: 'prod', keywords: ['env', 'environment', '生产环境'] },
  { id: 'mock:login', type: 'mock', label: '登录接口', method: 'POST', sub: 'Mock · POST /login', url: '/login' },
  { id: 'history:1', type: 'history', label: 'http://api.test/orders', method: 'GET', sub: '历史 · 200' }
];

// ---- 最近使用 ----
check('最近使用：新 id 置顶', addRecentId(['a', 'b'], 'c').join(',') === 'c,a,b');
check('最近使用：重复置顶并去重', addRecentId(['a', 'b', 'c'], 'b').join(',') === 'b,a,c');
check('最近使用：截断上限', addRecentId(['a', 'b', 'c'], 'd', 3).join(',') === 'd,a,b');
const memory = {
  data: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this.data, k) ? this.data[k] : null; },
  setItem(k, v) { this.data[k] = v; }
};
saveRecentIds(['cmd:new', 'req:get'], memory);
check('最近使用：可持久化并读回', loadRecentIds(memory).join(',') === 'cmd:new,req:get');
memory.setItem('reqmock.palette.recent.v1', '{bad');
check('最近使用：损坏数据安全回退', loadRecentIds(memory).length === 0);

// ---- 单字段匹配 ----
check('匹配：完全相等得分最低', matchText('GET', 'get') === 0);
check('匹配：前缀命中', matchText('新建请求标签', '新建') === 4);
check('匹配：非前缀时词边界子串优于词内子串', matchText('xx test', 'test') < matchText('xtestx', 'test'));
check('匹配：英文子序列模糊命中', matchText('GET', 'gt') >= 0);
check('匹配：中文跳字子序列命中', matchText('新建请求标签', '新建标签') >= 0);
check('匹配：关闭模糊后仅接受连续子串', matchText('GET', 'gt', false) === -1 && matchText('users', 'ser', false) > 0);
check('匹配：无关词不命中', matchText('新建请求标签', 'zzz') === -1);
check('匹配：空关键词返回 0', matchText('anything', '') === 0);

// ---- 排序与跨字段 ----
check('搜索：标题前缀优先', filterPaletteItems(items, '新建')[0].id === 'cmd:new');
check('搜索：按 HTTP 方法命中', filterPaletteItems(items, 'get').some((x) => x.id === 'req:get'));
check('搜索：多关键词跨字段', filterPaletteItems(items, '用户 get').map((x) => x.id).join(',') === 'req:get');
check('搜索：URL 内多词匹配', filterPaletteItems(items, 'api users').length === 2);
check('搜索：关键词同义词 new/create', filterPaletteItems(items, 'create').some((x) => x.id === 'cmd:new'));
check('搜索：英文模糊匹配', filterPaletteItems(items, 'gt').some((x) => x.id === 'req:get'));
check('搜索：URL 不参与跳字模糊，长串无意义字符不返回结果', filterPaletteItems([{ id: 'url:z', type: 'request', label: '用户列表', method: 'GET', url: 'http://api.test/size?zone=z&zip=z' }], 'zzzzzzzz').length === 0);
check('搜索：支持搜索历史', filterPaletteItems(items, 'orders')[0].id === 'history:1');
check('搜索：大小写不敏感', filterPaletteItems(items, 'MOCK').some((x) => x.id === 'cmd:mock'));

// 最近使用提升同分项排序
const both = filterPaletteItems(items, 'api users', ['req:post']);
check('搜索：同等相关度时最近使用优先', both[0].id === 'req:post', both.map((x) => x.id).join(','));

// ---- 默认视图与分组 ----
const defaultView = buildPaletteView(items, '', ['req:get'], { historyLimit: 1 });
check('默认视图：分组顺序为 最近使用 → 快捷操作 → 历史请求', defaultView.groups.map((g) => g.key).join(',') === 'recent,command,history', JSON.stringify(defaultView.groups.map((g) => g.key)));
check('默认视图：最近使用置顶', defaultView.flat[0].id === 'req:get');
check('默认视图：flat 与分组顺序一致', defaultView.groups.flatMap((g) => g.items.map((x) => x.id)).join(',') === defaultView.flat.map((x) => x.id).join(','));
check('默认视图：每个条目带连续索引', defaultView.flat.every((x, i) => x._index === i));

const recentCommandView = buildPaletteView(items, '', ['cmd:new'], { historyLimit: 1 });
check('默认视图：最近使用的命令不在快捷操作中重复', recentCommandView.flat.filter((x) => x.id === 'cmd:new').length === 1 && recentCommandView.groups.find((g) => g.key === 'command').items.every((x) => x.id !== 'cmd:new'));

const grouped = buildPaletteView(items, 'api users', [], { historyLimit: 1 });
check('搜索视图：按类别分组', grouped.groups.length === 1 && grouped.groups[0].key === 'request' && grouped.groups[0].items.length === 2, JSON.stringify(grouped.groups.map((g) => [g.key, g.items.length])));
const mixed = buildPaletteView(items, 'mock', [], { historyLimit: 1 });
check('搜索视图：Mock 命令与路由按类型分别成组', mixed.groups.map((g) => g.key).join(',') === 'command,mock' && mixed.flat.some((x) => x.id === 'mock:login'), JSON.stringify(mixed.groups.map((g) => [g.key, g.items.length])));

const none = buildPaletteView(items, 'not-found-anywhere', []);
check('搜索视图：无匹配为空', none.flat.length === 0 && none.groups.length === 0);
const blank = buildPaletteView([], '', []);
check('默认视图：空索引不报错', blank.flat.length === 0 && blank.groups.length === 0);
check('评分：空关键词得 0', scorePaletteItem(items[0], []) === 0);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
