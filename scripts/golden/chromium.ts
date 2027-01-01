import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type GlMode = "swiftshader" | "gpu";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };

type Message = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { message: string };
  sessionId?: string;
};

type Evaluation = {
  result: { value?: unknown };
  exceptionDetails?: { text: string; exception?: { description?: string } };
};

export type Page = {
  evaluate: <Result>(expression: string) => Promise<Result>;
  onLog: (listener: (line: string) => void) => void;
};

export type Browser = {
  version: string;
  open: (url: string) => Promise<Page>;
  close: () => Promise<void>;
};

const CHROMIUM = process.env["CHROMIUM"] ?? "/usr/bin/chromium";

const BASE_FLAGS = [
  "--headless=new",
  "--remote-debugging-port=0",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--force-color-profile=srgb",
  "--force-device-scale-factor=1",
  "--window-size=1280,900",
];

const GL_FLAGS: Record<GlMode, string[]> = {
  swiftshader: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  gpu: ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=gl"],
};

export function chromiumFlags(gl: GlMode): string[] {
  const extra = process.env["GOLDEN_CHROMIUM_FLAGS"]?.split(" ").filter(Boolean) ?? [];
  return [...BASE_FLAGS, ...(extra.length > 0 && gl === "gpu" ? extra : GL_FLAGS[gl])];
}

function endpoint(child: ReturnType<typeof spawn>): Promise<string> {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Chromium did not start:\n${output}`)), 30_000);
    child.stderr?.on("data", (chunk: Buffer) => {
      output += chunk.toString();
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(output);
      if (!match?.[1]) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited with code ${code}:\n${output}`));
    });
  });
}

function connect(url: string) {
  const socket = new WebSocket(url);
  const pending = new Map<number, Pending>();
  const listeners = new Set<(message: Message) => void>();
  let next = 0;
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as Message;
    const waiting = message.id === undefined ? undefined : pending.get(message.id);
    if (waiting && message.id !== undefined) {
      pending.delete(message.id);
      if (message.error) waiting.reject(new Error(message.error.message));
      else waiting.resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  });
  socket.addEventListener("close", () => {
    for (const waiting of pending.values()) waiting.reject(new Error("Chromium disconnected"));
    pending.clear();
  });
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error("The DevTools socket failed")));
  });
  const send = async <Result>(method: string, params: object = {}, sessionId?: string) => {
    await opened;
    next += 1;
    const id = next;
    const reply = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
    socket.send(JSON.stringify({ id, method, params, sessionId }));
    return (await reply) as Result;
  };
  return { send, listeners, close: () => socket.close() };
}

function logLine(message: Message): string | undefined {
  const params = message.params ?? {};
  if (message.method === "Runtime.consoleAPICalled") {
    const args = (params["args"] ?? []) as { value?: unknown; description?: string }[];
    return args
      .map((arg) =>
        typeof arg.value === "string" ? arg.value : (arg.description ?? JSON.stringify(arg.value)),
      )
      .join(" ");
  }
  if (message.method === "Runtime.exceptionThrown") {
    const details = params["exceptionDetails"] as Evaluation["exceptionDetails"];
    return `uncaught: ${details?.exception?.description ?? details?.text ?? "unknown"}`;
  }
  if (message.method === "Log.entryAdded") {
    const entry = params["entry"] as { level: string; text: string; url?: string };
    return `${entry.level}: ${entry.text} ${entry.url ?? ""}`;
  }
  return undefined;
}

export async function launchChromium(gl: GlMode): Promise<Browser> {
  const profile = await mkdtemp(join(tmpdir(), "tubey-golden-"));
  const child = spawn(CHROMIUM, [...chromiumFlags(gl), `--user-data-dir=${profile}`], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, XDG_CONFIG_HOME: profile, CHROMIUM_USER_FLAGS: "" },
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  const client = connect(await endpoint(child));
  const { product } = await client.send<{ product: string }>("Browser.getVersion");

  const open = async (url: string): Promise<Page> => {
    const { targetId } = await client.send<{ targetId: string }>("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await client.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const logs = new Set<(line: string) => void>();
    client.listeners.add((message) => {
      if (message.sessionId !== sessionId) return;
      const line = logLine(message);
      if (line !== undefined) for (const listener of logs) listener(line);
    });
    await client.send("Runtime.enable", {}, sessionId);
    await client.send("Log.enable", {}, sessionId);
    await client.send("Page.enable", {}, sessionId);
    await client.send("Page.navigate", { url }, sessionId);
    return {
      onLog: (listener) => void logs.add(listener),
      evaluate: async <Result>(expression: string) => {
        const reply = await client.send<Evaluation>(
          "Runtime.evaluate",
          { expression, awaitPromise: true, returnByValue: true },
          sessionId,
        );
        if (reply.exceptionDetails) {
          const { exception, text } = reply.exceptionDetails;
          throw new Error(exception?.description ?? text);
        }
        return reply.result.value as Result;
      },
    };
  };

  const close = async () => {
    await client.send("Browser.close").catch(() => undefined);
    client.close();
    const killer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(killer);
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };

  return { version: product, open, close };
}
