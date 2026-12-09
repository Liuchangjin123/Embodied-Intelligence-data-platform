"""标注词表种子数据：常用动作标签。"""
from django.db import migrations


def seed_vocab(apps, schema_editor):
    LabelVocab = apps.get_model("core", "LabelVocab")
    words = ["定位", "接近", "抓取", "移动", "放置", "旋转", "打开", "关闭"]
    for word in words:
        LabelVocab.objects.get_or_create(category="action", value=word)


def clear_vocab(apps, schema_editor):
    LabelVocab = apps.get_model("core", "LabelVocab")
    LabelVocab.objects.filter(category="action", value__in=[
        "定位", "接近", "抓取", "移动", "放置", "旋转", "打开", "关闭",
    ]).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0017_annotation_segments_labelvocab"),
    ]

    operations = [
        migrations.RunPython(seed_vocab, clear_vocab),
    ]
