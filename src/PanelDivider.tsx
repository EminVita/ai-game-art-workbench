type Panel = 'left' | 'right' | 'tree' | 'properties';

const labels = {
  left: '调整左栏宽度', right: '调整属性栏宽度',
  tree: '调整场景树高度', properties: '调整属性面板高度',
};

export function PanelDivider({ panel }: { panel: Panel }) {
  const vertical = panel === 'left' || panel === 'right';
  return <div className={'divider ' + (vertical ? 'vertical' : 'horizontal')}
    role="separator" aria-label={labels[panel]} title={labels[panel]}
    aria-orientation={vertical ? 'vertical' : 'horizontal'}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      const grip = event.currentTarget;
      const container = grip.parentElement!;
      const bounds = container.getBoundingClientRect();
      const start = vertical ? event.clientX : event.clientY;
      const pane = panel === 'right' ? grip.nextElementSibling! : grip.previousElementSibling!;
      const initial = vertical ? pane.clientWidth : pane.clientHeight;
      const other = panel === 'right' ? container.firstElementChild! : container.lastElementChild!;
      const min = vertical ? (panel === 'left' ? 150 : 164) : 80;
      const max = vertical ? bounds.width - other.getBoundingClientRect().width - 252 : bounds.height - 86;
      grip.setPointerCapture(event.pointerId);
      grip.onpointermove = move => {
        const delta = (vertical ? move.clientX : move.clientY) - start;
        const size = Math.max(min, Math.min(max, initial + (panel === 'right' ? -delta : delta)));
        container.style.setProperty('--' + panel, vertical ? size + 'px' : (size / bounds.height * 100) + '%');
      };
      grip.onlostpointercapture = () => { grip.onpointermove = null; };
    }} />;
}
