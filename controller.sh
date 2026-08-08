#!/bin/bash
# Local LLM Controller - 项目启动脚本
# 用法: ./controller.sh start|stop|backend|frontend|status

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$SCRIPT_DIR/backend"
FRONTEND_DIR="$SCRIPT_DIR/frontend"
VENV_PATH="$HOME/Desktop/control_venv"
BACKEND_PORT=8131

start_backend() {
    echo "启动后端服务 (http://0.0.0.0:$BACKEND_PORT)..."
    cd "$BACKEND_DIR"
    
    # 激活虚拟环境
    if [ ! -d "$VENV_PATH" ]; then
        echo "正在创建虚拟环境: $VENV_PATH"
        python3 -m venv "$VENV_PATH"
        source "$VENV_PATH/bin/activate"
        pip install -q fastapi uvicorn pydantic
    else
        source "$VENV_PATH/bin/activate"
    fi
    
    # 安装依赖（如果需要）
    if [ ! -f "$VENV_PATH/bin/uvicorn" ]; then
        pip install -q fastapi uvicorn pydantic
    fi
    
    nohup python3 -c "import uvicorn; from api import app; uvicorn.run(app, host='0.0.0.0', port=$BACKEND_PORT)" > /tmp/llm-controller-backend.log 2>&1 &
    echo $! > /tmp/llm-controller-backend.pid
    sleep 2
    if curl -s http://localhost:$BACKEND_PORT/health > /dev/null 2>&1; then
        echo "✓ 后端启动成功"
    else
        echo "✗ 后端启动失败"
        cat /tmp/llm-controller-backend.log
    fi
}

start_frontend() {
    echo "启动前端服务 (http://localhost:5173)..."
    cd "$FRONTEND_DIR"
    npm run dev > /tmp/llm-controller-frontend.log 2>&1 &
    echo $! > /tmp/llm-controller-frontend.pid
    sleep 3
    if curl -s http://localhost:5173 > /dev/null 2>&1; then
        echo "✓ 前端启动成功"
    else
        echo "✗ 前端启动失败"
        cat /tmp/llm-controller-frontend.log
    fi
}

stop_backend() {
    if [ -f /tmp/llm-controller-backend.pid ]; then
        PID=$(cat /tmp/llm-controller-backend.pid)
        kill $PID 2>/dev/null || true
        rm -f /tmp/llm-controller-backend.pid
        echo "✓ 后端已停止"
    else
        echo "后端未运行"
    fi
}

stop_frontend() {
    if [ -f /tmp/llm-controller-frontend.pid ]; then
        PID=$(cat /tmp/llm-controller-frontend.pid)
        kill $PID 2>/dev/null || true
        rm -f /tmp/llm-controller-frontend.pid
        echo "✓ 前端已停止"
    else
        echo "前端未运行"
    fi
}

status() {
    echo "=== Local LLM Controller 状态 ==="
    echo ""
    
    # 后端状态
    if [ -f /tmp/llm-controller-backend.pid ]; then
        PID=$(cat /tmp/llm-controller-backend.pid)
        if ps -p $PID > /dev/null 2>&1; then
            echo "后端: 运行中 (PID: $PID)"
            curl -s http://localhost:$BACKEND_PORT/health | python3 -m json.tool 2>/dev/null || echo "  健康检查: 正常"
        else
            echo "后端: 未运行"
        fi
    else
        echo "后端: 未运行"
    fi
    
    # 前端状态
    if [ -f /tmp/llm-controller-frontend.pid ]; then
        PID=$(cat /tmp/llm-controller-frontend.pid)
        if ps -p $PID > /dev/null 2>&1; then
            echo "前端: 运行中 (PID: $PID)"
        else
            echo "前端: 未运行"
        fi
    else
        echo "前端: 未运行"
    fi
}

case "${1:-status}" in
    start)
        start_backend
        start_frontend
        echo ""
        echo "Local LLM Controller 已启动！"
        echo "  后端: http://0.0.0.0:$BACKEND_PORT"
        echo "  前端: http://localhost:5173"
        echo ""
        LAN_IP=$(hostname -I | awk '{print $1}')
        echo "局域网访问:"
        echo "  后端: http://$LAN_IP:$BACKEND_PORT"
        echo "  前端: http://$LAN_IP:5173"
        ;;
    stop)
        stop_backend
        stop_frontend
        ;;
    backend)
        start_backend
        ;;
    frontend)
        start_frontend
        ;;
    status)
        status
        ;;
    *)
        echo "用法: $0 {start|stop|backend|frontend|status}"
        echo ""
        echo "命令:"
        echo "  start   - 启动后端和前端"
        echo "  stop    - 停止后端和前端"
        echo "  backend - 只启动后端"
        echo "  frontend- 只启动前端"
        echo "  status  - 查看运行状态"
        exit 1
        ;;
esac