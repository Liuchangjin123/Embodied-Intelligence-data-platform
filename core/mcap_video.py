"""从 MCAP 的 foxglove.CompressedVideo 通道提取视频帧并封装为 mp4。

foxglove.CompressedVideo（protobuf）字段：
  1: timestamp (message)
  2: frame_id (string)
  3: format (string, "h264" / "h265")
  4: data (bytes, Annex-B 压缩视频帧)

浏览器 <video> 无法直接播放 Annex-B 裸流，因此用 PyAV 将帧流无转码封装（remux）为 mp4。
"""
import io
from fractions import Fraction

import av
from mcap.reader import make_reader

VIDEO_SCHEMA_NAMES = {
    "foxglove.CompressedVideo",
    "foxglove_msgs/CompressedVideo",
}


def _read_varint(buf, index):
    result = 0
    shift = 0
    while index < len(buf):
        byte = buf[index]
        index += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return result, index
        shift += 7
    return result, index


def _parse_protobuf_fields(buf):
    """轻量解析 protobuf wire format，返回 [(field_no, wire_type, value)]。"""
    fields = []
    index = 0
    size = len(buf)
    while index < size:
        try:
            key, index = _read_varint(buf, index)
            field_no, wire = key >> 3, key & 0x07
            if wire == 0:
                value, index = _read_varint(buf, index)
            elif wire == 2:
                length, index = _read_varint(buf, index)
                value = buf[index : index + length]
                index += length
            elif wire == 5:
                value = buf[index : index + 4]
                index += 4
            elif wire == 1:
                value = buf[index : index + 8]
                index += 8
            else:
                break
            fields.append((field_no, wire, value))
        except (ValueError, IndexError):
            break
    return fields


def _extract_frame(payload):
    """从 CompressedVideo 消息中提取 (format, frame_bytes)。

    不依赖字段编号（不同工具链的字段布局可能不同），按内容识别：
    - 值为 h264/h265/hevc 的短字段为编码格式
    - 最大的字节字段为视频帧数据
    """
    video_format = ""
    frame = b""
    best_len = 0
    for _field_no, wire, value in _parse_protobuf_fields(payload):
        if wire != 2 or not value:
            continue
        if value in (b"h264", b"h265", b"hevc", b"H264", b"H265"):
            video_format = value.decode("ascii", errors="replace").lower()
            continue
        if len(value) > best_len:
            best_len = len(value)
            frame = value
    return video_format, frame


def extract_channel_video(path, topic):
    """提取指定通道的视频帧流。

    返回 (annexb_bytes, fps, video_format)；通道不存在或无帧时返回 None。
    """
    frames = []
    times = []
    video_format = ""

    with open(path, "rb") as handle:
        reader = make_reader(handle)
        for _schema, channel, message in reader.iter_messages():
            if channel.topic != topic:
                continue
            fmt, frame = _extract_frame(message.data)
            if not frame:
                continue
            if fmt and not video_format:
                video_format = fmt
            frames.append(frame)
            times.append(message.log_time)

    if not frames:
        return None

    fps = 30.0
    if len(times) >= 2 and times[-1] > times[0]:
        fps = (len(times) - 1) / ((times[-1] - times[0]) / 1e9)
        fps = max(1.0, min(fps, 120.0))

    annexb = b"".join(frames)
    return annexb, fps, video_format


def remux_annexb_to_mp4(annexb, fps, video_format):
    """将 Annex-B 裸流无转码封装为 mp4 字节串。

    H.264/H.265 裸流不含时间戳，逐帧手动分配 PTS/DTS，
    否则 mp4 时间线无效、播放器停留在第一帧。
    """
    container_format = "hevc" if video_format in ("h265", "hevc") else "h264"
    rate = max(1, int(round(fps or 30)))

    inp = av.open(io.BytesIO(annexb), format=container_format)
    try:
        in_stream = inp.streams.video[0]

        out_buffer = io.BytesIO()
        out = av.open(out_buffer, mode="w", format="mp4")
        try:
            if hasattr(out, "add_stream_from_template"):
                out_stream = out.add_stream_from_template(in_stream)
            else:
                out_stream = out.add_stream(
                    in_stream.codec_context.name, rate=rate
                )
                out_stream.codec_context.extradata = in_stream.codec_context.extradata

            # 时间基 = 1/rate 秒，第 n 帧时间 = n/rate
            time_base = Fraction(1, rate)
            out_stream.time_base = time_base

            frame_index = 0
            for packet in inp.demux(in_stream):
                if packet.size == 0:
                    continue
                packet.stream = out_stream
                packet.pts = frame_index
                packet.dts = frame_index
                packet.duration = 1
                packet.time_base = time_base
                out.mux(packet)
                frame_index += 1
        finally:
            out.close()
        return out_buffer.getvalue()
    finally:
        inp.close()
