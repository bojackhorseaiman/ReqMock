import React, { useRef } from 'react';
import KeyValueEditor from './KeyValueEditor.jsx';
import CodeEditor from './CodeEditor.jsx';
import { JbIcon } from './Icons.jsx';

const METHODS = ['ANY', 'GET', 'POST', 'PUT', 'DELETE', 'PATCH'];

// 与 electron/mockRender.cjs 的 RANDOM_KEYS 保持一致（渲染进程无法直接引用主进程 CJS 模块）
const RANDOM_KEYS = ['int', 'float', 'bool', 'name', 'word', 'email', 'phone', 'city', 'date', 'ip', 'color'];

/** 插入变量菜单项：请求上下文 + 智能随机变量 */
const TEMPLATE_VARS = [
  { label: '请求上下文', tokens: ['{{params.id}}', '{{query.kw}}', '{{header.token}}', '{{body.name}}', '{{now}}', '{{uuid}}'] },
  { label: '智能随机', tokens: RANDOM_KEYS.map((k) => `{{random.${k}}}`) }
];

const RULE_SOURCES = [
  { value: 'query', label: 'Query 参数' },
  { value: 'header', label: 'Header' },
  { value: 'param', label: '路径参数' },
  { value: 'body', label: 'Body 字段' }
];
const RULE_OPS = [
  { value: 'eq', label: '等于' },
  { value: 'neq', label: '不等于' },
  { value: 'contains', label: '包含' },
  { value: 'exists', label: '存在' },
  { value: 'not-exists', label: '不存在' }
];

function newRule() {
  return {
    id: crypto.randomUUID(),
    name: '',
    enabled: true,
    when: { source: 'query', key: '', op: 'eq', value: '' },
    status: 200,
    headers: [],
    body: '',
    delayMs: null
  };
}

const SCRIPT_PLACEHOLDER = `// 可用：request.{method,path,params,query,headers,body}、response.{status,headers,body}
// 示例：
// if (request.query.type === 'vip') {
//   response.status = 200;
//   response.body = { level: 'vip', id: request.params.id };
// } else {
//   response.status = 403;
//   response.body = { error: 'forbidden' };
// }`;

/**
 * Mock 面板：服务头卡 + 路由编辑卡 + 请求日志卡
 */
export default function MockPanel(props) {
  const {
    mock, mockRunning, mockBusy, mockLogs, selectedRouteId,
    onPortChange, onToggle, onAddRoute,
    onUpdateRoute, onDeleteRoute, onRouteToRequest, onClearLogs,
    fontSize, tabSize, wordWrap, showLineNumbers
  } = props;

  const route = mock.routes.find((r) => r.id === selectedRouteId) || null;

  const set = (field, value) => onUpdateRoute({ ...route, [field]: value });
  const bodyRef = useRef(null);

  const responseMode = route && route.responseMode === 'script' ? 'script' : 'template';
  const rules = (route && route.rules) || [];

  const setRule = (index, patch) => {
    set('rules', rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };
  const moveRule = (index, dir) => {
    const to = index + dir;
    if (to < 0 || to >= rules.length) return;
    const next = [...rules];
    [next[index], next[to]] = [next[to], next[index]];
    set('rules', next);
  };

  /** 在 Body 编辑区光标处插入模板变量（textarea） */
  const insertVar = (token) => {
    const ta = bodyRef.current;
    if (!ta) {
      set('body', (route.body || '') + token);
      return;
    }
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? start;
    const next = ta.value.slice(0, start) + token + ta.value.slice(end);
    set('body', next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = start + token.length;
    });
  };

  return (
    <div className="mock-panel">
      <section className="mock-hero">
        <div className="mock-hero-head">
          <span className="mock-kind-tile palette-tint-blue" aria-hidden="true"><JbIcon name="cloud" size={18} /></span>
          <div className="mock-hero-ident">
            <div className="mock-hero-eyebrow">MOCK SERVICE <span>本地接口模拟</span></div>
            <div className="mock-hero-title">Mock 服务</div>
          </div>
          <span
            className={`mock-status-pill ${mockRunning ? 'is-on' : 'is-off'}${mockBusy ? ' is-busy' : ''}`}
            role="status"
            aria-live="polite"
          >
            <i aria-hidden="true" />
            {mockBusy ? (mockRunning ? '停止中…' : '启动中…') : (mockRunning ? '运行中' : '未启动')}
          </span>
          <span className="flex-spacer" />
          <label className="mock-port-field" title={mockRunning ? '停止服务后可修改端口' : '服务监听端口'}>
            <span>端口</span>
            <input
              className="mock-port-input"
              type="number"
              value={mock.port}
              disabled={mockRunning}
              onChange={(e) => onPortChange(parseInt(e.target.value, 10) || 3600)}
              aria-label="Mock 服务端口"
            />
          </label>
          {onAddRoute && (
            <button type="button" className="btn-secondary mock-hero-btn" onClick={onAddRoute}>
              <JbIcon name="add" size={12} />新建路由
            </button>
          )}
          <button
            type="button"
            className={`${mockRunning ? 'btn-danger' : 'btn-primary'} mock-toggle-btn`}
            disabled={mockBusy}
            onClick={onToggle}
          >
            <JbIcon name={mockRunning ? 'stop' : 'play'} size={12} />
            {mockBusy ? (mockRunning ? '停止中…' : '启动中…') : (mockRunning ? '停止' : '启动')}
          </button>
        </div>
        <div className="mock-url-bar">
          <span className="mock-url-ic" aria-hidden="true"><JbIcon name="earth" size={14} /></span>
          <span className="mock-url-label">服务地址</span>
          <code className="mock-url-value">http://localhost:{mock.port}</code>
          <span className={`mock-url-state${mockRunning ? ' is-on' : ''}`}>
            {mockRunning ? '监听中' : '启动后可访问'}
          </span>
          <span className="flex-spacer" />
          <span className="mock-url-meta"><JbIcon name="services" size={12} />{mock.routes.length} 条路由</span>
        </div>
      </section>

      <div className="mock-workspace">
        <section className={`mock-editor-card${route ? '' : ' is-empty'}`}>
          <div className="mock-card-head">
            <span className="mock-card-icon palette-tint-purple" aria-hidden="true"><JbIcon name="link" size={15} /></span>
            {route ? (
              <>
                <input
                  className="route-name-input"
                  value={route.name}
                  onChange={(e) => set('name', e.target.value)}
                  placeholder="路由名称"
                  aria-label="Mock 路由名称"
                />
                <label className="mock-switch" title="是否启用当前 Mock 路由">
                  <input
                    type="checkbox"
                    checked={route.enabled !== false}
                    onChange={(e) => set('enabled', e.target.checked)}
                    aria-label="启用当前 Mock 路由"
                  />
                  <span className="mock-switch-track" aria-hidden="true"><span className="mock-switch-thumb" /></span>
                  <span className="mock-switch-text">{route.enabled !== false ? '已启用' : '已停用'}</span>
                </label>
                <div className="mock-card-actions">
                  <button
                    type="button"
                    className="btn-secondary mock-card-btn"
                    title="基于当前路由创建调试请求"
                    onClick={() => onRouteToRequest(route)}
                  >
                    <JbIcon name="play" size={12} />转调试请求
                  </button>
                  <button
                    type="button"
                    className="btn-secondary mock-card-btn mock-danger-btn"
                    title="删除当前 Mock 路由"
                    onClick={() => onDeleteRoute(route.id)}
                  >
                    <JbIcon name="trash" size={12} />删除
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="mock-card-title">路由配置</span>
                <span className="flex-spacer" />
              </>
            )}
          </div>

          {!route ? (
            <div className="mock-editor-empty">
              <span className="mock-empty-ic palette-tint-blue" aria-hidden="true"><JbIcon name="services" size={20} /></span>
              <b>选择或新建一个 Mock 路由</b>
              <span>从左侧 Mock 列表选择路由，或新建路由后在这里配置匹配条件、响应头与返回内容。</span>
              {onAddRoute && (
                <button type="button" className="btn-primary mock-empty-btn" onClick={onAddRoute}>
                  <JbIcon name="add" size={12} />新建路由
                </button>
              )}
            </div>
          ) : (
            <div className="mock-editor-body">
              <div className="mock-endpoint-row">
                <select
                  className={`method-select method-${route.method} mock-method-select`}
                  value={route.method}
                  onChange={(e) => set('method', e.target.value)}
                  aria-label="Mock 路由方法"
                >
                  {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <input
                  className="mock-path-input"
                  value={route.path}
                  onChange={(e) => set('path', e.target.value)}
                  placeholder="/api/user/:id 支持 :参数 与 * 通配"
                  aria-label="Mock 路由路径"
                  spellCheck={false}
                />
                <label className="mock-number-field">
                  <span>状态码</span>
                  <input
                    className="mock-number-input"
                    type="number"
                    value={route.status}
                    onChange={(e) => set('status', parseInt(e.target.value, 10) || 200)}
                    aria-label="默认响应状态码"
                  />
                </label>
                <label className="mock-number-field">
                  <span>延迟</span>
                  <input
                    className="mock-number-input"
                    type="number"
                    value={route.delayMs ?? ''}
                    onChange={(e) => set('delayMs', parseInt(e.target.value, 10) || 0)}
                    aria-label="响应延迟毫秒"
                  />
                  <em>ms</em>
                </label>
              </div>

              <div className="mock-section">
              <div className="mock-section-title"><span>响应 Headers</span></div>
                <KeyValueEditor
                  rows={route.headers || []}
                  onChange={(rows) => set('headers', rows)}
                  keyPlaceholder="Header 名"
                  valuePlaceholder="Header 值"
                  columnHeaders
                />
              </div>

              <div className="mock-section">
                <div className="mock-section-title">
                  <span>条件规则</span>
                  <span className="hint">按顺序评估，首个命中的规则生效；均未命中时回落下方默认响应</span>
                  <button
                    type="button"
                    className="btn-text mock-add-rule"
                    onClick={() => set('rules', [...rules, newRule()])}
                  >
                    <JbIcon name="add" size={11} /> 添加规则
                  </button>
                </div>
                {rules.length > 0 && responseMode === 'script' && (
                  <div className="env-hint mock-inline-hint">脚本模式下条件规则不生效，响应完全由脚本控制</div>
                )}
                {rules.map((rule, i) => (
                  <div key={rule.id || i} className="mock-rule">
                    <div className="mock-rule-head">
                      <input
                        type="checkbox"
                        checked={rule.enabled !== false}
                        onChange={(e) => setRule(i, { enabled: e.target.checked })}
                        aria-label={`启用规则 ${i + 1}`}
                      />
                      <input
                        className="rule-name-input"
                        placeholder={`规则 ${i + 1}`}
                        value={rule.name || ''}
                        onChange={(e) => setRule(i, { name: e.target.value })}
                        aria-label={`规则 ${i + 1} 名称`}
                      />
                      <div className="mock-rule-actions">
                        <button
                          type="button"
                          className="mock-rule-move"
                          title="上移"
                          aria-label="上移规则"
                          disabled={i === 0}
                          onClick={() => moveRule(i, -1)}
                        >↑</button>
                        <button
                          type="button"
                          className="mock-rule-move"
                          title="下移"
                          aria-label="下移规则"
                          disabled={i === rules.length - 1}
                          onClick={() => moveRule(i, 1)}
                        >↓</button>
                        <button
                          type="button"
                          className="mock-rule-del"
                          title="删除规则"
                          aria-label="删除规则"
                          onClick={() => set('rules', rules.filter((_, idx) => idx !== i))}
                        ><JbIcon name="trash" size={12} /></button>
                      </div>
                    </div>
                    <div className="mock-rule-cond">
                      <span className="rule-label">当</span>
                      <select
                        value={(rule.when && rule.when.source) || 'query'}
                        onChange={(e) => setRule(i, { when: { ...rule.when, source: e.target.value } })}
                        aria-label="条件来源"
                      >
                        {RULE_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </select>
                      <input
                        className="rule-key-input"
                        placeholder={rule.when && rule.when.source === 'body' ? '字段路径如 user.name' : '名称'}
                        value={(rule.when && rule.when.key) || ''}
                        onChange={(e) => setRule(i, { when: { ...rule.when, key: e.target.value } })}
                        aria-label="条件字段"
                      />
                      <select
                        value={(rule.when && rule.when.op) || 'eq'}
                        onChange={(e) => setRule(i, { when: { ...rule.when, op: e.target.value } })}
                        aria-label="条件运算符"
                      >
                        {RULE_OPS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                      {!['exists', 'not-exists'].includes((rule.when && rule.when.op) || 'eq') && (
                        <input
                          className="rule-value-input"
                          placeholder="对比值"
                          value={(rule.when && rule.when.value) || ''}
                          onChange={(e) => setRule(i, { when: { ...rule.when, value: e.target.value } })}
                          aria-label="条件对比值"
                        />
                      )}
                      <label className="mock-rule-status">
                        <span>状态码</span>
                        <input
                          className="mock-number-input"
                          type="number"
                          value={rule.status ?? 200}
                          onChange={(e) => setRule(i, { status: parseInt(e.target.value, 10) || 200 })}
                          aria-label="命中时状态码"
                        />
                      </label>
                    </div>
                    <textarea
                      className="body-textarea mock-rule-body"
                      placeholder="命中时返回的 Body（支持模板变量；留空则用默认 Body）"
                      value={rule.body || ''}
                      onChange={(e) => setRule(i, { body: e.target.value })}
                      spellCheck={false}
                    />
                  </div>
                ))}
              </div>

              <div className="mock-section">
                <div className="mock-section-title">
                  <span>响应 Body</span>
                  <span className="mode-switch">
                    {['template', 'script'].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`mock-mode-btn${responseMode === m ? ' mode-active' : ''}`}
                        onClick={() => set('responseMode', m)}
                      >{m === 'template' ? '模板' : '脚本'}</button>
                    ))}
                  </span>
                  {responseMode === 'template' && (
                    <select
                      className="var-insert-select"
                      value=""
                      title="在光标处插入模板变量"
                      aria-label="在光标处插入模板变量"
                      onChange={(e) => { if (e.target.value) insertVar(e.target.value); e.target.value = ''; }}
                    >
                      <option value="">插入变量…</option>
                      {TEMPLATE_VARS.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {g.tokens.map((t) => <option key={t} value={t}>{t}</option>)}
                        </optgroup>
                      ))}
                    </select>
                  )}
                </div>
                {responseMode === 'template' ? (
                  <textarea
                    ref={bodyRef}
                    className="body-textarea mock-body-textarea"
                    value={route.body}
                    onChange={(e) => set('body', e.target.value)}
                    placeholder='例如：{"code":0,"data":{"id":"{{params.id}}"}}'
                    spellCheck={false}
                  />
                ) : (
                  <CodeEditor
                    className="mock-script-code"
                    language="javascript"
                    fontSize={fontSize}
                    tabSize={tabSize}
                    wordWrap={wordWrap}
                    showLineNumbers={showLineNumbers}
                    placeholder={SCRIPT_PLACEHOLDER}
                    value={route.script || ''}
                    onChange={(v) => set('script', v)}
                  />
                )}
              </div>
            </div>
          )}
        </section>

        <section className="mock-logs-card">
          <div className="mock-logs-head">
            <span className="mock-logs-ic palette-tint-orange" aria-hidden="true"><JbIcon name="time" size={14} /></span>
            <div className="mock-logs-copy">
              <b>请求日志</b>
              <span>命中与未命中会实时记录</span>
            </div>
            <span className="mock-log-count">{mockLogs.length}</span>
            <button type="button" className="btn-text mock-clear-logs" disabled={mockLogs.length === 0} onClick={onClearLogs}>清空</button>
          </div>
          <div className="log-list">
            {mockLogs.length === 0 ? (
              <div className="mock-log-empty">
                <span className="mock-empty-ic palette-tint-orange" aria-hidden="true">
                  <JbIcon name={mockRunning ? 'activity' : 'time'} size={18} />
                </span>
                <b>{mockRunning ? '还没有命中记录' : 'Mock 服务未启动'}</b>
                <span>
                  {mockRunning
                    ? `客户端请求 http://localhost:${mock.port} 下配置的路由后，命中与未命中会实时列在这里。也可以在接口响应面板点「响应转 Mock」，用真实报文快速造数据。`
                    : '启动后按左侧路由表拦截请求，命中记录会实时列在这里，便于对照报文调试前端逻辑。'}
                </span>
                {!mockRunning && (
                  <button type="button" className="btn-primary mock-empty-btn" onClick={onToggle} disabled={mockBusy}>
                    {mockBusy ? '启动中…' : '启动 Mock 服务'}
                  </button>
                )}
              </div>
            ) : mockLogs.map((log) => (
              <div key={log.id} className={`log-item ${log.matched ? '' : 'log-unmatched'}`}>
                <span className="log-time">{log.time.substring(11, 19)}</span>
                <span className={`method method-${log.method}`}>{log.method}</span>
                <span className="log-path" title={log.path}>{log.path}</span>
                <span className={`status-tag ${log.status < 400 ? 'status-good' : 'status-bad'}`}>{log.status}</span>
                {!log.matched && <span className="log-miss">未匹配</span>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
