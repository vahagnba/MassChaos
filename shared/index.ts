/**
 * shared/index.ts — Barrel re-export for the `shared` workspace package.
 *
 * Purpose:
 *   Single import path for both client and server. Anything either side
 *   needs from the shared package goes through here (`import { ... } from 'shared'`).
 *
 * Contains:
 *   - Re-exports of all shared type definitions (`shared/types`).
 *   - Re-exports of the authoritative game config object (`shared/config`).
 *
 * Why shared at all:
 *   Network protocol and simulation constants must agree between client and
 *   server. Putting them in one place prevents drift (e.g. client thinking
 *   arenaRadius is 10 while server thinks it is 12).
 */
export * from './types/index';
export * from './config/index';
