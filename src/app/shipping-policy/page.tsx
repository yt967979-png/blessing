import type { Metadata } from 'next';
import React from 'react';
import { Header } from '@/components/layout/Header';
import { AnnouncementBar } from '@/components/layout/AnnouncementBar';
import { Footer } from '@/components/layout/Footer';
import { Truck, CheckCircle, Clock } from 'lucide-react';
import { getShopPhoneDisplay } from '@/lib/shopContact';

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://blessingpowerguide.in';

export const metadata: Metadata = {
  title: 'Shipping & Delivery Policy | Blessing Power Guide',
  description:
    'ST Courier Express shipping timelines and delivery policies for Blessing Power Guide books across Tamil Nadu, Puducherry, and South India.',
  alternates: {
    canonical: `${siteUrl}/shipping-policy`,
  },
  openGraph: {
    title: 'Shipping & Delivery Policy | Blessing Power Guide',
    description:
      'ST Courier Express shipping timelines and delivery policies for Blessing Power Guide books across Tamil Nadu and South India.',
    url: `${siteUrl}/shipping-policy`,
    siteName: 'Blessing Power Guide',
    type: 'website',
  },
};

export default function ShippingPolicyPage() {
  const shopPhone = getShopPhoneDisplay();

  return (
    <div className="min-h-screen bg-[#f8fafc] text-slate-800 page-mobile-nav">
      <AnnouncementBar />
      <Header />

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-10 shadow-xs space-y-8">
          <div className="border-b border-slate-100 pb-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-blue-50 text-[#2874f0] rounded-full text-xs font-bold uppercase tracking-wider mb-3">
              <Truck className="w-4 h-4" /> Shipping
            </div>
            <h1 className="font-black text-2xl sm:text-3xl text-slate-900">Shipping & Delivery Policy</h1>
            <p className="text-xs text-slate-500 mt-1">Blessing Pathway Education · Guide books</p>
          </div>

          <section className="space-y-3 text-xs sm:text-sm leading-relaxed text-slate-600">
            <h2 className="font-bold text-base text-slate-900 flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#2874f0]" /> Shipping partners & timelines
            </h2>
            <p>
              We ship all physical guide books via <strong>ST Courier Express</strong> across Tamil Nadu, Puducherry, Karnataka, Kerala, and Andhra Pradesh.
            </p>
            <ul className="list-disc list-inside space-y-1 pl-2">
              <li><strong>Tamil Nadu & Puducherry:</strong> 1 to 3 working days.</li>
              <li><strong>South India (other states):</strong> 3 to 5 working days.</li>
              <li><strong>Rest of India:</strong> 4 to 7 working days.</li>
            </ul>
          </section>

          <section className="space-y-3 text-xs sm:text-sm leading-relaxed text-slate-600">
            <h2 className="font-bold text-base text-slate-900 flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-[#2874f0]" /> Strict No Return &amp; No Refund Policy
            </h2>
            <p>
              Blessing Power Guide publishes and supplies <strong>educational guide books</strong>. All book sales are <strong>strictly final</strong>.
              We maintain a strict <strong>No Return and No Refund Policy</strong>. Once an order is placed and confirmed, no returns, exchanges, or refunds are accepted under any circumstances.
            </p>
            <p>
              Because educational study guides contain confidential exam preparation material, question banks, and proprietary curriculum notes, there is strictly <strong>no return, no exchange, and no refund</strong>.
            </p>
            <p>
              For any transit delivery questions or assistance with your ST Courier tracking docket, contact{' '}
              <strong>{shopPhone}</strong> or email <strong>blessingpowerguide@gmail.com</strong>.
            </p>
          </section>

          <section className="space-y-3 text-xs sm:text-sm leading-relaxed text-slate-600">
            <h2 className="font-bold text-base text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#2874f0]" /> Support
            </h2>
            <p>
              Track your order anytime on My Orders or the Track page. For delivery questions, contact{' '}
              <strong>{shopPhone}</strong> or <strong>blessingpowerguide@gmail.com</strong>.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
}
