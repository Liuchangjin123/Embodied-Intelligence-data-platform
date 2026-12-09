"""数据预览解析工具（参考 lerobot-studio 的预览形态）。

LeRobot 数据集：
- meta/info.json 提供数据集元信息与特征定义
- meta/episodes.jsonl（V2.x）或 meta/episodes/（V3）提供 episode 元信息
- data/ 下 parquet 提供 state / action / timestamp 时间序列（pyarrow 解析）
- videos/ 下 mp4 提供多视角视频

MCAP 文件：
- 轻量遍历记录结构：Header / Schema / Channel / Message / Chunk 统计，
  提取通道列表、消息计数与时间范围（不解析消息体编码）。
"""
import json
import struct
from pathlib import Path

import pyarrow.compute as pc
import pyarrow.parquet as pq
from mcap.reader import make_reader

MCAP_MAGIC = b"\x89MCAP0\r\n"

MCAP_OP_NAMES = {
    0x01: "Header",
    0x02: "Footer",
    0x03: "Schema",
    0x04: "Channel",
    0x05: "Message",
    0x06: "Chunk",
    0x07: "MessageIndex",
    0x08: "ChunkIndex",
    0x09: "Attachment",
    0x0A: "AttachmentIndex",
    0x0B: "Statistics",
    0x0C: "Metadata",
    0x0D: "MetadataIndex",
    0x0E: "SummaryOffset",
    0x0F: "DataEnd",
}


# ---------- LeRobot ----------


def _lerobot_root(base_dir):
    """定位数据集根目录（含 meta/info.json 的目录）。"""
    base = Path(base_dir)
    if (base / "meta" / "info.json").exists():
        return base
    for child in sorted(base.iterdir()) if base.is_dir() else []:
        if child.is_dir() and (child / "meta" / "info.json").exists():
            return child
    return None


def _lerobot_video_clips(row, video_path_template):
    """从 V3 episodes 行解析视频片段映射（聚合视频按时间戳定位 episode）。"""
    clips = []
    for key, value in row.items():
        if not key.startswith("videos/") or not key.endswith("/chunk_index"):
            continue
        camera = key.split("/")[1]
        chunk_index = value
        file_index = row.get(f"videos/{camera}/file_index")
        from_ts = row.get(f"videos/{camera}/from_timestamp")
        to_ts = row.get(f"videos/{camera}/to_timestamp")
        if chunk_index is None or file_index is None:
            continue
        path = video_path_template.format(
            video_key=camera,
            chunk_index=int(chunk_index),
            file_index=int(file_index),
        )
        clips.append(
            {
                "camera": camera,
                "path": path,
                "from_timestamp": float(from_ts) if from_ts is not None else 0.0,
                "to_timestamp": float(to_ts) if to_ts is not None else None,
            }
        )
    return clips


def read_lerobot_meta(base_dir):
    """读取 LeRobot 数据集元信息、episode 列表与视频映射（兼容 V2.x / V3）。"""
    root = _lerobot_root(base_dir)
    if root is None:
        return None

    with open(root / "meta" / "info.json", encoding="utf-8") as handle:
        info = json.load(handle)

    video_path_template = info.get(
        "video_path", "videos/{video_key}/chunk-{chunk_index:03d}/file-{file_index:03d}.mp4"
    )

    episodes = []
    episodes_jsonl = root / "meta" / "episodes.jsonl"
    if episodes_jsonl.exists():
        # V2.x：episodes.jsonl + 逐 episode 视频文件
        with open(episodes_jsonl, encoding="utf-8") as handle:
            for line in handle:
                line = line.strip()
                if not line:
                    continue
                item = json.loads(line)
                episodes.append(
                    {
                        "index": item.get("episode_index"),
                        "tasks": item.get("tasks") or ([item["task"]] if "task" in item else []),
                        "length": item.get("length"),
                        "videos": [],
                    }
                )
    else:
        episodes_dir = root / "meta" / "episodes"
        if episodes_dir.is_dir():
            for parquet_path in sorted(episodes_dir.rglob("*.parquet")):
                table = pq.read_table(parquet_path)
                for row in table.to_pylist():
                    tasks = row.get("tasks") or row.get("task") or []
                    if isinstance(tasks, str):
                        tasks = [tasks]
                    episodes.append(
                        {
                            "index": row.get("episode_index"),
                            "tasks": tasks,
                            "length": row.get("length") or row.get("num_frames"),
                            "videos": _lerobot_video_clips(row, video_path_template),
                        }
                    )

    # V2.x：videos/<chunk>/<camera>/episode_NNNNNN.mp4 与 episode 直接对应
    videos_dir = root / "videos"
    if videos_dir.is_dir():
        for video_path in sorted(videos_dir.rglob("*.mp4")):
            rel = video_path.relative_to(root).as_posix()
            parts = rel.split("/")
            camera = ""
            episode_index = None
            for part in parts:
                if part.startswith("observation.images"):
                    camera = part
                if part.startswith("episode_"):
                    suffix = part[len("episode_"):].split(".")[0]
                    if suffix.isdigit():
                        episode_index = int(suffix)
            if episode_index is not None:
                for episode in episodes:
                    if episode["index"] == episode_index:
                        episode["videos"].append(
                            {
                                "camera": camera or video_path.stem,
                                "path": rel,
                                "from_timestamp": 0.0,
                                "to_timestamp": None,
                            }
                        )

    all_videos = []
    seen_paths = set()
    for episode in episodes:
        for clip in episode.get("videos", []):
            if clip["path"] not in seen_paths:
                seen_paths.add(clip["path"])
                all_videos.append(
                    {
                        "camera": clip["camera"],
                        "path": clip["path"],
                        "url": None,  # 由接口层拼接
                    }
                )

    features = {}
    for name, spec in (info.get("features") or {}).items():
        features[name] = {
            "dtype": spec.get("dtype"),
            "shape": spec.get("shape"),
        }

    return {
        "format": "lerobot",
        "codebase_version": info.get("codebase_version"),
        "robot_type": info.get("robot_type"),
        "fps": info.get("fps"),
        "total_episodes": info.get("total_episodes"),
        "total_frames": info.get("total_frames"),
        "features": features,
        "episodes": episodes,
        "videos": all_videos,
        "root_name": root.name,
    }


def read_lerobot_episode(base_dir, episode_index):
    """读取指定 episode 的时间序列（timestamps / state / action）。"""
    root = _lerobot_root(base_dir)
    if root is None:
        return None

    parquet_path = None
    for candidate in sorted((root / "data").rglob("*.parquet")):
        if f"episode_{episode_index:06d}" in candidate.name:
            parquet_path = candidate
            break
    if parquet_path is None:
        # V3 聚合文件：读取后按 episode_index 过滤
        for candidate in sorted((root / "data").rglob("*.parquet")):
            table = pq.read_table(candidate)
            if "episode_index" in table.column_names:
                mask = pc.equal(table.column("episode_index"), episode_index)
                filtered = table.filter(mask)
                if filtered.num_rows > 0:
                    return _extract_series(filtered, episode_index)
        return None

    table = pq.read_table(parquet_path)
    return _extract_series(table, episode_index)


def _extract_series(table, episode_index):
    columns = set(table.column_names)

    timestamps = None
    for key in ("timestamp", "timestamps"):
        if key in columns:
            timestamps = table.column(key).to_pylist()
            break

    def series_of(candidates):
        for key in candidates:
            if key in columns:
                values = table.column(key).to_pylist()
                if values and isinstance(values[0], (list, tuple)):
                    # 向量列 → 按维度转置
                    dim = len(values[0])
                    return [[float(row[i]) for row in values] for i in range(dim)]
                return [[float(v) for v in values]]
        return []

    state = series_of(("observation.state", "state", "observation.states"))
    action = series_of(("action", "actions"))

    return {
        "episode_index": episode_index,
        "num_frames": table.num_rows,
        "timestamps": timestamps,
        "state": state,
        "action": action,
    }


# ---------- MCAP ----------


def _read_string(data, offset):
    length = struct.unpack_from("<I", data, offset)[0]
    offset += 4
    return data[offset : offset + length].decode("utf-8", errors="replace"), offset + length


def read_mcap_meta(path):
    """完整解析 MCAP 文件（官方 mcap 库，支持 zstd/lz4 压缩 Chunk）。

    返回通道列表（含消息计数与消息时间点，用于时间线预览）、Schema、时间范围。
    """
    path = Path(path)

    # 手写解析文件头 Header（profile / library）
    with open(path, "rb") as handle:
        head = handle.read(256)
    if len(head) < 62 or head[:8] != MCAP_MAGIC:
        return None
    header_info = {}
    if head[8] == 0x01:
        cursor = 17
        try:
            profile, cursor = _read_string(head, cursor)
            library, _cursor = _read_string(head, cursor)
            header_info = {"profile": profile, "library": library}
        except (struct.error, IndexError):
            header_info = {}

    schemas = {}
    channels = {}
    counts = {}
    times = {}
    log_time_min = None
    log_time_max = None

    with open(path, "rb") as handle:
        reader = make_reader(handle)

        summary = reader.get_summary()
        if summary is not None:
            for sid, schema in summary.schemas.items():
                schemas[sid] = {"name": schema.name, "encoding": schema.encoding}
            for cid, channel in summary.channels.items():
                channels[cid] = {
                    "id": cid,
                    "schema_id": channel.schema_id,
                    "topic": channel.topic,
                    "message_encoding": channel.message_encoding,
                }
            stats = summary.statistics
            if stats is not None:
                log_time_min = stats.message_start_time or None
                log_time_max = stats.message_end_time or None

        # 遍历全部消息（自动解压 Chunk），统计计数并收集时间点
        for schema, channel, message in reader.iter_messages():
            cid = channel.id
            channels.setdefault(
                cid,
                {
                    "id": cid,
                    "schema_id": channel.schema_id,
                    "topic": channel.topic,
                    "message_encoding": channel.message_encoding,
                },
            )
            if schema is not None:
                schemas.setdefault(
                    channel.schema_id,
                    {"name": schema.name, "encoding": schema.encoding},
                )
            counts[cid] = counts.get(cid, 0) + 1

            log_time = message.log_time
            bucket = times.setdefault(cid, [])
            if len(bucket) < 5000:
                bucket.append(log_time)
            if log_time_min is None or log_time < log_time_min:
                log_time_min = log_time
            if log_time_max is None or log_time > log_time_max:
                log_time_max = log_time

    channel_list = []
    for cid, info in sorted(channels.items()):
        schema = schemas.get(info["schema_id"], {})
        raw_times = times.get(cid, [])
        step = max(1, len(raw_times) // 600)
        sampled = []
        if log_time_min is not None:
            sampled = [
                round((t - log_time_min) / 1e9, 4) for t in raw_times[::step]
            ]
        channel_list.append(
            {
                **info,
                "schema_name": schema.get("name"),
                "schema_encoding": schema.get("encoding"),
                "message_count": counts.get(cid, 0),
                "times": sampled,
            }
        )

    duration_s = None
    if log_time_min is not None and log_time_max is not None:
        duration_s = (log_time_max - log_time_min) / 1e9

    return {
        "format": "mcap",
        "profile": header_info.get("profile", ""),
        "library": header_info.get("library", ""),
        "message_total": sum(counts.values()),
        "schemas": [
            {"id": sid, **info} for sid, info in sorted(schemas.items())
        ],
        "channels": channel_list,
        "time_range": {
            "start_ns": log_time_min,
            "end_ns": log_time_max,
            "duration_s": duration_s,
        },
    }
