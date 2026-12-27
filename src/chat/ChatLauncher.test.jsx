import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ChatLauncher from './ChatLauncher';

const welcome = () => screen.queryByRole('button', { name: 'Sme tu pre teba!' });
const advance = () => act(() => vi.advanceTimersByTime(2500));

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it('offers a delayed greeting once per tab without starting a conversation', () => {
  const onOpen = vi.fn();
  const ref = createRef();
  const { unmount } = render(<ChatLauncher ref={ref} welcome onOpen={onOpen} />);
  expect(welcome()).toBeNull();
  advance();
  expect(welcome()).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Zavrieť pozdrav' }));
  expect(welcome()).toBeNull();
  expect(ref.current).toHaveFocus();
  expect(onOpen).not.toHaveBeenCalled();
  unmount();
  render(<ChatLauncher ref={ref} welcome onOpen={onOpen} />);
  advance();
  expect(welcome()).toBeNull();
});

it('opens chat directly from the greeting', () => {
  const onOpen = vi.fn();
  render(<ChatLauncher ref={createRef()} welcome onOpen={onOpen} />);
  advance();
  fireEvent.click(welcome());
  expect(onOpen).toHaveBeenCalledOnce();
});

it('cancels the greeting when an existing conversation is restored', () => {
  const ref = createRef();
  const { rerender } = render(<ChatLauncher ref={ref} welcome />);
  rerender(<ChatLauncher ref={ref} welcome={false} unread={3} />);
  advance();
  expect(welcome()).toBeNull();
  expect(ref.current).toHaveAccessibleName(/neprečítané správy 3/);
});

it('moves clear of stacked controls and returns to the corner after scrolling', () => {
  let offset = 0;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
    if (this.classList.contains('zc-corner')) return new DOMRect(698, 1110, 52, 52);
    if (this.tagName === 'BUTTON') return new DOMRect(525, Number(this.dataset.top) - offset, 204, 52);
    return new DOMRect();
  });
  const ref = createRef();
  render(<><main><button data-top="1038">Viac informácií</button><button data-top="1100">Kúpiť</button></main>
    <ChatLauncher ref={ref} /></>);
  expect(ref.current.parentElement.style.translate).toBe('0 -134px');
  offset = 250;
  fireEvent.scroll(window);
  act(() => vi.advanceTimersByTime(25));
  expect(ref.current.parentElement.style.translate).toBe('0 0px');
});
