"""标注任务测试数据：各状态的示例任务（含进度、标签）。"""
from django.db import migrations


def create_testdata(apps, schema_editor):
    Project = apps.get_model("core", "Project")
    LabelTask = apps.get_model("core", "LabelTask")
    CollectionTask = apps.get_model("core", "CollectionTask")
    User = apps.get_model("auth", "User")

    if LabelTask.objects.exists():
        return

    project_a = Project.objects.filter(name="测试项目A").first()
    project_b = Project.objects.filter(name="测试项目B").first()
    collect = CollectionTask.objects.first()
    labeler1 = User.objects.filter(username="collector1").first()
    labeler2 = User.objects.filter(username="collector2").first()
    reviewer = User.objects.filter(username="admin").first()

    samples = [
        ("标注-抓取方块-001", project_a, labeler1, reviewer, "submitted", 0, 0, ["抓取"]),
        ("标注-抓取方块-002", project_a, labeler1, reviewer, "submitted", 1, 1, ["抓取"]),
        ("标注测试-1_biaozhu-001", project_b, labeler2, reviewer, "submitted", 2, 4, ["抓取", "放置"]),
        ("标注单一动作拔笔帽_testuser2", project_b, labeler2, reviewer, "submitted", 0, 0, ["单一动作"]),
        ("清理桌面任务标注", project_a, labeler2, reviewer, "check_passed", 3, 3, ["桌面"]),
        ("标注-开关抽屉-001", project_b, labeler1, reviewer, "working", 1, 5, ["开关"]),
    ]

    for name, project, labeler, rev, status, done, total, tags in samples:
        LabelTask.objects.create(
            name=name,
            project=project,
            collect_task=collect,
            labeler=labeler,
            reviewer=rev,
            status=status,
            done_count=done,
            total_count=total,
            tags=tags,
        )


def remove_testdata(apps, schema_editor):
    LabelTask = apps.get_model("core", "LabelTask")
    LabelTask.objects.all().delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0012_labeltask"),
    ]

    operations = [
        migrations.RunPython(create_testdata, remove_testdata),
    ]
