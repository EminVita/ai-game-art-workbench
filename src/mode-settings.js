import './mode-settings.css';

export function installModeSettings(viewer, editor) {
    const host = document.getElementById('tweakpaneUiContainer');
    if (!host) throw new Error('模式设置面板尚未载入');
    document.body.classList.add('wb-mode-layout');

    const dialog = document.createElement('dialog');
    dialog.id = 'wb-mode-settings';
    dialog.setAttribute('aria-labelledby', 'wb-mode-title');
    dialog.innerHTML = '<header><strong id="wb-mode-title"></strong><button type="button" aria-label="关闭设置窗口" title="关闭">×</button></header><div class="wb-mode-content"></div>';
    document.body.append(dialog);
    const content = dialog.querySelector('.wb-mode-content');
    const title = dialog.querySelector('strong');
    const header = dialog.querySelector('header');
    let trigger;
    function attachPane() {
        const pane = host.querySelector(':scope > .tp-rotv');
        if (pane) content.replaceChildren(pane);
    }
    attachPane();
    const observer = new MutationObserver(attachPane);
    observer.observe(host, {childList:true});
    const events = new AbortController();
    const options = {signal:events.signal};
    const syncBar = () => {
        const bar = editor.frame?.modeBar.element;
        if (bar) bar.setAttribute('aria-orientation','horizontal');
    };
    syncBar();
    editor.addEventListener('frameChange',syncBar);
    function close() {
        dialog.close();
        trigger?.setAttribute('aria-expanded','false');
        if (trigger?.isConnected) trigger.focus({preventScroll:true});
    }
    function clamp(x,y) {
        const top = (editor.frame?.modeBar.element || document.querySelector('.mode-buttons-container'))?.getBoundingClientRect().bottom || 36;
        dialog.style.left = Math.max(0,Math.min(x,innerWidth-dialog.offsetWidth))+'px';
        dialog.style.top = Math.max(top,Math.min(y,innerHeight-dialog.offsetHeight))+'px';
        dialog.style.right = 'auto';
    }
    function open(event) {
        const button = event.target.closest?.('.mb-root [role=tab], .mode-buttons-container .mode-button');
        if (!button) return;
        const buttons = button.parentElement.querySelectorAll(button.classList.contains('mode-button')?'.mode-button':'[role=tab]');
        const index = Array.from(buttons).indexOf(button);
        if (index<0 || index>=editor.modeKeys.length) return;
        // Handle the mode before the frame can reopen or resize its docked settings panel.
        event.stopPropagation();
        trigger?.setAttribute('aria-expanded','false');
        trigger=button;
        editor.setSelectedMode(index);
        const frame = editor.frame;
        if (frame?.panelArea('inspector') === 'right' && !frame.isPanelHidden('inspector')) {
            frame.setModeSettingsHidden(true);
        }
        editor.uiPlugin?.refreshQueue('postFrame');
        viewer.setDirty();
        button.setAttribute('aria-haspopup','dialog');
        button.setAttribute('aria-expanded','true');
        title.textContent=(button.querySelector('.mb-label')?.textContent || button.textContent).trim()+'设置';
        attachPane();
        if (!dialog.open) dialog.show();
        content.scrollTop=0;
        const rect=dialog.getBoundingClientRect();
        clamp(rect.left,rect.top);
    }
    document.addEventListener('click',open,{capture:true,...options});
    dialog.querySelector('button').addEventListener('click',close,options);
    document.addEventListener('keydown',event=>{
        if (dialog.open && event.key==='Escape' && !event.defaultPrevented) {
            event.preventDefault();close();
        }
    },options);
    let drag;
    header.addEventListener('pointerdown',e=>{
        if (e.button!==0 || e.target.closest('button')) return;
        const rect=dialog.getBoundingClientRect();
        drag=[e.clientX-rect.left,e.clientY-rect.top];
        header.setPointerCapture(e.pointerId);
    },options);
    header.addEventListener('pointermove',e=>{if(drag)clamp(e.clientX-drag[0],e.clientY-drag[1])},options);
    header.addEventListener('lostpointercapture',()=>{drag=null},options);
    window.addEventListener('resize',()=>{
        if(dialog.open){const rect=dialog.getBoundingClientRect();clamp(rect.left,rect.top)}
    },options);
    viewer.addEventListener('dispose',()=>{
        events.abort();observer.disconnect();editor.removeEventListener('frameChange',syncBar);
        if(content.firstElementChild) host.append(content.firstElementChild);
        dialog.remove();document.body.classList.remove('wb-mode-layout');
    });
}
