export const MARKETING_HTML_ALLOWED_TAGS = [
  'a', 'b', 'blockquote', 'br', 'code', 'div', 'em', 'h1', 'h2', 'h3', 'h4',
  'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 's', 'span', 'strong',
  'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u',
];

export const MARKETING_HTML_ALLOWED_ATTRIBUTES = {
  '*': ['style', 'align', 'valign'],
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height'],
  table: ['width', 'cellpadding', 'cellspacing', 'border'],
  td: ['width', 'colspan', 'rowspan'],
  th: ['width', 'colspan', 'rowspan'],
};

export const MARKETING_HTML_ALLOWED_STYLES = {
  '*': {
    'background-color': [/^#[0-9a-f]{3,8}$/i, /^(?:transparent|white|black)$/i],
    border: [/^(?:\d{1,3}px\s+)?(?:solid|dashed|dotted)\s+(?:#[0-9a-f]{3,8}|black|white|gray|grey)$/i],
    'border-collapse': [/^(?:collapse|separate)$/i],
    color: [/^#[0-9a-f]{3,8}$/i, /^(?:black|white|gray|grey|red|green|blue|inherit)$/i],
    'font-family': [/^[a-z0-9 ,'"-]{1,100}$/i],
    'font-size': [/^\d{1,3}(?:px|pt|em|rem|%)$/i],
    'font-weight': [/^(?:normal|bold|[1-9]00)$/i],
    height: [/^(?:auto|\d{1,4}(?:px|%))$/i],
    'line-height': [/^(?:normal|\d{1,2}(?:\.\d{1,2})?(?:px|%|em)?)$/i],
    'margin-bottom': [/^(?:auto|0|\d{1,3}(?:px|em|rem|%))$/i],
    'margin-left': [/^(?:auto|0|\d{1,3}(?:px|em|rem|%))$/i],
    'margin-right': [/^(?:auto|0|\d{1,3}(?:px|em|rem|%))$/i],
    'margin-top': [/^(?:auto|0|\d{1,3}(?:px|em|rem|%))$/i],
    'max-width': [/^(?:none|\d{1,4}(?:px|%))$/i],
    'text-align': [/^(?:left|center|right|justify)$/i],
    'text-decoration': [/^(?:none|underline|line-through)$/i],
    'vertical-align': [/^(?:top|middle|bottom|baseline)$/i],
    width: [/^(?:auto|\d{1,4}(?:px|%))$/i],
  },
};

export const MARKETING_HTML_POLICY = {
  allowedTags: MARKETING_HTML_ALLOWED_TAGS,
  allowedAttributes: MARKETING_HTML_ALLOWED_ATTRIBUTES,
  allowedStyles: MARKETING_HTML_ALLOWED_STYLES,
  allowedSchemes: ['https', 'mailto'],
  allowedSchemesByTag: { img: ['https'] },
  allowProtocolRelative: false,
};
