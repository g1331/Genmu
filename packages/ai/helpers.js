// Pure zero-DOM, zero-Node AI score helpers shared by browser GenmuRuntime and Node CLI/MCP.

const NOTE_NAMES_ASCII = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_SEMITONES = {
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3,
  e: 4, f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8,
  a: 9, 'a#': 10, bb: 10, b: 11,
};

export function midiToNoteName(midi) {
  if (!Number.isFinite(midi)) return '';
  const m = Math.round(midi);
  const pc = ((m % 12) + 12) % 12;
  const oct = Math.floor(m / 12) - 1;
  return NOTE_NAMES_ASCII[pc] + oct;
}

export function noteNameToMidi(name) {
  if (typeof name !== 'string') return null;
  const cleaned = name.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  const m = cleaned.match(/^([a-gA-G][#b]?)(-?\d)$/);
  if (!m) return null;
  const semi = NOTE_SEMITONES[m[1].toLowerCase()];
  if (semi == null) return null;
  const oct = Number(m[2]);
  return (oct + 1) * 12 + semi;
}

export function toHostPlain(value) {
  if (value === undefined || value === null) return value;
  return JSON.parse(JSON.stringify(value));
}

export function toHostProject(p) {
  const plain = toHostPlain(p);
  if (plain && typeof plain === 'object' && Array.isArray(plain.tracks) && plain.tracks.length) {
    const idx = Number.isInteger(plain.activeTrack)
      ? Math.max(0, Math.min(plain.tracks.length - 1, plain.activeTrack))
      : 0;
    const active = plain.tracks[idx];
    if (active) {
      if (Array.isArray(active.bars)) plain.bars = active.bars;
      if (Array.isArray(active.tuning)) plain.tuning = active.tuning;
    }
  }
  return plain;
}

export function makeBarSummary(inspectRhythm) {
  return function barSummary(b) {
    const r = inspectRhythm(b);
    const missing = r.missing || 0;
    const over = r.over || 0;
    const collisions = r.collisions || [];
    const empty = r.beats.length === 0;
    let status = 'ok';
    let deltaTicks = 0;
    if (over > 1) {
      status = 'overflow';
      deltaTicks = Math.round(over);
    } else if (missing > 1) {
      status = empty ? 'empty' : 'underflow';
      deltaTicks = -Math.round(missing);
    } else if (collisions.length > 0) {
      status = 'collision';
      deltaTicks = 0;
    }
    return {
      ...r,
      empty,
      ok: status === 'ok',
      status,
      deltaTicks,
    };
  };
}

function normalizeTuningKey(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/[\s_-]+/g, '');
}

const TUNING_ALIASES = {
  standard: 'Standard',
  std: 'Standard',
  eadgbe: 'Standard',
  '标准调弦': 'Standard',
  '标准': 'Standard',
  dropd: 'Drop D',
  dadgbe: 'Drop D',
  'dropc#': 'Drop C♯',
  dropdb: 'Drop C♯',
  dropc: 'Drop C',
  dadgad: 'DADGAD',
  opend: 'Open D',
  'dadf#ad': 'Open D',
  openg: 'Open G',
  dgdgbd: 'Open G',
  cgdgad: 'C G D G A D',
  halfstepdown: 'Half-Step Down',
  eb: 'Half-Step Down',
  ebstandard: 'Half-Step Down',
  '降半音': 'Half-Step Down',
};

export function resolveTuning(input, core) {
  if (!core) throw new Error('resolveTuning requires a Genmu core instance.');
  if (input == null) return [...core.std];
  if (Array.isArray(input)) {
    if (input.length !== 6) {
      throw new Error('Invalid tuning array: expected 6 MIDI integers (high E to low E).');
    }
    const arr = input.map(v => Number(v));
    if (!arr.every(n => Number.isInteger(n) && n >= 15 && n <= 95)) {
      throw new Error('Invalid tuning array: all 6 MIDI values must be integers in 15..95.');
    }
    return arr;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (Object.prototype.hasOwnProperty.call(core.TUNINGS, trimmed)) {
      return [...core.TUNINGS[trimmed]];
    }
    const norm = normalizeTuningKey(trimmed);
    if (Object.hasOwn(TUNING_ALIASES, norm) && Object.hasOwn(core.TUNINGS, TUNING_ALIASES[norm])) {
      return [...core.TUNINGS[TUNING_ALIASES[norm]]];
    }
    for (const [name, arr] of Object.entries(core.TUNINGS)) {
      if (normalizeTuningKey(name) === norm) return [...arr];
    }
    const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
    if (tokens.length === 6) {
      const parsed = tokens.map(noteNameToMidi);
      if (parsed.every(n => n != null && n >= 15 && n <= 95)) {
        return parsed[0] < parsed[5] ? parsed.reverse() : parsed;
      }
    }
    throw new Error(`Unknown tuning preset or format: "${input}".`);
  }
  throw new Error('Tuning must be a 6-element MIDI array or preset name string.');
}

export function resolveCapoSpec(capo, capos, core) {
  if (!core) throw new Error('resolveCapoSpec requires a Genmu core instance.');
  const resolvePresetId = val => {
    if (typeof val !== 'string') return null;
    const key = val.trim().toLowerCase();
    const preset = (core.CAPO_PRESETS || []).find(
      p => p.id.toLowerCase() === key || p.name.toLowerCase() === key || (p.enName || '').toLowerCase() === key
    );
    return preset ? [...preset.capos] : null;
  };

  let raw = capos !== undefined ? capos : capo;
  if (raw === undefined || raw === null) {
    return { capo: 0, capos: undefined };
  }
  if (typeof raw === 'string') {
    const presetArr = resolvePresetId(raw);
    if (!presetArr) throw new Error(`Unknown capo preset: "${raw}".`);
    raw = presetArr;
  }
  if (Array.isArray(raw)) {
    if (raw.length !== 6 || !raw.every(v => Number.isInteger(v) && v >= 0 && v <= 14)) {
      throw new Error('Invalid capos array: expected 6 integers in 0..14.');
    }
    if (core.isUniformCapo(raw)) return { capo: raw[0], capos: undefined };
    return { capo: 0, capos: [...raw] };
  }
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0 || raw > 14) {
      throw new Error('Invalid capo value: expected integer in 0..14.');
    }
    return { capo: raw, capos: undefined };
  }
  throw new Error('Invalid capo specification.');
}
