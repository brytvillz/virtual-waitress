'use client';
import { useState } from 'react';
import Link from 'next/link';

type Term = 'monthly' | '6months' | '12months';

const WA = 'https://wa.me/2347018814381';

function fmt(n: number) {
  return '₦' + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const TERMS: { id: Term; label: string; badge: string | null }[] = [
  { id: 'monthly',  label: 'Monthly',   badge: null       },
  { id: '6months',  label: '6 months',  badge: 'save 10%' },
  { id: '12months', label: '12 months', badge: 'save 20%' },
];

type PaidPrice = { total: number; effective: number | null; badge: string | null };
const PRICING: Record<Term, { standard: PaidPrice; group: PaidPrice }> = {
  monthly:  {
    standard: { total:  10000, effective: null,  badge: null       },
    group:    { total:  25000, effective: null,  badge: null       },
  },
  '6months': {
    standard: { total:  54000, effective:  9000, badge: 'save 10%' },
    group:    { total: 135000, effective: 22500, badge: 'save 10%' },
  },
  '12months': {
    standard: { total:  96000, effective:  8000, badge: 'save 20%' },
    group:    { total: 240000, effective: 20000, badge: 'save 20%' },
  },
};

function Check() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#C41E3A" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 mt-0.5">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  );
}

export default function PricingSection() {
  const [term, setTerm] = useState<Term>('monthly');
  const p = PRICING[term];

  return (
    <section className="py-24">
      <div className="max-w-5xl mx-auto px-5">
        <p className="text-center text-[#6B6570] text-sm uppercase tracking-widest font-semibold mb-4">Pricing</p>
        <h2 className="text-2xl sm:text-3xl font-bold text-center mb-4">Simple pricing. No surprises.</h2>
        <p className="text-center text-[#9a9098] text-sm sm:text-base max-w-xl mx-auto mb-10 leading-relaxed">
          Start free. 14 days with everything unlocked, then keep using it free with the last 7 days of records. Upgrade whenever you need to see further back.
        </p>

        {/* ── Billing selector ── */}
        <div className="flex justify-center mb-10">
          <div className="inline-flex bg-[#161616] border border-white/[0.06] rounded-xl p-1 gap-1">
            {TERMS.map(t => (
              <button
                key={t.id}
                onClick={() => setTerm(t.id)}
                className={`px-4 py-2 rounded-[9px] text-sm font-medium transition-colors flex flex-col items-center leading-tight gap-0.5 ${
                  term === t.id
                    ? 'bg-[#C41E3A] text-white'
                    : 'text-[#6B6570] hover:text-[#F0EDE8]'
                }`}
              >
                <span>{t.label}</span>
                {t.badge && (
                  <span className={`text-[9px] font-semibold tracking-wide uppercase ${
                    term === t.id ? 'opacity-70' : 'text-[#C41E3A]'
                  }`}>
                    {t.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>

        {/* ── Cards ── */}
        <div className="grid sm:grid-cols-3 gap-5 items-stretch">

          {/* Free */}
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl flex flex-col overflow-hidden">
            <div className="p-6 flex-1 flex flex-col">
              <p className="text-[#6B6570] text-[11px] font-semibold uppercase tracking-widest mb-1">Free</p>
              <p className="text-[#6B6570] text-xs mb-6">1 venue</p>
              <div className="mb-6">
                <div className="flex items-baseline gap-1">
                  <span className="text-[#F0EDE8] text-4xl font-black">₦0</span>
                </div>
                <p className="text-[#4a4a4a] text-xs mt-1">forever</p>
              </div>
              <ul className="space-y-3 flex-1">
                {[
                  'Unlimited waiters, menu items & tables',
                  'Live order dashboard',
                  'AI description generator',
                  'QR code generation',
                  'Staff management',
                  'Last 7 days of records',
                ].map((f, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-xs text-[#9a9098]">
                    <Check />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
            <div className="px-6 pb-6">
              <Link
                href="/signup"
                className="block w-full border border-white/[0.10] text-[#9a9098] hover:text-[#F0EDE8] hover:bg-white/[0.04] font-semibold py-3 rounded-xl text-sm transition-colors text-center"
              >
                Get started free
              </Link>
            </div>
          </div>

          {/* Standard */}
          <div className="bg-[#161616] border border-white/[0.06] rounded-2xl flex flex-col overflow-hidden">
            <div className="p-6 flex-1 flex flex-col">
              <p className="text-[#6B6570] text-[11px] font-semibold uppercase tracking-widest mb-1">Standard</p>
              <p className="text-[#6B6570] text-xs mb-6">1 venue</p>
              <div className="mb-6">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-[#F0EDE8] text-4xl font-black">{fmt(p.standard.total)}</span>
                  {p.standard.badge && (
                    <span className="text-[#C41E3A] text-[10px] font-bold bg-[#C41E3A]/10 border border-[#C41E3A]/20 px-2 py-0.5 rounded-full">
                      {p.standard.badge}
                    </span>
                  )}
                </div>
                {p.standard.effective ? (
                  <p className="text-[#6B6570] text-xs mt-1">{fmt(p.standard.effective)}/month effective</p>
                ) : (
                  <p className="text-[#4a4a4a] text-xs mt-1">per month</p>
                )}
              </div>
              <ul className="space-y-3 flex-1">
                <li className="text-xs text-[#6B6570] font-medium">Everything in Free, plus:</li>
                {[
                  'Full order history',
                  'Monthly records',
                  'Report per waiter',
                  'WhatsApp support',
                ].map((f, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-xs text-[#9a9098]">
                    <Check />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
            <div className="px-6 pb-6">
              <Link
                href="/signup"
                className="block w-full bg-[#C41E3A] hover:bg-[#a01830] text-white font-bold py-3 rounded-xl text-sm transition-colors text-center"
              >
                Start free trial
              </Link>
            </div>
          </div>

          {/* Group — recommended */}
          <div className="bg-[#161616] border border-[#C41E3A]/30 rounded-2xl flex flex-col overflow-hidden">
            <div className="bg-[#C41E3A] py-2 text-center shrink-0">
              <p className="text-white text-[11px] font-bold tracking-widest uppercase">Recommended</p>
            </div>
            <div className="p-6 flex-1 flex flex-col">
              <p className="text-[#6B6570] text-[11px] font-semibold uppercase tracking-widest mb-1">Group</p>
              <p className="text-[#6B6570] text-xs mb-6">Up to 5 venues</p>
              <div className="mb-6">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-[#F0EDE8] text-4xl font-black">{fmt(p.group.total)}</span>
                  {p.group.badge && (
                    <span className="text-[#C41E3A] text-[10px] font-bold bg-[#C41E3A]/10 border border-[#C41E3A]/20 px-2 py-0.5 rounded-full">
                      {p.group.badge}
                    </span>
                  )}
                </div>
                {p.group.effective ? (
                  <p className="text-[#6B6570] text-xs mt-1">{fmt(p.group.effective)}/month effective</p>
                ) : (
                  <p className="text-[#4a4a4a] text-xs mt-1">per month</p>
                )}
              </div>
              <ul className="space-y-3 flex-1">
                <li className="text-xs text-[#6B6570] font-medium">Everything in Standard, plus:</li>
                {[
                  'Up to 5 venues',
                  'All branches on one dashboard',
                  'Priority support',
                ].map((f, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-xs text-[#9a9098]">
                    <Check />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
            <div className="px-6 pb-6">
              <Link
                href="/signup"
                className="block w-full bg-[#C41E3A] hover:bg-[#a01830] text-white font-bold py-3 rounded-xl text-sm transition-colors text-center"
              >
                Start free trial
              </Link>
            </div>
          </div>
        </div>

        {/* Footer note */}
        <p className="text-center text-[#6B6570] text-sm mt-8">
          More than five venues?{' '}
          <a
            href={WA}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#F0EDE8] hover:underline font-medium"
          >
            Talk to us.
          </a>
        </p>
      </div>
    </section>
  );
}
