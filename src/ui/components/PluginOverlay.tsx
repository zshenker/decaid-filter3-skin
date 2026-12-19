import { useEffect, useRef, useState } from 'preact/hooks';
import { frameMessage } from '../../domain/plugins';
import { closePlugin, openPlugin } from '../../state/plugins';

export function PluginOverlay() {
  const open = openPlugin.value;
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState<{ width: number | null; height: number } | null>(null);

  useEffect(() => {
    setSize(null);
    if (!open) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== open.origin) return;
      const message = frameMessage(event.data);
      if (message?.type === 'close') closePlugin();
      if (message?.type === 'size') setSize({ width: message.width, height: message.height });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePlugin();
    };
    addEventListener('message', onMessage);
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('message', onMessage);
      removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!open) return null;
  const frameStyle = {
    ...(size ? { height: `${size.height}px` } : {}),
    ...(open.fit && size?.width ? { width: `${size.width}px` } : {}),
  };
  return (
    <div class={open.fit ? 'sheet-backdrop centered' : 'sheet-backdrop'} onClick={(e) => e.target === e.currentTarget && closePlugin()}>
      <div
        class={open.fit ? 'plugin-fit' : 'sheet plugin-sheet'}
        role="dialog"
        aria-modal="true"
        aria-label={open.title}
      >
        {open.fit ? null : (
          <div class="plugin-head">
            <h2 class="section-title grow">{open.title}</h2>
            <button class="btn" onClick={closePlugin}>
              Close
            </button>
          </div>
        )}
        <iframe ref={frame} class="plugin-frame" title={open.title} src={open.url} style={frameStyle} />
      </div>
    </div>
  );
}
