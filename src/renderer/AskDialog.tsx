import { useEffect, useRef } from 'react';
import { Modal } from './Modal.tsx';

export interface Question {
  title: string;
  value?: string;
  onAnswer: (name: string) => void; // only called with a name
}

export function AskDialog({ question, onClose }: { question: Question | null; onClose: () => void }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!question || !box.current) return;
    box.current.value = question.value ?? '';
    box.current.select();
  }, [question]);
  return (
    <Modal id="ask" open={!!question} onClose={(result) => {
      const name = box.current?.value.trim();
      onClose();
      if (result === 'ok' && name) question?.onAnswer(name);
    }}>
      <form method="dialog">
        <h2 id="ask-title">{question?.title}</h2>
        <input id="ask-input" ref={box} maxLength={255} required aria-labelledby="ask-title" />
        <footer>
          <span className="grow" />
          <button type="button" onClick={onClose}>Cancel</button>
          <button id="ask-ok" className="primary" value="ok">Save</button>
        </footer>
      </form>
    </Modal>
  );
}
