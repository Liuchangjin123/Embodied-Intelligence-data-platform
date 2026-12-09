(function () {
  "use strict";

  var state = {
    page: 1,
    pageSize: 100,
    total: 0,
    project: "all",
    steps: [],
  };

  var els = {
    projectTags: document.getElementById("project-tags"),
    filterName: document.getElementById("filter-title"),
    filterCollector: document.getElementById("filter-collector"),
    filterStatus: document.getElementById("filter-status"),
    statusTabs: document.getElementById("status-tabs"),
    taskTbody: document.getElementById("task-tbody"),
    pageInfo: document.getElementById("page-info"),
    pageSize: document.getElementById("page-size"),
    modal: document.getElementById("task-modal"),
    taskError: document.getElementById("task-error"),
    stepList: document.getElementById("step-list"),
  };

  var STATUS_MAP = {
    pending: ["待开始", "s-pending"],
    working: ["工作中", "s-working"],
    to_check: ["待检查", "s-to_check"],
    check_failed: ["检查不合格", "s-check_failed"],
    check_passed: ["检查合格", "s-check_passed"],
    submitted: ["提交数据", "s-submitted"],
  };

  var ACTION_COLORS = ["a-yellow", "a-green", "a-blue", "a-purple", "a-orange"];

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

  function escapeHtml(text) {
    var div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  function formatTime(iso) {
    if (!iso) return "--";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return String(iso);
    var diff = (Date.now() - date.getTime()) / 1000;
    if (diff < 60) return "刚刚";
    if (diff < 3600) return Math.floor(diff / 60) + "分钟前";
    if (diff < 86400) return Math.floor(diff / 3600) + "小时前";
    if (diff < 86400 * 30) return Math.floor(diff / 86400) + "天前";
    return date.toLocaleDateString("zh-CN");
  }

  async function fetchJson(url, options) {
    var response = await fetch(url, options || { credentials: "same-origin" });
    return response.json();
  }

  /* ---------- 项目栏 ---------- */

  function renderProjectTags(items) {
    els.projectTags.innerHTML = "";
    var allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "project-tag active";
    allBtn.dataset.project = "all";
    allBtn.textContent = "全部项目";
    els.projectTags.appendChild(allBtn);

    (items || []).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "project-tag";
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

  /* ---------- 任务表格 ---------- */

  function actionTagsHtml(actions) {
    if (!actions || actions.length === 0) {
      return '<span class="picker-hint">--</span>';
    }
    return (
      '<div class="action-tags">' +
      actions
        .map(function (action, idx) {
          return (
            '<span class="action-tag ' +
            ACTION_COLORS[idx % ACTION_COLORS.length] +
            '">' +
            escapeHtml(action) +
            "</span>"
          );
        })
        .join("") +
      "</div>"
    );
  }

  function renderTasks(items) {
    if (!items || items.length === 0) {
      els.taskTbody.innerHTML =
        '<tr class="empty-row"><td colspan="7"><div class="empty-state">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path>' +
        '<rect x="9" y="3" width="6" height="4" rx="1"></rect><path d="M9 14h6"></path></svg>' +
        "<p>暂无采集任务</p></div></td></tr>";
      return;
    }

    els.taskTbody.innerHTML = items
      .map(function (item) {
        var st = STATUS_MAP[item.status] || ["--", "s-pending"];
        var percent = item.target_count > 0
          ? Math.min(100, Math.round((item.collected_count / item.target_count) * 100))
          : 0;
        var collector = item.collector || "--";
        var initial = collector === "--" ? "?" : collector.slice(0, 2).toUpperCase();
        return (
          '<tr class="task-row" data-task-id="' + item.id + '" title="点击查看该任务的采集数据">' +
          '<td class="col-taskname"><a class="data-link" href="/collect/' + item.id + '"><strong>' + escapeHtml(item.name) + "</strong></a></td>" +
          '<td class="col-progress"><div class="progress-cell">' +
          '<div class="progress"><div class="bar" style="width:' + percent + '%"></div></div>' +
          '<span class="progress-text">' + item.collected_count + " / " + item.target_count + " 条</span></div></td>" +
          "<td>" + actionTagsHtml(item.actions) + "</td>" +
          "<td>" + escapeHtml(item.project || "--") + "</td>" +
          '<td><div class="collector-cell"><span class="collector-avatar">' +
          escapeHtml(initial) + "</span>" + escapeHtml(collector) + "</div></td>" +
          "<td>" + formatTime(item.created_at) + "</td>" +
          '<td><span class="task-status ' + st[1] + '">' + st[0] + "</span></td>" +
          "</tr>"
        );
      })
      .join("");
  }

  function renderStats(stats) {
    if (!stats) return;
    var map = {
      "": stats.all || 0,
      pending: stats.pending || 0,
      working: stats.working || 0,
      to_check: stats.to_check || 0,
      check_failed: stats.check_failed || 0,
      check_passed: stats.check_passed || 0,
      submitted: stats.submitted || 0,
    };
    els.statusTabs.querySelectorAll(".status-tab").forEach(function (tab) {
      var countEl = tab.querySelector(".tab-count");
      if (countEl) {
        countEl.textContent = map[tab.dataset.status] || 0;
      }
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
    var keyword = els.filterName.value.trim();
    var collector = els.filterCollector.value;
    var status = els.filterStatus.value;
    var url =
      "/api/collect/tasks?page=" + state.page + "&page_size=" + state.pageSize;
    if (keyword) url += "&keyword=" + encodeURIComponent(keyword);
    if (collector) url += "&collector=" + encodeURIComponent(collector);
    if (status) url += "&status=" + encodeURIComponent(status);
    if (state.project !== "all") url += "&project=" + encodeURIComponent(state.project);

    try {
      var data = await fetchJson(url);
      renderTasks(data.items);
      renderStats(data.stats);
      renderPager(data);
    } catch (err) {
      renderTasks([]);
    }
  }

  /* ---------- 分页 ---------- */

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
    state.pageSize = parseInt(els.pageSize.value, 10) || 100;
    state.page = 1;
    loadTasks();
  });

  /* 点击任务行跳转数据详情页 */
  els.taskTbody.addEventListener("click", function (event) {
    if (event.target.closest("a")) return; // 链接自身跳转
    var row = event.target.closest("[data-task-id]");
    if (row) {
      window.location.href = "/collect/" + row.dataset.taskId;
    }
  });

  /* ---------- 筛选 ---------- */

  /* 状态下拉与标签栏双向同步 */
  function syncStatusTabs() {
    var value = els.filterStatus.value || "";
    els.statusTabs.querySelectorAll(".status-tab").forEach(function (tab) {
      tab.classList.toggle("active", (tab.dataset.status || "") === value);
    });
  }

  document.getElementById("btn-search").addEventListener("click", function () {
    // 点击搜索后同步下方：标签栏高亮 + 列表刷新
    syncStatusTabs();
    state.page = 1;
    loadTasks();
  });
  els.filterName.addEventListener("keydown", function (event) {
    if (event.key === "Enter") {
      state.page = 1;
      loadTasks();
    }
  });

  document.getElementById("btn-reset").addEventListener("click", function () {
    els.filterName.value = "";
    els.filterCollector.value = "";
    els.filterStatus.value = "";
    syncStatusTabs();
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
    els.filterStatus.value = tab.dataset.status || "";
    state.page = 1;
    loadTasks();
  });

  /* ---------- 创建任务弹框 ---------- */

  function openModal() {
    els.taskError.textContent = "";
    els.modal.hidden = false;
  }

  function closeModal() {
    els.modal.hidden = true;
  }

  document.getElementById("btn-create").addEventListener("click", openModal);
  document.getElementById("task-close").addEventListener("click", closeModal);
  document.getElementById("task-cancel").addEventListener("click", closeModal);
  els.modal.addEventListener("click", function (event) {
    if (event.target === els.modal) closeModal();
  });

  async function loadOptions() {
    try {
      var data = await fetchJson("/api/collect/options");

      var collectorOptions = (data.collectors || [])
        .map(function (item) {
          return '<option value="' + item.id + '">' + escapeHtml(item.name) + "</option>";
        })
        .join("");
      els.filterCollector.insertAdjacentHTML("beforeend", collectorOptions);
      document.getElementById("task-collector").insertAdjacentHTML("beforeend", collectorOptions);

      var deviceOptions = (data.devices || [])
        .map(function (item) {
          return '<option value="' + item.id + '">' + escapeHtml(item.name) + "</option>";
        })
        .join("");
      document.getElementById("task-device").insertAdjacentHTML("beforeend", deviceOptions);

      var projectOptions = (data.projects || [])
        .map(function (item) {
          return '<option value="' + item.id + '">' + escapeHtml(item.name) + "</option>";
        })
        .join("");
      document.getElementById("task-project").insertAdjacentHTML("beforeend", projectOptions);
    } catch (err) {
      /* 选项加载失败时保持空下拉 */
    }
  }

  // 采集员与项目关联：按所选项目 + 采集员角色刷新下拉
  async function loadProjectCollectors(projectId) {
    try {
      var url = "/api/collect/options" + (projectId ? "?project=" + encodeURIComponent(projectId) : "");
      var data = await fetchJson(url);
      var options = '<option value="">未分配</option>' + (data.collectors || [])
        .map(function (item) {
          return '<option value="' + item.id + '">' + escapeHtml(item.name) + "</option>";
        })
        .join("");
      document.getElementById("task-collector").innerHTML = options;
    } catch (err) {
      document.getElementById("task-collector").innerHTML = '<option value="">未分配</option>';
    }
  }

  document.getElementById("task-project").addEventListener("change", function () {
    loadProjectCollectors(this.value || "");
  });

  /* ---------- 采集步骤 ---------- */

  function renderSteps() {
    els.stepList.innerHTML = state.steps
      .map(function (step, idx) {
        return (
          '<div class="step-item">' +
          '<span class="step-badge">' + (idx + 2) + "</span>" +
          "<span>" + escapeHtml(step.action) +
          (step.object_name ? " · 物体 " + escapeHtml(step.object_name) : "") +
          (step.target_name ? " · 目标 " + escapeHtml(step.target_name) : "") +
          "</span>" +
          '<button type="button" class="step-del" data-idx="' + idx + '">删除</button>' +
          "</div>"
        );
      })
      .join("");
  }

  document.getElementById("btn-step-add").addEventListener("click", function () {
    var action = document.getElementById("step-action").value;
    if (!action) {
      els.taskError.textContent = "请选择采集动作";
      return;
    }
    state.steps.push({
      action: action,
      object_name: document.getElementById("step-object").value,
      target_name: document.getElementById("step-target").value,
      note: document.getElementById("step-note").value.trim(),
    });
    document.getElementById("step-action").value = "";
    document.getElementById("step-object").value = "";
    document.getElementById("step-target").value = "";
    document.getElementById("step-note").value = "";
    els.taskError.textContent = "";
    renderSteps();
  });

  els.stepList.addEventListener("click", function (event) {
    var btn = event.target.closest(".step-del");
    if (!btn) return;
    state.steps.splice(parseInt(btn.dataset.idx, 10), 1);
    renderSteps();
  });

  /* ---------- 提交创建 ---------- */

  document.getElementById("task-ok").addEventListener("click", async function () {
    var name = document.getElementById("task-title").value.trim();
    if (!name) {
      els.taskError.textContent = "任务名称不能为空";
      return;
    }
    var projectId = document.getElementById("task-project").value;
    if (!projectId) {
      els.taskError.textContent = "请选择项目";
      return;
    }

    var okBtn = document.getElementById("task-ok");
    okBtn.disabled = true;
    try {
      var response = await fetch("/api/collect/tasks", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({
          name: name,
          project_id: parseInt(projectId, 10),
          collector_id: document.getElementById("task-collector").value || null,
          device_id: document.getElementById("task-device").value || null,
          remote_teleop: document.getElementById("task-teleop").checked,
          target_count: parseInt(document.getElementById("task-count").value, 10) || 1,
          avg_duration: parseInt(document.getElementById("task-duration").value, 10) || 60,
          note: document.getElementById("task-note").value.trim(),
          initial_scene: document.getElementById("task-scene").value.trim(),
          steps: state.steps,
        }),
      });
      var data = await response.json();
      if (response.status === 200 && data.status === "ok") {
        closeModal();
        state.steps = [];
        renderSteps();
        ["task-title", "task-note", "task-scene", "step-note"].forEach(function (id) {
          document.getElementById(id).value = "";
        });
        ["task-project", "task-collector", "task-device"].forEach(function (id) {
          document.getElementById(id).value = "";
        });
        document.getElementById("task-teleop").checked = false;
        document.getElementById("task-count").value = "1";
        document.getElementById("task-duration").value = "60";
        loadTasks();
      } else {
        els.taskError.textContent = data.error || "创建失败";
      }
    } catch (err) {
      els.taskError.textContent = "网络异常，创建失败";
    } finally {
      okBtn.disabled = false;
    }
  });

  /* ---------- 初始化 ---------- */

  // 防止浏览器自动填充用户名到任务名称输入框（点击/聚焦即解锁）
  ["filter-title", "task-title"].forEach(function (id) {
    var input = document.getElementById(id);
    input.value = "";
    ["mousedown", "focus"].forEach(function (evt) {
      input.addEventListener(evt, function () {
        input.removeAttribute("readonly");
      });
    });
  });

  loadProjects();
  loadOptions();
  loadTasks();
})();
