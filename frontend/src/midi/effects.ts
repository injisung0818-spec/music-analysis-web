// Serializable project data only. Audio nodes belong to a Player, never a Track.
export const parameters = {
  eq: {
    low: ["저역", -12, 12, 0, "dB"],
    mid: ["중역", -12, 12, 0, "dB"],
    high: ["고역", -12, 12, 0, "dB"],
  },
  compressor: {
    threshold: ["임계값", -60, 0, -24, "dB"],
    ratio: ["비율", 1, 20, 4, ":1"],
    attack: ["어택", 1, 100, 10, "ms"],
    release: ["릴리스", 20, 1000, 250, "ms"],
  },
  reverb: {
    mix: ["잔향 비율", 0, 100, 20, "%"],
    tone: ["고역 차단", 500, 16000, 6000, "Hz"],
  },
} as const;

export type Effect = keyof typeof parameters;
export type Effects = {
  [K in Effect]: { enabled:boolean } & { -readonly [P in keyof typeof parameters[K]]: number }
};
export const effectNames = Object.keys(parameters) as Effect[];

export function readEffects(value?:Partial<Effects>):Effects {
  const result = {} as Effects;
  for (const name of effectNames) {
    const input:Record<string,unknown>|undefined = value?.[name];
    const values:Record<string,number> = {};
    for (const [key,[,min,max,initial]] of Object.entries(parameters[name])) {
      const n = input?.[key];
      values[key] = typeof n==="number" && Number.isFinite(n) ? Math.max(min,Math.min(max,n)) : initial;
    }
    Object.assign(result,{[name]:{enabled:input?.enabled===true,...values}});
  }
  return result;
}

export function resetEffect(value:Effects, name:Effect):Effects {
  return {...value,[name]:readEffects()[name]};
}
