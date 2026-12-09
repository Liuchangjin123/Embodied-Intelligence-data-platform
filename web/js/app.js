(function () {
  "use strict";

  var userChip = document.getElementById("user-chip");
  var userDropdown = document.getElementById("user-dropdown");
  var btnChangePwd = document.getElementById("btn-change-pwd");
  var btnLogout = document.getElementById("btn-logout");


  var pwdModal = document.getElementById("pwd-modal");
  var pwdCurrent = document.getElementById("pwd-current");
  var pwdNew = document.getElementById("pwd-new");
  var pwdConfirm = document.getElementById("pwd-confirm");
  var pwdToggle = document.getElementById("pwd-toggle");
  var pwdError = document.getElementById("pwd-error");
  var pwdCancel = document.getElementById("pwd-cancel");
  var pwdOk = document.getElementById("pwd-ok");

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

  /* ---------- 用户下拉 ---------- */

  userChip.addEventListener("click", function (event) {
    event.stopPropagation();
    var opening = userDropdown.hasAttribute("hidden");
    if (opening) {
      userDropdown.removeAttribute("hidden");
    } else {
      userDropdown.setAttribute("hidden", "");
    }
    userChip.setAttribute("aria-expanded", opening ? "true" : "false");
  });

  document.addEventListener("click", function () {
    userDropdown.setAttribute("hidden", "");
    userChip.setAttribute("aria-expanded", "false");
  });

  /* ---------- 退出登录 ---------- */

  btnLogout.addEventListener("click", async function () {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-CSRFToken": getCookie("csrftoken") },
      });
    } finally {
      window.location.href = "/login/";
    }
  });

  /* ---------- 修改密码 ---------- */

  function setPwdError(message, ok) {
    pwdError.textContent = message || "";
    pwdError.classList.toggle("success", Boolean(ok));
  }

  function setPwdInputsActive(active) {
    [pwdCurrent, pwdNew, pwdConfirm].forEach(function (input) {
      input.type = active ? "password" : "text";
      if (active) {
        input.removeAttribute("readonly");
      } else {
        input.setAttribute("readonly", "");
      }
    });
  }

  function openPwdModal() {
    pwdCurrent.value = "";
    pwdNew.value = "";
    pwdConfirm.value = "";
    pwdToggle.checked = false;
    setPwdInputsActive(true);
    setPwdInputType("password");
    setPwdError("");
    pwdModal.removeAttribute("hidden");
    pwdCurrent.focus();
  }

  function closePwdModal() {
    pwdModal.setAttribute("hidden", "");
    setPwdInputsActive(false);
  }

  function setPwdInputType(type) {
    pwdCurrent.type = type;
    pwdNew.type = type;
    pwdConfirm.type = type;
  }

  btnChangePwd.addEventListener("click", function () {
    userDropdown.setAttribute("hidden", "");
    openPwdModal();
  });

  pwdToggle.addEventListener("change", function () {
    setPwdInputType(pwdToggle.checked ? "text" : "password");
  });

  pwdCancel.addEventListener("click", closePwdModal);

  pwdModal.addEventListener("click", function (event) {
    if (event.target === pwdModal) {
      closePwdModal();
    }
  });

  pwdOk.addEventListener("click", async function () {
    var current = pwdCurrent.value;
    var next = pwdNew.value;
    var confirm = pwdConfirm.value;

    if (!current || !next || !confirm) {
      setPwdError("请填写当前密码、新密码与确认密码");
      return;
    }
    if (next !== confirm) {
      setPwdError("两次输入的新密码不一致");
      return;
    }

    pwdOk.disabled = true;
    setPwdError("");

    try {
      var response = await fetch("/api/auth/change-password", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify({
          current_password: current,
          new_password: next,
          confirm_password: confirm,
        }),
      });
      var data = await response.json();

      if (response.status === 200 && data.status === "ok") {
        setPwdError(data.message || "密码修改成功", true);
        setTimeout(closePwdModal, 900);
      } else {
        setPwdError(data.error || "密码修改失败，请稍后重试");
      }
    } catch (err) {
      setPwdError("网络异常，请稍后重试");
    } finally {
      pwdOk.disabled = false;
    }
  });



  /* 侧边菜单分组折叠 */
  document.querySelectorAll(".nav-group-title").forEach(function (title) {
    title.addEventListener("click", function () {
      var group = title.parentElement;
      var collapsed = group.classList.toggle("collapsed");
      title.setAttribute("aria-expanded", collapsed ? "false" : "true");
    });
  });
})();

/* ---------- 全局 H5 提示组件（替代 window.alert / window.confirm） ---------- */

function showToast(message, type) {
  var toast = document.createElement("div");
  toast.className = "app-toast" + (type ? " app-toast-" + type : "");
  toast.setAttribute("role", "status");
  toast.textContent = message;
  document.body.appendChild(toast);
  requestAnimationFrame(function () {
    toast.classList.add("show");
  });
  setTimeout(function () {
    toast.classList.remove("show");
    setTimeout(function () {
      toast.remove();
    }, 220);
  }, 2600);
}

function showConfirm(message) {
  return new Promise(function (resolve) {
    var mask = document.createElement("div");
    mask.className = "app-confirm-mask";

    var dialog = document.createElement("div");
    dialog.className = "app-confirm";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");

    var msg = document.createElement("p");
    msg.className = "app-confirm-msg";
    msg.textContent = message;

    var actions = document.createElement("div");
    actions.className = "app-confirm-actions";

    var cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn-outline";
    cancelBtn.textContent = "取消";

    var okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "btn-primary";
    okBtn.textContent = "确定";

    function close(result) {
      mask.classList.remove("show");
      setTimeout(function () {
        mask.remove();
      }, 200);
      resolve(result);
    }

    cancelBtn.addEventListener("click", function () {
      close(false);
    });
    okBtn.addEventListener("click", function () {
      close(true);
    });
    mask.addEventListener("click", function (event) {
      if (event.target === mask) {
        close(false);
      }
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    dialog.appendChild(msg);
    dialog.appendChild(actions);
    mask.appendChild(dialog);
    document.body.appendChild(mask);
    requestAnimationFrame(function () {
      mask.classList.add("show");
    });
    okBtn.focus();
  });
}
