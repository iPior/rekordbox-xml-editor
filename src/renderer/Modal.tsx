import { useEffect, useRef, type ReactNode } from 'react';
import { classes } from './classes.ts';

interface Props {
  id: string;
  label?: string;
  open: boolean;
  /** Opens under the buttons at the top right, and closes when you click next to it. */
  corner?: boolean;
  /** Also called when Escape closes it. Gets the value of the button that closed it, if any. */
  onClose: (result: string) => void;
  children: ReactNode;
}

export function Modal({ id, label, open, corner, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!el || open === el.open) return;
    if (open) {
      el.returnValue = '';
      el.showModal();
    } else el.close();
  }, [open]);
  return (
    <dialog id={id} ref={dialog} aria-label={label} className={classes(corner && 'corner')} closedby={corner ? 'any' : 'closerequest'}
      onClose={(e) => onClose(e.currentTarget.returnValue)}>{children}</dialog>
  );
}
