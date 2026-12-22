import { after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// These match fixtures exercise the shipped rules, independent of Studio edits on this machine.
const directory = mkdtempSync(join(tmpdir(), 'sp-default-balance-'));
process.env.SP_ROUND_SCALING_OVERRIDE = join(directory, 'round_scaling.local.json');
process.env.SP_BALANCE_OVERRIDE = join(directory, 'balance.local.json');
after(() => rmSync(directory, { recursive: true, force: true }));
