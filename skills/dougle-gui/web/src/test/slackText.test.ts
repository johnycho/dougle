import { describe, expect, it } from 'vitest';
import { destId, slackPasteText, threadText, toStandardMarkdown, withoutQuestionLink, withoutSources, withSignature } from '../lib/slackText';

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
  const EM = '\u2003';
  it('keeps the line after a list item on its own line and keeps every blank line, as a hard-break line', () => {
    expect(slackPasteText('- 첫 항목\n이어지는 문장\n\n- 둘째\n\n\n끝')).toBe('• 첫 항목\\\n이어지는 문장\\\n\\\n• 둘째\\\n\\\n\\\n끝');
  });

  it('writes headings as bold lines, without doubling bold the heading already had', () => {
    expect(slackPasteText('## 요약\n\n본문\n### **강조 제목** ##')).toBe('**요약**\\\n\\\n본문\\\n**강조 제목**');
    expect(slackPasteText('#태그 아님')).toBe('#태그 아님');
  });

  it('turns -, * and + items into bullets with an em space for every two spaces of indent', () => {
    expect(slackPasteText('* 하나\n  + 둘\n    - 셋\n\t- 탭')).toBe(`• 하나\\\n${EM}• 둘\\\n${EM}${EM}• 셋\\\n${EM}• 탭`);
    // Text that already has Slack bullets keeps their depth too.
    expect(slackPasteText('• 위\n  • 아래')).toBe(`• 위\\\n${EM}• 아래`);
  });

  it('escapes numbered items so Slack neither renumbers nor joins them', () => {
    expect(slackPasteText('1. 첫째\n3) 셋째\n  2. 안쪽\n2026. 연도 문장')).toBe(`1\\. 첫째\\\n3\\) 셋째\\\n${EM}2\\. 안쪽\\\n2026\\. 연도 문장`);
  });

  // The answer of the 0.8.81 and 0.8.82 reports: a bold title with its list right under it, a numbered list, paragraphs.
  // A strict Markdown reading joined the title and its "•" lines into one line (0.8.81) and dropped the blank lines
  // between paragraphs (0.8.82); the whole answer is now one paragraph of hard-break lines, blank lines included.
  it('ends every line that another text line follows with a hard break and keeps blank lines as hard-break lines', () => {
    const answer = [
      '안녕하세요, 확인한 내용을 안내드립니다.', '',
      '**MV20261215_00068** 지시서는 이미 **이동요청생성**(발송) 상태입니다. 그래서 이 건은 저희 쪽에서 처리해야 합니다.', '',
      '**삭제하면 달라지는 점**', '- 지시서가 삭제 상태로 바뀝니다.', '- 재고 할당도 함께 풀립니다.', '',
      '**부탁드릴 점**', '1. 피킹 작업을 진행하지 말아 주세요.', '2. 이미 피킹을 시작했다면 알려 주세요.', '',
      '다시 안내드리겠습니다.', '', '**✦ dougle**'].join('\n');
    expect(slackPasteText(answer)).toBe([
      '안녕하세요, 확인한 내용을 안내드립니다.\\', '\\',
      '**MV20261215_00068** 지시서는 이미 **이동요청생성**(발송) 상태입니다. 그래서 이 건은 저희 쪽에서 처리해야 합니다.\\', '\\',
      '**삭제하면 달라지는 점**\\', '• 지시서가 삭제 상태로 바뀝니다.\\', '• 재고 할당도 함께 풀립니다.\\', '\\',
      '**부탁드릴 점**\\', '1\\. 피킹 작업을 진행하지 말아 주세요.\\', '2\\. 이미 피킹을 시작했다면 알려 주세요.\\', '\\',
      '다시 안내드리겠습니다.\\', '\\', '**✦ dougle**'].join('\n'));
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

  it('keeps tables, links and bold as they are, with a line break after each row', () => {
    expect(slackPasteText('| 항목 | 값 |\n| --- | --- |\n| a | 1 |')).toBe('| 항목 | 값 |\\\n| --- | --- |\\\n| a | 1 |');
    const prose = '[문서](https://example.test/a?b=1&c=<d>) 와 **굵게** `- 코드`';
    expect(slackPasteText(prose)).toBe(prose);
    expect(slackPasteText('- [링크](https://example.test) 항목')).toBe('• [링크](https://example.test) 항목');
  });
});
