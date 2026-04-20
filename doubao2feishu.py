#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
doubao2feishu — 豆包Canvas → 飞书文档 自动同步

启动后同时运行：
  1. HTTP服务(端口9749)：接收Chrome插件发来的Canvas内容
  2. 文件监控：检测下载目录新增的.md文件（客户端备用）

使用：
  python doubao2feishu.py              # 启动
  python doubao2feishu.py --once 文件   # 单次同步
  python doubao2feishu.py --config     # 修改配置
"""

import subprocess, sys, os, time, json, re, signal, argparse, threading
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from datetime import datetime

# ============================================================
# 配置
# ============================================================
CONFIG_DIR = os.path.expanduser("~/.doubao2feishu")
CONFIG_FILE = os.path.join(CONFIG_DIR, "config.json")
PORT = 9749

DEFAULT_CONFIG = {
    "watch_dirs": [],
    "default_folder_token": "",
    "poll_interval": 3,
    "auto_open": True,
    "title_prefix": "",
    "saved_folders": {},
}


def get_download_dirs():
    dirs = []
    for name in ["~/Downloads", "~/下载", "~/Desktop", "~/桌面"]:
        d = os.path.expanduser(name)
        if os.path.isdir(d):
            dirs.append(d)
    return dirs


def load_config():
    config = DEFAULT_CONFIG.copy()
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                config.update(json.load(f))
        except Exception:
            pass
    if not config["watch_dirs"]:
        config["watch_dirs"] = get_download_dirs()
    return config


def save_config(config):
    os.makedirs(CONFIG_DIR, exist_ok=True)
    with open(CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(config, f, ensure_ascii=False, indent=2)


def log(msg):
    ts = datetime.now().strftime("%H:%M:%S")
    print(f"  [{ts}] {msg}")


# ============================================================
# 飞书CLI（跨平台：Windows用shell=True，Mac/Linux用列表）
# ============================================================
IS_WIN = sys.platform == "win32"
CLI_ENC = "gbk" if IS_WIN else "utf-8"


def _run(cmd_list, **kwargs):
    """跨平台 subprocess.run：Windows 用 shell+字符串，其他用列表"""
    if IS_WIN:
        return subprocess.run(
            subprocess.list2cmdline(cmd_list),
            shell=True, errors="replace", **kwargs
        )
    return subprocess.run(cmd_list, **kwargs)


def detect_cli():
    for cmd in ["lark-cli", "lark"]:
        try:
            r = _run([cmd, "--version"],
                     capture_output=True, text=True, encoding=CLI_ENC, timeout=10)
            if r.returncode == 0:
                return cmd
        except (FileNotFoundError, subprocess.TimeoutExpired):
            continue
    return None


def create_doc(cli, title, markdown, folder_token=None):
    import tempfile
    with tempfile.NamedTemporaryFile(mode='w', suffix='.md', delete=False, encoding='utf-8') as tmp:
        tmp.write(markdown)
        tmp_path = tmp.name
    try:
        cmd = [cli, "docs", "+create", "--title", title, "--markdown", f"@{tmp_path}"]
        if folder_token:
            cmd.extend(["--folder-token", folder_token])
        r = _run(cmd, capture_output=True, text=True, encoding=CLI_ENC, timeout=60)
        if r.returncode == 0:
            url = ""
            try:
                data = json.loads(r.stdout)
                url = data.get("url") or data.get("data", {}).get("url", "")
            except Exception:
                m = re.search(r'https?://[^\s"\']+', r.stdout or "")
                url = m.group() if m else ""
            return {"success": True, "url": url}
        err = (r.stderr or "").strip() or (r.stdout or "").strip() or "未知错误"
        return {"success": False, "error": err}
    except subprocess.TimeoutExpired:
        return {"success": False, "error": "超时(60s)"}
    except Exception as e:
        return {"success": False, "error": str(e)}
    finally:
        try:
            os.unlink(tmp_path)
        except Exception:
            pass


def open_url(url):
    if not url:
        return
    try:
        if sys.platform == "darwin":
            subprocess.Popen(["open", url])
        elif sys.platform == "win32":
            os.startfile(url)
        else:
            subprocess.Popen(["xdg-open", url])
    except Exception:
        pass


def notify(title, message):
    try:
        if sys.platform == "darwin":
            subprocess.run(["osascript", "-e",
                f'display notification "{message}" with title "{title}"'], timeout=5)
        elif sys.platform == "win32":
            subprocess.run(["powershell", "-Command",
                f'Add-Type -AssemblyName System.Windows.Forms;'
                f'$n=New-Object System.Windows.Forms.NotifyIcon;'
                f'$n.Icon=[System.Drawing.SystemIcons]::Information;'
                f'$n.Visible=$true;'
                f'$n.ShowBalloonTip(3000,\"{title}\",\"{message}\",'
                f'[System.Windows.Forms.ToolTipIcon]::Info)'],
                timeout=5, capture_output=True)
        else:
            subprocess.run(["notify-send", title, message], timeout=5)
    except Exception:
        pass


# ============================================================
# 交互式询问
# ============================================================
def ask_sync_location(title, char_count, config, source="插件"):
    print()
    print("  ═══════════════════════════════════════════")
    print(f"  📄 收到来自{source}的文档")
    print(f"  📝 {title[:40]}")
    print(f"  📊 {char_count} 字")
    print("  ═══════════════════════════════════════════")
    print()

    try:
        answer = input("  同步到飞书？[Y/n] ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        return None

    if answer and answer not in ("y", "yes", "是", ""):
        return None

    print()
    print("  📁 同步到哪里？")
    print()

    options = []
    idx = 1

    if config.get("default_folder_token"):
        options.append(("上次使用的位置", config["default_folder_token"]))
        print(f"  [{idx}] 📁 上次使用的位置")
        idx += 1

    for name, token in config.get("saved_folders", {}).items():
        if token != config.get("default_folder_token"):
            options.append((name, token))
            print(f"  [{idx}] 📁 {name}")
            idx += 1

    options.append(("我的空间（根目录）", ""))
    print(f"  [{idx}] 📁 我的空间（根目录）")
    idx += 1
    print(f"  [{idx}] ✏️  输入文件夹Token")
    print()

    try:
        choice = input(f"  请选择 [1-{idx}，回车=1]: ").strip()
    except (EOFError, KeyboardInterrupt):
        return None

    if not choice:
        choice = "1"

    try:
        n = int(choice)
    except ValueError:
        if choice.startswith("fld"):
            return choice
        return ""

    if n == idx:
        try:
            token = input("  文件夹Token (fldcn...): ").strip()
            name = input("  保存名称（回车跳过）: ").strip()
        except (EOFError, KeyboardInterrupt):
            return ""
        if name and token:
            config.setdefault("saved_folders", {})[name] = token
            config["default_folder_token"] = token
            save_config(config)
            log(f"已保存位置「{name}」")
        return token
    elif 1 <= n <= len(options):
        _, token = options[n - 1]
        if token:
            config["default_folder_token"] = token
            save_config(config)
        return token

    return ""


def do_sync(cli, title, markdown, config, source="插件"):
    char_count = len(markdown.replace(" ", "").replace("\n", ""))
    folder_token = ask_sync_location(title, char_count, config, source)

    if folder_token is None:
        log("已跳过")
        return {"success": False, "skipped": True}

    prefix = config.get("title_prefix", "")
    full_title = f"{prefix}{title}" if prefix else title

    print()
    log(f"正在同步: {full_title}")
    result = create_doc(cli, full_title, markdown, folder_token)

    if result["success"]:
        log("✅ 同步成功！")
        if result.get("url"):
            log(f"🔗 {result['url']}")
        notify("已同步到飞书", full_title)
        if config.get("auto_open") and result.get("url"):
            open_url(result["url"])
    else:
        log(f"❌ 失败: {result['error']}")
        notify("同步失败", result.get("error", ""))

    print()
    return result


# ============================================================
# HTTP服务（接收Chrome插件请求）
# ============================================================
class SyncHandler(BaseHTTPRequestHandler):
    cli = None
    config = None
    sync_lock = threading.Lock()

    def do_POST(self):
        if self.path != '/api/sync':
            self.send_error(404)
            return

        length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(length).decode('utf-8')

        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            self.respond(400, {"success": False, "message": "无效JSON"})
            return

        title = data.get("title", "豆包Canvas文档")
        markdown = data.get("markdown", "")

        if not markdown or len(markdown.strip()) < 10:
            self.respond(400, {"success": False, "message": "内容为空"})
            return

        self.respond(200, {
            "success": True,
            "message": "已收到，请在终端确认同步位置",
            "pending": True
        })

        def sync_async():
            with SyncHandler.sync_lock:
                do_sync(SyncHandler.cli, title, markdown, SyncHandler.config, "Chrome插件")

        threading.Thread(target=sync_async, daemon=True).start()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.end_headers()

    def respond(self, code, data):
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_cors_headers()
        self.end_headers()
        self.wfile.write(json.dumps(data, ensure_ascii=False).encode('utf-8'))

    def send_cors_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')

    def log_message(self, fmt, *args):
        pass


# ============================================================
# 文件监控
# ============================================================
class FileWatcher:
    def __init__(self, dirs, interval=3):
        self.dirs = dirs
        self.interval = interval
        self.known = set()
        self.running = False

        for d in dirs:
            if os.path.isdir(d):
                for f in os.listdir(d):
                    if f.endswith(".md"):
                        self.known.add(os.path.join(d, f))

    def run(self, callback):
        self.running = True
        while self.running:
            for d in self.dirs:
                if not os.path.isdir(d):
                    continue
                for f in os.listdir(d):
                    if not f.endswith(".md"):
                        continue
                    full = os.path.join(d, f)
                    if full in self.known:
                        continue
                    try:
                        s1 = os.path.getsize(full)
                        time.sleep(0.5)
                        s2 = os.path.getsize(full)
                        if s1 == s2 and s2 > 0:
                            self.known.add(full)
                            callback(full)
                    except OSError:
                        continue
            time.sleep(self.interval)

    def stop(self):
        self.running = False


# ============================================================
# 主程序
# ============================================================
def main():
    parser = argparse.ArgumentParser(description="doubao2feishu — 豆包Canvas自动同步飞书")
    parser.add_argument("--once", metavar="FILE", help="单次同步一个文件")
    parser.add_argument("--config", action="store_true", help="修改配置")
    parser.add_argument("--port", type=int, default=PORT, help=f"HTTP端口(默认{PORT})")
    args = parser.parse_args()

    config = load_config()

    if args.config:
        run_config(config)
        return

    cli = detect_cli()
    if not cli:
        print()
        print("  ❌ 飞书CLI未安装")
        print("     npm install -g @larksuite/cli")
        print("     lark-cli config init")
        print("     lark-cli auth login --recommend")
        sys.exit(1)

    if args.once:
        fp = os.path.expanduser(args.once)
        if not os.path.exists(fp):
            print(f"  ❌ 文件不存在: {fp}")
            sys.exit(1)
        with open(fp, "r", encoding="utf-8") as f:
            content = f.read()
        title = ""
        for line in content.split("\n"):
            line = line.strip()
            if not line:
                continue
            title = line.lstrip("# ").strip()[:100]
            break
        title = title or Path(fp).stem
        do_sync(cli, title, content, config, "命令行")
        return

    print()
    print("  ╔══════════════════════════════════════════════════╗")
    print("  ║   🤖 doubao2feishu — 豆包Canvas → 飞书文档       ║")
    print("  ╚══════════════════════════════════════════════════╝")
    print()
    print(f"  飞书CLI: {cli} ✅")
    print(f"  HTTP服务: http://127.0.0.1:{args.port} ✅")
    print(f"  文件监控: {', '.join(config['watch_dirs'])}")
    print()
    print("  使用方式：")
    print("    🌐 网页端：打开豆包Canvas → 点击「同步到飞书」按钮")
    print("    💻 客户端：豆包下载Markdown → 自动检测")
    print()
    print("  等待中... 按 Ctrl+C 停止")
    print()

    SyncHandler.cli = cli
    SyncHandler.config = config
    server = HTTPServer(('127.0.0.1', args.port), SyncHandler)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()
    log(f"HTTP服务已启动 (端口 {args.port})")

    watcher = FileWatcher(config["watch_dirs"], config["poll_interval"])

    def on_new_file(filepath):
        notify("豆包Canvas → 飞书", f"检测到: {os.path.basename(filepath)}")
        try:
            with open(filepath, "r", encoding="utf-8") as f:
                content = f.read()
            title = ""
            for line in content.split("\n"):
                line = line.strip()
                if not line:
                    continue
                title = line.lstrip("# ").strip()[:100]
                break
            title = title or Path(filepath).stem
            do_sync(cli, title, content, config, "文件监控")
        except Exception as e:
            log(f"处理文件出错: {e}")

    watcher_thread = threading.Thread(target=watcher.run, args=(on_new_file,), daemon=True)
    watcher_thread.start()
    log("文件监控已启动")

    def handle_signal(sig, frame):
        print("\n  🛑 停止中...")
        watcher.stop()
        server.shutdown()
        sys.exit(0)

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        handle_signal(None, None)


def run_config(config):
    print("\n  ⚙️  配置\n")
    print(f"  监控目录: {', '.join(config['watch_dirs'])}")
    try:
        d = input("  新增目录（回车跳过）: ").strip()
        if d and os.path.isdir(os.path.expanduser(d)):
            config["watch_dirs"].append(os.path.expanduser(d))
    except (EOFError, KeyboardInterrupt):
        return

    print(f"\n  默认文件夹: {config.get('default_folder_token') or '未设置'}")
    try:
        t = input("  设置默认Token（回车跳过）: ").strip()
        if t:
            config["default_folder_token"] = t
            n = input("  起个名字: ").strip()
            if n:
                config.setdefault("saved_folders", {})[n] = t
    except (EOFError, KeyboardInterrupt):
        pass

    save_config(config)
    print(f"\n  ✅ 已保存到 {CONFIG_FILE}")


if __name__ == "__main__":
    main()
