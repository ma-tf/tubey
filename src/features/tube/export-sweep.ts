export const EXPORT_FILE_PREFIX = "export-";

export type SweepStore = {
  names: () => Promise<string[]>;
  whenUnused: (name: string, task: () => Promise<void>) => Promise<void>;
  remove: (name: string) => Promise<void>;
};

export async function sweepExports(store: SweepStore): Promise<void> {
  const names = await store.names().catch(() => []);
  for (const name of names) {
    if (!name.startsWith(EXPORT_FILE_PREFIX)) continue;
    await store.whenUnused(name, () => store.remove(name)).catch(() => undefined);
  }
}
