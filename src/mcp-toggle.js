import './mcp-toggle.css';

export function installMcpToggle() {
  const api = window.workbench;
  if (!api?.mcp) return;

  document.body.classList.add('wb-has-mcp');

  const entry = document.createElement('button');
  entry.id = 'wb-mcp-button';
  entry.type = 'button';
  entry.dataset.state = 'off';
  entry.setAttribute('aria-expanded', 'false');
  entry.setAttribute('aria-controls', 'wb-mcp-popover');
  entry.title = '管理本地 MCP 服务开关';
  entry.innerHTML = '<span class="wb-mcp-dot"></span><span>MCP 已关</span>';

  const popover = document.createElement('section');
  popover.id = 'wb-mcp-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'MCP 服务设置');
  popover.hidden = true;
  popover.innerHTML = `
    <header>
      <span>MCP 服务</span>
      <button type="button" data-close aria-label="关闭">×</button>
    </header>
    <div class="wb-mcp-body">
      <div class="wb-mcp-switch-row">
        <div>
          <strong data-title>本地 MCP 服务已关闭</strong>
          <span data-desc>开启后允许本机外部 Agent / Skill 访问工作台</span>
        </div>
        <button type="button" class="wb-mcp-toggle" role="switch" aria-checked="false" aria-label="开启或关闭 MCP 服务"></button>
      </div>
      <div class="wb-mcp-error" hidden></div>
      <div class="wb-mcp-info">
        <span class="wb-mcp-label">本地 HTTP 端点（仅监听 127.0.0.1）</span>
        <div class="wb-mcp-row">
          <code data-endpoint>http://127.0.0.1:4190/mcp</code>
          <button type="button" class="wb-mcp-copy" data-copy="endpoint">复制</button>
        </div>
      </div>
      <div class="wb-mcp-info">
        <span class="wb-mcp-label">外部 Harness Skill 目录</span>
        <div class="wb-mcp-row">
          <code>.agents/skills/workbench-mcp/SKILL.md</code>
          <button type="button" class="wb-mcp-copy" data-copy="skill">复制</button>
        </div>
      </div>
      <div class="wb-mcp-footer">
        <span data-last-call>最近调用：暂无</span>
        <span data-tool-count>工具数：6</span>
      </div>
    </div>
  `;

  document.body.append(entry, popover);

  const entryLabel = entry.querySelector('span:last-child');
  const toggleBtn = popover.querySelector('.wb-mcp-toggle');
  const titleEl = popover.querySelector('[data-title]');
  const descEl = popover.querySelector('[data-desc]');
  const errorEl = popover.querySelector('.wb-mcp-error');
  const endpointEl = popover.querySelector('[data-endpoint]');
  const lastCallEl = popover.querySelector('[data-last-call]');
  const toolCountEl = popover.querySelector('[data-tool-count]');

  let current = {
    running: false,
    endpoint: 'http://127.0.0.1:4190/mcp',
    toolCount: 6,
    lastCall: null,
    error: '',
  };

  function render(status) {
    current = { ...current, ...status };
    const state = current.error ? 'error' : current.running ? 'on' : 'off';
    entry.dataset.state = state;
    toggleBtn.setAttribute('aria-checked', String(Boolean(current.running)));
    endpointEl.textContent = current.endpoint;
    toolCountEl.textContent = `工具数：${current.toolCount ?? 6}`;

    if (current.error) {
      entryLabel.textContent = 'MCP 异常';
      titleEl.textContent = 'MCP 启动失败';
      descEl.textContent = '请处理端口冲突后重试';
      errorEl.hidden = false;
      errorEl.textContent = current.error;
    } else if (current.running) {
      entryLabel.textContent = 'MCP 已开';
      titleEl.textContent = '本地 MCP 服务运行中';
      descEl.textContent = '外部 Harness 可通过 Skill 访问工作台';
      errorEl.hidden = true;
    } else {
      entryLabel.textContent = 'MCP 已关';
      titleEl.textContent = '本地 MCP 服务已关闭';
      descEl.textContent = '开启后允许本机外部 Agent / Skill 访问工作台';
      errorEl.hidden = true;
    }

    if (current.lastCall?.tool) {
      lastCallEl.textContent = `最近调用：${current.lastCall.tool} (${current.lastCall.ok ? '成功' : '失败'})`;
    } else {
      lastCallEl.textContent = '最近调用：暂无';
    }
  }

  function setOpen(open) {
    popover.hidden = !open;
    entry.setAttribute('aria-expanded', String(open));
  }

  entry.addEventListener('click', () => setOpen(popover.hidden));
  popover.querySelector('[data-close]').addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) setOpen(false);
  });

  toggleBtn.addEventListener('click', async () => {
    toggleBtn.disabled = true;
    try {
      const next = await api.mcp(current.running ? 'stop' : 'start');
      if (next) render(next);
    } finally {
      toggleBtn.disabled = false;
    }
  });

  popover.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy === 'endpoint'
        ? current.endpoint
        : '.agents/skills/workbench-mcp/SKILL.md';
      try { await navigator.clipboard.writeText(text); } catch {}
      const prev = btn.textContent;
      btn.textContent = '已复制';
      setTimeout(() => { btn.textContent = prev; }, 1200);
    });
  });

  api.onMcpStatus?.((status) => render(status));
  api.mcp('status').then((status) => { if (status) render(status); }).catch(() => {});
}
