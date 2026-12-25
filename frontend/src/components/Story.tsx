import { useEffect, useRef, useState } from "react";

/** What it's about: a few lines, and the rest for whoever wants it. */
export function Story({ name, text }: { name: string; text: string }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const paragraph = useRef<HTMLParagraphElement>(null);

  // How much fits depends on the screen, so the button is offered only where
  // there really is more to read.
  useEffect(() => {
    const element = paragraph.current;
    if (!element || open) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, text]);

  return (
    <div className={open ? "stage-story is-open" : "stage-story"}>
      <p ref={paragraph}>{text}</p>
      {(cut || open) && (
        <button
          type="button"
          className="text-button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "Less" : "More"}
          <span className="sr-only"> about {name}</span>
        </button>
      )}
    </div>
  );
}
