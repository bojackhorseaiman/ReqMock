import { useEffect, useRef } from 'react';

/**
 * 模态焦点圈：打开时聚焦内部目标，Tab / Shift+Tab 在弹层内循环，
 * Esc 交由回调关闭，卸载时把焦点归还给打开前的控件。
 * 支持嵌套菜单：Esc 若已被内部菜单 preventDefault，则不会误关整个弹层。
 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])'
].join(',');

function focusableWithin(container) {
  return [...container.querySelectorAll(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && el.getClientRects().length > 0;
  });
}

function focusSafely(el) {
  if (!el || typeof el.focus !== 'function') return;
  try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) { /* 忽略 */ } }
}

export function useFocusTrap(containerRef, options = {}) {
  const { onEscape, initialFocusRef, shouldRestoreFocus } = options;
  const onEscapeRef = useRef(onEscape);
  const initialFocusRefHolder = useRef(initialFocusRef);
  const shouldRestoreRef = useRef(shouldRestoreFocus);
  onEscapeRef.current = onEscape;
  initialFocusRefHolder.current = initialFocusRef;
  shouldRestoreRef.current = shouldRestoreFocus;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const previousFocus = document.activeElement;

    const focusInitial = () => {
      const root = containerRef.current;
      if (!root) return;
      if (root.contains(document.activeElement)) return;
      const explicit = initialFocusRefHolder.current && initialFocusRefHolder.current.current;
      const preferred = root.querySelector('[data-dialog-initial]');
      focusSafely(explicit || preferred || focusableWithin(root)[0] || root);
    };
    const raf = window.requestAnimationFrame(focusInitial);

    const onKeyDown = (e) => {
      const root = containerRef.current;
      if (!root) return;
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        if (onEscapeRef.current) onEscapeRef.current();
        return;
      }
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
      const list = focusableWithin(root);
      if (!list.length) {
        e.preventDefault();
        focusSafely(root);
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !root.contains(active)) {
          e.preventDefault();
          focusSafely(last);
        }
      } else if (active === last || !root.contains(active)) {
        e.preventDefault();
        focusSafely(first);
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown, true);
      const shouldRestore = shouldRestoreRef.current ? shouldRestoreRef.current() !== false : true;
      if (shouldRestore && previousFocus && typeof previousFocus.focus === 'function' && document.contains(previousFocus)) {
        focusSafely(previousFocus);
      }
    };
  }, [containerRef]);
}
