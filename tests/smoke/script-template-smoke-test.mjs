// 脚本模板冒烟测试：每个内置片段都必须能由当前脚本运行器执行
import { SCRIPT_TEMPLATES } from '../../src/utils/scriptTemplates.js';
import { runScript } from '../../src/utils/scriptRunner.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

function makeContext(varMap = { token: 'tk-1' }) {
  return {
    varMap,
    request: {
      id: 'r1', method: 'GET', url: 'http://api.test/users?b=2&a=1',
      headers: [{ key: 'authorization', value: 'old', enabled: true }],
      params: [], body: ''
    },
    response: {
      status: 200, statusText: 'OK', headers: {}, timeMs: 120,
      body: JSON.stringify({ token: 'resp-token', data: { id: 1 } })
    }
  };
}

for (const cat of SCRIPT_TEMPLATES) {
  for (const tpl of cat.templates) {
    const hasResponse = tpl.stage === 'postScript';
    if (tpl.stage === 'preScript') {
      const ctx = makeContext();
      const r = await runScript(tpl.code, { request: ctx.request, response: null, varMap: ctx.varMap });
      check(`${tpl.name}：前置执行无错误`, r.ok, r.error);
      if (tpl.name === '设置请求头 Token') {
        const auth = r.request.headers.filter((h) => String(h.key || '').toLowerCase() === 'authorization');
        check('设置请求头 Token：覆盖旧头且值为 Bearer 变量', auth.length === 1 && auth[0].value === 'Bearer tk-1', JSON.stringify(auth));
      }
      continue;
    }

    const ctx = makeContext();
    const r = await runScript(tpl.code, {
      request: ctx.request,
      response: hasResponse ? ctx.response : null,
      varMap: ctx.varMap
    });
    check(`${tpl.name}：执行无错误`, r.ok, r.error);
    if (hasResponse && tpl.name.startsWith('断言')) {
      check(`${tpl.name}：断言通过`, r.tests.length === 1 && r.tests[0].passed, JSON.stringify(r.tests));
    }
    if (tpl.name === '提取响应字段到环境变量') {
      check('提取响应字段到环境变量：token 已写入', r.envSet.token === 'resp-token', JSON.stringify(r.envSet));
    }
    if (tpl.name === '生成随机字符串') {
      check('生成随机字符串：长度 16', (r.envSet.randomStr || '').length === 16, r.envSet.randomStr);
    }
  }
}

// 条件返回片段确实能在前置脚本中提前结束，不触发后续代码
{
  const tpl = SCRIPT_TEMPLATES.flatMap((c) => c.templates).find((t) => t.name === '条件提前结束脚本');
  const ctx = makeContext({ skipNext: 'true' });
  const r = await runScript(`${tpl.code}\nrm.env.set('after', 'should-not-run');`, {
    request: ctx.request, response: null, varMap: ctx.varMap
  });
  check('条件提前结束脚本：return 生效', r.ok && r.envSet.after === undefined, JSON.stringify({ error: r.error, envSet: r.envSet }));
}

// 断言失败时能给出可读原因（验证模板使用的是真实存在的 rm.assert / timeMs）
{
  const tpl = SCRIPT_TEMPLATES.flatMap((c) => c.templates).find((t) => t.name === '断言响应时间');
  const ctx = makeContext();
  ctx.response.timeMs = 900;
  const r = await runScript(tpl.code, { request: ctx.request, response: ctx.response, varMap: ctx.varMap });
  check('断言响应时间：超时断言失败并带实际耗时', r.tests.length === 1 && !r.tests[0].passed && r.tests[0].error.includes('900'), JSON.stringify(r.tests));
}

const allCode = SCRIPT_TEMPLATES.flatMap((c) => c.templates).map((t) => t.code).join('\n');
for (const unsupported of ['rm.expect(', 'rm.request.headers.add(', 'rm.request.url.searchParams', 'rm.execution.skip(', 'rm.response.text(']) {
  check(`模板不再引用不存在的 API：${unsupported}`, !allCode.includes(unsupported));
}

console.log(`\nResult: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
