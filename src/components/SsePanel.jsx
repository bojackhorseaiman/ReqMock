import React, { useState } from 'react';
import KeyValueEditor from './KeyValueEditor.jsx';
import VarInput from './VarInput.jsx';
import { JbIcon } from './Icons.jsx';
import { resolveVars } from '../utils/envUtil.js';
import { RtTimeline, RtEventHead, RtSearchBar, exportRtEvents, useRtStatus, RtStatusDot } from './WsPanel.jsx';

const SSE_FILTER_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'data', label: '↓ 数据事件' },
  { value: 'sys', label: '◦ 系统事件' }
];

/**
 * SSE 面板：连接头卡 + 请求配置卡 + 事件流卡（只收不发）
 * 连接由主进程 SseManager 持有（连接 id = 标签 id），事件经 sse:event 推送、由 App 汇总后传入
 * 支持断线自动重连（携带 Last-Event-ID 断点续推）
 */
export default function SsePanel({ tabId, config, state, varNames = [], varMap = {}, onChangeConfig, onClear, onToast }) {
  const { status, connected, connecting, duration } = useRtStatus(state);
  const events = (state && state.events) || [];
  const [filterText, setFilterText] = useState('');
  const [filterType, setFilterType] = useState('all');
  const set = (patch) => onChangeConfig({ ...config, ...patch });
  // 自动重连默认开启（旧配置无此字段时视为开启）
  const autoReconnect = config.autoReconnect !== false;

  const handleConnect = async () => {
    if (!config.url) {
      onToast('请先填写 SSE URL');
      return;
    }
    const res = await window.api.sseConnect({
      id: tabId,
      url: resolveVars(config.url, varMap),
      headers: (config.headers || []).map((h) => ({
        ...h,
        key: resolveVars(h.key, varMap),
        value: resolveVars(h.value, varMap)
      })),
      autoReconnect
    });
    if (!res.ok) onToast('连接失败：' + res.error, 'error');
  };

  return (
    <div className="rt-panel">
      <section className="rt-hero">
        <div className="rt-hero-head">
          <span className="rt-kind-tile palette-tint-purple" aria-hidden="true"><JbIcon name="activity" size={18} /></span>
          <div className="rt-hero-ident">
            <div className="rt-hero-eyebrow">Server-Sent Events <span>服务端单向推送</span></div>
            <input
              className="rt-name-input"
              value={config.name || ''}
              placeholder="连接名称"
              aria-label="连接名称"
              onChange={(e) => set({ name: e.target.value })}
              spellCheck={false}
            />
          </div>
          <RtStatusDot status={status} duration={duration} />
        </div>
        <div className="rt-conn-row">
          <div className="rt-url-box">
            <span className="rt-url-ic" aria-hidden="true"><JbIcon name="earth" size={13} /></span>
            <VarInput
              className="url-input rt-url-input"
              placeholder="http://localhost:8080/events（Accept: text/event-stream，支持 {{变量}}）"
              value={config.url || ''}
              varNames={varNames}
              varMap={varMap}
              highlight
              onChange={(url) => set({ url })}
              onKeyDown={(e) => { if (e.key === 'Enter' && !connected && !connecting) handleConnect(); }}
            />
          </div>
          {connected ? (
            <button type="button" className="btn-primary btn-cancel rt-connect-btn" onClick={() => window.api.sseClose(tabId)}>
              <JbIcon name="stop" size={12} /> 断开
            </button>
          ) : (
            <button
              type="button"
              className={`btn-primary rt-connect-btn${connecting ? ' btn-connecting' : ''}`}
              disabled={connecting}
              onClick={handleConnect}
            >
              <JbIcon name={connecting ? 'time' : 'play'} size={12} /> {connecting ? '连接中…' : '连接'}
            </button>
          )}
        </div>
      </section>

      <div className="rt-workspace">
        <aside className="rt-config-card" aria-label="请求配置">
          <header className="rt-card-head">
            <span className="rt-card-ic palette-tint-purple" aria-hidden="true"><JbIcon name="parameters" size={14} /></span>
            <div className="rt-card-head-copy">
              <b>请求配置</b>
              <span>连接与重连参数</span>
            </div>
          </header>
          <div className="rt-config-body">
            <section className="rt-config-block">
              <div className="rt-block-head">
                <b>请求 Headers</b>
                <span>连接时生效 · 支持 {'{{变量}}'}</span>
              </div>
              <KeyValueEditor
                rows={config.headers || []}
                onChange={(rows) => set({ headers: rows })}
                keyPlaceholder="Header 名"
                valuePlaceholder="Header 值"
                varNames={varNames}
                varMap={varMap}
              />
            </section>
            <label className="rt-switch-row">
              <span className="rt-switch-copy">
                <b>断线自动重连</b>
                <span>携带 Last-Event-ID 断点续推；异常断开后按服务端 retry 间隔指数退避，封顶 15s，最多 10 次。</span>
              </span>
              <input
                type="checkbox"
                className="rt-switch-input"
                checked={autoReconnect}
                onChange={(e) => set({ autoReconnect: e.target.checked })}
              />
              <span className="rt-switch-track" aria-hidden="true"><span className="rt-switch-thumb" /></span>
            </label>
          </div>
        </aside>

        <section className="rt-stream-card" aria-label="事件流">
          <RtEventHead
            title="事件"
            count={events.length}
            hint="服务端推送的事件记录"
            icon="activity"
            tone="purple"
            showReset={!!filterText || filterType !== 'all'}
            onReset={() => { setFilterText(''); setFilterType('all'); }}
            onExport={() => exportRtEvents('sse-events', tabId, events, onToast)}
            onClear={onClear}
          />
          <RtSearchBar
            filterText={filterText} setFilterText={setFilterText}
            filterType={filterType} setFilterType={setFilterType}
            options={SSE_FILTER_OPTIONS}
          />
          <RtTimeline
            events={events}
            emptyTitle="等待服务端推送"
            emptyHint="连接 SSE 地址后，服务端事件会实时显示在这里。"
            emptyIcon="activity"
            emptyTone="purple"
            filterText={filterText}
            filterType={filterType}
          />
        </section>
      </div>
    </div>
  );
}
