from django.db import models


class Project(models.Model):
    """数据项目：数据集按项目组织，项目名展示于数据页项目栏。"""

    name = models.CharField("项目名", max_length=128, unique=True)
    pinned = models.BooleanField("置顶", default=False)
    created_at = models.DateTimeField("创建时间", auto_now_add=True)

    class Meta:
        ordering = ["-pinned", "-created_at"]
        verbose_name = "项目"
        verbose_name_plural = "项目"

    def __str__(self):
        return self.name

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "pinned": self.pinned,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }

    def to_detail_dict(self):
        """项目卡片：含任务/数据/用户统计。"""
        label_tasks = LabelTask.objects.filter(project=self)
        data_count = DataFile.objects.filter(project=self).count()
        # 用户数 = 项目真实成员数（与人员弹窗一致）
        user_count = UserProfile.objects.filter(projects=self).count()
        return {
            "id": self.id,
            "name": self.name,
            "pinned": self.pinned,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "task_count": label_tasks.count(),
            "data_count": data_count,
            "user_count": user_count,
        }


class UserProfile(models.Model):
    """用户档案：平台账号角色与所属项目（账号由管理员创建，不开放注册）。"""

    ROLE_CHOICES = [
        ("admin", "管理员"),
        ("guest", "访客"),
        ("collector", "采集员"),
        ("labeler", "标注员"),
        ("reviewer", "审核员（质检员）"),
        ("manager", "项目经理"),
    ]

    user = models.OneToOneField(
        "auth.User",
        on_delete=models.CASCADE,
        related_name="profile",
        verbose_name="账号",
    )
    role = models.CharField("角色", max_length=16, choices=ROLE_CHOICES, default="guest")
    session_key = models.CharField("登录会话", max_length=40, blank=True, default="")
    projects = models.ManyToManyField(
        Project,
        blank=True,
        related_name="member_profiles",
        verbose_name="所属项目",
    )
    created_at = models.DateTimeField("创建时间", auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "用户档案"
        verbose_name_plural = "用户档案"

    def __str__(self):
        return f"{self.user.username}({self.get_role_display()})"

    def to_dict(self):
        return {
            "id": self.user_id,
            "username": self.user.username,
            "role": self.role,
            "role_display": self.get_role_display(),
            "projects": [p.name for p in self.projects.all()],
            "project_ids": list(self.projects.values_list("id", flat=True)),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class EventLog(models.Model):
    """系统事件日志：记录 WebSocket 交互与广播消息。"""

    EVENT_TYPE_CHOICES = [
        ("echo", "Echo"),
        ("broadcast", "广播"),
        ("system", "系统"),
    ]

    event_type = models.CharField(
        "事件类型", max_length=32, choices=EVENT_TYPE_CHOICES, default="system"
    )
    message = models.TextField("消息内容")
    created_at = models.DateTimeField("创建时间", auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "事件日志"
        verbose_name_plural = "事件日志"

    def __str__(self):
        return f"[{self.event_type}] {self.message[:40]}"

    def to_dict(self):
        return {
            "id": self.id,
            "event_type": self.event_type,
            "message": self.message,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class DataFile(models.Model):
    """数据文件：上传成功并保存在服务端的数据实体，供数据页展示与后续浏览。"""

    FILE_TYPE_CHOICES = [
        ("mcap", "MCAP文件"),
        ("lerobot", "LeRobot文件夹"),
    ]

    name = models.CharField("数据名称", max_length=255)
    file_type = models.CharField("数据类型", max_length=16, choices=FILE_TYPE_CHOICES)
    size_bytes = models.BigIntegerField("大小（字节）", default=0)
    duration_s = models.FloatField("时长（秒）", null=True, blank=True)
    storage_path = models.CharField("服务端存储路径", max_length=500)
    project = models.ForeignKey(
        Project,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        verbose_name="所属项目",
    )
    uploader = models.CharField("上传者", max_length=150, blank=True, default="")
    collect_task = models.ForeignKey(
        "CollectionTask",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="data_files",
        verbose_name="采集任务",
    )
    created_at = models.DateTimeField("上传时间", auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "数据文件"
        verbose_name_plural = "数据文件"

    def __str__(self):
        return f"{self.name} ({self.file_type})"

    def to_dataset_dict(self):
        annotation = self.annotations.order_by("-updated_at").first()
        label_count = self.annotations.count()
        label_task = self.label_tasks.order_by("id").first()
        return {
            "id": self.id,
            "name": self.name,
            "size_bytes": self.size_bytes,
            "upload_type": self.file_type,
            "duration_s": self.duration_s,
            "project": self.project.name if self.project_id else None,
            "uploader": self.uploader or None,
            "uploaded_at": self.created_at.isoformat() if self.created_at else None,
            "collection_task": self.collect_task.name if self.collect_task_id else None,
            "assigned": label_task is not None,
            "label_task": label_task.name if label_task else None,
            "label_count": label_count,
            "quality": annotation.quality if annotation else None,
            "has_annotation": label_count > 0,
            "qa_result": None,
        }


class Annotation(models.Model):
    """数据标注：记录预览平台上的具身智能数据标注（任务描述、质量、关键帧）。"""

    QUALITY_CHOICES = [
        ("valid", "有效"),
        ("invalid", "无效"),
        ("error", "错误"),
    ]

    data_file = models.ForeignKey(
        DataFile,
        on_delete=models.CASCADE,
        related_name="annotations",
        verbose_name="数据文件",
    )
    episode_index = models.IntegerField("Episode 序号", null=True, blank=True)
    task_text = models.TextField("任务描述", blank=True, default="")
    quality = models.CharField(
        "数据质量", max_length=16, choices=QUALITY_CHOICES, blank=True, default=""
    )
    keyframes = models.JSONField("关键帧标记", default=list, blank=True)
    segments = models.JSONField("阶段分段", default=list, blank=True)
    init_scene_text = models.TextField("初始场景描述", blank=True, default="")
    annotator = models.CharField("标注人", max_length=150, blank=True, default="")
    created_at = models.DateTimeField("创建时间", auto_now_add=True)
    updated_at = models.DateTimeField("更新时间", auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        unique_together = [("data_file", "episode_index")]
        verbose_name = "数据标注"
        verbose_name_plural = "数据标注"

    def __str__(self):
        return f"Annotation(data_file={self.data_file_id}, episode={self.episode_index})"

    def to_dict(self):
        return {
            "id": self.id,
            "data_file_id": self.data_file_id,
            "episode_index": self.episode_index,
            "task_text": self.task_text,
            "quality": self.quality,
            "keyframes": self.keyframes or [],
            "segments": self.segments or [],
            "init_scene_text": self.init_scene_text,
            "annotator": self.annotator,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class UploadRecord(models.Model):
    """上传记录：记录每次上传的文件、类型、大小与校验结果（含失败记录）。"""

    UPLOAD_TYPE_CHOICES = [
        ("mcap", "MCAP文件"),
        ("lerobot", "LeRobot文件夹"),
    ]
    STATUS_CHOICES = [
        ("success", "成功"),
        ("failed", "失败"),
    ]

    filename = models.CharField("文件名", max_length=255)
    upload_type = models.CharField("上传类型", max_length=16, choices=UPLOAD_TYPE_CHOICES)
    size_bytes = models.BigIntegerField("文件大小（字节）", default=0)
    status = models.CharField("上传结果", max_length=16, choices=STATUS_CHOICES)
    message = models.TextField("结果信息", blank=True, default="")
    uploader = models.CharField("上传者", max_length=150, blank=True, default="")
    session_key = models.CharField("登录会话标识", max_length=64, blank=True, default="")
    data_file = models.ForeignKey(
        DataFile,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="records",
        verbose_name="关联数据文件",
    )
    project = models.ForeignKey(
        Project,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        verbose_name="所属项目",
    )
    created_at = models.DateTimeField("上传时间", auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "上传记录"
        verbose_name_plural = "上传记录"

    def __str__(self):
        return f"[{self.upload_type}] {self.filename} ({self.status})"

    def to_dict(self):
        return {
            "id": self.id,
            "filename": self.filename,
            "upload_type": self.upload_type,
            "size_bytes": self.size_bytes,
            "status": self.status,
            "message": self.message,
            "uploader": self.uploader,
            "project_id": self.project_id,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class RobotDevice(models.Model):
    """机器人设备：采集任务绑定的机器人。"""

    name = models.CharField("设备名称", max_length=128, unique=True)
    model = models.CharField("设备型号", max_length=128, blank=True, default="")
    status = models.CharField("状态", max_length=16, blank=True, default="idle")
    created_at = models.DateTimeField("创建时间", auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "机器人设备"
        verbose_name_plural = "机器人设备"

    def __str__(self):
        return self.name

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "model": self.model,
            "status": self.status,
        }


class CollectionTask(models.Model):
    """采集任务：由采集员按剧本步骤采集具身智能数据。"""

    STATUS_CHOICES = [
        ("pending", "待开始"),
        ("working", "工作中"),
        ("to_check", "待检查"),
        ("check_failed", "检查不合格"),
        ("check_passed", "检查合格"),
        ("submitted", "提交数据"),
    ]

    name = models.CharField("任务名", max_length=255)
    project = models.ForeignKey(
        Project,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="collect_tasks",
        verbose_name="项目",
    )
    collector = models.ForeignKey(
        "auth.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="collect_tasks",
        verbose_name="采集员",
    )
    device = models.ForeignKey(
        RobotDevice,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="collect_tasks",
        verbose_name="机器人设备",
    )
    remote_teleop = models.BooleanField("启用远程遥操作", default=False)
    target_count = models.IntegerField("采集数量（条）", default=1)
    avg_duration = models.IntegerField("平均时长（秒）", default=60)
    note = models.TextField("任务备注", blank=True, default="")
    initial_scene = models.CharField("初始场景", max_length=255, blank=True, default="")
    status = models.CharField(
        "任务状态", max_length=16, choices=STATUS_CHOICES, default="pending"
    )
    collected_count = models.IntegerField("已采集条数", default=0)
    created_at = models.DateTimeField("创建时间", auto_now_add=True)
    updated_at = models.DateTimeField("更新时间", auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "采集任务"
        verbose_name_plural = "采集任务"

    def __str__(self):
        return self.name

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "project": self.project.name if self.project_id else None,
            "project_id": self.project_id,
            "collector": self.collector.username if self.collector_id else None,
            "collector_id": self.collector_id,
            "device": self.device.name if self.device_id else None,
            "device_id": self.device_id,
            "remote_teleop": self.remote_teleop,
            "target_count": self.target_count,
            "avg_duration": self.avg_duration,
            "note": self.note,
            "initial_scene": self.initial_scene,
            "status": self.status,
            "status_display": self.get_status_display(),
            "collected_count": self.collected_count,
            "actions": [step.action for step in self.steps.all()],
            "steps": [step.to_dict() for step in self.steps.all()],
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class LabelTask(models.Model):
    """标注任务：由标注员完成数据标注、审核员检查的卡片式任务。"""

    STATUS_CHOICES = [
        ("pending", "待开始"),
        ("working", "工作中"),
        ("to_check", "待检查"),
        ("check_failed", "检查不合格"),
        ("check_passed", "检查合格"),
        ("submitted", "提交数据"),
    ]

    name = models.CharField("任务名", max_length=255)
    project = models.ForeignKey(
        Project,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="label_tasks",
        verbose_name="项目",
    )
    collect_task = models.ForeignKey(
        CollectionTask,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="label_tasks",
        verbose_name="采集任务",
    )
    labeler = models.ForeignKey(
        "auth.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="label_tasks_as_labeler",
        verbose_name="标注员",
    )
    reviewer = models.ForeignKey(
        "auth.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="label_tasks_as_reviewer",
        verbose_name="审核员",
    )
    status = models.CharField(
        "任务状态", max_length=16, choices=STATUS_CHOICES, default="pending"
    )
    done_count = models.IntegerField("已完成标注数", default=0)
    total_count = models.IntegerField("标注总数", default=0)
    tags = models.JSONField("标签", default=list, blank=True)
    data_files = models.ManyToManyField(
        DataFile,
        blank=True,
        related_name="label_tasks",
        verbose_name="关联数据",
    )
    created_at = models.DateTimeField("创建时间", auto_now_add=True)
    updated_at = models.DateTimeField("更新时间", auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "标注任务"
        verbose_name_plural = "标注任务"

    def __str__(self):
        return self.name

    def to_dict(self):
        return {
            "id": self.id,
            "name": self.name,
            "project": self.project.name if self.project_id else None,
            "project_id": self.project_id,
            "collect_task": self.collect_task.name if self.collect_task_id else None,
            "collect_task_id": self.collect_task_id,
            "labeler": self.labeler.username if self.labeler_id else None,
            "labeler_id": self.labeler_id,
            "reviewer": self.reviewer.username if self.reviewer_id else None,
            "reviewer_id": self.reviewer_id,
            "status": self.status,
            "status_display": self.get_status_display(),
            "done_count": self.done_count,
            "total_count": self.total_count,
            "tags": self.tags or [],
            "data_file_ids": [f.id for f in self.data_files.all()],
            "data_file_count": self.data_files.count(),
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class LabelVocab(models.Model):
    """标注字典：技能/对象/目标/备注词，全局共用，标注时引用保证口径一致。"""

    CATEGORY_CHOICES = [
        ("skill", "技能"),
        ("object", "对象"),
        ("target", "目标"),
        ("note", "备注词"),
    ]

    category = models.CharField("词类", max_length=16, choices=CATEGORY_CHOICES)
    value = models.CharField("名称", max_length=128)
    name_en = models.CharField("英文名", max_length=128, blank=True, default="")
    description = models.TextField("描述", blank=True, default="")
    color = models.CharField("颜色", max_length=16, blank=True, default="")
    template = models.CharField(
        "句式模板", max_length=255, blank=True, default="",
        help_text="技能类句式模板，占位符 {object}/{target}/{tool}，如：抓取{object}",
    )
    created_by = models.CharField("创建人", max_length=150, blank=True, default="")
    created_at = models.DateTimeField("创建时间", auto_now_add=True)

    class Meta:
        ordering = ["category", "id"]
        unique_together = [("category", "value")]
        verbose_name = "标注字典"
        verbose_name_plural = "标注字典"

    def __str__(self):
        return f"[{self.category}] {self.value}"

    def to_dict(self):
        return {
            "id": self.id,
            "category": self.category,
            "value": self.value,
            "name_en": self.name_en,
            "description": self.description,
            "color": self.color,
            "template": self.template,
            "created_by": self.created_by,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class CollectionDataCheck(models.Model):
    """采集数据检查结果：质检员对每条采集数据打合格/不合格标签（不合格附原因）。"""

    STATUS_CHOICES = [
        ("pass", "合格"),
        ("fail", "不合格"),
    ]

    task = models.ForeignKey(
        "CollectionTask",
        on_delete=models.CASCADE,
        related_name="data_checks",
        verbose_name="采集任务",
    )
    data_file = models.ForeignKey(
        DataFile,
        on_delete=models.CASCADE,
        related_name="collect_checks",
        verbose_name="采集数据",
    )
    status = models.CharField("检查结果", max_length=8, choices=STATUS_CHOICES)
    fail_reason = models.TextField("不合格原因", blank=True, default="")
    checked_by = models.CharField("检查人", max_length=150, blank=True, default="")
    checked_at = models.DateTimeField("检查时间", auto_now=True)

    class Meta:
        unique_together = [("task", "data_file")]
        verbose_name = "采集数据检查"
        verbose_name_plural = "采集数据检查"

    def to_dict(self):
        return {
            "task_id": self.task_id,
            "data_file_id": self.data_file_id,
            "status": self.status,
            "fail_reason": self.fail_reason,
            "checked_by": self.checked_by,
            "checked_at": self.checked_at.isoformat() if self.checked_at else None,
        }


class TaskDataCheck(models.Model):
    """任务数据质检结果：由质检员确认每条数据的检查结论。"""

    STATUS_CHOICES = [
        ("pass", "合格"),
        ("fail", "不合格"),
    ]

    task = models.ForeignKey(
        "LabelTask",
        on_delete=models.CASCADE,
        related_name="data_checks",
        verbose_name="标注任务",
    )
    data_file = models.ForeignKey(
        DataFile,
        on_delete=models.CASCADE,
        related_name="task_checks",
        verbose_name="数据文件",
    )
    status = models.CharField("检查结果", max_length=8, choices=STATUS_CHOICES)
    checked_by = models.CharField("质检员", max_length=150, blank=True, default="")
    checked_at = models.DateTimeField("检查时间", auto_now=True)

    class Meta:
        unique_together = [("task", "data_file")]
        verbose_name = "任务数据质检"
        verbose_name_plural = "任务数据质检"

    def to_dict(self):
        return {
            "task_id": self.task_id,
            "data_file_id": self.data_file_id,
            "status": self.status,
            "checked_by": self.checked_by,
            "checked_at": self.checked_at.isoformat() if self.checked_at else None,
        }


class TaskStep(models.Model):
    """采集步骤：指导采集员按剧本采集的单个动作。"""

    task = models.ForeignKey(
        CollectionTask,
        on_delete=models.CASCADE,
        related_name="steps",
        verbose_name="采集任务",
    )
    order = models.IntegerField("步骤序号", default=0)
    action = models.CharField("采集动作", max_length=128)
    object_name = models.CharField("操作物体", max_length=128, blank=True, default="")
    target_name = models.CharField("操作目标", max_length=128, blank=True, default="")
    note = models.CharField("备注", max_length=255, blank=True, default="")

    class Meta:
        ordering = ["order", "id"]
        verbose_name = "采集步骤"
        verbose_name_plural = "采集步骤"

    def __str__(self):
        return f"{self.order}. {self.action}"

    def to_dict(self):
        return {
            "id": self.id,
            "order": self.order,
            "action": self.action,
            "object_name": self.object_name,
            "target_name": self.target_name,
            "note": self.note,
        }


