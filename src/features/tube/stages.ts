export const STAGES = [
  { id: "grain", label: "Film grain" },
  { id: "tone", label: "Punchy contrast" },
  { id: "tilt", label: "Tilt" },
  { id: "glow", label: "Glow" },
  { id: "glass", label: "Glass reflections" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];

export type Stages = Readonly<Record<StageId, boolean>>;

export const ALL_STAGES: Stages = { grain: true, tone: true, tilt: true, glow: true, glass: true };

const STORAGE_KEY = "stages";

export function parseStages(stored: string | null): Stages {
  if (stored === null) return ALL_STAGES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return ALL_STAGES;
  }
  if (typeof parsed !== "object" || parsed === null) return ALL_STAGES;
  const known = parsed as Partial<Record<StageId, unknown>>;
  return {
    grain: known.grain !== false,
    tone: known.tone !== false,
    tilt: known.tilt !== false,
    glow: known.glow !== false,
    glass: known.glass !== false,
  };
}

export function readStages(): Stages {
  try {
    return parseStages(localStorage.getItem(STORAGE_KEY));
  } catch {
    return ALL_STAGES;
  }
}

export function writeStages(stages: Stages) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stages));
  } catch {}
}

export function stagesKey(stages: Stages): string {
  return STAGES.map(({ id }) => (stages[id] ? "1" : "0")).join("");
}

export function withoutStages(off: readonly StageId[]): Stages {
  return { ...ALL_STAGES, ...Object.fromEntries(off.map((id) => [id, false])) };
}
