type Theme = "light" | "dark";

const storageKey = "theme";

function currentTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

function applyTheme(next: Theme) {
  document.documentElement.classList.toggle("dark", next === "dark");
  try {
    localStorage.setItem(storageKey, next);
  } catch {}
}

export function toggleTheme() {
  const next: Theme = currentTheme() === "light" ? "dark" : "light";
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reducedMotion || typeof document.startViewTransition !== "function") {
    applyTheme(next);
    return;
  }

  document.startViewTransition(() => applyTheme(next));
}
