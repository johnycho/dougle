import { describe, expect, it } from 'vitest';
import { parseRoute } from '../lib/router';

describe('router', () => {
  it('reads the page, its subject and the query from the hash', () => {
    expect(parseRoute('').parts).toEqual([]);
    expect(parseRoute('#/').section).toBe('knowledge');
    const topic = parseRoute('#/topic/old~receiving/C02');
    expect(topic.parts).toEqual(['topic', 'old~receiving', 'C02']);
    expect(topic.section).toBe('knowledge');
    expect(parseRoute('#/run/aaaaaaaaaaaa').section).toBe('runs');
    expect(parseRoute('#/source/S001').section).toBe('sources');
    const ask = parseRoute('#/ask?q=' + encodeURIComponent('회송 메일'));
    expect(ask.parts).toEqual(['ask']);
    expect(ask.params.get('q')).toBe('회송 메일');
    expect(parseRoute('#/topic/%ED%9A%8C%EC%86%A1').parts[1]).toBe('회송');
  });
});
