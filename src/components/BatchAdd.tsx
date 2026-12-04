import { useRef, useState } from 'react';
import { ListPlus, FileText, Loader2 } from 'lucide-react';
import { DownloadOptions } from '../types';
import { Translator } from '../App';
import { queueLinks } from '../queueLinks';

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
}

/** Paste many links (or import a .txt) and queue them all: files go to aria2, pages to yt-dlp. */
export default function BatchAdd({ onStartDownload, t, outputFolder, licenseStatus, remainingDownloads, onOpenLicense }: BatchAddProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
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
    setResult('');
    const { queued, files, videos, skipped } = await queueLinks(
      urls.map(url => ({ url })),
      { onStartDownload, outputFolder, licenseStatus, remainingDownloads },
    );
    setResult(
      t('BATCH_RESULT')
        .replace('{n}', String(queued))
        .replace('{files}', String(files))
        .replace('{videos}', String(videos))
      + (skipped > 0 ? ` ${t('BATCH_SKIPPED_QUOTA').replace('{n}', String(skipped))}` : '')
    );
    setText('');
    setBusy(false);
    if (skipped > 0) onOpenLicense?.();
  };

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-3xl shadow-sm">
      <button
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between text-left cursor-pointer"
      >
        <span className="flex items-center gap-3 text-lg font-black text-slate-900">
          <ListPlus className="w-5 h-5 text-indigo-600" /> {t('BATCH_TITLE')}
        </span>
        <span className="text-xs font-bold text-slate-500">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-500 font-medium">{t('BATCH_DESC')}</p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            placeholder={'https://example.com/file.zip\nhttps://www.youtube.com/watch?v=...'}
            aria-label={t('BATCH_TITLE')}
            className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
          />
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => fileInput.current?.click()}
              className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold border border-slate-300 cursor-pointer"
            >
              <FileText className="w-4 h-4" /> {t('BATCH_IMPORT_TXT')}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={(e) => { importTxt(e.target.files?.[0]); e.target.value = ''; }}
            />
            <button
              onClick={addAll}
              disabled={urls.length === 0 || busy}
              className="flex items-center gap-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black shadow-md cursor-pointer"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('BATCH_ADD_N').replace('{n}', String(urls.length))}
            </button>
          </div>
          {result && <p role="status" className="text-sm font-bold text-emerald-700">{result}</p>}
        </div>
      )}
    </div>
  );
}
