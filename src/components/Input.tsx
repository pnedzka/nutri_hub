import { type InputHTMLAttributes, forwardRef } from 'react';
import { useShake } from '../lib/shake';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  /** The label sits in the field and floats above the text on focus or once filled (sign-in screen). */
  floating?: boolean;
}

// Micro-animations only (21.12.2026, Paweł: forms stay minimal): the field in focus lights up (ring fades in, label
// and icon turn red), a new error shakes the field once.
export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, leftIcon, floating = false, className = '', id, placeholder, ...props }, ref) => {
    const inputId = id ?? label?.toLowerCase().replace(/\s+/g, '-');
    const shake = useShake<HTMLDivElement>(error);
    const float = floating && Boolean(label);
    return (
      <div className="group/field flex flex-col gap-1.5 min-w-0">
        {label && !float && (
          <label
            htmlFor={inputId}
            className="text-xs font-semibold text-gray-500 uppercase tracking-wider transition-colors duration-150 group-focus-within/field:text-[#CC1F1F]"
          >
            {label}
          </label>
        )}
        <div ref={shake} className="relative">
          {leftIcon && (
            <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 transition-colors duration-150 group-focus-within/field:text-[#CC1F1F]">
              {leftIcon}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            // A floating label needs a placeholder to know whether the field is empty (`:placeholder-shown`).
            placeholder={float ? (placeholder ?? ' ') : placeholder}
            className={`
              peer w-full rounded-lg border border-gray-200 bg-white px-3 text-sm text-gray-900
              placeholder:text-gray-400 transition-[border-color,box-shadow,background-color] duration-150 ease-out
              focus:outline-none focus:ring-2 focus:ring-[#CC1F1F] focus:border-transparent
              disabled:bg-gray-50 disabled:text-gray-500
              ${float ? 'min-h-13 pt-5 pb-1.5 placeholder:text-transparent' : 'min-h-11 py-2.5'}
              ${leftIcon ? 'pl-10' : ''}
              ${error ? 'border-red-400 focus:ring-red-400' : ''}
              ${className}
            `}
            {...props}
          />
          {float && (
            <label
              htmlFor={inputId}
              className={`pointer-events-none absolute top-1/2 -translate-y-1/2 origin-left text-sm text-gray-500 transition-all duration-150 ease-out
                peer-focus:top-2 peer-focus:translate-y-0 peer-focus:text-[11px] peer-focus:font-semibold peer-focus:uppercase peer-focus:tracking-wider peer-focus:text-[#CC1F1F]
                peer-[:not(:placeholder-shown)]:top-2 peer-[:not(:placeholder-shown)]:translate-y-0 peer-[:not(:placeholder-shown)]:text-[11px] peer-[:not(:placeholder-shown)]:font-semibold peer-[:not(:placeholder-shown)]:uppercase peer-[:not(:placeholder-shown)]:tracking-wider
                peer-autofill:top-2 peer-autofill:translate-y-0 peer-autofill:text-[11px] peer-autofill:font-semibold peer-autofill:uppercase peer-autofill:tracking-wider
                motion-reduce:transition-none ${leftIcon ? 'left-10' : 'left-3'}`}
            >
              {label}
            </label>
          )}
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }
);

Input.displayName = 'Input';
