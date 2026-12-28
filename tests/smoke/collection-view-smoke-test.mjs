/**
 * API 集合视图逻辑冒烟测试（无 GUI）：
 *   node collection-view-smoke-test.mjs
 * 覆盖：同接口分组 / 搜索相关性排序 / 请求标题与相对时间 / 多选请求按树顺序收集
 */
import {
  requestTitle, formatRelativeTime, isOkStatus,
  groupRequestsByEndpoint, searchRequestHits
} from '../../src/utils/collectionView.js';
import { collectRequestsByIds } from '../../src/utils/collectionUtil.js';

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('  [PASS] ' + name); }
  else { failed++; console.log('  [FAIL] ' + name); }
}
const req = (id, name, method, url) => ({ id, name, method, url });
const hit = (r, path = ['测试集合', '模块']) => ({ req: r, path, pathIds: [], top: 'f1' });

// ---- 1. 同接口分组 ----
const items = [
  hit(req('a', 'getMedias', 'POST', 'http://localhost:8080/mediaApi/getMedias?page=1')),
  hit(req('b', 'getMedias 600001', 'post', '{{mediaapi}}/mediaApi/getMedias')),
  hit(req('c', 'hotWords', 'GET', 'http://localhost:8080/api/hotWords')),
  hit(req('d', 'getMedias (本地)', 'POST', 'http://localhost:16413/mediaApi/getMedias/')),
  hit(req('e', 'GET 同路径', 'GET', 'http://localhost:8080/mediaApi/getMedias')),
  hit(req('f', '无地址', 'GET', ''))
];
const groups = groupRequestsByEndpoint(items);
check('同 method + path 聚合为一组（query / host / 大小写方法不拆组）',
  groups.length === 4 && groups[0].key === 'POST /mediaApi/getMedias' && groups[0].items.map((x) => x.req.id).join(',') === 'a,b,d');
check('末斜杠归一后仍归入同接口', groups[0].total === 3 && !groups[0].single);
check('不同 method 的同路径不合并', groups.some((g) => g.key === 'GET /mediaApi/getMedias' && g.total === 1 && g.single));
check('单条接口标记 single，其他接口保持树顺序', groups.map((g) => g.key).join('|') === 'POST /mediaApi/getMedias|GET /api/hotWords|GET /mediaApi/getMedias|__loose__:f');
check('无路径请求各自成组且不视为有效接口', groups[3].valid === false && groups[3].single === true && groups[3].total === 1);

const groups2 = groupRequestsByEndpoint([
  hit(req('x1', '空 1', 'GET', '')),
  hit(req('x2', '空 2', 'GET', ''))
]);
check('多个无路径请求不会错误合并', groups2.length === 2 && groups2.every((g) => g.single && !g.valid));

// ---- 2. 搜索相关性 ----
const searchItems = [
  hit(req('s1', 'getMediaList', 'GET', 'https://api.example.com/v1/getMedias'), ['A', 'searchapi']),
  hit(req('s2', 'getMedias', 'POST', 'https://api.example.com/v1/getMedias'), ['A', 'searchapi']),
  hit(req('s3', 'getMedias-ngnx', 'POST', 'http://localhost/mediaApi/getMedias'), ['A', 'mediaapi']),
  hit(req('s4', 'inputFirstSearch', 'GET', 'http://search-launcher.example.com/api/searchApi/inputFirstSearch'), ['A', 'searchapi']),
  hit(req('s5', 'getMedias 本地', 'POST', 'http://localhost:16413/mediaApi/getMedias'), ['A', 'mediaapi'])
];
const hits = searchRequestHits(searchItems, 'getMedias');
check('搜索返回匹配结果并过滤掉无关项', hits.length === 4 && !hits.some((x) => x.req.id === 's4'));
check('名称精确匹配排在最前', hits[0].req.id === 's2');
check('名称前缀匹配优先于名称包含/路径包含', hits.findIndex((x) => x.req.id === 's3') < hits.findIndex((x) => x.req.id === 's1'));
const pathHits = searchRequestHits(searchItems, 'inputfirstsearch');
check('路径匹配支持大小写不敏感', pathHits.length === 1 && pathHits[0].req.id === 's4');
const hostHits = searchRequestHits(searchItems, 'search-launcher');
check('域名可搜索', hostHits.length === 1 && hostHits[0].req.id === 's4');
const folderHits = searchRequestHits(searchItems, 'mediaapi');
check('所在文件夹名可搜索', folderHits.length === 2 && folderHits.every((x) => x.req.id === 's3' || x.req.id === 's5'));
check('空搜索词返回空列表（由调用方展示原列表）', searchRequestHits(searchItems, '   ').length === 0);

// ---- 3. 标题 / 时间 / 状态 ----
check('未命名请求回退到 URL 标题', requestTitle(req('t', '未命名请求', 'GET', 'https://api.example.com/users')) === 'users');
check('空名称回退到 URL 标题', !!requestTitle(req('t2', '', 'GET', 'https://api.example.com/users')));
check('有名称时保留原名称', requestTitle(req('t3', '查询用户', 'GET', 'https://api.example.com/users')) === '查询用户');
check('相对时间：刚刚', formatRelativeTime(new Date().toISOString()) === '刚刚');
check('相对时间：分钟', /分钟前$/.test(formatRelativeTime(new Date(Date.now() - 5 * 60000).toISOString())));
check('相对时间：非法值返回空', formatRelativeTime('not-a-date') === '');
check('状态判定：2xx/3xx 为成功，4xx/5xx 为失败', isOkStatus(204) && isOkStatus(302) && !isOkStatus(404) && !isOkStatus(500) && !isOkStatus('ERR'));

// ---- 4. 多选请求按集合树顺序收集 ----
const tree = [
  {
    id: 'col1', name: '集合一',
    requests: [req('r-root', '根请求', 'GET', 'http://a/root')],
    folders: [
      {
        id: 'f1', name: '模块 A',
        requests: [req('r-a1', 'A1', 'GET', 'http://a/a1'), req('r-a2', 'A2', 'POST', 'http://a/a2')],
        folders: [
          { id: 'f11', name: '子模块', requests: [req('r-sub1', '子请求', 'GET', 'http://a/sub1')], folders: [] }
        ]
      },
      { id: 'f2', name: '模块 B', requests: [req('r-b1', 'B1', 'GET', 'http://a/b1')], folders: [] }
    ]
  },
  { id: 'col2', name: '集合二', requests: [req('r-c2', 'C2', 'GET', 'http://c/c2')], folders: [] }
];
const ordered = collectRequestsByIds(tree, ['r-c2', 'r-sub1', 'r-root', 'r-a1', 'r-a2', 'missing', 'r-root']);
check('多选请求按树顺序收集（根 → 子文件夹 → 下一集合）', ordered.map((x) => x.request.id).join(',') === 'r-root,r-a1,r-a2,r-sub1,r-c2');
check('重复 / 不存在的 id 会被忽略', ordered.length === 5);
check('收集结果附带包含集合名的路径', ordered.find((x) => x.request.id === 'r-sub1').path.join('/') === '集合一/模块 A/子模块');
check('空选择返回空列表', collectRequestsByIds(tree, []).length === 0 && collectRequestsByIds(tree, null).length === 0);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
