import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { isNative } from './api.js';

// Android 原生端：不让 WebView 画到状态栏下面，避免内容被状态栏遮挡
if (isNative()) {
  import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
    StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    StatusBar.setBackgroundColor({ color: '#f5f6fa' }).catch(() => {});
  }).catch(() => {});
}

createRoot(document.getElementById('root')).render(<App />);
