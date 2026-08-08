# Local LLM Controller

一个用 React + FastAPI 构建的本地 LLM 模型控制面板，支持 Web 前端控制 `~/Desktop/local_models/` 下的所有模型。

## 功能特性

- **模型发现**：自动扫描 `local_models` 目录，识别包含 `launch.sh` 的模型
- **状态监控**：实时显示模型运行状态（running/stopped/error）
- **生命周期控制**：一键启动/停止/重启模型
- **日志查看**：虚拟滚动实时查看模型输出日志
- **暗色主题**：适合终端机环境

## 项目结构

```
model_manager/
├── backend/           # FastAPI 后端
│   ├── api.py         # API 路由
│   ├── controller.py  # Shell 命令控制器
│   ├── models.py      # Pydantic 数据模型
│   ├── main.py        # 入口点
│   └── venv/          # Python 虚拟环境
├── frontend/          # React 前端
│   ├── src/
│   │   ├── App.jsx           # 主应用
│   │   ├── components/       # 组件目录
│   │   └── index.css         # Tailwind 样式
│   ├── index.html            # HTML 入口
│   ├── vite.config.js        # Vite 配置
│   └── tailwind.config.js    # Tailwind 配置
├── design.md         # 架构设计文档
├── README.md         # 项目说明
└── controller.sh     # 启动脚本
```

## 使用方法

### 一键启动

```bash
cd ~/Documents/projects/model_manager
chmod +x controller.sh
./controller.sh start
```

### 常用命令

```bash
# 查看状态
./controller.sh status

# 停止所有
./controller.sh stop

# 只启动后端
./controller.sh backend

# 只启动前端
./controller.sh frontend
```

### 手动启动

```bash
# 后端
cd ~/Documents/projects/model_manager/backend
source ~/Desktop/control_venv/bin/activate
python -c "import uvicorn; from api import app; uvicorn.run(app, host='0.0.0.0', port=8131)"

# 前端
cd ~/Documents/projects/model_manager/frontend
npm install
npm run dev
```

## 访问地址

- 前端界面：`http://localhost:5173` 或 `http://<LAN_IP>:5173`
- 后端 API：`http://localhost:8131` 或 `http://<LAN_IP>:8131`

## API 文档

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/models` | GET | 获取所有模型状态列表 |
| `/api/models/{name}/start` | POST | 启动指定模型 |
| `/api/models/{name}/stop` | POST | 停止指定模型 |
| `/api/models/{name}/restart` | POST | 重启指定模型 |
| `/api/models/{name}/log?lines=N` | GET | 获取模型最后 N 行日志 |
| `/health` | GET | 健康检查 |

## 前端界面

- **左侧栏**：模型列表，显示每个模型的名称、端口、状态指示器
- **右侧主区**：选中模型的实时日志，支持虚拟滚动
- **底部栏**：显示最后更新时间，5 秒自动刷新

## 设计约束

- 仅支持 `launch.sh` 脚本格式：`./launch.sh {start|stop|status|restart}`
- 状态通过 `tmux has-session` + 进程检查判断
- 错误日志写入 `backend/logs/{model_name}_error.log`
- 前端使用纯 Tailwind CSS，零依赖组件库

## 需求

- Python 3.12+
- Node.js 22+
- 已安装的模型在 `~/Desktop/local_models/` 下（每个模型目录包含 `launch.sh`）
- tmux（模型启动脚本依赖）
- 虚拟环境：`~/Desktop/control_venv`