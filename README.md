# ReqMock

一款桌面端 API 调试客户端 + Mock 服务器工具，类似 Postman，采用 JetBrains 风格 UI 设计。

![Electron](https://img.shields.io/badge/Electron-33-47848F?logo=electron)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite)
![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6?logo=windows)

## ✨ 功能特性

### HTTP 客户端
- 支持 HTTP/1.1、HTTP/2
- 代理设置 & 重定向控制
- 请求取消（AbortController）
- 前置/后置脚本（Pre-request / Post-request Script）
- Cookie 自动管理（RFC 6265）
- 环境变量 & 变量替换
- 请求参数预设（分页、时间戳、排序等）
- Headers 预设
- cURL 导入 / HAR 导入

### Mock 服务器
- 模板响应 / 脚本响应 / 条件路由
- 动态端口启停
- 路由热更新

### 实时连接
- WebSocket 客户端（消息搜索）
- SSE 客户端（支持 3xx 重定向）

### 集合管理
- Collection Runner（支持并发执行）
- 集合树拖拽排序
- API 集合浮层：左侧“集合 → 文件夹”树形导航（嵌套文件夹可逐层展开），右侧同接口分组的紧凑列表 / 卡片双视图；`Space` 快速预览，`Enter` 打开，方向键导航；`Ctrl/⌘` / `Shift` 多选后可批量运行、置顶、批量修改、移动或删除
- 请求历史记录（搜索 + 200 条上限）

### 代码编辑器
- 基于 CodeMirror 6
- JSON / XML / HTML 语法高亮
- 代码折叠（动画效果）
- 搜索替换（自动展开折叠区域定位）
- 行注释切换（Ctrl+/）
- 脚本模板库（快速插入常用代码片段）

### 快捷键（IDEA 风格）
| 快捷键 | 功能 |
|--------|------|
| Shift+F10 | 发送请求 |
| Ctrl+K / Ctrl+Shift+A | 快速操作中心（聚光灯搜索） |
| Ctrl+S | 保存 |
| Ctrl+T | 新建标签 |
| Ctrl+F4 | 关闭标签 |
| Ctrl+D | 复制标签 |
| Alt+← / → | 切换标签 |
| Ctrl+E | 切换环境 |
| Alt+1 | 切换侧边栏 |
| Ctrl+/ | 注释行 |
| F1 | 快捷键速查 |

### 其他
- 深色 / 浅色主题切换：浅色为暖白纸面，深色为烟熏暖炭黑；双主题共用磨砂玻璃卡片、胶囊页签/控件与统一圆角语言
- 聚光灯式交互：`Ctrl+K` 快速操作、`Ctrl+Shift+F` 全局搜索与顶栏搜索统一支持多关键词、分组、最近记录与键盘导航
- 设置页、弹窗、右键菜单、快捷键速查采用玻璃浮层与弹簧反馈；性能不足时由 GPU 状态自适应降级毛玻璃等重效果
- 完整键盘闭环：模态焦点圈与关闭后焦点归还、菜单 ↑↓/Home/End/Enter/Esc 导航、中文输入法组合态保护
- 删除集合、文件夹、请求、环境、Mock 路由或历史记录后，可在右上角提示条中一键撤销并原位恢复
- 响应区空状态会汇总当前请求的方法、URL、环境、启用参数、请求头与脚本状态，并可直接发送
- 底部控制台：结构化请求日志（可展开最终 URL、错误与请求 / 响应 Headers）、脚本 `log` / `warn` / `error` 分级、Mock 命中路由与状态；支持当前页签筛选、键盘切换页签与空状态提示
- URL / 参数值输入框的选区右键菜单保留 URL 编解码，并补齐剪切、复制、粘贴、删除、全选；删除或替换后输入框保持焦点
- 双主题浮层统一：预设菜单、右键菜单、变量解析预览、预设管理弹窗与 AI 查询响应抽屉均挂载到页面顶层并按视口定位；Mock 路由列表右键支持打开、转调试请求、复制路径与删除，非文本编辑区域不再弹出系统原生编辑菜单
- 历史页签的范围切换（这条请求 / 同接口全部）采用不换行的胶囊分段控件；AI 查询响应抽屉同步浅色暖白与暗色烟熏玻璃视觉
- 标签拖拽排序 & 双击重命名
- 标签右键菜单（关闭所有/左侧/右侧）
- 环境快速切换下拉
- 自动更新（GitHub Releases）
- GPU 加速自适应（RDP/VM 环境兼容）

## 🚀 快速开始

### 环境要求

- Node.js >= 18
- npm >= 9

### 开发

```bash
# 安装依赖
npm install

# 启动开发服务器（Vite + Electron）
npm run dev
```

#### 在 Electron 宿主的内置终端里启动

WorkBuddy / Cursor / VS Code 等工具自身是 Electron 应用，其内置终端会继承 `ELECTRON_RUN_AS_NODE=1`。
此时 `electron .` 被当作纯 Node 执行，`require('electron')` 只返回可执行文件路径字符串，解构出的 `app`
为 `undefined`，主进程会在 `electron/main.cjs` 首行 `app.disableHardwareAcceleration()` 处崩溃：

```bash
unset ELECTRON_RUN_AS_NODE && npm run dev
```

用系统原生终端（CMD / PowerShell / Windows Terminal）启动则无此问题。

另：关闭 Electron 窗口后 `npm run dev` 会显示 `exited with code 1`，这是 `concurrently -k` 在窗口
正常退出（code 0）后连带终止 Vite 所致，**不是启动失败**，无需排查。

### 构建

```bash
# 打包 Windows x64 安装包
npm run dist
```

构建产物输出到 `release/` 目录。

### 测试

```bash
# 静态检查（CSS token / 未导入标识符）+ 全部无 GUI 冒烟测试
npm test

# 仅运行冒烟测试（逐文件顺序执行，避免本地端口冲突）
npm run test:smoke
```

冒烟测试覆盖集合/环境工具、集合视图分组与搜索排序、cURL/GraphQL/导入导出、Collection Runner、脚本模板、SSE/WebSocket、Mock 脚本沙箱与 HTTP 客户端边界行为。

## 📦 自动构建 & 发布

项目使用 GitHub Actions 自动构建。推送 tag 即可触发：

```bash
# 更新 package.json 中的 version
git tag v0.2.0
git push origin v0.2.0
```

CI 会自动：
1. 安装依赖 & 构建前端
2. electron-builder 打包 Windows NSIS 安装包
3. 创建 GitHub Release 并上传安装包

用户打开 App 后会自动检测更新。

## 🏗️ 技术栈

| 层级 | 技术 |
|------|------|
| 框架 | Electron 33 |
| 前端 | React 18 + Vite 6 |
| 编辑器 | CodeMirror 6 |
| 打包 | electron-builder (NSIS) |
| 自动更新 | electron-updater (GitHub provider) |
| CI/CD | GitHub Actions |

## 📁 项目结构

```
ReqMock/
├── electron/           # 主进程
│   ├── main.cjs        # 入口：窗口管理、IPC 注册
│   ├── preload.cjs     # 预加载脚本（contextBridge）
│   ├── httpClient.cjs  # HTTP 请求引擎
│   ├── mockServer.cjs  # Mock 服务器
│   ├── wsClient.cjs    # WebSocket 管理
│   ├── sseClient.cjs   # SSE 管理
│   ├── store.cjs       # 数据持久化
│   ├── updater.cjs     # 自动更新
│   └── mockScript.cjs  # Mock 脚本沙箱
├── src/                # 渲染进程（React）
│   ├── components/     # UI 组件
│   ├── contexts/       # React Context
│   ├── hooks/          # 自定义 Hooks
│   ├── utils/          # 工具函数
│   ├── styles.css      # 全局样式
│   ├── App.jsx         # 主应用
│   └── main.jsx        # 入口
├── public/             # 静态资源
├── build/              # 构建资源（图标等）
├── tests/              # 测试
└── .github/workflows/  # CI 配置
```

## 📄 License

MIT
