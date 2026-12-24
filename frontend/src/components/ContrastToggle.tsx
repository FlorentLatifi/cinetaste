import { useContrast } from "../features/theme/contrast";

/** In every footer, so it can be reached before signing in. */
export function ContrastToggle() {
  const { isHigh, toggle } = useContrast();

  return (
    <button type="button" className="text-button" onClick={toggle} aria-pressed={isHigh}>
      High contrast
    </button>
  );
}
