# 数据平台

基于 **Django + Channels/WebSocket** 服务端与 **H5 + JavaScript** 前端的数据平台基础工程。当前为初始骨架，后续按需求逐项扩展。

## 技术栈

- 服务端：Django 6.0、Django Channels 4.3、Daphne
- 前端：HTML5、原生 JavaScript、CSS
- 数据库：SQLite（开发阶段）
- 实时通信：WebSocket（Echo、Ping、广播）

## 目录结构

```text
.
├── manage.py                 # Django 管理入口
├── requirements.txt          # Python 依赖
├── server/                   # Django 项目配置
│   ├── settings.py
│   ├── urls.py
│   ├── asgi.py               # HTTP + WebSocket 入口
│   └── wsgi.py
├── core/                     # 核心业务应用
│   ├── models.py             # Project 项目、EventLog 日志、UploadRecord 上传记录
│   ├── validators.py         # MCAP / LeRobot 格式校验器
│   ├── views.py              # HTTP API
│   ├── urls.py
│   ├── consumers.py          # WebSocket 消费者
│   ├── routing.py
│   └── migrations/
├── media/                    # 上传文件存储（运行后生成）
├── web/                      # H5 前端
│   ├── index.html            # 首页 Dashboard
│   ├── dataset.html          # 数据页 /dataset
│   ├── upload.html           # 上传页 /upload
│   ├── login.html            # 登录页
│   ├── partials/             # 公共模板片段（顶栏/侧边栏/修改密码弹窗）
│   ├── css/
│   │   ├── app.css
│   │   ├── dataset.css
│   │   ├── upload.css
│   │   └── login.css
│   └── js/
│       ├── app.js
│       ├── dataset.js
│       ├── upload.js
│       └── login.js
├── docs/
│   └── API.md                # 接口文档
└── db.sqlite3                # 运行迁移后生成
```

## 快速开始

### 1. 创建独立环境并安装依赖

项目使用 conda 环境 `data-platform`（Python 3.12），避免污染全局环境。

```bat
conda create -n data-platform python=3.12 -y
conda activate data-platform
pip install -r requirements.txt
```

后续所有命令均在该环境中执行。若不激活环境，也可使用：

```bat
conda run -n data-platform python manage.py <命令>
```

### 2. 初始化数据库

```bat
python manage.py makemigrations
python manage.py migrate
```

迁移会自动创建默认管理员账号：`admin` / `123456`。

### 3. 启动服务

```bat
python manage.py runserver 0.0.0.0:8000
```

> `daphne` 已加入 `INSTALLED_APPS`，因此 `runserver` 会由 Daphne 接管并支持 WebSocket。

### 4. 访问

- 登录页：<http://127.0.0.1:8000/login/>（账号 `admin`，密码 `123456`）
- 首页（Dashboard）：<http://127.0.0.1:8000/>（需登录后访问）
- 数据页：<http://127.0.0.1:8000/dataset>（需登录后访问）
- 上传页：<http://127.0.0.1:8000/upload>（需登录后访问）
- 健康检查：<http://127.0.0.1:8000/api/health>
- 接口文档：`docs/API.md`

## 当前功能

1. 账号密码登录：按设计稿还原登录界面，默认管理员账号 `admin` / `123456`，支持记住账号与退出登录
2. 修改密码：用户菜单内修改密码（校验当前密码与新密码强度），成功后保持登录
3. Dashboard 首页框架（数据平台）：顶栏、侧边导航、统计卡、环形图/趋势图卡片占位，数据展示待后续功能接入后完善
4. 数据页 /dataset：项目栏（项目名从数据库读取）、筛选区、数据表格与批量操作框架；文件名点击预览、文件列点击下载
5. 数据预览（参考 lerobot-studio）：Episode 列表、视频回放（支持 LeRobot V2.x / V3 聚合视频）、State/Action 时间序列曲线、当前帧特征同步；MCAP 结构与通道预览
6. 数据标注（预览平台）：任务描述、数据质量（有效/无效/错误）、关键帧标记，数据列表联动显示标注状态
7. 统一导航：左侧层级菜单（首页 / 数据组 / 系统设置），页面顶部面包屑显示当前位置
8. 上传页 /upload：MCAP 文件与 LeRobot 文件夹上传（含格式校验）、上传进度与结果展示；批量自动上传与从云端导入预留入口
9. HTTP 接口：健康检查、平台信息、事件日志、广播、项目列表、数据文件列表、上传与上传记录、预览、标注
10. WebSocket：连接确认、Echo、Ping/Pong、广播
11. SQLite 持久化（项目、事件日志、上传记录、数据文件、标注）
12. 接口文档维护

## 后续需求

在现有工程基础上继续追加功能，并同步更新 `docs/API.md`。
