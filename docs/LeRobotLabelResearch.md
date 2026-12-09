# LeRobot 数据标注实践调研 —— 行业格式与 lerobot_data_label 深入分析

> 版本：v1.0 ｜ 日期：2026-11-18 ｜ 目的：评估本平台标注方案合理性，回答「标注产物 JSON 文件」问题

---

## 1. 调研问题

1. 行业如何标注 LeRobot 文件？标注后产物是什么？
2. `PredyDaddy/lerobot_data_label` 仓库如何实现？
3. 本平台当前标注方案是否合理？（用户指出：**标注后应产生 JSON 文件，当前没有看到**）

---

## 2. lerobot_data_label 仓库深入分析

> 仓库：`github.com/PredyDaddy/lerobot_data_label`（LeRobot 数据集可视化与标注平台，Flask 实现，兼容 LeRobot v2.1）

### 2.1 功能定位
集**可视化 + 标注 + 清洗**于一体的桌面标注工具：

| 模块 | 能力 |
| --- | --- |
| 可视化 | 多视角视频同步播放、Dygraphs 交互时序图、Episode 浏览 |
| **技能分段标注** | 时间轴拖拽分段、技能标签管理、撤销/重做、数据校验 |
| 静止帧检测 | 帧差法自动识别静止帧、多视角融合、五层同步删除 |
| 数据集管理 | Episode 删除/重编号、备份、**按技能分割数据集** |

### 2.2 标注流程
1. 打开 LeRobot v2.1 数据集（`meta/ + data/*.parquet + videos/*.mp4`）
2. 浏览器进入 `/annotate/{episode_id}`
3. **时间轴拖拽**划分动作区间 → 每段指定**技能标签**（Pick/Place/Move/Rotate/Push/Pull/Grasp/Release，可自定义）与**动作文字**
4. 填写**任务名**、**初始场景描述**
5. 保存（支持切换自动保存、撤销/重做、历史记录）

### 2.3 标注产物 —— JSON 文件（正是用户所指）
标注持久化由 `core/annotation_store.py` 负责，**输出 JSON / JSONL 文件**（默认 JSONL 追加模式，原子写入+完整性校验）：

```json
{
  "episode_id": 0,
  "task_name": "抓取物体",
  "init_scene_text": "桌面有一个杯子",
  "label_info": {
    "action_config": [
      {
        "start_frame": 0,
        "end_frame": 100,
        "skill": "Pick",
        "action_text": "接近并抓取杯子"
      }
    ]
  }
}
```

**字段对照**：

| 字段 | 含义 | 对应本平台 |
| --- | --- | --- |
| `episode_id` | episode 编号 | Annotation.episode_index ✓ |
| `task_name` | 任务名称 | task_text（子任务行）~ |
| `init_scene_text` | 初始场景描述 | 采集任务 initial_scene（不在标注端）△ |
| `action_config[].start_frame / end_frame` | 分段起止帧 | segments[].start_frame/end_frame ✓ |
| `action_config[].skill` | 技能标签 | segments[].action ✓（词表已对齐） |
| `action_config[].action_text` | 每段动作文字 | **缺**（我们分段无独立描述文字）✗ |

---

## 3. 行业主流标注产物形态（三种）

### 形态 A：独立 JSON/JSONL 文件（工具侧）
- **lerobot_data_label**：如上 `label_info.action_config` 结构，JSON/JSONL 落盘
- 优点：标注与数据解耦、便于流水线消费、版本管理

### 形态 B：写回 LeRobot 格式（官方路线）
- **huggingface/lerobot-annotate**（官方 Web UI）：标注 subtask segments + 高层对话，导出：
  - `meta/subtasks.parquet`（唯一子任务表）
  - `meta/tasks_high_level.parquet`（高层提示/响应）
  - 更新 `data/chunk-*/file-*.parquet` 增加 `subtask_index`、`task_index_high_level` 列
- **LeRobot v0.6.0 `lerobot-annotate` CLI**：VLM 自动标注（子任务/计划/记忆/修正/语音/每相机 VQA），同格式输出
- 优点：**训练直接消费**（官方 dataloader 原生支持），是 LeRobot 生态的"一等公民"格式

### 形态 C：扩展 meta/info.json（数据集侧）
- **AgiBot World 2026**（LeRobot v2.1 目录结构）在 `meta/info.json` 增加标注层：
  - `instruction_segments`：步级指令段 `{instruction, start_frame_index, end_frame_index, success_frame_index}`
  - `key_frame`：关键帧（single 单帧 / dual 区间），含 bbox、物体注释等 frame_detail
- 启元开源数据同为 `instruction_segments` 扩展（含 `success_frame_index` 成功帧）
- 优点：标注随数据集单文件分发

### 行业标注维度共识
**分段（区间+指令/技能+文字）+ 关键帧 + 任务名 + 场景描述**——与 lerobot_data_label、AgiBot、本平台高度一致；进阶维度：成功帧（success_frame_index）、2D/3D 框、可供性。

---

## 4. 当前平台标注方案评估

### 4.1 合理性结论：**核心维度合理，产物形态需要补齐**

| 评估项 | 现状 | 行业对标 | 结论 |
| --- | --- | --- | --- |
| 分段标注（起止帧+动作标签） | segments ✓ | action_config / instruction_segments | ✅ 合理 |
| 动作词表（可创建入库） | LabelVocab ✓ | skill 标签管理 | ✅ 合理（同构） |
| 关键帧 | keyframes ✓ | key_frame 层 | ✅ 合理 |
| 任务描述（多子任务） | task_text 多行 ✓ | task_name / instruction | ✅ 合理 |
| 每段动作文字描述 | —— | action_text | ⚠️ 缺（建议补） |
| 成功帧标记 | —— | success_frame_index | ⚠️ 可选（P1） |
| **标注产物** | **仅存数据库** | **JSON 文件 / 写回 parquet** | ❌ **缺 JSON 落盘/导出** |
| 标注可视化回放 | 预览页只读卡片 ✓ | 可视化工具 | ✅ 合理 |

### 4.2 关于「没有看到 JSON 文件」
**这是当前实现的预期行为，但与行业惯例不符**：
- 本平台标注存储在**数据库**（`Annotation` 表的 `task_text/keyframes/segments` JSON 字段），服务端统一管理（利于多人协作、质检、任务管理）
- 行业工具（如 lerobot_data_label）**落盘 JSON 文件**——数据集目录内自带标注，便于训练管线直接读取、git 管理
- 两种形态各有优势，**最佳实践是"数据库为主 + 导出 JSON 文件"**：协作管理用数据库，训练消费/交付用 JSON 文件

---

## 5. 改进建议

### P0（立即建议）：标注导出 JSON 文件
在标注任务详情页/数据列表增加**「导出标注」**：
1. **单数据导出**：生成与 lerobot_data_label 兼容的 JSON：

```json
{
  "episode_id": 0,
  "data_file": "episode_1",
  "task_name": "捡起桌上的笔",
  "subtasks": ["捡起桌上的笔", "放进笔筒"],
  "key_frames": [{ "frame": 120, "timestamp": 4.0, "note": "抓取瞬间" }],
  "label_info": {
    "action_config": [
      { "start_frame": 100, "end_frame": 180, "skill": "抓取", "action_text": "" }
    ]
  }
}
```

2. **任务级批量导出**：打包 zip（每数据一个 JSON），或单个 JSONL（对齐 annotation_store 的 jsonl 模式）
3. 可选：导出到数据集目录（`media/uploads/.../annotations/`），随数据一并下载

### P1：字段补全
- `segments[]` 增加 `action_text`（每段动作文字，标注面板分段行内可填）
- 关键帧支持 `success_frame_index`（成功帧语义）

### P2：训练格式直通
- 导出 LeRobot 官方 `meta/subtasks.parquet` + data parquet `subtask_index` 列（`lerobot-annotate` 兼容），训练零改造

---

## 6. 参考资料

1. PredyDaddy/lerobot_data_label —— README 与 API 结构分析（annotation_store.py JSON/JSONL 输出、action_config 格式）
2. huggingface/lerobot-annotate —— 官方标注 UI（subtasks.parquet / tasks_high_level.parquet 导出）
3. LeRobot v0.5.0 / v0.6.0 发布说明（Annotation Studio、lerobot-annotate CLI、VLM 自动标注）
4. AgiBot World 2026 —— meta/info.json 标注层（instruction_segments / key_frame / success_frame_index）
5. 启元 1500 小时开源家务数据 —— instruction_segments 字段实测
6. RoboInter-Data —— 中间表示标注（time_clip 子任务区间、contact_points、affordance）
7. Dexforce EmbodiChain —— Task and segment language 规范

---

*结论：本平台标注维度设计与行业一致且合理；主要差距是标注产物未落盘 JSON 文件，建议按 P0 补齐「导出标注 JSON」能力。*
