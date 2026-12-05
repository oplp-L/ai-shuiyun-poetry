/* 观众端逻辑：五屏状态机 → 生成 → 渲染 → 保存上传 */
window.addEventListener("error", function (e) {
  // 诊断：把 JS 错误写进标题（headless dump-dom 可读）
  document.title = "ERR:" + (e.message || "?") + " @" + (e.filename || "").split("/").pop() + ":" + (e.lineno || "?");
});
(function () {
  "use strict";

  const state = {
    config: null,
    keyword: "",
    keyword2: "",
    name: "",
    name2: "",
    wish: "",
    style: null,
    mode: "poem",       // poem | qiuqian | duet
    work: null,
    taskId: null,
    pollTimer: null,
    // 流式写诗的现场状态
    liveTitle: "",
    liveLines: [],
    liveComment: "",
    liveSlotIdx: 0,
    // 结果页：当前展示面 front | back
    face: "front",
  };

  const $ = (sel) => document.querySelector(sel);
  const screens = ["intro", "input", "style", "gen", "result", "drift"];

  // 吸引页：打字机副标题（按时段问好）+ 诗句轮播
  function greeting() {
    const h = new Date().getHours();
    if (h >= 5 && h < 11) return "晨光正好，适合写一句诗";
    if (h >= 11 && h < 14) return "午后慵懒，让 AI 替你告白";
    if (h >= 14 && h < 18) return "黄昏将至，把心事写成诗";
    if (h >= 18 && h < 23) return "夜色温柔，你的名字值得一首诗";
    return "夜深了，还有一首诗为你留着灯";
  }
  const TYPE_LINES = [greeting(), "把青春，编译成水", "0 与 1 之间，藏着一条江", "写下一个词，让 AI 替你告白"];
  const VERSE_LINES = ["一江春水向东流", "青春恰似春江水", "掬水月在手，弄花香满衣", "少年自有凌云志", "星河倒挂入江流", "击水三千意气扬"];
  function startIntroFx() {
    const typeEl = $("#intro-typing");
    const verseEl = $("#intro-verse");
    if (!typeEl || typeEl.dataset.started) return;
    typeEl.dataset.started = "1";
    let li = 0;
    (function typeLoop() {
      if (!typeEl.isConnected) return;
      const text = TYPE_LINES[li % TYPE_LINES.length];
      let ci = 0;
      const t = setInterval(() => {
        typeEl.textContent = text.slice(0, ++ci);
        if (ci >= text.length) {
          clearInterval(t);
          setTimeout(() => {
            const del = setInterval(() => {
              typeEl.textContent = text.slice(0, --ci);
              if (ci <= 0) { clearInterval(del); li += 1; setTimeout(typeLoop, 350); }
            }, 55);
          }, 1500);
        }
      }, 110);
    })();
    let vi = 0;
    setInterval(() => {
      if (!$("#screen-intro").classList.contains("active")) return;
      verseEl.classList.add("fade");
      setTimeout(() => {
        vi = (vi + 1) % VERSE_LINES.length;
        verseEl.textContent = VERSE_LINES[vi];
        verseEl.classList.remove("fade");
      }, 550);
    }, 4200);
  }

  function show(name) {
    screens.forEach(s => {
      $("#screen-" + s).classList.toggle("active", s === name);
    });
    window.scrollTo(0, 0);
  }

  // ---------- 初始化 ----------
  async function init() {
    App.startWaveBg($("#wavebg"));
    state.config = await App.fetchConfig();
    // 首页徽标：学院 · 活动名（config.json 的 event 里配置；都没填则显示标题）
    const badge = $("#intro-badge");
    if (badge) {
      const ev = state.config.event || {};
      const parts = [ev.college, ev.series].filter(Boolean);
      badge.textContent = "▚ " + (parts.length ? parts.join(" · ") : (ev.title || "AI 水韵诗笺")) + " ▞";
    }
    // 风格数动态中文（不再写死）
    const CN_NUM = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十",
      "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十", "二十一", "二十二"];
    const sub = $("#style-sub");
    if (sub) {
      const n = state.config.styles.length;
      sub.textContent = "同一种诗意，" + (CN_NUM[n] || n) + "种气质";
    }
    buildStyleGrid();
    bindEvents();
    loadHotwords();
    initMuteBtn();
  }

  // 输入页热词 chips：此刻大家都在写（点击直接填入）
  async function loadHotwords() {
    const box = $("#hotwords");
    if (!box) return;
    try {
      const resp = await fetch("/api/stats");
      const data = await resp.json();
      const kws = (data.keywords || []).slice(0, 6);
      if (!kws.length) return;
      kws.forEach(k => {
        const chip = document.createElement("button");
        chip.className = "hw-chip";
        chip.innerHTML = k.keyword + " <b>×" + k.count + "</b>";
        chip.onclick = () => {
          const input = $("#input-keyword");
          if (input) {
            input.value = k.keyword;
            state.keyword = k.keyword;
            App.chime("tap");
          }
        };
        box.appendChild(chip);
      });
    } catch (e) { /* 词云拉不到就安静降级 */ }
  }

  // 静音钮：沿用 localStorage 记忆
  function initMuteBtn() {
    const btn = $("#btn-mute");
    if (!btn) return;
    const sync = () => btn.classList.toggle("off", App.muted());
    sync();
    btn.onclick = () => {
      const on = App.toggleMute();
      sync();
      if (on) App.chime("tap");
    };
  }

  function buildStyleGrid() {
    const grid = $("#style-grid");
    const scrollY = window.scrollY;
    const pending = [];
    grid.innerHTML = "";
    state.config.styles.forEach(style => {
      const item = document.createElement("button");
      item.className = "style-item";
      item.dataset.style = style.id;
      const canvas = document.createElement("canvas");
      canvas.width = 960; canvas.height = 640;
      item.appendChild(canvas);
      const label = document.createElement("div");
      label.className = "style-label";
      label.innerHTML = '<div class="style-name">' + style.name + '</div><div class="style-en">' + style.en + '</div>';
      item.appendChild(label);
      if (state.style === style.id) item.classList.add("active");
      item.onclick = () => {
        state.style = style.id;
        grid.querySelectorAll(".style-item").forEach(el => el.classList.remove("active"));
        item.classList.add("active");
        $("#btn-create").disabled = false;
      };
      grid.appendChild(item);

      // 用固定示例渲染预览（演示样诗）
      const sample = {
        id: "sample",
        serial: 1,
        keyword: style.id === "terminal" ? "青春" : "水韵",
        name: "",
        poem: {
          title: "观澜",
          lines: ["一江春水向东", "两岸风烟入眼中", "少年心事如潮涌", "不肯低头过乱峰"],
          comment: "// 以“水韵”为题，赠予今晚的观澜人",
        },
        counter_text: "你是今日第 1 位诗人",
        commit_label: state.config.event.commitLabel,
        date: state.config.event.date,
      };
      pending.push(CardRenderer.render(canvas, sample, style.id, { mini: true, noImage: true, fontBudgetMs: 1500 }));
    });
    window.scrollTo(0, scrollY);
    // 云端窄带：字体没赶上预算就先用系统字体出预览，字体到齐后整体重画一次（选中项不丢）
    Promise.all(pending).then(results => {
      if (results.every(r => r.fonts)) return;
      document.fonts.ready.then(() => {
        state.gridRedraws = (state.gridRedraws || 0) + 1;
        if (state.gridRedraws <= 2) buildStyleGrid();
      });
    });
  }

  // 回车键推进：电脑演示/彩排时可直接按回车走流程
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const cur = document.querySelector(".screen.active");
    if (!cur) return;
    const id = cur.id.replace("screen-", "");
    if (id === "intro") { $("#btn-start").click(); }
    else if (id === "input") { $("#btn-go-style").click(); }
    else if (id === "style" && state.style) { $("#btn-create").click(); }
    else if (id === "result") { /* 结果屏回车不动作，避免误触 */ }
  });

  function bindEvents() {
    startIntroFx();
    $("#btn-start").onclick = () => show("input");
    // 吸引页直接摇签：随机风格 + 求签模式
    $("#btn-start-qiuqian").onclick = () => {
      state.mode = "qiuqian";
      state.style = pickRandomStyle();
      startCreate();
    };
    // 单人 / 双人模式切换
    document.querySelectorAll(".mode-toggle").forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll(".mode-toggle").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const duet = btn.dataset.mode === "duet";
        state.mode = btn.dataset.mode;
        $("#field-keyword2").style.display = duet ? "block" : "none";
        $("#field-name2").style.display = duet ? "block" : "none";
      };
    });
    $("#input-keyword").oninput = (e) => { state.keyword = e.target.value.trim(); };
    $("#input-keyword2").oninput = (e) => { state.keyword2 = e.target.value.trim(); };
    $("#input-wish").oninput = (e) => { state.wish = e.target.value.trim(); };
    $("#input-name").oninput = (e) => { state.name = e.target.value.trim(); };
    $("#input-name2").oninput = (e) => { state.name2 = e.target.value.trim(); };
    $("#btn-go-style").onclick = () => {
      if (!state.keyword && !state.keyword2) { App.toast("先写下一个词"); return; }
      if (state.keyword2 && !state.keyword) { App.toast("第二个人填了词，第一个也要填哦"); return; }
      if (state.keyword2) state.mode = "duet";
      show("style");
    };
    $("#btn-create").onclick = () => {
      if (!state.style) { App.toast("先挑一张喜欢的"); return; }
      startCreate();
    };
    $("#btn-save").onclick = saveCard;
    $("#btn-drift").onclick = driftBottle;
    $("#btn-drift-keep").onclick = keepDrift;
    $("#btn-drift-back").onclick = () => show("result");
    // 翻面：明信片背面
    $("#btn-flip").onclick = () => {
      const inner = $("#flip-inner");
      state.face = state.face === "front" ? "back" : "front";
      inner.classList.toggle("flipped", state.face === "back");
      $("#btn-save").textContent = state.face === "back" ? "保存背面" : "保存这张面";
      $("#btn-flip").textContent = state.face === "back" ? "看正面 · 诗笺" : "看背面 · 明信片";
      App.chime("flip");
      App.vibrate(12);
    };
    // 复制这首诗的分享链接（作品页）
    $("#btn-copy-link").onclick = async () => {
      const url = location.origin + "/p/" + String((state.work && state.work.serial) || 0);
      try {
        await navigator.clipboard.writeText(url);
        App.toast("链接已复制，发给朋友就能看这首诗");
      } catch (e) {
        // 微信内置浏览器可能不给剪贴板权限
        const ta = document.createElement("textarea");
        ta.value = url;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); App.toast("链接已复制"); }
        catch (err) { App.toast("复制失败，链接：" + url); }
        ta.remove();
      }
      App.chime("tap");
    };
    $("#btn-restart").onclick = () => {
      state.work = null; state.taskId = null;
      state.keyword = ""; state.keyword2 = ""; state.name = ""; state.name2 = "";
      state.style = null; state.mode = "poem"; state.wish = "";
      $("#input-keyword").value = ""; $("#input-keyword2").value = "";
      $("#input-name").value = ""; $("#input-name2").value = "";
      $("#input-wish").value = "";

      document.querySelectorAll(".style-item").forEach(c => c.classList.remove("active"));
      document.querySelectorAll(".mode-toggle").forEach(b =>
        b.classList.toggle("active", b.dataset.mode === "poem"));
      $("#field-keyword2").style.display = "none";
      $("#field-name2").style.display = "none";
      $("#btn-create").disabled = true;
      show("intro");
    };
    // 长按画布存图由浏览器处理（canvas 长按不能直接存）——改成点击画布也触发保存
    $("#card-canvas").onclick = saveCard;
  }

  // ---------- 生成 ----------
  function resetGenUi() {
    state.liveTitle = "";
    state.liveLines = [];
    state.liveComment = "";
    state.liveSlotIdx = 0;
    const titleEl = $("#slot-title");
    if (titleEl) titleEl.textContent = "";
    document.querySelectorAll("#verse-slots .slot").forEach(el => {
      el.classList.remove("filled");
      el.classList.add("pending");
      el.querySelector(".slot-text").textContent = "";
    });
    const c = $("#slot-comment");
    if (c) c.textContent = "";
  }

  function setStage(icon, text) {
    const iconEl = $("#stage-icon");
    const textEl = $("#stage-text");
    if (iconEl && iconEl.textContent !== icon) {
      iconEl.textContent = icon;
      iconEl.classList.remove("pop");
      void iconEl.offsetWidth; // 重启动画
      iconEl.classList.add("pop");
    }
    if (textEl) textEl.textContent = text;
  }

  function fillSlot(index, text) {
    const slot = document.querySelector('#verse-slots .slot[data-i="' + index + '"]');
    if (!slot) return;
    slot.classList.remove("pending");
    slot.classList.add("filled");
    const span = slot.querySelector(".slot-text");
    span.textContent = text;
    App.chime("line", index);
    App.vibrate(10);
  }

  async function startCreate() {
    show("gen");
    resetGenUi();
    state.lastStage = -1;
    setStage("墨",
      state.mode === "qiuqian" ? "正在为你摇出一支签…"
      : state.mode === "duet" ? "两条水流正在交汇…"
      : "正在研墨…");
    $("#gen-status").textContent = "";

    let payload;
    if (state.mode === "duet") {
      payload = {
        keyword: (state.keyword + " " + state.keyword2).trim(),
        name: ((state.name || "") + " " + (state.name2 || "")).trim(),
        style: state.style || "moyun",
        mode: "duet",
        wish: state.wish,
      };
    } else if (state.mode === "qiuqian") {
      payload = { keyword: "", name: "", style: state.style || pickRandomStyle(), mode: "qiuqian" };
    } else {
      payload = {
        keyword: state.keyword, name: state.name, style: state.style || "moyun", mode: "poem",
        wish: state.wish,
      };
    }

    let resp;
    try {
      resp = await fetch("/api/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      App.toast("连不上服务，请靠近操作台");
      show("input");
      return;
    }
    const data = await resp.json();
    if (!data.ok) {
      App.toast(data.error || "生成失败，请重试");
      show("input");
      return;
    }
    state.taskId = data.id;
    state.params = { keyword: payload.keyword, name: payload.name, mode: state.mode };
    pollTask();
  }

  function pickRandomStyle() {
    const styles = state.config.styles.map(s => s.id);
    return styles[Math.floor(Math.random() * styles.length)];
  }

  // 服务器推来的新诗句 → 填进对应槽位（支持乱序/重置）
  function syncLive(data) {
    const lines = data.lines || [];
    // 藏头重试时服务器会清空 lines → 本地槽位同步重置
    if (!lines.length && state.liveSlotIdx > 0 && data.status !== "done") {
      resetGenUi();
    }
    if (data.title && data.title !== state.liveTitle) {
      state.liveTitle = data.title;
      const titleEl = $("#slot-title");
      if (titleEl) titleEl.textContent = "《" + data.title + "》";
      App.chime("tap");
    }
    while (state.liveSlotIdx < lines.length && state.liveSlotIdx < 4) {
      const text = lines[state.liveSlotIdx];
      if (text && text !== (state.liveLines[state.liveSlotIdx] || "")) {
        fillSlot(state.liveSlotIdx, text);
      }
      state.liveLines[state.liveSlotIdx] = text;
      state.liveSlotIdx += 1;
    }
    if (data.comment && data.comment !== state.liveComment) {
      state.liveComment = data.comment;
      const c = $("#slot-comment");
      if (c) c.textContent = data.comment;
    }
  }

  async function pollTask() {
    clearTimeout(state.pollTimer);
    try {
      const resp = await fetch("/api/task/" + state.taskId);
      const data = await resp.json();
      if (!data.ok) throw new Error(data.error);
      if (data.status === "failed") throw new Error(data.error || "生成失败");
      // 流式诗句逐句上屏
      syncLive(data);
      // 阶段感知文案
      if (data.stage_no !== state.lastStage) {
        state.lastStage = data.stage_no;
        if (data.stage_no === 0) {
          setStage("墨", "排队中，前面还有 " + (data.queue_pos || 1) + " 位诗人…");
        } else if (data.stage_no === 1) {
          setStage("笔", "AI 正在落笔，一字一句都是新的…");
        } else if (data.stage_no === 2) {
          setStage("画", "诗成！正在为它画一幅底图…");
        } else if (data.stage_no === 3) {
          setStage("印", "钤印、落款、装帧…");
        }
        const statusEl = $("#gen-status");
        if (statusEl && data.stage_no === 1) statusEl.textContent = "$ shuiyun --poem live";
        if (statusEl && data.stage_no === 2) statusEl.textContent = "$ seedream painting…";
        if (statusEl && data.stage_no === 3) statusEl.textContent = "$ framing…";
      }
      if (data.status === "done") {
        state.work = data.result;
        await renderResult();
        return;
      }
      state.pollTimer = setTimeout(pollTask, 800);
    } catch (e) {
      App.toast("生成中断：" + e.message + "，请重试");
      show("input");
    }
  }

  // 云端窄带下，字体 / AI 底图最多各等这么久；超时先用系统字体 / 代码底图出卡，到齐后重画
  const FONT_BUDGET = 2500, IMAGE_BUDGET = 6000;

  async function renderResult() {
    $("#stage-text") && ($("#stage-text").textContent = "装帧完成，正在展开诗笺…");
    state.face = "front";
    $("#flip-inner").classList.remove("flipped");
    $("#btn-save").textContent = "保存这张面";
    $("#btn-flip").textContent = "看背面 · 明信片";
    const canvas = $("#card-canvas");
    const work = state.work;
    const status = await CardRenderer.render(canvas, work, work.style, {
      qrUrl: shareUrlFor(work), fontBudgetMs: FONT_BUDGET, imageBudgetMs: IMAGE_BUDGET,
    });
    // 用 <img> 展示：手机长按即可保存（canvas 长按无法保存）
    const dataUrl = canvas.toDataURL("image/png");
    const img = $("#card-img");
    img.src = dataUrl;
    img.hidden = false;
    // 背面（明信片背）异步渲染
    renderBackFace();
    // 先传轻量展示图（作品墙/作品页用），再传 PNG 原图；都不阻塞本机展示
    const thumb = uploadThumb(canvas, work);
    uploadCard(dataUrl, work, thumb);
    const modeNote = work.mode === "qiuqian" ? " · 求签签文已盖章"
      : work.mode === "duet" ? " · 缘分诗已合写"
      : "";
    const note = (work.bg_mode === "ai"
      ? "#" + String(work.serial).padStart(3, "0") + " · 底图为 AI 现场绘制" + modeNote
      : "#" + String(work.serial).padStart(3, "0") + modeNote);
    $("#result-note").textContent = note;
    show("result");
    App.chime("card");
    App.vibrate([30, 60, 30]);
    if (!status.fonts || !status.image) redrawWhenReady(work);
  }

  function shareUrlFor(work) {
    return location.origin + "/p/" + String(work.serial || 0);
  }

  // 第一遍是用系统字体或代码底图出的：等资源到齐后重画，并覆盖上传到作品墙
  async function redrawWhenReady(work) {
    const seq = (state.redrawSeq = (state.redrawSeq || 0) + 1);
    try {
      await document.fonts.ready;
      await new Promise(resolve => setTimeout(resolve, 300));
      if (state.work !== work || seq !== state.redrawSeq) return;
      const canvas = $("#card-canvas");
      await CardRenderer.render(canvas, work, work.style, { qrUrl: shareUrlFor(work) });
      if (state.work !== work || seq !== state.redrawSeq) return;
      const dataUrl = canvas.toDataURL("image/png");
      $("#card-img").src = dataUrl;
      const thumb = uploadThumb(canvas, work);
      uploadCard(dataUrl, work, thumb);
      renderBackFace();
    } catch (e) { /* 重画失败就保留第一遍的卡 */ }
  }

  // 明信片背面：邮票 + 邮戳 + 寄语区
  async function renderBackFace() {
    try {
      const work = state.work;
      const backCanvas = document.createElement("canvas");
      backCanvas.width = CardRenderer.W;
      backCanvas.height = CardRenderer.H;
      const status = await CardRenderer.renderBack(backCanvas, work, work.style, { fontBudgetMs: FONT_BUDGET });
      if (state.work !== work) return;
      $("#card-img-back").src = backCanvas.toDataURL("image/png");
      if (!status.fonts) {
        await document.fonts.ready;
        if (state.work !== work) return;
        await CardRenderer.renderBack(backCanvas, work, work.style, {});
        $("#card-img-back").src = backCanvas.toDataURL("image/png");
      }
    } catch (e) {
      // 背面渲染失败不影响正面
    }
  }

  // ---------- 漂流瓶 ----------
  async function driftBottle() {
    App.toast("从江里捞起一只瓶子…");
    try {
      const resp = await fetch("/api/drift?exclude=" + (state.work ? state.work.id : ""));
      const data = await resp.json();
      if (!data.ok || !data.work) {
        App.toast("瓶里还没有别人的诗——先把你的投进去吧");
        return;
      }
      const work = data.work;
      $("#drift-poem").textContent =
        "《" + (work.poem.title || "水韵") + "》 " + (work.poem.lines || []).join("  ");
      const img = $("#drift-img");
      const canvas = $("#drift-canvas");
      if (work.thumb_url || work.card_url) {
        img.src = work.thumb_url || work.card_url;
        img.hidden = false;
      } else {
        await CardRenderer.render(canvas, work, work.style, {});
        img.src = canvas.toDataURL("image/png");
        img.hidden = false;
      }
      state.driftWork = work;
      show("drift");
    } catch (e) {
      App.toast("漂流瓶打不开：" + e.message);
    }
  }

  function keepDrift() {
    const work = state.driftWork;
    const img = $("#drift-img");
    if (work && img.src && !img.hidden) {
      try {
        const link = document.createElement("a");
        const ext = work.card_url ? "png" : "jpg";
        link.download = "水韵漂流-" + String(work.serial).padStart(3, "0") + "." + ext;
        link.href = img.src;
        document.body.appendChild(link);
        link.click();
        link.remove();
        App.toast("已收下这首诗");
      } catch (e) {
        App.toast("长按图片即可保存这首诗");
      }
    } else {
      App.toast("这首还在装帧中，先记住它的句子吧");
    }
    show("result");
  }

  async function uploadCard(dataUrl, work, thumbPromise) {
    // 等展示小图先落地，作品墙收到 card_ready 时就有轻量图可显示
    if (thumbPromise) { try { await thumbPromise; } catch (e) { /* 小图失败不影响原图 */ } }
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const resp = await fetch("/api/upload-card/" + work.id, {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: blob,
      });
      const data = await resp.json();
      if (data.ok) {
        work.card_url = data.card_url;
      }
    } catch (e) {
      console.warn("卡片上传失败", e);
    }
  }

  // 展示用轻量副本：1280 宽 JPEG（约 100–250 KB）。作品墙 / 作品页 / 操作台用它显示，
  // PNG 原图只用于保存和存档——云端带宽只有 3 Mbps，大屏不能再拉 2 MB 一张的原图。
  async function uploadThumb(canvas, work) {
    try {
      const thumb = document.createElement("canvas");
      thumb.width = 1280;
      thumb.height = Math.round(1280 * canvas.height / canvas.width);
      thumb.getContext("2d").drawImage(canvas, 0, 0, thumb.width, thumb.height);
      const blob = await (await fetch(thumb.toDataURL("image/jpeg", 0.86))).blob();
      const resp = await fetch("/api/upload-thumb/" + work.id, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: blob,
      });
      const data = await resp.json();
      if (data.ok) work.thumb_url = data.thumb_url;
      return data;
    } catch (e) {
      console.warn("展示小图上传失败", e);
      return null;
    }
  }

  function saveCard() {
    const img = state.face === "back" ? $("#card-img-back") : $("#card-img");
    if (!img || !img.src) { App.toast("诗笺还没生成好"); return; }
    try {
      const link = document.createElement("a");
      link.download = "水韵诗笺-" + String(state.work.serial).padStart(3, "0")
        + (state.face === "back" ? "-背面" : "") + ".png";
      link.href = img.src;
      document.body.appendChild(link);
      link.click();
      link.remove();
      App.toast("已开始保存；若未保存，长按图片选“存到相册”");
    } catch (e) {
      App.toast("请长按图片，选“保存图片 / 存储到照片”");
    }
  }

  init();

  // 演示/彩排参数：?autofill=1&keyword=青春&name=文心 自动填充并跳到输入页；
  // 加 &style=galaxy 直达风格选择（已选中）；加 &flow=1 自动生成到出卡。
  (function demoParams() {
    const q = new URLSearchParams(location.search);
    if (!q.get("autofill")) return;
    const waitInit = setInterval(() => {
      if (!window.APP_CONFIG || document.querySelectorAll(".style-item").length < 6) return;
      clearInterval(waitInit);
      state.keyword = q.get("keyword") || "";
      state.name = q.get("name") || "";
      state.style = q.get("style") || null;
      $("#input-keyword").value = state.keyword;
      $("#input-name").value = state.name;
      show("input");
      if (state.style) {
        show("style");
        const item = document.querySelector('.style-item[data-style="' + state.style + '"]');
        if (item) item.classList.add("active");
        $("#btn-create").disabled = false;
      }
      if (q.get("flow")) startCreate();
      // 直接展示已有作品（演示/测试用）：?showWork=<作品id>
      const wid = q.get("showWork");
      if (wid) {
        fetch("/api/works?limit=100").then(r => r.json()).then(d => {
          const w = (d.works || []).find(x => x.id === wid);
          if (!w) { App.toast("演示作品不存在"); return; }
          state.work = w;
          state.taskId = w.id;
          state.keyword = w.keyword || "";
          renderResult();
        });
      }
    }, 150);
  })();
})();
