"""
Model Controller - Handles shell commands for model lifecycle management
"""
import subprocess
import logging
import time
from pathlib import Path
from typing import Optional, Dict
import re

logger = logging.getLogger(__name__)

# 在 async FastAPI event loop 里跑外部命令不能直接 blocked，
# 用线程池把 subprocess.run 的代价从主线程挪走。
try:
    from concurrent.futures import ThreadPoolExecutor
    _STATUS_EXECUTOR = ThreadPoolExecutor(max_workers=8, thread_name_prefix='model-status')
except Exception:
    _STATUS_EXECUTOR = None


class ModelController:
    """Controls model lifecycle via launch.sh scripts"""
    
    def __init__(self, models_dir: Path):
        self.models_dir = models_dir
        self.models: Dict[str, dict] = {}
        self._status_cache: Dict[str, tuple[dict, float]] = {}
        self._status_ttl = 8  # seconds
        self._discover_models()
    
    def _discover_models(self):
        """Discover models and reconcile them with the current in-memory state."""
        previous_models = self.models
        discovered_models = {}
        
        if not self.models_dir.exists():
            logger.error(f"Models directory not found: {self.models_dir}")
            return
        
        for model_dir in sorted(self.models_dir.iterdir()):
            if not model_dir.is_dir():
                continue
            
            launch_script = model_dir / "launch.sh"
            if launch_script.exists() and launch_script.is_file():
                # Parse launch.sh for tmux session name and port
                tmux_session, port = self._parse_launch_script(launch_script)
                
                existing = previous_models.get(model_dir.name, {})
                discovered_models[model_dir.name] = {
                    'name': model_dir.name,
                    'path': str(model_dir),
                    'launch_script': str(launch_script),
                    'tmux_session': tmux_session,
                    'port': port,
                    'status': existing.get('status', 'stopped'),
                    'active_processes': existing.get('active_processes', []),
                    'error_message': existing.get('error_message'),
                    'last_checked': existing.get('last_checked', 0.0)
                }

        self.models = discovered_models
        self._status_cache = {
            name: cached
            for name, cached in self._status_cache.items()
            if name in discovered_models
        }
        logger.info(f"Discovered {len(self.models)} models")
    
    def _parse_launch_script(self, launch_path: Path) -> tuple[Optional[str], Optional[int]]:
        """Parse launch.sh to extract tmux session name and port"""
        tmux_session = None
        port = None
        
        try:
            content = launch_path.read_text()
            
            # Look for TMUX_SESSION variable
            tmux_match = re.search(r'TMUX_SESSION="(\w+)"', content)
            if tmux_match:
                tmux_session = tmux_match.group(1)
            
            # Look for PORT variable
            port_match = re.search(r'PORT=(\d+)', content)
            if port_match:
                port = int(port_match.group(1))
            
            # If no explicit port, check for --port flag
            if port is None:
                port_match = re.search(r'--port\s+(\d+)', content)
                if port_match:
                    port = int(port_match.group(1))
            
            logger.debug(f"Parsed {launch_path.name}: tmux={tmux_session}, port={port}")
            
        except Exception as e:
            logger.error(f"Error parsing launch script {launch_path}: {e}")
        
        return tmux_session, port
    
    def get_model_status(self, model_name: str) -> Optional[dict]:
        """Get status of a specific model"""
        return self.models.get(model_name)
    
    def get_all_models(self) -> Dict[str, dict]:
        """Get all models with their current status
        
        立即返回当前状态，后台异步刷新。这样列表接口不会阻塞。
        """
        # 快速返回当前状态，不等待检查完成
        self._discover_models()
        models = self.models.copy()
        
        # 在后台异步刷新所有模型状态
        for model_name in self.models:
            self._refresh_status_async(model_name)
        
        return models
    
    def _refresh_status_async(self, model_name: str):
        """异步刷新单个模型状态，不阻塞"""
        try:
            self.check_status(model_name)
        except Exception as e:
            logger.debug(f"Background status check failed for {model_name}: {e}")
    
    def check_status(self, model_name: str) -> dict:
        """Check the current status of a model"""
        if model_name not in self.models:
            return {'error': f'Model {model_name} not found'}
        
        cached, ts = self._status_cache.get(model_name, (None, 0.0))
        if cached and (time.time() - ts) < self._status_ttl:
            return cached
        
        model = self.models[model_name]
        launch_script = model['launch_script']
        tmux_session = model.get('tmux_session')
        
        try:
            if tmux_session:
                result = self._run(['tmux', 'has-session', '-t', tmux_session], timeout=5)
                
                if result['ok'] and result['returncode'] == 0:
                    active_procs = self._get_active_processes(model['path'])
                    status = 'running' if active_procs else 'stopped'
                    
                    model['status'] = status
                    model['active_processes'] = active_procs
                    model['last_checked'] = time.time()
                    model['error_message'] = None
                else:
                    model['status'] = 'stopped'
                    model['active_processes'] = []
                    model['last_checked'] = time.time()
                    model['error_message'] = None
            else:
                result = self._run([launch_script, 'status'], timeout=10)
                
                if result['ok'] and result['returncode'] == 0:
                    output = result['stdout']
                    if 'running' in output.lower() or 'tmux' in output.lower():
                        model['status'] = 'running'
                        model['active_processes'] = self._extract_pids(output)
                    else:
                        model['status'] = 'stopped'
                        model['active_processes'] = []
                    model['last_checked'] = time.time()
                    model['error_message'] = None
                else:
                    model['status'] = 'error'
                    model['error_message'] = (result.get('stderr') or result.get('stdout') or '').strip()
                    model['last_checked'] = time.time()
        
        except subprocess.TimeoutExpired:
            model['status'] = 'error'
            model['error_message'] = 'Status check timed out'
            model['last_checked'] = time.time()
        except Exception as e:
            model['status'] = 'error'
            model['error_message'] = str(e)
            model['last_checked'] = time.time()
        
        self._status_cache[model_name] = (model.copy(), time.time())
        return model
    
    def _get_active_processes(self, model_path: str) -> list[str]:
        """Get list of active processes for a model"""
        try:
            output_file = Path(model_path) / 'output.log'
            if output_file.exists():
                result = self._run(['fuser', str(output_file)], timeout=5)
                if result['ok'] and result.get('stdout', '').strip():
                    pids = result['stdout'].strip().split()
                    active = []
                    for pid in pids:
                        try:
                            p = self._run(['ps', '-p', pid, '-o', 'comm='], timeout=2)
                            if p['ok']:
                                comm = p['stdout'].strip()
                                if comm.startswith('VLLM') or comm.startswith('python'):
                                    active.append(f"{pid}({comm})")
                        except Exception:
                            pass
                    return active
        except Exception as e:
            logger.debug(f"Error getting active processes for {model_path}: {e}")
        
        return []
    
    def _run(self, args, timeout=None):
        if _STATUS_EXECUTOR is None:
            return self._run_sync(args, timeout=timeout)
        future = _STATUS_EXECUTOR.submit(self._run_sync, args, timeout)
        return future.result(timeout=(timeout or 60) + 5)
    
    @staticmethod
    def _run_sync(args, timeout=None):
        result = subprocess.run(
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return {
            'ok': True,
            'returncode': result.returncode,
            'stdout': result.stdout,
            'stderr': result.stderr,
        }
    
    def _extract_pids(self, status_output: str) -> list[str]:
        """Extract PIDs from status command output"""
        pids = []
        for match in re.finditer(r'(\d+)\([^)]+\)', status_output):
            pids.append(match.group(0))
        return pids
    
    def control_model(self, model_name: str, action: str) -> dict:
        """Control a model (start/stop/restart)"""
        if model_name not in self.models:
            return {'success': False, 'message': f'Model {model_name} not found'}
        
        model = self.models[model_name]
        launch_script = model['launch_script']
        
        try:
            result = self._run([launch_script, action], timeout=120)
            
            if result.get('ok') and result.get('returncode') == 0:
                self._status_cache.pop(model_name, None)
                model['status'] = 'unknown'
                model['last_checked'] = time.time()
                model['error_message'] = None
                model['active_processes'] = []
                return {
                    'success': True,
                    'message': (result.get('stdout') or '').strip() or f'{model_name} {action} successful'
                }
            
            stdout = (result.get('stdout') or '')
            stderr = (result.get('stderr') or '')
            message = stdout.strip() or stderr.strip()
            
            # 若干非终态校验失败实际上代表“已是目标状态”，把它当成功返回，
            # 否则前端按 500 报错（双击 start、重复 stop、端口被占等）。
            already_done_signals = [
                'prevent double session',
                'already running',
                'is not running',
                'is already running',
            ]
            lower_output = f'{stdout} {stderr}'.lower()
            if any(s in lower_output for s in already_done_signals):
                self._status_cache.pop(model_name, None)
                model['status'] = 'unknown'
                model['last_checked'] = time.time()
                model['error_message'] = None
                model['active_processes'] = []
                return {
                    'success': True,
                    'message': message or f'{model_name} {action} already in desired state'
                }
            
            return {
                'success': False,
                'message': message or f'Failed to {action} {model_name}'
            }
        
        except subprocess.TimeoutExpired:
            return {
                'success': False,
                'message': f'{action} command timed out'
            }
        except Exception as e:
            return {
                'success': False,
                'message': f'Error during {action}: {str(e)}'
            }
    
    def get_log(self, model_name: str, lines: int = 100) -> dict:
        """Get the last N lines of a model's log file"""
        if model_name not in self.models:
            return {'error': f'Model {model_name} not found'}
        
        model = self.models[model_name]
        log_file = Path(model['path']) / "output.log"
        
        if not log_file.exists():
            return {'lines': [], 'total_lines': 0, 'has_error': False}
        
        try:
            with open(log_file, 'r', encoding='utf-8', errors='replace') as f:
                all_lines = f.readlines()
            
            total = len(all_lines)
            recent = all_lines[-lines:] if len(all_lines) > lines else all_lines
            
            # Check for errors in recent logs
            has_error = any('error' in line.lower() or 'exception' in line.lower() 
                          for line in recent[-10:])
            
            return {
                'lines': [line.rstrip('\n') for line in recent],
                'total_lines': total,
                'has_error': has_error
            }
        
        except Exception as e:
            return {'error': f'Failed to read log: {str(e)}'}
