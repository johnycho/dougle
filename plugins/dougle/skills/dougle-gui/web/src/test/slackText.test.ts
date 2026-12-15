import { describe, expect, it } from 'vitest';
import { destId, slackPasteText, threadText, toStandardMarkdown, withoutSources, withSignature } from '../lib/slackText';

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
    expect(withSignature('답변\n*✦ dougle*')).toBe('답변\n*✦ dougle*');
    expect(withSignature('  ')).toBe('');
  });

  it('leaves the original link out of a thread reply', () => {
    expect(threadText('https://x.slack.com/archives/C1/p1\n안녕하세요')).toBe('안녕하세요');
    expect(threadText('https://x.slack.com/archives/C1/p1')).toBe('https://x.slack.com/archives/C1/p1');
  });

  it('saves a channel link under its channel ID', () => {
    expect(destId('channel', ' https://x.slack.com/archives/CQNA0001 ')).toBe('CQNA0001');
    expect(destId('channel', '#CQNA0001')).toBe('CQNA0001');
    expect(destId('user', ' U1 ')).toBe('U1');
  });
});

describe('slackPasteText', () => {
  const EM = '\u2003';
  it('keeps the line after a list item on its own line and keeps every blank line', () => {
    expect(slackPasteText('- 첫 항목\n이어지는 문장\n\n- 둘째\n\n\n끝')).toBe('• 첫 항목\n이어지는 문장\n\n• 둘째\n\n\n끝');
  });

  it('writes headings as bold lines, without doubling bold the heading already had', () => {
    expect(slackPasteText('## 요약\n\n본문\n### **강조 제목** ##')).toBe('**요약**\n\n본문\n**강조 제목**');
    expect(slackPasteText('#태그 아님')).toBe('#태그 아님');
  });

  it('turns -, * and + items into bullets with an em space for every two spaces of indent', () => {
    expect(slackPasteText('* 하나\n  + 둘\n    - 셋\n\t- 탭')).toBe(`• 하나\n${EM}• 둘\n${EM}${EM}• 셋\n${EM}• 탭`);
    // Text that already has Slack bullets keeps their depth too.
    expect(slackPasteText('• 위\n  • 아래')).toBe(`• 위\n${EM}• 아래`);
  });

  it('escapes numbered items so Slack neither renumbers nor joins them', () => {
    expect(slackPasteText('1. 첫째\n3) 셋째\n  2. 안쪽\n2026. 연도 문장')).toBe(`1\\. 첫째\n3\\) 셋째\n${EM}2\\. 안쪽\n2026\\. 연도 문장`);
  });

  it('leaves code blocks, tables, links, bold and quotes as they are', () => {
    const code = '```sh\n# 주석\n- 목록 아님\n1. 번호 아님\n```';
    expect(slackPasteText(code)).toBe(code);
    const table = '| 항목 | 값 |\n| --- | --- |\n| a | 1 |';
    expect(slackPasteText(table)).toBe(table);
    const prose = '[문서](https://example.test/a?b=1&c=<d>) 와 **굵게** `- 코드`\n> 인용';
    expect(slackPasteText(prose)).toBe(prose);
    expect(slackPasteText('- [링크](https://example.test) 항목')).toBe('• [링크](https://example.test) 항목');
  });
});
