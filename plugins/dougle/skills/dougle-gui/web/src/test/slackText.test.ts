import { describe, expect, it } from 'vitest';
import { destId, signed, slackPasteHtml, slackPasteText, slackPreviewHtml, threadText, toStandardMarkdown, withoutQuestionLink, withoutSources, withSignature } from '../lib/slackText';

describe('toStandardMarkdown', () => {
  it('turns Slack mrkdwn bold and bullets into standard Markdown', () => {
    expect(toStandardMarkdown('*기존과 달라진 점*\n• *저장 방식:* 이제 한 번에 저장합니다.\n  • 들여쓴 항목\n\n*✦ dougle*')).toBe(
      '**기존과 달라진 점**\n- **저장 방식:** 이제 한 번에 저장합니다.\n  - 들여쓴 항목\n\n**✦ dougle**');
    expect(toStandardMarkdown('(*괄호*) 안과 *끝*. 그리고 *물음*?')).toBe('(**괄호**) 안과 **끝**. 그리고 **물음**?');
  });

  it('leaves text that already uses ** unchanged', () => {
    const text = '**제목**\n• 그대로\n*기울임*';
    expect(toStandardMarkdown(text)).toBe(text);
  });

  it('never touches code blocks, code spans, underscores or lone asterisks', () => {
    expect(toStandardMarkdown('```\n*x* • y\n```\n`*a*` _b_ 2 * 3 * 4')).toBe('```\n*x* • y\n```\n`*a*` _b_ 2 * 3 * 4');
    expect(toStandardMarkdown('a*b*c')).toBe('a*b*c');
  });
});

describe('send text helpers', () => {
  it('drops the sources list and its markers when asked', () => {
    expect(withoutSources('답 [1] 입니다 [2, 3]\n\n**출처**\n1. a')).toBe('답 입니다');
    expect(withoutSources('링크 [1](https://x) 유지')).toBe('링크 [1](https://x) 유지');
  });

  it('ends every message with the Dougle signature once', () => {
    expect(withSignature('답변입니다.\n')).toBe('답변입니다.\n\n**✦ dougle**');
    expect(withSignature('답변\n\n**✦ dougle**')).toBe('답변\n\n**✦ dougle**');
    expect(withSignature('답변\n*✦ dougle*')).toBe('답변\n\n**✦ dougle**');
    expect(withSignature('답변\n✦ dougle\n추신\n**✦ dougle**')).toBe('답변\n추신\n\n**✦ dougle**');
    expect(withSignature('**✦ dougle**')).toBe('');
    expect(signed('내용\n\n**✦ dougle**')).toBe(true);
    for (const bad of ['내용', '**✦ dougle**', '내용 **✦ dougle**', '내용\n**✦ dougle**\n추신',
      '내용\n✦ dougle\n**✦ dougle**', '내용\n**✦ 다른 이름**']) expect(signed(bad)).toBe(false);
    expect(withSignature('  ')).toBe('');
  });

  it('leaves the original link out of a thread reply', () => {
    expect(threadText('https://x.slack.com/archives/C1/p1\n안녕하세요')).toBe('안녕하세요');
    expect(threadText('https://x.slack.com/archives/C1/p1')).toBe('https://x.slack.com/archives/C1/p1');
  });

  it('always leaves the question link out of the message written for the asker', () => {
    const link = 'https://kurly.slack.com/archives/C04704YMMS4/p1797207242744999?thread_ts=1797207242.744999&cid=C04704YMMS4';
    for (const first of [link, `<${link}>`, `<${link}|원래 질문>`, `[원래 질문](${link})`, `원문: ${link}`, `원래 질문: <${link}>`]) {
      expect(withoutQuestionLink(`${first}\n\n안녕하세요.\n\n**✦ dougle**`)).toBe('안녕하세요.\n\n**✦ dougle**');
    }
    // A link inside a sentence, a link to another site, or a message that is only a link stays.
    expect(withoutQuestionLink(`이 문의(${link})는 확인했습니다.\n끝`)).toBe(`이 문의(${link})는 확인했습니다.\n끝`);
    expect(withoutQuestionLink('https://example.test/a\n본문')).toBe('https://example.test/a\n본문');
    expect(withoutQuestionLink(link)).toBe(link);
    expect(withoutQuestionLink(`안녕하세요.\n${link}`)).toBe(`안녕하세요.\n${link}`);
  });

  it('saves a channel link under its channel ID', () => {
    expect(destId('channel', ' https://x.slack.com/archives/CQNA0001 ')).toBe('CQNA0001');
    expect(destId('channel', '#CQNA0001')).toBe('CQNA0001');
    expect(destId('user', ' U1 ')).toBe('U1');
  });
});

describe('slackPasteText', () => {
  it('keeps the line after a list item on its own line and keeps every blank line, at list boundaries', () => {
    expect(slackPasteText('- 첫 항목\n이어지는 문장\n\n- 둘째\n\n\n끝')).toBe('- 첫 항목\n\n이어지는 문장\n\n- 둘째\n\n\n끝');
  });

  it('writes headings as bold lines, without doubling bold the heading already had', () => {
    expect(slackPasteText('## 요약\n\n본문\n### **강조 제목** ##')).toBe('**요약**\\\n\\\n본문\\\n**강조 제목**');
    expect(slackPasteText('#태그 아님')).toBe('#태그 아님');
  });

  it('normalizes bullet markers and preserves nested Markdown indentation', () => {
    expect(slackPasteText('* 하나\n  + 둘\n    - 셋\n\t- 탭')).toBe('- 하나\n  - 둘\n    - 셋\n  - 탭');
    // Text that already has Slack bullets keeps their depth too.
    expect(slackPasteText('• 위\n  • 아래')).toBe('- 위\n  - 아래');
  });

  it('keeps ordered markers, sublists and continuation lines in Markdown', () => {
    expect(slackPasteText('순서\n3) 셋째\n  - 하위\n4. 넷째\n   확인\n끝'))
      .toBe('순서\n\n3. 셋째\n   - 하위\n4. 넷째\n   확인\n\n끝');
    expect(slackPasteText('1. 첫째\n2) 둘째\n  1. 안쪽\n2026. 연도 문장'))
      .toBe('1. 첫째\n2. 둘째\n   1. 안쪽\n\n2026\\. 연도 문장');
  });

  it('keeps paragraph breaks without escaping bullet boundaries', () => {
    const answer = [
      '안녕하세요, 확인한 내용을 안내드립니다.', '',
      '**MV20261215_00068** 지시서는 이미 **이동요청생성**(발송) 상태입니다. 그래서 이 건은 저희 쪽에서 처리해야 합니다.', '',
      '**삭제하면 달라지는 점**', '- 지시서가 삭제 상태로 바뀝니다.', '- 재고 할당도 함께 풀립니다.', '',
      '**부탁드릴 점**', '1. 피킹 작업을 진행하지 말아 주세요.', '2. 이미 피킹을 시작했다면 알려 주세요.', '',
      '다시 안내드리겠습니다.', '', '**✦ dougle**'].join('\n');
    expect(slackPasteText(answer)).toBe([
      '안녕하세요, 확인한 내용을 안내드립니다.\\', '\\',
      '**MV20261215_00068** 지시서는 이미 **이동요청생성**(발송) 상태입니다. 그래서 이 건은 저희 쪽에서 처리해야 합니다.\\', '\\',
      '**삭제하면 달라지는 점**', '- 지시서가 삭제 상태로 바뀝니다.', '- 재고 할당도 함께 풀립니다.', '',
      '**부탁드릴 점**', '1. 피킹 작업을 진행하지 말아 주세요.', '2. 이미 피킹을 시작했다면 알려 주세요.', '',
      '다시 안내드리겠습니다.', '', '**✦ dougle**'].join('\n'));
    // No blank line at the start or the end becomes a hard-break line.
    expect(slackPasteText('\n본문\n\n')).toBe('\n본문\n\n');
    // A paragraph's own lines are kept apart too; trailing spaces give way to the backslash, and one that is there stays single.
    expect(slackPasteText('첫 줄  \n둘째 줄\\\n셋째 줄')).toBe('첫 줄\\\n둘째 줄\\\n셋째 줄');
  });

  it('adds no hard break inside code, before a code fence or quotation, or on a blank line next to them', () => {
    const code = '```sh\n# 주석\n- 목록 아님\n\n1. 번호 아님\n```';
    expect(slackPasteText(code)).toBe(code);
    expect(slackPasteText('설명\n```\nSELECT 1;\n```\n끝')).toBe('설명\n```\nSELECT 1;\n```\n끝');
    expect(slackPasteText('설명\n\n```\nSELECT 1;\n```\n\n끝')).toBe('설명\n\n```\nSELECT 1;\n```\n\n끝');
    expect(slackPasteText('설명\n> 인용 하나\n> 인용 둘')).toBe('설명\n> 인용 하나\\\n> 인용 둘');
    // A hard-break line after a quotation would pull the next paragraph into it.
    expect(slackPasteText('설명\n\n> 인용\n\n다음')).toBe('설명\n\n> 인용\n\n다음');
  });

  it('keeps tables, links and bold as they are, without escaping row endings', () => {
    expect(slackPasteText('| 항목 | 값 |\n| --- | --- |\n| a | 1 |')).toBe('| 항목 | 값 |\n| --- | --- |\n| a | 1 |');
    const prose = '[문서](https://example.test/a?b=1&c=<d>) 와 **굵게** `- 코드`';
    expect(slackPasteText(prose)).toBe(prose);
    expect(slackPasteText('- [링크](https://example.test) 항목')).toBe('- [링크](https://example.test) 항목');
  });
});

describe('slackPasteHtml', () => {
  it('retains list types, starting numbers, skipped steps, and nested content', () => {
    const text = '3) **셋째**\n  - 세부 사항\n    1. <안내>\n5. 다섯째\n  이어지는 줄\n- 별도 목록\n1. 처음';
    expect(slackPasteHtml(text)).toBe('<div><ol start="3"><li><strong>셋째</strong><ul><li>세부 사항'
      + '<ol><li>&lt;안내&gt;</li></ol></li></ul></li><li value="5">다섯째<br>이어지는 줄</li></ol>'
      + '<ul><li>별도 목록</li></ul><ol><li>처음</li></ol></div>');
    expect(slackPasteHtml('2026. 연도\n1.5 단위\n```\n1. 코드\n```')).not.toContain('<ol');
  });

  it('retains both states for Markdown and standalone tasks and leaves links alone', () => {
    const tasks = '- [ ] 대기\n- [x] **완료**\n[X] 확인\n☐ 할 일\n✅ 마침';
    expect(slackPasteText(tasks)).toBe('- [ ] 대기\n- [x] **완료**\n- [X] 확인\n- ☐ 할 일\n- ✅ 마침');
    expect(slackPasteHtml(tasks)).toBe('<div><ul><li>☐ 대기</li><li>☑ <strong>완료</strong></li>'
      + '<li>☑ 확인</li><li>☐ 할 일</li><li>✅ 마침</li></ul></div>');
    expect(slackPasteHtml('[x](https://example.test)')).toContain('<a href=');
  });

  it('normalizes common bullets and returns from a child to its parent', () => {
    for (const symbol of ['•', '◦', '▪️', '▫', '‣', '⁃', '●', '○', '■', '◆', '∙', '·', '–', '—', '▸']) {
      expect(slackPasteText(symbol + ' 항목')).toBe('- 항목');
      expect(slackPasteHtml(symbol + ' 항목')).toBe('<div><ul><li>항목</li></ul></div>');
    }
    const mixed = '1. 먼저\n  ▪ 하위\n    [x] 확인\n   상위 설명\n2) 다음';
    expect(slackPasteText(mixed)).toBe('1. 먼저\n   - 하위\n     - [x] 확인\n   상위 설명\n2. 다음');
    expect(slackPasteHtml(mixed)).toBe('<div><ol><li>먼저<ul><li>하위<ul><li>☑ 확인</li></ul></li></ul>'
      + '상위 설명</li><li>다음</li></ol></div>');
  });

  it('accepts Markdown numbers up to nine digits but keeps dates and code literal', () => {
    for (const n of ['0', '1000', '123456789']) {
      expect(slackPasteText(n + ') 확인')).toBe(n + '. 확인');
      expect(slackPasteHtml(n + '. 확인')).toBe('<div><ol start="' + n + '"><li>확인</li></ol></div>');
    }
    expect(slackPasteText('2026. 연도 문장')).toBe('2026\\. 연도 문장');
    for (const text of ['1234567890. 식별자', '2026. 연도 문장', '2026. 12. 22.', '12. 22. 마감', '20261222. 마감',
      '1.2.3 버전', '`1. 코드`', '> 1. 인용']) expect(slackPasteHtml(text)).not.toContain('<ol');
    for (const fence of ['~~~', '````']) {
      const code = fence + '\n1. 번호\n```\n[x] 선택\n◦ 항목\n' + fence;
      expect(slackPasteText(code)).toBe(code);
      expect(slackPasteHtml(code)).not.toContain('<li>');
      expect(toStandardMarkdown(code)).toBe(code);
    }
  });

  it('preserves line breaks before explanations between siblings for every marker and nesting depth', () => {
    const markers = ['-', '*', '+', '•', '◦', '▪', '▫', '‣', '⁃', '●', '○', '■', '◆', '◇', '∙', '·', '–', '—',
      '▶', '▸', '‧', '1.', '1)', '1000.', '123456789)', '[ ]', '[x]', '[X]', '□', '☐', '☑', '☒', '✓', '✔', '✅', '❎', '🔲'];
    for (const marker of markers) {
      for (const indent of ['', '  ']) {
        for (const extra of ['', ' ', '  ']) {
          const input = (indent ? '- 상위\n' : '') + indent + marker + ' 하나\n' + indent + extra + '설명\n' + indent + marker + ' 둘';
          const plain = slackPasteText(input).split('\n');
          expect(plain[indent ? 1 : 0], input).toMatch(/하나$/);
          expect(plain, input).toHaveLength(indent ? 4 : 3);
          expect(plain[indent ? 2 : 1], input).toMatch(/^\s+설명$/);
          expect(slackPasteHtml(input), input).toContain('하나<br>설명</li><li');
        }
      }
    }
  });

  it('never pulls a separate block or a final paragraph into an item', () => {
    for (const boundary of ['', '## 제목', '*제목*', '**제목**', '**✦ dougle**', '*✦ dougle*', '✦ dougle',
      '> 인용', '~~~\n1. 코드\n설명\n2. 코드\n~~~', '`코드`', '2026. 연도 문장', '---']) {
      const text = '1. 앞\n' + boundary + '\n2. 뒤\n마지막 문단';
      const html = slackPasteHtml(text);
      expect(html, text).toContain('<li>앞</li></ol>');
      expect(html, text).toContain('<li>뒤</li></ol>마지막 문단');
      expect(slackPasteText(text), text).not.toContain('앞  \n');
      expect(slackPasteText(text), text).toMatch(/2\. 뒤\n\n마지막 문단$/);
    }
  });

  it('keeps the login notices in two lists with a continuation and a separate signature', () => {
    const text = '**로그인 만료 기준**\n• 미사용\n• 센터 변경\n• 다른 기기\n\n**만료 후 화면 안내**\n- 기존 화면\n- 검수\n  다시 로그인 <안내>\n\n**✦ dougle**';
    expect(slackPasteText(text)).toBe('**로그인 만료 기준**\n- 미사용\n- 센터 변경\n- 다른 기기\n\n**만료 후 화면 안내**\n- 기존 화면\n- 검수\n  다시 로그인 <안내>\n\n**✦ dougle**');
    const root = document.createElement('div');
    root.innerHTML = slackPasteHtml(text);
    expect([...root.querySelectorAll('ul')].map(list => list.children.length)).toEqual([3, 2]);
    expect(root.querySelector('ul:last-of-type li:last-child')?.innerHTML).toBe('검수<br>다시 로그인 &lt;안내&gt;');
    expect(root.querySelector('div > strong:last-child')?.textContent).toBe('✦ dougle');
  });
  // The phone report on 0.8.83: rich-text boxes turned the answer's <p> paragraphs into lines with no gap. The copy's
  // HTML now has the message lines in one <div>, with a blank line as an empty line between two <br>.
  it('writes the answer as the message lines, keeping blank lines as empty lines', () => {
    const answer = ['피킹 전이라면 **MV20261215_00068** 지시서는 삭제할 수 있습니다.', '', '**진행 순서**',
      '1. 다시 확인합니다.', '2. 지시서를 삭제합니다.', '', '## 부탁드릴 점', '- 그대로 두세요.', '  - 들여쓴 항목',
      '', '**✦ dougle**'].join('\n');
    expect(slackPasteHtml(answer)).toBe('<div>피킹 전이라면 <strong>MV20261215_00068</strong> 지시서는 삭제할 수 있습니다.<br>&nbsp;<br>'
      + '<strong>진행 순서</strong><br><ol><li>다시 확인합니다.</li><li>지시서를 삭제합니다.</li></ol>&nbsp;<br>'
      + `<strong>부탁드릴 점</strong><br><ul><li>그대로 두세요.<ul><li>들여쓴 항목</li></ul></li></ul>&nbsp;<br><strong>✦ dougle</strong></div>`);
  });

  it('keeps code blocks and quotations as blocks with no line break after them, and escapes the text', () => {
    expect(slackPasteHtml('설명\n```\n<a> & b\n- 목록 아님\n```\n\n> 인용\n끝')).toBe(
      '<div>설명<br><pre><code>&lt;a&gt; &amp; b\n- 목록 아님</code></pre>&nbsp;<br><blockquote>인용</blockquote>끝</div>');
    expect(slackPasteHtml('[문서](https://example.test/a) 와 `코드` <b>')).toBe(
      '<div><a href="https://example.test/a" target="_blank" rel="noopener noreferrer">문서</a> 와 <code>코드</code> &lt;b&gt;</div>');
  });
});

describe('Slack display and copy', () => {
  it('preserves zero, one and two blank lines around headings, lists, tables and signatures', () => {
    for (const count of [0, 1, 2]) {
      const gap = '\n'.repeat(count + 1);
      const empty = '&nbsp;<br>'.repeat(count);
      const text = ['**제목**', '1. 안내\n   설명\n11. 다음', '키 | 값\n--- | ---\na | b', '**✦ dougle**'].join(gap);
      expect(slackPasteText(text)).toBe(text);
      for (const render of [slackPreviewHtml, slackPasteHtml]) {
        const html = render(text);
        expect(html).toContain('<strong>제목</strong><br>' + empty + '<ol><li>안내<br>설명</li>');
        expect(html).toContain('</ol>' + empty + '<table>');
        expect(html).toContain('</table>' + empty + '<strong>✦ dougle</strong>');
        expect(render('## 제목' + gap + '본문')).toBe('<div><strong>제목</strong><br>' + empty + '본문</div>');
      }
    }
  });

  it('keeps code pipes, literal pipes and safe inline text in narrow table cells', async () => {
    const text = '| 제목 | 값 |\n| :--- | ---: |\n| **가\\|나** | `a|b` |\n| <img src=x onerror=alert(1)> | [클릭](javascript:alert) |\n| `a\\|b` | ' + 'x'.repeat(500) + ' |';
    expect(slackPasteText(text)).toBe(text);
    for (const render of [slackPreviewHtml, slackPasteHtml]) {
      const root = document.createElement('div');
      root.innerHTML = render(text);
      expect(root.querySelectorAll('thead th')).toHaveLength(2);
      expect(root.querySelectorAll('tbody td')).toHaveLength(6);
      expect(root.querySelector('td strong')?.textContent).toBe('가|나');
      expect([...root.querySelectorAll('td code')].map(c => c.textContent)).toEqual(['a|b', 'a|b']);
      expect(root.querySelector('img, script, a, [onerror]')).toBeNull();
      expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
    }
    const css = (await import('../app.css?raw')).default;
    expect(css).toMatch(/\.slack-lines th, \.slack-lines td\s*\{[^}]*overflow-wrap: anywhere/);
    expect(css).toContain('.slack-lines { overflow-wrap: anywhere; overflow-x: auto;');
  });

  it('keeps indented inline code and emphasis in the same list item', () => {
    const text = '10. 확인\n    `a|b`\n    **중요**\n11. 다음';
    expect(slackPasteText(text)).toBe(text);
    expect(slackPasteHtml(text)).toContain('<li>확인<br><code>a|b</code><br><strong>중요</strong></li><li>다음</li>');
  });

  it('leaves fenced tables, malformed rows and prose intact', () => {
    const table = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    const code = '~~~\n' + table + '\n~~~';
    expect(slackPasteText(code)).toBe(code);
    for (const render of [slackPreviewHtml, slackPasteHtml]) {
      for (const text of [code, 'a | b\n--- | invalid', 'a | b\n| --- |', 'a `b|c` d\n--- | ---']) {
        expect(render(text)).not.toContain('<table>');
      }
      expect(render(table + '\n| 1 | 2 | 누락 금지 |')).toContain('누락 금지');
    }
  });
});
