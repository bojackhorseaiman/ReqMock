/**
 * HTTP 客户端边界冒烟测试：
 *   node http-client-edge-smoke-test.cjs
 * 覆盖无协议 URL、重定向改 GET 时清理 lowercase body 头、拒绝危险协议与重定向上限。
 */
const http = require('http');
const { sendHttpRequest } = require('../../electron/httpClient.cjs');

const PORT = 3617;
let passed = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  [PASS] ${name}`); }
  else { failed++; console.error(`  [FAIL] ${name}${detail ? ' → ' + detail : ''}`); }
}

async function main() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      requests.push({ url: req.url, method: req.method, headers: req.headers, raw });
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/final' });
        res.end();
      } else if (req.url === '/to-file') {
        res.writeHead(302, { Location: 'file:///etc/passwd' });
        res.end();
      } else if (req.url === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        res.end();
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, raw }));
      }
    });
  });
  await new Promise((resolve) => server.listen(PORT, resolve));
  const base = `http://127.0.0.1:${PORT}`;

  const noScheme = await sendHttpRequest({ method: 'GET', url: `127.0.0.1:${PORT}/echo?x=1`, timeoutMs: 2000 });
  check('无协议 URL 默认按 http 发送', noScheme.ok && noScheme.status === 200, JSON.stringify(noScheme));
  check('返回最终 URL 带 http://', String(noScheme.finalUrl || '').startsWith(`http://127.0.0.1:${PORT}/echo`), noScheme.finalUrl);

  const doubledScheme = await sendHttpRequest({ method: 'GET', url: `http://http://127.0.0.1:${PORT}/echo?x=1`, timeoutMs: 2000 });
  check('重复协议前缀被归一后正常发送', doubledScheme.ok && doubledScheme.status === 200, JSON.stringify(doubledScheme));
  check('重复协议前缀不进入最终 URL', String(doubledScheme.finalUrl || '') === `http://127.0.0.1:${PORT}/echo?x=1`, doubledScheme.finalUrl);

  const body = '{"a":1}';
  requests.length = 0;
  const redirected = await sendHttpRequest({
    method: 'POST',
    url: `${base}/redirect`,
    headers: [
      { key: 'content-type', value: 'application/json', enabled: true },
      { key: 'content-length', value: String(Buffer.byteLength(body)), enabled: true }
    ],
    bodyType: 'json',
    body,
    timeoutMs: 1500
  });
  check('302 重定向成功', redirected.ok && redirected.status === 200, JSON.stringify(redirected));
  check('重定向链路记录两跳', Array.isArray(redirected.trace) && redirected.trace.length === 2, JSON.stringify(redirected.trace));
  const finalReq = requests.find((r) => r.url === '/final');
  check('302 后改为 GET', !!finalReq && finalReq.method === 'GET', JSON.stringify(finalReq));
  check('302 后丢弃 body', !!finalReq && finalReq.raw === '', finalReq && finalReq.raw);
  check('小写 content-type 已清理', !!finalReq && finalReq.headers['content-type'] === undefined, JSON.stringify(finalReq && finalReq.headers));
  check('小写 content-length 已清理', !!finalReq && finalReq.headers['content-length'] === undefined, JSON.stringify(finalReq && finalReq.headers));

  const unsafe = await sendHttpRequest({ method: 'GET', url: `${base}/to-file`, timeoutMs: 1500 });
  check('拒绝非 http(s) 重定向目标', !unsafe.ok && unsafe.errorCode === 'BAD_REDIRECT_SCHEME', JSON.stringify(unsafe));

  const looped = await sendHttpRequest({ method: 'GET', url: `${base}/loop`, maxRedirects: 1, timeoutMs: 1500 });
  check('超过重定向上限返回结构化错误', !looped.ok && looped.errorCode === 'TOO_MANY_REDIRECTS', JSON.stringify(looped));

  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('HTTP EDGE SMOKE TEST CRASH:', e);
  process.exit(1);
});
