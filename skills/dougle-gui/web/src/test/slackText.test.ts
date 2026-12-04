import { describe, expect, it } from 'vitest';
import { destId, threadText, toStandardMarkdown, withoutSources, withSignature } from '../lib/slackText';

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
