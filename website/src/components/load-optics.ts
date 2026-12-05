import type { Comparison } from '../data/optical-comparison';

let catalogue: Promise<Comparison> | undefined;

export async function loadOptics(anchor: HTMLElement, url: string, render: (data: Comparison) => void) {
  await new Promise<void>(resolve => {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        resolve();
      }
    }, { rootMargin: '900px 0px' });
    observer.observe(anchor);
  });
  catalogue ??= fetch(url).then(response => {
    if (!response.ok) throw new Error('Could not load factory optics: HTTP ' + response.status);
    return response.json();
  }).catch(error => {
    catalogue = undefined;
    throw error;
  });
  render(await catalogue);
}
