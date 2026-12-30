import { useEffect, useRef, type ReactNode } from 'react';

interface Props {
  id: string;
  open: boolean;
  /** Also called when Escape closes it. Gets the value of the button that closed it, if any. */
  onClose: (result: string) => void;
  children: ReactNode;
}

export function Modal({ id, open, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!el || open === el.open) return;
    if (open) {
      el.returnValue = '';
      el.showModal();
    } else el.close();
  }, [open]);
  return <dialog id={id} ref={dialog} onClose={(e) => onClose(e.currentTarget.returnValue)}>{children}</dialog>;
}
