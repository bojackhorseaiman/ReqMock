#!/usr/bin/env node
/**
 * 顺序执行 tests/smoke 下所有 *-smoke-test.{cjs,mjs}。
 * 这些测试会占用固定本地端口，必须逐个运行，避免端口互抢。
 *
 * 用法：node tools/run-smoke-tests.mjs
 */
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SMOKE_DIR = path.join(ROOT, 'tests', 'smoke');
const files = readdirSync(SMOKE_DIR)
  .filter((name) => /smoke-test\.(cjs|mjs)$/.test(name))
  .sort();

if (files.length === 0) {
  console.error('未找到冒烟测试文件');
  process.exit(1);
}

const failed = [];
const started = Date.now();
for (const file of files) {
  console.log(`\n========== ${file} ==========`);
  const res = spawnSync(process.execPath, [path.join(SMOKE_DIR, file)], {
    cwd: ROOT,
    stdio: 'inherit',
    timeout: 120000
  });
  if (res.error) {
    failed.push(file);
    console.error(`[runner] ${file} 执行失败：${res.error.message}`);
  } else if (res.status !== 0) {
    failed.push(file);
    console.error(`[runner] ${file} 退出码 ${res.status}`);
  }
}

console.log(`\n========== 汇总 ==========`);
console.log(`${files.length - failed.length}/${files.length} 组冒烟测试通过，耗时 ${Date.now() - started} ms`);
if (failed.length) {
  console.error('失败：' + failed.join(', '));
  process.exit(1);
}
