import { ModeToggle } from "@components/mode-toggle";
import { TubeWorkbench } from "@features/tube/tube";

export function App() {
  return (
    <main
      data-slot="tube"
      className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 md:px-8 md:py-12"
    >
      <header className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-wider uppercase">tubey</h1>
          <ModeToggle />
        </div>
        <p className="text-sm text-muted-foreground">
          Gives an image a custom post-processing effect and saves the result.
        </p>
      </header>
      <div className="flex flex-col gap-6">
        <TubeWorkbench />
      </div>
    </main>
  );
}
