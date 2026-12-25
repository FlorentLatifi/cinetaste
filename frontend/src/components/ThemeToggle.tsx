import { useColorScheme } from "../features/theme/colorScheme";

/** In every footer, next to the contrast: neither needs an account. */
export function ThemeToggle() {
  const { isLight, setPreference } = useColorScheme();

  return (
    <button
      type="button"
      className="text-button"
      onClick={() => setPreference(isLight ? "dark" : "light")}
      aria-pressed={isLight}
    >
      Light theme
    </button>
  );
}
