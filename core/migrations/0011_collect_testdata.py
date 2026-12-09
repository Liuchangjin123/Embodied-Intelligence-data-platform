"""采集模块测试数据：test 项目、测试采集员账号、机器人设备。"""
from django.db import migrations


def create_testdata(apps, schema_editor):
    Project = apps.get_model("core", "Project")
    RobotDevice = apps.get_model("core", "RobotDevice")
    User = apps.get_model("auth", "User")
    from django.contrib.auth.hashers import make_password

    for name in ("测试项目A", "测试项目B"):
        Project.objects.get_or_create(name=name)

    collectors = [
        ("collector1", "采集员一号"),
        ("collector2", "采集员二号"),
        ("collector3", "采集员三号"),
    ]
    for username, first_name in collectors:
        if not User.objects.filter(username=username).exists():
            User.objects.create(
                username=username,
                first_name=first_name,
                password=make_password("collect@2026"),
                is_staff=False,
                is_superuser=False,
            )

    devices = [
        ("SO-ARM-01", "SO-ARM 101"),
        ("SO-ARM-02", "SO-ARM 101"),
    ]
    for name, model in devices:
        RobotDevice.objects.get_or_create(name=name, defaults={"model": model})


def remove_testdata(apps, schema_editor):
    Project = apps.get_model("core", "Project")
    RobotDevice = apps.get_model("core", "RobotDevice")
    User = apps.get_model("auth", "User")

    Project.objects.filter(name__in=["测试项目A", "测试项目B"]).delete()
    RobotDevice.objects.filter(name__in=["SO-ARM-01", "SO-ARM-02"]).delete()
    User.objects.filter(username__in=["collector1", "collector2", "collector3"]).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0010_robotdevice_collectiontask_taskstep"),
    ]

    operations = [
        migrations.RunPython(create_testdata, remove_testdata),
    ]
