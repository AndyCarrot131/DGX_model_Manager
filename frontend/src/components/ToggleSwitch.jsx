import React from 'react';

function ToggleSwitch({ isOn, onToggle, loading, model, status }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onToggle(model, status);
      }}
      disabled={loading}
      className={
        "relative w-12 h-6 rounded-full transition-colors duration-300 ease-in-out focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-offset-gray-900 " +
        (isOn ? 'bg-green-600 hover:bg-green-700 focus:ring-green-500' : 'bg-red-600 hover:bg-red-700 focus:ring-red-500') +
        (loading ? ' opacity-50 cursor-not-allowed' : ' cursor-pointer')
      }
      aria-label={isOn ? '停止模型' : '启动模型'}
      title={isOn ? '点击停止' : '点击启动'}
    >
      <span className="sr-only">{isOn ? '停止' : '启动'}</span>
      <span
        className={
          "absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-md transform transition-transform duration-300 ease-in-out " +
          (isOn ? 'translate-x-6' : 'translate-x-0')
        }
      />
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <svg className="animate-spin h-3 w-3 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
        </span>
      )}
    </button>
  );
}

export default ToggleSwitch;
