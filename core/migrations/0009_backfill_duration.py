"""回填历史数据文件的时长（duration_s）。"""
from pathlib import Path

from django.conf import settings
from django.db import migrations


def backfill_duration(apps, schema_editor):
    DataFile = apps.get_model("core", "DataFile")
    from core.preview_utils import read_lerobot_meta, read_mcap_meta

    for data_file in DataFile.objects.all():
        if data_file.duration_s is not None:
            continue
        target = Path(settings.MEDIA_ROOT) / data_file.storage_path
        if not target.exists():
            continue

        duration_s = None
        try:
            if data_file.file_type == "mcap":
                meta = read_mcap_meta(target)
                if meta and meta.get("time_range"):
                    duration_s = meta["time_range"].get("duration_s")
            else:
                meta = read_lerobot_meta(target)
                if meta:
                    fps = meta.get("fps") or 30
                    total_frames = meta.get("total_frames")
                    if not total_frames:
                        total_frames = sum(
                            ep.get("length") or 0 for ep in meta.get("episodes", [])
                        )
                    if total_frames:
                        duration_s = round(total_frames / fps, 3)
        except Exception:
            duration_s = None

        if duration_s is not None:
            data_file.duration_s = duration_s
            data_file.save(update_fields=["duration_s"])


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0008_datafile_duration_s"),
    ]

    operations = [
        migrations.RunPython(backfill_duration, noop),
    ]
