/**
 * 交互报告结构与样式的渲染层升级器。
 *
 * 说明：报告 HTML 由主进程 electron/report-html.cjs 生成。开发时 Vite 会热更新渲染层，
 * 但 Electron 主进程不会随之重启，已缓存的旧模块仍会输出旧版报告。该升级器让旧版
 * HTML 在进入 iframe 前立刻套用新版结构与样式；主进程重启后报告已自带新版结构，
 * 函数会自动成为无操作。REPORT_CSS / REPORT_BODY 需与 electron/report-html.cjs 保持一致。
 */

const REPORT_CSS = `<style>
:root{--bg:#15161a;--bg2:#1c1e24;--bg3:#232630;--bg4:#2b2f3a;--line:#2e323c;--line-soft:rgba(255,255,255,.08);--fg:#e8e6e3;--fg2:#9a9da8;--ac:#4a8cf7;--ok:#4cc38a;--err:#e5484d;--warn:#f5a524;--mono:Consolas,'JetBrains Mono',monospace}
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%}
body{background:var(--bg);color:var(--fg);font:12.5px/1.6 -apple-system,'Segoe UI','Microsoft YaHei',sans-serif;-webkit-font-smoothing:antialiased}
.report-top{position:sticky;top:0;z-index:6;padding:10px 16px 0;background:color-mix(in srgb,var(--bg2) 92%,transparent);border-bottom:1px solid var(--line);-webkit-backdrop-filter:blur(18px) saturate(140%);backdrop-filter:blur(18px) saturate(140%)}
.filters{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.report-top .filters{padding:2px 0 9px}
.filters .fl{font-size:10.5px;color:var(--fg2);font-weight:600;letter-spacing:.03em}
.seg{display:inline-flex;gap:2px;padding:2px;border:1px solid var(--line-soft);border-radius:9px;background:color-mix(in srgb,var(--bg) 55%,transparent)}
.seg button{background:transparent;border:1px solid transparent;border-radius:7px;color:var(--fg2);padding:3px 9px;cursor:pointer;font-size:11px;font-family:inherit;transition:background .14s,color .14s,border-color .14s}
.seg button:hover{color:var(--fg);background:color-mix(in srgb,var(--fg) 6%,transparent)}
.seg button.on{background:linear-gradient(180deg,color-mix(in srgb,var(--ac) 28%,var(--bg3)),color-mix(in srgb,var(--ac) 14%,var(--bg3)));border-color:color-mix(in srgb,var(--ac) 34%,transparent);color:var(--fg);font-weight:600}
select{height:30px;background:color-mix(in srgb,var(--bg3) 78%,transparent);border:1px solid var(--line);color:var(--fg);border-radius:8px;padding:0 8px;font:inherit;font-size:11px;outline:none}
select:focus{border-color:color-mix(in srgb,var(--ac) 55%,transparent);box-shadow:0 0 0 3px color-mix(in srgb,var(--ac) 14%,transparent)}
nav{display:flex;align-items:center;gap:4px;padding:0 0 8px;border-top:1px solid color-mix(in srgb,var(--fg) 6%,transparent)}
.report-top nav{border-top:none;padding-top:0}
nav button{background:transparent;border:1px solid transparent;border-radius:8px;color:var(--fg2);padding:5px 11px;cursor:pointer;font-size:11.5px;font-family:inherit;transition:background .14s,color .14s,border-color .14s}
nav button:hover{color:var(--fg);background:color-mix(in srgb,var(--fg) 6%,transparent)}
nav button.on{color:var(--fg);font-weight:600;background:color-mix(in srgb,var(--ac) 14%,transparent);border-color:color-mix(in srgb,var(--ac) 26%,transparent)}
main{padding:16px 18px 26px;max-width:none}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:16px}
.card{background:linear-gradient(180deg,color-mix(in srgb,var(--bg2) 88%,transparent),color-mix(in srgb,var(--bg2) 72%,transparent));border:1px solid var(--line);border-radius:13px;padding:12px 14px;box-shadow:inset 0 1px 0 color-mix(in srgb,#fff 5%,transparent)}
.card .v{font:700 20px/1.25 var(--mono);font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.card .l{color:var(--fg2);font-size:10.5px;margin-top:3px}
h2{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;color:var(--fg);margin:18px 0 9px;letter-spacing:.01em}
h2::before{content:'';width:3px;height:12px;border-radius:2px;background:var(--ac);flex:none}
.insights{display:grid;grid-template-columns:repeat(auto-fit,minmax(480px,1fr));gap:8px}
.insight{display:flex;gap:10px;align-items:flex-start;background:color-mix(in srgb,var(--bg2) 84%,transparent);border:1px solid var(--line);border-left:3px solid var(--fg2);border-radius:12px;padding:11px 13px}
.insight.high{border-left-color:var(--err)}
.insight.mid{border-left-color:var(--warn)}
.insight.info{border-left-color:var(--ac)}
.insight .ic{width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;background:color-mix(in srgb,var(--fg) 6%,transparent);font-size:14px;line-height:1}
.insight.high .ic{background:color-mix(in srgb,var(--err) 14%,transparent)}
.insight.mid .ic{background:color-mix(in srgb,var(--warn) 14%,transparent)}
.insight.info .ic{background:color-mix(in srgb,var(--ac) 14%,transparent)}
.insight .tt{font-weight:700;font-size:12px;line-height:1.45}
.insight .dt{color:var(--fg2);font-size:11px;margin-top:2px;line-height:1.55}
.insight .ev{margin-left:auto;align-self:center;flex:none;background:transparent;border:1px solid color-mix(in srgb,var(--ac) 26%,transparent);color:var(--ac);border-radius:8px;padding:4px 9px;cursor:pointer;font-size:10.5px;font-family:inherit;white-space:nowrap;transition:background .14s,border-color .14s}
.insight .ev:hover{background:color-mix(in srgb,var(--ac) 12%,transparent);border-color:color-mix(in srgb,var(--ac) 50%,transparent)}
.chart{display:flex;align-items:flex-end;gap:3px;height:120px;background:var(--bg2);border:1px solid var(--line);border-radius:13px;padding:12px}
.chart .b{flex:1;min-width:5px;background:linear-gradient(180deg,var(--ac),color-mix(in srgb,var(--ac) 45%,var(--bg3)));border-radius:4px 4px 0 0;position:relative;min-height:3px}
.chart .b:hover::after{content:attr(data-t);position:absolute;bottom:102%;left:50%;transform:translateX(-50%);background:var(--bg3);border:1px solid var(--line);padding:3px 8px;border-radius:6px;white-space:nowrap;font-size:10.5px;z-index:2;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.xl{display:flex;gap:3px;margin-top:4px}.xl span{flex:1;min-width:5px;text-align:center;color:var(--fg2);font-size:9px;overflow:hidden}
.hist{display:flex;align-items:flex-end;gap:8px;height:96px;background:var(--bg2);border:1px solid var(--line);border-radius:13px;padding:12px}
.hist .h{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%}
.hist .h i{width:68%;max-width:30px;background:var(--ac);border-radius:4px 4px 0 0;min-height:2px}
.hist .h b{font-size:10.5px;color:var(--fg);margin-bottom:3px;font-family:var(--mono)}.hist .h em{font-size:9.5px;color:var(--fg2);font-style:normal;margin-top:4px}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:11.5px;background:var(--bg2);border:1px solid var(--line);border-radius:12px;overflow:hidden}
th{color:var(--fg2);text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);font-weight:600;font-size:10.5px;background:color-mix(in srgb,var(--bg3) 70%,var(--bg2))}
td{padding:8px 10px;border-bottom:1px solid color-mix(in srgb,var(--line) 72%,transparent)}
tbody tr:last-child td{border-bottom:none}
tr.clk{cursor:pointer;transition:background .12s}
tr.clk:hover td{background:color-mix(in srgb,var(--ac) 8%,var(--bg2))}
.mono{font-family:var(--mono);font-variant-numeric:tabular-nums}
.ok{color:var(--ok)}.bad{color:var(--err)}.dim{color:var(--fg2)}
.bar{background:var(--bg4);height:6px;border-radius:4px;width:90px;overflow:hidden;display:inline-block;vertical-align:middle}
.bar i{display:block;height:100%;background:var(--ac);border-radius:4px}
.chip{display:inline-flex;align-items:center;font-size:9.5px;border:1px solid var(--line);border-radius:5px;padding:1px 6px;color:var(--fg2);background:color-mix(in srgb,var(--fg) 4%,transparent)}
.delta-up{color:var(--err)}.delta-dn{color:var(--ok)}
#drawer{position:fixed;top:0;right:0;width:min(680px,92vw);height:100vh;background:color-mix(in srgb,var(--bg2) 96%,transparent);border-left:1px solid var(--line);box-shadow:-18px 0 50px rgba(0,0,0,.45);transform:translateX(100%);transition:transform .2s cubic-bezier(.2,.8,.2,1);z-index:20;display:flex;flex-direction:column;-webkit-backdrop-filter:blur(22px);backdrop-filter:blur(22px)}
#drawer.open{transform:none}
#drawer .dh{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line)}
#drawer .dh .t{font-weight:700;font-family:var(--mono);font-size:12px;word-break:break-all;color:var(--fg)}
#drawer .dh .x{margin-left:auto;background:color-mix(in srgb,var(--fg) 5%,transparent);border:1px solid var(--line);color:var(--fg2);border-radius:8px;padding:4px 10px;cursor:pointer;font-family:inherit;font-size:11px}
#drawer .dh .x:hover{color:var(--fg);border-color:color-mix(in srgb,var(--ac) 35%,transparent)}
#drawer .db{overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:6px}
.runrow{border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:11px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:color-mix(in srgb,var(--bg3) 45%,transparent)}
.runrow .idx{color:var(--fg2);font-family:var(--mono);min-width:18px}
.chg{font-size:10.5px;color:var(--fg2);margin-left:4px}
.chg .k{color:var(--ac)}.chg .from{color:var(--err);text-decoration:line-through}.chg .to{color:var(--ok)}
.difftbl td{font-family:var(--mono);font-size:10.5px;word-break:break-all}
.difftbl .del{color:var(--err)}.difftbl .add{color:var(--ok)}
.sect{margin:14px 0 6px;color:var(--fg2);font-size:11px;font-weight:600;letter-spacing:.02em}
.empty{color:var(--fg2);text-align:center;padding:36px 16px;font-size:12px}
</style>`;

const REPORT_BODY = `<body>
<div class="report-top">
  <div class="filters">
    <span class="fl">时间范围</span>
    <span class="seg" id="rangeSeg"></span>
    <span class="fl">来源</span>
    <select id="srcSel"></select>
    <span class="fl">域名</span>
    <select id="hostSel"></select>
  </div>
  <nav id="nav"></nav>
</div>
<main id="main"></main>
<div id="drawer"><div class="dh"><span class="t" id="drTitle"></span><button class="x" onclick="closeDrill()">关闭</button></div><div class="db" id="drBody"></div></div>`;

/**
 * 把旧版报告 HTML 升级为新版交互报告。
 * 新版结构已存在时原样返回。
 */
export function upgradeReportMarkup(html) {
  if (!html || html.includes('class="report-top"')) return html;
  let out = html;

  if (out.includes('<style>')) {
    out = out.replace(/<style>[\s\S]*?<\/style>/, REPORT_CSS);
  }

  const bodyAt = out.indexOf('<body>');
  const scriptAt = bodyAt >= 0 ? out.indexOf('<script>', bodyAt) : -1;
  if (bodyAt >= 0 && scriptAt > bodyAt) {
    out = out.slice(0, bodyAt) + REPORT_BODY + '\n' + out.slice(scriptAt);
  }

  // 旧脚本把自动结论渲染成连续块；补上网格容器以匹配新版布局
  const lines = out.split('\n');
  const idx = lines.findIndex((l) => l.includes('st.insights.map(function(it){'));
  if (idx >= 0) {
    lines[idx] = lines[idx]
      .replace("+st.insights.map(function(it){", "+'<div class=\"insights\">'+st.insights.map(function(it){")
      .replace(".join('');", ".join('')+'</div>';");
    out = lines.join('\n');
  }

  return out;
}
