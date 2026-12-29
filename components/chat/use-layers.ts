'use client';
import { useEffect } from 'react';

/** While a panel is open, the phone's back button closes it instead of leaving the page. */
export function useBackToClose(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    history.pushState({ panel: true }, '');
    addEventListener('popstate', close);
    return () => {
      removeEventListener('popstate', close);
      if (history.state?.panel) history.back(); // closed another way, so remove our entry
    };
  }, [open, close]);
}

/** Keeps the open chat in the address, so a reload comes back to it. */
export function useChatInAddress(chatId: string, hasMessages: boolean, panelOpen: boolean) {
  useEffect(() => {
    if (panelOpen || !chatId) return;
    // Closing a panel steps back in history first, and that takes a moment.
    const timer = setTimeout(() => {
      history.replaceState(history.state, '', hasMessages ? `#${chatId}` : location.pathname);
    }, 120);
    return () => clearTimeout(timer);
  }, [chatId, hasMessages, panelOpen]);
}
