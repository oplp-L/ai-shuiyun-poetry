/* 三端共用：配置拉取、toast、低层水波背景动画 */
window.App = (function () {
  "use strict";

  let configPromise = null;

  function fetchConfig() {
    if (!configPromise) {
      configPromise = fetch("/api/config").then(r => r.json()).then(data => {
        window.APP_CONFIG = data;
        return data;
      });
    }
    return configPromise;
  }

  function toast(message, ms) {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove("show"), ms || 2600);
  }

  /* 低层水波背景：几条正弦波 + 缓漂的二进制水滴 */
  function startWaveBg(canvas) {
    const ctx = canvas.getContext("2d");
    let width = 0, height = 0, t = 0;
    const drops = [];
    function resize() {
      width = canvas.width = window.innerWidth * (window.devicePixelRatio || 1);
      height = canvas.height = window.innerHeight * (window.devicePixelRatio || 1);
    }
    window.addEventListener("resize", resize);
    resize();
    for (let i = 0; i < 26; i++) {
      drops.push({
        x: Math.random(), y: Math.random(),
        ch: Math.random() > 0.5 ? "1" : "0",
        speed: 0.04 + Math.random() * 0.12,
        size: 12 + Math.random() * 22,
        alpha: 0.04 + Math.random() * 0.09,
      });
    }
    (function frame() {
      t += 0.008;
      ctx.clearRect(0, 0, width, height);
      // 波带
      const bands = [
        { y: 0.72, amp: 26, len: 320, speed: 1.0, color: "rgba(79,159,196,.10)" },
        { y: 0.80, amp: 34, len: 260, speed: 1.6, color: "rgba(79,159,196,.13)" },
        { y: 0.88, amp: 42, len: 210, speed: 2.2, color: "rgba(79,159,196,.17)" },
      ];
      bands.forEach((band, bi) => {
        ctx.beginPath();
        ctx.moveTo(0, height);
        for (let x = 0; x <= width; x += 14) {
          const y = height * band.y
            + Math.sin(x / band.len + t * band.speed + bi * 2) * band.amp
            + Math.sin(x / band.len * 0.5 - t * band.speed * 0.7) * band.amp * 0.4;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(width, height);
        ctx.closePath();
        ctx.fillStyle = band.color;
        ctx.fill();
      });
      // 二进制水滴
      drops.forEach(drop => {
        drop.y += drop.speed * 0.004;
        if (drop.y > 1.05) { drop.y = -0.05; drop.x = Math.random(); drop.ch = Math.random() > 0.5 ? "1" : "0"; }
        ctx.font = drop.size + 'px "LXGW WenKai Mono", Consolas, monospace';
        ctx.fillStyle = "rgba(159,201,226," + drop.alpha + ")";
        ctx.fillText(drop.ch, drop.x * width, drop.y * height);
      });
      requestAnimationFrame(frame);
    })();
  }

  /* 生成动画的终端日志行 */
  function compileLines(work, stageNo, queuePos) {
    const kw = work ? (work.keyword || "水韵") : "";
    const lines = {
      0: ["$ shuiyun --poem \"" + kw + "\"", "排队中，前面还有 " + queuePos + " 位诗人…"],
      1: ["$ shuiyun --poem \"" + kw + "\"", "正在调取长江水汽…", "平仄校准中…", "笔尖落墨…"],
      2: ["正在研墨调色…", "渲染波光…", "约需 8 秒，慢工出细活"],
      3: ["装帧诗笺…", "落款、盖章、编号…"],
    };
    return lines[stageNo] || lines[1];
  }

  /* ---------- 古琴音效：WebAudio 现场合成，零素材 ----------
     pentatonic 五声音阶（宫商角徵羽），逐句上屏拨弦，出卡和弦。
     localStorage "shuiyun_mute" = "1" 时静音；观众首次点按后才建 AudioContext（浏览器策略）。 */
  let _actx = null;
  const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]; // C5 D5 E5 G5 A5 C6

  function muted() {
    try { return localStorage.getItem("shuiyun_mute") === "1"; } catch (e) { return false; }
  }

  function ensureCtx() {
    if (muted()) return null;
    try {
      if (!_actx) _actx = new (window.AudioContext || window.webkitAudioContext)();
      if (_actx.state === "suspended") _actx.resume();
      return _actx;
    } catch (e) { return null; }
  }

  function pluck(freq, when, vol, dur) {
    const ctx = _actx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const t = ctx.currentTime + (when || 0);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol || 0.14, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (dur || 1.1));
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + (dur || 1.1) + 0.05);
  }

  function chime(kind, idx) {
    const ctx = ensureCtx();
    if (!ctx) return;
    try {
      if (kind === "line") {
        pluck(PENTA[Math.min(idx || 0, PENTA.length - 1)], 0, 0.13);
      } else if (kind === "card") {
        // 出卡和弦：宫-角-徵 上行琶音
        pluck(PENTA[0], 0, 0.12, 1.6);
        pluck(PENTA[2], 0.09, 0.11, 1.6);
        pluck(PENTA[3], 0.18, 0.11, 1.8);
        pluck(PENTA[5], 0.27, 0.09, 2.0);
      } else if (kind === "flip") {
        pluck(PENTA[1], 0, 0.07, 0.5);
        pluck(PENTA[2], 0.05, 0.06, 0.5);
      } else if (kind === "tap") {
        pluck(PENTA[4], 0, 0.05, 0.25);
      }
    } catch (e) { /* 音效失败不影响主流程 */ }
  }

  function vibrate(ms) {
    try {
      if (navigator.vibrate && !muted()) navigator.vibrate(ms || 15);
    } catch (e) { /* 忽略 */ }
  }

  function toggleMute() {
    const now = muted() ? "0" : "1";
    try { localStorage.setItem("shuiyun_mute", now); } catch (e) { /* 忽略 */ }
    return !muted();
  }

  return { fetchConfig, toast, startWaveBg, compileLines, chime, vibrate, toggleMute, muted };
})();
