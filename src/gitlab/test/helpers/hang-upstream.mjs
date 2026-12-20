// Loaded with `node --import` into the server process: every upstream request hangs.
import { register } from 'node:module';
import { hangingFetch } from './hang-fetch.mjs';

register('./hang-hooks.mjs', import.meta.url);
globalThis.fetch = hangingFetch;
