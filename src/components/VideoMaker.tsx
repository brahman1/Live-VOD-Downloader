import { useEffect, useState } from 'react';
import { Scissors, FileVideo, Loader2, FolderOpen, CheckCircle2 } from 'lucide-react';
import { Translator } from '../App';
import { Button, Segmented, cx } from './ui';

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

  const inputClass = 'h-8 w-28 px-2.5 rounded-lg bg-surface border border-line font-mono text-xs text-ink placeholder:text-ink3 placeholder:font-sans focus:outline-none focus:border-accent';

  return (
    <section className="rounded-xl border border-line bg-panel p-4 space-y-3">
      <div className="flex items-start gap-3">
        <Scissors className="w-5 h-5 text-accent shrink-0 mt-0.5" />
        <div>
          <h2 className="text-sm font-semibold text-ink">{t('VM_TITLE')}</h2>
          <p className="text-xs text-ink2">{t('VM_DESC')}</p>
        </div>
      </div>

      <div className="flex gap-2 items-center">
        <div className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface border border-line flex items-center gap-2">
          <FileVideo className="w-4 h-4 text-ink3 shrink-0" />
          <span className={cx('truncate text-xs', inputPath ? 'text-ink' : 'text-ink3')} title={inputPath}>{inputPath || t('VM_NO_FILE')}</span>
        </div>
        <Button onClick={selectInput}>{t('VM_CHOOSE')}</Button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-ink2 space-y-1">
          <span className="block">{t('VM_START')}</span>
          <input value={start} onChange={event => setStart(event.target.value)} className={inputClass} aria-invalid={!TIME.test(start.trim())} />
        </label>
        <label className="text-xs font-semibold text-ink2 space-y-1">
          <span className="block">{t('VM_END')}</span>
          <input value={end} onChange={event => setEnd(event.target.value)} placeholder={t('VM_END_OPTIONAL')} className={inputClass} />
        </label>
        <Segmented
          label={t('VM_PROCESSING_MODE')}
          value={mode}
          onChange={setMode}
          options={[{ value: 'fast', label: t('VM_FAST_CUT') }, { value: 'accurate', label: t('VM_ACCURATE_CUT') }]}
        />
        <span className="flex-1" />
        <Button variant="primary" onClick={cut} disabled={!inputPath || !validTimes || busy}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scissors className="w-3.5 h-3.5" />}
          {busy ? t('VM_PROCESSING') : t('VM_CUT_VIDEO')}
        </Button>
      </div>
      <p className="text-xs text-ink2">{mode === 'fast' ? t('VM_FAST_HINT') : t('VM_ACCURATE_HINT')}</p>
      {!validTimes && <p className="text-xs font-semibold text-warn">{t('VM_TIME_FORMAT')}</p>}

      {result && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-xs">
          <CheckCircle2 className="w-4 h-4 text-ok shrink-0" />
          <span className="flex-1 min-w-0 truncate text-ink" title={result}>{t('VM_SUCCESS')} {result}</span>
          <Button size="sm" onClick={() => window.electronAPI?.revealProducedFile?.(result)}><FolderOpen className="w-3.5 h-3.5" />{t('SHOW_IN_FOLDER')}</Button>
        </div>
      )}
      {error && <p role="alert" className="text-xs font-semibold text-err">{error}</p>}
    </section>
  );
}
