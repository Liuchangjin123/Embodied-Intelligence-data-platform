(function () {
  "use strict";

  /* 数据预览工作台（参考 lerobot-studio）：多相机同步回放 + 统一时间轴 + 标注 */

  var root =
    document.getElementById("preview-root") || document.getElementById("annotate-root");
  var fileId = root ? root.dataset.fileId : null;

  /* 全局脚本错误可视化（仅在媒体区未渲染时提示） */
  window.addEventListener("error", function (event) {
    var grid = document.getElementById("video-grid");
    if (grid && grid.innerHTML === "") {
      grid.innerHTML =
        '<div class="video-empty">脚本错误：' +
        escapeHtml(event.message || "未知错误") +
        "</div>";
    }
  });

  var COLORS = [
    "#2563eb", "#16a34a", "#f97316", "#a855f7", "#ef4444",
    "#0e8aa8", "#d97706", "#4b63c9", "#059669", "#db2777",
    "#0891b2", "#7c3aed", "#ea580c", "#15803d", "#be123c", "#475569",
  ];

  var state = {
    meta: null,
    episode: null,
    episodeIndex: 0,
    cursorFrame: 0,
    numFrames: 0,
    playing: false,
    muted: true,
    players: [], // [{el, clip}]
  };

  var els = {
    wbTitle: document.getElementById("wb-title"),
    mediaView: document.getElementById("media-view"),
    lerobotView: document.getElementById("lerobot-view"),
    mcapView: document.getElementById("mcap-view"),
    episodePicker: document.getElementById("episode-picker"),
    videoGrid: document.getElementById("video-grid"),
    episodeSelect: document.getElementById("episode-select"),
    btnPlay: document.getElementById("btn-play"),
    btnPrev: document.getElementById("btn-prev-frame"),
    btnNext: document.getElementById("btn-next-frame"),
    btnMute: document.getElementById("btn-mute"),
    timeline: document.getElementById("timeline"),
    framePos: document.getElementById("frame-pos"),
    timePos: document.getElementById("time-pos"),
    speedSelect: document.getElementById("speed-select"),
    tabHead: document.getElementById("tab-head"),
    stateCanvas: document.getElementById("state-canvas"),
    actionCanvas: document.getElementById("action-canvas"),
    stateLegend: document.getElementById("state-legend"),
    actionLegend: document.getElementById("action-legend"),
    stateTable: document.getElementById("state-table"),
    actionTable: document.getElementById("action-table"),
    mcapSummary: document.getElementById("mcap-summary"),
    channelTbody: document.getElementById("channel-tbody"),
  };

  /* ---------- 工具 ---------- */

  function escapeHtml(text) {
    var div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  function formatSize(bytes) {
    if (!bytes || bytes < 0) return "--";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " MB";
    return (bytes / 1073741824).toFixed(2) + " GB";
  }

  async function fetchJson(url) {
    var response = await fetch(url, { credentials: "same-origin" });
    return response.json();
  }

  /* ---------- 标题 ---------- */

  function renderTitle(meta) {
    var type = meta.file_type === "lerobot" ? "LeRobot" : "MCAP";
    els.wbTitle.textContent =
      meta.name + " · " + type + " · " + formatSize(meta.size_bytes);
  }

  /* ---------- 曲线绘制 ---------- */

  function drawChart(canvas, seriesList, legendEl, cursorFrame) {
    var ctx = canvas.getContext("2d");
    var width = canvas.clientWidth || 600;
    var height = canvas.height;
    canvas.width = width;
    ctx.clearRect(0, 0, width, height);

    if (!seriesList || seriesList.length === 0 || seriesList[0].values.length === 0) {
      ctx.fillStyle = "#9ca3af";
      ctx.font = "12px sans-serif";
      ctx.fillText("暂无数据", 12, height / 2);
      legendEl.innerHTML = "";
      return;
    }

    var n = seriesList[0].values.length;
    var min = Infinity;
    var max = -Infinity;
    seriesList.forEach(function (s) {
      s.values.forEach(function (v) {
        if (v < min) min = v;
        if (v > max) max = v;
      });
    });
    if (min === max) { min -= 1; max += 1; }
    var pad = (max - min) * 0.08;
    min -= pad;
    max += pad;

    var padBox = { l: 42, r: 10, t: 10, b: 16 };
    var plotW = width - padBox.l - padBox.r;
    var plotH = height - padBox.t - padBox.b;

    ctx.strokeStyle = "#e5e7eb";
    ctx.fillStyle = "#9ca3af";
    ctx.font = "10px sans-serif";
    ctx.lineWidth = 1;
    for (var g = 0; g <= 3; g += 1) {
      var gy = padBox.t + (plotH * g) / 3;
      ctx.beginPath();
      ctx.moveTo(padBox.l, gy);
      ctx.lineTo(width - padBox.r, gy);
      ctx.stroke();
      ctx.fillText((max - ((max - min) * g) / 3).toFixed(2), 4, gy + 3);
    }

    function xOf(i) { return padBox.l + (n === 1 ? plotW / 2 : (plotW * i) / (n - 1)); }
    function yOf(v) { return padBox.t + plotH - ((v - min) / (max - min)) * plotH; }

    seriesList.forEach(function (s, idx) {
      ctx.strokeStyle = COLORS[idx % COLORS.length];
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      s.values.forEach(function (v, i) {
        if (i === 0) ctx.moveTo(xOf(i), yOf(v));
        else ctx.lineTo(xOf(i), yOf(v));
      });
      ctx.stroke();
    });

    if (cursorFrame != null && cursorFrame >= 0 && cursorFrame < n) {
      var cx = xOf(cursorFrame);
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, padBox.t);
      ctx.lineTo(cx, padBox.t + plotH);
      ctx.stroke();
    }

    legendEl.innerHTML = seriesList
      .map(function (s, idx) {
        return (
          '<span class="legend-item"><i style="background:' +
          COLORS[idx % COLORS.length] + '"></i>' + escapeHtml(s.name) + "</span>"
        );
      })
      .join("");
  }

  function toSeries(values, prefix) {
    return (values || []).map(function (dim, idx) {
      return { name: prefix + "_" + idx, values: dim };
    });
  }

  function renderCharts() {
    drawChart(els.stateCanvas, state.seriesState, els.stateLegend, state.cursorFrame);
    drawChart(els.actionCanvas, state.seriesAction, els.actionLegend, state.cursorFrame);
    renderFrameTables();
    renderTimeline();
  }

  function renderFrameTables() {
    if (!state.episode) return;
    var frame = Math.min(state.cursorFrame, state.numFrames - 1);
    function fill(table, series) {
      if (!series || !series.length) {
        table.innerHTML = '<tr><td colspan="2">暂无数据</td></tr>';
        return;
      }
      table.innerHTML = series
        .map(function (s) {
          var v = s.values[frame];
          return (
            "<tr><td>" + escapeHtml(s.name) +
            '</td><td class="value-cell">' +
            (v == null ? "--" : Number(v).toFixed(4)) + "</td></tr>"
          );
        })
        .join("");
    }
    fill(els.stateTable, state.seriesState);
    fill(els.actionTable, state.seriesAction);
  }

  /* ---------- 时间轴 / 播放控制 ---------- */

  function renderTimeline() {
    var frame = Math.min(state.cursorFrame, Math.max(state.numFrames - 1, 0));
    els.timeline.max = String(Math.max(state.numFrames - 1, 0));
    els.timeline.value = String(frame);
    els.framePos.textContent = "帧 " + (state.numFrames ? frame + 1 : "--") + " / " + state.numFrames;
    var fps = state.meta && state.meta.fps ? state.meta.fps : 30;
    els.timePos.textContent =
      (frame / fps).toFixed(2) + "s / " + (state.numFrames / fps).toFixed(2) + "s";
  }

  function relTime() {
    var main = state.players[0];
    if (!main) return 0;
    var from = main.clip && main.clip.from_timestamp ? main.clip.from_timestamp : 0;
    return Math.max(0, main.el.currentTime - from);
  }

  function seekAll(rel) {
    state.players.forEach(function (p) {
      var from = p.clip && p.clip.from_timestamp ? p.clip.from_timestamp : 0;
      try {
        p.el.currentTime = from + rel;
      } catch (err) { /* 元数据未就绪时忽略 */ }
    });
  }

  function setFrame(frame) {
    frame = Math.max(0, Math.min(frame, state.numFrames - 1));
    var fps = state.meta && state.meta.fps ? state.meta.fps : 30;
    state.cursorFrame = frame;
    seekAll(frame / fps);
    renderCharts();
  }

  function setPlaying(playing) {
    state.playing = playing;
    els.btnPlay.classList.toggle("playing", playing);
    els.btnPlay.innerHTML = playing
      ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"></path></svg>'
      : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"></path></svg>';
    state.players.forEach(function (p) {
      if (playing) {
        p.el.play().catch(function () { /* 自动播放限制时忽略 */ });
      } else {
        p.el.pause();
      }
    });
  }

  function togglePlay() {
    setPlaying(!state.playing);
  }

  function applySpeed() {
    var rate = parseFloat(els.speedSelect.value) || 1;
    state.players.forEach(function (p) {
      p.el.playbackRate = rate;
    });
  }

  /* 主视频 timeupdate → 时间轴/游标同步（lerobot-studio 的多模态时间对齐） */
  function onMainTimeUpdate() {
    if (!state.players.length || !state.numFrames) return;
    var fps = state.meta && state.meta.fps ? state.meta.fps : 30;
    var frame = Math.round(relTime() * fps);
    frame = Math.max(0, Math.min(frame, state.numFrames - 1));
    if (frame !== state.cursorFrame) {
      state.cursorFrame = frame;
      renderCharts();
    } else {
      renderTimeline();
    }
    // 校正其他视频漂移
    var mainRel = relTime();
    state.players.slice(1).forEach(function (p) {
      var from = p.clip && p.clip.from_timestamp ? p.clip.from_timestamp : 0;
      var drift = Math.abs(p.el.currentTime - (from + mainRel));
      if (drift > 0.25) {
        p.el.currentTime = from + mainRel;
      }
    });
    if (state.playing && p0Ended()) {
      setPlaying(false);
    }
  }

  function p0Ended() {
    var main = state.players[0];
    return Boolean(main && main.el.ended);
  }

  /* ---------- 视频网格（多相机并排） ---------- */

  function attachPlayer(index, clip) {
    var p = state.players[index];
    if (!p) return;
    p.clip = clip;
    p.el.src = clip.url;
    p.el.onloadedmetadata = function () {
      var from = clip.from_timestamp || 0;
      if (from > 0) {
        p.el.currentTime = from;
      }
      applySpeed();
      if (state.playing) {
        p.el.play().catch(function () {});
      }
    };
    p.el.ontimeupdate = function () {
      if (index === 0) onMainTimeUpdate();
    };
  }

  function gridClassFor(count) {
    // 按视频路数动态排版：1 路居中、2/3/4 路各占一行或 2x2、5-6 路三列、7+ 路四列
    if (count <= 1) return "grid-1";
    if (count === 2) return "grid-2";
    if (count === 3) return "grid-3";
    if (count === 4) return "grid-4";
    if (count <= 6) return "grid-6";
    return "grid-many";
  }

  function renderVideoGrid(clips) {
    els.videoGrid.innerHTML = "";
    state.players = [];

    if (!clips || clips.length === 0) {
      els.mediaView.hidden = false;
      els.videoGrid.className = "wb-videos panel";
      els.videoGrid.innerHTML = '<div class="video-empty">暂无视频数据</div>';
      return;
    }
    els.mediaView.hidden = false;
    els.videoGrid.className = "wb-videos panel " + gridClassFor(clips.length);

    clips.forEach(function (clip, idx) {
      var cell = document.createElement("div");
      cell.className = "video-cell";

      var head = document.createElement("div");
      head.className = "video-cell-head";
      var select = document.createElement("select");
      select.className = "filter-select";
      clips.forEach(function (c, i) {
        var opt = document.createElement("option");
        opt.value = String(i);
        opt.textContent = c.camera;
        opt.selected = i === idx;
        select.appendChild(opt);
      });

      var video = document.createElement("video");
      video.preload = "metadata";
      video.muted = state.muted;
      video.title = "双击全屏";
      video.addEventListener("dblclick", function () {
        if (document.fullscreenElement) {
          document.exitFullscreen();
        } else if (video.requestFullscreen) {
          video.requestFullscreen();
        }
      });

      head.appendChild(select);
      cell.appendChild(head);
      cell.appendChild(video);
      els.videoGrid.appendChild(cell);

      state.players.push({ el: video, clip: clip });
      select.addEventListener("change", function () {
        attachPlayer(idx, clips[parseInt(select.value, 10) || 0]);
      });
      attachPlayer(idx, clip);
    });
  }

  /* ---------- Episode ---------- */

  function renderEpisodeOptions() {
    var episodes = state.meta.episodes || [];
    els.episodeSelect.innerHTML = episodes
      .map(function (ep) {
        return (
          '<option value="' + ep.index + '"' +
          (ep.index === state.episodeIndex ? " selected" : "") +
          ">EP " + ep.index +
          (ep.length ? " · " + ep.length + " 帧" : "") + "</option>"
        );
      })
      .join("");
  }

  async function loadEpisode(index) {
    setPlaying(false);
    state.episodeIndex = index;
    state.cursorFrame = 0;
    renderEpisodeOptions();

    var episodes = state.meta.episodes || [];
    var current = null;
    episodes.forEach(function (ep) {
      if (ep.index === index) current = ep;
    });
    var clips = (current && current.videos) || [];
    if (clips.length === 0) {
      clips = state.meta.videos || [];
    }
    renderVideoGrid(clips);

    var data = await fetchJson("/api/preview/" + fileId + "/episode/" + index);
    if (data.error) {
      state.episode = null;
      state.numFrames = 0;
      els.stateLegend.textContent = data.error;
      return;
    }
    state.episode = data;
    state.numFrames = data.num_frames || 0;
    state.seriesState = toSeries(data.state, "state");
    state.seriesAction = toSeries(data.action, "action");
    renderCharts();
  }

  els.episodeSelect.addEventListener("change", function () {
    loadEpisode(parseInt(els.episodeSelect.value, 10) || 0);
    loadAnnReadonly();
  });

  /* ---------- 播放控制事件 ---------- */

  els.btnPlay.addEventListener("click", togglePlay);
  els.btnMute.addEventListener("click", function () {
    state.muted = !state.muted;
    state.players.forEach(function (p) {
      p.el.muted = state.muted;
    });
    els.btnMute.classList.toggle("playing", !state.muted);
    els.btnMute.title = state.muted ? "取消静音" : "静音";
  });
  els.btnPrev.addEventListener("click", function () {
    setPlaying(false);
    setFrame(state.cursorFrame - 1);
  });
  els.btnNext.addEventListener("click", function () {
    setPlaying(false);
    setFrame(state.cursorFrame + 1);
  });
  els.timeline.addEventListener("input", function () {
    setFrame(parseInt(els.timeline.value, 10) || 0);
  });
  els.speedSelect.addEventListener("change", applySpeed);

  document.addEventListener("keydown", function (event) {
    if (els.mediaView.hidden) return;
    var tag = (event.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (event.code === "Space") {
      event.preventDefault();
      togglePlay();
    } else if (event.code === "ArrowLeft") {
      event.preventDefault();
      setPlaying(false);
      setFrame(state.cursorFrame - 1);
    } else if (event.code === "ArrowRight") {
      event.preventDefault();
      setPlaying(false);
      setFrame(state.cursorFrame + 1);
    }
  });

  /* ---------- 标签页 ---------- */

  els.tabHead.addEventListener("click", function (event) {
    var btn = event.target.closest(".tab-btn");
    if (!btn) return;
    els.tabHead.querySelectorAll(".tab-btn").forEach(function (node) {
      node.classList.remove("active");
    });
    btn.classList.add("active");
    var name = btn.dataset.tab;
    document.querySelectorAll("[data-tab-pane]").forEach(function (pane) {
      pane.hidden = pane.dataset.tabPane !== name;
    });
    if (name === "state" || name === "action") {
      renderCharts();
    }
  });

  /* ---------- MCAP 结构 ---------- */

  function drawMcapTimeline(channels, durationS) {
    var canvas = document.getElementById("mcap-timeline");
    if (!canvas || channels.length === 0) return;
    var ctx = canvas.getContext("2d");
    var width = canvas.clientWidth || 600;
    var rowH = 24;
    var padL = 170;
    var padR = 12;
    var padT = 10;
    var padB = 20;
    var height = padT + channels.length * rowH + padB;
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);

    var plotW = width - padL - padR;
    var duration = durationS && durationS > 0 ? durationS : 1;

    // 时间刻度
    ctx.strokeStyle = "#e5e7eb";
    ctx.fillStyle = "#9ca3af";
    ctx.font = "10px sans-serif";
    for (var g = 0; g <= 4; g += 1) {
      var gx = padL + (plotW * g) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + channels.length * rowH);
      ctx.stroke();
      ctx.fillText((duration * g / 4).toFixed(1) + "s", gx - 10, height - 6);
    }

    channels.forEach(function (ch, idx) {
      var y = padT + idx * rowH + rowH / 2;

      // 通道名
      ctx.fillStyle = "#374151";
      ctx.font = "11px sans-serif";
      var label = ch.topic.length > 24 ? ch.topic.slice(0, 23) + "…" : ch.topic;
      ctx.fillText(label, 6, y + 3);

      // 消息时间点
      ctx.fillStyle = COLORS[idx % COLORS.length];
      (ch.times || []).forEach(function (t) {
        var x = padL + (Math.min(t, duration) / duration) * plotW;
        ctx.fillRect(x - 1, y - 6, 2, 12);
      });
    });
  }

  function renderMcap(meta) {
    var cards = [
      ["Profile", meta.profile || "未指定"],
      ["Library", meta.library || "--"],
      ["Schema 数", (meta.schemas || []).length],
      ["Channel 数", (meta.channels || []).length],
      ["消息总数", meta.message_total != null ? meta.message_total : "--"],
    ];
    if (meta.time_range && meta.time_range.duration_s != null) {
      cards.push(["消息时长", meta.time_range.duration_s.toFixed(3) + " s"]);
    }

    els.mcapSummary.innerHTML = cards
      .map(function (card) {
        return (
          '<div class="mcap-card"><span class="label">' + escapeHtml(card[0]) +
          '</span><span class="value">' + escapeHtml(card[1]) + "</span></div>"
        );
      })
      .join("");

    var channels = meta.channels || [];
    drawMcapTimeline(channels, meta.time_range && meta.time_range.duration_s);

    if (channels.length === 0) {
      els.channelTbody.innerHTML =
        '<tr class="empty-row"><td colspan="5"><div class="empty-state"><p>未发现通道记录</p></div></td></tr>';
      return;
    }
    els.channelTbody.innerHTML = channels
      .map(function (ch) {
        return (
          "<tr><td>" + escapeHtml(ch.topic) + "</td><td>" +
          escapeHtml(ch.schema_name || "--") + "</td><td>" +
          escapeHtml(ch.schema_encoding || "--") + "</td><td>" +
          escapeHtml(ch.message_encoding || "--") + "</td><td>" +
          escapeHtml(ch.message_count) + "</td></tr>"
        );
      })
      .join("");
  }

  /* ---------- 初始化 ---------- */

  function applyLayout(fileType) {
    // 按文件类型适配：LeRobot 显示 Episode/轨迹分析，MCAP 显示结构/时间线/通道
    var isLerobot = fileType === "lerobot";
    els.lerobotView.hidden = !isLerobot;
    els.mcapView.hidden = isLerobot;
    els.episodePicker.hidden = !isLerobot;
  }

  async function init() {
    try {
      if (!fileId) {
        els.wbTitle.textContent = "页面初始化失败：缺少数据 ID";
        return;
      }
      var meta = await fetchJson("/api/preview/" + fileId + "/meta");
      if (meta.error) {
        els.wbTitle.textContent = meta.error;
        return;
      }
      state.meta = meta;
      renderTitle(meta);
      applyLayout(meta.file_type);

      if (meta.file_type === "lerobot") {
        var first = (meta.episodes && meta.episodes.length > 0)
          ? meta.episodes[0].index
          : 0;
        await loadEpisode(first);
      } else {
        renderMcap(meta);

        // 视频通道 → 多相机视频网格
        var clips = (meta.channels || [])
          .filter(function (ch) { return ch.video_url; })
          .map(function (ch) {
            return { camera: ch.topic, url: ch.video_url, from_timestamp: 0 };
          });
        renderVideoGrid(clips);
        if (meta.time_range && meta.time_range.duration_s) {
          state.numFrames = Math.max(
            1,
            Math.round(meta.time_range.duration_s * (meta.fps || 30))
          );
        }
        renderTimeline();
      }
    } catch (err) {
      var msg = "加载失败：" + (err && err.message ? err.message : err);
      els.wbTitle.textContent = msg;
      els.mediaView.hidden = false;
      els.videoGrid.className = "wb-videos panel";
      els.videoGrid.innerHTML =
        '<div class="video-empty">' + escapeHtml(msg) + "</div>";
    }
  }

  /* 返回来源页（数据列表/标注详情等），无历史时兜底回数据列表 */
  document.getElementById("btn-back").addEventListener("click", function () {
    if (document.referrer && window.history.length > 1) {
      window.history.back();
    } else {
      window.location.href = "/dataset";
    }
  });

  /* ---------- 标注数据只读展示 ---------- */

  function renderAnnReadonly() {
    var box = document.getElementById("ann-readonly");
    var body = document.getElementById("ann-readonly-body");
    if (!box || !body) return;
    var ann = state.annReadonly;
    var has = ann && (ann.task_text || (ann.keyframes || []).length || (ann.segments || []).length);
    box.hidden = !has;
    if (!has) return;

    var html = "";
    if (ann.task_text) {
      var lines = ann.task_text.split("\n").filter(function (s) { return s.trim(); });
      html +=
        '<div class="ro-row"><span class="ro-label">任务描述</span><ul class="ro-subtasks">' +
        lines.map(function (s) { return "<li>" + escapeHtml(s) + "</li>"; }).join("") +
        "</ul></div>";
    }
    if ((ann.keyframes || []).length) {
      html +=
        '<div class="ro-row"><span class="ro-label">关键帧</span><div class="ro-chips">' +
        ann.keyframes
          .map(function (kf) {
            return (
              '<span class="ro-chip">帧 ' + kf.frame +
              (kf.note ? " · " + escapeHtml(kf.note) : "") + "</span>"
            );
          })
          .join("") +
        "</div></div>";
    }
    if ((ann.segments || []).length) {
      html +=
        '<div class="ro-row"><span class="ro-label">阶段分段</span><div class="ro-chips">' +
        ann.segments
          .map(function (seg) {
            return (
              '<span class="ro-chip seg">' + escapeHtml(seg.action || "分段") +
              " · 帧 " + (seg.start_frame != null ? seg.start_frame : "--") +
              "→" + (seg.end_frame != null ? seg.end_frame : "--") + "</span>"
            );
          })
          .join("") +
        "</div></div>";
    }
    body.innerHTML = html;
  }

  async function loadAnnReadonly() {
    try {
      var episode = state.meta && state.meta.file_type === "lerobot" ? state.episodeIndex : null;
      var url = "/api/annotations?data_file=" + encodeURIComponent(fileId);
      if (episode != null) url += "&episode_index=" + episode;
      var response = await fetch(url, { credentials: "same-origin" });
      var data = await response.json();
      state.annReadonly = data.annotation || null;
      renderAnnReadonly();
    } catch (err) {
      /* 只读展示失败静默 */
    }
  }

  /* 供标注面板使用的只读/命令 API */
  window.Workbench = {
    getMeta: function () {
      return state.meta;
    },
    getEpisodeIndex: function () {
      return state.episodeIndex;
    },
    getCursorFrame: function () {
      return state.cursorFrame;
    },
    getNumFrames: function () {
      return state.numFrames;
    },
    seekFrame: function (frame) {
      setPlaying(false);
      setFrame(frame);
    },
  };

  init();
  setTimeout(loadAnnReadonly, 150);
})();
