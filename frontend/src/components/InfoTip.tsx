import { Info } from "lucide-react";

interface InfoTipProps {
  text: string;
  label?: string;
}

export function InfoTip({ text, label = "More info" }: InfoTipProps) {
  return (
    <span className="relative inline-flex items-center group">
      <button
        type="button"
        aria-label={label}
        className="inline-flex items-center justify-center rounded-full text-zinc-500 hover:text-zinc-300 focus:text-zinc-200 focus:outline-none"
      >
        <Info className="h-3 w-3" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-50 w-56 max-w-xs rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-[11px] font-normal normal-case tracking-normal leading-snug text-zinc-200 shadow-lg"
      >
        {text}
      </span>
    </span>
  );
}
