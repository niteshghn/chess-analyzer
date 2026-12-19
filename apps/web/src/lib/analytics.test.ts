import { expect, test } from 'bun:test';
import { countUrl } from './analytics';

test('a page view carries the section and referrer, nothing about the player', () => {
  const url = new URL(
    countUrl('demo', '/review', 'https://news.ycombinator.com/', '?utm_source=hn', [390, 844, 3]),
  );
  expect(url.origin + url.pathname).toBe('https://demo.goatcounter.com/count');
  url.searchParams.delete('rnd');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    p: '/review',
    r: 'https://news.ycombinator.com/',
    q: '?utm_source=hn',
    s: '390,844,3',
  });
});
