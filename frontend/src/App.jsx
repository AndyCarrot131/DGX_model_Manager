import React, { useState, useEffect, useCallback, useRef } from 'react';
import Sidebar from './components/Sidebar';
import SystemStats from './components/SystemStats';
import LogViewer from './components/LogViewer';
import axios from 'axios';

const API_BASE_URL = '/api';
const POLL_INTERVAL = 5000;
const LOG_STREAM_RETRY_THRESHOLD = 3;

function App() {
  const [models, setModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState(null);
  const [logEntries, setLogEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(new Date());
  const [error, setError] = useState(null);
  const [connectionStatus, setConnectionStatus] = useState('idle');
  const [modelsDir, setModelsDir] = useState('');
  const [savingModelsDir, setSavingModelsDir] = useState(false);
  const mainPanelRef = useRef(null);
  const eventSourceRef = useRef(null);
  const errorCountRef = useRef(0);
  const pollTimerRef = useRef(null);

  const fetchModels = useCallback(async () => {
    try {
      setError(null);
      const response = await axios.get(`${API_BASE_URL}/models`, { timeout: 15000 });
      setModels(response.data.models || []);
      setLastUpdated(new Date());
    } catch (err) {
      console.error('获取模型列表失败:', err);
      setError(err.message || '获取模型列表失败');
    }
  }, []);

  const fetchSettings = useCallback(async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/settings`, { timeout: 10000 });
      setModelsDir(response.data.models_dir || '');
    } catch (err) {
      console.error('Failed to load settings:', err);
      setError(err.response?.data?.detail || err.message || 'Failed to load settings');
    }
  }, []);

  const saveModelsDir = useCallback(async () => {
    setSavingModelsDir(true);
    try {
      const response = await axios.put(
        `${API_BASE_URL}/settings`,
        { models_dir: modelsDir },
        { timeout: 15000 },
      );
      setModelsDir(response.data.models_dir || modelsDir);
      setSelectedModel(null);
      setError(null);
      await fetchModels();
    } catch (err) {
      console.error('Failed to save model directory:', err);
      setError(err.response?.data?.detail || err.message || 'Failed to save model directory');
    } finally {
      setSavingModelsDir(false);
    }
  }, [modelsDir, fetchModels]);

  const _appendEntry = useCallback((entry) => {
    setLogEntries((prev) => {
      const next = [...prev, entry];
      return next.length > 5000 ? next.slice(next.length - 5000) : next;
    });
  }, []);

  const _startFallbackPolling = useCallback((modelName) => {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    pollTimerRef.current = setInterval(async () => {
      try {
        const response = await axios.get(`${API_BASE_URL}/models/${modelName}/log?lines=200`, { timeout: 12000 });
        const lines = Array.isArray(response.data?.lines) ? response.data.lines : [];
        setLogEntries(lines.map((l) => ({ text: l, level: 'info' })));
        setConnectionStatus('degraded');
      } catch (err) {
        console.error('轮询日志失败:', err);
      }
    }, POLL_INTERVAL);
  }, []);

  const connectLogStream = useCallback((modelName) => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setLogEntries([]);
    setError(null);
    errorCountRef.current = 0;
    setConnectionStatus('connecting');

    const es = new EventSource(`${API_BASE_URL}/models/${modelName}/log/stream`);
    eventSourceRef.current = es;

    es.onopen = () => {
      setConnectionStatus('connected');
      errorCountRef.current = 0;
    };

    es.onmessage = (evt) => {
      try {
        const obj = JSON.parse(evt.data);
        if (!obj || typeof obj.line !== 'string') return;
        _appendEntry({ text: obj.line, level: obj.level || 'info' });
        setConnectionStatus('connected');
        errorCountRef.current = 0;
      } catch (e) {
        console.error('[SSE] parse error', e);
      }
    };

    es.onerror = () => {
      console.error(`[SSE] connection error for ${modelName}`);
      errorCountRef.current += 1;
      if (errorCountRef.current >= LOG_STREAM_RETRY_THRESHOLD) {
        setConnectionStatus('degraded');
        es.close();
        eventSourceRef.current = null;
        _startFallbackPolling(modelName);
      } else {
        setConnectionStatus('disconnected');
      }
    };
  }, [_appendEntry, _startFallbackPolling]);

  const toggleModel = useCallback(async (model, currentStatus) => {
    try {
      const endpoint = currentStatus === 'running' ? 'stop' : 'start';
      await axios.post(`${API_BASE_URL}/models/${model.name}/${endpoint}`);
      setError(null);
      await fetchModels();
      if (selectedModel?.name === model.name) {
        if (eventSourceRef.current) {
          eventSourceRef.current.close();
          eventSourceRef.current = null;
        }
        if (pollTimerRef.current) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        setLogEntries([]);
        setLoading(true);
        try {
          const response = await axios.get(`${API_BASE_URL}/models/${model.name}/log?lines=80`, { timeout: 12000 });
          const lines = Array.isArray(response.data?.lines) ? response.data.lines : [];
          setLogEntries(lines.map((l) => ({ text: l, level: 'info' })));
        } catch (err) {
          console.error(`获取 ${model.name} 日志失败:`, err);
          setError(err.message || '获取日志失败');
        } finally {
          setLoading(false);
        }
        connectLogStream(model.name);
      }
    } catch (err) {
      console.error(`切换 ${model.name} 状态失败:`, err);
      setError(err.message || '操作失败');
    }
  }, [fetchModels, selectedModel, connectLogStream]);

  const handleSelectModel = useCallback(async (model) => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setSelectedModel(model);
    setLogEntries([]);
    setError(null);
    setLoading(true);
    try {
      const response = await axios.get(`${API_BASE_URL}/models/${model.name}/log?lines=80`, { timeout: 12000 });
      const lines = Array.isArray(response.data?.lines) ? response.data.lines : [];
      setLogEntries(lines.map((l) => ({ text: l, level: 'info' })));
    } catch (err) {
      console.error(`获取 ${model.name} 日志失败:`, err);
      setError(err.message || '获取日志失败');
    } finally {
      setLoading(false);
    }
    connectLogStream(model.name);
  }, [connectLogStream]);

  const handleToggleClick = useCallback((model, status) => {
    toggleModel(model, status);
  }, [toggleModel]);

  useEffect(() => {
    fetchModels();
    fetchSettings();
  }, [fetchModels, fetchSettings]);

  useEffect(() => {
    const interval = setInterval(fetchModels, POLL_INTERVAL);
    return () => clearInterval(interval);
  }, [fetchModels]);

  useEffect(() => {
    return () => {
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, []);

  const formatTime = (date) => {
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const connectionLabel =
    connectionStatus === 'connected'
      ? '实时连接'
      : connectionStatus === 'connecting'
      ? '连接中...'
      : connectionStatus === 'degraded'
      ? '已降级为轮询'
      : connectionStatus === 'disconnected'
      ? '连接断开'
      : '未连接';

  return (
    <div className="h-screen flex flex-col bg-gray-950 text-white overflow-hidden">
      <header className="bg-gray-900 border-b border-gray-800 px-6 py-4">
        <div className="flex items-center justify-between gap-8">
          <div className="shrink-0">
            <h1 className="text-xl font-bold">Local LLM Controller</h1>
            <p className="text-sm text-gray-400 mt-1">本地大语言模型管理面板</p>
          </div>

          <form
            className="flex min-w-0 flex-1 items-end justify-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              saveModelsDir();
            }}
          >
            <div className="w-full max-w-xl">
              <label htmlFor="models-dir" className="mb-1 block text-xs text-gray-400">
                模型目录
              </label>
              <input
                id="models-dir"
                type="text"
                value={modelsDir}
                onChange={(event) => setModelsDir(event.target.value)}
                placeholder="~/Desktop/local_models"
                className="w-full rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-200 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingModelsDir || !modelsDir.trim()}
              className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingModelsDir ? '保存中' : '保存'}
            </button>
          </form>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          models={models}
          selectedModel={selectedModel}
          onSelectModel={handleSelectModel}
          onToggle={handleToggleClick}
          error={error}
        />

        <main ref={mainPanelRef} className="flex-1 flex flex-col bg-gray-900 min-w-0">
          {/* System Resource Monitor - always visible at top */}
          <SystemStats />

          {selectedModel ? (
            <React.Fragment>
              <div className="px-6 py-4 border-b border-gray-800 shrink-0">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold text-white">
                      {selectedModel.name}
                    </h2>
                    <div className="flex items-center space-x-4 mt-1 text-sm text-gray-400">
                      <span>端口: {selectedModel.port}</span>
                      {selectedModel.active_processes && selectedModel.active_processes.length > 0 && (
                        <span>PIDs: {selectedModel.active_processes.join(', ')}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center space-x-2">
                    <span
                      className={`text-sm font-medium ${
                        selectedModel.status === 'running'
                          ? 'text-green-400'
                          : selectedModel.status === 'error'
                          ? 'text-orange-400'
                          : 'text-red-400'
                      }`}
                    >
                      {selectedModel.status === 'running'
                        ? '运行中'
                        : selectedModel.status === 'error'
                        ? '错误'
                        : '已停止'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex-1 overflow-hidden">
                {loading ? (
                  <div className="flex items-center justify-center h-full">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                  </div>
                ) : (
                  <LogViewer entries={logEntries} parentRef={mainPanelRef} />
                )}
              </div>
            </React.Fragment>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center text-gray-500">
                <svg
                  className="mx-auto h-16 w-16 text-gray-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={1}
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                  />
                </svg>
                <h3 className="mt-4 text-lg font-medium">请选择模型</h3>
                <p className="mt-2">从左侧列表选择一个模型查看日志</p>
              </div>
            </div>
          )}
        </main>
      </div>

      <footer className="bg-gray-900 border-t border-gray-800 px-6 py-3 shrink-0">
        <div className="flex items-center justify-between text-sm text-gray-400">
          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-2">
              {(connectionStatus === 'connected' || connectionStatus === 'connecting') && (
                <span
                  className={`w-2 h-2 rounded-full ${
                    connectionStatus === 'connected' ? 'bg-green-500' : 'bg-yellow-500'
                  } animate-pulse`}
                ></span>
              )}
              {connectionStatus === 'disconnected' && (
                <span className="w-2 h-2 bg-red-500 rounded-full"></span>
              )}
              {connectionStatus === 'degraded' && (
                <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
              )}
              {connectionStatus === 'idle' && (
                <span className="w-2 h-2 bg-blue-500 rounded-full"></span>
              )}
              <span>{connectionLabel}</span>
            </div>
            <span>|</span>
            <span>最后更新: {formatTime(lastUpdated)}</span>
          </div>
          {connectionStatus === 'degraded' && (
            <div className="text-xs text-orange-400 border border-orange-700 rounded px-2 py-1">
              实时连接不可用，已切换为轮询模式
            </div>
          )}
        </div>
        {error && (
          <div className="mt-2 text-xs text-red-400 bg-red-900/30 border border-red-700 rounded px-2 py-1">
            {error}
          </div>
        )}
      </footer>
    </div>
  );
}

export default App;
