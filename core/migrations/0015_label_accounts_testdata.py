"""标注员/审核员测试账号。"""
from django.db import migrations


def create_accounts(apps, schema_editor):
    User = apps.get_model("auth", "User")
    from django.contrib.auth.hashers import make_password

    accounts = [
        ("labeler1", "标注员一号"),
        ("labeler2", "标注员二号"),
        ("reviewer1", "审核员一号"),
        ("reviewer2", "审核员二号"),
    ]
    for username, first_name in accounts:
        if not User.objects.filter(username=username).exists():
            User.objects.create(
                username=username,
                first_name=first_name,
                password=make_password("label@2026"),
                is_staff=False,
                is_superuser=False,
            )


def remove_accounts(apps, schema_editor):
    User = apps.get_model("auth", "User")
    User.objects.filter(
        username__in=["labeler1", "labeler2", "reviewer1", "reviewer2"]
    ).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0014_labeltask_data_files"),
    ]

    operations = [
        migrations.RunPython(create_accounts, remove_accounts),
    ]
