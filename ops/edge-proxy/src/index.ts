import { EdgeProxy } from "./edge-proxy.js";
import { productionHostRedirects } from "./host-redirect-table.js";
import { productionHostRoutes } from "./host-route-table.js";

/**
 * Forwards public hostnames. The app Worker does not bind jobs.ai-kit.net;
 * this proxy keeps that hostname and sends it to the aikit workers.dev origin.
 *   ai-kit.net       -> ai-kit-net.tuannx87.workers.dev
 *   jobs.ai-kit.net  -> off-radar-jobs.tony-6ab.workers.dev
 *   data.ai-kit.net  -> nhtsa-edge-api.tuannx87.workers.dev
 *   www.ai-kit.net   -> 301 to https://ai-kit.net (same path and query)
 * It has no bindings and stores nothing.
 */
const proxy = new EdgeProxy(productionHostRoutes, undefined, undefined, fetch, undefined, productionHostRedirects);

export default {
  fetch(request: Request): Promise<Response> {
    return proxy.handle(request);
  },
} satisfies ExportedHandler;
