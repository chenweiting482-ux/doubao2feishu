# doubao2feishu

## 简介

**豆包 Canvas → 飞书云文档，一键同步。**

在豆包网页版 Canvas 页面注入「同步到飞书」按钮（Chrome 插件），
点击后自动提取文档内容并转为 Markdown，POST 到本地 Python 服务，
终端交互选择飞书目标文件夹，调用飞书 CLI 创建云文档，标题/代码块/列表/表格格式完整保留。

同时支持文件监控模式：豆包客户端下载 .md 文件后自动检测并触发同步。

## 为什么需要这个 Skill？

飞书 CLI 的 `lark-cli docs +create --markdown` 可以创建文档，
但原生工作流需要：手动打开终端 → 手动敲命令 → 手动粘贴内容 → 手动填 folder token。

本 Skill 把全部步骤自动化，实现了类似 **Gemini Canvas → Google Docs** 的一键体验：

| 步骤 | 由谁完成 |
|------|---------|
| 在豆包 Canvas 点「同步到飞书」 | **你（唯一操作）** |
| 从 DOM 提取内容 → 转 Markdown | Chrome 插件自动完成 |
| 发送内容到本地服务 | 自动完成 |
| 询问目标位置 → 调用 CLI → 打开文档 | 终端交互 + 自动完成 |

## 前置条件

- **飞书 CLI** 已安装并完成登录
  ```bash
  npm install -g @larksuite/cli
  lark-cli config init
  lark-cli auth login --recommend
  ```
- **Chrome 浏览器**已加载 `chrome-extension/` 插件
- **Python 3.7+**（标准库，无需额外安装依赖）

## 架构

```
Chrome 插件（豆包网页端）
  │  用户点击「同步到飞书」按钮
  │  从 Slate.js 编辑器 DOM 提取内容（模糊匹配策略）
  │  转换为 Markdown
  ▼
POST http://127.0.0.1:9749/api/sync  { title, markdown, source_url }
  │
本地 Python 服务（doubao2feishu.py）
  │  收到内容 → 写入临时文件
  │  终端交互：询问目标文件夹 Token
  ▼
lark-cli docs +create --title "标题" --markdown "@/tmp/xxx.md" [--folder-token "fldcnXXX"]
  │
  ▼  飞书云文档创建成功
     桌面通知 + 自动打开浏览器

备用路径（文件监控）：
  豆包客户端 → 下载 .md → 本服务轮询下载目录 → 检测到新文件 → 同上流程
```

## 底层飞书 CLI 命令

```bash
# 同步到根目录
lark-cli docs +create --title "文档标题" --markdown "@/tmp/content.md"

# 同步到指定文件夹
lark-cli docs +create --title "文档标题" --markdown "@/tmp/content.md" --folder-token "fldcnXXXXX"
```

## 使用方式

### 启动服务

```bash
python doubao2feishu.py
```

### 网页端同步（主要方式）

1. 打开 https://www.doubao.com，使用 Canvas 编辑文档
2. 点击页面注入的**「同步到飞书 →」**按钮
3. 在终端选择目标位置（支持保存常用位置）
4. 文档自动创建，浏览器自动打开

### 客户端同步（备用方式）

1. 豆包客户端 Canvas → 下载 → Markdown
2. 本服务自动检测到新文件，终端弹出确认提示
3. 选择位置，完成同步

### 其他命令

```bash
python doubao2feishu.py --once ~/Downloads/文档.md   # 手动同步单个文件
python doubao2feishu.py --config                     # 修改监控目录和默认位置
python doubao2feishu.py --port 9750                  # 指定端口
```

## 支持的格式

| 豆包格式 | Markdown | 飞书渲染 |
|---------|---------|---------|
| 标题 H1-H6 | `# ## ###` | ✅ |
| 加粗 / 斜体 / 删除线 | `**` `*` `~~` | ✅ |
| 行内代码 / 代码块 | `` ` `` / ```` ``` ```` | ✅ |
| 有序 / 无序列表 | `1.` / `-` | ✅ |
| 引用块 | `>` | ✅ |
| 表格 | `\| col \|` | ✅ |
| 待办事项 | `- [ ] / - [x]` | ✅ |
| 分隔线 | `---` | ✅ |

## 平台支持

| 系统 | 状态 |
|------|------|
| Windows 10/11 | ✅ 已测试 |
| macOS | ✅ 支持 |
| Linux | ✅ 支持 |

## 权限说明

使用 `lark-cli auth login --recommend` 登录，该命令自动申请所需的文档读写权限。
无需手动配置 App ID / Secret。
