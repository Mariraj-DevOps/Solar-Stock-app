import React from 'react';
import { ArrowRight } from '../components/icons.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ProductMark } from '../components/BrandMark.tsx';
import { PRODUCT_NAME } from '../lib/brand.ts';

export const LoginPage: React.FC = () => {
  const { signInWithGoogle, authError } = useAuth();

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="relative overflow-hidden rounded-[36px] bg-brand-900 text-white p-8 pt-10 shadow-float">
          <div
            className="absolute -top-24 -right-24 w-72 h-72 rounded-full opacity-70 blur-3xl"
            style={{ background: 'radial-gradient(circle, var(--color-brand-500), transparent 70%)' }}
            aria-hidden="true"
          />
          <div className="relative">
            <ProductMark className="w-12 h-12" />
            <h1 className="mt-10 text-[34px] leading-[1.1] font-semibold">
              Right materials.
              <br />
              Right time.
            </h1>
            <p className="mt-3 text-[15px] text-white/60">{PRODUCT_NAME}</p>

            {authError && (
              <p className="mt-6 p-3 bg-rose-500/15 text-rose-200 rounded-2xl text-sm" role="alert">
                {authError}
              </p>
            )}

            <button
              type="button"
              onClick={signInWithGoogle}
              className="mt-10 w-full h-14 pl-6 pr-2 flex items-center justify-between rounded-full bg-white text-brand-900 text-[15px] font-semibold hover:bg-brand-50 transition-colors"
            >
              Continue with Google
              <span className="w-10 h-10 rounded-full bg-brand-900 text-white flex items-center justify-center">
                <ArrowRight weight="bold" className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
