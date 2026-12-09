(function () {
  "use strict";
  var state = { items: [], category: "skill", keyword: "", selected: {}, editingId: null, canWrite: true };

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
  function formatTime(iso) {
    return iso ? iso.replace("T", " ").slice(0, 16) : "--";
  }
  function selectedIds() {
    return Object.keys(state.selected).filter(function (k) { return state.selected[k]; })
      .map(function (k) { return parseInt(k, 10); });
  }

  /* 加载与渲染 */
  async function loadDict() {
    try {
      state.items = (await (await fetch("/api/label/vocab", { credentials: "same-origin" })).json()).items || [];
    } catch (err) { state.items = []; }
    renderCounts();
    renderTable();
  }

  function renderCounts() {
    ["skill", "object", "target", "note"].forEach(function (cat) {
      var n = state.items.filter(function (i) { return i.category === cat; }).length;
      document.getElementById("cnt-" + cat).textContent = "(" + n + ")";
    });
  }

  function renderTable() {
    var tbody = document.getElementById("dict-tbody");
    var kw = state.keyword.toLowerCase();
    var list = state.items.filter(function (i) {
      return i.category === state.category &&
        (!kw || (i.value || "").toLowerCase().indexOf(kw) !== -1 || (i.name_en || "").toLowerCase().indexOf(kw) !== -1);
    });
    if (!list.length) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="8"><div class="empty-state"><p>暂无词条，点击右上角「创建词条」添加</p></div></td></tr>';
      document.getElementById("btn-batch-delete").disabled = true;
      return;
    }
    tbody.innerHTML = list.map(function (item) {
      var actions = state.canWrite
        ? '<button type="button" class="proj-icon-btn edit" data-edit="' + item.id + '" title="编辑">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg></button>' +
          '<button type="button" class="proj-icon-btn del" data-del="' + item.id + '" title="删除">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m3 0-1 13a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1L6 7"></path></svg></button>'
        : '<span class="muted">只读</span>';
      return "<tr>" +
        '<td class="col-check"><input type="checkbox" data-check="' + item.id + '"' + (state.selected[item.id] ? " checked" : "") + (state.canWrite ? "" : " disabled") + "></td>" +
        "<td><b>" + esc(item.value) + "</b></td>" +
        "<td>" + esc(item.name_en || "--") + "</td>" +
        "<td>" + esc(item.description || "--") + "</td>" +
        "<td>" + (item.use_count || 0) + "</td>" +
        "<td>" + esc(item.created_by || "--") + "</td>" +
        "<td>" + formatTime(item.created_at) + "</td>" +
        '<td class="row-actions-cell">' + actions + "</td></tr>";
    }).join("");
    document.getElementById("btn-batch-delete").disabled = selectedIds().length === 0;
    document.getElementById("btn-create-dict").hidden = !state.canWrite;
    document.getElementById("btn-batch-delete").style.display = state.canWrite ? "" : "none";
    document.getElementById("dict-check-all").style.display = state.canWrite ? "" : "none";
  }

  /* 标签页与搜索（与标注页交互一致） */
  document.getElementById("cat-tabs").addEventListener("click", function (e) {
    var tab = e.target.closest(".project-tag");
    if (!tab) return;
    document.querySelectorAll("#cat-tabs .project-tag").forEach(function (t) { t.classList.remove("active"); });
    tab.classList.add("active");
    state.category = tab.dataset.cat;
    state.selected = {};
    document.getElementById("dict-check-all").checked = false;
    renderTable();
  });

  var searchInput = document.getElementById("dict-search");
  function doSearch() {
    state.keyword = searchInput.value.trim();
    renderTable();
  }
  document.getElementById("btn-dict-search").addEventListener("click", doSearch);
  searchInput.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); doSearch(); }
  });
  document.getElementById("btn-dict-reset").addEventListener("click", function () {
    searchInput.value = "";
    state.keyword = "";
    renderTable();
  });

  /* 选择 */
  document.getElementById("dict-check-all").addEventListener("change", function () {
    var on = this.checked;
    state.items.forEach(function (i) {
      if (i.category === state.category) state.selected[i.id] = on;
    });
    renderTable();
  });
  document.getElementById("dict-tbody").addEventListener("click", function (e) {
    var check = e.target.closest("[data-check]");
    if (check) {
      state.selected[parseInt(check.dataset.check, 10)] = check.checked;
      renderTable();
      return;
    }
    var edit = e.target.closest("[data-edit]");
    if (edit) { openEditModal(parseInt(edit.dataset.edit, 10)); return; }
    var del = e.target.closest("[data-del]");
    if (del) { deleteDicts([parseInt(del.dataset.del, 10)]); }
  });

  /* 创建/编辑弹窗 */
  var dictModal = document.getElementById("dict-modal");
  var valueInput = document.getElementById("dict-value");
  var nameEnInput = document.getElementById("dict-name-en");
  var descInput = document.getElementById("dict-desc");
  var templateInput = document.getElementById("dict-template");
  var dictError = document.getElementById("dict-error");
  var dictSave = document.getElementById("dict-save");

  function openCreateModal() {
    state.editingId = null;
    document.getElementById("dict-modal-title").textContent = "创建词条";
    dictSave.textContent = "创建";
    valueInput.value = "";
    nameEnInput.value = "";
    descInput.value = "";
    templateInput.value = "";
    document.getElementById("dict-template-row").hidden = state.category !== "skill";
    dictError.hidden = true;
    dictModal.hidden = false;
    valueInput.focus();
  }

  function openEditModal(id) {
    var item = null;
    state.items.forEach(function (i) { if (i.id === id) item = i; });
    if (!item) return;
    state.editingId = id;
    document.getElementById("dict-modal-title").textContent = "编辑词条";
    dictSave.textContent = "保存";
    valueInput.value = item.value;
    nameEnInput.value = item.name_en || "";
    descInput.value = item.description || "";
    templateInput.value = item.template || "";
    document.getElementById("dict-template-row").hidden = item.category !== "skill";
    dictError.hidden = true;
    dictModal.hidden = false;
    valueInput.focus();
  }

  function closeDictModal() { dictModal.hidden = true; state.editingId = null; }

  document.getElementById("btn-create-dict").addEventListener("click", openCreateModal);
  document.getElementById("dict-modal-close").addEventListener("click", closeDictModal);
  document.getElementById("dict-cancel").addEventListener("click", closeDictModal);
  dictModal.addEventListener("click", function (e) { if (e.target === dictModal) closeDictModal(); });

  dictSave.addEventListener("click", async function () {
    var value = valueInput.value.trim();
    if (!value) {
      dictError.textContent = "请输入名称";
      dictError.hidden = false;
      return;
    }
    dictSave.disabled = true;
    try {
      var data;
      if (state.editingId) {
        data = await postJson("/api/label/vocab/update", {
          id: state.editingId,
          value: value,
          name_en: nameEnInput.value.trim(),
          description: descInput.value.trim(),
          template: templateInput.value.trim(),
        });
      } else {
        data = await postJson("/api/label/vocab", {
          category: state.category,
          value: value,
          name_en: nameEnInput.value.trim(),
          description: descInput.value.trim(),
          template: state.category === "skill" ? templateInput.value.trim() : "",
        });
      }
      if (data.status === "ok") {
        showToast(data.message || "操作成功", "success");
        closeDictModal();
        loadDict();
      } else {
        dictError.textContent = data.error || "操作失败";
        dictError.hidden = false;
      }
    } catch (err) {
      dictError.textContent = "网络异常，请稍后重试";
      dictError.hidden = false;
    } finally {
      dictSave.disabled = false;
    }
  });

  /* 删除 */
  async function deleteDicts(ids) {
    if (!ids.length) return;
    var ok = await showConfirm("确定要删除选中的 " + ids.length + " 个词条吗？");
    if (!ok) return;
    try {
      var data = await postJson("/api/label/vocab/delete", { ids: ids });
      if (data.status === "ok") {
        showToast(data.message || "删除成功", "success");
        ids.forEach(function (id) { delete state.selected[id]; });
        document.getElementById("dict-check-all").checked = false;
        loadDict();
      } else {
        showToast(data.error || "删除失败", "error");
      }
    } catch (err) {
      showToast("网络异常，删除失败", "error");
    }
  }

  document.getElementById("btn-batch-delete").addEventListener("click", function () {
    deleteDicts(selectedIds());
  });

  /* 权限探测：访客试创建被拒则隐藏管理入口 */
  loadDict();
})();
