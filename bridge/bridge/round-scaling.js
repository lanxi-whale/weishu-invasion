import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DUEL_ROUNDS } from './duel.js';

const DEFAULT_FILE = new URL('../data/round_scaling.json', import.meta.url);
const LOCAL_FILE = new URL('../data/round_scaling.local.json', import.meta.url);
const KEYS = { maxHp: '生命', atk: '攻击', def: '防御' };
const MAX_FACTOR = 1000;

function invalid(message) {
  return Object.assign(new Error(message), { code: 'ROUND_SCALING_INVALID' });
}

function snapshot(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== DUEL_ROUNDS) {
    throw invalid(`请填写第 1 至 ${DUEL_ROUNDS} 回合的所有倍率。`);
  }
  const curve = {};
  for (let round = 1; round <= DUEL_ROUNDS; round++) {
    const row = input[round];
    if (!row || typeof row !== 'object' || Object.keys(row).length !== Object.keys(KEYS).length) {
      throw invalid(`第 ${round} 回合需要填写生命、攻击和防御倍率。`);
    }
    curve[round] = Object.freeze(Object.fromEntries(Object.entries(KEYS).map(([key, label]) => {
      const value = row[key];
      if (!Number.isFinite(value) || (key === 'maxHp' ? value <= 0 : value < 0) || value > MAX_FACTOR) {
        throw invalid(`第 ${round} 回合的${label}倍率应${key === 'maxHp' ? '大于' : '不小于'} 0，且不超过 ${MAX_FACTOR}。`);
      }
      return [key, value === 0 ? 0 : value];
    })));
  }
  const revision = createHash('sha256').update(JSON.stringify(curve)).digest('hex');
  return Object.freeze({ rounds: DUEL_ROUNDS, curve: Object.freeze(curve), revision });
}

export function createRoundScalingStore({ overrideFile = process.env.SP_ROUND_SCALING_OVERRIDE || fileURLToPath(LOCAL_FILE) } = {}) {
  const file = resolve(overrideFile);
  const base = snapshot(JSON.parse(readFileSync(DEFAULT_FILE, 'utf8')).curve);
  let current = base;
  let seen;

  function read() {
    const stat = statSync(file, { bigint: true, throwIfNoEntry: false });
    if (!stat) {
      seen = undefined;
      current = base;
      return current;
    }
    const stamp = `${stat.ino}/${stat.mtimeNs}/${stat.ctimeNs}/${stat.size}`;
    if (stamp !== seen) {
      try {
        const next = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        current = snapshot(next?.curve);
      } catch (error) {
        if (error.code === 'ENOENT') return current; // an external editor replaced it mid-read
        if (!(error instanceof SyntaxError) && error.code !== 'ROUND_SCALING_INVALID') throw error;
        // Keep the last valid curve while an external edit is incomplete.
      }
      seen = stamp;
    }
    return current;
  }

  function save(curve, revision) {
    const next = snapshot(curve);
    if (revision !== read().revision) {
      throw Object.assign(new Error('配置已更新，请重新载入后再保存。'), { code: 'ROUND_SCALING_CONFLICT' });
    }
    if (next.revision === current.revision) return current;
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      const content = JSON.stringify({ rounds: next.rounds, curve: next.curve }, null, 2);
      writeFileSync(temp, content + '\n', { flag: 'wx' });
      renameSync(temp, file);
    } catch (error) {
      try { unlinkSync(temp); } catch { /* already removed */ }
      throw error;
    }
    seen = undefined;
    current = next;
    return current;
  }

  return { read, save };
}

let store;
export function invasionRoundScaling() {
  store ??= createRoundScalingStore();
  return store.read();
}
