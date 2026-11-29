// An expired verification session reopens the shared gate without losing drafts.
export function requestVisitorCheck(body: { code?: string }) {
  if (body.code === "verification_required" || body.code === "verification_unavailable") {
    window.dispatchEvent(new Event("ccis:verification-required"));
  }
}
