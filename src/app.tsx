import { ModeToggle } from "@components/mode-toggle";
import {
  Crt,
  CrtContent,
  CrtDescription,
  CrtHeader,
  CrtTitle,
  CrtWorkbench,
} from "@features/crt/crt";

export function App() {
  return (
    <Crt>
      <CrtHeader>
        <div className="flex items-center justify-between gap-4">
          <CrtTitle>tubey</CrtTitle>
          <ModeToggle />
        </div>
        <CrtDescription>
          Shows an image through a cathode-ray screen, as broadcast phosphor dots on tilted glass,
          and saves the result as a PNG.
        </CrtDescription>
      </CrtHeader>
      <CrtContent>
        <CrtWorkbench />
      </CrtContent>
    </Crt>
  );
}
