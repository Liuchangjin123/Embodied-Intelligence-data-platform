(function () {
  "use strict";
  var state = { items: [], keyword: "", selected: {}, tab: "mine", editingId: null, canEdit: false, memberCandidates: [] };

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
  function selectedIds() {
    return Object.keys(state.selected).filter(function (k) { return state.selected[k]; })
      .map(function (k) { return parseInt(k, 10); });
  }

  /* 加载与渲染 */
  async function loadProjects() {
    var url = "/api/projects" + (state.keyword ? "?keyword=" + encodeURIComponent(state.keyword) : "");
    try {
      var data = await (await fetch(url, { credentials: "same-origin" })).json();
      state.items = data.items || [];
      state.canEdit = !!data.can_edit;
    } catch (err) { state.items = []; }
    syncManageUi();
    renderGrid();
  }

  function syncManageUi() {
    // 创建/删除/合并仅项目经理与管理员可用
    document.getElementById("btn-create-proj").hidden = !state.canEdit;
    document.getElementById("btn-batch").style.display = state.canEdit ? "" : "none";
    document.getElementById("proj-check-all").style.display = state.canEdit ? "" : "none";
  }

  function renderGrid() {
    var grid = document.getElementById("proj-grid");
    var empty = document.getElementById("proj-empty");
    if (state.tab !== "mine") {
      grid.innerHTML = "";
      empty.hidden = false;
      empty.querySelector("p").textContent = "暂无共享项目";
      return;
    }
    empty.hidden = state.items.length > 0;
    empty.querySelector("p").textContent = "暂无项目，点击右上角「创建项目」开始";
    grid.innerHTML = state.items.map(function (item, idx) {
      var checked = state.selected[item.id] ? " checked" : "";
      return '<article class="proj-card' + (state.selected[item.id] ? " selected" : "") + '" data-id="' + item.id + '">' +
        '<div class="proj-cover pv-' + (idx % 5) + '">' +
        '<img class="proj-cover-img" src="/api/projects/' + item.id + '/cover" alt="" loading="lazy" onerror="this.style.display=\'none\'">' +
        '<input type="checkbox" class="proj-cover-check" data-check="' + item.id + '"' + checked + ">" +
        (item.pinned ? '<span class="proj-pin-badge">置顶</span>' : "") +
        "</div>" +
        '<div class="proj-head" data-open="' + item.id + '"><span class="proj-name" title="' + esc(item.name) + '">' +
        esc(item.name) + '</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 6 6 6-6 6"></path></svg></div>' +
        '<div class="proj-stats">' +
        '<div class="proj-stat link" data-nav="/label?project=' + item.id + '" title="查看标注任务"><span>任务</span><b>' + item.task_count + "</b></div>" +
        '<div class="proj-stat link" data-nav="/dataset?project=' + item.id + '" title="查看数据"><span>数据</span><b>' + item.data_count + "</b></div>" +
        '<div class="proj-stat link" data-members="' + item.id + '" data-pname="' + esc(item.name) + '" title="查看项目人员"><span>用户</span><b>' + item.user_count + "</b></div></div>" +
        '<div class="proj-card-foot">' +
        (state.canEdit
          ? '<button type="button" class="proj-icon-btn edit" data-edit="' + item.id + '" title="编辑项目">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg></button>' +
            '<button type="button" class="proj-icon-btn del" data-del="' + item.id + '" title="删除项目">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"></path></svg></button>'
          : "") +
        "</div></article>";
    }).join("");
    document.getElementById("btn-batch").disabled = selectedIds().length === 0;
  }

  /* 标签页 / 搜索 */
  document.querySelectorAll(".proj-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      document.querySelectorAll(".proj-tab").forEach(function (t) { t.classList.remove("active"); });
      tab.classList.add("active");
      state.tab = tab.dataset.tab;
      renderGrid();
    });
  });
  var searchTimer = null;
  document.getElementById("proj-search").addEventListener("input", function () {
    var value = this.value.trim();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { state.keyword = value; loadProjects(); }, 250);
  });

  /* 选择 */
  document.getElementById("proj-check-all").addEventListener("change", function () {
    var on = this.checked;
    state.items.forEach(function (item) { state.selected[item.id] = on; });
    renderGrid();
  });
  /* 项目人员弹窗（项目经理/管理员可管理成员） */
  var membersModal = document.getElementById("members-modal");
  var membersProjectId = null;

  async function openMembers(projectId, projectName) {
    membersProjectId = parseInt(projectId, 10);
    document.getElementById("members-title").textContent = "项目人员（" + projectName + "）";
    var list = document.getElementById("members-list");
    list.innerHTML = '<div class="pin-desc">加载中…</div>';
    document.getElementById("member-add-row").hidden = !state.canEdit;
    membersModal.hidden = false;
    await refreshMembers();
  }

  async function refreshMembers() {
    var list = document.getElementById("members-list");
    try {
      var members = await fetch("/api/users?project=" + encodeURIComponent(membersProjectId), { credentials: "same-origin" })
        .then(function (r) { return r.json(); });
      var items = members.items || [];
      if (!items.length) {
        list.innerHTML = '<div class="pin-desc">该项目暂无成员</div>';
      } else {
        list.innerHTML = items.map(function (u) {
          return '<div class="member-item">' +
            '<span class="member-name">' + esc(u.username) + "</span>" +
            '<span class="role-tag role-' + u.role + '">' + esc(u.role_display) + "</span>" +
            (state.canEdit
              ? '<button type="button" class="proj-icon-btn del" data-remove-member="' + u.id + '" title="移出项目">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"></path></svg></button>'
              : "") +
            "</div>";
        }).join("");
      }
      // 添加成员候选：非本项目用户（自定义搜索下拉，初始全量、键入实时过滤）
      if (state.canEdit) {
        var all = await fetch("/api/users", { credentials: "same-origin" })
          .then(function (r) { return r.json(); });
        var memberIds = items.map(function (u) { return u.id; });
        state.memberCandidates = (all.items || []).filter(function (u) {
          return memberIds.indexOf(u.id) === -1;
        });
        renderMemberDropdown("");
      }
    } catch (err) {
      list.innerHTML = '<div class="field-err">加载失败，请稍后重试</div>';
    }
  }

  document.getElementById("members-list").addEventListener("click", async function (e) {
    var btn = e.target.closest("[data-remove-member]");
    if (!btn) return;
    var ok = await showConfirm("确定要将该成员移出项目吗？");
    if (!ok) return;
    var data = await postJson("/api/projects/members", {
      project_id: membersProjectId,
      remove_ids: [parseInt(btn.dataset.removeMember, 10)],
    });
    if (data.status === "ok") {
      showToast("已移出项目", "success");
      refreshMembers();
    } else {
      showToast(data.error || "操作失败", "error");
    }
  });

  var memberDropdown = document.getElementById("member-dropdown");
  var memberInput = document.getElementById("member-add-input");

  function renderMemberDropdown(filter) {
    var kw = (filter || "").trim().toLowerCase();
    var list = (state.memberCandidates || []).filter(function (u) {
      return !kw || u.username.toLowerCase().indexOf(kw) !== -1;
    });
    if (!list.length) {
      memberDropdown.innerHTML = '<div class="member-drop-empty">无匹配用户</div>';
    } else {
      memberDropdown.innerHTML = list.map(function (u) {
        return '<div class="member-drop-item" data-name="' + esc(u.username) + '">' +
          '<span class="md-name">' + esc(u.username) + "</span>" +
          '<span class="md-role">' + esc(u.role_display) + "</span></div>";
      }).join("");
    }
    memberDropdown.hidden = false;
  }

  memberInput.addEventListener("focus", function () {
    renderMemberDropdown(this.value);
  });
  memberInput.addEventListener("input", function () {
    renderMemberDropdown(this.value);
  });
  memberDropdown.addEventListener("click", function (e) {
    var item = e.target.closest("[data-name]");
    if (!item) return;
    memberInput.value = item.dataset.name;
    memberDropdown.hidden = true;
    memberInput.focus();
  });
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".member-search-wrap")) memberDropdown.hidden = true;
  });

  async function addMemberByName() {
    var name = memberInput.value.trim();
    if (!name) return;
    memberDropdown.hidden = true;
    var match = (state.memberCandidates || []).filter(function (u) {
      return u.username === name;
    })[0];
    if (!match) {
      var prefix = (state.memberCandidates || []).filter(function (u) {
        return u.username.toLowerCase().indexOf(name.toLowerCase()) === 0;
      });
      if (prefix.length === 1) match = prefix[0];
    }
    if (!match) {
      showToast("未找到可添加的用户「" + name + "」", "error");
      return;
    }
    var data = await postJson("/api/projects/members", {
      project_id: membersProjectId,
      add_ids: [match.id],
    });
    if (data.status === "ok") {
      showToast("已添加 " + match.username, "success");
      memberInput.value = "";
      refreshMembers();
    } else {
      showToast(data.error || "操作失败", "error");
    }
  }

  document.getElementById("btn-member-add").addEventListener("click", addMemberByName);
  memberInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      addMemberByName();
    } else if (e.key === "Escape") {
      memberDropdown.hidden = true;
    }
  });

  function closeMembers() { membersModal.hidden = true; }
  document.getElementById("members-modal-close").addEventListener("click", closeMembers);
  document.getElementById("members-close-btn").addEventListener("click", closeMembers);
  membersModal.addEventListener("click", function (e) { if (e.target === membersModal) closeMembers(); });

  document.getElementById("proj-grid").addEventListener("click", function (e) {
    var members = e.target.closest("[data-members]");
    if (members) {
      openMembers(members.dataset.members, members.dataset.pname);
      return;
    }
    var nav = e.target.closest("[data-nav]");
    if (nav) { window.location.href = nav.dataset.nav; return; }
    var check = e.target.closest("[data-check]");
    if (check) {
      state.selected[parseInt(check.dataset.check, 10)] = check.checked;
      renderGrid();
      return;
    }
    var open = e.target.closest("[data-open]");
    if (open) { window.location.href = "/dataset?project=" + open.dataset.open; return; }
    var edit = e.target.closest("[data-edit]");
    if (edit) { openEditModal(parseInt(edit.dataset.edit, 10)); return; }
    var del = e.target.closest("[data-del]");
    if (del) { deleteProjects([parseInt(del.dataset.del, 10)]); }
  });

  /* 创建/编辑弹窗 */
  var projModal = document.getElementById("proj-modal");
  var projName = document.getElementById("proj-name");
  var projPinned = document.getElementById("proj-pinned");
  var projError = document.getElementById("proj-error");
  var projSave = document.getElementById("proj-save");

  function openCreateModal() {
    state.editingId = null;
    document.getElementById("proj-modal-title").textContent = "创建项目";
    projSave.textContent = "创建项目";
    projName.value = "";
    projPinned.checked = false;
    projError.hidden = true;
    projModal.hidden = false;
    projName.focus();
  }
  function openEditModal(id) {
    var item = null;
    state.items.forEach(function (it) { if (it.id === id) item = it; });
    if (!item) return;
    state.editingId = id;
    document.getElementById("proj-modal-title").textContent = "编辑项目";
    projSave.textContent = "保存";
    projName.value = item.name;
    projPinned.checked = !!item.pinned;
    projError.hidden = true;
    projModal.hidden = false;
    projName.focus();
  }
  function closeProjModal() { projModal.hidden = true; state.editingId = null; }

  document.getElementById("btn-create-proj").addEventListener("click", openCreateModal);
  document.getElementById("proj-modal-close").addEventListener("click", closeProjModal);
  document.getElementById("proj-cancel").addEventListener("click", closeProjModal);
  projModal.addEventListener("click", function (e) { if (e.target === projModal) closeProjModal(); });

  projSave.addEventListener("click", async function () {
    var name = projName.value.trim();
    if (!name) {
      projError.textContent = "请输入项目名称";
      projError.hidden = false;
      return;
    }
    projSave.disabled = true;
    try {
      var data = state.editingId
        ? await postJson("/api/projects/update", { id: state.editingId, name: name, pinned: projPinned.checked })
        : await postJson("/api/projects/create", { name: name, pinned: projPinned.checked });
      if (data.status === "ok") {
        showToast(data.message || "操作成功", "success");
        closeProjModal();
        loadProjects();
      } else {
        projError.textContent = data.error || "操作失败";
        projError.hidden = false;
      }
    } catch (err) {
      projError.textContent = "网络异常，请稍后重试";
      projError.hidden = false;
    } finally {
      projSave.disabled = false;
    }
  });

  /* 删除 */
  async function deleteProjects(ids) {
    if (!ids.length) return;
    var ok = await showConfirm("确定要删除选中的 " + ids.length + " 个项目吗？关联数据与任务将保留但归属清空。");
    if (!ok) return;
    try {
      var data = await postJson("/api/projects/delete", { ids: ids });
      if (data.status === "ok") {
        showToast(data.message || "删除成功", "success");
        ids.forEach(function (id) { delete state.selected[id]; });
        loadProjects();
      } else {
        showToast(data.error || "删除失败", "error");
      }
    } catch (err) {
      showToast("网络异常，删除失败", "error");
    }
  }

  /* 批量操作 */
  var batchModal = document.getElementById("batch-modal");
  var mergeRow = document.getElementById("merge-target-row");
  var batchError = document.getElementById("batch-error");

  document.getElementById("btn-batch").addEventListener("click", function () {
    if (!selectedIds().length) return;
    document.getElementById("batch-count").textContent = String(selectedIds().length);
    mergeRow.hidden = true;
    batchError.hidden = true;
    batchModal.hidden = false;
  });
  function closeBatchModal() { batchModal.hidden = true; mergeRow.hidden = true; }
  document.getElementById("batch-modal-close").addEventListener("click", closeBatchModal);
  document.getElementById("batch-cancel").addEventListener("click", closeBatchModal);
  batchModal.addEventListener("click", function (e) { if (e.target === batchModal) closeBatchModal(); });

  document.getElementById("btn-batch-delete").addEventListener("click", function () {
    closeBatchModal();
    deleteProjects(selectedIds());
  });

  document.getElementById("btn-batch-merge").addEventListener("click", function () {
    var ids = selectedIds();
    var candidates = state.items.filter(function (item) { return ids.indexOf(item.id) === -1; });
    if (!candidates.length) {
      batchError.textContent = "没有可作为合并目标的项目（请至少留一个未选中项目）";
      batchError.hidden = false;
      return;
    }
    document.getElementById("merge-target").innerHTML = candidates.map(function (item) {
      return '<option value="' + item.id + '">' + esc(item.name) + "</option>";
    }).join("");
    batchError.hidden = true;
    mergeRow.hidden = false;
  });

  document.getElementById("btn-merge-confirm").addEventListener("click", async function () {
    var ids = selectedIds();
    var targetId = parseInt(document.getElementById("merge-target").value, 10);
    if (!targetId) {
      batchError.textContent = "请选择合并目标项目";
      batchError.hidden = false;
      return;
    }
    var ok = await showConfirm("确定要将 " + ids.length + " 个项目合并到目标项目吗？源项目将被删除。");
    if (!ok) return;
    try {
      var data = await postJson("/api/projects/merge", { ids: ids, target_id: targetId });
      if (data.status === "ok") {
        showToast(data.message || "合并成功", "success");
        closeBatchModal();
        state.selected = {};
        document.getElementById("proj-check-all").checked = false;
        loadProjects();
      } else {
        batchError.textContent = data.error || "合并失败";
        batchError.hidden = false;
      }
    } catch (err) {
      batchError.textContent = "网络异常，合并失败";
      batchError.hidden = false;
    }
  });

  loadProjects();
})();
