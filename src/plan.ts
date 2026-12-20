/** "Pro trial: 9 days left", or the last-day wording. */
export function trialText(t: (key: string) => string, daysLeft: number): string {
  return daysLeft <= 1 ? t('TRIAL_LAST_DAY') : t('TRIAL_DAYS_LEFT').replace('{count}', String(daysLeft));
}
