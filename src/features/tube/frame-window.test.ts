import { frameWindow } from "@features/tube/frame-window";
import { describe, expect, it } from "vite-plus/test";

type Treated = { name: string; close: () => void };

const FRAME_SECONDS = 0.04;

function windowOf(limit: number) {
  const closed: string[] = [];
  const untreated = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();
  const window = frameWindow<Treated>(limit);
  const added: number[] = [];
  const add = (index: number) => {
    const frame = new Promise<Treated>((resolve, reject) => {
      untreated.set(index, {
        resolve: () => resolve({ name: String(index), close: () => closed.push(String(index)) }),
        reject,
      });
    });
    return window.add(index * FRAME_SECONDS, frame).then(() => {
      added.push(index);
    });
  };
  const treat = (...indexes: number[]) => {
    for (const index of indexes) untreated.get(index)?.resolve();
  };
  const fail = (index: number, message: string) => untreated.get(index)?.reject(new Error(message));
  const take = async (index: number) => (await window.take(index * FRAME_SECONDS)).name;
  return { window, add, added, treat, fail, take, closed };
}

const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
};

describe("frameWindow", () => {
  it("hands Frames on in the order they were read, whatever order they are treated in", async () => {
    const { add, treat, take } = windowOf(4);
    void add(0);
    void add(1);
    void add(2);

    treat(2, 1, 0);

    expect([await take(0), await take(1), await take(2)]).toEqual(["0", "1", "2"]);
  });

  it("lets reading run ahead only as far as its limit", async () => {
    const { add, added, treat, take, window } = windowOf(2);

    void add(0);
    void add(1);
    await settle();
    expect(added).toEqual([0]);
    expect(window.size()).toBe(2);

    treat(0);
    await take(0);
    await settle();
    expect(added).toEqual([0, 1]);
  });

  it("never holds more Frames than its limit over a long Video", async () => {
    const { add, treat, take, window } = windowOf(3);
    let most = 0;
    const reading = (async () => {
      for (let index = 0; index < 50; index += 1) {
        await add(index);
        most = Math.max(most, window.size());
      }
      window.end();
    })();
    const taken: string[] = [];

    for (let index = 0; index < 50; index += 1) {
      await settle();
      most = Math.max(most, window.size());
      treat(index);
      taken.push(await take(index));
    }
    await reading;

    expect(most).toBe(3);
    expect(taken).toEqual(Array.from({ length: 50 }, (_, index) => String(index)));
    expect(() => window.finish()).not.toThrow();
  });

  it("waits for a Frame that has not been read yet", async () => {
    const { add, treat, take } = windowOf(2);

    const taking = take(0);
    await settle();
    void add(0);
    treat(0);

    expect(await taking).toBe("0");
  });

  it("hands on every Frame of a full window after the Video has ended", async () => {
    const { add, treat, take, window } = windowOf(3);
    void add(0);
    void add(1);
    void add(2);
    window.end();

    treat(0, 1, 2);

    expect([await take(0), await take(1), await take(2)]).toEqual(["0", "1", "2"]);
    expect(() => window.finish()).not.toThrow();
  });

  it("hands on the Frames of a partly full window after the Video has ended", async () => {
    const { add, treat, take, window } = windowOf(4);
    void add(0);
    void add(1);
    window.end();

    treat(1, 0);

    expect([await take(0), await take(1)]).toEqual(["0", "1"]);
    expect(window.size()).toBe(0);
  });

  it("has nothing to hand on when the Video ends with no Frames", async () => {
    const { take, window } = windowOf(3);
    window.end();

    expect(() => window.finish()).not.toThrow();
    await expect(take(0)).rejects.toThrow("The video ended before one of its frames");
  });

  it("refuses a Frame asked for after the last one", async () => {
    const { add, treat, take, window } = windowOf(3);
    void add(0);
    treat(0);
    const beyond = take(0).then(() => take(1));

    window.end();

    await expect(beyond).rejects.toThrow("The video ended before one of its frames");
  });

  it("will not finish while Frames are still waiting", () => {
    const { add, window } = windowOf(3);
    void add(0);
    window.end();

    expect(() => window.finish()).toThrow("The video ended with frames still waiting");
  });

  it("fails when a Frame fails after the Video has ended, and closes the rest once discarded", async () => {
    const { add, treat, fail, take, window, closed } = windowOf(3);
    void add(0);
    void add(1);
    void add(2);
    window.end();
    treat(0);
    await take(0);

    fail(1, "A render worker failed");

    await expect(take(1)).rejects.toThrow("A render worker failed");
    window.discard();
    treat(2);
    await settle();
    expect(closed).toEqual(["2"]);
    expect(window.size()).toBe(0);
  });

  it("closes the waiting Frames when discarded after the Video has ended", async () => {
    const { add, treat, take, window, closed } = windowOf(3);
    void add(0);
    void add(1);
    void add(2);
    window.end();
    treat(0, 1);
    await take(0);

    window.discard();
    treat(2);
    await settle();

    expect(closed).toEqual(["1", "2"]);
    await expect(take(1)).rejects.toThrow("The export has stopped");
  });

  it("stops a take that is waiting when discarded", async () => {
    const { take, window } = windowOf(2);

    const taking = take(0);
    window.discard();

    await expect(taking).rejects.toThrow("The export has stopped");
  });

  it("lets reading go when discarded while full, and closes what is read afterwards", async () => {
    const { add, added, treat, window, closed } = windowOf(1);
    const first = add(0);
    await settle();
    expect(added).toEqual([]);

    window.discard();
    await first;
    await add(1);
    treat(0, 1);
    await settle();

    expect(closed).toEqual(["0", "1"]);
    expect(window.size()).toBe(0);
  });

  it("fails a take with the failure that stopped the reading", async () => {
    const { add, treat, take, window } = windowOf(3);
    void add(0);
    treat(0);

    window.fail(new Error("The frame could not be decoded"));

    expect(await take(0)).toBe("0");
    await expect(take(1)).rejects.toThrow("The frame could not be decoded");
  });

  it("refuses a Frame from a different moment than the one asked for", async () => {
    const { add, treat, window, closed } = windowOf(3);
    void add(0);
    treat(0);

    await expect(window.take(FRAME_SECONDS)).rejects.toThrow("The video's frames came out of step");
    window.discard();
    await settle();
    expect(closed).toEqual(["0"]);
  });

  it("ignores a Frame that fails while nothing waits on it", async () => {
    const { add, fail, window } = windowOf(3);
    void add(0);

    fail(0, "stopped");
    window.discard();
    await settle();

    expect(window.size()).toBe(0);
  });
});
