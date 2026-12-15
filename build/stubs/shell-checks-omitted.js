// Production stand-in for src/shell-checks.js (see build/presets.mjs): a shell is defined, and its plugins are listed, without the development checks.
// Every export of the real module exists here, so imports stay valid.
export const checkShell = () => {};
export const checkNavigationExtension = () => {};
export const checkExtendsNavigation = () => {};
export const checkPrefetchOptions = () => {};
