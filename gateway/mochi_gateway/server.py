"""
FastAPI HTTP + SSE Server for Mochi Unified Model Gateway.
Exposes clean REST endpoints grouped by model capability:
  - GET  /v1/health
  - GET  /v1/models/catalog
  - POST /v1/llm/chat
  - POST /v1/tts/synthesize
  - POST /v1/tts/benchmark
  - POST /v1/asr/transcribe
  - POST /v1/vision/analyze
  - POST /v1/embedding/encode
"""
from __future__ import annotations

import time
from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from . import __version__
from .config import CONFIG
from .registry import REGISTRY
from .schemas import (
    AsrTranscribeResponse,
    EmbeddingRequest,
    EmbeddingResponse,
    GatewayCatalogResponse,
    LlmChatRequest,
    TtsBenchmarkItem,
    TtsBenchmarkRequest,
    TtsSynthesizeRequest,
    VisionAnalyzeRequest,
    VisionAnalyzeResponse,
)

app = FastAPI(title="Mochi Unified Model Gateway", version=__version__)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Mochi-Provider", "X-Mochi-Voice", "X-Mochi-Latency-Ms", "X-Mochi-Duration-Sec"],
)


@app.get("/v1/health")
async def health() -> dict[str, object]:
    cat = REGISTRY.catalog()
    ready_tts = [p.id for p in cat.providers if p.category == "tts" and p.ready]
    ready_asr = [p.id for p in cat.providers if p.category == "asr" and p.ready]
    return {
        "ok": True,
        "version": __version__,
        "readyTts": ready_tts,
        "readyAsr": ready_asr,
    }


@app.get("/v1/models/catalog", response_model=GatewayCatalogResponse)
async def get_catalog() -> GatewayCatalogResponse:
    return REGISTRY.catalog()


@app.post("/v1/llm/chat")
async def llm_chat(req: LlmChatRequest):
    prov = REGISTRY.llm.get(req.provider) or REGISTRY.llm["deepseek"]
    try:
        if req.stream:
            return StreamingResponse(prov.stream_sse(req), media_type="text/event-stream")
        return await prov.complete(req)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/v1/tts/synthesize")
async def tts_synthesize(req: TtsSynthesizeRequest) -> Response:
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="TTS text cannot be empty")
    t0 = time.perf_counter()
    try:
        out = await REGISTRY.synthesize_tts(
            text=req.text,
            provider_id=req.provider,
            voice=req.voice,
            speed=req.speed,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    ms = int((time.perf_counter() - t0) * 1000)
    return Response(
        content=out.audio_bytes,
        media_type=out.mime_type,
        headers={
            "X-Mochi-Provider": out.provider_id,
            "X-Mochi-Voice": out.voice_id,
            "X-Mochi-Latency-Ms": str(ms),
            "X-Mochi-Duration-Sec": str(out.duration_sec),
            "Cache-Control": "no-store",
        },
    )


@app.post("/v1/tts/benchmark", response_model=list[TtsBenchmarkItem])
async def tts_benchmark(req: TtsBenchmarkRequest) -> list[TtsBenchmarkItem]:
    return await REGISTRY.benchmark_all_tts(text=req.text, speed=req.speed)


@app.post("/v1/asr/transcribe", response_model=AsrTranscribeResponse)
async def asr_transcribe(
    file: UploadFile = File(...),
    provider: str = Form("sense-voice"),
) -> AsrTranscribeResponse:
    prov = REGISTRY.asr.get(provider) or REGISTRY.asr[CONFIG.default_asr_provider]
    raw = await file.read()
    if not raw:
        return AsrTranscribeResponse(ok=False, provider=prov.provider_id, text="", error="Empty audio upload")
    try:
        return await prov.transcribe(raw, filename=file.filename or "speech.wav")
    except Exception as exc:
        return AsrTranscribeResponse(ok=False, provider=prov.provider_id, text="", error=str(exc)[:200])


@app.post("/v1/vision/analyze", response_model=VisionAnalyzeResponse)
async def vision_analyze(req: VisionAnalyzeRequest) -> VisionAnalyzeResponse:
    prov = REGISTRY.vision.get(req.provider) or REGISTRY.vision["vlm-openai-compat"]
    return await prov.analyze(req)


@app.post("/v1/embedding/encode", response_model=EmbeddingResponse)
async def embedding_encode(req: EmbeddingRequest) -> EmbeddingResponse:
    prov = REGISTRY.embedding.get(req.provider) or REGISTRY.embedding["hybrid-cjk"]
    return await prov.embed(req)


def main() -> None:
    import uvicorn

    uvicorn.run("mochi_gateway.server:app", host=CONFIG.host, port=CONFIG.port, reload=False)


if __name__ == "__main__":
    main()
