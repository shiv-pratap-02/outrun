/**
 * Tells someone who isn't looking at the app that a run was saved.
 * shortcut: works while the app is still open in the background, a closed app needs a push service
 */
export async function notifyRunSaved(title: string) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted' || !navigator.serviceWorker) return;
  try {
    await navigator.serviceWorker.register('/sw.js');
    await (await navigator.serviceWorker.ready).showNotification('Run saved', { body: title, icon: '/apple-icon.png' });
  } catch {
    /* the run is saved either way */
  }
}
