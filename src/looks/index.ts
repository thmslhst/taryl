import type { AnyLook } from './look.ts';
import { ripple } from './ripple/index.ts';
import { specimen } from './specimen/index.ts';
import { tiles } from './tiles/index.ts';

/** Every look there is; the first one is the default. */
export const looks: AnyLook[] = [tiles, ripple, specimen];
