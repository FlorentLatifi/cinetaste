import { useState } from "react";

/** "Song Kang-ho" is "SK": the first letters of the first and the last name. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? words[words.length - 1] : "";
  return ((words[0]?.[0] ?? "") + (last[0] ?? "")).toUpperCase();
}

/** Someone in the film. Without a photo, their initials: never a grey head. */
export function Portrait({ name, src }: { name: string; src: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="portrait">
      {src && !failed ? (
        // The name is written under it.
        <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      ) : (
        // Drawn by CSS from an attribute, so it is not read out.
        <span className="portrait-initials" aria-hidden="true" data-initials={initials(name)} />
      )}
    </span>
  );
}
