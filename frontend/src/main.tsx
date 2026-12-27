import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ConfigProvider, App as AntdApp, theme as antdTheme } from "antd";
import zhCN from "antd/locale/zh_CN";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          // prototype brand palette: --brand:#0369A1 / --brand-2:#0EA5E9
          colorPrimary: "#0369A1",
          colorInfo: "#0EA5E9",
          colorLink: "#0369A1",
          borderRadius: 8,
        },
        algorithm: antdTheme.defaultAlgorithm,
      }}
    >
      {/* AntdApp 提供 App.useApp() 消息上下文（axios 拦截器与页面统一使用） */}
      <AntdApp>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </AntdApp>
    </ConfigProvider>
  </React.StrictMode>,
);
