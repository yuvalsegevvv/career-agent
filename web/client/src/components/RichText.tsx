/** Plain AI-written text where `backticks` become <code>. Everything is rendered as text (no HTML). */
export function RichText({ text }: { text: string }) {
  const parts = text.split('`');
  return <>{parts.map((p, i) => (i % 2 === 1 && i < parts.length - 1 ? <code key={i}>{p}</code> : p))}</>;
}
