import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface MenuState {
  x: number;
  y: number;
  items: [name: string, run: () => void][];
}

export function PlaylistMenu({ menu, onClose }: { menu: MenuState | null; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!menu || !el) return;
    // Keep it inside the window.
    setPlace({ left: Math.min(menu.x, innerWidth - el.offsetWidth - 8), top: Math.min(menu.y, innerHeight - el.offsetHeight - 8) });
    el.querySelector('button')?.focus();
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onMouseDown = (e: MouseEvent) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) onClose(); };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menu, onClose]);
  return (
    <div id="menu" role="menu" ref={box} hidden={!menu} style={place}>
      {menu?.items.map(([name, run]) => (
        <button key={name} role="menuitem" onClick={() => { onClose(); run(); }}>{name}</button>
      ))}
    </div>
  );
}
