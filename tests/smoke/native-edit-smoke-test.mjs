// 自定义选区右键菜单：原生编辑命令应转发到 Electron 编辑通道，并保留浏览器回退
import { execNativeEdit } from '../../src/utils/nativeEdit.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

const calls = [];
const prevWindow = globalThis.window;
const prevDocument = globalThis.document;

globalThis.window = {
  api: {
    editExec: (command) => {
      calls.push(['electron', command]);
      return Promise.resolve({ ok: true });
    }
  }
};
globalThis.document = { execCommand: (command) => { calls.push(['browser', command]); return true; } };

check('删除命令转发到 Electron 编辑通道', execNativeEdit('delete') === true && calls.at(-1)[0] === 'electron' && calls.at(-1)[1] === 'delete');
check('全选命令转发到 Electron 编辑通道', execNativeEdit('selectAll') === true && calls.at(-1)[1] === 'selectAll');
const before = calls.length;
check('非法命令被拒绝', execNativeEdit('dropTable') === false && calls.length === before);

globalThis.window = {};
check('无编辑通道时回退 execCommand', execNativeEdit('paste') === true && calls.at(-1)[0] === 'browser' && calls.at(-1)[1] === 'paste');

globalThis.window = prevWindow;
globalThis.document = prevDocument;

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
