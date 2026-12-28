// URL 变量解析冒烟测试：避免「模板协议 + 变量自带协议」产生 http://http://host
import { normalizeResolvedUrl, resolveRequest, resolveVars } from '../../src/utils/envUtil.js';
import { executeRequest } from '../../src/utils/requestPipeline.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

check('模板 http:// + 变量 http://：保留一层协议', normalizeResolvedUrl('http://http://10.18.210.168/api/v1') === 'http://10.18.210.168/api/v1', normalizeResolvedUrl('http://http://10.18.210.168/api/v1'));
check('模板 http:// + 变量 https://：采用变量的 https', normalizeResolvedUrl('http://https://api.example.com/v1') === 'https://api.example.com/v1', normalizeResolvedUrl('http://https://api.example.com/v1'));
check('三层协议前缀归一', normalizeResolvedUrl('http://https://http://api.example.com/') === 'http://api.example.com/', normalizeResolvedUrl('http://https://http://api.example.com/'));
check('四斜杠归一', normalizeResolvedUrl('http:////api.example.com/x') === 'http://api.example.com/x', normalizeResolvedUrl('http:////api.example.com/x'));
check('主机后重复斜杠归一', normalizeResolvedUrl('http://api.example.com//v1//users') === 'http://api.example.com/v1//users', normalizeResolvedUrl('http://api.example.com//v1//users'));
check('正常 URL 不变', normalizeResolvedUrl('https://api.example.com/v1/users?a=1') === 'https://api.example.com/v1/users?a=1');
check('无协议 URL 不变', normalizeResolvedUrl('localhost:8080/api') === 'localhost:8080/api');
check('前导空白保留', normalizeResolvedUrl('  http://http://api.example.com') === '  http://api.example.com');

const varMap = { searchapi: 'http://10.18.210.168', base: 'https://api.example.com/', host: 'localhost:9000' };
check('环境变量自带协议：不再重复', resolveRequest({ url: 'http://{{searchapi}}/api/v1' }, varMap).url === 'http://10.18.210.168/api/v1');
check('变量协议可覆盖模板协议', resolveRequest({ url: 'http://{{base}}api/v1' }, varMap).url === 'https://api.example.com/api/v1');
check('变量只有 host 时保留模板协议', resolveRequest({ url: 'http://{{host}}/api' }, varMap).url === 'http://localhost:9000/api');
check('resolveVars 本身仍只做替换', resolveVars('http://{{searchapi}}/x', varMap) === 'http://http://10.18.210.168/x');

// 请求管线最终发送的 URL 必须已规范化
const sent = [];
const fakeSend = async (payload) => {
  sent.push(payload.url);
  return { ok: true, status: 200, statusText: 'OK', headers: {}, body: '{}', timeMs: 1, sizeBytes: 2, setCookies: [] };
};
const pr = await executeRequest({
  id: 'norm', name: 'norm', method: 'GET', url: 'http://{{searchapi}}/api/v1.0/search',
  headers: [], params: [], bodyType: 'none', body: ''
}, { collections: [], varMap, settings: {}, cookieJar: [], send: fakeSend });
check('请求管线发出规范化 URL', pr.finalReq.url === 'http://10.18.210.168/api/v1.0/search' && sent[0] === 'http://10.18.210.168/api/v1.0/search', sent[0]);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
