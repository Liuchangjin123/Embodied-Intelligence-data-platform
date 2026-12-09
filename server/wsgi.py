"""WSGI 入口（纯 HTTP 场景备用，WebSocket 请使用 ASGI/Daphne）。"""
import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "server.settings")

application = get_wsgi_application()
