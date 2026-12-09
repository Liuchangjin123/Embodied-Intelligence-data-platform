(function () {
  "use strict";

  var STATUS_ORDER = ["pending", "working", "check_failed", "check_passed", "submitted"];
  var STATUS_NAMES = {
    pending: "待开始",
    working: "工作中",
    check_failed: "检查不合格",
    check_passed: "检查合格",
    submitted: "提交数据",
  };

  var state = {
    page: 1,
    pageSize: 10,
    total: 0,
    project: (function () {
      var m = /[?&]project=(\d+)/.exec(window.location.search);
      return m ? m[1] : "all";
    })(),
    status: "",
    taskMap: {},
    editingId: null,
  };

  var els = {
    projectTags: document.getElementById("project-tags"),
    filterTitle: document.getElementById("filter-title"),
    filterLabeler: document.getElementById("filter-labeler"),
    filterReviewer: document.getElementById("filter-reviewer"),
    filterTag: document.getElementById("filter-tag"),
    statusTabs: document.getElementById("status-tabs"),
    board: document.getElementById("label-board"),
    pageInfo: document.getElementById("page-info"),
    pageSize: document.getElementById("page-size"),
  };

  function escapeHtml(text) {
    var div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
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

  function formatSize(bytes) {
    if (!bytes || bytes < 0) return "--";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + " MB";
    return (bytes / 1073741824).toFixed(2) + " GB";
  }

  function formatDuration(seconds) {
    if (seconds == null || isNaN(seconds) || seconds < 0) return "--";
    var total = Math.round(seconds);
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    function pad(n) {
      return n < 10 ? "0" + n : String(n);
    }
    return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
  }

  function formatTime(iso) {
    if (!iso) return "--";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return String(iso);
    var diff = (Date.now() - date.getTime()) / 1000;
    if (diff < 60) return "创建于刚刚";
    if (diff < 3600) return "创建于" + Math.floor(diff / 60) + "分钟前";
    if (diff < 86400) return "创建于" + Math.floor(diff / 3600) + "小时前";
    if (diff < 86400 * 30) return "创建于" + Math.floor(diff / 86400) + "天前";
    return "创建于" + date.toLocaleDateString("zh-CN");
  }

  function initialOf(name) {
    return name ? name.slice(0, 2).toUpperCase() : "?";
  }

  async function fetchJson(url) {
    var response = await fetch(url, { credentials: "same-origin" });
    return response.json();
  }

  /* ---------- 项目栏 ---------- */

  function renderProjectTags(items) {
    els.projectTags.innerHTML = "";
    var allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "project-tag" + (state.project === "all" ? " active" : "");
    allBtn.dataset.project = "all";
    allBtn.textContent = "全部项目";
    els.projectTags.appendChild(allBtn);

    (items || []).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "project-tag" + (String(item.id) === String(state.project) ? " active" : "");
      btn.dataset.project = String(item.id);
      btn.textContent = item.name;
      els.projectTags.appendChild(btn);
    });
  }

  async function loadProjects() {
    try {
      var data = await fetchJson("/api/dataset/projects");
      renderProjectTags(data.items);
    } catch (err) {
      renderProjectTags([]);
    }
  }

  els.projectTags.addEventListener("click", function (event) {
    var btn = event.target.closest(".project-tag");
    if (!btn) return;
    els.projectTags.querySelectorAll(".project-tag").forEach(function (item) {
      item.classList.remove("active");
    });
    btn.classList.add("active");
    state.project = btn.dataset.project || "all";
    state.page = 1;
    loadTasks();
  });

  /* ---------- 卡片渲染 ---------- */

  function cardHtml(item, index) {
    var percent = item.total_count > 0
      ? Math.min(100, Math.round((item.done_count / item.total_count) * 100))
      : 0;
    var labeler = item.labeler || "--";
    var reviewer = item.reviewer || "--";
    var project = item.project || "--";
    return (
      '<article class="task-card">' +
      '<div class="card-preview pv-' + (index % 5) + '">' +
      '<img class="card-cover" src="/api/label/tasks/' + item.id + '/cover" alt="" loading="lazy"' +
      ' onerror="this.style.display=\'none\'">' +
      '<span class="card-cover-name">' + escapeHtml(item.name) + "</span></div>" +
      '<div class="card-head"><span class="card-name" title="' + escapeHtml(item.name) + '">' +
      escapeHtml(item.name) + '</span><span class="card-progress-num">' +
      item.done_count + " / " + item.total_count + "</span></div>" +
      '<div class="card-progress"><div class="bar" style="width:' + percent + '%"></div></div>' +
      '<div class="card-info">' +
      '<div class="card-row"><span class="row-label">项目</span>' +
      '<span class="project-badge">' + escapeHtml(project) + "</span></div>" +
      '<div class="card-row"><span class="row-label">标注员</span>' +
      '<span class="row-value"><span class="user-mini"><span class="avatar">' +
      escapeHtml(initialOf(labeler)) + "</span>" + escapeHtml(labeler) + "</span></span></div>" +
      '<div class="card-row"><span class="row-label">审核员</span>' +
      '<span class="row-value"><span class="user-mini"><span class="avatar">' +
      escapeHtml(initialOf(reviewer)) + "</span>" + escapeHtml(reviewer) + "</span></span></div>" +
      "</div>" +
      '<div class="card-foot">' +
      '<input type="checkbox" class="card-check" data-task-id="' + item.id + '" aria-label="选择任务">' +
      '<span class="card-time">' + escapeHtml(formatTime(item.created_at)) + "</span>" +
      '<button type="button" class="card-edit" data-task-id="' + item.id + '" title="编辑任务">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>' +
      "</button></div>" +
      "</article>"
    );
  }

  function renderBoard(items) {
    state.taskMap = {};
    (items || []).forEach(function (item) {
      state.taskMap[item.id] = item;
    });
    if (!items || items.length === 0) {
      els.board.innerHTML =
        '<div class="empty-state">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path>' +
        '<rect x="9" y="3" width="6" height="4" rx="1"></rect><path d="M9 14h6"></path></svg>' +
        "<p>暂无标注任务</p></div>";
      return;
    }

    // 按状态分组
    var groups = {};
    STATUS_ORDER.forEach(function (key) {
      groups[key] = [];
    });
    items.forEach(function (item) {
      (groups[item.status] || groups.pending).push(item);
    });

    var html = "";
    STATUS_ORDER.forEach(function (key) {
      var list = groups[key];
      if (!list || list.length === 0) return;
      html +=
        '<section class="board-group" data-status="' + key + '">' +
        '<div class="group-head">' +
        '<input type="checkbox" class="group-check" aria-label="全选该组">' +
        '<span class="group-title">' + STATUS_NAMES[key] + "</span>" +
        '<span class="group-count">' + list.length + "</span>" +
        '<svg class="group-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
        '<path d="m6 9 6 6 6-6"></path></svg>' +
        "</div>" +
        '<div class="group-body">' +
        list.map(cardHtml).join("") +
        "</div></section>";
    });
    els.board.innerHTML = html;
  }

  function renderStats(stats) {
    if (!stats) return;
    var map = {
      "": stats.all || 0,
      pending: stats.pending || 0,
      working: stats.working || 0,
      check_failed: stats.check_failed || 0,
      check_passed: stats.check_passed || 0,
      submitted: stats.submitted || 0,
    };
    els.statusTabs.querySelectorAll(".status-tab").forEach(function (tab) {
      var countEl = tab.querySelector(".tab-count");
      if (countEl) countEl.textContent = map[tab.dataset.status] || 0;
    });
  }

  function renderPager(data) {
    state.total = data.total || 0;
    var start = state.total === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
    var end = Math.min(state.page * state.pageSize, state.total);
    els.pageInfo.textContent = start + "–" + end + " of " + state.total;
    document.getElementById("page-prev").disabled = state.page <= 1;
    document.getElementById("page-next").disabled = end >= state.total;
  }

  async function loadTasks() {
    var keyword = els.filterTitle.value.trim();
    var labeler = els.filterLabeler.value;
    var reviewer = els.filterReviewer.value;
    var tag = els.filterTag.value;
    var url =
      "/api/label/tasks?page=" + state.page + "&page_size=" + state.pageSize;
    if (keyword) url += "&keyword=" + encodeURIComponent(keyword);
    if (labeler) url += "&labeler=" + encodeURIComponent(labeler);
    if (reviewer) url += "&reviewer=" + encodeURIComponent(reviewer);
    if (tag) url += "&tag=" + encodeURIComponent(tag);
    if (state.status) url += "&status=" + encodeURIComponent(state.status);
    if (state.project !== "all") url += "&project=" + encodeURIComponent(state.project);

    try {
      var data = await fetchJson(url);
      renderBoard(data.items);
      renderStats(data.stats);
      renderPager(data);
    } catch (err) {
      renderBoard([]);
    }
    updateSelection();
  }

  /* ---------- 选项加载 ---------- */

  function memberOptionsHtml(users) {
    return (users || [])
      .map(function (item) {
        return '<option value="' + item.id + '">' + escapeHtml(item.name) + "</option>";
      })
      .join("");
  }

  function fillMemberSelects(users) {
    // 标注员/审核员按项目 + 角色区分
    var labelers = (users || []).filter(function (u) { return u.role === "labeler"; });
    var reviewers = (users || []).filter(function (u) { return u.role === "reviewer"; });
    document.getElementById("create-labeler").innerHTML =
      '<option value="">未分配</option>' + memberOptionsHtml(labelers);
    document.getElementById("edit-labeler").innerHTML =
      '<option value="">未分配</option>' + memberOptionsHtml(labelers);
    document.getElementById("create-reviewer").innerHTML =
      '<option value="">未分配</option>' + memberOptionsHtml(reviewers);
    document.getElementById("edit-reviewer").innerHTML =
      '<option value="">未分配</option>' + memberOptionsHtml(reviewers);
  }

  async function loadProjectMembers(projectId) {
    try {
      var url = "/api/label/options" + (projectId ? "?project=" + encodeURIComponent(projectId) : "");
      var data = await fetchJson(url);
      fillMemberSelects(data.users || []);
      return data.users || [];
    } catch (err) {
      fillMemberSelects([]);
      return [];
    }
  }

  async function loadOptions() {
    try {
      var data = await fetchJson("/api/label/options");
      var userOptions = (data.users || [])
        .map(function (item) {
          return '<option value="' + escapeHtml(item.username) + '">' + escapeHtml(item.name) + "</option>";
        })
        .join("");
      els.filterLabeler.insertAdjacentHTML("beforeend", userOptions);
      els.filterReviewer.insertAdjacentHTML("beforeend", userOptions);

      fillMemberSelects(data.users || []);

      var tagOptions = (data.tags || [])
        .map(function (tag) {
          return '<option value="' + escapeHtml(tag) + '">' + escapeHtml(tag) + "</option>";
        })
        .join("");
      els.filterTag.insertAdjacentHTML("beforeend", tagOptions);

      var projectOptions = (data.projects || [])
        .map(function (item) {
          return '<option value="' + item.id + '">' + escapeHtml(item.name) + "</option>";
        })
        .join("");
      document.getElementById("edit-project").insertAdjacentHTML("beforeend", projectOptions);
      document.getElementById("create-project").insertAdjacentHTML("beforeend", projectOptions);

      state.optionUsers = data.users || [];
    } catch (err) {
      /* 选项加载失败保持空下拉 */
    }
  }

  /* ---------- 筛选与分页 ---------- */

  document.getElementById("btn-search").addEventListener("click", function () {
    state.page = 1;
    loadTasks();
  });

  els.filterTitle.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      state.page = 1;
      loadTasks();
    }
  });

  document.getElementById("btn-reset").addEventListener("click", function () {
    els.filterTitle.value = "";
    els.filterLabeler.value = "";
    els.filterReviewer.value = "";
    els.filterTag.value = "";
    state.page = 1;
    loadTasks();
  });

  els.statusTabs.addEventListener("click", function (event) {
    var tab = event.target.closest(".status-tab");
    if (!tab) return;
    els.statusTabs.querySelectorAll(".status-tab").forEach(function (node) {
      node.classList.remove("active");
    });
    tab.classList.add("active");
    state.status = tab.dataset.status || "";
    state.page = 1;
    loadTasks();
  });

  document.getElementById("page-prev").addEventListener("click", function () {
    if (state.page > 1) {
      state.page -= 1;
      loadTasks();
    }
  });

  document.getElementById("page-next").addEventListener("click", function () {
    if (state.page * state.pageSize < state.total) {
      state.page += 1;
      loadTasks();
    }
  });

  els.pageSize.addEventListener("change", function () {
    state.pageSize = parseInt(els.pageSize.value, 10) || 10;
    state.page = 1;
    loadTasks();
  });

  /* ---------- 批量选择与删除 ---------- */

  var selectInfo = document.getElementById("select-info");
  var btnBatchDel = document.getElementById("btn-batch-del");

  function selectedIds() {
    return Array.prototype.slice
      .call(els.board.querySelectorAll(".card-check"))
      .filter(function (box) {
        return box.checked;
      })
      .map(function (box) {
        return parseInt(box.dataset.taskId, 10);
      });
  }

  function updateSelection() {
    var count = selectedIds().length;
    selectInfo.textContent = count > 0 ? "已选择" + count + "个任务" : "未选择任务";
    btnBatchDel.disabled = count === 0;

    // 同步组头复选框状态
    els.board.querySelectorAll(".board-group").forEach(function (group) {
      var groupCheck = group.querySelector(".group-check");
      var cards = group.querySelectorAll(".card-check");
      if (!groupCheck || cards.length === 0) return;
      var checkedCount = Array.prototype.filter.call(cards, function (box) {
        return box.checked;
      }).length;
      groupCheck.checked = checkedCount === cards.length;
      groupCheck.indeterminate = checkedCount > 0 && checkedCount < cards.length;
    });
  }

  els.board.addEventListener("change", function (event) {
    // 组头全选
    if (event.target.classList.contains("group-check")) {
      var checked = event.target.checked;
      event.target.closest(".board-group").querySelectorAll(".card-check").forEach(function (box) {
        box.checked = checked;
      });
    }
    updateSelection();
  });

  btnBatchDel.addEventListener("click", async function () {
    var ids = selectedIds();
    if (ids.length === 0) return;

    var confirmed = await showConfirm(
      "确认删除选中的 " + ids.length + " 个任务？删除后不可恢复。"
    );
    if (!confirmed) return;

    try {
      var response = await fetch("/api/label/tasks/delete", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({ ids: ids }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        showToast(data.message || "删除成功", "success");
        state.page = 1;
        loadTasks();
      } else {
        showToast(data.error || "删除失败，请稍后重试", "error");
      }
    } catch (err) {
      showToast("网络异常，请稍后重试", "error");
    }
  });

  /* ---------- 卡片交互 ---------- */

  els.board.addEventListener("click", function (event) {
    // 组头折叠
    var head = event.target.closest(".group-head");
    if (head && !event.target.classList.contains("group-check")) {
      head.parentElement.classList.toggle("collapsed");
      return;
    }
    // 编辑按钮 → 打开编辑弹窗
    var editBtn = event.target.closest(".card-edit");
    if (editBtn) {
      openEditModal(parseInt(editBtn.dataset.taskId, 10));
      return;
    }
    // 点击卡片（非复选框/编辑按钮）→ 进入任务详情
    var card = event.target.closest(".task-card");
    if (card && !event.target.classList.contains("card-check")) {
      var idEl = card.querySelector(".card-check");
      if (idEl) {
        window.location.href = "/label/" + idEl.dataset.taskId;
      }
    }
  });

  /* ---------- 编辑任务弹窗 ---------- */

  var editModal = document.getElementById("edit-modal");
  var editError = document.getElementById("edit-error");

  async function openEditModal(taskId) {
    var task = state.taskMap[taskId];
    if (!task) return;
    state.editingId = taskId;
    editError.textContent = "";

    document.getElementById("edit-title").value = task.name || "";
    document.getElementById("edit-project").value = task.project_id || "";
    // 标注员/审核员与项目关联：按任务项目加载成员后回填
    await loadProjectMembers(task.project_id || "");
    document.getElementById("edit-labeler").value = task.labeler_id || "";
    document.getElementById("edit-reviewer").value = task.reviewer_id || "";
    document.getElementById("edit-status").value = task.status || "pending";
    document.getElementById("edit-tags").value = (task.tags || []).join(", ");
    document.getElementById("edit-done").value = task.done_count || 0;
    document.getElementById("edit-total").value = task.total_count || 0;

    editModal.hidden = false;
    document.getElementById("edit-title").focus();
  }

  function closeEditModal() {
    editModal.hidden = true;
    state.editingId = null;
  }

  document.getElementById("edit-project").addEventListener("change", function () {
    loadProjectMembers(this.value || "");
    document.getElementById("edit-labeler").value = "";
    document.getElementById("edit-reviewer").value = "";
  });

  document.getElementById("edit-close").addEventListener("click", closeEditModal);
  document.getElementById("edit-cancel").addEventListener("click", closeEditModal);
  editModal.addEventListener("click", function (event) {
    if (event.target === editModal) closeEditModal();
  });

  document.getElementById("edit-ok").addEventListener("click", async function () {
    var name = document.getElementById("edit-title").value.trim();
    if (!name) {
      editError.textContent = "任务名称不能为空";
      return;
    }

    var okBtn = document.getElementById("edit-ok");
    okBtn.disabled = true;
    try {
      var response = await fetch("/api/label/tasks/update", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({
          id: state.editingId,
          name: name,
          project_id: document.getElementById("edit-project").value || null,
          labeler_id: document.getElementById("edit-labeler").value || null,
          reviewer_id: document.getElementById("edit-reviewer").value || null,
          status: document.getElementById("edit-status").value,
          tags: document.getElementById("edit-tags").value
            .split(/[,，]/)
            .map(function (item) { return item.trim(); })
            .filter(Boolean),
          done_count: parseInt(document.getElementById("edit-done").value, 10) || 0,
          total_count: parseInt(document.getElementById("edit-total").value, 10) || 0,
        }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        closeEditModal();
        showToast(data.message || "任务信息已更新", "success");
        loadTasks();
      } else {
        editError.textContent = data.error || "保存失败";
      }
    } catch (err) {
      editError.textContent = "网络异常，保存失败";
    } finally {
      okBtn.disabled = false;
    }
  });

  /* ---------- 创建任务弹窗 ---------- */

  var createModal = document.getElementById("create-modal");
  var createError = document.getElementById("create-error");
  var dataPicker = document.getElementById("data-picker");
  var dataBox = document.getElementById("data-table-box");
  var selectedDataIds = [];
  var availableData = [];
  var dataPage = 1;
  var DATA_PAGE_SIZE = 10;

  function renderDataTable() {
    var tbody = document.getElementById("data-tbody");
    var total = availableData.length;
    var totalPages = Math.max(1, Math.ceil(total / DATA_PAGE_SIZE));
    if (dataPage > totalPages) dataPage = totalPages;

    if (total === 0) {
      var usedCount = window.__usedCount || 0;
      var emptyMsg = usedCount > 0
        ? "暂无可选数据（该项目下 " + usedCount + " 条数据已分配给其他任务，可删除对应任务释放）"
        : "该项目下暂无数据，请先在数据列表上传";
      tbody.innerHTML =
        '<tr class="empty-row"><td colspan="6"><div class="empty-state"><p>' + emptyMsg + "</p></div></td></tr>";
    } else {
      var start = (dataPage - 1) * DATA_PAGE_SIZE;
      tbody.innerHTML = availableData
        .slice(start, start + DATA_PAGE_SIZE)
        .map(function (item) {
          var checkedAttr = selectedDataIds.indexOf(item.id) >= 0 ? " checked" : "";
          return (
            '<tr><td class="col-check"><input type="checkbox" class="data-row-check" data-id="' +
            item.id + '"' + checkedAttr + "></td>" +
            "<td>" + escapeHtml(item.name) + "</td>" +
            "<td>" + escapeHtml(item.file_type === "mcap" ? "MCAP" : "LeRobot") + "</td>" +
            "<td>" + formatDuration(item.duration_s) + "</td>" +
            "<td>" + formatSize(item.size_bytes) + "</td>" +
            "<td>" + escapeHtml(item.collect_task || "--") + "</td></tr>"
          );
        })
        .join("");
    }

    document.getElementById("data-page-info").textContent = dataPage + " / " + totalPages;
    document.getElementById("data-page-prev").disabled = dataPage <= 1;
    document.getElementById("data-page-next").disabled = dataPage >= totalPages;
  }

  async function loadAvailableData() {
    var projectId = document.getElementById("create-project").value;
    var url = "/api/label/available-data";
    if (projectId) url += "?project=" + encodeURIComponent(projectId);
    var usedCount = 0;
    try {
      var data = await fetchJson(url);
      availableData = data.items || [];
      usedCount = data.used_count || 0;
    } catch (err) {
      availableData = [];
    }
    window.__usedCount = usedCount;
    selectedDataIds = [];
    dataPage = 1;
    renderDataTable();
    syncSelection();
  }

  function syncSelection() {
    var count = selectedDataIds.length;
    document.getElementById("picker-text").textContent =
      count > 0 ? "已选 " + count + " 条数据" : "点击选择要标注的数据";

    var hasLabeler = Boolean(document.getElementById("create-labeler").value);
    var hasReviewer = Boolean(document.getElementById("create-reviewer").value);
    document.getElementById("assign-labeler-count").textContent = hasLabeler ? "1" : "0";
    document.getElementById("assign-reviewer-count").textContent = hasReviewer ? "1" : "0";
    document.getElementById("assign-data-count").textContent = String(count);

    var assignBody = document.getElementById("assign-body");
    if (hasLabeler && count > 0) {
      assignBody.textContent =
        "任务分配预览：标注员负责标注 " + count + " 条数据" +
        (hasReviewer ? "，审核员复核" : "") + "";
    } else {
      assignBody.textContent = "请选择标注员以查看任务分配预览";
    }
  }

  dataPicker.addEventListener("click", function () {
    var opening = dataBox.hidden;
    dataBox.hidden = !opening;
    dataPicker.classList.toggle("open", opening);
    if (opening && !dataBox.dataset.loaded) {
      dataBox.dataset.loaded = "1";
      loadAvailableData();
    }
  });

  document.getElementById("create-project").addEventListener("change", function () {
    // 选择项目后自动弹出数据表格
    dataBox.hidden = false;
    dataPicker.classList.add("open");
    dataBox.dataset.loaded = "1";
    loadAvailableData();
    // 标注员/审核员与项目关联：按所选项目刷新成员
    loadProjectMembers(this.value || "");
    document.getElementById("create-labeler").value = "";
    document.getElementById("create-reviewer").value = "";
  });

  dataBox.addEventListener("change", function (event) {
    if (event.target.id === "data-check-all") {
      // 全选/取消当前页
      var checkedAll = event.target.checked;
      var start = (dataPage - 1) * DATA_PAGE_SIZE;
      availableData.slice(start, start + DATA_PAGE_SIZE).forEach(function (item) {
        var idx = selectedDataIds.indexOf(item.id);
        if (checkedAll && idx < 0) {
          selectedDataIds.push(item.id);
        } else if (!checkedAll && idx >= 0) {
          selectedDataIds.splice(idx, 1);
        }
      });
      dataBox.querySelectorAll(".data-row-check").forEach(function (box) {
        box.checked = checkedAll;
      });
    } else if (event.target.classList.contains("data-row-check")) {
      var id = parseInt(event.target.dataset.id, 10);
      var pos = selectedDataIds.indexOf(id);
      if (event.target.checked && pos < 0) {
        selectedDataIds.push(id);
      } else if (!event.target.checked && pos >= 0) {
        selectedDataIds.splice(pos, 1);
      }
    }
    syncSelection();
  });

  document.getElementById("data-page-prev").addEventListener("click", function () {
    if (dataPage > 1) {
      dataPage -= 1;
      renderDataTable();
    }
  });

  document.getElementById("data-page-next").addEventListener("click", function () {
    var totalPages = Math.max(1, Math.ceil(availableData.length / DATA_PAGE_SIZE));
    if (dataPage < totalPages) {
      dataPage += 1;
      renderDataTable();
    }
  });

  document.getElementById("create-labeler").addEventListener("change", syncSelection);
  document.getElementById("create-reviewer").addEventListener("change", syncSelection);

  function openCreateModal() {
    createError.textContent = "";
    document.getElementById("create-title").value = "";
    document.getElementById("create-project").value = "";
    document.getElementById("create-labeler").value = "";
    document.getElementById("create-reviewer").value = "";
    document.getElementById("data-check-all").checked = false;
    dataBox.hidden = true;
    dataBox.removeAttribute("data-loaded");
    dataPicker.classList.remove("open");
    selectedDataIds = [];
    renderDataTable([]);
    syncSelection();
    createModal.hidden = false;
    document.getElementById("create-title").focus();
  }

  function closeCreateModal() {
    createModal.hidden = true;
  }

  document.getElementById("btn-create").addEventListener("click", openCreateModal);
  document.getElementById("create-close").addEventListener("click", closeCreateModal);
  document.getElementById("create-cancel").addEventListener("click", closeCreateModal);
  createModal.addEventListener("click", function (event) {
    if (event.target === createModal) closeCreateModal();
  });

  document.getElementById("create-ok").addEventListener("click", async function () {
    var name = document.getElementById("create-title").value.trim();
    if (!name) {
      createError.textContent = "任务名称不能为空";
      return;
    }
    var projectId = document.getElementById("create-project").value;
    if (!projectId) {
      createError.textContent = "请选择项目";
      return;
    }
    var labelerId = document.getElementById("create-labeler").value;
    if (!labelerId) {
      createError.textContent = "请选择标注员";
      return;
    }
    if (selectedDataIds.length === 0) {
      createError.textContent = "请选择要标注的数据";
      return;
    }

    var okBtn = document.getElementById("create-ok");
    okBtn.disabled = true;
    try {
      var response = await fetch("/api/label/create", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({
          name: name,
          project_id: parseInt(projectId, 10),
          labeler_id: parseInt(labelerId, 10),
          reviewer_id: document.getElementById("create-reviewer").value || null,
          data_file_ids: selectedDataIds,
        }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        closeCreateModal();
        showToast(data.message || "标注任务创建成功", "success");
        loadTasks();
      } else {
        createError.textContent = data.error || "创建失败";
      }
    } catch (err) {
      createError.textContent = "网络异常，创建失败";
    } finally {
      okBtn.disabled = false;
    }
  });

  /* ---------- 防自动填充（点击/聚焦即解锁输入） ---------- */

  ["filter-title", "create-title"].forEach(function (id) {
    var input = document.getElementById(id);
    input.value = "";
    ["mousedown", "focus"].forEach(function (evt) {
      input.addEventListener(evt, function () {
        input.removeAttribute("readonly");
      });
    });
  });

  /* ---------- 初始化 ---------- */

  /* 从子页面返回（bfcache 恢复）时自动刷新列表 */
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) {
      loadTasks();
    }
  });

  loadProjects();
  loadOptions();
  loadTasks();
})();
