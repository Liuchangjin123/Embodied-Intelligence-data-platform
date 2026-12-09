(function () {
  "use strict";
  var taskId = window.COLLECT_TASK_ID;
  var state = { task: null, files: [], canCheck: false, canManage: false, canSubmit: false, submitted: false };

  function esc(t) {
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
  function postJson(url, body) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": getCookie("csrftoken") },
      body: JSON.stringify(body),
    }).then(function (r) { return r.json(); });
  }
  function formatDuration(s) {
    if (s == null) return "--";
    var m = Math.floor(s / 60), sec = Math.round(s % 60);
    return m + ":" + (sec < 10 ? "0" : "") + sec;
  }
  function formatSize(b) {
    if (!b) return "--";
    if (b > 1048576) return (b / 1048576).toFixed(1) + " MB";
    return Math.round(b / 1024) + " KB";
  }
  function formatTime(iso) {
    return iso ? iso.replace("T", " ").slice(0, 16) : "--";
  }

  /* 加载 */
  async function loadDetail() {
    try {
      var data = await (await fetch("/api/collect/tasks/" + taskId + "/data", { credentials: "same-origin" })).json();
      if (data.error) {
        document.getElementById("cd-name").textContent = data.error;
        return;
      }
      state.task = data.task;
      state.files = data.files || [];
      state.canCheck = !!data.can_check;
      state.canManage = !!data.can_manage;
      state.canSubmit = !!data.can_submit;
      state.submitted = !!data.submitted;
      render();
    } catch (err) {
      document.getElementById("cd-name").textContent = "加载失败";
    }
  }

  function render() {
    var t = state.task || {};
    document.getElementById("cd-name").textContent = t.name || "--";
    document.title = (t.name || "采集任务") + " - 数据平台";
    var st = document.getElementById("cd-status");
    st.textContent = t.status_display || "";
    st.className = "task-status " + (t.status || "");
    document.getElementById("cd-project").textContent = t.project || "--";
    document.getElementById("cd-collector").textContent = t.collector || "--";
    document.getElementById("cd-progress").textContent =
      (t.collected_count || 0) + " / " + (t.target_count || 0) + " 条";

    var pass = 0, fail = 0, none = 0;
    state.files.forEach(function (f) {
      if (f.check_status === "pass") pass += 1;
      else if (f.check_status === "fail") fail += 1;
      else none += 1;
    });
    document.getElementById("cd-check-stat").textContent =
      "合格 " + pass + " / 不合格 " + fail + " / 未检查 " + none;
    document.getElementById("cd-foot-stat").textContent =
      "共 " + state.files.length + " 条数据，" + pass + " 条检查合格，" + fail + " 条检查不合格";

    renderTable();
    renderSubmit(pass, fail, none);
  }

  function renderTable() {
    var tbody = document.getElementById("cd-tbody");
    if (!state.files.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="8"><div class="empty-state"><p>暂无采集数据，请在上传页关联本任务上传</p></div></td></tr>';
      return;
    }
    tbody.innerHTML = state.files.map(function (f) {
      var checkHtml;
      if (state.canCheck && !state.submitted) {
        checkHtml =
          '<div class="check-cell">' +
          '<button type="button" class="check-btn ok' + (f.check_status === "pass" ? " active" : "") +
          '" data-check="pass" data-id="' + f.id + '" title="检查合格">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="m8.5 12.5 2.5 2.5 5-5"></path></svg></button>' +
          '<button type="button" class="check-btn bad' + (f.check_status === "fail" ? " active" : "") +
          '" data-check="fail" data-id="' + f.id + '" title="检查不合格">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"></circle><path d="m9 9 6 6M15 9l-6 6"></path></svg></button>' +
          "</div>";
      } else {
        checkHtml = f.check_status === "pass"
          ? '<span class="check-ok-txt">合格</span>'
          : f.check_status === "fail"
          ? '<span class="check-bad-txt">不合格</span>'
          : '<span class="muted">未检查</span>';
      }
      var reasonHtml = f.check_status === "fail"
        ? esc(f.fail_reason || "--")
        : '<span class="muted">—</span>';
      var delHtml = state.canManage && !state.submitted
        ? '<button type="button" class="act-link danger" data-del="' + f.id + '">删除</button>'
        : "";
      return "<tr>" +
        '<td><a class="data-link" href="/preview/' + f.id + '" title="查看视频">' + esc(f.name) + "</a></td>" +
        "<td>" + (f.file_type === "mcap" ? "MCAP" : "LeRobot") + "</td>" +
        "<td>" + formatDuration(f.duration_s) + "</td>" +
        "<td>" + formatSize(f.size_bytes) + "</td>" +
        "<td>" + formatTime(f.created_at) + "</td>" +
        "<td>" + checkHtml + "</td>" +
        "<td>" + reasonHtml + "</td>" +
        "<td>" + delHtml + "</td></tr>";
    }).join("");
  }

  function submitBlockReason(pass, fail, none) {
    if (!state.files.length) return "暂无采集数据，无法提交";
    var t = state.task || {};
    if (fail > 0) return "存在 " + fail + " 条检查不合格数据，请处理后再提交";
    if (none > 0) return "还有 " + none + " 条数据未检查合格，请先完成检查";
    if (t.target_count && (t.collected_count || 0) < t.target_count) {
      return "数据进度未达目标（" + (t.collected_count || 0) + "/" + t.target_count + "）";
    }
    return "";
  }

  function renderSubmit(pass, fail, none) {
    var btn = document.getElementById("btn-submit");
    if (state.submitted) {
      btn.hidden = !state.canSubmit;
      btn.className = "btn-confirm btn-disabled";
      btn.textContent = "已提交（不可更改）";
      btn.disabled = true;
      return;
    }
    if (!state.canSubmit) {
      btn.hidden = true;
      return;
    }
    btn.hidden = false;
    var reason = submitBlockReason(pass, fail, none);
    if (reason) {
      btn.className = "btn-confirm btn-disabled";
      btn.textContent = "提交数据";
      btn.dataset.blocked = reason;
    } else {
      btn.className = "btn-confirm";
      btn.textContent = "提交数据";
      btn.dataset.blocked = "";
    }
    btn.disabled = false;
  }

  /* 检查标签 */
  var reasonModal = document.getElementById("reason-modal");
  var reasonFileId = null;

  document.getElementById("cd-tbody").addEventListener("click", async function (e) {
    var checkBtn = e.target.closest(".check-btn");
    if (checkBtn) {
      var id = parseInt(checkBtn.dataset.id, 10);
      var target = checkBtn.dataset.check;
      var current = null;
      state.files.forEach(function (f) { if (f.id === id) current = f.check_status; });
      if (current === target) {
        // 取消标记
        await submitCheck(id, "pass", "", true);
        return;
      }
      if (target === "pass") {
        await submitCheck(id, "pass", "");
      } else {
        reasonFileId = id;
        document.getElementById("reason-text").value = "";
        document.getElementById("reason-error").hidden = true;
        reasonModal.hidden = false;
      }
      return;
    }
    var del = e.target.closest("[data-del]");
    if (del) {
      deleteData(parseInt(del.dataset.del, 10));
    }
  });

  async function submitCheck(fileId, status, failReason, reset) {
    try {
      var data = await postJson("/api/collect/data/check", {
        task_id: taskId,
        data_file_id: fileId,
        status: status,
        fail_reason: failReason || "",
      });
      if (data.status === "ok") {
        if (!reset) showToast(data.message || "已标记", "success");
        loadDetail();
      } else {
        showToast(data.error || "操作失败", "error");
      }
    } catch (err) {
      showToast("网络异常，操作失败", "error");
    }
  }

  document.getElementById("reason-save").addEventListener("click", function () {
    var reason = document.getElementById("reason-text").value.trim();
    if (!reason) {
      var err = document.getElementById("reason-error");
      err.textContent = "请填写不合格原因";
      err.hidden = false;
      return;
    }
    reasonModal.hidden = true;
    submitCheck(reasonFileId, "fail", reason);
  });
  document.getElementById("reason-close").addEventListener("click", function () { reasonModal.hidden = true; });
  document.getElementById("reason-cancel").addEventListener("click", function () { reasonModal.hidden = true; });
  reasonModal.addEventListener("click", function (e) { if (e.target === reasonModal) reasonModal.hidden = true; });

  /* 删除数据 */
  async function deleteData(fileId) {
    var ok = await showConfirm("确定要删除该采集数据吗？删除后进度变化将影响任务状态。");
    if (!ok) return;
    try {
      var data = await postJson("/api/collect/data/delete", {
        task_id: taskId,
        data_file_id: fileId,
      });
      if (data.status === "ok") {
        showToast("数据已删除", "success");
        loadDetail();
      } else {
        showToast(data.error || "删除失败", "error");
      }
    } catch (err) {
      showToast("网络异常，删除失败", "error");
    }
  }

  /* 提交数据 */
  document.getElementById("btn-submit").addEventListener("click", async function () {
    if (this.dataset.blocked) {
      showToast(this.dataset.blocked, "error");
      return;
    }
    if (state.submitted) return;
    var ok = await showConfirm("确定要提交数据吗？提交后不可再更改。");
    if (!ok) return;
    try {
      var data = await postJson("/api/collect/tasks/submit", { task_id: taskId });
      if (data.status === "ok") {
        showToast("数据已提交", "success");
        loadDetail();
      } else {
        showToast(data.error || "提交失败", "error");
      }
    } catch (err) {
      showToast("网络异常，提交失败", "error");
    }
  });

  loadDetail();
})();
