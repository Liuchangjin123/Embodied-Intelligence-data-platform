(function () {
  "use strict";

  var STORAGE_KEY = "data_platform_remembered_username";
  var form = document.getElementById("login-form");
  var usernameInput = document.getElementById("username");
  var passwordInput = document.getElementById("password");
  var rememberInput = document.getElementById("remember");
  var errorEl = document.getElementById("form-error");
  var submitBtn = document.getElementById("submit-btn");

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

  function showError(message) {
    errorEl.textContent = message || "";
  }

  function loadRemembered() {
    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        usernameInput.value = saved;
        rememberInput.checked = true;
      }
    } catch (err) {
      // localStorage 不可用时忽略。
    }
  }

  function saveRemembered(username, remember) {
    try {
      if (remember) {
        window.localStorage.setItem(STORAGE_KEY, username);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (err) {
      // localStorage 不可用时忽略。
    }
  }

  async function submitLogin(username, password) {
    var response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": getCookie("csrftoken"),
      },
      body: JSON.stringify({ username: username, password: password }),
    });
    return { status: response.status, data: await response.json() };
  }

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    showError("");

    var username = usernameInput.value.trim();
    var password = passwordInput.value;

    if (!username || !password) {
      showError("请输入账号和密码");
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "登录中…";

    try {
      var result = await submitLogin(username, password);
      if (result.status === 200 && result.data.status === "ok") {
        saveRemembered(username, rememberInput.checked);
        window.location.href = "/";
      } else {
        showError(result.data.error || "登录失败，请稍后重试");
        passwordInput.value = "";
        passwordInput.focus();
      }
    } catch (err) {
      showError("网络异常，请稍后重试");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "登录";
    }
  });

  document.getElementById("btn-register").addEventListener("click", function () {
    showError("当前版本暂未开放注册功能");
  });

  document.getElementById("btn-forgot").addEventListener("click", function () {
    showError("请登录后在右上角用户菜单中修改密码");
  });

  /* 密码可见切换（SVG 元素需用 class 控制显隐） */
  var pwdToggle = document.getElementById("pwd-toggle");
  pwdToggle.addEventListener("click", function () {
    var visible = passwordInput.type === "text";
    passwordInput.type = visible ? "password" : "text";
    pwdToggle.classList.toggle("showing", !visible);
    pwdToggle.title = visible ? "显示密码" : "隐藏密码";
    pwdToggle.setAttribute("aria-label", visible ? "显示密码" : "隐藏密码");
    passwordInput.focus();
  });

  loadRemembered();
})();
