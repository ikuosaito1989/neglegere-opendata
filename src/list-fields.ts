// Original CSV column names used alongside the existing detail lookup keys.
export const listFields: Readonly<Record<string, readonly string[]>> = {
  prefectures: ["lg_code", "pref"],
  "prefectures-position": ["lg_code", "rep_lon", "rep_lat"],
  cities: ["lg_code", "pref", "county", "city", "ward"],
  "cities-position": ["lg_code", "rep_lon", "rep_lat"],
  towns: ["lg_code", "machiaza_id", "city", "ward", "oaza_cho", "chome", "koaza"],
  "towns-fullset": ["lg_code", "machiaza_id", "city", "ward", "oaza_cho", "chome", "koaza"],
  "towns-position": ["lg_code", "machiaza_id", "rep_lon", "rep_lat"],
  "town-postal-codes": ["lg_code", "machiaza_id", "post_code", "city", "ward", "oaza_cho", "chome"],
  "address-blocks": ["lg_code", "machiaza_id", "blk_id", "blk_num"],
  "address-blocks-position": ["lg_code", "machiaza_id", "blk_id", "rep_lon", "rep_lat"],
  corporations: ["corporateNumber", "name", "prefectureName", "cityName"],
  "pollution-compensation-certified-patients": ["都道府県名称", "地域名称"],
  "renewable-energy-potential": ["都道府県CD", "都道府県名", "市町村名"],
  "municipal-renewable-energy": ["都道府県コード", "都道府県", "市町村"],
  "hands-free-travel-counters": ["カウンター名称（日本語）", "廃止フラグ"],
  schools: ["学校名", "学校種", "都道府県番号"],
  fertilizers: ["肥料の名称"],
  medical: ["正式名称", "名称", "診療科目コード", "診療科目名", "機関区分", "都道府県コード", "市区町村コード"],
  "emergency-evacuation-sites": ["施設・場所名", "都道府県名及び市町村名"],
  "designated-shelters": ["施設・場所名", "都道府県名及び市町村名"],
  "care-providers": ["事業所名", "都道府県コード又は市町村コード", "サービスの種類"],
  "community-gathering-places": ["名称", "都道府県コード", "市区町村コード"],
  "childcare-facilities": ["施設の名称", "施設類型"],
  "municipal-open-data": ["団体名"],
  isil: ["機関名Institution name in Japanese", "都道府県Prefecture"],
  "occupation-classification": ["項目名"],
  "economic-census-classification": ["項目名"],
  "product-classification": ["項目名"],
  "household-income-expenditure-classification": ["項目名"],
  "government-bond-interest-rates": ["10年"],
  "covid-19-confirmed-cases": ["ALL"],
  "covid-19-cumulative-deaths": ["ALL"],
  "covid-19-inpatient-care": ["(ALL) Requiring inpatient care"],
  "covid-19-severe-cases": ["ALL"],
  "covid-19-pcr-test-counts": ["計"],
  "employment-adjustment-subsidy": ["支給申請件数", "支給決定件数"],
  "emergency-small-loans": ["貸付申請件数", "貸付決定件数"],
};

export function catalogListFields(slug: string, key: string, headers: string[][]) {
  if (!key) return [];
  const fields = listFields[slug] ?? (slug.startsWith("weather-") ? ["都道府県", "地点"] : []);
  const columns = [key, ...fields.filter(field => headers.some(header => header.includes(field)))];
  return columns.length > 1 && headers.some(header => header.length > columns.length) ? columns : [];
}
