import React from 'react';
import ModelCard from './ModelCard';

function Sidebar({ models, selectedModel, onSelectModel, onToggle }) {
  return (
    <aside className="w-64 bg-gray-900 border-r border-gray-800 flex flex-col h-full">
      <div className="p-4 border-b border-gray-800">
        <h2 className="text-white font-semibold text-lg">模型列表</h2>
        <p className="text-sm text-gray-400 mt-1">
          共 {models.length} 个模型
        </p>
      </div>

      <div className="flex-1 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-700 scrollbar-track-gray-900">
        {models.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            <p>暂无模型</p>
            <p className="text-xs mt-2">请在顶部设置的模型目录中添加模型</p>
          </div>
        ) : (
          <div className="divide-y divide-gray-800">
            {models.map((model) => (
              <ModelCard
                key={model.name}
                model={model}
                isSelected={selectedModel?.name === model.name}
                onClick={() => onSelectModel(model)}
                onToggle={onToggle}
              />
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

export default Sidebar;
