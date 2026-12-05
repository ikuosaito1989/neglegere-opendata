export const catalog = "https://dataset.address-br.digital.go.jp/";
export const terms = "https://www.digital.go.jp/policies/base_registry_address_tos";

export function registrySource(name: string, url = new URL("search?q=" + encodeURIComponent(name), catalog).href) {
  return { name, publisher: "デジタル庁", terms, url };
}
