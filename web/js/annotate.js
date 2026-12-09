(function () {
  "use strict";

  var root = document.getElementById("annotate-root");
  var taskId = parseInt(root.dataset.taskId, 10);
  var fileId = parseInt(root.dataset.fileId, 10);

  var DEFAULT_SKILLS = ["Pick", "Place", "Move", "Rotate", "Push", "Pull", "Grasp", "Release"];
  var SKILL_COLORS = {
    Pick: "#10B981", Place: "#3B82F6", Move: "#8B5CF6", Rotate: "#F59E0B",
    Push: "#EF4444", Pull: "#EC4899", Grasp: "#06B6D4", Release: "#84CC16",
  };
  var VOCAB_COLORS = {};
  function skillColor(s) { return VOCAB_COLORS[s] || SKILL_COLORS[s] || "#6B7280"; }

  var state = {
    files: [], fileIndex: -1, task: null, dirty: false, saving: false,
    annotation: { task_name: "", init_scene_text: "", action_config: [] },
    skills: DEFAULT_SKILLS.slice(),
    history: { task_names: [], init_scenes: [], actions: [] },
    modal: { open: false, mode: "add", index: -1 },
  };

  function escapeHtml(t) {
    var d = document.createElement("div");
    d.textContent = String(t);
    return d.innerHTML;
  }
  function getCookie(name) {
    var p = document.cookie ? document.cookie.split(";") : [];
    for (var i = 0; i < p.length; i += 1) {
      var it = p[i].trim();
      if (it.indexOf(name + "=") === 0) return decodeURIComponent(it.substring(name.length + 1));
    }
    return "";
  }
  async function fetchJson(url) {
    var r = await fetch(url, { credentials: "same-origin" });
    return r.json();
  }
  function markDirty() { state.dirty = true; }
  function cursorFrame() { return window.Workbench ? window.Workbench.getCursorFrame() : 0; }
  function totalFrames() { return window.Workbench ? Math.max(window.Workbench.getNumFrames(), 1) : 1; }
  function currentEpisodeIndex() {
    var m = window.Workbench ? window.Workbench.getMeta() : null;
    return m && m.file_type === "lerobot" ? window.Workbench.getEpisodeIndex() : null;
  }
  function formatFrameRange(s, e) { return "第 " + s + "-" + e + " 帧 (" + (e - s) + "帧)"; }

  /* 数据列表 */
  function renderDataList() {
    var list = document.getElementById("data-drop-list");
    list.innerHTML = state.files.map(function (f, idx) {
      return '<button type="button" class="data-drop-item' + (idx === state.fileIndex ? " current" : "") +
        '" data-index="' + idx + '"><span class="dd-name">' + escapeHtml(f.name) + "</span>" +
        '<span class="dd-flag' + (f.has_annotation ? " done" : "") + '">' +
        (f.has_annotation ? "已标注" : "未标注") + "</span></button>";
    }).join("");
    var cur = state.files[state.fileIndex];
    document.getElementById("data-current-name").textContent = cur ? cur.name : "全部数据";
    document.getElementById("data-pos").textContent = (state.fileIndex + 1) + " / " + state.files.length;
    document.getElementById("btn-prev-data").disabled = state.fileIndex <= 0;
    document.getElementById("btn-next-data").disabled = state.fileIndex >= state.files.length - 1;
  }

  async function loadTask() {
    var data = await fetchJson("/api/label/tasks/" + taskId + "/detail");
    if (data.error) { document.getElementById("wb-title").textContent = data.error; return; }
    state.task = data.task;
    state.files = data.files || [];
    state.files.forEach(function (f, idx) { if (f.id === fileId) state.fileIndex = idx; });
    document.getElementById("wb-title").textContent =
      (data.task.project ? data.task.project + " / " : "") + data.task.name;
    document.title = data.task.name + " - 数据标注";
    renderDataList();
  }

  /* 技能词表 */
  function renderSegSkillOptions() {
    var sel = document.getElementById("seg-skill");
    var cur = sel.value;
    sel.innerHTML = '<option value="">选择技能...</option>' +
      state.skills.map(function (s) {
        return '<option value="' + escapeHtml(s) + '">' + escapeHtml(s) + "</option>";
      }).join("") + '<option value="__custom__">+ 自定义技能</option>';
    if (cur) sel.value = cur;
  }
  var skillTemplates = {};
  state.objects = [];
  state.targets = [];

  async function loadVocab() {
    try {
      var data = await fetchJson("/api/label/vocab?category=skill");
      var merged = DEFAULT_SKILLS.slice();
      (data.items || []).forEach(function (v) {
        if (v.color) VOCAB_COLORS[v.value] = v.color;
        if (v.template) skillTemplates[v.value] = v.template;
        if (merged.indexOf(v.value) === -1) merged.push(v.value);
      });
      state.skills = merged;
    } catch (err) { state.skills = DEFAULT_SKILLS.slice(); }
    try {
      var objs = await fetchJson("/api/label/vocab?category=object");
      state.objects = (objs.items || []).map(function (v) { return v.value; });
    } catch (err) { state.objects = []; }
    try {
      var tgs = await fetchJson("/api/label/vocab?category=target");
      state.targets = (tgs.items || []).map(function (v) { return v.value; });
    } catch (err) { state.targets = []; }
    renderSegSkillOptions();
    renderSelectOptions("seg-object", state.objects, "选择对象...");
    renderSelectOptions("seg-target", state.targets, "无目标");
  }

  function renderSelectOptions(selectId, values, placeholder) {
    var sel = document.getElementById(selectId);
    var current = sel.value;
    sel.innerHTML = '<option value="">' + placeholder + "</option>" +
      values.map(function (v) {
        return '<option value="' + escapeHtml(v) + '">' + escapeHtml(v) + "</option>";
      }).join("") +
      '<option value="__custom__">+ 自定义</option>';
    if (current && (values.indexOf(current) !== -1 || current === "__custom__")) {
      sel.value = current;
    }
  }

  /* 任务名称 / 初始场景 */
  var taskNameInput = document.getElementById("task-name");
  var initSceneInput = document.getElementById("init-scene");
  taskNameInput.addEventListener("input", function () {
    state.annotation.task_name = this.value.trim(); markDirty();
  });
  initSceneInput.addEventListener("input", function () {
    state.annotation.init_scene_text = this.value.trim(); markDirty();
  });

  /* 历史记录 */
  function pushHistory(key, value) {
    value = (value || "").trim();
    if (!value) return;
    var arr = state.history[key];
    if (arr.indexOf(value) === -1) { arr.unshift(value); if (arr.length > 30) arr.pop(); }
  }
  function bindHist(btnId, listId, key) {
    var btn = document.getElementById(btnId);
    var list = document.getElementById(listId);
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      var arr = state.history[key];
      if (!arr.length) { showToast("暂无历史记录", "info"); return; }
      list.innerHTML = arr.map(function (v) {
        return '<div class="hist-item" data-val="' + escapeHtml(v) + '">' + escapeHtml(v) + "</div>";
      }).join("");
      list.hidden = false;
    });
    list.addEventListener("click", function (e) {
      var it = e.target.closest(".hist-item");
      if (!it) return;
      var val = it.dataset.val;
      if (key === "task_names") { taskNameInput.value = val; state.annotation.task_name = val; }
      else if (key === "init_scenes") { initSceneInput.value = val; state.annotation.init_scene_text = val; }
      else if (key === "actions") {
        var ta = document.getElementById("seg-action-text");
        ta.value = val; document.getElementById("seg-text-count").textContent = String(val.length);
      }
      list.hidden = true;
      markDirty();
    });
    document.addEventListener("click", function (e) {
      if (!e.target.closest(".field-wrap")) list.hidden = true;
    });
  }
  bindHist("hist-task-name", "hist-list-task-name", "task_names");
  bindHist("hist-init-scene", "hist-list-init-scene", "init_scenes");
  bindHist("hist-action-text", "hist-list-action-text", "actions");

  /* 段落列表 */
  function renderSegments() {
    var list = document.getElementById("segment-list");
    var empty = document.getElementById("seg-empty");
    var segs = state.annotation.action_config || [];
    empty.hidden = segs.length > 0;
    list.innerHTML = segs.map(function (seg, idx) {
      var combo = escapeHtml(seg.skill || "未选择") +
        (seg.object ? " " + escapeHtml(seg.object) : "") +
        (seg.target ? " →" + escapeHtml(seg.target) : "") +
        (seg.tool ? " （用" + escapeHtml(seg.tool) + "）" : "");
      return '<div class="seg-card" data-idx="' + idx + '"><div class="seg-card-main">' +
        '<div class="seg-card-l"><div class="seg-skill" style="color:' + skillColor(seg.skill) + '">' +
        combo + '</div><div class="seg-range-txt">' +
        formatFrameRange(seg.start_frame, seg.end_frame) + "</div></div>" +
        '<div class="seg-card-r"><button type="button" class="btn-mini-edit" data-edit="' + idx + '">编辑</button>' +
        '<button type="button" class="btn-mini-del" data-del="' + idx + '">删除</button></div></div>' +
        '<div class="seg-card-text">' + escapeHtml(seg.action_text || "") + "</div></div>";
    }).join("");
    renderTracks();
  }

  document.getElementById("segment-list").addEventListener("click", function (e) {
    var ed = e.target.closest("[data-edit]");
    if (ed) { openEditModal(parseInt(ed.dataset.edit, 10)); return; }
    var del = e.target.closest("[data-del]");
    if (del) {
      var idx = parseInt(del.dataset.del, 10);
      showConfirm("确定要删除该段落吗？").then(function (ok) {
        if (!ok) return;
        state.annotation.action_config.splice(idx, 1);
        markDirty(); renderSegments();
      });
    }
  });

  /* 时间轴 */
  function renderTracks() {
    var n = totalFrames();
    document.getElementById("segment-track").innerHTML =
      (state.annotation.action_config || []).map(function (seg) {
        if (seg.start_frame == null || seg.end_frame == null) return "";
        var left = Math.min(100, (seg.start_frame / n) * 100);
        var width = Math.max(1.2, ((seg.end_frame - seg.start_frame) / n) * 100);
        return '<button type="button" class="track-seg" data-jump="' + seg.start_frame +
          '" title="' + escapeHtml(seg.skill || "") + '" style="left:' + left + "%;width:" + width +
          "%;background:" + skillColor(seg.skill) + '">' + escapeHtml(seg.skill || "") + "</button>";
      }).join("");
  }

  document.querySelector(".ann-tracks").addEventListener("click", function (e) {
    var t = e.target.closest("[data-jump]");
    if (t && window.Workbench) window.Workbench.seekFrame(parseInt(t.dataset.jump, 10));
  });

  /* 拖拽创建段落 */
  function frameFromPointer(el, clientX) {
    var rect = el.getBoundingClientRect();
    var ratio = (clientX - rect.left) / Math.max(rect.width, 1);
    ratio = Math.min(1, Math.max(0, ratio));
    return Math.round(ratio * (totalFrames() - 1));
  }
  (function enableSegmentDrag() {
    var track = document.getElementById("segment-track");
    var dragging = false, anchor = 0, ghost = null;
    track.addEventListener("mousedown", function (e) {
      if (e.target.closest(".track-seg")) return;
      e.preventDefault();
      dragging = true; anchor = frameFromPointer(track, e.clientX);
      ghost = document.createElement("div");
      ghost.className = "track-seg ghost";
      track.appendChild(ghost);
      moveGhost(e.clientX);
    });
    function moveGhost(clientX) {
      if (!ghost) return;
      var cur = frameFromPointer(track, clientX), n = totalFrames();
      var s = Math.min(anchor, cur), en = Math.max(anchor, cur);
      ghost.style.left = (s / n) * 100 + "%";
      ghost.style.width = Math.max(0.8, ((en - s) / n) * 100) + "%";
      ghost.dataset.start = s; ghost.dataset.end = en;
    }
    document.addEventListener("mousemove", function (e) { if (dragging) moveGhost(e.clientX); });
    document.addEventListener("mouseup", function () {
      if (!dragging) return;
      dragging = false;
      var s = ghost ? parseInt(ghost.dataset.start, 10) : anchor;
      var en = ghost ? parseInt(ghost.dataset.end, 10) : anchor;
      if (ghost) ghost.remove();
      ghost = null;
      if (en - s < 1) return;
      openAddModal(s, en);
    });
  })();

  /* 快捷帧 */
  var quickStart = document.getElementById("quick-start");
  var quickEnd = document.getElementById("quick-end");
  document.getElementById("btn-set-start").addEventListener("click", function () { quickStart.value = cursorFrame(); });
  document.getElementById("btn-set-end").addEventListener("click", function () { quickEnd.value = cursorFrame(); });
  document.getElementById("btn-add-segment").addEventListener("click", function () {
    openAddModal(
      quickStart.value ? parseInt(quickStart.value, 10) : null,
      quickEnd.value ? parseInt(quickEnd.value, 10) : null
    );
  });

  /* 段落弹窗 */
  var segModal = document.getElementById("seg-modal");
  var segStartInput = document.getElementById("seg-start");
  var segEndInput = document.getElementById("seg-end");
  var segSkillSel = document.getElementById("seg-skill");
  var segActionText = document.getElementById("seg-action-text");
  var segConfirmBtn = document.getElementById("seg-confirm");
  var segModalError = document.getElementById("seg-modal-error");
  var customSkillRow = document.getElementById("custom-skill-row");
  var customSkillName = document.getElementById("custom-skill-name");

  segActionText.addEventListener("input", function () {
    document.getElementById("seg-text-count").textContent = String(this.value.length);
    validateSegModal();
  });

  function resetSegFields() {
    ["seg-object", "seg-target"].forEach(function (id) {
      var sel = document.getElementById(id);
      if (sel.querySelector("option[value='__custom__']") || sel.options.length) sel.value = "";
    });
    ["custom-object-row", "custom-target-row"].forEach(function (id) {
      document.getElementById(id).hidden = true;
    });
    ["custom-object-name", "custom-target-name"].forEach(function (id) {
      document.getElementById(id).value = "";
    });
  }

  async function openAddModal(start, end) {
    await loadVocab(); // 打开弹窗时刷新字典词表（保持同步）
    state.modal = { open: true, mode: "add", index: -1 };
    document.getElementById("seg-modal-title").textContent = "添加段落";
    segConfirmBtn.textContent = "添加段落";
    segStartInput.value = start != null ? start : (quickStart.value || "");
    segEndInput.value = end != null ? end : (quickEnd.value || "");
    segSkillSel.value = "";
    customSkillRow.hidden = true;
    customSkillName.value = "";
    resetSegFields();
    segActionText.value = "";
    document.getElementById("seg-text-count").textContent = "0";
    segModalError.hidden = true;
    document.getElementById("skill-manager").hidden = true;
    segModal.hidden = false;
    validateSegModal();
  }
  async function openEditModal(idx) {
    var seg = state.annotation.action_config[idx];
    if (!seg) return;
    await loadVocab(); // 打开弹窗时刷新字典词表（保持同步）
    state.modal = { open: true, mode: "edit", index: idx };
    document.getElementById("seg-modal-title").textContent = "编辑段落";
    segConfirmBtn.textContent = "保存修改";
    segStartInput.value = seg.start_frame;
    segEndInput.value = seg.end_frame;
    if (seg.skill && state.skills.indexOf(seg.skill) === -1) {
      state.skills.push(seg.skill); renderSegSkillOptions();
    }
    segSkillSel.value = seg.skill || "";
    customSkillRow.hidden = seg.skill !== "__custom__";
    customSkillName.value = "";
    resetSegFields();
    // 回填对象/目标/工具（旧分段为空，编辑时要求补全对象）
    if (seg.object) {
      if (state.objects.indexOf(seg.object) === -1) state.objects.push(seg.object);
      renderSelectOptions("seg-object", state.objects, "选择对象...");
      document.getElementById("seg-object").value = seg.object;
    }
    if (seg.target) {
      if (state.targets.indexOf(seg.target) === -1) state.targets.push(seg.target);
      renderSelectOptions("seg-target", state.targets, "无目标");
      document.getElementById("seg-target").value = seg.target;
    }
    segActionText.value = seg.action_text || "";
    document.getElementById("seg-text-count").textContent = String((seg.action_text || "").length);
    segModalError.hidden = true;
    segModal.hidden = false;
    validateSegModal();
  }
  function closeSegModal() {
    segModal.hidden = true;
    state.modal.open = false;
    document.getElementById("skill-manager").hidden = true;
  }
  document.getElementById("seg-modal-close").addEventListener("click", closeSegModal);
  document.getElementById("seg-cancel").addEventListener("click", closeSegModal);
  segModal.addEventListener("click", function (e) { if (e.target === segModal) closeSegModal(); });

  segSkillSel.addEventListener("change", function () {
    var isCustom = this.value === "__custom__";
    customSkillRow.hidden = !isCustom;
    if (isCustom) customSkillName.focus();
    generateActionText();
  });
  [segStartInput, segEndInput, customSkillName].forEach(function (el) {
    el.addEventListener("input", function () {
      if (el === customSkillName) generateActionText();
      else validateSegModal();
    });
  });

  function currentSegSkill() {
    return segSkillSel.value === "__custom__" ? customSkillName.value.trim() : segSkillSel.value;
  }

  /* 对象/目标/工具：自定义新建入库 */
  function bindCustomField(selectId, rowId, inputId, category, listKey) {
    var sel = document.getElementById(selectId);
    var row = document.getElementById(rowId);
    var input = document.getElementById(inputId);
    sel.addEventListener("change", function () {
      row.hidden = this.value !== "__custom__";
      if (this.value === "__custom__") input.focus();
      generateActionText();
    });
    input.addEventListener("change", function () {
      var name = this.value.trim();
      if (!name) return;
      if (state[listKey].indexOf(name) === -1) {
        state[listKey].push(name);
        fetch("/api/label/vocab", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
          body: JSON.stringify({ category: category, value: name }),
        }).catch(function () {});
      }
      renderSelectOptions(selectId, state[listKey], sel.querySelector("option").textContent);
      sel.value = name;
      row.hidden = true;
      input.value = "";
      generateActionText();
    });
    input.addEventListener("input", generateActionText);
  }
  bindCustomField("seg-object", "custom-object-row", "custom-object-name", "object", "objects");
  bindCustomField("seg-target", "custom-target-row", "custom-target-name", "target", "targets");

  document.getElementById("btn-add-object").addEventListener("click", function () {
    document.getElementById("seg-object").value = "__custom__";
    document.getElementById("custom-object-row").hidden = false;
    document.getElementById("custom-object-name").focus();
    generateActionText();
  });
  document.getElementById("btn-add-target").addEventListener("click", function () {
    document.getElementById("seg-target").value = "__custom__";
    document.getElementById("custom-target-row").hidden = false;
    document.getElementById("custom-target-name").focus();
    generateActionText();
  });

  function currentSegValue(selectId, inputId) {
    var sel = document.getElementById(selectId);
    return sel.value === "__custom__"
      ? document.getElementById(inputId).value.trim()
      : sel.value;
  }

  /* 动作句子生成：技能句式模板优先，否则默认规则 */
  function generateActionText() {
    var skill = currentSegSkill();
    var obj = currentSegValue("seg-object", "custom-object-name");
    var target = currentSegValue("seg-target", "custom-target-name");
    if (!skill && !obj) return;
    var tpl = skillTemplates[skill] || "";
    var text;
    if (tpl) {
      text = tpl
        .replace(/\{object\}/g, obj || "")
        .replace(/\{target\}/g, target || "")
        .replace(/\{tool\}/g, "");
    } else if (target) {
      text = "将" + obj + skill + "到" + target;
    } else {
      text = skill + obj;
    }
    segActionText.value = text;
    document.getElementById("seg-text-count").textContent = String(text.length);
    validateSegModal();
  }

  function canSaveFromModal() {
    var s = parseInt(segStartInput.value, 10);
    var e = parseInt(segEndInput.value, 10);
    var obj = currentSegValue("seg-object", "custom-object-name");
    return !isNaN(s) && !isNaN(e) && s < e && currentSegSkill() && obj && segActionText.value.trim().length >= 3;
  }
  function validateSegModal() {
    segConfirmBtn.disabled = !canSaveFromModal();
  }
  function checkOverlap(newSeg, editingIndex) {
    return (state.annotation.action_config || []).some(function (seg, i) {
      if (i === editingIndex) return false;
      return Math.max(newSeg.start_frame, seg.start_frame) < Math.min(newSeg.end_frame, seg.end_frame);
    });
  }

  segConfirmBtn.addEventListener("click", function () {
    if (!canSaveFromModal()) {
      segModalError.textContent = "请完整填写必填项并确保起始帧小于结束帧";
      segModalError.hidden = false;
      return;
    }
    var skill = currentSegSkill();
    var newSeg = {
      start_frame: parseInt(segStartInput.value, 10),
      end_frame: parseInt(segEndInput.value, 10),
      skill: skill,
      object: currentSegValue("seg-object", "custom-object-name"),
      target: currentSegValue("seg-target", "custom-target-name"),
      tool: "",
      action_text: segActionText.value.trim(),
    };
    if (checkOverlap(newSeg, state.modal.index)) {
      segModalError.textContent = "段落重叠：新段落与已有段时间重叠（请修改时间或删除重叠段）";
      segModalError.hidden = false;
      return;
    }
    if (skill && state.skills.indexOf(skill) === -1) {
      state.skills.push(skill); renderSegSkillOptions();
      fetch("/api/label/vocab", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
        body: JSON.stringify({ category: "skill", value: skill }),
      }).catch(function () {});
    }
    if (state.modal.mode === "edit") state.annotation.action_config[state.modal.index] = newSeg;
    else state.annotation.action_config.push(newSeg);
    pushHistory("actions", newSeg.action_text);
    markDirty(); closeSegModal(); renderSegments();
  });

  /* 技能管理 */
  var skillMgr = document.getElementById("skill-manager");
  document.getElementById("btn-skill-manager").addEventListener("click", function () {
    skillMgr.hidden = !skillMgr.hidden;
    if (!skillMgr.hidden) renderSkillMgr();
  });
  document.getElementById("skill-mgr-close").addEventListener("click", function () { skillMgr.hidden = true; });
  function renderSkillMgr() {
    document.getElementById("skill-mgr-list").innerHTML = state.skills.map(function (s) {
      return '<div class="skill-mgr-item"><span>' + escapeHtml(s) + "</span>" +
        '<button type="button" class="btn-mini-edit" data-rename="' + escapeHtml(s) + '">✎</button>' +
        '<button type="button" class="btn-mini-del" data-unskill="' + escapeHtml(s) + '">✕</button></div>';
    }).join("");
  }
  document.getElementById("skill-mgr-list").addEventListener("click", function (e) {
    var ren = e.target.closest("[data-rename]");
    if (ren) {
      var oldName = ren.dataset.rename;
      var newName = window.prompt("输入新的技能名称:", oldName);
      if (newName === null) return;
      newName = newName.trim();
      if (!newName || newName === oldName) return;
      state.annotation.action_config.forEach(function (seg) {
        if (seg.skill === oldName) seg.skill = newName;
      });
      var i = state.skills.indexOf(oldName);
      if (i !== -1) state.skills[i] = newName;
      renderSegSkillOptions(); renderSkillMgr(); renderSegments(); markDirty();
      return;
    }
    var del = e.target.closest("[data-unskill]");
    if (del) {
      var name = del.dataset.unskill;
      showConfirm("确定要删除技能 " + name + " 吗？").then(function (ok) {
        if (!ok) return;
        var idx = state.skills.indexOf(name);
        if (idx !== -1) state.skills.splice(idx, 1);
        renderSegSkillOptions(); renderSkillMgr();
      });
    }
  });

  /* 快捷键 */
  function isInput(el) {
    return ["INPUT", "TEXTAREA", "SELECT"].indexOf(el.tagName) !== -1 || el.contentEditable === "true";
  }
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault(); saveAnnotations(); return;
    }
    if (isInput(e.target)) return;
    switch (e.key) {
      case " ": e.preventDefault(); document.getElementById("btn-play").click(); break;
      case "ArrowLeft":
        e.preventDefault();
        if (window.Workbench) window.Workbench.seekFrame(window.Workbench.getCursorFrame() - (e.shiftKey ? 150 : 1));
        break;
      case "ArrowRight":
        e.preventDefault();
        if (window.Workbench) window.Workbench.seekFrame(window.Workbench.getCursorFrame() + (e.shiftKey ? 150 : 1));
        break;
      case "Home": e.preventDefault(); if (window.Workbench) window.Workbench.seekFrame(0); break;
      case "End": e.preventDefault(); if (window.Workbench) window.Workbench.seekFrame(totalFrames() - 1); break;
      case "s": case "S": e.preventDefault(); quickStart.value = cursorFrame(); break;
      case "e": case "E": e.preventDefault(); quickEnd.value = cursorFrame(); break;
      case "a": case "A":
        e.preventDefault();
        openAddModal(quickStart.value ? parseInt(quickStart.value, 10) : null,
                     quickEnd.value ? parseInt(quickEnd.value, 10) : null);
        break;
      case "Escape": if (state.modal.open) closeSegModal(); break;
      case "ArrowUp": e.preventDefault(); switchTo(state.fileIndex - 1); break;
      case "ArrowDown": e.preventDefault(); switchTo(state.fileIndex + 1); break;
    }
  });

  /* 加载 / 保存 */
  function normalizeSeg(seg) {
    return {
      start_frame: seg.start_frame, end_frame: seg.end_frame,
      skill: seg.skill || seg.action || "", action_text: seg.action_text || "",
    };
  }
  async function loadAnnotation() {
    var episode = currentEpisodeIndex();
    var url = "/api/annotations?data_file=" + encodeURIComponent(fileId);
    if (episode != null) url += "&episode_index=" + episode;
    var data = await fetchJson(url);
    var ann = data.annotation || {};
    state.annotation = {
      task_name: ann.task_text || "",
      init_scene_text: ann.init_scene_text || "",
      action_config: (ann.segments || []).map(normalizeSeg),
    };
    state.dirty = false;
    taskNameInput.value = state.annotation.task_name;
    initSceneInput.value = state.annotation.init_scene_text;
    renderSegments();
    renderSaveState("");
  }

  function renderSaveState(status) {
    var el = document.getElementById("save-state");
    el.textContent = ""; el.className = "save-state";
    if (status === "saving") { el.textContent = "保存中..."; el.classList.add("saving"); }
    else if (status === "success") { el.textContent = "✓ 标注已保存"; el.classList.add("success"); setTimeout(function () { el.textContent = ""; }, 2000); }
    else if (status === "error") { el.textContent = "✗ 保存失败"; el.classList.add("error"); }
  }

  async function saveAnnotations() {
    if (state.saving) return;
    state.annotation.task_name = taskNameInput.value.trim();
    state.annotation.init_scene_text = initSceneInput.value.trim();
    if (!state.annotation.task_name) { showToast("请填写任务名称", "error"); return; }
    if (!state.annotation.init_scene_text) { showToast("请填写初始场景描述", "error"); return; }
    if (!state.annotation.action_config.length) { showToast("请至少添加一个段落", "error"); return; }
    state.saving = true; renderSaveState("saving");
    try {
      var response = await fetch("/api/annotations", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
        body: JSON.stringify({
          data_file_id: fileId,
          episode_index: currentEpisodeIndex(),
          task_text: state.annotation.task_name,
          init_scene_text: state.annotation.init_scene_text,
          keyframes: [],
          segments: state.annotation.action_config,
        }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        state.dirty = false; renderSaveState("success");
        pushHistory("task_names", state.annotation.task_name);
        pushHistory("init_scenes", state.annotation.init_scene_text);
        var cur = state.files[state.fileIndex];
        if (cur) cur.has_annotation = true;
        renderDataList();
      } else {
        renderSaveState("error");
        showToast(data.error || "保存失败", "error");
      }
    } catch (err) {
      renderSaveState("error");
      showToast("网络异常，保存失败", "error");
    } finally { state.saving = false; }
  }

  document.getElementById("btn-save-ann").addEventListener("click", saveAnnotations);

  /* 删除标注 */
  document.getElementById("btn-del-cur").addEventListener("click", function () {
    if (!state.annotation.action_config.length) { showToast("当前标注为空", "info"); return; }
    showConfirm("确定要删除当前标注吗？此操作不可恢复。").then(function (ok) {
      if (!ok) return;
      fetch("/api/annotations?data_file=" + encodeURIComponent(fileId) +
        (currentEpisodeIndex() != null ? "&episode_index=" + currentEpisodeIndex() : ""), {
        method: "DELETE", credentials: "same-origin",
        headers: { "X-CSRFToken": getCookie("csrftoken") },
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (d.status === "ok") { showToast("标注已删除", "success"); loadAnnotation(); }
        else showToast(d.error || "删除失败", "error");
      }).catch(function () { showToast("网络异常", "error"); });
    });
  });
  document.getElementById("btn-del-all").addEventListener("click", function () {
    showConfirm("确定要删除全部标注吗？").then(function (ok) {
      if (!ok) return;
      fetch("/api/annotations", {
        method: "DELETE", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
        body: JSON.stringify({ data_file_id: fileId, confirm: true }),
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (d.status === "ok") { showToast("全部标注已删除", "success"); loadAnnotation(); }
        else showToast(d.error || "删除失败", "error");
      }).catch(function () { showToast("网络异常", "error"); });
    });
  });

  /* 数据切换 */
  async function switchTo(index) {
    if (state.dirty) {
      var ok = await showConfirm("有未保存的修改，是否放弃并切换数据？");
      if (!ok) return;
    }
    var target = state.files[index];
    if (!target) return;
    window.location.href = "/label/" + taskId + "/annotate/" + target.id;
  }
  document.getElementById("data-drop-btn").addEventListener("click", function () {
    var list = document.getElementById("data-drop-list");
    list.hidden = !list.hidden;
  });
  document.getElementById("data-drop-list").addEventListener("click", function (e) {
    var item = e.target.closest(".data-drop-item");
    if (!item) return;
    document.getElementById("data-drop-list").hidden = true;
    switchTo(parseInt(item.dataset.index, 10));
  });
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".data-dropdown")) document.getElementById("data-drop-list").hidden = true;
  });
  document.getElementById("btn-prev-data").addEventListener("click", function () { switchTo(state.fileIndex - 1); });
  document.getElementById("btn-next-data").addEventListener("click", function () { switchTo(state.fileIndex + 1); });

  var episodeSelect = document.getElementById("episode-select");
  if (episodeSelect) episodeSelect.addEventListener("change", function () { setTimeout(loadAnnotation, 50); });

  window.addEventListener("beforeunload", function (e) {
    if (state.dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  /* 初始化 */
  loadTask();
  loadVocab();
  setTimeout(loadAnnotation, 100);

  /* 从字典页返回（bfcache 恢复）时刷新词表 */
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
      loadVocab();
    }
  });
})();
