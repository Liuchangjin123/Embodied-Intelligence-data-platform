from django.urls import path

from .consumers import PlatformConsumer

websocket_urlpatterns = [
    path("ws/platform/", PlatformConsumer.as_asgi()),
]
