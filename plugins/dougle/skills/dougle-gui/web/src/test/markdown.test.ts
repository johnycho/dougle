import { describe, expect, it } from 'vitest';
import { esc, inline, keepTokens, linkTarget, markdown, tokenParts } from '../lib/markdown';

describe('markdown', () => {
  it('escapes everything that is not part of the safe subset', () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(markdown('<script>alert(1)</script>')).toBe('<div class="md"><p>&lt;script&gt;alert(1)&lt;/script&gt;</p></div>');
  });

  it('splits numbered and bulleted items into separate lists, as Slack shows them', () => {
    expect(markdown('- a\n- b\n1. one\n2. two\n- c')).toBe(
      '<div class="md"><ul><li>a</li><li>b</li></ul><ol><li>one</li><li>two</li></ol><ul><li>c</li></ul></div>');
  });

  it('joins indented continuation lines into their list item', () => {
    expect(markdown('- first\n  more\n- second')).toBe('<div class="md"><ul><li>first more</li><li>second</li></ul></div>');
  });

  it('draws headings one level down, code blocks, quotes, tables and paragraphs', () => {
    expect(markdown('# T')).toBe('<div class="md"><h2>T</h2></div>');
    expect(markdown('#### deep')).toBe('<div class="md"><h4>deep</h4></div>');
    expect(markdown('```js\nconst a = "<b>";\n```')).toBe('<div class="md"><pre><code>const a = &quot;&lt;b&gt;&quot;;</code></pre></div>');
    expect(markdown('> a\n> b')).toBe('<div class="md"><blockquote>a b</blockquote></div>');
    expect(markdown('| A | B |\n|---|---|\n| 1 | **2** |')).toBe(
      '<div class="md"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td><strong>2</strong></td></tr></tbody></table></div>');
    expect(markdown('one\ntwo\n\nthree')).toBe('<div class="md"><p>one<br>two</p><p>three</p></div>');
  });

  it('links sources, topics and web addresses, and keeps code spans literal', () => {
    expect(linkTarget('../sources/S001.md')).toEqual({ href: '#/source/S001' });
    expect(linkTarget('knowledge/receiving.md#c1')).toEqual({ href: '#/topic/receiving' });
    expect(linkTarget('mailto:x')).toBeNull();
    expect(inline('[소스](sources/S1.md) and [x](ftp://y)')).toBe('<a href="#/source/S1">소스</a> and x');
    expect(inline('see https://a.example/b')).toBe('see <a href="https://a.example/b" target="_blank" rel="noopener noreferrer">https://a.example/b</a>');
    expect(inline('`**not bold**` **bold**')).toBe('<code>**not bold**</code> <strong>bold</strong>');
  });
});

describe('table cell tokens', () => {
  it('keeps short joined words whole and lets long words break', () => {
    expect(tokenParts('plain words')).toEqual([{ text: 'plain words', cls: '' }]);
    expect(tokenParts('org/repo 12:30').filter(p => p.cls)).toEqual([{ text: 'org/repo', cls: 'nowrap' }, { text: '12:30', cls: 'nowrap' }]);
    expect(tokenParts('https://github.com/org/receiving-service/blob/main').find(p => p.cls)?.cls).toBe('long');
  });

  it('marks the cells of a drawn Markdown table once', () => {
    const div = document.createElement('div');
    div.innerHTML = markdown('| a |\n|---|\n| org/repo x |');
    keepTokens(div);
    keepTokens(div);
    expect(div.querySelectorAll('td .nowrap')).toHaveLength(1);
    expect(div.querySelector('td')?.textContent).toBe('org/repo x');
  });
});

it.each(['안녕하세요. 안내드립니다.', '안녕하세요, 확인한 내용 안내드립니다.\n신청 가능합니다.'])(
  'keeps wrapped signed replies in the same list for %s', opening => {
    const body = markdown(opening + '\n\n**조치**\n1. 조건이라면\n   확인해 주세요.\n2. 신청해 주세요.\n\n**✦ dougle**');
    expect(body).toContain('<ol><li>조건이라면<br>확인해 주세요.</li><li>신청해 주세요.</li></ol>');
  });
