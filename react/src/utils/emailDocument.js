export function hasRemoteEmailImages(html) {
  if (!/(?:\b(?:src|background)\s*=\s*["']|url\(\s*["']?)\s*(?:https?:)?\/\//i.test(html)) return false;
  const template = document.createElement("template");
  template.innerHTML = html;
  return [...template.content.querySelectorAll("img[src], [background], [style], style")].some(element => {
    const remoteUrl = /^\s*(?:https?:)?\/\//i;
    const remoteStyle = /url\(\s*["']?\s*(?:https?:)?\/\//i;
    return remoteUrl.test(element.getAttribute("src")) ||
      remoteUrl.test(element.getAttribute("background")) ||
      remoteStyle.test(element.getAttribute("style")) ||
      (element.localName === "style" && remoteStyle.test(element.textContent));
  });
}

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
