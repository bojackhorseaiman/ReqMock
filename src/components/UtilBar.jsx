import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { JbIcon } from './Icons.jsx';

/**
 * 右侧上下文工具坞（Spotlight / iPhone Dock 式竖条）：
 * - 环境：查看当前环境并快速切换，带变量数量与「管理环境」入口
 * - 代码 / cURL：对当前请求生成调用代码、复制 cURL 命令
 * - 文档 / 变量：以玻璃浮层抽屉展开接口文档与激活变量预览
 * - 定位：回到左侧集合树中当前请求所在位置
 * 图标、圆角磁贴、提示与抽屉在全应用内保持同一套视觉语言。
 */
export default function UtilBar({
  isRequestTab, request, onChangeRequest,
  onCodegen, onCopyCurl, varMap, activeEnvName,
  environments, activeEnvId, onSelectEnv, onRevealInTree,
  globals = [], onManageEnvs
}) {
  // 当前展开的抽屉：'doc' | 'vars' | null
  const [drawer, setDrawer] = useState(null);
  // 环境快速切换下拉
  const [envDropdown, setEnvDropdown] = useState(false);
  // 变量筛选 / 最近复制的变量
  const [varQuery, setVarQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState(null);
  // 变量列表密度：null=自动（变量多时紧凑），true=紧凑，false=舒适卡片
  const [varDensity, setVarDensity] = useState(null);
  // 抽屉宽度随窗口收缩，避免挤压请求 / 响应区
  const [drawerWidth, setDrawerWidth] = useState(320);
  const dockRef = useRef(null);
  const copyTimerRef = useRef(null);

  const activeEnv = (environments || []).find((e) => e.id === activeEnvId) || null;
  const envCount = (environments || []).length;
  const toggle = (key) => setDrawer((cur) => (cur === key ? null : key));

  useEffect(() => {
    const calc = () => {
      const w = (typeof window !== 'undefined' && window.innerWidth) || 1440;
      setDrawerWidth(Math.round(Math.max(256, Math.min(320, w * 0.19))));
    };
    calc();
    window.addEventListener('resize', calc);
    return () => window.removeEventListener('resize', calc);
  }, []);

  useEffect(() => () => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  // 切换抽屉或环境时重置临时状态
  useEffect(() => {
    setVarQuery('');
    setCopiedKey(null);
  }, [drawer, activeEnvId]);

  // 失焦关闭：点击工具坞外部、键盘焦点离开工具坞、或窗口失去焦点时收起面板
  useEffect(() => {
    if (!drawer && !envDropdown) return undefined;
    const closePopovers = () => {
      setDrawer(null);
      setEnvDropdown(false);
    };
    const onMouseDown = (e) => {
      if (!(e.target instanceof Node)) return;
      if (dockRef.current && dockRef.current.contains(e.target)) return;
      closePopovers();
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('blur', closePopovers);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('blur', closePopovers);
    };
  }, [drawer, envDropdown]);

  /** 键盘 Tab 移出整个工具坞时收起面板；null 可能只是点击非聚焦区域，由 mousedown 处理 */
  const onDockBlur = (e) => {
    const next = e.relatedTarget;
    if (!(next instanceof Node)) return;
    if (dockRef.current && dockRef.current.contains(next)) return;
    setDrawer(null);
    setEnvDropdown(false);
  };

  // Esc 关闭环境下拉（焦点不在工具坞内时也可用）
  useEffect(() => {
    if (!envDropdown) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !e.isComposing) setEnvDropdown(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [envDropdown]);

  const varEntries = Object.entries(varMap || {});
  // 中等变量数（如 18 个）默认用舒适卡片；超过 20 个才自动切紧凑，用户仍可手动切换
  const compactVars = varDensity === null ? varEntries.length > 20 : varDensity;
  // 环境里声明且启用的变量归入「环境变量」，其余归入「全局变量」
  const envKeys = useMemo(() => {
    const set = new Set();
    for (const v of (activeEnv && activeEnv.variables) || []) {
      if (v && v.key && v.enabled !== false) set.add(v.key);
    }
    return set;
  }, [activeEnv]);

  const q = varQuery.trim().toLowerCase();
  const matchedEntries = q
    ? varEntries.filter(([k, v]) => k.toLowerCase().includes(q) || String(v ?? '').toLowerCase().includes(q))
    : varEntries;
  const envEntries = matchedEntries.filter(([k]) => envKeys.has(k));
  const globalEntries = matchedEntries.filter(([k]) => !envKeys.has(k));

  const envVarCount = (env) => (
    ((env && env.variables) || []).filter((v) => v.key && v.enabled !== false).length
  );

  /** 环境下拉项悬浮预览：名称 + 前 6 个变量 */
  const getEnvPreview = (env) => {
    if (!env) return '';
    const vars = ((env.variables) || []).filter((v) => v.key && v.enabled !== false).slice(0, 6);
    if (!vars.length) return `${env.name}（无变量）`;
    return `${env.name}\n` + vars.map((v) => `${v.key} = ${v.value || ''}`).join('\n');
  };

  const copyVar = async (key, value) => {
    try {
      await navigator.clipboard.writeText(String(value ?? ''));
      setCopiedKey(key);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1500);
    } catch (e) {
      setCopiedKey(null);
    }
  };

  /** 工具坞内 Esc：先清变量筛选，再收起抽屉（环境下拉由全局菜单键盘控制器关闭） */
  const onDockKeyDown = (e) => {
    if (e.key !== 'Escape' || (e.nativeEvent && e.nativeEvent.isComposing)) return;
    if (envDropdown) return;
    if (drawer === 'vars' && varQuery) {
      e.preventDefault();
      e.stopPropagation();
      setVarQuery('');
      return;
    }
    if (drawer) {
      e.preventDefault();
      e.stopPropagation();
      setDrawer(null);
    }
  };

  const drawerConfig = drawer === 'vars'
    ? {
        icon: 'galaxy',
        tone: 'blue',
        title: '变量预览',
        sub: activeEnv
          ? `激活环境 · ${activeEnv.name}`
          : '未激活环境 · 仅全局变量生效'
      }
    : {
        icon: 'article',
        tone: 'orange',
        title: '接口文档',
        sub: isRequestTab ? '随请求保存 · 导出时包含' : '仅请求标签可用'
      };

  const renderVarGroup = (title, hint, tone, icon, entries) => {
    if (!entries.length) return null;
    return (
      <section className="util-var-group" key={title}>
        <div className="util-var-group-head">
          <span className={`util-var-group-ic palette-tint-${tone}`} aria-hidden="true">
            <JbIcon name={icon} size={11} />
          </span>
          <b>{title}</b>
          {hint && <span className="util-var-group-hint">{hint}</span>}
          <span className="util-var-group-count">{entries.length}</span>
        </div>
        {entries.map(([k, v]) => (
          <button
            key={k}
            type="button"
            className={`util-var-row${copiedKey === k ? ' copied' : ''}`}
            title={`${k} = ${String(v ?? '')}`}
            onClick={() => copyVar(k, v)}
          >
            <span className="util-var-key">{k}</span>
            <span className="util-var-copy" aria-hidden="true">
              <JbIcon name={copiedKey === k ? 'checkmark' : 'copy'} size={11} />
            </span>
            <span className="util-var-val">{String(v ?? '') || '（空值）'}</span>
            <span className="util-sr-only">{copiedKey === k ? '已复制' : '点击复制值'}</span>
          </button>
        ))}
      </section>
    );
  };

  return (
    <div className="util-dock-area" ref={dockRef} onKeyDown={onDockKeyDown} onBlur={onDockBlur}>
      <AnimatePresence initial={false}>
        {drawer && (
          <motion.aside
            className="util-drawer"
            aria-label={drawerConfig.title}
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: drawerWidth, opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <div className="util-drawer-card" style={{ width: drawerWidth }}>
              <header className="util-drawer-head">
                <span className={`util-drawer-ic palette-tint-${drawerConfig.tone}`} aria-hidden="true">
                  <JbIcon name={drawerConfig.icon} size={15} />
                </span>
                <span className="util-drawer-titles">
                  <b>{drawerConfig.title}</b>
                  <span>{drawerConfig.sub}</span>
                </span>
                <button
                  type="button"
                  className="util-drawer-close"
                  title="收起抽屉 (Esc)"
                  aria-label={`收起${drawerConfig.title}`}
                  onClick={() => setDrawer(null)}
                >
                  <JbIcon name="close" size={12} />
                </button>
              </header>

              {drawer === 'doc' && (
                isRequestTab && request ? (
                  <div className="util-doc-wrap">
                    <textarea
                      className="util-doc-textarea"
                      placeholder="写下接口用途、字段说明或调用注意事项…"
                      value={request.doc || ''}
                      spellCheck={false}
                      onChange={(e) => onChangeRequest({ ...request, doc: e.target.value })}
                    />
                    <div className="util-drawer-foot">
                      <span><JbIcon name="checkmark" size={10} /> 自动随请求保存</span>
                      <span>{String(request.doc || '').length} 字符</span>
                    </div>
                  </div>
                ) : (
                  <div className="util-empty">
                    <span className="util-empty-ic"><JbIcon name="article" size={20} /></span>
                    <b>切换到请求标签后可编辑</b>
                    <span>接口文档会随当前请求一起保存，并在导出 Markdown 时一并输出。</span>
                  </div>
                )
              )}

              {drawer === 'vars' && (
                <div className={`util-vars${compactVars ? ' compact' : ''}`}>
                  {varEntries.length > 0 && (
                    <label className="util-var-search">
                      <JbIcon name="search" size={12} />
                      <input
                        value={varQuery}
                        placeholder="筛选变量名或值…"
                        aria-label="筛选变量名或值"
                        spellCheck={false}
                        onChange={(e) => setVarQuery(e.target.value)}
                      />
                      {varQuery && (
                        <>
                          <span className="util-var-search-count" title="匹配 / 全部变量">{matchedEntries.length}/{varEntries.length}</span>
                          <button
                            type="button"
                            className="util-var-search-clear"
                            aria-label="清空筛选"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => setVarQuery('')}
                          >
                            <JbIcon name="close" size={10} />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className={`util-var-density${compactVars ? ' on' : ''}`}
                        title={compactVars ? '切换为舒适卡片视图（完整显示值）' : '切换为紧凑列表视图'}
                        aria-label={compactVars ? '切换为舒适卡片视图' : '切换为紧凑列表视图'}
                        aria-pressed={compactVars}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setVarDensity(!compactVars)}
                      >
                        <JbIcon name="wrap" size={12} />
                      </button>
                    </label>
                  )}
                  <div className="util-var-list">
                    {renderVarGroup('环境变量', activeEnv ? activeEnv.name : '', 'blue', 'earth', envEntries)}
                    {renderVarGroup('全局变量', envKeys.size > 0 ? '未被环境覆盖' : '', 'purple', 'galaxy', globalEntries)}
                    {varEntries.length === 0 && (
                      <div className="util-empty compact">
                        <span className="util-empty-ic"><JbIcon name="galaxy" size={20} /></span>
                        <b>暂无可用变量</b>
                        <span>在环境中添加变量，或创建全局变量后即可在这里预览与复制。</span>
                      </div>
                    )}
                    {varEntries.length > 0 && matchedEntries.length === 0 && (
                      <div className="util-empty compact">
                        <span className="util-empty-ic"><JbIcon name="search" size={20} /></span>
                        <b>没有匹配「{varQuery.trim()}」的变量</b>
                        <span>试试更短的变量名或值关键词。</span>
                      </div>
                    )}
                  </div>
                  {varEntries.length > 0 && (
                    <div className="util-drawer-foot">
                      <span>
                        {copiedKey
                          ? <><JbIcon name="checkmark" size={10} /> 已复制 <code>{copiedKey}</code></>
                          : <><JbIcon name="copy" size={10} /> 点击变量复制值</>}
                      </span>
                      <span><code>{'{{变量名}}'}</code> 引用</span>
                    </div>
                  )}
                  <span className="util-sr-only" aria-live="polite">
                    {copiedKey ? `已复制 ${copiedKey} 的值` : ''}
                  </span>
                </div>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <nav className="util-bar" aria-label="请求辅助工具">
        {/* 环境快速切换 */}
        <div className="env-quick-switch">
          <button
            type="button"
            className={`util-btn env-quick-switch-trigger${envDropdown ? ' open' : ''}`}
            data-tip={envDropdown ? '' : `切换环境 · ${activeEnvName || '未激活'}`}
            aria-label={`切换环境，当前：${activeEnvName || '未激活'}`}
            aria-haspopup="menu"
            aria-expanded={envDropdown}
            onClick={() => { setEnvDropdown((v) => !v); setDrawer(null); }}
          >
            <span className="util-icon"><JbIcon name="earth" size={16} /></span>
            <span className="util-label">环境</span>
            <span
              className={`util-env-dot${activeEnvId ? ' on' : ''}`}
              style={activeEnv && activeEnv.color ? { '--env-dot': activeEnv.color } : undefined}
              aria-hidden="true"
            />
          </button>
          <AnimatePresence>
            {envDropdown && (
              <motion.div
                className="env-quick-switch-dropdown"
                role="menu"
                aria-label="切换环境"
                initial={{ opacity: 0, x: 10, scale: 0.97 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 6, scale: 0.98 }}
                transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
                style={{ transformOrigin: 'right top' }}
              >
                <div className="env-qs-head">
                  <span className="env-qs-eyebrow">切换环境</span>
                  <span className="env-qs-current">当前：{activeEnvName || '未激活'}</span>
                </div>
                <div className="env-qs-list">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={!activeEnvId}
                    className={`env-quick-switch-item${!activeEnvId ? ' active' : ''}`}
                    onClick={() => { onSelectEnv && onSelectEnv(null); setEnvDropdown(false); }}
                  >
                    <span className="env-qs-mark"><JbIcon name="earth" size={13} /></span>
                    <span className="env-quick-switch-item-name">不使用环境</span>
                    {!activeEnvId && <JbIcon name="checkmark" size={12} className="env-qs-check" />}
                  </button>
                  {(environments || []).map((env) => (
                    <button
                      key={env.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={env.id === activeEnvId}
                      className={`env-quick-switch-item${env.id === activeEnvId ? ' active' : ''}`}
                      title={getEnvPreview(env)}
                      onClick={() => { onSelectEnv && onSelectEnv(env.id); setEnvDropdown(false); }}
                    >
                      <span className="env-qs-mark">
                        <span className="env-qs-dot" style={{ background: env.color || 'var(--text-dim)' }} />
                      </span>
                      <span className="env-quick-switch-item-name">{env.name}</span>
                      <span className="env-qs-count">{envVarCount(env)}</span>
                      {env.id === activeEnvId && <JbIcon name="checkmark" size={12} className="env-qs-check" />}
                    </button>
                  ))}
                  {envCount === 0 && (
                    <div className="env-qs-empty">还没有环境，创建一个来管理变量。</div>
                  )}
                </div>
                {onManageEnvs && (
                  <button
                    type="button"
                    className="env-qs-manage"
                    onClick={() => { setEnvDropdown(false); onManageEnvs(); }}
                  >
                    <JbIcon name="pencil" size={12} /> 管理环境…
                  </button>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <span className="util-bar-sep" />

        <button
          type="button"
          className="util-btn"
          disabled={!isRequestTab}
          data-tip={isRequestTab ? '生成多语言调用代码' : '仅请求标签可用'}
          aria-label={isRequestTab ? '生成调用代码' : '生成调用代码（仅请求标签可用）'}
          onClick={() => { setDrawer(null); setEnvDropdown(false); onCodegen && onCodegen(); }}
        >
          <span className="util-icon"><JbIcon name="code" size={16} /></span>
          <span className="util-label">代码</span>
        </button>
        <button
          type="button"
          className="util-btn"
          disabled={!isRequestTab}
          data-tip={isRequestTab ? '复制为 cURL 命令' : '仅请求标签可用'}
          aria-label={isRequestTab ? '复制 cURL 命令' : '复制 cURL 命令（仅请求标签可用）'}
          onClick={() => { setDrawer(null); setEnvDropdown(false); onCopyCurl && onCopyCurl(); }}
        >
          <span className="util-icon"><JbIcon name="terminal" size={16} /></span>
          <span className="util-label">cURL</span>
        </button>
        <button
          type="button"
          className={`util-btn${drawer === 'doc' ? ' active' : ''}`}
          data-tip="接口文档与备注"
          aria-label="接口文档"
          aria-expanded={drawer === 'doc'}
          onClick={() => { toggle('doc'); setEnvDropdown(false); }}
        >
          <span className="util-icon"><JbIcon name="article" size={16} /></span>
          <span className="util-label">文档</span>
        </button>
        <button
          type="button"
          className={`util-btn${drawer === 'vars' ? ' active' : ''}`}
          data-tip="当前环境变量预览"
          aria-label="变量预览"
          aria-expanded={drawer === 'vars'}
          onClick={() => { toggle('vars'); setEnvDropdown(false); }}
        >
          <span className="util-icon"><JbIcon name="galaxy" size={16} /></span>
          <span className="util-label">变量</span>
        </button>

        <span className="util-spacer" />
        <span className="util-bar-sep bottom" />

        {/* 导航动作：在左侧集合树中定位当前请求 */}
        <button
          type="button"
          className="util-btn"
          data-tip="在集合树中定位当前请求"
          aria-label="在集合树中定位当前请求"
          onClick={() => { setDrawer(null); setEnvDropdown(false); onRevealInTree && onRevealInTree(); }}
        >
          <span className="util-icon"><JbIcon name="locate" size={16} /></span>
          <span className="util-label">定位</span>
        </button>
      </nav>
    </div>
  );
}
