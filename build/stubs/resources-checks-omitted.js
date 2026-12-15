// Production stand-in for src/resources-checks.js (see build/presets.mjs): resources run without the development checks, and with no record
// of the keys they own (only development refuses a write to them). Every export of the real module exists here, so imports stay valid.
export const checkResources = () => {};
export const ownershipOf = () => undefined;
