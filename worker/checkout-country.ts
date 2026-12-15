type WorkerRequest = Request & { readonly cf?: { readonly country?: string | null } }
type OpenNextFetch = (request: Request, env: unknown, ctx: unknown) => Promise<Response>

// Establish the trust boundary before OpenNext normalizes or rewrites any URL.
// A request's cf metadata comes from the runtime. No client header, including
// CF-IPCountry, can substitute for a missing origin. Only the checkout routes
// decide whether a payment is due and apply the restriction.
export function withCheckoutCountry(forward: OpenNextFetch): OpenNextFetch {
  return (request: WorkerRequest, env, ctx) => {
    // The incoming headers are immutable. Transfer the body stream without
    // reading, buffering or re-encoding it (including signed webhook bytes).
    const downstream = new Request(request)
    downstream.headers.delete("x-middleware-request-x-rf-checkout-country")
    downstream.headers.set("x-rf-checkout-country", request.cf?.country === "US" ? "US" : "XX")
    return forward(downstream, env, ctx)
  }
}
