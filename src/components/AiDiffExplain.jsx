import React, { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { JbIcon } from './Icons.jsx';
import AiDrawer from './AiDrawer.jsx';
import useAiTask from '../hooks/useAiTask.js';
import { buildDiffContext } from '../utils/aiDiff.js';

const VERDICT = {
  consistent: { label: '一致', cls: 'ok' },
  acceptable: { label: '有差异但可接受', cls: 'warn' },
  inconsistent: { label: '不一致', cls: 'bad' }
};
const IMPACT = { high: '高', medium: '中', low: '低' };
const TYPE = { added: '新增', removed: '缺失', changed: '值变化', list: '列表', type: '类型变化' };

const arr = (v) => (Array.isArray(v) ? v : []);

/** 结构化结论渲染 */
function DiffResult({ result }) {
  const v = VERDICT[result.verdict] || { label: result.verdict || '未知', cls: 'warn' };
  return (
    <div className="aid">
      <div className="aid-head">
        <span className={`aid-verdict aid-${v.cls}`}>{v.label}</span>
        {result.summary && <span className="aid-summary">{result.summary}</span>}
      </div>
      {arr(result.groups).length > 0 && (
        <div className="aid-sec">
          <div className="aid-sec-title">差异归纳</div>
          {arr(result.groups).map((g, i) => (
            <div key={i} className="aid-group">
              <div className="aid-group-head">
                <span className={`aid-impact aid-impact-${g.impact || 'low'}`}>{IMPACT[g.impact] || '低'}</span>
                <span className="aid-type">{TYPE[g.type] || g.type}</span>
                <span className="aid-group-title">{g.title}</span>
              </div>
              {arr(g.paths).length > 0 && <div className="aid-paths">{arr(g.paths).join('  ')}</div>}
              {g.note && <div className="aid-note">{g.note}</div>}
            </div>
          ))}
        </div>
      )}
      {arr(result.ignorable).length > 0 && (
        <div className="aid-sec">
          <div className="aid-sec-title">可忽略</div>
          {arr(result.ignorable).map((x, i) => (
            <div key={i} className="aid-ign"><code>{x.path}</code><span>{x.reason}</span></div>
          ))}
        </div>
      )}
      {arr(result.suggestions).length > 0 && (
        <div className="aid-sec">
          <div className="aid-sec-title">建议核对</div>
          <ol className="aid-sugg">{arr(result.suggestions).map((s, i) => <li key={i}>{s}</li>)}</ol>
        </div>
      )}
    </div>
  );
}

/** 结论导出为 Markdown（贴 Jira / Gerrit） */
function toMarkdown(result, prose, labels) {
  const v = VERDICT[result.verdict] || { label: result.verdict || '未知' };
  const lines = [`## 接口对比结论：${v.label}`, `> 左：${labels.leftLabel}　右：${labels.rightLabel}`, ''];
  if (result.summary) lines.push(result.summary, '');
  if (arr(result.groups).length) {
    lines.push('### 差异归纳');
    arr(result.groups).forEach((g) => {
      lines.push(`- 【${IMPACT[g.impact] || '低'}】${g.title}（${TYPE[g.type] || g.type}）${g.note ? `：${g.note}` : ''}`);
      if (arr(g.paths).length) lines.push(`  - 路径：${arr(g.paths).map((p) => `\`${p}\``).join('、')}`);
    });
    lines.push('');
  }
  if (arr(result.ignorable).length) {
    lines.push('### 可忽略');
    arr(result.ignorable).forEach((x) => lines.push(`- \`${x.path}\`：${x.reason}`));
    lines.push('');
  }
  if (arr(result.suggestions).length) {
    lines.push('### 建议核对');
    arr(result.suggestions).forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    lines.push('');
  }
  if (prose) lines.push('### 说明', prose);
  return lines.join('\n').trim();
}

/**
 * 「AI 解读」按钮 + 结果抽屉。差异在点击时才在本地计算，不影响渲染性能。
 * @param {string} left / right  两侧原始文本（JSON 或任意文本）
 * @param {string} leftLabel / rightLabel
 * @param {boolean} disabled
 * @param {function} [onToast]
 */
export default function AiDiffExplain({ left, right, leftLabel = '左侧（旧/基准）', rightLabel = '右侧（新/当前）', disabled, onToast }) {
  const task = useAiTask();
  const [open, setOpen] = useState(false);
  const [labels, setLabels] = useState({ leftLabel, rightLabel });
  const [notice, setNotice] = useState('');

  const start = () => {
    const lb = { leftLabel, rightLabel };
    const ctx = buildDiffContext(left, right, lb);
    if (!ctx) {
      const msg = '两侧内容一致（已忽略签名等抖动字段），无需解读';
      if (onToast) onToast(msg, 'success'); else { setNotice(msg); setTimeout(() => setNotice(''), 2000); }
      return;
    }
    setLabels(lb);
    setOpen(true);
    task.run('diff-explain', ctx);
  };

  return (
    <>
      <button
        className="btn-secondary ai-explain-btn"
        title="用 AI 归纳差异的业务含义并给出回归结论"
        disabled={disabled || task.running}
        onClick={start}
      >
        <JbIcon name="magic-wand" size={13} />{task.running ? '解读中…' : 'AI 解读'}
      </button>
      {notice && <span className="ai-explain-notice">{notice}</span>}
      <AnimatePresence>
        {open && (
          <AiDrawer
            task={task}
            title="AI 对比解读"
            onClose={() => { task.reset(); setOpen(false); }}
            renderResult={(r) => <DiffResult result={r} />}
            copyText={(r, prose) => toMarkdown(r, prose, labels)}
            copyLabel="复制结论"
          />
        )}
      </AnimatePresence>
    </>
  );
}
