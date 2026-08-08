import React, { useRef, useEffect, useCallback, useState } from 'react';

const API_BASE_URL = '';
const POLL_INTERVAL = 5000;
const SSE_RETRY_THRESHOLD = 3;

const GAUGE_CX = 60;
const GAUGE_CY = 55;
const GAUGE_R = 40;
const GAUGE_SW = 10;

const ARC_START = { x: GAUGE_CX - GAUGE_R, y: GAUGE_CY };
const ARC_END = { x: GAUGE_CX + GAUGE_R, y: GAUGE_CY };

function percentColor(p) {
  if (p > 90) return '#ef4444';
  if (p > 70) return '#fbbf24';
  return '#22c55e';
}

function Gauge({ value, total, label, detail }) {
  const pct = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  const color = percentColor(pct);

  const angle = (pct / 100) * Math.PI;
  const endX = GAUGE_CX + GAUGE_R * Math.cos(Math.PI - angle);
  const endY = GAUGE_CY - GAUGE_R * Math.sin(Math.PI - angle);
  const largeArc = angle > Math.PI ? 1 : 0;

  const filledArc = pct > 0
    ? `M ${ARC_START.x} ${ARC_START.y} A ${GAUGE_R} ${GAUGE_R} 0 ${largeArc} 1 ${endX} ${endY}`
    : '';
  const bgArc = `M ${ARC_START.x} ${ARC_START.y} A ${GAUGE_R} ${GAUGE_R} 0 0 1 ${ARC_END.x} ${ARC_END.y}`;

  return (
    <div className="flex flex-col items-center">
      <svg width="120" height="70" viewBox="0 0 120 70">
        <path d={bgArc} fill="none" stroke="#333" strokeWidth={GAUGE_SW} strokeLinecap="round" />
        {filledArc && <path d={filledArc} fill="none" stroke={color} strokeWidth={GAUGE_SW} strokeLinecap="round" />}
        <text x={GAUGE_CX} y="48" textAnchor="middle" fill="#fff" fontSize="14" fontWeight="bold" fontFamily="system-ui">
          {label}
        </text>
        <text x={GAUGE_CX} y="60" textAnchor="middle" fill="#888" fontSize="10" fontFamily="system-ui">
          {detail}
        </text>
      </svg>
    </div>
  );
}

function SystemStats() {
  const [stats, setStats] = useState({ memory: {}, gpu: [] });
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const esRef = useRef(null);
  const errRef = useRef(0);
  const timerRef = useRef(null);

  const fetchData = useCallback(async () => {
    try {
      const r = await window.fetch(`${API_BASE_URL}/api/system/stats`);
      if (r.ok) {
        const d = await r.json();
        setStats(d);
        setError(null);
        errRef.current = 0;
        setStatus('connected');
      } else {
        setError(`API returned ${r.status}`);
        setStatus('degraded');
      }
    } catch (e) {
      console.error('[SystemStats] fetch error:', e);
      setError(`Fetch failed: ${e.message}`);
      setStatus('disconnected');
    }
  }, []);

  const connect = useCallback(() => {
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    errRef.current = 0;
    setError(null);

    const url = `${API_BASE_URL}/api/system/stats/stream`;
    console.log('[SystemStats] Connecting to:', url);

    const es = new EventSource(url);
    esRef.current = es;

    es.onopen = () => {
      console.log('[SystemStats] SSE connected');
      setStatus('connected');
      errRef.current = 0;
      setError(null);
    };

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        console.log('[SystemStats] SSE message:', data);
        setStats(data);
        setStatus('connected');
        errRef.current = 0;
        setError(null);
      } catch (err) {
        console.error('[SystemStats] parse error:', err, 'data:', e.data);
      }
    };

    es.onerror = (e) => {
      console.error('[SystemStats] SSE error:', e);
      errRef.current += 1;
      if (errRef.current >= SSE_RETRY_THRESHOLD) {
        console.warn('[SystemStats] SSE failed, switching to polling');
        setStatus('degraded');
        setError('SSE connection failed, using polling');
        es.close();
        esRef.current = null;
        timerRef.current = setInterval(fetchData, POLL_INTERVAL);
      } else {
        setStatus('disconnected');
      }
    };
  }, [fetchData]);

  useEffect(() => {
    console.log('[SystemStats] Component mounted, fetching initial data...');
    fetchData();
    connect();
    return () => {
      console.log('[SystemStats] Component unmounting, cleaning up');
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [fetchData, connect]);

  const mem = stats.memory || {};
  const used = (mem.used_gb || 0).toFixed(1);
  const total = (mem.total_gb || 0).toFixed(1);
  const memPct = mem.percent || 0;

  const gpus = stats.gpu && Array.isArray(stats.gpu) ? stats.gpu : [];
  const gpuErr = stats.gpu && !Array.isArray(stats.gpu) && stats.gpu.error;

  const connColor = status === 'connected' ? '#22c55e'
    : status === 'connecting' ? '#fbbf24'
    : status === 'degraded' ? '#f97316' : '#6b7280';
  const connLabel = status === 'connected' ? 'Real-time'
    : status === 'connecting' ? 'Connecting...'
    : status === 'degraded' ? 'Polling' : 'Idle';

  return (
    <div className="bg-[#0a0a0a] border border-[#222222] rounded-lg p-3 mb-3">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-semibold text-gray-300 uppercase tracking-wide">
          System Monitor
        </span>
        <div className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: connColor }}></span>
          <span className="text-[10px] text-gray-500">{connLabel}</span>
        </div>
      </div>

      {/* Error display */}
      {error && (
        <div className="mb-3 p-2 bg-red-900/20 border border-red-700 rounded text-[10px] text-red-400">
          {error}
        </div>
      )}

      {/* Top: System Memory gauge */}
      <div className="mb-3">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs text-gray-400 font-medium">System Memory</span>
          <span className="text-xs text-gray-500">{used} / {total} GB</span>
        </div>
        <div className="flex items-center gap-3">
          <Gauge value={memPct} total={100} label={`${memPct}%`} detail={`${used} / ${total} GB`} />
          {/* Progress bar */}
          <div className="flex-1 flex flex-col justify-center">
            <div className="w-full h-2 bg-[#111111] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${memPct}%`,
                  backgroundColor: percentColor(memPct),
                }}
              />
            </div>
            {memPct > 90 && (
              <span className="text-[10px] text-red-400 mt-1">⚠ High memory usage</span>
            )}
          </div>
        </div>
      </div>

      {/* Bottom: GPU Utilization */}
      {gpuErr ? (
        <div className="bg-[#111111] border border-[#222222] rounded px-3 py-2">
          <span className="text-xs text-gray-500">
            GPU information unavailable: {gpuErr}
          </span>
        </div>
      ) : gpus.length === 0 ? (
        <div className="bg-[#111111] border border-[#222222] rounded px-3 py-2">
          <span className="text-xs text-gray-500">No GPUs detected</span>
        </div>
      ) : (
        <div className="space-y-2">
          {gpus.map((g, i) => {
            const util = g.utilization_percent || 0;
            const temp = g.temperature_c ?? null;
            const memUsed = g.memory_used_gb || 0;
            const memTot = g.memory_total_gb || 0;
            const gpuPct = memTot > 0 ? (memUsed / memTot) * 100 : 0;
            return (
              <div key={i} className="bg-[#111111] border border-[#222222] rounded p-2">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-gray-300 font-medium">GPU {i}</span>
                  <span className="text-[10px] text-gray-500">
                    {util}% {temp != null ? `• ${temp}°C` : ''}
                  </span>
                </div>
                {memTot > 0 && (
                  <div className="w-full h-1.5 bg-[#1a1a1a] rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${gpuPct}%`,
                        backgroundColor: percentColor(gpuPct),
                      }}
                    />
                  </div>
                )}
                <div className="flex items-center justify-between mt-0.5">
                  <span className="text-[10px] text-gray-600">VRAM</span>
                  <span className="text-[10px] text-gray-500">
                    {memUsed.toFixed(1)} / {memTot.toFixed(1)} GB
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {status === 'degraded' && (
        <div className="mt-2 text-[10px] text-[#f97316] border border-[#f97316] rounded px-2 py-1">
          SSE unavailable, switched to polling
        </div>
      )}
    </div>
  );
}

export default SystemStats;