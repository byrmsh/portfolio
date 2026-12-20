import { describe, expect, it } from 'vitest';
import { internalPage, samePage } from './pages';

const base = 'https://bayram.sh/';

describe('internalPage', () => {
  it('keeps pages of the site as paths', () => {
    expect(internalPage('/projects', base)).toBe('/projects');
    expect(internalPage('a-post', 'https://bayram.sh/blog/')).toBe('/blog/a-post');
    expect(internalPage('https://bayram.sh/playlist?page=2', base)).toBe('/playlist?page=2');
    expect(internalPage('/blog/post.html', base)).toBe('/blog/post.html');
  });

  it('drops other sites, mail, files and jumps within the page', () => {
    expect(internalPage('https://github.com/byrmsh', base)).toBeNull();
    expect(internalPage('mailto:me@example.com', base)).toBeNull();
    expect(internalPage('/rss.xml', base)).toBeNull();
    expect(internalPage('#contact', base)).toBeNull();
    expect(internalPage('/#top', base)).toBeNull();
    expect(internalPage('', base)).toBeNull();
  });
});

describe('samePage', () => {
  it('ignores a trailing slash but not the query', () => {
    expect(samePage('/blog/', '/blog')).toBe(true);
    expect(samePage('/', '/')).toBe(true);
    expect(samePage('/playlist?page=2', '/playlist')).toBe(false);
  });
});
