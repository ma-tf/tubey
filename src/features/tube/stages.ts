export const SWITCHABLE_STAGES = [
  { id: "grain", label: "Film grain" },
  { id: "tone", label: "Punchy contrast" },
  { id: "tilt", label: "Tilt" },
  { id: "glow", label: "Glow" },
  { id: "glass", label: "Glass reflections" },
] as const;

export type SwitchableStage = (typeof SWITCHABLE_STAGES)[number]["id"];

export type Stages = Readonly<Record<SwitchableStage, boolean>>;

function stagesWhere(isOn: (id: SwitchableStage) => boolean): Stages {
  return Object.fromEntries(SWITCHABLE_STAGES.map(({ id }) => [id, isOn(id)])) as Stages;
}

export const ALL_STAGES: Stages = stagesWhere(() => true);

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
  const known = parsed as Partial<Record<SwitchableStage, unknown>>;
  return stagesWhere((id) => known[id] !== false);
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

function switchesKey(switches: readonly boolean[]): string {
  return switches.map((on) => (on ? "1" : "0")).join("");
}

export function stagesKey(stages: Stages): string {
  return switchesKey(SWITCHABLE_STAGES.map(({ id }) => stages[id]));
}

export function triadPaintKey({ tone, tilt, glow }: Stages): string {
  return switchesKey([tone, tilt, glow]);
}
