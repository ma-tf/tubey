import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite-plus";

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite-plus";

export type Upload = {
  id: string;
  kind: "rgba" | "png" | "bytes";
  width: number;
  height: number;
  bytes: Buffer;
};

const ROOT = join(import.meta.dirname, "../..");
const POINTER = "version https://git-lfs.github.com/spec/v1";

export function assetBytes(path: string): Buffer {
  const file = join(ROOT, path);
  const bytes = readFileSync(file);
  if (bytes.length > 1024 || !bytes.toString("utf8", 0, POINTER.length).startsWith(POINTER))
    return bytes;
  const oid = /oid sha256:([0-9a-f]{64})/.exec(bytes.toString())?.[1] ?? "";
  const object = join(ROOT, ".git/lfs/objects", oid.slice(0, 2), oid.slice(2, 4), oid);
  if (!existsSync(object))
    throw new Error(
      `${path} is a Git LFS pointer and its object is not in .git/lfs. Run "git lfs fetch" first.`,
    );
  return readFileSync(object);
}

function body(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function respond(response: ServerResponse, status: number, text: string) {
  response.statusCode = status;
  response.setHeader("content-type", "text/plain");
  response.end(text);
}

function harnessPlugin(onUpload: (upload: Upload) => Promise<void> | void): Plugin {
  return {
    name: "golden-harness",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (request.method === "POST" && url.pathname === "/__golden/upload") {
          const query = url.searchParams;
          void body(request)
            .then((bytes) =>
              onUpload({
                id: query.get("id") ?? "",
                kind: query.get("kind") as Upload["kind"],
                width: Number(query.get("width")),
                height: Number(query.get("height")),
                bytes,
              }),
            )
            .then(
              () => respond(response, 200, "ok"),
              (error: unknown) => respond(response, 500, String(error)),
            );
          return;
        }
        if (url.pathname.endsWith(".avif") && !url.searchParams.has("import")) {
          try {
            const bytes = assetBytes(decodeURIComponent(url.pathname));
            response.statusCode = 200;
            response.setHeader("content-type", "image/avif");
            response.setHeader("access-control-allow-origin", "*");
            response.end(bytes);
          } catch (error) {
            respond(response, 500, String(error));
          }
          return;
        }
        next();
      });
    },
  };
}

export async function startServer(onUpload: (upload: Upload) => Promise<void> | void) {
  const server = await createServer({
    root: ROOT,
    configFile: join(ROOT, "vite.config.ts"),
    cacheDir: join(ROOT, "node_modules/.vite-golden"),
    logLevel: "warn",
    clearScreen: false,
    plugins: [harnessPlugin(onUpload)],
    optimizeDeps: { noDiscovery: true, entries: [] },
    server: { host: "127.0.0.1", port: 0, strictPort: false, hmr: false, watch: null },
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("The harness server has no port");
  return {
    url: `http://127.0.0.1:${address.port}/scripts/golden/harness.html`,
    close: () => server.close(),
  };
}
