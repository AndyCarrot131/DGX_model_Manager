"""
Local LLM Controller Backend — entry point.
Imports api.app and launches uvicorn on 0.0.0.0:8001.
"""
import uvicorn

if __name__ == "__main__":
    print("Starting Local LLM Controller Backend on 0.0.0.0:8001")
    uvicorn.run(
        "api:app",
        host="0.0.0.0",
        port=8001,
        reload=False,
        log_level="info",
    )