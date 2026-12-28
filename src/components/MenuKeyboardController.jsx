import { useEffect } from 'react';

/**
 * 全局菜单键盘导航控制器（不进 React 状态，不要求各菜单改造）：
 *   - ↑/↓ 循环移动高亮，Home/End 跳首尾，Enter/Space 执行当前项
 *   - Esc / Tab 关闭最上层菜单（通过外部 mousedown 触发各菜单已有的关闭逻辑）
 *   - 鼠标悬停与键盘高亮共用同一个 active 项
 * 覆盖：.ctx-menu / .context-menu / .method-dropdown-menu / .kv-encode-menu / .env-quick-switch-dropdown
 */

const MENU_SELECTOR = '.ctx-menu, .context-menu, .method-dropdown-menu, .kv-encode-menu, .env-quick-switch-dropdown';
const ITEM_SELECTOR = '.ctx-item, .context-menu-item, .method-dropdown-item, .kv-encode-menu-item, .env-quick-switch-item, .env-qs-manage';
const ACTIVE_CLASS = 'menu-kbd-active';
// 带当前选中态的菜单（环境 / 方法 / 标签列表）打开时应聚焦当前项，而不是固定第一项
const PREFERRED_ITEM_SELECTOR = '[aria-checked="true"], [data-menu-default="true"], .active, .ctx-item-active';
let itemSeq = 0;

function isVisible(el) {
  if (!el || !el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

function visibleMenus() {
  return [...document.querySelectorAll(MENU_SELECTOR)].filter(isVisible);
}

function menuItems(menu) {
  return [...menu.querySelectorAll(ITEM_SELECTOR)].filter((el) => (
    isVisible(el) && !el.hasAttribute('disabled') && !el.classList.contains('disabled')
  ));
}

export default function MenuKeyboardController() {
  useEffect(() => {
    const state = { menu: null, index: -1, focusVisible: false };
    let scheduled = false;
    // 鼠标打开的菜单只显示悬停态；键盘操作或键盘打开时才显示焦点描边
    let lastInput = 'pointer';

    const clearActive = () => {
      if (state.menu) {
        state.menu.removeAttribute('aria-activedescendant');
        state.menu.querySelectorAll(`.${ACTIVE_CLASS}`).forEach((el) => el.classList.remove(ACTIVE_CLASS));
      }
      document.querySelectorAll(`.${ACTIVE_CLASS}`).forEach((el) => el.classList.remove(ACTIVE_CLASS));
    };

    const setActive = (menu, index, scroll = true, keyboardFocus = true) => {
      const items = menuItems(menu);
      if (!items.length) {
        state.menu = null;
        state.index = -1;
        state.focusVisible = false;
        clearActive();
        return;
      }
      const next = Math.max(0, Math.min(index, items.length - 1));
      clearActive();
      state.menu = menu;
      state.index = next;
      state.focusVisible = keyboardFocus;
      const item = items[next];
      if (keyboardFocus) {
        if (!item.id) item.id = `menu-kbd-item-${++itemSeq}`;
        item.classList.add(ACTIVE_CLASS);
        menu.setAttribute('aria-activedescendant', item.id);
      }
      if (scroll) item.scrollIntoView({ block: 'nearest' });
    };

    /** 菜单打开时的初始焦点项：优先当前选中项，否则第一项 */
    const initialIndex = (menu) => {
      const items = menuItems(menu);
      const preferred = items.findIndex((item) => item.matches(PREFERRED_ITEM_SELECTOR));
      return preferred >= 0 ? preferred : 0;
    };

    const sync = () => {
      const menus = visibleMenus();
      if (!menus.length) {
        if (state.menu) clearActive();
        state.menu = null;
        state.index = -1;
        state.focusVisible = false;
        return;
      }
      for (const menu of menus) {
        if (!menu.hasAttribute('role')) menu.setAttribute('role', 'menu');
        menuItems(menu).forEach((item) => {
          if (!item.hasAttribute('role')) item.setAttribute('role', 'menuitem');
          if (!item.hasAttribute('tabindex')) item.setAttribute('tabindex', '-1');
        });
      }
      const menu = menus[menus.length - 1];
      if (state.menu !== menu) {
        setActive(menu, initialIndex(menu), false, lastInput === 'keyboard');
        return;
      }
      const items = menuItems(menu);
      if (!items.length) {
        clearActive();
        state.menu = null;
        state.index = -1;
        state.focusVisible = false;
      } else if (state.index < 0 || state.index >= items.length) {
        setActive(menu, initialIndex(menu), false, state.focusVisible);
      } else if (state.focusVisible && !items[state.index].classList.contains(ACTIVE_CLASS)) {
        setActive(menu, state.index, false, true);
      }
    };

    const scheduleSync = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        sync();
      });
    };

    const closeMenus = () => {
      if (state.menu) clearActive();
      state.menu = null;
      state.index = -1;
      state.focusVisible = false;
      // 复用各菜单已经实现好的“点到菜单外部关闭”逻辑
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    };

    const onKeyDown = (e) => {
      lastInput = 'keyboard';
      if (e.defaultPrevented || e.isComposing) return;
      const menus = visibleMenus();
      if (!menus.length) return;
      if (state.menu !== menus[menus.length - 1]) sync();
      const menu = state.menu;
      if (!menu) return;
      const items = menuItems(menu);
      if (!items.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        let next = state.index;
        if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = items.length - 1;
        else if (e.key === 'ArrowDown') next = (next + 1) % items.length;
        else next = (next - 1 + items.length) % items.length;
        setActive(menu, next);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const target = items[Math.max(0, state.index)];
        if (!target) return;
        target.click();
        // 先让菜单项自己的 onClick 执行并关闭菜单；若该项选择保留菜单，再补一次外部关闭
        queueMicrotask(() => {
          if (target.isConnected) closeMenus();
          else {
            state.menu = null;
            state.index = -1;
            clearActive();
          }
        });
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
        }
        closeMenus();
      }
    };

    const onPointerOver = (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      const item = t.closest(ITEM_SELECTOR);
      if (!item) return;
      const menu = item.closest(MENU_SELECTOR);
      if (!menu || !isVisible(menu)) return;
      if (state.menu !== menu) {
        state.menu = menu;
        state.index = -1;
      }
      const idx = menuItems(menu).indexOf(item);
      if (idx >= 0 && (idx !== state.index || state.focusVisible)) setActive(menu, idx, false, false);
    };

    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('mouseover', onPointerOver, true);
    const markPointer = () => { lastInput = 'pointer'; };
    document.addEventListener('pointerdown', markPointer, true);
    document.addEventListener('mousedown', markPointer, true);
    sync();

    return () => {
      observer.disconnect();
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('mouseover', onPointerOver, true);
      document.removeEventListener('pointerdown', markPointer, true);
      document.removeEventListener('mousedown', markPointer, true);
      clearActive();
    };
  }, []);

  return null;
}
