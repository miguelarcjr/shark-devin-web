'use client';

import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export function ResizableDrawer({
  open,
  onClose,
  title,
  subtitle,
  defaultWidth = 680,
  footer,
  children
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  defaultWidth?: number;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [width, setWidth] = useState(defaultWidth);
  const dragging = useRef(false);

  useEffect(() => {
    setWidth(defaultWidth);
  }, [defaultWidth, open]);

  useEffect(() => {
    if (!open) return;
    const onMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      const next = Math.min(1120, Math.max(460, window.innerWidth - e.clientX));
      setWidth(next);
    };
    const onUp = () => {
      dragging.current = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 bg-black/55 flex justify-end" onClick={onClose}>
      <div
        style={{ width }}
        onClick={(e) => e.stopPropagation()}
        className="relative h-full bg-[#191919] border-l border-white/[0.1] shadow-2xl flex flex-col"
      >
        {/* Left drag resize strip */}
        <div
          onMouseDown={() => {
            dragging.current = true;
          }}
          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-[#49b0ff]/50 transition-colors"
          title="Arraste para redimensionar"
        />

        <div className="px-6 py-4 border-b border-white/[0.08] flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-white">{title}</h2>
            {subtitle && <p className="text-xs text-white/55 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/50 hover:text-white hover:bg-white/[0.07]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>

        {footer && (
          <div className="px-6 py-3.5 border-t border-white/[0.08] bg-[#161616] flex items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
