import { useEffect, useRef } from 'react';
import type { ShortcutAction } from '../types/zephrix';
import { resolveShortcutAction } from '../utils/formatters';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

export interface UseKeyboardShortcutsOptions {
  onAction: (action: ShortcutAction) => void;
  onSmartPasteEvent?: (event: ClipboardEvent) => void;
}

/**
 * Registers Windows/Desktop keyboard shortcuts cleanly while ignoring
 * inputs/textareas (except Escape). Also handles native `paste` events
 * for Ctrl+V Smart Paste (files -> Vault, text -> Clipboard Beam).
 */
export function useKeyboardShortcuts({
  onAction,
  onSmartPasteEvent,
}: UseKeyboardShortcutsOptions): void {
  const actionRef = useRef(onAction);
  actionRef.current = onAction;

  const pasteRef = useRef(onSmartPasteEvent);
  pasteRef.current = onSmartPasteEvent;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isTypingInInput = isEditableElement(e.target);
      const action = resolveShortcutAction({
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        isTypingInInput,
      });

      if (!action) return;

      // Let native paste event fire for Ctrl+V so clipboardData carries files/text cleanly
      if (action === 'smart-paste') {
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      actionRef.current(action);
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (isEditableElement(e.target)) return;
      if (pasteRef.current) {
        pasteRef.current(e);
      } else {
        actionRef.current('smart-paste');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, []);
}
