import hashlib
import json
import shutil
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from channels.layers import get_channel_layer
from asgiref.sync import async_to_sync
from django.conf import settings
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.decorators import login_required
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.contrib.auth import get_user_model
from django.contrib.auth.models import User
from django.http import FileResponse, HttpResponse, JsonResponse, StreamingHttpResponse
from django.shortcuts import redirect, render
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_http_methods

from .mcap_video import VIDEO_SCHEMA_NAMES, extract_channel_video, remux_annexb_to_mp4
from .models import (
    Annotation,
    CollectionDataCheck,
    CollectionTask,
    DataFile,
    EventLog,
    LabelTask,
    LabelVocab,
    Project,
    RobotDevice,
    TaskDataCheck,
    TaskStep,
    UploadRecord,
    UserProfile,
)
from .preview_utils import read_lerobot_episode, read_lerobot_meta, read_mcap_meta
from .validators import validate_lerobot_files, validate_mcap_file

SERVICE_NAME = "数据平台"
SERVICE_VERSION = "0.2.0"


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


def _parse_json(request):
    if not request.body:
        return {}
    try:
        return json.loads(request.body.decode("utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return None


def _user_payload(user):
    return {
        "id": user.id,
        "username": user.username,
        "is_staff": user.is_staff,
        "is_superuser": user.is_superuser,
    }


@ensure_csrf_cookie
def login_page(request):
    """渲染登录页；已登录用户直接跳转首页。"""
    if request.user.is_authenticated:
        return redirect("index")
    return render(request, "login.html")


@require_http_methods(["POST"])
def login_api(request):
    """账号密码登录，校验成功后建立 Session。"""
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    username = str(data.get("username", "")).strip()
    password = str(data.get("password", ""))

    if not username or not password:
        return JsonResponse({"error": "账号和密码不能为空"}, status=400)

    user = authenticate(request, username=username, password=password)
    if user is None:
        return JsonResponse({"error": "账号或密码错误"}, status=401)

    login(request, user)

    # 单点登录：登记当前会话并踢掉该账号其他会话
    profile, _ = UserProfile.objects.get_or_create(
        user=user, defaults={"role": "admin" if user.is_superuser else "guest"}
    )
    profile.session_key = request.session.session_key or ""
    profile.save(update_fields=["session_key"])
    from django.contrib.sessions.models import Session

    current_key = request.session.session_key
    for sess in Session.objects.all():
        data = sess.get_decoded()
        if (
            str(data.get("_auth_user_id")) == str(user.id)
            and sess.session_key != current_key
        ):
            sess.delete()

    return JsonResponse(
        {
            "status": "ok",
            "message": "登录成功",
            "user": _user_payload(user),
        }
    )


@require_http_methods(["POST"])
def logout_api(request):
    """退出登录，清除 Session。"""
    logout(request)
    return JsonResponse({"status": "ok", "message": "已退出登录"})


@require_http_methods(["GET"])
def auth_status(request):
    """查询当前登录状态。"""
    if request.user.is_authenticated:
        return JsonResponse(
            {"authenticated": True, "user": _user_payload(request.user)}
        )
    return JsonResponse({"authenticated": False})


@require_http_methods(["POST"])
def change_password(request):
    """修改当前登录用户密码，成功后保持登录状态。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    current_password = str(data.get("current_password", ""))
    new_password = str(data.get("new_password", ""))
    confirm_password = str(data.get("confirm_password", ""))

    if not current_password or not new_password or not confirm_password:
        return JsonResponse({"error": "请填写当前密码、新密码与确认密码"}, status=400)

    if new_password != confirm_password:
        return JsonResponse({"error": "两次输入的新密码不一致"}, status=400)

    if not request.user.check_password(current_password):
        return JsonResponse({"error": "当前密码错误"}, status=400)

    try:
        validate_password(new_password, user=request.user)
    except DjangoValidationError as exc:
        return JsonResponse({"error": "；".join(exc.messages)}, status=400)

    request.user.set_password(new_password)
    request.user.save()
    update_session_auth_hash(request, request.user)

    return JsonResponse({"status": "ok", "message": "密码修改成功"})


@login_required
@ensure_csrf_cookie
def index(request):
    """渲染 H5 首页（需登录），同时下发 CSRF Cookie。"""
    return render(request, "index.html")


@login_required
@ensure_csrf_cookie
def dataset_page(request):
    """渲染数据页 /dataset（需登录）。"""
    return render(request, "dataset.html")


@login_required
@ensure_csrf_cookie
def upload_page(request):
    """渲染上传页 /upload（需登录）。"""
    return render(request, "upload.html")


def _save_upload(relative_path, file_obj):
    """将上传文件按相对路径保存到 MEDIA_ROOT/uploads 下。"""
    target = Path(settings.MEDIA_ROOT) / "uploads" / relative_path
    target.parent.mkdir(parents=True, exist_ok=True)
    with open(target, "wb") as dest:
        for chunk in file_obj.chunks():
            dest.write(chunk)
    return target


def _resolve_project(request):
    raw_id = request.POST.get("project_id", "")
    if raw_id and str(raw_id).isdigit():
        return Project.objects.filter(id=int(raw_id)).first()
    return None


def _resolve_collect_task(request):
    raw_id = request.POST.get("collect_task_id", "")
    if raw_id and str(raw_id).isdigit():
        return CollectionTask.objects.filter(id=int(raw_id)).first()
    return None


def _reject_submitted_collect(request):
    """提交后的采集任务不可再关联上传，返回错误响应；可继续时返回 None。"""
    raw_id = request.POST.get("collect_task_id", "")
    if raw_id and str(raw_id).isdigit():
        task = CollectionTask.objects.filter(id=int(raw_id)).first()
        if task is not None and task.status == "submitted":
            return JsonResponse({"error": "该采集任务已提交，不可再关联上传数据"}, status=400)
    return None


def _sync_collect_task_progress(collect_task):
    """同步采集任务进度与状态（统一规则，幂等）。

    进度 = 关联数据真实条数；submitted 终态锁定不动。状态判定（按优先级）：
    1. 0 条 → pending（待开始）
    2. 存在不合格数据 → check_failed（检查不合格）
    3. 进度不满 → working（工作中，采集/补采阶段）
    4. 进度满且全部合格 → check_passed（检查合格）
    5. 其余（进度满、有未确认数据）→ to_check（待检查）
    """
    if collect_task is None or collect_task.status == "submitted":
        return
    count = DataFile.objects.filter(collect_task=collect_task).count()
    check_map = dict(
        CollectionDataCheck.objects.filter(task=collect_task).values_list(
            "data_file_id", "status"
        )
    )
    has_fail = any(s == "fail" for s in check_map.values())
    all_pass = (
        count > 0
        and len(check_map) == count
        and all(s == "pass" for s in check_map.values())
    )
    full = bool(collect_task.target_count) and count >= collect_task.target_count

    if count == 0:
        new_status = "pending"
    elif has_fail:
        new_status = "check_failed"
    elif not full:
        new_status = "working"
    elif all_pass:
        new_status = "check_passed"
    else:
        new_status = "to_check"

    collect_task.collected_count = count
    if collect_task.status != new_status:
        collect_task.status = new_status
    collect_task.save(update_fields=["collected_count", "status", "updated_at"])


def _remove_stored(storage_path):
    """删除服务端存储的数据（文件或文件夹）。"""
    target = Path(settings.MEDIA_ROOT) / storage_path
    if target.is_dir():
        shutil.rmtree(target, ignore_errors=True)
    elif target.exists():
        target.unlink(missing_ok=True)


@require_http_methods(["GET"])
def health(request):
    return JsonResponse(
        {
            "status": "ok",
            "service": SERVICE_NAME,
            "version": SERVICE_VERSION,
            "time": _now_iso(),
        }
    )


@require_http_methods(["GET"])
def info(request):
    return JsonResponse(
        {
            "name": SERVICE_NAME,
            "version": SERVICE_VERSION,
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
                "dataset_files_delete": "/api/dataset/files/delete",
                "dataset_file_download": "/api/dataset/files/{id}/download",
                "preview_page": "/preview/{id}",
                "preview_meta": "/api/preview/{id}/meta",
                "preview_episode": "/api/preview/{id}/episode/{index}",
                "preview_video": "/api/preview/{id}/video",
                "annotations": "/api/annotations",
                "health": "/api/health",
                "info": "/api/info",
                "events": "/api/events",
                "broadcast": "/api/ws/broadcast",
                "websocket": "/ws/platform/",
            },
        }
    )


@require_http_methods(["GET"])
def events(request):
    raw_limit = request.GET.get("limit", "20")
    try:
        limit = int(raw_limit)
    except (TypeError, ValueError):
        limit = 20
    limit = max(1, min(limit, 100))

    queryset = EventLog.objects.all()[:limit]
    return JsonResponse(
        {
            "total": EventLog.objects.count(),
            "limit": limit,
            "items": [item.to_dict() for item in queryset],
        }
    )


@require_http_methods(["POST"])
def broadcast(request):
    """通过 HTTP 接口向所有 WebSocket 客户端广播消息。"""
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    message = str(data.get("message", "")).strip()
    if not message:
        return JsonResponse({"error": "message 不能为空"}, status=400)

    EventLog.objects.create(event_type="broadcast", message=message)

    channel_layer = get_channel_layer()
    async_to_sync(channel_layer.group_send)(
        "platform_broadcast",
        {
            "type": "broadcast_message",
            "payload": {
                "message": message,
                "source": "http_api",
                "timestamp": _now_iso(),
            },
        },
    )

    return JsonResponse(
        {
            "status": "ok",
            "message": "广播已发送",
            "timestamp": _now_iso(),
        }
    )


@require_http_methods(["GET"])
def dataset_projects(request):
    """返回项目列表，数据页项目栏据此展示项目名。

    附带 mine 标记：当前登录用户所属项目（上传页据此限制选择）。
    """
    mine_ids = set()
    is_manager = _is_project_manager(request.user)
    if request.user.is_authenticated:
        profile = getattr(request.user, "profile", None)
        if profile is not None:
            mine_ids = set(profile.projects.values_list("id", flat=True))
    items = []
    for project in Project.objects.all():
        item = project.to_dict()
        item["mine"] = is_manager or project.id in mine_ids
        # 普通成员仅返回自己所属项目（管理员/项目经理可见全部）
        if not is_manager and project.id not in mine_ids:
            continue
        items.append(item)
    return JsonResponse({"total": len(items), "is_admin": is_manager, "items": items})


@require_http_methods(["GET"])
def dashboard(request):
    """首页数据看板：统计卡 + 图表聚合（全局数据，不按项目过滤）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    from datetime import timedelta

    from django.utils import timezone as tz

    today = tz.now().date()
    day_keys = [(today - timedelta(days=i)).strftime("%m-%d") for i in range(29, -1, -1)]
    day_dates = [(today - timedelta(days=i)) for i in range(29, -1, -1)]

    files = DataFile.objects.all()
    total_files = files.count()
    total_duration = round(sum(f.duration_s or 0 for f in files.only("duration_s")), 1)

    # 标注统计：已标注数据条数；标注时长 = 分段覆盖时长（帧差按 30fps 折算）
    annotations = Annotation.objects.all()
    labeled_ids = set(annotations.values_list("data_file_id", flat=True))
    labeled_count = len(labeled_ids)
    labeled_duration = 0.0
    for segs in annotations.values_list("segments", flat=True):
        for seg in segs or []:
            s, e = seg.get("start_frame"), seg.get("end_frame")
            if s is not None and e is not None and e > s:
                labeled_duration += (e - s) / 30.0
    labeled_duration = round(labeled_duration, 1)

    project_dist = [
        {"name": p.name, "count": DataFile.objects.filter(project=p).count()}
        for p in Project.objects.all()
    ]

    collect_status = [
        {"name": label, "count": CollectionTask.objects.filter(status=key).count()}
        for key, label in CollectionTask.STATUS_CHOICES
    ]

    label_status = [
        {"name": "已标注", "count": labeled_count},
        {"name": "未标注", "count": max(0, total_files - labeled_count)},
    ]

    # 数据质检结果：合并标注/采集质检，按数据去重（不合格优先）
    qc_map = {}
    for fid, st in list(TaskDataCheck.objects.values_list("data_file_id", "status")) + list(
        CollectionDataCheck.objects.values_list("data_file_id", "status")
    ):
        if qc_map.get(fid) != "fail":
            qc_map[fid] = st
    pass_n = sum(1 for v in qc_map.values() if v == "pass")
    fail_n = sum(1 for v in qc_map.values() if v == "fail")
    qc_result = [
        {"name": "质检通过", "count": pass_n},
        {"name": "质检不通过", "count": fail_n},
        {"name": "未质检", "count": max(0, total_files - pass_n - fail_n)},
    ]

    def daily_count(qs, field):
        buckets = {d: 0 for d in day_dates}
        for dt in qs.values_list(field, flat=True):
            if dt is not None and dt.date() in buckets:
                buckets[dt.date()] += 1
        return [{"date": k, "count": buckets[d]} for k, d in zip(day_keys, day_dates)]

    data_growth = daily_count(DataFile.objects.all(), "created_at")
    label_growth = daily_count(Annotation.objects.all(), "created_at")

    def daily_qc(qs):
        buckets = {d: [0, 0] for d in day_dates}
        for dt, st in qs.values_list("checked_at", "status"):
            if dt is not None and dt.date() in buckets:
                buckets[dt.date()][0 if st == "pass" else 1] += 1
        return [
            {"date": k, "pass": buckets[d][0], "fail": buckets[d][1]}
            for k, d in zip(day_keys, day_dates)
        ]

    all_checks = list(TaskDataCheck.objects.all()) + list(CollectionDataCheck.objects.all())

    class _Qs:
        def __init__(self, rows):
            self.rows = rows

        def values_list(self, *fields):
            return [(getattr(r, fields[0]), getattr(r, fields[1])) for r in self.rows]

    qc_trend = daily_qc(_Qs(all_checks))
    label_quality_trend = daily_qc(_Qs(list(TaskDataCheck.objects.all())))

    return JsonResponse(
        {
            "stats": {
                "total_files": total_files,
                "total_duration_s": total_duration,
                "labeled_count": labeled_count,
                "labeled_duration_s": labeled_duration,
            },
            "charts": {
                "project_dist": project_dist,
                "collect_status": collect_status,
                "label_status": label_status,
                "qc_result": qc_result,
                "data_growth": data_growth,
                "qc_trend": qc_trend,
                "label_growth": label_growth,
                "label_quality_trend": label_quality_trend,
            },
        }
    )


@require_http_methods(["GET"])
def users_list(request):
    """设置-用户列表：成员预览，支持用户名搜索。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    keyword = str(request.GET.get("keyword", "")).strip()
    role_filter = str(request.GET.get("role", "")).strip()
    project_filter = str(request.GET.get("project", "")).strip()
    queryset = User.objects.select_related("profile").order_by("-date_joined")
    if keyword:
        queryset = queryset.filter(username__icontains=keyword)
    if project_filter.isdigit():
        member_ids = UserProfile.objects.filter(
            projects__id=int(project_filter)
        ).values_list("user_id", flat=True)
        queryset = queryset.filter(id__in=member_ids)
    items = []
    for u in queryset[:500]:
        profile = getattr(u, "profile", None)
        if profile is None:
            # 超级用户自动归为管理员，其余默认访客
            profile = UserProfile.objects.create(
                user=u, role="admin" if u.is_superuser else "guest"
            )
        elif u.is_superuser and profile.role != "admin":
            profile.role = "admin"
            profile.save(update_fields=["role"])
        items.append(profile.to_dict())
    if role_filter:
        items = [i for i in items if i["role"] == role_filter]
    is_admin = request.user.is_superuser
    me = getattr(request.user, "profile", None)
    if me is not None and me.role == "admin":
        is_admin = True
    return JsonResponse({"total": len(items), "is_admin": is_admin, "items": items})


@require_http_methods(["POST"])
def _require_admin(request):
    """用户管理仅管理员可操作；非管理员返回错误响应，管理员返回 None。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    profile = getattr(request.user, "profile", None)
    if request.user.is_superuser or (profile is not None and profile.role == "admin"):
        return None
    return JsonResponse({"error": "仅管理员可操作用户管理"}, status=403)


def user_create(request):
    """创建用户账号（管理员代建，不开放注册）。

    role：guest 访客 / collector 采集员 / labeler 标注员 / reviewer 审核员（质检员）/ manager 项目经理；
    项目经理无需选择项目，其余角色需选择所属项目；密码默认 12345678。
    """
    denied = _require_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    username = str(data.get("username", "")).strip()
    if not username:
        return JsonResponse({"error": "用户名不能为空"}, status=400)
    if User.objects.filter(username=username).exists():
        return JsonResponse({"error": "用户名已存在"}, status=400)

    role = str(data.get("role", "")).strip()
    if role not in dict(UserProfile.ROLE_CHOICES):
        return JsonResponse({"error": "角色参数错误"}, status=400)

    project_ids = [int(i) for i in (data.get("project_ids") or []) if str(i).isdigit()]
    if role != "manager" and not project_ids:
        return JsonResponse({"error": "请选择成员所属项目"}, status=400)

    password = str(data.get("password", "")).strip() or "12345678"

    user = User.objects.create_user(username=username, password=password)
    profile = UserProfile.objects.create(user=user, role=role)
    if role != "manager" and project_ids:
        profile.projects.set(Project.objects.filter(id__in=project_ids))
    return JsonResponse(
        {"status": "ok", "message": "账号创建成功", "user": profile.to_dict()}
    )


@require_http_methods(["POST"])
def user_update(request):
    """更新用户（角色 / 所属项目 / 重置密码）。仅管理员可操作。"""
    denied = _require_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_id = data.get("id")
    if raw_id is None or not str(raw_id).isdigit():
        return JsonResponse({"error": "用户参数错误"}, status=400)
    user = User.objects.filter(id=int(raw_id)).first()
    if user is None:
        return JsonResponse({"error": "用户不存在"}, status=404)
    profile, _ = UserProfile.objects.get_or_create(user=user, defaults={"role": "guest"})

    if "role" in data:
        role = str(data.get("role", "")).strip()
        if role not in dict(UserProfile.ROLE_CHOICES):
            return JsonResponse({"error": "角色参数错误"}, status=400)
        profile.role = role
    if "project_ids" in data:
        project_ids = [int(i) for i in (data.get("project_ids") or []) if str(i).isdigit()]
        if profile.role != "manager" and not project_ids:
            return JsonResponse({"error": "请选择成员所属项目"}, status=400)
        if profile.role == "manager":
            profile.projects.clear()
        else:
            profile.projects.set(Project.objects.filter(id__in=project_ids))
    password = str(data.get("password", "")).strip()
    if password:
        user.set_password(password)
        user.save(update_fields=["password"])
    profile.save()
    return JsonResponse({"status": "ok", "message": "用户已更新", "user": profile.to_dict()})


@require_http_methods(["POST"])
def user_delete(request):
    """删除用户账号（批量）。仅管理员可操作。"""
    denied = _require_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        return JsonResponse({"error": "请选择要删除的用户"}, status=400)
    ids = [i for i in ids if i != request.user.id]
    if not ids:
        return JsonResponse({"error": "不能删除当前登录账号"}, status=400)
    exist_count = User.objects.filter(id__in=ids).count()
    User.objects.filter(id__in=ids).delete()
    return JsonResponse({"status": "ok", "message": f"已删除 {exist_count} 个账号", "deleted": exist_count})


@require_http_methods(["GET"])
def project_cover(request, project_id):
    """项目卡片封面：随机数据的随机一帧（首次生成后缓存）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    project = Project.objects.filter(id=project_id).first()
    if project is None:
        return JsonResponse({"error": "项目不存在"}, status=404)

    cache_dir = Path(settings.MEDIA_ROOT) / "exports"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_path = cache_dir / f"project_cover_{project_id}.jpg"

    if not cache_path.exists():
        from .thumbnail import build_random_cover

        entries = [
            (f.file_type, Path(settings.MEDIA_ROOT) / f.storage_path)
            for f in DataFile.objects.filter(project=project)
        ]
        jpeg = build_random_cover(entries)
        if jpeg is None:
            return JsonResponse({"error": "暂无视频封面"}, status=404)
        cache_path.write_bytes(jpeg)

    return FileResponse(open(cache_path, "rb"), content_type="image/jpeg")


@require_http_methods(["GET"])
def projects_list(request):
    """设置-项目列表：含任务/数据/用户统计，支持搜索。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    keyword = str(request.GET.get("keyword", "")).strip()
    queryset = Project.objects.all()
    if keyword:
        queryset = queryset.filter(name__icontains=keyword)
    # 普通成员仅显示自己所属项目（管理员/项目经理可见全部）
    is_manager = _is_project_manager(request.user)
    if not is_manager:
        profile = getattr(request.user, "profile", None)
        if profile is not None:
            mine_ids = profile.projects.values_list("id", flat=True)
            queryset = queryset.filter(id__in=mine_ids)
        else:
            queryset = queryset.none()
    items = [p.to_detail_dict() for p in queryset]
    return JsonResponse({"total": len(items), "can_edit": is_manager, "items": items})


@require_http_methods(["POST"])
def project_create(request):
    """创建项目（名称唯一，可置顶）。仅项目经理与管理员可操作。"""
    denied = _require_manager_or_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    name = str(data.get("name", "")).strip()
    if not name:
        return JsonResponse({"error": "项目名称不能为空"}, status=400)
    if Project.objects.filter(name=name).exists():
        return JsonResponse({"error": "项目名称已存在"}, status=400)
    project = Project.objects.create(name=name, pinned=bool(data.get("pinned")))
    return JsonResponse(
        {"status": "ok", "message": "项目创建成功", "project": project.to_detail_dict()}
    )


def _collect_role_flags(user, task):
    """采集任务操作权限：
    检查（审核员/管理员/项目经理）、处理（采集员/管理员/项目经理）、
    提交（采集员/审核员/管理员/项目经理）。
    """
    is_manager = _is_project_manager(user)
    profile = getattr(user, "profile", None)
    is_reviewer = profile is not None and profile.role == "reviewer"
    is_collector = task is not None and task.collector_id == user.id
    return {
        "can_check": is_manager or is_reviewer,
        "can_manage": is_manager or is_collector,
        "can_submit": is_manager or is_collector or is_reviewer,
    }


@require_http_methods(["GET"])
def collect_task_data(request, task_id):
    """采集任务数据详情：任务信息 + 数据列表（检查结果/原因）+ 操作权限。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    task = (
        CollectionTask.objects.filter(id=task_id)
        .select_related("project", "collector", "device")
        .first()
    )
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)
    _sync_collect_task_progress(task)
    task.refresh_from_db()

    checks = {
        c.data_file_id: c
        for c in CollectionDataCheck.objects.filter(task=task)
    }
    files = []
    for f in DataFile.objects.filter(collect_task=task).order_by("id"):
        check = checks.get(f.id)
        files.append(
            {
                "id": f.id,
                "name": f.name,
                "file_type": f.file_type,
                "size_bytes": f.size_bytes,
                "duration_s": f.duration_s,
                "created_at": f.created_at.isoformat() if f.created_at else None,
                "check_status": check.status if check else None,
                "fail_reason": check.fail_reason if check else "",
                "checked_by": check.checked_by if check else "",
            }
        )
    flags = _collect_role_flags(request.user, task)
    return JsonResponse(
        {
            "task": task.to_dict(),
            "files": files,
            "submitted": task.status == "submitted",
            "can_check": flags["can_check"],
            "can_manage": flags["can_manage"],
            "can_submit": flags["can_submit"],
        }
    )


@require_http_methods(["POST"])
def collect_data_check(request):
    """采集数据打检查标签（合格/不合格+原因，仅保留最新）。审核员/管理员/项目经理。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_task = data.get("task_id")
    raw_file = data.get("data_file_id")
    if raw_task is None or not str(raw_task).isdigit():
        return JsonResponse({"error": "任务参数错误"}, status=400)
    if raw_file is None or not str(raw_file).isdigit():
        return JsonResponse({"error": "数据参数错误"}, status=400)
    task = CollectionTask.objects.filter(id=int(raw_task)).first()
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)
    if task.status == "submitted":
        return JsonResponse({"error": "任务已提交，不可再更改"}, status=400)
    flags = _collect_role_flags(request.user, task)
    if not flags["can_check"]:
        return JsonResponse({"error": "仅审核员（质检员）、管理员、项目经理可检查"}, status=403)

    data_file = DataFile.objects.filter(id=int(raw_file), collect_task=task).first()
    if data_file is None:
        return JsonResponse({"error": "数据不存在或不属于该任务"}, status=404)

    status = str(data.get("status", "")).strip()
    if status not in ("pass", "fail"):
        return JsonResponse({"error": "检查结果参数错误"}, status=400)
    fail_reason = str(data.get("fail_reason", "")).strip()
    if status == "fail" and not fail_reason:
        return JsonResponse({"error": "请说明检查不合格的原因"}, status=400)

    CollectionDataCheck.objects.update_or_create(
        task=task,
        data_file=data_file,
        defaults={
            "status": status,
            "fail_reason": "" if status == "pass" else fail_reason,
            "checked_by": request.user.username,
        },
    )
    _sync_collect_task_progress(task)
    task.refresh_from_db()
    return JsonResponse(
        {
            "status": "ok",
            "message": "已标记为" + ("合格" if status == "pass" else "不合格"),
            "task_status": task.status,
            "task_status_display": task.get_status_display(),
        }
    )


@require_http_methods(["POST"])
def collect_data_delete(request):
    """删除采集数据（不合格处理/补采）。采集员/管理员/项目经理，提交后锁定。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_task = data.get("task_id")
    raw_file = data.get("data_file_id")
    if raw_task is None or not str(raw_task).isdigit():
        return JsonResponse({"error": "任务参数错误"}, status=400)
    if raw_file is None or not str(raw_file).isdigit():
        return JsonResponse({"error": "数据参数错误"}, status=400)
    task = CollectionTask.objects.filter(id=int(raw_task)).first()
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)
    if task.status == "submitted":
        return JsonResponse({"error": "任务已提交，不可再更改"}, status=400)
    flags = _collect_role_flags(request.user, task)
    if not flags["can_manage"]:
        return JsonResponse({"error": "仅该任务采集员、管理员、项目经理可删除数据"}, status=403)

    data_file = DataFile.objects.filter(id=int(raw_file), collect_task=task).first()
    if data_file is None:
        return JsonResponse({"error": "数据不存在或不属于该任务"}, status=404)
    data_file.delete()
    _sync_collect_task_progress(task)
    task.refresh_from_db()
    return JsonResponse(
        {
            "status": "ok",
            "message": "数据已删除",
            "task_status": task.status,
            "task_status_display": task.get_status_display(),
            "collected_count": task.collected_count,
        }
    )


@require_http_methods(["POST"])
def collect_task_submit(request):
    """提交采集数据（全部检查合格后，终态锁定）。采集员/管理员/项目经理。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    data = _parse_json(request) or {}
    raw_task = data.get("task_id") or request.GET.get("task_id")
    if raw_task is None or not str(raw_task).isdigit():
        return JsonResponse({"error": "任务参数错误"}, status=400)
    task = CollectionTask.objects.filter(id=int(raw_task)).first()
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)
    if task.status == "submitted":
        return JsonResponse({"error": "任务已提交"}, status=400)
    flags = _collect_role_flags(request.user, task)
    if not flags["can_submit"]:
        return JsonResponse({"error": "仅该任务采集员、质检员、管理员、项目经理可提交"}, status=403)

    _sync_collect_task_progress(task)
    task.refresh_from_db()
    if task.status != "check_passed":
        return JsonResponse({"error": "所有数据检查合格后才可提交"}, status=400)
    task.status = "submitted"
    task.save(update_fields=["status", "updated_at"])
    return JsonResponse(
        {
            "status": "ok",
            "message": "数据已提交",
            "task_status": task.status,
            "task_status_display": task.get_status_display(),
        }
    )


def _is_project_manager(user):
    """管理员与项目经理：可见全部项目、可管理项目。"""
    if not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    profile = getattr(user, "profile", None)
    return profile is not None and profile.role in ("admin", "manager")


def _require_manager_or_admin(request):
    """项目编辑/成员管理仅项目经理与管理员可操作。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    profile = getattr(request.user, "profile", None)
    if request.user.is_superuser or (
        profile is not None and profile.role in ("admin", "manager")
    ):
        return None
    return JsonResponse({"error": "仅项目经理与管理员可操作"}, status=403)


@require_http_methods(["POST"])
def project_members_update(request):
    """项目成员管理：添加 / 移除成员（仅项目经理与管理员可操作）。"""
    denied = _require_manager_or_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_pid = data.get("project_id")
    if raw_pid is None or not str(raw_pid).isdigit():
        return JsonResponse({"error": "项目参数错误"}, status=400)
    project = Project.objects.filter(id=int(raw_pid)).first()
    if project is None:
        return JsonResponse({"error": "项目不存在"}, status=404)

    add_ids = [int(i) for i in (data.get("add_ids") or []) if str(i).isdigit()]
    remove_ids = [int(i) for i in (data.get("remove_ids") or []) if str(i).isdigit()]

    if add_ids:
        for uid in add_ids:
            profile, _ = UserProfile.objects.get_or_create(
                user_id=uid, defaults={"role": "guest"}
            )
            profile.projects.add(project)
    if remove_ids:
        for uid in remove_ids:
            profile = UserProfile.objects.filter(user_id=uid).first()
            if profile is not None:
                profile.projects.remove(project)
    return JsonResponse(
        {
            "status": "ok",
            "message": "成员已更新",
            "member_count": UserProfile.objects.filter(projects=project).count(),
        }
    )


@require_http_methods(["POST"])
def project_update(request):
    """更新项目（改名 / 置顶）。仅项目经理与管理员可操作。"""
    denied = _require_manager_or_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_id = data.get("id")
    if raw_id is None or not str(raw_id).isdigit():
        return JsonResponse({"error": "项目参数错误"}, status=400)
    project = Project.objects.filter(id=int(raw_id)).first()
    if project is None:
        return JsonResponse({"error": "项目不存在"}, status=404)

    if "name" in data:
        name = str(data.get("name", "")).strip()
        if not name:
            return JsonResponse({"error": "项目名称不能为空"}, status=400)
        if Project.objects.filter(name=name).exclude(id=project.id).exists():
            return JsonResponse({"error": "项目名称已存在"}, status=400)
        project.name = name
    if "pinned" in data:
        project.pinned = bool(data.get("pinned"))
    project.save()
    return JsonResponse(
        {"status": "ok", "message": "项目已更新", "project": project.to_detail_dict()}
    )


@require_http_methods(["POST"])
def project_delete(request):
    """删除项目（批量，关联数据/任务保留但归属置空）。仅项目经理与管理员可操作。"""
    denied = _require_manager_or_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    ids = data.get("ids") or []
    id_list = [int(i) for i in ids if str(i).isdigit()]
    if not id_list:
        return JsonResponse({"error": "请选择要删除的项目"}, status=400)
    exports_dir = Path(settings.MEDIA_ROOT) / "exports"
    for pid in id_list:
        if exports_dir.is_dir():
            (exports_dir / f"project_cover_{pid}.jpg").unlink(missing_ok=True)
    deleted, _ = Project.objects.filter(id__in=id_list).delete()
    return JsonResponse({"status": "ok", "message": f"已删除 {deleted} 个项目", "deleted": deleted})


@require_http_methods(["POST"])
def project_merge(request):
    """合并项目：源项目的任务/数据/采集归属目标项目后删除源项目。仅项目经理与管理员可操作。"""
    denied = _require_manager_or_admin(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_target = data.get("target_id")
    if raw_target is None or not str(raw_target).isdigit():
        return JsonResponse({"error": "请选择合并目标项目"}, status=400)
    target = Project.objects.filter(id=int(raw_target)).first()
    if target is None:
        return JsonResponse({"error": "目标项目不存在"}, status=404)
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    ids = [i for i in ids if i != target.id]
    if not ids:
        return JsonResponse({"error": "请选择要合并的项目（不含目标）"}, status=400)

    sources = Project.objects.filter(id__in=ids)
    for src in sources:
        DataFile.objects.filter(project=src).update(project=target)
        LabelTask.objects.filter(project=src).update(project=target)
        CollectionTask.objects.filter(project=src).update(project=target)
        UploadRecord.objects.filter(project=src).update(project=target)
    deleted, _ = sources.delete()
    return JsonResponse(
        {"status": "ok", "message": f"已合并 {len(ids)} 个项目到「{target.name}」", "deleted": len(ids)}
    )


@require_http_methods(["GET"])
def dataset_files(request):
    """返回数据文件列表：展示上传的数据（支持文件名搜索、项目过滤与分页）。"""
    raw_page = request.GET.get("page", "1")
    raw_page_size = request.GET.get("page_size", "100")
    try:
        page = max(1, int(raw_page))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = int(raw_page_size)
    except (TypeError, ValueError):
        page_size = 100
    page_size = max(1, min(page_size, 200))

    keyword = str(request.GET.get("keyword", "")).strip()
    raw_project = str(request.GET.get("project", "")).strip()
    assign = str(request.GET.get("assign", "")).strip()
    label_filter = str(request.GET.get("label", "")).strip()

    queryset = DataFile.objects.all()
    if keyword:
        queryset = queryset.filter(name__icontains=keyword)
    if raw_project and raw_project.isdigit():
        queryset = queryset.filter(project_id=int(raw_project))
    if assign == "assigned":
        queryset = queryset.filter(label_tasks__isnull=False).distinct()
    elif assign == "unassigned":
        queryset = queryset.filter(label_tasks__isnull=True)
    if label_filter == "labeled":
        queryset = queryset.filter(annotations__isnull=False).distinct()
    elif label_filter == "unlabeled":
        queryset = queryset.filter(annotations__isnull=True)

    total = queryset.count()
    start = (page - 1) * page_size
    items = [item.to_dataset_dict() for item in queryset[start : start + page_size]]

    return JsonResponse(
        {
            "items": items,
            "total": total,
            "page": page,
            "page_size": page_size,
            "keyword": keyword,
        }
    )


@require_http_methods(["POST"])
def upload_mcap(request):
    """上传单个 MCAP 文件：格式校验通过后保存，并记录上传结果。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    denied = _reject_submitted_collect(request)
    if denied is not None:
        return denied

    upload = request.FILES.get("file")
    if upload is None:
        return JsonResponse({"error": "缺少上传文件"}, status=400)

    ok, message = validate_mcap_file(upload.name, upload)
    upload.seek(0)

    data_file = None
    if ok:
        rel = Path("mcap") / upload.name
        saved = _save_upload(rel, upload)
        duration_s = None
        meta = read_mcap_meta(saved)
        if meta and meta.get("time_range"):
            duration_s = meta["time_range"].get("duration_s")
        data_file = DataFile.objects.create(
            name=upload.name,
            file_type="mcap",
            size_bytes=upload.size,
            duration_s=duration_s,
            storage_path=str(Path("uploads") / rel),
            uploader=request.user.username,
            project=_resolve_project(request),
            collect_task=_resolve_collect_task(request),
        )
        _sync_collect_task_progress(data_file.collect_task)

    record = UploadRecord.objects.create(
        filename=upload.name,
        upload_type="mcap",
        size_bytes=upload.size,
        status="success" if ok else "failed",
        message=message,
        uploader=request.user.username,
        session_key=request.session.session_key or "",
        data_file=data_file,
        project=_resolve_project(request),
    )

    payload = {"message": message, "record": record.to_dict()}
    if ok:
        payload["status"] = "ok"
        return JsonResponse(payload)

    payload["error"] = message
    return JsonResponse(payload, status=400)


@require_http_methods(["POST"])
def upload_lerobot(request):
    """上传 LeRobot 数据集文件夹：多文件 + 相对路径，格式校验通过后保存。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    denied = _reject_submitted_collect(request)
    if denied is not None:
        return denied

    files = request.FILES.getlist("files")
    paths = request.POST.getlist("paths")

    if not files:
        return JsonResponse({"error": "缺少上传文件"}, status=400)
    if len(files) != len(paths):
        return JsonResponse({"error": "上传参数不完整：文件与路径数量不一致"}, status=400)

    ok, message, root_name = validate_lerobot_files(paths, files)

    total_size = sum(f.size for f in files)
    display_name = f"{root_name}（{len(files)} 个文件）"

    data_file = None
    if ok:
        root_dir = Path("lerobot") / f"{root_name}_{int(datetime.now().timestamp())}"
        for path, file_obj in zip(paths, files):
            cleaned = path.replace("\\", "/").lstrip("/")
            parts = cleaned.split("/", 1)
            inner = parts[1] if (root_name != "lerobot_dataset" and len(parts) == 2) else cleaned
            _save_upload(root_dir / inner, file_obj)
        duration_s = None
        meta = read_lerobot_meta(Path(settings.MEDIA_ROOT) / "uploads" / root_dir)
        if meta:
            fps = meta.get("fps") or 30
            total_frames = meta.get("total_frames")
            if not total_frames:
                total_frames = sum(
                    ep.get("length") or 0 for ep in meta.get("episodes", [])
                )
            if total_frames:
                duration_s = round(total_frames / fps, 3)
        data_file = DataFile.objects.create(
            name=root_name,
            file_type="lerobot",
            size_bytes=total_size,
            duration_s=duration_s,
            storage_path=str(Path("uploads") / root_dir),
            uploader=request.user.username,
            project=_resolve_project(request),
            collect_task=_resolve_collect_task(request),
        )
        _sync_collect_task_progress(data_file.collect_task)

    record = UploadRecord.objects.create(
        filename=display_name,
        upload_type="lerobot",
        size_bytes=total_size,
        status="success" if ok else "failed",
        message=message,
        uploader=request.user.username,
        session_key=request.session.session_key or "",
        data_file=data_file,
        project=_resolve_project(request),
    )

    payload = {"message": message, "record": record.to_dict()}
    if ok:
        payload["status"] = "ok"
        return JsonResponse(payload)

    payload["error"] = message
    return JsonResponse(payload, status=400)


@require_http_methods(["GET"])
def upload_records(request):
    """返回当前登录会话的上传记录（仅本次登录期间的记录）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    raw_limit = request.GET.get("limit", "20")
    try:
        limit = int(raw_limit)
    except (TypeError, ValueError):
        limit = 20
    limit = max(1, min(limit, 100))

    session_records = UploadRecord.objects.filter(
        session_key=request.session.session_key or ""
    )
    queryset = session_records[:limit]
    return JsonResponse(
        {
            "total": session_records.count(),
            "limit": limit,
            "items": [item.to_dict() for item in queryset],
        }
    )


@require_http_methods(["POST"])
def delete_dataset_files(request):
    """删除数据文件：数据库记录与服务端存储一并删除。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    ids = data.get("ids")
    if not isinstance(ids, list) or not ids:
        return JsonResponse({"error": "请选择要删除的数据"}, status=400)

    id_list = [int(i) for i in ids if str(i).isdigit()]
    if not id_list:
        return JsonResponse({"error": "请选择要删除的数据"}, status=400)

    deleted = 0
    exports_dir = Path(settings.MEDIA_ROOT) / "exports"
    for data_file in DataFile.objects.filter(id__in=id_list):
        _remove_stored(data_file.storage_path)
        if exports_dir.is_dir():
            for cached in exports_dir.glob(f"{data_file.id}_*.mp4"):
                cached.unlink(missing_ok=True)
        data_file.delete()  # 级联删除关联上传记录
        deleted += 1

    return JsonResponse(
        {
            "status": "ok",
            "message": f"已删除 {deleted} 条数据",
            "deleted": deleted,
        }
    )


@require_http_methods(["GET"])
def download_dataset_file(request, file_id):
    """下载数据文件：MCAP 直接下载，LeRobot 文件夹打包 zip 下载。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data_file = DataFile.objects.filter(id=file_id).first()
    if data_file is None:
        return JsonResponse({"error": "数据文件不存在"}, status=404)

    target = Path(settings.MEDIA_ROOT) / data_file.storage_path
    if not target.exists():
        return JsonResponse({"error": "服务端文件缺失"}, status=404)

    if data_file.file_type == "mcap":
        handle = open(target, "rb")
        return FileResponse(
            handle, as_attachment=True, filename=data_file.name
        )

    # LeRobot 文件夹：打包为 zip 下载，保留数据集目录结构
    buffer = tempfile.SpooledTemporaryFile(max_size=10 * 1024 * 1024)
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(target.rglob("*")):
            if path.is_file():
                arcname = Path(data_file.name) / path.relative_to(target)
                archive.write(path, arcname=str(arcname))
    buffer.seek(0)
    return FileResponse(
        buffer, as_attachment=True, filename=f"{data_file.name}.zip"
    )


@login_required
@ensure_csrf_cookie
def preview_page(request, file_id):
    """渲染数据预览页（需登录）。"""
    return render(request, "preview.html", {"file_id": file_id})


def _range_file_response(request, path, content_type):
    """支持 HTTP Range 的文件流式响应（视频拖动进度条需要）。"""
    path = Path(path)
    file_size = path.stat().st_size
    range_header = request.META.get("HTTP_RANGE")

    if not range_header:
        response = FileResponse(open(path, "rb"), content_type=content_type)
        response["Accept-Ranges"] = "bytes"
        return response

    unit, _, raw_range = range_header.partition("=")
    if unit.strip() != "bytes":
        return FileResponse(open(path, "rb"), content_type=content_type)

    start_s, _, end_s = raw_range.strip().partition("-")
    try:
        start = int(start_s) if start_s else 0
        end = int(end_s) if end_s else file_size - 1
    except ValueError:
        return FileResponse(open(path, "rb"), content_type=content_type)

    end = min(end, file_size - 1)
    if start > end or start >= file_size:
        response = HttpResponse(status=416)
        response["Content-Range"] = f"bytes */{file_size}"
        return response

    handle = open(path, "rb")
    handle.seek(start)
    length = end - start + 1

    def iterator():
        remaining = length
        try:
            while remaining > 0:
                chunk = handle.read(min(64 * 1024, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk
        finally:
            handle.close()

    response = StreamingHttpResponse(iterator(), status=206, content_type=content_type)
    response["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    response["Accept-Ranges"] = "bytes"
    response["Content-Length"] = str(length)
    return response


@require_http_methods(["GET"])
def preview_meta(request, file_id):
    """返回数据预览元信息：LeRobot 数据集结构或 MCAP 文件结构。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data_file = DataFile.objects.filter(id=file_id).first()
    if data_file is None:
        return JsonResponse({"error": "数据文件不存在"}, status=404)

    target = Path(settings.MEDIA_ROOT) / data_file.storage_path
    if not target.exists():
        return JsonResponse({"error": "服务端文件缺失"}, status=404)

    payload = {
        "id": data_file.id,
        "name": data_file.name,
        "file_type": data_file.file_type,
        "size_bytes": data_file.size_bytes,
        "uploader": data_file.uploader,
        "uploaded_at": data_file.created_at.isoformat() if data_file.created_at else None,
        "project": data_file.project.name if data_file.project_id else None,
    }

    if data_file.file_type == "lerobot":
        meta = read_lerobot_meta(target)
        if meta is None:
            return JsonResponse({"error": "数据集元信息缺失"}, status=404)
        for video in meta.get("videos", []):
            video["url"] = f"/api/preview/{file_id}/video?path={quote(video['path'])}"
        for episode in meta.get("episodes", []):
            for clip in episode.get("videos", []):
                clip["url"] = f"/api/preview/{file_id}/video?path={quote(clip['path'])}"
        payload.update(meta)
    else:
        meta = read_mcap_meta(target)
        if meta is None:
            return JsonResponse({"error": "MCAP 文件解析失败"}, status=404)
        fps_guess = None
        for channel in meta.get("channels", []):
            if channel.get("schema_name") in VIDEO_SCHEMA_NAMES:
                channel["video_url"] = (
                    f"/api/preview/{file_id}/mcap_video?topic={quote(channel['topic'])}&v=2"
                )
            times = channel.get("times") or []
            if fps_guess is None and len(times) >= 2 and times[-1] > times[0]:
                fps_guess = (len(times) - 1) / (times[-1] - times[0])
        meta["fps"] = round(fps_guess, 2) if fps_guess else 30
        payload.update(meta)

    return JsonResponse(payload)


@require_http_methods(["GET"])
def preview_episode(request, file_id, episode_index):
    """返回 LeRobot 指定 episode 的时间序列（timestamps / state / action）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data_file = DataFile.objects.filter(id=file_id).first()
    if data_file is None or data_file.file_type != "lerobot":
        return JsonResponse({"error": "数据文件不存在"}, status=404)

    target = Path(settings.MEDIA_ROOT) / data_file.storage_path
    series = read_lerobot_episode(target, episode_index)
    if series is None:
        return JsonResponse({"error": "episode 数据不存在"}, status=404)
    return JsonResponse(series)


@require_http_methods(["GET"])
def preview_video(request, file_id):
    """提供 LeRobot 数据集内视频流（支持 Range 拖动播放）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data_file = DataFile.objects.filter(id=file_id).first()
    if data_file is None:
        return JsonResponse({"error": "数据文件不存在"}, status=404)

    rel = request.GET.get("path", "")
    base = (Path(settings.MEDIA_ROOT) / data_file.storage_path).resolve()
    target = (base / rel).resolve()
    if not str(target).startswith(str(base)) or not target.is_file():
        return JsonResponse({"error": "视频文件不存在"}, status=404)

    return _range_file_response(request, target, "video/mp4")


def _write_annotation_json(annotation):
    """标注落盘为 JSON 文件（格式对齐 lerobot_data_label，原子写入）。

    文件位置：media/annotations/{data_file_id}/episode_{idx}.json（MCAP 为 mcap.json）
    格式兼容字段：episode_id / task_name / init_scene_text / label_info.action_config
    扩展字段：subtasks（多子任务）、key_frames（关键帧）、annotator、updated_at
    """
    data_file = annotation.data_file
    out_dir = Path(settings.MEDIA_ROOT) / "annotations" / str(data_file.id)
    out_dir.mkdir(parents=True, exist_ok=True)
    if annotation.episode_index is None:
        file_name = "mcap.json"
    else:
        file_name = f"episode_{annotation.episode_index}.json"

    task_lines = [
        line.strip()
        for line in (annotation.task_text or "").split("\n")
        if line.strip()
    ]
    payload = {
        "episode_id": annotation.episode_index,
        "task_name": " / ".join(task_lines),
        "init_scene_text": annotation.init_scene_text or "",
        "label_info": {
            "action_config": [
                {
                    "start_frame": seg.get("start_frame"),
                    "end_frame": seg.get("end_frame"),
                    "skill": seg.get("skill", seg.get("action", "")),
                    "object": seg.get("object", ""),
                    "target": seg.get("target", ""),
                    "tool": seg.get("tool", ""),
                    "action_text": seg.get("action_text", ""),
                }
                for seg in (annotation.segments or [])
            ]
        },
        "subtasks": task_lines,
        "key_frames": annotation.keyframes or [],
        "annotator": annotation.annotator,
        "updated_at": annotation.updated_at.isoformat() if annotation.updated_at else None,
    }

    target = out_dir / file_name
    tmp = out_dir / (file_name + ".tmp")
    tmp.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    tmp.replace(target)  # 原子写
    return str(target.relative_to(Path(settings.MEDIA_ROOT)))


@require_http_methods(["GET", "POST", "DELETE"])
def annotations(request):
    """数据标注：GET 查询，POST 保存/更新，DELETE 删除（当前或全部）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    if request.method == "GET":
        raw_fid = str(request.GET.get("data_file", "")).strip()
        if not raw_fid.isdigit():
            return JsonResponse({"error": "data_file 参数错误"}, status=400)
        episode_index = request.GET.get("episode_index", "")
        episode_index = int(episode_index) if str(episode_index).lstrip("-").isdigit() else None

        annotation = Annotation.objects.filter(
            data_file_id=int(raw_fid), episode_index=episode_index
        ).first()
        if annotation is None:
            return JsonResponse({"annotation": None})
        return JsonResponse({"annotation": annotation.to_dict()})

    if request.method == "DELETE":
        raw_fid = str(request.GET.get("data_file", "")).strip()
        if not raw_fid.isdigit():
            data = _parse_json(request) or {}
            raw_fid = str(data.get("data_file_id", "")).strip()
        if not raw_fid.isdigit():
            return JsonResponse({"error": "data_file 参数错误"}, status=400)
        fid = int(raw_fid)

        # 区分：带 episode_index 删单条，带 confirm=true 删该数据全部，否则删单条
        episode_raw = request.GET.get("episode_index", None)
        if episode_raw is not None:
            episode_index = int(episode_raw) if str(episode_raw).lstrip("-").isdigit() else None
            deleted, _ = Annotation.objects.filter(
                data_file_id=fid, episode_index=episode_index
            ).delete()
        else:
            deleted, _ = Annotation.objects.filter(data_file_id=fid).delete()

        # 清理落盘 JSON
        json_dir = Path(settings.MEDIA_ROOT) / "annotations" / str(fid)
        if json_dir.is_dir():
            for jf in json_dir.glob("*.json"):
                jf.unlink(missing_ok=True)

        return JsonResponse({"status": "ok", "deleted": deleted})

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    raw_fid = data.get("data_file_id")
    if not isinstance(raw_fid, int) or not DataFile.objects.filter(id=raw_fid).exists():
        return JsonResponse({"error": "数据文件不存在"}, status=400)

    episode_index = data.get("episode_index")
    if episode_index is not None and not isinstance(episode_index, int):
        return JsonResponse({"error": "episode_index 参数错误"}, status=400)

    task_text = str(data.get("task_text", "")).strip()
    quality = str(data.get("quality", "")).strip()
    if quality and quality not in dict(Annotation.QUALITY_CHOICES):
        return JsonResponse({"error": "quality 参数错误"}, status=400)

    keyframes = data.get("keyframes") or []
    if not isinstance(keyframes, list):
        return JsonResponse({"error": "keyframes 参数错误"}, status=400)

    segments = data.get("segments") or []
    if not isinstance(segments, list):
        return JsonResponse({"error": "segments 参数错误"}, status=400)

    init_scene_text = str(data.get("init_scene_text", "")).strip()

    annotation, _created = Annotation.objects.update_or_create(
        data_file_id=raw_fid,
        episode_index=episode_index,
        defaults={
            "task_text": task_text,
            "quality": quality,
            "keyframes": keyframes,
            "segments": segments,
            "init_scene_text": init_scene_text,
            "annotator": request.user.username,
        },
    )
    json_path = _write_annotation_json(annotation)
    return JsonResponse(
        {"status": "ok", "annotation": annotation.to_dict(), "json_file": json_path}
    )


@require_http_methods(["GET"])
def preview_mcap_video(request, file_id):
    """提取 MCAP 视频通道并封装为 mp4 流（首次生成后缓存，支持 Range 播放）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data_file = DataFile.objects.filter(id=file_id).first()
    if data_file is None or data_file.file_type != "mcap":
        return JsonResponse({"error": "数据文件不存在"}, status=404)

    topic = request.GET.get("topic", "")
    if not topic:
        return JsonResponse({"error": "缺少 topic 参数"}, status=400)

    cache_dir = Path(settings.MEDIA_ROOT) / "exports"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_key = hashlib.md5(topic.encode("utf-8")).hexdigest()[:12]
    cache_path = cache_dir / f"{file_id}_{cache_key}.mp4"

    if not cache_path.exists():
        source = Path(settings.MEDIA_ROOT) / data_file.storage_path
        extracted = extract_channel_video(source, topic)
        if extracted is None:
            return JsonResponse({"error": "该通道没有视频数据"}, status=404)
        annexb, fps, video_format = extracted
        mp4_bytes = remux_annexb_to_mp4(annexb, fps, video_format or "h264")
        cache_path.write_bytes(mp4_bytes)

    return _range_file_response(request, cache_path, "video/mp4")


@login_required
@ensure_csrf_cookie
def collect_page(request):
    """渲染采集任务页 /collect（需登录）。"""
    return render(request, "collect.html")


@login_required
@ensure_csrf_cookie
def label_page(request):
    """渲染标注任务页 /label（需登录）。"""
    return render(request, "label.html")


@login_required
@ensure_csrf_cookie
def label_detail_page(request, task_id):
    """渲染标注任务详情页 /label/{id}（需登录）。"""
    return render(request, "label_detail.html")


@login_required
@ensure_csrf_cookie
def annotate_page(request, task_id, file_id):
    """渲染标注工作台 /label/{task_id}/annotate/{file_id}（需登录）。"""
    return render(
        request,
        "annotate.html",
        {"task_id": task_id, "file_id": file_id},
    )


@login_required
@ensure_csrf_cookie
def settings_projects_page(request):
    """渲染设置-项目管理页 /settings/projects（需登录）。"""
    return render(request, "settings_projects.html")


@login_required
@ensure_csrf_cookie
def settings_users_page(request):
    """渲染设置-用户管理页 /settings/users（需登录）。"""
    return render(request, "settings_users.html")


@login_required
@ensure_csrf_cookie
def collect_detail_page(request, task_id):
    """渲染采集任务数据详情页 /collect/{task_id}（需登录）。"""
    return render(request, "collect_detail.html", {"task_id": task_id})


@login_required
@ensure_csrf_cookie
def dict_page(request):
    """渲染字典管理页 /dicts（需登录）。"""
    return render(request, "dict.html")


def _vocab_usage_counts():
    """统计词条使用次数：技能/对象/目标/工具=分段引用，备注词=关键帧备注引用。"""
    skill_use = {}
    note_use = {}
    obj_use = {}
    target_use = {}
    for segs, notes in Annotation.objects.values_list("segments", "keyframes"):
        for seg in segs or []:
            for field, bag in (
                ("skill", skill_use),
                ("object", obj_use),
                ("target", target_use),
                ("tool", obj_use),  # 工具复用对象类词条，合并计数
            ):
                key = str(seg.get(field, "")).strip()
                if key:
                    bag[key] = bag.get(key, 0) + 1
        for kf in notes or []:
            key = str(kf.get("note", "")).strip()
            if key:
                note_use[key] = note_use.get(key, 0) + 1
    return skill_use, note_use, obj_use, target_use


def _require_dict_writer(request):
    """字典管理：除访客外均可增删改。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)
    profile = getattr(request.user, "profile", None)
    if profile is not None and profile.role == "guest":
        return JsonResponse({"error": "访客仅可查看字典"}, status=403)
    return None


@require_http_methods(["GET", "POST"])
def label_vocab(request):
    """标注字典：GET 查询（含使用次数），POST 创建词条。除访客外可创建。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    if request.method == "GET":
        category = str(request.GET.get("category", "")).strip()
        queryset = LabelVocab.objects.all()
        if category in dict(LabelVocab.CATEGORY_CHOICES):
            queryset = queryset.filter(category=category)
        skill_use, note_use, obj_use, target_use = _vocab_usage_counts()
        items = []
        for v in queryset:
            item = v.to_dict()
            if v.category == "skill":
                item["use_count"] = skill_use.get(v.value, 0)
            elif v.category == "note":
                item["use_count"] = note_use.get(v.value, 0)
            elif v.category == "object":
                item["use_count"] = obj_use.get(v.value, 0)
            elif v.category == "target":
                item["use_count"] = target_use.get(v.value, 0)
            else:
                item["use_count"] = 0
            items.append(item)
        return JsonResponse({"items": items})

    denied = _require_dict_writer(request)
    if denied is not None:
        return denied

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    category = str(data.get("category", "")).strip()
    if category not in dict(LabelVocab.CATEGORY_CHOICES):
        return JsonResponse({"error": "词类参数错误"}, status=400)
    value = str(data.get("value", "")).strip()
    if not value:
        return JsonResponse({"error": "名称不能为空"}, status=400)
    if len(value) > 128:
        return JsonResponse({"error": "名称过长"}, status=400)

    vocab, created = LabelVocab.objects.get_or_create(
        category=category,
        value=value,
        defaults={
            "name_en": str(data.get("name_en", "")).strip(),
            "description": str(data.get("description", "")).strip(),
            "color": str(data.get("color", "")).strip(),
            "template": str(data.get("template", "")).strip(),
            "created_by": request.user.username,
        },
    )
    return JsonResponse(
        {
            "status": "ok",
            "created": created,
            "message": "词条已创建" if created else "词条已存在",
            "vocab": vocab.to_dict(),
        }
    )


@require_http_methods(["POST"])
def label_vocab_update(request):
    """编辑字典词条（名称/英文名/描述/颜色）。除访客外可操作。"""
    denied = _require_dict_writer(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    raw_id = data.get("id")
    if raw_id is None or not str(raw_id).isdigit():
        return JsonResponse({"error": "词条参数错误"}, status=400)
    vocab = LabelVocab.objects.filter(id=int(raw_id)).first()
    if vocab is None:
        return JsonResponse({"error": "词条不存在"}, status=404)

    if "value" in data:
        value = str(data.get("value", "")).strip()
        if not value:
            return JsonResponse({"error": "名称不能为空"}, status=400)
        if (
            LabelVocab.objects.filter(category=vocab.category, value=value)
            .exclude(id=vocab.id)
            .exists()
        ):
            return JsonResponse({"error": "同类型下名称已存在"}, status=400)
        vocab.value = value
    if "name_en" in data:
        vocab.name_en = str(data.get("name_en", "")).strip()
    if "description" in data:
        vocab.description = str(data.get("description", "")).strip()
    if "color" in data:
        vocab.color = str(data.get("color", "")).strip()
    if "template" in data:
        vocab.template = str(data.get("template", "")).strip()
    vocab.save()
    return JsonResponse({"status": "ok", "message": "词条已更新", "vocab": vocab.to_dict()})


@require_http_methods(["POST"])
def label_vocab_delete(request):
    """删除字典词条（支持批量 ids）。除访客外可操作。"""
    denied = _require_dict_writer(request)
    if denied is not None:
        return denied
    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)
    ids = [int(i) for i in (data.get("ids") or []) if str(i).isdigit()]
    if not ids:
        return JsonResponse({"error": "请选择要删除的词条"}, status=400)
    deleted, _ = LabelVocab.objects.filter(id__in=ids).delete()
    return JsonResponse({"status": "ok", "message": f"已删除 {deleted} 个词条", "deleted": deleted})


@require_http_methods(["GET"])
def collect_options(request):
    """创建采集任务所需的选项：项目、采集员、机器人设备。

    传 project 参数时，采集员仅返回该项目中「采集员」角色的成员。
    """
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    User = get_user_model()
    raw_project = str(request.GET.get("project", "")).strip()
    user_qs = User.objects.filter(is_active=True)
    if raw_project.isdigit():
        collector_ids = UserProfile.objects.filter(
            projects__id=int(raw_project), role="collector"
        ).values_list("user_id", flat=True)
        user_qs = user_qs.filter(id__in=collector_ids)
    collectors = [
        {"id": u.id, "name": u.first_name or u.username}
        for u in user_qs.order_by("username")
    ]
    devices = [d.to_dict() for d in RobotDevice.objects.all()]
    project_qs = Project.objects.all()
    if not _is_project_manager(request.user):
        profile = getattr(request.user, "profile", None)
        if profile is not None:
            project_qs = project_qs.filter(id__in=profile.projects.values_list("id", flat=True))
        else:
            project_qs = project_qs.none()
    projects = [p.to_dict() for p in project_qs]
    return JsonResponse(
        {"collectors": collectors, "devices": devices, "projects": projects}
    )


COLLECT_STATUS_KEYS = ["pending", "working", "to_check", "check_failed", "check_passed", "submitted"]


@require_http_methods(["GET", "POST"])
def collect_tasks(request):
    """采集任务：GET 列表（含状态统计），POST 创建任务（含采集步骤）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    if request.method == "GET":
        keyword = str(request.GET.get("keyword", "")).strip()
        collector = str(request.GET.get("collector", "")).strip()
        status = str(request.GET.get("status", "")).strip()
        raw_project = str(request.GET.get("project", "")).strip()

        queryset = CollectionTask.objects.select_related(
            "project", "collector", "device"
        ).prefetch_related("steps")
        if keyword:
            queryset = queryset.filter(name__icontains=keyword)
        if collector:
            queryset = queryset.filter(collector__username=collector)
        if status in COLLECT_STATUS_KEYS:
            queryset = queryset.filter(status=status)
        if raw_project and raw_project.isdigit():
            queryset = queryset.filter(project_id=int(raw_project))

        stats = {"all": CollectionTask.objects.count()}
        for key in COLLECT_STATUS_KEYS:
            stats[key] = CollectionTask.objects.filter(status=key).count()

        raw_page = request.GET.get("page", "1")
        raw_page_size = request.GET.get("page_size", "100")
        try:
            page = max(1, int(raw_page))
        except (TypeError, ValueError):
            page = 1
        try:
            page_size = int(raw_page_size)
        except (TypeError, ValueError):
            page_size = 100
        page_size = max(1, min(page_size, 200))

        total = queryset.count()
        start = (page - 1) * page_size
        page_tasks = list(queryset[start : start + page_size])
        # 进度 = 真实关联数据条数；进度>0 自动纠正状态（补偿历史数据）
        for t in page_tasks:
            _sync_collect_task_progress(t)
        items = [t.to_dict() for t in page_tasks]
        for item in items:
            item["collected_count"] = DataFile.objects.filter(
                collect_task_id=item["id"]
            ).count()
        return JsonResponse(
            {"items": items, "total": total, "page": page, "page_size": page_size, "stats": stats}
        )

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    name = str(data.get("name", "")).strip()
    if not name:
        return JsonResponse({"error": "任务名称不能为空"}, status=400)

    def _optional_id(key):
        raw = data.get(key)
        return int(raw) if raw not in (None, "", 0, "0") else None

    project_id = _optional_id("project_id")
    collector_id = _optional_id("collector_id")
    device_id = _optional_id("device_id")

    try:
        target_count = max(1, int(data.get("target_count", 1)))
    except (TypeError, ValueError):
        return JsonResponse({"error": "采集数量必须为正整数"}, status=400)
    try:
        avg_duration = max(1, int(data.get("avg_duration", 60)))
    except (TypeError, ValueError):
        return JsonResponse({"error": "平均时长必须为正整数"}, status=400)

    steps = data.get("steps") or []
    if not isinstance(steps, list):
        return JsonResponse({"error": "steps 参数错误"}, status=400)

    task = CollectionTask.objects.create(
        name=name,
        project_id=project_id,
        collector_id=collector_id,
        device_id=device_id,
        remote_teleop=bool(data.get("remote_teleop")),
        target_count=target_count,
        avg_duration=avg_duration,
        note=str(data.get("note", "")).strip(),
        initial_scene=str(data.get("initial_scene", "")).strip(),
        status="pending",
    )

    step_objs = []
    for index, step in enumerate(steps):
        if not isinstance(step, dict):
            continue
        action = str(step.get("action", "")).strip()
        if not action:
            continue
        step_objs.append(
            TaskStep(
                task=task,
                order=index + 1,
                action=action,
                object_name=str(step.get("object_name", "")).strip(),
                target_name=str(step.get("target_name", "")).strip(),
                note=str(step.get("note", "")).strip(),
            )
        )
    if step_objs:
        TaskStep.objects.bulk_create(step_objs)

    task = CollectionTask.objects.select_related(
        "project", "collector", "device"
    ).prefetch_related("steps").get(id=task.id)
    return JsonResponse({"status": "ok", "message": "采集任务创建成功", "task": task.to_dict()})


LABEL_STATUS_KEYS = ["pending", "working", "to_check", "check_failed", "check_passed", "submitted"]


@require_http_methods(["GET"])
def label_tasks(request):
    """标注任务列表（含状态统计），供标注主页面卡片视图展示。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    keyword = str(request.GET.get("keyword", "")).strip()
    labeler = str(request.GET.get("labeler", "")).strip()
    reviewer = str(request.GET.get("reviewer", "")).strip()
    tag = str(request.GET.get("tag", "")).strip()
    status = str(request.GET.get("status", "")).strip()
    raw_project = str(request.GET.get("project", "")).strip()

    queryset = LabelTask.objects.select_related(
        "project", "collect_task", "labeler", "reviewer"
    )
    if keyword:
        queryset = queryset.filter(name__icontains=keyword)
    if labeler:
        queryset = queryset.filter(labeler__username=labeler)
    if reviewer:
        queryset = queryset.filter(reviewer__username=reviewer)
    if tag:
        queryset = queryset.filter(tags__contains=tag)
    if status in LABEL_STATUS_KEYS:
        queryset = queryset.filter(status=status)
    if raw_project and raw_project.isdigit():
        queryset = queryset.filter(project_id=int(raw_project))

    stats = {"all": LabelTask.objects.count()}
    for key in LABEL_STATUS_KEYS:
        stats[key] = LabelTask.objects.filter(status=key).count()

    raw_page = request.GET.get("page", "1")
    raw_page_size = request.GET.get("page_size", "100")
    try:
        page = max(1, int(raw_page))
    except (TypeError, ValueError):
        page = 1
    try:
        page_size = int(raw_page_size)
    except (TypeError, ValueError):
        page_size = 100
    page_size = max(1, min(page_size, 200))

    total = queryset.count()
    start = (page - 1) * page_size
    items = [t.to_dict() for t in queryset[start : start + page_size]]
    return JsonResponse(
        {"items": items, "total": total, "page": page, "page_size": page_size, "stats": stats}
    )


@require_http_methods(["GET"])
def label_options(request):
    """标注页筛选/创建所需选项：标注员、审核员、标签。

    传 project 参数时，用户列表仅返回所属该项目的成员（标注员/审核员与项目关联）。
    """
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    User = get_user_model()
    raw_project = str(request.GET.get("project", "")).strip()
    user_qs = User.objects.filter(is_active=True)
    if raw_project.isdigit():
        member_ids = UserProfile.objects.filter(
            projects__id=int(raw_project)
        ).values_list("user_id", flat=True)
        user_qs = user_qs.filter(id__in=member_ids)
    profile_roles = dict(
        UserProfile.objects.filter(user_id__in=user_qs.values_list("id", flat=True))
        .values_list("user_id", "role")
    )
    users = [
        {
            "id": u.id,
            "name": u.first_name or u.username,
            "username": u.username,
            "role": profile_roles.get(u.id, "guest"),
        }
        for u in user_qs.order_by("username")
    ]

    tag_set = set()
    for tags in LabelTask.objects.values_list("tags", flat=True):
        for item in tags or []:
            tag_set.add(item)

    projects = [p.to_dict() for p in Project.objects.all()]
    collect_tasks = [
        {"id": t.id, "name": t.name} for t in CollectionTask.objects.all()
    ]

    return JsonResponse(
        {
            "users": users,
            "tags": sorted(tag_set),
            "projects": projects,
            "collect_tasks": collect_tasks,
        }
    )


@require_http_methods(["GET"])
def label_available_data(request):
    """指定项目下未被标注任务占用的数据列表，供创建任务时选择。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    raw_project = str(request.GET.get("project", "")).strip()
    queryset = DataFile.objects.all()
    if raw_project and raw_project.isdigit():
        queryset = queryset.filter(project_id=int(raw_project))

    used_ids = set(
        LabelTask.objects.values_list("data_files__id", flat=True)
    ) - {None}
    used_count = queryset.filter(id__in=used_ids).count()
    queryset = queryset.exclude(id__in=used_ids)

    items = [
        {
            "id": f.id,
            "name": f.name,
            "file_type": f.file_type,
            "size_bytes": f.size_bytes,
            "duration_s": f.duration_s,
            "project": f.project.name if f.project_id else None,
            "collect_task": f.collect_task.name if f.collect_task_id else None,
            "uploaded_at": f.created_at.isoformat() if f.created_at else None,
        }
        for f in queryset[:200]
    ]
    return JsonResponse({"total": len(items), "used_count": used_count, "items": items})


@require_http_methods(["POST"])
def create_label_task(request):
    """创建标注任务（含关联数据）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    name = str(data.get("name", "")).strip()
    if not name:
        return JsonResponse({"error": "任务名称不能为空"}, status=400)

    raw_project = data.get("project_id")
    project_id = int(raw_project) if raw_project not in (None, "", 0, "0") else None
    if project_id is None:
        return JsonResponse({"error": "请选择项目"}, status=400)

    def _optional_id(key):
        raw = data.get(key)
        return int(raw) if raw not in (None, "", 0, "0") else None

    labeler_id = _optional_id("labeler_id")
    if labeler_id is None:
        return JsonResponse({"error": "请选择标注员"}, status=400)

    data_ids = data.get("data_file_ids") or []
    if not isinstance(data_ids, list) or not data_ids:
        return JsonResponse({"error": "请选择要标注的数据"}, status=400)
    id_list = [int(item) for item in data_ids if str(item).isdigit()]
    if not id_list:
        return JsonResponse({"error": "请选择要标注的数据"}, status=400)

    task = LabelTask.objects.create(
        name=name,
        project_id=project_id,
        labeler_id=labeler_id,
        reviewer_id=_optional_id("reviewer_id"),
        status="pending",
        total_count=len(id_list),
        done_count=0,
    )
    task.data_files.set(id_list)

    task = LabelTask.objects.select_related(
        "project", "collect_task", "labeler", "reviewer"
    ).prefetch_related("data_files").get(id=task.id)
    return JsonResponse(
        {"status": "ok", "message": "标注任务创建成功", "task": task.to_dict()}
    )


@require_http_methods(["GET"])
def label_task_cover(request, task_id):
    """标注任务卡片封面：从关联数据视频截取一帧（首次生成后缓存）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    task = LabelTask.objects.filter(id=task_id).prefetch_related("data_files").first()
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)

    cache_dir = Path(settings.MEDIA_ROOT) / "exports"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_path = cache_dir / f"cover_{task_id}.jpg"

    if not cache_path.exists():
        from .thumbnail import build_task_cover

        entries = [
            (f.file_type, Path(settings.MEDIA_ROOT) / f.storage_path)
            for f in task.data_files.all()
        ]
        jpeg = build_task_cover(entries)
        if jpeg is None:
            return JsonResponse({"error": "暂无视频封面"}, status=404)
        cache_path.write_bytes(jpeg)

    return FileResponse(open(cache_path, "rb"), content_type="image/jpeg")


@require_http_methods(["GET"])
def label_task_detail(request, task_id):
    """标注任务详情：任务信息 + 关联数据明细（标注数量/检查结果等）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    task = (
        LabelTask.objects.filter(id=task_id)
        .select_related("project", "collect_task", "labeler", "reviewer")
        .prefetch_related("data_files")
        .first()
    )
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)

    checks = {
        c.data_file_id: c.status
        for c in TaskDataCheck.objects.filter(task=task)
    }
    check_passed = 0
    check_failed = 0
    files = []
    for f in task.data_files.order_by("id"):
        check_result = checks.get(f.id)
        if check_result == "pass":
            check_passed += 1
        elif check_result == "fail":
            check_failed += 1
        files.append(
            {
                "id": f.id,
                "name": f.name,
                "file_type": f.file_type,
                "duration_s": f.duration_s,
                "label_count": f.annotations.count(),
                "label_duration_s": None,
                "check_result": check_result,
                "has_annotation": f.annotations.exists(),
            }
        )

    return JsonResponse(
        {
            "task": task.to_dict(),
            "files": files,
            "stats": {
                "total": len(files),
                "check_passed": check_passed,
                "check_failed": check_failed,
            },
        }
    )


@require_http_methods(["POST"])
def label_task_check(request):
    """设置任务数据的质检结果（pass 合格 / fail 不合格 / 空串重置）。

    当前任何登录用户均可操作，权限控制后续统一接入。
    """
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    def _sync_task_check_status(t):
        """根据数据检查结果汇总更新任务流程状态（双向联动）。"""
        total = t.data_files.count()
        if total == 0:
            return
        check_map = dict(
            TaskDataCheck.objects.filter(task=t).values_list("data_file_id", "status")
        )
        if any(s == "fail" for s in check_map.values()):
            new_status = "check_failed"
        elif len(check_map) == total and all(s == "pass" for s in check_map.values()):
            new_status = "check_passed"
        else:
            new_status = "to_check"
        if t.status != new_status:
            t.status = new_status
            t.save(update_fields=["status", "updated_at"])

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    raw_task = data.get("task_id")
    if raw_task is None or not str(raw_task).isdigit():
        return JsonResponse({"error": "任务参数错误"}, status=400)
    task = LabelTask.objects.filter(id=int(raw_task)).first()
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)

    ids = data.get("data_file_ids") or []
    if not isinstance(ids, list) or not ids:
        return JsonResponse({"error": "请选择要操作的数据"}, status=400)
    id_list = [int(item) for item in ids if str(item).isdigit()]
    if not id_list:
        return JsonResponse({"error": "请选择要操作的数据"}, status=400)

    status = str(data.get("status", "")).strip()
    if status not in ("", "pass", "fail"):
        return JsonResponse({"error": "检查结果参数错误"}, status=400)

    if status == "":
        deleted, _ = TaskDataCheck.objects.filter(
            task=task, data_file_id__in=id_list
        ).delete()
        _sync_task_check_status(task)
        return JsonResponse(
            {
                "status": "ok",
                "message": f"已重置 {len(id_list)} 条检查结果",
                "reset": len(id_list),
                "task_status": task.status,
                "task_status_display": task.get_status_display(),
            }
        )

    for data_id in id_list:
        TaskDataCheck.objects.update_or_create(
            task=task,
            data_file_id=data_id,
            defaults={"status": status, "checked_by": request.user.username},
        )
    _sync_task_check_status(task)
    label = "合格" if status == "pass" else "不合格"
    return JsonResponse(
        {
            "status": "ok",
            "message": f"已标记 {len(id_list)} 条为{label}",
            "updated": len(id_list),
            "task_status": task.status,
            "task_status_display": task.get_status_display(),
        }
    )


@require_http_methods(["POST"])
def delete_label_tasks(request):
    """批量删除标注任务。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    ids = data.get("ids") or []
    if not isinstance(ids, list) or not ids:
        return JsonResponse({"error": "请选择要删除的任务"}, status=400)

    id_list = [int(item) for item in ids if str(item).isdigit()]
    if not id_list:
        return JsonResponse({"error": "请选择要删除的任务"}, status=400)

    exports_dir = Path(settings.MEDIA_ROOT) / "exports"
    for task_id in id_list:
        if exports_dir.is_dir():
            (exports_dir / f"cover_{task_id}.jpg").unlink(missing_ok=True)

    result = LabelTask.objects.filter(id__in=id_list).delete()
    deleted = result[1].get("core.LabelTask", 0)
    return JsonResponse(
        {"status": "ok", "message": f"已删除 {deleted} 个标注任务", "deleted": deleted}
    )


@require_http_methods(["POST"])
def update_label_task(request):
    """更新标注任务信息（名称、项目、采集任务、标注员、审核员、标签、进度）。"""
    if not request.user.is_authenticated:
        return JsonResponse({"error": "请先登录"}, status=401)

    data = _parse_json(request)
    if data is None:
        return JsonResponse({"error": "请求体必须是合法 JSON"}, status=400)

    raw_id = data.get("id")
    if raw_id is None or not str(raw_id).isdigit():
        return JsonResponse({"error": "任务参数错误"}, status=400)

    task = LabelTask.objects.filter(id=int(raw_id)).first()
    if task is None:
        return JsonResponse({"error": "任务不存在"}, status=404)

    if "name" in data:
        name = str(data.get("name", "")).strip()
        if not name:
            return JsonResponse({"error": "任务名称不能为空"}, status=400)
        task.name = name

    def _optional_id(key):
        # key 形如 project_id / labeler_id；未传字段保持原值，显式传空才清空
        if key not in data:
            return getattr(task, key, None)
        raw = data.get(key)
        return int(raw) if raw not in (None, "", 0, "0") else None

    task.project_id = _optional_id("project_id")
    task.collect_task_id = _optional_id("collect_task_id")
    task.labeler_id = _optional_id("labeler_id")
    task.reviewer_id = _optional_id("reviewer_id")

    status = str(data.get("status", "")).strip()
    if status and status in LABEL_STATUS_KEYS:
        task.status = status
        # 反向联动：检查结论状态同步到每条数据的检查结果
        if status in ("check_failed", "check_passed"):
            mapped = "fail" if status == "check_failed" else "pass"
            for df in task.data_files.all():
                TaskDataCheck.objects.update_or_create(
                    task=task,
                    data_file=df,
                    defaults={"status": mapped, "checked_by": request.user.username},
                )
        elif status == "to_check":
            TaskDataCheck.objects.filter(task=task).delete()

    tags = data.get("tags")
    if isinstance(tags, list):
        task.tags = [str(item).strip() for item in tags if str(item).strip()]

    if "done_count" in data:
        try:
            task.done_count = max(0, int(data.get("done_count")))
        except (TypeError, ValueError):
            return JsonResponse({"error": "已完成标注数格式错误"}, status=400)
    if "total_count" in data:
        try:
            task.total_count = max(0, int(data.get("total_count")))
        except (TypeError, ValueError):
            return JsonResponse({"error": "标注总数格式错误"}, status=400)

    task.save()
    cover_path = Path(settings.MEDIA_ROOT) / "exports" / f"cover_{task.id}.jpg"
    cover_path.unlink(missing_ok=True)
    return JsonResponse({"status": "ok", "message": "任务信息已更新", "task": task.to_dict()})
