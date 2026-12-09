# 数据平台数据库结构说明

本文档描述「数据平台」当前实际数据库的结构，依据以下来源整理：

- 数据库文件：`db.sqlite3`
- Django 模型：`core/models.py`
- 迁移记录：`core/migrations/0001_initial.py` ～ `core/migrations/0026_alter_labelvocab_options_userprofile_session_key.py`
- 数据库配置：`server/settings.py`

> 数据快照日期：2026-12-07。行数是读取当前数据库时统计的结果，随业务运行会变化。

---

## 1. 数据库概览

### 1.1 基本信息

| 项目 | 当前值 |
| --- | --- |
| 数据库类型 | SQLite 3 |
| 数据库文件 | `db.sqlite3` |
| Django 后端 | `django.db.backends.sqlite3` |
| 业务应用 | `core` |
| 已应用迁移总数 | 44 |
| `core` 已应用迁移 | `0001` ～ `0026`，共 26 个 |
| 最新业务迁移 | `core.0026_alter_labelvocab_options_userprofile_session_key` |
| 主键策略 | `BigAutoField`（SQLite 中体现为 `INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT`） |
| 时区 | `Asia/Shanghai` |
| `USE_TZ` | `True` |
| 媒体文件 | 保存在 `media/`，数据库仅保存路径，不保存文件二进制内容 |

### 1.2 表清单

当前数据库共有 **25 张表**：`core` 业务表 15 张，Django 框架表 10 张。

| 领域 | 表 | 当前行数 | 说明 |
| --- | --- | ---: | --- |
| 项目与权限 | `core_project` | 3 | 项目 |
| 项目与权限 | `core_userprofile` | 11 | 用户档案、角色及登录会话 |
| 项目与权限 | `core_userprofile_projects` | 13 | 用户档案与项目的多对多关联 |
| 项目与权限 | `auth_user` | 11 | Django 账号 |
| 项目与权限 | `auth_group` | 0 | Django 分组 |
| 项目与权限 | `auth_permission` | 76 | Django 权限 |
| 项目与权限 | `auth_user_groups`、`auth_user_user_permissions`、`auth_group_permissions` | 0 | Django 授权关联 |
| 数据文件 | `core_datafile` | 9 | 已入库的数据文件实体 |
| 数据文件 | `core_uploadrecord` | 22 | 上传记录，含成功和失败 |
| 数据采集 | `core_robotdevice` | 2 | 机器人设备 |
| 数据采集 | `core_collectiontask` | 3 | 采集任务 |
| 数据采集 | `core_taskstep` | 7 | 采集步骤 |
| 数据采集 | `core_collectiondatacheck` | 6 | 采集数据检查 |
| 数据标注 | `core_labeltask` | 1 | 标注任务 |
| 数据标注 | `core_labeltask_data_files` | 1 | 标注任务与数据文件关联 |
| 数据标注 | `core_annotation` | 3 | 数据标注结果 |
| 数据标注 | `core_taskdatacheck` | 1 | 标注任务数据质检 |
| 数据标注 | `core_labelvocab` | 17 | 标注字典 |
| 系统 | `core_eventlog` | 4 | WebSocket 事件日志 |
| 框架 | `django_content_type` | 19 | 内容类型 |
| 框架 | `django_session` | 10 | 会话 |
| 框架 | `django_admin_log` | 0 | 管理后台操作日志 |
| 框架 | `django_migrations` | 44 | 迁移执行记录 |

### 1.3 业务主题

1. **项目与账号**：项目是数据、采集任务、标注任务的主要组织维度；账号通过 `UserProfile` 扩展角色和所属项目。
2. **数据上传与数据文件**：上传记录描述一次上传行为；成功上传后可关联一条 `DataFile`。
3. **数据采集**：设备、采集员、项目共同确定采集任务；任务包含多个步骤，产出多个数据文件，并可对采集数据进行检查。
4. **数据标注**：标注任务可关联采集任务与多个数据文件；标注结果按数据文件和 episode 存储，并有独立质检记录。
5. **标注字典**：全局维护技能、对象、目标、备注词，供标注界面按口径引用。
6. **系统事件**：记录 WebSocket echo、广播和系统事件。

---

## 2. 业务 E-R 图

下图展示核心业务实体及其基数关系。`可空` 表示子表外键允许为 `NULL`；Django 删除规则见第 3 节。

```mermaid
erDiagram
    AUTH_USER ||--o| CORE_USERPROFILE : "账号档案"
    AUTH_USER ||--o{ CORE_COLLECTIONTASK : "collector_id 可空"
    AUTH_USER ||--o{ CORE_LABELTASK : "labeler_id / reviewer_id 可空"
    AUTH_USER ||--o{ DJANGO_ADMIN_LOG : "操作人"

    CORE_PROJECT ||--o{ CORE_USERPROFILE_PROJECTS : "项目成员"
    CORE_USERPROFILE ||--o{ CORE_USERPROFILE_PROJECTS : "用户所属项目"
    CORE_PROJECT ||--o{ CORE_DATAFILE : "project_id 可空"
    CORE_PROJECT ||--o{ CORE_COLLECTIONTASK : "project_id 可空"
    CORE_PROJECT ||--o{ CORE_LABELTASK : "project_id 可空"
    CORE_PROJECT ||--o{ CORE_UPLOADRECORD : "project_id 可空"

    CORE_ROBOTDEVICE ||--o{ CORE_COLLECTIONTASK : "device_id 可空"
    CORE_COLLECTIONTASK ||--o{ CORE_TASKSTEP : "采集步骤"
    CORE_COLLECTIONTASK ||--o{ CORE_DATAFILE : "collect_task_id 可空"
    CORE_COLLECTIONTASK ||--o{ CORE_COLLECTIONDATACHECK : "采集检查"
    CORE_COLLECTIONTASK ||--o{ CORE_LABELTASK : "collect_task_id 可空"

    CORE_DATAFILE ||--o{ CORE_COLLECTIONDATACHECK : "受检采集数据"
    CORE_DATAFILE ||--o{ CORE_ANNOTATION : "标注结果"
    CORE_DATAFILE ||--o{ CORE_UPLOADRECORD : "data_file_id 可空"
    CORE_DATAFILE ||--o{ CORE_LABELTASK_DATA_FILES : "任务数据"
    CORE_LABELTASK ||--o{ CORE_LABELTASK_DATA_FILES : "任务数据"
    CORE_LABELTASK ||--o{ CORE_TASKDATACHECK : "标注质检"
    CORE_DATAFILE ||--o{ CORE_TASKDATACHECK : "受检数据"

    AUTH_USER {
        INTEGER id PK "账号ID"
        VARCHAR username UK "用户名"
        VARCHAR email "邮箱"
        BOOLEAN is_staff "后台权限"
    }

    CORE_PROJECT {
        BIGINT id PK
        VARCHAR name UK "项目名"
        BOOLEAN pinned "置顶"
        DATETIME created_at
    }

    CORE_USERPROFILE {
        BIGINT id PK
        INTEGER user_id UK "账号"
        VARCHAR role "角色"
        VARCHAR session_key "登录会话"
    }

    CORE_USERPROFILE_PROJECTS {
        BIGINT id PK
        BIGINT userprofile_id FK
        BIGINT project_id FK
    }

    CORE_ROBOTDEVICE {
        BIGINT id PK
        VARCHAR name UK "设备名"
        VARCHAR model "型号"
        VARCHAR status "状态"
    }

    CORE_COLLECTIONTASK {
        BIGINT id PK
        VARCHAR name "任务名"
        BIGINT project_id FK
        INTEGER collector_id FK
        BIGINT device_id FK
        VARCHAR status "任务状态"
    }

    CORE_TASKSTEP {
        BIGINT id PK
        BIGINT task_id FK
        INTEGER order "步骤序号"
        VARCHAR action "采集动作"
    }

    CORE_DATAFILE {
        BIGINT id PK
        VARCHAR name "数据名称"
        VARCHAR file_type "文件类型"
        BIGINT project_id FK
        BIGINT collect_task_id FK
    }

    CORE_COLLECTIONDATACHECK {
        BIGINT id PK
        BIGINT task_id FK
        BIGINT data_file_id FK
        VARCHAR status "合格/不合格"
    }

    CORE_LABELTASK {
        BIGINT id PK
        VARCHAR name "任务名"
        BIGINT project_id FK
        BIGINT collect_task_id FK
        INTEGER labeler_id FK
        INTEGER reviewer_id FK
        VARCHAR status "任务状态"
    }

    CORE_LABELTASK_DATA_FILES {
        BIGINT id PK
        BIGINT labeltask_id FK
        BIGINT datafile_id FK
    }

    CORE_ANNOTATION {
        BIGINT id PK
        BIGINT data_file_id FK
        INTEGER episode_index "Episode序号"
        VARCHAR quality "质量"
        TEXT keyframes "关键帧JSON"
        TEXT segments "阶段分段JSON"
    }

    CORE_TASKDATACHECK {
        BIGINT id PK
        BIGINT task_id FK
        BIGINT data_file_id FK
        VARCHAR status "合格/不合格"
    }

    CORE_UPLOADRECORD {
        BIGINT id PK
        VARCHAR filename "文件名"
        VARCHAR upload_type "上传类型"
        VARCHAR status "结果"
        BIGINT data_file_id FK
        BIGINT project_id FK
    }

    CORE_LABELVOCAB {
        BIGINT id PK
        VARCHAR category "词类"
        VARCHAR value "名称"
        VARCHAR name_en "英文名"
    }

    CORE_EVENTLOG {
        BIGINT id PK
        VARCHAR event_type "事件类型"
        TEXT message "消息"
    }

    DJANGO_ADMIN_LOG {
        INTEGER id PK
        DATETIME action_time
        INTEGER user_id FK
    }
```

`core_labelvocab` 与 `core_eventlog` 在物理模型中没有外键：标注字典是全局字典，日志是独立事件记录。

---

## 3. 表关系图

下图是物理表依赖图。箭头方向为“外键所在表指向被引用表”的反向展示，即 **父表 → 子表**；边上的文字写明子表外键字段、是否可空以及 Django 的 `on_delete` 行为。

> 注意：SQLite DDL 中外键声明为 `NO ACTION DEFERRABLE INITIALLY DEFERRED`；`CASCADE`、`SET_NULL` 等是 Django ORM 层的删除行为，不是数据库 DDL 中的级联动作。

```mermaid
flowchart LR
    subgraph AUTH["账号与权限"]
        AUTH_USER["auth_user<br/>账号"]
        AUTH_PROFILE["core_userprofile<br/>用户档案"]
        AUTH_PROJECTS["core_userprofile_projects<br/>用户-项目关联"]
        AUTH_GROUP["auth_group / permissions<br/>分组与权限"]
    end

    subgraph BASE["基础与文件"]
        PROJECT["core_project<br/>项目"]
        DEVICE["core_robotdevice<br/>机器人设备"]
        DATAFILE["core_datafile<br/>数据文件"]
        UPLOAD["core_uploadrecord<br/>上传记录"]
        VOCAB["core_labelvocab<br/>标注字典"]
        EVENT["core_eventlog<br/>事件日志"]
    end

    subgraph COLLECT["采集链路"]
        CTASK["core_collectiontask<br/>采集任务"]
        CSTEP["core_taskstep<br/>采集步骤"]
        CCHECK["core_collectiondatacheck<br/>采集数据检查"]
    end

    subgraph LABEL["标注链路"]
        LTASK["core_labeltask<br/>标注任务"]
        LTASK_FILES["core_labeltask_data_files<br/>任务-数据关联"]
        ANNOTATION["core_annotation<br/>数据标注"]
        TCHECK["core_taskdatacheck<br/>任务数据质检"]
    end

    AUTH_USER -->|"user_id 必填 / CASCADE"| AUTH_PROFILE
    AUTH_PROFILE -->|"userprofile_id 必填 / CASCADE"| AUTH_PROJECTS
    PROJECT -->|"project_id 必填 / CASCADE"| AUTH_PROJECTS
    AUTH_USER -->|"collector_id 可空 / SET_NULL"| CTASK
    AUTH_USER -->|"labeler_id、reviewer_id 可空 / SET_NULL"| LTASK
    AUTH_USER -->|"user/group_id 必填 / CASCADE"| AUTH_GROUP

    PROJECT -->|"project_id 可空 / SET_NULL"| CTASK
    DEVICE -->|"device_id 可空 / SET_NULL"| CTASK
    CTASK -->|"task_id 必填 / CASCADE"| CSTEP
    CTASK -->|"collect_task_id 可空 / SET_NULL"| DATAFILE
    PROJECT -->|"project_id 可空 / SET_NULL"| DATAFILE
    CTASK -->|"task_id 必填 / CASCADE"| CCHECK
    DATAFILE -->|"data_file_id 必填 / CASCADE"| CCHECK

    DATAFILE -->|"data_file_id 可空 / CASCADE"| UPLOAD
    PROJECT -->|"project_id 可空 / SET_NULL"| UPLOAD

    CTASK -->|"collect_task_id 可空 / SET_NULL"| LTASK
    PROJECT -->|"project_id 可空 / SET_NULL"| LTASK
    LTASK -->|"labeltask_id 必填 / CASCADE"| LTASK_FILES
    DATAFILE -->|"datafile_id 必填 / CASCADE"| LTASK_FILES
    DATAFILE -->|"data_file_id 必填 / CASCADE"| ANNOTATION
    LTASK -->|"task_id 必填 / CASCADE"| TCHECK
    DATAFILE -->|"data_file_id 必填 / CASCADE"| TCHECK
```

### 3.1 外键与删除规则明细

| 子表 | 外键字段 | 引用 | 可空 | Django `on_delete` |
| --- | --- | --- | --- | --- |
| `core_userprofile` | `user_id` | `auth_user.id` | 否 | `CASCADE` |
| `core_userprofile_projects` | `userprofile_id` | `core_userprofile.id` | 否 | `CASCADE` |
| `core_userprofile_projects` | `project_id` | `core_project.id` | 否 | `CASCADE` |
| `core_datafile` | `project_id` | `core_project.id` | 是 | `SET_NULL` |
| `core_datafile` | `collect_task_id` | `core_collectiontask.id` | 是 | `SET_NULL` |
| `core_annotation` | `data_file_id` | `core_datafile.id` | 否 | `CASCADE` |
| `core_uploadrecord` | `data_file_id` | `core_datafile.id` | 是 | `CASCADE` |
| `core_uploadrecord` | `project_id` | `core_project.id` | 是 | `SET_NULL` |
| `core_collectiontask` | `project_id` | `core_project.id` | 是 | `SET_NULL` |
| `core_collectiontask` | `collector_id` | `auth_user.id` | 是 | `SET_NULL` |
| `core_collectiontask` | `device_id` | `core_robotdevice.id` | 是 | `SET_NULL` |
| `core_taskstep` | `task_id` | `core_collectiontask.id` | 否 | `CASCADE` |
| `core_collectiondatacheck` | `task_id` | `core_collectiontask.id` | 否 | `CASCADE` |
| `core_collectiondatacheck` | `data_file_id` | `core_datafile.id` | 否 | `CASCADE` |
| `core_labeltask` | `project_id` | `core_project.id` | 是 | `SET_NULL` |
| `core_labeltask` | `collect_task_id` | `core_collectiontask.id` | 是 | `SET_NULL` |
| `core_labeltask` | `labeler_id` | `auth_user.id` | 是 | `SET_NULL` |
| `core_labeltask` | `reviewer_id` | `auth_user.id` | 是 | `SET_NULL` |
| `core_labeltask_data_files` | `labeltask_id` | `core_labeltask.id` | 否 | `CASCADE` |
| `core_labeltask_data_files` | `datafile_id` | `core_datafile.id` | 否 | `CASCADE` |
| `core_taskdatacheck` | `task_id` | `core_labeltask.id` | 否 | `CASCADE` |
| `core_taskdatacheck` | `data_file_id` | `core_datafile.id` | 否 | `CASCADE` |

### 3.2 Django 框架表关系

```mermaid
erDiagram
    AUTH_USER ||--o{ AUTH_USER_GROUPS : "用户-分组"
    AUTH_GROUP ||--o{ AUTH_USER_GROUPS : "分组-用户"
    AUTH_USER ||--o{ AUTH_USER_USER_PERMISSIONS : "用户-权限"
    AUTH_PERMISSION ||--o{ AUTH_USER_USER_PERMISSIONS : "权限-用户"
    AUTH_GROUP ||--o{ AUTH_GROUP_PERMISSIONS : "分组-权限"
    AUTH_PERMISSION ||--o{ AUTH_GROUP_PERMISSIONS : "权限-分组"
    DJANGO_CONTENT_TYPE ||--o{ AUTH_PERMISSION : "权限所属模型"
    DJANGO_CONTENT_TYPE ||--o| DJANGO_ADMIN_LOG : "操作对象类型"
    AUTH_USER ||--o{ DJANGO_ADMIN_LOG : "操作人"
```

---

## 4. 业务表字段说明

以下“默认值”列描述的是 Django 模型层的默认值；数据库 DDL 本身没有为这些业务字段设置 `DEFAULT`。`auto_now_add`、`auto_now` 也由 Django 在保存时写入。

### 4.1 `core_project` 项目

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 项目 ID |
| `name` | VARCHAR(128) | 否 | 无 | 项目名，唯一 |
| `pinned` | BOOLEAN | 否 | `False` | 是否置顶 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |

默认排序：`-pinned, -created_at`。

### 4.2 `core_userprofile` 用户档案

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 档案 ID |
| `user_id` | INTEGER FK | 否 | 无 | 一对一引用 `auth_user.id`，唯一 |
| `role` | VARCHAR(16) | 否 | `guest` | 角色 |
| `session_key` | VARCHAR(40) | 否 | `""` | 当前登录会话标识 |
| `projects` | 多对多 | — | — | 通过 `core_userprofile_projects` 关联项目 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |

### 4.3 `core_userprofile_projects` 用户项目关联

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 关联记录 ID |
| `userprofile_id` | BIGINT FK | 否 | 无 | 用户档案 |
| `project_id` | BIGINT FK | 否 | 无 | 项目 |

唯一约束：`(userprofile_id, project_id)`。

### 4.4 `core_datafile` 数据文件

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 数据文件 ID |
| `name` | VARCHAR(255) | 否 | 无 | 数据名称 |
| `file_type` | VARCHAR(16) | 否 | 无 | `mcap` / `lerobot` |
| `size_bytes` | BIGINT | 否 | `0` | 文件大小（字节） |
| `duration_s` | REAL | 是 | `None` | 时长（秒） |
| `storage_path` | VARCHAR(500) | 否 | 无 | 服务端存储路径 |
| `project_id` | BIGINT FK | 是 | `None` | 所属项目 |
| `uploader` | VARCHAR(150) | 否 | `""` | 上传者名称（字符串，不是外键） |
| `collect_task_id` | BIGINT FK | 是 | `None` | 来源采集任务 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 上传时间 |

### 4.5 `core_uploadrecord` 上传记录

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 上传记录 ID |
| `filename` | VARCHAR(255) | 否 | 无 | 上传文件名 |
| `upload_type` | VARCHAR(16) | 否 | 无 | `mcap` / `lerobot` |
| `size_bytes` | BIGINT | 否 | `0` | 文件大小（字节） |
| `status` | VARCHAR(16) | 否 | 无 | `success` / `failed` |
| `message` | TEXT | 否 | `""` | 结果信息或错误信息 |
| `uploader` | VARCHAR(150) | 否 | `""` | 上传者名称 |
| `session_key` | VARCHAR(64) | 否 | `""` | 登录会话标识 |
| `data_file_id` | BIGINT FK | 是 | `None` | 成功时关联的数据文件 |
| `project_id` | BIGINT FK | 是 | `None` | 上传时选择的项目 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 上传时间 |

### 4.6 `core_robotdevice` 机器人设备

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 设备 ID |
| `name` | VARCHAR(128) | 否 | 无 | 设备名称，唯一 |
| `model` | VARCHAR(128) | 否 | `""` | 设备型号 |
| `status` | VARCHAR(16) | 否 | `idle` | 设备状态 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |

### 4.7 `core_collectiontask` 采集任务

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 采集任务 ID |
| `name` | VARCHAR(255) | 否 | 无 | 任务名 |
| `project_id` | BIGINT FK | 是 | `None` | 所属项目 |
| `collector_id` | INTEGER FK | 是 | `None` | 采集员账号 |
| `device_id` | BIGINT FK | 是 | `None` | 绑定设备 |
| `remote_teleop` | BOOLEAN | 否 | `False` | 是否启用远程遥操作 |
| `target_count` | INTEGER | 否 | `1` | 目标采集条数 |
| `avg_duration` | INTEGER | 否 | `60` | 平均时长（秒） |
| `note` | TEXT | 否 | `""` | 任务备注 |
| `initial_scene` | VARCHAR(255) | 否 | `""` | 初始场景 |
| `status` | VARCHAR(16) | 否 | `pending` | 任务状态 |
| `collected_count` | INTEGER | 否 | `0` | 已采集条数 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |
| `updated_at` | DATETIME | 否 | `auto_now` | 更新时间 |

### 4.8 `core_taskstep` 采集步骤

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 步骤 ID |
| `task_id` | BIGINT FK | 否 | 无 | 所属采集任务 |
| `order` | INTEGER | 否 | `0` | 步骤序号 |
| `action` | VARCHAR(128) | 否 | 无 | 采集动作 |
| `object_name` | VARCHAR(128) | 否 | `""` | 操作物体 |
| `target_name` | VARCHAR(128) | 否 | `""` | 操作目标 |
| `note` | VARCHAR(255) | 否 | `""` | 备注 |

`object_name`、`target_name`、`action` 均为自由文本，不引用 `core_labelvocab`。

### 4.9 `core_collectiondatacheck` 采集数据检查

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 检查记录 ID |
| `task_id` | BIGINT FK | 否 | 无 | 采集任务 |
| `data_file_id` | BIGINT FK | 否 | 无 | 被检查的数据文件 |
| `status` | VARCHAR(8) | 否 | 无 | `pass` / `fail` |
| `fail_reason` | TEXT | 否 | `""` | 不合格原因 |
| `checked_by` | VARCHAR(150) | 否 | `""` | 检查人名称 |
| `checked_at` | DATETIME | 否 | `auto_now` | 检查时间 |

唯一约束：`(task_id, data_file_id)`。

### 4.10 `core_labeltask` 标注任务

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 标注任务 ID |
| `name` | VARCHAR(255) | 否 | 无 | 任务名 |
| `project_id` | BIGINT FK | 是 | `None` | 所属项目 |
| `collect_task_id` | BIGINT FK | 是 | `None` | 来源采集任务 |
| `labeler_id` | INTEGER FK | 是 | `None` | 标注员账号 |
| `reviewer_id` | INTEGER FK | 是 | `None` | 审核员账号 |
| `status` | VARCHAR(16) | 否 | `pending` | 任务状态 |
| `done_count` | INTEGER | 否 | `0` | 已完成标注数 |
| `total_count` | INTEGER | 否 | `0` | 标注总数 |
| `tags` | TEXT/JSON | 否 | `[]` | 任务标签，JSON 数组 |
| `data_files` | 多对多 | — | — | 通过 `core_labeltask_data_files` 关联 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |
| `updated_at` | DATETIME | 否 | `auto_now` | 更新时间 |

### 4.11 `core_labeltask_data_files` 任务数据关联

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 关联记录 ID |
| `labeltask_id` | BIGINT FK | 否 | 无 | 标注任务 |
| `datafile_id` | BIGINT FK | 否 | 无 | 数据文件 |

唯一约束：`(labeltask_id, datafile_id)`。

### 4.12 `core_annotation` 数据标注

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 标注 ID |
| `data_file_id` | BIGINT FK | 否 | 无 | 被标注的数据文件 |
| `episode_index` | INTEGER | 是 | `None` | Episode 序号 |
| `task_text` | TEXT | 否 | `""` | 任务描述 |
| `quality` | VARCHAR(16) | 否 | `""` | `valid` / `invalid` / `error` / 空字符串 |
| `keyframes` | TEXT/JSON | 否 | `[]` | 关键帧标记，JSON 数组 |
| `segments` | TEXT/JSON | 否 | `[]` | 阶段分段，JSON 数组 |
| `init_scene_text` | TEXT | 否 | `""` | 初始场景描述 |
| `annotator` | VARCHAR(150) | 否 | `""` | 标注人名称 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |
| `updated_at` | DATETIME | 否 | `auto_now` | 更新时间 |

唯一约束：`(data_file_id, episode_index)`。SQLite 中 `NULL` 互不相等，因此 `episode_index IS NULL` 允许多行。

当前 `keyframes` 元素形态示例：

```json
{ "frame": 100, "timestamp": 3.33, "note": "抓取起点" }
```

当前 `segments` 元素形态示例：

```json
{
  "start_frame": 0,
  "end_frame": 237,
  "skill": "Pick",
  "action_text": "抓钥匙"
}
```

### 4.13 `core_taskdatacheck` 任务数据质检

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 质检记录 ID |
| `task_id` | BIGINT FK | 否 | 无 | 标注任务 |
| `data_file_id` | BIGINT FK | 否 | 无 | 被检数据文件 |
| `status` | VARCHAR(8) | 否 | 无 | `pass` / `fail` |
| `checked_by` | VARCHAR(150) | 否 | `""` | 质检员名称 |
| `checked_at` | DATETIME | 否 | `auto_now` | 检查时间 |

唯一约束：`(task_id, data_file_id)`。

### 4.14 `core_labelvocab` 标注字典

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 词条 ID |
| `category` | VARCHAR(16) | 否 | 无 | `skill` / `object` / `target` / `note` |
| `value` | VARCHAR(128) | 否 | 无 | 中文名称 |
| `name_en` | VARCHAR(128) | 否 | `""` | 英文名 |
| `description` | TEXT | 否 | `""` | 描述 |
| `color` | VARCHAR(16) | 否 | `""` | 展示颜色 |
| `created_by` | VARCHAR(150) | 否 | `""` | 创建人 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |

唯一约束：`(category, value)`。当前 17 条记录的 `category` 均为 `skill`。

### 4.15 `core_eventlog` 事件日志

| 字段 | 类型 | 空 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | INTEGER PK | 否 | 自动 | 日志 ID |
| `event_type` | VARCHAR(32) | 否 | `system` | `echo` / `broadcast` / `system` |
| `message` | TEXT | 否 | 无 | 消息内容 |
| `created_at` | DATETIME | 否 | `auto_now_add` | 创建时间 |

---

## 5. 枚举取值

这些取值来自 Django 模型的 `choices`，数据库层没有对应的 `CHECK` 约束，直接写库可能写入其他字符串。

| 表.字段 | 允许值 | 当前实际值 |
| --- | --- | --- |
| `core_datafile.file_type` | `mcap` MCAP文件；`lerobot` LeRobot文件夹 | `mcap`、`lerobot` |
| `core_uploadrecord.upload_type` | `mcap`；`lerobot` | `mcap`、`lerobot` |
| `core_uploadrecord.status` | `success` 成功；`failed` 失败 | `success`、`failed` |
| `core_annotation.quality` | `valid` 有效；`invalid` 无效；`error` 错误；另允许空字符串 | `valid`、`""` |
| `core_collectiontask.status` | `pending`、`working`、`to_check`、`check_failed`、`check_passed`、`submitted` | `pending`、`working`、`check_passed` |
| `core_labeltask.status` | 同上 | `check_failed` |
| `core_collectiondatacheck.status` | `pass` 合格；`fail` 不合格 | `pass` |
| `core_taskdatacheck.status` | `pass` 合格；`fail` 不合格 | `fail` |
| `core_userprofile.role` | `admin` 管理员；`guest` 访客；`collector` 采集员；`labeler` 标注员；`reviewer` 审核员；`manager` 项目经理 | 6 种均存在 |
| `core_labelvocab.category` | `skill` 技能；`object` 对象；`target` 目标；`note` 备注词 | `skill` |
| `core_robotdevice.status` | 模型未定义 `choices`，默认 `idle` | `idle` |
| `core_eventlog.event_type` | `echo`；`broadcast`；`system` | `echo`、`broadcast` |

---

## 6. 约束与索引

### 6.1 数据库级约束

| 类型 | 对象 | 规则 |
| --- | --- | --- |
| 主键 | 各业务表 | `id` 自增主键 |
| 唯一 | `core_project` | `name` |
| 唯一 | `core_robotdevice` | `name` |
| 唯一 | `core_annotation` | `(data_file_id, episode_index)` |
| 唯一 | `core_collectiondatacheck` | `(task_id, data_file_id)` |
| 唯一 | `core_labeltask_data_files` | `(labeltask_id, datafile_id)` |
| 唯一 | `core_labelvocab` | `(category, value)` |
| 唯一 | `core_taskdatacheck` | `(task_id, data_file_id)` |
| 唯一 | `core_userprofile` | `user_id` |
| 唯一 | `core_userprofile_projects` | `(userprofile_id, project_id)` |
| 检查 | `core_annotation` | `JSON_VALID(keyframes)` 或 `NULL` |
| 检查 | `core_annotation` | `JSON_VALID(segments)` 或 `NULL` |
| 检查 | `core_labeltask` | `JSON_VALID(tags)` 或 `NULL` |
| 外键 | 业务外键列 | `NO ACTION DEFERRABLE INITIALLY DEFERRED` |

`storage_path` 没有唯一约束，重复路径需要由业务代码避免。

### 6.2 唯一索引名称

| 表 | 唯一索引 |
| --- | --- |
| `core_annotation` | `core_annotation_data_file_id_episode_index_526d67bc_uniq` |
| `core_collectiondatacheck` | `core_collectiondatacheck_task_id_data_file_id_874f5fb6_uniq` |
| `core_labeltask_data_files` | `core_labeltask_data_files_labeltask_id_datafile_id_9c388366_uniq` |
| `core_labelvocab` | `core_labelvocab_category_value_80b29522_uniq` |
| `core_taskdatacheck` | `core_taskdatacheck_task_id_data_file_id_68d0793a_uniq` |
| `core_userprofile_projects` | `core_userprofile_projects_userprofile_id_project_id_6f1694e9_uniq` |
| `auth_group_permissions` | `auth_group_permissions_group_id_permission_id_0cd325b0_uniq` |
| `auth_permission` | `auth_permission_content_type_id_codename_01ab375a_uniq` |
| `auth_user_groups` | `auth_user_groups_user_id_group_id_94350c0c_uniq` |
| `auth_user_user_permissions` | `auth_user_user_permissions_user_id_permission_id_14a6b632_uniq` |
| `django_content_type` | `django_content_type_app_label_model_76bd3d3b_uniq` |

`core_project.name`、`core_robotdevice.name`、用户名字段等唯一性由建表时的 `UNIQUE` 约束实现。

### 6.3 普通索引

Django 已为外键列自动创建普通索引，便于关联查询：

| 表 | 被索引列 |
| --- | --- |
| `core_annotation` | `data_file_id` |
| `core_collectiondatacheck` | `task_id`、`data_file_id` |
| `core_collectiontask` | `collector_id`、`device_id`、`project_id` |
| `core_datafile` | `collect_task_id`、`project_id` |
| `core_labeltask` | `collect_task_id`、`labeler_id`、`project_id`、`reviewer_id` |
| `core_labeltask_data_files` | `labeltask_id`、`datafile_id` |
| `core_taskdatacheck` | `task_id`、`data_file_id` |
| `core_taskstep` | `task_id` |
| `core_uploadrecord` | `data_file_id`、`project_id` |
| `core_userprofile_projects` | `userprofile_id`、`project_id` |
| `django_session` | `expire_date` |
| `django_admin_log` | `content_type_id`、`user_id` |
| `auth_*` 关联表 | 各自外键列 |

其中复合唯一索引同时覆盖第一列，因此无需重复创建第一列的普通索引。

---

## 7. Django 框架表

| 表 | 主要字段 | 约束与说明 |
| --- | --- | --- |
| `auth_user` | `id`、`password`、`last_login`、`is_superuser`、`username`、`last_name`、`email`、`is_staff`、`is_active`、`date_joined`、`first_name` | `username` 唯一；Django 账号 |
| `auth_group` | `id`、`name` | `name` 唯一 |
| `auth_permission` | `id`、`content_type_id`、`codename`、`name` | `(content_type_id, codename)` 唯一 |
| `auth_user_groups` | `id`、`user_id`、`group_id` | `(user_id, group_id)` 唯一 |
| `auth_user_user_permissions` | `id`、`user_id`、`permission_id` | `(user_id, permission_id)` 唯一 |
| `auth_group_permissions` | `id`、`group_id`、`permission_id` | `(group_id, permission_id)` 唯一 |
| `django_content_type` | `id`、`app_label`、`model` | `(app_label, model)` 唯一 |
| `django_admin_log` | `id`、`action_time`、`object_id`、`object_repr`、`action_flag`、`change_message`、`content_type_id`、`user_id` | `action_flag >= 0` |
| `django_session` | `session_key`、`session_data`、`expire_date` | `session_key` 为主键；`expire_date` 有索引 |
| `django_migrations` | `id`、`app`、`name`、`applied` | 记录已执行迁移 |

---

## 8. 使用与维护注意事项

1. **外键检查**  
   独立 `sqlite3` 连接默认可能显示 `PRAGMA foreign_keys = 0`；Django 的 SQLite 后端在连接时会启用外键检查。直接编写 SQL 脚本时，应显式开启外键检查。

2. **删除行为以 ORM 为准**  
   DDL 只声明 `NO ACTION`，`CASCADE`、`SET_NULL` 由 Django 模型控制。绕过 Django 直接删除父记录时，不会自动执行这些语义。

3. **人员字段多为字符串快照**  
   `uploader`、`annotator`、`checked_by` 保存名称字符串，不是 `auth_user` 外键；账号改名后历史记录不会自动同步。

4. **标注字典是弱引用**  
   `TaskStep.action/object_name/target_name`、`LabelTask.tags`、`Annotation.segments` 以文本存储词条，不通过外键绑定 `core_labelvocab`。

5. **JSON 字段需在应用层校验结构**  
   数据库只保证 JSON 语法有效，不保证数组元素包含固定字段。

6. **媒体文件与数据库分离**  
   `core_datafile.storage_path` 指向 `media/` 下的文件；删除数据库记录不等于删除物理文件。

7. **表数量变化**  
   新增迁移或 Django 版本升级后，请重新核对本文件与 `db.sqlite3`、`core/models.py`，并同步更新文档。
