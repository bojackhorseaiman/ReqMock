import React, { useMemo } from 'react';
import { JbIcon } from './Icons.jsx';
import { splitUrl } from '../utils/endpointUtil.js';
import { METHOD_SHORT, requestTitle, formatRelativeTime, isOkStatus } from '../utils/collectionView.js';

const BODY_LABEL = {
  none: '无请求体',
  json: 'JSON',
  text: '文本',
  form: '表单',
  multipart: 'Multipart',
  graphql: 'GraphQL'
};

function clip(value, limit) {
  const raw = value == null ? '' : (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  if (!raw) return { text: '', truncated: false };
  return raw.length > limit ? { text: raw.slice(0, limit), truncated: true } : { text: raw, truncated: false };
}

function kvRows(rows, max = 8) {
  const list = (rows || []).filter((r) => r && (r.key || r.value));
  return { list: list.slice(0, max), total: list.length };
}

function KeyValueList({ items, emptyText, moreText }) {
  if (!items.list.length) return <div className="cpop-ql-empty">{emptyText}</div>;
  return (
    <>
      <div className="cpop-ql-kv">
        {items.list.map((r, i) => (
          <div key={r.id || i} className={`cpop-ql-kv-row${r.enabled === false ? ' is-off' : ''}`}>
            <span className="cpop-ql-k">{r.key || '（空键）'}</span>
            <span className="cpop-ql-v">{r.value || '—'}</span>
          </div>
        ))}
      </div>
      {items.total > items.list.length && (
        <div className="cpop-ql-more">{moreText || `还有 ${items.total - items.list.length} 项，打开可查看全部`}</div>
      )}
    </>
  );
}

/**
 * 集合页 Quick Look：不打开请求、不离开当前列表，快速查看请求地址、参数、
 * 请求头、请求体、最近响应与文档；Space / Esc 关闭。
 */
export default function CollectionQuickLook({
  req, last, sending, inTab, pinned, where,
  onClose, onOpen, onSend, onTogglePin
}) {
  const view = useMemo(() => {
    const method = String(req.method || 'GET').toUpperCase();
    const { host, path } = splitUrl(req.url);
    const bodyType = req.bodyType || 'none';
    let body = null;
    if (bodyType === 'form' || bodyType === 'multipart') {
      const fields = (req.formData || []).filter((r) => r && (r.key || r.value));
      if (fields.length) body = { kind: 'kv', rows: { list: fields.slice(0, 10), total: fields.length } };
      else if (req.body) body = { kind: 'text', ...clip(req.body, 1400) };
    } else if (bodyType === 'graphql') {
      body = {
        kind: 'graphql',
        query: clip(req.graphql && req.graphql.query, 1000),
        variables: clip(req.graphql && req.graphql.variables, 600)
      };
    } else if (bodyType !== 'none' && req.body) {
      body = { kind: 'text', ...clip(req.body, 1400) };
    }
    const snap = last && last.responseSnapshot;
    const respBody = clip(snap && snap.body, 1600);
    return {
      method,
      host,
      path,
      title: requestTitle(req),
      params: kvRows(req.params, 10),
      headers: kvRows(req.headers, 8),
      bodyType,
      body,
      hasResponse: !!(last && snap),
      respBody,
      respOk: last ? isOkStatus(last.status) : false
    };
  }, [req, last]);

  const { params, headers, body } = view;

  return (
    <aside className="cpop-preview" role="complementary" aria-label="快速预览">
      <div className="cpop-ql-head">
        <div className="cpop-ql-kicker">
          <JbIcon name="eye" size={12} />
          <span>QUICK LOOK</span>
          <span className="cpop-ql-hint">只读预览 · Esc 关闭</span>
        </div>
        <button type="button" className="cpop-ql-close" onClick={onClose} title="关闭预览（Esc）" aria-label="关闭快速预览">
          <JbIcon name="close" size={14} />
        </button>
      </div>

      <div className="cpop-ql-scroll">
        <div className="cpop-ql-title-row">
          <span className={`cpop-badge method-${view.method}`}>{METHOD_SHORT[view.method] || view.method}</span>
          <h2 className="cpop-ql-title" title={view.title}>{view.title}</h2>
        </div>
        <div className="cpop-ql-meta">
          {where && <span className="cpop-ql-where" title={`所在位置：${where}`}><JbIcon name="folder" size={11} />{where}</span>}
          {inTab && <span className="cpop-ql-flag">已在标签中打开</span>}
          {sending && <span className="cpop-ql-flag is-sending"><span className="cpop-ring" />发送中…</span>}
        </div>

        <section className="cpop-ql-sec">
          <div className="cpop-ql-label">请求地址</div>
          <code className="cpop-ql-url" title={req.url || ''}>{req.url || '（未填写 URL）'}</code>
          {view.host && (
            <div className="cpop-ql-hostline">
              <span className={req.url && !String(req.url).trim().startsWith('{{') ? 'is-fixed' : 'is-var'}>
                <JbIcon name={req.url && !String(req.url).trim().startsWith('{{') ? 'earth' : 'link'} size={11} />
                {view.host}
              </span>
              <span className="cpop-ql-pathtext">{view.path || '/'}</span>
            </div>
          )}
        </section>

        {params.total > 0 && (
          <section className="cpop-ql-sec">
            <div className="cpop-ql-label">查询参数 <span className="cpop-ql-count">{params.total}</span></div>
            <KeyValueList items={params} emptyText="未设置查询参数" />
          </section>
        )}

        {headers.total > 0 && (
          <section className="cpop-ql-sec">
            <div className="cpop-ql-label">请求头 <span className="cpop-ql-count">{headers.total}</span></div>
            <KeyValueList items={headers} emptyText="未设置请求头" />
          </section>
        )}

        <section className="cpop-ql-sec">
          <div className="cpop-ql-label">
            请求体
            <span className="cpop-ql-count">{BODY_LABEL[view.bodyType] || view.bodyType}</span>
          </div>
          {!body && <div className="cpop-ql-empty">此请求不携带请求体</div>}
          {body && body.kind === 'kv' && <KeyValueList items={body.rows} />}
          {body && body.kind === 'text' && (
            <>
              <pre className="cpop-ql-code">{body.text}</pre>
              {body.truncated && <div className="cpop-ql-more">仅显示前 1.4 KB，打开请求可查看完整内容</div>}
            </>
          )}
          {body && body.kind === 'graphql' && (
            <>
              <div className="cpop-ql-sublabel">Query</div>
              {body.query.text ? <pre className="cpop-ql-code">{body.query.text}</pre> : <div className="cpop-ql-empty">未填写 Query</div>}
              {body.query.truncated && <div className="cpop-ql-more">Query 已截断，打开请求可查看完整内容</div>}
              {body.variables.text && (
                <>
                  <div className="cpop-ql-sublabel">Variables</div>
                  <pre className="cpop-ql-code">{body.variables.text}</pre>
                </>
              )}
            </>
          )}
        </section>

        <section className="cpop-ql-sec">
          <div className="cpop-ql-label">最近响应</div>
          {!last && <div className="cpop-ql-empty">尚未发送，暂无响应记录</div>}
          {last && (
            <>
              <div className="cpop-ql-respmeta">
                <span className={`cpop-dot ${view.respOk ? 'ok' : 'bad'}`} />
                <b className={view.respOk ? 'cpop-ok' : 'cpop-bad'}>{last.status ?? 'ERR'}</b>
                {last.timeMs != null && <span>{last.timeMs} ms</span>}
                {last.time && <span>{formatRelativeTime(last.time)}</span>}
                {sending && <span className="cpop-ql-sending">正在重新发送…</span>}
              </div>
              {view.hasResponse && view.respBody.text ? (
                <>
                  <pre className="cpop-ql-code cpop-ql-resp">{view.respBody.text}</pre>
                  {view.respBody.truncated && <div className="cpop-ql-more">响应快照已截断，打开请求可查看完整内容</div>}
                </>
              ) : (
                <div className="cpop-ql-empty">{view.respOk ? '这次记录没有保留响应体' : '请求未成功，没有可预览的响应体'}</div>
              )}
            </>
          )}
        </section>

        {req.doc && String(req.doc).trim() && (
          <section className="cpop-ql-sec">
            <div className="cpop-ql-label">文档</div>
            <div className="cpop-ql-doc">{req.doc}</div>
          </section>
        )}
      </div>

      <div className="cpop-ql-foot">
        <button
          type="button"
          className={`cpop-ql-btn${pinned ? ' is-on' : ''}`}
          onClick={() => onTogglePin(req.id)}
          title={pinned ? '取消置顶' : '置顶'}
        >
          <JbIcon name="pin" size={12} />{pinned ? '已置顶' : '置顶'}
        </button>
        <span className="cpop-sp" />
        <button type="button" className="cpop-ql-btn" onClick={() => onSend(req)} disabled={sending} title="发送请求">
          <JbIcon name="play" size={12} />{sending ? '发送中…' : '发送'}
        </button>
        <button type="button" className="btn-primary cpop-ql-open" onClick={() => onOpen(req)} title="打开请求（Enter）">
          <JbIcon name="pencil" size={12} />打开
        </button>
      </div>
    </aside>
  );
}
