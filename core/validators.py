"""上传文件格式校验：MCAP 文件与 LeRobot 数据集文件夹。

MCAP 规范（https://mcap.dev/spec）：
- 文件以 8 字节魔数开头和结尾：0x89 'M' 'C' 'A' 'P' '0' \\r \\n
- 魔数后第一个记录为 Header（op=0x01），尾部魔数前最后一个记录为 Footer（op=0x02）
- Footer 记录固定 29 字节：op(1) + record_length(8=20) + summary_start(8) + summary_offset_start(8) + summary_crc(4)

LeRobot 数据集（Hugging Face LeRobot，兼容 V2.x / V3 目录布局）：
- meta/info.json：数据集元信息（必须为合法 JSON 且含 codebase_version、features 字段）
- data/：episode 数据（parquet 文件）
- meta/tasks.jsonl（V2.x）或 meta/tasks.parquet（V3）：任务定义
- meta/episodes.jsonl（V2.x）或 meta/episodes/（V3）：episode 元信息
- videos/：相机视频（可选）
"""
import json
import struct

MCAP_MAGIC = b"\x89MCAP0\r\n"
MCAP_HEADER_OP = 0x01
MCAP_FOOTER_OP = 0x02
MCAP_FOOTER_RECORD_LENGTH = 20

LEROBOT_VERSIONS = ("v2.", "v3.")


def validate_mcap_file(filename, file_obj):
    """校验 MCAP 文件格式。

    返回 (ok, message)。
    """
    if not str(filename).lower().endswith(".mcap"):
        return False, "格式校验失败：文件扩展名必须为 .mcap"

    data = file_obj.read()
    size = len(data)

    # magic(8) + header record(>=17) + footer record(29) + magic(8)
    if size < 62:
        return False, "格式校验失败：文件过小，不是有效的 MCAP 文件"

    if data[:8] != MCAP_MAGIC:
        return False, "格式校验失败：文件头魔数不匹配（不是合法的 MCAP 文件）"

    if data[-8:] != MCAP_MAGIC:
        return False, "格式校验失败：文件尾魔数不匹配（文件可能损坏或截断）"

    # Header 记录：magic 之后 op=0x01，record_length(uint64) + payload
    if data[8] != MCAP_HEADER_OP:
        return False, "格式校验失败：缺少 MCAP Header 记录"
    header_length = struct.unpack("<Q", data[9:17])[0]
    if header_length < 8 or 17 + header_length > size - 8 - 29:
        return False, "格式校验失败：MCAP Header 记录长度异常"

    # Footer 记录：结尾魔数之前固定 29 字节
    footer_op_pos = size - 8 - 29
    if data[footer_op_pos] != MCAP_FOOTER_OP:
        return False, "格式校验失败：缺少 MCAP Footer 记录"
    footer_length = struct.unpack("<Q", data[footer_op_pos + 1 : footer_op_pos + 9])[0]
    if footer_length != MCAP_FOOTER_RECORD_LENGTH:
        return False, "格式校验失败：MCAP Footer 记录长度异常"

    return True, "格式校验通过：MCAP 文件合法"


def _normalize_lerobot_entries(relative_paths, files=None):
    """将上传的相对路径归一化，返回 (根目录名, {数据集内路径: 文件对象或 None})。"""
    cleaned = [p.replace("\\", "/").lstrip("/") for p in relative_paths if p]
    roots = {p.split("/", 1)[0] for p in cleaned if "/" in p}
    entries = {}
    for index, p in enumerate(cleaned):
        if len(roots) == 1 and p.split("/", 1)[0] in roots:
            key = p.split("/", 1)[1]
        else:
            key = p
        entries[key] = files[index] if files and index < len(files) else None
    root_name = roots.pop() if len(roots) == 1 else "lerobot_dataset"
    return root_name, entries


def validate_lerobot_files(relative_paths, files=None):
    """校验 LeRobot 数据集文件夹结构。

    relative_paths: 相对路径列表（如 dataset/meta/info.json）
    files: 与路径一一对应的文件对象列表，提供时额外校验 info.json 内容
    返回 (ok, message, root_name)。
    """
    if not relative_paths:
        return False, "格式校验失败：未选择任何文件", None

    root_name, entries = _normalize_lerobot_entries(relative_paths, files)
    norm_paths = set(entries.keys())

    if "meta/info.json" not in norm_paths:
        return False, "格式校验失败：缺少 meta/info.json（LeRobot 数据集元信息文件）", root_name

    has_parquet = any(p.startswith("data/") and p.endswith(".parquet") for p in norm_paths)
    if not has_parquet:
        return False, "格式校验失败：缺少 data/ 目录下的 episode parquet 数据文件", root_name

    has_tasks = "meta/tasks.jsonl" in norm_paths or "meta/tasks.parquet" in norm_paths
    if not has_tasks:
        return False, "格式校验失败：缺少任务定义文件（meta/tasks.jsonl 或 meta/tasks.parquet）", root_name

    has_episodes = "meta/episodes.jsonl" in norm_paths or any(
        p.startswith("meta/episodes/") for p in norm_paths
    )
    if not has_episodes:
        return False, (
            "格式校验失败：缺少 episode 元信息"
            "（meta/episodes.jsonl 或 meta/episodes/ 目录）"
        ), root_name

    if files:
        info_file = entries.get("meta/info.json")
        if info_file is not None:
            try:
                info_file.seek(0)
                info = json.loads(info_file.read().decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                return False, "格式校验失败：meta/info.json 不是合法的 JSON", root_name

            version = str(info.get("codebase_version", ""))
            if not version.startswith(LEROBOT_VERSIONS):
                return False, (
                    "格式校验失败：info.json 的 codebase_version 不是 LeRobot 版本"
                    f"（当前为 {version or '空'}，应为 v2.x / v3.x）"
                ), root_name

            if "features" not in info:
                return False, "格式校验失败：info.json 缺少 features 字段", root_name

    return True, "格式校验通过：LeRobot 数据集结构合法", root_name
