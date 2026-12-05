export const corporationCatalog = "https://www.houjin-bangou.nta.go.jp/download/zenken/index.html";
export const subsidyCatalog = "https://info.gbiz.go.jp/hojin/DownloadTop";

const tokenField = "jp.go.nta.houjin_bangou.framework.web.common.CNSFWTokenProcessor.request.token";

export async function corporationZip() {
  const listing = await fetch(corporationCatalog, { signal: AbortSignal.timeout(60_000) });
  if (!listing.ok) throw new Error("National Tax Agency catalog returned " + listing.status);
  const cookies = listing.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const html = await listing.text();
  const section = html.split('id="csv-unicode"')[1]?.split('id="xml-unicode"')[0];
  const nationwide = section?.match(/<th scope="row">全国<\/th>[\s\S]*?doDownload\((\d+)\)/)?.[1];
  const token = html.match(/name="[^"]+request\.token" value="([^"]+)"/)?.[1];
  if (!nationwide || !token) throw new Error("Could not locate the official nationwide Unicode CSV");
  const response = await fetch(corporationCatalog, {
    method: "POST",
    headers: { cookie: cookies, referer: corporationCatalog },
    body: new URLSearchParams({ [tokenField]: token, event: "download", selDlFileNo: nationwide }),
    signal: AbortSignal.timeout(600_000),
  });
  return checkedArchive(response, "National Tax Agency");
}

export async function subsidyZip(token: string) {
  const listing = await fetch(subsidyCatalog, { signal: AbortSignal.timeout(60_000) });
  if (!listing.ok) throw new Error("Gビズインフォ catalog returned " + listing.status);
  const cookies = listing.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const html = await listing.text();
  const action = html.match(/<form method="post" action="([^"]+)" id="down"/)?.[1];
  if (!action) throw new Error("Could not locate the Gビズインフォ download form");
  const url = new URL(action, subsidyCatalog);
  if (url.origin !== new URL(subsidyCatalog).origin || !/^\/hojin\/Download(?:;|$)/.test(url.pathname)) {
    throw new Error("Unexpected Gビズインフォ download endpoint");
  }
  const response = await fetch(url, {
    method: "POST",
    headers: { cookie: cookies, referer: subsidyCatalog },
    body: new URLSearchParams({
      downfile: "Hojokinjoho", meta: "META", downenc: "UTF-8", apiToken: token, isZip: "on", downtype: "zip",
    }),
    signal: AbortSignal.timeout(600_000),
  });
  return checkedArchive(response, "Gビズインフォ");
}

function checkedArchive(response: Response, publisher: string) {
  if (!response.ok || !response.body || !/attachment/i.test(response.headers.get("content-disposition") ?? "")) {
    throw new Error(`${publisher} did not return a downloadable archive (HTTP ${response.status})`);
  }
  return response;
}
