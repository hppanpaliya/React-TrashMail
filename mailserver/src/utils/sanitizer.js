const sanitizeHtml = require('sanitize-html');
const { parse, serialize } = require('parse5');

// The result is displayed in the email viewer's sandboxed iframe. Its CSP
// controls network access so embedded styles can retain the sender's layout.
const inlineImage = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon);base64,/i;

const sanitizeEmailHTML = (html, imageDetails) => {
  if (!html || typeof html !== 'string') {
    return '';
  }

  // Mail clients repair omitted and stray table tags using HTML5 tree construction.
  // Normalize first so the sanitizer cannot move a footer into a neighboring table.
  const document = /<table[\s>]/i.test(html) ? serialize(parse(html)) : html;
  return sanitizeHtml(document, {
    allowVulnerableTags: true, // Retain <style> for the sandboxed email viewer.
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'html', 'head', 'body', 'style', 'center', 'font', 'img'
    ]),
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      '*': ['align', 'valign', 'bgcolor', 'color', 'face', 'size',
            'background', 'border', 'cellpadding', 'cellspacing',
            'width', 'height', 'id', 'class', 'style'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan', 'scope'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['http', 'https', 'data'] },
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' },
      }),
      img: (tagName, attribs) => {
        let src = attribs.src?.trim() || '';
        if (src.startsWith('//')) src = 'https:' + src;
        const remote = /^https?:\/\//i.test(src);
        const inline = inlineImage.test(src);
        if (imageDetails) {
          if (remote) imageDetails.remote = true;
          if (inline) imageDetails.inline++;
          if (/^cid:/i.test(src)) imageDetails.unresolved++;
        }
        if (remote || inline) attribs.src = src;
        else delete attribs.src;
        return { tagName, attribs };
      },
    },
  });
};

function renderEmailHTML(html) {
  const imageDetails = { remote: false, inline: 0, unresolved: 0 };
  return { html: sanitizeEmailHTML(html, imageDetails), imageDetails };
}

// Text-to-HTML converter with basic formatting
const textToHTML = (text) => {
  if (!text || typeof text !== 'string') {
    return '';
  }

  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/\n/g, '<br>')
    .replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;')
    .replace(/  /g, '&nbsp;&nbsp;');
};

module.exports = {
  sanitizeEmailHTML,
  renderEmailHTML,
  textToHTML
};
