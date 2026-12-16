import { renderHook, act } from '@testing-library/react';
import React from 'react';
import { PanelProvider, usePanels } from './PanelContext';

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <PanelProvider>{children}</PanelProvider>
);

describe('PanelContext', () => {
  it('clears the chat stack on navigation to Live Visitors and cancels old close timers', () => {
    jest.useFakeTimers();
    try {
      let pathname = '/app';
      const { result, rerender } = renderHook(() => usePanels(), {
        wrapper: ({ children }) => <PanelProvider pathname={pathname}>{children}</PanelProvider>,
      });
      act(() => result.current.openPanel('chat-alex', <div />, 'Alex Morgan'));
      act(() => result.current.openPanel('profile', <div />));
      rerender();
      expect(result.current.panels).toHaveLength(2);
      act(() => result.current.closeTopPanel());

      pathname = '/app/admin';
      rerender();
      expect(result.current.panels).toEqual([]);
      expect(result.current.effectiveMaxLevel).toBe(-1);

      act(() => result.current.openPanel('visitor', <div />));
      act(() => jest.advanceTimersByTime(300));
      expect(result.current.panels.map(panel => panel.id)).toEqual(['visitor']);
      pathname = '/app';
      rerender();
      expect(result.current.panels).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('should start with no panels', () => {
    const { result } = renderHook(() => usePanels(), { wrapper });
    expect(result.current.panels).toEqual([]);
    expect(result.current.maxLevel).toBe(-1);
  });

  it('should open a panel', () => {
    const { result } = renderHook(() => usePanels(), { wrapper });
    act(() => { result.current.openPanel('chat-1', React.createElement('div'), 'Chat'); });
    expect(result.current.panels).toHaveLength(1);
    expect(result.current.panels[0].id).toBe('chat-1');
    expect(result.current.panels[0].title).toBe('Chat');
  });

  it('should stack panels with increasing levels', () => {
    const { result } = renderHook(() => usePanels(), { wrapper });
    act(() => { result.current.openPanel('p1', React.createElement('div'), 'P1'); });
    act(() => { result.current.openPanel('p2', React.createElement('div'), 'P2'); });
    expect(result.current.panels).toHaveLength(2);
    expect(result.current.panels[1].level).toBeGreaterThan(result.current.panels[0].level);
  });

  it('should update existing panel instead of duplicating', () => {
    const { result } = renderHook(() => usePanels(), { wrapper });
    act(() => { result.current.openPanel('p1', React.createElement('div'), 'Title1'); });
    act(() => { result.current.openPanel('p1', React.createElement('div'), 'Title2'); });
    expect(result.current.panels).toHaveLength(1);
    expect(result.current.panels[0].title).toBe('Title2');
  });

  it('should close a panel', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePanels(), { wrapper });
    act(() => { result.current.openPanel('p1', React.createElement('div'), 'P1'); });
    act(() => { result.current.closePanel('p1'); });
    act(() => { jest.advanceTimersByTime(300); });
    expect(result.current.panels).toHaveLength(0);
    jest.useRealTimers();
  });

  it('should close all panels', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => usePanels(), { wrapper });
    act(() => { result.current.openPanel('p1', React.createElement('div')); });
    act(() => { result.current.openPanel('p2', React.createElement('div')); });
    act(() => { result.current.closeAllPanels(); });
    act(() => { jest.advanceTimersByTime(300); });
    expect(result.current.panels).toHaveLength(0);
    jest.useRealTimers();
  });

  it('should throw when used outside provider', () => {
    expect(() => { renderHook(() => usePanels()); }).toThrow();
  });
});
