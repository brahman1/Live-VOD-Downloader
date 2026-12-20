import { Terminal, Copy, X } from 'lucide-react';

import { Translator } from '../App';
import { Dialog, IconButton } from './ui';

interface SupportModalProps {
  logs: { id: string | null; message: string }[];
  onClose: () => void;
  t: Translator;
}

export default function SupportModal({ logs, onClose, t }: SupportModalProps) {
  const handleCopy = () => {
    const text = logs.map(l => `[${l.id || 'SYS'}] ${l.message}`).join('\n');
    navigator.clipboard.writeText(text);
  };

  return (
    <Dialog title={t('DIAGNOSTIC_CONSOLE')} onClose={onClose} width="max-w-3xl">
      <div className="flex flex-col h-[70vh]">
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-line">
          <Terminal className="w-4 h-4 text-ink3" />
          <h2 className="flex-1 text-sm font-semibold text-ink">{t('DIAGNOSTIC_CONSOLE')}</h2>
          <IconButton label={t('COPY_LOGS')} onClick={handleCopy}><Copy /></IconButton>
          <IconButton label={t('DETAIL_CLOSE_SHORT')} onClick={onClose}><X /></IconButton>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-3 bg-panel font-mono text-xs text-ink2 selectable">
          {logs.map((log, index) => (
            <div key={index} className="leading-relaxed break-words">
              <span className="text-ink3 mr-2">[{log.id || 'SYSTEM'}]</span>
              <span className={/Erreur|ERR/.test(log.message) ? 'text-err' : undefined}>{log.message}</span>
            </div>
          ))}
          {logs.length === 0 && <p className="text-center mt-10 font-sans text-ink2">{t('NO_LOGS')}</p>}
        </div>
      </div>
    </Dialog>
  );
}
