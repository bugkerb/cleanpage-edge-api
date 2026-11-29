import { handleApiRequest } from "./core/handlers.js";

export default {
  /**
   * Cloudflare Worker fetch entrypoint.
   * Handles API routes first and delegates static landing assets to env.ASSETS.
   * @param {Request} request
   * @param {Record<string, any>} env
   * @param {ExecutionContext} ctx
   * @returns {Promise<Response>}
   */
  async fetch(request, env, ctx) {
    const apiResponse = await handleApiRequest(request, env, ctx, {
      runtime: "cloudflare-workers",
    });

    if (apiResponse) {
      return apiResponse;
    }

    if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return assetRes;
      }
    }

    return new Response(
      JSON.stringify(
        {
          ok: false,
          error: {
            code: "NOT_FOUND",
            message: "Route not found. See /openapi.json for available endpoints.",
          },
        },
        null,
        2
      ),
      {
        status: 404,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
        },
      }
    );
  },
};
