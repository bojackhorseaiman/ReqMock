export const SCRIPT_TEMPLATES = [
  {
    category: '变量操作',
    templates: [
      { name: '提取响应字段到环境变量', stage: 'postScript', code: `// 从响应 JSON 提取 token 存入环境变量\nconst data = rm.response.json();\nrm.env.set('token', data.token);` },
      { name: '设置请求头 Token', stage: 'preScript', code: `// 从环境变量读取 token，并覆盖同名 Authorization 请求头\nconst token = rm.env.get('token');\nif (token) {\n  const headers = (rm.request.headers || []).filter((h) => String(h.key || '').toLowerCase() !== 'authorization');\n  headers.push({ key: 'Authorization', value: 'Bearer ' + token, enabled: true });\n  rm.request.headers = headers;\n}` },
    ]
  },
  {
    category: '断言',
    templates: [
      { name: '断言状态码 200', stage: 'postScript', code: `rm.test('状态码应为 200', () => {\n  rm.assert(rm.response.status === 200, '期望 200，实际 ' + rm.response.status);\n});` },
      { name: '断言响应包含字段', stage: 'postScript', code: `rm.test('响应包含 data 字段', () => {\n  const body = rm.response.json();\n  rm.assert(Object.prototype.hasOwnProperty.call(body, 'data') && body.data !== undefined, '响应缺少 data 字段');\n});` },
      { name: '断言响应时间', stage: 'postScript', code: `rm.test('响应时间 < 500ms', () => {\n  rm.assert(rm.response.timeMs < 500, '耗时 ' + rm.response.timeMs + 'ms');\n});` },
    ]
  },
  {
    category: '数据处理',
    templates: [
      { name: '生成随机字符串', code: `const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';\nlet result = '';\nfor (let i = 0; i < 16; i++) result += chars[Math.floor(Math.random() * chars.length)];\nrm.env.set('randomStr', result);` },
      { name: 'MD5 签名（示例）', code: `// 示例：整理 query 参数生成待签名原文\nconst query = String(rm.request.url || '').split('?')[1] || '';\nconst params = query.split('&').filter(Boolean).map((pair) => {\n  const i = pair.indexOf('=');\n  const key = i < 0 ? pair : pair.slice(0, i);\n  const value = i < 0 ? '' : pair.slice(i + 1);\n  try {\n    return [decodeURIComponent(key), decodeURIComponent(value.split('+').join(' '))];\n  } catch (e) {\n    return [key, value];\n  }\n});\nconst str = params.sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => k + '=' + v).join('&');\n// const sign = md5(str); // 接入自己的签名算法后写入环境变量\n// rm.env.set('sign', sign);` },
    ]
  },
  {
    category: '流程控制',
    templates: [
      { name: '条件提前结束脚本', code: `// 如果环境变量 skipNext 为 true，本次脚本到此结束（请求仍会发送）\nif (rm.env.get('skipNext') === 'true') {\n  console.log('skipNext=true，已提前结束脚本');\n  return;\n}` },
      { name: '打印调试日志', code: `console.log('请求 URL:', rm.request.url);\nif (rm.response) {\n  console.log('响应状态:', rm.response.status);\n  console.log('响应体:', rm.response.body);\n}` }
    ]
  }
];
