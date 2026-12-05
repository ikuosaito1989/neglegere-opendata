const options = {
  dom_id: "#swagger-ui",
  deepLinking: true,
  validatorUrl: null,
  supportedSubmitMethods: ["get"],
  docExpansion: "list",
};

window.SwaggerUIBundle({ ...options, url: "./openapi.json" });
