# 数据平台接口文档

- 版本：v0.26.0
- 基础地址：`http://127.0.0.1:8000`
- 数据格式：请求与响应均使用 `application/json`（首页、登录页 HTML 除外）
- 编码：UTF-8
- 认证方式：Session Cookie（`/login/` 登录）

> 本文档随功能迭代持续更新。后续新增接口会追加到「更新记录」。

---

## 1. 通用说明

### 1.1 CSRF

所有 `POST` 接口需要携带 CSRF Token。访问登录页 `/login/` 或首页 `/` 时，服务端会通过 `Set-Cookie` 下发 `csrftoken`。

前端请求示例：

```javascript
fetch("/api/ws/broadcast", {
  method: "POST",
  credentials: "same-origin",
  headers: {
    "Content-Type": "application/json",
    "X-CSRFToken": getCookie("csrftoken"),
  },
  body: JSON.stringify({ message: "你好" }),
});
```

### 1.2 错误响应

错误统一返回 JSON，并使用对应 HTTP 状态码：

```json
{
  "error": "错误描述"
}
```

常见状态码：

| 状态码 | 含义 |
| --- | --- |
| 400 | 参数错误或请求体非法 |
| 401 | 账号或密码错误 |
| 405 | 请求方法不允许 |
| 500 | 服务端异常 |

---

## 2. 认证

### 2.1 登录页面

- 路径：`GET /login/`
- 说明：按设计稿还原的登录界面，已登录用户访问时自动跳转首页 `/`。
- 默认管理员账号：`admin` / `123456`（系统初始化时自动创建）。
- 登录无需输入验证码；页面中验证码区域仅作视觉还原，不参与校验。
- 无其他登录方式。

### 2.2 登录接口

- 方法：`POST`
- 路径：`/api/auth/login`
- 请求体：

```json
{
  "username": "admin",
  "password": "123456"
}
```

成功响应：

```json
{
  "status": "ok",
  "message": "登录成功",
  "user": {
    "id": 1,
    "username": "admin",
    "is_staff": true,
    "is_superuser": true
  }
}
```

失败响应（401）：

```json
{
  "error": "账号或密码错误"
}
```

### 2.3 退出登录

- 方法：`POST`
- 路径：`/api/auth/logout`
- 响应：

```json
{
  "status": "ok",
  "message": "已退出登录"
}
```

### 2.4 登录状态

- 方法：`GET`
- 路径：`/api/auth/status`
- 已登录响应：

```json
{
  "authenticated": true,
  "user": {
    "id": 1,
    "username": "admin",
    "is_staff": true,
    "is_superuser": true
  }
}
```

未登录响应：

```json
{
  "authenticated": false
}
```

### 2.5 修改密码

- 方法：`POST`
- 路径：`/api/auth/change-password`
- 说明：修改当前登录用户密码，成功后保持登录状态。需登录后调用。
- 密码规则：至少 8 个字符，不能为纯数字或常见弱密码，不能与账号过于相似。

请求体：

```json
{
  "current_password": "123456",
  "new_password": "NewPass!2026",
  "confirm_password": "NewPass!2026"
}
```

成功响应：

```json
{
  "status": "ok",
  "message": "密码修改成功"
}
```

失败响应示例：

```json
{
  "error": "当前密码错误"
}
```

```json
{
  "error": "两次输入的新密码不一致"
}
```

```json
{
  "error": "这个密码太短了，它必须包含至少 8 个字符。"
}
```

| 场景 | 状态码 | 说明 |
| --- | --- | --- |
| 未登录 | 401 | 请先登录 |
| 当前密码错误 | 400 | 校验当前密码失败 |
| 新密码不一致 | 400 | 两次输入的新密码不同 |
| 新密码不合规 | 400 | 返回具体密码规则错误信息 |

---

## 3. HTTP 业务接口

### 3.1 健康检查

- 方法：`GET`
- 路径：`/api/health`
- 说明：用于检查服务是否正常运行。

响应示例：

```json
{
  "status": "ok",
  "service": "数据平台",
  "version": "0.1.0",
  "time": "2026-11-17T08:30:00.000000+00:00"
}
```

### 3.2 平台信息

- 方法：`GET`
- 路径：`/api/info`
- 说明：返回平台名称、版本及当前已启用能力。

响应示例：

```json
{
  "name": "数据平台",
  "version": "0.3.0",
  "description": "基于 Django + WebSocket 的数据服务基座，前端使用 H5 + JavaScript。",
  "features": ["账号密码登录", "修改密码", "数据页", "数据上传（MCAP/LeRobot 格式校验）", "健康检查", "事件日志", "WebSocket Echo", "WebSocket 广播"],
  "endpoints": {
    "login_page": "/login/",
    "upload_page": "/upload",
    "upload_mcap": "/api/upload/mcap",
    "upload_lerobot": "/api/upload/lerobot",
    "upload_records": "/api/upload/records",
    "login": "/api/auth/login",
    "logout": "/api/auth/logout",
    "auth_status": "/api/auth/status",
    "change_password": "/api/auth/change-password",
    "dataset_page": "/dataset",
    "dataset_projects": "/api/dataset/projects",
    "dataset_files": "/api/dataset/files",
    "health": "/api/health",
    "info": "/api/info",
    "events": "/api/events",
    "broadcast": "/api/ws/broadcast",
    "websocket": "/ws/platform/"
  }
}
```

### 3.3 事件日志列表

- 方法：`GET`
- 路径：`/api/events`
- 查询参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| limit | int | 否 | 20 | 返回条数，范围 1～100 |

响应示例：

```json
{
  "total": 3,
  "limit": 20,
  "items": [
    {
      "id": 3,
      "event_type": "broadcast",
      "message": "这是一条广播消息",
      "created_at": "2026-11-17T08:31:12.123456+00:00"
    }
  ]
}
```

### 3.4 HTTP 触发广播

- 方法：`POST`
- 路径：`/api/ws/broadcast`
- 说明：向所有已连接的 WebSocket 客户端推送一条广播消息，同时写入事件日志。

请求体：

```json
{
  "message": "这是一条来自 HTTP 接口的广播"
}
```

响应示例：

```json
{
  "status": "ok",
  "message": "广播已发送",
  "timestamp": "2026-11-17T08:32:00.000000+00:00"
}
```

错误示例（`message` 为空）：

```json
{
  "error": "message 不能为空"
}
```

### 3.5 数据项目列表

- 方法：`GET`
- 路径：`/api/dataset/projects`
- 说明：返回数据项目列表，数据页项目栏据此展示项目名（当前无项目时，页面仅显示「全部项目」）。

响应示例：

```json
{
  "total": 2,
  "items": [
    {
      "id": 2,
      "name": "遥操作",
      "created_at": "2026-11-17T09:00:00.000000+00:00"
    },
    {
      "id": 1,
      "name": "人类数据",
      "created_at": "2026-11-17T08:00:00.000000+00:00"
    }
  ]
}
```

### 3.6 数据文件列表

- 方法：`GET`
- 路径：`/api/dataset/files`
- 说明：返回数据文件分页列表。数据文件为**上传成功并保存在服务端**的数据实体（仅校验通过的数据入库），供数据页展示与后续浏览。
- 查询参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| page | int | 否 | 1 | 页码，从 1 开始 |
| page_size | int | 否 | 100 | 每页条数，范围 1～200 |
| keyword | string | 否 | 空 | 按文件名搜索的关键词 |
| project | int | 否 | 空 | 按项目 ID 过滤 |

响应示例：

```json
{
  "items": [
    {
      "id": 8,
      "name": "episode_001.mcap",
      "size_bytes": 1048576,
      "upload_type": "mcap",
      "duration": null,
      "project": null,
      "uploader": "admin",
      "uploaded_at": "2026-11-17T10:00:00.000000+00:00",
      "collection_task": null,
      "label_task": null,
      "label_count": null,
      "qa_result": null
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 100,
  "keyword": ""
}
```

> 时长、采集任务、标注任务、标注、质检字段在对应功能接入前返回 `null`。

### 3.7 上传 MCAP 文件

- 方法：`POST`
- 路径：`/api/upload/mcap`
- Content-Type：`multipart/form-data`
- 说明：上传单个 MCAP 文件，进行格式校验，通过后保存至 `media/uploads/mcap/` 并记录上传结果。需登录（未登录返回 401）。

请求字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| file | file | 是 | .mcap 文件 |
| project_id | string | 否 | 所属项目 ID |

**MCAP 格式校验规则**（依据 [MCAP 规范](https://mcap.dev/spec)）：

1. 文件扩展名为 `.mcap`
2. 文件头、文件尾均为 8 字节魔数 `0x89 4D 43 41 50 30 0D 0A`
3. 魔数后第一个记录为 Header（opcode `0x01`），记录长度合法
4. 尾部魔数前为 Footer 记录（opcode `0x02`，record length = 20）

成功响应：

```json
{
  "status": "ok",
  "message": "格式校验通过：MCAP 文件合法",
  "record": {
    "id": 1,
    "filename": "episode_001.mcap",
    "upload_type": "mcap",
    "size_bytes": 1048576,
    "status": "success",
    "message": "格式校验通过：MCAP 文件合法",
    "project_id": null,
    "created_at": "2026-11-17T10:00:00.000000+00:00"
  }
}
```

校验失败（400，仍会记录上传结果）：

```json
{
  "error": "格式校验失败：文件头魔数不匹配（不是合法的 MCAP 文件）",
  "message": "格式校验失败：文件头魔数不匹配（不是合法的 MCAP 文件）",
  "record": { "status": "failed", "...": "..." }
}
```

### 3.8 上传 LeRobot 文件夹

- 方法：`POST`
- 路径：`/api/upload/lerobot`
- Content-Type：`multipart/form-data`
- 说明：上传 LeRobot 数据集文件夹（浏览器 `webkitdirectory` 多文件 + 相对路径），进行目录结构与元信息校验，通过后保存至 `media/uploads/lerobot/`。需登录（未登录返回 401）。

请求字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| files | file[] | 是 | 文件夹内全部文件 |
| paths | string[] | 是 | 与 files 一一对应的相对路径（如 `my_dataset/meta/info.json`） |
| project_id | string | 否 | 所属项目 ID |

**LeRobot 格式校验规则**（兼容 V2.x / V3 目录布局）：

1. 必须包含 `meta/info.json`，且为合法 JSON，`codebase_version` 为 `v2.x`/`v3.x`，含 `features` 字段
2. 必须包含 `data/` 目录下的 episode parquet 数据文件
3. 必须包含任务定义：`meta/tasks.jsonl`（V2.x）或 `meta/tasks.parquet`（V3）
4. 必须包含 episode 元信息：`meta/episodes.jsonl`（V2.x）或 `meta/episodes/` 目录（V3）
5. `videos/` 相机视频目录为可选项

响应格式与 3.7 一致（`record.upload_type = "lerobot"`）。

### 3.9 上传记录

- 方法：`GET`
- 路径：`/api/upload/records`
- 说明：返回**当前登录会话**（本次登录期间）的上传记录，含成功与失败记录。需登录（未登录返回 401）。重新登录后不再显示历史会话的记录。
- 查询参数：

| 参数 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| limit | int | 否 | 20 | 返回条数，范围 1～100 |

响应示例：

```json
{
  "total": 2,
  "limit": 20,
  "items": [
    {
      "id": 2,
      "filename": "my_dataset（128 个文件）",
      "upload_type": "lerobot",
      "size_bytes": 524288000,
      "status": "success",
      "message": "格式校验通过：LeRobot 数据集结构合法",
      "project_id": null,
      "created_at": "2026-11-17T10:05:00.000000+00:00"
    }
  ]
}
```

### 3.10 删除数据文件

- 方法：`POST`
- 路径：`/api/dataset/files/delete`
- 说明：删除选中的数据文件，同时删除数据库记录、服务端存储（`media/uploads/` 下文件/文件夹）与关联上传记录。需登录（未登录返回 401）。

请求体：

```json
{
  "ids": [8, 9]
}
```

成功响应：

```json
{
  "status": "ok",
  "message": "已删除 2 条数据",
  "deleted": 2
}
```

### 3.11 下载数据文件

- 方法：`GET`
- 路径：`/api/dataset/files/{id}/download`
- 说明：下载指定数据文件。MCAP 文件直接下载；LeRobot 文件夹打包为 zip 下载（保留数据集目录结构）。需登录（未登录返回 401）。
- 响应：`Content-Disposition: attachment` 文件流。MCAP 文件名为数据名称，LeRobot 为 `{数据集名}.zip`。
- 错误：数据不存在或服务端文件缺失返回 404。

### 3.12 数据预览

- 页面：`GET /preview/{id}`（需登录）
- 说明：数据预览界面（参考 lerobot-studio 的多模态同步回放形态）。点击数据列表的文件名进入。
  - **LeRobot 数据集**：Episode 列表、视频回放（支持拖动进度）、关节状态（State）与控制指令（Action）时间序列曲线、当前帧特征表（与视频时间轴同步）
  - **MCAP 文件**：多相机**视频播放**（从 foxglove.CompressedVideo 通道提取 H.264/H.265 帧封装为 mp4 流）、文件结构、通道列表、**消息时间线**。完整解析压缩 Chunk（zstd/lz4）

### 3.13 预览元信息

- 方法：`GET`
- 路径：`/api/preview/{id}/meta`
- 说明：返回数据预览元信息。LeRobot 返回数据集结构（`codebase_version`、`fps`、`features`、`episodes`、`videos` 含视频 URL）；MCAP 返回文件结构（`profile`、`record_counts`、`channels`、`time_range`）。需登录。

### 3.14 预览 Episode 轨迹

- 方法：`GET`
- 路径：`/api/preview/{id}/episode/{index}`
- 说明：返回 LeRobot 指定 episode 的时间序列（从 parquet 解析）。需登录。

响应示例：

```json
{
  "episode_index": 0,
  "num_frames": 100,
  "timestamps": [0.0, 0.033, 0.066],
  "state": [[0.1, 0.15, 0.2], [0.2, 0.25, 0.3], [0.3, 0.35, 0.4]],
  "action": [[0.05, 0.1, 0.15], [0.06, 0.12, 0.18]]
}
```

> `state` / `action` 为按维度组织的序列（外层为维度，内层为逐帧数值）。

### 3.15 预览视频流

- 方法：`GET`
- 路径：`/api/preview/{id}/video?path={相对路径}`
- 说明：提供 LeRobot 数据集内视频流，支持 HTTP Range（拖动进度条）。需登录。

### 3.15b 预览 MCAP 视频流

- 方法：`GET`
- 路径：`/api/preview/{id}/mcap_video?topic={通道topic}`
- 说明：从 MCAP 的 `foxglove.CompressedVideo` 通道提取 H.264/H.265 视频帧并封装为 mp4 流播放（首次生成后缓存于 `media/exports/`）。支持 HTTP Range。需登录。

### 3.16 数据标注

- 方法：`GET` / `POST`
- 路径：`/api/annotations`
- 说明：具身智能数据标注。GET 查询指定数据（及 episode）的标注；POST 保存/更新标注。需登录（未登录返回 401）。
- 标注内容：
  - `task_text`：任务描述（自然语言指令）
  - `quality`：数据质量（`valid` 有效 / `invalid` 无效 / `error` 错误）
  - `keyframes`：关键帧标记列表 `[{frame, timestamp, note}]`
- 保存后数据页「标注」列显示标注状态与质量徽章。

GET 查询参数：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| data_file | int | 是 | 数据文件 ID |
| episode_index | int | 否 | Episode 序号（LeRobot 按 episode 标注；MCAP 不传） |

GET 响应：

```json
{
  "annotation": {
    "id": 1,
    "data_file_id": 3,
    "episode_index": 0,
    "task_text": "pick one black then pick one white",
    "quality": "valid",
    "keyframes": [{ "frame": 100, "timestamp": 3.33, "note": "抓取起点" }],
    "annotator": "admin",
    "updated_at": "2026-11-18T01:18:16.178628+00:00"
  }
}
```

POST 请求体：

```json
{
  "data_file_id": 3,
  "episode_index": 0,
  "task_text": "pick one black then pick one white",
  "quality": "valid",
  "keyframes": [{ "frame": 100, "timestamp": 3.33, "note": "抓取起点" }]
}
```

POST 响应：

```json
{
  "status": "ok",
  "annotation": { "...": "同 GET 响应的 annotation" }
}
```

> 同一数据文件 + episode 的重复保存会覆盖更新（每份数据一条标注记录）。

### 3.17 采集选项

- 方法：`GET`
- 路径：`/api/collect/options`
- 说明：返回创建采集任务所需选项（项目、采集员、机器人设备）。需登录。

响应示例：

```json
{
  "collectors": [{ "id": 2, "name": "采集员一号" }],
  "devices": [{ "id": 1, "name": "SO-ARM-01", "model": "SO-ARM 101", "status": "idle" }],
  "projects": [{ "id": 1, "name": "测试项目A", "created_at": "..." }]
}
```

### 3.18 采集任务列表

- 方法：`GET`
- 路径：`/api/collect/tasks`
- 说明：返回采集任务列表与状态统计。需登录。
- 查询参数：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| keyword | string | 否 | 任务名称关键词 |
| collector | string | 否 | 采集员用户名 |
| status | string | 否 | 任务状态（pending/working/to_check/check_failed/check_passed/submitted） |
| project | int | 否 | 项目 ID |
| page | int | 否 | 页码，默认 1 |
| page_size | int | 否 | 每页条数，默认 100 |

响应示例：

```json
{
  "items": [
    {
      "id": 1,
      "name": "测试抓取任务",
      "project": "测试项目A",
      "collector": "collector1",
      "device": "SO-ARM-01",
      "remote_teleop": false,
      "target_count": 10,
      "avg_duration": 60,
      "note": "测试",
      "initial_scene": "桌面场景",
      "status": "pending",
      "status_display": "待开始",
      "collected_count": 0,
      "actions": ["从 (B) 捡起 (A)", "放置 (A) 到 (B)"],
      "steps": [{ "order": 1, "action": "从 (B) 捡起 (A)", "object_name": "A", "target_name": "B", "note": "" }],
      "created_at": "2026-11-18T03:00:00.000000+00:00"
    }
  ],
  "total": 1,
  "page": 1,
  "page_size": 100,
  "stats": { "all": 1, "pending": 1, "working": 0, "to_check": 0, "check_failed": 0, "check_passed": 0, "submitted": 0 }
}
```

### 3.19 创建采集任务

- 方法：`POST`
- 路径：`/api/collect/tasks`
- 说明：创建采集任务（含采集步骤）。需登录。
- 状态统计字段 `stats` 恒返回全部 6 种状态计数 + `all` 总数，供页面状态标签展示。

请求体：

```json
{
  "name": "测试抓取任务",
  "project_id": 1,
  "collector_id": 2,
  "device_id": 1,
  "remote_teleop": false,
  "target_count": 10,
  "avg_duration": 60,
  "note": "测试",
  "initial_scene": "桌面场景",
  "steps": [
    { "action": "从 (B) 捡起 (A)", "object_name": "A", "target_name": "B", "note": "" },
    { "action": "放置 (A) 到 (B)", "object_name": "A", "target_name": "B", "note": "轻放" }
  ]
}
```

成功响应：

```json
{
  "status": "ok",
  "message": "采集任务创建成功",
  "task": { "...": "同列表项结构" }
}
```

失败响应：`{"error": "任务名称不能为空"}`（400）

### 3.20 标注任务列表

- 方法：`GET`
- 路径：`/api/label/tasks`
- 说明：返回标注任务列表与状态统计，供标注主页面卡片视图展示。需登录。
- 查询参数：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| keyword | string | 否 | 任务名关键词 |
| labeler | string | 否 | 标注员用户名 |
| reviewer | string | 否 | 审核员用户名 |
| tag | string | 否 | 标签 |
| status | string | 否 | 待开始 pending / 工作中 working / 检查不合格 check_failed / 检查合格 check_passed / 提交数据 submitted |
| project | int | 否 | 项目 ID |
| page | int | 否 | 页码，默认 1 |
| page_size | int | 否 | 每页条数，默认 100 |

响应示例：

```json
{
  "items": [
    {
      "id": 1,
      "name": "标注-抓取方块-001",
      "project": "测试项目A",
      "collect_task": "测试抓取任务",
      "labeler": "collector1",
      "reviewer": "admin",
      "status": "submitted",
      "status_display": "提交数据",
      "done_count": 2,
      "total_count": 4,
      "tags": ["抓取"],
      "created_at": "2026-11-18T04:00:00.000000+00:00"
    }
  ],
  "total": 6,
  "page": 1,
  "page_size": 100,
  "stats": { "all": 6, "pending": 0, "working": 1, "check_failed": 0, "check_passed": 1, "submitted": 4 }
}
```

### 3.21 标注选项

- 方法：`GET`
- 路径：`/api/label/options`
- 说明：返回标注页筛选选项（标注员/审核员用户列表、标签汇总）。需登录。

响应示例：

```json
{
  "users": [{ "id": 2, "name": "采集员一号" }],
  "tags": ["单一动作", "开关", "抓取", "放置", "桌面"]
}
```

### 3.22 批量删除标注任务

- 方法：`POST`
- 路径：`/api/label/tasks/delete`
- 说明：批量删除选中的标注任务。需登录。

请求体：

```json
{ "ids": [1, 2, 3] }
```

成功响应：

```json
{ "status": "ok", "message": "已删除 3 个标注任务", "deleted": 3 }
```

失败响应：`{"error": "请选择要删除的任务"}`（400）

### 3.23 更新标注任务

- 方法：`POST`
- 路径：`/api/label/tasks/update`
- 说明：更新标注任务信息（名称、项目、采集任务、标注员、审核员、状态、标签、进度）。需登录。

请求体：

```json
{
  "id": 1,
  "name": "标注-抓取方块-001",
  "project_id": 1,
  "collect_task_id": 2,
  "labeler_id": 3,
  "reviewer_id": 1,
  "status": "working",
  "tags": ["抓取"],
  "done_count": 2,
  "total_count": 4
}
```

成功响应：

```json
{ "status": "ok", "message": "任务信息已更新", "task": { "...": "同列表项结构" } }
```

失败响应：`{"error": "任务名称不能为空"}`（400）、`{"error": "任务不存在"}`（404）

### 3.24 未标注数据列表

- 方法：`GET`
- 路径：`/api/label/available-data?project={项目ID}`
- 说明：返回指定项目下未被标注任务占用的数据列表，供创建标注任务时选择。需登录。

响应示例：

```json
{
  "total": 1,
  "items": [
    {
      "id": 9,
      "name": "episode_1",
      "file_type": "lerobot",
      "size_bytes": 51678221,
      "duration_s": 35.3,
      "project": "测试项目A",
      "uploaded_at": "2026-11-18T03:26:44.041723+00:00"
    }
  ]
}
```

### 3.25 创建标注任务

- 方法：`POST`
- 路径：`/api/label/create`
- 说明：创建标注任务并关联选中数据（数据被占用后不再出现在未标注列表）。需登录。

请求体：

```json
{
  "name": "标注-抓取方块-001",
  "project_id": 1,
  "labeler_id": 5,
  "reviewer_id": 7,
  "data_file_ids": [9, 3]
}
```

成功响应：

```json
{ "status": "ok", "message": "标注任务创建成功", "task": { "...": "同列表项结构（含 data_file_ids、data_file_count）" } }
```

失败响应：`{"error": "请选择项目"}`、`{"error": "请选择标注员"}`、`{"error": "请选择要标注的数据"}`（400）

### 3.26 标注任务封面

- 方法：`GET`
- 路径：`/api/label/tasks/{id}/cover`
- 说明：从任务关联数据的视频中截取一帧作为卡片封面（JPEG，首次生成后缓存于 `media/exports/cover_{id}.jpg`）。无视频数据返回 404。需登录。

### 3.27 标注任务详情

- 方法：`GET`
- 路径：`/api/label/tasks/{id}/detail`
- 说明：返回任务信息与关联数据明细（标注数量、检查结果、检查统计），供任务详情页展示。需登录。

响应示例：

```json
{
  "task": { "...": "同列表项结构" },
  "files": [
    {
      "id": 3,
      "name": "episode_1",
      "file_type": "lerobot",
      "duration_s": 35.3,
      "label_count": 1,
      "label_duration_s": null,
      "check_result": "valid",
      "has_annotation": true
    }
  ],
  "stats": { "total": 3, "check_passed": 1, "check_failed": 0 }
}
```

### 3.28 设置数据质检结果

- 方法：`POST`
- 路径：`/api/label/check`
- 说明：设置任务下数据的检查结果（由质检员确认；当前任何登录用户可操作，权限后续统一接入）。
- `status`：`pass` 合格 / `fail` 不合格 / 空串 `""` 重置（恢复灰色未确认）。

请求体：

```json
{ "task_id": 16, "data_file_ids": [3, 9], "status": "pass" }
```

成功响应：

```json
{ "status": "ok", "message": "已标记 2 条为合格", "updated": 2 }
```

### 3.29 标注词表

- 方法：`GET` / `POST`
- 路径：`/api/label/vocab`
- 说明：标注词表查询与创建（`category`：`action` 动作标签 / `keyframe` 关键帧备注）。`(category, value)` 唯一，重复创建返回已有词条。需登录。

GET 查询参数：`category`（可选，按词类过滤）。

POST 请求体：

```json
{ "category": "action", "value": "抓取" }
```

成功响应：

```json
{ "status": "ok", "created": true, "message": "词条已创建", "vocab": { "id": 9, "category": "action", "value": "抓取", "created_by": "admin" } }
```

### 3.30 数据标注（扩展）

- 方法：`POST`
- 路径：`/api/annotations`
- 说明：在原标注接口基础上扩展 `segments`（阶段分段）。`task_text` 支持多行（每行一个子任务）。

请求体（标注工作台保存）：

```json
{
  "data_file_id": 3,
  "episode_index": null,
  "task_text": "抓取物体",
  "init_scene_text": "桌面有一个杯子",
  "keyframes": [{ "frame": 120, "timestamp": 4.0, "note": "抓取瞬间" }],
  "segments": [
    { "start_frame": 0, "end_frame": 100, "action": "抓取", "action_text": "接近并抓取杯子" }
  ]
}
```

保存成功响应含 `json_file`（标注 JSON 文件相对路径）。**每次保存同步创建/更新 JSON 文件**（格式对齐 `lerobot_data_label`）：

- 存储位置：`media/annotations/{data_file_id}/episode_{n}.json`（MCAP 为 `mcap.json`），原子写入
- 文件结构：`episode_id` / `task_name` / `init_scene_text` / `label_info.action_config[{start_frame, end_frame, skill, action_text}]` + 扩展 `subtasks`、`key_frames`、`annotator`、`updated_at`

### 3.31 项目管理（设置-项目）

- 方法：`GET` / `POST`
- 路径：`/api/projects`、`/api/projects/create`、`/api/projects/update`、`/api/projects/delete`、`/api/projects/merge`
- 说明：项目列表（含任务/数据/用户统计，支持 `keyword` 搜索，置顶排序）、创建（`name` + `pinned`）、更新（改名/置顶）、批量删除（关联数据任务保留、归属清空）、合并（源项目归属并入目标后删除源）。需登录。

列表项结构：

```json
{ "id": 1, "name": "测试项目A", "pinned": true, "task_count": 4, "data_count": 3, "user_count": 2 }
```

合并请求体：`{ "ids": [2, 3], "target_id": 1 }`

### 3.32 用户管理（设置-用户）

- 方法：`GET` / `POST`
- 路径：`/api/users`、`/api/users/create`、`/api/users/update`、`/api/users/delete`
- 说明：管理员创建账号（平台不开放注册）。`role`：`guest` 访客 / `collector` 采集员 / `labeler` 标注员 / `reviewer` 审核员（质检员）/ `manager` 项目经理；除项目经理外创建需选所属项目（`project_ids` 可多选）；密码默认 `12345678`。支持 `keyword` 搜索与批量删除（不能删除当前登录账号）。需登录。

---

## 4. WebSocket 接口

### 4.1 连接地址

- 地址：`ws://127.0.0.1:8000/ws/platform/`
- 生产环境使用 `wss://`
- 协议：JSON 文本帧

### 4.2 服务端主动推送

连接建立后，服务端立即推送：

```json
{
  "type": "connection_established",
  "message": "已连接到数据平台 WebSocket",
  "timestamp": "2026-11-17T08:33:00.000000+00:00"
}
```

广播消息（由 `POST /api/ws/broadcast` 或 WebSocket `broadcast` 消息触发）：

```json
{
  "type": "broadcast",
  "payload": {
    "message": "广播内容",
    "source": "http_api",
    "timestamp": "2026-11-17T08:33:10.000000+00:00"
  },
  "timestamp": "2026-11-17T08:33:10.100000+00:00"
}
```

`source` 取值：

| 值 | 含义 |
| --- | --- |
| http_api | 来自 HTTP 接口 |
| websocket | 来自 WebSocket 客户端 |

### 4.3 客户端消息类型

#### 4.3.1 Echo

请求：

```json
{
  "type": "echo",
  "message": "你好"
}
```

响应：

```json
{
  "type": "echo",
  "message": "你好",
  "timestamp": "2026-11-17T08:34:00.000000+00:00"
}
```

> 每次 Echo 都会写入 `EventLog`（`event_type=echo`）。

#### 4.3.2 Ping

请求：

```json
{
  "type": "ping",
  "timestamp": "2026-11-17T08:34:05.000000+00:00"
}
```

响应：

```json
{
  "type": "pong",
  "client_timestamp": "2026-11-17T08:34:05.000000+00:00",
  "timestamp": "2026-11-17T08:34:05.010000+00:00"
}
```

#### 4.3.3 广播

请求：

```json
{
  "type": "broadcast",
  "message": "来自 WebSocket 的广播"
}
```

服务端先返回确认：

```json
{
  "type": "broadcast_ack",
  "message": "广播已提交",
  "timestamp": "2026-11-17T08:34:10.000000+00:00"
}
```

随后所有连接（包括发送方）收到 `broadcast` 消息，格式见 4.2。

#### 4.3.4 未知类型

```json
{
  "type": "error",
  "message": "未知消息类型: xxx",
  "timestamp": "2026-11-17T08:34:20.000000+00:00"
}
```

---

## 5. 数据库

当前使用 SQLite，数据库文件：`db.sqlite3`。

### 5.1 事件日志表 `core_eventlog`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BigAutoField | 主键 |
| event_type | varchar(32) | 事件类型：echo / broadcast / system |
| message | text | 消息内容 |
| created_at | datetime | 创建时间，自动填充 |

---

## 6. 更新记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v0.27.0 | 2026-12-07 | 字典管理：技能/对象/目标/备注词 4 类、名称/英文/描述、使用次数、双向同步标注页、访客只读 |
| v0.26.0 | 2026-12-04 | 采集数据流程：详情页/检查标签（不合格原因）/删除补采/提交锁定、状态自动流转与回退 |
| v0.25.0 | 2026-11-23 | 设置-用户管理：5 角色账号创建（默认密码/所属项目）、搜索、批量删除 |
| v0.24.0 | 2026-11-23 | 设置-项目管理：卡片统计（任务/数据/用户）、创建/编辑/删除/合并/置顶/搜索、批量操作 |
| v0.23.0 | 2026-11-18 | 标注界面完全对齐 lerobot_data_label：8 默认技能+配色、段落弹窗、技能管理、快捷键 S/E/A/Ctrl+S、删除标注 DELETE |
| v0.22.0 | 2026-11-18 | 标注 JSON 落盘（对齐 lerobot_data_label 格式）：初始场景、分段动作文字、保存时创建/更新 JSON 文件 |
| v0.21.0 | 2026-11-18 | 标注工作台：多子任务/关键帧/阶段分段标注、标注词表（可创建入库）、数据切换、预览页只读标注 |
| v0.20.0 | 2026-11-18 | 详情页检查结果质检交互：合格/不合格双按钮（初始灰色）、质检结果模型与接口 |
| v0.19.0 | 2026-11-18 | 标注任务详情页：数据明细表格、检查统计、任务信息卡与详情接口 |
| v0.18.0 | 2026-11-18 | 标注任务卡片视频帧封面：关联视频截帧接口（LeRobot/MCAP 兼容、缓存） |
| v0.17.0 | 2026-11-18 | 标注页创建任务：创建弹窗（数据选择表格/分配预览）、创建与未标注数据接口、标注员/审核员测试账号 |
| v0.16.0 | 2026-11-18 | 标注页编辑任务：卡片编辑弹窗（项目/关联/人员/状态/标签/进度）、更新接口 |
| v0.15.0 | 2026-11-18 | 标注页批量删除：选择计数、批量删除按钮与接口（H5 确认框） |
| v0.14.0 | 2026-11-18 | 标注主页面：卡片网格视图（状态分组/折叠/全选）、任务列表与选项接口、标注任务模型与测试数据 |
| v0.13.0 | 2026-11-18 | 采集任务模块：任务列表（状态统计/筛选）、创建任务（含采集步骤）、采集选项接口；新增机器人设备与测试数据 |
| v0.12.0 | 2026-11-18 | MCAP 多相机视频播放：提取 CompressedVideo 帧封装 mp4 流，预览工作台统一视频回放 |
| v0.11.0 | 2026-11-18 | MCAP 预览完整解析（官方 mcap 库，支持 zstd/lz4 压缩 Chunk）：通道统计、消息时间线 |
| v0.10.0 | 2026-11-18 | 数据标注（任务描述/质量/关键帧）；预览支持 LeRobot V3 聚合视频片段定位，修复视频播放与轨迹解析 |
| v0.9.0 | 2026-11-17 | 新增数据预览（参考 lerobot-studio）：Episode 列表、视频回放、State/Action 曲线、当前帧特征同步；MCAP 结构与通道预览 |
| v0.8.0 | 2026-11-17 | 数据列表文件列支持点击下载（MCAP 直接下载、LeRobot 打包 zip） |
| v0.7.0 | 2026-11-17 | 数据页改为展示上传成功的数据文件（DataFile）；上传记录仅显示本次登录会话；新增数据文件删除接口 |
| v0.6.0 | 2026-11-17 | 数据页展示上传数据：数据文件列表接入上传记录（含上传者、项目过滤），上传接口要求登录 |
| v0.5.0 | 2026-11-17 | 新增上传页 /upload：MCAP/LeRobot 上传接口与格式校验、上传记录模型与接口 |
| v0.4.0 | 2026-11-17 | 新增数据页 /dataset：项目列表、数据文件列表接口与 Project 模型；左侧导航改为面包屑形式 |
| v0.3.0 | 2026-11-17 | 新增修改密码接口；名称统一为「数据平台」；Dashboard 移除深色模式入口 |
| v0.2.0 | 2026-11-17 | 新增登录功能：登录页、登录/登出/状态接口、默认管理员账号、首页登录保护 |
| v0.1.0 | 2026-11-17 | 初始化：健康检查、平台信息、事件日志、Echo、Ping、广播 |
