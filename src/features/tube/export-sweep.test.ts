import type { SweepStore } from "@features/tube/export-sweep";

import { sweepExports } from "@features/tube/export-sweep";
import { describe, expect, it } from "vite-plus/test";

function store(names: string[], held: string[] = []) {
  const left = new Set(names);
  const sweeping: SweepStore = {
    names: async () => [...left],
    whenUnused: async (name, task) => {
      if (!held.includes(name)) await task();
    },
    remove: async (name) => {
      left.delete(name);
    },
  };
  return { sweeping, left };
}

describe("sweepExports", () => {
  it("removes every leftover temporary file", async () => {
    const { sweeping, left } = store(["export-a", "export-b"]);

    await sweepExports(sweeping);

    expect([...left]).toEqual([]);
  });

  it("leaves a file that another tab is still using", async () => {
    const { sweeping, left } = store(["export-a", "export-b", "export-c"], ["export-b"]);

    await sweepExports(sweeping);

    expect([...left]).toEqual(["export-b"]);
  });

  it("leaves anything that is not a temporary Export file", async () => {
    const { sweeping, left } = store(["notes", "export-a"]);

    await sweepExports(sweeping);

    expect([...left]).toEqual(["notes"]);
  });

  it("carries on when one file cannot be removed", async () => {
    const { sweeping, left } = store(["export-a", "export-b"]);
    const remove = sweeping.remove;
    sweeping.remove = async (name) => {
      if (name === "export-a") throw new Error("The file is busy");
      await remove(name);
    };

    await sweepExports(sweeping);

    expect([...left]).toEqual(["export-a"]);
  });

  it("does nothing when the files cannot be listed", async () => {
    const { sweeping } = store([]);
    sweeping.names = async () => {
      throw new Error("No storage here");
    };

    await expect(sweepExports(sweeping)).resolves.toBeUndefined();
  });
});
