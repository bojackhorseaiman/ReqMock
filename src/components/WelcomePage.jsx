import { useEffect, useState } from 'react';
import { JbIcon } from './Icons.jsx';

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期 */
function relativeTime(iso) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, Date.now() - t);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return '刚刚';
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  const d = new Date(t);
  const now = new Date();
  return d.getFullYear() === now.getFullYear()
    ? `${d.getMonth() + 1}/${d.getDate()}`
    : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** 历史记录没有名称时，从 URL 提取末段路径作为标题 */
function requestTitle(r) {
  const name = String((r && r.name) || '').trim();
  if (name && name !== '未命名请求') return name;
  const url = String((r && r.url) || '').trim();
  if (!url) return '未命名请求';
  const noQuery = url.replace(/^[a-zA-Z][\w+.-]*:\/\//, '').split(/[?#]/)[0];
  const segs = noQuery.split('/').filter(Boolean);
  return segs[segs.length - 1] || noQuery || url;
}

function displayValue(v) {
  if (typeof v === 'number') return v > 999 ? '999+' : String(v);
  return String(v ?? '—');
}

/**
 * 首启欢迎页 / Launchpad：
 * 玻璃 Hero（品牌 + 主行动 + 真实工作区概览）+ 快速入口 + 可读的最近请求面板。
 * 不使用装饰性空卡片，所有数字与列表都来自当前工作区真实状态。
 */
export default function WelcomePage(props) {
  const {
    version, recent = [],
    collectionsCount = 0, environmentsCount = 0, historyCount = 0,
    mockRunning = false, mockRouteCount = 0,
    onNewRequest, onOpenPalette, onOpenMock, onKbd, onOpenAbout, onOpenRecent,
    onImportCurl, onOpenGlobals, onOpenCollections, onOpenEnvs, onOpenHistory
  } = props;

  // 让「N 分钟前」在页面长时间停留时也保持准确
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((v) => v + 1), 60000);
    return () => clearInterval(timer);
  }, []);

  const quick = [
    { icon: 'import', tone: 'green', title: '导入 cURL / 报文', desc: '粘贴命令或导入文件，自动还原请求', onClick: onImportCurl },
    { icon: 'services', tone: 'orange', title: 'Mock 服务', desc: '启动本地 Mock，管理路由与命中日志', onClick: onOpenMock },
    { icon: 'galaxy', tone: 'purple', title: '全局变量', desc: '管理跨环境共享的变量', onClick: onOpenGlobals },
    { icon: 'terminal', tone: 'blue', title: '快捷键速查', desc: '查看完整键盘快捷键与操作提示', keys: 'F1', onClick: onKbd }
  ];

  const stats = [
    {
      key: 'collections', icon: 'folder', tone: 'blue', label: 'API 集合',
      value: collectionsCount, onClick: onOpenCollections,
      title: `API 集合：${displayValue(collectionsCount)}`
    },
    {
      key: 'envs', icon: 'parameters', tone: 'green', label: '环境',
      value: environmentsCount, onClick: onOpenEnvs,
      title: `环境：${displayValue(environmentsCount)}`
    },
    {
      key: 'history', icon: 'time', tone: 'orange', label: '请求历史',
      value: historyCount, onClick: onOpenHistory,
      title: `请求历史：${displayValue(historyCount)}`
    },
    {
      key: 'mock', icon: 'cloud', tone: 'purple',
      value: mockRunning ? '运行中' : '未启动',
      label: mockRouteCount > 0 ? `Mock · ${displayValue(mockRouteCount)} 条路由` : 'Mock 服务',
      dot: mockRunning ? 'on' : 'off', onClick: onOpenMock,
      title: `Mock 服务${mockRunning ? '运行中' : '未启动'}${mockRouteCount > 0 ? `，${mockRouteCount} 条路由` : ''}`
    }
  ];

  const totalHistory = Math.max(0, Number(historyCount) || 0);

  return (
    <div className="welcome-shell">
      <div className="welcome-page">
        <section className="welcome-hero" aria-labelledby="welcome-title">
          <div className="welcome-hero-main">
            <header className="welcome-masthead">
              <span className="welcome-mark" aria-hidden="true">R</span>
              <div className="welcome-id">
                <div className="welcome-title-row">
                  <h1 className="welcome-title" id="welcome-title">ReqMock</h1>
                  {version && <span className="welcome-version">v{version}</span>}
                </div>
                <p className="welcome-sub">API 调试与 Mock 一体化工作台</p>
              </div>
            </header>

            <div className="welcome-actions">
              <button type="button" className="welcome-cta primary" onClick={onNewRequest}>
                <JbIcon name="add" size={16} />
                <span>新建请求</span>
                <span className="welcome-keycap">Ctrl T</span>
              </button>
              <button type="button" className="welcome-cta ghost" onClick={onOpenPalette}>
                <JbIcon name="magic-wand" size={15} />
                <span>快速操作</span>
                <span className="welcome-keycap">Ctrl K</span>
              </button>
            </div>
          </div>

          <div className="welcome-stats" aria-label="工作区概览">
            <span className="welcome-stats-eyebrow">工作区概览</span>
            <div className="welcome-stats-grid">
              {stats.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={`welcome-stat${s.key === 'mock' ? ' is-mock' : ''}`}
                  title={s.title}
                  onClick={s.onClick}
                >
                  <span className={`welcome-stat-ic palette-tint-${s.tone}`} aria-hidden="true">
                    <JbIcon name={s.icon} size={14} />
                  </span>
                  <span className="welcome-stat-copy">
                    <b className="welcome-stat-val">
                      {s.dot && <span className={`welcome-stat-dot ${s.dot}`} aria-hidden="true" />}
                      {displayValue(s.value)}
                    </b>
                    <span className="welcome-stat-label">{s.label}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <div className="welcome-cols">
          <section className="welcome-panel welcome-quick">
            <header className="welcome-panel-head">
              <span className="welcome-panel-ic palette-tint-blue" aria-hidden="true">
                <JbIcon name="quick-guide" size={14} />
              </span>
              <h2 className="welcome-h2">快速开始</h2>
              <span className="welcome-panel-sub">常用入口</span>
            </header>
            <ul className="welcome-list">
              {quick.map((a) => (
                <li key={a.title}>
                  <button type="button" className="welcome-row" onClick={a.onClick}>
                    <span className={`welcome-quick-ic palette-tint-${a.tone}`} aria-hidden="true">
                      <JbIcon name={a.icon} size={15} />
                    </span>
                    <span className="welcome-quick-main">
                      <span className="welcome-quick-title">{a.title}</span>
                      <span className="welcome-quick-desc">{a.desc}</span>
                    </span>
                    {a.keys
                      ? <span className="welcome-keycap">{a.keys}</span>
                      : <span className="welcome-quick-go" aria-hidden="true"><JbIcon name="chevron-right" size={11} /></span>}
                  </button>
                </li>
              ))}
            </ul>
            <div className="welcome-tip">
              <JbIcon name="info" size={12} />
              <span>选中 URL 预览或参数值后右键，可直接执行 URL Encode / Decode。</span>
            </div>
          </section>

          <section className="welcome-panel welcome-recent">
            <header className="welcome-panel-head">
              <span className="welcome-panel-ic palette-tint-orange" aria-hidden="true">
                <JbIcon name="time" size={14} />
              </span>
              <h2 className="welcome-h2">最近请求</h2>
              <span className="welcome-count" title="当前显示的最近请求数">{recent.length}</span>
              {recent.length > 0 && onOpenHistory && (
                <button type="button" className="welcome-panel-link" onClick={onOpenHistory}>
                  {totalHistory > recent.length ? `全部 ${totalHistory} 条` : '全部历史'}
                  <JbIcon name="chevron-right" size={10} />
                </button>
              )}
            </header>

            {recent.length > 0 ? (
              <ul className="welcome-recents">
                {recent.map((r, i) => {
                  const method = String((r && r.method) || 'GET').toUpperCase();
                  const code = Number(r && r.status);
                  const ok = Number.isFinite(code) && code >= 200 && code < 400;
                  const err = r && (r.status === 'ERR' || r.status === 'ERROR');
                  const statusLabel = err ? '失败' : (r && r.status != null && r.status !== '' ? String(r.status) : '—');
                  const rel = relativeTime(r && r.time);
                  return (
                    <li key={(r && r.id) || `${(r && r.time) || 'history'}-${i}`}>
                      <button
                        type="button"
                        className="welcome-recent-row"
                        title={(r && r.url) || ''}
                        onClick={() => onOpenRecent && onOpenRecent(r)}
                      >
                        <span className={`welcome-method-pill method-${method}`}>{method}</span>
                        <span className="welcome-recent-main">
                          <span className="welcome-recent-name">{requestTitle(r)}</span>
                          <span className="welcome-url">{(r && r.url) || '（无 URL）'}</span>
                        </span>
                        <span className="welcome-recent-meta">
                          <span className={`welcome-status ${ok ? 'ok' : 'bad'}`} title={err ? '请求失败' : '响应状态'}>{statusLabel}</span>
                          {r && r.timeMs != null && <span className="welcome-recent-ms">{r.timeMs} ms</span>}
                          {rel && <span className="welcome-recent-time">{rel}</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="welcome-empty">
                <span className="welcome-empty-ic" aria-hidden="true"><JbIcon name="time" size={22} /></span>
                <b>还没有最近请求</b>
                <p>发送一次请求后，最近记录会出现在这里，并可连同响应快照一起打开。</p>
                <button type="button" className="welcome-empty-cta" onClick={onNewRequest}>
                  <JbIcon name="add" size={12} /> 开始调试
                </button>
              </div>
            )}
          </section>
        </div>

        <footer className="welcome-foot">
          <button type="button" className="welcome-link" onClick={onOpenAbout}>
            <JbIcon name="info" size={12} /> 关于 ReqMock
          </button>
          {version && <span className="welcome-foot-ver">ReqMock v{version}</span>}
        </footer>
      </div>
    </div>
  );
}
