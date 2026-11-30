import React from 'react';
import { HardHat } from './icons.ts';
import { initialsOf } from '../lib/brand.ts';

/** The signed-in company's logo, or its initials on the brand colour. */
export const CompanyMark: React.FC<{
  name?: string | null;
  logoUrl?: string | null;
  className?: string;
}> = ({ name, logoUrl, className = 'w-10 h-10' }) => {
  if (logoUrl) {
    return (
      <div
        className={`${className} rounded-full bg-white shadow-card p-1.5 flex items-center justify-center shrink-0`}
      >
        <img src={logoUrl} alt={name ? `${name} logo` : 'Company logo'} className="w-full h-full object-contain" />
      </div>
    );
  }
  return (
    <div
      className={`${className} rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-white flex items-center justify-center shrink-0 text-sm font-semibold`}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </div>
  );
};

/** The product's own mark, used before anyone has signed in. */
export const ProductMark: React.FC<{ className?: string }> = ({ className = 'w-10 h-10' }) => (
  <div
    className={`${className} rounded-2xl bg-gradient-to-br from-brand-400 to-brand-700 text-white flex items-center justify-center shrink-0`}
    aria-hidden="true"
  >
    <HardHat weight="fill" className="w-1/2 h-1/2" />
  </div>
);
