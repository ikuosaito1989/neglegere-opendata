const cities = "[市区町村一覧 API](/v1/source/cities)";
const prefectures = "[都道府県一覧 API](/v1/prefectures)";
const cityCode = `${cities}で対象の自治体を探し、返却された \`lg_code\`（6桁）を先頭のゼロも含めて指定します。`;
const prefectureCode = `${prefectures}で対象の都道府県を探し、返却された \`lg_code\`（6桁）を指定します。`;

function sourceDescription(path: string, name: string) {
  const [, , slug] = path.split("/");
  if (name === "lg_code") {
    return slug === "prefectures" || slug === "prefectures-position" ? prefectureCode : cityCode;
  }
  if (slug === "community-gathering-places" && name === "市区町村コード") {
    return `${cityCode} 例として、室蘭市は [市区町村詳細 API](/v1/cities/012033) の \`lg_code\` が \`012033\` です。`;
  }
  if (slug === "municipal-open-data" && name === "団体コード") {
    return `${prefectures}または${cities}で対象の自治体を探し、返却された \`lg_code\`（6桁）を指定します。`;
  }
  if (name === "machiaza_id") {
    return `${cityCode} 次に町字一覧 API（例 [千代田区の町字一覧](/v1/towns/131016)）で、同じ \`lg_code\` の行から \`machiaza_id\` を取得して指定します。`;
  }
  if (name === "blk_id") {
    return "街区一覧 API（例 [千代田区の街区一覧](/v1/address-blocks/131016)）の、同じ市区町村・町字の行から `blk_id` を取得して指定します。";
  }
  if (name === "post_code") {
    return "[町字・郵便番号一覧 API](/v1/town-postal-codes) の `post_code` を指定します。郵便番号を知っている場合は、ハイフンなしの7桁で直接指定できます。";
  }
  if (name === "disaster") {
    return "災害種別の番号は次の対応表から選びます。[指定緊急避難場所一覧 API](/v1/emergency-evacuation-sites) では各災害種別の該当フラグを確認できます。";
  }
  if (slug === "childcare-facilities" && name.startsWith("施設の所在地")) {
    return "[保育施設一覧 API](/v1/childcare-facilities) の `事業所番号` で保育施設の詳細を取得し、詳細の `columns` と `values` から該当する所在地の名称をそのまま指定します。";
  }
  if (path.includes("/lookup") || name === "corporateNumber" || name === "施設類型") {
    return `[一覧 API](/v1/${slug}) の \`${name}\` をそのまま指定します。先頭のゼロがある場合は保持します。`;
  }
}

type LookupParameter = {
  name?: string;
  in?: string;
  description?: string;
  schema?: { description?: string };
};

export function describeParameterSources<T extends LookupParameter>(path: string, parameters: T[]) {
  return parameters.map(parameter => {
    if (!parameter.name || !["path", "query"].includes(parameter.in ?? "")) return parameter;
    const source = sourceDescription(path, parameter.name);
    if (!source || parameter.description?.startsWith(source)) return parameter;
    const original = parameter.description ?? parameter.schema?.description;
    return { ...parameter, description: original ? source + "\n\n" + original : source };
  });
}
