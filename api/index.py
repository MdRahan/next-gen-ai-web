import base64
import json
import os
from pathlib import Path
import sys
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

# Ensure project root is on sys.path both locally and on Vercel serverless
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from core.engine import (
    generate_image_cloudflare,
    get_provider_status,
    run_chat_turn,
)
from core.state import (
    FLASH_TIER,
    format_short_err,
    get_secret_value,
    make_visitor_id,
    reserve_image_slot,
    sanitize_public_diagnostic,
)
from core.web import read_public_webpage

app = FastAPI(title="Next Gen AI API", docs_url=None, redoc_url=None)


# ==========================================
# 1. REQUEST MODELS & VISITOR HELPER
# ==========================================
class ChatRequest(BaseModel):
    messages: list[dict[str, Any]] = Field(default_factory=list)
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    tier: str = FLASH_TIER
    thinking_level: str = "Low"
    web_enabled: bool = True
    code_exec_enabled: bool = False
    smart_review_enabled: bool = False
    image_gen_enabled: bool = False
    agentic_search_enabled: bool = False
    continue_mode: bool = False
    memory_summary: str = ""
    summarized_upto: int = 0
    custom_api_key: str = ""
    client_id: str = ""


class ImageRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=1200)
    steps: int = Field(default=4, ge=1, le=8)
    custom_api_key: str = ""
    client_id: str = ""


class ReadUrlRequest(BaseModel):
    url: str = Field(..., min_length=3, max_length=2048)


def _extract_visitor_id(request: Request, client_id: str = "") -> str:
    trust_proxy = get_secret_value("NEXTGEN_TRUST_PROXY_HEADERS").lower() in {"1", "true", "yes"}
    raw_ip = ""
    if trust_proxy:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            raw_ip = xff.split(",", 1)[0].strip()
        elif request.headers.get("x-real-ip"):
            raw_ip = request.headers.get("x-real-ip", "").strip()
    if not raw_ip and request.client and request.client.host:
        raw_ip = request.client.host
    return make_visitor_id(raw_ip=raw_ip, client_token=client_id)


def _sse_pack(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


# ==========================================
# 2. API ROUTES
# ==========================================
@app.get("/api/health")
def api_health(custom_key_present: bool = False):
    status = get_provider_status("present" if custom_key_present else "")
    return JSONResponse(status)


@app.post("/api/read-url")
def api_read_url(req: ReadUrlRequest):
    try:
        result = read_public_webpage(req.url)
        return JSONResponse({"ok": True, **result})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail="Could not open that webpage: " + sanitize_public_diagnostic(format_short_err(exc)),
        )


@app.post("/api/image")
def api_image(req: ImageRequest, request: Request):
    visitor_id = _extract_visitor_id(request, req.client_id)
    using_only_own = bool(req.custom_api_key.strip()) and not get_secret_value("OPENROUTER_API_KEY") and not get_secret_value("GROQ_API_KEY")
    limit_msg = reserve_image_slot(visitor_id, using_only_own)
    if limit_msg:
        raise HTTPException(status_code=429, detail=limit_msg)
    try:
        img_bytes, meta = generate_image_cloudflare(req.prompt, steps=req.steps)
        return JSONResponse({
            "ok": True,
            "b64": base64.b64encode(img_bytes).decode("ascii"),
            "prompt": req.prompt[:200],
            "latency": meta["latency"],
            "badge": f"🎨 Next Gen AI Image • {meta['latency']}s",
        })
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail="Image generation unavailable right now: " + sanitize_public_diagnostic(format_short_err(exc)),
        )


@app.post("/api/chat")
def api_chat(req: ChatRequest, request: Request):
    visitor_id = _extract_visitor_id(request, req.client_id)

    def event_stream():
        try:
            for event in run_chat_turn(
                visitor_id=visitor_id,
                messages=req.messages,
                raw_attachments=req.attachments,
                tier=req.tier,
                thinking_level=req.thinking_level,
                web_enabled=req.web_enabled,
                code_exec_enabled=req.code_exec_enabled,
                smart_review_enabled=req.smart_review_enabled,
                image_gen_enabled=req.image_gen_enabled,
                agentic_search_enabled=req.agentic_search_enabled,
                continue_mode=req.continue_mode,
                memory_summary=req.memory_summary,
                summarized_upto=req.summarized_upto,
                custom_api_key=req.custom_api_key,
            ):
                yield _sse_pack(event)
        except Exception as exc:
            yield _sse_pack({
                "type": "error",
                "message": "Unexpected error: " + sanitize_public_diagnostic(format_short_err(exc)),
            })

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# Local-development convenience: serve public/ when running `uvicorn api.index:app`
PUBLIC_DIR = ROOT_DIR / "public"
if PUBLIC_DIR.is_dir() and not os.environ.get("VERCEL"):
    app.mount("/", StaticFiles(directory=str(PUBLIC_DIR), html=True), name="public")