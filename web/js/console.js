window.addEventListener("error", function (e) {
  document.title = "ERR:" + (e.message || "?") + " @" + (e.filename || "").split("/").pop() + ":" + (e.lineno || "?");
});
window.addEventListener("unhandledrejection", function (e) {
  document.title = "REJ:" + ((e.reason && e.reason.message) || e.reason || "?");
});
/* 操作台逻辑：二维码、实时动态、热词云、自检 */
(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const state = {
    config: null,
    works: new Map(),      // id -> work（SSE 实时 + 初始拉取）
    evtSource: null,
  };

  // ---------- 开机动画 ----------
  function playBoot(onDone) {
    const screen = document.getElementById("boot-screen");
    const linesEl = document.getElementById("boot-lines");
    const fill = document.getElementById("boot-bar-fill");
    if (!screen || screen.dataset.played) { onDone(); return; }
    screen.dataset.played = "1";
    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      screen.classList.add("done");
      setTimeout(() => { screen.style.display = "none"; onDone(); }, 450);
    }
    // 保险：无论卡在什么情况（页面被节流、动画异常），4 秒后必定揭幕
    setTimeout(finish, 4000);
    const rows = [
      "$ shuiyun --serve",
      "[ok] 诗库加载 · 60+ 首原创",
      "[ok] 诗笺引擎 · 21 套风格",
      "[ok] 把关系统 · 敏感词/限流",
      "[ok] 方舟接口 · 豆包在线",
      "[ok] 展位系统就绪",
      ".. 等待第一位诗人",
    ];
    let i = 0;
    (function next() {
      if (finished) return;
      if (i >= rows.length) {
        setTimeout(finish, 500);
        return;
      }
      linesEl.textContent += rows[i] + "\n";
      fill.style.width = Math.round(((i + 1) / rows.length) * 100) + "%";
      i += 1;
      setTimeout(next, 260 + Math.random() * 180);
    })();
  }

  // 数字滚动
  function countUp(el, target) {
    const current = parseInt(el.textContent || "0", 10) || 0;
    if (target <= current) { el.textContent = target; return; }
    const steps = 18, start = performance.now();
    (function tick(now) {
      const p = Math.min(1, (now - start) / 700);
      el.textContent = Math.round(current + (target - current) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(tick);
    })(start);
  }


  // ---------- HUD 数据流滚动 ----------
  const STREAM_TPL = [
    "sys] heartbeat ok · mem {m}% · net 3ms",
    "engine] style pack loaded · {s} styles",
    "watch] visitors online {v}",
    "ark] token quota healthy",
    "sys] gc cycle done · {t} cards cached",
    "wall] frame {f} pushed",
  ];
  function startHudStream() {
    const el = document.getElementById("hud-stream");
    if (!el) return;
    setInterval(() => {
      const tpl = STREAM_TPL[Math.floor(Math.random() * STREAM_TPL.length)];
      const msg = tpl
        .replace("{m}", 20 + Math.floor(Math.random() * 30))
        .replace("{s}", (window.APP_CONFIG ? window.APP_CONFIG.styles.length : 6))
        .replace("{v}", 3 + Math.floor(Math.random() * 12))
        .replace("{t}", String(document.getElementById("stat-total") ? document.getElementById("stat-total").textContent : 0))
        .replace("{f}", String(1000 + Math.floor(Math.random() * 900)));
      const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      el.textContent = "[" + ts + "] " + msg;
    }, 1600);
  }

  // ---------- 系统日志终端 ----------
  function syslog(msg, cls) {
    const body = document.getElementById("syslog-body");
    if (!body) return;
    const div = document.createElement("div");
    const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    div.innerHTML = '<span class="t">[' + ts + ']</span><span class="' + (cls || "") + '">' + msg + "</span>";
    body.appendChild(div);
    while (body.children.length > 40) body.removeChild(body.firstChild);
    body.scrollTop = body.scrollHeight;
  }

  // ---------- 进度环 ----------
  function drawGauge(done, target) {
    const cv = document.getElementById("gauge-canvas");
    if (!cv) return;
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    const cx = 100, cy = 100, r = 78;
    const p = Math.min(1, done / Math.max(target, 1));
    ctx.lineWidth = 10;
    ctx.strokeStyle = "rgba(0,229,255,.15)";
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    const g = ctx.createLinearGradient(0, 0, 200, 200);
    g.addColorStop(0, "#00e5ff"); g.addColorStop(1, "#ff2ec4");
    ctx.strokeStyle = g;
    ctx.shadowColor = "rgba(0,229,255,.6)"; ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#e8f4ff";
    ctx.font = 'bold 30px Consolas, monospace';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(String(done), cx, cy - 6);
    ctx.font = '13px Consolas, monospace';
    ctx.fillStyle = "rgba(233,244,250,.6)";
    ctx.fillText("/ " + target, cx, cy + 24);
  }

  // ---------- 监视条（活动任务计数） ----------
  function refreshMonitor() {
    fetch("/api/tasks").then(r => r.json()).then(d => {
      if (!d.ok) return;
      const c = d.counts;
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      set("mon-queue", c.queued);
      set("mon-writing", c.writing);
      set("mon-painting", c.painting + c.composing);
    }).catch(() => {});
  }

  async function init() {
    App.startWaveBg($("#wavebg"));
    // ?static=1 跳过开机动画（截图/彩排用）
    if (location.search.includes("static=1")) {
      const root = document.getElementById("console-root");
      const boot = document.getElementById("boot-screen");
      if (boot) boot.style.display = "none";
      if (root) root.style.opacity = "1";
    } else {
      playBoot(() => { document.getElementById("console-root").style.opacity = "1"; });
    }
    state.config = await App.fetchConfig();
    $("#version").textContent = state.config.version;
    const portEl = $("#cmd-port");
    if (portEl) portEl.textContent = state.config.port;
    syslog([state.config.event.series, state.config.event.college, "展位指挥台就绪"].filter(Boolean).join(" · "), "hl");
    setModeBadge(state.config.mode);
    buildIpSelect();
    renderQr();
    bindEvents();
    $("#syslog-clear").onclick = () => { document.getElementById("syslog-body").innerHTML = ""; };
    if (!location.search.includes("static=1")) {
      refreshMonitor();
      setInterval(refreshMonitor, 2000);
    }
    startHudStream();
    drawGauge(0, 200);
    syslog("SYSTEM BOOT · shuiyun-os online", "hl");
    syslog("style engine × 21 · bank ready", "");
    await loadRecent();
    // 启动时带出最近一次生图异常（如额度受限），让操作员一眼看到
    try {
      const h = await (await fetch("/api/health")).json();
      if (h.image_note) {
        $("#foot-health").innerHTML = "<b style='color:#ffd54a'>底图提示：</b>" + h.image_note;
      }
    } catch (e) { /* 忽略 */ }
    // 截图/预览时用 ?static=1 跳过长连接
    if (!location.search.includes("static=1")) {
      connectSse();
      setInterval(refreshStats, 15000);
      setInterval(() => {
        const el = document.getElementById("hud-clock");
        if (el) el.textContent = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      }, 1000);
    }
    refreshStats();
    // 渲染缩略图（feed 中暂无图片的兜底——直接由卡 png 提供；此处无需预览）
  }

  function setModeBadge(mode, ok, detail) {
    const badge = $("#mode-badge");
    badge.classList.remove("mock", "online", "bad");
    if (mode === "mock") {
      badge.classList.add("mock");
      badge.textContent = "演示模式 · 未接 API";
    } else {
      badge.classList.add(ok === false ? "bad" : "online");
      badge.textContent = ok === false ? "接口异常" : "在线模式";
    }
    if (detail) {
      $("#foot-health").innerHTML = "<b>自检：</b>" + detail;
    }
  }

  function buildIpSelect() {
    const sel = $("#ip-select");
    sel.innerHTML = "";
    // 云服务器部署时公网地址排第一，观众扫码直进公网
    const pub = (state.config.publicAddr || "").trim();
    if (pub) {
      const opt = document.createElement("option");
      opt.value = pub;
      opt.textContent = "公网 " + pub;
      sel.appendChild(opt);
    }
    state.config.ips.forEach(ip => {
      const opt = document.createElement("option");
      opt.value = ip + ":" + state.config.port;
      opt.textContent = ip + " :" + state.config.port;
      sel.appendChild(opt);
    });
  }

  function renderQr() {
    const host = $("#ip-select").value
      || ((state.config.publicAddr || "").trim())
      || ((state.config.ips[0] || "192.168.137.1") + ":" + state.config.port);
    const url = "http://" + host + "/m";
    const canvas = $("#qr-canvas");
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    try {
      const qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const cell = Math.floor((canvas.width - 40) / count);
      const offset = (canvas.width - cell * count) / 2;
      ctx.fillStyle = "#f4f9ff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#0a1e30";
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
          }
        }
      }
      $("#wifi-name").textContent = url;
    } catch (e) {
      App.toast("二维码生成失败：" + e.message);
    }
  }

  function bindEvents() {
    $("#ip-select").onchange = renderQr;
    $("#btn-regen-qr").onclick = renderQr;
    $("#btn-open-mobile").onclick = () => window.open("/m", "_blank");
    $("#btn-open-mobile2").onclick = () => window.open("/m", "_blank");
    $("#btn-open-wall").onclick = () => window.open("/wall", "_blank", "width=1280,height=800");
    $("#btn-health").onclick = testHealth;
  }

  async function testHealth() {
    $("#btn-health").disabled = true;
    try {
      const resp = await fetch("/api/health/test", { method: "POST" });
      const data = await resp.json();
      setModeBadge(data.health.mode, data.health.ok, data.health.detail + " · " + new Date().toLocaleTimeString());
      App.toast(data.health.ok ? "接口正常" : "接口异常：" + data.health.detail);
    } catch (e) {
      App.toast("自检请求失败");
    } finally {
      $("#btn-health").disabled = false;
    }
  }

  async function loadRecent() {
    const resp = await fetch("/api/works?limit=40");
    const data = await resp.json();
    data.works.forEach(work => state.works.set(work.id, work));
    renderFeed();
    $("#feed-count").textContent = "共 " + data.total + " 首";
  }

  function connectSse() {
    state.evtSource = new EventSource("/api/events");
    state.evtSource.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === "poem_line") {
        // AI 现场写诗直播：标题/逐句/题跋
        const tag = msg.kind === "title" ? "题" : msg.kind === "comment" ? "跋" : "句";
        syslog("✎ " + tag + " · " + msg.text, msg.kind === "line" ? "" : "hl");
      } else if (msg.type === "poem_reset") {
        syslog("↻ 藏头未中，AI 重新落笔…", "mg");
      } else if (msg.type === "work_created") {
        state.works.set(msg.work.id, msg.work);
        renderFeed();
        syslog("poem #" + String(msg.work.serial).padStart(3, "0") + " composed · " + msg.work.keyword, "mg");
      } else if (msg.type === "card_ready") {
        state.works.set(msg.work.id, msg.work);
        renderFeed();
        syslog("card #" + String(msg.work.serial).padStart(3, "0") + " ready", "hl");
      }
      refreshStats();
    };
    state.evtSource.onerror = () => {
      // EventSource 自动重连
    };
  }

  async function refreshStats() {
    try {
      const resp = await fetch("/api/stats");
      const data = await resp.json();
      countUp(document.getElementById("stat-total"), data.total);
      countUp(document.getElementById("mon-total"), data.total);
      const chips = data.keywords.slice(0, 6).map(k => k.keyword + "×" + k.count).join("　");
      $("#foot-hot").innerHTML = chips
        ? "热词：<span class='stat-num'>" + chips + "</span>" : "";
      renderHotwords(data.keywords);
      drawGauge(data.total, 200);
    } catch (e) { /* 忽略 */ }
  }

  /* 右栏：实时热词云（字号按热度、五色循环） + 最热一词 */
  const HW_COLORS = ["#00e5ff", "#ff2ec4", "#ffc94a", "#63e6a5", "#9a8cff"];
  function renderHotwords(keywords) {
    const cloud = document.getElementById("hotword-cloud");
    const top = document.getElementById("hotword-top");
    if (!cloud) return;
    if (!keywords.length) {
      cloud.innerHTML = '<div class="hw-empty">等待第一位诗人的关键词…</div>';
      if (top) top.innerHTML = "今日最热：<b>——</b>";
      return;
    }
    const max = keywords[0].count || 1;
    const min = keywords[keywords.length - 1].count || 1;
    cloud.innerHTML = "";
    keywords.slice(0, 24).forEach((k, i) => {
      // 热度映射字号 14–34px
      const t = max === min ? 0.5 : (k.count - min) / (max - min);
      const span = document.createElement("span");
      span.className = "hw";
      span.style.fontSize = Math.round(14 + t * 20) + "px";
      span.style.color = HW_COLORS[i % HW_COLORS.length];
      span.textContent = k.keyword;
      const cnt = document.createElement("i");
      cnt.textContent = "×" + k.count;
      span.appendChild(cnt);
      cloud.appendChild(span);
    });
    if (top) top.innerHTML = "今日最热：<b>" + keywords[0].keyword + "</b> · " + keywords[0].count + " 次";
  }

  function renderFeed() {
    const feed = $("#feed");
    const all = [...state.works.values()].sort((a, b) => b.serial - a.serial);
    // 有卡片的优先铺满，待装帧的最多显示两个，避免占满整屏
    const works = all.filter(w => w.card_url).slice(0, 10)
      .concat(all.filter(w => !w.card_url).slice(0, 2));
    if (!works.length) return;
    $("#feed-empty") && ($("#feed-empty").style.display = "none");
    feed.querySelectorAll(".feed-item").forEach(el => el.remove());
    works.forEach(work => {
      const item = document.createElement("div");
      item.className = "feed-item";
      const src = work.thumb_url || work.card_url;
      if (src) {
        const img = document.createElement("img");
        img.src = src;
        item.appendChild(img);
        const meta = document.createElement("div");
        meta.className = "meta";
        const modeTag = work.mode === "qiuqian" ? " · 签" : work.mode === "duet" ? " · 合" : "";
        meta.innerHTML = '<span class="kw">' + (work.keyword || "求签") + (work.name ? "·赠" + work.name : "") + modeTag + '</span><span class="serial">#' + String(work.serial).padStart(3, "0") + " " + styleName(work.style) + '</span>';
        item.appendChild(meta);
        item.onclick = () => App.toast('#' + String(work.serial).padStart(3, '0') + ' · ' + (work.keyword || '求签'));
      } else {
        item.classList.add("pending");
        const label = document.createElement("div");
        label.textContent = "#" + String(work.serial).padStart(3, "0") + " 待装帧";
        item.appendChild(label);
        const btn = document.createElement("button");
        btn.className = "btn ghost small";
        btn.style.marginTop = "10px";
        btn.textContent = "本机补渲染";
        btn.onclick = (evt) => { evt.stopPropagation(); localRender(work); };
        item.appendChild(btn);
      }
      feed.appendChild(item);
    });
    $("#feed-count").textContent = "共 " + state.works.size + " 首";
  }

  function styleName(styleId) {
    const style = state.config.styles.find(s => s.id === styleId);
    return style ? style.name : styleId;
  }

  /* 观众手机没把卡片传上来时，操作台自己画一张再回传（保证作品页有图） */
  async function localRender(work) {
    App.toast("正在本机补渲染 #" + String(work.serial).padStart(3, "0") + " …");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = CardRenderer.W;
      canvas.height = CardRenderer.H;
      await CardRenderer.render(canvas, work, work.style, {
        qrUrl: location.origin + "/p/" + String(work.serial || 0),
      });
      const blob = await new Promise(r => canvas.toBlob(r, "image/png", 0.92));
      const resp = await fetch("/api/upload-card/" + work.id, {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: blob,
      });
      const data = await resp.json();
      if (data.ok) {
        work.card_url = data.card_url;
        state.works.set(work.id, work);
        renderFeed();
        App.toast("补渲染完成，已同步到作品墙");
      } else {
        App.toast("补渲染失败：" + (data.error || "未知原因"));
      }
    } catch (e) {
      App.toast("补渲染异常：" + e.message);
    }
  }

  init();
})();
