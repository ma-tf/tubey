type Closable = { close: () => void };

type Ahead<Frame> = { time: number; frame: Promise<Frame> };

export function frameWindow<Frame extends Closable>(limit: number) {
  const ahead: Ahead<Frame>[] = [];
  const waiting: (() => void)[] = [];
  let ended = false;
  let failure: { error: unknown } | undefined;
  let discarded = false;

  const wake = () => {
    for (const resume of waiting.splice(0)) resume();
  };
  const moved = () => new Promise<void>((resume) => waiting.push(resume));
  const closeWhenTreated = (frame: Promise<Frame>) =>
    frame.then(
      (treated) => treated.close(),
      () => undefined,
    );

  return {
    add: async (time: number, frame: Promise<Frame>): Promise<void> => {
      if (discarded) return void closeWhenTreated(frame);
      frame.catch(() => undefined);
      ahead.push({ time, frame });
      wake();
      while (!discarded && ahead.length >= limit) await moved();
    },
    end: () => {
      ended = true;
      wake();
    },
    fail: (error: unknown) => {
      failure ??= { error };
      wake();
    },
    take: async (time: number): Promise<Frame> => {
      while (ahead.length === 0) {
        if (discarded) throw new Error("The export has stopped");
        if (failure) throw failure.error;
        if (ended) throw new Error("The video ended before one of its frames");
        await moved();
      }
      if (ahead[0]?.time !== time) throw new Error("The video's frames came out of step");
      const [next] = ahead.splice(0, 1);
      wake();
      if (!next) throw new Error("The video's frames came out of step");
      return next.frame;
    },
    finish: () => {
      if (ahead.length > 0) throw new Error("The video ended with frames still waiting");
    },
    size: () => ahead.length,
    discard: () => {
      discarded = true;
      for (const { frame } of ahead.splice(0)) void closeWhenTreated(frame);
      wake();
    },
  };
}
