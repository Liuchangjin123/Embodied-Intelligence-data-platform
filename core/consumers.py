from datetime import datetime, timezone

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer

from .models import EventLog

GROUP_NAME = "platform_broadcast"


def _now_iso():
    return datetime.now(timezone.utc).isoformat()


class PlatformConsumer(AsyncJsonWebsocketConsumer):
    """数据平台通用 WebSocket 通道。"""

    async def connect(self):
        await self.channel_layer.group_add(GROUP_NAME, self.channel_name)
        await self.accept()
        await self.send_json(
            {
                "type": "connection_established",
                "message": "已连接到数据平台 WebSocket",
                "timestamp": _now_iso(),
            }
        )

    async def disconnect(self, close_code):
        await self.channel_layer.group_discard(GROUP_NAME, self.channel_name)

    async def receive_json(self, content, **kwargs):
        msg_type = content.get("type")

        if msg_type == "ping":
            await self.send_json(
                {
                    "type": "pong",
                    "client_timestamp": content.get("timestamp"),
                    "timestamp": _now_iso(),
                }
            )
            return

        if msg_type == "echo":
            message = str(content.get("message", ""))
            await self.send_json(
                {"type": "echo", "message": message, "timestamp": _now_iso()}
            )
            await database_sync_to_async(EventLog.objects.create)(
                event_type="echo", message=message
            )
            return

        if msg_type == "broadcast":
            message = str(content.get("message", "")).strip()
            if not message:
                await self.send_json(
                    {"type": "error", "message": "广播内容不能为空", "timestamp": _now_iso()}
                )
                return

            await database_sync_to_async(EventLog.objects.create)(
                event_type="broadcast", message=message
            )
            await self.channel_layer.group_send(
                GROUP_NAME,
                {
                    "type": "broadcast_message",
                    "payload": {
                        "message": message,
                        "source": "websocket",
                        "timestamp": _now_iso(),
                    },
                },
            )
            await self.send_json(
                {"type": "broadcast_ack", "message": "广播已提交", "timestamp": _now_iso()}
            )
            return

        await self.send_json(
            {
                "type": "error",
                "message": f"未知消息类型: {msg_type}",
                "timestamp": _now_iso(),
            }
        )

    async def broadcast_message(self, event):
        await self.send_json(
            {
                "type": "broadcast",
                "payload": event["payload"],
                "timestamp": _now_iso(),
            }
        )
