# Local LLM Controller — 架构设计

## 概述

一个基于 Web 前端控制本地 LLM 模型的控制面板，通过 `~/Desktop/local_models/` 下的 `launch.sh` 脚本实现模型的状态监控、生命周期控制（启动/停止/重启）和实时日志查看。

## 架构图

```
┌─────────────────────────────────────────────────────────┐
│                    客户端 (浏览器)                         │
│  React + Vite + Tailwind CSS + react-window            │
│  端口: 5173 (开发模式)                                  │
└──────────────────┬──────────────────────────────────────┘
                   │ HTTP + JSON
┌──────────────────▼──────────────────────────────────────┐
│              后端 (FastAPI + Uvicorn)                      │
│  端口: 0.0.0.0:8131                                      │
│  - 模型发现与状态轮询 (5秒间隔)                           │
│  - Shell 命令执行 (subprocess)                           │
│  - 日志文件读取                                           │
│  - 错误日志管理                                           │
└─────────────────────────────────────────────────────────┘
                   │
┌──────────────────▼──────────────────────────────────────┐
│            文件系统 & 系统状态                             │
│  ~/Desktop/local_models/<模型>/launch.sh                │
│  ~/Desktop/local_models/<模型>/output.log               │
│  ~/Desktop/local_models/<模型>/chat_template.jinja      │
│  tmux 会话 (每个模型一个)                               │
└─────────────────────────────────────────────────────────┘
```

## 目录结构

```
model_manager/
├── backend/
│   ├── api.py              # FastAPI 路由
│   ├── controller.py       # Shell 命令控制器
│   ├── models.py           # Pydantic 数据模型
│   ├── requirements.txt
│   └── logs/               # 错误日志目录 (按模型分文件)
├── frontend/
│   ├── src/
│   │   ├── App.jsx           # 根组件
│   │   ├── components/
│   │   │   ├── ModelCard.jsx    # 模型状态卡片
│   │   │   ├── LogViewer.jsx    # 虚拟滚动日志查看器
│   │   │   ├── ToggleSwitch.jsx # 开关按钮
│   │   │   └── Sidebar.jsx      # 侧边栏
│   │   ├── index.css         # Tailwind 样式
│   │   └── main.jsx
│   ├── index.html
│   ├── vite.config.js
│   ├── tailwind.config.js
│   └── postcss.config.js
├── design.md
├── README.md
└── controller.sh           # 启动脚本
```

## 后端设计

### 技术栈

| 组件 | 选择 | 原因 |
|------|------|------|
| 框架 | FastAPI | 异步支持，原生 SSE，Python 原生 shell exec |
| 服务器 | Uvicorn | ASGI，性能好 |
| 虚拟环境 | venv | 隔离依赖，位于 ~/Desktop/control_venv |

### API 端点

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/models` | 获取所有模型状态列表 |
| POST | `/api/models/{name}/start` | 启动指定模型 |
| POST | `/api/models/{name}/stop` | 停止指定模型 |
| POST | `/api/models/{name}/restart` | 重启指定模型 |
| GET | `/api/models/{name}/log?lines=N` | 获取模型最后 N 行日志 |
| GET | `/health` | 健康检查 |

### 模型发现

1. 扫描 `~/Desktop/local_models/` 目录，查找包含 `launch.sh` 的子目录
2. 解析 `launch.sh` 提取 `TMUX_SESSION` 变量和 `PORT` 变量
3. 构建模型注册表：名称、路径、tmux 会话、端口
4. 不包含 `launch.sh` 的模型被静默忽略

### 状态检测

- 前端每 5 秒轮询一次 `/api/models`
- 后端调用每个模型的 `{launch_script} status` 命令
- 解析输出判断 `running` / `stopped` / `error`
- 对于 tmux 模型：检查 `tmux has-session` + 通过 `fuser` 检查 `output.log` 中的进程
- 如果进程不存活但 tmux 会话存在 → 状态为 `stopped`

### 控制操作

- 通过 `subprocess.run()` 执行 `{launch_script} {action}`
- 超时：120 秒（模型加载需要时间）
- 成功时：重新检查状态获取最新状态
- 失败时：写入 `{model_name}_error.log` 到 `backend/logs/`

### 日志访问

- 直接从文件系统读取 `{model_path}/output.log`
- 支持 `?lines=N` 参数进行虚拟滚动（仅返回最后 N 行）
- 通过关键词检测错误：error/exception/failed/fatal

### 错误处理方案 B

- 后端写入错误详情到 `logs/{model_name}_error.log`
- 每个错误条目附带时间戳
- 前端可选取并显示错误日志

### CORS

- `allow_origins=["*"]` 允许局域网访问
- 所有方法和请求头允许

## 前端设计

### 技术栈

| 组件 | 选择 | 原因 |
|------|------|------|
| 框架 | React 18 + Vite | 快速开发服务器，热模块替换 |
| 样式 | Tailwind CSS v3 | 工具类优先，零依赖 |
| 虚拟滚动 | react-window | 稳定可靠 |
| HTTP 客户端 | axios | Promise 化，拦截器 |

### 页面布局

```
┌─────────────────────────────────────────────────────┐
│  Local LLM Controller                              │
├──────────┬──────────────────────────────────────────┤
│ 侧边栏   │  主面板                                 │
│          │                                         │
│ 模型 1   │  ┌───────────────────────────────────┐  │
│ [ON]   │  │  日志查看器 (虚拟滚动)             │  │
│          │  │  ┌─────────────────────────────┐  │  │
│ 模型 2   │  │  │                             │  │  │
│ [OFF]  │  │  │   (可滚动的日志行)           │  │  │
│          │  │  │                             │  │  │
│ 模型 3   │  │  └─────────────────────────────┘  │  │
│ [ERR]  │  │                                       │  │
│          │  │  状态: running | 3 个活跃 PID    │  │
├──────────┴──────────────────────────────────────────┤
│  自动刷新: 5秒 | 最后更新: 12:34:56         │
└─────────────────────────────────────────────────────┘
```

### 组件

1. **ModelCard** — 显示模型名称、端口、状态指示器、活跃 PID、启动脚本路径
2. **LogViewer** — 使用 `react-window` List 组件进行虚拟滚动查看日志行
3. **ToggleSwitch** — 绿色（运行中）/红色（停止）按钮，控制模型启动/停止
4. **Sidebar** — 模型列表侧边栏，显示状态指示器，点击选中模型
5. **ErrorBadge** — 红色徽章显示错误计数/消息，当模型处于错误状态时显示

### 状态指示器

- **运行中**: 绿色开关 + 活跃 PID 数量
- **停止**: 红色开关 + "未运行" 标签
- **错误**: 红色开关 + 错误徽章（可点击查看错误详情）

### 轮询

- 前端每 5 秒轮询 `/api/models`
- 状态变化时：更新 UI，短暂高亮变更的模型
- 显示 "最后更新: {时间}" 时间戳

### 日志查看器

- 用户点击模型时 → 获取日志 + 显示在主面板
- `react-window` 只渲染可见行（约 20 行）
- 行使用等宽字体，深色背景，悬停高亮
- 错误行用红色/橙色高亮

### 设计系统 (暗色主题)

```
背景:    #0a0a0a (dark-900)
卡片:    #111111 (dark-800)
边框:    #222222 (dark-600)
主文本:  #ffffff
副文本:  #888888
运行中:  #22c55e (绿色)
停止:    #ef4444 (红色)
错误:    #f97316 (橙色)
强调:    #3b82f6 (蓝色)
```

## 启动方式

### 一键启动

```bash
cd ~/Documents/projects/model_manager
chmod +x controller.sh
./controller.sh start    # 启动后端+前端
./controller.sh stop     # 停止所有
./controller.sh status   # 查看状态
```

### 分别启动

```bash
# 启动后端 (监听 0.0.0.0:8131)
./controller.sh backend

# 启动前端 (监听 localhost:5173)
./controller.sh frontend
```

### 虚拟环境

后端使用 `~/Desktop/control_venv` 虚拟环境：
- 首次启动自动创建
- 后续启动自动激活
- 依赖：fastapi, uvicorn, pydantic

## 约束与假设

1. **单用户** — 不需要身份验证
2. **本地机器** — 后端和前端在同一台 GB10 上运行
3. **launch.sh 协议** — 每个脚本必须支持 `start|stop|status|restart` 参数
4. **tmux 模型** — 状态通过 tmux 会话存在性 + 进程存活性判断
5. **无 launch.sh 的模型** — 发现时静默忽略
6. **并发模型** — 多个模型可同时运行（tmux 会话相互独立）
7. **不监控模型性能** — 超出范围 (GPU 显存、温度等)
8. **不管理模型版本** — 超出范围

## 未来扩展 (超出范围)

- GPU 资源监控 (显存、温度)
- 并发模型间的资源分配
- 模型检查点切换
- 统一的推理 API 端点
- 多用户认证
- 远程管理 (SSH 隧道)