import type { ExportFiles } from "@features/tube/video-export";

export const EXPORT_DIRECTORY = "tubey-exports";

type SyncAccess = {
  write: (data: Uint8Array<ArrayBuffer>, options?: { at?: number }) => number;
  flush: () => void;
  close: () => void;
};

type SyncFileHandle = FileSystemFileHandle & {
  createSyncAccessHandle: () => Promise<SyncAccess>;
};

async function directory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(EXPORT_DIRECTORY, { create: true });
}

export const exportFiles: ExportFiles = {
  create: async () => {
    const name = `export-${crypto.randomUUID()}`;
    const folder = await directory();
    const handle = (await folder.getFileHandle(name, { create: true })) as SyncFileHandle;
    let access: SyncAccess | undefined;
    try {
      access = await handle.createSyncAccessHandle();
    } catch (error) {
      await folder.removeEntry(name).catch(() => undefined);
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
  file: async (name, type) => {
    const file = await (await (await directory()).getFileHandle(name)).getFile();
    return file.slice(0, file.size, type);
  },
  remove: async (name) => (await directory()).removeEntry(name),
};
