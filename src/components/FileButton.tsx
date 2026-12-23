import type { ReactNode } from 'react';
import { Paperclip } from 'lucide-react';

/**
 * Our own button for choosing files, instead of the browser's "Choose Files" (review of the views, 23.12.2026, W14).
 * `label` names the field for screen readers and tests, `children` is what the button says.
 */
export function FileButton({ label, onFiles, accept, multiple = false, disabled = false, children }: {
  label: string;
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <label
      className={`relative inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 text-sm font-medium text-gray-700 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[#CC1F1F] ${
        disabled ? 'opacity-50' : 'cursor-pointer hover:bg-gray-50'
      }`}
    >
      <Paperclip size={16} aria-hidden="true" />
      {children}
      <input
        type="file"
        className="sr-only"
        aria-label={label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          // The same file can be chosen again, e.g. after it was removed from the list.
          e.target.value = '';
        }}
      />
    </label>
  );
}
