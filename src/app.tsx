import { ModeToggle } from "@components/mode-toggle";
import {
  Tube,
  TubeContent,
  TubeDescription,
  TubeHeader,
  TubeTitle,
  TubeWorkbench,
} from "@features/tube/tube";

export function App() {
  return (
    <Tube>
      <TubeHeader>
        <div className="flex items-center justify-between gap-4">
          <TubeTitle>tubey</TubeTitle>
          <ModeToggle />
        </div>
        <TubeDescription>
          Gives an image a custom post-processing effect and saves the result.
        </TubeDescription>
      </TubeHeader>
      <TubeContent>
        <TubeWorkbench />
      </TubeContent>
    </Tube>
  );
}
