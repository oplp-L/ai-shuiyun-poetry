/* 诗笺渲染引擎：6 套风格的 Canvas 绘制。
   所有风格共用 1872x1248 画布（3:2），可直接导出 6 寸明信片规格（约314dpi）。
   用法：await CardRenderer.render(canvas, work, styleId, opts)
   opts.mini = 缩略预览（按 canvas 尺寸缩放绘制） */
window.CardRenderer = (function () {
  "use strict";

  const W = 1872, H = 1248;

  // ---------- 工具 ----------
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

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // 建渐变并设为填充色（只创建，不填充；需要铺满的地方显式 fillRect）
  function fillGradient(ctx, x0, y0, x1, y1, stops) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const [pos, color] of stops) g.addColorStop(pos, color);
    ctx.fillStyle = g;
    return g;
  }

  // 铺满整幅的渐变背景
  function paintBackgroundGradient(ctx, stops) {
    fillGradient(ctx, 0, 0, 0, H, stops);
    ctx.fillRect(0, 0, W, H);
  }

  // 整幅铺满绘制图片（cover）
  function drawImageCover(ctx, img, x, y, w, h) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.max(w / iw, h / ih);
    const dw = iw * scale, dh = ih * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }

  // 二进制水滴雨：0/1 字符缓缓下沉（静态帧）
  function drawBinaryRain(ctx, rand, area, color, count, fontSize) {
    ctx.save();
    ctx.font = fontSize + 'px "LXGW WenKai Mono", Consolas, monospace';
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const x = area.x + rand() * area.w;
      const y = area.y + rand() * area.h;
      const alpha = 0.05 + rand() * 0.1;
      ctx.globalAlpha = alpha;
      ctx.fillText(rand() > 0.5 ? "1" : "0", x, y);
    }
    ctx.restore();
  }

  // 星点
  function drawStars(ctx, rand, area, count, maxSize) {
    for (let i = 0; i < count; i++) {
      const x = area.x + rand() * area.w;
      const y = area.y + rand() * area.h;
      const r = 0.8 + rand() * maxSize;
      const alpha = 0.25 + rand() * 0.75;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if (r > maxSize * 0.75) {
        ctx.globalAlpha = alpha * 0.5;
        ctx.fillRect(x - r * 4, y - 0.7, r * 8, 1.4);
        ctx.fillRect(x - 0.7, y - r * 4, 1.4, r * 8);
      }
    }
    ctx.globalAlpha = 1;
  }

  // 连绵山影（两层远山）
  function drawMountains(ctx, baseY, heightMax, color, seed) {
    const rand = mulberry32(seed);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    let x = 0;
    while (x < W) {
      const step = 180 + rand() * 260;
      const peak = baseY - heightMax * (0.35 + rand() * 0.65);
      ctx.quadraticCurveTo(x + step * 0.5, peak, x + step, baseY - rand() * heightMax * 0.15);
      x += step;
    }
    ctx.lineTo(W, baseY + 400);
    ctx.lineTo(0, baseY + 400);
    ctx.closePath();
    ctx.fill();
  }

  // 水面波光横线
  function drawWaterLines(ctx, yStart, yEnd, color, seed) {
    const rand = mulberry32(seed);
    ctx.save();
    for (let y = yStart; y < yEnd; y += 16) {
      const segs = 2 + Math.floor(rand() * 4);
      for (let s = 0; s < segs; s++) {
        const x = rand() * W;
        const len = 60 + rand() * 260;
        ctx.globalAlpha = 0.05 + rand() * 0.1 * (1 - (y - yStart) / (yEnd - yStart));
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5 + rand() * 1.5;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len, y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 宣纸纹理：细小纤维与斑点
  function drawPaperTexture(ctx, rand) {
    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 220; i++) {
      const x = rand() * W, y = rand() * H;
      ctx.fillStyle = rand() > 0.5 ? "rgba(190,178,150,.35)" : "rgba(255,255,255,.5)";
      const len = 6 + rand() * 26;
      ctx.fillRect(x, y, len, rand() > 0.5 ? 1 : 0.8);
    }
    for (let i = 0; i < 60; i++) {
      const x = rand() * W, y = rand() * H;
      ctx.fillStyle = "rgba(180,168,140,.16)";
      ctx.beginPath();
      ctx.arc(x, y, 1 + rand() * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 像素波浪行
  function drawPixelWaves(ctx, yStart, yEnd, palette, seed) {
    const rand = mulberry32(seed);
    const cell = 12;
    for (let y = yStart; y < yEnd; y += cell) {
      for (let x = 0; x < W; x += cell) {
        const t = Math.sin((x / 140) + (y / 90) + seed % 7) * 0.5 + 0.5;
        if (rand() < 0.12 + t * 0.22) {
          ctx.globalAlpha = 0.25 + t * 0.5;
          ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
          ctx.fillRect(x, y, cell - 1, cell - 1);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // 像素星星
  function drawPixelStars(ctx, rand, area, count) {
    for (let i = 0; i < count; i++) {
      const x = Math.floor((area.x + rand() * area.w) / 12) * 12;
      const y = Math.floor((area.y + rand() * area.h) / 12) * 12;
      ctx.globalAlpha = 0.35 + rand() * 0.65;
      ctx.fillStyle = rand() > 0.85 ? "#ffe27a" : "#cfe9ff";
      ctx.fillRect(x, y, 6, 6);
      if (rand() > 0.8) ctx.fillRect(x - 6, y, 18, 4);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- 代码作画的底图（无 AI 图时的兜底）。
  // 每个场景都用 rand 驱动构图变化：同一风格不同作品，画面不重样。
  const SCENES = {
    shuimo(ctx, rand) {
      // 国风写意水墨：宣纸底 + 淡墨远山 + 孤舟 + 墨晕
      paintBackgroundGradient(ctx, [
        [0, "#f2ede2"], [0.55, "#e8e0cf"], [1, "#ddd5c2"],
      ]);
      drawPaperTexture(ctx, rand);
      for (let b = 0; b < 3; b++) {
        const mx = (0.15 + rand() * 0.6) * W, my = H * (0.2 + rand() * 0.5);
        const g = ctx.createRadialGradient(mx, my, 10, mx, my, 160 + rand() * 140);
        g.addColorStop(0, "rgba(60,70,72,.16)");
        g.addColorStop(1, "rgba(60,70,72,0)");
        ctx.fillStyle = g;
        ctx.fillRect(mx - 300, my - 300, 600, 600);
      }
      drawMountains(ctx, H * 0.66, 200 + rand() * 60, "rgba(90,105,105,.35)", 21);
      drawMountains(ctx, H * 0.76, 160 + rand() * 50, "rgba(60,74,74,.5)", 55);
      ctx.save();
      ctx.globalAlpha = 0.35;
      drawBamboo(ctx, rand, "rgba(50,70,55,.6)");
      ctx.restore();
      const bx2 = W * (0.55 + rand() * 0.2), by2 = H * 0.84;
      ctx.fillStyle = "rgba(30,38,38,.85)";
      ctx.beginPath();
      ctx.moveTo(bx2 - 60, by2);
      ctx.quadraticCurveTo(bx2, by2 + 24, bx2 + 60, by2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(bx2 - 4, by2 - 6); ctx.lineTo(bx2 - 4, by2 - 44);
      ctx.quadraticCurveTo(bx2 + 22, by2 - 38, bx2 + 30, by2 - 4);
      ctx.stroke();
      ctx.strokeStyle = "rgba(30,38,38,.85)"; ctx.lineWidth = 3.5; ctx.stroke();
      drawWaterLines(ctx, H * 0.86, H, "#6a7a78", 63);
    },

    xinjian(ctx, rand) {
      // 复古质感信纸：泛黄、斑驳边缘、折痕、邮戳、干花压痕
      paintBackgroundGradient(ctx, [
        [0, "#e8d9b8"], [0.5, "#dfcda4"], [1, "#d2bd92"],
      ]);
      drawPaperTexture(ctx, rand);
      ctx.save();
      ctx.strokeStyle = "rgba(120,95,60,.18)"; ctx.lineWidth = 2;
      [[0, H * 0.33, W, H * 0.33], [0, H * 0.66, W, H * 0.66]].forEach(function (ln) {
        ctx.beginPath(); ctx.moveTo(ln[0], ln[1]); ctx.lineTo(ln[2], ln[3]); ctx.stroke();
      });
      ctx.beginPath(); ctx.moveTo(W * 0.33, 0); ctx.lineTo(W * 0.33, H); ctx.stroke();
      ctx.restore();
      const corn = [[0, 0], [W, 0], [0, H], [W, H]];
      corn.forEach(function (c) {
        const g = ctx.createRadialGradient(c[0], c[1], 30, c[0], c[1], 300);
        g.addColorStop(0, "rgba(110,80,45,.25)");
        g.addColorStop(1, "rgba(110,80,45,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
      });
      ctx.save();
      ctx.translate(W - 260, 170); ctx.rotate(-0.12);
      ctx.strokeStyle = "rgba(90,60,35,.55)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 92, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 66, 0, Math.PI * 2); ctx.stroke();
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 9) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 66, Math.sin(a) * 66);
        ctx.lineTo(Math.cos(a) * 92, Math.sin(a) * 92);
        ctx.stroke();
      }
      ctx.font = '30px "LXGW WenKai Mono", monospace';
      ctx.fillStyle = "rgba(90,60,35,.7)";
      ctx.textAlign = "center";
      ctx.fillText("SHUIYUN", 0, -8);
      const cfgDate = ((window.APP_CONFIG && window.APP_CONFIG.event) || {}).date;
      if (cfgDate) ctx.fillText(cfgDate, 0, 30);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = "#7a6a4a"; ctx.lineWidth = 2.5;
      const fx = W * 0.14, fy = H * 0.86;
      for (let pt = 0; pt < 5; pt++) {
        const a = pt * Math.PI * 2 / 5 + 0.4;
        ctx.beginPath();
        ctx.ellipse(fx + Math.cos(a) * 26, fy + Math.sin(a) * 26, 22, 10, a, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + 14, fy + 60); ctx.stroke();
      ctx.restore();
    },

    bithai(ctx, rand) {
      const deep = [["#05070f", "#0a0f26", "#060913"], ["#060a18", "#0e1430", "#070b16"], ["#04080d", "#0a1830", "#050a14"]];
      const pal = deep[Math.floor(rand() * deep.length)];
      paintBackgroundGradient(ctx, [
        [0, pal[0]], [0.6, pal[1]], [1, pal[2]],
      ]);
      // 霓虹流：2~4 条，蓝紫两族随机配比
      const streams = 2 + Math.floor(rand() * 3);
      const violetRatio = 0.2 + rand() * 0.6;
      for (let s = 0; s < streams; s++) {
        ctx.beginPath();
        const yBase = H * (0.28 + (s / streams) * 0.5 + rand() * 0.06);
        const amp = 40 + rand() * 70;
        const freq = 180 + rand() * 160;
        ctx.moveTo(0, yBase);
        for (let x = 0; x <= W; x += 60) {
          ctx.lineTo(x, yBase + Math.sin(x / freq + s * 2.2) * amp);
        }
        const grad = ctx.createLinearGradient(0, 0, W, 0);
        grad.addColorStop(0, "rgba(89,195,255,0)");
        grad.addColorStop(0.5, s % 2 < violetRatio ? "rgba(143,123,255,.5)" : "rgba(89,195,255,.45)");
        grad.addColorStop(1, "rgba(143,123,255,0)");
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2 + rand() * 1.6;
        ctx.shadowColor = "rgba(89,195,255,.8)";
        ctx.shadowBlur = 16 + rand() * 10;
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      const dots = 90 + Math.floor(rand() * 90);
      for (let i = 0; i < dots; i++) {
        const x = rand() * W, y = rand() * H;
        const r = 1 + rand() * 2.6;
        ctx.globalAlpha = 0.12 + rand() * 0.45;
        ctx.fillStyle = rand() < violetRatio ? "#8f7bff" : "#59c3ff";
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      drawBinaryRain(ctx, rand, { x: 0, y: 0, w: W, h: H }, "#7fa8d9", 60 + Math.floor(rand() * 70), 24);
    },
    terminal(ctx, rand) {
      // 极客风保持克制：网格密度与微光条位置随机
      const accents = [["99,230,165", "#04070a"], ["89,195,255", "#03070d"], ["216,179,106", "#070704"]];
      const accent = accents[Math.floor(rand() * accents.length)];
      const rgb = accent[0];
      ctx.fillStyle = accent[1];
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(" + rgb + ",.07)";
      ctx.lineWidth = 1;
      const grid = 44 + Math.floor(rand() * 20);
      for (let x = 0; x <= W; x += grid) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y <= H; y += grid) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      const g = ctx.createLinearGradient(0, H * 0.6, 0, H);
      g.addColorStop(0, "rgba(" + rgb + ",.06)");
      g.addColorStop(1, "rgba(" + rgb + ",.02)");
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.6, W, H * 0.4);
      return { rgb }; // 终端文字颜色跟随点缀色
    },
    pixel(ctx, rand) {
      // 三套配色：夜蓝 / 暮紫 / 青碧
      const palettes = [
        { sky: [["#0b1026", "#1a2b57", "#274d80", "#0d1b33"]], waves: ["#3f6fae", "#5a93d4", "#7ab3e8"], moon: "#f4e9b8", star: "#cfe9ff" },
        { sky: [["#140b26", "#2b1a57", "#48307f", "#170f33"]], waves: ["#5a3fae", "#7a5fd4", "#9a7fe8"], moon: "#f6d8e8", star: "#ffe2f2" },
        { sky: [["#062026", "#0b3a47", "#14555f", "#082c33"]], waves: ["#2f8fae", "#4fb3d4", "#7fd3e8"], moon: "#f4f9b8", star: "#e2fffa" },
      ];
      const pal = palettes[Math.floor(rand() * palettes.length)];
      paintBackgroundGradient(ctx, [
        [0, pal.sky[0][0]], [0.5, pal.sky[0][1]], [0.78, pal.sky[0][2]], [1, pal.sky[0][3]],
      ]);
      drawPixelStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.5 }, 50 + Math.floor(rand() * 40));
      const mx = (0.2 + rand() * 0.6) * W, my = 150 + rand() * 120;
      ctx.fillStyle = pal.moon;
      ctx.fillRect(mx - 60, my - 60, 120, 120);
      ctx.fillRect(mx - 84, my - 36, 168, 72);
      ctx.fillStyle = pal.sky[0][1];
      ctx.fillRect(mx + 12, my - 48, 48, 48);
      drawPixelWaves(ctx, H * 0.72, H, pal.waves, Math.floor(rand() * 97));
    },
    galaxy(ctx, rand) {
      const nebulae = [["#8f7bff", "#59c3ff"], ["#b47bff", "#7fb8ff"], ["#7b9bff", "#c3a0ff"]];
      const neb = nebulae[Math.floor(rand() * nebulae.length)];
      paintBackgroundGradient(ctx, [
        [0, "#0b0d24"], [0.45, "#1a1440"], [0.75, "#232058"], [1, "#0a0c1e"],
      ]);
      // 银河带：角度与位置随机
      ctx.save();
      ctx.translate(W / 2, H * (0.3 + rand() * 0.14));
      ctx.rotate(-0.05 - rand() * 0.25);
      const band = ctx.createLinearGradient(0, -150, 0, 150);
      band.addColorStop(0, "rgba(" + hexToRgb(neb[0]) + ",0)");
      band.addColorStop(0.5, "rgba(" + hexToRgb(neb[0]) + ",.24)");
      band.addColorStop(1, "rgba(" + hexToRgb(neb[0]) + ",0)");
      ctx.fillStyle = band;
      ctx.fillRect(-W, -150, W * 2, 300);
      ctx.restore();
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.62 }, 110 + Math.floor(rand() * 90), 2.0);
      // 流星（一半概率）
      if (rand() < 0.5) {
        const mx = (0.2 + rand() * 0.5) * W, my = 90 + rand() * 200;
        const len = 160 + rand() * 180;
        const ang = 0.5 + rand() * 0.4;
        ctx.save();
        const sg = ctx.createLinearGradient(mx, my, mx + Math.cos(ang) * len, my + Math.sin(ang) * len);
        sg.addColorStop(0, "rgba(255,255,255,.85)");
        sg.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = sg;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(mx + Math.cos(ang) * len, my + Math.sin(ang) * len);
        ctx.stroke();
        ctx.restore();
      }
      drawMountains(ctx, H * 0.66, 210 + rand() * 60, "rgba(10,8,26,.92)", 23);
      ctx.save();
      ctx.globalAlpha = 0.3 + rand() * 0.15;
      ctx.scale(1, -0.4);
      ctx.translate(0, -H * 1.62);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.6 }, 50 + Math.floor(rand() * 40), 1.6);
      ctx.restore();
      drawWaterLines(ctx, H * 0.68, H, "#cfd0ff", 31);
    },
    qinglv(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#e8dfc8"], [0.55, "#dfd3b4"], [1, "#e2d5b8"],
      ]);
      drawQinglvPeaks(ctx, rand);
      drawWaterLines(ctx, H * 0.8, H, "#7a9e8e", 17);
      drawPaperTexture(ctx, rand);
    },
    dunhuang(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#3a1c14"], [0.5, "#5e2c1a"], [0.8, "#7a3a1e"], [1, "#4a2415"],
      ]);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.4 }, 40, 1.4);
      // 飞天飘带（金红弧线）
      for (let b = 0; b < 4; b++) {
        ctx.beginPath();
        const yBase = H * (0.2 + b * 0.16);
        ctx.moveTo(0, yBase);
        for (let x = 0; x <= W; x += 80) {
          ctx.lineTo(x, yBase + Math.sin(x / 260 + b * 1.8) * 60);
        }
        const g = ctx.createLinearGradient(0, 0, W, 0);
        g.addColorStop(0, "rgba(216,150,60,0)");
        g.addColorStop(0.5, b % 2 ? "rgba(216,150,60,.5)" : "rgba(190,70,50,.45)");
        g.addColorStop(1, "rgba(216,150,60,0)");
        ctx.strokeStyle = g; ctx.lineWidth = 6 + rand() * 8; ctx.stroke();
      }
      // 藻井纹样角落
      ctx.save();
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = "#d8963c"; ctx.lineWidth = 2;
      for (let r = 20; r < 130; r += 26) {
        ctx.beginPath();
        ctx.arc(W - 150, 130, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      drawMountains(ctx, H * 0.78, 180, "rgba(46,18,10,.85)", 61);
      drawWaterLines(ctx, H * 0.82, H, "#d8963c", 29);
    },
    sakura(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#2a1a30"], [0.45, "#5e3050"], [0.75, "#8f5a78"], [1, "#3a2440"],
      ]);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.4 }, 50, 1.4);
      drawPetals(ctx, rand, 60);
      drawMountains(ctx, H * 0.68, 200, "rgba(30,14,28,.9)", 37);
      drawWaterLines(ctx, H * 0.72, H, "#ffc9df", 43);
    },
    sunset(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#2a1838"], [0.4, "#7a3a55"], [0.62, "#d86a3a"], [0.82, "#ffb340"], [1, "#3a2038"],
      ]);
      drawSunGlow(ctx, W * (0.3 + rand() * 0.4), H * 0.55, 90, "rgba(255,200,90,.9)");
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.28 }, 40, 1.3);
      drawMountains(ctx, H * 0.7, 160, "rgba(40,16,40,.9)", 51);
      drawWaterLines(ctx, H * 0.72, H, "#ffcf8a", 55);
    },
    neonrain(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#05060f"], [0.55, "#0a0e22"], [1, "#060a18"],
      ]);
      drawCitySkyline(ctx, H * 0.66, "10,16,38", 88);
      drawWaterLines(ctx, H * 0.68, H, "#59c3ff", 73);
      drawRainStreaks(ctx, rand, 90, "rgba(140,200,255,.9)");
      // 地平霓虹辉光
      const g = ctx.createLinearGradient(0, H * 0.6, 0, H * 0.72);
      g.addColorStop(0, "rgba(255,46,196,0)");
      g.addColorStop(0.5, "rgba(255,46,196,.18)");
      g.addColorStop(1, "rgba(0,229,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.6, W, H * 0.12);
    },
    bingxue(ctx, rand) {
      // 冰雪清冷：雪落屋檐、寒梅、灰蓝冷调
      paintBackgroundGradient(ctx, [
        [0, "#232e42"], [0.5, "#3a4c66"], [0.8, "#58708e"], [1, "#1c283c"],
      ]);
      ctx.fillStyle = "rgba(16,22,36,.92)";
      ctx.beginPath();
      ctx.moveTo(-40, H * 0.34);
      ctx.lineTo(W * 0.24, H * 0.26);
      ctx.lineTo(W * 0.52, H * 0.32);
      ctx.lineTo(W * 0.8, H * 0.24);
      ctx.lineTo(W + 40, H * 0.3);
      ctx.lineTo(W + 40, H * 0.36);
      ctx.lineTo(-40, H * 0.4);
      ctx.closePath(); ctx.fill();
      ctx.save();
      ctx.strokeStyle = "rgba(20,26,38,.9)"; ctx.lineWidth = 6;
      const mx = W * 0.8, my = H * 0.66;
      ctx.beginPath();
      ctx.moveTo(mx, H);
      ctx.quadraticCurveTo(mx - 30, my + 60, mx - 66, my);
      ctx.quadraticCurveTo(mx - 90, my - 60, mx - 130, my - 90);
      ctx.stroke();
      for (let p = 0; p < 9; p++) {
        const a = p * 1.7, rr = 26 + (p % 3) * 22;
        const px = mx - 66 + Math.cos(a) * rr, py = my - 30 + Math.sin(a) * rr * 0.7;
        ctx.fillStyle = p % 3 === 0 ? "rgba(200,60,70,.9)" : "rgba(226,236,248,.95)";
        ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
      drawMountains(ctx, H * 0.72, 170, "rgba(130,155,185,.4)", 71);
      drawSnowfall(ctx, rand, 240);
      drawWaterLines(ctx, H * 0.8, H, "#dfeaf5", 97);
    },

    bamboo(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#e9e6db"], [0.6, "#dfdacb"], [1, "#d5cfbe"],
      ]);
      drawPaperTexture(ctx, rand);
      drawBamboo(ctx, rand, "rgba(40,60,45,.75)");
      drawWaterLines(ctx, H * 0.84, H, "#9aa88f", 13);
    },
    changan(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#1a0e14"], [0.45, "#3a1420"], [0.75, "#5e2030"], [1, "#1a0c12"],
      ]);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.42 }, 60, 1.5);
      drawPagoda(ctx, H * 0.72);
      // 宫灯
      const rand2 = mulberry32(77);
      for (let i = 0; i < 6; i++) {
        const x = 140 + i * 280 + rand2() * 80;
        const y = H * (0.34 + rand2() * 0.14);
        ctx.fillStyle = "rgba(255,160,70,.9)";
        roundRect(ctx, x - 18, y - 26, 36, 52, 10);
        ctx.fill();
        ctx.globalAlpha = 0.4;
        const g = ctx.createRadialGradient(x, y, 4, x, y, 90);
        g.addColorStop(0, "rgba(255,170,80,.6)");
        g.addColorStop(1, "rgba(255,170,80,0)");
        ctx.fillStyle = g;
        ctx.fillRect(x - 90, y - 90, 180, 180);
        ctx.globalAlpha = 1;
      }
      drawWaterLines(ctx, H * 0.76, H, "#ffaa50", 41);
    },
    dianying(ctx, rand) {
      // 古风电影感：黄昏薄雾暖光 + 人物背影剪影（撑伞）+ 故事感
      paintBackgroundGradient(ctx, [
        [0, "#3a2a20"], [0.45, "#6e4a2c"], [0.72, "#b8824a"], [1, "#241812"],
      ]);
      drawSunGlow(ctx, W * 0.68, H * 0.34, 80, "rgba(255,200,120,.85)");
      // 薄雾横带
      for (let b = 0; b < 3; b++) {
        const my = H * (0.5 + b * 0.1);
        const g = ctx.createLinearGradient(0, my - 40, 0, my + 40);
        g.addColorStop(0, "rgba(255,210,150,0)");
        g.addColorStop(0.5, "rgba(255,210,150,.12)");
        g.addColorStop(1, "rgba(255,210,150,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, my - 40, W, 80);
      }
      // 地面
      ctx.fillStyle = "rgba(20,12,8,.92)";
      ctx.fillRect(0, H * 0.78, W, H * 0.22);
      // 人物背影剪影（撑伞者）
      ctx.save();
      ctx.fillStyle = "rgba(8,6,4,.95)";
      const px = W * 0.32, py = H * 0.78;
      ctx.beginPath(); ctx.arc(px, py - 128, 16, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(px - 10, py - 112, 20, 62);
      ctx.beginPath();
      ctx.moveTo(px - 9, py - 50); ctx.quadraticCurveTo(px - 16, py - 18, px - 12, py);
      ctx.lineTo(px + 12, py); ctx.quadraticCurveTo(px + 16, py - 18, px + 9, py - 50);
      ctx.fill();
      // 伞
      ctx.beginPath();
      ctx.arc(px, py - 138, 44, Math.PI, 0);
      ctx.closePath(); ctx.fill();
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(px, py - 136); ctx.lineTo(px, py - 112); ctx.stroke();
      ctx.restore();
      // 倒影
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = "rgba(8,6,4,.9)";
      ctx.fillRect(px - 16, H * 0.82, 32, 40);
      ctx.restore();
      drawFilmGrain(ctx, rand);
    },
    mengjing(ctx, rand) {
      // 梦境插画：水彩云海 + 浮岛 + 圆月 + 粉紫渐变
      paintBackgroundGradient(ctx, [
        [0, "#1a1030"], [0.4, "#4a2a68"], [0.72, "#8a5aa8"], [1, "#2a1a3c"],
      ]);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.5 }, 70, 1.5);
      // 圆月
      ctx.fillStyle = "rgba(255,244,224,.95)";
      ctx.beginPath(); ctx.arc(W * 0.76, H * 0.2, 60, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.2;
      ctx.beginPath(); ctx.arc(W * 0.76, H * 0.2, 96, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      // 云海（多层柔软云团）
      for (let layer = 0; layer < 3; layer++) {
        const cy = H * (0.55 + layer * 0.12);
        ctx.globalAlpha = 0.5 - layer * 0.1;
        for (let c = 0; c < 7; c++) {
          const cx2 = (c / 7 + rand() * 0.1) * W - rand() * 80;
          const r = 70 + rand() * 90;
          ctx.fillStyle = ["#c9a8e8", "#a888d8", "#8868c8"][layer];
          ctx.beginPath(); ctx.arc(cx2, cy, r, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      // 浮岛（水彩风，椭圆岛 + 倒垂根须）
      for (let isl = 0; isl < 2; isl++) {
        const ix = W * (0.3 + isl * 0.35), iy = H * (0.3 + isl * 0.1);
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = "#6a4a9a";
        ctx.beginPath(); ctx.ellipse(ix, iy, 90, 30, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#8a6ab8";
        ctx.beginPath(); ctx.ellipse(ix, iy - 10, 76, 20, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = "rgba(180,150,220,.7)"; ctx.lineWidth = 2;
        for (let v = 0; v < 5; v++) {
          ctx.beginPath();
          ctx.moveTo(ix - 60 + v * 28, iy + 22);
          ctx.quadraticCurveTo(ix - 58 + v * 28, iy + 55, ix - 52 + v * 28, iy + 80);
          ctx.stroke();
        }
        ctx.restore();
      }
      drawPetals(ctx, rand, 26);
    },
    guochao(ctx, rand) {
      // 赛博国潮：霓虹夜色 + 古建飞檐剪影 + 城市叠影 + 金红粒子
      paintBackgroundGradient(ctx, [
        [0, "#0e0618"], [0.45, "#1e0a28"], [0.72, "#3a0e1e"], [1, "#12061a"],
      ]);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.4 }, 40, 1.4);
      // 城市叠影（远景楼宇 + 霓虹窗）
      drawCitySkyline(ctx, H * 0.72, "26,10,40", 51);
      // 古建飞檐（前景塔剪影 + 金色描边）
      ctx.save();
      const cx = W * 0.5; let w = 360, y = H * 0.78;
      for (let tier = 0; tier < 4; tier++) {
        ctx.fillStyle = "rgba(8,4,14,.95)";
        ctx.fillRect(cx - w / 2, y - 50, w, 50);
        ctx.strokeStyle = "rgba(255,180,80,.8)"; ctx.lineWidth = 2.5;
        ctx.strokeRect(cx - w / 2, y - 50, w, 50);
        // 飞檐翘角
        ctx.beginPath();
        ctx.moveTo(cx - w / 2 - 24, y - 50);
        ctx.quadraticCurveTo(cx - w / 2 - 12, y - 62, cx - w / 2 + 6, y - 50);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx + w / 2 + 24, y - 50);
        ctx.quadraticCurveTo(cx + w / 2 + 12, y - 62, cx + w / 2 - 6, y - 50);
        ctx.stroke();
        y -= 62; w -= 70;
      }
      ctx.restore();
      // 金红粒子
      for (let i = 0; i < 70; i++) {
        const x = rand() * W, y = rand() * H;
        ctx.globalAlpha = 0.2 + rand() * 0.5;
        ctx.fillStyle = rand() < 0.5 ? "#ffb84a" : "#ff4a6a";
        ctx.beginPath(); ctx.arc(x, y, 1.5 + rand() * 2.5, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      drawWaterLines(ctx, H * 0.82, H, "#ffaa50", 83);
    },
    dongman(ctx, rand) {
      // 二次元动漫：饱和蓝天 + 大积雨云 + 光柱 + 动漫人物剪影
      paintBackgroundGradient(ctx, [
        [0, "#1e5ec8"], [0.4, "#4a8ae0"], [0.7, "#8ac0f0"], [1, "#cfe8ff"],
      ]);
      // 大积雨云
      for (let layer = 0; layer < 2; layer++) {
        ctx.globalAlpha = 0.9 - layer * 0.25;
        for (let c = 0; c < 5; c++) {
          const cx2 = (0.1 + c * 0.2 + rand() * 0.08) * W;
          const cy = H * (0.3 + layer * 0.16);
          ctx.fillStyle = layer ? "#ffffff" : "#e8f2ff";
          ctx.beginPath();
          ctx.arc(cx2, cy, 56 + rand() * 44, 0, Math.PI * 2);
          ctx.arc(cx2 + 50, cy + 12, 44 + rand() * 36, 0, Math.PI * 2);
          ctx.arc(cx2 - 50, cy + 10, 40 + rand() * 30, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      // 光柱
      for (let b = 0; b < 3; b++) {
        const x0 = W * (0.25 + b * 0.2);
        const g = ctx.createLinearGradient(x0, 0, x0 + 100, H);
        g.addColorStop(0, "rgba(255,255,240,.5)");
        g.addColorStop(1, "rgba(255,255,240,0)");
        ctx.fillStyle = g;
        ctx.save();
        ctx.translate(x0, 0); ctx.rotate(0.24);
        ctx.fillRect(0, -20, 70, H * 0.9);
        ctx.restore();
      }
      // 动漫人物剪影（少年背影，站台远眺）
      ctx.save();
      ctx.fillStyle = "rgba(24,32,48,.9)";
      const px = W * 0.66, py = H * 0.82;
      ctx.beginPath(); ctx.arc(px, py - 118, 15, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(px - 11, py - 104, 22, 58);
      ctx.beginPath();
      ctx.moveTo(px - 10, py - 46); ctx.lineTo(px - 15, py);
      ctx.lineTo(px - 4, py); ctx.lineTo(px - 2, py - 46);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(px + 10, py - 46); ctx.lineTo(px + 16, py);
      ctx.lineTo(px + 5, py); ctx.lineTo(px + 3, py - 46);
      ctx.fill();
      // 头发飘动
      ctx.beginPath();
      ctx.ellipse(px, py - 122, 18, 10, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // 前景草
      ctx.fillStyle = "rgba(30,50,90,.8)";
      for (let g2 = 0; g2 < 14; g2++) {
        const gx = rand() * W;
        ctx.beginPath();
        ctx.moveTo(gx, H);
        ctx.quadraticCurveTo(gx + 8, H - 40, gx + 20, H - 70);
        ctx.quadraticCurveTo(gx + 4, H - 30, gx - 6, H);
        ctx.fill();
      }
    },
    startrail(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#0a0e1c"], [0.55, "#101830"], [1, "#0a0e1c"],
      ]);
      drawStarTrails(ctx, 91, "rgba(200,225,255,.9)");
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.55 }, 60, 1.5);
      drawMountains(ctx, H * 0.74, 190, "rgba(8,10,22,.95)", 17);
      drawWaterLines(ctx, H * 0.78, H, "#cfe0ff", 27);
    },
    aurora(ctx, rand) {
      paintBackgroundGradient(ctx, [
        [0, "#04101c"], [0.5, "#082038"], [0.8, "#0c1830"], [1, "#040c18"],
      ]);
      drawStars(ctx, rand, { x: 0, y: 0, w: W, h: H * 0.6 }, 110, 1.8);
      drawAurora(ctx, rand, ["#4affc4", "#7b5cff", "#00e5ff"]);
      drawMountains(ctx, H * 0.7, 200, "rgba(6,14,20,.94)", 29);
      drawWaterLines(ctx, H * 0.74, H, "#7fe6c8", 37);
    },
    qiuri(ctx, rand) {
      // 秋日暖调：银杏落叶、老街灯光、暖棕橘、胶片颗粒
      paintBackgroundGradient(ctx, [
        [0, "#2e2014"], [0.45, "#5e3c1e"], [0.75, "#a06a2c"], [1, "#1e1408"],
      ]);
      drawSunGlow(ctx, W * 0.74, H * 0.3, 66, "rgba(255,190,110,.8)");
      for (let i = 0; i < 46; i++) {
        const x = rand() * W, y = H * (0.3 + rand() * 0.65);
        ctx.save();
        ctx.translate(x, y); ctx.rotate(rand() * Math.PI);
        ctx.globalAlpha = 0.55 + rand() * 0.4;
        ctx.fillStyle = ["#ffcf5e", "#ffaa2e", "#e88a2e"][Math.floor(rand() * 3)];
        ctx.beginPath();
        ctx.ellipse(0, 0, 9 + rand() * 7, 5 + rand() * 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      drawMountains(ctx, H * 0.68, 170, "rgba(26,16,8,.9)", 67);
      for (let i = 0; i < 5; i++) {
        const lx = 140 + i * 360;
        ctx.fillStyle = "rgba(255,190,110,.85)";
        ctx.beginPath(); ctx.arc(lx, H * 0.74, 5, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = 0.3;
        const g = ctx.createRadialGradient(lx, H * 0.74, 4, lx, H * 0.74, 80);
        g.addColorStop(0, "rgba(255,190,110,.7)"); g.addColorStop(1, "rgba(255,190,110,0)");
        ctx.fillStyle = g; ctx.fillRect(lx - 80, H * 0.74 - 80, 160, 160);
        ctx.globalAlpha = 1;
      }
      drawFilmGrain(ctx, rand);
    },

    jianji(ctx, rand) {
      // 新中式极简：米白 + 圆月 + 一枝花 + 大留白 + 小红章
      paintBackgroundGradient(ctx, [
        [0, "#f4f0e6"], [0.6, "#ece7da"], [1, "#e4ddcc"],
      ]);
      drawPaperTexture(ctx, rand);
      ctx.fillStyle = "rgba(230,225,210,.9)";
      ctx.beginPath(); ctx.arc(W * 0.7, H * 0.26, 66, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      ctx.strokeStyle = "rgba(60,55,45,.8)"; ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(W * 0.22, H * 0.86);
      ctx.quadraticCurveTo(W * 0.26, H * 0.6, W * 0.24, H * 0.42);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(W * 0.235, H * 0.55);
      ctx.quadraticCurveTo(W * 0.3, H * 0.5, W * 0.33, H * 0.44);
      ctx.stroke();
      for (let p2 = 0; p2 < 4; p2++) {
        ctx.fillStyle = "rgba(150,60,55,.8)";
        ctx.beginPath();
        ctx.arc(W * 0.24 + p2 * 14, H * (0.43 - p2 * 0.03), 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.save();
      ctx.fillStyle = "#b5432f";
      roundRect(ctx, W - 200, H - 250, 76, 76, 10);
      ctx.fill();
      ctx.fillStyle = "#f6e8d8";
      ctx.font = '30px "LXGW WenKai Medium", serif';
      ctx.textAlign = "center";
      ctx.fillText("留", W - 162, H - 226);
      ctx.fillText("白", W - 162, H - 192);
      ctx.restore();
      drawWaterLines(ctx, H * 0.9, H, "#c8c0aa", 11);
    },

  };


  // ---------- 新增场景原语（12 新风格用） ----------
  function drawCitySkyline(ctx, baseY, hue, seed) {
    const rand = mulberry32(seed);
    ctx.save();
    let x = 0;
    while (x < W) {
      const bw = 60 + rand() * 110;
      const bh = 90 + rand() * 230;
      ctx.fillStyle = "rgba(" + hue + ",.9)";
      ctx.fillRect(x, baseY - bh, bw, bh + 300);
      // 霓虹窗点
      for (let wy = baseY - bh + 14; wy < baseY - 14; wy += 22) {
        for (let wx = x + 8; wx < x + bw - 10; wx += 18) {
          if (rand() < 0.4) {
            ctx.fillStyle = rand() < 0.5 ? "rgba(0,229,255,.8)" : "rgba(255,46,196,.75)";
            ctx.fillRect(wx, wy, 6, 9);
          }
        }
      }
      x += bw + 6 + rand() * 20;
    }
    ctx.restore();
  }
  function drawPetals(ctx, rand, count) {
    for (let i = 0; i < count; i++) {
      const x = rand() * W, y = rand() * H * 0.9;
      const r = 4 + rand() * 7, a = rand() * Math.PI;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(a);
      ctx.globalAlpha = 0.5 + rand() * 0.45;
      ctx.fillStyle = rand() < 0.7 ? "#ffc9df" : "#ffe3ef";
      ctx.beginPath();
      ctx.ellipse(0, 0, r, r * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  function drawSnowfall(ctx, rand, count) {
    for (let i = 0; i < count; i++) {
      const x = rand() * W, y = rand() * H;
      const r = 1.5 + rand() * 4;
      ctx.globalAlpha = 0.25 + rand() * 0.6;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function drawRainStreaks(ctx, rand, count, color) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 1.6;
    for (let i = 0; i < count; i++) {
      const x = rand() * W, y = rand() * H, len = 18 + rand() * 40;
      ctx.globalAlpha = 0.12 + rand() * 0.3;
      ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x + len * 0.28, y + len);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawAurora(ctx, rand, colors) {
    ctx.save();
    for (let b = 0; b < 5; b++) {
      const x0 = W * (0.05 + rand() * 0.8);
      const h = 200 + rand() * 260;
      const g = ctx.createLinearGradient(x0, 0, x0 + 60, h);
      g.addColorStop(0, "rgba(" + hexToRgb(colors[b % colors.length]) + ",0)");
      g.addColorStop(0.5, "rgba(" + hexToRgb(colors[b % colors.length]) + ",.34)");
      g.addColorStop(1, "rgba(" + hexToRgb(colors[b % colors.length]) + ",0)");
      ctx.fillStyle = g;
      ctx.save();
      ctx.translate(x0, 0); ctx.rotate((rand() - 0.5) * 0.15);
      ctx.fillRect(-30, -40, 90 + rand() * 60, h);
      ctx.restore();
    }
    ctx.restore();
  }
  function drawStarTrails(ctx, seed, color) {
    const rand = mulberry32(seed);
    const cx = W * 0.5, cy = -H * 0.25;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 1.4;
    for (let i = 0; i < 42; i++) {
      const r = 160 + rand() * 620;
      const a0 = rand() * Math.PI * 2;
      const a1 = a0 + 0.25 + rand() * 0.5;
      ctx.globalAlpha = 0.14 + rand() * 0.4;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a1);
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawFilmGrain(ctx, rand) {
    for (let i = 0; i < 900; i++) {
      ctx.globalAlpha = 0.05 + rand() * 0.09;
      ctx.fillStyle = rand() < 0.5 ? "#ffffff" : "#3a2a18";
      ctx.fillRect(rand() * W, rand() * H, 2, 2);
    }
    // 暗角
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(20,10,4,.5)");
    ctx.globalAlpha = 1;
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }
  function drawBamboo(ctx, rand, ink) {
    ctx.save();
    for (let b = 0; b < 3; b++) {
      const x = W * (0.08 + b * 0.32 + rand() * 0.08);
      const top = 40 + rand() * 60;
      ctx.strokeStyle = ink; ctx.lineWidth = 9 - b * 2;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.quadraticCurveTo(x + 18, H * 0.4, x - 6, H * 0.92);
      ctx.stroke();
      for (let lf = 0; lf < 6; lf++) {
        const ly = top + 60 + lf * 90 + rand() * 40;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x - 4 + (x > W / 2 ? 8 : -8), ly);
        ctx.quadraticCurveTo(x - 90 - rand() * 50, ly - 26, x - 150 - rand() * 60, ly + 14);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  function drawPagoda(ctx, baseY) {
    ctx.save();
    ctx.fillStyle = "rgba(30,8,10,.92)";
    const cx = W * 0.82;
    let w = 300, y = baseY;
    for (let tier = 0; tier < 5; tier++) {
      ctx.fillRect(cx - w / 2, y - 46, w, 46);
      ctx.fillRect(cx - w / 2 - 26, y - 58, w + 52, 14);
      y -= 60; w -= 48;
    }
    ctx.fillRect(cx - 8, y - 70, 16, 70);
    // 红墙
    ctx.fillStyle = "rgba(120,26,28,.9)";
    ctx.fillRect(0, baseY - 60, W * 0.4, 300);
    ctx.restore();
  }
  function drawSunGlow(ctx, x, y, r, c1) {
    const g = ctx.createRadialGradient(x, y, r * 0.2, x, y, r * 3.4);
    g.addColorStop(0, c1);
    g.addColorStop(1, "rgba(255,140,40,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff4d6";
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  function drawQinglvPeaks(ctx, rand) {
    // 青绿工笔山：石青石绿多层
    const cols = [["#2e6e5e", "#1d4d40"], ["#3f8f6f", "#2a6650"], ["#57a97e", "#3d7f5f"]];
    for (let i = 0; i < 3; i++) {
      const rand2 = mulberry32(90 + i * 7);
      ctx.fillStyle = cols[i][0];
      ctx.beginPath();
      ctx.moveTo(0, H * (0.58 + i * 0.1));
      let x = 0;
      while (x < W) {
        const peak = H * (0.5 + i * 0.1) - (60 + rand2() * 130);
        ctx.quadraticCurveTo(x + 90, peak, x + 200, H * (0.6 + i * 0.1));
        x += 200;
      }
      ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
      // 山脊描金
      ctx.strokeStyle = cols[i][1]; ctx.lineWidth = 2.4;
      ctx.stroke();
    }
  }

  function hexToRgb(hex) {
    const v = parseInt(hex.slice(1), 16);
    return ((v >> 16) & 255) + "," + ((v >> 8) & 255) + "," + (v & 255);
  }

  // ---------- 底图装配：AI 图优先，叠加各风格压暗/纸化处理 ----------
  function paintBackground(ctx, work, styleId, aiImg, rand) {
    const scene = SCENES[styleId] || SCENES.shuimo;
    scene(ctx, rand);
    if (aiImg) {
      ctx.save();
      if (styleId === "jianyu") {
        ctx.globalAlpha = 0.22;
        drawImageCover(ctx, aiImg, 0, 0, W, H);
      } else if (styleId === "terminal") {
        ctx.globalAlpha = 0.10;
        drawImageCover(ctx, aiImg, 0, 0, W, H);
      } else {
        ctx.globalAlpha = styleId === "pixel" ? 0.55 : 0.8;
        drawImageCover(ctx, aiImg, 0, 0, W, H);
        // 压暗，保证文字可读
        const veil = ctx.createLinearGradient(0, 0, 0, H);
        veil.addColorStop(0, "rgba(4,10,20,.42)");
        veil.addColorStop(0.55, "rgba(4,10,20,.18)");
        veil.addColorStop(1, "rgba(4,10,20,.5)");
        ctx.fillStyle = veil;
        ctx.fillRect(0, 0, W, H);
      }
      ctx.restore();
    }
  }

  // ---------- 各风格文字排版 ----------
  // ---------- 统一居中排版引擎 ----------
  function hlIndexFor(work, lineIdx, line) {
    // 返回该句中需要高亮（藏字）的字符下标；-1 不高亮
    const name = work.name || "";
    const style = work.poem_style || "free";
    if (!name) return -1;
    const chars = [...name];
    if (work.mode === "duet") {
      if (style === "head" && lineIdx < 2) return 0;
      return -1;
    }
    if (lineIdx >= chars.length) return -1;
    const ch = chars[lineIdx];
    if (style === "head") return line.indexOf(ch) === 0 ? 0 : -1;
    if (style === "tail") return line.endsWith(ch) ? line.length - 1 : -1;
    if (style === "mid") { const i = line.indexOf(ch); return i > 0 ? i : -1; }
    return -1;
  }
  function drawCenteredLine(ctx, line, y, hlIdx, hlColor, centerX) {
    const cx = centerX || W / 2;
    const total = ctx.measureText(line).width;
    let x = cx - total / 2;
    const prevAlign = ctx.textAlign;
    ctx.textAlign = "left";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const cw = ctx.measureText(ch).width;
      if (i === hlIdx) {
        ctx.save();
        ctx.fillStyle = hlColor;
        ctx.fillText(ch, x, y);
        ctx.restore();
      } else {
        ctx.fillText(ch, x, y);
      }
      x += cw;
    }
    ctx.textAlign = prevAlign;
  }
  function makeCenterPainter(cfg) {
    return function (ctx, work, rand) {
      const poem = work.poem;
      ctx.textAlign = "center";
      ctx.save();
      ctx.font = cfg.titleFont || '84px "Noto Serif SC", serif';
      ctx.fillStyle = cfg.titleColor || "#f4f6fb";
      if (cfg.titleGlow) { ctx.shadowColor = cfg.titleGlow; ctx.shadowBlur = 26; }
      ctx.fillText("《" + poem.title + "》", W / 2, cfg.titleY || 226);
      ctx.restore();
      if (cfg.divider) {
        ctx.font = '28px Consolas, monospace';
        ctx.fillStyle = cfg.dividerColor || "rgba(200,220,240,.6)";
        ctx.textAlign = "center";
        ctx.fillText(cfg.divider, W / 2, cfg.dividerY || 306);
      }
      const startY = cfg.startY || 440, gap = cfg.gap || 168;
      poem.lines.forEach((line, i) => {
        ctx.save();
        ctx.font = cfg.lineFont || '100px "Noto Serif SC", serif';
        ctx.fillStyle = cfg.lineColor || "#f2f5fa";
        if (cfg.lineGlow) { ctx.shadowColor = cfg.lineGlow; ctx.shadowBlur = 22; }
        const hl = hlIndexFor(work, i, line);
        if (hl >= 0 && cfg.hlColor) drawCenteredLine(ctx, line, startY + i * gap, hl, cfg.hlColor);
        else ctx.fillText(line, W / 2, startY + i * gap);
        ctx.restore();
      });
      if (poem.comment) {
        ctx.font = cfg.commentFont || '42px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = cfg.commentColor || "rgba(200,220,240,.92)";
        ctx.textAlign = "center";
        ctx.fillText(poem.comment, W / 2, startY + 3 * gap + 108);
      }
    };
  }

  function footer(ctx, work, styleId, opts) {
    const cfg = (window.APP_CONFIG && window.APP_CONFIG.event) || {};
    const label = work.commit_label || cfg.commitLabel || "commit · AI 水韵诗笺";
    const serial = String(work.serial || 0).padStart(3, "0");
    const counter = work.counter_text || "";
    const dark = styleId !== "jianyu" && styleId !== "shuimo";
    const base = dark ? "rgba(226,240,250,.62)" : "rgba(90,84,68,.85)";
    const dim = dark ? "rgba(226,240,250,.45)" : "rgba(90,84,68,.6)";
    const y = H - (opts && opts.mini ? 54 : 88);

    ctx.save();
    ctx.textBaseline = "middle";
    // 左下：AI 生成标识 + 落款 + 编号（编号烫金）
    ctx.font = '30px "LXGW WenKai Mono", Consolas, monospace';
    ctx.fillStyle = base;
    ctx.textAlign = "left";
    const tagText = "AI 生成";
    ctx.fillText(tagText, 120, y);
    const tagW = ctx.measureText(tagText).width;
    ctx.strokeStyle = base;
    ctx.lineWidth = 2;
    ctx.strokeRect(104, y - 24, tagW + 34, 48);
    const labelX = 120 + tagW + 70;
    const labelText = label + " · ";
    ctx.fillText(labelText, labelX, y);
    if (dark) {
      const foil = ctx.createLinearGradient(labelX, y - 22, labelX, y + 22);
      foil.addColorStop(0, "#f7ecc0");
      foil.addColorStop(0.4, "#ffd76e");
      foil.addColorStop(0.68, "#c8952f");
      foil.addColorStop(1, "#f2e0ac");
      ctx.fillStyle = foil;
    } else {
      ctx.fillStyle = "rgba(140,60,45,.95)";
    }
    ctx.fillText("#" + serial, labelX + ctx.measureText(labelText).width, y);

    // 右下三行：署名 → 日期 → 今日第 N 位诗人（右对齐，从下往上排）
    ctx.textAlign = "right";
    let ry = y - 16;
    let topLine = null;
    // 第三行：位数
    ctx.font = '34px "LXGW WenKai Mono", Consolas, monospace';
    ctx.fillStyle = dark ? "rgba(143,204,235,.95)" : "rgba(140,60,45,.9)";
    if (counter) { topLine = { text: counter, font: '34px "LXGW WenKai Mono", Consolas, monospace', y: ry }; ctx.fillText(counter, W - 120, ry); ry -= 62; }
    // 第二行：日期
    ctx.font = '30px "LXGW WenKai Mono", Consolas, monospace';
    ctx.fillStyle = dim;
    if (cfg.date) { if (!topLine) topLine = { text: cfg.date, font: '30px "LXGW WenKai Mono", Consolas, monospace', y: ry }; ctx.fillText(cfg.date, W - 120, ry); ry -= 58; }
    // 第一行：署名（含诗式标注）
    if (work.name) {
      let sign;
      if (work.mode === "qiuqian") sign = "签 · " + work.keyword;
      else if (work.poem_style === "head") sign = "藏头 · " + work.name;
      else if (work.poem_style === "tail") sign = "藏尾 · " + work.name;
      else if (work.poem_style === "mid") sign = "藏字 · " + work.name;
      else sign = "—— " + work.name;
      ctx.font = '38px "LXGW WenKai", serif';
      ctx.fillStyle = dark ? "rgba(216,179,106,.95)" : "rgba(140,60,45,.95)";
      topLine = { text: sign, font: '38px "LXGW WenKai", serif', y: ry };
      ctx.fillText(sign, W - 120, ry);
    }
    ctx.restore();
    drawToneSeal(ctx, work, topLine);
  }

  function drawLogo(ctx, styleId) {
    if (!CardRenderer._logo) return;
    const h = 84;
    const w = CardRenderer._logo.width / CardRenderer._logo.height * h;
    if (styleId === "terminal") {
      // 终端风：徽标作为窗口标题栏右侧的"应用图标"
      const bx = 150, bw = W - 300, by = 105;
      ctx.save();
      ctx.drawImage(CardRenderer._logo, bx + bw - 134, by + 14, w * 0.6, h * 0.6);
      ctx.restore();
      return;
    }
    // 其余风格：右上角小型徽章（白圆衬底 + 徽标，可选）
    ctx.save();
    const cx = W - 74 - w / 2, cy = 86 + h / 2;
    ctx.globalAlpha = 0.96;
    ctx.fillStyle = "#f7fafc";
    ctx.beginPath();
    ctx.arc(cx, cy, h * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.drawImage(CardRenderer._logo, W - 74 - w, 86, w, h);
    ctx.restore();
  }

  // 求签吉语印章（左上角，与右上角徽标错开；笺语风格在左下）
  function drawFortuneSeal(ctx, work, styleId, opts) {
    if (work.mode !== "qiuqian" || !work.poem || !work.poem.note) return;
    const note = work.poem.note.slice(0, 4);
    const twoCols = note.length > 2;
    const sw = 96, sh = twoCols ? 148 : 96;
    // 完整卡片左上角有二维码小图时，签印换位置，避免被盖住：
    // 终端风放窗口右下（落款上方），其余风格右移到二维码旁边
    const withQr = opts && opts.qrUrl && !opts.mini;
    let sx = 140, sy = 110;
    if (styleId === "jianyu") { sx = 170; sy = 700; }
    else if (styleId === "terminal" && withQr) { sx = 1594; sy = 790; }
    else if (withQr) { sx += 208; }
    ctx.save();
    ctx.fillStyle = "#b5432f";
    roundRect(ctx, sx, sy, sw, sh, 16);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.55)";
    ctx.lineWidth = 3;
    roundRect(ctx, sx + 8, sy + 8, sw - 16, sh - 16, 10);
    ctx.stroke();
    ctx.fillStyle = "#f6e8d8";
    ctx.font = '42px "LXGW WenKai Medium", serif';
    ctx.textAlign = "center";
    const chars = note.split("");
    const two = twoCols;
    chars.forEach((ch, i) => {
      const col = two ? i % 2 : 0;
      const row = two ? Math.floor(i / 2) : i;
      ctx.fillText(ch, sx + sw / 2 + (two ? (col === 0 ? -22 : 22) : 0), sy + 64 + row * 52);
    });
    ctx.restore();
  }

  const PAINTERS = {
    shuimo(ctx, work, rand) {
      const poem = work.poem;
      ctx.textAlign = "center";
      // 标题（墨色，浅色宣纸底）
      ctx.save();
      ctx.font = '88px "LXGW WenKai Medium", "Noto Serif SC", serif';
      ctx.fillStyle = "#2e3e33";
      ctx.fillText("《" + poem.title + "》", W / 2, 216);
      ctx.restore();
      // 波浪分隔
      ctx.font = '30px Consolas, monospace';
      ctx.fillStyle = "rgba(90,105,105,.55)";
      ctx.fillText("≈ ≈ ≈ ≈ ≈", W / 2, 300);
      // 诗句（居中引擎，藏字朱色高亮）
      const startY = 400, gap = 152;
      poem.lines.forEach((line, i) => {
        ctx.save();
        ctx.font = '104px "Noto Serif SC", serif';
        ctx.fillStyle = "#26332c";
        const hl = hlIndexFor(work, i, line);
        if (hl >= 0) drawCenteredLine(ctx, line, startY + i * gap, hl, "#b5432f");
        else ctx.fillText(line, W / 2, startY + i * gap);
        ctx.restore();
      });
      // 题跋
      let yComment = startY + 3 * gap + 104;
      if (work.poem.comment) {
        ctx.font = '40px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = "rgba(70,90,88,.9)";
        ctx.fillText(work.poem.comment, W / 2, yComment);
        yComment += 62;
      }
    },

    bithai(ctx, work, rand) {
      const poem = work.poem;
      const blockX = 220;
      // 标题：渐变发光
      ctx.save();
      ctx.textAlign = "left";
      ctx.font = '86px "Noto Sans SC", sans-serif';
      const g = fillGradient(ctx, blockX, 0, blockX + 900, 0, [[0, "#8fd8ff"], [1, "#a89bff"]]);
      ctx.fillStyle = g;
      ctx.shadowColor = "rgba(89,195,255,.75)";
      ctx.shadowBlur = 30;
      ctx.fillText("◆ " + poem.title, blockX, 230);
      ctx.restore();
      // 诗句
      const startY = 380, gap = 158;
      poem.lines.forEach((line, i) => {
        const y = startY + i * gap;
        ctx.save();
        ctx.fillStyle = "rgba(89,195,255,.95)";
        ctx.fillRect(blockX, y - 52, 8, 84);
        ctx.shadowColor = "rgba(89,195,255,.5)";
        ctx.shadowBlur = 18;
        ctx.font = '96px "Noto Sans SC", sans-serif';
        ctx.fillStyle = "#f0f6ff";
        ctx.textAlign = "left";
        ctx.fillText(line, blockX + 46, y);
        ctx.restore();
      });
      // 题跋
      let yC = startY + 3 * gap + 112;
      ctx.textAlign = "left";
      if (poem.comment) {
        ctx.font = '42px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = "rgba(168,155,255,.95)";
        ctx.fillText(poem.comment, blockX, yC);
      }
    },

    terminal(ctx, work, rand) {
      const poem = work.poem;
      // 窗口框
      const bx = 150, by = 105, bw = W - 300, bh = H - 290;
      ctx.save();
      roundRect(ctx, bx, by, bw, bh, 22);
      ctx.fillStyle = "rgba(6,12,10,.88)";
      ctx.fill();
      ctx.strokeStyle = "rgba(99,230,165,.6)";
      ctx.lineWidth = 3;
      ctx.stroke();
      // 标题栏圆点
      ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(bx + 44 + i * 46, by + 44, 15, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.font = '30px "LXGW WenKai Mono", Consolas, monospace';
      ctx.fillStyle = "rgba(99,230,165,.75)";
      ctx.textAlign = "center";
      ctx.fillText("shuiyun — bash — 80×24", bx + bw / 2, by + 50);
      // 命令行
      ctx.textAlign = "left";
      ctx.font = '40px "LXGW WenKai Mono", Consolas, monospace';
      ctx.fillStyle = "#63e6a5";
      const prompt = '$ shuiyun --poem "' + (work.keyword || "水韵") + '"' + (work.name ? ' --acrostic "' + work.name + '"' : "");
      ctx.fillText(prompt, bx + 60, by + 130);
      // 诗句（窗口内居中）
      const startY = by + 220, gap = 152;
      poem.lines.forEach((line, i) => {
        ctx.font = '72px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = "#e8f7ee";
        drawCenteredLine(ctx, "> " + line, startY + i * gap, -1, "#63e6a5", bx + bw / 2);
      });
      // 题跋 + 光标
      let yC = startY + 3 * gap + 100;
      if (poem.comment) {
        ctx.font = '38px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = "rgba(99,230,165,.8)";
        ctx.fillText(poem.comment, bx + 60, yC);
        yC += 60;
      }
      ctx.fillStyle = "#63e6a5";
      ctx.fillRect(bx + 60, yC - 34, 26, 44);
      ctx.restore();
    },

    pixel(ctx, work, rand) {
      const poem = work.poem;
      // 对话框
      const bx = 170, by = 200, bw = W - 480, bh = 770;
      ctx.save();
      ctx.fillStyle = "rgba(8,14,30,.92)";
      ctx.fillRect(bx, by, bw, bh);
      // 双层像素边框
      ctx.strokeStyle = "#f4f9ff";
      ctx.lineWidth = 8;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.strokeStyle = "#5a93d4";
      ctx.lineWidth = 4;
      ctx.strokeRect(bx + 18, by + 18, bw - 36, bh - 36);
      // 角标
      ctx.fillStyle = "#ffe27a";
      [[bx - 14, by - 14], [bx + bw - 14, by - 14], [bx - 14, by + bh - 14], [bx + bw - 14, by + bh - 14]].forEach(([x, y]) => {
        ctx.fillRect(x, y, 28, 28);
      });
      // 标题行
      ctx.font = '54px "Fusion Pixel", "Noto Sans SC", sans-serif';
      ctx.fillStyle = "#ffe27a";
      ctx.textAlign = "left";
      ctx.fillText("★ 水韵诗笺 · " + poem.title, bx + 60, by + 96);
      // 诗句
      const startY = by + 226, gap = 124;
      poem.lines.forEach((line, i) => {
        ctx.font = '62px "Fusion Pixel", "Noto Sans SC", sans-serif';
        ctx.fillStyle = "#f4f9ff";
        drawCenteredLine(ctx, "▶ " + line, startY + i * gap, -1, "#ffd54a", bx + bw / 2);
      });
      // 题跋
      let yC = startY + 3 * gap + 96;
      ctx.font = '36px "Fusion Pixel", "Noto Sans SC", sans-serif';
      ctx.fillStyle = "rgba(122,179,232,.95)";
      if (poem.comment) ctx.fillText(poem.comment, bx + 60, yC);
      ctx.restore();
      // 像素水滴装饰
      ctx.fillStyle = "#7ab3e8";
      const drop = (x, y, s) => {
        ctx.fillRect(x + s, y, s, s);
        ctx.fillRect(x, y + s, s * 3, s * 2);
        ctx.fillRect(x + s, y + s * 3, s, s);
      };
      drop(W - 300, H * 0.3, 14);
      drop(W - 220, H * 0.4, 10);
      drop(W - 360, H * 0.5, 8);
    },

    galaxy(ctx, work, rand) {
      const poem = work.poem;
      ctx.textAlign = "center";
      ctx.save();
      ctx.font = '84px "Noto Serif SC", serif';
      ctx.fillStyle = "#f3f0ff";
      ctx.shadowColor = "rgba(170,150,255,.8)";
      ctx.shadowBlur = 30;
      ctx.fillText(poem.title + "  ✦", W / 2, 226);
      ctx.restore();
      ctx.font = '30px Consolas, monospace';
      ctx.fillStyle = "rgba(216,179,106,.8)";
      ctx.fillText("· · ─── ✦ ─── · ·", W / 2, 306);
      const startY = 420, gap = 152;
      poem.lines.forEach((line, i) => {
        ctx.save();
        ctx.font = '100px "Noto Serif SC", serif';
        ctx.fillStyle = "#f1eeff";
        ctx.shadowColor = "rgba(160,140,255,.6)";
        ctx.shadowBlur = 24;
        const hl = hlIndexFor(work, i, line);
        if (hl >= 0) drawCenteredLine(ctx, line, startY + i * gap, hl, "#ffd54a");
        else ctx.fillText(line, W / 2, startY + i * gap);
        ctx.restore();
      });
      let yC = startY + 3 * gap + 110;
      if (poem.comment) {
        ctx.font = '42px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = "rgba(198,188,255,.95)";
        ctx.fillText(poem.comment, W / 2, yC);
      }
    },
  };

  // ---------- 字体预热 ----------
  // budgetMs：最多等这么久（毫秒）。云端窄带下字体没到齐就先用系统字体出卡，
  // 字体到了由调用方重画。返回 true = 字体齐了，false = 超时先用回退字体画的。
  // 像素字体只有 pixel 风格用（0.66MB），别的风格不再白白加载。
  async function ensureFonts(sample, styleId, budgetMs) {
    const text = sample || "水韵诗笺青春代码0123456789≈";
    const jobs = [
      ['104px "Noto Serif SC"', text],
      ['88px "LXGW WenKai Medium"', "《水韵》"],
      ['70px "LXGW WenKai"', text],
      ['40px "LXGW WenKai Mono"', "// commit #00 0123"],
      ['40px "LXGW WenKai Mono"', "0123456789"],
    ];
    if (!styleId || styleId === "pixel") jobs.push(['62px "Fusion Pixel"', "★水韵▶"]);
    const loads = Promise.all(jobs.map(([font, sampleText]) => document.fonts.load(font, sampleText)))
      .then(() => true, () => true);  // 加载失败不阻塞出卡
    if (!budgetMs) {
      await loads;
      return true;
    }
    let timer;
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), budgetMs); });
    const ready = await Promise.race([loads, timeout]);
    clearTimeout(timer);
    return ready;
  }

  // ---------- 分享二维码块（明信片回流入口） ----------
  // 终端风：放进窗口右上（标题栏下方），不压命令行；其余风格默认左上
  const QR_OFFSETS = { terminal: { x: 1490, y: 185 } };
  function drawQrBlock(ctx, url, styleId, opts) {
    if (!window.qrcode || !url || (opts && opts.mini)) return;
    const size = 176, pad = 16;
    const off = QR_OFFSETS[styleId] || { x: 104, y: 104 };
    let qr;
    try {
      qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
    } catch (e) { return; }
    const count = qr.getModuleCount();
    ctx.save();
    ctx.globalAlpha = 0.97;
    ctx.fillStyle = "#f7fafc";
    roundRect(ctx, off.x, off.y, size + pad * 2, size + pad * 2 + 42, 16);
    ctx.fill();
    const cell = size / count;
    ctx.fillStyle = "#10202e";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(off.x + pad + c * cell, off.y + pad + r * cell, cell + 0.5, cell + 0.5);
        }
      }
    }
    ctx.fillStyle = "rgba(16,32,46,.78)";
    ctx.font = '24px "LXGW WenKai Mono", Consolas, monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("扫码收好这张笺", off.x + (size + pad * 2) / 2, off.y + size + pad + 24);
    ctx.restore();
  }

  // ---------- 闲章印语 ----------
  const TONE_SEALS = { "豪迈": "击楫", "温婉": "枕流", "清朗": "观澜", "深情": "掬月" };
  const SEAL_POOL = ["栖川", "听雨", "星屿", "渡口", "拾光", "江月"];

  function drawToneSeal(ctx, work, topLine) {
    if (!topLine || !topLine.text) return;
    const serial = String(work.serial || 0).padStart(3, "0");
    const tone = (work.poem && work.poem.tone) || "";
    const word = TONE_SEALS[tone] || SEAL_POOL[parseInt(serial, 10) % SEAL_POOL.length];
    ctx.save();
    ctx.font = topLine.font;
    const w = ctx.measureText(topLine.text).width;
    const sx = W - 120 - w - 96, sy = topLine.y - 30;
    ctx.globalAlpha = 0.93;
    ctx.fillStyle = "#b33a2b";
    roundRect(ctx, sx, sy, 60, 60, 9);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,240,230,.8)";
    ctx.lineWidth = 2;
    roundRect(ctx, sx + 5, sy + 5, 50, 50, 6);
    ctx.stroke();
    ctx.fillStyle = "#fdf3ea";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '25px "LXGW WenKai", serif';
    ctx.fillText(word[0], sx + 30, sy + 18);
    ctx.fillText(word[1], sx + 30, sy + 43);
    ctx.restore();
  }

  // ---------- 主入口 ----------
  // opts.fontBudgetMs / imageBudgetMs：字体、AI 底图最多各等多久；超时先用系统字体 /
  // 代码底图出卡（返回值里 fonts / image 为 false），调用方可在资源到齐后重画。
  async function render(canvas, work, styleId, opts) {
    opts = opts || {};
    const fonts = await ensureFonts(
      (work.poem && work.poem.lines || []).join("") + (work.keyword || ""), styleId, opts.fontBudgetMs);
    const ctx = canvas.getContext("2d");
    const rand = mulberry32(hashString(styleId + "#" + (work.serial || work.id || "") + (work.keyword || "")));

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (opts.mini) ctx.scale(canvas.width / W, canvas.height / H);
    ctx.clearRect(0, 0, W, H);

    // AI 底图（云端原图较大，给个时间预算，超时先用代码底图）
    let aiImg = null;
    let image = true;
    if (work.image_url && !opts.noImage) {
      const pending = loadImage(work.image_url);
      if (opts.imageBudgetMs) {
        let timer;
        aiImg = await Promise.race([pending, new Promise(resolve => { timer = setTimeout(() => resolve("timeout"), opts.imageBudgetMs); })]);
        clearTimeout(timer);
        if (aiImg === "timeout") { aiImg = null; image = false; }
      } else {
        aiImg = await pending;
      }
    }
    paintBackground(ctx, work, styleId, aiImg, rand);
    (PAINTERS[styleId] || PAINTERS.shuimo)(ctx, work, rand);
    drawFortuneSeal(ctx, work, styleId, opts);
    drawLogo(ctx, styleId);
    footer(ctx, work, styleId, opts);
    if (opts.qrUrl) drawQrBlock(ctx, opts.qrUrl, styleId, opts);
    ctx.restore();
    return { fonts, image };
  }

  // ---------- 明信片背面：邮票 + 邮戳 + 寄语区 ----------
  function renderBack(canvas, work, styleId, opts) {
    opts = opts || {};
    const rand = mulberry32(hashString("back#" + (work.serial || work.id || "") + styleId));
    return ensureFonts((work.poem && work.poem.lines || []).join("") + (work.keyword || ""), styleId, opts.fontBudgetMs).then((fonts) => {
      const ctx = canvas.getContext("2d");
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (opts.mini) ctx.scale(canvas.width / W, canvas.height / H);
      // 米白纸底 + 纹理
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, "#f4edda");
      bg.addColorStop(0.55, "#efe6cf");
      bg.addColorStop(1, "#e7dabe");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.5;
      drawPaperTexture(ctx, rand);
      ctx.globalAlpha = 1;
      const ink = "rgba(56,46,30,.9)";
      const faint = "rgba(56,46,30,.42)";
      const stamp = "rgba(158,60,40,.85)";
    const ev = (window.APP_CONFIG && window.APP_CONFIG.event) || {};

      // 左上：关键词标签
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const kw = work.keyword ? "「" + work.keyword + "」" : "「水韵灵签」";
      ctx.font = '34px "LXGW WenKai", serif';
      ctx.fillStyle = stamp;
      ctx.fillText(kw, 120, 150);
      // 大编号水印
      ctx.font = '44px "LXGW WenKai Mono", Consolas, monospace';
      ctx.fillStyle = "rgba(56,46,30,.28)";
      ctx.fillText("#" + String(work.serial || 0).padStart(3, "0"), W - 420, 108);

      // 中央分隔线
      ctx.strokeStyle = faint;
      ctx.lineWidth = 2;
      ctx.setLineDash([16, 12]);
      ctx.beginPath();
      ctx.moveTo(W / 2, 210);
      ctx.lineTo(W / 2, H - 170);
      ctx.stroke();
      ctx.setLineDash([]);

      // 左半：四句诗（藏头字朱砂）+ 题跋
      const lx = 124;
      let ly = 268;
      const lines = (work.poem && work.poem.lines) || [];
      lines.forEach((line, i) => {
        ctx.font = '60px "LXGW WenKai", serif';
        ctx.fillStyle = ink;
        ctx.fillText(line, lx, ly);
        if (work.poem_style === "head") {
          const hl = hlIndexFor(work, i, line);
          if (hl >= 0) {
            const cx = lx + ctx.measureText(line.slice(0, hl)).width;
            ctx.fillStyle = stamp;
            ctx.fillText(line[hl], cx, ly);
          }
        }
        ly += 150;
      });
      ctx.font = '34px "LXGW WenKai Mono", Consolas, monospace';
      ctx.fillStyle = "rgba(90,60,35,.8)";
      ctx.fillText(work.poem && work.poem.comment ? work.poem.comment : "// 以水为墨，以 0 与 1 为舟", lx, ly + 18);

      // 右半：横线书写区
      ctx.strokeStyle = "rgba(56,46,30,.3)";
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        const ry = 340 + i * 130;
        ctx.beginPath();
        ctx.moveTo(W / 2 + 64, ry);
        ctx.lineTo(W - 140, ry);
        ctx.stroke();
      }

      // 右下：署名 + 日期 + 位数
      ctx.textAlign = "right";
      if (work.name) {
        ctx.font = '46px "LXGW WenKai", serif';
        ctx.fillStyle = "rgba(140,60,45,.95)";
        ctx.fillText("—— " + work.name, W - 140, H - 300);
      }
      ctx.font = '32px "LXGW WenKai Mono", Consolas, monospace';
      ctx.fillStyle = faint;
      const backDate = work.date || ev.date;
      if (backDate) ctx.fillText(backDate, W - 140, H - 232);
      if (work.counter_text) {
        ctx.fillText(work.counter_text, W - 140, H - 178);
      }

      // 邮票（右上，锯齿边）
      const stW = 210, stH = 250, stX = W - stW - 74, stY = 96;
      ctx.save();
      ctx.fillStyle = "#fbf7ee";
      ctx.strokeStyle = "rgba(56,46,30,.35)";
      ctx.lineWidth = 2;
      roundRect(ctx, stX, stY, stW, stH, 6);
      ctx.fill();
      ctx.stroke();
      // 锯齿：边缘打孔
      ctx.fillStyle = "#efe6cf";
      for (let i = 0; i <= 8; i++) {
        const px = stX + (stW / 8) * i;
        ctx.beginPath(); ctx.arc(px, stY, 9, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(px, stY + stH, 9, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = 0; i <= 10; i++) {
        const py = stY + (stH / 10) * i;
        ctx.beginPath(); ctx.arc(stX, py, 9, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(stX + stW, py, 9, 0, Math.PI * 2); ctx.fill();
      }
      // 票面：徽标（可选）+ 面值
      if (CardRenderer._logo) {
        const lg = CardRenderer._logo;
        const lw = 110, lh = lw * lg.height / lg.width;
        ctx.drawImage(lg, stX + (stW - lw) / 2, stY + 52, lw, lh);
      } else {
        // 没有徽标时画一枚水滴，票面不留空
        ctx.save();
        ctx.translate(stX + stW / 2, stY + 116);
        ctx.fillStyle = "rgba(158,60,40,.82)";
        ctx.beginPath();
        ctx.moveTo(0, -62);
        ctx.bezierCurveTo(-14, -36, -40, -12, -40, 14);
        ctx.arc(0, 14, 40, Math.PI, 0, true);
        ctx.bezierCurveTo(40, -12, 14, -36, 0, -62);
        ctx.fill();
        ctx.fillStyle = "rgba(56,46,30,.6)";
        ctx.font = '22px "LXGW WenKai Mono", monospace';
        ctx.textAlign = "center";
        ctx.fillText("</>", 0, 22);
        ctx.restore();
      }
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.font = '26px "LXGW WenKai", serif';
      ctx.fillText(String(ev.series || "水韵诗笺").slice(0, 7), stX + stW / 2, stY + 196);
      ctx.font = '22px "LXGW WenKai Mono", monospace';
      ctx.fillText("纪念票 · 8分", stX + stW / 2, stY + 228);
      ctx.restore();

      // 邮戳（骑缝在邮票左下）
      ctx.save();
      ctx.translate(stX - 36, stY + stH + 26);
      ctx.rotate(-0.14);
      ctx.strokeStyle = stamp;
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(0, 0, 96, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 78, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = stamp;
      ctx.textAlign = "center";
      ctx.font = '26px "LXGW WenKai Mono", monospace';
      ctx.fillText(work.date || ev.date || ev.title || "水韵诗笺", 0, -34);
      ctx.font = '22px "LXGW WenKai Mono", monospace';
      ctx.fillText(String(ev.schoolEn || "CAMPUS POST").slice(0, 12), 0, 4);
      ctx.fillText(String(ev.school || ev.college || ev.title || "水韵诗笺").slice(0, 7), 0, 40);
      ctx.restore();

      // 底部出品行
      ctx.fillStyle = "rgba(56,46,30,.55)";
      ctx.textAlign = "center";
      ctx.font = '28px "LXGW WenKai", serif';
      ctx.fillText("此笺由 AI 执笔 · " + (work.commit_label || ev.commitLabel || "commit · AI 水韵诗笺") + (ev.college ? " · " + ev.college + "出品" : ""), W / 2, H - 92);
      ctx.restore();
      return { fonts };
    });
  }

  const _imgCache = new Map();
  function loadImage(url) {
    if (_imgCache.has(url)) return _imgCache.get(url);
    const promise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
    _imgCache.set(url, promise);
    return promise;
  }

  // ---------- 12 个新风格：统一居中排版，差异在底图与配色 ----------
  Object.assign(PAINTERS, {
    xinjian: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#4a3820",
      lineFont: '92px "Noto Serif SC", serif', lineColor: "#3a2c18",
      hlColor: "#8a2b1e", startY: 430, gap: 162,
      commentFont: '40px "LXGW WenKai Mono", monospace', commentColor: "rgba(90,60,35,.85)",
    }),
    qinglv: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#1d4d40",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#1d4d40",
      hlColor: "#8a2b1e", startY: 430, gap: 162,
      commentFont: '40px "LXGW WenKai", serif', commentColor: "rgba(29,77,64,.85)",
      divider: "▚▚▚", dividerColor: "rgba(29,77,64,.5)",
    }),
    dunhuang: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#ffd98a",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#ffe9bd",
      lineGlow: "rgba(216,150,60,.6)", hlColor: "#ff9a5a",
      startY: 430, gap: 162,
      commentFont: '40px "LXGW WenKai Mono", monospace', commentColor: "rgba(255,201,110,.9)",
    }),
    sakura: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#fff0f6",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#ffe9f2",
      lineGlow: "rgba(255,201,223,.6)", hlColor: "#ff8ab8",
      startY: 430, gap: 162, commentColor: "rgba(255,201,223,.9)",
    }),
    sunset: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#fff2d0",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#fff2d0",
      lineGlow: "rgba(255,179,64,.55)", hlColor: "#ffc94a",
      startY: 430, gap: 162, commentColor: "rgba(255,201,110,.9)",
    }),
    neonrain: makeCenterPainter({
      titleFont: '84px "Noto Sans SC", sans-serif', titleColor: "#8fd8ff",
      lineFont: '92px "Noto Sans SC", sans-serif', lineColor: "#e8f6ff",
      lineGlow: "rgba(0,229,255,.6)", hlColor: "#ff2ec4",
      startY: 430, gap: 162, commentColor: "rgba(0,229,255,.9)",
    }),
    bingxue: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#eef4fb",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#f2f7fc",
      lineGlow: "rgba(223,234,245,.5)", hlColor: "#8fb8dd",
      startY: 430, gap: 162, commentColor: "rgba(223,234,245,.85)",
    }),
    changan: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#ffd98a",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#ffe9bd",
      lineGlow: "rgba(255,160,70,.55)", hlColor: "#ff9a5a",
      startY: 430, gap: 162, commentColor: "rgba(255,201,110,.9)",
    }),
    startrail: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#e8f2ff",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#eef4ff",
      lineGlow: "rgba(160,200,255,.5)", hlColor: "#8fd8ff",
      startY: 430, gap: 162, commentColor: "rgba(160,200,255,.9)",
    }),
    aurora: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#f0fbff",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#f0fff9",
      lineGlow: "rgba(74,255,196,.5)", hlColor: "#7b5cff",
      startY: 430, gap: 162, commentColor: "rgba(127,230,200,.9)",
    }),
    qiuri: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#ffe9c4",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#ffe9c4",
      lineGlow: "rgba(255,220,150,.4)", hlColor: "#ff9a5a",
      startY: 430, gap: 162, commentColor: "rgba(255,233,196,.85)",
    }),
    jianji: makeCenterPainter({
      titleFont: '84px "LXGW WenKai Medium", serif', titleColor: "#2e2e2a",
      lineFont: '92px "LXGW WenKai", serif', lineColor: "#2e2e2a",
      hlColor: "#8a2b1e", startY: 430, gap: 162,
      commentFont: '40px "LXGW WenKai", serif', commentColor: "rgba(70,70,64,.85)",
    }),
    guochao: makeCenterPainter({
      titleFont: '84px "Noto Serif SC", serif', titleColor: "#ffd98a",
      lineFont: '96px "Noto Serif SC", serif', lineColor: "#ffe9bd",
      lineGlow: "rgba(255,74,106,.55)", hlColor: "#00e5ff",
      startY: 430, gap: 162, commentColor: "rgba(255,201,110,.9)",
    }),
    dianying: makeCenterPainter({
      titleFont: '80px "Noto Serif SC", serif', titleColor: "#f5ecd8",
      lineFont: '88px "Noto Serif SC", serif', lineColor: "#f5ecd8",
      lineGlow: "rgba(255,190,110,.5)", hlColor: "#ffaa5e",
      startY: 440, gap: 158, commentColor: "rgba(245,236,216,.8)",
    }),
    mengjing: makeCenterPainter({
      titleFont: '84px "LXGW WenKai Medium", serif', titleColor: "#ffffff",
      lineFont: '92px "LXGW WenKai", serif', lineColor: "#f6f0ff",
      lineGlow: "rgba(255,154,213,.55)", hlColor: "#7b5cff",
      startY: 430, gap: 162, commentColor: "rgba(255,214,240,.9)",
    }),
    dongman: makeCenterPainter({
      titleFont: '84px "Noto Sans SC", sans-serif', titleColor: "#ffffff",
      lineFont: '92px "Noto Sans SC", sans-serif', lineColor: "#ffffff",
      lineGlow: "rgba(140,200,255,.6)", hlColor: "#ffcf5e",
      startY: 430, gap: 162, commentColor: "rgba(200,230,255,.9)",
    }),
  });

  // 徽标预加载（可选：把活动徽标放到 web/assets/logo.png，没有则自动跳过）
  const api = { render, renderBack, W, H, ensureFonts, _logo: null };
  (function tryLogo() {
    const img = new Image();
    img.onload = function () { api._logo = img; };
    img.src = "/assets/logo.png";
  })();

  return api;
})();
