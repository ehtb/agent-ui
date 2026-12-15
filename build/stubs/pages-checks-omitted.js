// Production stand-in for src/pages-checks.js (see build/presets.mjs): pages are defined without the development checks.
// Every export of the real module exists here, so imports stay valid.
export const VIEW_EXPORTS = [];
export const checkPage = () => {};
export const checkPageExports = () => {};
export const checkViewExports = () => {};
export const checkPagePlugin = () => {};
export const checkInstalledPagePlugin = () => {};
export const pagePluginError = (path, index, plugin, error) => error;
