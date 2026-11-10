import { JbIcon } from './Icons.jsx';

/**
 * 首启欢迎页（IDE 启动屏式，非落地页）：
 * 左对齐品牌区 + 单一主行动 + 单列不等权快捷列表 + 真实最近请求面板。
 * 不用等宽图标卡片网格（避免"AI 生成特征网格"套路），用真实数据替代装饰空槽。
 */
export default function WelcomePage(props) {
  const {
    version, recent = [],
    onNewRequest, onOpenPalette, onOpenMock, onKbd, onOpenAbout, onOpenRecent
  } = props;

  const quick = [
    { icon: 'quick-guide', title: '命令面板', desc: '搜索集合、环境与工具', keys: 'Ctrl+Shift+A', onClick: onOpenPalette },
    { icon: 'services', title: 'Mock 服务', desc: '一键启动本地 Mock 接口', keys: '', onClick: onOpenMock },
    { icon: 'terminal', title: '快捷键速查', desc: '查看完整的键盘快捷键', keys: 'F1', onClick: onKbd }
  ];

  return (
    <div className="welcome-page">
      <header className="welcome-masthead">
        <span className="welcome-logo"><JbIcon name="galaxy" size={30} /></span>
        <div className="welcome-id">
          <h1 className="welcome-title">ReqMock</h1>
          <p className="welcome-sub">API 调试与 Mock 一体化工作台{version ? `（v${version}）` : ''}</p>
        </div>
      </header>

      <section className="welcome-primary">
        <button className="welcome-cta" onClick={onNewRequest}>
          <JbIcon name="add" size={16} />
          <span>新建请求</span>
          <span className="welcome-cta-key">Ctrl+T</span>
        </button>
        <p className="welcome-lede">
          或按 Ctrl+Shift+A 打开命令面板，搜索集合、环境与工具。
        </p>
      </section>

      <div className="welcome-cols">
        <section className="welcome-quick">
          <h2 className="welcome-h2">快速开始</h2>
          <ul className="welcome-list">
            {quick.map((a) => (
              <li key={a.title}>
                <button className="welcome-row" onClick={a.onClick}>
                  <span className="welcome-row-ico"><JbIcon name={a.icon} size={16} /></span>
                  <span className="welcome-row-label">{a.title}</span>
                  {a.keys && <span className="welcome-row-key">{a.keys}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="welcome-recent">
          <h2 className="welcome-h2">最近请求</h2>
          {recent.length > 0 ? (
            <ul className="welcome-recents">
              {recent.map((r) => (
                <li key={r.id}>
                  <button className="welcome-recent-row" onClick={() => onOpenRecent && onOpenRecent(r)}>
                    <span className="welcome-method">{r.method || 'GET'}</span>
                    <span className="welcome-url" title={r.url}>{r.url}</span>
                    <span className="welcome-status">{r.status === 'ERR' ? '失败' : r.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="welcome-empty">
              已为你准备「示例集合」与「示例环境」，发送一次请求后，最近记录会出现在这里。
            </p>
          )}
        </section>
      </div>

      <footer className="welcome-foot">
        <button className="welcome-link" onClick={onOpenAbout}>关于 ReqMock</button>
      </footer>
    </div>
  );
}
