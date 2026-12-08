/** One-letter member avatar, decorative only. */

export function Avatar({ name }: { name: string }) {
  return (
    <span className="avatar" aria-hidden>
      {Array.from(name)[0]}
    </span>
  );
}
