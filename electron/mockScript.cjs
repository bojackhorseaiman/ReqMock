/**
 * Mock 脚本化响应：node:vm 沙箱执行用户脚本构造响应
 * 脚本仅能访问上下文内的 request / response（无 require / 网络 / 文件 / 宿主对象），
 * 通过修改 response.status / response.headers / response.body 定制返回。
 *
 * 隔离要点：
 *   - 使用无原型全局对象，不放任何宿主对象或宿主函数进上下文；
 *   - 请求数据与响应结果都只以字符串跨边界传递；
 *   - 禁用动态代码生成，脚本执行与结果读取分别受超时保护。
 */
const vm = require('vm');
const crypto = require('crypto');

const SCRIPT_TIMEOUT_MS = 1000;
const SNAPSHOT_TIMEOUT_MS = 200;

/**
 * 执行脚本化响应。
 * @param script 用户脚本文本
 * @param request { method, path, params, query, headers, body }
 * @returns { ok:true, status, headers, body } 或 { ok:false, error }
 */
function runMockScript(script, request) {
  let requestJson;
  try {
    requestJson = JSON.stringify(request ?? {});
  } catch (e) {
    return { ok: false, error: '请求数据无法序列化：' + (e.message || String(e)) };
  }

  const snapshotKey = '__reqmockSnapshot_' + crypto.randomBytes(8).toString('hex');
  const context = vm.createContext(Object.create(null), {
    name: 'reqmock-mock-script',
    codeGeneration: { strings: false, wasm: false }
  });

  try {
    context.__requestJson = requestJson;
    // 先在上下文内部创建请求/响应对象，并安装快照函数。
    // 快照函数在脚本运行前捕获原生工具，避免被脚本改写 JSON / Object 后影响返回。
    vm.runInContext(`
      'use strict';
      var request = JSON.parse(__requestJson);
      var response = { status: 200, headers: {}, body: '' };
      delete globalThis.__requestJson;
      (function () {
        const stringify = JSON.stringify;
        const entries = Object.entries;
        const create = Object.create;
        const parseIntNative = parseInt;
        const StringCtor = String;
        globalThis[${JSON.stringify(snapshotKey)}] = function (resp) {
          const status = parseIntNative(resp.status, 10) || 200;
          const headers = create(null);
          if (resp.headers && typeof resp.headers === 'object') {
            for (const [k, v] of entries(resp.headers)) {
              if (k) headers[StringCtor(k)] = StringCtor(v ?? '');
            }
          }
          let body;
          if (typeof resp.body === 'string') {
            body = resp.body;
          } else {
            const serialized = stringify(resp.body ?? '', null, 2);
            body = serialized === undefined ? '' : serialized;
          }
          const payload = create(null);
          payload.status = status;
          payload.headers = headers;
          payload.body = body;
          return stringify(payload);
        };
      })();
    `, context, { timeout: SCRIPT_TIMEOUT_MS });

    vm.runInContext(String(script || ''), context, { timeout: SCRIPT_TIMEOUT_MS });

    // 在上下文内读取响应并序列化，读取 getter / toJSON 同样受超时保护。
    const raw = vm.runInContext(
      `globalThis[${JSON.stringify(snapshotKey)}](response)`,
      context,
      { timeout: SNAPSHOT_TIMEOUT_MS }
    );
    if (typeof raw !== 'string') return { ok: false, error: '脚本返回的响应无法序列化' };
    const parsed = JSON.parse(raw);
    return {
      ok: true,
      status: parsed.status,
      headers: parsed.headers || {},
      body: typeof parsed.body === 'string' ? parsed.body : ''
    };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

module.exports = { runMockScript, SCRIPT_TIMEOUT_MS };
