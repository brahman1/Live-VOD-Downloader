import { useRef, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { DownloadOptions } from '../types';
import { Translator } from '../App';
import { queueLinks } from '../queueLinks';
import { Button, IconButton } from './ui';

const MAX_BATCH = 500;

/** Every distinct http(s)/ftp link in a block of text, in order. */
export function extractUrls(text: string): string[] {
  const found = text.match(/\b(?:https?|ftp):\/\/[^\s"'<>]+/gi) || [];
  const cleaned = found.map(url => url.replace(/[),.;]+$/, ''));
  return [...new Set(cleaned)].slice(0, MAX_BATCH);
}

interface BatchAddProps {
  onStartDownload: (url: string, options: DownloadOptions) => string;
  t: Translator;
  outputFolder: string;
  licenseStatus: string;
  remainingDownloads: number;
  onOpenLicense?: () => void;
  /** Called once the links are in the list. */
  onDone?: () => void;
  onClose?: () => void;
}

/** Paste many links (or import a .txt) and queue them all: files go to aria2, pages to yt-dlp. */
export default function BatchAdd({ onStartDownload, t, outputFolder, licenseStatus, remainingDownloads, onOpenLicense, onDone, onClose }: BatchAddProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const urls = extractUrls(text);

  const importTxt = async (file: File | undefined) => {
    if (!file) return;
    const content = await file.text();
    setText(prev => (prev ? `${prev}\n${content}` : content));
  };

  const addAll = async () => {
    if (urls.length === 0 || busy) return;
    if (licenseStatus === 'FREE' && remainingDownloads <= 0) {
      onOpenLicense?.();
      return;
    }
    setBusy(true);
    const { skipped } = await queueLinks(
      urls.map(url => ({ url })),
      { onStartDownload, outputFolder, licenseStatus, remainingDownloads },
    );
    setText('');
    setBusy(false);
    if (skipped > 0) onOpenLicense?.();
    onDone?.();
  };

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-semibold text-ink">{t('BATCH_TITLE')}</h2>
          <p className="text-xs text-ink2 mt-0.5">{t('BATCH_DESC')}</p>
        </div>
        {onClose && <IconButton label={t('DETAIL_CLOSE_SHORT')} onClick={onClose} className="-mt-1 -mr-1"><X /></IconButton>}
      </div>
      <textarea
        value={text}
        onChange={event => setText(event.target.value)}
        rows={8}
        autoFocus
        spellCheck={false}
        placeholder={'https://example.com/file.zip\nhttps://www.youtube.com/watch?v=...'}
        aria-label={t('BATCH_TITLE')}
        className="w-full bg-panel border border-line rounded-lg p-2.5 text-xs font-mono text-ink placeholder:text-ink3 focus:outline-none focus:border-accent"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => fileInput.current?.click()}><FileText className="w-3.5 h-3.5" />{t('BATCH_IMPORT_TXT')}</Button>
        <input
          ref={fileInput}
          type="file"
          accept=".txt,text/plain"
          className="hidden"
          onChange={event => { importTxt(event.target.files?.[0]); event.target.value = ''; }}
        />
        <span className="flex-1" />
        <Button variant="primary" onClick={addAll} disabled={urls.length === 0 || busy}>
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {t('BATCH_ADD_N').replace('{n}', String(urls.length))}
        </Button>
      </div>
    </div>
  );
}
