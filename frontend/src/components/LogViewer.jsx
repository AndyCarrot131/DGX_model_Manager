import React, { useRef, useEffect, useMemo, useState } from 'react';
import { FixedSizeList as List } from 'react-window';

function LogViewer({ entries = [], parentRef }) {
  const listRef = useRef(null);
  const [containerHeight, setContainerHeight] = useState(500);

  const logEntries = Array.isArray(entries) ? entries : [];

  useEffect(() => {
    const updateHeight = () => {
      if (parentRef?.current) {
        const rect = parentRef.current.getBoundingClientRect();
        const headerHeight = 80;
        const footerHeight = 50;
        const padding = 20;
        const height = Math.max(300, rect.height - headerHeight - footerHeight - padding);
        setContainerHeight(height);
      } else {
        setContainerHeight(500);
      }
    };

    updateHeight();
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, [parentRef]);

  useEffect(() => {
    if (listRef.current && logEntries.length > 0) {
      listRef.current.scrollToItem(logEntries.length - 1, 'end');
    }
  }, [logEntries]);

  const Row = useMemo(() => {
    return ({ index, style }) => {
      const entry = logEntries[index];
      if (!entry) return null;
      const line = entry.text || '';
      const level = entry.level || 'info';

      const bg = level === 'error' ? '#452424' : 'transparent';
      const color = level === 'error' ? '#f87373' : '#9ca3af';

      return (
        <div
          style={{ ...style, overflow: 'hidden' }}
          className="hover:bg-gray-800 transition-colors duration-150"
          title={line}
        >
          <span
            className="block"
            style={{
              fontFamily: "'JetBrains Mono', 'Fira Code', Consolas, monospace",
              fontSize: '12px',
              lineHeight: '18px',
              padding: '0 12px',
              borderBottom: '1px solid #1a1a1a',
              backgroundColor: bg,
              color,
              minHeight: '22px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {line}
          </span>
        </div>
      );
    };
  }, [logEntries]);

  if (!logEntries || logEntries.length === 0) {
    return (
      <div className="flex items-center justify-center h-full text-gray-500 bg-[#111111]">
        <p className="font-mono text-sm">暂无日志数据</p>
      </div>
    );
  }

  return (
    <div className="h-full w-full bg-[#111111] overflow-y-auto">
      <List
        ref={listRef}
        height={containerHeight}
        width="100%"
        itemCount={logEntries.length}
        itemSize={22}
      >
        {Row}
      </List>
    </div>
  );
}

export default LogViewer;
