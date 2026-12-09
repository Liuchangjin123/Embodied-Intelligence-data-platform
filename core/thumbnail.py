"""从数据文件的视频中截取一帧作为封面图（JPEG）。"""
import io
import random
from pathlib import Path

import av

from .mcap_video import VIDEO_SCHEMA_NAMES, extract_channel_video
from .preview_utils import read_lerobot_meta


def _frame_to_jpeg(frame, max_width=480):
    """将视频帧缩放并编码为 JPEG 字节（PyAV MJPEG 编码，无额外依赖）。"""
    width = frame.width
    height = frame.height
    if width > max_width:
        height = int(height * max_width / width)
        width = max_width
    if width % 2:
        width -= 1
    if height % 2:
        height -= 1
    frame = frame.reformat(width=width, height=height, format="yuvj420p")

    codec = av.CodecContext.create("mjpeg", "w")
    codec.width = width
    codec.height = height
    codec.pix_fmt = "yuvj420p"
    packets = codec.encode(frame)
    if not packets:
        return None
    return bytes(packets[0])


def _video_duration_s(container):
    """读取视频时长（秒），失败返回 0。"""
    try:
        if container.duration:
            return float(container.duration * container.time_base)
    except Exception:
        pass
    return 0.0


def _cover_from_video_file(video_path, seek_seconds=1.0):
    """打开视频文件，跳到指定时间点取一帧。"""
    container = av.open(str(video_path))
    try:
        stream = container.streams.video[0]
        if seek_seconds > 0:
            container.seek(int(seek_seconds / stream.time_base), stream=stream)
        for frame in container.decode(stream):
            return _frame_to_jpeg(frame)
    finally:
        container.close()
    return None


def _random_cover_from_video_file(video_path):
    """在视频时长内随机取一帧作为封面。"""
    container = av.open(str(video_path))
    try:
        duration = _video_duration_s(container)
        seek_s = 1.0
        if duration > 1.0:
            seek_s = random.uniform(0.2, 0.9) * duration
        stream = container.streams.video[0]
        container.seek(int(seek_s / stream.time_base), stream=stream)
        for frame in container.decode(stream):
            return _frame_to_jpeg(frame)
    finally:
        container.close()
    return None


def _cover_from_annexb(annexb, video_format):
    """从 Annex-B 裸流解码取一帧。"""
    container_format = "hevc" if video_format in ("h265", "hevc") else "h264"
    container = av.open(io.BytesIO(annexb), format=container_format)
    try:
        stream = container.streams.video[0]
        for frame in container.decode(stream):
            return _frame_to_jpeg(frame)
    finally:
        container.close()
    return None


def build_random_cover(file_entries):
    """随机数据 + 随机帧生成封面（项目卡片用）。

    file_entries: [(file_type, abs_path), ...]；随机打乱后逐个尝试截取随机帧。
    """
    entries = list(file_entries)
    random.shuffle(entries)
    for file_type, abs_path in entries:
        target = Path(abs_path)
        if not target.exists():
            continue
        try:
            if file_type == "lerobot":
                meta = read_lerobot_meta(target)
                videos = [
                    target / v["path"]
                    for v in (meta or {}).get("videos", [])
                    if (target / v["path"]).exists()
                ]
                if videos:
                    jpeg = _random_cover_from_video_file(random.choice(videos))
                    if jpeg:
                        return jpeg
            else:
                from mcap.reader import make_reader

                topics = []
                with open(target, "rb") as handle:
                    reader = make_reader(handle)
                    for schema, channel, _message in reader.iter_messages():
                        if schema and schema.name in VIDEO_SCHEMA_NAMES:
                            if channel.topic not in topics:
                                topics.append(channel.topic)
                if topics:
                    extracted = extract_channel_video(target, random.choice(topics))
                    if extracted:
                        annexb, _fps, video_format = extracted
                        jpeg = _cover_from_annexb(annexb, video_format or "h264")
                        if jpeg:
                            return jpeg
        except Exception:
            continue
    return None


def build_task_cover(file_entries):
    """遍历关联数据 (file_type, abs_path)，返回第一张可用封面 JPEG；无视频返回 None。"""
    for file_type, abs_path in file_entries:
        target = Path(abs_path)
        if not target.exists():
            continue
        try:
            if file_type == "lerobot":
                meta = read_lerobot_meta(target)
                for video in (meta or {}).get("videos", []):
                    video_path = target / video["path"]
                    if video_path.exists():
                        jpeg = _cover_from_video_file(video_path)
                        if jpeg:
                            return jpeg
            else:
                from mcap.reader import make_reader

                topics = []
                with open(target, "rb") as handle:
                    reader = make_reader(handle)
                    for schema, channel, _message in reader.iter_messages():
                        if schema and schema.name in VIDEO_SCHEMA_NAMES:
                            if channel.topic not in topics:
                                topics.append(channel.topic)
                for topic in topics[:1]:
                    extracted = extract_channel_video(target, topic)
                    if extracted:
                        annexb, _fps, video_format = extracted
                        jpeg = _cover_from_annexb(annexb, video_format or "h264")
                        if jpeg:
                            return jpeg
        except Exception:
            continue
    return None
