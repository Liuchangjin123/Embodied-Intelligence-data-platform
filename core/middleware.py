"""单点登录中间件：会话被挤占（与档案登记会话不一致）时强制登出。"""
from django.contrib.auth import logout
from django.http import JsonResponse


class NoCachePageMiddleware:
    """页面禁用浏览器缓存：服务停止后页面立即无法打开（不显示缓存假象）。"""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if response.get("Content-Type", "").startswith("text/html"):
            response["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response["Pragma"] = "no-cache"
            response["Expires"] = "0"
        return response


class SingleLoginMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        if user is not None and user.is_authenticated:
            profile = getattr(user, "profile", None)
            if profile is not None:
                current = request.session.session_key or ""
                if profile.session_key and profile.session_key != current:
                    # 该账号已在其他设备登录，本会话被挤占
                    logout(request)
                    if request.path.startswith("/api/"):
                        return JsonResponse(
                            {"error": "该账号已在其他设备登录，请重新登录"}, status=401
                        )
        return self.get_response(request)
