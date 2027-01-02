import { createTimeMap } from '../time/timemap.js';

export function random(seed){return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)}
export function timing(p){return createTimeMap(p)}
