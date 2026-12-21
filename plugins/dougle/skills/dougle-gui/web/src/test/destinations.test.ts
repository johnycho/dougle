import { describe, expect, it } from 'vitest';
import { takenLines } from '../pages/Slack';

describe('Slack으로 보낼 곳 add form', () => {
  const list = [{ id: 'd2', name: '#문의', type: 'channel', target: 'CQNA0001' }];
  it('marks a line naming a saved place, or one typed twice, among the picked kinds only', () => {
    const lines = {
      me: [{ name: '', target: '' }],
      user: [{ name: 'a', target: 'U1' }, { name: 'b', target: 'U1' }],
      channel: [{ name: '', target: 'https://x.slack.com/archives/CQNA0001' }],
    };
    expect(takenLines(list, ['user', 'channel'], lines)).toEqual({ me: [false], user: [false, true], channel: [true] });
    expect(takenLines(list, ['user'], lines).channel).toEqual([false]);
  });
});
