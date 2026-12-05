import hmac
import hashlib
import json
import os
import urllib.request
from app.core.config import settings

_CACHED_EDGE_JWT = None


def compute_hmac_signature(raw_payload) -> str:
    """
    Computes HMAC-SHA256 signature for the raw JSON payload.
    Header format: sha256=<hex_digest>
    """
    if not settings.HMAC_SECRET:
        return ""
    payload_bytes = raw_payload.encode("utf-8") if isinstance(raw_payload, str) else raw_payload
    mac = hmac.new(
        settings.HMAC_SECRET.encode("utf-8"),
        payload_bytes,
        hashlib.sha256
    )
    return f"sha256={mac.hexdigest()}"


def resolve_edge_bearer_token(force_refresh: bool = False) -> str:
    """
    Returns an authentic signed EDGE_DEVICE JWT for Spring Boot /api/v1/ai/events.
    - If SERVICE_TOKEN is already a 3-part JWT, uses it directly.
    - Otherwise (local dev), obtains a signed Edge JWT from /api/v1/cameras/edge-token
      using manager credentials via /api/v1/auth/login.
    """
    global _CACHED_EDGE_JWT
    configured = (settings.SERVICE_TOKEN or "").strip()
    if configured.count(".") == 2 and not force_refresh:
        return configured

    if _CACHED_EDGE_JWT and not force_refresh:
        return _CACHED_EDGE_JWT

    if settings.ENVIRONMENT.lower() == "production":
        return configured

    email = os.getenv("EDGE_BOOTSTRAP_EMAIL", "manager@restrovision.local")
    password = os.getenv("EDGE_BOOTSTRAP_PASSWORD", "Manager@123")
    base_url = settings.SPRING_BOOT_URL.rstrip("/")

    try:
        login_req = urllib.request.Request(
            f"{base_url}/api/v1/auth/login",
            data=json.dumps({"email": email, "password": password}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(login_req, timeout=4.0) as resp:
            login_data = json.loads(resp.read().decode("utf-8"))
        access_token = login_data.get("accessToken", "")
        if not access_token:
            return configured

        edge_req = urllib.request.Request(
            f"{base_url}/api/v1/cameras/edge-token?edgeNodeId={settings.EDGE_NODE_ID}",
            data=b"",
            headers={"Authorization": f"Bearer {access_token}"},
            method="POST",
        )
        with urllib.request.urlopen(edge_req, timeout=4.0) as resp:
            edge_data = json.loads(resp.read().decode("utf-8"))
        edge_jwt = edge_data.get("token", "")
        if edge_jwt:
            _CACHED_EDGE_JWT = edge_jwt
            return edge_jwt
    except Exception:
        pass

    return configured
