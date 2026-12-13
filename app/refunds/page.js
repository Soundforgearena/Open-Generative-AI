import Link from 'next/link';
import CinexRoutePage from '@/components/CinexRoutePage';
import { LEGAL, REFUND_TERMS } from '@/lib/legal';

export const metadata = { title: 'Refund and Credit Policy — CineXVideo' };

export default function RefundsPage() {
  return (
    <CinexRoutePage
      eyebrow="Refund and Credit Policy"
      title="Credits, refunds and cancellations"
      description="How credits work, when they are returned automatically, and how to ask for a refund."
    >
      <div className="cinex-legal">
        <p><strong>Last updated: December 13, 2026 (version {REFUND_TERMS.version}).</strong> Read with our <Link href="/terms">Terms of Service</Link>.</p>
          
          <h2>1. Credits Are Delivered Immediately</h2>
          <p>Credits are digital content. They are added to your account as soon as your payment clears, so you can start creating right away. Before you pay, we ask you to confirm that you want your credits delivered immediately and that you understand when you lose the right to a refund (section 2). We keep a record of that confirmation with your purchase.</p>

          <h2>2. When a Purchase Can and Cannot Be Refunded</h2>
          <ul>
            <li><strong>Unused purchases:</strong> if you have not used any credits since a purchase, you can ask for a full refund of that purchase within {REFUND_TERMS.windowDays} days of buying it. Email <a href={`mailto:${LEGAL.support}`}>{LEGAL.support}</a> from the email address on your account.</li>
            <li><strong>Once you start using credits, the purchase is final.</strong> As soon as you use any credits after a purchase (for example to make a still, a take, a Director plan or an export), that purchase is no longer refundable, in whole or in part. By confirming at checkout, you agree to this and, where the law allows, give up any right to cancel or withdraw from the purchase once you start using it.</li>
            <li>Credits are not money, have no cash value and cannot be exchanged for cash or transferred.</li>
          </ul>
          <h2>2. Credit Expiration</h2>
          <p>Credits do not expire as long as your account remains active. If your account is closed for a serious breach of our Terms of Service, remaining credits are forfeited where the law allows.</p>
          
          <h2>3. Subscription Cancellations</h2>
          <p>If you cancel a monthly plan, it stays active until the end of the current billing period and then does not renew. Credits you already received stay in your account while it is active. Partial months are not refunded, except where the law requires.</p>
          
          <h2>4. Service Failures</h2>
          <p>If a still, take or export fails, or is withheld by our safety checks after it was made, the credits for it are returned to your account automatically. You are only charged for what is delivered to you. If credits were not returned, email <a href="mailto:hello@soundforgearena.app">hello@soundforgearena.app</a>.</p>
          
          <h2>5. Disputed Charges</h2>
          <p>Please contact us before disputing a charge with your bank; most problems are fixed quickly. If you dispute a charge, the credits from that purchase are put on hold, and we may suspend your account until the dispute is resolved. We may share your checkout confirmation and usage records with the payment provider as evidence. False disputes may result in permanent account termination.</p>
          
          <h2>6. Refund Requests</h2>
          <p>To ask for a refund of an unused purchase, email <a href={`mailto:${LEGAL.support}`}>{LEGAL.support}</a> within {REFUND_TERMS.windowDays} days with the date and amount. Refunds go back to the original payment method, and the credits from that purchase are removed from your account. Outside these terms, we may consider a request at our sole discretion.</p>

          <h2>7. Promotional Credits</h2>
          <p>Promotional or bonus credits provided through promotions, referrals, or other means may have additional terms and conditions and may expire according to those terms.</p>
          
          <h2>8. Price Changes</h2>
          <p>We reserve the right to change credit pricing at any time. Price changes will not affect credits already purchased.</p>
          
          <h2>9. Contact</h2>
          <p>For questions about this Refund and Credit Policy, email <a href="mailto:hello@soundforgearena.app">hello@soundforgearena.app</a>. Nothing in this policy limits refund rights you have under consumer protection law where you live.</p>
      </div>
    </CinexRoutePage>
  );
}
