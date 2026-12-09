"""标注词表：补充 lerobot_data_label 默认英文技能。"""
from django.db import migrations


def seed_skills(apps, schema_editor):
    LabelVocab = apps.get_model("core", "LabelVocab")
    words = ["Pick", "Place", "Move", "Rotate", "Push", "Pull", "Grasp", "Release"]
    for word in words:
        LabelVocab.objects.get_or_create(category="action", value=word)


def clear_skills(apps, schema_editor):
    LabelVocab = apps.get_model("core", "LabelVocab")
    LabelVocab.objects.filter(category="action", value__in=[
        "Pick", "Place", "Move", "Rotate", "Push", "Pull", "Grasp", "Release",
    ]).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0019_annotation_init_scene_text"),
    ]

    operations = [
        migrations.RunPython(seed_skills, clear_skills),
    ]
