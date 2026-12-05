const panel = document.querySelector("#swagger-ui");
const options = {
  dom_id: "#swagger-ui",
  deepLinking: true,
  validatorUrl: null,
  supportedSubmitMethods: ["get"],
  docExpansion: "list",
};

if (panel.dataset.specUrl) {
  fetch(panel.dataset.specUrl)
    .then(response => {
      if (!response.ok) throw new Error("OpenAPI HTTP " + response.status);
      return response.json();
    })
    .then(spec => window.SwaggerUIBundle({
      ...options,
      spec: {
        ...spec,
        servers: [{ url: panel.dataset.apiHost }],
        externalDocs: {
          description: "公式データ配布元",
          url: document.querySelector("[data-official-source]").href,
        },
      },
    }))
    .catch(() => { panel.textContent = "Swaggerを読み込めませんでした。OpenAPI JSONのリンクから仕様を確認できます。"; });
} else {
  window.SwaggerUIBundle({ ...options, url: "./openapi.json" });
}
