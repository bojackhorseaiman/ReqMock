/**
 * 触发系统级编辑命令（剪切 / 复制 / 粘贴 / 删除 / 全选）。
 * 优先走 Electron 的 webContents 编辑命令：行为与原生编辑菜单一致，
 * 并保留输入框的撤销栈；纯浏览器环境下退回 document.execCommand。
 * 调用方需要让目标输入框保持焦点（例如在自定义菜单按钮的 mousedown 上 preventDefault）。
 */
export function execNativeEdit(command) {
  const allowed = ['undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll'];
  if (!allowed.includes(command)) return false;
  const api = typeof window !== 'undefined' ? window.api : null;
  if (api && typeof api.editExec === 'function') {
    try {
      const pending = api.editExec(command);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      return true;
    } catch (e) {
      // Electron 通道不可用时退回浏览器命令，至少保证基础编辑可用
    }
  }
  try {
    return document.execCommand(command);
  } catch (e) {
    return false;
  }
}
