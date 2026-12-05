/* 作品墙逻辑：待客态轮播 + 新作展示 + 底部胶片带 */
(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const state = {
    config: null,
    works: [],          // 按 serial 倒序
    shownSerial: 0,
    backTimer: null,
    clockTimer: null,
    evtSource: null,
  };

  const IDLE_ROTATE = 26000;   // 新卡展示多久后回待客态
  const ROTATE_POEMS = [       // 待客态轮播的院藏诗句
    { title: "观澜", lines: "一江春水向东\n两岸风烟入眼中\n少年心事如潮涌\n不肯低头过乱峰" },
    { title: "致青春", lines: "青春恰似春江水\n奔涌何曾问东西\n撞碎礁石成浪花\n转身依旧到海去" },
    { title: "望月", lines: "掬水月在手中央\n弄花香满旧衣裳\n今宵共此一轮满\n照过江湖照讲堂" },
    { title: "击水", lines: "击水三千意气扬\n中流何惧浪头长\n少年自有凌云志\n敢向沧溟试锋芒" },
  ];

  // 实时词云：按热度给字号，无重叠摆放，缓缓浮动
  const cloud = {
    canvas: null, words: [], t: 0, timer: null,
    COLORS: ["#8fd8ff", "#a89bff", "#7fe6c8", "#ffd54a", "#f2f8fc", "#ff9e9e"],
    VERSES: ["一江春水向东流", "青春恰似春江水", "掬水月在手", "少年自有凌云志", "星河倒挂入江流", "击水三千意气扬"],
    layout(keywords) {
      const rand = mulberry32(hashString(JSON.stringify(keywords)));
      const placed = [];
      this.words = keywords.slice(0, 14).map((kw, i) => {
        const size = Math.round(26 + Math.min(kw.count, 8) * 7 + rand() * 8);
        const width = kw.keyword.length * size + size * 0.8;
        const height = size * 1.4;
        let x = 0, y = 0, ok = false;
        for (let tries = 0; tries < 60 && !ok; tries++) {
          x = 40 + rand() * (this.canvas.width - width - 80);
          y = 30 + rand() * (this.canvas.height - height - 50);
          ok = placed.every(p =>
            x + width < p.x || p.x + p.w < x || y + height < p.y || p.y + p.h < y);
        }
        placed.push({ x, y, w: width, h: height });
        return {
          text: kw.keyword, size, x, y: y + height * 0.8,
          color: this.COLORS[i % this.COLORS.length],
          alpha: 0.55 + Math.min(kw.count, 6) * 0.06,
          bob: rand() * Math.PI * 2,
        };
      });
    },
    draw() {
      const ctx = this.canvas.getContext("2d");
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.t += 0.012;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      this.words.forEach(word => {
        ctx.save();
        ctx.font = word.size + 'px "LXGW WenKai", "Noto Serif SC", serif';
        ctx.globalAlpha = word.alpha;
        ctx.fillStyle = word.color;
        const dy = Math.sin(this.t + word.bob) * 4;
        ctx.shadowColor = "rgba(79,159,196,.35)";
        ctx.shadowBlur = 12;
        ctx.fillText(word.text, word.x, word.y + dy);
        ctx.restore();
      });
      requestAnimationFrame(() => this.draw());
    },
    async refresh() {
      try {
        const resp = await fetch("/api/stats");
        const data = await resp.json();
        const kws = data.keywords || [];
        if (kws.length) {
          this.layout(kws);
        } else {
          // 还没人写词时，轮播一句院藏诗
          this.words = [{
            text: this.VERSES[Math.floor(Date.now() / 4200) % this.VERSES.length],
            size: 44, x: this.canvas.width / 2 - 200, y: this.canvas.height / 2 + 16,
            color: "rgba(198,226,242,.85)", alpha: 1, bob: 0,
          }];
        }
      } catch (e) { /* 忽略 */ }
    },
    start(canvas) {
      this.canvas = canvas;
      this.draw();
      this.refresh();
      this.timer = setInterval(() => this.refresh(), 10000);
    },
  };

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  async function init() {
    state.config = await App.fetchConfig();
    $("#idle-series").textContent = state.config.event.series;
    $("#idle-sub").textContent = state.config.event.subtitle;
    drawIdleQr();
    await loadRecent();
    // 截图/预览时用 ?static=1 跳过长连接，避免无头浏览器一直等待
    cloud.start($("#cloud-canvas"));
    if (!location.search.includes("static=1")) {
      connectSse();
      startClock();
      setInterval(refreshCounter, 12000);
    } else {
      $("#wall-clock").textContent = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    }
  }

  function drawIdleQr() {
    // 云服务器部署时优先公网地址
    const pub = (state.config.publicAddr || "").trim();
    const host = pub || ((state.config.ips[0] || "192.168.137.1") + ":" + state.config.port);
    const url = "http://" + host + "/m";
    const canvas = $("#idle-qr");
    const ctx = canvas.getContext("2d");
    try {
      const qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const cell = Math.floor((canvas.width - 32) / count);
      const offset = (canvas.width - cell * count) / 2;
      ctx.fillStyle = "#f4f9ff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#0a1e30";
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
        }
      }
    } catch (e) { /* 静默 */ }
  }

  async function loadRecent() {
    const resp = await fetch("/api/works?limit=24");
    const data = await resp.json();
    // 作品墙只展示已经有卡片的作品（手机端渲染并上传成功的）
    state.works = (data.works || []).filter(w => w.card_url);
    refreshCounter();
    if (state.works.length && !location.search.includes("idle=1")) {
      showWork(state.works[0], true);
    } else {
      showIdle();
    }
    renderFilmstrip();
  }

  function connectSse() {
    state.evtSource = new EventSource("/api/events");
    state.evtSource.onmessage = (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.type === "card_ready") {
        // 只展示带图的、比当前新的
        if (!state.works.some(w => w.id === msg.work.id)) {
          state.works.unshift(msg.work);
        } else {
          state.works = state.works.map(w => w.id === msg.work.id ? msg.work : w);
        }
        if (msg.work.serial > state.shownSerial || !state.shownSerial) {
          showWork(msg.work);
        }
        renderFilmstrip();
        refreshCounter();
      }
    };
  }

  function showWork(work, gentle) {
    state.shownSerial = work.serial;
    $("#wall-idle").classList.remove("active");
    $("#wall-show").classList.add("active");
    $("#show-card").src = work.thumb_url || work.card_url || "";
    $("#show-kw").textContent = work.keyword ? "「" + work.keyword + "」" : "「求签」";
    $("#show-name").textContent = work.name ? "赠「" + work.name + "」" : "";
    $("#show-serial").textContent = "#" + String(work.serial).padStart(3, "0");
    $("#show-title").textContent = "《" + (work.poem.title || "水韵") + "》";
    // 诗句逐行渐显（比一次性贴出更有"正在读诗"的感觉）
    const linesBox = $("#show-lines");
    linesBox.innerHTML = "";
    (work.poem.lines || []).forEach((line, i) => {
      const span = document.createElement("span");
      span.className = "reveal-line";
      span.style.animationDelay = (0.15 + i * 0.5) + "s";
      span.textContent = line;
      linesBox.appendChild(span);
      linesBox.appendChild(document.createTextNode("\n"));
    });
    $("#show-comment").textContent = work.poem.comment || "";
    renderFilmstrip();
    clearTimeout(state.backTimer);
    if (!gentle) {
      state.backTimer = setTimeout(showIdle, IDLE_ROTATE);
    }
  }

  function showIdle() {
    clearTimeout(state.backTimer);
    $("#wall-show").classList.remove("active");
    $("#wall-idle").classList.add("active");
    refreshCounter();
  }

  function renderFilmstrip() {
    const strip = $("#filmstrip");
    strip.classList.toggle("show", state.works.length > 1);
    strip.innerHTML = "";
    state.works.slice(0, 8).forEach((work) => {
      const src = work.thumb_url || work.card_url;
      if (!src) return;
      const img = document.createElement("img");
      img.src = src;
      img.loading = "lazy";
      if (work.serial === state.shownSerial) img.classList.add("lit");
      img.onclick = () => showWork(work);
      strip.appendChild(img);
    });
  }

  async function refreshCounter() {
    try {
      const resp = await fetch("/api/stats");
      const data = await resp.json();
      const text = "今日已生成 " + data.total + " 首";
      $("#idle-counter").textContent = text;
      $("#wall-counter").textContent = text;
      const hot = data.keywords.slice(0, 5).map(k => k.keyword + "×" + k.count).join("　");
      $("#wall-hot").textContent = hot ? "热词　" + hot : "";
    } catch (e) { /* 忽略 */ }
  }

  function startClock() {
    state.clockTimer = setInterval(() => {
      $("#wall-clock").textContent = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    }, 1000);
  }

  init();
})();
