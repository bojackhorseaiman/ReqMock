// 删除撤销纯逻辑冒烟测试：请求与文件夹原位恢复、幂等与父节点缺失回退
import {
  newCollection, newFolder, normalizeRequest, removeRequestById, removeNode,
  findRequestLocation, restoreRequest, findFolderLocation, restoreFolder, findRequestById, findNode
} from '../../src/utils/collectionUtil.js';

if (!globalThis.crypto || !globalThis.crypto.randomUUID) {
  const { webcrypto } = await import('node:crypto');
  globalThis.crypto = webcrypto;
}

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

const req = (name) => normalizeRequest({ name, method: 'GET', url: `http://api.test/${name}` });
let col = newCollection('接口集合');
const r1 = req('first');
const r2 = req('second');
const r3 = req('third');
col = { ...col, requests: [r1, r2] };
const folder = { ...newFolder('用户模块'), requests: [r3] };
col = { ...col, folders: [folder] };
let tree = [col];

// ---- 请求：原位撤销 ----
const r2loc = findRequestLocation(tree, r2.id);
check('定位请求：父节点与原下标', r2loc.parentId === col.id && r2loc.index === 1 && r2loc.request.id === r2.id);
const deleted = removeRequestById(tree, r2.id);
check('删除请求生效', !findRequestById(deleted, r2.id));
const restored = restoreRequest(deleted, r2loc);
const restoredCol = restored[0];
check('撤销请求：恢复到原位置', restoredCol.requests.map((r) => r.id).join(',') === [r1.id, r2.id].join(','));
check('撤销请求：内容保持不变', findRequestById(restored, r2.id).url === r2.url);
check('撤销幂等：重复恢复不产生副本', restoreRequest(restored, r2loc)[0].requests.length === 2);

const r3loc = findRequestLocation(tree, r3.id);
check('定位嵌套请求：父节点为文件夹', r3loc.parentId === folder.id && r3loc.index === 0);
const restoredNested = restoreRequest(removeRequestById(tree, r3.id), r3loc);
check('撤销嵌套请求：恢复到原子文件夹', restoredNested[0].folders[0].requests[0].id === r3.id);
const restoredOrphan = restoreRequest([{ ...tree[0], folders: [] }], r3loc);
check('撤销嵌套请求：父文件夹不存在时回退集合根目录', restoredOrphan[0].requests.some((r) => r.id === r3.id));

// ---- 文件夹：原位撤销 ----
const floc = findFolderLocation(tree, folder.id);
check('定位文件夹：父节点与原下标', floc.parentId === col.id && floc.index === 0 && floc.folder.id === folder.id);
const noFolder = removeNode(tree, folder.id);
check('删除文件夹生效', !findNode(noFolder, folder.id));
const backFolder = restoreFolder(noFolder, floc);
check('撤销文件夹：恢复节点及内部请求', !!findNode(backFolder, folder.id) && findNode(backFolder, folder.id).requests[0].id === r3.id);
check('撤销文件夹幂等：不重复插入', restoreFolder(backFolder, floc)[0].folders.length === 1);

// 父节点缺失：回退到首个集合根目录
const parentGone = restoreFolder([{ ...col, folders: [] }], floc);
check('撤销文件夹：父节点缺失时回退首个集合', parentGone[0].folders.length === 1 && parentGone[0].folders[0].id === folder.id);

// 空位置/空输入不报错
check('空位置安全返回', restoreRequest(tree, null) === tree && restoreFolder(tree, null) === tree);
check('空树安全返回', restoreRequest([], r2loc).length === 0 && restoreFolder([], floc).length === 0);

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
