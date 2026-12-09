"""字典扩展：英文名/描述/颜色字段，类目重命名，默认技能补色。"""
from django.db import migrations, models

SKILL_STYLE = {
    "Pick": ("#10B981", "抓取物体"),
    "Place": ("#3B82F6", "放置物体"),
    "Move": ("#8B5CF6", "移动"),
    "Rotate": ("#F59E0B", "旋转"),
    "Push": ("#EF4444", "推"),
    "Pull": ("#EC4899", "拉"),
    "Grasp": ("#06B6D4", "抓握"),
    "Release": ("#84CC16", "释放"),
}


def upgrade_vocab(apps, schema_editor):
    LabelVocab = apps.get_model("core", "LabelVocab")
    # 类目重命名：action→skill，keyframe→note
    LabelVocab.objects.filter(category="action").update(category="skill")
    LabelVocab.objects.filter(category="keyframe").update(category="note")
    # 默认技能补英文名/颜色/描述
    for value, (color, desc) in SKILL_STYLE.items():
        LabelVocab.objects.filter(category="skill", value=value).update(
            name_en=value, color=color, description=desc
        )
        # 中文种子词（0018 预置）补英文名
    zh_en = {
        "定位": "Locate", "接近": "Approach", "抓取": "Pick", "移动": "Move",
        "放置": "Place", "旋转": "Rotate", "打开": "Open", "关闭": "Close",
    }
    for value, en in zh_en.items():
        LabelVocab.objects.filter(category="skill", value=value, name_en="").update(name_en=en)


def downgrade_vocab(apps, schema_editor):
    LabelVocab = apps.get_model("core", "LabelVocab")
    LabelVocab.objects.filter(category="skill").update(category="action")
    LabelVocab.objects.filter(category="note").update(category="keyframe")
    LabelVocab.objects.filter(category__in=["object", "target"]).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0024_alter_userprofile_role_collectiondatacheck"),
    ]

    operations = [
        migrations.AddField(
            model_name="labelvocab",
            name="name_en",
            field=models.CharField(blank=True, default="", max_length=128, verbose_name="英文名"),
        ),
        migrations.AddField(
            model_name="labelvocab",
            name="description",
            field=models.TextField(blank=True, default="", verbose_name="描述"),
        ),
        migrations.AddField(
            model_name="labelvocab",
            name="color",
            field=models.CharField(blank=True, default="", max_length=16, verbose_name="颜色"),
        ),
        migrations.AlterField(
            model_name="labelvocab",
            name="category",
            field=models.CharField(
                choices=[("skill", "技能"), ("object", "对象"), ("target", "目标"), ("note", "备注词")],
                max_length=16,
                verbose_name="词类",
            ),
        ),
        migrations.AlterField(
            model_name="labelvocab",
            name="value",
            field=models.CharField(max_length=128, verbose_name="名称"),
        ),
        migrations.RunPython(upgrade_vocab, downgrade_vocab),
    ]
