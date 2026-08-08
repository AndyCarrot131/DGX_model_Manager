import React from 'react';
import ToggleSwitch from './ToggleSwitch';

function ModelCard({ model, isSelected, onClick, onToggle }) {
  const getStatusColor = (status) => {
    switch (status) {
      case 'running':
        return 'bg-green-500';
      case 'stopped':
        return 'bg-red-500';
      case 'error':
        return 'bg-orange-500';
      default:
        return 'bg-gray-500';
    }
  };

  const getStatusLabel = (status) => {
    switch (status) {
      case 'running':
        return '运行中';
      case 'stopped':
        return '已停止';
      case 'error':
        return '错误';
      default:
        return status;
    }
  };

  const isLoading = onToggle && onToggle.loading;

  return (
    <div
      onClick={onClick}
      className={`
        p-4 border-l-4 cursor-pointer transition-all duration-200
        ${isSelected 
          ? 'bg-gray-800 border-l-blue-500' 
          : 'bg-gray-900 border-l-gray-700 hover:bg-gray-800'}
      `}
    >
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-white font-medium truncate pr-2">
          {model.name}
        </h3>
        <div className="flex items-center space-x-2">
          <span className={`w-2.5 h-2.5 rounded-full ${getStatusColor(model.status)} shadow-sm`} />
          <span className="text-xs text-gray-400 hidden sm:inline">
            {getStatusLabel(model.status)}
          </span>
        </div>
      </div>

      {model.port && (
        <div className="text-xs text-gray-400 mb-1">
          端口: {model.port}
        </div>
      )}

      {model.pids && model.pids.length > 0 && (
        <div className="text-xs text-gray-500 mb-2">
          PIDs: {model.pids.join(', ')}
        </div>
      )}

      {model.launch_script && (
        <div className="text-xs text-gray-600 truncate mb-3">
          {model.launch_script}
        </div>
      )}

      <div className="flex justify-end">
        <ToggleSwitch
          isOn={model.status === 'running'}
          onToggle={onToggle}
          loading={isLoading}
          model={model}
          status={model.status}
        />
      </div>
    </div>
  );
}

export default ModelCard;