const siteUrl = "https://opendata.neglegere.com";
const imageUrl = siteUrl + "/ogp.png";
const escapes: Record<string, string> = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" };

function attribute(value: string) {
  return value.replace(/[&"<>]/g, character => escapes[character]);
}

export function socialMetadata(title: string, description: string, path: string) {
  const pageTitle = attribute(title);
  const summary = attribute(description);
  const imageAlt = "neglegere オープンデータ API";
  return `<meta name="description" content="${summary}">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="ja_JP">
  <meta property="og:site_name" content="neglegere opendata">
  <meta property="og:title" content="${pageTitle}">
  <meta property="og:description" content="${summary}">
  <meta property="og:url" content="${attribute(new URL(path, siteUrl).href)}">
  <meta property="og:image" content="${imageUrl}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${imageAlt}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image:alt" content="${imageAlt}">`;
}
