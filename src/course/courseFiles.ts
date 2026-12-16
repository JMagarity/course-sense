// On the very first visit the service worker installs a few seconds after the page opens. A course fetched before
// it takes control goes straight to the network, so the offline cache never sees it, and that course would not
// play offline until it was fetched again online. Each course file fetched this session is noted here and fetched
// once more when the service worker takes control; the cache-first route then stores it.

const urls = new Set<string>()

/** Records a course data or terrain file this session fetched. */
export function noteCourseFile(url: string): void {
  urls.add(url)
}

/** Test hook: forget the noted files. */
export function resetCourseFiles(): void {
  urls.clear()
}

/** Fetches every noted file again; failures are ignored (the next online round fetches it anyway). */
export async function recacheCourseFiles(fetchFn: (url: string) => Promise<unknown> = url => fetch(url)): Promise<void> {
  await Promise.all([...urls].map(url => fetchFn(url).catch(() => {})))
}

type Container = { controller: unknown; addEventListener(type: 'controllerchange', fn: () => void): void }

/** If no service worker controls the page yet, re-fetches the noted course files once one takes control. */
export function watchForOfflineCache(
  sw: Container | undefined = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined,
  fetchFn?: (url: string) => Promise<unknown>,
): void {
  if (!sw || sw.controller) return
  let done = false
  sw.addEventListener('controllerchange', () => {
    if (done) return
    done = true
    void recacheCourseFiles(fetchFn)
  })
}
