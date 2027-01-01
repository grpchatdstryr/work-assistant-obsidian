/* What the tests need from the plugin, in one bundle. */
export * as format from '../src/core/format';
export * as quickadd from '../src/core/quickadd';
export * as cards from '../src/core/cards';
export * as links from '../src/core/links';
export * as reports from '../src/core/reports';
export * as dates from '../src/core/dates';
export * as block from '../src/core/block';
export * as weblinks from '../src/core/weblinks';
export * as keyboard from '../src/core/keyboard';
export * as typing from '../src/core/typing';
export * as live from '../src/core/live';
export { Store } from '../src/store';
export { makeWelcome } from '../src/welcome';
export { Vault, TFile, TFolder, makeApp } from './fake/vault';
