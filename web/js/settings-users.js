(function () {
  "use strict";
  var state = { items: [], keyword: "", role: "", selected: {}, editingId: null, projects: [], isAdmin: false };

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
  function formatTime(iso) {
    return iso ? iso.replace("T", " ").slice(0, 16) : "--";
  }

  /* 加载与渲染 */
  async function loadUsers() {
    var params = [];
    if (state.keyword) params.push("keyword=" + encodeURIComponent(state.keyword));
    if (state.role) params.push("role=" + encodeURIComponent(state.role));
    var url = "/api/users" + (params.length ? "?" + params.join("&") : "");
    try {
      var data = await (await fetch(url, { credentials: "same-origin" })).json();
      state.items = data.items || [];
      state.isAdmin = !!data.is_admin;
    } catch (err) { state.items = []; }
    renderTable();
  }

  function syncAdminUi() {
    // 仅管理员可操作，其余角色只读
    document.getElementById("btn-create-user").hidden = !state.isAdmin;
    document.getElementById("btn-batch-delete").style.display = state.isAdmin ? "" : "none";
  }

  async function loadProjects() {
    try {
      state.projects = (await (await fetch("/api/projects", { credentials: "same-origin" })).json()).items || [];
    } catch (err) { state.projects = []; }
  }

  function renderTable() {
    syncAdminUi();
    var tbody = document.getElementById("user-tbody");
    if (!state.items.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="6"><div class="empty-state"><p>暂无成员' +
        (state.isAdmin ? '，点击右上角「创建用户」添加' : "") + "</p></div></td></tr>";
      document.getElementById("btn-batch-delete").disabled = true;
      return;
    }
    tbody.innerHTML = state.items.map(function (item) {
      var actionsHtml = "";
      if (state.isAdmin) {
        actionsHtml =
          '<button type="button" class="proj-icon-btn edit" data-edit="' + item.id + '" title="编辑用户">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg></button>' +
          '<button type="button" class="proj-icon-btn reset" data-reset="' + item.id + '" title="一键重置密码为 12345678">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"></path></svg></button>' +
          '<button type="button" class="proj-icon-btn del" data-del="' + item.id + '" title="删除用户">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"></path></svg></button>';
      }
      return "<tr>" +
        '<td class="col-check"><input type="checkbox" data-check="' + item.id + '"' + (state.selected[item.id] ? " checked" : "") + (state.isAdmin ? "" : " disabled") + "></td>" +
        "<td><b>" + esc(item.username) + "</b></td>" +
        '<td><span class="role-tag role-' + item.role + '">' + esc(item.role_display) + "</span></td>" +
        "<td>" + (item.projects.length ? esc(item.projects.join("、")) : '<span class="muted">—（项目经理）</span>') + "</td>" +
        "<td>" + formatTime(item.created_at) + "</td>" +
        '<td class="row-actions-cell">' + actionsHtml + "</td></tr>";
    }).join("");
    document.getElementById("btn-batch-delete").disabled = selectedIds().length === 0;
  }

  /* 角色标签筛选 */
  document.getElementById("role-tabs").addEventListener("click", function (e) {
    var tab = e.target.closest(".proj-tab");
    if (!tab) return;
    document.querySelectorAll("#role-tabs .proj-tab").forEach(function (t) { t.classList.remove("active"); });
    tab.classList.add("active");
    state.role = tab.dataset.role || "";
    loadUsers();
  });

  /* 搜索 */
  var timer = null;
  document.getElementById("user-search").addEventListener("input", function () {
    var value = this.value.trim();
    clearTimeout(timer);
    timer = setTimeout(function () { state.keyword = value; loadUsers(); }, 250);
  });

  /* 选择 */
  document.getElementById("user-check-all").addEventListener("change", function () {
    var on = this.checked;
    state.items.forEach(function (item) { state.selected[item.id] = on; });
    renderTable();
  });
  document.getElementById("user-tbody").addEventListener("click", function (e) {
    var check = e.target.closest("[data-check]");
    if (check) {
      state.selected[parseInt(check.dataset.check, 10)] = check.checked;
      renderTable();
      return;
    }
    var edit = e.target.closest("[data-edit]");
    if (edit) { openEditModal(parseInt(edit.dataset.edit, 10)); return; }
    var reset = e.target.closest("[data-reset]");
    if (reset) { resetPassword(parseInt(reset.dataset.reset, 10)); return; }
    var del = e.target.closest("[data-del]");
    if (del) { deleteUsers([parseInt(del.dataset.del, 10)]); }
  });

  /* 一键重置密码为 12345678 */
  async function resetPassword(id) {
    var ok = await showConfirm("确定要将该账号密码重置为 12345678 吗？");
    if (!ok) return;
    try {
      var data = await postJson("/api/users/update", { id: id, password: "12345678" });
      if (data.status === "ok") {
        showToast("密码已重置为 12345678", "success");
      } else {
        showToast(data.error || "重置失败", "error");
      }
    } catch (err) {
      showToast("网络异常，重置失败", "error");
    }
  }

  /* 创建/编辑弹窗 */
  var userModal = document.getElementById("user-modal");
  var nameInput = document.getElementById("user-name");
  var roleSelect = document.getElementById("user-role");
  var projectsBox = document.getElementById("user-projects");
  var passwordInput = document.getElementById("user-password");
  var userError = document.getElementById("user-error");
  var userSave = document.getElementById("user-save");

  function renderProjectChecks(checkedIds) {
    projectsBox.innerHTML = state.projects.map(function (p) {
      var checked = checkedIds.indexOf(p.id) !== -1 ? " checked" : "";
      return '<label class="proj-check-item"><input type="checkbox" data-pid="' + p.id + '"' + checked + ">" + esc(p.name) + "</label>";
    }).join("") || '<span class="pin-desc">暂无项目，请先在「设置-项目」创建</span>';
  }

  function syncProjectState() {
    // 项目经理无需选择项目
    var isManager = roleSelect.value === "manager";
    projectsBox.style.opacity = isManager ? "0.5" : "1";
    projectsBox.style.pointerEvents = isManager ? "none" : "auto";
  }
  roleSelect.addEventListener("change", syncProjectState);

  function checkedProjectIds() {
    return Array.prototype.map.call(projectsBox.querySelectorAll("[data-pid]:checked"), function (el) {
      return parseInt(el.dataset.pid, 10);
    });
  }

  function openCreateModal() {
    state.editingId = null;
    document.getElementById("user-modal-title").textContent = "创建用户";
    userSave.textContent = "创建用户";
    nameInput.value = "";
    nameInput.disabled = false;
    roleSelect.value = "guest";
    passwordInput.value = "12345678";
    passwordInput.placeholder = "";
    renderProjectChecks([]);
    syncProjectState();
    userError.hidden = true;
    userModal.hidden = false;
    nameInput.focus();
  }

  function openEditModal(id) {
    var item = null;
    state.items.forEach(function (it) { if (it.id === id) item = it; });
    if (!item) return;
    state.editingId = id;
    document.getElementById("user-modal-title").textContent = "编辑用户";
    userSave.textContent = "保存";
    nameInput.value = item.username;
    nameInput.disabled = true;
    roleSelect.value = item.role;
    passwordInput.value = "";
    passwordInput.placeholder = "留空则不修改密码";
    renderProjectChecks(item.project_ids || []);
    syncProjectState();
    userError.hidden = true;
    userModal.hidden = false;
  }

  function closeUserModal() { userModal.hidden = true; state.editingId = null; }

  document.getElementById("btn-create-user").addEventListener("click", openCreateModal);
  document.getElementById("user-modal-close").addEventListener("click", closeUserModal);
  document.getElementById("user-cancel").addEventListener("click", closeUserModal);
  userModal.addEventListener("click", function (e) { if (e.target === userModal) closeUserModal(); });

  userSave.addEventListener("click", async function () {
    var username = nameInput.value.trim();
    var role = roleSelect.value;
    var projectIds = checkedProjectIds();
    if (!username) {
      userError.textContent = "请输入用户名";
      userError.hidden = false;
      return;
    }
    if (role !== "manager" && !projectIds.length) {
      userError.textContent = "请选择成员所属项目";
      userError.hidden = false;
      return;
    }
    userSave.disabled = true;
    try {
      var data;
      if (state.editingId) {
        var body = { id: state.editingId, role: role, project_ids: projectIds };
        if (passwordInput.value.trim()) body.password = passwordInput.value.trim();
        data = await postJson("/api/users/update", body);
      } else {
        data = await postJson("/api/users/create", {
          username: username,
          role: role,
          project_ids: projectIds,
          password: passwordInput.value.trim() || "12345678",
        });
      }
      if (data.status === "ok") {
        showToast(data.message || "操作成功", "success");
        closeUserModal();
        loadUsers();
      } else {
        userError.textContent = data.error || "操作失败";
        userError.hidden = false;
      }
    } catch (err) {
      userError.textContent = "网络异常，请稍后重试";
      userError.hidden = false;
    } finally {
      userSave.disabled = false;
    }
  });

  /* 删除 */
  async function deleteUsers(ids) {
    if (!ids.length) return;
    var ok = await showConfirm("确定要删除选中的 " + ids.length + " 个账号吗？此操作不可恢复。");
    if (!ok) return;
    try {
      var data = await postJson("/api/users/delete", { ids: ids });
      if (data.status === "ok") {
        showToast(data.message || "删除成功", "success");
        ids.forEach(function (id) { delete state.selected[id]; });
        document.getElementById("user-check-all").checked = false;
        loadUsers();
      } else {
        showToast(data.error || "删除失败", "error");
      }
    } catch (err) {
      showToast("网络异常，删除失败", "error");
    }
  }

  document.getElementById("btn-batch-delete").addEventListener("click", function () {
    deleteUsers(selectedIds());
  });

  Promise.all([loadUsers(), loadProjects()]);
})();
