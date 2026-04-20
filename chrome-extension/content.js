/**
 * doubao2feishu Chrome Extension — Content Script
 *
 * 在豆包Canvas页面注入「同步到飞书」按钮。
 * 点击后：
 *   1. 从Slate.js编辑器DOM中提取内容，转为Markdown
 *   2. POST到本地服务 localhost:9749
 *   3. 本地服务调用飞书CLI创建文档
 *
 * DOM解析策略：模糊匹配，不依赖具体class名，
 * 通过HTML标签和class前缀判断块类型，兼容豆包更新。
 */

;(function () {
  'use strict'

  const SERVER = 'http://127.0.0.1:9749'
  let btnInjected = false

  // ============================================================
  // 注入按钮
  // ============================================================
  function injectButton() {
    if (btnInjected) return
    if (document.getElementById('d2f-sync-btn')) return

    // 找到Canvas页面的顶部操作栏（复制/下载/分享 那一排）
    // 策略：找包含「复制」「下载」按钮的容器
    const toolbar = findToolbar()
    if (!toolbar) {
      // 页面还没加载完，稍后重试
      setTimeout(injectButton, 1000)
      return
    }

    const btn = document.createElement('button')
    btn.id = 'd2f-sync-btn'
    btn.className = 'd2f-btn'
    btn.innerHTML = '同步到飞书 <span class="d2f-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 12h14M13 6l6 6-6 6" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'
    btn.addEventListener('click', handleSync)

    toolbar.appendChild(btn)
    btnInjected = true
  }

  function findToolbar() {
    // 策略1：找Canvas文档页面的顶部操作区域
    // 豆包的「复制」「下载」「分享」按钮在顶部工具栏
    const allBtns = document.querySelectorAll('button, [role="button"]')
    for (const b of allBtns) {
      const text = b.textContent?.trim()
      if (text === '下载' || text === '复制') {
        // 找到了，返回它的父容器
        return b.closest('div')
      }
    }

    // 策略2：找页面右上角的操作区域
    const candidates = document.querySelectorAll('header, [class*="toolbar"], [class*="header"], [class*="action"]')
    for (const c of candidates) {
      if (c.querySelector('button')) return c
    }

    return null
  }

  // ============================================================
  // 同步处理
  // ============================================================
  async function handleSync() {
    const btn = document.getElementById('d2f-sync-btn')
    if (!btn) return

    btn.disabled = true
    btn.innerHTML = '<span class="d2f-spin"></span> 提取中...'

    try {
      // 提取内容
      const { title, markdown } = extractContent()

      if (!markdown || markdown.trim().length < 10) {
        showToast('未检测到Canvas内容', 'error')
        return
      }

      btn.innerHTML = '<span class="d2f-spin"></span> 同步中...'

      // 发送到本地服务
      const result = await sendToServer(title, markdown)

      if (result.success) {
        showToast('已同步到飞书！', 'success')
        if (result.url) {
          btn.innerHTML = '<span class="d2f-icon">✅</span> <a href="' + result.url + '" target="_blank" style="color:#fff;text-decoration:underline">打开文档</a>'
          setTimeout(() => resetBtn(), 5000)
          return
        }
      } else {
        showToast(result.error || '同步失败', 'error')
      }
    } catch (e) {
      if (e.message.includes('Failed to fetch') || e.message.includes('NetworkError')) {
        showToast('本地服务未启动，请先运行 python doubao2feishu.py', 'error')
      } else {
        showToast('错误: ' + e.message, 'error')
      }
    } finally {
      setTimeout(() => resetBtn(), 2000)
    }
  }

  function resetBtn() {
    const btn = document.getElementById('d2f-sync-btn')
    if (btn) {
      btn.disabled = false
      btn.innerHTML = '同步到飞书 <span class="d2f-icon"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 12h14M13 6l6 6-6 6" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'
    }
  }

  // ============================================================
  // 内容提取：Slate DOM → Markdown（模糊匹配策略）
  // ============================================================
  function extractContent() {
    // 找到Slate编辑器
    const editor = document.querySelector('[data-slate-editor="true"], [data-slate-editor]')
    if (!editor) {
      // 回退：尝试找整个内容区域
      const contentArea = document.querySelector('[class*="content"], [class*="article"], main')
      if (contentArea) {
        return {
          title: extractPageTitle(),
          markdown: htmlToMarkdown(contentArea)
        }
      }
      return { title: '', markdown: '' }
    }

    const blocks = editor.querySelectorAll(':scope > [data-slate-node="element"]')
    const lines = []
    let title = ''

    blocks.forEach((block) => {
      const md = blockToMarkdown(block)
      if (md !== null) {
        // 第一个有内容的块作为标题候选
        if (!title && md.trim()) {
          title = md.replace(/^#+\s*/, '').trim().substring(0, 100)
        }
        lines.push(md)
      }
    })

    // 如果Slate解析结果太少，回退到纯文本
    let markdown = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    if (markdown.length < 10) {
      markdown = editor.innerText || ''
      title = markdown.split('\n').find(l => l.trim())?.substring(0, 100) || ''
    }

    // 尝试从页面获取更准确的标题
    const pageTitle = extractPageTitle()
    if (pageTitle) title = pageTitle

    return { title, markdown }
  }

  /**
   * 单个块 → Markdown
   * 模糊匹配策略：先看HTML标签，再看class前缀
   */
  function blockToMarkdown(block) {
    const cls = block.className || ''
    const tag = block.tagName?.toLowerCase()
    const childTag = block.firstElementChild?.tagName?.toLowerCase()

    // —— 1. 标题：通过class前缀或内嵌h标签判断 ——
    if (cls.match(/heading|title/i) || /^h[1-6]$/.test(tag)) {
      const level = detectHeadingLevel(block, cls)
      const text = getInlineMarkdown(block)
      return '#'.repeat(level) + ' ' + text + '\n'
    }
    // 内嵌h标签
    const hChild = block.querySelector('h1,h2,h3,h4,h5,h6')
    if (hChild) {
      const level = parseInt(hChild.tagName[1])
      return '#'.repeat(level) + ' ' + getInlineMarkdown(hChild) + '\n'
    }

    // —— 2. 代码块 ——
    if (cls.match(/code/i) || block.querySelector('pre, code[class*="language"]')) {
      const pre = block.querySelector('pre') || block.querySelector('code') || block
      const lang = detectCodeLang(block)
      return '```' + lang + '\n' + (pre.textContent || '') + '\n```\n'
    }

    // —— 3. 列表 ——
    if (cls.match(/list/i) || tag === 'ul' || tag === 'ol' || tag === 'li') {
      return parseListBlock(block)
    }
    // 内嵌列表
    const listChild = block.querySelector('ul, ol')
    if (listChild) return parseListBlock(listChild)

    // —— 4. 引用 ——
    if (cls.match(/quote|blockquote/i) || tag === 'blockquote') {
      const text = getInlineMarkdown(block)
      return text.split('\n').map(l => '> ' + l).join('\n') + '\n'
    }

    // —— 5. 表格 ——
    if (cls.match(/table/i) || block.querySelector('table')) {
      return parseTable(block.querySelector('table') || block)
    }

    // —— 6. 分隔线 ——
    if (cls.match(/divider|hr/i) || block.querySelector('hr')) {
      return '---\n'
    }

    // —— 7. 图片 ——
    const img = block.querySelector('img')
    if (img && cls.match(/image/i)) {
      return '![' + (img.alt || '图片') + '](' + (img.src || '') + ')\n'
    }

    // —— 8. 待办 ——
    if (cls.match(/todo|check/i)) {
      const checked = block.querySelector('input[type="checkbox"]')?.checked
      const marker = checked ? '[x]' : '[ ]'
      return '- ' + marker + ' ' + getInlineMarkdown(block) + '\n'
    }

    // —— 9. 默认：段落 ——
    const text = getInlineMarkdown(block)
    if (text.trim()) {
      return text + '\n'
    }

    return ''  // 空块
  }

  function detectHeadingLevel(block, cls) {
    // 从class中提取层级
    const match = cls.match(/heading-?(\d)/i) || cls.match(/h(\d)/i)
    if (match) return Math.min(parseInt(match[1]), 6)

    // 从字体大小推断
    const style = window.getComputedStyle(block)
    const size = parseFloat(style.fontSize)
    if (size >= 28) return 1
    if (size >= 22) return 2
    if (size >= 18) return 3
    return 2  // 默认h2
  }

  function detectCodeLang(block) {
    // 从class中提取语言
    const codeEl = block.querySelector('code, pre')
    if (codeEl) {
      const match = codeEl.className?.match(/language-(\w+)/i) ||
                    codeEl.className?.match(/lang-(\w+)/i)
      if (match) return match[1]
    }
    // 从data属性
    const lang = block.getAttribute('data-language') ||
                 block.getAttribute('data-lang') ||
                 block.querySelector('[data-language]')?.getAttribute('data-language')
    return lang || ''
  }

  // ============================================================
  // 行内格式提取
  // ============================================================
  function getInlineMarkdown(el) {
    let result = ''

    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        result += node.textContent
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return

      const tag = node.tagName?.toLowerCase()
      const style = node.getAttribute('style') || ''
      const cls = node.className || ''

      // 跳过非内容元素
      if (tag === 'button' || tag === 'svg' || tag === 'input') return

      let pre = '', suf = ''

      // 加粗
      if (tag === 'strong' || tag === 'b' || style.includes('font-weight: 700') ||
          style.includes('font-weight:700') || style.includes('bold') || cls.match(/bold/i)) {
        pre += '**'; suf = '**' + suf
      }
      // 斜体
      if (tag === 'em' || tag === 'i' || style.includes('font-style: italic') || cls.match(/italic/i)) {
        pre += '*'; suf = '*' + suf
      }
      // 行内代码
      if (tag === 'code' && !node.querySelector('code')) {
        pre += '`'; suf = '`' + suf
      }
      // 删除线
      if (tag === 'del' || tag === 's' || style.includes('line-through') || cls.match(/strike/i)) {
        pre += '~~'; suf = '~~' + suf
      }
      // 链接
      if (tag === 'a') {
        const href = node.getAttribute('href') || ''
        result += '[' + node.textContent + '](' + href + ')'
        return
      }
      // 图片
      if (tag === 'img') {
        result += '![' + (node.alt || '') + '](' + (node.src || '') + ')'
        return
      }
      // 换行
      if (tag === 'br') { result += '\n'; return }

      result += pre
      node.childNodes.forEach(walk)
      result += suf
    }

    el.childNodes.forEach(walk)
    return result.trim()
  }

  // ============================================================
  // 列表/表格解析
  // ============================================================
  function parseListBlock(block) {
    const items = block.querySelectorAll(':scope > li, :scope > [class*="list-item"], :scope > [data-slate-node="element"]')
    const isOrdered = block.tagName?.toLowerCase() === 'ol' || block.className?.match(/ordered|numbered/i)
    const lines = []
    let num = 1

    if (items.length === 0) {
      // 单个列表项
      const prefix = isOrdered ? '1. ' : '- '
      return prefix + getInlineMarkdown(block) + '\n'
    }

    items.forEach(item => {
      const prefix = isOrdered ? (num++) + '. ' : '- '
      lines.push(prefix + getInlineMarkdown(item))
    })
    return lines.join('\n') + '\n'
  }

  function parseTable(table) {
    const rows = table.querySelectorAll('tr')
    if (rows.length === 0) return ''
    const lines = []

    rows.forEach((row, i) => {
      const cells = row.querySelectorAll('td, th')
      const texts = Array.from(cells).map(c => c.textContent?.trim().replace(/\|/g, '\\|') || '')
      lines.push('| ' + texts.join(' | ') + ' |')
      if (i === 0) {
        lines.push('| ' + texts.map(() => '---').join(' | ') + ' |')
      }
    })
    return lines.join('\n') + '\n'
  }

  // ============================================================
  // 通用HTML → Markdown回退
  // ============================================================
  function htmlToMarkdown(el) {
    // 简单回退，提取纯文本但保留段落
    const blocks = el.querySelectorAll('p, h1, h2, h3, h4, h5, h6, pre, blockquote, li, tr')
    if (blocks.length === 0) return el.innerText || ''

    const lines = []
    blocks.forEach(b => {
      const tag = b.tagName.toLowerCase()
      const text = b.textContent?.trim()
      if (!text) return
      if (/^h(\d)$/.test(tag)) lines.push('#'.repeat(parseInt(tag[1])) + ' ' + text + '\n')
      else if (tag === 'pre') lines.push('```\n' + text + '\n```\n')
      else if (tag === 'blockquote') lines.push('> ' + text + '\n')
      else if (tag === 'li') lines.push('- ' + text)
      else lines.push(text + '\n')
    })
    return lines.join('\n')
  }

  function extractPageTitle() {
    // 从页面各处提取标题
    // 1. 文档标题区域
    const titleEl = document.querySelector('[class*="doc-title"], [class*="title"] h1, [class*="title"] h2')
    if (titleEl?.textContent?.trim()) return titleEl.textContent.trim().substring(0, 100)

    // 2. 页面title
    const pageTitle = document.title?.replace(/ - 豆包.*$/, '').trim()
    if (pageTitle && pageTitle !== '豆包') return pageTitle

    return ''
  }

  // ============================================================
  // 与本地服务通信
  // ============================================================
  async function sendToServer(title, markdown) {
    const resp = await fetch(SERVER + '/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title,
        markdown: markdown,
        source_url: window.location.href,
        timestamp: Date.now()
      })
    })

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}))
      return { success: false, error: err.message || 'HTTP ' + resp.status }
    }

    return await resp.json()
  }

  // ============================================================
  // Toast通知
  // ============================================================
  function showToast(message, type) {
    let toast = document.getElementById('d2f-toast')
    if (!toast) {
      toast = document.createElement('div')
      toast.id = 'd2f-toast'
      document.body.appendChild(toast)
    }
    toast.textContent = message
    toast.className = 'd2f-toast d2f-toast--' + type + ' d2f-toast--show'
    setTimeout(() => { toast.className = 'd2f-toast' }, 3500)
  }

  // ============================================================
  // 启动
  // ============================================================
  // 等Canvas页面加载完成后注入按钮
  function init() {
    // 检查是否是Canvas文档页面
    const isDocPage = window.location.pathname.startsWith('/doc/')
    const isChatWithCanvas = window.location.pathname.startsWith('/chat/') &&
                              document.querySelector('[data-slate-editor]')

    if (isDocPage || isChatWithCanvas) {
      injectButton()
    }
  }

  // 页面可能动态加载，用MutationObserver持续检测
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }

  // Canvas可能是后打开的（比如在聊天页面点击Canvas链接）
  const observer = new MutationObserver(() => {
    if (!btnInjected) init()
  })
  observer.observe(document.body, { childList: true, subtree: true })

  // 5秒后如果还没注入，再试一次
  setTimeout(init, 5000)
})()
