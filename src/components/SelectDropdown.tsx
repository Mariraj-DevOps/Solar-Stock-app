import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, Search } from './icons.ts';

export interface DropdownOption {
  value: string;
  label: string;
  hint?: string;
}

interface SelectDropdownProps {
  value: string;
  onChange: (value: string) => void;
  options: DropdownOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  searchable?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  align?: 'left' | 'right';
  ariaLabel?: string;
}

export const SelectDropdown: React.FC<SelectDropdownProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  disabled = false,
  required = false,
  searchable,
  size = 'md',
  className = '',
  align = 'left',
  ariaLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = options.find((o) => o.value === value);
  const showSearch = searchable ?? options.length > 6;

  const filteredOptions = query.trim()
    ? options.filter(
        (o) =>
          o.label.toLowerCase().includes(query.toLowerCase()) ||
          (o.hint && o.hint.toLowerCase().includes(query.toLowerCase()))
      )
    : options;

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const estimatedHeight = Math.min(280, options.length * 40 + (showSearch ? 52 : 16));
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

    const minWidth = Math.max(rect.width, 190);
    let left = align === 'right' ? rect.right - minWidth : rect.left;
    if (left + minWidth > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - minWidth - 12);
    }
    if (left < 12) left = 12;

    setMenuStyle({
      position: 'fixed',
      left,
      width: minWidth,
      top: openUpward ? undefined : rect.bottom + 6,
      bottom: openUpward ? window.innerHeight - rect.top + 6 : undefined,
      zIndex: 9999,
    });
  }, [align, options.length, showSearch]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const idx = Math.max(
      0,
      filteredOptions.findIndex((o) => o.value === value)
    );
    setHighlightedIdx(idx);

    const handleScrollOrResize = () => updatePosition();
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
        setQuery('');
      }
    };

    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    document.addEventListener('mousedown', handleClickOutside);

    if (showSearch) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }

    return () => {
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open, updatePosition, showSearch, value]);

  const handleSelect = (opt: DropdownOption) => {
    onChange(opt.value);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % Math.max(1, filteredOptions.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        filteredOptions.length === 0 ? 0 : (prev - 1 + filteredOptions.length) % filteredOptions.length
      );
    } else if (e.key === 'Enter' && filteredOptions[highlightedIdx]) {
      e.preventDefault();
      handleSelect(filteredOptions[highlightedIdx]);
    }
  };

  const sizeClasses =
    size === 'sm'
      ? 'px-3.5 py-1.5 text-[13px] min-h-[38px] rounded-full'
      : 'px-4 py-2.5 text-sm min-h-[46px] rounded-2xl';

  return (
    <div className={`relative ${className}`}>
      {/* Hidden native input for HTML form required validation */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          className="sr-only pointer-events-none absolute inset-0 opacity-0"
        />
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full flex items-center justify-between gap-2.5 text-left font-medium transition-all duration-150 border ${sizeClasses} ${
          open
            ? 'bg-white border-brand-900 text-brand-900 ring-4 ring-brand-900/5'
            : 'bg-white hover:bg-brand-25 border-brand-150 text-brand-900'
        } disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        <span className={`truncate ${selectedOption ? 'text-brand-900' : 'text-ink-500'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-ink-500 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={menuStyle}
            onKeyDown={handleKeyDown}
            className="bg-white rounded-2xl shadow-float overflow-hidden animate-rise"
          >
            {showSearch && (
              <div className="p-2 border-b border-brand-100 bg-brand-25">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-ink-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setHighlightedIdx(0);
                    }}
                    placeholder="Search"
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-brand-150 rounded-lg text-brand-900 placeholder:text-ink-400"
                  />
                </div>
              </div>
            )}

            <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-ink-500">
                  Nothing found
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightedIdx;
                  return (
                    <button
                      key={`${opt.value}-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-left rounded-xl text-[13px] transition-colors ${
                        isSelected
                          ? 'bg-brand-100 text-brand-800 font-semibold'
                          : isHighlighted
                            ? 'bg-brand-50 text-brand-900'
                            : 'text-ink-700 hover:bg-brand-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{opt.label}</div>
                        {opt.hint && (
                          <div className="text-[11px] text-ink-500 truncate mt-0.5">{opt.hint}</div>
                        )}
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-brand-600 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
