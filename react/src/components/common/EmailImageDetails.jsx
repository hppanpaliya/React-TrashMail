export default function EmailImageDetails({ details, remoteBlocked }) {
  const { inline = 0, unresolved = 0 } = details ?? {};
  if (!remoteBlocked && !inline && !unresolved) return null;

  return (
    <details className="mb-2 rounded-lg border border-hairline px-3 py-2 text-sm text-muted">
      <summary className="cursor-pointer rounded focus-ring">Image details</summary>
      <ul className="mt-2 grid gap-1">
        {remoteBlocked && <li>Remote images are blocked for privacy.</li>}
        {unresolved > 0 && <li>{unresolved} CID image {unresolved === 1 ? "reference could" : "references could"} not be resolved.</li>}
        {inline > 0 && <li>{inline} embedded {inline === 1 ? "image is" : "images are"} available.</li>}
      </ul>
    </details>
  );
}
