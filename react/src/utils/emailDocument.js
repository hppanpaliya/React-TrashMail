export function createEmailDocument(html, loadRemote = false) {
  const imageSources = loadRemote ? "data: https: http:" : "data:";
  return `<!doctype html>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imageSources}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="referrer" content="no-referrer">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      body { margin: 0; overflow-wrap: anywhere; }
      table { max-width: 100vw; }
      img { max-width: 100%; object-fit: contain; }
      ${loadRemote ? "" : 'img:is([src^="https:" i], [src^="http:" i]):is(:not([alt]), [alt=""]) { visibility: hidden; }'}
    </style>
    ${html}`;
}
