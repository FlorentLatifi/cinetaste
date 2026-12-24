import { Link } from "react-router-dom";

/**
 * The mark is a film frame with its subtitle: what the product does, drawn.
 * Two strokes of unequal length read as a line of text even at 16 px.
 */
export function BrandMark({ className = "brand-mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 24" aria-hidden="true" focusable="false">
      <rect className="brand-mark-frame" x="1" y="1" width="30" height="22" rx="1.5" />
      <path className="brand-mark-line" d="M8 14.5h16M11 18.5h10" />
    </svg>
  );
}

export function Brand() {
  return (
    // No aria-label: the visible text is the name. A label that differs from it
    // fails WCAG 2.5.3 (label in name) for people who navigate by voice.
    <Link to="/" className="brand">
      <BrandMark />
      <span className="brand-name">CineTaste</span>
    </Link>
  );
}
