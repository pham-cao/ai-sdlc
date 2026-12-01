"use strict";

function layoutTasks(tasks, agents) {
  const levels = new Map();
  const rowCounts = new Map();
  const known = new Set(tasks.map(task => task.id));
  const running = name => agents.some(agent => agent.name === name && agent.activity.startsWith("RUN"));
  let remaining = tasks.slice();
  while (remaining.length) {
    const ready = remaining.filter(task => task.dependencies.every(id => !known.has(id) || levels.has(id)));
    for (const task of ready.length ? ready : remaining) {
      const col = Math.max(-1, ...task.dependencies.map(id => levels.get(id) ?? -1)) + 1;
      levels.set(task.id, col);
    }
    if (!ready.length) break;
    remaining = remaining.filter(task => !levels.has(task.id));
  }
  return tasks.map(task => {
    const col = levels.get(task.id) ?? 0;
    const row = rowCounts.get(col) ?? 0;
    rowCounts.set(col, row + 1);
    const stage = running("reviewer") ? 2 : running("qa") ? 1 : 0;
    return { ...task, deps: task.dependencies, col, row, stage };
  });
}

function dashboardValues(snapshot, selection, actions) {
  const accent = "#ff6a3d", completed = "#b26b50", W = "#e8e8e6", M = "#9a9a96", D = "#1c1c1c";
  const project = snapshot.project ?? {};
  const phaseIndex = {discovery:0, requirements:2, ux:4, design:6, "test-design":8, build:9, "test-report":12, release:13, done:16};
  const TASKS = Object.fromEntries((project.features ?? []).map(feature => [feature.slug, layoutTasks(feature.tasks, snapshot.agents ?? [])]));
  const FEATS = (project.features ?? []).map(feature => {
    const active = feature.slug === project.current;
    const waiting = active && project.state === "waiting_user";
    const running = name => snapshot.agents?.some(agent => agent.name === name && agent.activity.startsWith("RUN"));
    let idx = phaseIndex[feature.phase] ?? 2;
    if (active && !waiting && feature.phase === "build") {
      if (running("reviewer")) idx = 11;
      else if (running("qa")) idx = 10;
    }
    return { ...feature, ui:feature.has_ui, idx,
      waiting, started:active && !waiting, phaseLabel:feature.phase || "chưa tới", gates:{} };
  });
  const fSel = FEATS.find(f => f.slug === selection.feature) || FEATS.find(f => f.slug === project.current) ||
    FEATS[0] || {slug:"—", idx:0, ui:false, started:false, waiting:false, phase:project.phase, phaseLabel:project.phase || "chưa khởi tạo", gates:{}};
  const selectedTasks = TASKS[fSel.slug] ?? [];
  const graphWidth = Math.max(640, 170 + Math.max(0, ...selectedTasks.map(t => t.col)) * 178);
  const graphHeight = Math.max(280, 108 + Math.max(0, ...selectedTasks.map(t => t.row)) * 90);
    // ---------- pipeline graph ----------
    var HW = 64, HH = 32;
    var X = function (c) { return 84 + c * 168; };
    var Y = [96, 246];
    var NODES = [
      { k: 'discovery', label: 'Discovery', who: 'sdlc:ba · backlog.md', c: 0, r: 0 },
      { k: 'g1', label: 'Duyệt backlog', gate: true, c: 1, r: 0 },
      { k: 'requirements', label: 'Requirements', who: 'sdlc:ba · EARS', c: 2, r: 0 },
      { k: 'g2', label: 'Duyệt yêu cầu', gate: true, c: 3, r: 0 },
      { k: 'ux', label: 'UX prototype', who: 'sdlc:ux · index.html', ui: true, c: 4, r: 0 },
      { k: 'g3', label: 'Review prototype', gate: true, ui: true, c: 5, r: 0 },
      { k: 'design', label: 'Design + tasks', who: 'sdlc:architect', c: 6, r: 0 },
      { k: 'g4', label: 'Duyệt design', gate: true, c: 7, r: 0 },
      { k: 'test-design', label: 'Test design', who: 'sdlc:qa · plan', c: 7, r: 1 },
      { k: 'dev', label: 'Code · TDD', who: 'sdlc:be / sdlc:fe', c: 6, r: 1 },
      { k: 'qa', label: 'QA execute', who: 'sdlc:qa · evidence', c: 5, r: 1 },
      { k: 'review', label: 'Code review', who: 'sdlc:reviewer', c: 4, r: 1 },
      { k: 'test-report', label: 'Test report', who: 'sdlc:qa · exit criteria', c: 3, r: 1 },
      { k: 'release', label: 'Pull request', who: 'pm · push + PR', c: 2, r: 1 },
      { k: 'g5', label: 'Review & merge', gate: true, c: 1, r: 1 },
      { k: 'merged', label: 'Merged', who: 'feature done', c: 0, r: 1 }
    ];
    var curIdx = fSel.idx;
    var nState = {}, nPos = {};
    var pNodes = NODES.map(function (s, i) {
      var st;
      if (s.ui && !fSel.ui) st = 'skip';
      else if (i < curIdx) st = 'done';
      else if (i === curIdx) st = fSel.waiting ? 'wait' : (fSel.started ? 'active' : 'todo');
      else st = 'todo';
      nState[s.k] = st;
      nPos[s.k] = { x: X(s.c), y: Y[s.r] };
      var box, ink = W, sink = M, tag;
      if (st === 'done') { box = 'border: 1px solid ' + completed + '; background: #1b110e;'; sink = '#e6a88e'; tag = s.gate ? '✓ đã duyệt ' + (fSel.gates[s.k] || '') : '✓ xong'; }
      else if (st === 'active') { box = 'background: ' + accent + '; border: 1px solid ' + accent + ';'; ink = '#080808'; sink = '#080808'; tag = '● đang chạy'; }
      else if (st === 'wait') { box = 'border: 2px solid ' + accent + '; background: #140c08;'; ink = accent; tag = 'chờ bạn'; }
      else if (st === 'skip') { box = 'border: 1px dashed #262626; background: #0a0a0a;'; ink = '#6f6f6c'; tag = 'bỏ qua'; }
      else { box = 'border: 1px dashed #3a3a38; background: #0a0a0a;'; ink = '#b4b4b0'; tag = s.gate ? 'cổng duyệt' : 'chưa tới'; }
      return {
        state: st, label: s.label, who: s.gate ? 'người duyệt: bạn' : s.who, tag: tag, box: box, ink: ink, sink: sink,
        glyph: s.gate ? '◆' : String(i + 1).padStart(2, '0'),
        gc: s.gate ? (st === 'active' ? '#080808' : accent) : sink,
        strike: st === 'skip' ? 'line-through' : 'none',
        left: (X(s.c) - HW) + 'px', top: (Y[s.r] - HH) + 'px'
      };
    });
    var H = function (a, b) {
      var p = nPos[a], q = nPos[b];
      if (p.y !== q.y) return 'M' + p.x + ',' + (p.y + HH) + ' L' + q.x + ',' + (q.y - HH - 3);
      return p.x < q.x ? 'M' + (p.x + HW) + ',' + p.y + ' L' + (q.x - HW - 3) + ',' + q.y
                       : 'M' + (p.x - HW) + ',' + p.y + ' L' + (q.x + HW + 3) + ',' + q.y;
    };
    var arc = function (a, b, h, top) {
      var p = nPos[a], q = nPos[b], s = top ? -1 : 1;
      var y1 = p.y + s * HH, y2 = q.y + s * (HH + 3);
      return 'M' + p.x + ',' + y1 + ' C' + p.x + ',' + (y1 + s * h) + ' ' + q.x + ',' + (y2 + s * h) + ' ' + q.x + ',' + y2;
    };
    var seq = [['discovery', 'g1'], ['g1', 'requirements'], ['requirements', 'g2'], ['g2', 'ux'], ['ux', 'g3'], ['g3', 'design'], ['design', 'g4'], ['g4', 'test-design'],
      ['test-design', 'dev'], ['dev', 'qa'], ['qa', 'review'], ['review', 'test-report'], ['test-report', 'release'], ['release', 'g5'], ['g5', 'merged']];
    var pEdges = [], pFlows = [];
    var styleEdge = function (a, b, d) {
      var sa = nState[a], sb = nState[b];
      if (sa === 'skip' || sb === 'skip') return { d: d, stroke: '#262626', dash: '3 4', marker: 'url(#ah-d)' };
      if (sa === 'done' && (sb === 'active' || sb === 'wait')) { pFlows.push({ d: d, state: 'active', color: '#fff3ec' }); return { d: d, stroke: accent, dash: 'none', marker: 'url(#ah-a)' }; }
      if (sa === 'done' && sb === 'done') {
        pFlows.push({ d: d, state: 'done', color: '#f6b092' });
        return { d: d, stroke: completed, dash: 'none', marker: 'url(#ah-g)' };
      }
      return { d: d, stroke: '#4a4a48', dash: '3 4', marker: 'url(#ah-d)' };
    };
    seq.forEach(function (e) { pEdges.push(styleEdge(e[0], e[1], H(e[0], e[1]))); });
    // no-UI shortcut, prototype change loop, build fail loops
    var noUi = arc('g2', 'design', 46, true);
    pEdges.push(!fSel.ui ? styleEdge('g2', 'design', noUi) : { d: noUi, stroke: '#262626', dash: '3 4', marker: 'url(#ah-d)' });
    pEdges.push({ d: arc('g3', 'ux', 26, false), stroke: '#4a4a48', dash: '3 4', marker: 'url(#ah-d)' });
    var buildHot = fSel.phase === 'build' && TASKS[fSel.slug]?.some(t => t.state === 'doing');
    pEdges.push({ d: arc('qa', 'dev', 26, false), stroke: buildHot ? accent + '99' : '#4a4a48', dash: '3 4', marker: buildHot ? 'url(#ah-a)' : 'url(#ah-d)' });
    pEdges.push({ d: arc('review', 'dev', 50, false), stroke: buildHot ? accent + '99' : '#4a4a48', dash: '3 4', marker: buildHot ? 'url(#ah-a)' : 'url(#ah-d)' });
    var lab = function (text, x, y, hot) { return { text: text, x: x + 'px', y: y + 'px', c: hot ? accent : M }; };
    var pLabels = [
      lab('no UI', (X(3) + X(6)) / 2, Y[0] - HH - 35, !fSel.ui),
      lab('has UI', (X(3) + X(4)) / 2, Y[0] - 12, false),
      lab('sửa prototype', (X(4) + X(5)) / 2, Y[0] + HH + 20, false),
      lab('fail · bug', (X(5) + X(6)) / 2, Y[1] + HH + 20, buildHot),
      lab('fail · findings', X(5), Y[1] + HH + 38, buildHot),
      lab('pass', (X(3) + X(4)) / 2, Y[1] - 12, false)
    ];
    var steps = pNodes;

    // ---------- tasks of selected feature ----------
    var tasks = TASKS[fSel.slug] || [];
    var tSelId = selection.task[fSel.slug];
    var tSel = tasks.filter(function (t) { return t.id === tSelId; })[0] || tasks[0] || { id: '—', title: '', owner: '', deps: [], attempts: 0, bugs: [] };
    var posOf = {};
    tasks.forEach(t => { posOf[t.id] = [100 * (80 + t.col * 178) / graphWidth, 100 * (53 + t.row * 90) / graphHeight]; });
    var stateOf = {};
    tasks.forEach(function (t) { stateOf[t.id] = t.state; });
    var tNodes = tasks.map(function (t) {
      var s = t.state, box, ink = W, sink = M;
      if (s === 'doing') { box = 'background: ' + accent + '; border: 1px solid ' + accent + ';'; ink = '#080808'; sink = '#080808'; }
      else if (s === 'blocked') box = 'background: #140c08; border: 2px solid ' + accent + ';';
      else if (s === 'done') box = 'background: #0c0c0c; border: 1px solid #5a5a58;';
      else { box = 'background: #0a0a0a; border: 1px dashed #3a3a38;'; ink = '#b4b4b0'; }
      if (t.id === tSel.id) box += ' outline: 2px solid #e8e8e6; outline-offset: 3px;';
      var tries = [];
      for (var k = 0; k < 3; k++) tries.push({ bg: k < t.attempts ? (s === 'doing' ? '#080808' : (s === 'blocked' ? accent : W)) : (s === 'doing' ? 'rgba(0,0,0,0.25)' : '#262626') });
      return {
        id: t.id, title: t.title, owner: t.owner, state: s, tries: tries, selected: t.id === tSel.id,
        bugs: t.bugs.length ? t.bugs.length + ' bug' : '',
        left: posOf[t.id][0] + '%', top: posOf[t.id][1] + '%', box: box, ink: ink, sink: sink,
        aria: t.id + ' ' + t.title + ', ' + s,
        pick: () => actions.task(fSel.slug, t.id)
      };
    });
    var tEdges = [], tFlows = [];
    tasks.forEach(function (t) {
      t.deps.forEach(function (dep) {
        var a = posOf[dep], b = posOf[t.id];
        if (!a || !b) return;
        var x1 = a[0] + 7500 / graphWidth, x2 = b[0] - 7500 / graphWidth, mx = (x1 + x2) / 2;
        var d = 'M' + x1 + ',' + a[1] + ' C' + mx + ',' + a[1] + ' ' + mx + ',' + b[1] + ' ' + x2 + ',' + b[1];
        const sourceState = stateOf[dep];
        const active = t.state === 'doing' || (sourceState === 'doing' && t.state === 'todo');
        const passed = sourceState === 'done' && t.state === 'done';
        let stroke = '#3a3a38', dash = '3 4';
        if (active) {
          stroke = accent;
          dash = 'none';
          tFlows.push({ d, state:'active', color:'#fff4ed' });
        } else if (sourceState === 'blocked') {
          stroke = accent;
        } else if (passed) {
          stroke = completed;
          dash = 'none';
          tFlows.push({ d, state:'done', color:'#f6b092' });
        } else if (t.state === 'done' || t.state === 'blocked') {
          stroke = M;
          dash = 'none';
        }
        tEdges.push({ d, stroke, dash });
      });
    });
    var doneN = tasks.filter(function (t) { return t.state === 'done'; }).length;
    var feat = {
      slug: fSel.slug, phaseLabel: fSel.phaseLabel, isBuild: fSel.phase === 'build' && tasks.some(t => ['doing','blocked'].includes(t.state)),
      hasTasks: tasks.length > 0, noTasks: tasks.length === 0,
      uxNote: fSel.ui ? ' và prototype UX' : '',
      taskSummary: tasks.length ? doneN + '/' + tasks.length + ' done · ' + tasks.filter(function (t) { return t.state === 'blocked'; }).length + ' blocked' : 'chưa có'
    };
    var task = {
      id: tSel.id, title: tSel.title, owner: tSel.owner, attempts: tSel.attempts,
      deps: tSel.deps && tSel.deps.length ? tSel.deps.join(', ') : '[]',
      bugList: tSel.bugs && tSel.bugs.length ? tSel.bugs.join(', ') : 'không',
      bugc: tSel.bugs && tSel.bugs.length ? accent : W
    };
    var build = tasks.find(t => t.state === 'doing') || tasks.find(t => t.state === 'blocked') || { id: '—', title: '', attempts: 0, stage: 0 };
    var loopNames = ['sdlc:fe · code, test first', 'sdlc:qa · execute', 'sdlc:reviewer'];
    var loop = loopNames.map(function (n, k) {
      var style = k < build.stage ? 'border: 1px solid #5a5a58; color: #e8e8e6;' : (k === build.stage ? 'background: ' + accent + '; color: #080808; font-weight: 700;' : 'border: 1px dashed #3a3a38; color: #9a9a96;');
      return { label: (k < build.stage ? '✓ ' : '') + n, style: style, arrow: k < 2 ? '→' : '' };
    });
    var buildTask = { id: build.id + ' ' + build.title, attempts: build.attempts };

    // ---------- backlog rows ----------
    var pillFor = function (f) {
      if (f.waiting) return 'border: 1px solid ' + accent + '; color: ' + accent + ';';
      if (f.started) return 'background: ' + accent + '; color: #080808; font-weight: 700;';
      return 'border: 1px dashed #3a3a38; color: #9a9a96;';
    };
    var features = FEATS.map(function (f, i) {
      var seg = [];
      var n = Math.round(Math.min(f.idx, 15) / 15 * 8);
      for (var k = 0; k < 8; k++) seg.push({ bg: k < n ? (f.waiting && k === n - 1 ? accent : W) : D });
      if (f.started && !f.waiting) seg[n] = { bg: accent };
      var ts = TASKS[f.slug] || [];
      return {
        n: i + 1, slug: f.slug, ui: f.ui ? 'has_ui' : 'no UI', phaseShort: f.waiting ? 'chờ merge' : f.phase,
        pill: pillFor(f), seg: seg,
        tasks: ts.length ? ts.filter(function (t) { return t.state === 'done'; }).length + '/' + ts.length : '—',
        pr: f.pr, prc: f.waiting ? accent : M,
        ink: f.slug === fSel.slug ? accent : W,
        bg: f.slug === fSel.slug ? '#121212' : 'transparent',
        pick: () => actions.feature(f.slug)
      };
    });


  const all = Object.values(TASKS).flat();
  const done = all.filter(t => t.state === "done");
  const blocked = all.filter(t => t.state === "blocked");
  const doing = all.filter(t => t.state === "doing");
  const waiting = project.state === "waiting_user";
  const decisions = (snapshot.decisions ?? "").replace(/<!--[\s\S]*?-->/g, "").split(/^## /m).slice(1).map(entry => {
    const [heading, ...lines] = entry.trim().split("\n");
    const match = /^(\d{4}-\d{2}-\d{2}):\s*(.*)$/.exec(heading);
    const choice = lines.find(line => line.startsWith("Choice:"))?.slice(7).trim() ?? "";
    return {date:match?.[1] ?? "", q:match?.[2] ?? heading, choice, by:/\(by ([^)]+)\)/.exec(choice)?.[1] ?? "—"};
  }).reverse();
  const asks = [{
    kind:waiting ? "CHỜ PHẢN HỒI" : "PM",
    where:project.current ?? "",
    title:waiting ? (project.waiting || "PM đang chờ phản hồi trong Claude Code") :
      snapshot.found ? "Không có yêu cầu đang chờ" : "Chưa tìm thấy docs/project/status.yaml",
    detail:waiting ? "Trả lời PM trong phiên Claude Code." : "",
    opts:[]
  }];
  const kpis = [
    {label:"backlog", v:FEATS.length, sub:"features · "+FEATS.filter(f=>f.phase==="done").length+" xong", c:W},
    {label:"tasks", v:done.length+"/"+all.length, sub:doing.length+" doing · "+blocked.length+" blocked", c:W},
    {label:"chờ bạn", v:waiting ? 1 : 0, sub:"yêu cầu PM", c:accent},
    {label:"chưa làm", v:all.filter(t=>t.state==="todo").length, sub:"task trong kế hoạch", c:W},
    {label:"bị chặn", v:blocked.length, sub:"task cần xử lý", c:accent},
    {label:"decisions", v:decisions.length, sub:"decisions.md", c:W},
  ];
  const roles = snapshot.agents ?? [];
  const agents = roles.map(agent => {
    const running = agent.activity.startsWith("RUN");
    const finished = agent.activity.startsWith("END");
    return {
      name: "sdlc:" + agent.name,
      role: agent.model || "—",
      status: running ? "running" : finished ? "finished" : "idle",
      state: running ? agent.activity.replace("RUN", "ĐANG CHẠY")
        : finished ? agent.activity.replace("END", "ĐÃ XONG") : "RẢNH"
    };
  }).sort((a, b) => Number(b.status === "running") - Number(a.status === "running"));
  const context = snapshot.context ?? {};
  const usage = context.usage;
  const tokenCount = new Intl.NumberFormat("vi-VN");
  const tokenStats = usage ? [
    ["Context đầu vào", usage.input + usage.cache_read + usage.cache_write],
    ["Output", usage.output],
    ["Cache đọc", usage.cache_read],
    ["Cache ghi", usage.cache_write]
  ].map(([label, count]) => ({label, count:tokenCount.format(count)})) : [];
  const limits = snapshot.usage_limits?.session_id === context.session ? snapshot.usage_limits : null;
  const percent = new Intl.NumberFormat("vi-VN", {maximumFractionDigits:1});
  const now = Date.now();
  const usageWindows = [
    ["five_hour","Session · 5 giờ"],
    ["seven_day","Weekly · 7 ngày"]
  ].map(([key, label]) => {
    const window = limits?.windows?.[key];
    const resetDate = window?.resets_at ? new Date(window.resets_at * 1000) : null;
    const available = Number.isFinite(window?.used_percentage) && (!resetDate || resetDate.getTime() > now);
    return {
      label, available, percent:available ? window.used_percentage : "",
      usage:available ? percent.format(window.used_percentage) + "%" : "—",
      detail:available ? (resetDate ? "Reset " + resetDate.toLocaleString("vi-VN") : "Đã sử dụng")
        : "Chưa có số liệu cho phiên này"
    };
  });
  const usageTime = usage?.timestamp ? new Date(usage.timestamp).toLocaleTimeString("vi-VN") : "";
  const contextLoad = Number.isFinite(limits?.context_percentage)
    ? "Context window " + percent.format(limits.context_percentage) + "%" : "";
  const contextMeta = usage
    ? [usage.model, "Lần gọi mới nhất", usageTime, "Input mới: " + tokenCount.format(usage.input), contextLoad].filter(Boolean).join(" · ")
    : context.session ? "Chưa có token usage trong context hiện tại." : "Chưa có transcript Claude Code cho repo.";
  return {
    accent, completed, asks, kpis, feat, task, loop, buildTask, pNodes, pEdges, pFlows, pLabels, features,
    tNodes, tEdges, tFlows, agents, decisions:decisions.slice(0,8),
    graphWidth, graphHeight, repo:snapshot.repo || "—", phase:project.phase || "—",
    current:project.current || "—", state:project.state || "—",
    updated:snapshot.updated ? "status.yaml · "+new Date(snapshot.updated*1000).toLocaleTimeString("vi-VN") : "status.yaml · —",
    waitingCount:waiting ? "1 việc cần bạn quyết" : "0 việc cần bạn quyết", featureCount:FEATS.length,
    agentSummary:roles.filter(agent=>agent.activity.startsWith("RUN")).length+" đang chạy",
    decisionCount:decisions.length,
    contextLabel:context.session ? "Phiên " + context.session.slice(0, 8) : "Chưa có dữ liệu",
    limitsUpdated:limits?.updated_at ? "Usage cập nhật " + new Date(limits.updated_at * 1000).toLocaleTimeString("vi-VN") : "",
    contextMeta, tokenStats, hasUsage:!!usage,
    usageWindows
  };
}
