(function () {
  "use strict";

  var taskId = parseInt(
    window.location.pathname.split("/").filter(Boolean).pop(),
    10
  );

  var state = {
    task: null,
    files: [],
  };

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

  function formatDuration(seconds) {
    if (seconds == null || isNaN(seconds) || seconds < 0) return "--";
    return Math.round(seconds) + "秒";
  }

  function initialOf(name) {
    return name ? name.slice(0, 2).toUpperCase() : "?";
  }

  async function fetchJson(url) {
    var response = await fetch(url, { credentials: "same-origin" });
    return response.json();
  }

  function getCookie(name) {
    var parts = document.cookie ? document.cookie.split(";") : [];
    for (var i = 0; i < parts.length; i += 1) {
      var item = parts[i].trim();
      if (item.indexOf(name + "=") === 0) {
        return decodeURIComponent(item.substring(name.length + 1));
      }
    }
    return "";
  }

  /* ---------- 数据表格 ---------- */

  function checkButtonsHtml(item) {
    var passActive = item.check_result === "pass" ? " active" : "";
    var failActive = item.check_result === "fail" ? " active" : "";
    return (
      '<div class="check-cell">' +
      '<button type="button" class="check-btn ok' + passActive + '" data-check="pass" data-id="' + item.id + '" title="检查合格">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="m8.5 12.5 2.5 2.5 5-5"></path></svg>' +
      "</button>" +
      '<button type="button" class="check-btn bad' + failActive + '" data-check="fail" data-id="' + item.id + '" title="检查不合格">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="m9 9 6 6M15 9l-6 6"></path></svg>' +
      "</button></div>"
    );
  }

  function fileRowHtml(item) {
    var dotClass = item.has_annotation ? "data-dot" : "data-dot none";
    var labelCountHtml = item.has_annotation
      ? escapeHtml(item.label_count + " 条")
      : '<span class="label-count-none">无标注</span>';
    var mainAction = item.has_annotation ? "继续标注" : "开始标注";
    return (
      "<tr>" +
      '<td class="col-check"><input type="checkbox" class="row-check" data-id="' + item.id + '"></td>' +
      '<td><a class="data-link" href="/preview/' + item.id + '" title="预览数据">' + escapeHtml(item.name) +
      '<span class="' + dotClass + '"></span></a></td>' +
      "<td>--</td>" +
      "<td>" + formatDuration(item.duration_s) + "</td>" +
      "<td>" + (item.label_duration_s != null ? formatDuration(item.label_duration_s) : "--") + "</td>" +
      "<td>" + labelCountHtml + "</td>" +
      "<td>" + checkButtonsHtml(item) + "</td>" +
      '<td><div class="row-actions">' +
      '<button type="button" class="act-link" data-act="label" data-id="' + item.id + '">' + mainAction + "</button>" +
      '<button type="button" class="act-auto" disabled>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"></path></svg>' +
      "自动标注</button></div></td>" +
      "</tr>"
    );
  }

  function renderFiles() {
    var tbody = document.getElementById("file-tbody");
    if (!state.files || state.files.length === 0) {
      tbody.innerHTML =
        '<tr class="empty-row"><td colspan="8"><div class="empty-state">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path>' +
        '<rect x="9" y="3" width="6" height="4" rx="1"></rect><path d="M9 14h6"></path></svg>' +
        "<p>暂无数据</p></div></td></tr>";
      return;
    }
    tbody.innerHTML = state.files.map(fileRowHtml).join("");
  }

  function renderStats(stats) {
    var el = document.getElementById("foot-stats");
    if (!stats || stats.total === 0) {
      el.textContent = "共0条数据";
      return;
    }
    el.innerHTML =
      "共<b>" + stats.total + "</b>条数据 " +
      '<span class="ok"><b>' + stats.check_passed + "</b>条检查合格</span> " +
      '<span class="bad"><b>' + stats.check_failed + "</b>条检查不合格</span>";
  }

  /* ---------- 右侧任务卡 ---------- */

  function renderTask(task) {
    state.task = task;
    document.getElementById("crumb-project").textContent = task.project || "--";
    document.getElementById("crumb-name").textContent = task.name;
    document.title = task.name + " - 数据平台";

    document.getElementById("side-name").textContent = task.name;
    document.getElementById("side-progress-num").textContent =
      task.done_count + " / " + task.total_count;
    var percent = task.total_count > 0
      ? Math.min(100, Math.round((task.done_count / task.total_count) * 100))
      : 0;
    document.getElementById("side-progress-bar").style.width = percent + "%";

    document.getElementById("side-project").textContent = task.project || "--";

    var labeler = task.labeler || "--";
    var reviewer = task.reviewer || "--";
    document.getElementById("side-labeler").textContent = labeler;
    document.getElementById("side-reviewer").textContent = reviewer;
    document.getElementById("side-labeler-avatar").textContent = initialOf(labeler);
    document.getElementById("side-reviewer-avatar").textContent = initialOf(reviewer);
    document.getElementById("side-status-text").textContent = task.status_display || "--";

    var img = document.getElementById("side-cover-img");
    img.src = "/api/label/tasks/" + task.id + "/cover";
    img.style.display = "";
  }

  async function loadDetail() {
    try {
      var data = await fetchJson("/api/label/tasks/" + taskId + "/detail");
      if (data.error) {
        document.getElementById("crumb-name").textContent = data.error;
        return;
      }
      renderTask(data.task);
      state.files = data.files || [];
      renderFiles();
      renderStats(data.stats);
    } catch (err) {
      document.getElementById("crumb-name").textContent = "加载失败";
    }
  }

  /* ---------- 行选择与操作 ---------- */

  function selectedIds() {
    return Array.prototype.slice
      .call(document.querySelectorAll(".row-check:checked"))
      .map(function (box) {
        return parseInt(box.dataset.id, 10);
      });
  }

  function updateActions() {
    var count = selectedIds().length;
    document.querySelectorAll(".foot-actions .act-btn").forEach(function (btn) {
      btn.disabled = count === 0;
    });
    var hint = document.querySelector(".foot-hint");
    if (hint) {
      hint.textContent = count > 0 ? "已选择 " + count + " 条数据" : "请选择要操作的数据";
    }
  }

  document.getElementById("check-all").addEventListener("change", function () {
    var checked = this.checked;
    document.querySelectorAll(".row-check").forEach(function (box) {
      box.checked = checked;
    });
    updateActions();
  });

  document.getElementById("file-tbody").addEventListener("change", function (event) {
    if (event.target.classList.contains("row-check")) {
      updateActions();
    }
  });

  async function setCheckStatus(dataId, status) {
    try {
      var response = await fetch("/api/label/check", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({
          task_id: taskId,
          data_file_ids: [dataId],
          status: status,
        }),
      });
      var data = {};
      try {
        data = await response.json();
      } catch (parseErr) {
        data = { error: "服务响应异常（HTTP " + response.status + "）" };
      }
      if (response.status === 200 && data.status === "ok") {
        // 局部更新该行按钮状态
        var item = null;
        state.files.forEach(function (f) {
          if (f.id === dataId) item = f;
        });
        if (item) {
          item.check_result = status || null;
          var cell = document.querySelector('.check-btn[data-id="' + dataId + '"]');
          if (cell) {
            cell.closest("td").innerHTML = checkButtonsHtml(item);
          }
          renderStats(recomputeStats());
        }
        // 同步右侧卡片「当前流程」显示（联动）
        if (data.task_status) {
          if (state.task) {
            state.task.status = data.task_status;
            state.task.status_display = data.task_status_display;
          }
          document.getElementById("side-status-text").textContent =
            data.task_status_display || data.task_status;
        }
      } else {
        showToast(data.error || "操作失败", "error");
      }
    } catch (err) {
      showToast("网络异常，操作失败", "error");
    }
  }

  function recomputeStats() {
    var stats = { total: state.files.length, check_passed: 0, check_failed: 0 };
    state.files.forEach(function (f) {
      if (f.check_result === "pass") stats.check_passed += 1;
      else if (f.check_result === "fail") stats.check_failed += 1;
    });
    return stats;
  }

  document.getElementById("file-tbody").addEventListener("click", function (event) {
    var checkBtn = event.target.closest(".check-btn");
    if (checkBtn) {
      var id = parseInt(checkBtn.dataset.id, 10);
      var target = checkBtn.dataset.check;
      // 点击已激活按钮 → 重置；否则设置目标状态
      var current = null;
      state.files.forEach(function (f) {
        if (f.id === id) current = f.check_result;
      });
      var nextStatus = current === target ? "" : target;
      setCheckStatus(id, nextStatus);
      return;
    }
    // 开始标注 / 继续标注 → 标注工作台
    var btn = event.target.closest(".act-link");
    if (btn && btn.dataset.act === "label") {
      window.location.href =
        "/label/" + taskId + "/annotate/" + btn.dataset.id;
    }
  });

  document.querySelector(".foot-actions").addEventListener("click", function (event) {
    var btn = event.target.closest(".act-btn");
    if (!btn || btn.disabled) return;
    showToast("该功能暂未开放，敬请期待");
  });

  /* ---------- 任务卡操作：编辑 / 删除 / 流程 ---------- */

  var STATUS_OPTIONS = [
    ["pending", "待开始"],
    ["working", "工作中"],
    ["to_check", "待检查"],
    ["check_failed", "检查不合格"],
    ["check_passed", "检查合格"],
    ["submitted", "提交数据"],
  ];

  /* 当前流程：状态下拉 */
  document.getElementById("side-status").addEventListener("click", function (e) {
    e.stopPropagation();
    var drop = document.getElementById("status-drop");
    if (!drop.hidden) { drop.hidden = true; return; }
    drop.innerHTML = STATUS_OPTIONS.map(function (s) {
      var active = state.task && state.task.status === s[0];
      return '<button type="button" class="status-drop-item' + (active ? " current" : "") +
        '" data-status="' + s[0] + '">' + s[1] + "</button>";
    }).join("");
    drop.hidden = false;
  });

  document.getElementById("status-drop").addEventListener("click", async function (e) {
    var item = e.target.closest("[data-status]");
    if (!item) return;
    document.getElementById("status-drop").hidden = true;
    var newStatus = item.dataset.status;
    if (state.task && state.task.status === newStatus) return;
    var ok = await showConfirm("确定要将流程状态改为「" + item.textContent + "」吗？");
    if (!ok) return;
    try {
      var response = await fetch("/api/label/tasks/update", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({ id: taskId, status: newStatus }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        showToast("流程状态已更新", "success");
        loadDetail();
      } else {
        showToast(data.error || "更新失败", "error");
      }
    } catch (err) {
      showToast("网络异常，更新失败", "error");
    }
  });

  document.addEventListener("click", function (e) {
    if (!e.target.closest(".side-status-wrap")) {
      document.getElementById("status-drop").hidden = true;
    }
    if (!e.target.closest("#edit-task-modal .modal-box") && !e.target.closest("#side-edit")) {
      /* 弹窗遮罩点击关闭在下方 mask 处理 */
    }
  });

  /* 编辑任务 */
  var editModal = document.getElementById("edit-task-modal");
  var editOptionsLoaded = false;

  function fillSelect(sel, items, value, placeholder) {
    sel.innerHTML = '<option value="">' + placeholder + "</option>" +
      items.map(function (it) {
        return '<option value="' + it.id + '"' + (String(it.id) === String(value) ? " selected" : "") +
          ">" + escapeHtml(it.name || it.username) + "</option>";
      }).join("");
  }

  async function openEditModal() {
    if (!state.task) return;
    if (!editOptionsLoaded) {
      try {
        var opt = await fetchJson("/api/label/options");
        fillSelect(document.getElementById("edit-project"), opt.projects || [], state.task.project_id, "不指定项目");
        fillSelect(document.getElementById("edit-labeler"), opt.users || [], state.task.labeler_id, "未指定");
        fillSelect(document.getElementById("edit-reviewer"), opt.users || [], state.task.reviewer_id, "未指定");
        editOptionsLoaded = true;
      } catch (err) {
        showToast("加载选项失败", "error");
        return;
      }
    }
    document.getElementById("edit-name").value = state.task.name || "";
    document.getElementById("edit-tags").value = (state.task.tags || []).join(", ");
    document.getElementById("edit-error").hidden = true;
    editModal.hidden = false;
  }

  function closeEditModal() {
    editModal.hidden = true;
  }

  document.getElementById("side-edit").addEventListener("click", openEditModal);
  document.getElementById("edit-modal-close").addEventListener("click", closeEditModal);
  document.getElementById("edit-cancel").addEventListener("click", closeEditModal);
  editModal.addEventListener("click", function (e) {
    if (e.target === editModal) closeEditModal();
  });

  document.getElementById("edit-save").addEventListener("click", async function () {
    var name = document.getElementById("edit-name").value.trim();
    if (!name) {
      var err = document.getElementById("edit-error");
      err.textContent = "任务名称不能为空";
      err.hidden = false;
      return;
    }
    var tags = document.getElementById("edit-tags").value
      .split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
    try {
      var response = await fetch("/api/label/tasks/update", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({
          id: taskId,
          name: name,
          project_id: document.getElementById("edit-project").value || null,
          labeler_id: document.getElementById("edit-labeler").value || null,
          reviewer_id: document.getElementById("edit-reviewer").value || null,
          tags: tags,
        }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        showToast("任务信息已更新", "success");
        closeEditModal();
        loadDetail();
      } else {
        var err2 = document.getElementById("edit-error");
        err2.textContent = data.error || "保存失败";
        err2.hidden = false;
      }
    } catch (err) {
      showToast("网络异常，保存失败", "error");
    }
  });

  /* 删除任务 */
  document.getElementById("side-delete").addEventListener("click", async function () {
    var ok = await showConfirm("确定要删除该任务吗？此操作不可恢复。");
    if (!ok) return;
    try {
      var response = await fetch("/api/label/tasks/delete", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({ ids: [taskId] }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        showToast("任务已删除", "success");
        window.location.href = "/label";
      } else {
        showToast(data.error || "删除失败", "error");
      }
    } catch (err) {
      showToast("网络异常，删除失败", "error");
    }
  });

  /* ---------- 初始化 ---------- */

  /* 从标注台返回（bfcache 恢复）时重新加载数据 */
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
      loadDetail();
    }
  });

  loadDetail();
})();
