"""数据平台根 URL 配置。"""
from django.urls import include, path

from core.views import (
    annotate_page,
    collect_detail_page,
    collect_page,
    dataset_page,
    dict_page,
    index,
    label_detail_page,
    label_page,
    login_page,
    preview_page,
    settings_projects_page,
    settings_users_page,
    upload_page,
)

urlpatterns = [
    path("", index, name="index"),
    path("login/", login_page, name="login"),
    path("dataset", dataset_page, name="dataset"),
    path("upload", upload_page, name="upload"),
    path("collect", collect_page, name="collect"),
    path("collect/<int:task_id>", collect_detail_page, name="collect-detail"),
    path("dicts", dict_page, name="dicts"),
    path("label", label_page, name="label"),
    path("settings/projects", settings_projects_page, name="settings-projects"),
    path("settings/users", settings_users_page, name="settings-users"),
    path("label/<int:task_id>", label_detail_page, name="label-detail"),
    path(
        "label/<int:task_id>/annotate/<int:file_id>",
        annotate_page,
        name="label-annotate",
    ),
    path("preview/<int:file_id>", preview_page, name="preview"),
    path("api/", include("core.urls")),
]
