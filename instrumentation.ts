export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateProductionEnvironment } = await import('@/lib/env');
    validateProductionEnvironment();
    const { startMailWorker } = await import('@/lib/mail/worker');
    startMailWorker();
    const { startAnalyticsMaintenance } = await import('@/lib/analytics/maintenance');
    startAnalyticsMaintenance();
  }
}
