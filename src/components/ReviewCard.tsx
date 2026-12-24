import { MessageSquareText, X } from 'lucide-react';
import { Button, IconButton } from './ui';

export type ReviewChoice = 'write' | 'later' | 'never';

/**
 * The request for a review on Trustpilot: a small card in a corner, never in the way.
 * When it is shown and why its words are neutral: see electron/review-prompt.js.
 */
export default function ReviewCard({ onAnswer, t }: { onAnswer: (choice: ReviewChoice) => void; t: (key: string) => string }) {
  return (
    <div role="status" className="absolute bottom-3 right-3 z-30 w-[22rem] max-w-[calc(100%-1.5rem)] p-3 rounded-lg border border-line bg-surface shadow-2xl">
      <div className="flex items-start gap-2.5">
        <MessageSquareText className="w-4 h-4 text-accent shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-ink">{t('REVIEW_ASK_TITLE')}</div>
          <p className="mt-0.5 text-xs text-ink2">{t('REVIEW_ASK_TEXT')}</p>
        </div>
        <IconButton label={t('REVIEW_LATER')} onClick={() => onAnswer('later')} className="-mt-1 -mr-1"><X /></IconButton>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" onClick={() => onAnswer('write')}>{t('REVIEW_WRITE')}</Button>
        <Button size="sm" onClick={() => onAnswer('later')}>{t('REVIEW_LATER')}</Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => onAnswer('never')}>{t('REVIEW_NEVER')}</Button>
      </div>
    </div>
  );
}
