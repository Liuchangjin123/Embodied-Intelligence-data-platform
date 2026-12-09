(function () {
  "use strict";

  var projectTags = document.getElementById("project-tags");
  var fileTbody = document.getElementById("file-tbody");
  var checkAll = document.getElementById("check-all");
  var pageInfo = document.getElementById("page-info");
  var pageSize = document.getElementById("page-size");

  var state = {
    project: "all",
    page: 1,
    pageSize: 100,
    total: 0,
    selectedCount: 0,
  };

  /* ---------- 项目栏：从数据库读取项目名 ---------- */

  function renderProjectTags(items) {
    projectTags.innerHTML = "";

    var allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "project-tag active";
    allBtn.dataset.project = "all";
    allBtn.textContent = "全部项目";
    projectTags.appendChild(allBtn);

    (items || []).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "project-tag";
      btn.dataset.project = String(item.id);
      btn.textContent = item.name;
      projectTags.appendChild(btn);
    });
  }

  async function loadProjects() {
    try {
      var response = await fetch("/api/dataset/projects", { credentials: "same-origin" });
      var data = await response.json();
      renderProjectTags(data.items);
      // 支持 /dataset?project=ID 直达过滤（项目卡片箭头跳转）
      var match = /[?&]project=(\d+)/.exec(window.location.search);
      if (match) {
        var tag = projectTags.querySelector('[data-project="' + match[1] + '"]');
        if (tag) tag.click();
      }
    } catch (err) {
      renderProjectTags([]);
    }
  }

  projectTags.addEventListener("click", function (event) {
    var btn = event.target.closest(".project-tag");
    if (!btn) {
      return;
    }
    projectTags.querySelectorAll(".project-tag").forEach(function (item) {
      item.classList.remove("active");
    });
    btn.classList.add("active");
    state.project = btn.dataset.project || "all";
    state.page = 1;
    loadFiles();
  });

  /* ---------- 状态筛选（已分配/未分配互斥，已标注/未标注互斥） ---------- */

  document.querySelectorAll(".state-tag").forEach(function (tag) {
    tag.addEventListener("click", function () {
      var group = tag.dataset.group;
      var wasActive = tag.classList.contains("active");
      document.querySelectorAll('.state-tag[data-group="' + group + '"]').forEach(function (node) {
        node.classList.remove("active");
      });
      if (!wasActive) {
        tag.classList.add("active");
      }
      state.page = 1;
      loadFiles();
    });
  });

  /* ---------- 数据列表（数据接入后填充） ---------- */

  function renderFiles(items) {
    if (!items || items.length === 0) {
      fileTbody.innerHTML =
        '<tr class="empty-row"><td colspan="12">' +
        '<div class="empty-state">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M4 7c0-1.1.9-2 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"></path>' +
        '<path d="M9 13h6"></path>' +
        "</svg><p>暂无数据</p></div></td></tr>";
      return;
    }

    var rows = items.map(function (item) {
      return (
        '<tr data-id="' + item.id + '">' +
        '<td class="col-check"><input type="checkbox" class="row-check"></td>' +
        '<td class="col-name"><a class="file-preview-link" href="/preview/' + item.id + '" title="预览数据">' + escapeHtml(item.name || "") + "</a></td>" +
        '<td><a class="file-download" href="/api/dataset/files/' + item.id + '/download" title="下载文件">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 4v10"></path><path d="m8 11 4 4 4-4"></path><path d="M5 19h14"></path></svg>' +
        formatSize(item.size_bytes) + "</a></td>" +
        "<td>" + formatDuration(item.duration_s) + "</td>" +
        "<td>" + escapeHtml(item.project || "--") + "</td>" +
        "<td>" + escapeHtml(item.uploader || "--") + "</td>" +
        "<td>" + escapeHtml(formatTime(item.uploaded_at)) + "</td>" +
        "<td>" + escapeHtml(item.collection_task || "未关联") + "</td>" +
        "<td>" + (item.assigned
          ? '<span class="assign-tag assigned" title="' + escapeHtml(item.label_task || "") + '">已分配</span>'
          : '<span class="assign-tag unassigned">未分配</span>') + "</td>" +
        "<td>" + annotationCell(item) + "</td>" +
        "<td>" + escapeHtml(item.qa_result || "无质检") + "</td>" +
        "</tr>"
      );
    });
    fileTbody.innerHTML = rows.join("");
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

  function escapeHtml(text) {
    var div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  function annotationCell(item) {
    var count = item.label_count || 0;
    if (count > 0) {
      return '<span class="ann-state done">' + count + "</span>";
    }
    return '<span class="ann-state none">未标注</span>';
  }

  function formatDuration(seconds) {
    if (seconds == null || isNaN(seconds) || seconds < 0) {
      return "--";
    }
    var total = Math.round(seconds);
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    function pad(n) {
      return n < 10 ? "0" + n : String(n);
    }
    return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
  }

  function formatSize(bytes) {
    if (!bytes || bytes < 0) {
      return "--";
    }
    if (bytes < 1024) {
      return bytes + " B";
    }
    if (bytes < 1024 * 1024) {
      return (bytes / 1024).toFixed(1) + " KB";
    }
    if (bytes < 1024 * 1024 * 1024) {
      return (bytes / 1024 / 1024).toFixed(1) + " MB";
    }
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }

  function formatTime(iso) {
    if (!iso) {
      return "--";
    }
    var date = new Date(iso);
    if (isNaN(date.getTime())) {
      return String(iso);
    }
    return date.toLocaleString("zh-CN", { hour12: false });
  }

  function renderPager(data) {
    state.total = data.total || 0;
    var start = state.total === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
    var end = Math.min(state.page * state.pageSize, state.total);
    pageInfo.textContent = start + "–" + end + " of " + state.total;
    document.getElementById("page-prev").disabled = state.page <= 1;
    document.getElementById("page-next").disabled = end >= state.total;
  }

  async function loadFiles() {
    try {
      var keyword = document.getElementById("filter-file").value.trim();
      var url = "/api/dataset/files?page=" + state.page + "&page_size=" + state.pageSize;
      if (keyword) {
        url += "&keyword=" + encodeURIComponent(keyword);
      }
      // 分配/标注状态筛选
      var assignTag = document.querySelector('.state-tag[data-group="assign"].active');
      var labelTag = document.querySelector('.state-tag[data-group="label"].active');
      if (assignTag) url += "&assign=" + encodeURIComponent(assignTag.dataset.state);
      if (labelTag) url += "&label=" + encodeURIComponent(labelTag.dataset.state);
      if (state.project && state.project !== "all") {
        url += "&project=" + encodeURIComponent(state.project);
      }
      var response = await fetch(url, { credentials: "same-origin" });
      var data = await response.json();
      renderFiles(data.items);
      renderPager(data);
    } catch (err) {
      renderFiles([]);
    }
  }

  /* ---------- 表格选择与分页 ---------- */

  function selectedIds() {
    var ids = [];
    fileTbody.querySelectorAll(".row-check:checked").forEach(function (box) {
      var tr = box.closest("tr");
      if (tr && tr.dataset.id) {
        ids.push(parseInt(tr.dataset.id, 10));
      }
    });
    return ids;
  }

  function updateActionButtons() {
    var hasSelection = selectedIds().length > 0;
    document.querySelectorAll(".act-btn[data-act]").forEach(function (btn) {
      var act = btn.dataset.act;
      if (act === "import" || act === "totop") {
        return;
      }
      btn.disabled = !hasSelection;
    });
  }

  checkAll.addEventListener("change", function () {
    fileTbody.querySelectorAll(".row-check").forEach(function (box) {
      box.checked = checkAll.checked;
    });
    updateActionButtons();
  });

  fileTbody.addEventListener("change", function (event) {
    if (event.target.classList.contains("row-check")) {
      updateActionButtons();
    }
  });

  document.getElementById("page-prev").addEventListener("click", function () {
    if (state.page > 1) {
      state.page -= 1;
      loadFiles();
    }
  });

  document.getElementById("page-next").addEventListener("click", function () {
    state.page += 1;
    loadFiles();
  });

  pageSize.addEventListener("change", function () {
    state.pageSize = parseInt(pageSize.value, 10) || 100;
    state.page = 1;
    loadFiles();
  });

  /* ---------- 筛选操作 ---------- */

  document.getElementById("btn-search").addEventListener("click", function () {
    state.page = 1;
    loadFiles();
  });

  document.getElementById("btn-reset").addEventListener("click", function () {
    document.getElementById("filter-file").value = "";
    document.getElementById("filter-robot").value = "";
    document.getElementById("filter-label").value = "";
    document.getElementById("filter-qa").value = "";
    document.querySelectorAll(".state-tag").forEach(function (tag) {
      tag.classList.remove("active");
    });
    state.page = 1;
    loadFiles();
  });

  /* ---------- 批量操作（待数据接入后启用） ---------- */

  async function deleteSelected() {
    var ids = selectedIds();
    if (ids.length === 0) {
      return;
    }
    var confirmed = await showConfirm(
      "确认删除选中的 " + ids.length + " 条数据？删除后不可恢复。"
    );
    if (!confirmed) {
      return;
    }

    try {
      var response = await fetch("/api/dataset/files/delete", {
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
        checkAll.checked = false;
        loadFiles();
      } else {
        showToast(data.error || "删除失败，请稍后重试", "error");
      }
    } catch (err) {
      showToast("网络异常，请稍后重试", "error");
    }
  }

  document.querySelectorAll(".act-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var act = btn.dataset.act;
      if (act === "totop") {
        var content = document.querySelector(".content");
        if (content) {
          content.scrollTo({ top: 0, behavior: "smooth" });
        }
      } else if (act === "delete") {
        deleteSelected();
      } else if (act === "import") {
        showToast("该功能暂未开放，敬请期待");
      } else if (selectedIds().length > 0) {
        showToast("该功能暂未开放，敬请期待");
      }
    });
  });

  /* ---------- 初始化 ---------- */

  // 防止浏览器自动填充用户名到文件名搜索框（点击/聚焦即解锁）
  var filterFile = document.getElementById("filter-file");
  filterFile.value = "";
  ["mousedown", "focus"].forEach(function (evt) {
    filterFile.addEventListener(evt, function () {
      filterFile.removeAttribute("readonly");
    });
  });

  loadProjects();
  loadFiles();
})();
