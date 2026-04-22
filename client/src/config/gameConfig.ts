/**
 * client/src/config/gameConfig.ts — Client-side re-export of shared config.
 *
 * Purpose:
 *   The client imports gameConfig from this local path rather than reaching
 *   into `shared` directly. If we ever need client-only overrides or a
 *   derived/computed view, this is the one file to touch — consumers stay
 *   unchanged.
 *
 * Contains:
 *   - Re-export of `gameConfig` from `shared/config`.
 */
export { gameConfig } from 'shared/config';
