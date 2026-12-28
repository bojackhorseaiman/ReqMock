// 选区 URL 编解码：保留协议/域名，仅转换 API 路径与参数
import { transformUrlSelection } from '../../src/utils/toolboxUtil.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

const full = 'http://api.test:8080/v1/a b?name=张 三&q=a=b#docs 1';
const encoded = transformUrlSelection(full, 'encode');
check('编码保留协议与域名端口', encoded.startsWith('http://api.test:8080/'), encoded);
check('编码路径段并保留斜杠', encoded.includes('/v1/a%20b?'), encoded);
check('编码参数键值并保留 & = 结构', encoded.includes('name=%E5%BC%A0%20%E4%B8%89&q=a%3Db'), encoded);
check('hash 一起编码', encoded.endsWith('#docs%201'), encoded);
const decoded = transformUrlSelection(encoded, 'decode');
check('解码还原 API 与参数', decoded === full, decoded);
check('解码结果不改变协议域名', decoded.startsWith('http://api.test:8080/'), decoded);

check('仅协议域名不处理', transformUrlSelection('https://api.test:8443', 'encode') === 'https://api.test:8443');
check('仅协议域名不处理（decode）', transformUrlSelection('https://api.test:8443', 'decode') === 'https://api.test:8443');
check('无路径参数：协议域名原样+查询解码', transformUrlSelection('https://api.test?q=a+b%2Bc&x=%E4%B8%AD', 'decode') === 'https://api.test?q=a b+c&x=中', transformUrlSelection('https://api.test?q=a+b%2Bc&x=%E4%B8%AD', 'decode'));
check('路径中的 + 不被当作空格', transformUrlSelection('http://api.test/a+b%20c', 'decode') === 'http://api.test/a+b c', transformUrlSelection('http://api.test/a+b%20c', 'decode'));
check('查询中的 + 按空格解码', transformUrlSelection('http://api.test/x?q=a+b', 'decode') === 'http://api.test/x?q=a b');
check('无查询参数时只处理路径', transformUrlSelection('http://api.test/a b/c#frag', 'encode') === 'http://api.test/a%20b/c#frag', transformUrlSelection('http://api.test/a b/c#frag', 'encode'));
check('参数不含等号时保留键位', transformUrlSelection('http://api.test/x?flag&q=a b', 'encode') === 'http://api.test/x?flag&q=a%20b');

// 非完整 URL：沿用组件级编解码
const comp = 'a/b?x=中';
check('普通选区沿用组件级编码', transformUrlSelection(comp, 'encode') === encodeURIComponent(comp), transformUrlSelection(comp, 'encode'));
check('普通选区编码可解码回原文', transformUrlSelection(transformUrlSelection(comp, 'encode'), 'decode') === comp);

let malformed = false;
try { transformUrlSelection('http://api.test/x?q=%E4', 'decode'); } catch (e) { malformed = true; }
check('非法百分号编码抛错以便界面提示', malformed);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
