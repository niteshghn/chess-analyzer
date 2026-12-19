// Visitor counts for the hosted site, in GoatCounter: no cookies, and only the section name is sent
// (never a username or game). Off unless the build sets VITE_GOATCOUNTER to a GoatCounter site code.
const CODE: string | undefined = import.meta.env.VITE_GOATCOUNTER;

/** Same request GoatCounter's own count.js makes, without loading its script. */
export function countUrl(code: string, section: string, referrer: string, search: string, size: number[]) {
  const q = new URLSearchParams({
    p: section,
    r: referrer,
    q: search,
    s: size.join(','),
    rnd: `${Math.random()}`,
  });
  return `https://${code}.goatcounter.com/count?${q}`;
}

export function countView(section: string) {
  if (!CODE || navigator.webdriver) return; // automated checks are not visitors
  const size = [screen.width, screen.height, devicePixelRatio];
  navigator.sendBeacon(countUrl(CODE, section, document.referrer, location.search, size));
}
