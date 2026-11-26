import { Button } from "@components/ui/button";
import { MoonIcon, SunIcon } from "@phosphor-icons/react";

import { toggleTheme } from "@/theme";

export function ModeToggle() {
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleTheme}
      aria-label="Toggle theme"
      title="Toggle theme"
    >
      <SunIcon weight="bold" className="dark:hidden" />
      <MoonIcon weight="bold" className="hidden dark:block" />
    </Button>
  );
}
