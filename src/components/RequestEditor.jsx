import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { JbIcon } from './Icons.jsx';
import KeyValueEditor from './KeyValueEditor.jsx';
import VarInput from './VarInput.jsx';
import CodeEditor from './CodeEditor.jsx';
import { syncParamsFromUrl, buildUrlFromParams, parseFormBody, buildFormBody } from '../utils/urlSync.js';
import { AUTH_TYPES, newAuth, previewAuthHeader } from '../utils/authUtil.js';
import { parseCurl } from '../utils/curlUtil.js';
import { renderMarkdown } from '../utils/markdownUtil.js';
import { COMMON_HEADERS } from '../utils/headerNames.js';
import { INTROSPECTION_QUERY, parseIntrospection, buildOperationSkeleton, buildVariablesSkeleton } from '../utils/graphqlUtil.js';
import { resolveVars } from '../utils/envUtil.js';
import { applyPresetToHeaders } from '../utils/headerPresets.js';
import { applyPresetToParams } from '../utils/paramPresets.js';
import { diffJson, parseSnapJson, fmtDiffValue } from '../utils/responseDiff.js';
import { SCRIPT_TEMPLATES } from '../utils/scriptTemplates.js';
import { diffRequests, describeChange, changeLabel, shortenValue } from '../utils/requestDelta.js';
import { variantLabels, findDuplicateVariant, sameRequestContent } from '../utils/endpointUtil.js';

import { HeaderPresetsModal } from './Modals.jsx';
import { ParamPresetsModal } from './Modals.jsx';

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS'];

/**
 * 聚合模式变体栏（编辑器顶部）：同接口变体胶囊（单行横向滚动）+「＋存为变体」。
 * - 已保存且只有自己 1 个变体：不显示
 * - 未保存的请求，集合里已有同接口：显示已有变体；发送过则提示「存为变体？」
 * - 内容与某个已有变体完全相同：不允许重复保存，提供「切换到它」
 */
function VariantBar({ variants, request, activeRequestId, requestSaved, hint, onSwitch, onSave, onDismiss }) {
  const scrollRef = useRef(null);
  const list = variants || [];
  const show = requestSaved ? list.length >= 2 : list.length >= 1;
  const labels = show ? variantLabels(list) : new Map();
  const dup = show ? findDuplicateVariant(list, request) : null;
  const savedSelf = list.find((v) => v.id === (request && request.id));
  const edited = !!(savedSelf && !sameRequestContent(savedSelf, request));

  // 当前变体滚动到可见区域
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const on = box.querySelector('.variant-pill.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeRequestId, list.length]);

  // 纵向滚轮映射为横向滚动
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return undefined;
    const onWheel = (e) => {
      if (box.scrollWidth <= box.clientWidth) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { box.scrollLeft += e.deltaY; e.preventDefault(); }
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, [show]);

  if (!show) return null;

  const dupLabel = dup ? (labels.get(dup.id) || dup.name || dup.url) : '';
  let saveTitle = '把当前内容存为同接口的一个新变体';
  if (dup) saveTitle = `与已有变体「${dupLabel}」内容相同，无需重复保存`;
  else if (requestSaved && !edited) saveTitle = '内容未修改，改动参数或 Body 后可另存为新变体';

  return (
    <div className="variant-bar">
      <span className="variant-bar-label">变体 {list.length}</span>
      <div className="variant-scroll" ref={scrollRef}>
        {list.map((v) => {
          const label = labels.get(v.id) || v.name || v.url;
          const on = v.id === activeRequestId;
          return (
            <button
              key={v.id}
              type="button"
              className={`variant-pill${on ? ' on' : ''}${dup && dup.id === v.id ? ' same' : ''}`}
              title={`${label}\n${v.url}${on && edited ? '\n（当前有未保存的修改）' : ''}`}
              onClick={() => onSwitch && onSwitch(v)}
            >
              {label}{on && edited ? ' *' : ''}
            </button>
          );
        })}
      </div>
      <div className="variant-actions">
        {dup ? (
          <span className="variant-note">
            与「{dupLabel}」相同
            <button type="button" className="btn-text" onClick={() => onSwitch && onSwitch(dup)}>切换到它</button>
          </span>
        ) : hint && !requestSaved ? (
          <span className="variant-note variant-note-hint">
            这是同接口的新参数组合，存为变体？
            <button type="button" className="btn-primary variant-save-btn" onClick={onSave}>存为变体</button>
            <button type="button" className="btn-text" onClick={onDismiss}>忽略</button>
          </span>
        ) : (
          <button
            type="button"
            className="variant-pill variant-pill-new"
            title={saveTitle}
            disabled={requestSaved && !edited}
            onClick={onSave}
          >＋ 存为变体</button>
        )}
      </div>
    </div>
  );
}
/** 页签顺序：切换时据目标位置决定抽拉方向（Body 紧随 Params，高频页签前置） */
const TAB_ORDER = ['params', 'body', 'headers', 'history', 'auth', 'script', 'settings', 'doc', 'examples'];
/** 常驻页签：无论容器多窄都不收进「更多」菜单、不让位给当前页签 */
const PINNED_TABS = ['params', 'body', 'headers'];

/** Body 类型：内部值 → 显示名 / 说明（下拉分组菜单用） */
const BODY_TYPE_LABELS = {
  none: '无 Body',
  json: 'JSON',
  text: '纯文本',
  form: '表单 (x-www-form-urlencoded)',
  multipart: 'Multipart 表单',
  graphql: 'GraphQL'
};
const BODY_TYPE_DESC = {
  none: 'GET 等无请求体场景',
  json: 'application/json',
  text: 'text/plain',
  form: '键值对表单',
  multipart: '含文件上传',
  graphql: 'query + variables'
};

/**
 * 脚本片段插入浮层：按分类展示模板，选中后插入代码到目标字段
 */
function ScriptSnippetPopover({ onInsert }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef(null);
  const popoverRef = useRef(null);

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const handleClick = (e) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target) &&
          btnRef.current && !btnRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  return (
    <div className="script-snippet-wrapper">
      <button
        ref={btnRef}
        className="script-snippet-btn"
        title="插入脚本模板片段"
        onClick={() => setOpen(!open)}
      >
        插入片段
      </button>
      {open && (
        <div className="snippet-popover" ref={popoverRef}>
          {SCRIPT_TEMPLATES.map((cat) => (
            <div key={cat.category} className="snippet-category">
              <div className="snippet-category-title">{cat.category}</div>
              {cat.templates.map((tpl) => (
                <div key={tpl.name} className="snippet-item" onClick={() => { onInsert(tpl.code); setOpen(false); }}>
                  {tpl.name}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 请求顶栏（全宽）：方法 + URL + 发送，独立于下方分栏区，保证 URL 完整可见
 * （保存移入标题行，cURL/代码移入右侧工具条）
 */
export function RequestBar({ request, sending, error, varNames = [], varMap = null, activeEnv = null, urlHistory = [], onChange, onSend, onCancel, onToast }) {
  const [methodOpen, setMethodOpen] = useState(false);

  useEffect(() => {
    if (!methodOpen) return;
    const close = () => setMethodOpen(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [methodOpen]);

  /** URL 编辑 → 自动解析 query 到 Params 表 */
  const setUrl = (url) => {
    onChange({ ...request, url, params: syncParamsFromUrl(url, request.params) });
  };

  // ---- URL 历史自动补全 ----
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [sugIndex, setSugIndex] = useState(-1);
  // 完整 URL 展开面板：长 URL 在单行输入框里被裁尾，Alt+Enter 或点「全文」展开多行查看
  const [urlExpanded, setUrlExpanded] = useState(false);
  const sugTimeoutRef = useRef(null);

  const filterSuggestions = (input) => {
    if (!input || !urlHistory.length) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    const lower = input.toLowerCase();
    const matches = urlHistory.filter((h) => h.url.toLowerCase().includes(lower)).slice(0, 8);
    setSuggestions(matches);
    setShowSuggestions(matches.length > 0);
    setSugIndex(-1);
  };

  const handleUrlChange = (url) => {
    setUrl(url);
    filterSuggestions(url);
  };

  const handleSelectSuggestion = (item) => {
    onChange({ ...request, url: item.url, method: item.method, params: syncParamsFromUrl(item.url, request.params) });
    setShowSuggestions(false);
    setSuggestions([]);
  };

  const handleUrlBlur = () => {
    sugTimeoutRef.current = setTimeout(() => {
      setShowSuggestions(false);
    }, 150);
  };

  const handleUrlFocus = () => {
    if (sugTimeoutRef.current) clearTimeout(sugTimeoutRef.current);
    if (request.url) filterSuggestions(request.url);
  };

  const handleKeyDown = (e) => {
    // Alt+Enter：展开/收起完整 URL（优先于补全导航处理）
    if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      setUrlExpanded((v) => !v);
      return;
    }
    // URL suggestions 键盘导航
    if (showSuggestions && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSugIndex((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSugIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
        return;
      }
      if (e.key === 'Enter' && sugIndex >= 0) {
        e.preventDefault();
        handleSelectSuggestion(suggestions[sugIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowSuggestions(false);
        return;
      }
    }
    if (e.key === 'Enter' && !sending) {
      onSend();
    }
  };

  /** 粘贴 cURL 命令自动识别导入（覆盖方法/URL/Headers/Body/授权） */
  const handlePaste = (e) => {
    const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!/^\s*(\$\s*)?curl(\.exe)?\s/i.test(text)) return;
    e.preventDefault();
    try {
      const parsed = parseCurl(text);
      onChange({
        ...request,
        method: parsed.method,
        url: parsed.url,
        params: syncParamsFromUrl(parsed.url, []),
        headers: parsed.headers,
        bodyType: parsed.bodyType,
        body: parsed.body,
        auth: parsed.auth ? { ...newAuth(), ...parsed.auth } : request.auth
      });
      if (onToast) onToast('已识别 cURL 命令并填充请求', 'success');
    } catch (err) {
      if (onToast) onToast('cURL 解析失败：' + err.message, 'error');
    }
  };

  // 激活环境设了颜色时，请求栏左侧展示环境警示色条，避免发错环境
  const envColor = activeEnv && activeEnv.color ? activeEnv.color : null;

  // 完整 URL 展开面板数据：按 ? 与 & 断行，长 URL 一眼看全并可整段复制
  const rawUrl = request.url || '';
  const urlQIdx = rawUrl.indexOf('?');
  const urlBase = urlQIdx >= 0 ? rawUrl.slice(0, urlQIdx) : rawUrl;
  const urlPairs = urlQIdx >= 0 ? rawUrl.slice(urlQIdx + 1).split('&').filter(Boolean) : [];
  // 仅当 URL 长到单行大概率看不全时才占位，短 URL 不加噪声、不挤输入框
  const showUrlToggle = rawUrl.length > 80;

  return (
    <>
    <div
      className={`request-bar${envColor ? ' env-tinted' : ''}`}
      style={envColor ? { '--env-accent': envColor } : undefined}
      title={envColor ? `当前环境：${activeEnv.name}` : undefined}
    >
      <div className="method-dropdown" style={{ position: 'relative' }}>
        <button
          className={`method-select method-input method-${request.method}`}
          title="选择 HTTP 方法"
          onClick={() => setMethodOpen(!methodOpen)}
        >
          {request.method} <span className="method-caret">▾</span>
        </button>
        {methodOpen && (
          <div className="method-dropdown-menu" onMouseDown={(e) => e.stopPropagation()}>
            {METHODS.map((m) => (
              <div
                key={m}
                className={`method-dropdown-item method-${m} ${m === request.method ? 'active' : ''}`}
                onClick={() => { onChange({ ...request, method: m }); setMethodOpen(false); }}
              >{m}</div>
            ))}
          </div>
        )}
      </div>
      <div className="url-input-wrap">
        <VarInput
          className={`url-input${error ? ' url-error' : ''}`}
          placeholder="http://localhost:8080/api/...（可直接粘贴 cURL 命令）"
          value={request.url}
          title={request.url || undefined}
          varNames={varNames}
          varMap={varMap}
          highlight
          onChange={handleUrlChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onBlur={handleUrlBlur}
          onFocus={handleUrlFocus}
        />
        {showSuggestions && suggestions.length > 0 && (
          <div className="url-suggestions">
            {suggestions.map((item, i) => (
              <div
                key={item.url}
                className={`url-suggestion-item${i === sugIndex ? ' active' : ''}`}
                onMouseDown={() => handleSelectSuggestion(item)}
              >
                <span className={`method method-${item.method}`}>{item.method}</span>
                <span className="url-suggestion-url">{item.url}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {showUrlToggle && (
        <button
          className="url-full-btn"
          title={urlExpanded ? '收起完整 URL (Alt+Enter)' : '展开查看完整 URL (Alt+Enter)'}
          onClick={() => setUrlExpanded((v) => !v)}
        >{urlExpanded ? '收起' : '全文'}</button>
      )}
      {sending ? (
        <button className="btn-primary btn-sending" title="请求发送中，点击取消" onClick={onCancel}>
          <span className="btn-ring" aria-hidden="true" />发送中
        </button>
      ) : (
        <button className="btn-primary" onClick={onSend}>发送</button>
      )}
      {sending && <span className="url-progress-bar" />}
    </div>
    {urlExpanded && (
      <div className="url-expanded">
        <div className="url-expanded-head">
          <span>完整 URL · {rawUrl.length} 字符 · {urlPairs.length} 个查询参数</span>
          <span className="flex-spacer" />
          <button
            className="btn-text"
            onClick={() => {
              if (navigator.clipboard) navigator.clipboard.writeText(rawUrl);
              if (onToast) onToast('已复制完整 URL', 'success');
            }}
          >复制</button>
          <button className="btn-text" onClick={() => setUrlExpanded(false)}>收起</button>
        </div>
        <pre className="url-expanded-body">{urlBase}{urlPairs.map((p, i) => `\n  ${i === 0 ? '?' : '&'} ${p}`)}</pre>
      </div>
    )}
    </>
  );
}

/**
 * 请求编辑器（顶栏已拆到 RequestBar）：Params / Body / Headers / 授权 / 脚本 / 设置 / 文档 页签
 * URL 中的 query 与 Params 表格双向自动同步；form 类型 Body 以键值表格编辑；
 * multipart 支持文件上传；值输入支持 {{变量}} 自动补全
 */
export default function RequestEditor({ request, varNames = [], varMap = {}, ownerCollection = null, onChange, onExampleToMock, headerPresets = [], onChangeHeaderPresets, paramPresets = [], onChangeParamPresets, fontSize, tabSize, wordWrap, showLineNumbers, workMode = 'classic', variants = [], activeRequestId = null, onSwitchVariant, onSaveVariant, variantHint = false, requestSaved = true, onDismissVariantHint, requestHistory = [] }) {
  // 当前活动页签
  const [tab, setTabRaw] = useState('params');
  const [tabDir, setTabDir] = useState(1); // 滑动方向：目标页签在右侧为 1，左侧为 -1
  const setTab = (key) => {
    setTabDir(TAB_ORDER.indexOf(key) >= TAB_ORDER.indexOf(tab) ? 1 : -1);
    setTabRaw(key);
  };

  // 切到另一个请求时按方法定焦子页签：GET → Params，POST → Body，其余方法保持用户当前所在页签。
  // 仅在「请求身份变化」时生效：同一请求内改方法不会抢走焦点。
  const focusReqIdRef = useRef(null);
  useEffect(() => {
    const id = request && request.id;
    if (!id || id === focusReqIdRef.current) return;
    focusReqIdRef.current = id;
    const m = (request.method || '').toUpperCase();
    if (m === 'GET') setTab('params');
    else if (m === 'POST') setTab('body');
  }, [request]);
  // 「更多页签」（»）下拉：{ top, left } | null
  const [tabsMenu, setTabsMenu] = useState(null);

  // Body 类型下拉：{ top, left } | null（复用同一套外部点击/Esc 关闭逻辑）
  const [bodyMenu, setBodyMenu] = useState(null);

  useEffect(() => {
    if (!bodyMenu) return undefined;
    const onDown = (e) => {
      if (e.target instanceof Element && e.target.closest('.body-type-drop-wrap')) return;
      setBodyMenu(null);
    };
    const onKey = (e) => { if (e.key === 'Escape') setBodyMenu(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [bodyMenu]);

  // 点击面板外或按 Esc 关闭「更多页签」下拉
  useEffect(() => {
    if (!tabsMenu) return undefined;
    const onDown = (e) => {
      if (e.target instanceof Element && e.target.closest('.editor-tabs-more-wrap')) return;
      setTabsMenu(null);
    };
    const onKey = (e) => { if (e.key === 'Escape') setTabsMenu(null); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabsMenu]);

  const [fmtError, setFmtError] = useState('');
  const [docPreview, setDocPreview] = useState(false); // 文档页 Markdown 预览开关
  // Headers 预设：下拉菜单定位 + 管理弹窗开关
  const [presetMenu, setPresetMenu] = useState(null);
  const [presetMgrOpen, setPresetMgrOpen] = useState(false);
  // Params 预设：下拉菜单定位 + 管理弹窗开关
  const [paramPresetMenu, setParamPresetMenu] = useState(null);
  const [paramPresetMgrOpen, setParamPresetMgrOpen] = useState(false);
  // 外部编辑中的脚本 token → 字段名映射（pre/post）
  const [extEditing, setExtEditing] = useState({});
  // 当前活跃的脚本字段（用于插入片段时决定目标）
  const [activeScriptField, setActiveScriptField] = useState('preScript');
  const requestRef = useRef(request);
  requestRef.current = request;
  const extEditingRef = useRef(extEditing);
  extEditingRef.current = extEditing;

  const set = (field, value) => onChange({ ...request, [field]: value });

  // 点击菜单外区域关闭预设下拉
  useEffect(() => {
    if (!presetMenu) return;
    const close = () => setPresetMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [presetMenu]);
  useEffect(() => {
    if (!paramPresetMenu) return;
    const close = () => setParamPresetMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [paramPresetMenu]);

  // 监听外部编辑器保存回传，写回对应脚本字段
  useEffect(() => {
    const unsubscribe = window.api.onScriptChanged(({ token, content }) => {
      const field = extEditingRef.current[token];
      if (field) onChange({ ...requestRef.current, [field]: content });
    });
    return () => {
      unsubscribe();
      // 关闭页面时停止对应监听
      Object.keys(extEditingRef.current).forEach((token) => window.api.closeScriptExternal(token));
    };
  }, []);

  /** 用外部编辑器（VSCode）打开脚本，保存后自动回写 */
  const openExternal = async (field) => {
    const res = await window.api.openScriptExternal({
      name: `${request.name || 'script'}-${field}`,
      content: request[field] || ''
    });
    if (res.ok) setExtEditing((prev) => ({ ...prev, [res.token]: field }));
  };

  const auth = request.auth || newAuth();
  const setAuth = (patch) => set('auth', { ...auth, ...patch });

  /** Params 表编辑 → 自动回写 URL 的 query 部分 */
  const setParams = (rows) => {
    onChange({ ...request, params: rows, url: buildUrlFromParams(request.url, rows) });
  };

  /** form Body 键值表编辑 → 同步序列化 body 字符串 */
  const setFormRows = (rows) => {
    onChange({ ...request, formData: rows, body: buildFormBody(rows) });
  };

  /** JSON Body 一键格式化 */
  const handleFormatJson = () => {
    try {
      const lines = request.body.split('\n');
      // 找到第一个非注释行中 { 或 [ 的位置（JSON 起始行）
      let jsonStart = -1, jsonEnd = -1;
      let depth = 0, open = '', close = '';
      for (let i = 0; i < lines.length; i++) {
        if (/^\s*\/\//.test(lines[i])) continue; // 跳过注释行
        for (const c of lines[i]) {
          if (!open && (c === '{' || c === '[')) { open = c; close = c === '{' ? '}' : ']'; jsonStart = i; }
          if (open) {
            if (c === open) depth++;
            else if (c === close) { depth--; if (depth === 0) { jsonEnd = i; break; } }
          }
        }
        if (jsonEnd >= 0) break;
      }
      if (jsonStart < 0 || jsonEnd < 0) { setFmtError('未找到完整的 JSON 内容'); return; }
      const jsonStr = lines.slice(jsonStart, jsonEnd + 1).join('\n');
      const formatted = JSON.stringify(JSON.parse(jsonStr), null, 2);
      // 原位替换：保留 JSON 前面和后面的所有内容（注释等）
      const before = lines.slice(0, jsonStart).join('\n');
      const after = lines.slice(jsonEnd + 1).join('\n');
      const parts = [before, formatted, after].filter(Boolean);
      set('body', parts.join('\n'));
      setFmtError('');
    } catch (e) {
      setFmtError(e.message);
    }
  };

  const settingsCount = (request.proxy ? 1 : 0) + (request.followRedirects === false ? 1 : 0) +
    (request.timeoutMs && request.timeoutMs !== 30000 ? 1 : 0) +
    (request.httpVersion && request.httpVersion !== 'auto' ? 1 : 0) +
    (request.sslVerify === false ? 1 : 0) + (request.omitEmptyEq ? 1 : 0) +
    (request.cookieJarMode && request.cookieJarMode !== 'default' ? 1 : 0) +
    (request.injectId ? 1 : 0);

  // 发送时自动生成的锁定 Headers 预览（Host / Content-Type / Content-Length / ReqMock-Id）
  const manualKeys = new Set(
    (request.headers || []).filter((h) => h.enabled !== false && h.key).map((h) => h.key.toLowerCase())
  );
  const autoHeaders = [];
  try {
    autoHeaders.push({ key: 'Host', value: new URL(request.url).host, hint: '锁定：发送时按目标地址自动生成' });
  } catch (e) { /* URL 未填写完整时不展示 */ }
  if (request.bodyType !== 'none' && !['GET', 'HEAD'].includes(request.method)) {
    if (!manualKeys.has('content-type')) {
      const ct = request.bodyType === 'json' ? 'application/json'
        : request.bodyType === 'form' ? 'application/x-www-form-urlencoded'
        : request.bodyType === 'graphql' ? 'application/json'
        : request.bodyType === 'multipart' ? 'multipart/form-data; boundary=…' : '';
      if (ct) autoHeaders.push({ key: 'Content-Type', value: ct, hint: '锁定：按 Body 类型自动生成，手动填写同名 Header 时以手动值为准' });
    }
    autoHeaders.push({ key: 'Content-Length', value: '', hint: '锁定：发送时按请求体自动计算' });
  }
  if (request.injectId) autoHeaders.push({ key: 'ReqMock-Id', value: '', hint: '锁定：发送时自动生成 UUID' });

  // 集合继承预览：公共 Headers（请求内同名优先，与发送管线逻辑一致）+ 无授权时继承的集合授权
  const inheritedHeaders = ownerCollection
    ? (ownerCollection.headers || []).filter(
        (h) => h.enabled !== false && h.key && !manualKeys.has(h.key.toLowerCase())
      )
    : [];
  const inheritedAuth = ownerCollection && ownerCollection.auth &&
    ownerCollection.auth.type !== 'none' && auth.type === 'none' ? ownerCollection.auth : null;

  // 授权头预览：请求自身授权优先，其次继承集合授权；字段先做变量替换再生成（与发送时一致）
  const effectiveAuth = auth.type !== 'none' ? auth : inheritedAuth;
  const authPreview = previewAuthHeader(effectiveAuth ? {
    ...effectiveAuth,
    username: resolveVars(effectiveAuth.username || '', varMap),
    password: resolveVars(effectiveAuth.password || '', varMap),
    token: resolveVars(effectiveAuth.token || '', varMap),
    value: resolveVars(effectiveAuth.value || '', varMap)
  } : null);
  const authRows = authPreview && !manualKeys.has(authPreview.key.toLowerCase())
    ? [{
        key: authPreview.key,
        value: authPreview.value,
        mark: effectiveAuth === inheritedAuth ? 'import' : 'lock',
        hint: effectiveAuth === inheritedAuth
          ? `继承自集合「${ownerCollection.name}」的授权，发送时自动附加`
          : '锁定：按「授权」页签配置自动生成，手动填写同名 Header 时以手动值为准'
      }]
    : [];

  // 锁定行合并：集合继承的公共 Headers（⏬）+ 授权头 + 自动生成（🔒），内联置顶展示在请求头表格中
  const lockedHeaderRows = [
    ...inheritedHeaders.map((h) => ({
      key: h.key,
      value: resolveVars(h.value, varMap),
      mark: 'import',
      hint: `继承自集合「${ownerCollection.name}」的公共 Headers，请求内同名 Header 优先`
    })),
    ...authRows,
    ...autoHeaders
  ];

  // Headers 工具栏「预设」按钮 + 下拉菜单（应用预设 / 管理预设）
  const presetsBtn = (
    <>
      <button
        className={`icon-btn kv-bulk-btn ${presetMenu ? 'on' : ''}`}
        title="应用 HTTP 请求头预设"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (presetMenu) { setPresetMenu(null); return; }
          const rect = e.currentTarget.getBoundingClientRect();
          setPresetMenu({ top: rect.bottom + 4, left: rect.left });
        }}
      >预设 <JbIcon name="caret-down" size={10} className="caret-icon" /></button>
      {presetMenu && (
        <div className="ctx-menu hp-menu" style={{ top: presetMenu.top, left: presetMenu.left }} onMouseDown={(e) => e.stopPropagation()}>
          {headerPresets.map((p) => (
            <div
              key={p.id}
              className="ctx-item"
              title={p.rows.map((r) => `${r.key}: ${r.value}`).join('\n')}
              onClick={() => { set('headers', applyPresetToHeaders(request.headers, p)); setPresetMenu(null); }}
            >
              {p.name}{p.builtIn ? <span className="hp-builtin-tag">内置</span> : null}
              <span className="ctx-kbd">{p.rows.length} 项</span>
            </div>
          ))}
          <div className="ctx-sep" />
          <div className="ctx-item" onClick={() => { setPresetMenu(null); setPresetMgrOpen(true); }}>管理预设…</div>
        </div>
      )}
    </>
  );

  // Params 工具栏「预设」按钮 + 下拉菜单
  const paramPresetsBtn = (
    <>
      <button
        className={`icon-btn kv-bulk-btn ${paramPresetMenu ? 'on' : ''}`}
        title="应用参数预设"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (paramPresetMenu) { setParamPresetMenu(null); return; }
          const rect = e.currentTarget.getBoundingClientRect();
          setParamPresetMenu({ top: rect.bottom + 4, left: rect.left });
        }}
      >预设 <JbIcon name="caret-down" size={10} className="caret-icon" /></button>
      {paramPresetMenu && (
        <div className="ctx-menu hp-menu" style={{ top: paramPresetMenu.top, left: paramPresetMenu.left }} onMouseDown={(e) => e.stopPropagation()}>
          {paramPresets.map((p) => (
            <div
              key={p.id}
              className="ctx-item"
              title={p.rows.map((r) => `${r.key}=${r.value}`).join('\n')}
              onClick={() => { setParams(applyPresetToParams(request.params, p)); setParamPresetMenu(null); }}
            >
              {p.name}{p.builtIn ? <span className="hp-builtin-tag">内置</span> : null}
              <span className="ctx-kbd">{p.rows.length} 项</span>
            </div>
          ))}
          <div className="ctx-sep" />
          <div className="ctx-item" onClick={() => { setParamPresetMenu(null); setParamPresetMgrOpen(true); }}>管理预设…</div>
        </div>
      )}
    </>
  );

  // ---- 页签可见性（Bruno 式溢出收纳，对标 Bruno 的标签栏行为）----
  // 按原顺序尽量填满行宽，放不下的收进行尾 » 菜单（菜单只列被隐藏的页签）；
  // 当前页签若被挤掉则强制补到可见区末尾。各页签自然宽由隐藏 sizer 一次量出，
  // 行宽变化走 ResizeObserver，判定是纯算术比较——不回读 scrollWidth，无两档抖动。
  const tabsRowRef = useRef(null);
  const tabsSizerRef = useRef(null);
  // 首帧先全显（常规宽度下即终态，避免闪一下 » ）
  const [visibleKeys, setVisibleKeys] = useState(TAB_ORDER);

  const tabDefs = [
    ['params', 'Params', request.params.filter((p) => p.key).length, false, true],
    ['body', 'Body', 0, request.bodyType !== 'none', false],
    ['headers', 'Headers', request.headers.filter((h) => h.key).length, false, true],
    ['history', '历史', requestHistory.length, false, true],
    ['auth', '授权', 0, auth.type !== 'none', false],
    ['script', '脚本', 0, !!(request.preScript || request.postScript), false],
    ['settings', '设置', 0, settingsCount > 0, false],
    ['doc', '文档', 0, !!request.doc, false],
    ['examples', '示例', (request.examples || []).length, false, true]
  ];

  /** Bruno 式溢出判定：返回应显示的页签 key 序列。
      常驻三项（PINNED_TABS）打底永不收纳；其余按原序尽量装下；
      当前页签被挤掉时补到可见区末尾（让位的只可能是非常驻项） */
  const computeVisibleTabs = () => {
    const row = tabsRowRef.current;
    const sizer = tabsSizerRef.current;
    if (!row || !sizer) return null;
    const rowStyle = getComputedStyle(row);
    const avail = row.clientWidth - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight);
    if (!(avail > 0)) return null;
    const widths = Array.from(sizer.querySelectorAll(':scope > button')).map((b) => b.offsetWidth);
    const moreWrap = sizer.querySelector('.editor-tabs-more-wrap');
    const moreW = moreWrap ? moreWrap.offsetWidth : 0;
    const GAP = 2; // 与 .editor-tabs 的 gap 保持一致
    const all = tabDefs.map((d) => d[0]);
    const n = all.length;
    const sumW = (list) => list.reduce((acc, i) => acc + widths[i], 0) + GAP * Math.max(0, list.length - 1);
    if (sumW([...Array(n).keys()]) <= avail) return all; // 全放得下：无 »
    // 放不下：预留 » 入口宽度，常驻三项打底，其余按原序尽量装下
    const budget = avail - moreW - GAP;
    const pinnedIdx = [];
    const restIdx = [];
    tabDefs.forEach((d, i) => (PINNED_TABS.includes(d[0]) ? pinnedIdx : restIdx).push(i));
    const vis = [...pinnedIdx];
    let cum = sumW(pinnedIdx);
    for (const i of restIdx) {
      if (cum + GAP + widths[i] <= budget) {
        vis.push(i);
        cum += GAP + widths[i];
      }
    }
    const activeIdx = Math.max(0, tabDefs.findIndex((d) => d[0] === tab));
    if (!vis.includes(activeIdx)) {
      // 当前页签被挤掉：可见区末尾的非常驻项逐个让位，把它补到末尾
      const list = [...vis];
      while (list.length > pinnedIdx.length && sumW([...list, activeIdx]) + GAP + moreW > avail) list.pop();
      list.push(activeIdx);
      return list.map((i) => all[i]);
    }
    return vis.map((i) => all[i]);
  };

  // ResizeObserver 闭包只建一次，经 ref 取最新判定函数，避免拿到旧 tabDefs / 旧 tab
  const computeVisibleRef = useRef(computeVisibleTabs);
  computeVisibleRef.current = computeVisibleTabs;
  const applyVisible = (next) => {
    if (!next) return;
    setVisibleKeys((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
  };
  // 每次渲染后重算：页签数量 / 计数 / 当前页签变化的收敛点（值不变时 setState 被跳过，不会死循环）
  useLayoutEffect(() => { applyVisible(computeVisibleTabs()); });
  // 行宽变化（拖窗口、拖分栏）触发重算
  useEffect(() => {
    const row = tabsRowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => applyVisible(computeVisibleRef.current()));
    ro.observe(row);
    return () => ro.disconnect();
  }, []);

  const visibleDefs = visibleKeys.map((k) => tabDefs.find((d) => d[0] === k)).filter(Boolean);
  const hiddenDefs = tabDefs.filter((d) => !visibleKeys.includes(d[0]));

  const renderTabBtn = ([key, label, count, hasDot, hasCount]) => (
    <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
      {label}
      {hasCount && count > 0 && <span className="tab-count">({count})</span>}
      {hasDot && <span className="dot-indicator" />}
      {tab === key && <motion.span className="tab-indicator" layoutId="req-tab-indicator" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
    </button>
  );

  return (
    <div className="request-editor">
      {workMode === 'endpoint' && (
        <VariantBar
          variants={variants}
          request={request}
          activeRequestId={activeRequestId}
          requestSaved={requestSaved}
          hint={variantHint}
          onSwitch={onSwitchVariant}
          onSave={onSaveVariant}
          onDismiss={onDismissVariantHint}
        />
      )}
      <div className="editor-tabs" ref={tabsRowRef}>
        {visibleDefs.map(renderTabBtn)}
        {hiddenDefs.length > 0 && (
          <span className="editor-tabs-more-wrap">
            <button
              className={`editor-tabs-more${tabsMenu ? ' on' : ''}`}
              title="更多页签"
              aria-label="更多页签"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setTabsMenu(tabsMenu ? null : { top: rect.bottom + 4, left: Math.min(rect.left, window.innerWidth - 180) });
              }}
            ><JbIcon name="double-chevron-right" size={14} /></button>
            {tabsMenu && (
              <div className="ctx-menu hp-menu editor-tabs-menu" style={{ top: tabsMenu.top, left: tabsMenu.left }} onMouseDown={(e) => e.stopPropagation()}>
                {hiddenDefs.map(([key, label, count, , hasCount]) => (
                  <div key={key} className="ctx-item" onClick={() => { setTab(key); setTabsMenu(null); }}>
                    <span className="ctx-label">{label}</span>
                    {hasCount && count > 0 && <span className="ctx-kbd">{count}</span>}
                  </div>
                ))}
              </div>
            )}
          </span>
        )}
      </div>

      {/* 隐藏 sizer：与页签行同款类（.editor-tabs）保证量出的自然宽一致，一次量完不参与交互 */}
      <div className="editor-tabs editor-tabs-sizer" ref={tabsSizerRef} aria-hidden="true">
        {tabDefs.map(([key, label, count, hasDot, hasCount]) => (
          <button key={key} className={tab === key ? 'active' : ''} tabIndex={-1}>
            {label}
            {hasCount && count > 0 && <span className="tab-count">({count})</span>}
            {hasDot && <span className="dot-indicator" />}
          </button>
        ))}
        <span className="editor-tabs-more-wrap">
          <button className="editor-tabs-more" tabIndex={-1}><JbIcon name="double-chevron-right" size={14} /></button>
        </span>
      </div>

      <div className="editor-content">
        <div className="editor-pane">
        {tab === 'params' && (
          <KeyValueEditor
            rows={request.params}
            onChange={setParams}
            keyPlaceholder="参数名"
            valuePlaceholder="参数值"
            varNames={varNames}
            varMap={varMap}
            label="参数列表"
            toolbarExtra={paramPresetsBtn}
          />
        )}
        {tab === 'headers' && (
          <KeyValueEditor
            rows={request.headers}
            onChange={(rows) => set('headers', rows)}
            keyPlaceholder="请求头"
            valuePlaceholder="值"
            keySuggestions={COMMON_HEADERS}
            varNames={varNames}
            varMap={varMap}
            label="请求头列表"
            lockedRows={lockedHeaderRows}
            toolbarExtra={presetsBtn}
          />
        )}
        {tab === 'history' && (
          <EditorHistoryPane
            items={requestHistory}
            workMode={workMode}
          />
        )}
        {tab === 'auth' && (
          <div className="auth-editor">
            <div className="auth-row">
              <span className="auth-label">授权类型</span>
              <select
                className="auth-type-select"
                value={auth.type}
                onChange={(e) => setAuth({ type: e.target.value })}
              >
                {AUTH_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </div>
            {auth.type === 'none' && (
              inheritedAuth ? (
                <div className="env-hint">
                  将继承集合「{ownerCollection.name}」的授权：
                  {AUTH_TYPES.find((t) => t.value === inheritedAuth.type)?.label || inheritedAuth.type}（请求自身配置授权后优先生效）
                </div>
              ) : (
                <div className="empty-hint">不附加授权信息（若所属集合配置了授权将自动继承）</div>
              )
            )}
            {auth.type === 'basic' && (
              <>
                <div className="auth-row">
                  <span className="auth-label">用户名</span>
                  <input className="auth-input" value={auth.username} onChange={(e) => setAuth({ username: e.target.value })} />
                </div>
                <div className="auth-row">
                  <span className="auth-label">密码</span>
                  <input className="auth-input" type="password" value={auth.password} onChange={(e) => setAuth({ password: e.target.value })} />
                </div>
              </>
            )}
            {auth.type === 'bearer' && (
              <div className="auth-row">
                <span className="auth-label">Token</span>
                <VarInput className="auth-input" value={auth.token} varNames={varNames} varMap={varMap} onChange={(v) => setAuth({ token: v })} placeholder="支持 {{变量}}" />
              </div>
            )}
            {auth.type === 'apikey' && (
              <>
                <div className="auth-row">
                  <span className="auth-label">Key</span>
                  <input className="auth-input" value={auth.key} onChange={(e) => setAuth({ key: e.target.value })} placeholder="如 X-Api-Key" />
                </div>
                <div className="auth-row">
                  <span className="auth-label">Value</span>
                  <VarInput className="auth-input" value={auth.value} varNames={varNames} varMap={varMap} onChange={(v) => setAuth({ value: v })} placeholder="支持 {{变量}}" />
                </div>
                <div className="auth-row">
                  <span className="auth-label">添加到</span>
                  <select className="auth-type-select" value={auth.addTo} onChange={(e) => setAuth({ addTo: e.target.value })}>
                    <option value="header">Header</option>
                    <option value="query">Query 参数</option>
                  </select>
                </div>
              </>
            )}
            {auth.type !== 'none' && (
              <div className="env-hint">
                发送时自动生成对应的 Header / Query 参数；若已手动填写同名 Header 则以手动值为准，各字段支持 <code>{'{{变量}}'}</code>
              </div>
            )}
          </div>
        )}
        {tab === 'body' && (
          <div className="body-editor">
            {/* 类型选择：下拉分组菜单（表单类 / 原始类 / 其他），当前项打勾 */}
            <div className="body-type-bar">
              <span className="body-type-drop-wrap">
                <button
                  className={`body-type-drop${bodyMenu ? ' on' : ''}`}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setBodyMenu(bodyMenu ? null : { top: rect.bottom + 4, left: rect.left });
                  }}
                >
                  {BODY_TYPE_LABELS[request.bodyType] || request.bodyType}
                  <JbIcon name="caret-down" size={10} className="caret-icon" />
                </button>
                {bodyMenu && (
                  <div className="ctx-menu body-type-menu" style={{ top: bodyMenu.top, left: bodyMenu.left }} onMouseDown={(e) => e.stopPropagation()}>
                    {[
                      { title: '表单类', items: ['form', 'multipart'] },
                      { title: '原始类', items: ['json', 'text', 'graphql'] },
                      { title: '其他', items: ['none'] }
                    ].map((grp) => (
                      <React.Fragment key={grp.title}>
                        <div className="ctx-menu-section">{grp.title}</div>
                        {grp.items.map((t) => (
                          <div key={t} className="ctx-item" onClick={() => { set('bodyType', t); setBodyMenu(null); }}>
                            <span className="ctx-check">{request.bodyType === t ? <JbIcon name="checkmark" size={12} /> : ''}</span>
                            <span className="ctx-label">{BODY_TYPE_LABELS[t] || t}</span>
                            <span className="ctx-kbd">{BODY_TYPE_DESC[t]}</span>
                          </div>
                        ))}
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </span>
              {request.bodyType === 'json' && (
                <>
                  <button className="btn-text" title="格式化 JSON" onClick={handleFormatJson}>格式化</button>
                </>
              )}
            </div>
            {fmtError && request.bodyType === 'json' && (
              <div className="script-error">JSON 格式错误：{fmtError}</div>
            )}
            {request.bodyType === 'form' && (
              <KeyValueEditor
                rows={request.formData?.length ? request.formData : parseFormBody(request.body)}
                onChange={setFormRows}
                keyPlaceholder="字段名"
                valuePlaceholder="字段值"
                varNames={varNames}
                varMap={varMap}
                label="表单字段"
              />
            )}
            {request.bodyType === 'multipart' && (
              <MultipartEditor
                rows={request.formData || []}
                onChange={(rows) => set('formData', rows)}
              />
            )}
            {request.bodyType === 'graphql' && (
              <GraphqlEditor request={request} varMap={varMap} onChange={onChange} />
            )}
            {request.bodyType !== 'none' && request.bodyType !== 'form' && request.bodyType !== 'multipart' && request.bodyType !== 'graphql' && (
              <CodeEditor
                className="body-code"
                language={request.bodyType === 'json' ? 'json' : 'text'}
                fontSize={fontSize}
                tabSize={tabSize}
                wordWrap={wordWrap}
                showLineNumbers={showLineNumbers}
                placeholder={request.bodyType === 'json' ? '{ "key": "value" }' : '原始文本'}
                value={request.body}
                onChange={(v) => { set('body', v); setFmtError(''); }}
              />
            )}
          </div>
        )}
        {tab === 'script' && (
          <div className="script-editor">
            {/* 子页签切换前置/后置（对标 Postman 的 Pre Request / Post Response）：
                一次只显示一个编辑器，编辑器高度吃满剩余空间 */}
            <div className="script-subtabs">
              <button
                className={`script-subtab${activeScriptField === 'preScript' ? ' active' : ''}`}
                onClick={() => setActiveScriptField('preScript')}
                title="发送前执行，可修改 rm.request / 写环境变量"
              >前置脚本{(request.preScript || '').trim() ? <span className="dot-indicator on" /> : null}</button>
              <button
                className={`script-subtab${activeScriptField === 'postScript' ? ' active' : ''}`}
                onClick={() => setActiveScriptField('postScript')}
                title="响应后执行，可断言测试 / 提取变量"
              >后置脚本{(request.postScript || '').trim() ? <span className="dot-indicator on" /> : null}</button>
              <span className="flex-spacer" />
              <ScriptSnippetPopover onInsert={(code) => {
                const field = activeScriptField;
                const prev = request[field] || '';
                const newVal = prev ? prev + '\n' + code : code;
                set(field, newVal);
              }} />
              <button className="btn-text script-ext-btn" title="写入临时文件并用 VSCode 打开，保存后自动同步回此处" onClick={() => openExternal(activeScriptField)}>
                {Object.values(extEditing).includes(activeScriptField) ? <><span className="dot-indicator on" /> 外部编辑中</> : 'VSCode 编辑'}
              </button>
            </div>
            {activeScriptField === 'preScript' ? (
              <CodeEditor
                className="script-code"
                language="javascript"
                fontSize={fontSize}
                tabSize={tabSize}
                wordWrap={wordWrap}
                showLineNumbers={showLineNumbers}
                placeholder={'// 示例：\n// rm.env.set("token", "abc123");\n// rm.request.headers.push({ key: "X-Trace", value: rm.env.get("token"), enabled: true });'}
                value={request.preScript || ''}
                onChange={(v) => set('preScript', v)}
                onFocus={() => setActiveScriptField('preScript')}
              />
            ) : (
              <CodeEditor
                className="script-code"
                language="javascript"
                fontSize={fontSize}
                tabSize={tabSize}
                wordWrap={wordWrap}
                showLineNumbers={showLineNumbers}
                placeholder={'// 示例：\nrm.test("状态码为200", () => rm.assert(rm.response.status === 200));\n// rm.env.set("uid", rm.response.json().data.id);'}
                value={request.postScript || ''}
                onChange={(v) => set('postScript', v)}
                onFocus={() => setActiveScriptField('postScript')}
              />
            )}
          </div>
        )}
        {tab === 'settings' && (
          <div className="auth-editor">
            <div className="auth-row">
              <span className="auth-label">HTTP 版本</span>
              <select
                className="auth-type-select"
                value={request.httpVersion || 'auto'}
                onChange={(e) => set('httpVersion', e.target.value)}
              >
                <option value="auto">HTTP/1.1（默认）</option>
                <option value="h2">HTTP/2（仅 https 直连，走代理时回退 1.1）</option>
              </select>
            </div>
            <div className="auth-row">
              <span className="auth-label">HTTP 代理</span>
              <input
                className="auth-input"
                placeholder="http://127.0.0.1:8888（留空不使用代理）"
                value={request.proxy || ''}
                onChange={(e) => set('proxy', e.target.value)}
                spellCheck={false}
              />
            </div>
            <div className="auth-row">
              <span className="auth-label">超时（ms）</span>
              <input
                className="auth-input num-input"
                type="number"
                min={1000}
                step={1000}
                value={request.timeoutMs || 30000}
                onChange={(e) => set('timeoutMs', Math.max(1000, Number(e.target.value) || 30000))}
              />
            </div>
            <div className="auth-row">
              <span className="auth-label">跟随重定向</span>
              <label className="inline-label">
                <input
                  type="checkbox"
                  checked={request.followRedirects !== false}
                  onChange={(e) => set('followRedirects', e.target.checked)}
                />
                自动跟随 3xx 重定向（最多 10 次）
              </label>
            </div>
            <div className="auth-row">
              <span className="auth-label">SSL 证书校验</span>
              <label className="inline-label">
                <input
                  type="checkbox"
                  checked={request.sslVerify !== false}
                  onChange={(e) => set('sslVerify', e.target.checked)}
                />
                校验服务器证书（调试自签证书时可关闭）
              </label>
            </div>
            <div className="auth-row">
              <span className="auth-label">空值参数</span>
              <label className="inline-label">
                <input
                  type="checkbox"
                  checked={!!request.omitEmptyEq}
                  onChange={(e) => set('omitEmptyEq', e.target.checked)}
                />
                省略等号（a= → a）
              </label>
            </div>
            <div className="auth-row">
              <span className="auth-label">URL 编码</span>
              <label className="inline-label">
                <input
                  type="checkbox"
                  checked={request.encodeUrl !== false}
                  onChange={(e) => set('encodeUrl', e.target.checked)}
                />
                发送时自动 encodeURIComponent 编码参数值（关闭则原样发送）
              </label>
            </div>
            <div className="auth-row">
              <span className="auth-label">Cookie Jar</span>
              <select
                className="auth-type-select"
                value={request.cookieJarMode || 'default'}
                onChange={(e) => set('cookieJarMode', e.target.value)}
              >
                <option value="default">跟随全局设置</option>
                <option value="on">强制启用（自动附加/记录 Cookie）</option>
                <option value="off">强制禁用</option>
              </select>
            </div>
            <div className="auth-row">
              <span className="auth-label">ReqMock-Id</span>
              <label className="inline-label">
                <input
                  type="checkbox"
                  checked={!!request.injectId}
                  onChange={(e) => set('injectId', e.target.checked)}
                />
                发送时自动注入 ReqMock-Id 请求头（UUID，便于服务端链路追踪）
              </label>
            </div>
            <div className="env-hint">
              以上设置仅对当前请求生效；代理支持 <code>http://user:pass@host:port</code> 形式的认证
            </div>
          </div>
        )}
        {tab === 'doc' && (
          <div className="doc-pane">
            <div className="doc-toolbar">
              <button className={`btn-text ${!docPreview ? 'doc-mode-on' : ''}`} onClick={() => setDocPreview(false)}>编辑</button>
              <button className={`btn-text ${docPreview ? 'doc-mode-on' : ''}`} onClick={() => setDocPreview(true)}>预览</button>
              <span className="env-hint">支持 Markdown：标题 / 列表 / 代码块 / 链接 / 粗斜体</span>
            </div>
            {docPreview ? (
              request.doc
                ? <div className="md-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(request.doc) }} />
                : <div className="empty-hint">暂无文档内容，切到「编辑」撰写</div>
            ) : (
              <textarea
                className="body-textarea doc-textarea"
                placeholder="请求说明文档（接口用途、参数含义、注意事项…），支持 Markdown"
                value={request.doc || ''}
                onChange={(e) => set('doc', e.target.value)}
                spellCheck={false}
              />
            )}
          </div>
        )}
        {tab === 'examples' && (
          <ExamplesPane
            examples={request.examples || []}
            onDelete={(id) => set('examples', (request.examples || []).filter((x) => x.id !== id))}
            onToMock={onExampleToMock}
          />
        )}
        </div>
      </div>
      {presetMgrOpen && (
        <HeaderPresetsModal
          presets={headerPresets}
          onChangePresets={onChangeHeaderPresets}
          onClose={() => setPresetMgrOpen(false)}
        />
      )}
      {paramPresetMgrOpen && (
        <ParamPresetsModal
          presets={paramPresets}
          onChangePresets={onChangeParamPresets}
          onClose={() => setParamPresetMgrOpen(false)}
        />
      )}
    </div>
  );
}

/**
 * 示例响应页签：展示保存的示例响应列表，支持展开查看 / 转 Mock 路由 / 删除
 */
function ExamplesPane({ examples, onDelete, onToMock }) {
  const [openId, setOpenId] = useState(null);

  if (examples.length === 0) {
    return (
      <div className="empty-hint">
        暂无示例响应。发送请求后在响应面板点「存为示例」，可把典型响应固化到请求上，随集合导出共享，并可一键生成 Mock 路由。
      </div>
    );
  }

  return (
    <div className="examples-pane">
      {examples.map((ex) => (
        <div key={ex.id} className="example-item">
          <div className="example-head" onClick={() => setOpenId(openId === ex.id ? null : ex.id)}>
            <span className={`status-tag ${ex.status < 400 ? 'status-good' : 'status-bad'}`}>{ex.status}</span>
            <span className="example-name">{ex.name}</span>
            <span className="meta">{ex.contentType.split(';')[0]}</span>
            <span className="flex-spacer" />
            <span className="meta">{ex.savedAt ? new Date(ex.savedAt).toLocaleString() : ''}</span>
            <button
              className="btn-text"
              title="用该示例的状态码/响应体生成 Mock 路由"
              onClick={(e) => { e.stopPropagation(); onToMock && onToMock(ex); }}
            >转 Mock</button>
            <span className="item-delete" title="删除示例" onClick={(e) => { e.stopPropagation(); onDelete(ex.id); }}>×</span>
          </div>
          {openId === ex.id && (
            <pre className="example-body">{ex.body || '（空响应体）'}</pre>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * GraphQL Body 编辑器：Query + Variables 双栏，支持拉取 introspection 展示操作列表并插入骨架
 */
function GraphqlEditor({ request, varMap, onChange }) {
  const [ops, setOps] = useState(null);
  const [loading, setLoading] = useState(false);
  const [schemaError, setSchemaError] = useState('');
  const gq = request.graphql || { query: '', variables: '' };
  const setGq = (patch) => onChange({ ...request, graphql: { ...gq, ...patch } });

  /** 向当前 URL 发 introspection POST（复用主进程管线，URL/Headers 先做变量替换） */
  const fetchSchema = async () => {
    setLoading(true);
    setSchemaError('');
    try {
      const url = resolveVars(request.url, varMap);
      const headers = (request.headers || [])
        .filter((h) => h.enabled !== false && h.key)
        .map((h) => ({ key: resolveVars(h.key, varMap), value: resolveVars(h.value, varMap), enabled: true }));
      const res = await window.api.sendRequest({
        method: 'POST', url, headers,
        bodyType: 'json', body: JSON.stringify({ query: INTROSPECTION_QUERY }),
        timeoutMs: 15000
      });
      if (!res.ok) throw new Error(res.error || '请求失败');
      if (res.status >= 400) throw new Error(`HTTP ${res.status} ${res.statusText || ''}`);
      setOps(parseIntrospection(res.body));
    } catch (e) {
      setSchemaError(e.message);
      setOps(null);
    }
    setLoading(false);
  };

  /** 点击操作 → 生成 Query 骨架 + Variables 占位写入编辑器 */
  const insertOp = (op) => {
    onChange({ ...request, graphql: { ...gq, query: buildOperationSkeleton(op), variables: buildVariablesSkeleton(op) } });
  };

  return (
    <div className="gql-editor">
      <div className="gql-toolbar">
        <button className="btn-text" disabled={loading} onClick={fetchSchema}>
          {loading ? '拉取中…' : '拉取 Schema'}
        </button>
        <span className="env-hint">向当前 URL 发送 introspection 查询，列出 Query / Mutation 操作</span>
      </div>
      {schemaError && <div className="script-error">拉取 Schema 失败：{schemaError}</div>}
      {ops && (
        <div className="gql-ops">
          {ops.length === 0 && <div className="empty-hint">Schema 中没有 Query / Mutation 操作</div>}
          {ops.map((op) => (
            <div
              key={`${op.kind}:${op.name}`}
              className="gql-op-item"
              title={`${op.description ? op.description + '\n' : ''}点击插入操作骨架（会覆盖当前 Query）`}
              onClick={() => insertOp(op)}
            >
              <span className={`gql-op-kind gql-op-${op.kind}`}>{op.kind === 'mutation' ? 'M' : 'Q'}</span>
              <span className="gql-op-name">{op.name}</span>
              <span className="gql-op-sig">
                {op.args.length > 0 && `(${op.args.map((a) => `${a.name}: ${a.type}`).join(', ')})`}
                {op.returnType && ` → ${op.returnType}`}
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="gql-cols">
        <div className="gql-col">
          <div className="script-title">Query</div>
          <CodeEditor
            className="gql-code"
            language="text"
            fontSize={fontSize}
            tabSize={tabSize}
            wordWrap={wordWrap}
            showLineNumbers={showLineNumbers}
            placeholder={'query Demo($id: ID!) {\n  user(id: $id) {\n    name\n  }\n}'}
            value={gq.query}
            onChange={(v) => setGq({ query: v })}
          />
        </div>
        <div className="gql-col gql-col-vars">
          <div className="script-title">Variables（JSON）</div>
          <CodeEditor
            className="gql-code"
            language="json"
            fontSize={fontSize}
            tabSize={tabSize}
            wordWrap={wordWrap}
            showLineNumbers={showLineNumbers}
            placeholder={'{\n  "id": "1"\n}'}
            value={gq.variables}
            onChange={(v) => setGq({ variables: v })}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * multipart 表单编辑器：每行可选 文本/文件 类型，文件行通过系统对话框选择路径
 */
function MultipartEditor({ rows, onChange }) {
  const update = (index, patch) => {
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const pickFile = async (index) => {
    const res = await window.api.pickFile();
    if (res.ok) {
      update(index, { type: 'file', filePath: res.filePath, value: res.name });
    }
  };

  return (
    <div className="kv-editor">
      {rows.map((row, i) => (
        <div key={i} className="kv-row">
          <input
            type="checkbox"
            checked={row.enabled !== false}
            onChange={(e) => update(i, { enabled: e.target.checked })}
          />
          <input
            className="kv-key"
            placeholder="字段名"
            value={row.key}
            onChange={(e) => update(i, { key: e.target.value })}
          />
          <select
            className="mp-type-select"
            value={row.type === 'file' ? 'file' : 'text'}
            onChange={(e) => update(i, { type: e.target.value, filePath: '', value: '' })}
          >
            <option value="text">文本</option>
            <option value="file">文件</option>
          </select>
          {row.type === 'file' ? (
            <button className="btn-secondary mp-file-btn" title={row.filePath || '选择文件'} onClick={() => pickFile(i)}>
              {row.filePath ? `📄 ${row.value || row.filePath}` : '选择文件…'}
            </button>
          ) : (
            <input
              className="kv-value"
              placeholder="字段值"
              value={row.value}
              onChange={(e) => update(i, { value: e.target.value })}
            />
          )}
          <span className="item-delete" onClick={() => onChange(rows.filter((r, idx) => idx !== i))}>×</span>
        </div>
      ))}
      <button className="btn-text" onClick={() => onChange([...rows, { key: '', value: '', type: 'text', filePath: '', enabled: true }])}>
        + 添加字段
      </button>
    </div>
  );
}

/** 编辑器内「历史」页签：当前标签的发送流水。
 *  作用域随工作模式变化（见 endpointUtil.historyMatches）：
 *  聚合模式 = 同接口（method+path）的所有变体发送；经典模式 = 这条请求记录自己的发送。
 *  每条自动算出「相对上一条改了什么」（参数级改动，见 requestDelta），
 *  点击整行展开看完整改动明细、实际地址与响应快照。 */
function EditorHistoryPane({ items, workMode = 'classic' }) {
  const [expandedId, setExpandedId] = useState(null);
  const endpointMode = workMode === 'endpoint';
  if (!items || items.length === 0) {
    return (
      <div className="empty-hint">
        {endpointMode ? '该接口暂无发送记录' : '该请求暂无发送记录'}；发送请求后自动记录在这里
      </div>
    );
  }
  // ---- 顶部统计条：几次成功/失败、耗时分布、最近响应差异 ----
  const badCount = items.filter((it) => it.status === 'ERR' || (typeof it.status === 'number' && it.status >= 400)).length;
  const times = items.map((it) => it.timeMs).filter((t) => typeof t === 'number');
  const avgMs = times.length ? Math.round(times.reduce((s, t) => s + t, 0) / times.length) : 0;
  const sortedT = [...times].sort((a, b) => a - b);
  const p95 = sortedT.length ? sortedT[Math.min(sortedT.length - 1, Math.floor(0.95 * sortedT.length))] : 0;
  const last = items[0];
  const prev = items[1] || null;
  const lastJa = prev ? parseSnapJson(prev.responseSnapshot) : null;
  const lastJb = parseSnapJson(last.responseSnapshot);
  const respDiff = (lastJa && lastJb) ? diffJson(lastJa, lastJb) : null;
  const hostOf = (url) => {
    const m = String(url || '').match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#\s]+)/);
    return m ? m[1] : '';
  };
  const fmtTime = (t) => {
    const d = new Date(t);
    if (isNaN(d)) return '';
    const today = new Date().toDateString();
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    return d.toDateString() === today ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  };
  return (
    <div className="editor-history">
      <div className="editor-history-scope">
        {endpointMode
          ? `同一接口（method + 路径）的发送流水 · 最近 ${items.length} 条`
          : `这条请求的发送流水 · 最近 ${items.length} 条`}
        <span className="editor-history-scope-hint">
          {endpointMode ? '不同域名/参数组合即变体' : '改 URL、改参数都算同一次调查'}
        </span>
      </div>
      {/* 请求分析统计条 */}
      <div className="eh-stats">
        <span className={`eh-stat ${badCount ? 'eh-stat-bad' : 'eh-stat-good'}`}>
          {items.length - badCount}/{items.length} 成功
        </span>
        <span className="eh-stat">平均 {avgMs}ms</span>
        {times.length > 1 && <span className="eh-stat">P95 {p95}ms</span>}
        {times.length > 1 && (
          <span className="eh-stat">最快 {sortedT[0]}ms / 最慢 {sortedT[sortedT.length - 1]}ms</span>
        )}
        {respDiff && (
          <span className={`eh-stat ${respDiff.length ? 'eh-stat-bad' : 'eh-stat-good'}`}>
            最近两次响应：{respDiff.length ? `${respDiff.length} 处差异` : '完全一致'}
          </span>
        )}
      </div>
      {items.map((item, i) => {
        const bad = item.status === 'ERR' || (typeof item.status === 'number' && item.status >= 400);
        const expanded = expandedId === item.id;
        const snap = item.responseSnapshot;
        // 列表按时间倒序：上一条 = 索引 +1。改动由工具算，不靠回忆
        const prev = items[i + 1] || null;
        const changes = prev ? diffRequests(prev, item).changes : [];
        const shown = changes.slice(0, 2).map((c) => describeChange(c));
        return (
          <div key={item.id} className={`editor-history-row${expanded ? ' expanded' : ''}`}>
            <div
              className="editor-history-main"
              title={`${item.url || ''}\n第 ${items.length - i} 次发送记录 · 点击展开响应与改动明细`}
              onClick={() => setExpandedId(expanded ? null : item.id)}
            >
              <span className="editor-history-idx">{items.length - i}</span>
              <span className="editor-history-time">{fmtTime(item.time)}</span>
              <span className={`status-tag ${bad ? 'status-bad' : 'status-good'}`}>{item.status}</span>
              {item.timeMs != null && <span className="editor-history-ms">{item.timeMs}ms</span>}
              <span className="editor-history-delta">
                {!prev && <span className="editor-history-origin">起点 · {hostOf(item.url) || '首次记录'}</span>}
                {prev && changes.length === 0 && <span className="editor-history-none">无参数改动（重复发送）</span>}
                {prev && shown.map((c, ci) => (
                  <React.Fragment key={c.key}>
                    {ci > 0 && <span className="editor-history-sep">·</span>}
                    <span className="editor-history-change">
                      <span className="eh-k">{c.label}</span>
                      <span className="eh-from">{c.from}</span>
                      <span className="editor-history-arrow">→</span>
                      <span className="eh-to">{c.to}</span>
                    </span>
                  </React.Fragment>
                ))}
                {changes.length > 2 && <span className="editor-history-sep">等 {changes.length} 处</span>}
              </span>
              <JbIcon name="chevron-right" size={13} className="editor-history-caret" />
            </div>
            {expanded && (
              <>
                {item.url && <div className="editor-history-url">{item.url}</div>}
                {prev && (
                  <div className="editor-history-section">
                    <div className="editor-history-section-head">
                      {changes.length
                        ? `相对 ${fmtTime(prev.time)} 的改动（${changes.length} 处）`
                        : `与 ${fmtTime(prev.time)} 完全一致`}
                    </div>
                    {changes.length > 0 && (
                      <div className="editor-history-changes">
                        {changes.map((c) => (
                          <React.Fragment key={c.key}>
                            {c.kind === 'mod' && (
                              <div className="eh-line del">
                                <span className="eh-sign">−</span>
                                <span className="eh-name">{changeLabel(c.key)}</span>
                                <span>{shortenValue(c.prev, 160)}</span>
                              </div>
                            )}
                            {c.kind !== 'del' && (
                              <div className="eh-line add">
                                <span className="eh-sign">+</span>
                                <span className="eh-name">{changeLabel(c.key)}</span>
                                <span>{shortenValue(c.next, 160)}{c.kind === 'add' ? '（新增）' : ''}</span>
                              </div>
                            )}
                            {c.kind === 'del' && (
                              <div className="eh-line del">
                                <span className="eh-sign">−</span>
                                <span className="eh-name">{changeLabel(c.key)}</span>
                                <span>{shortenValue(c.prev, 160)}（已移除）</span>
                              </div>
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {prev && (() => {
                  const ja = parseSnapJson(prev.responseSnapshot);
                  const jb = parseSnapJson(item.responseSnapshot);
                  if (!ja || !jb) return null;
                  const ds = diffJson(ja, jb);
                  return (
                    <div className="editor-history-section">
                      <div className="editor-history-section-head">
                        {ds.length
                          ? `响应差异（对比 ${fmtTime(prev.time)}，${ds.length} 处，已过滤 signatureServer/traceSign）`
                          : `响应与 ${fmtTime(prev.time)} 完全一致`}
                      </div>
                      {ds.length > 0 && (
                        <div className="editor-history-changes">
                          {ds.slice(0, 30).map(([p, va, vb]) => (
                            <React.Fragment key={p}>
                              <div className="eh-line del">
                                <span className="eh-sign">−</span>
                                <span className="eh-name">{p}</span>
                                <span>{fmtDiffValue(va)}</span>
                              </div>
                              <div className="eh-line add">
                                <span className="eh-sign">+</span>
                                <span className="eh-name">{p}</span>
                                <span>{fmtDiffValue(vb)}</span>
                              </div>
                            </React.Fragment>
                          ))}
                          {ds.length > 30 && (
                            <div className="eh-line">
                              <span className="eh-sign">…</span>
                              <span className="eh-name">其余 {ds.length - 30} 处略</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
                {snap && (
                  <div className="editor-history-snap">
                    <div className="editor-history-snap-head">
                      {snap.status} {snap.statusText || ''} · {snap.sizeBytes != null ? `${(snap.sizeBytes / 1024).toFixed(1)}KB` : ''}{snap.bodyTruncated ? ' · 已截断' : ''}
                    </div>
                    <pre className="editor-history-snap-body">{snap.body || '（空响应体）'}</pre>
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
