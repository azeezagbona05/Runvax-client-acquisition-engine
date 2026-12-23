import Link from 'next/link';

// Public instructions page (the "data deletion instructions URL" Meta asks for). It states only what the product does today:
// disconnecting is self-serve; deleting stored conversation records is done by us on request, by email.
export default function DataDeletionPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-12">
      <div className="mb-8">
        <Link href="/" className="text-purple-400 text-sm hover:underline">← Back to app</Link>
        <h1 className="text-3xl font-black text-white mt-4 mb-1">Data deletion</h1>
        <p className="text-gray-500 text-sm">Last updated: December 2026</p>
      </div>

      <div className="space-y-8 text-gray-300 text-sm leading-relaxed">
        <section>
          <h2 className="text-white font-bold text-lg mb-3">Who this is for</h2>
          <p>Businesses that connected a WhatsApp number to Runvax, and people who messaged a business that uses Runvax on WhatsApp. A business owns its conversations; Runvax stores them on its behalf.</p>
        </section>

        <section>
          <h2 className="text-white font-bold text-lg mb-3">1. Disconnect WhatsApp (you, immediately)</h2>
          <p className="mb-2">An organization admin opens <strong className="text-white">Client Acquisition → Channels → WhatsApp</strong> and presses <strong className="text-white">Disconnect</strong> on the number. This:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>deletes the access token Meta gave Runvax for your account, and asks Meta to stop sending your messages to Runvax;</li>
            <li>pauses any agent answering on that number, so nothing more is sent.</li>
          </ul>
          <p className="mt-2">You can also remove Runvax from your side in your Meta Business settings (Business integrations), or in the WhatsApp Business app if you use one.</p>
        </section>

        <section>
          <h2 className="text-white font-bold text-lg mb-3">2. Delete the stored messages and records (on request)</h2>
          <p className="mb-2">Disconnecting does <strong className="text-white">not</strong> by itself erase messages already received. To have them deleted, email <a href="mailto:info@runvax.com?subject=WhatsApp%20data%20deletion" className="text-purple-400 hover:underline">info@runvax.com</a> with the subject <em>WhatsApp data deletion</em> and tell us:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>your organization name and the email you sign in with, or, if you are a customer of a business, the WhatsApp number you messaged from and the business you messaged;</li>
            <li>whether you want everything for that number removed, or only your own messages.</li>
          </ul>
          <p className="mt-2">If you are a customer of a business, we may pass the request to that business, because it controls the record. We will confirm by email when it is done.</p>
        </section>

        <section>
          <h2 className="text-white font-bold text-lg mb-3">What we keep, and for how long</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li><strong className="text-white">Raw webhook payloads</strong> from Meta lose their message text, sender name and reply text automatically after 30 days. Only the counts remain.</li>
            <li><strong className="text-white">Conversation records</strong> (messages, the CRM contact and conversation they belong to) stay until the business deletes them or asks us to.</li>
            <li><strong className="text-white">Files</strong> customers send are not stored by Runvax; they are fetched from Meta only while a team member opens them.</li>
            <li><strong className="text-white">Audit entries</strong> (who connected, disconnected or took over a chat) are kept as a security record and do not contain message text.</li>
          </ul>
        </section>

        <section>
          <p>More: <Link href="/privacy" className="text-purple-400 hover:underline">Privacy Policy</Link> · <Link href="/terms" className="text-purple-400 hover:underline">Terms</Link></p>
        </section>
      </div>
    </div>
  );
}
