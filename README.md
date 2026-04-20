# doubao2feishu

**豆包 Canvas → 飞书云文档，一键同步**

[![MIT License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python 3.7+](https://img.shields.io/badge/Python-3.7%2B-blue.svg)](https://python.org)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)]()
[![飞书CLI Skill](https://img.shields.io/badge/%E9%A3%9E%E4%B9%A6CLI-Skill-blue)](https://github.com/larksuite/cli)

> Claude → WPS，一键打开。Gemini → Google Docs，一键导出。
>
> **豆包 → 飞书？现在也可以了。**

在豆包 Canvas 页面点一个按钮，飞书云文档就出现了。标题、正文、代码块、列表、表格格式完整保留。

```
豆包 Canvas 网页                            飞书云文档
┌────────────────────┐                    ┌────────────────────┐
│ # AI趋势分析        │  点击              │ AI趋势分析          │
│                    │ 「同步到飞书」       │                    │
│ ## 第一章           │ ──────────────→   │ 第一章              │
│ - 要点1            │   约 3 秒           │ • 要点1             │
│ - 要点2            │                    │ • 要点2             │
│ ```python          │                    │ ┌──────────────┐   │
│ print("hello")     │                    │ │print("hello") │   │
│ ```                │                    │ └──────────────┘   │
└────────────────────┘                    └────────────────────┘
```

## 系统要求

| 依赖 | 版本 | 说明 |
|------|------|------|
| Python | 3.7+ | 标准库，零额外依赖 |
| 飞书 CLI | 最新版 | `npm install -g @larksuite/cli` |
| Chrome / Edge | 任意版本 | 支持 Manifest V3 的浏览器 |
| 操作系统 | Windows / macOS / Linux | 均已支持 |

## 安装（约 3 分钟）

### 1. 安装飞书 CLI 并登录

```bash
npm install -g @larksuite/cli
lark-cli config init
lark-cli auth login --recommend
```

### 2. 下载项目

```bash
git clone https://github.com/your-username/doubao2feishu.git
cd doubao2feishu
```

或直接点击 GitHub 页面右上角的 **Code → Download ZIP**，解压。

### 3. 加载 Chrome 插件

1. 打开 `chrome://extensions/`
2. 右上角开启**开发者模式**
3. 点击**加载已解压的扩展程序**
4. 选择项目里的 `chrome-extension/` 文件夹

### 4. 启动本地服务

```bash
python doubao2feishu.py
```

启动成功后终端显示：

```
  ╔══════════════════════════════════════════════════╗
  ║   🤖 doubao2feishu — 豆包Canvas → 飞书文档       ║
  ╚══════════════════════════════════════════════════╝

  飞书CLI: lark-cli ✅
  HTTP服务: http://127.0.0.1:9749 ✅
  文件监控: /Users/you/Downloads, /Users/you/Desktop

  等待中... 按 Ctrl+C 停止
```

## 使用

### 网页端（主要方式）

1. 打开 [doubao.com](https://www.doubao.com)，让 AI 生成或编辑 Canvas 文档
2. 点击页面注入的**「同步到飞书 →」**按钮
3. 终端弹出交互提示：
<img width="1888" height="968" alt="image" src="https://github.com/user-attachments/assets/8f635e26-aca1-4b33-85b3-ca285ca79cd7" />




  ═══════════════════════════════════════════
  📄 收到来自Chrome插件的文档
  📝 AI Integration in Solar Smart Grids
  📊 3842 字
  ═══════════════════════════════════════════

  同步到飞书？[Y/n] y

  📁 同步到哪里？

  [1] 📁 上次使用的位置
  [2] 📁 我的空间（根目录）
  [3] ✏️  输入文件夹Token

  请选择 [1-3，回车=1]:
```

4. 选完位置，文档自动创建，浏览器自动打开飞书文档链接

### 客户端备用方式

豆包 Canvas 里点**下载 → Markdown**，本地服务自动检测到新文件，弹出同样的交互提示。

### 其他命令

```bash
# 手动同步单个文件
python doubao2feishu.py --once ~/Downloads/我的文档.md

# 修改配置（监控目录、默认文件夹 Token 等）
python doubao2feishu.py --config

# 指定端口（默认 9749）
python doubao2feishu.py --port 9750
```

## 工作原理

```
Chrome 插件（豆包网页端）
  │  用户点击「同步到飞书」
  │  从 Slate.js DOM 提取内容 → Markdown
  ▼
POST http://127.0.0.1:9749/api/sync
  │
本地 Python 服务
  │  终端交互询问目标位置
  ▼
lark-cli docs +create --title "标题" --markdown "@/tmp/xxx.md" --folder-token "fldcnXXX"
  │
  ▼  飞书云文档创建成功
  │  桌面通知 + 自动打开浏览器
  ▼
```

**内容提取策略**：插件对 Slate.js 编辑器 DOM 做模糊匹配，通过 HTML 标签和 class 前缀判断块类型（标题/代码块/列表/表格/引用），不依赖具体 class 名，兼容豆包页面更新。

## 两种模式对比

| 模式 | 适用场景 | 触发方式 |
|------|---------|---------|
| **Chrome 插件**（主推） | 网页版豆包用户 | 点页面按钮，一键同步 |
| **文件监控**（备用） | 客户端豆包用户 | 下载 .md 文件，自动检测 |

两种模式同时运行，共享配置和飞书 CLI。

## 常见问题

**Q：启动时提示"飞书CLI未安装"**

```bash
npm install -g @larksuite/cli
lark-cli config init
lark-cli auth login --recommend
```

**Q：按钮没有出现在豆包页面**

- 确认 Chrome 已加载 `chrome-extension/` 文件夹（不是根目录）
- 确认当前页面 URL 是 `doubao.com/doc/*` 或 `doubao.com/chat/*`
- 打开 Chrome DevTools Console 查看是否有报错

**Q：点击按钮提示"本地服务未启动"**

运行 `python doubao2feishu.py`，确认终端显示 `HTTP服务: http://127.0.0.1:9749 ✅`

**Q：同步后飞书文档格式不对**

飞书 CLI 的 `--markdown` 参数负责渲染。遇到特殊格式（嵌套列表、复杂表格）可以打开文档后手动调整。

**Q：Windows 下运行报编码错误**

确保使用 Python 3.7+，脚本已内置 Windows GBK 编码适配。

## 项目结构

```
doubao2feishu/
├── doubao2feishu.py          # 本地服务 + 文件监控（单文件，零依赖）
├── chrome-extension/
│   ├── manifest.json         # Chrome 插件配置（Manifest V3）
│   ├── content.js            # DOM 提取 + Markdown 转换 + 按钮注入
│   ├── content.css           # 按钮样式
│   └── icons/
│       ├── icon48.png
│       └── icon128.png
├── SKILL.md                  # 飞书 CLI Skill 描述文件
├── README.md
└── LICENSE
```

## License

[MIT](LICENSE) © 2024

---

[飞书 CLI 创作者大赛](https://waytoagi.feishu.cn/wiki/R4S3w8wTTie04nkYiL6c8rxon4d) 技术赛道参赛作品
