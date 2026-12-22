import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DESCRIPTION_LIMIT } from '../game_ops/shared/balanceDescription.js';

export const BALANCE_SECTIONS = Object.freeze(['operators', 'monsters', 'allianceBonds', 'invasionBonds', 'operatorEconomy', 'monsterEconomy']);
const LOCAL_FILE = fileURLToPath(new URL('../data/balance.local.json', import.meta.url));
const configuredFile = () => resolve(process.env.SP_BALANCE_OVERRIDE || LOCAL_FILE);

export function balanceError(message, code = 'BALANCE_INVALID') {
  return Object.assign(new Error(message), { code });
}

export const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function entries(record) {
  if (!isRecord(record)) throw balanceError('数值配置格式无效。');
  const pairs = Object.entries(record);
  for (const [key] of pairs) {
    if (!key || key.length > 256 || Object.hasOwn(Object.prototype, key) || key === 'prototype') throw balanceError('数值标识无效。');
  }
  return pairs;
}

// This reader is shared by match workers. It never loads the editor's catalog or mutates a published battle snapshot.
function snapshot(input, legacyIncome = false) {
  if (entries(input).some(([section]) => !BALANCE_SECTIONS.includes(section))) throw balanceError('数值板块无效。');
  const overrides = {};
  for (const section of BALANCE_SECTIONS) {
    const records = {};
    for (const [id, record] of entries(input[section] ?? {})) {
      const values = {};
      for (const [key, value] of entries(record)) {
        if (key === 'descriptionTemplate' && (section === 'allianceBonds' || section === 'invasionBonds')) {
          if (typeof value !== 'string' || !value.trim() || value.length > DESCRIPTION_LIMIT) throw balanceError('羁绊说明格式无效。');
        } else if (!Number.isFinite(value)) throw balanceError('请输入有效数字。');
        // Older editor files stored the operator base before the flat two-coin grant.
        const oldIncome = legacyIncome && section === 'operatorEconomy' && id === 'income' && /^round\d+$/.test(key);
        values[key] = oldIncome && Number.isSafeInteger(value) && value >= 0 ? Math.min(Number.MAX_SAFE_INTEGER, value + 2) : value;
      }
      if (Object.keys(values).length) records[id] = Object.freeze(values);
    }
    overrides[section] = Object.freeze(records);
  }
  const revision = createHash('sha256').update(JSON.stringify(overrides)).digest('hex');
  return Object.freeze({ revision, overrides: Object.freeze(overrides) });
}

export function createBalanceStore({ overrideFile = configuredFile() } = {}) {
  const file = resolve(overrideFile);
  const defaults = snapshot({});
  let current = defaults;
  let seen;

  function read() {
    const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
    if (!stat) {
      seen = undefined;
      current = defaults;
      return current;
    }
    const stamp = [stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join('/');
    if (stamp !== seen) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        current = snapshot(data?.overrides, data?.version == null || data.version === 1);
      } catch (error) {
        if (error.code === 'ENOENT') return current;
        if (!(error instanceof SyntaxError) && error.code !== 'BALANCE_INVALID') throw error;
        // An unfinished external edit must not invalidate the last working match configuration.
      }
      seen = stamp;
    }
    return current;
  }

  function save(overrides, revision) {
    if (revision !== read().revision) throw balanceError('服务器配置已更新，请先重新载入。', 'BALANCE_CONFLICT');
    const next = snapshot(overrides);
    if (current.revision === next.revision) return current;
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      writeFileSync(temp, JSON.stringify({ version: 2, overrides: next.overrides }, null, 2) + '\n', { flag: 'wx' });
      renameSync(temp, file);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* not created or already renamed */ }
      throw error;
    }
    current = next;
    seen = undefined;
    return next;
  }
  return { read, save };
}

let activeFile;
let activeStore;
export function readBalanceOverrides() {
  const file = configuredFile();
  if (file !== activeFile) {
    activeStore = createBalanceStore({ overrideFile: file });
    activeFile = file;
  }
  return activeStore.read();
}
