/**
 * Mockup-styled footer (.rf-footer class):
 *   - Centered layout on navy-deep bg
 *   - Big wordmark home link
 *   - Business + Support email blocks
 *   - Simple copyright line
 */
export function SiteFooter() {
  return (
    <footer className="rf-footer">
      <a className="home-link" href="/">
        realfiction.live
      </a>
      <h2>Business Inquiries:</h2>
      <p className="email"><a href="mailto:business@realfiction.live">business@realfiction.live</a></p>
      <h2>General Support:</h2>
      <p className="email"><a href="mailto:support@realfiction.live">support@realfiction.live</a></p>
      <nav className="legal-links" aria-label="Legal">
        <a href="/privacy">Privacy Policy</a>
        <a href="/terms">Terms &amp; Refund</a>
        <a href="/legal/gift-cards">Gift Card Terms</a>
        <a href="/rules">Rules</a>
        <a href="/contact">Contact</a>
      </nav>
      <p className="copyright">
        © 2026 RealFiction · Independent Minecraft network
        <strong className="mx-auto mt-2 block max-w-xl text-sm leading-6 text-slate-200">
          Not an official Minecraft service. Not approved by or associated with Mojang or Microsoft.
        </strong>
      </p>
    </footer>
  )
}
