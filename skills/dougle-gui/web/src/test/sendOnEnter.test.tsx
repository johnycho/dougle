import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendOnEnter } from '../lib/view';

afterEach(cleanup);
const box = () => {
  const onSubmit = vi.fn((ev: { preventDefault: () => void }) => ev.preventDefault());
  render(<form onSubmit={onSubmit}><textarea onKeyDown={sendOnEnter} /></form>);
  return { onSubmit, area: document.querySelector('textarea') as HTMLTextAreaElement };
};

describe('conversation boxes', () => {
  it('send on Enter', () => {
    const { onSubmit, area } = box();
    expect(fireEvent.keyDown(area, { key: 'Enter' })).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('keep Shift+Enter and other modified Enter as a line break', () => {
    const { onSubmit, area } = box();
    expect(fireEvent.keyDown(area, { key: 'Enter', shiftKey: true })).toBe(true);
    fireEvent.keyDown(area, { key: 'Enter', metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('leave the Enter that confirms a Korean syllable alone', () => {
    const { onSubmit, area } = box();
    fireEvent.keyDown(area, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(area, { key: 'Enter', keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
