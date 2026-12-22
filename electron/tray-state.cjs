/** Fields shown in (or ticked by) the tray right-click menu. */
const MENU_FIELDS = ['percent', 'windowLabel', 'tokenLabel', 'planId', 'planName', 'widgetPosition'];

/** True when the tray menu has to be rebuilt to match the new state. */
function trayMenuChanged(prev, next) {
  return MENU_FIELDS.some((field) => prev[field] !== next[field]);
}

module.exports = { trayMenuChanged };
