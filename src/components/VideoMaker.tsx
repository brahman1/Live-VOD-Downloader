import { useEffect, useState } from 'react';
import { Scissors, FileVideo, Loader2, FolderOpen, CheckCircle2 } from 'lucide-react';
import { Translator } from '../App';

interface VideoMakerProps {
  t: Translator;
  /** File handed over from the history ("Cut" button). */
  initialInput?: { path: string; nonce: number } | null;
}

const TIME = /^(\d{1,2}:)?\d{1,2}:\d{2}(\.\d{1,3})?$|^\d+(\.\d{1,3})?$/;

/** Cuts a segment out of a video with ffmpeg: stream copy (instant) or re-encode (frame-accurate). */
export default function VideoMaker({ t, initialInput }: VideoMakerProps) {
  const [inputPath, setInputPath] = useState('');
  const [start, setStart] = useState('00:00:00');
  const [end, setEnd] = useState('00:00:30');
  const [mode, setMode] = useState<'fast' | 'accurate'>('fast');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialInput?.path) {
      setInputPath(initialInput.path);
      setResult('');
      setError('');
    }
  }, [initialInput]);

  const selectInput = async () => {
    const file = await window.electronAPI?.selectVideoFile?.();
    if (file) {
      setInputPath(file);
      setResult('');
      setError('');
    }
  };

  const validTimes = TIME.test(start.trim()) && (!end.trim() || TIME.test(end.trim()));

  const cut = async () => {
    if (!inputPath || !validTimes || busy) return;
    setBusy(true);
    setResult('');
    setError('');
    try {
      const response = await window.electronAPI.ffmpegCut({ input: inputPath, start: start.trim(), end: end.trim(), mode, outputPath: '' });
      if (response.success && response.dest) setResult(response.dest);
      else setError(t(`ERR_${response.error || 'CUT_FAILED'}`));
    } catch {
      setError(t('ERR_CUT_FAILED'));
    } finally {
      setBusy(false);
    }
  };

  const inputClass = 'bg-slate-50 border border-slate-300 rounded-xl py-2 px-3 text-slate-900 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/30 w-32';

  return (
    <div className="bg-white border border-slate-200/90 p-6 rounded-3xl shadow-sm space-y-5">
      <div className="flex items-start gap-4">
        <div className="p-3 bg-rose-50 rounded-xl border border-rose-100">
          <Scissors className="w-6 h-6 text-rose-600" />
        </div>
        <div>
          <h3 className="text-lg font-bold text-slate-900">{t('VM_TITLE')}</h3>
          <p className="text-sm text-slate-500 font-medium">{t('VM_DESC')}</p>
        </div>
      </div>

      <div className="flex gap-3 items-center">
        <div className="flex-1 min-w-0 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 flex items-center gap-3">
          <FileVideo className="w-5 h-5 text-slate-400 shrink-0" />
          <span className="truncate text-sm text-slate-700 font-mono" title={inputPath}>{inputPath || t('VM_NO_FILE')}</span>
        </div>
        <button onClick={selectInput} className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold border border-slate-300 cursor-pointer">
          {t('VM_CHOOSE')}
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <label className="text-sm font-bold text-slate-700 space-y-1">
          <span className="block">{t('VM_START')}</span>
          <input value={start} onChange={(e) => setStart(e.target.value)} className={inputClass} aria-invalid={!TIME.test(start.trim())} />
        </label>
        <label className="text-sm font-bold text-slate-700 space-y-1">
          <span className="block">{t('VM_END')}</span>
          <input value={end} onChange={(e) => setEnd(e.target.value)} placeholder={t('VM_END_OPTIONAL')} className={inputClass} />
        </label>
        <div className="flex rounded-xl border border-slate-300 overflow-hidden text-sm font-bold" role="radiogroup" aria-label={t('VM_PROCESSING_MODE')}>
          {(['fast', 'accurate'] as const).map(value => (
            <button
              key={value}
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={`px-4 py-2 cursor-pointer ${mode === value ? 'bg-rose-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
            >
              {value === 'fast' ? t('VM_FAST_CUT') : t('VM_ACCURATE_CUT')}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-slate-500 font-medium">{mode === 'fast' ? t('VM_FAST_HINT') : t('VM_ACCURATE_HINT')}</p>
      {!validTimes && <p className="text-xs font-bold text-amber-700">{t('VM_TIME_FORMAT')}</p>}

      <button
        onClick={cut}
        disabled={!inputPath || !validTimes || busy}
        className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-black flex items-center justify-center gap-2 cursor-pointer"
      >
        {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : <Scissors className="w-5 h-5" />}
        {busy ? t('VM_PROCESSING') : t('VM_CUT_VIDEO')}
      </button>

      {result && (
        <div role="status" className="flex flex-wrap items-center gap-3 bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-sm">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span className="flex-1 min-w-0 truncate font-medium text-emerald-800" title={result}>{t('VM_SUCCESS')} {result}</span>
          <button onClick={() => window.electronAPI?.revealProducedFile?.(result)} className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 hover:underline cursor-pointer">
            <FolderOpen className="w-4 h-4" /> {t('SHOW_IN_FOLDER')}
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-sm font-bold text-rose-600">{error}</p>}
    </div>
  );
}
