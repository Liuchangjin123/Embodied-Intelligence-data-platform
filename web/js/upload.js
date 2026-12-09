(function () {
  "use strict";

  var mode = "mcap"; // mcap | lerobot
  var pickedFiles = [];
  var uploading = false;

  var projectTags = document.getElementById("project-tags");
  var currentProject = "all";

  var fileMcap = document.getElementById("file-mcap");
  var fileLerobot = document.getElementById("file-lerobot");
  var btnPick = document.getElementById("btn-pick");
  var btnUpload = document.getElementById("btn-upload");
  var btnClear = document.getElementById("btn-clear-picked");
  var pickerHint = document.getElementById("picker-hint");
  var pickedList = document.getElementById("picked-list");
  var uploadTbody = document.getElementById("upload-tbody");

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

  function timeText() {
    return new Date().toLocaleString("zh-CN", { hour12: false });
  }

  function escapeHtml(text) {
    var div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  /* ---------- 项目栏 ---------- */

  var isAdmin = false;

  function renderProjectTags(items) {
    projectTags.innerHTML = "";

    // 「全部项目」仅管理员可选（普通成员必须选所属项目）
    var allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.dataset.project = "all";
    allBtn.textContent = "全部项目";
    if (isAdmin) {
      allBtn.className = "project-tag active";
      allBtn.dataset.mine = "1";
    } else {
      allBtn.className = "project-tag disabled";
      allBtn.dataset.mine = "0";
      allBtn.dataset.all = "1";
    }
    projectTags.appendChild(allBtn);

    (items || []).forEach(function (item) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "project-tag" + (item.mine === false ? " disabled" : "");
      btn.dataset.project = String(item.id);
      btn.dataset.mine = item.mine === false ? "0" : "1";
      btn.textContent = item.name;
      projectTags.appendChild(btn);
    });

    // 普通成员默认选中第一个所属项目
    if (!isAdmin) {
      var firstMine = projectTags.querySelector('.project-tag[data-mine="1"]');
      if (firstMine) {
        allBtn.classList.remove("active");
        firstMine.classList.add("active");
        currentProject = firstMine.dataset.project;
        loadCollectTasks(currentProject);
      }
    }
  }

  async function loadProjects() {
    try {
      var response = await fetch("/api/dataset/projects", { credentials: "same-origin" });
      var data = await response.json();
      isAdmin = !!data.is_admin;
      renderProjectTags(data.items);
    } catch (err) {
      renderProjectTags([]);
    }
  }

  projectTags.addEventListener("click", function (event) {
    var btn = event.target.closest(".project-tag");
    if (!btn) {
      return;
    }
    // 不属于自己的项目 / 全部项目（普通成员）：不可选择，给出提示
    if (btn.dataset.mine === "0") {
      if (btn.dataset.all === "1") {
        showToast("请选择您所属的项目后再上传", "error");
      } else {
        showToast("「" + btn.textContent + "」不属于您的项目，无法选择上传", "error");
      }
      return;
    }
    projectTags.querySelectorAll(".project-tag").forEach(function (item) {
      item.classList.remove("active");
    });
    btn.classList.add("active");
    currentProject = btn.dataset.project || "all";
    // 采集任务下拉与所选项目关联
    loadCollectTasks(currentProject);
  });

  /* ---------- 上传类型卡片 ---------- */

  document.querySelectorAll(".type-card").forEach(function (card) {
    card.addEventListener("click", function () {
      var nextMode = card.dataset.mode;
      if (nextMode === "batch" || nextMode === "cloud") {
        showToast("该功能暂未开放，敬请期待");
        return;
      }
      document.querySelectorAll(".type-card").forEach(function (node) {
        node.classList.remove("active");
      });
      card.classList.add("active");
      mode = nextMode;
      clearPicked();
      btnPick.textContent = mode === "mcap" ? "选择文件" : "选择文件夹";
    });
  });

  /* ---------- 选择文件 ---------- */

  function clearPicked() {
    pickedFiles = [];
    fileMcap.value = "";
    fileLerobot.value = "";
    pickedList.innerHTML = "";
    pickerHint.textContent = mode === "lerobot" ? "未选择文件夹" : "未选择文件";
    btnUpload.disabled = true;
    btnClear.disabled = true;
  }

  function folderInfo() {
    var totalSize = pickedFiles.reduce(function (sum, file) {
      return sum + file.size;
    }, 0);
    var root = "LeRobot 文件夹";
    var firstPath = pickedFiles[0] && (pickedFiles[0].webkitRelativePath || pickedFiles[0].name);
    if (firstPath) {
      var seg = firstPath.split("/")[0];
      if (seg) {
        root = seg;
      }
    }
    return { root: root, totalSize: totalSize };
  }

  function renderPicked() {
    pickedList.innerHTML = "";
    if (pickedFiles.length === 0) {
      pickerHint.textContent = mode === "lerobot" ? "未选择文件夹" : "未选择文件";
      btnUpload.disabled = true;
      btnClear.disabled = true;
      return;
    }

    btnUpload.disabled = false;
    btnClear.disabled = false;

    // LeRobot：整个文件夹作为一个上传单元展示
    if (mode === "lerobot") {
      var info = folderInfo();
      pickerHint.textContent = "已选择 1 个文件夹";
      var folderRow = document.createElement("div");
      folderRow.className = "picked-item picked-folder";
      folderRow.innerHTML =
        '<span class="file-name">' +
        '<svg class="folder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M4 7c0-1.1.9-2 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"></path>' +
        "</svg>" +
        escapeHtml(info.root) + "</span>" +
        '<span class="file-size">共 ' + pickedFiles.length + " 个文件 · " + formatSize(info.totalSize) + "</span>";
      pickedList.appendChild(folderRow);
      return;
    }

    // MCAP：多个独立文件逐个列出
    pickerHint.textContent = "已选择 " + pickedFiles.length + " 个文件";
    pickedFiles.forEach(function (file) {
      var row = document.createElement("div");
      row.className = "picked-item";
      row.innerHTML =
        '<span class="file-name">' + escapeHtml(file.name) + "</span>" +
        '<span class="file-size">' + formatSize(file.size) + "</span>";
      pickedList.appendChild(row);
    });
  }

  btnPick.addEventListener("click", function () {
    if (mode === "mcap") {
      fileMcap.click();
    } else {
      fileLerobot.click();
    }
  });

  /* ---------- 前端格式预校验（上传前拦截） ---------- */

  function validateLerobot(files) {
    var hasInfo = files.some(function (f) {
      var p = (f.webkitRelativePath || f.name).replace(/\\/g, "/");
      return /(^|\/)meta\/info\.json$/.test(p);
    });
    return hasInfo
      ? null
      : "格式校验失败：缺少 meta/info.json（LeRobot 数据集元信息文件）";
  }

  async function validateMcapFile(file) {
    if (!/\.mcap$/i.test(file.name)) {
      return "格式校验失败：" + file.name + " 不是 .mcap 文件";
    }
    try {
      var head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      // MCAP 魔数：0x89 'M' 'C' 'A' 'P' '0' 0x0D 0x0A
      var magic = [0x89, 0x4d, 0x43, 0x41, 0x50, 0x30, 0x0d, 0x0a];
      for (var i = 0; i < 8; i += 1) {
        if (head[i] !== magic[i]) {
          return "格式校验失败：" + file.name + " 不是有效的 MCAP 文件";
        }
      }
    } catch (err) {
      return null; // 读取失败时放行，交服务端校验
    }
    return null;
  }

  async function validatePicked() {
    if (!pickedFiles.length) return "请选择要上传的文件";
    if (mode === "lerobot") {
      return validateLerobot(pickedFiles);
    }
    for (var i = 0; i < pickedFiles.length; i += 1) {
      var err = await validateMcapFile(pickedFiles[i]);
      if (err) return err;
    }
    return null;
  }

  fileMcap.addEventListener("change", async function () {
    pickedFiles = Array.prototype.slice.call(fileMcap.files);
    var err = await validatePicked();
    if (err) {
      showToast(err, "error");
      clearPicked();
      return;
    }
    renderPicked();
  });

  fileLerobot.addEventListener("change", async function () {
    pickedFiles = Array.prototype.slice.call(fileLerobot.files);
    var err = await validatePicked();
    if (err) {
      showToast(err, "error");
      clearPicked();
      return;
    }
    renderPicked();
  });

  btnClear.addEventListener("click", clearPicked);

  /* ---------- 上传记录表 ---------- */

  function ensureRows() {
    var empty = uploadTbody.querySelector(".empty-row");
    if (empty) {
      uploadTbody.innerHTML = "";
    }
  }

  function prependRow(name, size) {
    ensureRows();
    var tr = document.createElement("tr");
    tr.innerHTML =
      '<td class="col-name">' + escapeHtml(name) + "</td>" +
      "<td>" + formatSize(size) + "</td>" +
      '<td class="col-progress"><div class="progress-cell">' +
      '<div class="progress"><div class="bar"></div></div>' +
      '<span class="progress-text">0%</span></div></td>' +
      '<td><span class="result-badge pending">上传中</span>' +
      '<span class="result-message"></span></td>' +
      "<td>" + timeText() + "</td>";
    uploadTbody.insertBefore(tr, uploadTbody.firstChild);
    return tr;
  }

  function updateRow(tr, percent) {
    var bar = tr.querySelector(".bar");
    var text = tr.querySelector(".progress-text");
    if (bar) {
      bar.style.width = percent + "%";
    }
    if (text) {
      text.textContent = Math.round(percent) + "%";
    }
  }

  function finishRow(tr, ok, message) {
    var bar = tr.querySelector(".bar");
    var badge = tr.querySelector(".result-badge");
    var msg = tr.querySelector(".result-message");
    if (bar) {
      bar.classList.add(ok ? "success" : "failed");
      bar.style.width = "100%";
    }
    if (badge) {
      badge.className = "result-badge " + (ok ? "success" : "failed");
      badge.textContent = ok ? "成功" : "失败";
    }
    if (msg) {
      msg.textContent = message || "";
    }
    var text = tr.querySelector(".progress-text");
    if (text) {
      text.textContent = "100%";
    }
  }

  function renderHistory(items) {
    if (!items || items.length === 0) {
      return;
    }
    ensureRows();
    items.forEach(function (item) {
      var tr = document.createElement("tr");
      var ok = item.status === "success";
      tr.innerHTML =
        '<td class="col-name">' + escapeHtml(item.filename) + "</td>" +
        "<td>" + formatSize(item.size_bytes) + "</td>" +
        '<td class="col-progress"><div class="progress-cell">' +
        '<div class="progress"><div class="bar ' + (ok ? "success" : "failed") + '" style="width:100%"></div></div>' +
        '<span class="progress-text">100%</span></div></td>' +
        '<td><span class="result-badge ' + (ok ? "success" : "failed") + '">' +
        (ok ? "成功" : "失败") + "</span>" +
        '<span class="result-message">' + escapeHtml(item.message || "") + "</span></td>" +
        "<td>" + escapeHtml((item.created_at || "").replace("T", " ").slice(0, 19)) + "</td>";
      uploadTbody.appendChild(tr);
    });
  }

  async function loadHistory() {
    try {
      var response = await fetch("/api/upload/records?limit=20", { credentials: "same-origin" });
      var data = await response.json();
      renderHistory(data.items);
    } catch (err) {
      /* 忽略历史加载失败 */
    }
  }

  /* ---------- 上传（XHR 以支持进度） ---------- */

  function xhrUpload(url, formData, onProgress) {
    return new Promise(function (resolve) {
      var xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.withCredentials = true;
      xhr.setRequestHeader("X-CSRFToken", getCookie("csrftoken"));
      xhr.upload.onprogress = function (event) {
        if (event.lengthComputable && onProgress) {
          onProgress((event.loaded / event.total) * 100);
        }
      };
      xhr.onload = function () {
        var data = {};
        try {
          data = JSON.parse(xhr.responseText);
        } catch (err) {
          data = { error: "服务响应异常" };
        }
        resolve({ status: xhr.status, data: data });
      };
      xhr.onerror = function () {
        resolve({ status: 0, data: { error: "网络异常，上传失败" } });
      };
      xhr.send(formData);
    });
  }

  function projectField(form) {
    if (currentProject !== "all") {
      form.append("project_id", currentProject);
    }
    var collectId = document.getElementById("collect-task-select").value;
    if (collectId) {
      form.append("collect_task_id", collectId);
    }
    return form;
  }

  /* 加载采集任务选项（仅当前项目下的采集任务，对所有角色生效） */
  function loadCollectTasks(projectId) {
    var sel = document.getElementById("collect-task-select");
    var url = "/api/collect/tasks?page_size=200";
    if (projectId && projectId !== "all") {
      url += "&project=" + encodeURIComponent(projectId);
    }
    return fetch(url, { credentials: "same-origin" })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var keep = sel.value;
        sel.innerHTML = '<option value="">不关联</option>';
        (data.items || []).forEach(function (t) {
          var opt = document.createElement("option");
          opt.value = t.id;
          opt.textContent = t.name;
          sel.appendChild(opt);
        });
        // 保持原选中项（若仍属于当前项目）
        if (keep && sel.querySelector('option[value="' + keep + '"]')) {
          sel.value = keep;
        } else {
          sel.value = "";
        }
      })
      .catch(function () {});
  }
  loadCollectTasks(currentProject);

  async function uploadMcap(files) {
    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      var tr = prependRow(file.webkitRelativePath || file.name, file.size);
      var form = projectField(new FormData());
      form.append("file", file, file.name);

      var result = await xhrUpload("/api/upload/mcap", form, function (percent) {
        updateRow(tr, percent);
      });
      var ok = result.status === 200 && result.data.status === "ok";
      finishRow(tr, ok, result.data.message || result.data.error || "");
    }
  }

  async function uploadLerobot(files) {
    var root = "LeRobot 数据集";
    if (files.length > 0) {
      var firstPath = files[0].webkitRelativePath || files[0].name;
      root = firstPath.split("/")[0] || root;
    }
    var totalSize = files.reduce(function (sum, f) {
      return sum + f.size;
    }, 0);
    var tr = prependRow(root + "（" + files.length + " 个文件）", totalSize);

    var form = projectField(new FormData());
    files.forEach(function (file) {
      form.append("files", file, file.name);
      form.append("paths", file.webkitRelativePath || file.name);
    });

    var result = await xhrUpload("/api/upload/lerobot", form, function (percent) {
      updateRow(tr, percent);
    });
    var ok = result.status === 200 && result.data.status === "ok";
    finishRow(tr, ok, result.data.message || result.data.error || "");
  }

  btnUpload.addEventListener("click", async function () {
    if (uploading || pickedFiles.length === 0) {
      return;
    }
    // 普通成员必须选择所属项目（不允许「全部项目」）
    if (!isAdmin && currentProject === "all") {
      showToast("请选择您所属的项目后再上传", "error");
      return;
    }
    // 上传前前端校验拦截
    var validateErr = await validatePicked();
    if (validateErr) {
      showToast(validateErr, "error");
      return;
    }
    uploading = true;
    btnUpload.disabled = true;
    btnUpload.textContent = "上传中…";

    try {
      if (mode === "mcap") {
        await uploadMcap(pickedFiles);
      } else {
        await uploadLerobot(pickedFiles);
      }
      clearPicked();
    } finally {
      uploading = false;
      btnUpload.textContent = "开始上传";
      btnUpload.disabled = pickedFiles.length === 0;
    }
  });

  /* ---------- 初始化 ---------- */

  btnPick.textContent = "选择文件";
  loadProjects();
  loadHistory();
})();
