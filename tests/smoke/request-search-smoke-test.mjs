// 请求检索冒烟测试：顶栏搜索与全局搜索共用同一套索引、相关度排序
import { buildRequestIndex, searchRequests } from '../../src/utils/requestSearch.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

const collections = [
  {
    id: 'c1', name: '用户服务',
    requests: [{
      id: 'r1', name: '用户列表', method: 'GET', url: 'http://api.test/users',
      params: [{ key: 'page', value: '1', enabled: true }],
      headers: [{ key: 'X-Token', value: 'abc', enabled: true }]
    }],
    folders: [{
      id: 'f1', name: '登录',
      requests: [{ id: 'r2', name: '创建用户', method: 'POST', url: 'http://api.test/users', params: [], headers: [] }],
      folders: []
    }]
  },
  {
    id: 'c2', name: '订单',
    requests: [{ id: 'r3', name: '订单查询', method: 'GET', url: 'http://api.test/orders', params: [], headers: [] }],
    folders: []
  }
];

const index = buildRequestIndex(collections);
check('索引：遍历所有集合（含子文件夹）', index.length === 3 && index.some((x) => x.id === 'r2'));
check('索引：路径记录集合与文件夹', index.find((x) => x.id === 'r2').path === '用户服务 › 登录');
check('空查询返回空结果', searchRequests(index, '').length === 0 && searchRequests(index, '   ').length === 0);
check('名称匹配', searchRequests(index, '用户').map((x) => x.id).join(',') === 'r1,r2');
check('标题前缀优先于标题中间出现', searchRequests(index, '用户')[0].id === 'r1');
check('多关键词需同时命中（跨名称与方法）', searchRequests(index, '用户 post').map((x) => x.id).join(',') === 'r2');
check('按 HTTP 方法匹配', searchRequests(index, 'get').map((x) => x.id).sort().join(',') === 'r1,r3');
check('匹配参数值', searchRequests(index, 'page 1').map((x) => x.id).join(',') === 'r1');
check('匹配 Header 值', searchRequests(index, 'x-token abc').map((x) => x.id).join(',') === 'r1');
check('大小写不敏感', searchRequests(index, 'GET USERS').map((x) => x.id).join(',') === 'r1' && searchRequests(index, 'ABC')[0].id === 'r1');
check('可按所属集合路径匹配', searchRequests(index, '登录 用户').map((x) => x.id).join(',') === 'r2');
check('无匹配返回空数组', searchRequests(index, '不存在的内容').length === 0);
check('limit 生效', searchRequests(index, '用户', 1).length === 1);
const orderBefore = index.map((x) => x.id).join(',');
searchRequests(index, '用户');
check('检索不修改原索引顺序', index.map((x) => x.id).join(',') === orderBefore);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
