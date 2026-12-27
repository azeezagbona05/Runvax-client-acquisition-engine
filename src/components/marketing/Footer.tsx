import Link from 'next/link';

export default function Footer() {
  return (
    <footer className="mk-footer">
      <div className="mk-wrap mk-footer-in">
        <div>
          <p className="mk-logo">RUNVAX</p>
          <p>AI agents that help your business grow.</p>
        </div>
        <nav aria-label="Product">
          <p>Product</p>
          <Link href="/ai-lead-generation" prefetch={false}>Lead generation</Link>
          <Link href="/campaign-studio" prefetch={false}>Campaign Studio</Link>
          <Link href="/ai-receptionist" prefetch={false}>AI Receptionist</Link>
          <Link href="/ai-crm" prefetch={false}>CRM</Link>
          <Link href="/visibility-agent" prefetch={false}>Visibility Agent</Link>
          <Link href="/find" prefetch={false}>Find businesses</Link>
        </nav>
        <nav aria-label="Resources">
          <p>Resources</p>
          <Link href="/blog" prefetch={false}>Blog</Link>
          <Link href="/faq" prefetch={false}>Help &amp; FAQ</Link>
          <Link href="/ai-agents" prefetch={false}>AI agents</Link>
          <Link href="/ai-for-client-acquisition" prefetch={false}>AI for client acquisition</Link>
        </nav>
        <nav aria-label="Company">
          <p>Company</p>
          <Link href="/privacy" prefetch={false}>Privacy</Link>
          <Link href="/terms" prefetch={false}>Terms</Link>
          <Link href="/data-deletion" prefetch={false}>Data deletion</Link>
          <a href="mailto:info@runvax.com">info@runvax.com</a>
        </nav>
      </div>
      <p className="mk-wrap mk-copy">© {new Date().getFullYear()} Runvax</p>
    </footer>
  );
}
