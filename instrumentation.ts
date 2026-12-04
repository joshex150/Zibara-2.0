export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateProductionEnvironment, isServerless } = await import('@/lib/env');
    validateProductionEnvironment();
    // On a long-running server the mail worker and analytics maintenance run
    // in the background. On serverless hosts they would run in every warm
    // instance; there mail is sent right after the request that queued it and
    // the rest runs from the daily cron (app/api/cron/maintenance).
    if (isServerless()) return;
    const { startMailWorker } = await import('@/lib/mail/worker');
    startMailWorker();
    const { startAnalyticsMaintenance } = await import('@/lib/analytics/maintenance');
    startAnalyticsMaintenance();
  }
}
