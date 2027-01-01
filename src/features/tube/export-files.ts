import type { ExportFiles } from "@features/tube/video-export";

import { EXPORT_FILE_PREFIX, sweepExports } from "@features/tube/export-sweep";

const EXPORT_DIRECTORY = "tubey-exports";

type SyncAccess = {
  write: (data: Uint8Array<ArrayBuffer>, options?: { at?: number }) => number;
  flush: () => void;
  close: () => void;
};

type SyncFileHandle = FileSystemFileHandle & {
  createSyncAccessHandle: () => Promise<SyncAccess>;
};

type ListedDirectory = FileSystemDirectoryHandle & { keys: () => AsyncIterable<string> };

const releases = new Map<string, () => void>();

const lockName = (name: string) => `tubey-${name}`;

function hold(name: string): Promise<void> {
  return new Promise((held, failed) => {
    navigator.locks
      .request(
        lockName(name),
        () =>
          new Promise<void>((release) => {
            releases.set(name, release);
            held();
          }),
      )
      .catch(failed);
  });
}

function release(name: string) {
  releases.get(name)?.();
  releases.delete(name);
}

async function directory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(EXPORT_DIRECTORY, { create: true });
}

async function removeEntry(name: string): Promise<void> {
  await (await directory()).removeEntry(name);
}

export const exportFiles: ExportFiles = {
  create: async () => {
    const name = `${EXPORT_FILE_PREFIX}${crypto.randomUUID()}`;
    await hold(name);
    let access: SyncAccess | undefined;
    try {
      const folder = await directory();
      const handle = (await folder.getFileHandle(name, { create: true })) as SyncFileHandle;
      try {
        access = await handle.createSyncAccessHandle();
      } catch (error) {
        await folder.removeEntry(name).catch(() => undefined);
        throw error;
      }
    } catch (error) {
      release(name);
      throw error;
    }
    return {
      name,
      write: (data, position) => {
        if (access && access.write(data, { at: position }) !== data.byteLength)
          throw new Error("The temporary file could not be written");
      },
      close: () => {
        const open = access;
        access = undefined;
        try {
          open?.flush();
        } finally {
          open?.close();
        }
      },
    };
  },
  read: async (name, type) => {
    const handle = await (await directory()).getFileHandle(name);
    const file = await handle.getFile();
    return file.slice(0, file.size, type);
  },
  remove: async (name) => {
    try {
      await removeEntry(name);
    } finally {
      release(name);
    }
  },
};

export function sweepExportFiles(): Promise<void> {
  return sweepExports({
    names: async () => {
      const names: string[] = [];
      for await (const name of ((await directory()) as ListedDirectory).keys()) names.push(name);
      return names;
    },
    whenUnused: (name, task) =>
      navigator.locks.request(lockName(name), { ifAvailable: true }, async (lock) => {
        if (lock) await task();
      }),
    remove: removeEntry,
  });
}

export async function exportFileRemover(name: string): Promise<() => void> {
  const folder = await directory();
  return () => void folder.removeEntry(name).catch(() => undefined);
}
